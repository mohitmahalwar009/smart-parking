import type { Slot, SlotType, UserPreferences, UserRole, Zone } from './parking.ts';

export function buildDefaultPreferences(role: UserRole): UserPreferences {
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

export function buildCampusZonesAndSlots(): { zones: Zone[]; slots: Slot[] } {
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
      manual_occupied: false,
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
      manual_occupied: false,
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
      manual_occupied: false,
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
      manual_occupied: false,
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
      manual_occupied: false,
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
      manual_occupied: false,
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
      manual_occupied: false,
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
      manual_occupied: false,
    });
  });

  return { zones, slots };
}
