import type { Pool } from 'pg';
import type { SlotType } from '../src/shared/parking.ts';
import { defaultPreferences, hashPassword } from './store.ts';

export async function seedPostgresIfEmpty(pool: Pool): Promise<void> {
  const { rows } = await pool.query<{ cnt: string }>('SELECT count(*) AS cnt FROM zones');
  if (Number(rows[0]?.cnt ?? 0) > 0) {
    return;
  }
  await resetPostgresDemoData(pool);
}

export async function resetPostgresDemoData(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Clear transactional & catalog tables in safe dependency order
    await client.query(`
      TRUNCATE TABLE
        password_reset_tokens,
        auth_events,
        notifications,
        visits,
        reservation_audit,
        reservations,
        favourites,
        vehicles,
        slots,
        zones,
        profiles
      RESTART IDENTITY CASCADE
    `);

    await client.query(`
      INSERT INTO settings (key, value)
      VALUES
        ('no_show_grace_minutes', '30'::jsonb),
        ('entry_early_window_minutes', '30'::jsonb),
        ('entry_late_window_minutes', '60'::jsonb),
        ('login_max_failures', '5'::jsonb),
        ('login_cooldown_seconds', '30'::jsonb)
      ON CONFLICT (key) DO NOTHING
    `);

    const now = Date.now();
    const min = 60_000;
    const hr = 60 * min;
    const day = 24 * hr;

    // 1. Seed 4 zones
    const zonesSpec = [
      {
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

    const zoneIdByCode = new Map<string, string>();
    for (const z of zonesSpec) {
      const res = await client.query<{ id: string }>(
        `INSERT INTO zones (code, label, description, x, z, width, depth, accent_hex)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [z.code, z.label, z.description, z.x, z.z, z.width, z.depth, z.accentHex],
      );
      zoneIdByCode.set(z.code, res.rows[0].id);
    }

    // 2. Seed 46 slots
    const westXs = [-17.5, -14.7, -11.9, -9.1, -6.3, -3.5];
    const eastXs = [3.5, 6.3, 9.1, 11.9, 14.7, 17.5];
    const dXs = [3.5, 6.3, 9.1, 11.9, 14.7];

    const slotsSpec: Array<{
      zoneCode: string;
      label: string;
      type: SlotType;
      x: number;
      z: number;
      rotation: number;
    }> = [];

    westXs.forEach((x, i) => {
      const num = i + 1;
      slotsSpec.push({
        zoneCode: 'Zone A',
        label: `A${String(num).padStart(2, '0')}`,
        type: num <= 2 ? 'ev' : num === 3 ? 'accessible' : 'car',
        x,
        z: -15.6,
        rotation: 0,
      });
    });
    westXs.forEach((x, i) => {
      const num = i + 7;
      slotsSpec.push({
        zoneCode: 'Zone A',
        label: `A${String(num).padStart(2, '0')}`,
        type: 'car',
        x,
        z: -6.4,
        rotation: Math.PI,
      });
    });
    eastXs.forEach((x, i) => {
      const num = i + 1;
      slotsSpec.push({
        zoneCode: 'Zone B',
        label: `B${String(num).padStart(2, '0')}`,
        type: num <= 4 ? 'ev' : 'car',
        x,
        z: -15.6,
        rotation: 0,
      });
    });
    eastXs.forEach((x, i) => {
      const num = i + 7;
      slotsSpec.push({
        zoneCode: 'Zone B',
        label: `B${String(num).padStart(2, '0')}`,
        type: 'car',
        x,
        z: -6.4,
        rotation: Math.PI,
      });
    });
    westXs.forEach((x, i) => {
      const num = i + 1;
      slotsSpec.push({
        zoneCode: 'Zone C',
        label: `C${String(num).padStart(2, '0')}`,
        type: num === 1 ? 'accessible' : 'car',
        x,
        z: 6.4,
        rotation: 0,
      });
    });
    westXs.forEach((x, i) => {
      const num = i + 7;
      slotsSpec.push({
        zoneCode: 'Zone C',
        label: `C${String(num).padStart(2, '0')}`,
        type: num >= 11 ? 'ev' : 'car',
        x,
        z: 15.6,
        rotation: Math.PI,
      });
    });
    dXs.forEach((x, i) => {
      const num = i + 1;
      slotsSpec.push({
        zoneCode: 'Zone D',
        label: `D${String(num).padStart(2, '0')}`,
        type: 'bike',
        x,
        z: 6.4,
        rotation: 0,
      });
    });
    dXs.forEach((x, i) => {
      const num = i + 6;
      slotsSpec.push({
        zoneCode: 'Zone D',
        label: `D${String(num).padStart(2, '0')}`,
        type: num >= 9 ? 'ev' : 'bike',
        x,
        z: 15.6,
        rotation: Math.PI,
      });
    });

    const slotIdByLabel = new Map<string, string>();
    for (const s of slotsSpec) {
      const zId = zoneIdByCode.get(s.zoneCode)!;
      const res = await client.query<{ id: string }>(
        `INSERT INTO slots (zone_id, label, type, x, z, rotation)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id`,
        [zId, s.label, s.type, s.x, s.z, s.rotation],
      );
      slotIdByLabel.set(s.label, res.rows[0].id);
    }

    // 3. Seed Profiles
    const driverPassHash = hashPassword('Driver@123');
    const staffPassHash = hashPassword('Staff@123');

    const d1Prefs = {
      ...defaultPreferences('driver'),
      preferred_zone_id: zoneIdByCode.get('Zone A')!,
    };
    const d2Prefs = {
      ...defaultPreferences('driver'),
      preferred_zone_id: zoneIdByCode.get('Zone B')!,
      default_destination_id: 'innovation_lab',
    };
    const attPrefs = defaultPreferences('attendant');

    const d1Res = await client.query<{ id: string }>(
      `INSERT INTO profiles (
        role, display_name, email, password_hash, phone, campus_id, staff_id,
        assigned_lot, department, avatar_colour, preferences, created_at, last_sign_in_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [
        'driver',
        'Aarav Sharma',
        'driver1@smartpark.demo',
        driverPassHash,
        '+91 98110 42108',
        'SP-CS-2026-041',
        '',
        '',
        'Computer Science & Engineering',
        '#168BFF',
        JSON.stringify(d1Prefs),
        new Date(now - 45 * day).toISOString(),
        new Date(now - 2 * hr).toISOString(),
      ],
    );
    const d1Id = d1Res.rows[0].id;

    const d2Res = await client.query<{ id: string }>(
      `INSERT INTO profiles (
        role, display_name, email, password_hash, phone, campus_id, staff_id,
        assigned_lot, department, avatar_colour, preferences, created_at, last_sign_in_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [
        'driver',
        'Meera Nair',
        'driver2@smartpark.demo',
        driverPassHash,
        '+91 98220 77514',
        'SP-EC-2026-088',
        '',
        '',
        'Electronics & Mobility Lab',
        '#16C7B7',
        JSON.stringify(d2Prefs),
        new Date(now - 38 * day).toISOString(),
        new Date(now - 4 * hr).toISOString(),
      ],
    );
    const d2Id = d2Res.rows[0].id;

    const attRes = await client.query<{ id: string }>(
      `INSERT INTO profiles (
        role, display_name, email, password_hash, phone, campus_id, staff_id,
        assigned_lot, department, avatar_colour, preferences, created_at, last_sign_in_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [
        'attendant',
        'Vikram Patel',
        'attendant@smartpark.demo',
        staffPassHash,
        '+91 98450 11902',
        '',
        'ATT-09',
        'Main Campus North & Central',
        'Campus Parking Operations',
        '#0D9488',
        JSON.stringify(attPrefs),
        new Date(now - 120 * day).toISOString(),
        new Date(now - 35 * min).toISOString(),
      ],
    );
    const attId = attRes.rows[0].id;

    // 4. Seed Vehicles
    const insertVehicle = async (
      uid: string,
      nickname: string,
      type: string,
      colour: string,
      plate: string,
      acc: boolean,
      daysAgo: number,
    ): Promise<string> => {
      const r = await client.query<{ id: string }>(
        `INSERT INTO vehicles (user_id, nickname, type, colour, plate_number, accessibility_flag, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [uid, nickname, type, colour, plate, acc, new Date(now - daysAgo * day).toISOString()],
      );
      return r.rows[0].id;
    };

    const veh1 = await insertVehicle(d1Id, 'Blue EV Hatch (Demo)', 'ev', '#1E88E5', 'DL-01-EV-4821', false, 40);
    const veh2 = await insertVehicle(d1Id, 'Silver City Sedan (Demo)', 'sedan', '#CBD5E1', 'DL-03-CA-9034', false, 30);
    const veh3 = await insertVehicle(d1Id, 'Campus Commuter Bike (Demo)', 'motorbike', '#F59E0B', 'DL-09-MK-2177', false, 20);
    const veh4 = await insertVehicle(d2Id, 'Emerald SUV (Demo)', 'suv', '#10B981', 'UP-16-BZ-7712', false, 35);
    const veh5 = await insertVehicle(d2Id, 'Crimson Hatchback (Demo)', 'hatchback', '#EF4444', 'UP-16-AZ-3190', true, 15);

    await client.query(
      `UPDATE profiles SET preferences = preferences || jsonb_build_object('default_vehicle_id', $1::text) WHERE id = $2`,
      [veh1, d1Id],
    );
    await client.query(
      `UPDATE profiles SET preferences = preferences || jsonb_build_object('default_vehicle_id', $1::text) WHERE id = $2`,
      [veh4, d2Id],
    );

    // 5. Seed Favourites
    await client.query(
      `INSERT INTO favourites (user_id, slot_id, zone_id, created_at) VALUES
       ($1, $2, NULL, $3),
       ($1, $4, NULL, $5),
       ($1, NULL, $6, $7),
       ($8, $9, NULL, $10)`,
      [
        d1Id,
        slotIdByLabel.get('A02')!,
        new Date(now - 20 * day).toISOString(),
        slotIdByLabel.get('C05')!,
        new Date(now - 14 * day).toISOString(),
        zoneIdByCode.get('Zone A')!,
        new Date(now - 25 * day).toISOString(),
        d2Id,
        slotIdByLabel.get('B07')!,
        new Date(now - 12 * day).toISOString(),
      ],
    );

    // 6. Seed Reservations (stored status: confirmed | cancelled | completed | no_show)
    const insertRes = async (p: {
      code: string;
      slotLabel: string;
      uid: string;
      vid: string;
      startMs: number;
      endMs: number;
      status: 'confirmed' | 'cancelled' | 'completed' | 'no_show';
      createdMs: number;
      updatedMs: number;
      modCount?: number;
      extCount?: number;
    }): Promise<string> => {
      const r = await client.query<{ id: string }>(
        `INSERT INTO reservations (
          slot_id, user_id, vehicle_id, reservation_code, start_at, end_at, status,
          modified_count, extended_count, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          slotIdByLabel.get(p.slotLabel)!,
          p.uid,
          p.vid,
          p.code,
          new Date(p.startMs).toISOString(),
          new Date(p.endMs).toISOString(),
          p.status,
          p.modCount ?? 0,
          p.extCount ?? 0,
          new Date(p.createdMs).toISOString(),
          new Date(p.updatedMs).toISOString(),
        ],
      );
      return r.rows[0].id;
    };

    const r1041 = await insertRes({
      code: 'RES-1041',
      slotLabel: 'A02',
      uid: d1Id,
      vid: veh1,
      startMs: now - 50 * min,
      endMs: now + 70 * min,
      status: 'confirmed',
      createdMs: now - 3 * hr,
      updatedMs: now - 45 * min,
    });
    const r1042 = await insertRes({
      code: 'RES-1042',
      slotLabel: 'B08',
      uid: d2Id,
      vid: veh4,
      startMs: now - 140 * min,
      endMs: now - 22 * min,
      status: 'confirmed',
      createdMs: now - 4 * hr,
      updatedMs: now - 138 * min,
    });
    const r1043 = await insertRes({
      code: 'RES-1043',
      slotLabel: 'C05',
      uid: d1Id,
      vid: veh2,
      startMs: now + 20 * min,
      endMs: now + 140 * min,
      status: 'confirmed',
      createdMs: now - 5 * hr,
      updatedMs: now - 5 * hr,
    });
    await insertRes({
      code: 'RES-1044',
      slotLabel: 'B02',
      uid: d2Id,
      vid: veh5,
      startMs: now - 8 * min,
      endMs: now + 110 * min,
      status: 'confirmed',
      createdMs: now - 6 * hr,
      updatedMs: now - 6 * hr,
    });
    await insertRes({
      code: 'RES-1045',
      slotLabel: 'D02',
      uid: d1Id,
      vid: veh3,
      startMs: now + 3 * hr,
      endMs: now + 5 * hr,
      status: 'confirmed',
      createdMs: now - 2 * hr,
      updatedMs: now - 2 * hr,
    });
    const r1035 = await insertRes({
      code: 'RES-1035',
      slotLabel: 'A05',
      uid: d1Id,
      vid: veh1,
      startMs: now - 1 * day - 3 * hr,
      endMs: now - 1 * day - 1 * hr,
      status: 'completed',
      createdMs: now - 2 * day,
      updatedMs: now - 1 * day - 1 * hr,
      extCount: 1,
    });
    const r1032 = await insertRes({
      code: 'RES-1032',
      slotLabel: 'A02',
      uid: d1Id,
      vid: veh1,
      startMs: now - 3 * day - 4 * hr,
      endMs: now - 3 * day - 2 * hr,
      status: 'completed',
      createdMs: now - 4 * day,
      updatedMs: now - 3 * day - 2 * hr,
    });
    const r1028 = await insertRes({
      code: 'RES-1028',
      slotLabel: 'C04',
      uid: d1Id,
      vid: veh2,
      startMs: now - 5 * day - 2 * hr,
      endMs: now - 5 * day,
      status: 'cancelled',
      createdMs: now - 6 * day,
      updatedMs: now - 5 * day - 5 * hr,
    });
    await insertRes({
      code: 'RES-1024',
      slotLabel: 'B09',
      uid: d1Id,
      vid: veh2,
      startMs: now - 8 * day - 3 * hr,
      endMs: now - 8 * day - 1 * hr,
      status: 'no_show',
      createdMs: now - 9 * day,
      updatedMs: now - 8 * day - 1 * hr,
    });
    const r1019 = await insertRes({
      code: 'RES-1019',
      slotLabel: 'D01',
      uid: d1Id,
      vid: veh3,
      startMs: now - 11 * day - 4 * hr,
      endMs: now - 11 * day - 2 * hr,
      status: 'completed',
      createdMs: now - 12 * day,
      updatedMs: now - 11 * day - 2 * hr,
      modCount: 1,
    });
    const r1036 = await insertRes({
      code: 'RES-1036',
      slotLabel: 'B07',
      uid: d2Id,
      vid: veh4,
      startMs: now - 2 * day - 5 * hr,
      endMs: now - 2 * day - 2 * hr,
      status: 'completed',
      createdMs: now - 3 * day,
      updatedMs: now - 2 * day - 2 * hr,
    });

    // 7. Seed Visits
    await client.query(
      `INSERT INTO visits (
        reservation_id, entered_at, exited_at, plate_number, vehicle_type, vehicle_colour,
        recorded_by, exit_recorded_by
      ) VALUES
        ($1, $2, NULL, 'DL-01-EV-4821', 'ev', '#1E88E5', $3, NULL),
        ($4, $5, NULL, 'UP-16-BZ-7712', 'suv', '#10B981', $3, NULL),
        ($6, $7, $8, 'DL-01-EV-4821', 'ev', '#1E88E5', $3, $3),
        ($9, $10, $11, 'DL-01-EV-4821', 'ev', '#1E88E5', $3, $3),
        ($12, $13, $14, 'DL-09-MK-2177', 'motorbike', '#F59E0B', $3, $3),
        ($15, $16, $17, 'UP-16-BZ-7712', 'suv', '#10B981', $3, $3)`,
      [
        r1041,
        new Date(now - 45 * min).toISOString(),
        attId,
        r1042,
        new Date(now - 135 * min).toISOString(),
        r1035,
        new Date(now - 1 * day - 175 * min).toISOString(),
        new Date(now - 1 * day - 55 * min).toISOString(),
        r1032,
        new Date(now - 3 * day - 235 * min).toISOString(),
        new Date(now - 3 * day - 125 * min).toISOString(),
        r1019,
        new Date(now - 11 * day - 230 * min).toISOString(),
        new Date(now - 11 * day - 120 * min).toISOString(),
        r1036,
        new Date(now - 2 * day - 295 * min).toISOString(),
        new Date(now - 2 * day - 110 * min).toISOString(),
      ],
    );

    // 8. Seed Notifications
    await client.query(
      `INSERT INTO notifications (
        user_id, type, title, message, reservation_id, slot_id, dedupe_key, created_at
      ) VALUES
        ($1, 'entry', 'Entry recorded for A02', 'Attendant recorded your Blue EV Hatch entering bay A02.', $2, $3, 'seed-entry-1041', $4),
        ($1, 'starts_soon', 'Upcoming reservation in C05', 'Your booking at Zone C · C05 starts in 20 minutes.', $5, $6, 'seed-soon-1043', $7)`,
      [
        d1Id,
        r1041,
        slotIdByLabel.get('A02')!,
        new Date(now - 45 * min).toISOString(),
        r1043,
        slotIdByLabel.get('C05')!,
        new Date(now - 10 * min).toISOString(),
      ],
    );

    // 9. Seed Audit rows
    await client.query(
      `INSERT INTO reservation_audit (
        reservation_id, actor_id, actor_role, action, old_values, new_values, created_at
      ) VALUES
        ($1, $2, 'driver', 'reservation_created', NULL, $3::jsonb, $4),
        ($1, $5, 'attendant', 'entry_recorded', NULL, $6::jsonb, $7),
        ($8, $5, 'attendant', 'entry_recorded', NULL, $9::jsonb, $10),
        ($11, $2, 'driver', 'reservation_extended', $12::jsonb, $13::jsonb, $14),
        ($15, $2, 'driver', 'reservation_cancelled', '{"status":"confirmed"}'::jsonb, '{"status":"cancelled"}'::jsonb, $16)`,
      [
        r1041,
        d1Id,
        JSON.stringify({ slot_id: slotIdByLabel.get('A02'), status: 'confirmed' }),
        new Date(now - 3 * hr).toISOString(),
        attId,
        JSON.stringify({ plate_number: 'DL-01-EV-4821', entered_at: new Date(now - 45 * min).toISOString() }),
        new Date(now - 45 * min).toISOString(),
        r1042,
        JSON.stringify({ plate_number: 'UP-16-BZ-7712', entered_at: new Date(now - 135 * min).toISOString() }),
        new Date(now - 135 * min).toISOString(),
        r1035,
        JSON.stringify({ end_at: new Date(now - 1 * day - 1.5 * hr).toISOString() }),
        JSON.stringify({ end_at: new Date(now - 1 * day - 1 * hr).toISOString() }),
        new Date(now - 1 * day - 2 * hr).toISOString(),
        r1028,
        new Date(now - 5 * day - 5 * hr).toISOString(),
      ],
    );

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
