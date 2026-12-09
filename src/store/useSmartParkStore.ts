import { create } from 'zustand';
import {
  AppNotification,
  DestinationBuilding,
  Favourite,
  MapSlotSnapshot,
  Profile,
  QualityTier,
  Reservation,
  Slot,
  ThemePreference,
  Vehicle,
  Visit,
  Zone,
  AuditEntry,
} from '../shared/parking';
import { apiFetch } from '../lib/api';

export type CameraPreset = 'isometric' | 'top' | 'street' | 'reset';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  description?: string;
}

export interface EnrichedReservation extends Reservation {
  derived_status: Reservation['status'];
  slot: Slot | null;
  zone: Zone | null;
  vehicle: Vehicle | null;
  visit: Visit | null;
  audit: AuditEntry[];
}

interface SmartParkState {
  user: Profile | null;
  authReady: boolean;
  sessionExpiredReason: 'expired' | 'signed_out' | null;

  // Theme & non-personal prefs
  themeMode: ThemePreference;
  resolvedDark: boolean;
  qualityTier: QualityTier;

  // Map & 3D controls
  zones: Zone[];
  mapSlots: MapSlotSnapshot[];
  buildings: DestinationBuilding[];
  mapStats: {
    total: number;
    available: number;
    reserved: number;
    occupied: number;
    zones_count: number;
  };
  mapTimestamp: string;
  scrubTimeIso: string | null;
  selectedSlotId: string | null;
  focusedZoneId: string | null;
  cameraPreset: CameraPreset;
  cameraPresetTick: number;
  flyToTarget: { x: number; z: number; distance?: number } | null;
  flyToTick: number;
  routeTrace: { fromX: number; fromZ: number; slotId: string; label: string } | null;
  pulsingSlotId: string | null;
  drivingAnim: {
    type: 'entry' | 'exit';
    slotId: string;
    colour: string;
    vehicleType: string;
    tick: number;
  } | null;

  // Map filters
  filterZoneId: string;
  filterStatus: string;
  filterSlotType: string;
  filterFavouritesOnly: boolean;
  mapSearchQuery: string;

  // Driver private data (cleared on logout)
  reservations: EnrichedReservation[];
  vehicles: Vehicle[];
  favourites: Favourite[];
  notifications: AppNotification[];
  toasts: ToastMessage[];

  // Actions
  initTheme: () => void;
  setThemeMode: (mode: ThemePreference) => void;
  toggleDarkLight: () => void;
  setQualityTier: (tier: QualityTier) => void;

  bootstrapAuth: () => Promise<void>;
  setUser: (user: Profile | null) => void;
  logout: (reason?: 'signed_out' | 'expired') => Promise<void>;

  fetchMap: (atIso?: string | null) => Promise<void>;
  setScrubTimeIso: (iso: string | null) => void;
  selectSlot: (slotId: string | null) => void;
  focusZone: (zoneId: string | null) => void;
  triggerCameraPreset: (preset: CameraPreset) => void;
  flyToSlot: (slotId: string, withRouteFrom?: { x: number; z: number; label: string } | null) => void;
  flyToZone: (zoneId: string) => void;
  clearRouteTrace: () => void;
  triggerDrivingAnimation: (payload: {
    type: 'entry' | 'exit';
    slotId: string;
    colour: string;
    vehicleType: string;
  }) => void;

  setMapFilters: (patch: Partial<{
    filterZoneId: string;
    filterStatus: string;
    filterSlotType: string;
    filterFavouritesOnly: boolean;
    mapSearchQuery: string;
  }>) => void;

  fetchDriverData: () => Promise<void>;
  syncNotifications: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  toggleFavourite: (payload: { slot_id?: string; zone_id?: string }) => Promise<void>;

  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
}

function resolveDarkMode(mode: ThemePreference): boolean {
  if (mode === 'dark') return true;
  if (mode === 'light') return false;
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return true;
}

function applyThemeToDom(mode: ThemePreference): boolean {
  const isDark = resolveDarkMode(mode);
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      if (mode === 'system') localStorage.removeItem('smartpark_theme_mode');
      else localStorage.setItem('smartpark_theme_mode', mode);
    } catch {
      // ignore storage failure
    }
  }
  return isDark;
}

let initialTheme: ThemePreference = 'system';
try {
  const saved = localStorage.getItem('smartpark_theme_mode');
  if (saved === 'light' || saved === 'dark') initialTheme = saved;
} catch {
  // ignore
}

let initialQuality: QualityTier = 'high';
try {
  const savedQ = localStorage.getItem('smartpark_quality_tier');
  if (savedQ === 'high' || savedQ === 'medium' || savedQ === 'low') initialQuality = savedQ;
} catch {
  // ignore
}

