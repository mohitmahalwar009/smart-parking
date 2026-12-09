export const CAMPUS_TIMEZONE = 'Asia/Kolkata';
export const NO_SHOW_GRACE_MINUTES = 30;
export const ENTRY_EARLY_WINDOW_MINUTES = 30;
export const ENTRY_LATE_WINDOW_MINUTES = 60;

export type UserRole = 'driver' | 'attendant';
export type SlotType = 'car' | 'bike' | 'ev' | 'accessible';
export type VehicleType = 'hatchback' | 'sedan' | 'suv' | 'motorbike' | 'ev';
export type StoredReservationStatus = 'confirmed' | 'cancelled' | 'completed' | 'no_show';
export type ReservationStatus = 'upcoming' | 'active' | 'completed' | 'no_show' | 'cancelled';
export type MapSlotState = 'available' | 'reserved' | 'occupied';
export type ThemePreference = 'system' | 'light' | 'dark';
export type QualityTier = 'high' | 'medium' | 'low';

export interface Zone {
  id: string;
  code: string;
  label: string;
  description: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  accentHex: string;
}

export interface Slot {
  id: string;
  zone_id: string;
  label: string;
  type: SlotType;
  x: number;
  z: number;
  rotation: number;
  manual_occupied?: boolean;
}

export interface Reservation {
  id: string;
  slot_id: string;
  user_id: string;
  vehicle_id: string | null;
  start_at: string;
  end_at: string;
  status: ReservationStatus;
  stored_status?: StoredReservationStatus;
  reservation_code?: string;
  created_at: string;
  updated_at: string;
  modified_count?: number;
  extended_count?: number;
}

export interface Visit {
  id: string;
  reservation_id: string;
  entered_at: string;
  exited_at: string | null;
  plate_number: string | null;
  vehicle_type: VehicleType | null;
  vehicle_colour: string | null;
  recorded_by_entry: string | null;
  recorded_by_exit: string | null;
}

export interface UserPreferences {
  theme: ThemePreference;
  quality: QualityTier;
  reduce_motion_override: boolean;
  ripple_cursor: boolean;
  sound_alerts: boolean;
  toast_alerts: boolean;
  reminder_lead_minutes: number[];
  mute_reminders: boolean;
  default_vehicle_id: string | null;
  default_destination_id: string;
  preferred_zone_id: string | null;
  preferred_duration_minutes: number;
  compact_density: boolean;
  default_ops_view: 'map' | 'split' | 'table';
  text_scale: 'normal' | 'large';
  onboarding_completed: boolean;
}

export interface Profile {
  id: string;
  role: UserRole;
  display_name: string;
  email: string;
  phone: string;
  campus_id: string;
  staff_id: string;
  assigned_lot: string;
  department: string;
  avatar_url: string | null;
  avatar_colour: string;
  disabled?: boolean;
  preferences: UserPreferences;
  created_at: string;
  last_sign_in_at: string | null;
}

export interface Vehicle {
  id: string;
  user_id: string;
  nickname: string;
  type: VehicleType;
  colour: string;
  plate_number: string;
  accessibility_flag: boolean;
  created_at: string;
}

export interface Favourite {
  id: string;
  user_id: string;
  slot_id: string | null;
  zone_id: string | null;
  created_at: string;
}

export interface AppNotification {
  id: string;
  user_id: string;
  type:
    | 'starts_soon'
    | 'ends_soon'
    | 'no_show'
    | 'created'
    | 'modified'
    | 'extended'
    | 'cancelled'
    | 'entry'
    | 'exit';
  title: string;
  message: string;
  reservation_id: string | null;
  slot_id: string | null;
  dedupe_key: string;
  created_at: string;
  read_at: string | null;
}

export interface AuditEntry {
  id: string;
  reservation_id: string;
  actor_id: string;
  actor_role: UserRole | 'system';
  action: string;
  old_values: Record<string, unknown> | null;
  new_values: Record<string, unknown> | null;
  created_at: string;
}

export interface DestinationBuilding {
  id: string;
  label: string;
  x: number;
  z: number;
}

export const DESTINATION_BUILDINGS: DestinationBuilding[] = [
  { id: 'entry_gate', label: 'Main Entry Gate', x: -29, z: 0 },
  { id: 'academic_block', label: 'Academic Block North', x: -17, z: -24 },
  { id: 'innovation_lab', label: 'Innovation & Tech Center', x: 20, z: -22 },
  { id: 'library_hub', label: 'Central Library & Hub', x: -16, z: 24 },
];

