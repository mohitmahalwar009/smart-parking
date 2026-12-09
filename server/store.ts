import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  type AppNotification,
  type AuditEntry,
  type Favourite,
  type Profile,
  type Reservation,
  type Slot,
  type SlotType,
  type UserPreferences,
  type UserRole,
  type Vehicle,
  type Visit,
  type Zone,
  deriveReservationStatus,
} from '../src/shared/parking.ts';

export interface StoredUser extends Profile {
  password_hash: string;
}

export interface ResetTokenRecord {
  token: string;
  user_id: string;
  expires_at: string;
  used: boolean;
}

export interface DatabaseState {
  zones: Zone[];
  slots: Slot[];
  users: StoredUser[];
  vehicles: Vehicle[];
  favourites: Favourite[];
  reservations: Reservation[];
  visits: Visit[];
  notifications: AppNotification[];
  audit: AuditEntry[];
  reset_tokens: ResetTokenRecord[];
}

const DB_DIR = path.resolve(process.cwd(), 'data');
const DB_PATH = path.join(DB_DIR, 'smartpark-db.json');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derived.length) return false;
  return crypto.timingSafeEqual(keyBuf, derived);
}

export function defaultPreferences(role: UserRole): UserPreferences {
  return {
    theme: 'system',
    quality: 'high',
    reduce_motion_override: false,
    ripple_cursor: role === 'driver',
    sound_alerts: false,
    toast_alerts: true,
    reminder_lead_minutes: [30, 15, 5],
    mute_reminders: false,
    default_vehicle_id: null,
    default_destination_id: 'academic_block',
    preferred_zone_id: 'Z-A',
    preferred_duration_minutes: 120,
    compact_density: role === 'attendant',
    default_ops_view: 'split',
    text_scale: 'normal',
    onboarding_completed: false,
  };
}

