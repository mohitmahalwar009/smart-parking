import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  LogIn,
  LogOut,
  MapPin,
  Search,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import {
  Reservation,
  Slot,
  Vehicle,
  Visit,
  Zone,
  formatCampusTime,
  formatDurationMinutes,
} from '../../shared/parking';
import { ParkingSceneCanvas } from '../../three/ParkingSceneCanvas';
import {
  Button,
  Card,
  ConfirmDialog,
  Input,
  Modal,
  StatCard,
  StatusBadge,
  Tabs,
} from '../../components/ui/Primitives';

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

export interface OpsBoardResponse {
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
  recentActivity: Array<{
    id: string;
    reservation_id: string;
    action: string;
    created_at: string;
    slot_label: string | null;
  }>;
}

export const OpsLiveBoardPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const selectedSlotId = useSmartParkStore((s) => s.selectedSlotId);
  const fetchMap = useSmartParkStore((s) => s.fetchMap);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const triggerDrivingAnimation = useSmartParkStore((s) => s.triggerDrivingAnimation);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const [board, setBoard] = useState<OpsBoardResponse | null>(null);
  const [viewMode, setViewMode] = useState<'map' | 'split' | 'table'>(
    user?.preferences.default_ops_view ?? 'split',
  );
  const [mobileTab, setMobileTab] = useState<'arrivals' | 'inside' | 'map' | 'search'>('arrivals');
  const [inlineSearch, setInlineSearch] = useState('');

  // Entry modal & Exit confirm
  const [entryTarget, setEntryTarget] = useState<OpsArrivalItem | null>(null);
  const [entryPlate, setEntryPlate] = useState('');
  const [exitTarget, setExitTarget] = useState<OpsInsideItem | null>(null);
  const [busy, setBusy] = useState(false);

  const navigate = useNavigate();

  const loadAll = async () => {
    const [b] = await Promise.all([
      apiFetch<OpsBoardResponse>('/api/ops/board'),
      fetchMap(),
    ]);
    setBoard(b);
  };

  useEffect(() => {
    loadAll().catch(() => {});
    const timer = window.setInterval(() => {
      loadAll().catch(() => {});
    }, 15_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedSnapshot = useMemo(
    () => mapSlots.find((m) => m.slot.id === selectedSlotId) ?? null,
    [mapSlots, selectedSlotId],
  );

  const openEntryModal = (item: OpsArrivalItem) => {
    setEntryTarget(item);
    setEntryPlate(item.vehicle?.plate_number ?? '');
  };

  const confirmRecordEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!entryTarget) return;
    setBusy(true);
    try {
      await apiFetch('/api/ops/entry', {
        method: 'POST',
        body: JSON.stringify({
          reservation_id: entryTarget.reservation.id,
          plate_number: entryPlate.trim(),
        }),
      });
      triggerDrivingAnimation({
        type: 'entry',
        slotId: entryTarget.slot.id,
        colour: entryTarget.vehicle?.colour ?? '#168BFF',
        vehicleType: entryTarget.vehicle?.type ?? (entryTarget.slot.type === 'bike' ? 'motorbike' : 'sedan'),
      });
      pushToast({
        type: 'success',
        title: `Entry recorded for ${entryTarget.slot.label}`,
        description: `${entryTarget.driver_name} checked in.`,
      });
      setEntryTarget(null);
      await loadAll();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Entry rejected',
        description: err instanceof Error ? err.message : 'Unable to record entry.',
      });
    } finally {
      setBusy(false);
    }
  };

  const confirmRecordExit = async () => {
    if (!exitTarget) return;
    setBusy(true);
    try {
      await apiFetch('/api/ops/exit', {
        method: 'POST',
        body: JSON.stringify({ reservation_id: exitTarget.reservation.id }),
      });
      triggerDrivingAnimation({
        type: 'exit',
        slotId: exitTarget.slot.id,
        colour: exitTarget.visit.vehicle_colour ?? exitTarget.vehicle?.colour ?? '#64748B',
        vehicleType:
          exitTarget.visit.vehicle_type ??
          exitTarget.vehicle?.type ??
          (exitTarget.slot.type === 'bike' ? 'motorbike' : 'sedan'),
      });
      pushToast({
        type: 'success',
        title: `Exit recorded from ${exitTarget.slot.label}`,
        description: 'Bay is now free and reservation marked completed.',
      });
      setExitTarget(null);
      await loadAll();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Exit failed',
        description: err instanceof Error ? err.message : 'Unable to record exit.',
      });
    } finally {
      setBusy(false);
    }
  };

  const arrivalsFiltered = useMemo(() => {
    if (!board) return [];
    const q = inlineSearch.trim().toLowerCase();
    if (!q) return board.arrivalsQueue;
    return board.arrivalsQueue.filter(
      (a) =>
        a.slot.label.toLowerCase().includes(q) ||
        a.reservation.id.toLowerCase().includes(q) ||
        a.driver_name.toLowerCase().includes(q) ||
        (a.vehicle?.plate_number ?? '').toLowerCase().includes(q),
    );
  }, [board, inlineSearch]);

  const insideFiltered = useMemo(() => {
    if (!board) return [];
    const q = inlineSearch.trim().toLowerCase();
    if (!q) return board.insideNow;
    return board.insideNow.filter(
      (i) =>
        i.slot.label.toLowerCase().includes(q) ||
        i.reservation.id.toLowerCase().includes(q) ||
        i.driver_name.toLowerCase().includes(q) ||
        (i.visit.plate_number ?? '').toLowerCase().includes(q),
    );
  }, [board, inlineSearch]);

  return (
    <div className="space-y-4">
      {/* Header + View Mode Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">
            Live Operations Board
          </h1>
          <p className="text-xs text-[var(--sp-text-muted)]">
            Manual arrival verification, active occupancy, and overstay monitoring.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative w-48 sm:w-56">
            <Search className="h-3.5 w-3.5 text-[var(--sp-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
            <Input
              value={inlineSearch}
              onChange={(e) => setInlineSearch(e.target.value)}
              placeholder="Filter live queues..."
              className="pl-8 py-1.5 text-xs"
            />
          </div>
          <Tabs
            tabs={[
              { id: 'split', label: 'Split' },
              { id: 'map', label: 'Map' },
              { id: 'table', label: 'Table' },
            ]}
            activeId={viewMode}
            onChange={(id) => setViewMode(id as 'map' | 'split' | 'table')}
          />
        </div>
      </div>

      {/* 1. KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <StatCard
          label="Free Slots"
          value={board?.kpis.free_slots ?? '—'}
          subtext={`of ${board?.kpis.total_slots ?? 46}`}
          accentClass="text-emerald-600 dark:text-emerald-400"
        />
        <StatCard
          label="Arrivals (60m)"
          value={board?.kpis.expected_arrivals_60m ?? '—'}
          accentClass="text-amber-600 dark:text-amber-400"
        />
        <StatCard
          label="Inside Now"
          value={board?.kpis.inside_now ?? '—'}
          accentClass="text-[#0D9488] dark:text-[#16C7B7]"
        />
        <StatCard
          label="Overstays"
          value={board?.kpis.overstays ?? '—'}
          accentClass="text-red-600 dark:text-red-400"
        />
        <StatCard label="No-shows (24h)" value={board?.kpis.no_shows_today ?? '—'} />
        <StatCard label="Active Zones" value={board?.kpis.active_zones ?? 4} />
      </div>

      {/* Mobile Tab Switcher */}
      <div className="lg:hidden">
        <Tabs
          tabs={[
            { id: 'arrivals', label: 'Arrivals', count: arrivalsFiltered.length },
            { id: 'inside', label: 'Inside', count: insideFiltered.length },
            { id: 'map', label: '3D Map' },
            { id: 'search', label: 'Find' },
          ]}
          activeId={mobileTab}
          onChange={(id) => setMobileTab(id as typeof mobileTab)}
        />
      </div>

      {/* Main Board Workspace */}
      {viewMode === 'table' ? (
        <Card className="p-0 overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--sp-border)] flex items-center justify-between">
            <h2 className="text-sm font-bold text-[var(--sp-text)]">All Bays Status Table</h2>
            <span className="text-xs font-mono text-[var(--sp-text-muted)]">
              {mapSlots.length} bays
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] text-[var(--sp-text-muted)]">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Bay</th>
                  <th className="px-4 py-2.5 font-semibold">Zone</th>
                  <th className="px-4 py-2.5 font-semibold">Type</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Driver / Plate</th>
                  <th className="px-4 py-2.5 font-semibold">Window</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sp-border)]">
                {mapSlots.map((m) => (
                  <tr key={m.slot.id} className="hover:bg-[var(--sp-surface-elevated)]/60">
                    <td className="px-4 py-2.5 font-mono font-bold">{m.slot.label}</td>
                    <td className="px-4 py-2.5">{m.zone.code}</td>
                    <td className="px-4 py-2.5 uppercase font-mono">{m.slot.type}</td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={m.state} />
                        {m.is_overstay && <StatusBadge status="overstay" />}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      {m.reservation_summary
                        ? `${m.reservation_summary.driver_name ?? ''} ${
                            m.reservation_summary.plate_number
                              ? `(${m.reservation_summary.plate_number})`
                              : ''
                          }`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      {m.reservation_summary
                        ? `${formatCampusTime(m.reservation_summary.start_at)}–${formatCampusTime(
                            m.reservation_summary.end_at,
                          )}`
                        : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setViewMode('split');
                          flyToSlot(m.slot.id);
                        }}
                      >
                        Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left: Arrivals Queue */}
          <div
            className={`${
              viewMode === 'map'
                ? 'hidden'
                : mobileTab === 'arrivals'
                  ? 'block'
                  : 'hidden lg:block'
            } lg:col-span-3 space-y-3`}
          >
            <Card className="p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--sp-text)]">
                  Arrivals Queue ({arrivalsFiltered.length})
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/ops/arrivals')}
                  className="text-[11px] font-semibold text-[#0D9488] dark:text-[#16C7B7] hover:underline"
                >
                  All
                </button>
              </div>
              {arrivalsFiltered.length === 0 ? (
                <p className="text-xs text-[var(--sp-text-muted)] py-4 text-center">
                  No arrivals due in the next 90 minutes.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {arrivalsFiltered.map((item) => (
                    <div
                      key={item.reservation.id}
                      className="sp-surface-subtle rounded-lg p-3 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[var(--sp-text)]">
                          {item.slot.label} · {item.reservation.id}
                        </span>
                        <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400">
                          {item.minutes_to_start >= 0
                            ? `in ${item.minutes_to_start}m`
                            : `${Math.abs(item.minutes_to_start)}m ago`}
                        </span>
                      </div>
                      <p className="font-medium text-[var(--sp-text)] truncate">
                        {item.driver_name}
                        {item.vehicle?.plate_number ? ` · ${item.vehicle.plate_number}` : ''}
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="teal"
                          className="flex-1"
                          disabled={!item.can_record_entry}
                          title={item.entry_block_reason ?? 'Record vehicle entry'}
                          onClick={() => openEntryModal(item)}
                        >
                          <LogIn className="h-3.5 w-3.5" />
                          <span>Record Entry</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={`Locate ${item.slot.label}`}
                          onClick={() => flyToSlot(item.slot.id)}
                        >
                          <MapPin className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                      {!item.can_record_entry && item.entry_block_reason && (
                        <p className="text-[11px] text-[var(--sp-text-muted)]">
                          {item.entry_block_reason}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          {/* Centre: Operations 3D Map + Selected Bay Side Drawer */}
          <div
            className={`${
              viewMode === 'map'
                ? 'lg:col-span-12'
                : mobileTab === 'map'
                  ? 'block lg:col-span-6'
                  : 'hidden lg:block lg:col-span-6'
            } space-y-3`}
          >
            <ParkingSceneCanvas mode="operations" className="h-[460px] lg:h-[520px] w-full" />

            {selectedSnapshot && (
              <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-[var(--sp-text)]">
                      Bay {selectedSnapshot.slot.label}
                    </span>
                    <span className="text-[var(--sp-text-muted)]">
                      {selectedSnapshot.zone.code} · {selectedSnapshot.slot.type.toUpperCase()}
                    </span>
                    <StatusBadge status={selectedSnapshot.state} />
                    {selectedSnapshot.is_overstay && <StatusBadge status="overstay" />}
                  </div>
                  {selectedSnapshot.reservation_summary ? (
                    <p className="text-[var(--sp-text-muted)] font-mono">
                      {selectedSnapshot.reservation_summary.id} ·{' '}
                      {selectedSnapshot.reservation_summary.driver_name} ·{' '}
                      {selectedSnapshot.reservation_summary.plate_number || 'No plate'} ·{' '}
                      {formatCampusTime(selectedSnapshot.reservation_summary.start_at)}–
                      {formatCampusTime(selectedSnapshot.reservation_summary.end_at)}
                    </p>
                  ) : (
                    <p className="text-[var(--sp-text-muted)]">No active reservation on this bay.</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {selectedSnapshot.reservation_summary &&
                    !selectedSnapshot.reservation_summary.entered_at && (
                      <Button
                        size="sm"
                        variant="teal"
                        onClick={() => {
                          const match = board?.arrivalsQueue.find(
                            (a) => a.reservation.id === selectedSnapshot.reservation_summary?.id,
                          );
                          if (match) openEntryModal(match);
                        }}
                      >
                        Record Entry
                      </Button>
                    )}
                  {selectedSnapshot.reservation_summary?.entered_at &&
                    !selectedSnapshot.reservation_summary.exited_at && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => {
                          const match = board?.insideNow.find(
                            (i) => i.reservation.id === selectedSnapshot.reservation_summary?.id,
                          );
                          if (match) setExitTarget(match);
                        }}
                      >
                        Record Exit
                      </Button>
                    )}
                </div>
              </Card>
            )}
          </div>

          {/* Right: Inside Now + Recent Shift Feed */}
          <div
            className={`${
              viewMode === 'map'
                ? 'hidden'
                : mobileTab === 'inside'
                  ? 'block'
                  : 'hidden lg:block'
            } lg:col-span-3 space-y-3`}
          >
            <Card className="p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--sp-text)]">
                  Inside Now ({insideFiltered.length})
                </h2>
                <button
                  type="button"
                  onClick={() => navigate('/ops/inside')}
                  className="text-[11px] font-semibold text-[#0D9488] dark:text-[#16C7B7] hover:underline"
                >
                  All
                </button>
              </div>
              {insideFiltered.length === 0 ? (
                <p className="text-xs text-[var(--sp-text-muted)] py-4 text-center">
                  No vehicles currently recorded inside.
                </p>
              ) : (
                <div className="space-y-2.5 max-h-[280px] overflow-y-auto pr-1">
                  {insideFiltered.map((item) => (
                    <div
                      key={item.visit.id}
                      className={`rounded-lg border p-3 space-y-2 text-xs ${
                        item.is_overstay
                          ? 'border-red-500/45 bg-red-500/10'
                          : 'border-[var(--sp-border)] bg-[var(--sp-surface-elevated)]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[var(--sp-text)]">
                          {item.slot.label} · {item.visit.plate_number || 'No plate'}
                        </span>
                        {item.is_overstay && (
                          <StatusBadge
                            status="overstay"
                            labelOverride={`+${item.overstay_minutes}m`}
                          />
                        )}
                      </div>
                      <p className="text-[var(--sp-text-muted)]">
                        {item.driver_name} · In {formatDurationMinutes(item.duration_minutes)} · Plan end{' '}
                        <span className="font-mono">{formatCampusTime(item.reservation.end_at)}</span>
                      </p>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="danger"
                          className="flex-1"
                          onClick={() => setExitTarget(item)}
                        >
                          <LogOut className="h-3.5 w-3.5" />
                          <span>Record Exit</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          aria-label={`Locate ${item.slot.label}`}
                          onClick={() => flyToSlot(item.slot.id)}
                        >
                          <MapPin className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-3.5 space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[var(--sp-text)]">
                Shift Activity Feed
              </h2>
              <div className="space-y-1.5 max-h-44 overflow-y-auto text-xs">
                {(board?.recentActivity ?? []).slice(0, 6).map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-2 py-1 border-b border-[var(--sp-border)] last:border-0">
                    <span className="truncate text-[var(--sp-text)]">
                      {a.action.replace(/_/g, ' ')} {a.slot_label ? `(${a.slot_label})` : ''}
                    </span>
                    <span className="font-mono text-[11px] text-[var(--sp-text-muted)] shrink-0">
                      {formatCampusTime(a.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          {/* Mobile Quick Find Tab */}
          {mobileTab === 'search' && (
            <div className="lg:hidden">
              <Card className="p-4 space-y-3">
                <p className="text-xs font-semibold text-[var(--sp-text)]">
                  Open full Find Vehicle search
                </p>
                <Button variant="teal" onClick={() => navigate('/ops/find')}>
                  Go to Find Vehicle
                </Button>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Manual Entry Dialog */}
      <Modal
        open={Boolean(entryTarget)}
        onClose={() => setEntryTarget(null)}
        title={`Record entry · Bay ${entryTarget?.slot.label ?? ''}`}
        description="Confirm driver vehicle arrival. Timestamp is saved manually."
        maxWidthClass="max-w-md"
      >
        {entryTarget && (
          <form onSubmit={confirmRecordEntry} className="space-y-4">
            <div className="sp-surface-subtle rounded-lg p-3 text-xs space-y-1">
              <p className="font-bold text-[var(--sp-text)]">
                {entryTarget.driver_name} · {entryTarget.reservation.id}
              </p>
              <p className="text-[var(--sp-text-muted)] font-mono">
                {entryTarget.zone.code} · {formatCampusTime(entryTarget.reservation.start_at)}–
                {formatCampusTime(entryTarget.reservation.end_at)}
              </p>
            </div>
            <div>
              <label htmlFor="ops-entry-plate" className="block text-xs font-semibold mb-1">
                Confirm / enter plate number (optional)
              </label>
              <Input
                id="ops-entry-plate"
                value={entryPlate}
                onChange={(e) => setEntryPlate(e.target.value)}
                placeholder="DL-01-EV-4821"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" onClick={() => setEntryTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" variant="teal" loading={busy}>
                <CheckCircle2 className="h-4 w-4" />
                <span>Confirm Entry</span>
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Manual Exit Confirm Dialog */}
      <ConfirmDialog
        open={Boolean(exitTarget)}
        onClose={() => setExitTarget(null)}
        onConfirm={confirmRecordExit}
        title={`Record exit for Bay ${exitTarget?.slot.label ?? ''}?`}
        message={`Closes the active visit for ${exitTarget?.driver_name ?? 'driver'} (${
          exitTarget?.visit.plate_number || 'no plate'
        }), marks the reservation completed, and frees the bay.`}
        confirmLabel="Confirm Exit"
        danger
        loading={busy}
      />
    </div>
  );
};
