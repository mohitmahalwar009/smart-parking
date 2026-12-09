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
  type UserPreferences,
  type UserRole,
  type Vehicle,
  type VehicleType,
  type Visit,
  canAttendantRecordEntry,
  computeSmartSuggestions,
  deriveReservationStatus,
  formatCampusTime,
  intervalsOverlap,
  isBlockingStatus,
  isVehicleCompatibleWithSlot,
} from '../src/shared/parking.ts';
import {
  type AuthSessionUser,
  type OpsArrivalItem,
  type OpsBoardPayload,
  type OpsInsideItem,
  type ParkingRepository,
  RepoError,
} from './repository.ts';
import { type StoredUser, store } from './store.ts';

export class DemoRepository implements ParkingRepository {
  public readonly mode = 'demo' as const;
  private authEvents: Array<{
    userId: string | null;
    emailHash: string;
    event: string;
    ip: string | null;
    createdAt: number;
  }> = [];
  private minTokenIat = new Map<string, number>();

  public async init(): Promise<void> {
    store.syncDerivedStatuses();
  }

  public async sweep(): Promise<void> {
    store.syncDerivedStatuses();
  }

  private toAuthUser(u: StoredUser): AuthSessionUser {
    return {
      ...u,
      min_token_iat: this.minTokenIat.get(u.id) ?? 0,
    };
  }

  public async findUserById(id: string): Promise<AuthSessionUser | null> {
    const u = store.getState().users.find((x) => x.id === id && !x.disabled);
    return u ? this.toAuthUser(u) : null;
  }

  public async findUserByEmail(email: string): Promise<AuthSessionUser | null> {
    const norm = email.trim().toLowerCase();
    const u = store.getState().users.find((x) => x.email.toLowerCase() === norm);
    return u ? this.toAuthUser(u) : null;
  }

  public async getLoginLockRemainingSeconds(emailHash: string): Promise<number> {
    const now = Date.now();
    let lastOk = 0;
    for (const ev of this.authEvents) {
      if (ev.emailHash === emailHash && ev.event === 'login_success' && ev.createdAt > lastOk) {
        lastOk = ev.createdAt;
      }
    }
    const recentFails = this.authEvents
      .filter(
        (ev) =>
          ev.emailHash === emailHash &&
          ev.event === 'login_failed' &&
          ev.createdAt > lastOk &&
          now - ev.createdAt <= 5 * 60_000,
      )
      .sort((a, b) => b.createdAt - a.createdAt);
    if (recentFails.length < 5) return 0;
    const rem = Math.ceil((recentFails[0].createdAt + 30_000 - now) / 1000);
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
    this.authEvents.push({
      userId: params.userId ?? null,
      emailHash: params.emailHash,
      event: params.event,
      ip: params.ip ?? null,
      createdAt: Date.now(),
    });
  }

  public async markLastSignIn(userId: string): Promise<void> {
    const u = store.getState().users.find((x) => x.id === userId);
    if (u) {
      u.last_sign_in_at = new Date().toISOString();
      store.save();
    }
  }

  public async createDriverAccount(params: {
    display_name: string;
    email: string;
    password_hash: string;
    phone: string;
    campus_id: string;
    preferences: UserPreferences;
  }): Promise<Profile> {
    const db = store.getState();
    const norm = params.email.trim().toLowerCase();
    if (db.users.some((u) => u.email.toLowerCase() === norm)) {
      throw new RepoError(409, 'An account with that email already exists.');
    }
    const newUser: StoredUser = {
      id: `usr-${crypto.randomUUID().slice(0, 8)}`,
      role: 'driver',
      display_name: params.display_name,
      email: norm,
      phone: params.phone,
      campus_id: params.campus_id,
      staff_id: '',
      assigned_lot: '',
      department: '',
      avatar_url: null,
      avatar_colour: '#168BFF',
      preferences: params.preferences,
      created_at: new Date().toISOString(),
      last_sign_in_at: new Date().toISOString(),
      password_hash: params.password_hash,
    };
    db.users.push(newUser);
    store.save();
    return store.sanitizeUser(newUser);
  }

  public async createResetToken(
    userId: string,
    tokenHash: string,
    expiresAtIso: string,
  ): Promise<void> {
    const db = store.getState();
    db.reset_tokens.push({
      token: tokenHash,
      user_id: userId,
      expires_at: expiresAtIso,
      used: false,
    });
    store.save();
  }

  public async consumeResetToken(tokenHash: string, newPasswordHash: string): Promise<void> {
    const db = store.getState();
    const record = db.reset_tokens.find(
      (t) => t.token === tokenHash && !t.used && new Date(t.expires_at).getTime() > Date.now(),
    );
    if (!record) {
      throw new RepoError(400, 'This reset token is invalid or has expired.');
    }
    const user = db.users.find((u) => u.id === record.user_id);
    if (!user) throw new RepoError(400, 'Account not found.');
    user.password_hash = newPasswordHash;
    record.used = true;
    store.save();
  }

  public async updatePassword(userId: string, newPasswordHash: string): Promise<void> {
    const user = store.getState().users.find((u) => u.id === userId);
    if (!user) throw new RepoError(404, 'Account not found.');
    user.password_hash = newPasswordHash;
    store.save();
  }

  public async revokeAllSessions(userId: string, minIatMs: number): Promise<void> {
    this.minTokenIat.set(userId, minIatMs);
  }

