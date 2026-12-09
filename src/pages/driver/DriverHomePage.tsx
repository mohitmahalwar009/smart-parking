import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  CalendarClock,
  Car,
  Clock,
  Compass,
  Heart,
  MapPin,
  Navigation,
  Search,
  Sparkles,
  Star,
} from 'lucide-react';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { apiFetch } from '../../lib/api';
import {
  DESTINATION_BUILDINGS,
  SuggestionCandidate,
  campusDateTimeToUtcIso,
  distanceMeters,
  formatCampusDate,
  formatCampusTime,
  formatDurationMinutes,
  getDefaultReservationWindow,
  isBlockingStatus,
  toCampusDateInput,
} from '../../shared/parking';
import { ParkingSceneCanvas } from '../../three/ParkingSceneCanvas';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
  StatCard,
  StatusBadge,
} from '../../components/ui/Primitives';

export const DriverHomePage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const zones = useSmartParkStore((s) => s.zones);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const mapStats = useSmartParkStore((s) => s.mapStats);
  const reservations = useSmartParkStore((s) => s.reservations);
  const vehicles = useSmartParkStore((s) => s.vehicles);
  const favourites = useSmartParkStore((s) => s.favourites);
  const notifications = useSmartParkStore((s) => s.notifications);
  const selectedSlotId = useSmartParkStore((s) => s.selectedSlotId);
  const scrubTimeIso = useSmartParkStore((s) => s.scrubTimeIso);
  const filterZoneId = useSmartParkStore((s) => s.filterZoneId);
  const filterStatus = useSmartParkStore((s) => s.filterStatus);
  const filterSlotType = useSmartParkStore((s) => s.filterSlotType);
  const filterFavouritesOnly = useSmartParkStore((s) => s.filterFavouritesOnly);
  const mapSearchQuery = useSmartParkStore((s) => s.mapSearchQuery);

  const fetchMap = useSmartParkStore((s) => s.fetchMap);
  const fetchDriverData = useSmartParkStore((s) => s.fetchDriverData);
  const setScrubTimeIso = useSmartParkStore((s) => s.setScrubTimeIso);
  const setMapFilters = useSmartParkStore((s) => s.setMapFilters);
  const selectSlot = useSmartParkStore((s) => s.selectSlot);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const clearRouteTrace = useSmartParkStore((s) => s.clearRouteTrace);
  const toggleFavourite = useSmartParkStore((s) => s.toggleFavourite);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const navigate = useNavigate();

  // Quick Reserve state
  const quickDefaults = useMemo(
    () => getDefaultReservationWindow(user?.preferences.preferred_duration_minutes ?? 120),
    // Initialize once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [quickVehicleId, setQuickVehicleId] = useState(user?.preferences.default_vehicle_id ?? '');
  const [quickDate, setQuickDate] = useState(quickDefaults.date);
  const [quickStart, setQuickStart] = useState(quickDefaults.start);
  const [quickEnd, setQuickEnd] = useState(quickDefaults.end);
  const [quickSuggestions, setQuickSuggestions] = useState<SuggestionCandidate[] | null>(null);
  const [quickLoading, setQuickLoading] = useState(false);

  // Cancel / Extend modals
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [extendTargetId, setExtendTargetId] = useState<string | null>(null);
  const [extendMinutes, setExtendMinutes] = useState(30);
  const [actionLoading, setActionLoading] = useState(false);

  // Find My Car origin building
  const [walkBuildingId, setWalkBuildingId] = useState(
    user?.preferences.default_destination_id ?? 'academic_block',
  );

  // Time scrubber slider (minutes offset from 06:00 to 23:00 today, -1 means "Now")
  const [scrubMinuteOfDay, setScrubMinuteOfDay] = useState<number>(-1);

  useEffect(() => {
    fetchMap().catch(() => {});
    fetchDriverData().catch(() => {});
    const poll = window.setInterval(() => {
      if (!useSmartParkStore.getState().scrubTimeIso) {
        fetchMap().catch(() => {});
      }
    }, 20_000);
    return () => window.clearInterval(poll);
  }, [fetchMap, fetchDriverData]);

  useEffect(() => {
    if (!quickVehicleId && vehicles.length > 0) {
      setQuickVehicleId(user?.preferences.default_vehicle_id || vehicles[0].id);
    }
  }, [vehicles, quickVehicleId, user?.preferences.default_vehicle_id]);

  // Currently parked (active visit inside)
  const currentlyParked = useMemo(
    () =>
      reservations.find(
        (r) => r.derived_status === 'active' && r.visit?.entered_at && !r.visit.exited_at,
      ) ?? null,
    [reservations],
  );

  const activeOrUpcomingCount = useMemo(
    () => reservations.filter((r) => isBlockingStatus(r.derived_status)).length,
    [reservations],
  );

  // Next upcoming/active reservation (not yet exited)
  const nextReservation = useMemo(() => {
    const candidates = reservations.filter(
      (r) =>
        (r.derived_status === 'upcoming' || r.derived_status === 'active') &&
        r.id !== currentlyParked?.id,
    );
    candidates.sort(
      (a, b) => new Date(a.start_at).getTime() - new Date(b.start_at).getTime(),
    );
    return candidates[0] ?? currentlyParked ?? null;
  }, [reservations, currentlyParked]);

  const selectedSnapshot = useMemo(
    () => mapSlots.find((m) => m.slot.id === selectedSlotId) ?? null,
    [mapSlots, selectedSlotId],
  );

  const filteredSlotsList = useMemo(() => {
    const q = mapSearchQuery.trim().toLowerCase();
    return mapSlots.filter((m) => {
      if (filterZoneId !== 'all' && m.zone.id !== filterZoneId) return false;
      if (filterStatus !== 'all' && m.state !== filterStatus) return false;
      if (filterSlotType !== 'all' && m.slot.type !== filterSlotType) return false;
      if (filterFavouritesOnly && !m.is_favourite_slot && !m.is_favourite_zone) return false;
      if (q && !m.slot.label.toLowerCase().includes(q) && !m.zone.code.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [mapSlots, filterZoneId, filterStatus, filterSlotType, filterFavouritesOnly, mapSearchQuery]);

  const personalStats = useMemo(() => {
    const completed = reservations.filter((r) => r.derived_status === 'completed');
    const totalMins = completed.reduce((acc, r) => {
      const s = r.visit?.entered_at ?? r.start_at;
      const e = r.visit?.exited_at ?? r.end_at;
      return acc + Math.max(0, (new Date(e).getTime() - new Date(s).getTime()) / 60_000);
    }, 0);
    return {
      totalBookings: reservations.length,
      completedCount: completed.length,
      hoursParked: (totalMins / 60).toFixed(1),
    };
  }, [reservations]);

  const favouriteBayCards = useMemo(() => {
    const favSlotIds = new Set(favourites.filter((f) => f.slot_id).map((f) => f.slot_id!));
    return mapSlots.filter((m) => favSlotIds.has(m.slot.id));
  }, [favourites, mapSlots]);

  const handleScrubChange = (val: number) => {
    setScrubMinuteOfDay(val);
    if (val < 0) {
      setScrubTimeIso(null);
      return;
    }
    const hrs = String(Math.floor(val / 60)).padStart(2, '0');
    const mins = String(val % 60).padStart(2, '0');
    try {
      const iso = campusDateTimeToUtcIso(toCampusDateInput(), `${hrs}:${mins}`);
      setScrubTimeIso(iso);
    } catch {
      // ignore
    }
  };

  const handleQuickSuggest = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickLoading(true);
    try {
      const startIso = campusDateTimeToUtcIso(quickDate, quickStart);
      const endIso = campusDateTimeToUtcIso(quickDate, quickEnd);
      const res = await apiFetch<{ suggestions: SuggestionCandidate[] }>(
        '/api/reservations/suggestions',
        {
          method: 'POST',
          body: JSON.stringify({
            start_at: startIso,
            end_at: endIso,
            vehicle_id: quickVehicleId || null,
            destination_id: walkBuildingId,
          }),
        },
      );
      setQuickSuggestions(res.suggestions);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Unable to score suggestions',
        description: err instanceof Error ? err.message : 'Check your date and time range.',
      });
    } finally {
      setQuickLoading(false);
    }
  };

  const handleCancelReservation = async () => {
    if (!cancelTargetId) return;
    setActionLoading(true);
    try {
      await apiFetch(`/api/reservations/${cancelTargetId}/cancel`, { method: 'POST' });
      pushToast({ type: 'success', title: 'Reservation cancelled' });
      setCancelTargetId(null);
      await Promise.all([fetchDriverData(), fetchMap()]);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Cancel failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const handleExtendReservation = async () => {
    if (!extendTargetId) return;
    const target = reservations.find((r) => r.id === extendTargetId);
    if (!target) return;
    setActionLoading(true);
    try {
      const nextEnd = new Date(
        new Date(target.end_at).getTime() + extendMinutes * 60_000,
      ).toISOString();
      await apiFetch(`/api/reservations/${target.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ end_at: nextEnd }),
      });
      pushToast({ type: 'success', title: `Extended by ${extendMinutes} minutes` });
      setExtendTargetId(null);
      await Promise.all([fetchDriverData(), fetchMap()]);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Cannot extend reservation',
        description: err instanceof Error ? err.message : 'Conflict detected.',
      });
    } finally {
      setActionLoading(false);
    }
  };

  const triggerFindMyCar = (slotId: string) => {
    const b = DESTINATION_BUILDINGS.find((x) => x.id === walkBuildingId) ?? DESTINATION_BUILDINGS[0];
    flyToSlot(slotId, { x: b.x, z: b.z, label: b.label });
  };

  const countdownText = (iso: string) => {
    const diffMin = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
    if (diffMin > 60) return `Starts in ${formatDurationMinutes(diffMin)}`;
    if (diffMin > 0) return `Starts in ${diffMin} min`;
    return `Started ${Math.abs(diffMin)} min ago`;
  };

  return (
    <div className="space-y-6">
      {/* 1. Greeting + Next Reservation Hero Card */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#168BFF]">Parking Overview</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold font-display tracking-tight text-[var(--sp-text)] mt-1">
            Hello, {user?.display_name.split(' ')[0]}
          </h1>
          <p className="text-sm text-[var(--sp-text-muted)] mt-1">
            Availability reflects confirmed reservations and manual gate records — no live sensors.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Link to="/app/reserve">
            <Button>
              <span>Reserve a bay</span>
              <ArrowRight className="h-4 w-4" />
            </Button>
          </Link>
        </div>
      </div>

      {/* Priority Cards: Next Reservation + Currently Parked */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {nextReservation ? (
          <Card className="flex flex-col justify-between gap-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[var(--sp-text-muted)]">
                  Next reservation · {nextReservation.id}
                </p>
                <div className="flex items-center gap-3 mt-1">
                  <span className="text-2xl font-extrabold font-display text-[var(--sp-text)]">
                    Bay {nextReservation.slot?.label}
                  </span>
                  <StatusBadge status={nextReservation.derived_status} />
                </div>
                <p className="text-xs text-[var(--sp-text-muted)] mt-1">
                  {nextReservation.zone?.label} · {formatCampusDate(nextReservation.start_at)} ·{' '}
                  <span className="font-mono">
                    {formatCampusTime(nextReservation.start_at)}–
                    {formatCampusTime(nextReservation.end_at)}
                  </span>
                </p>
              </div>
              <span className="text-xs font-semibold text-[#168BFF] whitespace-nowrap">
                {countdownText(nextReservation.start_at)}
              </span>
            </div>

            {nextReservation.vehicle && (
              <div className="flex items-center gap-2 text-xs text-[var(--sp-text-muted)]">
                <Car className="h-4 w-4 text-[#168BFF]" />
                <span className="font-medium text-[var(--sp-text)]">
                  {nextReservation.vehicle.nickname}
                </span>
                {nextReservation.vehicle.plate_number && (
                  <span className="font-mono">· {nextReservation.vehicle.plate_number}</span>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => nextReservation.slot && flyToSlot(nextReservation.slot.id)}
              >
                <MapPin className="h-3.5 w-3.5" />
                <span>Show on map</span>
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setExtendTargetId(nextReservation.id)}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Extend</span>
              </Button>
              <Link to={`/app/reservations/${nextReservation.id}`}>
                <Button size="sm" variant="ghost">
                  Details
                </Button>
              </Link>
              {!nextReservation.visit?.entered_at && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-600 dark:text-red-400"
                  onClick={() => setCancelTargetId(nextReservation.id)}
                >
                  Cancel
                </Button>
              )}
              {activeOrUpcomingCount > 1 && (
                <Link
                  to="/app/reservations"
                  className="ml-auto text-xs font-semibold text-[#168BFF] hover:underline"
                >
                  View all ({activeOrUpcomingCount})
                </Link>
              )}
            </div>
          </Card>
        ) : (
          <EmptyState
            icon={<CalendarClock className="h-5 w-5" />}
            title="No active or upcoming reservation"
            description="Reserve a bay ahead of arrival to guarantee a spot on campus."
            action={
              <Link to="/app/reserve">
                <Button size="sm">Reserve Slot</Button>
              </Link>
            }
          />
        )}

        {/* 2. Currently Parked Card */}
        {currentlyParked && currentlyParked.slot && currentlyParked.visit ? (
          <Card className="flex flex-col justify-between gap-4 border-[#168BFF]/40">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#168BFF]">Currently parked</p>
                <h2 className="text-2xl font-extrabold font-display text-[var(--sp-text)] mt-1">
                  Bay {currentlyParked.slot.label} · {currentlyParked.zone?.code}
                </h2>
                <p className="text-xs text-[var(--sp-text-muted)] mt-1">
                  Recorded entered at{' '}
                  <span className="font-mono font-semibold text-[var(--sp-text)]">
                    {formatCampusTime(currentlyParked.visit.entered_at)}
                  </span>{' '}
                  · Duration{' '}
                  <span className="font-mono">
                    {formatDurationMinutes(
                      (Date.now() - new Date(currentlyParked.visit.entered_at).getTime()) / 60_000,
                    )}
                  </span>
                </p>
              </div>
              <StatusBadge status="occupied" labelOverride="Inside" />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <Select
                aria-label="Walking start building"
                value={walkBuildingId}
                onChange={(e) => setWalkBuildingId(e.target.value)}
                className="sm:max-w-[210px] text-xs"
              >
                {DESTINATION_BUILDINGS.map((b) => (
                  <option key={b.id} value={b.id}>
                    From: {b.label} ({distanceMeters(currentlyParked.slot!.x, currentlyParked.slot!.z, b.x, b.z)}m)
                  </option>
                ))}
              </Select>
              <Button size="sm" onClick={() => triggerFindMyCar(currentlyParked.slot!.id)}>
                <Navigation className="h-3.5 w-3.5" />
                <span>Find my car</span>
              </Button>
              <Button size="sm" variant="ghost" onClick={clearRouteTrace}>
                Clear route
              </Button>
            </div>

            <p className="text-[11px] text-[var(--sp-text-muted)]">
              Location comes from attendant-recorded entry, not live tracking.
            </p>
          </Card>
        ) : (
          <Card className="flex flex-col justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-[var(--sp-text-muted)]">Find my car</p>
              <h2 className="text-lg font-bold font-display text-[var(--sp-text)] mt-1">
                No parked vehicle recorded
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)] mt-1">
                Once an attendant records your entry at the gate, your bay, duration, and walking route appear here.
              </p>
            </div>
            <p className="text-[11px] text-[var(--sp-text-muted)]">
              Location comes from attendant-recorded entry, not live tracking.
            </p>
          </Card>
        )}
      </div>

      {/* 3. Quick Reserve + Deterministic Smart Suggestions */}
      <Card>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-bold font-display text-[var(--sp-text)] flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[#168BFF]" />
              <span>Quick Reserve & Smart Suggestions</span>
            </h2>
            <p className="text-xs text-[var(--sp-text-muted)]">
              Deterministic scoring using vehicle match, favourites, distance, and zone crowding.
            </p>
          </div>
          <Link to="/app/reserve" className="text-xs font-semibold text-[#168BFF] hover:underline">
            Open full reservation stepper
          </Link>
        </div>

        <form onSubmit={handleQuickSuggest} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
          <div>
            <label className="block text-xs font-medium text-[var(--sp-text-muted)] mb-1">
              Vehicle
            </label>
            <Select value={quickVehicleId} onChange={(e) => setQuickVehicleId(e.target.value)}>
              <option value="">Any standard vehicle</option>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.nickname} ({v.type})
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--sp-text-muted)] mb-1">
              Date
            </label>
            <Input type="date" value={quickDate} onChange={(e) => setQuickDate(e.target.value)} />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--sp-text-muted)] mb-1">
              Start
            </label>
            <Input type="time" value={quickStart} onChange={(e) => setQuickStart(e.target.value)} />
          </div>
          <div>
            <label className="block text-xs font-medium text-[var(--sp-text-muted)] mb-1">
              End
            </label>
            <Input type="time" value={quickEnd} onChange={(e) => setQuickEnd(e.target.value)} />
          </div>
          <Button type="submit" loading={quickLoading}>
            Suggest top 3 bays
          </Button>
        </form>

        {quickSuggestions !== null && (
          <div className="mt-4 pt-4 border-t border-[var(--sp-border)]">
            {quickSuggestions.length === 0 ? (
              <p className="text-xs text-[var(--sp-text-muted)]">
                No conflict-free compatible slots found for that exact interval. Try the full Reserve Slot page for nearby windows.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {quickSuggestions.map((cand, idx) => (
                  <div
                    key={cand.slot.id}
                    className="sp-surface-subtle rounded-lg p-3.5 flex flex-col justify-between gap-2.5"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="font-mono font-bold text-sm text-[var(--sp-text)]">
                          #{idx + 1} · Bay {cand.slot.label}
                        </span>
                        <span className="text-[11px] font-mono text-[#168BFF]">
                          {cand.distance_meters}m
                        </span>
                      </div>
                      <p className="text-xs text-[var(--sp-text-muted)] mt-0.5">
                        {cand.zone.code} · {cand.slot.type.toUpperCase()}
                      </p>
                      <p className="text-xs text-[var(--sp-text)] mt-1.5">
                        {cand.reasons.join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          flyToSlot(cand.slot.id, {
                            x: -29,
                            z: -3.5,
                            label: 'Entry Gate',
                          })
                        }
                      >
                        Preview on map
                      </Button>
                      <Button
                        size="sm"
                        onClick={() =>
                          navigate(
                            `/app/reserve?slotId=${cand.slot.id}&date=${quickDate}&start=${quickStart}&end=${quickEnd}&vehicleId=${quickVehicleId}`,
                          )
                        }
                      >
                        Select
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* 4. Interactive 3D Map + Time Scrubber + Filters + Selected Bay Drawer */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-9 space-y-3">
          {/* Search & Filters Bar */}
          <Card className="p-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[160px]">
                <Search className="h-3.5 w-3.5 text-[var(--sp-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <Input
                  placeholder="Search bay (e.g. A02, Zone B)"
                  value={mapSearchQuery}
                  onChange={(e) => setMapFilters({ mapSearchQuery: e.target.value })}
                  className="pl-8 text-xs"
                />
              </div>
              <Select
                aria-label="Filter by zone"
                value={filterZoneId}
                onChange={(e) => setMapFilters({ filterZoneId: e.target.value })}
                className="w-auto text-xs"
              >
                <option value="all">All zones</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.code}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Filter by status"
                value={filterStatus}
                onChange={(e) => setMapFilters({ filterStatus: e.target.value })}
                className="w-auto text-xs"
              >
                <option value="all">All statuses</option>
                <option value="available">Available</option>
                <option value="reserved">Reserved</option>
                <option value="occupied">Occupied</option>
              </Select>
              <Select
                aria-label="Filter by bay type"
                value={filterSlotType}
                onChange={(e) => setMapFilters({ filterSlotType: e.target.value })}
                className="w-auto text-xs"
              >
                <option value="all">All bay types</option>
                <option value="car">Car</option>
                <option value="ev">EV</option>
                <option value="bike">Motorbike</option>
                <option value="accessible">Accessible</option>
              </Select>
              <button
                type="button"
                aria-pressed={filterFavouritesOnly}
                onClick={() =>
                  setMapFilters({ filterFavouritesOnly: !filterFavouritesOnly })
                }
                className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold transition-colors ${
                  filterFavouritesOnly
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                    : 'border-[var(--sp-border)] text-[var(--sp-text-muted)]'
                }`}
              >
                <Star className={`h-3.5 w-3.5 ${filterFavouritesOnly ? 'fill-current' : ''}`} />
                <span>Favourites</span>
              </button>
            </div>
          </Card>

          {/* 3D Map */}
          <ParkingSceneCanvas mode="driver" className="h-[480px] sm:h-[540px] w-full" />

          {/* Time Scrubber + Legend */}
          <Card className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex-1 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="time-scrubber" className="text-xs font-semibold text-[var(--sp-text)]">
                  Time Scrubber:{' '}
                  <span className="font-mono text-[#168BFF]">
                    {scrubMinuteOfDay < 0
                      ? 'Now (Current)'
                      : `${String(Math.floor(scrubMinuteOfDay / 60)).padStart(2, '0')}:${String(
                          scrubMinuteOfDay % 60,
                        ).padStart(2, '0')}`}
                  </span>
                </label>
                <button
                  type="button"
                  onClick={() => handleScrubChange(-1)}
                  className="text-xs font-semibold text-[#168BFF] hover:underline"
                >
                  Reset to Now
                </button>
              </div>
              <input
                id="time-scrubber"
                type="range"
                min={360}
                max={1380}
                step={30}
                value={scrubMinuteOfDay < 0 ? 720 : scrubMinuteOfDay}
                onChange={(e) => handleScrubChange(Number(e.target.value))}
                className="w-full accent-[#168BFF]"
              />
              <p className="text-[11px] text-[var(--sp-text-muted)]">
                Preview based on reservations, not live data.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs shrink-0">
              <StatusBadge status="available" />
              <StatusBadge status="reserved" />
              <StatusBadge status="occupied" />
            </div>
          </Card>
        </div>

        {/* Right Column: Selected Bay Inspector + Keyboard Accessible Bay Mirror */}
        <div className="xl:col-span-3 space-y-4">
          {selectedSnapshot ? (
            <Card className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs text-[var(--sp-text-muted)]">
                    {selectedSnapshot.zone.code} · {selectedSnapshot.slot.type.toUpperCase()}
                  </p>
                  <h3 className="text-xl font-extrabold font-display text-[var(--sp-text)]">
                    Bay {selectedSnapshot.slot.label}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-pressed={selectedSnapshot.is_favourite_slot}
                  aria-label={
                    selectedSnapshot.is_favourite_slot
                      ? 'Remove bay from favourites'
                      : 'Add bay to favourites'
                  }
                  onClick={() =>
                    toggleFavourite({ slot_id: selectedSnapshot.slot.id }).catch((err) =>
                      pushToast({
                        type: 'error',
                        title: 'Could not update favourite',
                        description: err instanceof Error ? err.message : 'Please try again.',
                      }),
                    )
                  }
                  className="p-2 rounded-lg border border-[var(--sp-border)] hover:bg-[var(--sp-surface-elevated)]"
                >
                  <Star
                    className={`h-4 w-4 ${
                      selectedSnapshot.is_favourite_slot
                        ? 'fill-amber-400 text-amber-400'
                        : 'text-[var(--sp-text-muted)]'
                    }`}
                  />
                </button>
              </div>

              <StatusBadge status={selectedSnapshot.state} />

              {selectedSnapshot.is_mine && selectedSnapshot.reservation_summary ? (
                <div className="sp-surface-subtle rounded-lg p-3 space-y-1.5 text-xs">
                  <p className="font-bold text-[var(--sp-text)]">Your reservation</p>
                  <p className="font-mono text-[var(--sp-text-muted)]">
                    {selectedSnapshot.reservation_summary.id} ·{' '}
                    {formatCampusTime(selectedSnapshot.reservation_summary.start_at)}–
                    {formatCampusTime(selectedSnapshot.reservation_summary.end_at)}
                  </p>
                  {selectedSnapshot.reservation_summary.vehicle_nickname && (
                    <p className="text-[var(--sp-text)]">
                      {selectedSnapshot.reservation_summary.vehicle_nickname}
                    </p>
                  )}
                  <Link
                    to={`/app/reservations/${selectedSnapshot.reservation_summary.id}`}
                    className="inline-block text-[#168BFF] font-semibold hover:underline pt-1"
                  >
                    Manage booking
                  </Link>
                </div>
              ) : (
                <p className="text-xs text-[var(--sp-text-muted)]">
                  {selectedSnapshot.state === 'available'
                    ? 'Free for booking now or later today.'
                    : 'Currently held by another driver (details private).'}
                </p>
              )}

              <div className="flex flex-col gap-2">
                {selectedSnapshot.state === 'available' && (
                  <Button
                    size="sm"
                    onClick={() => navigate(`/app/reserve?slotId=${selectedSnapshot.slot.id}`)}
                  >
                    Reserve Bay {selectedSnapshot.slot.label}
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => flyToSlot(selectedSnapshot.slot.id)}
                >
                  Focus camera
                </Button>
              </div>
            </Card>
          ) : (
            <Card>
              <h3 className="text-sm font-bold text-[var(--sp-text)]">Select a bay</h3>
              <p className="text-xs text-[var(--sp-text-muted)] mt-1">
                Click any bay on the 3D map or pick one below using your keyboard.
              </p>
            </Card>
          )}

          {/* Keyboard-accessible Bay Directory Mirror */}
          <Card className="p-4">
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs font-bold text-[var(--sp-text)]">
                Bay Directory ({filteredSlotsList.length})
              </h3>
              <span className="text-[11px] text-[var(--sp-text-muted)]">Keyboard list</span>
            </div>
            <div className="max-h-64 overflow-y-auto grid grid-cols-3 gap-1.5 pr-1">
              {filteredSlotsList.map((m) => {
                const isSel = selectedSlotId === m.slot.id;
                const dot =
                  m.state === 'available'
                    ? 'bg-emerald-500'
                    : m.state === 'reserved'
                      ? 'bg-amber-500'
                      : 'bg-red-500';
                return (
                  <button
                    key={m.slot.id}
                    type="button"
                    data-cursor-bay="true"
                    onClick={() => {
                      selectSlot(m.slot.id);
                      flyToSlot(m.slot.id);
                    }}
                    className={`px-2 py-1.5 rounded-md border text-left text-xs font-mono flex items-center justify-between transition-colors ${
                      isSel
                        ? 'border-[#168BFF] bg-[#168BFF]/10 text-[#168BFF] font-bold'
                        : 'border-[var(--sp-border)] hover:bg-[var(--sp-surface-elevated)] text-[var(--sp-text)]'
                    }`}
                  >
                    <span>{m.slot.label}</span>
                    <span className={`h-2 w-2 rounded-full ${dot}`} aria-label={m.state} />
                  </button>
                );
              })}
            </div>
          </Card>
        </div>
      </div>

      {/* 5. Stat Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <StatCard label="Total Bays" value={mapStats.total} icon={<Compass className="h-4 w-4" />} />
        <StatCard
          label="Available"
          value={mapStats.available}
          accentClass="text-emerald-600 dark:text-emerald-400"
        />
        <StatCard
          label="Reserved"
          value={mapStats.reserved}
          accentClass="text-amber-600 dark:text-amber-400"
        />
        <StatCard
          label="Occupied"
          value={mapStats.occupied}
          accentClass="text-red-600 dark:text-red-400"
        />
        <StatCard label="Active Zones" value={mapStats.zones_count} />
      </div>

      {/* 6. Favourites Strip + 7. Recent Reminders + 8. Personal Stats */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[var(--sp-text)] flex items-center gap-2">
              <Heart className="h-4 w-4 text-amber-500" />
              <span>Favourite Bays</span>
            </h2>
            <Link to="/app/favourites" className="text-xs font-semibold text-[#168BFF] hover:underline">
              Manage
            </Link>
          </div>
          {favouriteBayCards.length === 0 ? (
            <p className="text-xs text-[var(--sp-text-muted)]">
              Star any bay on the map to reserve it in one click.
            </p>
          ) : (
            <div className="space-y-2">
              {favouriteBayCards.slice(0, 3).map((m) => (
                <div
                  key={m.slot.id}
                  className="sp-surface-subtle rounded-lg p-3 flex items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-xs font-bold font-mono text-[var(--sp-text)]">
                      {m.slot.label} · {m.zone.code}
                    </p>
                    <div className="mt-1">
                      <StatusBadge status={m.state} />
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={m.state !== 'available'}
                    onClick={() => navigate(`/app/reserve?slotId=${m.slot.id}`)}
                  >
                    Reserve
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[var(--sp-text)] flex items-center gap-2">
              <Bell className="h-4 w-4 text-[#168BFF]" />
              <span>Recent Reminders</span>
            </h2>
            <Link
              to="/app/notifications"
              className="text-xs font-semibold text-[#168BFF] hover:underline"
            >
              View all
            </Link>
          </div>
          {notifications.length === 0 ? (
            <p className="text-xs text-[var(--sp-text-muted)]">No reminders right now.</p>
          ) : (
            <div className="space-y-2">
              {notifications.slice(0, 3).map((n) => (
                <div key={n.id} className="sp-surface-subtle rounded-lg p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--sp-text)] truncate">{n.title}</span>
                    <span className="font-mono text-[11px] text-[var(--sp-text-muted)]">
                      {formatCampusTime(n.created_at)}
                    </span>
                  </div>
                  <p className="text-[var(--sp-text-muted)] mt-0.5 line-clamp-1">{n.message}</p>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[var(--sp-text)]">Your Parking Summary</h2>
            <Link
              to="/app/reservations?tab=history"
              className="text-xs font-semibold text-[#168BFF] hover:underline"
            >
              History
            </Link>
          </div>
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="sp-surface-subtle rounded-lg p-3">
              <p className="text-[11px] text-[var(--sp-text-muted)]">Bookings</p>
              <p className="text-lg font-bold font-mono text-[var(--sp-text)]">
                {personalStats.totalBookings}
              </p>
            </div>
            <div className="sp-surface-subtle rounded-lg p-3">
              <p className="text-[11px] text-[var(--sp-text-muted)]">Completed</p>
              <p className="text-lg font-bold font-mono text-emerald-600 dark:text-emerald-400">
                {personalStats.completedCount}
              </p>
            </div>
            <div className="sp-surface-subtle rounded-lg p-3">
              <p className="text-[11px] text-[var(--sp-text-muted)]">Hours</p>
              <p className="text-lg font-bold font-mono text-[#168BFF]">
                {personalStats.hoursParked}h
              </p>
            </div>
          </div>
          <p className="text-[11px] text-[var(--sp-text-muted)]">
            Computed directly from your own reservation and visit history records.
          </p>
        </Card>
      </div>

      {/* Cancel Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(cancelTargetId)}
        onClose={() => setCancelTargetId(null)}
        onConfirm={handleCancelReservation}
        title="Cancel reservation?"
        message="This releases the bay immediately so other drivers can book it. Cancelled bookings remain in your read-only history."
        confirmLabel="Cancel booking"
        danger
        loading={actionLoading}
      />

      {/* Extend Modal */}
      <Modal
        open={Boolean(extendTargetId)}
        onClose={() => setExtendTargetId(null)}
        title="Extend reservation"
        description="Checks slot availability excluding your own reservation."
        maxWidthClass="max-w-sm"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {[30, 60, 120].map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setExtendMinutes(m)}
                className={`py-2 rounded-lg border text-xs font-semibold ${
                  extendMinutes === m
                    ? 'border-[#168BFF] bg-[#168BFF]/15 text-[#168BFF]'
                    : 'border-[var(--sp-border)] text-[var(--sp-text)]'
                }`}
              >
                +{m} min
              </button>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setExtendTargetId(null)}>
              Close
            </Button>
            <Button onClick={handleExtendReservation} loading={actionLoading}>
              Confirm extend
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
