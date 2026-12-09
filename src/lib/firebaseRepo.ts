import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { User as FirebaseUser, signOut } from 'firebase/auth';
import {
  AppNotification,
  AuditEntry,
  DESTINATION_BUILDINGS,
  Favourite,
  MapSlotSnapshot,
  Profile,
  Reservation,
  Slot,
  UserPreferences,
  UserRole,
  Vehicle,
  VehicleType,
  Visit,
  Zone,
  canAttendantRecordEntry,
  computeSmartSuggestions,
  deriveReservationStatus,
  formatCampusTime,
  intervalsOverlap,
  isBlockingStatus,
  isVehicleCompatibleWithSlot,
} from '../shared/parking';
import { buildCampusZonesAndSlots, buildDefaultPreferences } from '../shared/campusLayout';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  OperationType,
  auth,
  db,
  handleFirestoreError,
} from './firebase';

export class FirebaseRepoError extends Error {
  public status: number;
  public data: Record<string, unknown>;

  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

function tsToIso(val: unknown, fallback: string = new Date().toISOString()): string {
  if (!val) return fallback;
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return fallback;
}

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 7).toUpperCase();
  return `${prefix}-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

function sanitizeId(raw: string, maxLen = 128): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, maxLen);
  return cleaned || `ID-${Date.now()}`;
}

function mapProfile(data: Record<string, unknown>, id: string): Profile {
  const role = (data.role === 'attendant' ? 'attendant' : 'driver') as UserRole;
  const prefs = {
    ...buildDefaultPreferences(role),
    ...((data.preferences as Partial<UserPreferences>) ?? {}),
  };
  return {
    id,
    role,
    display_name: String(data.display_name ?? 'Campus Driver'),
    email: String(data.email ?? ''),
    phone: String(data.phone ?? ''),
    campus_id: String(data.campus_id ?? ''),
    staff_id: String(data.staff_id ?? ''),
    assigned_lot: String(data.assigned_lot ?? ''),
    department: String(data.department ?? ''),
    avatar_url: typeof data.avatar_url === 'string' ? data.avatar_url : null,
    avatar_colour: String(data.avatar_colour ?? '#168BFF'),
    disabled: Boolean(data.disabled),
    preferences: prefs,
    created_at: tsToIso(data.created_at),
    last_sign_in_at: data.last_sign_in_at ? tsToIso(data.last_sign_in_at) : null,
  };
}

function mapSlot(data: Record<string, unknown>, id: string): Slot {
  return {
    id,
    zone_id: String(data.zone_id),
    label: String(data.label),
    type: (data.type as Slot['type']) ?? 'car',
    x: Number(data.x ?? 0),
    z: Number(data.z ?? 0),
    rotation: Number(data.rotation ?? 0),
    manual_occupied: Boolean(data.manual_occupied),
  };
}

function mapZone(data: Record<string, unknown>, id: string): Zone {
  return {
    id,
    code: String(data.code),
    label: String(data.label),
    description: String(data.description ?? ''),
    x: Number(data.x ?? 0),
    z: Number(data.z ?? 0),
    width: Number(data.width ?? 16),
    depth: Number(data.depth ?? 13),
    accentHex: String(data.accentHex ?? '#168BFF'),
  };
}

function mapVehicle(data: Record<string, unknown>, id: string): Vehicle {
  return {
    id,
    user_id: String(data.user_id),
    nickname: String(data.nickname),
    type: (data.type as VehicleType) ?? 'sedan',
    colour: String(data.colour ?? '#168BFF'),
    plate_number: String(data.plate_number ?? ''),
    accessibility_flag: Boolean(data.accessibility_flag),
    created_at: tsToIso(data.created_at),
  };
}

function mapReservation(data: Record<string, unknown>, id: string): Reservation {
  const stored = (data.status as Reservation['stored_status']) ?? 'confirmed';
  return {
    id,
    slot_id: String(data.slot_id),
    user_id: String(data.user_id),
    vehicle_id: typeof data.vehicle_id === 'string' ? data.vehicle_id : null,
    start_at: String(data.start_at),
    end_at: String(data.end_at),
    status: stored as Reservation['status'],
    stored_status: stored,
    reservation_code: typeof data.reservation_code === 'string' ? data.reservation_code : id,
    modified_count: Number(data.modified_count ?? 0),
    extended_count: Number(data.extended_count ?? 0),
    created_at: tsToIso(data.created_at),
    updated_at: tsToIso(data.updated_at),
  };
}

function mapVisit(data: Record<string, unknown>, id: string): Visit {
  return {
    id,
    reservation_id: String(data.reservation_id ?? id),
    entered_at: String(data.entered_at),
    exited_at: typeof data.exited_at === 'string' ? data.exited_at : null,
    plate_number: typeof data.plate_number === 'string' ? data.plate_number : null,
    vehicle_type: (data.vehicle_type as VehicleType | null) ?? null,
    vehicle_colour: typeof data.vehicle_colour === 'string' ? data.vehicle_colour : null,
    recorded_by_entry: typeof data.recorded_by_entry === 'string' ? data.recorded_by_entry : null,
    recorded_by_exit: typeof data.recorded_by_exit === 'string' ? data.recorded_by_exit : null,
  };
}

function mapNotification(data: Record<string, unknown>, id: string): AppNotification {
  return {
    id,
    user_id: String(data.user_id),
    type: (data.type as AppNotification['type']) ?? 'created',
    title: String(data.title),
    message: String(data.message),
    reservation_id: typeof data.reservation_id === 'string' ? data.reservation_id : null,
    slot_id: typeof data.slot_id === 'string' ? data.slot_id : null,
    dedupe_key: String(data.dedupe_key ?? id),
    created_at: tsToIso(data.created_at),
    read_at: typeof data.read_at === 'string' ? data.read_at : null,
  };
}

function mapAudit(data: Record<string, unknown>, id: string): AuditEntry & { slot_label?: string | null } {
  return {
    id,
    reservation_id: String(data.reservation_id),
    actor_id: String(data.actor_id),
    actor_role: (data.actor_role as AuditEntry['actor_role']) ?? 'driver',
    action: String(data.action),
    old_values: null,
    new_values: null,
    created_at: tsToIso(data.created_at),
    slot_label: typeof data.slot_label === 'string' ? data.slot_label : null,
  };
}

export function isBootstrapAdminEmail(email: string | null | undefined): boolean {
  return Boolean(email && email.trim().toLowerCase() === BOOTSTRAP_ADMIN_EMAIL.toLowerCase());
}

export async function isFirebaseAdminUser(uid: string, email?: string | null): Promise<boolean> {
  if (isBootstrapAdminEmail(email)) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function ensureFirebaseUserProfile(
  fbUser: FirebaseUser,
  preferredRole?: UserRole,
): Promise<Profile> {
  const userPath = `users/${fbUser.uid}`;
  const ref = doc(db, 'users', fbUser.uid);
  let snap;
  try {
    snap = await getDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, userPath);
  }

  const isAdmin =
    fbUser.emailVerified &&
    (isBootstrapAdminEmail(fbUser.email) || (await isFirebaseAdminUser(fbUser.uid, fbUser.email)));

  if (!snap.exists()) {
    const role: UserRole = isAdmin && preferredRole === 'attendant' ? 'attendant' : 'driver';
    const displayName = (fbUser.displayName || fbUser.email?.split('@')[0] || 'Campus User')
      .trim()
      .slice(0, 80);
    const payload = {
      id: fbUser.uid,
      role,
      display_name: displayName.length >= 1 ? displayName : 'Campus User',
      email: (fbUser.email ?? '').slice(0, 160),
      phone: '',
      campus_id: role === 'driver' ? `SP-${fbUser.uid.slice(0, 6).toUpperCase()}` : '',
      staff_id: role === 'attendant' ? `ATT-${fbUser.uid.slice(0, 4).toUpperCase()}` : '',
      assigned_lot: role === 'attendant' ? 'Main Campus North & Central' : '',
      department: role === 'attendant' ? 'Campus Parking Operations' : 'Campus Mobility',
      avatar_url: fbUser.photoURL && fbUser.photoURL.length <= 350_000 ? fbUser.photoURL : null,
      avatar_colour: role === 'attendant' ? '#0D9488' : '#168BFF',
      disabled: false,
      preferences: buildDefaultPreferences(role),
      created_at: serverTimestamp(),
      last_sign_in_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(ref, payload);
      const created = await getDoc(ref);
      return mapProfile((created.data() ?? payload) as Record<string, unknown>, fbUser.uid);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, userPath);
    }
  }

  const existingData = snap.data() as Record<string, unknown>;
  if (existingData.disabled) {
    await signOut(auth);
    throw new FirebaseRepoError(403, 'This account has been disabled.');
  }

  const updates: Record<string, unknown> = {
    last_sign_in_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  };
  if (isAdmin && preferredRole && existingData.role !== preferredRole) {
    updates.role = preferredRole;
    if (preferredRole === 'attendant' && !existingData.staff_id) {
      updates.staff_id = `ATT-${fbUser.uid.slice(0, 4).toUpperCase()}`;
      updates.assigned_lot = 'Main Campus North & Central';
    }
  }

  try {
    await updateDoc(ref, updates);
    const refreshed = await getDoc(ref);
    return mapProfile((refreshed.data() ?? existingData) as Record<string, unknown>, fbUser.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, userPath);
  }
}

export async function switchAdminPortalRole(nextRole: UserRole): Promise<Profile> {
  const fbUser = auth.currentUser;
  if (!fbUser) throw new FirebaseRepoError(401, 'Sign in required.');
  const path = `users/${fbUser.uid}`;
  const ref = doc(db, 'users', fbUser.uid);
  try {
    const snap = await getDoc(ref);
    const cur = snap.data() as Record<string, unknown> | undefined;
    const patch: Record<string, unknown> = {
      role: nextRole,
      updated_at: serverTimestamp(),
    };
    if (nextRole === 'attendant' && !cur?.staff_id) {
      patch.staff_id = `ATT-${fbUser.uid.slice(0, 4).toUpperCase()}`;
      patch.assigned_lot = 'Main Campus North & Central';
    }
    await updateDoc(ref, patch);
    const updated = await getDoc(ref);
    return mapProfile((updated.data() ?? {}) as Record<string, unknown>, fbUser.uid);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function checkFirestoreSeeded(): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'meta', 'seed'));
    return snap.exists() && Boolean(snap.data()?.seeded);
  } catch {
    return false;
  }
}

export async function initializeCampusFirestore(): Promise<{
  zonesCreated: number;
  slotsCreated: number;
}> {
  const fbUser = auth.currentUser;
  if (!fbUser) throw new FirebaseRepoError(401, 'Sign in with Google first.');

  const seedRef = doc(db, 'meta', 'seed');
  let seedSnap;
  try {
    seedSnap = await getDoc(seedRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'meta/seed');
  }

  const { zones, slots } = buildCampusZonesAndSlots();
  const batch = writeBatch(db);

  for (const z of zones) {
    batch.set(doc(db, 'zones', z.id), {
      ...z,
      is_public: true,
    });
  }

  for (const s of slots) {
    batch.set(doc(db, 'slots', s.id), {
      id: s.id,
      zone_id: s.zone_id,
      label: s.label,
      type: s.type,
      x: s.x,
      z: s.z,
      rotation: s.rotation,
      manual_occupied: false,
      blocked_reason: null,
      is_public: true,
      updated_at: serverTimestamp(),
    });
  }

  batch.set(seedRef, {
    seeded: true,
    version: Number(seedSnap.data()?.version ?? 0) + 1,
    seeded_by: fbUser.uid,
    seeded_at: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'meta/seed');
  }

  return { zonesCreated: zones.length, slotsCreated: slots.length };
}

async function loadZonesAndSlots(): Promise<{
  zones: Zone[];
  slots: Slot[];
  fromFirestore: boolean;
}> {
  try {
    const [zSnap, sSnap] = await Promise.all([
      getDocs(query(collection(db, 'zones'), where('is_public', '==', true), limit(10))),
      getDocs(query(collection(db, 'slots'), where('is_public', '==', true), limit(60))),
    ]);
    if (!zSnap.empty && !sSnap.empty) {
      const zones = zSnap.docs.map((d) => mapZone(d.data() as Record<string, unknown>, d.id));
      const slots = sSnap.docs.map((d) => mapSlot(d.data() as Record<string, unknown>, d.id));
      zones.sort((a, b) => a.id.localeCompare(b.id));
      slots.sort((a, b) => a.id.localeCompare(b.id));
      return { zones, slots, fromFirestore: true };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'zones');
  }
  const fallback = buildCampusZonesAndSlots();
  return { ...fallback, fromFirestore: false };
}

interface OccupancyDoc {
  id: string;
  slot_id: string;
  start_at: string;
  end_at: string;
  status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
  entered_at: string | null;
  exited_at: string | null;
  vehicle_type: VehicleType | null;
  vehicle_colour: string | null;
}

async function loadConfirmedOccupancy(): Promise<OccupancyDoc[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'slot_occupancy'), where('status', '==', 'confirmed'), limit(150)),
    );
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        slot_id: String(data.slot_id),
        start_at: String(data.start_at),
        end_at: String(data.end_at),
        status: (data.status as OccupancyDoc['status']) ?? 'confirmed',
        entered_at: typeof data.entered_at === 'string' ? data.entered_at : null,
        exited_at: typeof data.exited_at === 'string' ? data.exited_at : null,
        vehicle_type: (data.vehicle_type as VehicleType | null) ?? null,
        vehicle_colour: typeof data.vehicle_colour === 'string' ? data.vehicle_colour : null,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'slot_occupancy');
  }
}

async function requireViewer(): Promise<Profile> {
  const fbUser = auth.currentUser;
  if (!fbUser) throw new FirebaseRepoError(401, 'Authentication required.');
  try {
    const snap = await getDoc(doc(db, 'users', fbUser.uid));
    if (!snap.exists()) {
      return ensureFirebaseUserProfile(fbUser);
    }
    return mapProfile(snap.data() as Record<string, unknown>, fbUser.uid);
  } catch (err) {
    if (err instanceof FirebaseRepoError) throw err;
    handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
  }
}

async function getMapSnapshotFirebase(atMs: number): Promise<{
  timestamp: string;
  is_preview: boolean;
  zones: Zone[];
  slots: MapSlotSnapshot[];
  stats: {
    total: number;
    available: number;
    reserved: number;
    occupied: number;
    zones_count: number;
  };
  buildings: typeof DESTINATION_BUILDINGS;
  firestoreSeeded: boolean;
}> {
  const fbUser = auth.currentUser;
  const viewer = fbUser ? await requireViewer() : undefined;
  const { zones, slots, fromFirestore } = await loadZonesAndSlots();
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const occupancy = await loadConfirmedOccupancy();

  const myResIds = new Set<string>();
  const favSlotIds = new Set<string>();
  const favZoneIds = new Set<string>();

  if (viewer && viewer.role === 'driver') {
    try {
      const [myResSnap, favSnap] = await Promise.all([
        getDocs(query(collection(db, 'reservations'), where('user_id', '==', viewer.id), limit(50))),
        getDocs(query(collection(db, 'favourites'), where('user_id', '==', viewer.id), limit(50))),
      ]);
      for (const d of myResSnap.docs) myResIds.add(d.id);
      for (const d of favSnap.docs) {
        const fd = d.data() as Record<string, unknown>;
        if (typeof fd.slot_id === 'string') favSlotIds.add(fd.slot_id);
        if (typeof fd.zone_id === 'string') favZoneIds.add(fd.zone_id);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'reservations');
    }
  }

  let attendantUsersById = new Map<string, Profile>();
  let attendantResById = new Map<string, Reservation>();
  let attendantVisitsByResId = new Map<string, Visit>();
  let attendantVehiclesById = new Map<string, Vehicle>();

  if (viewer && viewer.role === 'attendant') {
    try {
      const [uSnap, rSnap, vSnap, vehSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(100))),
        getDocs(query(collection(db, 'reservations'), limit(150))),
        getDocs(query(collection(db, 'visits'), limit(150))),
        getDocs(query(collection(db, 'vehicles'), limit(150))),
      ]);
      for (const d of uSnap.docs) {
        attendantUsersById.set(d.id, mapProfile(d.data() as Record<string, unknown>, d.id));
      }
      for (const d of rSnap.docs) {
        attendantResById.set(d.id, mapReservation(d.data() as Record<string, unknown>, d.id));
      }
      for (const d of vSnap.docs) {
        const vis = mapVisit(d.data() as Record<string, unknown>, d.id);
        attendantVisitsByResId.set(vis.reservation_id, vis);
      }
      for (const d of vehSnap.docs) {
        attendantVehiclesById.set(d.id, mapVehicle(d.data() as Record<string, unknown>, d.id));
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'reservations');
    }
  }

  const targetIso = new Date(atMs).toISOString();
  const nextIso = new Date(atMs + 1000).toISOString();
  const isPreview = Math.abs(atMs - Date.now()) > 90_000;

  let available = 0;
  let reserved = 0;
  let occupied = 0;

  const mapSlots: MapSlotSnapshot[] = slots.map((slot) => {
    const zone = zoneById.get(slot.zone_id)!;
    const slotOccs = occupancy.filter((o) => o.slot_id === slot.id);

    let chosen: OccupancyDoc | null = null;
    for (const occ of slotOccs) {
      const derived = deriveReservationStatus(
        { start_at: occ.start_at, end_at: occ.end_at, status: occ.status },
        occ.entered_at ? { entered_at: occ.entered_at, exited_at: occ.exited_at } : null,
        atMs,
      );
      if (!isBlockingStatus(derived)) continue;
      const isInsideNow = Boolean(occ.entered_at && !occ.exited_at && !isPreview);
      if (isInsideNow || intervalsOverlap(occ.start_at, occ.end_at, targetIso, nextIso)) {
        chosen = occ;
        break;
      }
    }

    let state: MapSlotSnapshot['state'] = 'available';
    let derivedStatus: Reservation['status'] | null = null;
    let isArrivingSoon = false;
    let isOverstay = false;

    if (slot.manual_occupied) {
      state = 'occupied';
    } else if (chosen) {
      derivedStatus = deriveReservationStatus(
        { start_at: chosen.start_at, end_at: chosen.end_at, status: chosen.status },
        chosen.entered_at ? { entered_at: chosen.entered_at, exited_at: chosen.exited_at } : null,
        atMs,
      );
      if (chosen.entered_at && !chosen.exited_at && !isPreview) {
        state = 'occupied';
        if (atMs > new Date(chosen.end_at).getTime()) isOverstay = true;
      } else {
        state = 'reserved';
        const minsToStart = (new Date(chosen.start_at).getTime() - atMs) / 60_000;
        if (minsToStart >= -15 && minsToStart <= 45) isArrivingSoon = true;
      }
    }

    if (state === 'available') available++;
    else if (state === 'reserved') reserved++;
    else occupied++;

    const isMine = Boolean(viewer && chosen && (myResIds.has(chosen.id) || (viewer.role === 'attendant' && attendantResById.get(chosen.id)?.user_id === viewer.id)));

    let reservationSummary: MapSlotSnapshot['reservation_summary'] = null;
    if (chosen && viewer) {
      if (viewer.role === 'attendant') {
        const resDoc = attendantResById.get(chosen.id);
        const driver = resDoc ? attendantUsersById.get(resDoc.user_id) : undefined;
        const visit = attendantVisitsByResId.get(chosen.id);
        const veh = resDoc?.vehicle_id ? attendantVehiclesById.get(resDoc.vehicle_id) : undefined;
        reservationSummary = {
          id: chosen.id,
          start_at: chosen.start_at,
          end_at: chosen.end_at,
          status: derivedStatus ?? 'upcoming',
          entered_at: visit?.entered_at ?? chosen.entered_at,
          exited_at: visit?.exited_at ?? chosen.exited_at,
          driver_name: driver?.display_name ?? 'Campus Driver',
          campus_id: driver?.campus_id ?? '',
          plate_number: visit?.plate_number ?? veh?.plate_number ?? null,
          vehicle_nickname: veh?.nickname ?? null,
          overstay_minutes: isOverstay
            ? Math.round((atMs - new Date(chosen.end_at).getTime()) / 60_000)
            : 0,
        };
      } else if (isMine) {
        reservationSummary = {
          id: chosen.id,
          start_at: chosen.start_at,
          end_at: chosen.end_at,
          status: derivedStatus ?? 'upcoming',
          entered_at: chosen.entered_at,
          exited_at: chosen.exited_at,
        };
      }
    }

    return {
      slot,
      zone,
      state,
      derived_status: derivedStatus,
      is_mine: isMine,
      is_favourite_slot: favSlotIds.has(slot.id),
      is_favourite_zone: favZoneIds.has(zone.id),
      is_arriving_soon: isArrivingSoon,
      is_overstay: isOverstay,
      vehicle_type: chosen?.vehicle_type ?? null,
      vehicle_colour: chosen?.vehicle_colour ?? null,
      reservation_summary: reservationSummary,
    };
  });

  return {
    timestamp: targetIso,
    is_preview: isPreview,
    zones,
    slots: mapSlots,
    stats: {
      total: mapSlots.length,
      available,
      reserved,
      occupied,
      zones_count: zones.length,
    },
    buildings: DESTINATION_BUILDINGS,
    firestoreSeeded: fromFirestore,
  };
}

async function listDriverReservationsFirebase(userId: string) {
  const { zones, slots } = await loadZonesAndSlots();
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const slotById = new Map(slots.map((s) => [s.id, s]));

  try {
    const [resSnap, vehSnap, visSnap, audSnap] = await Promise.all([
      getDocs(query(collection(db, 'reservations'), where('user_id', '==', userId), limit(50))),
      getDocs(query(collection(db, 'vehicles'), where('user_id', '==', userId), limit(10))),
      getDocs(query(collection(db, 'visits'), where('user_id', '==', userId), limit(50))),
      getDocs(query(collection(db, 'reservation_audit'), where('user_id', '==', userId), limit(100))),
    ]);

    const vehById = new Map(
      vehSnap.docs.map((d) => [d.id, mapVehicle(d.data() as Record<string, unknown>, d.id)]),
    );
    const visByResId = new Map<string, Visit>();
    for (const d of visSnap.docs) {
      const v = mapVisit(d.data() as Record<string, unknown>, d.id);
      visByResId.set(v.reservation_id, v);
    }
    const auditsByResId = new Map<string, AuditEntry[]>();
    for (const d of audSnap.docs) {
      const a = mapAudit(d.data() as Record<string, unknown>, d.id);
      const list = auditsByResId.get(a.reservation_id) ?? [];
      list.push(a);
      auditsByResId.set(a.reservation_id, list);
    }

    const nowMs = Date.now();
    const list = resSnap.docs.map((d) => {
      const r = mapReservation(d.data() as Record<string, unknown>, d.id);
      const visit = visByResId.get(r.id) ?? null;
      const derived = deriveReservationStatus(r, visit, nowMs);
      const slot = slotById.get(r.slot_id) ?? null;
      const zone = slot ? zoneById.get(slot.zone_id) ?? null : null;
      const vehicle = r.vehicle_id ? vehById.get(r.vehicle_id) ?? null : null;
      const audit = (auditsByResId.get(r.id) ?? []).sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
      return {
        ...r,
        status: derived,
        derived_status: derived,
        slot,
        zone,
        vehicle,
        visit,
        audit,
      };
    });

    list.sort((a, b) => new Date(b.start_at).getTime() - new Date(a.start_at).getTime());
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'reservations');
  }
}

async function listVehiclesFirebase(userId: string): Promise<Vehicle[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'vehicles'), where('user_id', '==', userId), limit(10)),
    );
    const list = snap.docs.map((d) => mapVehicle(d.data() as Record<string, unknown>, d.id));
    list.sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'vehicles');
  }
}

async function listFavouritesFirebase(userId: string): Promise<Favourite[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'favourites'), where('user_id', '==', userId), limit(50)),
    );
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        user_id: String(data.user_id),
        slot_id: typeof data.slot_id === 'string' ? data.slot_id : null,
        zone_id: typeof data.zone_id === 'string' ? data.zone_id : null,
        created_at: tsToIso(data.created_at),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'favourites');
  }
}

async function listNotificationsFirebase(userId: string): Promise<AppNotification[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'notifications'), where('user_id', '==', userId), limit(50)),
    );
    const items = snap.docs.map((d) => mapNotification(d.data() as Record<string, unknown>, d.id));
    items.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
}

async function getSmartSuggestionsFirebase(
  userId: string,
  body: {
    start_at: string;
    end_at: string;
    vehicle_id?: string | null;
    destination_id?: string;
    exclude_reservation_id?: string;
  },
) {
  const { zones, slots } = await loadZonesAndSlots();
  const [occ, vehicles, favs, myResSnap] = await Promise.all([
    loadConfirmedOccupancy(),
    listVehiclesFirebase(userId),
    listFavouritesFirebase(userId),
    getDocs(query(collection(db, 'reservations'), where('user_id', '==', userId), limit(50))).catch(
      (err) => handleFirestoreError(err, OperationType.LIST, 'reservations'),
    ),
  ]);

  const veh = body.vehicle_id ? vehicles.find((v) => v.id === body.vehicle_id) ?? null : null;
  const favSlotIds = new Set(favs.filter((f) => f.slot_id).map((f) => f.slot_id!));
  const favZoneIds = new Set(favs.filter((f) => f.zone_id).map((f) => f.zone_id!));

  const slotById = new Map(slots.map((s) => [s.id, s]));
  const pastSlotCounts = new Map<string, number>();
  const pastZoneCounts = new Map<string, number>();
  for (const d of myResSnap.docs) {
    const r = mapReservation(d.data() as Record<string, unknown>, d.id);
    pastSlotCounts.set(r.slot_id, (pastSlotCounts.get(r.slot_id) ?? 0) + 1);
    const s = slotById.get(r.slot_id);
    if (s) pastZoneCounts.set(s.zone_id, (pastZoneCounts.get(s.zone_id) ?? 0) + 1);
  }

  const pseudoReservations: Reservation[] = occ.map((o) => ({
    id: o.id,
    slot_id: o.slot_id,
    user_id: '',
    vehicle_id: null,
    start_at: o.start_at,
    end_at: o.end_at,
    status: o.status as Reservation['status'],
    stored_status: o.status,
    created_at: o.start_at,
    updated_at: o.start_at,
  }));

  const visitsByResId = new Map<string, Visit>();
  for (const o of occ) {
    if (o.entered_at) {
      visitsByResId.set(o.id, {
        id: o.id,
        reservation_id: o.id,
        entered_at: o.entered_at,
        exited_at: o.exited_at,
        plate_number: null,
        vehicle_type: o.vehicle_type,
        vehicle_colour: o.vehicle_colour,
        recorded_by_entry: null,
        recorded_by_exit: null,
      });
    }
  }

  return computeSmartSuggestions({
    slots,
    zones,
    reservations: pseudoReservations,
    visitsByResId,
    startAt: body.start_at,
    endAt: body.end_at,
    vehicleType: veh?.type ?? null,
    accessibilityFlag: veh?.accessibility_flag ?? false,
    favouriteSlotIds: favSlotIds,
    favouriteZoneIds: favZoneIds,
    pastSlotCounts,
    pastZoneCounts,
    destinationId: body.destination_id,
    excludeReservationId: body.exclude_reservation_id,
  });
}

async function createReservationFirebase(
  userId: string,
  body: { slot_id: string; vehicle_id?: string | null; start_at: string; end_at: string },
): Promise<Reservation> {
  const startMs = new Date(body.start_at).getTime();
  const endMs = new Date(body.end_at).getTime();
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs <= startMs) {
    throw new FirebaseRepoError(400, 'End time must be after start time.');
  }
  if (endMs - startMs < 15 * 60_000) {
    throw new FirebaseRepoError(400, 'Minimum reservation duration is 15 minutes.');
  }
  if (endMs - startMs > 12 * 60 * 60_000) {
    throw new FirebaseRepoError(400, 'Maximum single reservation duration is 12 hours.');
  }

  const slotRef = doc(db, 'slots', body.slot_id);
  let slotSnap;
  try {
    slotSnap = await getDoc(slotRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `slots/${body.slot_id}`);
  }
  if (!slotSnap.exists()) {
    throw new FirebaseRepoError(
      400,
      'Campus bays have not been initialized in Firestore yet. Click "Initialize Campus Bays" in the banner above.',
    );
  }
  const slot = mapSlot(slotSnap.data() as Record<string, unknown>, slotSnap.id);
  if (slot.manual_occupied) {
    throw new FirebaseRepoError(409, `Bay ${slot.label} is temporarily blocked by campus operations.`);
  }

  let vehicle: Vehicle | null = null;
  if (body.vehicle_id) {
    const vehicles = await listVehiclesFirebase(userId);
    vehicle = vehicles.find((v) => v.id === body.vehicle_id) ?? null;
    if (!vehicle) {
      throw new FirebaseRepoError(400, 'Selected vehicle not found.');
    }
    if (!isVehicleCompatibleWithSlot(vehicle.type, slot.type, vehicle.accessibility_flag)) {
      throw new FirebaseRepoError(
        400,
        `${vehicle.nickname} (${vehicle.type}) cannot reserve ${slot.type} bay ${slot.label}.`,
      );
    }
  }

  // Check overlap in slot_occupancy
  const occ = await loadConfirmedOccupancy();
  const slotOccs = occ.filter((o) => o.slot_id === slot.id);
  const nowMs = Date.now();
  for (const o of slotOccs) {
    const derived = deriveReservationStatus(
      { start_at: o.start_at, end_at: o.end_at, status: o.status },
      o.entered_at ? { entered_at: o.entered_at, exited_at: o.exited_at } : null,
      nowMs,
    );
    if (!isBlockingStatus(derived)) continue;
    if (intervalsOverlap(o.start_at, o.end_at, body.start_at, body.end_at)) {
      throw new FirebaseRepoError(
        409,
        `Bay ${slot.label} already has a booking from ${formatCampusTime(o.start_at)} to ${formatCampusTime(o.end_at)}.`,
      );
    }
  }

  const resId = makeId('RES');
  const resCode = `SP-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const auditId = makeId('AUD');
  const notifId = makeId('NTF');
  const startIso = new Date(startMs).toISOString();
  const endIso = new Date(endMs).toISOString();

  const batch = writeBatch(db);
  batch.set(doc(db, 'reservations', resId), {
    id: resId,
    slot_id: slot.id,
    user_id: userId,
    vehicle_id: vehicle?.id ?? null,
    start_at: startIso,
    end_at: endIso,
    status: 'confirmed',
    reservation_code: resCode,
    modified_count: 0,
    extended_count: 0,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'slot_occupancy', resId), {
    id: resId,
    slot_id: slot.id,
    start_at: startIso,
    end_at: endIso,
    status: 'confirmed',
    entered_at: null,
    exited_at: null,
    vehicle_type: vehicle?.type ?? null,
    vehicle_colour: vehicle?.colour ?? null,
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'reservation_audit', auditId), {
    id: auditId,
    reservation_id: resId,
    user_id: userId,
    actor_id: userId,
    actor_role: 'driver',
    action: 'reservation_created',
    slot_label: slot.label,
    created_at: serverTimestamp(),
  });
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    user_id: userId,
    type: 'created',
    title: `Bay ${slot.label} reserved`,
    message: `Confirmed for ${formatCampusTime(startIso)} – ${formatCampusTime(endIso)}.`,
    reservation_id: resId,
    slot_id: slot.id,
    dedupe_key: `created-${resId}`,
    created_at: serverTimestamp(),
    read_at: null,
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reservations/${resId}`);
  }

  return {
    id: resId,
    slot_id: slot.id,
    user_id: userId,
    vehicle_id: vehicle?.id ?? null,
    start_at: startIso,
    end_at: endIso,
    status: deriveReservationStatus({ start_at: startIso, end_at: endIso, status: 'confirmed' }, null),
    stored_status: 'confirmed',
    reservation_code: resCode,
    modified_count: 0,
    extended_count: 0,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };
}

async function modifyReservationFirebase(
  userId: string,
  resId: string,
  patch: { slot_id?: string; start_at?: string; end_at?: string },
): Promise<Reservation> {
  const resRef = doc(db, 'reservations', resId);
  let resSnap;
  try {
    resSnap = await getDoc(resRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `reservations/${resId}`);
  }
  if (!resSnap.exists()) throw new FirebaseRepoError(404, 'Reservation not found.');
  const existing = mapReservation(resSnap.data() as Record<string, unknown>, resSnap.id);
  if (existing.user_id !== userId) throw new FirebaseRepoError(403, 'Access denied.');
  if (existing.stored_status !== 'confirmed') {
    throw new FirebaseRepoError(400, 'Only active or upcoming reservations can be modified.');
  }

  const nextSlotId = patch.slot_id ?? existing.slot_id;
  const nextStart = patch.start_at ? new Date(patch.start_at).toISOString() : existing.start_at;
  const nextEnd = patch.end_at ? new Date(patch.end_at).toISOString() : existing.end_at;
  if (new Date(nextEnd).getTime() <= new Date(nextStart).getTime()) {
    throw new FirebaseRepoError(400, 'End time must be after start time.');
  }

  const slotSnap = await getDoc(doc(db, 'slots', nextSlotId));
  if (!slotSnap.exists()) throw new FirebaseRepoError(404, 'Target bay not found.');
  const slot = mapSlot(slotSnap.data() as Record<string, unknown>, slotSnap.id);
  if (slot.manual_occupied) {
    throw new FirebaseRepoError(409, `Bay ${slot.label} is blocked.`);
  }

  const occ = await loadConfirmedOccupancy();
  for (const o of occ) {
    if (o.id === resId || o.slot_id !== nextSlotId) continue;
    const derived = deriveReservationStatus(
      { start_at: o.start_at, end_at: o.end_at, status: o.status },
      o.entered_at ? { entered_at: o.entered_at, exited_at: o.exited_at } : null,
    );
    if (isBlockingStatus(derived) && intervalsOverlap(o.start_at, o.end_at, nextStart, nextEnd)) {
      throw new FirebaseRepoError(
        409,
        `Bay ${slot.label} has an overlapping reservation (${formatCampusTime(o.start_at)} – ${formatCampusTime(o.end_at)}).`,
      );
    }
  }

  const isExtension = new Date(nextEnd).getTime() > new Date(existing.end_at).getTime() &&
    nextStart === existing.start_at &&
    nextSlotId === existing.slot_id;
  const nextExtendedCount = Math.min(20, (existing.extended_count ?? 0) + (isExtension ? 1 : 0));
  const nextModifiedCount = Math.min(20, (existing.modified_count ?? 0) + (isExtension ? 0 : 1));
  const auditId = makeId('AUD');
  const notifId = makeId('NTF');

  const batch = writeBatch(db);
  batch.update(resRef, {
    slot_id: nextSlotId,
    start_at: nextStart,
    end_at: nextEnd,
    modified_count: nextModifiedCount,
    extended_count: nextExtendedCount,
    updated_at: serverTimestamp(),
  });
  batch.update(doc(db, 'slot_occupancy', resId), {
    slot_id: nextSlotId,
    start_at: nextStart,
    end_at: nextEnd,
    status: 'confirmed',
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'reservation_audit', auditId), {
    id: auditId,
    reservation_id: resId,
    user_id: userId,
    actor_id: userId,
    actor_role: 'driver',
    action: isExtension ? 'reservation_extended' : 'reservation_modified',
    slot_label: slot.label,
    created_at: serverTimestamp(),
  });
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    user_id: userId,
    type: isExtension ? 'extended' : 'modified',
    title: isExtension ? `Bay ${slot.label} extended` : `Reservation updated (${slot.label})`,
    message: `Updated window: ${formatCampusTime(nextStart)} – ${formatCampusTime(nextEnd)}.`,
    reservation_id: resId,
    slot_id: slot.id,
    dedupe_key: `${isExtension ? 'ext' : 'mod'}-${resId}-${Date.now()}`,
    created_at: serverTimestamp(),
    read_at: null,
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reservations/${resId}`);
  }

  return {
    ...existing,
    slot_id: nextSlotId,
    start_at: nextStart,
    end_at: nextEnd,
    modified_count: nextModifiedCount,
    extended_count: nextExtendedCount,
    updated_at: new Date().toISOString(),
  };
}

