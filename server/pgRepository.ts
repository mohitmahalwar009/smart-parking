import crypto from 'node:crypto';
import {
  type AppNotification,
  type AuditEntry,
  type Favourite,
  type MapSlotSnapshot,
  type Profile,
  type Reservation,
  type ReservationStatus,
  type Slot,
  type SlotType,
  type UserPreferences,
  type UserRole,
  type Vehicle,
  type VehicleType,
  type Visit,
  type Zone,
  canAttendantRecordEntry,
  computeSmartSuggestions,
  deriveReservationStatus,
  formatCampusTime,
  intervalsOverlap,
  isBlockingStatus,
  isVehicleCompatibleWithSlot,
} from '../src/shared/parking.ts';
import { getPool, runMigrations, withTransaction } from './db.ts';
import { resetPostgresDemoData, seedPostgresIfEmpty } from './pgSeed.ts';
import {
  type AuthSessionUser,
  type OpsArrivalItem,
  type OpsBoardPayload,
  type OpsInsideItem,
  type ParkingRepository,
  RepoError,
} from './repository.ts';
import { defaultPreferences } from './store.ts';

interface ProfileRow {
  id: string;
  role: UserRole;
  display_name: string;
  email: string;
  password_hash: string;
  phone: string;
  campus_id: string;
  staff_id: string;
  assigned_lot: string;
  avatar_url: string | null;
  avatar_colour: string;
  department: string;
  preferences: Partial<UserPreferences>;
  is_disabled: boolean;
  min_token_iat: string | number;
  created_at: Date | string;
  last_sign_in_at: Date | string | null;
}

interface ZoneRow {
  id: string;
  code: string;
  label: string;
  description: string;
  x: string | number;
  z: string | number;
  width: string | number;
  depth: string | number;
  accent_hex: string;
}

interface SlotRow {
  id: string;
  zone_id: string;
  label: string;
  type: SlotType;
  x: string | number;
  z: string | number;
  rotation: string | number;
  is_blocked: boolean;
  blocked_reason: string | null;
}

interface ReservationRow {
  id: string;
  slot_id: string;
  user_id: string | null;
  vehicle_id: string | null;
  reservation_code: string;
  start_at: Date | string;
  end_at: Date | string;
  status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
  modified_count: number;
  extended_count: number;
  created_at: Date | string;
  updated_at: Date | string;
}

interface VisitRow {
  id: string;
  reservation_id: string;
  entered_at: Date | string;
  exited_at: Date | string | null;
  plate_number: string | null;
  vehicle_type: VehicleType | null;
  vehicle_colour: string | null;
  recorded_by: string | null;
  exit_recorded_by: string | null;
}

function toIso(d: Date | string | null | undefined): string {
  if (!d) return '';
  return d instanceof Date ? d.toISOString() : new Date(d).toISOString();
}

function mapZone(r: ZoneRow): Zone {
  return {
    id: r.id,
    code: r.code,
    label: r.label,
    description: r.description,
    x: Number(r.x),
    z: Number(r.z),
    width: Number(r.width),
    depth: Number(r.depth),
    accentHex: r.accent_hex,
  };
}

function mapSlot(r: SlotRow): Slot {
  return {
    id: r.id,
    zone_id: r.zone_id,
    label: r.label,
    type: r.type,
    x: Number(r.x),
    z: Number(r.z),
    rotation: Number(r.rotation),
    manual_occupied: Boolean(r.is_blocked),
  };
}

function mapProfile(r: ProfileRow): AuthSessionUser {
  const basePrefs = defaultPreferences(r.role);
  return {
    id: r.id,
    role: r.role,
    display_name: r.display_name,
    email: r.email,
    password_hash: r.password_hash,
    phone: r.phone,
    campus_id: r.campus_id,
    staff_id: r.staff_id,
    assigned_lot: r.assigned_lot,
    avatar_url: r.avatar_url,
    avatar_colour: r.avatar_colour,
    department: r.department,
    preferences: { ...basePrefs, ...(r.preferences || {}) },
    disabled: r.is_disabled,
    min_token_iat: Number(r.min_token_iat || 0),
    created_at: toIso(r.created_at),
    last_sign_in_at: r.last_sign_in_at ? toIso(r.last_sign_in_at) : null,
  };
}

function mapReservation(
  r: ReservationRow,
  visit?: Pick<Visit, 'entered_at' | 'exited_at'> | null,
  nowMs: number = Date.now(),
  graceMin: number = 30,
): Reservation {
  const startAt = toIso(r.start_at);
  const endAt = toIso(r.end_at);
  return {
    id: r.reservation_code,
    reservation_code: r.reservation_code,
    slot_id: r.slot_id,
    user_id: r.user_id ?? 'deleted-user',
    vehicle_id: r.vehicle_id,
    start_at: startAt,
    end_at: endAt,
    status: deriveReservationStatus(
      { start_at: startAt, end_at: endAt, status: r.status },
      visit,
      nowMs,
      graceMin,
    ),
    stored_status: r.status,
    created_at: toIso(r.created_at),
    updated_at: toIso(r.updated_at),
    modified_count: r.modified_count,
    extended_count: r.extended_count,
  };
}

function mapVisit(r: VisitRow, reservationCode: string): Visit {
  return {
    id: r.id,
    reservation_id: reservationCode,
    entered_at: toIso(r.entered_at),
    exited_at: r.exited_at ? toIso(r.exited_at) : null,
    plate_number: r.plate_number,
    vehicle_type: r.vehicle_type,
    vehicle_colour: r.vehicle_colour,
    recorded_by_entry: r.recorded_by,
    recorded_by_exit: r.exit_recorded_by,
  };
}

function mapVehicle(r: {
  id: string;
  user_id: string;
  nickname: string;
  type: VehicleType;
  colour: string;
  plate_number: string;
  accessibility_flag: boolean;
  created_at: Date | string;
}): Vehicle {
  return {
    id: r.id,
    user_id: r.user_id,
    nickname: r.nickname,
    type: r.type,
    colour: r.colour,
    plate_number: r.plate_number,
    accessibility_flag: r.accessibility_flag,
    created_at: toIso(r.created_at),
  };
}

export class PostgresRepository implements ParkingRepository {
  public readonly mode = 'postgres' as const;
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  public async init(): Promise<void> {
    if (this.initialized) return;
    if (!this.initPromise) {
      this.initPromise = (async () => {
        await runMigrations();
        await seedPostgresIfEmpty(getPool());
        this.initialized = true;
      })();
    }
    await this.initPromise;
  }

  public async sweep(): Promise<void> {
    await this.init();
    await getPool().query('SELECT sweep_reservations(now())');
  }

  private async getGraceMinutes(): Promise<number> {
    const { rows } = await getPool().query<{ val: number }>(
      `SELECT COALESCE((value)::integer, 30) AS val FROM settings WHERE key = 'no_show_grace_minutes'`,
    );
    return Number(rows[0]?.val ?? 30);
  }

  public async findUserById(id: string): Promise<AuthSessionUser | null> {
    await this.init();
    const { rows } = await getPool().query<ProfileRow>(
      `SELECT * FROM profiles WHERE id::text = $1 AND is_disabled = false`,
      [id],
    );
    return rows[0] ? mapProfile(rows[0]) : null;
  }

  public async findUserByEmail(email: string): Promise<AuthSessionUser | null> {
    await this.init();
    const { rows } = await getPool().query<ProfileRow>(
      `SELECT * FROM profiles WHERE lower(email) = lower($1)`,
      [email.trim()],
    );
    return rows[0] ? mapProfile(rows[0]) : null;
  }

  public async getLoginLockRemainingSeconds(emailHash: string): Promise<number> {
    await this.init();
    const pool = getPool();
    const { rows } = await pool.query<{ created_at: Date }>(
      `WITH last_ok AS (
         SELECT COALESCE(max(created_at), to_timestamp(0)) AS ok_at
         FROM auth_events
         WHERE email_hash = $1 AND event = 'login_success'
       )
       SELECT ae.created_at
       FROM auth_events ae, last_ok
       WHERE ae.email_hash = $1
         AND ae.event = 'login_failed'
         AND ae.created_at > last_ok.ok_at
         AND ae.created_at > now() - interval '5 minutes'
       ORDER BY ae.created_at DESC
       LIMIT 5`,
      [emailHash],
    );
    if (rows.length < 5) return 0;
    const latestMs = rows[0].created_at.getTime();
    const unlockAt = latestMs + 30_000;
    const rem = Math.ceil((unlockAt - Date.now()) / 1000);
    return rem > 0 ? rem : 0;
  }

  public async recordAuthEvent(params: {
    userId?: string | null;
    emailHash: string;
    event:
      | 'login_success'
      | 'login_failed'
      | 'login_locked'
      | 'register'
      | 'logout'
      | 'password_reset_request'
      | 'password_reset_complete'
      | 'password_change';
    ip?: string | null;
  }): Promise<void> {
    await this.init();
    await getPool().query(
      `INSERT INTO auth_events (user_id, email_hash, event, ip) VALUES ($1, $2, $3, $4)`,
      [params.userId ?? null, params.emailHash, params.event, params.ip ?? null],
    );
  }

  public async markLastSignIn(userId: string): Promise<void> {
    await this.init();
    await getPool().query(`UPDATE profiles SET last_sign_in_at = now() WHERE id = $1`, [userId]);
  }