export const GATE_COORDS = {
  entry: { x: -29, z: -3.5 },
  exit: { x: -29, z: 3.5 },
  booth: { x: -26, z: 0 },
};

export interface MapSlotSnapshot {
  slot: Slot;
  zone: Zone;
  state: MapSlotState;
  derived_status: ReservationStatus | null;
  is_mine: boolean;
  is_favourite_slot: boolean;
  is_favourite_zone: boolean;
  is_arriving_soon: boolean;
  is_overstay: boolean;
  vehicle_type: VehicleType | null;
  vehicle_colour: string | null;
  // Driver sees own reservation info only; Attendant sees operational details; Public sees null
  reservation_summary: {
    id: string;
    start_at: string;
    end_at: string;
    status: ReservationStatus;
    entered_at: string | null;
    exited_at: string | null;
    driver_name?: string;
    campus_id?: string;
    plate_number?: string | null;
    vehicle_nickname?: string | null;
    overstay_minutes?: number;
  } | null;
}

export const SUGGESTION_WEIGHTS = {
  vehicleMatch: 30,
  favouriteSlot: 25,
  favouriteZone: 15,
  proximity: 20,
  lowCrowding: 15,
  snugFit: 10,
  historyBonus: 10,
} as const;

export function intervalsOverlap(
  aStartIso: string,
  aEndIso: string,
  bStartIso: string,
  bEndIso: string,
): boolean {
  const aStart = new Date(aStartIso).getTime();
  const aEnd = new Date(aEndIso).getTime();
  const bStart = new Date(bStartIso).getTime();
  const bEnd = new Date(bEndIso).getTime();
  return aStart < bEnd && aEnd > bStart;
}

export function isBlockingStatus(status: ReservationStatus): boolean {
  return status === 'upcoming' || status === 'active';
}

export function deriveReservationStatus(
  res: {
    start_at: string;
    end_at: string;
    status: ReservationStatus | StoredReservationStatus;
  },
  visit: Pick<Visit, 'entered_at' | 'exited_at'> | null | undefined,
  nowMs: number = Date.now(),
  graceMinutes: number = NO_SHOW_GRACE_MINUTES,
): ReservationStatus {
  if (res.status === 'cancelled') return 'cancelled';
  if (res.status === 'completed' || (visit && visit.exited_at)) return 'completed';
  if (res.status === 'no_show') return 'no_show';
  if (visit && visit.entered_at && !visit.exited_at) return 'active';

  const startMs = new Date(res.start_at).getTime();
  const endMs = new Date(res.end_at).getTime();

  if (nowMs >= endMs) {
    return visit && visit.entered_at ? 'completed' : 'no_show';
  }
  if (nowMs >= startMs) {
    const graceCutoff = startMs + graceMinutes * 60_000;
    if (!visit?.entered_at && nowMs >= graceCutoff) {
      return 'no_show';
    }
    return 'active';
  }
  return 'upcoming';
}

export function canAttendantRecordEntry(
  res: Pick<Reservation, 'start_at' | 'end_at' | 'status'>,
  visit: Pick<Visit, 'entered_at' | 'exited_at'> | null | undefined,
  nowMs: number = Date.now(),
): { allowed: boolean; reason?: string } {
  const derived = deriveReservationStatus(res, visit, nowMs);
  if (derived === 'cancelled') {
    return { allowed: false, reason: 'Reservation was cancelled.' };
  }
  if (derived === 'completed') {
    return { allowed: false, reason: 'Reservation is already completed.' };
  }
  if (derived === 'no_show') {
    return { allowed: false, reason: 'Grace window expired (marked no-show).' };
  }
  if (visit && visit.entered_at && !visit.exited_at) {
    return { allowed: false, reason: 'Vehicle is already recorded inside.' };
  }
  const startMs = new Date(res.start_at).getTime();
  const endMs = new Date(res.end_at).getTime();
  const earliest = startMs - ENTRY_EARLY_WINDOW_MINUTES * 60_000;
  const latest = Math.min(endMs, startMs + ENTRY_LATE_WINDOW_MINUTES * 60_000);
  if (nowMs < earliest) {
    return {
      allowed: false,
      reason: `Entry opens ${ENTRY_EARLY_WINDOW_MINUTES} min before scheduled start.`,
    };
  }
  if (nowMs > latest) {
    return { allowed: false, reason: 'Entry window has closed for this reservation.' };
  }
  return { allowed: true };
}