export const useSmartParkStore = create<SmartParkState>((set, get) => ({
  user: null,
  authReady: false,
  sessionExpiredReason: null,

  themeMode: initialTheme,
  resolvedDark: resolveDarkMode(initialTheme),
  qualityTier: initialQuality,

  zones: [],
  mapSlots: [],
  buildings: [],
  mapStats: { total: 0, available: 0, reserved: 0, occupied: 0, zones_count: 4 },
  mapTimestamp: new Date().toISOString(),
  scrubTimeIso: null,
  selectedSlotId: null,
  focusedZoneId: null,
  cameraPreset: 'isometric',
  cameraPresetTick: 0,
  flyToTarget: null,
  flyToTick: 0,
  routeTrace: null,
  pulsingSlotId: null,
  drivingAnim: null,

  filterZoneId: 'all',
  filterStatus: 'all',
  filterSlotType: 'all',
  filterFavouritesOnly: false,
  mapSearchQuery: '',

  reservations: [],
  vehicles: [],
  favourites: [],
  notifications: [],
  toasts: [],

  initTheme: () => {
    const isDark = applyThemeToDom(get().themeMode);
    set({ resolvedDark: isDark });
  },

  setThemeMode: (mode) => {
    const isDark = applyThemeToDom(mode);
    set({ themeMode: mode, resolvedDark: isDark });
    const user = get().user;
    if (user) {
      apiFetch('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ preferences: { theme: mode } }),
      }).catch(() => {});
    }
  },

  toggleDarkLight: () => {
    const next: ThemePreference = get().resolvedDark ? 'light' : 'dark';
    get().setThemeMode(next);
  },

  setQualityTier: (tier) => {
    try {
      localStorage.setItem('smartpark_quality_tier', tier);
    } catch {
      // ignore
    }
    set({ qualityTier: tier });
  },

  bootstrapAuth: async () => {
    try {
      const res = await apiFetch<{ user: Profile }>('/api/auth/me');
      set({ user: res.user, authReady: true, sessionExpiredReason: null });
      if (res.user.preferences.theme && res.user.preferences.theme !== 'system') {
        const isDark = applyThemeToDom(res.user.preferences.theme);
        set({ themeMode: res.user.preferences.theme, resolvedDark: isDark });
      }
      if (typeof document !== 'undefined') {
        document.documentElement.classList.toggle(
          'reduce-motion',
          Boolean(res.user.preferences.reduce_motion_override),
        );
        document.documentElement.classList.toggle(
          'text-large',
          res.user.preferences.text_scale === 'large',
        );
      }
      if (res.user.role === 'driver') {
        get().fetchDriverData().catch(() => {});
      }
    } catch {
      set({ user: null, authReady: true });
    }
  },

  setUser: (user) => {
    set({ user, sessionExpiredReason: null });
    if (user && typeof document !== 'undefined') {
      document.documentElement.classList.toggle(
        'reduce-motion',
        Boolean(user.preferences.reduce_motion_override),
      );
      document.documentElement.classList.toggle(
        'text-large',
        user.preferences.text_scale === 'large',
      );
    }
  },

  logout: async (reason = 'signed_out') => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore network error during logout
    }
    try {
      const ch = new BroadcastChannel('smartpark_auth');
      ch.postMessage({ type: 'logout', reason });
      ch.close();
    } catch {
      try {
        localStorage.setItem('smartpark_logout_signal', String(Date.now()));
      } catch {
        // ignore
      }
    }
    if (typeof document !== 'undefined') {
      document.documentElement.classList.remove('reduce-motion', 'text-large');
    }
    // Clear all private cached data immediately
    set({
      user: null,
      sessionExpiredReason: reason,
      reservations: [],
      vehicles: [],
      favourites: [],
      notifications: [],
      selectedSlotId: null,
      focusedZoneId: null,
      routeTrace: null,
      pulsingSlotId: null,
      filterZoneId: 'all',
      filterStatus: 'all',
      filterSlotType: 'all',
      filterFavouritesOnly: false,
      mapSearchQuery: '',
    });
  },

  fetchMap: async (atIso) => {
    const targetIso = atIso !== undefined ? atIso : get().scrubTimeIso;
    const query = targetIso ? `?at=${encodeURIComponent(targetIso)}` : '';
    const data = await apiFetch<{
      timestamp: string;
      zones: Zone[];
      slots: MapSlotSnapshot[];
      stats: SmartParkState['mapStats'];
      buildings: DestinationBuilding[];
    }>(`/api/map${query}`);
    set({
      zones: data.zones,
      mapSlots: data.slots,
      mapStats: data.stats,
      buildings: data.buildings,
      mapTimestamp: data.timestamp,
    });
  },

  setScrubTimeIso: (iso) => {
    set({ scrubTimeIso: iso });
    get().fetchMap(iso).catch(() => {});
  },

  selectSlot: (slotId) => set({ selectedSlotId: slotId }),

  focusZone: (zoneId) => {
    set({ focusedZoneId: zoneId });
    if (zoneId) {
      const z = get().zones.find((x) => x.id === zoneId);
      if (z) {
        set((s) => ({
          flyToTarget: { x: z.x, z: z.z, distance: 26 },
          flyToTick: s.flyToTick + 1,
        }));
      }
    }
  },

  triggerCameraPreset: (preset) => {
    set((s) => ({
      cameraPreset: preset,
      cameraPresetTick: s.cameraPresetTick + 1,
      focusedZoneId: preset === 'reset' ? null : s.focusedZoneId,
      routeTrace: preset === 'reset' ? null : s.routeTrace,
      pulsingSlotId: preset === 'reset' ? null : s.pulsingSlotId,
    }));
  },

  flyToSlot: (slotId, withRouteFrom = null) => {
    const snap = get().mapSlots.find((m) => m.slot.id === slotId);
    if (!snap) return;
    set((s) => ({
      selectedSlotId: slotId,
      focusedZoneId: snap.zone.id,
      pulsingSlotId: slotId,
      flyToTarget: { x: snap.slot.x, z: snap.slot.z, distance: 13 },
      flyToTick: s.flyToTick + 1,
      routeTrace: withRouteFrom
        ? {
            fromX: withRouteFrom.x,
            fromZ: withRouteFrom.z,
            slotId,
            label: withRouteFrom.label,
          }
        : s.routeTrace,
    }));
  },

  flyToZone: (zoneId) => {
    get().focusZone(zoneId);
  },

  clearRouteTrace: () => set({ routeTrace: null, pulsingSlotId: null }),

  triggerDrivingAnimation: (payload) => {
    set((s) => ({
      drivingAnim: { ...payload, tick: (s.drivingAnim?.tick ?? 0) + 1 },
    }));
  },

  setMapFilters: (patch) => set((s) => ({ ...s, ...patch })),

  fetchDriverData: async () => {
    if (get().user?.role !== 'driver') return;
    const [resR, vehR, favR, ntfR] = await Promise.allSettled([
      apiFetch<{ reservations: EnrichedReservation[] }>('/api/reservations'),
      apiFetch<{ vehicles: Vehicle[] }>('/api/vehicles'),
      apiFetch<{ favourites: Favourite[] }>('/api/favourites'),
      apiFetch<{ notifications: AppNotification[] }>('/api/notifications'),
    ]);
    set((state) => ({
      reservations: resR.status === 'fulfilled' ? resR.value.reservations : state.reservations,
      vehicles: vehR.status === 'fulfilled' ? vehR.value.vehicles : state.vehicles,
      favourites: favR.status === 'fulfilled' ? favR.value.favourites : state.favourites,
      notifications: ntfR.status === 'fulfilled' ? ntfR.value.notifications : state.notifications,
    }));
    if (resR.status === 'rejected') {
      throw resR.reason;
    }
  },

  syncNotifications: async () => {
    const user = get().user;
    if (!user || user.role !== 'driver') return;
    const res = await apiFetch<{
      notifications: AppNotification[];
      newly_created: AppNotification[];
    }>('/api/notifications/sync', { method: 'POST' });
    set({ notifications: res.notifications });
    if (user.preferences.toast_alerts && res.newly_created.length > 0) {
      for (const n of res.newly_created.slice(0, 2)) {
        get().pushToast({
          type: 'info',
          title: n.title,
          description: n.message,
        });
      }
    }
  },

  markNotificationRead: async (id) => {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'POST' });
    set((s) => ({
      notifications: s.notifications.map((n) =>
        n.id === id ? { ...n, read_at: n.read_at ?? new Date().toISOString() } : n,
      ),
    }));
  },

  markAllNotificationsRead: async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    const now = new Date().toISOString();
    set((s) => ({
      notifications: s.notifications.map((n) => ({ ...n, read_at: n.read_at ?? now })),
    }));
  },

  toggleFavourite: async (payload) => {
    const res = await apiFetch<{ favourited: boolean; favourites: Favourite[] }>(
      '/api/favourites/toggle',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    set({ favourites: res.favourites });
    await get().fetchMap();
  },

  pushToast: (toast) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { ...toast, id }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 4500);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },
}));