  public async getMinTokenIat(userId: string): Promise<number> {
    return this.minTokenIat.get(userId) ?? 0;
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
    const db = store.getState();
    const user = db.users.find((u) => u.id === userId);
    if (!user) throw new RepoError(404, 'Account not found.');

    if (typeof patch.display_name === 'string') user.display_name = patch.display_name;
    if (typeof patch.phone === 'string') user.phone = patch.phone;
    if (typeof patch.campus_id === 'string' && user.role === 'driver') {
      user.campus_id = patch.campus_id;
    }
    if (typeof patch.department === 'string') user.department = patch.department;
    if (typeof patch.email === 'string' && patch.email.toLowerCase() !== user.email.toLowerCase()) {
      const nextEmail = patch.email.trim().toLowerCase();
      if (db.users.some((u) => u.id !== user.id && u.email.toLowerCase() === nextEmail)) {
        throw new RepoError(409, 'That email address is already in use.');
      }
      user.email = nextEmail;
    }
    if (patch.avatar_url === null) user.avatar_url = null;
    else if (typeof patch.avatar_url === 'string') user.avatar_url = patch.avatar_url;
    if (patch.preferences) {
      user.preferences = { ...user.preferences, ...patch.preferences };
    }
    store.save();
    return store.sanitizeUser(user);
  }

  public async exportDriverData(userId: string): Promise<Record<string, unknown>> {
    const db = store.getState();
    const user = db.users.find((u) => u.id === userId);
    if (!user) throw new RepoError(404, 'Account not found.');
    const myResIds = new Set(db.reservations.filter((r) => r.user_id === userId).map((r) => r.id));
    return {
      exported_at: new Date().toISOString(),
      profile: store.sanitizeUser(user),
      vehicles: db.vehicles.filter((v) => v.user_id === userId),
      favourites: db.favourites.filter((f) => f.user_id === userId),
      reservations: db.reservations.filter((r) => r.user_id === userId),
      visits: db.visits.filter((v) => myResIds.has(v.reservation_id)),
      notifications: db.notifications.filter((n) => n.user_id === userId),
      audit: db.audit.filter((a) => myResIds.has(a.reservation_id)),
    };
  }

  public async deleteDriverAccount(userId: string): Promise<void> {
    const db = store.getState();
    db.vehicles = db.vehicles.filter((v) => v.user_id !== userId);
    db.favourites = db.favourites.filter((f) => f.user_id !== userId);
    db.notifications = db.notifications.filter((n) => n.user_id !== userId);
    for (const r of db.reservations) {
      if (r.user_id === userId) {
        if (r.status === 'upcoming' || r.status === 'active') r.status = 'cancelled';
        r.user_id = 'deleted-user';
      }
    }
    db.users = db.users.filter((u) => u.id !== userId);
    store.save();
  }

  public async getMyAudit(userId: string, role: UserRole): Promise<AuditEntry[]> {
    const db = store.getState();
    if (role === 'attendant') {
      return db.audit.filter((a) => a.actor_id === userId).slice(0, 50);
    }
    const myResIds = new Set(db.reservations.filter((r) => r.user_id === userId).map((r) => r.id));
    return db.audit
      .filter((a) => a.actor_id === userId || myResIds.has(a.reservation_id))
      .slice(0, 50);
  }