export function isVehicleCompatibleWithSlot(
  vehicleType: VehicleType | null | undefined,
  slotType: SlotType,
  accessibilityFlag: boolean = false,
): boolean {
  if (!vehicleType) {
    return accessibilityFlag ? true : slotType !== 'accessible';
  }
  if (vehicleType === 'motorbike') {
    return slotType === 'bike';
  }
  if (vehicleType === 'ev') {
    if (accessibilityFlag && slotType === 'accessible') return true;
    return slotType === 'ev' || slotType === 'car';
  }
  // hatchback, sedan, suv
  if (accessibilityFlag && slotType === 'accessible') return true;
  return slotType === 'car';
}

export function distanceMeters(ax: number, az: number, bx: number, bz: number): number {
  const dx = ax - bx;
  const dz = az - bz;
  return Math.round(Math.hypot(dx, dz) * 1.45);
}

export function computeRoutePoints(
  fromX: number,
  fromZ: number,
  slot: Pick<Slot, 'x' | 'z'>,
): Array<{ x: number; z: number }> {
  // Campus driving lanes run along x = -18, 0, 18 and z = -10, 0, 10
  const laneZ = slot.z < 0 ? -10 : 10;
  const entryLaneX = fromX < -20 ? -21 : fromX;
  const pts: Array<{ x: number; z: number }> = [
    { x: fromX, z: fromZ },
    { x: entryLaneX, z: 0 },
    { x: entryLaneX, z: laneZ },
    { x: slot.x, z: laneZ },
    { x: slot.x, z: slot.z },
  ];
  return pts;
}

export interface SuggestionCandidate {
  slot: Slot;
  zone: Zone;
  score: number;
  distance_meters: number;
  reasons: string[];
  breakdown: Record<string, number>;
}

