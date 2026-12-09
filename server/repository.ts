import {
  type AppNotification,
  type AuditEntry,
  type Favourite,
  type MapSlotSnapshot,
  type Profile,
  type Reservation,
  type Slot,
  type UserPreferences,
  type UserRole,
  type Vehicle,
  type VehicleType,
  type Visit,
  type Zone,
  computeSmartSuggestions,
} from '../src/shared/parking.ts';

export interface AuthSessionUser extends Profile {
  password_hash: string;
  min_token_iat?: number;
}

export interface OpsArrivalItem {
  reservation: Reservation & { derived_status: Reservation['status'] };
  slot: Slot;
  zone: Zone;
  driver_name: string;
  campus_id: string;
  vehicle: Vehicle | null;
  minutes_to_start: number;
  can_record_entry: boolean;
  entry_block_reason: string | null;
}

export interface OpsInsideItem {
  visit: Visit;
  reservation: Reservation;
  slot: Slot;
  zone: Zone;
  driver_name: string;
  campus_id: string;
  vehicle: Vehicle | null;
  duration_minutes: number;
  overstay_minutes: number;
  is_overstay: boolean;
}

export interface OpsBoardPayload {
  kpis: {
    free_slots: number;
    total_slots: number;
    expected_arrivals_60m: number;
    inside_now: number;
    overstays: number;
    no_shows_today: number;
    active_zones: number;
  };
  arrivalsQueue: OpsArrivalItem[];
  insideNow: OpsInsideItem[];
  recentActivity: Array<AuditEntry & { slot_label: string | null }>;
}

export class RepoError extends Error {
  public status: number;
  public extra?: Record<string, unknown>;

  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export interface ParkingRepository {
  readonly mode: 'postgres' | 'demo';
  init(): Promise<void>;
  sweep(): Promise<void>;

  // Auth & Users
  findUserById(id: string): Promise<AuthSessionUser | null>;
  findUserByEmail(email: string): Promise<AuthSessionUser | null>;
  getLoginLockRemainingSeconds(emailHash: string): Promise<number>;
  recordAuthEvent(params: {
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
  }): Promise<void>;
  markLastSignIn(userId: string): Promise<void>;
  createDriverAccount(params: {
    display_name: string;
    email: string;
    password_hash: string;
    phone: string;
    campus_id: string;
    preferences: UserPreferences;
  }): Promise<Profile>;
  createResetToken(userId: string, tokenHash: string, expiresAtIso: string): Promise<void>;
  consumeResetToken(tokenHash: string, newPasswordHash: string): Promise<void>;
  updatePassword(userId: string, newPasswordHash: string): Promise<void>;
  revokeAllSessions(userId: string, minIatMs: number): Promise<void>;
  getMinTokenIat(userId: string): Promise<number>;

  // Profile & Audit
  updateProfile(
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
  ): Promise<Profile>;
  exportDriverData(userId: string): Promise<Record<string, unknown>>;
  deleteDriverAccount(userId: string): Promise<void>;
  getMyAudit(userId: string, role: UserRole): Promise<AuditEntry[]>;

  // Map
  getMapSnapshot(atMs: number, viewer?: Profile): Promise<{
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
  }>;

  // Driver Reservations
  listDriverReservations(userId: string): Promise<Array<Record<string, unknown>>>;
  getDriverReservationById(
    userId: string,
    reservationIdOrCode: string,
  ): Promise<Record<string, unknown>>;
  getSmartSuggestions(
    userId: string,
    params: {
      start_at: string;
      end_at: string;
      vehicle_id?: string | null;
      destination_id?: string;
      exclude_reservation_id?: string;
    },
  ): Promise<ReturnType<typeof computeSmartSuggestions>>;
  createReservation(
    userId: string,
    params: {
      slot_id: string;
      vehicle_id?: string | null;
      start_at: string;
      end_at: string;
    },
  ): Promise<Reservation>;
  modifyReservation(
    userId: string,
    reservationIdOrCode: string,
    params: {
      slot_id?: string;
      start_at?: string;
      end_at?: string;
    },
  ): Promise<Reservation>;
  cancelReservation(userId: string, reservationIdOrCode: string): Promise<Reservation>;

  // Driver Vehicles
  listVehicles(userId: string): Promise<Vehicle[]>;
  createVehicle(
    userId: string,
    data: {
      nickname: string;
      type: VehicleType;
      colour: string;
      plate_number: string;
      accessibility_flag: boolean;
    },
  ): Promise<Vehicle>;
  updateVehicle(
    userId: string,
    vehicleId: string,
    patch: Partial<{
      nickname: string;
      type: VehicleType;
      colour: string;
      plate_number: string;
      accessibility_flag: boolean;
    }>,
  ): Promise<Vehicle>;
  deleteVehicle(userId: string, vehicleId: string): Promise<void>;

  // Favourites & Notifications
  listFavourites(userId: string): Promise<Favourite[]>;
  toggleFavourite(
    userId: string,
    target: { slot_id?: string | null; zone_id?: string | null },
  ): Promise<{ favourited: boolean; favourites: Favourite[] }>;
  listNotifications(userId: string): Promise<AppNotification[]>;
  syncDriverNotifications(
    user: Profile,
  ): Promise<{ notifications: AppNotification[]; newly_created: AppNotification[] }>;
  markNotificationRead(userId: string, notificationId: string): Promise<void>;
  markAllNotificationsRead(userId: string): Promise<void>;

  // Attendant Ops
  getOpsBoard(attendantId: string): Promise<OpsBoardPayload>;
  listOpsReservations(): Promise<Array<Record<string, unknown>>>;
  listOpsHistory(): Promise<Array<Record<string, unknown>>>;
  findOpsRecords(query: string): Promise<Array<Record<string, unknown>>>;
  recordEntry(
    attendantId: string,
    params: {
      reservation_id: string;
      plate_number?: string;
      vehicle_type?: VehicleType;
    },
  ): Promise<{ visit: Visit; reservation: Reservation }>;
  recordExit(
    attendantId: string,
    reservationIdOrCode: string,
  ): Promise<{ visit: Visit; reservation: Reservation }>;
  toggleSlotBlocked(
    slotId: string,
    isBlocked: boolean,
    reason?: string | null,
  ): Promise<Slot>;
  getOpsShiftSummary(attendant: Profile): Promise<Record<string, unknown>>;

  // Demo reset & AI context
  resetDemoData(): Promise<void>;
  getAiContext(user?: Profile): Promise<{
    total: number;
    available: number;
    reserved: number;
    occupied: number;
    zoneSummary: string;
    upcomingCount: number;
  }>;
}