function buildSeedState(): DatabaseState {
  const now = Date.now();
  const min = 60_000;
  const hr = 60 * min;
  const day = 24 * hr;

  const zones: Zone[] = [
    {
      id: 'Z-A',
      code: 'Zone A',
      label: 'Zone A · Main Gate North',
      description: 'Closest bays to Main Gate & Academic Block North with EV & accessible access.',
      x: -10.5,
      z: -11,
      width: 17.5,
      depth: 13.5,
      accentHex: '#168BFF',
    },
    {
      id: 'Z-B',
      code: 'Zone B',
      label: 'Zone B · Innovation East',
      description: 'High-capacity car & EV fast-bay deck adjacent to Innovation & Tech Center.',
      x: 10.5,
      z: -11,
      width: 17.5,
      depth: 13.5,
      accentHex: '#21D4FD',
    },
    {
      id: 'Z-C',
      code: 'Zone C',
      label: 'Zone C · Library South',
      description: 'Shaded campus bays serving the Central Library & Student Hub.',
      x: -10.5,
      z: 11,
      width: 17.5,
      depth: 13.5,
      accentHex: '#16C7B7',
    },
    {
      id: 'Z-D',
      code: 'Zone D',
      label: 'Zone D · Two-Wheeler & EV Hub',
      description: 'Dedicated motorbike bays and south-east EV charging bays.',
      x: 9.1,
      z: 11,
      width: 15,
      depth: 13.5,
      accentHex: '#38BDF8',
    },
  ];

  const slots: Slot[] = [];
  const westXs = [-17.5, -14.7, -11.9, -9.1, -6.3, -3.5];
  const eastXs = [3.5, 6.3, 9.1, 11.9, 14.7, 17.5];

  // Zone A (12 slots)
  westXs.forEach((x, i) => {
    const num = i + 1;
    const type: SlotType = num <= 2 ? 'ev' : num === 3 ? 'accessible' : 'car';
    slots.push({
      id: `S-A${String(num).padStart(2, '0')}`,
      zone_id: 'Z-A',
      label: `A${String(num).padStart(2, '0')}`,
      type,
      x,
      z: -15.6,
      rotation: 0,
    });
  });
  westXs.forEach((x, i) => {
    const num = i + 7;
    slots.push({
      id: `S-A${String(num).padStart(2, '0')}`,
      zone_id: 'Z-A',
      label: `A${String(num).padStart(2, '0')}`,
      type: 'car',
      x,
      z: -6.4,
      rotation: Math.PI,
    });
  });

  // Zone B (12 slots)
  eastXs.forEach((x, i) => {
    const num = i + 1;
    const type: SlotType = num <= 4 ? 'ev' : 'car';
    slots.push({
      id: `S-B${String(num).padStart(2, '0')}`,
      zone_id: 'Z-B',
      label: `B${String(num).padStart(2, '0')}`,
      type,
      x,
      z: -15.6,
      rotation: 0,
    });
  });
  eastXs.forEach((x, i) => {
    const num = i + 7;
    slots.push({
      id: `S-B${String(num).padStart(2, '0')}`,
      zone_id: 'Z-B',
      label: `B${String(num).padStart(2, '0')}`,
      type: 'car',
      x,
      z: -6.4,
      rotation: Math.PI,
    });
  });

  // Zone C (12 slots)
  westXs.forEach((x, i) => {
    const num = i + 1;
    const type: SlotType = num === 1 ? 'accessible' : 'car';
    slots.push({
      id: `S-C${String(num).padStart(2, '0')}`,
      zone_id: 'Z-C',
      label: `C${String(num).padStart(2, '0')}`,
      type,
      x,
      z: 6.4,
      rotation: 0,
    });
  });
  westXs.forEach((x, i) => {
    const num = i + 7;
    const type: SlotType = num >= 11 ? 'ev' : 'car';
    slots.push({
      id: `S-C${String(num).padStart(2, '0')}`,
      zone_id: 'Z-C',
      label: `C${String(num).padStart(2, '0')}`,
      type,
      x,
      z: 15.6,
      rotation: Math.PI,
    });
  });

  // Zone D (10 slots)
  const dXs = [3.5, 6.3, 9.1, 11.9, 14.7];
  dXs.forEach((x, i) => {
    const num = i + 1;
    slots.push({
      id: `S-D${String(num).padStart(2, '0')}`,
      zone_id: 'Z-D',
      label: `D${String(num).padStart(2, '0')}`,
      type: 'bike',
      x,
      z: 6.4,
      rotation: 0,
    });
  });
  dXs.forEach((x, i) => {
    const num = i + 6;
    const type: SlotType = num >= 9 ? 'ev' : 'bike';
    slots.push({
      id: `S-D${String(num).padStart(2, '0')}`,
      zone_id: 'Z-D',
      label: `D${String(num).padStart(2, '0')}`,
      type,
      x,
      z: 15.6,
      rotation: Math.PI,
    });
  });

  const driverPassHash = hashPassword('Driver@123');
  const staffPassHash = hashPassword('Staff@123');

  const users: StoredUser[] = [
    {
      id: 'usr-driver-1',
      role: 'driver',
      display_name: 'Aarav Sharma',
      email: 'driver1@smartpark.demo',
      phone: '+91 98110 42108',
      campus_id: 'SP-CS-2026-041',
      staff_id: '',
      assigned_lot: '',
      department: 'Computer Science & Engineering',
      avatar_url: null,
      avatar_colour: '#168BFF',
      preferences: {
        ...defaultPreferences('driver'),
        default_vehicle_id: 'veh-1',
        preferred_zone_id: 'Z-A',
      },
      created_at: new Date(now - 45 * day).toISOString(),
      last_sign_in_at: new Date(now - 2 * hr).toISOString(),
      password_hash: driverPassHash,
    },
    {
      id: 'usr-driver-2',
      role: 'driver',
      display_name: 'Meera Nair',
      email: 'driver2@smartpark.demo',
      phone: '+91 98220 77514',
      campus_id: 'SP-EC-2026-088',
      staff_id: '',
      assigned_lot: '',
      department: 'Electronics & Mobility Lab',
      avatar_url: null,
      avatar_colour: '#16C7B7',
      preferences: {
        ...defaultPreferences('driver'),
        default_vehicle_id: 'veh-4',
        preferred_zone_id: 'Z-B',
        default_destination_id: 'innovation_lab',
      },
      created_at: new Date(now - 38 * day).toISOString(),
      last_sign_in_at: new Date(now - 4 * hr).toISOString(),
      password_hash: driverPassHash,
    },
    {
      id: 'usr-attendant-1',
      role: 'attendant',
      display_name: 'Vikram Patel',
      email: 'attendant@smartpark.demo',
      phone: '+91 98450 11902',
      campus_id: '',
      staff_id: 'ATT-09',
      assigned_lot: 'Main Campus North & Central',
      department: 'Campus Parking Operations',
      avatar_url: null,
      avatar_colour: '#0D9488',
      preferences: defaultPreferences('attendant'),
      created_at: new Date(now - 120 * day).toISOString(),
      last_sign_in_at: new Date(now - 35 * min).toISOString(),
      password_hash: staffPassHash,
    },
  ];

  const vehicles: Vehicle[] = [
    {
      id: 'veh-1',
      user_id: 'usr-driver-1',
      nickname: 'Blue EV Hatch (Demo)',
      type: 'ev',
      colour: '#1E88E5',
      plate_number: 'DL-01-EV-4821',
      accessibility_flag: false,
      created_at: new Date(now - 40 * day).toISOString(),
    },
    {
      id: 'veh-2',
      user_id: 'usr-driver-1',
      nickname: 'Silver City Sedan (Demo)',
      type: 'sedan',
      colour: '#CBD5E1',
      plate_number: 'DL-03-CA-9034',
      accessibility_flag: false,
      created_at: new Date(now - 30 * day).toISOString(),
    },
    {
      id: 'veh-3',
      user_id: 'usr-driver-1',
      nickname: 'Campus Commuter Bike (Demo)',
      type: 'motorbike',
      colour: '#F59E0B',
      plate_number: 'DL-09-MK-2177',
      accessibility_flag: false,
      created_at: new Date(now - 20 * day).toISOString(),
    },
    {
      id: 'veh-4',
      user_id: 'usr-driver-2',
      nickname: 'Emerald SUV (Demo)',
      type: 'suv',
      colour: '#10B981',
      plate_number: 'UP-16-BZ-7712',
      accessibility_flag: false,
      created_at: new Date(now - 35 * day).toISOString(),
    },
    {
      id: 'veh-5',
      user_id: 'usr-driver-2',
      nickname: 'Crimson Hatchback (Demo)',
      type: 'hatchback',
      colour: '#EF4444',
      plate_number: 'UP-16-AZ-3190',
      accessibility_flag: true,
      created_at: new Date(now - 15 * day).toISOString(),
    },
  ];

  const favourites: Favourite[] = [
    {
      id: 'fav-1',
      user_id: 'usr-driver-1',
      slot_id: 'S-A02',
      zone_id: null,
      created_at: new Date(now - 20 * day).toISOString(),
    },
    {
      id: 'fav-2',
      user_id: 'usr-driver-1',
      slot_id: 'S-C05',
      zone_id: null,
      created_at: new Date(now - 14 * day).toISOString(),
    },
    {
      id: 'fav-3',
      user_id: 'usr-driver-1',
      slot_id: null,
      zone_id: 'Z-A',
      created_at: new Date(now - 25 * day).toISOString(),
    },
    {
      id: 'fav-4',
      user_id: 'usr-driver-2',
      slot_id: 'S-B07',
      zone_id: null,
      created_at: new Date(now - 12 * day).toISOString(),
    },
  ];

  const reservations: Reservation[] = [
    // Active visit #1 (Driver 1 currently inside A02!)
    {
      id: 'RES-1041',
      slot_id: 'S-A02',
      user_id: 'usr-driver-1',
      vehicle_id: 'veh-1',
      start_at: new Date(now - 50 * min).toISOString(),
      end_at: new Date(now + 70 * min).toISOString(),
      status: 'active',
      created_at: new Date(now - 3 * hr).toISOString(),
      updated_at: new Date(now - 45 * min).toISOString(),
    },
    // Active visit #2 (Driver 2 inside B08 and OVERSTAYING by 22 min!)
    {
      id: 'RES-1042',
      slot_id: 'S-B08',
      user_id: 'usr-driver-2',
      vehicle_id: 'veh-4',
      start_at: new Date(now - 140 * min).toISOString(),
      end_at: new Date(now - 22 * min).toISOString(),
      status: 'active',
      created_at: new Date(now - 4 * hr).toISOString(),
      updated_at: new Date(now - 138 * min).toISOString(),
    },
    // Arriving soon (Driver 1 upcoming in 20 mins -> shows in Arrivals queue & ghost car!)
    {
      id: 'RES-1043',
      slot_id: 'S-C05',
      user_id: 'usr-driver-1',
      vehicle_id: 'veh-2',
      start_at: new Date(now + 20 * min).toISOString(),
      end_at: new Date(now + 140 * min).toISOString(),
      status: 'upcoming',
      created_at: new Date(now - 5 * hr).toISOString(),
      updated_at: new Date(now - 5 * hr).toISOString(),
    },
    // Arriving soon (Driver 2 active/grace window started 8 min ago, not yet entered!)
    {
      id: 'RES-1044',
      slot_id: 'S-B02',
      user_id: 'usr-driver-2',
      vehicle_id: 'veh-5',
      start_at: new Date(now - 8 * min).toISOString(),
      end_at: new Date(now + 110 * min).toISOString(),
      status: 'active',
      created_at: new Date(now - 6 * hr).toISOString(),
      updated_at: new Date(now - 6 * hr).toISOString(),
    },
    // Upcoming motorbike reservation (Driver 1 later today)
    {
      id: 'RES-1045',
      slot_id: 'S-D02',
      user_id: 'usr-driver-1',
      vehicle_id: 'veh-3',
      start_at: new Date(now + 3 * hr).toISOString(),
      end_at: new Date(now + 5 * hr).toISOString(),
      status: 'upcoming',
      created_at: new Date(now - 2 * hr).toISOString(),
      updated_at: new Date(now - 2 * hr).toISOString(),
    },
    // Past Completed (Driver 1)
    {
      id: 'RES-1035',
      slot_id: 'S-A05',
      user_id: 'usr-driver-1',
      vehicle_id: 'veh-1',
      start_at: new Date(now - 1 * day - 3 * hr).toISOString(),
      end_at: new Date(now - 1 * day - 1 * hr).toISOString(),
      status: 'completed',
      created_at: new Date(now - 2 * day).toISOString(),
      updated_at: new Date(now - 1 * day - 1 * hr).toISOString(),
      extended_count: 1,
    },
    {
      id: 'RES-1032',
      slot_id: 'S-A02',
      user_id: 'usr-driver-1',
      vehicle_id: 'veh-1',
      start_at: new Date(now - 3 * day - 4 * hr).toISOString(),
      end_at: new Date(now - 3 * day - 2 * hr).toISOString(),
      status: 'completed',
      created_at: new Date(now - 4 * day).toISOString(),
      updated_at: new Date(now - 3 * day - 2 * hr).toISOString(),
    },
    {
      id: 'RES-1028',
      slot_id: 'S-C04',
      user_id: 'usr-driver-1',
      vehicle_id: 'veh-2',
      start_at: new Date(now - 5 * day - 2 * hr).toISOString(),
      end_at: new Date(now - 5 * day).toISOString(),
      status: 'cancelled',
      created_at: new Date(now - 6 * day).toISOString(),
      updated_at: new Date(now - 5 * day - 5 * hr).toISOString(),
    },
    {
      id: 'RES-1024',
      slot_id: 'S-B09',
      user_id: 'usr-driver-1',
      vehicle_id: 'veh-2',
      start_at: new Date(now - 8 * day - 3 * hr).toISOString(),
      end_at: new Date(now - 8 * day - 1 * hr).toISOString(),
      status: 'no_show',
      created_at: new Date(now - 9 * day).toISOString(),
      updated_at: new Date(now - 8 * day - 1 * hr).toISOString(),
    },
    {
      id: 'RES-1019',
      slot_id: 'S-D01',
      user_id: 'usr-driver-1',
      vehicle_id: 'veh-3',
      start_at: new Date(now - 11 * day - 4 * hr).toISOString(),
      end_at: new Date(now - 11 * day - 2 * hr).toISOString(),
      status: 'completed',
      created_at: new Date(now - 12 * day).toISOString(),
      updated_at: new Date(now - 11 * day - 2 * hr).toISOString(),
      modified_count: 1,
    },
    // Past Completed (Driver 2)
    {
      id: 'RES-1036',
      slot_id: 'S-B07',
      user_id: 'usr-driver-2',
      vehicle_id: 'veh-4',
      start_at: new Date(now - 2 * day - 5 * hr).toISOString(),
      end_at: new Date(now - 2 * day - 2 * hr).toISOString(),
      status: 'completed',
      created_at: new Date(now - 3 * day).toISOString(),
      updated_at: new Date(now - 2 * day - 2 * hr).toISOString(),
    },
  ];

  const visits: Visit[] = [
    {
      id: 'VIS-901',
      reservation_id: 'RES-1041',
      entered_at: new Date(now - 45 * min).toISOString(),
      exited_at: null,
      plate_number: 'DL-01-EV-4821',
      vehicle_type: 'ev',
      vehicle_colour: '#1E88E5',
      recorded_by_entry: 'usr-attendant-1',
      recorded_by_exit: null,
    },
    {
      id: 'VIS-902',
      reservation_id: 'RES-1042',
      entered_at: new Date(now - 135 * min).toISOString(),
      exited_at: null,
      plate_number: 'UP-16-BZ-7712',
      vehicle_type: 'suv',
      vehicle_colour: '#10B981',
      recorded_by_entry: 'usr-attendant-1',
      recorded_by_exit: null,
    },
    {
      id: 'VIS-895',
      reservation_id: 'RES-1035',
      entered_at: new Date(now - 1 * day - 175 * min).toISOString(),
      exited_at: new Date(now - 1 * day - 55 * min).toISOString(),
      plate_number: 'DL-01-EV-4821',
      vehicle_type: 'ev',
      vehicle_colour: '#1E88E5',
      recorded_by_entry: 'usr-attendant-1',
      recorded_by_exit: 'usr-attendant-1',
    },
    {
      id: 'VIS-890',
      reservation_id: 'RES-1032',
      entered_at: new Date(now - 3 * day - 235 * min).toISOString(),
      exited_at: new Date(now - 3 * day - 125 * min).toISOString(),
      plate_number: 'DL-01-EV-4821',
      vehicle_type: 'ev',
      vehicle_colour: '#1E88E5',
      recorded_by_entry: 'usr-attendant-1',
      recorded_by_exit: 'usr-attendant-1',
    },
    {
      id: 'VIS-882',
      reservation_id: 'RES-1019',
      entered_at: new Date(now - 11 * day - 230 * min).toISOString(),
      exited_at: new Date(now - 11 * day - 120 * min).toISOString(),
      plate_number: 'DL-09-MK-2177',
      vehicle_type: 'motorbike',
      vehicle_colour: '#F59E0B',
      recorded_by_entry: 'usr-attendant-1',
      recorded_by_exit: 'usr-attendant-1',
    },
    {
      id: 'VIS-896',
      reservation_id: 'RES-1036',
      entered_at: new Date(now - 2 * day - 295 * min).toISOString(),
      exited_at: new Date(now - 2 * day - 110 * min).toISOString(),
      plate_number: 'UP-16-BZ-7712',
      vehicle_type: 'suv',
      vehicle_colour: '#10B981',
      recorded_by_entry: 'usr-attendant-1',
      recorded_by_exit: 'usr-attendant-1',
    },
  ];

  const notifications: AppNotification[] = [
    {
      id: 'NTF-1',
      user_id: 'usr-driver-1',
      type: 'entry',
      title: 'Entry recorded for A02',
      message: 'Attendant recorded your Blue EV Hatch entering bay A02.',
      reservation_id: 'RES-1041',
      slot_id: 'S-A02',
      dedupe_key: 'seed-entry-1041',
      created_at: new Date(now - 45 * min).toISOString(),
      read_at: null,
    },
    {
      id: 'NTF-2',
      user_id: 'usr-driver-1',
      type: 'starts_soon',
      title: 'Upcoming reservation in C05',
      message: 'Your booking at Zone C · C05 starts in 20 minutes.',
      reservation_id: 'RES-1043',
      slot_id: 'S-C05',
      dedupe_key: 'seed-soon-1043',
      created_at: new Date(now - 10 * min).toISOString(),
      read_at: null,
    },
  ];

  const audit: AuditEntry[] = [
    {
      id: 'AUD-1',
      reservation_id: 'RES-1041',
      actor_id: 'usr-driver-1',
      actor_role: 'driver',
      action: 'reservation_created',
      old_values: null,
      new_values: { slot_id: 'S-A02', status: 'upcoming' },
      created_at: new Date(now - 3 * hr).toISOString(),
    },
    {
      id: 'AUD-2',
      reservation_id: 'RES-1041',
      actor_id: 'usr-attendant-1',
      actor_role: 'attendant',
      action: 'entry_recorded',
      old_values: null,
      new_values: { plate_number: 'DL-01-EV-4821', entered_at: new Date(now - 45 * min).toISOString() },
      created_at: new Date(now - 45 * min).toISOString(),
    },
    {
      id: 'AUD-3',
      reservation_id: 'RES-1042',
      actor_id: 'usr-attendant-1',
      actor_role: 'attendant',
      action: 'entry_recorded',
      old_values: null,
      new_values: { plate_number: 'UP-16-BZ-7712', entered_at: new Date(now - 135 * min).toISOString() },
      created_at: new Date(now - 135 * min).toISOString(),
    },
    {
      id: 'AUD-4',
      reservation_id: 'RES-1035',
      actor_id: 'usr-driver-1',
      actor_role: 'driver',
      action: 'reservation_extended',
      old_values: { end_at: new Date(now - 1 * day - 1.5 * hr).toISOString() },
      new_values: { end_at: new Date(now - 1 * day - 1 * hr).toISOString() },
      created_at: new Date(now - 1 * day - 2 * hr).toISOString(),
    },
    {
      id: 'AUD-5',
      reservation_id: 'RES-1028',
      actor_id: 'usr-driver-1',
      actor_role: 'driver',
      action: 'reservation_cancelled',
      old_values: { status: 'upcoming' },
      new_values: { status: 'cancelled' },
      created_at: new Date(now - 5 * day - 5 * hr).toISOString(),
    },
  ];

  return {
    zones,
    slots,
    users,
    vehicles,
    favourites,
    reservations,
    visits,
    notifications,
    audit,
    reset_tokens: [],
  };
}