export function computeSmartSuggestions(params: {
  slots: Slot[];
  zones: Zone[];
  reservations: Reservation[];
  visitsByResId: Map<string, Visit>;
  startAt: string;
  endAt: string;
  vehicleType?: VehicleType | null;
  accessibilityFlag?: boolean;
  favouriteSlotIds: Set<string>;
  favouriteZoneIds: Set<string>;
  pastSlotCounts: Map<string, number>;
  pastZoneCounts: Map<string, number>;
  destinationId?: string;
  excludeReservationId?: string;
  nowMs?: number;
}): {
  suggestions: SuggestionCandidate[];
  alternativeWindows: Array<{ start_at: string; end_at: string; free_count: number }>;
} {
  const nowMs = params.nowMs ?? Date.now();
  const zoneById = new Map(params.zones.map((z) => [z.id, z]));
  const dest =
    DESTINATION_BUILDINGS.find((b) => b.id === params.destinationId) ?? DESTINATION_BUILDINGS[0];

  // Compute crowding per zone in requested interval
  const zoneBusyCount = new Map<string, number>();
  const zoneTotalCount = new Map<string, number>();
  for (const s of params.slots) {
    zoneTotalCount.set(s.zone_id, (zoneTotalCount.get(s.zone_id) ?? 0) + 1);
  }

  const slotBlockingReservations = new Map<string, Reservation[]>();
  for (const r of params.reservations) {
    if (params.excludeReservationId && r.id === params.excludeReservationId) continue;
    const derived = deriveReservationStatus(r, params.visitsByResId.get(r.id), nowMs);
    if (!isBlockingStatus(derived)) continue;
    const list = slotBlockingReservations.get(r.slot_id) ?? [];
    list.push(r);
    slotBlockingReservations.set(r.slot_id, list);

    if (intervalsOverlap(r.start_at, r.end_at, params.startAt, params.endAt)) {
      const slot = params.slots.find((s) => s.id === r.slot_id);
      if (slot) {
        zoneBusyCount.set(slot.zone_id, (zoneBusyCount.get(slot.zone_id) ?? 0) + 1);
      }
    }
  }

  const reqStartMs = new Date(params.startAt).getTime();
  const reqEndMs = new Date(params.endAt).getTime();
  const candidates: SuggestionCandidate[] = [];

  for (const slot of params.slots) {
    if (
      !isVehicleCompatibleWithSlot(
        params.vehicleType,
        slot.type,
        params.accessibilityFlag ?? false,
      )
    ) {
      continue;
    }
    const blocking = slotBlockingReservations.get(slot.id) ?? [];
    const hasConflict = blocking.some((r) =>
      intervalsOverlap(r.start_at, r.end_at, params.startAt, params.endAt),
    );
    if (hasConflict || slot.manual_occupied) continue;

    const zone = zoneById.get(slot.zone_id);
    if (!zone) continue;

    const breakdown: Record<string, number> = {};
    const reasons: string[] = [];

    // 1. Exact vehicle-type match bonus
    let matchScore = 15;
    if (params.vehicleType === 'ev' && slot.type === 'ev') {
      matchScore = SUGGESTION_WEIGHTS.vehicleMatch;
      reasons.push('Dedicated EV charger bay');
    } else if (params.vehicleType === 'motorbike' && slot.type === 'bike') {
      matchScore = SUGGESTION_WEIGHTS.vehicleMatch;
      reasons.push('Sized for two-wheeler');
    } else if (params.accessibilityFlag && slot.type === 'accessible') {
      matchScore = SUGGESTION_WEIGHTS.vehicleMatch;
      reasons.push('Accessible wide bay');
    } else if (slot.type === 'car') {
      matchScore = 22;
    }
    breakdown.vehicleMatch = matchScore;

    // 2. Favourite slot / zone
    let favScore = 0;
    if (params.favouriteSlotIds.has(slot.id)) {
      favScore += SUGGESTION_WEIGHTS.favouriteSlot;
      reasons.push('Saved favourite bay');
    } else if (params.favouriteZoneIds.has(slot.zone_id)) {
      favScore += SUGGESTION_WEIGHTS.favouriteZone;
      reasons.push(`Preferred ${zone.code}`);
    }
    breakdown.favourite = favScore;

    // 3. Proximity to destination building or entry gate
    const dist = distanceMeters(slot.x, slot.z, dest.x, dest.z);
    const proxScore = Math.max(0, Math.round(SUGGESTION_WEIGHTS.proximity * (1 - dist / 95)));
    breakdown.proximity = proxScore;
    if (proxScore >= 13) {
      reasons.push(`${dist}m walk to ${dest.label}`);
    }

    // 4. Zone crowding in requested interval
    const zTotal = zoneTotalCount.get(slot.zone_id) ?? 1;
    const zBusy = zoneBusyCount.get(slot.zone_id) ?? 0;
    const freeRatio = Math.max(0, 1 - zBusy / zTotal);
    const crowdScore = Math.round(SUGGESTION_WEIGHTS.lowCrowding * freeRatio);
    breakdown.lowCrowding = crowdScore;
    if (freeRatio >= 0.65) {
      reasons.push(`${zone.code} has ample space`);
    }

    // 5. Snug fit with neighbouring reservations (reduces fragmentation)
    let snugScore = 0;
    for (const r of blocking) {
      const rStart = new Date(r.start_at).getTime();
      const rEnd = new Date(r.end_at).getTime();
      const gapBefore = Math.abs(reqStartMs - rEnd);
      const gapAfter = Math.abs(rStart - reqEndMs);
      if (gapBefore <= 30 * 60_000 || gapAfter <= 30 * 60_000) {
        snugScore = SUGGESTION_WEIGHTS.snugFit;
        reasons.push('Minimises schedule gap');
        break;
      }
    }
    breakdown.snugFit = snugScore;

    // 6. Past history familiarity
    const slotUses = params.pastSlotCounts.get(slot.id) ?? 0;
    const zoneUses = params.pastZoneCounts.get(slot.zone_id) ?? 0;
    const histScore = Math.min(SUGGESTION_WEIGHTS.historyBonus, slotUses * 5 + zoneUses * 2);
    breakdown.historyBonus = histScore;
    if (slotUses > 0) {
      reasons.push('Previously parked here');
    }

    if (reasons.length === 0) {
      reasons.push(`${dist}m from ${dest.label}`);
    }

    const totalScore = Object.values(breakdown).reduce((acc, v) => acc + v, 0);
    candidates.push({
      slot,
      zone,
      score: totalScore,
      distance_meters: dist,
      reasons: reasons.slice(0, 2),
      breakdown,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.distance_meters - b.distance_meters);
  const suggestions = candidates.slice(0, 3);

  // If no compatible slots are free, probe nearby 30-min shifted windows (+/- 3 hours)
  const alternativeWindows: Array<{ start_at: string; end_at: string; free_count: number }> = [];
  if (suggestions.length === 0) {
    const durationMs = reqEndMs - reqStartMs;
    const offsets = [30, 60, 90, 120, -30, -60];
    for (const offMin of offsets) {
      const candStart = new Date(reqStartMs + offMin * 60_000);
      if (candStart.getTime() < nowMs - 5 * 60_000) continue;
      const candEnd = new Date(candStart.getTime() + durationMs);
      const candStartIso = candStart.toISOString();
      const candEndIso = candEnd.toISOString();
      let freeCount = 0;
      for (const slot of params.slots) {
        if (
          !isVehicleCompatibleWithSlot(
            params.vehicleType,
            slot.type,
            params.accessibilityFlag ?? false,
          ) ||
          slot.manual_occupied
        ) {
          continue;
        }
        const blocking = slotBlockingReservations.get(slot.id) ?? [];
        if (!blocking.some((r) => intervalsOverlap(r.start_at, r.end_at, candStartIso, candEndIso))) {
          freeCount++;
        }
      }
      if (freeCount > 0) {
        alternativeWindows.push({
          start_at: candStartIso,
          end_at: candEndIso,
          free_count: freeCount,
        });
      }
      if (alternativeWindows.length >= 3) break;
    }
  }

  return { suggestions, alternativeWindows };
}

export function formatCampusTime(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: CAMPUS_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(date);
}

export function formatCampusDate(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: CAMPUS_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export function formatCampusDateTime(iso: string | Date): string {
  return `${formatCampusDate(iso)} · ${formatCampusTime(iso)}`;
}

export function formatDurationMinutes(minutes: number): string {
  if (minutes < 0) minutes = 0;
  const hrs = Math.floor(minutes / 60);
  const mins = Math.round(minutes % 60);
  if (hrs === 0) return `${mins}m`;
  if (mins === 0) return `${hrs}h`;
  return `${hrs}h ${mins}m`;
}

export function toCampusDateInput(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CAMPUS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return parts; // YYYY-MM-DD
}

export function campusDateTimeToUtcIso(dateStr: string, timeStr: string): string {
  // Campus timezone Asia/Kolkata is fixed UTC+05:30
  const trimmedTime = timeStr.trim();
  const normalizedTime = /^\d{2}:\d{2}:\d{2}$/.test(trimmedTime)
    ? trimmedTime
    : `${trimmedTime.slice(0, 5)}:00`;
  const local = `${dateStr}T${normalizedTime}+05:30`;
  const parsed = new Date(local);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error('Invalid date or time value');
  }
  return parsed.toISOString();
}

export function getDefaultReservationWindow(
  durationMinutes: number = 120,
  nowMs: number = Date.now(),
): { date: string; start: string; end: string } {
  const safeDuration = Math.max(30, Math.min(8 * 60, durationMinutes || 120));
  // Advance at least 5 minutes and snap to next 15-minute boundary in Asia/Kolkata
  const leadMs = nowMs + 5 * 60_000;
  const stepMs = 15 * 60_000;
  const roundedStartMs = Math.ceil(leadMs / stepMs) * stepMs;
  const roundedDate = new Date(roundedStartMs);
  const campusDate = toCampusDateInput(roundedDate);
  const [hh, mm] = formatCampusTime(roundedDate).split(':').map(Number);
  const startTotalMins = hh * 60 + mm;

  const formatMins = (total: number) =>
    `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;

  // If less than 45 minutes remain in the campus day, default to 09:00 tomorrow
  if (startTotalMins >= 23 * 60 + 15) {
    const tomorrow = toCampusDateInput(new Date(roundedStartMs + 24 * 60 * 60_000));
    const endMins = Math.min(23 * 60 + 55, 9 * 60 + safeDuration);
    return {
      date: tomorrow,
      start: '09:00',
      end: formatMins(endMins),
    };
  }

  const endTotalMins = Math.min(23 * 60 + 55, startTotalMins + safeDuration);
  return {
    date: campusDate,
    start: formatMins(startTotalMins),
    end: formatMins(endTotalMins),
  };
}

export function getCampusDayBoundsIso(dateStr?: string): { startIso: string; endIso: string } {
  const targetDate = dateStr ?? toCampusDateInput(new Date());
  const startIso = campusDateTimeToUtcIso(targetDate, '00:00');
  const endDate = new Date(new Date(startIso).getTime() + 24 * 60 * 60_000);
  return { startIso, endIso: endDate.toISOString() };
}