  public async createDriverAccount(params: {
    display_name: string;
    email: string;
    password_hash: string;
    phone: string;
    campus_id: string;
    preferences: UserPreferences;
  }): Promise<Profile> {
    await this.init();
    try {
      const { rows } = await getPool().query<ProfileRow>(
        `INSERT INTO profiles (
          role, display_name, email, password_hash, phone, campus_id,
          avatar_colour, preferences, last_sign_in_at
        ) VALUES ('driver', $1, lower($2), $3, $4, $5, '#168BFF', $6::jsonb, now())
        RETURNING *`,
        [
          params.display_name,
          params.email,
          params.password_hash,
          params.phone,
          params.campus_id,
          JSON.stringify(params.preferences),
        ],
      );
      const { password_hash: _ph, min_token_iat: _m, ...profile } = mapProfile(rows[0]);
      return profile;
    } catch (err: unknown) {
      const pgErr = err as { code?: string };
      if (pgErr?.code === '23505') {
        throw new RepoError(409, 'An account with that email already exists.');
      }
      throw err;
    }
  }

  public async createResetToken(
    userId: string,
    tokenHash: string,
    expiresAtIso: string,
  ): Promise<void> {
    await this.init();
    await getPool().query(
      `INSERT INTO password_reset_tokens (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
      [tokenHash, userId, expiresAtIso],
    );
  }

  public async consumeResetToken(tokenHash: string, newPasswordHash: string): Promise<void> {
    await this.init();
    await withTransaction(async (client) => {
      const { rows } = await client.query<{ user_id: string }>(
        `UPDATE password_reset_tokens
         SET used = true
         WHERE token_hash = $1 AND used = false AND expires_at > now()
         RETURNING user_id`,
        [tokenHash],
      );
      if (!rows[0]) {
        throw new RepoError(400, 'This reset token is invalid or has expired.');
      }
      await client.query(`UPDATE profiles SET password_hash = $1 WHERE id = $2`, [
        newPasswordHash,
        rows[0].user_id,
      ]);
    });
  }

  public async updatePassword(userId: string, newPasswordHash: string): Promise<void> {
    await this.init();
    await getPool().query(`UPDATE profiles SET password_hash = $1 WHERE id = $2`, [
      newPasswordHash,
      userId,
    ]);
  }

  public async revokeAllSessions(userId: string, minIatMs: number): Promise<void> {
    await this.init();
    await getPool().query(`UPDATE profiles SET min_token_iat = $1 WHERE id = $2`, [
      minIatMs,
      userId,
    ]);
  }

  public async getMinTokenIat(userId: string): Promise<number> {
    await this.init();
    const { rows } = await getPool().query<{ min_token_iat: string }>(
      `SELECT min_token_iat FROM profiles WHERE id = $1`,
      [userId],
    );
    return Number(rows[0]?.min_token_iat ?? 0);
  }

  public async updateProfile(
    userId: string,
    patch: {
      display_name?: string;
      phone?: string;
      campus_id?: string;
      department?: string;
      email?: string;
      avatar_url?: string | null;
      preferences?: Partial<UserPreferences>;
    },
  ): Promise<Profile> {
    await this.init();
    try {
      const existing = await this.findUserById(userId);
      if (!existing) throw new RepoError(404, 'Account not found.');

      const nextPrefs = patch.preferences
        ? { ...existing.preferences, ...patch.preferences }
        : existing.preferences;

      const { rows } = await getPool().query<ProfileRow>(
        `UPDATE profiles
         SET display_name = COALESCE($1, display_name),
             phone = COALESCE($2, phone),
             campus_id = COALESCE($3, campus_id),
             department = COALESCE($4, department),
             email = COALESCE(lower($5), email),
             avatar_url = CASE WHEN $6::boolean THEN NULL ELSE COALESCE($7, avatar_url) END,
             preferences = $8::jsonb
         WHERE id = $9
         RETURNING *`,
        [
          patch.display_name ?? null,
          patch.phone ?? null,
          existing.role === 'driver' ? patch.campus_id ?? null : null,
          patch.department ?? null,
          patch.email ?? null,
          patch.avatar_url === null,
          typeof patch.avatar_url === 'string' ? patch.avatar_url : null,
          JSON.stringify(nextPrefs),
          userId,
        ],
      );
      const { password_hash: _ph, min_token_iat: _m, ...profile } = mapProfile(rows[0]);
      return profile;
    } catch (err: unknown) {
      const pgErr = err as { code?: string };
      if (pgErr?.code === '23505') {
        throw new RepoError(409, 'That email address is already in use.');
      }
      throw err;
    }
  }

  public async exportDriverData(userId: string): Promise<Record<string, unknown>> {
    await this.init();
    const pool = getPool();
    const user = await this.findUserById(userId);
    if (!user) throw new RepoError(404, 'Account not found.');
    const { password_hash: _ph, min_token_iat: _m, ...profile } = user;

    const [vehR, favR, resR, visR, ntfR, audR] = await Promise.all([
      pool.query(`SELECT * FROM vehicles WHERE user_id = $1 ORDER BY created_at`, [userId]),
      pool.query(`SELECT * FROM favourites WHERE user_id = $1 ORDER BY created_at`, [userId]),
      pool.query(`SELECT * FROM reservations WHERE user_id = $1 ORDER BY start_at DESC`, [userId]),
      pool.query(
        `SELECT v.*, r.reservation_code
         FROM visits v JOIN reservations r ON r.id = v.reservation_id
         WHERE r.user_id = $1`,
        [userId],
      ),
      pool.query(
        `SELECT n.*, r.reservation_code
         FROM notifications n LEFT JOIN reservations r ON r.id = n.reservation_id
         WHERE n.user_id = $1 ORDER BY n.created_at DESC`,
        [userId],
      ),
      pool.query(
        `SELECT a.*, r.reservation_code
         FROM reservation_audit a JOIN reservations r ON r.id = a.reservation_id
         WHERE r.user_id = $1 ORDER BY a.created_at DESC`,
        [userId],
      ),
    ]);

    const visitMap = new Map(
      visR.rows.map((v) => [v.reservation_id, mapVisit(v, v.reservation_code)]),
    );
    return {
      exported_at: new Date().toISOString(),
      profile,
      vehicles: vehR.rows.map(mapVehicle),
      favourites: favR.rows,
      reservations: resR.rows.map((r) => mapReservation(r, visitMap.get(r.id) ?? null)),
      visits: visR.rows.map((v) => mapVisit(v, v.reservation_code)),
      notifications: ntfR.rows,
      audit: audR.rows.map((a) => ({ ...a, reservation_id: a.reservation_code })),
    };
  }

  public async deleteDriverAccount(userId: string): Promise<void> {
    await this.init();
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE reservations SET status = 'cancelled', updated_at = now()
         WHERE user_id = $1 AND status = 'confirmed'`,
        [userId],
      );
      await client.query(`DELETE FROM profiles WHERE id = $1`, [userId]);
    });
  }

  public async getMyAudit(userId: string, role: UserRole): Promise<AuditEntry[]> {
    await this.init();
    const pool = getPool();
    const { rows } =
      role === 'attendant'
        ? await pool.query(
            `SELECT a.*, r.reservation_code
             FROM reservation_audit a
             JOIN reservations r ON r.id = a.reservation_id
             WHERE a.actor_id = $1
             ORDER BY a.created_at DESC LIMIT 50`,
            [userId],
          )
        : await pool.query(
            `SELECT a.*, r.reservation_code
             FROM reservation_audit a
             JOIN reservations r ON r.id = a.reservation_id
             WHERE a.actor_id = $1 OR r.user_id = $1
             ORDER BY a.created_at DESC LIMIT 50`,
            [userId],
          );

    return rows.map((a) => ({
      id: a.id,
      reservation_id: a.reservation_code,
      actor_id: a.actor_id ?? 'system',
      actor_role: a.actor_role,
      action: a.action,
      old_values: a.old_values,
      new_values: a.new_values,
      created_at: toIso(a.created_at),
    }));
  }

  public async getMapSnapshot(atMs: number, viewer?: Profile) {
    await this.sweep();
    const pool = getPool();
    const graceMin = await this.getGraceMinutes();

    const [zonesR, slotsR, resR, visitsR, usersR, vehsR, favsR] = await Promise.all([
      pool.query<ZoneRow>(`SELECT * FROM zones ORDER BY code`),
      pool.query<SlotRow>(`SELECT * FROM slots ORDER BY label`),
      pool.query<ReservationRow>(`SELECT * FROM reservations WHERE status = 'confirmed'`),
      pool.query<VisitRow & { reservation_code: string }>(
        `SELECT v.*, r.reservation_code FROM visits v JOIN reservations r ON r.id = v.reservation_id`,
      ),
      pool.query<ProfileRow>(`SELECT * FROM profiles`),
      pool.query(`SELECT * FROM vehicles`),
      viewer
        ? pool.query(`SELECT * FROM favourites WHERE user_id = $1`, [viewer.id])
        : Promise.resolve({ rows: [] }),
    ]);

    const zones = zonesR.rows.map(mapZone);
    const slots = slotsR.rows.map(mapSlot);
    const zoneById = new Map(zones.map((z) => [z.id, z]));
    const userById = new Map(usersR.rows.map((u) => [u.id, u]));
    const vehicleById = new Map(vehsR.rows.map((v) => [v.id, mapVehicle(v)]));

    const resCodeByUuid = new Map(resR.rows.map((r) => [r.id, r.reservation_code]));
    const visitByResUuid = new Map<string, Visit>();
    for (const v of visitsR.rows) {
      visitByResUuid.set(v.reservation_id, mapVisit(v, v.reservation_code));
    }

    const favSlots = new Set<string>(
      favsR.rows.filter((f) => f.slot_id).map((f) => f.slot_id as string),
    );
    const favZones = new Set<string>(
      favsR.rows.filter((f) => f.zone_id).map((f) => f.zone_id as string),
    );

    const isPreview = Math.abs(atMs - Date.now()) > 120_000;
    const atIso = new Date(atMs).toISOString();
    const atPlusOneIso = new Date(atMs + 1000).toISOString();

    const resBySlot = new Map<string, ReservationRow[]>();
    for (const r of resR.rows) {
      const list = resBySlot.get(r.slot_id) ?? [];
      list.push(r);
      resBySlot.set(r.slot_id, list);
    }

    const snapshots: MapSlotSnapshot[] = slots.map((slot) => {
      const zone = zoneById.get(slot.zone_id)!;
      const slotReservations = resBySlot.get(slot.id) ?? [];

      let activeVisitRes: ReservationRow | undefined;
      let activeWindowRes: ReservationRow | undefined;
      let nextUpcomingRes: ReservationRow | undefined;

      for (const r of slotReservations) {
        const visit = visitByResUuid.get(r.id);
        const mapped = mapReservation(r);
        const derived = deriveReservationStatus(mapped, visit, atMs, graceMin);
        if (!isBlockingStatus(derived)) continue;

        if (!isPreview && visit && visit.entered_at && !visit.exited_at) {
          activeVisitRes = r;
          break;
        }
        if (intervalsOverlap(mapped.start_at, mapped.end_at, atIso, atPlusOneIso)) {
          activeWindowRes = r;
        } else if (new Date(mapped.start_at).getTime() > atMs) {
          if (
            !nextUpcomingRes ||
            new Date(mapped.start_at).getTime() < new Date(toIso(nextUpcomingRes.start_at)).getTime()
          ) {
            nextUpcomingRes = r;
          }
        }
      }

      const chosenRow = activeVisitRes ?? activeWindowRes ?? null;
      const chosenRes = chosenRow ? mapReservation(chosenRow) : null;
      const visit = chosenRow ? visitByResUuid.get(chosenRow.id) ?? null : null;
      const derivedStatus: ReservationStatus | null = chosenRes
        ? deriveReservationStatus(chosenRes, visit, atMs, graceMin)
        : null;

      let state: MapSlotSnapshot['state'] = 'available';
      if (slot.manual_occupied && !isPreview) {
        state = 'occupied';
      } else if (!isPreview && visit && visit.entered_at && !visit.exited_at) {
        state = 'occupied';
      } else if (chosenRes && derivedStatus && isBlockingStatus(derivedStatus)) {
        state = 'reserved';
      } else if (!isPreview && nextUpcomingRes) {
        const minsToStart = (new Date(toIso(nextUpcomingRes.start_at)).getTime() - atMs) / 60_000;
        if (minsToStart <= 45 && minsToStart >= 0) {
          state = 'reserved';
        }
      }

      const displayRow = chosenRow ?? (state === 'reserved' ? nextUpcomingRes ?? null : null);
      const displayRes = displayRow ? mapReservation(displayRow) : null;
      const displayVisit = displayRow ? visitByResUuid.get(displayRow.id) ?? null : null;
      const displayDerived = displayRes
        ? deriveReservationStatus(displayRes, displayVisit, atMs, graceMin)
        : null;
      const displayVehicle = displayRes?.vehicle_id
        ? vehicleById.get(displayRes.vehicle_id) ?? null
        : null;
      const displayUser = displayRow?.user_id ? userById.get(displayRow.user_id) : undefined;

      const isMine = Boolean(viewer && displayRow && displayRow.user_id === viewer.id);
      const isAttendant = viewer?.role === 'attendant';

      const isArrivingSoon = Boolean(
        !isPreview &&
          displayRes &&
          !displayVisit?.entered_at &&
          displayDerived &&
          isBlockingStatus(displayDerived) &&
          new Date(displayRes.start_at).getTime() - atMs <= 45 * 60_000,
      );

      const overstayMinutes =
        !isPreview && displayVisit?.entered_at && !displayVisit.exited_at && displayRes
          ? Math.max(0, Math.round((atMs - new Date(displayRes.end_at).getTime()) / 60_000))
          : 0;

      let reservation_summary: MapSlotSnapshot['reservation_summary'] = null;
      if (displayRes && (isMine || isAttendant)) {
        reservation_summary = {
          id: resCodeByUuid.get(displayRow!.id) ?? displayRes.id,
          start_at: displayRes.start_at,
          end_at: displayRes.end_at,
          status: displayDerived!,
          entered_at: displayVisit?.entered_at ?? null,
          exited_at: displayVisit?.exited_at ?? null,
          ...(isAttendant
            ? {
                driver_name: displayUser?.display_name ?? 'Campus Driver',
                campus_id: displayUser?.campus_id ?? '',
                plate_number: displayVisit?.plate_number ?? displayVehicle?.plate_number ?? null,
                vehicle_nickname: displayVehicle?.nickname ?? null,
                overstay_minutes: overstayMinutes,
              }
            : {
                vehicle_nickname: displayVehicle?.nickname ?? null,
                overstay_minutes: overstayMinutes,
              }),
        };
      }

      return {
        slot,
        zone,
        state,
        derived_status: displayDerived,
        is_mine: isMine,
        is_favourite_slot: favSlots.has(slot.id),
        is_favourite_zone: favZones.has(zone.id),
        is_arriving_soon: isArrivingSoon,
        is_overstay: overstayMinutes > 0,
        vehicle_type:
          state === 'available'
            ? null
            : displayVisit?.vehicle_type ?? displayVehicle?.type ?? (slot.type === 'bike' ? 'motorbike' : 'sedan'),
        vehicle_colour:
          state === 'available'
            ? null
            : displayVisit?.vehicle_colour ??
              displayVehicle?.colour ??
              (isMine ? '#168BFF' : state === 'occupied' ? '#64748B' : '#94A3B8'),
        reservation_summary,
      };
    });

    const stats = {
      total: snapshots.length,
      available: snapshots.filter((s) => s.state === 'available').length,
      reserved: snapshots.filter((s) => s.state === 'reserved').length,
      occupied: snapshots.filter((s) => s.state === 'occupied').length,
      zones_count: zones.length,
    };

    return {
      timestamp: new Date(atMs).toISOString(),
      is_preview: isPreview,
      zones,
      slots: snapshots,
      stats,
    };
  }

  public async listDriverReservations(userId: string) {
    await this.sweep();
    const pool = getPool();
    const graceMin = await this.getGraceMinutes();

    const [resR, zonesR, slotsR, vehsR, visR, audR] = await Promise.all([
      pool.query<ReservationRow>(
        `SELECT * FROM reservations WHERE user_id = $1 ORDER BY start_at DESC`,
        [userId],
      ),
      pool.query<ZoneRow>(`SELECT * FROM zones`),
      pool.query<SlotRow>(`SELECT * FROM slots`),
      pool.query(`SELECT * FROM vehicles WHERE user_id = $1`, [userId]),
      pool.query<VisitRow & { reservation_code: string }>(
        `SELECT v.*, r.reservation_code FROM visits v JOIN reservations r ON r.id = v.reservation_id WHERE r.user_id = $1`,
        [userId],
      ),
      pool.query(
        `SELECT a.*, r.reservation_code FROM reservation_audit a JOIN reservations r ON r.id = a.reservation_id WHERE r.user_id = $1 ORDER BY a.created_at DESC`,
        [userId],
      ),
    ]);

    const zoneById = new Map(zonesR.rows.map((z) => [z.id, mapZone(z)]));
    const slotById = new Map(slotsR.rows.map((s) => [s.id, mapSlot(s)]));
    const vehicleById = new Map(vehsR.rows.map((v) => [v.id, mapVehicle(v)]));
    const visitByResUuid = new Map(
      visR.rows.map((v) => [v.reservation_id, mapVisit(v, v.reservation_code)]),
    );

    const nowMs = Date.now();
    return resR.rows.map((row) => {
      const visit = visitByResUuid.get(row.id) ?? null;
      const r = mapReservation(row, visit, nowMs, graceMin);
      const slot = slotById.get(r.slot_id) ?? null;
      const zone = slot ? zoneById.get(slot.zone_id) ?? null : null;
      const vehicle = r.vehicle_id ? vehicleById.get(r.vehicle_id) ?? null : null;
      const derived_status = r.status;
      const audit = audR.rows
        .filter((a) => a.reservation_id === row.id)
        .map((a) => ({
          id: a.id,
          reservation_id: r.id,
          actor_id: a.actor_id ?? 'system',
          actor_role: a.actor_role,
          action: a.action,
          old_values: a.old_values,
          new_values: a.new_values,
          created_at: toIso(a.created_at),
        }));
      return {
        ...r,
        derived_status,
        slot,
        zone,
        vehicle,
        visit,
        audit,
      };
    });
  }

  public async getDriverReservationById(userId: string, reservationIdOrCode: string) {
    await this.sweep();
    const pool = getPool();
    const graceMin = await this.getGraceMinutes();
    const { rows } = await pool.query<ReservationRow>(
      `SELECT * FROM reservations WHERE reservation_code = $1 OR id::text = $1`,
      [reservationIdOrCode],
    );
    const row = rows[0];
    if (!row) throw new RepoError(404, 'Reservation not found.');
    if (row.user_id !== userId) {
      throw new RepoError(403, 'You do not have access to this reservation.');
    }

    const r = mapReservation(row);
    const [slotR, vehR, visR, audR] = await Promise.all([
      pool.query<SlotRow>(`SELECT * FROM slots WHERE id = $1`, [row.slot_id]),
      row.vehicle_id ? pool.query(`SELECT * FROM vehicles WHERE id = $1`, [row.vehicle_id]) : Promise.resolve({ rows: [] }),
      pool.query<VisitRow>(`SELECT * FROM visits WHERE reservation_id = $1`, [row.id]),
      pool.query(`SELECT * FROM reservation_audit WHERE reservation_id = $1 ORDER BY created_at DESC`, [row.id]),
    ]);

    const slot = slotR.rows[0] ? mapSlot(slotR.rows[0]) : null;
    const zoneR = slot ? await pool.query<ZoneRow>(`SELECT * FROM zones WHERE id = $1`, [slot.zone_id]) : { rows: [] };
    const zone = zoneR.rows[0] ? mapZone(zoneR.rows[0]) : null;
    const vehicle = vehR.rows[0] ? mapVehicle(vehR.rows[0]) : null;
    const visit = visR.rows[0] ? mapVisit(visR.rows[0], row.reservation_code) : null;
    const rWithVisit = mapReservation(row, visit, Date.now(), graceMin);
    const audit = audR.rows.map((a) => ({
      id: a.id,
      reservation_id: rWithVisit.id,
      actor_id: a.actor_id ?? 'system',
      actor_role: a.actor_role,
      action: a.action,
      old_values: a.old_values,
      new_values: a.new_values,
      created_at: toIso(a.created_at),
    }));

    return {
      ...rWithVisit,
      derived_status: rWithVisit.status,
      slot,
      zone,
      vehicle,
      visit,
      audit,
    };
  }

  public async getSmartSuggestions(
    userId: string,
    params: {
      start_at: string;
      end_at: string;
      vehicle_id?: string | null;
      destination_id?: string;
      exclude_reservation_id?: string;
    },
  ) {
    await this.sweep();
    const pool = getPool();
    const user = await this.findUserById(userId);
    const [slotsR, zonesR, resR, visR, favsR, vehR] = await Promise.all([
      pool.query<SlotRow>(`SELECT * FROM slots`),
      pool.query<ZoneRow>(`SELECT * FROM zones`),
      pool.query<ReservationRow>(`SELECT * FROM reservations`),
      pool.query<VisitRow & { reservation_code: string }>(
        `SELECT v.*, r.reservation_code FROM visits v JOIN reservations r ON r.id = v.reservation_id`,
      ),
      pool.query(`SELECT * FROM favourites WHERE user_id = $1`, [userId]),
      params.vehicle_id
        ? pool.query(`SELECT * FROM vehicles WHERE id::text = $1 AND user_id = $2`, [params.vehicle_id, userId])
        : Promise.resolve({ rows: [] }),
    ]);

    const slots = slotsR.rows.map(mapSlot);
    const zones = zonesR.rows.map(mapZone);
    const visitsByResId = new Map(
      visR.rows.map((v) => [v.reservation_code, mapVisit(v, v.reservation_code)]),
    );
    const visitByResUuid = new Map(
      visR.rows.map((v) => [v.reservation_id, mapVisit(v, v.reservation_code)]),
    );
    const reservations = resR.rows.map((r) => mapReservation(r, visitByResUuid.get(r.id) ?? null));
    const vehicle = vehR.rows[0] ? mapVehicle(vehR.rows[0]) : null;
    const favSlots = new Set<string>(favsR.rows.filter((f) => f.slot_id).map((f) => f.slot_id as string));
    const favZones = new Set<string>(favsR.rows.filter((f) => f.zone_id).map((f) => f.zone_id as string));

    const slotZoneMap = new Map(slots.map((s) => [s.id, s.zone_id]));
    const pastSlotCounts = new Map<string, number>();
    const pastZoneCounts = new Map<string, number>();
    for (const r of reservations) {
      if (r.user_id === userId && r.status === 'completed') {
        pastSlotCounts.set(r.slot_id, (pastSlotCounts.get(r.slot_id) ?? 0) + 1);
        const zId = slotZoneMap.get(r.slot_id);
        if (zId) pastZoneCounts.set(zId, (pastZoneCounts.get(zId) ?? 0) + 1);
      }
    }

    return computeSmartSuggestions({
      slots,
      zones,
      reservations,
      visitsByResId,
      startAt: params.start_at,
      endAt: params.end_at,
      vehicleType: vehicle?.type ?? null,
      accessibilityFlag: vehicle?.accessibility_flag ?? false,
      favouriteSlotIds: favSlots,
      favouriteZoneIds: favZones,
      pastSlotCounts,
      pastZoneCounts,
      destinationId: params.destination_id ?? user?.preferences.default_destination_id,
      excludeReservationId: params.exclude_reservation_id,
    });
  }

  public async createReservation(
    userId: string,
    params: {
      slot_id: string;
      vehicle_id?: string | null;
      start_at: string;
      end_at: string;
    },
  ): Promise<Reservation> {
    await this.sweep();
    const startMs = new Date(params.start_at).getTime();
    const endMs = new Date(params.end_at).getTime();
    const nowMs = Date.now();

    if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
      throw new RepoError(400, 'End time must be strictly after start time.');
    }
    if (startMs < nowMs - 5 * 60_000) {
      throw new RepoError(400, 'Start time cannot be in the past.');
    }
    if (endMs <= nowMs) {
      throw new RepoError(400, 'End time must be in the future.');
    }

    return withTransaction(async (client) => {
      const slotR = await client.query<SlotRow>(`SELECT * FROM slots WHERE id::text = $1`, [
        params.slot_id,
      ]);
      const slot = slotR.rows[0] ? mapSlot(slotR.rows[0]) : null;
      if (!slot) throw new RepoError(404, 'Selected slot does not exist.');
      if (slot.manual_occupied) {
        throw new RepoError(
          409,
          `Bay ${slot.label} is unavailable during that time window. Choose another bay or time.`,
        );
      }

      let vehicle: Vehicle | null = null;
      if (params.vehicle_id) {
        const vehR = await client.query(
          `SELECT * FROM vehicles WHERE id::text = $1 AND user_id = $2`,
          [params.vehicle_id, userId],
        );
        if (!vehR.rows[0]) throw new RepoError(400, 'Selected vehicle not found.');
        vehicle = mapVehicle(vehR.rows[0]);
        if (!isVehicleCompatibleWithSlot(vehicle.type, slot.type, vehicle.accessibility_flag)) {
          throw new RepoError(
            400,
            `Bay ${slot.label} (${slot.type}) is not compatible with ${vehicle.nickname} (${vehicle.type}).`,
          );
        }
      }

      const code = `RES-${Math.floor(1100 + Math.random() * 8800)}`;
      const startIso = new Date(startMs).toISOString();
      const endIso = new Date(endMs).toISOString();

      let inserted: ReservationRow;
      try {
        const resR = await client.query<ReservationRow>(
          `INSERT INTO reservations (
            slot_id, user_id, vehicle_id, reservation_code, start_at, end_at, status
          ) VALUES ($1, $2, $3, $4, $5, $6, 'confirmed')
          RETURNING *`,
          [slot.id, userId, vehicle?.id ?? null, code, startIso, endIso],
        );
        inserted = resR.rows[0];
      } catch (err: unknown) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23P01') {
          throw new RepoError(
            409,
            `Bay ${slot.label} is unavailable during that time window. Choose another bay or time.`,
          );
        }
        throw err;
      }

      await client.query(
        `INSERT INTO reservation_audit (reservation_id, actor_id, actor_role, action, old_values, new_values)
         VALUES ($1, $2, 'driver', 'reservation_created', NULL, $3::jsonb)`,
        [inserted.id, userId, JSON.stringify({ slot_id: slot.id, start_at: startIso, end_at: endIso })],
      );

      await client.query(
        `INSERT INTO notifications (user_id, type, title, message, reservation_id, slot_id, dedupe_key)
         VALUES ($1, 'created', $2, $3, $4, $5, $6)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          userId,
          `Confirmed bay ${slot.label}`,
          `Reserved ${slot.label} from ${formatCampusTime(startIso)} to ${formatCampusTime(endIso)}.`,
          inserted.id,
          slot.id,
          `created-${inserted.id}`,
        ],
      );

      const mapped = mapReservation(inserted);
      return {
        ...mapped,
        status: deriveReservationStatus(mapped, null, nowMs),
      };
    });
  }

  public async modifyReservation(
    userId: string,
    reservationIdOrCode: string,
    params: { slot_id?: string; start_at?: string; end_at?: string },
  ): Promise<Reservation> {
    await this.sweep();
    const graceMin = await this.getGraceMinutes();
    return withTransaction(async (client) => {
      const resR = await client.query<ReservationRow>(
        `SELECT * FROM reservations WHERE reservation_code = $1 OR id::text = $1 FOR UPDATE`,
        [reservationIdOrCode],
      );
      const row = resR.rows[0];
      if (!row) throw new RepoError(404, 'Reservation not found.');
      if (row.user_id !== userId) {
        throw new RepoError(403, 'You cannot modify another driver’s reservation.');
      }

      const visR = await client.query<VisitRow>(
        `SELECT * FROM visits WHERE reservation_id = $1`,
        [row.id],
      );
      const visit = visR.rows[0] ? mapVisit(visR.rows[0], row.reservation_code) : null;
      const nowMs = Date.now();
      const mapped = mapReservation(row);
      const derived = deriveReservationStatus(mapped, visit, nowMs, graceMin);

      if (!isBlockingStatus(derived) || visit?.exited_at) {
        throw new RepoError(400, 'Only upcoming or active reservations can be modified.');
      }

      const nextSlotId = params.slot_id ?? row.slot_id;
      const nextStartIso = params.start_at ?? mapped.start_at;
      const nextEndIso = params.end_at ?? mapped.end_at;
      const nextStartMs = new Date(nextStartIso).getTime();
      const nextEndMs = new Date(nextEndIso).getTime();
      const origStartMs = new Date(mapped.start_at).getTime();

      if (Number.isNaN(nextStartMs) || Number.isNaN(nextEndMs) || nextEndMs <= nextStartMs) {
        throw new RepoError(400, 'End time must be after start time.');
      }
      if (derived === 'active' || visit?.entered_at) {
        if (nextStartMs < origStartMs - 1000) {
          throw new RepoError(400, 'Once started, start time cannot move earlier.');
        }
        if (nextSlotId !== row.slot_id && visit?.entered_at) {
          throw new RepoError(400, 'Cannot change bays after vehicle entry has been recorded.');
        }
      } else if (nextStartMs < nowMs - 5 * 60_000) {
        throw new RepoError(400, 'Reservation cannot be moved into the past.');
      }
      if (nextEndMs <= nowMs) {
        throw new RepoError(400, 'New end time must be in the future.');
      }

      const slotR = await client.query<SlotRow>(`SELECT * FROM slots WHERE id::text = $1`, [
        nextSlotId,
      ]);
      const slot = slotR.rows[0] ? mapSlot(slotR.rows[0]) : null;
      if (!slot) throw new RepoError(404, 'Target bay not found.');

      const startIsoNorm = new Date(nextStartMs).toISOString();
      const endIsoNorm = new Date(nextEndMs).toISOString();
      const isPureExtension =
        nextSlotId === row.slot_id &&
        Math.abs(nextStartMs - origStartMs) < 60_000 &&
        nextEndMs > new Date(mapped.end_at).getTime();

      let updated: ReservationRow;
      try {
        const upR = await client.query<ReservationRow>(
          `UPDATE reservations
           SET slot_id = $1,
               start_at = $2,
               end_at = $3,
               updated_at = now(),
               extended_count = extended_count + $4,
               modified_count = modified_count + $5
           WHERE id = $6
           RETURNING *`,
          [
            nextSlotId,
            startIsoNorm,
            endIsoNorm,
            isPureExtension ? 1 : 0,
            isPureExtension ? 0 : 1,
            row.id,
          ],
        );
        updated = upR.rows[0];
      } catch (err: unknown) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23P01') {
          throw new RepoError(
            409,
            `Bay ${slot.label} has another reservation during that extended window.`,
          );
        }
        throw err;
      }

      const oldValues = { slot_id: row.slot_id, start_at: mapped.start_at, end_at: mapped.end_at };
      await client.query(
        `INSERT INTO reservation_audit (reservation_id, actor_id, actor_role, action, old_values, new_values)
         VALUES ($1, $2, 'driver', $3, $4::jsonb, $5::jsonb)`,
        [
          row.id,
          userId,
          isPureExtension ? 'reservation_extended' : 'reservation_modified',
          JSON.stringify(oldValues),
          JSON.stringify({ slot_id: nextSlotId, start_at: startIsoNorm, end_at: endIsoNorm }),
        ],
      );

      await client.query(
        `INSERT INTO notifications (user_id, type, title, message, reservation_id, slot_id, dedupe_key)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          userId,
          isPureExtension ? 'extended' : 'modified',
          isPureExtension ? `Extended bay ${slot.label}` : `Updated booking ${row.reservation_code}`,
          `${slot.label} is now reserved ${formatCampusTime(startIsoNorm)} – ${formatCampusTime(endIsoNorm)}.`,
          row.id,
          slot.id,
          `mod-${row.id}-${Date.now()}`,
        ],
      );

      const resMapped = mapReservation(updated);
      return {
        ...resMapped,
        status: deriveReservationStatus(resMapped, visit, nowMs, graceMin),
      };
    });
  }

  public async cancelReservation(userId: string, reservationIdOrCode: string): Promise<Reservation> {
    await this.sweep();
    const graceMin = await this.getGraceMinutes();
    return withTransaction(async (client) => {
      const resR = await client.query<ReservationRow>(
        `SELECT * FROM reservations WHERE reservation_code = $1 OR id::text = $1 FOR UPDATE`,
        [reservationIdOrCode],
      );
      const row = resR.rows[0];
      if (!row) throw new RepoError(404, 'Reservation not found.');
      if (row.user_id !== userId) {
        throw new RepoError(403, 'You cannot cancel another driver’s reservation.');
      }

      const visR = await client.query<VisitRow>(
        `SELECT * FROM visits WHERE reservation_id = $1`,
        [row.id],
      );
      const visit = visR.rows[0] ? mapVisit(visR.rows[0], row.reservation_code) : null;
      if (visit && visit.entered_at && !visit.exited_at) {
        throw new RepoError(
          400,
          'Vehicle is currently recorded inside. Please have the attendant record exit.',
        );
      }

      const mapped = mapReservation(row);
      const derived = deriveReservationStatus(mapped, visit, Date.now(), graceMin);
      if (!isBlockingStatus(derived)) {
        throw new RepoError(400, 'This reservation can no longer be cancelled.');
      }

      const upR = await client.query<ReservationRow>(
        `UPDATE reservations SET status = 'cancelled', updated_at = now() WHERE id = $1 RETURNING *`,
        [row.id],
      );
      const slotR = await client.query<SlotRow>(`SELECT * FROM slots WHERE id = $1`, [row.slot_id]);
      const slotLabel = slotR.rows[0]?.label ?? row.slot_id;

      await client.query(
        `INSERT INTO reservation_audit (reservation_id, actor_id, actor_role, action, old_values, new_values)
         VALUES ($1, $2, 'driver', 'reservation_cancelled', $3::jsonb, '{"status":"cancelled"}'::jsonb)`,
        [row.id, userId, JSON.stringify({ status: row.status })],
      );

      await client.query(
        `INSERT INTO notifications (user_id, type, title, message, reservation_id, slot_id, dedupe_key)
         VALUES ($1, 'cancelled', $2, $3, $4, $5, $6)
         ON CONFLICT (dedupe_key) DO NOTHING`,
        [
          userId,
          `Cancelled bay ${slotLabel}`,
          `Reservation ${row.reservation_code} was cancelled and the bay is free again.`,
          row.id,
          row.slot_id,
          `cancel-${row.id}`,
        ],
      );

      return mapReservation(upR.rows[0]);
    });
  }

  public async listVehicles(userId: string): Promise<Vehicle[]> {
    await this.init();
    const { rows } = await getPool().query(
      `SELECT * FROM vehicles WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    );
    return rows.map(mapVehicle);
  }

  public async createVehicle(
    userId: string,
    data: {
      nickname: string;
      type: VehicleType;
      colour: string;
      plate_number: string;
      accessibility_flag: boolean;
    },
  ): Promise<Vehicle> {
    await this.init();
    try {
      const { rows } = await getPool().query(
        `INSERT INTO vehicles (user_id, nickname, type, colour, plate_number, accessibility_flag)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING *`,
        [userId, data.nickname, data.type, data.colour, data.plate_number, data.accessibility_flag],
      );
      const v = mapVehicle(rows[0]);
      await getPool().query(
        `UPDATE profiles
         SET preferences = CASE
           WHEN preferences->>'default_vehicle_id' IS NULL OR preferences->>'default_vehicle_id' = ''
             THEN preferences || jsonb_build_object('default_vehicle_id', $1::text)
           ELSE preferences
         END
         WHERE id = $2`,
        [v.id, userId],
      );
      return v;
    } catch (err: unknown) {
      const pgErr = err as { code?: string; message?: string };
      if (pgErr?.code === 'P0001') {
        throw new RepoError(400, 'You can save up to 3 vehicles.');
      }
      throw err;
    }
  }

  public async updateVehicle(
    userId: string,
    vehicleId: string,
    patch: Partial<{
      nickname: string;
      type: VehicleType;
      colour: string;
      plate_number: string;
      accessibility_flag: boolean;
    }>,
  ): Promise<Vehicle> {
    await this.init();
    const { rows } = await getPool().query(
      `UPDATE vehicles
       SET nickname = COALESCE($1, nickname),
           type = COALESCE($2, type),
           colour = COALESCE($3, colour),
           plate_number = COALESCE($4, plate_number),
           accessibility_flag = COALESCE($5, accessibility_flag)
       WHERE id::text = $6 AND user_id = $7
       RETURNING *`,
      [
        patch.nickname ?? null,
        patch.type ?? null,
        patch.colour ?? null,
        patch.plate_number ?? null,
        typeof patch.accessibility_flag === 'boolean' ? patch.accessibility_flag : null,
        vehicleId,
        userId,
      ],
    );
    if (!rows[0]) throw new RepoError(404, 'Vehicle not found.');
    return mapVehicle(rows[0]);
  }

  public async deleteVehicle(userId: string, vehicleId: string): Promise<void> {
    await this.sweep();
    await withTransaction(async (client) => {
      const vehR = await client.query(
        `SELECT * FROM vehicles WHERE id::text = $1 AND user_id = $2`,
        [vehicleId, userId],
      );
      if (!vehR.rows[0]) throw new RepoError(404, 'Vehicle not found.');
      const blocking = await client.query(
        `SELECT 1 FROM reservations WHERE vehicle_id = $1 AND status = 'confirmed' LIMIT 1`,
        [vehicleId],
      );
      if (blocking.rows[0]) {
        throw new RepoError(
          409,
          'Cannot delete a vehicle attached to an upcoming or active reservation.',
        );
      }
      await client.query(`DELETE FROM vehicles WHERE id = $1`, [vehicleId]);
      await client.query(
        `UPDATE profiles
         SET preferences = preferences || '{"default_vehicle_id": null}'::jsonb
         WHERE id = $1 AND preferences->>'default_vehicle_id' = $2`,
        [userId, vehicleId],
      );
    });
  }

  public async listFavourites(userId: string): Promise<Favourite[]> {
    await this.init();
    const { rows } = await getPool().query(
      `SELECT * FROM favourites WHERE user_id = $1 ORDER BY created_at`,
      [userId],
    );
    return rows.map((f) => ({
      id: f.id,
      user_id: f.user_id,
      slot_id: f.slot_id,
      zone_id: f.zone_id,
      created_at: toIso(f.created_at),
    }));
  }

  public async toggleFavourite(
    userId: string,
    target: { slot_id?: string | null; zone_id?: string | null },
  ): Promise<{ favourited: boolean; favourites: Favourite[] }> {
    await this.init();
    const slot_id = target.slot_id ?? null;
    const zone_id = target.zone_id ?? null;
    if ((slot_id && zone_id) || (!slot_id && !zone_id)) {
      throw new RepoError(400, 'Provide either slot_id or zone_id.');
    }

    const pool = getPool();
    let favourited = false;
    if (slot_id) {
      const del = await pool.query(
        `DELETE FROM favourites WHERE user_id = $1 AND slot_id::text = $2 RETURNING id`,
        [userId, slot_id],
      );
      if (!del.rows[0]) {
        await pool.query(`INSERT INTO favourites (user_id, slot_id) VALUES ($1, $2)`, [
          userId,
          slot_id,
        ]);
        favourited = true;
      }
    } else if (zone_id) {
      const del = await pool.query(
        `DELETE FROM favourites WHERE user_id = $1 AND zone_id::text = $2 RETURNING id`,
        [userId, zone_id],
      );
      if (!del.rows[0]) {
        await pool.query(`INSERT INTO favourites (user_id, zone_id) VALUES ($1, $2)`, [
          userId,
          zone_id,
        ]);
        favourited = true;
      }
    }

    const favourites = await this.listFavourites(userId);
    return { favourited, favourites };
  }

  public async listNotifications(userId: string): Promise<AppNotification[]> {
    await this.init();
    const { rows } = await getPool().query(
      `SELECT n.*, r.reservation_code
       FROM notifications n
       LEFT JOIN reservations r ON r.id = n.reservation_id
       WHERE n.user_id = $1
       ORDER BY n.created_at DESC`,
      [userId],
    );
    return rows.map((n) => ({
      id: n.id,
      user_id: n.user_id,
      type: n.type,
      title: n.title,
      message: n.message,
      reservation_id: n.reservation_code ?? n.reservation_id,
      slot_id: n.slot_id,
      dedupe_key: n.dedupe_key,
      created_at: toIso(n.created_at),
      read_at: n.read_at ? toIso(n.read_at) : null,
    }));
  }

  public async syncDriverNotifications(
    user: Profile,
  ): Promise<{ notifications: AppNotification[]; newly_created: AppNotification[] }> {
    await this.sweep();
    const pool = getPool();
    const graceMin = await this.getGraceMinutes();
    const newlyCreated: AppNotification[] = [];

    if (!user.preferences.mute_reminders) {
      const leadTimes = user.preferences.reminder_lead_minutes?.length
        ? user.preferences.reminder_lead_minutes
        : [30, 15];

      const [resR, visR, slotsR] = await Promise.all([
        pool.query<ReservationRow>(
          `SELECT * FROM reservations WHERE user_id = $1 AND status = 'confirmed'`,
          [user.id],
        ),
        pool.query<VisitRow>(
          `SELECT v.* FROM visits v JOIN reservations r ON r.id = v.reservation_id WHERE r.user_id = $1`,
          [user.id],
        ),
        pool.query<SlotRow>(`SELECT * FROM slots`),
      ]);
      const slotById = new Map(slotsR.rows.map((s) => [s.id, mapSlot(s)]));
      const visByRes = new Map(visR.rows.map((v) => [v.reservation_id, v]));
      const nowMs = Date.now();

      for (const row of resR.rows) {
        const r = mapReservation(row);
        const vRow = visByRes.get(row.id);
        const visit = vRow ? mapVisit(vRow, r.id) : null;
        const derived = deriveReservationStatus(r, visit, nowMs, graceMin);
        const slotLabel = slotById.get(row.slot_id)?.label ?? row.slot_id;

        if (derived === 'upcoming' && !visit?.entered_at) {
          const minsUntilStart = (new Date(r.start_at).getTime() - nowMs) / 60_000;
          for (const lead of leadTimes) {
            if (minsUntilStart > 0 && minsUntilStart <= lead) {
              const key = `starts-${row.id}-${lead}`;
              const title = `Starts in ${Math.max(1, Math.round(minsUntilStart))} min · ${slotLabel}`;
              const message = `Reservation ${r.id} on bay ${slotLabel} begins at ${formatCampusTime(r.start_at)}.`;
              const ins = await pool.query(
                `INSERT INTO notifications (user_id, type, title, message, reservation_id, slot_id, dedupe_key)
                 VALUES ($1, 'starts_soon', $2, $3, $4, $5, $6)
                 ON CONFLICT (dedupe_key) DO NOTHING
                 RETURNING *`,
                [user.id, title, message, row.id, row.slot_id, key],
              );
              if (ins.rows[0]) {
                newlyCreated.push({
                  id: ins.rows[0].id,
                  user_id: user.id,
                  type: 'starts_soon',
                  title,
                  message,
                  reservation_id: r.id,
                  slot_id: row.slot_id,
                  dedupe_key: key,
                  created_at: toIso(ins.rows[0].created_at),
                  read_at: null,
                });
              }
            }
          }
        }

        if (derived === 'active' && visit?.entered_at && !visit.exited_at) {
          const minsUntilEnd = (new Date(r.end_at).getTime() - nowMs) / 60_000;
          if (minsUntilEnd > 0 && minsUntilEnd <= 15) {
            const key = `ends-${row.id}-15`;
            const title = `Ending in ${Math.max(1, Math.round(minsUntilEnd))} min · ${slotLabel}`;
            const message = `Your stay in bay ${slotLabel} ends at ${formatCampusTime(r.end_at)}. Extend if needed.`;
            const ins = await pool.query(
              `INSERT INTO notifications (user_id, type, title, message, reservation_id, slot_id, dedupe_key)
               VALUES ($1, 'ends_soon', $2, $3, $4, $5, $6)
               ON CONFLICT (dedupe_key) DO NOTHING
               RETURNING *`,
              [user.id, title, message, row.id, row.slot_id, key],
            );
            if (ins.rows[0]) {
              newlyCreated.push({
                id: ins.rows[0].id,
                user_id: user.id,
                type: 'ends_soon',
                title,
                message,
                reservation_id: r.id,
                slot_id: row.slot_id,
                dedupe_key: key,
                created_at: toIso(ins.rows[0].created_at),
                read_at: null,
              });
            }
          }
        }
      }
    }

    const notifications = await this.listNotifications(user.id);
    return { notifications, newly_created: newlyCreated };
  }

  public async markNotificationRead(userId: string, notificationId: string): Promise<void> {
    await this.init();
    await getPool().query(
      `UPDATE notifications SET read_at = now() WHERE id::text = $1 AND user_id = $2 AND read_at IS NULL`,
      [notificationId, userId],
    );
  }

  public async markAllNotificationsRead(userId: string): Promise<void> {
    await this.init();
    await getPool().query(
      `UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL`,
      [userId],
    );
  }

  public async getOpsBoard(attendantId: string): Promise<OpsBoardPayload> {
    await this.sweep();
    const pool = getPool();
    const graceMin = await this.getGraceMinutes();
    const attendant = await this.findUserById(attendantId);
    const nowMs = Date.now();

    const [zonesR, slotsR, resR, visR, usersR, vehsR, audR, mapSnap] = await Promise.all([
      pool.query<ZoneRow>(`SELECT * FROM zones`),
      pool.query<SlotRow>(`SELECT * FROM slots`),
      pool.query<ReservationRow>(`SELECT * FROM reservations`),
      pool.query<VisitRow & { reservation_code: string }>(
        `SELECT v.*, r.reservation_code FROM visits v JOIN reservations r ON r.id = v.reservation_id`,
      ),
      pool.query<ProfileRow>(`SELECT * FROM profiles`),
      pool.query(`SELECT * FROM vehicles`),
      pool.query(
        `SELECT a.*, r.reservation_code, r.slot_id
         FROM reservation_audit a
         JOIN reservations r ON r.id = a.reservation_id
         ORDER BY a.created_at DESC LIMIT 15`,
      ),
      this.getMapSnapshot(nowMs, attendant ?? undefined),
    ]);

    const zoneById = new Map(zonesR.rows.map((z) => [z.id, mapZone(z)]));
    const slotById = new Map(slotsR.rows.map((s) => [s.id, mapSlot(s)]));
    const userById = new Map(usersR.rows.map((u) => [u.id, u]));
    const vehicleById = new Map(vehsR.rows.map((v) => [v.id, mapVehicle(v)]));
    const visitByResUuid = new Map(
      visR.rows.map((v) => [v.reservation_id, mapVisit(v, v.reservation_code)]),
    );
    const resByUuid = new Map(resR.rows.map((r) => [r.id, r]));

    const arrivalsQueue: OpsArrivalItem[] = resR.rows
      .map((row) => {
        const r = mapReservation(row);
        const visit = visitByResUuid.get(row.id) ?? null;
        const derived = deriveReservationStatus(r, visit, nowMs, graceMin);
        if (visit?.entered_at || !isBlockingStatus(derived)) return null;
        const minsToStart = (new Date(r.start_at).getTime() - nowMs) / 60_000;
        if (minsToStart > 90) return null;
        const slot = slotById.get(row.slot_id)!;
        const zone = zoneById.get(slot.zone_id)!;
        const driver = row.user_id ? userById.get(row.user_id) : undefined;
        const vehicle = row.vehicle_id ? vehicleById.get(row.vehicle_id) ?? null : null;
        const entryCheck = canAttendantRecordEntry(r, visit, nowMs);
        return {
          reservation: { ...r, derived_status: derived },
          slot,
          zone,
          driver_name: driver?.display_name ?? 'Campus Driver',
          campus_id: driver?.campus_id ?? '',
          vehicle,
          minutes_to_start: Math.round(minsToStart),
          can_record_entry: entryCheck.allowed,
          entry_block_reason: entryCheck.reason ?? null,
        };
      })
      .filter((x): x is OpsArrivalItem => x !== null)
      .sort((a, b) => a.minutes_to_start - b.minutes_to_start);

    const insideNow: OpsInsideItem[] = visR.rows
      .filter((v) => v.entered_at && !v.exited_at)
      .map((vRow) => {
        const resRow = resByUuid.get(vRow.reservation_id)!;
        const visit = mapVisit(vRow, resRow.reservation_code);
        const r = mapReservation(resRow, visit, nowMs, graceMin);
        const slot = slotById.get(resRow.slot_id)!;
        const zone = zoneById.get(slot.zone_id)!;
        const driver = resRow.user_id ? userById.get(resRow.user_id) : undefined;
        const vehicle = resRow.vehicle_id ? vehicleById.get(resRow.vehicle_id) ?? null : null;
        const durationMinutes = Math.max(
          1,
          Math.round((nowMs - new Date(visit.entered_at).getTime()) / 60_000),
        );
        const overstayMinutes = Math.max(
          0,
          Math.round((nowMs - new Date(r.end_at).getTime()) / 60_000),
        );
        return {
          visit,
          reservation: r,
          slot,
          zone,
          driver_name: driver?.display_name ?? 'Campus Driver',
          campus_id: driver?.campus_id ?? '',
          vehicle,
          duration_minutes: durationMinutes,
          overstay_minutes: overstayMinutes,
          is_overstay: overstayMinutes > 0,
        };
      })
      .sort((a, b) => b.overstay_minutes - a.overstay_minutes);

    const noShowsToday = resR.rows.filter((row) => {
      const r = mapReservation(row);
      const v = visitByResUuid.get(row.id);
      return (
        deriveReservationStatus(r, v, nowMs, graceMin) === 'no_show' &&
        nowMs - new Date(r.start_at).getTime() < 24 * 60 * 60_000
      );
    }).length;

    const recentActivity = audR.rows.map((a) => ({
      id: a.id,
      reservation_id: a.reservation_code,
      actor_id: a.actor_id ?? 'system',
      actor_role: a.actor_role,
      action: a.action,
      old_values: a.old_values,
      new_values: a.new_values,
      created_at: toIso(a.created_at),
      slot_label: slotById.get(a.slot_id)?.label ?? null,
    }));

    return {
      kpis: {
        free_slots: mapSnap.stats.available,
        total_slots: mapSnap.stats.total,
        expected_arrivals_60m: arrivalsQueue.filter((a) => a.minutes_to_start <= 60).length,
        inside_now: insideNow.length,
        overstays: insideNow.filter((i) => i.is_overstay).length,
        no_shows_today: noShowsToday,
        active_zones: zonesR.rows.length,
      },
      arrivalsQueue,
      insideNow,
      recentActivity,
    };
  }

  public async listOpsReservations() {
    await this.sweep();
    const pool = getPool();
    const graceMin = await this.getGraceMinutes();
    const nowMs = Date.now();
    const [zonesR, slotsR, resR, visR, usersR, vehsR] = await Promise.all([
      pool.query<ZoneRow>(`SELECT * FROM zones`),
      pool.query<SlotRow>(`SELECT * FROM slots`),
      pool.query<ReservationRow>(`SELECT * FROM reservations ORDER BY start_at DESC`),
      pool.query<VisitRow & { reservation_code: string }>(
        `SELECT v.*, r.reservation_code FROM visits v JOIN reservations r ON r.id = v.reservation_id`,
      ),
      pool.query<ProfileRow>(`SELECT * FROM profiles`),
      pool.query(`SELECT * FROM vehicles`),
    ]);

    const zoneById = new Map(zonesR.rows.map((z) => [z.id, mapZone(z)]));
    const slotById = new Map(slotsR.rows.map((s) => [s.id, mapSlot(s)]));
    const userById = new Map(usersR.rows.map((u) => [u.id, u]));
    const vehicleById = new Map(vehsR.rows.map((v) => [v.id, mapVehicle(v)]));
    const visitByResUuid = new Map(
      visR.rows.map((v) => [v.reservation_id, mapVisit(v, v.reservation_code)]),
    );

    return resR.rows.map((row) => {
      const visit = visitByResUuid.get(row.id) ?? null;
      const r = mapReservation(row, visit, nowMs, graceMin);
      const slot = slotById.get(row.slot_id)!;
      const zone = zoneById.get(slot.zone_id)!;
      const driver = row.user_id ? userById.get(row.user_id) : undefined;
      const vehicle = row.vehicle_id ? vehicleById.get(row.vehicle_id) ?? null : null;
      const derived_status = r.status;
      const entryCheck = canAttendantRecordEntry(r, visit, nowMs);
      return {
        ...r,
        derived_status,
        slot,
        zone,
        driver_name: driver?.display_name ?? 'Deleted User',
        campus_id: driver?.campus_id ?? '',
        vehicle,
        visit,
        can_record_entry: entryCheck.allowed,
        entry_block_reason: entryCheck.reason ?? null,
      };
    });
  }

  public async listOpsHistory() {
    await this.sweep();
    const rows = await this.listOpsReservations();
    const nowMs = Date.now();
    return rows.map((r) => {
      const plannedMinutes = Math.round(
        (new Date(r.end_at).getTime() - new Date(r.start_at).getTime()) / 60_000,
      );
      const actualMinutes = r.visit?.entered_at
        ? Math.round(
            ((r.visit.exited_at ? new Date(r.visit.exited_at).getTime() : nowMs) -
              new Date(r.visit.entered_at).getTime()) /
              60_000,
          )
        : 0;
      const overstay = Boolean(
        r.visit?.entered_at &&
          (r.visit.exited_at ? new Date(r.visit.exited_at).getTime() : nowMs) >
            new Date(r.end_at).getTime(),
      );
      return {
        reservation_id: r.id,
        slot_id: r.slot_id,
        slot_label: r.slot.label,
        zone_id: r.zone.id,
        zone_code: r.zone.code,
        driver_name: r.driver_name,
        campus_id: r.campus_id,
        plate_number: r.visit?.plate_number ?? r.vehicle?.plate_number ?? '',
        vehicle_type: r.visit?.vehicle_type ?? r.vehicle?.type ?? null,
        start_at: r.start_at,
        end_at: r.end_at,
        entered_at: r.visit?.entered_at ?? null,
        exited_at: r.visit?.exited_at ?? null,
        status: r.derived_status,
        planned_minutes: plannedMinutes,
        actual_minutes: actualMinutes,
        overstay,
      };
    });
  }

  public async findOpsRecords(query: string) {
    await this.sweep();
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const rows = await this.listOpsReservations();
    const nowMs = Date.now();

    return rows
      .filter((r) => {
        const plate = (r.visit?.plate_number ?? r.vehicle?.plate_number ?? '').toLowerCase();
        const hay = [
          r.id.toLowerCase(),
          r.slot.label.toLowerCase(),
          r.zone.code.toLowerCase(),
          r.driver_name.toLowerCase(),
          r.campus_id.toLowerCase(),
          plate,
        ];
        return hay.some((h) => h.includes(q));
      })
      .slice(0, 20)
      .map((r) => {
        const check = canAttendantRecordEntry(r, r.visit, nowMs);
        return {
          reservation: { ...r, derived_status: r.derived_status },
          slot: r.slot,
          zone: r.zone,
          driver_name: r.driver_name,
          campus_id: r.campus_id,
          vehicle: r.vehicle,
          visit: r.visit,
          can_record_entry: check.allowed,
          entry_block_reason: check.reason ?? null,
          can_record_exit: Boolean(r.visit?.entered_at && !r.visit.exited_at),
        };
      });
  }

  public async recordEntry(
    attendantId: string,
    params: {
      reservation_id: string;
      plate_number?: string;
      vehicle_type?: VehicleType;
    },
  ): Promise<{ visit: Visit; reservation: Reservation }> {
    await this.sweep();
    const graceMin = await this.getGraceMinutes();
    return withTransaction(async (client) => {
      const resR = await client.query<ReservationRow>(
        `SELECT * FROM reservations WHERE reservation_code = $1 OR id::text = $1 FOR UPDATE`,
        [params.reservation_id],
      );
      const row = resR.rows[0];
      if (!row) throw new RepoError(404, 'Reservation not found.');

      const visR = await client.query<VisitRow>(
        `SELECT * FROM visits WHERE reservation_id = $1`,
        [row.id],
      );
      const existingVisit = visR.rows[0]
        ? mapVisit(visR.rows[0], row.reservation_code)
        : undefined;
      const mappedRes = mapReservation(row);
      const check = canAttendantRecordEntry(mappedRes, existingVisit, Date.now());
      if (!check.allowed) {
        throw new RepoError(400, check.reason ?? 'Entry cannot be recorded.');
      }

      const slotR = await client.query<SlotRow>(`SELECT * FROM slots WHERE id = $1`, [row.slot_id]);
      const slot = mapSlot(slotR.rows[0]);
      const vehR = row.vehicle_id
        ? await client.query(`SELECT * FROM vehicles WHERE id = $1`, [row.vehicle_id])
        : { rows: [] };
      const vehicle = vehR.rows[0] ? mapVehicle(vehR.rows[0]) : null;

      const plate =
        typeof params.plate_number === 'string' && params.plate_number.trim()
          ? params.plate_number.trim().toUpperCase()
          : vehicle?.plate_number ?? null;
      const vType =
        params.vehicle_type ?? vehicle?.type ?? (slot.type === 'bike' ? 'motorbike' : 'sedan');
      const vColour = vehicle?.colour ?? '#168BFF';

      let insertedVisit: VisitRow;
      try {
        const vIns = await client.query<VisitRow>(
          `INSERT INTO visits (
            reservation_id, entered_at, plate_number, vehicle_type, vehicle_colour, recorded_by
          ) VALUES ($1, now(), $2, $3, $4, $5)
          RETURNING *`,
          [row.id, plate, vType, vColour, attendantId],
        );
        insertedVisit = vIns.rows[0];
      } catch (err: unknown) {
        const pgErr = err as { code?: string };
        if (pgErr?.code === '23505') {
          throw new RepoError(400, 'Vehicle is already recorded inside.');
        }
        throw err;
      }

      await client.query(`UPDATE reservations SET updated_at = now() WHERE id = $1`, [row.id]);
      await client.query(
        `INSERT INTO reservation_audit (reservation_id, actor_id, actor_role, action, old_values, new_values)
         VALUES ($1, $2, 'attendant', 'entry_recorded', NULL, $3::jsonb)`,
        [
          row.id,
          attendantId,
          JSON.stringify({
            visit_id: insertedVisit.id,
            plate_number: plate,
            entered_at: toIso(insertedVisit.entered_at),
          }),
        ],
      );

      if (row.user_id) {
        await client.query(
          `INSERT INTO notifications (user_id, type, title, message, reservation_id, slot_id, dedupe_key)
           VALUES ($1, 'entry', $2, $3, $4, $5, $6)
           ON CONFLICT (dedupe_key) DO NOTHING`,
          [
            row.user_id,
            `Vehicle entered bay ${slot.label}`,
            `Attendant recorded entry for ${row.reservation_code} at ${formatCampusTime(toIso(insertedVisit.entered_at))}.`,
            row.id,
            slot.id,
            `entry-${row.id}`,
          ],
        );
      }

      const visit = mapVisit(insertedVisit, row.reservation_code);
      return {
        visit,
        reservation: {
          ...mappedRes,
          status: deriveReservationStatus(mappedRes, visit, Date.now(), graceMin),
        },
      };
    });
  }

  public async recordExit(
    attendantId: string,
    reservationIdOrCode: string,
  ): Promise<{ visit: Visit; reservation: Reservation }> {
    await this.sweep();
    return withTransaction(async (client) => {
      const resR = await client.query<ReservationRow>(
        `SELECT * FROM reservations WHERE reservation_code = $1 OR id::text = $1 FOR UPDATE`,
        [reservationIdOrCode],
      );
      const row = resR.rows[0];
      if (!row) throw new RepoError(404, 'Reservation not found.');

      const visR = await client.query<VisitRow>(
        `UPDATE visits
         SET exited_at = now(), exit_recorded_by = $1
         WHERE reservation_id = $2 AND exited_at IS NULL
         RETURNING *`,
        [attendantId, row.id],
      );
      if (!visR.rows[0]) {
        throw new RepoError(400, 'No active inside visit found for this reservation.');
      }
      const updatedVisit = visR.rows[0];

      const upRes = await client.query<ReservationRow>(
        `UPDATE reservations SET status = 'completed', updated_at = now() WHERE id = $1 RETURNING *`,
        [row.id],
      );
      const slotR = await client.query<SlotRow>(`SELECT * FROM slots WHERE id = $1`, [row.slot_id]);
      const slot = mapSlot(slotR.rows[0]);

      await client.query(
        `INSERT INTO reservation_audit (reservation_id, actor_id, actor_role, action, old_values, new_values)
         VALUES ($1, $2, 'attendant', 'exit_recorded', '{"exited_at":null}'::jsonb, $3::jsonb)`,
        [
          row.id,
          attendantId,
          JSON.stringify({
            visit_id: updatedVisit.id,
            exited_at: toIso(updatedVisit.exited_at),
          }),
        ],
      );

      if (row.user_id) {
        await client.query(
          `INSERT INTO notifications (user_id, type, title, message, reservation_id, slot_id, dedupe_key)
           VALUES ($1, 'exit', $2, $3, $4, $5, $6)
           ON CONFLICT (dedupe_key) DO NOTHING`,
          [
            row.user_id,
            `Vehicle exited bay ${slot.label}`,
            `Attendant recorded exit from ${slot.label} at ${formatCampusTime(toIso(updatedVisit.exited_at))}.`,
            row.id,
            slot.id,
            `exit-${row.id}`,
          ],
        );
      }

      const exitVisit = mapVisit(updatedVisit, row.reservation_code);
      return {
        visit: exitVisit,
        reservation: mapReservation(upRes.rows[0], exitVisit),
      };
    });
  }

  public async toggleSlotBlocked(
    slotId: string,
    isBlocked: boolean,
    reason?: string | null,
  ): Promise<Slot> {
    await this.init();
    const { rows } = await getPool().query<SlotRow>(
      `UPDATE slots
       SET is_blocked = $1,
           blocked_reason = $2
       WHERE id::text = $3
       RETURNING *`,
      [isBlocked, isBlocked ? reason ?? 'Manual attendant override' : null, slotId],
    );
    if (!rows[0]) throw new RepoError(404, 'Slot not found.');
    return mapSlot(rows[0]);
  }

  public async getOpsShiftSummary(attendant: Profile) {
    await this.sweep();
    const board = await this.getOpsBoard(attendant.id);
    const pool = getPool();
    const { rows } = await pool.query(
      `SELECT a.*, r.reservation_code
       FROM reservation_audit a
       JOIN reservations r ON r.id = a.reservation_id
       WHERE a.actor_id = $1 AND a.created_at > now() - interval '12 hours'
       ORDER BY a.created_at DESC`,
      [attendant.id],
    );

    return {
      attendant_name: attendant.display_name,
      staff_id: attendant.staff_id,
      assigned_lot: attendant.assigned_lot,
      shift_started_at: attendant.last_sign_in_at ?? new Date().toISOString(),
      entries_recorded: rows.filter((a) => a.action === 'entry_recorded').length,
      exits_recorded: rows.filter((a) => a.action === 'exit_recorded').length,
      active_overstays: board.kpis.overstays,
      no_shows: board.kpis.no_shows_today,
      recent_actions: rows.slice(0, 12).map((a) => ({
        id: a.id,
        reservation_id: a.reservation_code,
        actor_id: a.actor_id,
        actor_role: a.actor_role,
        action: a.action,
        old_values: a.old_values,
        new_values: a.new_values,
        created_at: toIso(a.created_at),
      })),
    };
  }

  public async resetDemoData(): Promise<void> {
    await this.init();
    await resetPostgresDemoData(getPool());
  }

  public async getAiContext(user?: Profile) {
    const snap = await this.getMapSnapshot(Date.now(), user);
    const zoneSummary = snap.zones
      .map((z) => {
        const zs = snap.slots.filter((s) => s.zone.id === z.id);
        const free = zs.filter((s) => s.state === 'available').length;
        return `${z.code} (${z.label}): ${free}/${zs.length} free`;
      })
      .join('; ');
    let upcomingCount = 0;
    if (user?.role === 'driver') {
      const resList = await this.listDriverReservations(user.id);
      upcomingCount = resList.filter((r) => r.derived_status === 'upcoming').length;
    }
    return {
      total: snap.stats.total,
      available: snap.stats.available,
      reserved: snap.stats.reserved,
      occupied: snap.stats.occupied,
      zoneSummary,
      upcomingCount,
    };
  }
}