class SmartParkStore {
  private state: DatabaseState;

  constructor() {
    this.state = this.loadOrSeed();
  }

  private loadOrSeed(): DatabaseState {
    try {
      if (fs.existsSync(DB_PATH)) {
        const raw = fs.readFileSync(DB_PATH, 'utf8');
        const parsed = JSON.parse(raw) as DatabaseState;
        if (parsed && Array.isArray(parsed.slots) && Array.isArray(parsed.users)) {
          return parsed;
        }
      }
    } catch {
      // Fallback to fresh seed
    }
    const seeded = buildSeedState();
    this.persist(seeded);
    return seeded;
  }

  private persist(nextState: DatabaseState = this.state): void {
    try {
      fs.mkdirSync(DB_DIR, { recursive: true });
      const tmpPath = `${DB_PATH}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(nextState, null, 2), 'utf8');
      fs.renameSync(tmpPath, DB_PATH);
    } catch (err) {
      console.warn('SmartPark demo store persistence skipped (in-memory only):', err);
    }
  }

  public getState(): DatabaseState {
    return this.state;
  }

  public save(): void {
    this.persist();
  }

  public resetDemoData(): DatabaseState {
    this.state = buildSeedState();
    this.persist();
    return this.state;
  }

  public sanitizeUser(u: StoredUser): Profile {
    const { password_hash: _ph, ...profile } = u;
    return profile;
  }

  public syncDerivedStatuses(nowMs: number = Date.now()): void {
    const visitByRes = new Map(this.state.visits.map((v) => [v.reservation_id, v]));
    let changed = false;
    for (const r of this.state.reservations) {
      const derived = deriveReservationStatus(r, visitByRes.get(r.id), nowMs);
      if (derived !== r.status) {
        const prev = r.status;
        r.status = derived;
        r.updated_at = new Date(nowMs).toISOString();
        this.state.audit.unshift({
          id: `AUD-${crypto.randomUUID().slice(0, 8)}`,
          reservation_id: r.id,
          actor_id: 'system',
          actor_role: 'system',
          action: `status_${derived}`,
          old_values: { status: prev },
          new_values: { status: derived },
          created_at: new Date(nowMs).toISOString(),
        });
        if (derived === 'no_show') {
          const slot = this.state.slots.find((s) => s.id === r.slot_id);
          this.state.notifications.unshift({
            id: `NTF-${crypto.randomUUID().slice(0, 8)}`,
            user_id: r.user_id,
            type: 'no_show',
            title: `Missed booking on ${slot?.label ?? r.slot_id}`,
            message: `Grace period expired without recorded entry; bay ${slot?.label ?? r.slot_id} was released.`,
            reservation_id: r.id,
            slot_id: r.slot_id,
            dedupe_key: `noshow-${r.id}`,
            created_at: new Date(nowMs).toISOString(),
            read_at: null,
          });
        }
        changed = true;
      }
    }
    if (changed) {
      this.save();
    }
  }
}

export const store = new SmartParkStore();