  public async getMapSnapshot(atMs: number, viewer?: Profile) {
    store.syncDerivedStatuses();
    const db = store.getState();
    const zoneById = new Map(db.zones.map((z) => [z.id, z]));
    const userById = new Map(db.users.map((u) => [u.id, u]));
    const vehicleById = new Map(db.vehicles.map((v) => [v.id, v]));
    const visitByResId = new Map(db.visits.map((v) => [v.reservation_id, v]));

    const favSlots = new Set(
      viewer ? db.favourites.filter((f) => f.user_id === viewer.id && f.slot_id).map((f) => f.slot_id!) : [],
    );
    const favZones = new Set(
      viewer ? db.favourites.filter((f) => f.user_id === viewer.id && f.zone_id).map((f) => f.zone_id!) : [],
    );

    const isPreview = Math.abs(atMs - Date.now()) > 120_000;
    const atIso = new Date(atMs).toISOString();
    const atPlusOneIso = new Date(atMs + 1000).toISOString();

    const snapshots: MapSlotSnapshot[] = db.slots.map((slot) => {
      const zone = zoneById.get(slot.zone_id)!;
      const slotReservations = db.reservations.filter((r) => r.slot_id === slot.id);

      let activeVisitRes: Reservation | undefined;
      let activeWindowRes: Reservation | undefined;
      let nextUpcomingRes: Reservation | undefined;

      for (const r of slotReservations) {
        const visit = visitByResId.get(r.id);
        const derived = deriveReservationStatus(r, visit, atMs);
        if (!isBlockingStatus(derived)) continue;

        if (!isPreview && visit && visit.entered_at && !visit.exited_at) {
          activeVisitRes = r;
          break;
        }
        if (intervalsOverlap(r.start_at, r.end_at, atIso, atPlusOneIso)) {
          activeWindowRes = r;
        } else if (new Date(r.start_at).getTime() > atMs) {
          if (
            !nextUpcomingRes ||
            new Date(r.start_at).getTime() < new Date(nextUpcomingRes.start_at).getTime()
          ) {
            nextUpcomingRes = r;
          }
        }
      }

      const chosenRes = activeVisitRes ?? activeWindowRes ?? null;
      const visit = chosenRes ? visitByResId.get(chosenRes.id) ?? null : null;
      const derivedStatus: ReservationStatus | null = chosenRes
        ? deriveReservationStatus(chosenRes, visit, atMs)
        : null;

      let state: MapSlotSnapshot['state'] = 'available';
      if (slot.manual_occupied && !isPreview) {
        state = 'occupied';
      } else if (!isPreview && visit && visit.entered_at && !visit.exited_at) {
        state = 'occupied';
      } else if (chosenRes && derivedStatus && isBlockingStatus(derivedStatus)) {
        state = 'reserved';
      } else if (!isPreview && nextUpcomingRes) {
        const minsToStart = (new Date(nextUpcomingRes.start_at).getTime() - atMs) / 60_000;
        if (minsToStart <= 45 && minsToStart >= 0) {
          state = 'reserved';
        }
      }

      const displayRes = chosenRes ?? (state === 'reserved' ? nextUpcomingRes ?? null : null);
      const displayVisit = displayRes ? visitByResId.get(displayRes.id) ?? null : null;
      const displayDerived = displayRes ? deriveReservationStatus(displayRes, displayVisit, atMs) : null;
      const displayVehicle = displayRes?.vehicle_id
        ? vehicleById.get(displayRes.vehicle_id) ?? null
        : null;
      const displayUser = displayRes ? userById.get(displayRes.user_id) : undefined;

      const isMine = Boolean(viewer && displayRes && displayRes.user_id === viewer.id);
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
          id: displayRes.id,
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

    return {
      timestamp: new Date(atMs).toISOString(),
      is_preview: isPreview,
      zones: db.zones,
      slots: snapshots,
      stats: {
        total: snapshots.length,
        available: snapshots.filter((s) => s.state === 'available').length,
        reserved: snapshots.filter((s) => s.state === 'reserved').length,
        occupied: snapshots.filter((s) => s.state === 'occupied').length,
        zones_count: db.zones.length,
      },
    };
  }

  public async listDriverReservations(userId: string) {
    store.syncDerivedStatuses();
    const db = store.getState();
    const slotById = new Map(db.slots.map((s) => [s.id, s]));
    const zoneById = new Map(db.zones.map((z) => [z.id, z]));
    const vehicleById = new Map(db.vehicles.map((v) => [v.id, v]));
    const visitByResId = new Map(db.visits.map((v) => [v.reservation_id, v]));
    const nowMs = Date.now();

    return db.reservations
      .filter((r) => r.user_id === userId)
      .sort((a, b) => new Date(b.start_at).getTime() - new Date(a.start_at).getTime())
      .map((r) => {
        const slot = slotById.get(r.slot_id) ?? null;
        const zone = slot ? zoneById.get(slot.zone_id) ?? null : null;
        const vehicle = r.vehicle_id ? vehicleById.get(r.vehicle_id) ?? null : null;
        const visit = visitByResId.get(r.id) ?? null;
        return {
          ...r,
          derived_status: deriveReservationStatus(r, visit, nowMs),
          slot,
          zone,
          vehicle,
          visit,
          audit: db.audit.filter((a) => a.reservation_id === r.id),
        };
      });
  }

  public async getDriverReservationById(userId: string, reservationIdOrCode: string) {
    store.syncDerivedStatuses();
    const db = store.getState();
    const r = db.reservations.find((x) => x.id === reservationIdOrCode);
    if (!r) throw new RepoError(404, 'Reservation not found.');
    if (r.user_id !== userId) throw new RepoError(403, 'You do not have access to this reservation.');
    const slot = db.slots.find((s) => s.id === r.slot_id) ?? null;
    const zone = slot ? db.zones.find((z) => z.id === slot.zone_id) ?? null : null;
    const vehicle = r.vehicle_id ? db.vehicles.find((v) => v.id === r.vehicle_id) ?? null : null;
    const visit = db.visits.find((v) => v.reservation_id === r.id) ?? null;
    return {
      ...r,
      derived_status: deriveReservationStatus(r, visit),
      slot,
      zone,
      vehicle,
      visit,
      audit: db.audit.filter((a) => a.reservation_id === r.id),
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
    store.syncDerivedStatuses();
    const db = store.getState();
    const user = db.users.find((u) => u.id === userId);
    const vehicle = params.vehicle_id
      ? db.vehicles.find((v) => v.id === params.vehicle_id && v.user_id === userId)
      : null;
    const favSlots = new Set(
      db.favourites.filter((f) => f.user_id === userId && f.slot_id).map((f) => f.slot_id!),
    );
    const favZones = new Set(
      db.favourites.filter((f) => f.user_id === userId && f.zone_id).map((f) => f.zone_id!),
    );
    const pastSlotCounts = new Map<string, number>();
    const pastZoneCounts = new Map<string, number>();
    const slotZoneMap = new Map(db.slots.map((s) => [s.id, s.zone_id]));
    for (const r of db.reservations) {
      if (r.user_id === userId && r.status === 'completed') {
        pastSlotCounts.set(r.slot_id, (pastSlotCounts.get(r.slot_id) ?? 0) + 1);
        const zId = slotZoneMap.get(r.slot_id);
        if (zId) pastZoneCounts.set(zId, (pastZoneCounts.get(zId) ?? 0) + 1);
      }
    }
    return computeSmartSuggestions({
      slots: db.slots,
      zones: db.zones,
      reservations: db.reservations,
      visitsByResId: new Map(db.visits.map((v) => [v.reservation_id, v])),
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
    params: { slot_id: string; vehicle_id?: string | null; start_at: string; end_at: string },
  ): Promise<Reservation> {
    store.syncDerivedStatuses();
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

    const db = store.getState();
    const slot = db.slots.find((s) => s.id === params.slot_id);
    if (!slot) throw new RepoError(404, 'Selected slot does not exist.');

    let vehicle = null;
    if (params.vehicle_id) {
      vehicle = db.vehicles.find((v) => v.id === params.vehicle_id && v.user_id === userId) ?? null;
      if (!vehicle) throw new RepoError(400, 'Selected vehicle not found.');
      if (!isVehicleCompatibleWithSlot(vehicle.type, slot.type, vehicle.accessibility_flag)) {
        throw new RepoError(
          400,
          `Bay ${slot.label} (${slot.type}) is not compatible with ${vehicle.nickname} (${vehicle.type}).`,
        );
      }
    }

    const visitByResId = new Map(db.visits.map((v) => [v.reservation_id, v]));
    const conflict = db.reservations.find((r) => {
      if (r.slot_id !== params.slot_id) return false;
      const derived = deriveReservationStatus(r, visitByResId.get(r.id), nowMs);
      if (!isBlockingStatus(derived)) return false;
      return intervalsOverlap(r.start_at, r.end_at, params.start_at, params.end_at);
    });
    if (conflict || slot.manual_occupied) {
      throw new RepoError(
        409,
        `Bay ${slot.label} is unavailable during that time window. Choose another bay or time.`,
      );
    }

    const id = `RES-${Math.floor(1100 + Math.random() * 8800)}`;
    const nowIso = new Date().toISOString();
    const newRes: Reservation = {
      id,
      reservation_code: id,
      slot_id: slot.id,
      user_id: userId,
      vehicle_id: vehicle?.id ?? null,
      start_at: new Date(startMs).toISOString(),
      end_at: new Date(endMs).toISOString(),
      status: startMs <= nowMs ? 'active' : 'upcoming',
      created_at: nowIso,
      updated_at: nowIso,
    };
    db.reservations.unshift(newRes);
    db.audit.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8)}`,
      reservation_id: id,
      actor_id: userId,
      actor_role: 'driver',
      action: 'reservation_created',
      old_values: null,
      new_values: { slot_id: slot.id, start_at: newRes.start_at, end_at: newRes.end_at },
      created_at: nowIso,
    });
    db.notifications.unshift({
      id: `NTF-${crypto.randomUUID().slice(0, 8)}`,
      user_id: userId,
      type: 'created',
      title: `Confirmed bay ${slot.label}`,
      message: `Reserved ${slot.label} from ${formatCampusTime(newRes.start_at)} to ${formatCampusTime(newRes.end_at)}.`,
      reservation_id: id,
      slot_id: slot.id,
      dedupe_key: `created-${id}`,
      created_at: nowIso,
      read_at: null,
    });
    store.save();
    return newRes;
  }

  public async modifyReservation(
    userId: string,
    reservationIdOrCode: string,
    params: { slot_id?: string; start_at?: string; end_at?: string },
  ): Promise<Reservation> {
    store.syncDerivedStatuses();
    const db = store.getState();
    const r = db.reservations.find((x) => x.id === reservationIdOrCode);
    if (!r) throw new RepoError(404, 'Reservation not found.');
    if (r.user_id !== userId) throw new RepoError(403, 'You cannot modify another driver’s reservation.');

    const visit = db.visits.find((v) => v.reservation_id === r.id);
    const nowMs = Date.now();
    const derived = deriveReservationStatus(r, visit, nowMs);
    if (!isBlockingStatus(derived) || visit?.exited_at) {
      throw new RepoError(400, 'Only upcoming or active reservations can be modified.');
    }

    const nextSlotId = params.slot_id ?? r.slot_id;
    const nextStartIso = params.start_at ?? r.start_at;
    const nextEndIso = params.end_at ?? r.end_at;
    const nextStartMs = new Date(nextStartIso).getTime();
    const nextEndMs = new Date(nextEndIso).getTime();
    const origStartMs = new Date(r.start_at).getTime();

    if (Number.isNaN(nextStartMs) || Number.isNaN(nextEndMs) || nextEndMs <= nextStartMs) {
      throw new RepoError(400, 'End time must be after start time.');
    }
    if (derived === 'active' || visit?.entered_at) {
      if (nextStartMs < origStartMs - 1000) {
        throw new RepoError(400, 'Once started, start time cannot move earlier.');
      }
      if (nextSlotId !== r.slot_id && visit?.entered_at) {
        throw new RepoError(400, 'Cannot change bays after vehicle entry has been recorded.');
      }
    } else if (nextStartMs < nowMs - 5 * 60_000) {
      throw new RepoError(400, 'Reservation cannot be moved into the past.');
    }
    if (nextEndMs <= nowMs) {
      throw new RepoError(400, 'New end time must be in the future.');
    }

    const slot = db.slots.find((s) => s.id === nextSlotId);
    if (!slot) throw new RepoError(404, 'Target bay not found.');

    const visitByResId = new Map(db.visits.map((v) => [v.reservation_id, v]));
    const conflict = db.reservations.find((other) => {
      if (other.id === r.id) return false;
      if (other.slot_id !== nextSlotId) return false;
      const otherDerived = deriveReservationStatus(other, visitByResId.get(other.id), nowMs);
      if (!isBlockingStatus(otherDerived)) return false;
      return intervalsOverlap(
        other.start_at,
        other.end_at,
        new Date(nextStartMs).toISOString(),
        new Date(nextEndMs).toISOString(),
      );
    });
    if (conflict) {
      throw new RepoError(409, `Bay ${slot.label} has another reservation during that extended window.`);
    }

    const isPureExtension =
      nextSlotId === r.slot_id &&
      Math.abs(nextStartMs - origStartMs) < 60_000 &&
      nextEndMs > new Date(r.end_at).getTime();
    const oldValues = { slot_id: r.slot_id, start_at: r.start_at, end_at: r.end_at };
    r.slot_id = nextSlotId;
    r.start_at = new Date(nextStartMs).toISOString();
    r.end_at = new Date(nextEndMs).toISOString();
    r.updated_at = new Date(nowMs).toISOString();
    if (isPureExtension) r.extended_count = (r.extended_count ?? 0) + 1;
    else r.modified_count = (r.modified_count ?? 0) + 1;

    db.audit.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8)}`,
      reservation_id: r.id,
      actor_id: userId,
      actor_role: 'driver',
      action: isPureExtension ? 'reservation_extended' : 'reservation_modified',
      old_values: oldValues,
      new_values: { slot_id: r.slot_id, start_at: r.start_at, end_at: r.end_at },
      created_at: r.updated_at,
    });
    db.notifications.unshift({
      id: `NTF-${crypto.randomUUID().slice(0, 8)}`,
      user_id: userId,
      type: isPureExtension ? 'extended' : 'modified',
      title: isPureExtension ? `Extended bay ${slot.label}` : `Updated booking ${r.id}`,
      message: `${slot.label} is now reserved ${formatCampusTime(r.start_at)} – ${formatCampusTime(r.end_at)}.`,
      reservation_id: r.id,
      slot_id: slot.id,
      dedupe_key: `mod-${r.id}-${r.updated_at}`,
      created_at: r.updated_at,
      read_at: null,
    });
    store.save();
    return r;
  }

  public async cancelReservation(userId: string, reservationIdOrCode: string): Promise<Reservation> {
    store.syncDerivedStatuses();
    const db = store.getState();
    const r = db.reservations.find((x) => x.id === reservationIdOrCode);
    if (!r) throw new RepoError(404, 'Reservation not found.');
    if (r.user_id !== userId) throw new RepoError(403, 'You cannot cancel another driver’s reservation.');
    const visit = db.visits.find((v) => v.reservation_id === r.id);
    if (visit && visit.entered_at && !visit.exited_at) {
      throw new RepoError(400, 'Vehicle is currently recorded inside. Please have the attendant record exit.');
    }
    const derived = deriveReservationStatus(r, visit);
    if (!isBlockingStatus(derived)) {
      throw new RepoError(400, 'This reservation can no longer be cancelled.');
    }
    const prev = r.status;
    r.status = 'cancelled';
    r.updated_at = new Date().toISOString();
    const slot = db.slots.find((s) => s.id === r.slot_id);
    db.audit.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8)}`,
      reservation_id: r.id,
      actor_id: userId,
      actor_role: 'driver',
      action: 'reservation_cancelled',
      old_values: { status: prev },
      new_values: { status: 'cancelled' },
      created_at: r.updated_at,
    });
    db.notifications.unshift({
      id: `NTF-${crypto.randomUUID().slice(0, 8)}`,
      user_id: userId,
      type: 'cancelled',
      title: `Cancelled bay ${slot?.label ?? r.slot_id}`,
      message: `Reservation ${r.id} was cancelled and the bay is free again.`,
      reservation_id: r.id,
      slot_id: r.slot_id,
      dedupe_key: `cancel-${r.id}`,
      created_at: r.updated_at,
      read_at: null,
    });
    store.save();
    return r;
  }

  public async listVehicles(userId: string): Promise<Vehicle[]> {
    return store.getState().vehicles.filter((v) => v.user_id === userId);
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
    const db = store.getState();
    if (db.vehicles.filter((v) => v.user_id === userId).length >= 3) {
      throw new RepoError(400, 'You can save up to 3 vehicles.');
    }
    const v: Vehicle = {
      id: `veh-${crypto.randomUUID().slice(0, 8)}`,
      user_id: userId,
      ...data,
      created_at: new Date().toISOString(),
    };
    db.vehicles.push(v);
    const user = db.users.find((u) => u.id === userId);
    if (user && !user.preferences.default_vehicle_id) {
      user.preferences.default_vehicle_id = v.id;
    }
    store.save();
    return v;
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
    const v = store.getState().vehicles.find((x) => x.id === vehicleId && x.user_id === userId);
    if (!v) throw new RepoError(404, 'Vehicle not found.');
    Object.assign(v, patch);
    store.save();
    return v;
  }

  public async deleteVehicle(userId: string, vehicleId: string): Promise<void> {
    store.syncDerivedStatuses();
    const db = store.getState();
    const v = db.vehicles.find((x) => x.id === vehicleId && x.user_id === userId);
    if (!v) throw new RepoError(404, 'Vehicle not found.');
    const visitByResId = new Map(db.visits.map((vis) => [vis.reservation_id, vis]));
    const inUse = db.reservations.some((r) => {
      if (r.vehicle_id !== v.id) return false;
      return isBlockingStatus(deriveReservationStatus(r, visitByResId.get(r.id)));
    });
    if (inUse) {
      throw new RepoError(409, 'Cannot delete a vehicle attached to an upcoming or active reservation.');
    }
    db.vehicles = db.vehicles.filter((x) => x.id !== v.id);
    const user = db.users.find((u) => u.id === userId);
    if (user && user.preferences.default_vehicle_id === v.id) {
      user.preferences.default_vehicle_id = null;
    }
    store.save();
  }

  public async listFavourites(userId: string): Promise<Favourite[]> {
    return store.getState().favourites.filter((f) => f.user_id === userId);
  }

  public async toggleFavourite(
    userId: string,
    target: { slot_id?: string | null; zone_id?: string | null },
  ): Promise<{ favourited: boolean; favourites: Favourite[] }> {
    const slot_id = target.slot_id ?? null;
    const zone_id = target.zone_id ?? null;
    if ((slot_id && zone_id) || (!slot_id && !zone_id)) {
      throw new RepoError(400, 'Provide either slot_id or zone_id.');
    }
    const db = store.getState();
    const existingIdx = db.favourites.findIndex(
      (f) => f.user_id === userId && f.slot_id === slot_id && f.zone_id === zone_id,
    );
    let favourited = false;
    if (existingIdx >= 0) {
      db.favourites.splice(existingIdx, 1);
    } else {
      db.favourites.push({
        id: `fav-${crypto.randomUUID().slice(0, 8)}`,
        user_id: userId,
        slot_id,
        zone_id,
        created_at: new Date().toISOString(),
      });
      favourited = true;
    }
    store.save();
    return { favourited, favourites: db.favourites.filter((f) => f.user_id === userId) };
  }

  public async listNotifications(userId: string): Promise<AppNotification[]> {
    return store
      .getState()
      .notifications.filter((n) => n.user_id === userId)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  }

  public async syncDriverNotifications(
    user: Profile,
  ): Promise<{ notifications: AppNotification[]; newly_created: AppNotification[] }> {
    store.syncDerivedStatuses();
    const db = store.getState();
    const nowMs = Date.now();
    const leadTimes = user.preferences.reminder_lead_minutes?.length
      ? user.preferences.reminder_lead_minutes
      : [30, 15];
    const slotById = new Map(db.slots.map((s) => [s.id, s]));
    const visitByResId = new Map(db.visits.map((v) => [v.reservation_id, v]));
    const existingKeys = new Set(db.notifications.filter((n) => n.user_id === user.id).map((n) => n.dedupe_key));
    const newlyCreated: AppNotification[] = [];

    if (!user.preferences.mute_reminders) {
      for (const r of db.reservations) {
        if (r.user_id !== user.id) continue;
        const visit = visitByResId.get(r.id);
        const derived = deriveReservationStatus(r, visit, nowMs);
        const slotLabel = slotById.get(r.slot_id)?.label ?? r.slot_id;

        if (derived === 'upcoming' && !visit?.entered_at) {
          const minsUntilStart = (new Date(r.start_at).getTime() - nowMs) / 60_000;
          for (const lead of leadTimes) {
            if (minsUntilStart > 0 && minsUntilStart <= lead) {
              const key = `starts-${r.id}-${lead}`;
              if (!existingKeys.has(key)) {
                const n: AppNotification = {
                  id: `NTF-${crypto.randomUUID().slice(0, 8)}`,
                  user_id: user.id,
                  type: 'starts_soon',
                  title: `Starts in ${Math.max(1, Math.round(minsUntilStart))} min · ${slotLabel}`,
                  message: `Reservation ${r.id} on bay ${slotLabel} begins at ${formatCampusTime(r.start_at)}.`,
                  reservation_id: r.id,
                  slot_id: r.slot_id,
                  dedupe_key: key,
                  created_at: new Date(nowMs).toISOString(),
                  read_at: null,
                };
                db.notifications.unshift(n);
                newlyCreated.push(n);
                existingKeys.add(key);
              }
            }
          }
        }
        if (derived === 'active' && visit?.entered_at && !visit.exited_at) {
          const minsUntilEnd = (new Date(r.end_at).getTime() - nowMs) / 60_000;
          if (minsUntilEnd > 0 && minsUntilEnd <= 15) {
            const key = `ends-${r.id}-15`;
            if (!existingKeys.has(key)) {
              const n: AppNotification = {
                id: `NTF-${crypto.randomUUID().slice(0, 8)}`,
                user_id: user.id,
                type: 'ends_soon',
                title: `Ending in ${Math.max(1, Math.round(minsUntilEnd))} min · ${slotLabel}`,
                message: `Your stay in bay ${slotLabel} ends at ${formatCampusTime(r.end_at)}. Extend if needed.`,
                reservation_id: r.id,
                slot_id: r.slot_id,
                dedupe_key: key,
                created_at: new Date(nowMs).toISOString(),
                read_at: null,
              };
              db.notifications.unshift(n);
              newlyCreated.push(n);
              existingKeys.add(key);
            }
          }
        }
      }
      if (newlyCreated.length > 0) store.save();
    }

    const notifications = await this.listNotifications(user.id);
    return { notifications, newly_created: newlyCreated };
  }

  public async markNotificationRead(userId: string, notificationId: string): Promise<void> {
    const n = store.getState().notifications.find((x) => x.id === notificationId && x.user_id === userId);
    if (n && !n.read_at) {
      n.read_at = new Date().toISOString();
      store.save();
    }
  }

  public async markAllNotificationsRead(userId: string): Promise<void> {
    const nowIso = new Date().toISOString();
    for (const n of store.getState().notifications) {
      if (n.user_id === userId && !n.read_at) n.read_at = nowIso;
    }
    store.save();
  }

  public async getOpsBoard(attendantId: string): Promise<OpsBoardPayload> {
    store.syncDerivedStatuses();
    const db = store.getState();
    const attendant = db.users.find((u) => u.id === attendantId);
    const nowMs = Date.now();
    const slotById = new Map(db.slots.map((s) => [s.id, s]));
    const zoneById = new Map(db.zones.map((z) => [z.id, z]));
    const userById = new Map(db.users.map((u) => [u.id, u]));
    const vehicleById = new Map(db.vehicles.map((v) => [v.id, v]));
    const visitByResId = new Map(db.visits.map((v) => [v.reservation_id, v]));

    const arrivalsQueue: OpsArrivalItem[] = db.reservations
      .map((r) => {
        const visit = visitByResId.get(r.id) ?? null;
        const derived = deriveReservationStatus(r, visit, nowMs);
        if (visit?.entered_at || !isBlockingStatus(derived)) return null;
        const minsToStart = (new Date(r.start_at).getTime() - nowMs) / 60_000;
        if (minsToStart > 90) return null;
        const slot = slotById.get(r.slot_id)!;
        const zone = zoneById.get(slot.zone_id)!;
        const driver = userById.get(r.user_id);
        const vehicle = r.vehicle_id ? vehicleById.get(r.vehicle_id) ?? null : null;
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

    const insideNow: OpsInsideItem[] = db.visits
      .filter((v) => v.entered_at && !v.exited_at)
      .map((v) => {
        const r = db.reservations.find((x) => x.id === v.reservation_id)!;
        const slot = slotById.get(r.slot_id)!;
        const zone = zoneById.get(slot.zone_id)!;
        const driver = userById.get(r.user_id);
        const vehicle = r.vehicle_id ? vehicleById.get(r.vehicle_id) ?? null : null;
        const durationMinutes = Math.max(1, Math.round((nowMs - new Date(v.entered_at).getTime()) / 60_000));
        const overstayMinutes = Math.max(0, Math.round((nowMs - new Date(r.end_at).getTime()) / 60_000));
        return {
          visit: v,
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

    const snap = await this.getMapSnapshot(nowMs, attendant);
    const kpis = {
      free_slots: snap.stats.available,
      total_slots: snap.stats.total,
      expected_arrivals_60m: arrivalsQueue.filter((a) => a.minutes_to_start <= 60).length,
      inside_now: insideNow.length,
      overstays: insideNow.filter((i) => i.is_overstay).length,
      no_shows_today: db.reservations.filter(
        (r) =>
          deriveReservationStatus(r, visitByResId.get(r.id), nowMs) === 'no_show' &&
          nowMs - new Date(r.start_at).getTime() < 24 * 60 * 60_000,
      ).length,
      active_zones: db.zones.length,
    };

    const recentActivity = db.audit.slice(0, 15).map((a) => {
      const r = db.reservations.find((x) => x.id === a.reservation_id);
      const slot = r ? slotById.get(r.slot_id) : null;
      return { ...a, slot_label: slot?.label ?? null };
    });

    return { kpis, arrivalsQueue, insideNow, recentActivity };
  }

  public async listOpsReservations() {
    store.syncDerivedStatuses();
    const db = store.getState();
    const nowMs = Date.now();
    const slotById = new Map(db.slots.map((s) => [s.id, s]));
    const zoneById = new Map(db.zones.map((z) => [z.id, z]));
    const userById = new Map(db.users.map((u) => [u.id, u]));
    const vehicleById = new Map(db.vehicles.map((v) => [v.id, v]));
    const visitByResId = new Map(db.visits.map((v) => [v.reservation_id, v]));

    return db.reservations
      .map((r) => {
        const slot = slotById.get(r.slot_id)!;
        const zone = zoneById.get(slot.zone_id)!;
        const driver = userById.get(r.user_id);
        const vehicle = r.vehicle_id ? vehicleById.get(r.vehicle_id) ?? null : null;
        const visit = visitByResId.get(r.id) ?? null;
        const derived_status = deriveReservationStatus(r, visit, nowMs);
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
      })
      .sort((a, b) => new Date(b.start_at).getTime() - new Date(a.start_at).getTime());
  }

  public async listOpsHistory() {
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
    params: { reservation_id: string; plate_number?: string; vehicle_type?: VehicleType },
  ) {
    store.syncDerivedStatuses();
    const db = store.getState();
    const r = db.reservations.find((x) => x.id === params.reservation_id);
    if (!r) throw new RepoError(404, 'Reservation not found.');
    const existingVisit = db.visits.find((v) => v.reservation_id === r.id);
    const check = canAttendantRecordEntry(r, existingVisit);
    if (!check.allowed) throw new RepoError(400, check.reason ?? 'Entry cannot be recorded.');

    const vehicle = r.vehicle_id ? db.vehicles.find((v) => v.id === r.vehicle_id) ?? null : null;
    const slot = db.slots.find((s) => s.id === r.slot_id)!;
    const nowIso = new Date().toISOString();
    const visit: Visit = {
      id: `VIS-${Math.floor(1000 + Math.random() * 8900)}`,
      reservation_id: r.id,
      entered_at: nowIso,
      exited_at: null,
      plate_number:
        typeof params.plate_number === 'string' && params.plate_number.trim()
          ? params.plate_number.trim().toUpperCase()
          : vehicle?.plate_number ?? null,
      vehicle_type: params.vehicle_type ?? vehicle?.type ?? (slot.type === 'bike' ? 'motorbike' : 'sedan'),
      vehicle_colour: vehicle?.colour ?? '#168BFF',
      recorded_by_entry: attendantId,
      recorded_by_exit: null,
    };
    db.visits.unshift(visit);
    r.status = 'active';
    r.updated_at = nowIso;
    db.audit.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8)}`,
      reservation_id: r.id,
      actor_id: attendantId,
      actor_role: 'attendant',
      action: 'entry_recorded',
      old_values: null,
      new_values: { visit_id: visit.id, plate_number: visit.plate_number, entered_at: nowIso },
      created_at: nowIso,
    });
    db.notifications.unshift({
      id: `NTF-${crypto.randomUUID().slice(0, 8)}`,
      user_id: r.user_id,
      type: 'entry',
      title: `Vehicle entered bay ${slot.label}`,
      message: `Attendant recorded entry for ${r.id} at ${formatCampusTime(nowIso)}.`,
      reservation_id: r.id,
      slot_id: slot.id,
      dedupe_key: `entry-${r.id}`,
      created_at: nowIso,
      read_at: null,
    });
    store.save();
    return { visit, reservation: r };
  }

  public async recordExit(attendantId: string, reservationIdOrCode: string) {
    store.syncDerivedStatuses();
    const db = store.getState();
    const r = db.reservations.find((x) => x.id === reservationIdOrCode);
    if (!r) throw new RepoError(404, 'Reservation not found.');
    const visit = db.visits.find((v) => v.reservation_id === r.id && !v.exited_at);
    if (!visit) throw new RepoError(400, 'No active inside visit found for this reservation.');

    const nowIso = new Date().toISOString();
    visit.exited_at = nowIso;
    visit.recorded_by_exit = attendantId;
    r.status = 'completed';
    r.updated_at = nowIso;
    const slot = db.slots.find((s) => s.id === r.slot_id)!;
    db.audit.unshift({
      id: `AUD-${crypto.randomUUID().slice(0, 8)}`,
      reservation_id: r.id,
      actor_id: attendantId,
      actor_role: 'attendant',
      action: 'exit_recorded',
      old_values: { exited_at: null },
      new_values: { exited_at: nowIso },
      created_at: nowIso,
    });
    db.notifications.unshift({
      id: `NTF-${crypto.randomUUID().slice(0, 8)}`,
      user_id: r.user_id,
      type: 'exit',
      title: `Exit recorded from ${slot.label}`,
      message: `Attendant recorded vehicle exit at ${formatCampusTime(nowIso)}. Reservation completed.`,
      reservation_id: r.id,
      slot_id: slot.id,
      dedupe_key: `exit-${r.id}`,
      created_at: nowIso,
      read_at: null,
    });
    store.save();
    return { visit, reservation: r };
  }

  public async toggleSlotBlocked(slotId: string, isBlocked: boolean): Promise<Slot> {
    const db = store.getState();
    const slot = db.slots.find((s) => s.id === slotId);
    if (!slot) throw new RepoError(404, 'Slot not found.');
    slot.manual_occupied = isBlocked;
    store.save();
    return slot;
  }

  public async getOpsShiftSummary(attendant: Profile) {
    store.syncDerivedStatuses();
    const db = store.getState();
    const nowMs = Date.now();
    const recentWindowMs = 12 * 60 * 60_000;
    const visitByResId = new Map(db.visits.map((v) => [v.reservation_id, v]));
    return {
      attendant_name: attendant.display_name,
      staff_id: attendant.staff_id,
      assigned_lot: attendant.assigned_lot,
      shift_started_at: attendant.last_sign_in_at ?? new Date(nowMs - 30 * 60_000).toISOString(),
      entries_recorded: db.audit.filter(
        (a) =>
          a.actor_id === attendant.id &&
          a.action === 'entry_recorded' &&
          nowMs - new Date(a.created_at).getTime() <= recentWindowMs,
      ).length,
      exits_recorded: db.audit.filter(
        (a) =>
          a.actor_id === attendant.id &&
          a.action === 'exit_recorded' &&
          nowMs - new Date(a.created_at).getTime() <= recentWindowMs,
      ).length,
      active_overstays: db.visits.filter((v) => {
        if (!v.entered_at || v.exited_at) return false;
        const r = db.reservations.find((x) => x.id === v.reservation_id);
        return r ? nowMs > new Date(r.end_at).getTime() : false;
      }).length,
      no_shows: db.reservations.filter(
        (r) =>
          deriveReservationStatus(r, visitByResId.get(r.id), nowMs) === 'no_show' &&
          nowMs - new Date(r.start_at).getTime() <= recentWindowMs,
      ).length,
      recent_actions: db.audit.filter((a) => a.actor_id === attendant.id).slice(0, 20),
    };
  }

  public async resetDemoData(): Promise<void> {
    store.resetDemoData();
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
      const list = await this.listDriverReservations(user.id);
      upcomingCount = list.filter((r) => r.derived_status === 'upcoming').length;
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