async function cancelReservationFirebase(userId: string, resId: string): Promise<Reservation> {
  const resRef = doc(db, 'reservations', resId);
  let resSnap;
  try {
    resSnap = await getDoc(resRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `reservations/${resId}`);
  }
  if (!resSnap.exists()) throw new FirebaseRepoError(404, 'Reservation not found.');
  const existing = mapReservation(resSnap.data() as Record<string, unknown>, resSnap.id);
  if (existing.user_id !== userId) throw new FirebaseRepoError(403, 'Access denied.');
  if (existing.stored_status !== 'confirmed') {
    throw new FirebaseRepoError(400, 'Reservation cannot be cancelled in its current state.');
  }

  const slotSnap = await getDoc(doc(db, 'slots', existing.slot_id));
  const slotLabel = slotSnap.exists() ? String(slotSnap.data().label) : existing.slot_id;
  const auditId = makeId('AUD');
  const notifId = makeId('NTF');

  const batch = writeBatch(db);
  batch.update(resRef, {
    status: 'cancelled',
    updated_at: serverTimestamp(),
  });
  batch.update(doc(db, 'slot_occupancy', resId), {
    status: 'cancelled',
    updated_at: serverTimestamp(),
  });
  batch.set(doc(db, 'reservation_audit', auditId), {
    id: auditId,
    reservation_id: resId,
    user_id: userId,
    actor_id: userId,
    actor_role: 'driver',
    action: 'reservation_cancelled',
    slot_label: slotLabel,
    created_at: serverTimestamp(),
  });
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    user_id: userId,
    type: 'cancelled',
    title: `Reservation cancelled (${slotLabel})`,
    message: `Bay ${slotLabel} was released for ${formatCampusTime(existing.start_at)} – ${formatCampusTime(existing.end_at)}.`,
    reservation_id: resId,
    slot_id: existing.slot_id,
    dedupe_key: `cancel-${resId}`,
    created_at: serverTimestamp(),
    read_at: null,
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reservations/${resId}`);
  }

  return {
    ...existing,
    status: 'cancelled',
    stored_status: 'cancelled',
    updated_at: new Date().toISOString(),
  };
}

async function loadOpsCollections() {
  const [{ zones, slots }, uSnap, rSnap, vSnap, vehSnap, aSnap] = await Promise.all([
    loadZonesAndSlots(),
    getDocs(query(collection(db, 'users'), limit(100))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'users'),
    ),
    getDocs(query(collection(db, 'reservations'), limit(150))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'reservations'),
    ),
    getDocs(query(collection(db, 'visits'), limit(150))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'visits'),
    ),
    getDocs(query(collection(db, 'vehicles'), limit(150))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'vehicles'),
    ),
    getDocs(query(collection(db, 'reservation_audit'), limit(100))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, 'reservation_audit'),
    ),
  ]);

  return {
    zones,
    slots,
    usersById: new Map(uSnap.docs.map((d) => [d.id, mapProfile(d.data() as Record<string, unknown>, d.id)])),
    reservations: rSnap.docs.map((d) => mapReservation(d.data() as Record<string, unknown>, d.id)),
    visitsByResId: new Map(
      vSnap.docs.map((d) => {
        const v = mapVisit(d.data() as Record<string, unknown>, d.id);
        return [v.reservation_id, v];
      }),
    ),
    vehiclesById: new Map(vehSnap.docs.map((d) => [d.id, mapVehicle(d.data() as Record<string, unknown>, d.id)])),
    audits: aSnap.docs
      .map((d) => mapAudit(d.data() as Record<string, unknown>, d.id))
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()),
  };
}

async function getOpsBoardFirebase() {
  const { zones, slots, usersById, reservations, visitsByResId, vehiclesById, audits } =
    await loadOpsCollections();
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const slotById = new Map(slots.map((s) => [s.id, s]));
  const nowMs = Date.now();

  const arrivalsQueue = [];
  const insideNow = [];
  let expectedArrivals60m = 0;
  let overstays = 0;
  let noShowsToday = 0;
  const occupiedSlotIds = new Set<string>();

  for (const r of reservations) {
    const visit = visitsByResId.get(r.id) ?? null;
    const derived = deriveReservationStatus(r, visit, nowMs);
    const slot = slotById.get(r.slot_id);
    const zone = slot ? zoneById.get(slot.zone_id) : undefined;
    if (!slot || !zone) continue;
    const driver = usersById.get(r.user_id);
    const vehicle = r.vehicle_id ? vehiclesById.get(r.vehicle_id) ?? null : null;

    if (derived === 'no_show') {
      noShowsToday++;
    }

    if (visit && visit.entered_at && !visit.exited_at) {
      occupiedSlotIds.add(slot.id);
      const durMin = Math.max(0, Math.round((nowMs - new Date(visit.entered_at).getTime()) / 60_000));
      const overMin = Math.max(0, Math.round((nowMs - new Date(r.end_at).getTime()) / 60_000));
      const isOver = nowMs > new Date(r.end_at).getTime();
      if (isOver) overstays++;
      insideNow.push({
        visit,
        reservation: { ...r, status: derived },
        slot,
        zone,
        driver_name: driver?.display_name ?? 'Campus Driver',
        campus_id: driver?.campus_id ?? '',
        vehicle,
        duration_minutes: durMin,
        overstay_minutes: overMin,
        is_overstay: isOver,
      });
    } else if ((derived === 'upcoming' || derived === 'active') && !visit) {
      const minsToStart = Math.round((new Date(r.start_at).getTime() - nowMs) / 60_000);
      if (minsToStart >= -30 && minsToStart <= 60) expectedArrivals60m++;
      const gateCheck = canAttendantRecordEntry(r, visit, nowMs);
      arrivalsQueue.push({
        reservation: { ...r, derived_status: derived, status: derived },
        slot,
        zone,
        driver_name: driver?.display_name ?? 'Campus Driver',
        campus_id: driver?.campus_id ?? '',
        vehicle,
        minutes_to_start: minsToStart,
        can_record_entry: gateCheck.allowed,
        entry_block_reason: gateCheck.reason ?? null,
      });
    }
  }

  for (const s of slots) {
    if (s.manual_occupied) occupiedSlotIds.add(s.id);
  }

  arrivalsQueue.sort((a, b) => a.minutes_to_start - b.minutes_to_start);
  insideNow.sort((a, b) => Number(b.is_overstay) - Number(a.is_overstay) || b.duration_minutes - a.duration_minutes);

  return {
    kpis: {
      free_slots: Math.max(0, slots.length - occupiedSlotIds.size),
      total_slots: slots.length,
      expected_arrivals_60m: expectedArrivals60m,
      inside_now: insideNow.length,
      overstays,
      no_shows_today: noShowsToday,
      active_zones: zones.length,
    },
    arrivalsQueue,
    insideNow,
    recentActivity: audits.slice(0, 12),
  };
}

export async function dispatchFirebaseApi<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method ?? 'GET').toUpperCase();
  const parsedUrl = new URL(url, 'http://localhost');
  const pathname = parsedUrl.pathname;
  const body =
    typeof options.body === 'string' && options.body
      ? (JSON.parse(options.body) as Record<string, unknown>)
      : {};

  // --- AUTH ---
  if (pathname === '/api/auth/me' && method === 'GET') {
    const fbUser = auth.currentUser;
    if (!fbUser) return { user: null, mode: 'firebase' } as unknown as T;
    const profile = await ensureFirebaseUserProfile(fbUser);
    return { user: profile, mode: 'firebase' } as unknown as T;
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    await signOut(auth);
    return { ok: true } as unknown as T;
  }

  if (pathname === '/api/auth/keepalive' && method === 'POST') {
    await requireViewer();
    return { ok: true } as unknown as T;
  }

  if (pathname === '/api/auth/sign-out-all' && method === 'POST') {
    await signOut(auth);
    return { ok: true } as unknown as T;
  }

  if (pathname === '/api/auth/change-password' && method === 'POST') {
    throw new FirebaseRepoError(
      400,
      'Google Sign-In accounts manage passwords directly through Google Account settings.',
    );
  }

  // --- MAP ---
  if (pathname === '/api/map' && method === 'GET') {
    const atParam = parsedUrl.searchParams.get('at');
    const parsedMs = atParam ? new Date(atParam).getTime() : Date.now();
    const atMs = Number.isNaN(parsedMs) ? Date.now() : parsedMs;
    const snap = await getMapSnapshotFirebase(atMs);
    return snap as unknown as T;
  }

  // --- SEED / DEMO RESET ---
  if (pathname === '/api/demo/reset' && method === 'POST') {
    await requireViewer();
    const res = await initializeCampusFirestore();
    return {
      ok: true,
      mode: 'firebase',
      message: `Initialized ${res.zonesCreated} zones and ${res.slotsCreated} bays in Cloud Firestore.`,
    } as unknown as T;
  }

  const viewer = await requireViewer();

  // --- PROFILE ---
  if (pathname === '/api/profile' && method === 'PATCH') {
    const userRef = doc(db, 'users', viewer.id);
    const patch: Record<string, unknown> = { updated_at: serverTimestamp() };
    if (typeof body.display_name === 'string') {
      const trimmed = body.display_name.trim().slice(0, 80);
      if (trimmed.length < 2) throw new FirebaseRepoError(400, 'Display name must be at least 2 characters.');
      patch.display_name = trimmed;
    }
    if (typeof body.phone === 'string') patch.phone = body.phone.trim().slice(0, 24);
    if (typeof body.campus_id === 'string' && viewer.role === 'driver') {
      patch.campus_id = body.campus_id.trim().slice(0, 40);
    }
    if (typeof body.department === 'string') patch.department = body.department.trim().slice(0, 80);
    if (body.avatar_url === null) {
      patch.avatar_url = null;
    } else if (typeof body.avatar_url === 'string') {
      if (!body.avatar_url.startsWith('data:image/') || body.avatar_url.length > 350_000) {
        throw new FirebaseRepoError(400, 'Avatar must be a cropped image under 250 KB.');
      }
      patch.avatar_url = body.avatar_url;
    }
    if (body.preferences && typeof body.preferences === 'object') {
      patch.preferences = {
        ...viewer.preferences,
        ...(body.preferences as Partial<UserPreferences>),
      };
    }

    try {
      await updateDoc(userRef, patch);
      const updated = await getDoc(userRef);
      return { user: mapProfile((updated.data() ?? {}) as Record<string, unknown>, viewer.id) } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${viewer.id}`);
    }
  }

  if (pathname === '/api/profile/export' && method === 'GET') {
    const [reservations, vehicles, favourites, notifications, auditSnap] = await Promise.all([
      listDriverReservationsFirebase(viewer.id),
      listVehiclesFirebase(viewer.id),
      listFavouritesFirebase(viewer.id),
      listNotificationsFirebase(viewer.id),
      getDocs(query(collection(db, 'reservation_audit'), where('user_id', '==', viewer.id), limit(100))),
    ]);
    return {
      exported_at: new Date().toISOString(),
      profile: viewer,
      vehicles,
      favourites,
      reservations,
      notifications,
      audit: auditSnap.docs.map((d) => mapAudit(d.data() as Record<string, unknown>, d.id)),
    } as unknown as T;
  }

  if (pathname === '/api/profile' && method === 'DELETE') {
    if (body.confirmText !== 'DELETE') {
      throw new FirebaseRepoError(400, 'Type DELETE to confirm account deletion.');
    }
    try {
      await deleteDoc(doc(db, 'users', viewer.id));
      await signOut(auth);
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${viewer.id}`);
    }
  }

  if (pathname === '/api/audit/mine' && method === 'GET') {
    try {
      const q =
        viewer.role === 'attendant'
          ? query(collection(db, 'reservation_audit'), limit(100))
          : query(collection(db, 'reservation_audit'), where('user_id', '==', viewer.id), limit(50));
      const snap = await getDocs(q);
      const audit = snap.docs
        .map((d) => mapAudit(d.data() as Record<string, unknown>, d.id))
        .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { audit } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'reservation_audit');
    }
  }

  // --- RESERVATIONS ---
  if (pathname === '/api/reservations' && method === 'GET') {
    const reservations = await listDriverReservationsFirebase(viewer.id);
    return { reservations } as unknown as T;
  }

  if (pathname === '/api/reservations/suggestions' && method === 'POST') {
    const result = await getSmartSuggestionsFirebase(viewer.id, {
      start_at: String(body.start_at),
      end_at: String(body.end_at),
      vehicle_id: typeof body.vehicle_id === 'string' ? body.vehicle_id : null,
      destination_id: typeof body.destination_id === 'string' ? body.destination_id : undefined,
      exclude_reservation_id:
        typeof body.exclude_reservation_id === 'string' ? body.exclude_reservation_id : undefined,
    });
    return result as unknown as T;
  }

  if (pathname === '/api/reservations' && method === 'POST') {
    const reservation = await createReservationFirebase(viewer.id, {
      slot_id: String(body.slot_id ?? ''),
      vehicle_id: typeof body.vehicle_id === 'string' ? body.vehicle_id : null,
      start_at: String(body.start_at ?? ''),
      end_at: String(body.end_at ?? ''),
    });
    return { reservation } as unknown as T;
  }

  const resCancelMatch = pathname.match(/^\/api\/reservations\/([^/]+)\/cancel$/);
  if (resCancelMatch && method === 'POST') {
    const reservation = await cancelReservationFirebase(viewer.id, decodeURIComponent(resCancelMatch[1]));
    return { reservation } as unknown as T;
  }

  const resIdMatch = pathname.match(/^\/api\/reservations\/([^/]+)$/);
  if (resIdMatch && method === 'GET') {
    const targetId = decodeURIComponent(resIdMatch[1]);
    const list = await listDriverReservationsFirebase(viewer.id);
    const found = list.find((r) => r.id === targetId || r.reservation_code === targetId);
    if (!found) throw new FirebaseRepoError(404, 'Reservation not found.');
    return { reservation: found } as unknown as T;
  }

  if (resIdMatch && method === 'PATCH') {
    const targetId = decodeURIComponent(resIdMatch[1]);
    const reservation = await modifyReservationFirebase(viewer.id, targetId, {
      slot_id: typeof body.slot_id === 'string' ? body.slot_id : undefined,
      start_at: typeof body.start_at === 'string' ? body.start_at : undefined,
      end_at: typeof body.end_at === 'string' ? body.end_at : undefined,
    });
    return { reservation } as unknown as T;
  }

  // --- VEHICLES ---
  if (pathname === '/api/vehicles' && method === 'GET') {
    const vehicles = await listVehiclesFirebase(viewer.id);
    return { vehicles } as unknown as T;
  }

  if (pathname === '/api/vehicles' && method === 'POST') {
    const current = await listVehiclesFirebase(viewer.id);
    if (current.length >= 3) {
      throw new FirebaseRepoError(400, 'Maximum 3 saved vehicles allowed per driver.');
    }
    const nickname = String(body.nickname ?? '').trim().slice(0, 40);
    if (nickname.length < 2) throw new FirebaseRepoError(400, 'Vehicle nickname must be at least 2 characters.');
    const vehId = makeId('VEH');
    const colour = /^#[0-9A-Fa-f]{6}$/.test(String(body.colour ?? '')) ? String(body.colour) : '#168BFF';
    const type = (['hatchback', 'sedan', 'suv', 'motorbike', 'ev'].includes(String(body.type))
      ? String(body.type)
      : 'sedan') as VehicleType;
    const plate = String(body.plate_number ?? '').trim().slice(0, 20);
    const accessibilityFlag = Boolean(body.accessibility_flag);

    try {
      await setDoc(doc(db, 'vehicles', vehId), {
        id: vehId,
        user_id: viewer.id,
        nickname,
        type,
        colour,
        plate_number: plate,
        accessibility_flag: accessibilityFlag,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      return {
        vehicle: {
          id: vehId,
          user_id: viewer.id,
          nickname,
          type,
          colour,
          plate_number: plate,
          accessibility_flag: accessibilityFlag,
          created_at: new Date().toISOString(),
        },
      } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `vehicles/${vehId}`);
    }
  }

  const vehIdMatch = pathname.match(/^\/api\/vehicles\/([^/]+)$/);
  if (vehIdMatch && method === 'PATCH') {
    const vehId = decodeURIComponent(vehIdMatch[1]);
    const vehRef = doc(db, 'vehicles', vehId);
    const patch: Record<string, unknown> = { updated_at: serverTimestamp() };
    if (typeof body.nickname === 'string') {
      const trimmed = body.nickname.trim().slice(0, 40);
      if (trimmed.length < 2) {
        throw new FirebaseRepoError(400, 'Vehicle nickname must be at least 2 characters.');
      }
      patch.nickname = trimmed;
    }
    if (typeof body.type === 'string') {
      if (!['hatchback', 'sedan', 'suv', 'motorbike', 'ev'].includes(body.type)) {
        throw new FirebaseRepoError(400, 'Unsupported vehicle type.');
      }
      patch.type = body.type;
    }
    if (typeof body.colour === 'string') {
      patch.colour = /^#[0-9A-Fa-f]{6}$/.test(body.colour) ? body.colour : '#168BFF';
    }
    if (typeof body.plate_number === 'string') patch.plate_number = body.plate_number.trim().slice(0, 20);
    if (typeof body.accessibility_flag === 'boolean') patch.accessibility_flag = body.accessibility_flag;
    try {
      await updateDoc(vehRef, patch);
      const updated = await getDoc(vehRef);
      return { vehicle: mapVehicle((updated.data() ?? {}) as Record<string, unknown>, vehId) } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `vehicles/${vehId}`);
    }
  }

  if (vehIdMatch && method === 'DELETE') {
    const vehId = decodeURIComponent(vehIdMatch[1]);
    try {
      await deleteDoc(doc(db, 'vehicles', vehId));
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `vehicles/${vehId}`);
    }
  }

  // --- FAVOURITES ---
  if (pathname === '/api/favourites' && method === 'GET') {
    const favourites = await listFavouritesFirebase(viewer.id);
    return { favourites } as unknown as T;
  }

  if (pathname === '/api/favourites/toggle' && method === 'POST') {
    const slotId = typeof body.slot_id === 'string' && body.slot_id ? body.slot_id : null;
    const zoneId = typeof body.zone_id === 'string' && body.zone_id ? body.zone_id : null;
    if ((slotId ? 1 : 0) + (zoneId ? 1 : 0) !== 1) {
      throw new FirebaseRepoError(400, 'Provide exactly one slot_id or zone_id.');
    }
    const favId = sanitizeId(
      slotId ? `${viewer.id}__slot__${slotId}` : `${viewer.id}__zone__${zoneId}`,
    );
    const favRef = doc(db, 'favourites', favId);
    let favourited = false;
    try {
      const snap = await getDoc(favRef);
      if (snap.exists()) {
        await deleteDoc(favRef);
        favourited = false;
      } else {
        await setDoc(favRef, {
          id: favId,
          user_id: viewer.id,
          slot_id: slotId,
          zone_id: zoneId,
          created_at: serverTimestamp(),
        });
        favourited = true;
      }
      const favourites = await listFavouritesFirebase(viewer.id);
      return { favourited, favourites } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `favourites/${favId}`);
    }
  }

  // --- NOTIFICATIONS ---
  if (pathname === '/api/notifications' && method === 'GET') {
    const notifications = await listNotificationsFirebase(viewer.id);
    return { notifications } as unknown as T;
  }

  if (pathname === '/api/notifications/sync' && method === 'POST') {
    const existing = await listNotificationsFirebase(viewer.id);
    if (viewer.preferences.mute_reminders) {
      return { notifications: existing, newly_created: [] } as unknown as T;
    }
    const reservations = await listDriverReservationsFirebase(viewer.id);
    const existingKeys = new Set(existing.map((n) => n.dedupe_key));
    const leads = viewer.preferences.reminder_lead_minutes ?? [30, 15, 5];
    const maxLead = Math.max(15, ...leads);
    const nowMs = Date.now();
    const batch = writeBatch(db);
    let writes = 0;

    for (const r of reservations) {
      if (r.derived_status === 'upcoming') {
        const minsToStart = Math.round((new Date(r.start_at).getTime() - nowMs) / 60_000);
        if (minsToStart >= 0 && minsToStart <= maxLead) {
          const key = `starts_soon-${r.id}`;
          if (!existingKeys.has(key)) {
            const nid = makeId('NTF');
            batch.set(doc(db, 'notifications', nid), {
              id: nid,
              user_id: viewer.id,
              type: 'starts_soon',
              title: `Parking starts in ${minsToStart}m`,
              message: `Bay ${r.slot?.label ?? r.slot_id} starts at ${formatCampusTime(r.start_at)}.`,
              reservation_id: r.id,
              slot_id: r.slot_id,
              dedupe_key: key,
              created_at: serverTimestamp(),
              read_at: null,
            });
            writes++;
          }
        }
      } else if (r.derived_status === 'active' && r.visit?.entered_at && !r.visit.exited_at) {
        const minsToEnd = Math.round((new Date(r.end_at).getTime() - nowMs) / 60_000);
        if (minsToEnd >= 0 && minsToEnd <= 20) {
          const key = `ends_soon-${r.id}`;
          if (!existingKeys.has(key)) {
            const nid = makeId('NTF');
            batch.set(doc(db, 'notifications', nid), {
              id: nid,
              user_id: viewer.id,
              type: 'ends_soon',
              title: `Stay ends in ${minsToEnd}m`,
              message: `Extend or exit bay ${r.slot?.label ?? r.slot_id} before ${formatCampusTime(r.end_at)}.`,
              reservation_id: r.id,
              slot_id: r.slot_id,
              dedupe_key: key,
              created_at: serverTimestamp(),
              read_at: null,
            });
            writes++;
          }
        }
      }
    }

    if (writes > 0) {
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, 'notifications');
      }
    }
    const updated = await listNotificationsFirebase(viewer.id);
    return {
      notifications: updated,
      newly_created: updated.filter((n) => !existingKeys.has(n.dedupe_key)),
    } as unknown as T;
  }

  const ntfReadMatch = pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
  if (ntfReadMatch && method === 'POST') {
    const nid = decodeURIComponent(ntfReadMatch[1]);
    try {
      await updateDoc(doc(db, 'notifications', nid), {
        read_at: new Date().toISOString(),
      });
      return { ok: true } as unknown as T;
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${nid}`);
    }
  }

  if (pathname === '/api/notifications/read-all' && method === 'POST') {
    const items = await listNotificationsFirebase(viewer.id);
    const unread = items.filter((n) => !n.read_at);
    if (unread.length > 0) {
      const batch = writeBatch(db);
      const nowIso = new Date().toISOString();
      for (const n of unread) {
        batch.update(doc(db, 'notifications', n.id), { read_at: nowIso });
      }
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, 'notifications');
      }
    }
    return { ok: true } as unknown as T;
  }

  // --- ATTENDANT OPS ---
  if (pathname.startsWith('/api/ops/')) {
    const allowed = viewer.role === 'attendant' || (await isFirebaseAdminUser(viewer.id, viewer.email));
    if (!allowed) {
      throw new FirebaseRepoError(403, 'Attendant access only.');
    }

    if (pathname === '/api/ops/board' && method === 'GET') {
      const board = await getOpsBoardFirebase();
      return board as unknown as T;
    }

    if (pathname === '/api/ops/reservations' && method === 'GET') {
      const { zones, slots, usersById, reservations, visitsByResId, vehiclesById } =
        await loadOpsCollections();
      const zoneById = new Map(zones.map((z) => [z.id, z]));
      const slotById = new Map(slots.map((s) => [s.id, s]));
      const nowMs = Date.now();
      const items = reservations.map((r) => {
        const visit = visitsByResId.get(r.id) ?? null;
        const derived = deriveReservationStatus(r, visit, nowMs);
        const slot = slotById.get(r.slot_id) ?? null;
        const zone = slot ? zoneById.get(slot.zone_id) ?? null : null;
        const driver = usersById.get(r.user_id);
        const veh = r.vehicle_id ? vehiclesById.get(r.vehicle_id) ?? null : null;
        return {
          ...r,
          status: derived,
          derived_status: derived,
          slot,
          zone,
          driver_name: driver?.display_name ?? 'Campus Driver',
          campus_id: driver?.campus_id ?? '',
          vehicle: veh,
          visit,
        };
      });
      items.sort((a, b) => new Date(b.start_at).getTime() - new Date(a.start_at).getTime());
      return { reservations: items } as unknown as T;
    }

    if (pathname === '/api/ops/history' && method === 'GET') {
      const { zones, slots, usersById, reservations, visitsByResId, vehiclesById } =
        await loadOpsCollections();
      const zoneById = new Map(zones.map((z) => [z.id, z]));
      const slotById = new Map(slots.map((s) => [s.id, s]));
      const nowMs = Date.now();
      const records = reservations.map((r) => {
        const visit = visitsByResId.get(r.id) ?? null;
        const derived = deriveReservationStatus(r, visit, nowMs);
        const slot = slotById.get(r.slot_id);
        const zone = slot ? zoneById.get(slot.zone_id) : undefined;
        const driver = usersById.get(r.user_id);
        const veh = r.vehicle_id ? vehiclesById.get(r.vehicle_id) ?? null : null;
        const isOverstay = Boolean(
          visit &&
            ((visit.exited_at && new Date(visit.exited_at).getTime() > new Date(r.end_at).getTime()) ||
              (!visit.exited_at && nowMs > new Date(r.end_at).getTime())),
        );
        return {
          reservation_id: r.id,
          slot_id: r.slot_id,
          slot_label: slot?.label ?? r.slot_id,
          zone_id: zone?.id ?? '',
          zone_code: zone?.code ?? '',
          driver_name: driver?.display_name ?? 'Campus Driver',
          plate_number: visit?.plate_number ?? veh?.plate_number ?? null,
          planned_start: r.start_at,
          planned_end: r.end_at,
          entered_at: visit?.entered_at ?? null,
          exited_at: visit?.exited_at ?? null,
          status: derived,
          is_overstay: isOverstay,
        };
      });
      records.sort((a, b) => new Date(b.planned_start).getTime() - new Date(a.planned_start).getTime());
      return { records } as unknown as T;
    }

    if (pathname === '/api/ops/find' && method === 'GET') {
      const q = (parsedUrl.searchParams.get('q') ?? '').trim().toLowerCase();
      const { zones, slots, usersById, reservations, visitsByResId, vehiclesById } =
        await loadOpsCollections();
      const zoneById = new Map(zones.map((z) => [z.id, z]));
      const slotById = new Map(slots.map((s) => [s.id, s]));
      const nowMs = Date.now();
      const results = reservations
        .filter((r) => {
          if (!q) return true;
          const slot = slotById.get(r.slot_id);
          const driver = usersById.get(r.user_id);
          const visit = visitsByResId.get(r.id);
          const veh = r.vehicle_id ? vehiclesById.get(r.vehicle_id) : null;
          return (
            r.id.toLowerCase().includes(q) ||
            (r.reservation_code ?? '').toLowerCase().includes(q) ||
            (slot?.label ?? '').toLowerCase().includes(q) ||
            (driver?.display_name ?? '').toLowerCase().includes(q) ||
            (driver?.campus_id ?? '').toLowerCase().includes(q) ||
            (visit?.plate_number ?? '').toLowerCase().includes(q) ||
            (veh?.plate_number ?? '').toLowerCase().includes(q)
          );
        })
        .slice(0, 40)
        .map((r) => {
          const visit = visitsByResId.get(r.id) ?? null;
          const derived = deriveReservationStatus(r, visit, nowMs);
          const slot = slotById.get(r.slot_id) ?? null;
          const zone = slot ? zoneById.get(slot.zone_id) ?? null : null;
          const driver = usersById.get(r.user_id);
          const veh = r.vehicle_id ? vehiclesById.get(r.vehicle_id) ?? null : null;
          return {
            reservation: { ...r, status: derived },
            slot,
            zone,
            driver_name: driver?.display_name ?? 'Campus Driver',
            campus_id: driver?.campus_id ?? '',
            vehicle: veh,
            visit,
            derived_status: derived,
          };
        });
      return { results } as unknown as T;
    }

    if (pathname === '/api/ops/entry' && method === 'POST') {
      const resId = String(body.reservation_id ?? '');
      const resSnap = await getDoc(doc(db, 'reservations', resId));
      if (!resSnap.exists()) throw new FirebaseRepoError(404, 'Reservation not found.');
      const res = mapReservation(resSnap.data() as Record<string, unknown>, resSnap.id);

      const visitSnap = await getDoc(doc(db, 'visits', resId));
      const existingVisit = visitSnap.exists()
        ? mapVisit(visitSnap.data() as Record<string, unknown>, visitSnap.id)
        : null;
      const check = canAttendantRecordEntry(res, existingVisit);
      if (!check.allowed) {
        throw new FirebaseRepoError(400, check.reason ?? 'Entry cannot be recorded.');
      }

      const slotSnap = await getDoc(doc(db, 'slots', res.slot_id));
      const slotLabel = slotSnap.exists() ? String(slotSnap.data().label) : res.slot_id;
      const veh = res.vehicle_id
        ? await getDoc(doc(db, 'vehicles', res.vehicle_id)).then((s) =>
            s.exists() ? mapVehicle(s.data() as Record<string, unknown>, s.id) : null,
          )
        : null;

      const nowIso = new Date().toISOString();
      const plate =
        typeof body.plate_number === 'string' && body.plate_number.trim()
          ? body.plate_number.trim().slice(0, 24)
          : veh?.plate_number ?? null;
      const vType = (veh?.type ?? (body.vehicle_type as VehicleType | undefined) ?? 'sedan') as VehicleType;
      const vColour = veh?.colour && /^#[0-9A-Fa-f]{6}$/.test(veh.colour) ? veh.colour : '#168BFF';
      const auditId = makeId('AUD');
      const notifId = makeId('NTF');

      const batch = writeBatch(db);
      batch.set(doc(db, 'visits', resId), {
        id: resId,
        reservation_id: resId,
        user_id: res.user_id,
        slot_id: res.slot_id,
        entered_at: nowIso,
        exited_at: null,
        plate_number: plate,
        vehicle_type: vType,
        vehicle_colour: vColour,
        recorded_by_entry: viewer.id,
        recorded_by_exit: null,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      batch.update(doc(db, 'slot_occupancy', resId), {
        entered_at: nowIso,
        vehicle_type: vType,
        vehicle_colour: vColour,
        updated_at: serverTimestamp(),
      });
      batch.set(doc(db, 'reservation_audit', auditId), {
        id: auditId,
        reservation_id: resId,
        user_id: res.user_id,
        actor_id: viewer.id,
        actor_role: 'attendant',
        action: 'entry_recorded',
        slot_label: slotLabel,
        created_at: serverTimestamp(),
      });
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        user_id: res.user_id,
        type: 'entry',
        title: `Gate entry recorded (${slotLabel})`,
        message: `Attendant checked in your vehicle at ${formatCampusTime(nowIso)}.`,
        reservation_id: resId,
        slot_id: res.slot_id,
        dedupe_key: `entry-${resId}`,
        created_at: serverTimestamp(),
        read_at: null,
      });

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `visits/${resId}`);
      }

      return {
        visit: {
          id: resId,
          reservation_id: resId,
          entered_at: nowIso,
          exited_at: null,
          plate_number: plate,
          vehicle_type: vType,
          vehicle_colour: vColour,
          recorded_by_entry: viewer.id,
          recorded_by_exit: null,
        },
        reservation: res,
      } as unknown as T;
    }

    if (pathname === '/api/ops/exit' && method === 'POST') {
      const resId = String(body.reservation_id ?? '');
      const [resSnap, visitSnap] = await Promise.all([
        getDoc(doc(db, 'reservations', resId)),
        getDoc(doc(db, 'visits', resId)),
      ]);
      if (!resSnap.exists()) throw new FirebaseRepoError(404, 'Reservation not found.');
      if (!visitSnap.exists()) throw new FirebaseRepoError(400, 'No entry visit found for this reservation.');
      const res = mapReservation(resSnap.data() as Record<string, unknown>, resSnap.id);
      const visit = mapVisit(visitSnap.data() as Record<string, unknown>, visitSnap.id);
      if (visit.exited_at) throw new FirebaseRepoError(400, 'Exit was already recorded.');

      const slotSnap = await getDoc(doc(db, 'slots', res.slot_id));
      const slotLabel = slotSnap.exists() ? String(slotSnap.data().label) : res.slot_id;
      const nowIso = new Date().toISOString();
      const auditId = makeId('AUD');
      const notifId = makeId('NTF');

      const batch = writeBatch(db);
      batch.update(doc(db, 'visits', resId), {
        exited_at: nowIso,
        recorded_by_exit: viewer.id,
        updated_at: serverTimestamp(),
      });
      batch.update(doc(db, 'reservations', resId), {
        status: 'completed',
        updated_at: serverTimestamp(),
      });
      batch.update(doc(db, 'slot_occupancy', resId), {
        status: 'completed',
        exited_at: nowIso,
        updated_at: serverTimestamp(),
      });
      batch.set(doc(db, 'reservation_audit', auditId), {
        id: auditId,
        reservation_id: resId,
        user_id: res.user_id,
        actor_id: viewer.id,
        actor_role: 'attendant',
        action: 'exit_recorded',
        slot_label: slotLabel,
        created_at: serverTimestamp(),
      });
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        user_id: res.user_id,
        type: 'exit',
        title: `Gate exit recorded (${slotLabel})`,
        message: `Stay completed at ${formatCampusTime(nowIso)}. Bay ${slotLabel} is now free.`,
        reservation_id: resId,
        slot_id: res.slot_id,
        dedupe_key: `exit-${resId}`,
        created_at: serverTimestamp(),
        read_at: null,
      });

      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.WRITE, `visits/${resId}`);
      }

      return {
        visit: { ...visit, exited_at: nowIso, recorded_by_exit: viewer.id },
        reservation: { ...res, status: 'completed' },
      } as unknown as T;
    }

    const slotToggleMatch = pathname.match(/^\/api\/ops\/slots\/([^/]+)$/);
    if (slotToggleMatch && method === 'PATCH') {
      const slotId = decodeURIComponent(slotToggleMatch[1]);
      const manualOccupied = Boolean(body.manual_occupied ?? body.is_blocked);
      const blockedReason =
        typeof body.blocked_reason === 'string' && body.blocked_reason.trim()
          ? body.blocked_reason.trim().slice(0, 160)
          : null;
      try {
        const slotRef = doc(db, 'slots', slotId);
        await updateDoc(slotRef, {
          manual_occupied: manualOccupied,
          blocked_reason: manualOccupied ? blockedReason ?? 'Blocked by attendant' : null,
          updated_at: serverTimestamp(),
        });
        const snap = await getDoc(slotRef);
        return { slot: mapSlot((snap.data() ?? {}) as Record<string, unknown>, slotId) } as unknown as T;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `slots/${slotId}`);
      }
    }

    if (pathname === '/api/ops/shift' && method === 'GET') {
      const { visitsByResId } = await loadOpsCollections();
      let entries = 0;
      let exits = 0;
      for (const v of visitsByResId.values()) {
        if (v.recorded_by_entry === viewer.id) entries++;
        if (v.recorded_by_exit === viewer.id) exits++;
      }
      return {
        shift: {
          attendant_name: viewer.display_name,
          staff_id: viewer.staff_id || 'ATT-01',
          assigned_lot: viewer.assigned_lot || 'Main Campus North & Central',
          entries_recorded: entries,
          exits_recorded: exits,
          active_since: viewer.last_sign_in_at ?? new Date().toISOString(),
        },
      } as unknown as T;
    }
  }

  throw new FirebaseRepoError(404, `Endpoint not supported in Firebase mode: ${method} ${pathname}`);
}
