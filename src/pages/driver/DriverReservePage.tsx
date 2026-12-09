import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  MapPin,
  Sparkles,
} from 'lucide-react';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { apiFetch } from '../../lib/api';
import {
  DESTINATION_BUILDINGS,
  SuggestionCandidate,
  campusDateTimeToUtcIso,
  formatCampusTime,
  getDefaultReservationWindow,
  isVehicleCompatibleWithSlot,
} from '../../shared/parking';
import { ParkingSceneCanvas } from '../../three/ParkingSceneCanvas';
import {
  Button,
  Card,
  FormField,
  Input,
  Select,
  StatusBadge,
} from '../../components/ui/Primitives';

export const DriverReservePage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const user = useSmartParkStore((s) => s.user);
  const zones = useSmartParkStore((s) => s.zones);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const vehicles = useSmartParkStore((s) => s.vehicles);
  const fetchMap = useSmartParkStore((s) => s.fetchMap);
  const fetchDriverData = useSmartParkStore((s) => s.fetchDriverData);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const selectSlot = useSmartParkStore((s) => s.selectSlot);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const defaultWindow = useMemo(
    () => getDefaultReservationWindow(user?.preferences.preferred_duration_minutes ?? 120),
    // Initialize once per mount/user preference load
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const [vehicleId, setVehicleId] = useState(
    searchParams.get('vehicleId') ?? user?.preferences.default_vehicle_id ?? '',
  );
  const [zoneFilter, setZoneFilter] = useState('all');
  const [dateStr, setDateStr] = useState(searchParams.get('date') ?? defaultWindow.date);
  const [startStr, setStartStr] = useState(searchParams.get('start') ?? defaultWindow.start);
  const [endStr, setEndStr] = useState(searchParams.get('end') ?? defaultWindow.end);
  const [destinationId, setDestinationId] = useState(
    user?.preferences.default_destination_id ?? 'academic_block',
  );
  const [selectedSlotId, setSelectedSlotId] = useState(searchParams.get('slotId') ?? '');

  const [suggestions, setSuggestions] = useState<SuggestionCandidate[]>([]);
  const [altWindows, setAltWindows] = useState<
    Array<{ start_at: string; end_at: string; free_count: number }>
  >([]);
  const [suggestLoading, setSuggestLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    fetchMap().catch(() => {});
    fetchDriverData().catch(() => {});
  }, [fetchMap, fetchDriverData]);

  useEffect(() => {
    if (!vehicleId && vehicles.length > 0) {
      setVehicleId(user?.preferences.default_vehicle_id || vehicles[0].id);
    }
  }, [vehicles, vehicleId, user?.preferences.default_vehicle_id]);

  const activeVehicle = useMemo(
    () => vehicles.find((v) => v.id === vehicleId) ?? null,
    [vehicles, vehicleId],
  );

  const compatibleSlots = useMemo(() => {
    return mapSlots.filter((m) => {
      if (zoneFilter !== 'all' && m.zone.id !== zoneFilter) return false;
      return isVehicleCompatibleWithSlot(
        activeVehicle?.type ?? null,
        m.slot.type,
        activeVehicle?.accessibility_flag ?? false,
      );
    });
  }, [mapSlots, zoneFilter, activeVehicle]);

  const selectedSlotSnap = useMemo(
    () => mapSlots.find((m) => m.slot.id === selectedSlotId) ?? null,
    [mapSlots, selectedSlotId],
  );

  const loadSuggestions = async () => {
    setErrorMsg(null);
    let startIso: string;
    let endIso: string;
    try {
      startIso = campusDateTimeToUtcIso(dateStr, startStr);
      endIso = campusDateTimeToUtcIso(dateStr, endStr);
    } catch {
      setErrorMsg('Enter a valid date and time.');
      return;
    }
    const startMs = new Date(startIso).getTime();
    const endMs = new Date(endIso).getTime();
    if (endMs <= startMs) {
      setErrorMsg('End time must be after start time.');
      return;
    }
    if (startMs < Date.now() - 5 * 60_000) {
      setErrorMsg('Selected start time is in the past. Choose a current or future time.');
    }

    setSuggestLoading(true);
    try {
      const res = await apiFetch<{
        suggestions: SuggestionCandidate[];
        alternativeWindows: Array<{ start_at: string; end_at: string; free_count: number }>;
      }>('/api/reservations/suggestions', {
        method: 'POST',
        body: JSON.stringify({
          start_at: startIso,
          end_at: endIso,
          vehicle_id: vehicleId || null,
          destination_id: destinationId,
        }),
      });
      setSuggestions(res.suggestions);
      setAltWindows(res.alternativeWindows);

      const currentSnap = mapSlots.find((m) => m.slot.id === selectedSlotId);
      const currentCompatible = currentSnap
        ? isVehicleCompatibleWithSlot(
            activeVehicle?.type ?? null,
            currentSnap.slot.type,
            activeVehicle?.accessibility_flag ?? false,
          )
        : false;
      if ((!selectedSlotId || (mapSlots.length > 0 && !currentCompatible)) && res.suggestions[0]) {
        setSelectedSlotId(res.suggestions[0].slot.id);
        selectSlot(res.suggestions[0].slot.id);
      }
      // Preview map at requested start time
      fetchMap(startIso).catch(() => {});
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to fetch suggestions.');
    } finally {
      setSuggestLoading(false);
    }
  };

  useEffect(() => {
    loadSuggestions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleId, dateStr, startStr, endStr, destinationId]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!selectedSlotId) {
      const msg = 'Select a compatible bay from suggestions or the bay list.';
      setErrorMsg(msg);
      pushToast({ type: 'error', title: 'Select a bay first', description: msg });
      return;
    }

    let startIso: string;
    let endIso: string;
    try {
      startIso = campusDateTimeToUtcIso(dateStr, startStr);
      endIso = campusDateTimeToUtcIso(dateStr, endStr);
    } catch {
      const msg = 'Invalid date or time.';
      setErrorMsg(msg);
      pushToast({ type: 'error', title: 'Invalid time window', description: msg });
      return;
    }

    const startMs = new Date(startIso).getTime();
    const endMs = new Date(endIso).getTime();
    const nowMs = Date.now();
    if (endMs <= startMs) {
      const msg = 'End time must be strictly after start time.';
      setErrorMsg(msg);
      pushToast({ type: 'error', title: 'Invalid time window', description: msg });
      return;
    }
    if (startMs < nowMs - 5 * 60_000) {
      const msg = 'Start time cannot be in the past.';
      setErrorMsg(msg);
      pushToast({ type: 'error', title: 'Start time in the past', description: msg });
      return;
    }
    if (endMs <= nowMs) {
      const msg = 'End time must be in the future.';
      setErrorMsg(msg);
      pushToast({ type: 'error', title: 'Invalid time window', description: msg });
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{ reservation: { id: string } }>('/api/reservations', {
        method: 'POST',
        body: JSON.stringify({
          slot_id: selectedSlotId,
          vehicle_id: vehicleId || null,
          start_at: startIso,
          end_at: endIso,
        }),
      });
      pushToast({
        type: 'success',
        title: `Reservation ${res.reservation.id} confirmed`,
        description: `Bay ${selectedSlotSnap?.slot.label ?? selectedSlotId} booked for ${startStr}–${endStr}.`,
      });
      await fetchDriverData();
      fetchMap().catch(() => {});
      navigate('/app/reservations');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Booking failed.';
      setErrorMsg(msg);
      pushToast({
        type: 'error',
        title: 'Reservation not completed',
        description: msg,
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-[#168BFF]">Reserve Slot</p>
          <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-[var(--sp-text)] mt-1">
            Book a campus parking bay
          </h1>
          <p className="text-sm text-[var(--sp-text-muted)] mt-1">
            Half-open intervals [start, end) prevent overlapping bookings while allowing back-to-back handoffs.
          </p>
        </div>
        <Link to="/app" className="text-xs font-semibold text-[#168BFF] hover:underline">
          Back to Parking Overview
        </Link>
      </div>

      {errorMsg && (
        <div
          role="alert"
          aria-live="assertive"
          className="rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-xs text-red-700 dark:text-red-300 flex items-start gap-2.5"
        >
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Left: Stepper Form + Smart Suggestions */}
        <form onSubmit={handleConfirm} className="xl:col-span-7 space-y-5">
          <Card className="space-y-4">
            <h2 className="text-sm font-bold text-[var(--sp-text)]">1. Vehicle & Time Window</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <FormField label="Vehicle profile" htmlFor="res-veh">
                <Select
                  id="res-veh"
                  value={vehicleId}
                  onChange={(e) => setVehicleId(e.target.value)}
                >
                  <option value="">Standard car (unlinked)</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.nickname} · {v.type.toUpperCase()}
                    </option>
                  ))}
                </Select>
              </FormField>

              <FormField label="Destination building" htmlFor="res-dest">
                <Select
                  id="res-dest"
                  value={destinationId}
                  onChange={(e) => setDestinationId(e.target.value)}
                >
                  {DESTINATION_BUILDINGS.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.label}
                    </option>
                  ))}
                </Select>
              </FormField>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <FormField label="Date" htmlFor="res-date" required>
                <Input
                  id="res-date"
                  type="date"
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                />
              </FormField>
              <FormField label="Start time" htmlFor="res-start" required>
                <Input
                  id="res-start"
                  type="time"
                  value={startStr}
                  onChange={(e) => setStartStr(e.target.value)}
                />
              </FormField>
              <FormField label="End time" htmlFor="res-end" required>
                <Input
                  id="res-end"
                  type="time"
                  value={endStr}
                  onChange={(e) => setEndStr(e.target.value)}
                />
              </FormField>
            </div>
          </Card>

          {/* 2. Deterministic Smart Suggestions */}
          <Card className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[var(--sp-text)] flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-[#168BFF]" />
                  <span>2. Smart Slot Suggestions (Deterministic)</span>
                </h2>
                <p className="text-xs text-[var(--sp-text-muted)]">
                  Ranked by vehicle match, favourites, distance, zone space, and schedule fit.
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={loadSuggestions}
                loading={suggestLoading}
              >
                Refresh
              </Button>
            </div>

            {suggestions.length === 0 ? (
              <div className="sp-surface-subtle rounded-lg p-4 text-xs space-y-2">
                <p className="font-semibold text-[var(--sp-text)]">
                  No compatible bays are free for {startStr}–{endStr}.
                </p>
                {altWindows.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {altWindows.map((w) => {
                      const s = formatCampusTime(w.start_at);
                      const e = formatCampusTime(w.end_at);
                      return (
                        <button
                          key={w.start_at}
                          type="button"
                          onClick={() => {
                            setStartStr(s);
                            setEndStr(e);
                          }}
                          className="px-2.5 py-1.5 rounded-md border border-[#168BFF]/40 bg-[#168BFF]/10 text-[#168BFF] font-mono font-semibold"
                        >
                          Try {s}–{e} ({w.free_count} free)
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {suggestions.map((cand, idx) => {
                  const chosen = selectedSlotId === cand.slot.id;
                  return (
                    <div
                      key={cand.slot.id}
                      className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 transition-colors ${
                        chosen
                          ? 'border-[#168BFF] bg-[#168BFF]/10'
                          : 'border-[var(--sp-border)] bg-[var(--sp-surface-elevated)]'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-bold text-sm text-[var(--sp-text)]">
                            #{idx + 1} · {cand.slot.label}
                          </span>
                          <span className="font-mono text-[11px] text-[#168BFF]">
                            Score {cand.score}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--sp-text-muted)] mt-0.5">
                          {cand.zone.code} · {cand.distance_meters}m walk
                        </p>
                        <p className="text-xs text-[var(--sp-text)] mt-1.5">
                          {cand.reasons.join(' · ')}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          variant={chosen ? 'primary' : 'secondary'}
                          className="flex-1"
                          onClick={() => {
                            setSelectedSlotId(cand.slot.id);
                            selectSlot(cand.slot.id);
                          }}
                        >
                          {chosen ? 'Selected' : 'Pick bay'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          aria-label={`Preview ${cand.slot.label} on map`}
                          onClick={() =>
                            flyToSlot(cand.slot.id, { x: -29, z: -3.5, label: 'Entry Gate' })
                          }
                        >
                          <MapPin className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* 3. All Compatible Bays + Review & Confirm */}
          <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[var(--sp-text)]">
                3. Or pick any compatible bay ({compatibleSlots.length})
              </h2>
              <Select
                aria-label="Filter zone"
                value={zoneFilter}
                onChange={(e) => setZoneFilter(e.target.value)}
                className="w-auto text-xs"
              >
                <option value="all">All zones</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>
                    {z.code}
                  </option>
                ))}
              </Select>
            </div>

            <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 gap-2 max-h-48 overflow-y-auto pr-1">
              {compatibleSlots.map((m) => {
                const chosen = selectedSlotId === m.slot.id;
                const free = m.state === 'available';
                return (
                  <button
                    key={m.slot.id}
                    type="button"
                    onClick={() => {
                      setErrorMsg(null);
                      setSelectedSlotId(m.slot.id);
                      selectSlot(m.slot.id);
                    }}
                    className={`px-2 py-2 rounded-lg border text-xs font-mono font-semibold flex flex-col items-center transition-colors ${
                      chosen
                        ? 'border-[#168BFF] bg-[#168BFF] text-white'
                        : free
                          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:border-[#168BFF]'
                          : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    <span>{m.slot.label}</span>
                    <span className="text-[9px] uppercase opacity-75">{m.slot.type}</span>
                  </button>
                );
              })}
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="pt-4 border-t border-[var(--sp-border)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="text-xs space-y-0.5">
                <p className="font-bold text-[var(--sp-text)]">
                  {selectedSlotSnap
                    ? `Selected: Bay ${selectedSlotSnap.slot.label} (${selectedSlotSnap.zone.code})`
                    : 'No bay selected yet'}
                </p>
                <p className="text-[var(--sp-text-muted)] font-mono">
                  {dateStr} · {startStr} – {endStr}
                </p>
              </div>
              <Button type="submit" loading={submitting} disabled={!selectedSlotId}>
                <CheckCircle2 className="h-4 w-4" />
                <span>Confirm reservation</span>
              </Button>
            </div>
          </Card>
        </form>

        {/* Right: Mini 3D Preview Map */}
        <div className="xl:col-span-5 space-y-3">
          <Card className="p-3 space-y-3">
            <div className="flex items-center justify-between px-1">
              <div>
                <h2 className="text-sm font-bold text-[var(--sp-text)]">3D Slot Preview</h2>
                <p className="text-xs text-[var(--sp-text-muted)]">
                  Click a bay in 3D to select it for your booking.
                </p>
              </div>
              {selectedSlotSnap && <StatusBadge status={selectedSlotSnap.state} />}
            </div>
            <ParkingSceneCanvas
              mode="driver"
              className="h-[420px] xl:h-[540px] w-full"
              onSlotClick={(sid) => setSelectedSlotId(sid)}
            />
          </Card>
        </div>
      </div>
    </div>
  );
};
