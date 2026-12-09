import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Download,
  LogIn,
  LogOut,
  MapPin,
  Search,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import {
  AuditEntry,
  Profile,
  QualityTier,
  Reservation,
  Slot,
  ThemePreference,
  Vehicle,
  Visit,
  Zone,
  formatCampusDate,
  formatCampusDateTime,
  formatCampusTime,
  formatDurationMinutes,
  toCampusDateInput,
} from '../../shared/parking';
import { OpsArrivalItem, OpsBoardResponse, OpsInsideItem } from './OpsLiveBoardPage';
import {
  Avatar,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FormField,
  Input,
  PasswordInput,
  Select,
  StatCard,
  StatusBadge,
  Toggle,
} from '../../components/ui/Primitives';

export const OpsArrivalsPage: React.FC = () => {
  const [board, setBoard] = useState<OpsBoardResponse | null>(null);
  const [zoneFilter, setZoneFilter] = useState('all');
  const zones = useSmartParkStore((s) => s.zones);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const load = () => apiFetch<OpsBoardResponse>('/api/ops/board').then(setBoard);
  useEffect(() => {
    load().catch(() => {});
  }, []);

  const filtered = (board?.arrivalsQueue ?? []).filter(
    (a) => zoneFilter === 'all' || a.zone.id === zoneFilter,
  );

  const handleEntry = async (item: OpsArrivalItem) => {
    try {
      await apiFetch('/api/ops/entry', {
        method: 'POST',
        body: JSON.stringify({ reservation_id: item.reservation.id }),
      });
      pushToast({ type: 'success', title: `Entry recorded for ${item.slot.label}` });
      await load();
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Entry rejected',
        description: err instanceof Error ? err.message : 'Unable to record entry.',
      });
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">Arrivals</h1>
          <p className="text-xs text-[var(--sp-text-muted)]">
            Expected arrivals within the manual entry window.
          </p>
        </div>
        <Select
          aria-label="Filter by zone"
          value={zoneFilter}
          onChange={(e) => setZoneFilter(e.target.value)}
          className="w-auto text-xs"
        >
          <option value="all">All zones</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>{z.code}</option>
          ))}
        </Select>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<LogIn className="h-5 w-5" />}
          title="No arrivals queued"
          description="Upcoming bookings starting soon appear here for manual check-in."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {filtered.map((item) => (
            <Card key={item.reservation.id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-sm">
                  {item.slot.label} · {item.zone.code}
                </span>
                <StatusBadge status={item.reservation.derived_status} />
              </div>
              <p className="font-semibold text-[var(--sp-text)]">{item.driver_name}</p>
              <p className="font-mono text-[var(--sp-text-muted)]">
                {item.reservation.id} · {formatCampusTime(item.reservation.start_at)}–
                {formatCampusTime(item.reservation.end_at)}
              </p>
              <Button
                size="sm"
                variant="teal"
                disabled={!item.can_record_entry}
                onClick={() => handleEntry(item)}
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Record Entry</span>
              </Button>
              {!item.can_record_entry && item.entry_block_reason && (
                <p className="text-[11px] text-[var(--sp-text-muted)]">{item.entry_block_reason}</p>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );
};

export const OpsInsideNowPage: React.FC = () => {
  const [board, setBoard] = useState<OpsBoardResponse | null>(null);
  const [exitTarget, setExitTarget] = useState<OpsInsideItem | null>(null);
  const [busy, setBusy] = useState(false);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const load = () => apiFetch<OpsBoardResponse>('/api/ops/board').then(setBoard);
  useEffect(() => {
    load().catch(() => {});
  }, []);

  const confirmExit = async () => {
    if (!exitTarget) return;
    setBusy(true);
    try {
      await apiFetch('/api/ops/exit', {
        method: 'POST',
        body: JSON.stringify({ reservation_id: exitTarget.reservation.id }),
      });
      pushToast({ type: 'success', title: `Exit recorded from ${exitTarget.slot.label}` });
      setExitTarget(null);
      await load();
    } catch (err) {
      pushToast({ type: 'error', title: 'Exit failed', description: String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">Inside Now</h1>
        <p className="text-xs text-[var(--sp-text-muted)]">
          Vehicles manually checked in and not yet exited.
        </p>
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] text-[var(--sp-text-muted)]">
              <tr>
                <th className="px-4 py-2.5">Bay</th>
                <th className="px-4 py-2.5">Driver</th>
                <th className="px-4 py-2.5">Plate</th>
                <th className="px-4 py-2.5">Entered</th>
                <th className="px-4 py-2.5">Duration</th>
                <th className="px-4 py-2.5">Planned End</th>
                <th className="px-4 py-2.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sp-border)]">
              {(board?.insideNow ?? []).map((item) => (
                <tr key={item.visit.id}>
                  <td className="px-4 py-2.5 font-mono font-bold">{item.slot.label}</td>
                  <td className="px-4 py-2.5">{item.driver_name}</td>
                  <td className="px-4 py-2.5 font-mono">{item.visit.plate_number || '—'}</td>
                  <td className="px-4 py-2.5 font-mono">{formatCampusTime(item.visit.entered_at)}</td>
                  <td className="px-4 py-2.5 font-mono">{formatDurationMinutes(item.duration_minutes)}</td>
                  <td className="px-4 py-2.5 font-mono">
                    {formatCampusTime(item.reservation.end_at)}{' '}
                    {item.is_overstay && (
                      <span className="text-red-500 font-bold">(+{item.overstay_minutes}m)</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button size="sm" variant="danger" onClick={() => setExitTarget(item)}>
                      <LogOut className="h-3.5 w-3.5" />
                      <span>Record Exit</span>
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <ConfirmDialog
        open={Boolean(exitTarget)}
        onClose={() => setExitTarget(null)}
        onConfirm={confirmExit}
        title={`Confirm exit from ${exitTarget?.slot.label ?? ''}?`}
        message="Marks the visit closed and releases the parking bay."
        confirmLabel="Confirm Exit"
        danger
        loading={busy}
      />
    </div>
  );
};

interface FindResult {
  reservation: Reservation & { derived_status: Reservation['status'] };
  slot: Slot;
  zone: Zone;
  driver_name: string;
  campus_id: string;
  vehicle: Vehicle | null;
  visit: Visit | null;
  can_record_entry: boolean;
  entry_block_reason: string | null;
  can_record_exit: boolean;
}

export const OpsFindVehiclePage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [q, setQ] = useState(searchParams.get('q') ?? '');
  const [results, setResults] = useState<FindResult[]>([]);
  const [loading, setLoading] = useState(false);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const pushToast = useSmartParkStore((s) => s.pushToast);
  const navigate = useNavigate();

  const runSearch = async (query: string) => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ results: FindResult[] }>(
        `/api/ops/find?q=${encodeURIComponent(query.trim())}`,
      );
      setResults(res.results);
    } catch {
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (q) runSearch(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSearchParams(q.trim() ? { q: q.trim() } : {});
    runSearch(q);
  };

  const quickEntry = async (rId: string) => {
    try {
      await apiFetch('/api/ops/entry', {
        method: 'POST',
        body: JSON.stringify({ reservation_id: rId }),
      });
      pushToast({ type: 'success', title: 'Entry recorded' });
      runSearch(q);
    } catch (err) {
      pushToast({ type: 'error', title: 'Entry failed', description: String(err) });
    }
  };

  const quickExit = async (rId: string) => {
    try {
      await apiFetch('/api/ops/exit', {
        method: 'POST',
        body: JSON.stringify({ reservation_id: rId }),
      });
      pushToast({ type: 'success', title: 'Exit recorded' });
      runSearch(q);
    } catch (err) {
      pushToast({ type: 'error', title: 'Exit failed', description: String(err) });
    }
  };

  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">Find Vehicle</h1>
        <p className="text-xs text-[var(--sp-text-muted)]">
          Search across plate numbers, reservation IDs, bay labels, and driver names or campus IDs.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="flex gap-2">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="e.g. DL-01-EV-4821, RES-1041, A02, Aarav"
        />
        <Button type="submit" variant="teal" loading={loading}>
          <Search className="h-4 w-4" />
          <span>Search</span>
        </Button>
      </form>

      {results.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" />}
          title={q ? 'No matching vehicles or reservations' : 'Search campus records'}
          description="Try a plate fragment like DL-01, bay label A02, or reservation ID RES-1041."
        />
      ) : (
        <div className="space-y-3">
          {results.map((item) => (
            <Card key={item.reservation.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-sm text-[var(--sp-text)]">
                    Bay {item.slot.label} · {item.zone.code}
                  </span>
                  <StatusBadge status={item.reservation.derived_status} />
                </div>
                <p className="text-[var(--sp-text)] font-medium">
                  {item.driver_name} ({item.campus_id || 'No campus ID'}) ·{' '}
                  <span className="font-mono">
                    {item.visit?.plate_number ?? item.vehicle?.plate_number ?? 'No plate'}
                  </span>
                </p>
                <p className="font-mono text-[var(--sp-text-muted)]">
                  {item.reservation.id} · {formatCampusDate(item.reservation.start_at)} ·{' '}
                  {formatCampusTime(item.reservation.start_at)}–{formatCampusTime(item.reservation.end_at)}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    navigate('/ops');
                    setTimeout(() => flyToSlot(item.slot.id, { x: -26, z: 0, label: 'Booth' }), 100);
                  }}
                >
                  <MapPin className="h-3.5 w-3.5" />
                  <span>Locate on map</span>
                </Button>
                {item.can_record_entry && (
                  <Button size="sm" variant="teal" onClick={() => quickEntry(item.reservation.id)}>
                    Record Entry
                  </Button>
                )}
                {item.can_record_exit && (
                  <Button size="sm" variant="danger" onClick={() => quickExit(item.reservation.id)}>
                    Record Exit
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
};

interface OpsHistoryRecord {
  reservation_id: string;
  slot_label: string;
  zone_id: string;
  zone_code: string;
  driver_name: string;
  plate_number: string;
  start_at: string;
  end_at: string;
  entered_at: string | null;
  exited_at: string | null;
  status: Reservation['status'];
  planned_minutes: number;
  actual_minutes: number;
  overstay: boolean;
}

export const OpsVisitHistoryPage: React.FC = () => {
  const [records, setRecords] = useState<OpsHistoryRecord[]>([]);
  const [search, setSearch] = useState('');
  const [zone, setZone] = useState('all');
  const [status, setStatus] = useState('all');
  const [overstayOnly, setOverstayOnly] = useState(false);
  const zones = useSmartParkStore((s) => s.zones);

  useEffect(() => {
    apiFetch<{ records: OpsHistoryRecord[] }>('/api/ops/history')
      .then((d) => setRecords(d.records))
      .catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return records.filter((r) => {
      if (zone !== 'all' && r.zone_id !== zone) return false;
      if (status !== 'all' && r.status !== status) return false;
      if (overstayOnly && !r.overstay) return false;
      if (
        q &&
        !r.reservation_id.toLowerCase().includes(q) &&
        !r.slot_label.toLowerCase().includes(q) &&
        !r.plate_number.toLowerCase().includes(q) &&
        !r.driver_name.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [records, search, zone, status, overstayOnly]);

  const exportCsv = () => {
    const head = 'Reservation,Bay,Zone,Driver,Plate,Status,PlannedMin,ActualMin,Overstay\n';
    const body = filtered
      .map((r) =>
        [
          r.reservation_id,
          r.slot_label,
          r.zone_code,
          `"${r.driver_name}"`,
          r.plate_number,
          r.status,
          r.planned_minutes,
          r.actual_minutes,
          r.overstay ? 'YES' : 'NO',
        ].join(','),
      )
      .join('\n');
    const blob = new Blob([head + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smartpark-ops-history-${toCampusDateInput()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">Visit History</h1>
          <p className="text-xs text-[var(--sp-text-muted)]">
            Read-only operational ledger comparing planned intervals vs actual recorded stays.
          </p>
        </div>
        <Button size="sm" variant="secondary" onClick={exportCsv}>
          <Download className="h-3.5 w-3.5" />
          <span>Export CSV</span>
        </Button>
      </div>

      <Card className="p-3.5 flex flex-wrap items-center gap-2.5">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search plate, bay, driver, ID..."
          className="max-w-xs text-xs"
        />
        <Select value={zone} onChange={(e) => setZone(e.target.value)} className="w-auto text-xs">
          <option value="all">All zones</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>{z.code}</option>
          ))}
        </Select>
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-auto text-xs">
          <option value="all">All statuses</option>
          <option value="completed">Completed</option>
          <option value="active">Active</option>
          <option value="upcoming">Upcoming</option>
          <option value="no_show">No-show</option>
          <option value="cancelled">Cancelled</option>
        </Select>
        <label className="inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer ml-1">
          <input
            type="checkbox"
            checked={overstayOnly}
            onChange={(e) => setOverstayOnly(e.target.checked)}
            className="accent-[#0D9488]"
          />
          <span>Overstays only</span>
        </label>
      </Card>

      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] text-[var(--sp-text-muted)]">
              <tr>
                <th className="px-4 py-2.5">Booking</th>
                <th className="px-4 py-2.5">Bay</th>
                <th className="px-4 py-2.5">Driver / Plate</th>
                <th className="px-4 py-2.5">Planned</th>
                <th className="px-4 py-2.5">Actual</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sp-border)]">
              {filtered.map((r) => (
                <tr key={r.reservation_id}>
                  <td className="px-4 py-2.5 font-mono font-bold">{r.reservation_id}</td>
                  <td className="px-4 py-2.5 font-mono">{r.slot_label} ({r.zone_code})</td>
                  <td className="px-4 py-2.5">
                    {r.driver_name} · <span className="font-mono">{r.plate_number || '—'}</span>
                  </td>
                  <td className="px-4 py-2.5 font-mono">{formatDurationMinutes(r.planned_minutes)}</td>
                  <td className="px-4 py-2.5 font-mono">
                    {r.actual_minutes > 0 ? formatDurationMinutes(r.actual_minutes) : '—'}
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <StatusBadge status={r.status} />
                      {r.overstay && <StatusBadge status="overstay" />}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};

interface OpsReservationRow extends Reservation {
  derived_status: Reservation['status'];
  slot: Slot | null;
  zone: Zone | null;
  driver_name: string;
  campus_id: string;
  vehicle: Vehicle | null;
  visit: Visit | null;
  can_record_entry: boolean;
  entry_block_reason: string | null;
}

export const OpsReservationsPage: React.FC = () => {
  const [items, setItems] = useState<OpsReservationRow[]>([]);

  useEffect(() => {
    apiFetch<{ reservations: OpsReservationRow[] }>('/api/ops/reservations')
      .then((d) => setItems(d.reservations))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">All Reservations</h1>
        <p className="text-xs text-[var(--sp-text-muted)]">
          Read-only schedule across all drivers and bays.
        </p>
      </div>
      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] text-[var(--sp-text-muted)]">
              <tr>
                <th className="px-4 py-2.5">ID</th>
                <th className="px-4 py-2.5">Bay</th>
                <th className="px-4 py-2.5">Driver</th>
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Time</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sp-border)]">
              {items.map((it) => (
                <tr key={it.id}>
                  <td className="px-4 py-2.5 font-mono font-bold">{it.id}</td>
                  <td className="px-4 py-2.5 font-mono">
                    {it.slot?.label ?? it.slot_id}
                    {it.zone ? ` (${it.zone.code})` : ''}
                  </td>
                  <td className="px-4 py-2.5">{it.driver_name}</td>
                  <td className="px-4 py-2.5 font-mono">{formatCampusDate(it.start_at)}</td>
                  <td className="px-4 py-2.5 font-mono">
                    {formatCampusTime(it.start_at)}–{formatCampusTime(it.end_at)}
                  </td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={it.derived_status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};

export const OpsZonesPage: React.FC = () => {
  const zones = useSmartParkStore((s) => s.zones);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const fetchMap = useSmartParkStore((s) => s.fetchMap);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  useEffect(() => {
    fetchMap().catch(() => {});
  }, [fetchMap]);

  const toggleManualOccupied = async (slot: Slot) => {
    try {
      await apiFetch(`/api/ops/slots/${slot.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ manual_occupied: !slot.manual_occupied }),
      });
      await fetchMap();
      pushToast({
        type: 'info',
        title: `Bay ${slot.label} ${!slot.manual_occupied ? 'marked occupied' : 'cleared'}`,
      });
    } catch (err) {
      pushToast({ type: 'error', title: 'Update failed', description: String(err) });
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">Zones & Slots</h1>
        <p className="text-xs text-[var(--sp-text-muted)]">
          Live bay inventory and manual occupancy override per bay.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
        {zones.map((z) => {
          const zSlots = mapSlots.filter((m) => m.zone.id === z.id);
          const free = zSlots.filter((m) => m.state === 'available').length;
          return (
            <Card key={z.id} className="p-4">
              <p className="text-xs font-semibold text-[#0D9488] dark:text-[#16C7B7]">{z.code}</p>
              <p className="text-sm font-bold text-[var(--sp-text)] mt-0.5">{z.label}</p>
              <p className="text-xs font-mono text-[var(--sp-text-muted)] mt-2">
                {free} free / {zSlots.length} total
              </p>
            </Card>
          );
        })}
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] text-[var(--sp-text-muted)]">
              <tr>
                <th className="px-4 py-2.5">Bay</th>
                <th className="px-4 py-2.5">Zone</th>
                <th className="px-4 py-2.5">Type</th>
                <th className="px-4 py-2.5">Current State</th>
                <th className="px-4 py-2.5 text-right">Manual Override</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--sp-border)]">
              {mapSlots.map((m) => (
                <tr key={m.slot.id}>
                  <td className="px-4 py-2 font-mono font-bold">{m.slot.label}</td>
                  <td className="px-4 py-2">{m.zone.code}</td>
                  <td className="px-4 py-2 font-mono uppercase">{m.slot.type}</td>
                  <td className="px-4 py-2"><StatusBadge status={m.state} /></td>
                  <td className="px-4 py-2 text-right">
                    <Button
                      size="sm"
                      variant={m.slot.manual_occupied ? 'danger' : 'secondary'}
                      onClick={() => toggleManualOccupied(m.slot)}
                    >
                      {m.slot.manual_occupied ? 'Clear Manual Lock' : 'Mark Manual Occupied'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
};

export const OpsShiftSummaryPage: React.FC = () => {
  const [shift, setShift] = useState<{
    attendant_name: string;
    staff_id: string;
    assigned_lot: string;
    shift_started_at: string;
    entries_recorded: number;
    exits_recorded: number;
    active_overstays: number;
    no_shows: number;
    recent_actions: AuditEntry[];
  } | null>(null);

  useEffect(() => {
    apiFetch<{ shift: typeof shift }>('/api/ops/shift')
      .then((d) => setShift(d.shift))
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-4 max-w-4xl">
      <div>
        <h1 className="text-xl font-extrabold font-display text-[var(--sp-text)]">Shift Summary</h1>
        <p className="text-xs text-[var(--sp-text-muted)]">
          Counts computed directly from attendant-recorded audit entries.
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label="Entries Recorded" value={shift?.entries_recorded ?? 0} accentClass="text-[#0D9488]" />
        <StatCard label="Exits Recorded" value={shift?.exits_recorded ?? 0} />
        <StatCard label="Active Overstays" value={shift?.active_overstays ?? 0} accentClass="text-red-500" />
        <StatCard label="No-shows (12h)" value={shift?.no_shows ?? 0} />
      </div>

      <Card className="space-y-2.5">
        <h2 className="text-sm font-bold text-[var(--sp-text)]">Recent Attendant Actions</h2>
        {(shift?.recent_actions ?? []).length === 0 ? (
          <p className="text-xs text-[var(--sp-text-muted)]">No actions logged in this window.</p>
        ) : (
          shift!.recent_actions.map((a) => (
            <div key={a.id} className="flex items-center justify-between text-xs py-1.5 border-b border-[var(--sp-border)] last:border-0">
              <span>{a.action.replace(/_/g, ' ')} · {a.reservation_id}</span>
              <span className="font-mono text-[var(--sp-text-muted)]">{formatCampusDateTime(a.created_at)}</span>
            </div>
          ))
        )}
      </Card>
    </div>
  );
};

export const OpsProfilePage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const setUser = useSmartParkStore((s) => s.setUser);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const [displayName, setDisplayName] = useState(user?.display_name ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [auditList, setAuditList] = useState<AuditEntry[]>([]);

  useEffect(() => {
    apiFetch<{ audit: AuditEntry[] }>('/api/audit/mine')
      .then((d) => setAuditList(d.audit))
      .catch(() => {});
  }, []);

  if (!user) return null;

  const saveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{ user: Profile }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ display_name: displayName, phone }),
      });
      setUser(res.user);
      pushToast({ type: 'success', title: 'Attendant profile saved' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Save failed', description: String(err) });
    }
  };

  const changePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword: curPass, newPassword: newPass }),
      });
      setCurPass('');
      setNewPass('');
      pushToast({ type: 'success', title: 'Password updated' });
    } catch (err) {
      pushToast({ type: 'error', title: 'Failed', description: String(err) });
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <Card className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Avatar name={user.display_name} colour={user.avatar_colour} size="lg" />
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-extrabold font-display">{user.display_name}</h1>
              <span className="text-xs font-semibold text-[#0D9488] dark:text-[#16C7B7]">
                Attendant · {user.staff_id}
              </span>
            </div>
            <p className="text-xs text-[var(--sp-text-muted)]">
              Assigned Lot: {user.assigned_lot} · {user.email}
            </p>
          </div>
        </div>
        <p className="text-[11px] text-[var(--sp-text-muted)]">
          Staff ID & role are administrator-managed (read-only).
        </p>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Card>
          <h2 className="text-sm font-bold mb-3">Personal Details</h2>
          <form onSubmit={saveProfile} className="space-y-3">
            <FormField label="Full name" htmlFor="ops-name">
              <Input id="ops-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            </FormField>
            <FormField label="Phone" htmlFor="ops-phone">
              <Input id="ops-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </FormField>
            <FormField label="Staff ID (read-only)" htmlFor="ops-sid">
              <Input id="ops-sid" value={user.staff_id} disabled />
            </FormField>
            <Button type="submit" variant="teal">Save details</Button>
          </form>
        </Card>

        <Card>
          <h2 className="text-sm font-bold mb-3">Security</h2>
          <form onSubmit={changePassword} className="space-y-3">
            <FormField label="Current password" htmlFor="ops-curp">
              <PasswordInput id="ops-curp" value={curPass} onChange={(e) => setCurPass(e.target.value)} />
            </FormField>
            <FormField label="New password" htmlFor="ops-newp">
              <PasswordInput id="ops-newp" value={newPass} onChange={(e) => setNewPass(e.target.value)} />
            </FormField>
            <Button type="submit" variant="secondary">Change password</Button>
          </form>
        </Card>
      </div>

      <Card className="space-y-2">
        <h2 className="text-sm font-bold">Own Audit Log</h2>
        <div className="max-h-48 overflow-y-auto space-y-1.5 text-xs">
          {auditList.slice(0, 10).map((a) => (
            <div key={a.id} className="flex justify-between py-1 border-b border-[var(--sp-border)] last:border-0">
              <span>{a.action.replace(/_/g, ' ')} · {a.reservation_id}</span>
              <span className="font-mono text-[var(--sp-text-muted)]">{formatCampusDateTime(a.created_at)}</span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
};

export const OpsSettingsPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const setUser = useSmartParkStore((s) => s.setUser);
  const setThemeMode = useSmartParkStore((s) => s.setThemeMode);
  const setQualityTier = useSmartParkStore((s) => s.setQualityTier);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  if (!user) return null;

  const updatePref = async (patch: Partial<Profile['preferences']>) => {
    const res = await apiFetch<{ user: Profile }>('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({ preferences: patch }),
    });
    setUser(res.user);
    if (patch.theme) setThemeMode(patch.theme);
    if (patch.quality) setQualityTier(patch.quality);
    pushToast({ type: 'success', title: 'Console settings saved' });
  };

  return (
    <div className="max-w-2xl space-y-5">
      <div>
        <h1 className="text-xl font-extrabold font-display">Console Settings</h1>
        <p className="text-xs text-[var(--sp-text-muted)]">
          Operational defaults persist per attendant profile.
        </p>
      </div>

      <Card className="space-y-4">
        <FormField label="Default Live Board View" htmlFor="ops-view">
          <Select
            id="ops-view"
            value={user.preferences.default_ops_view}
            onChange={(e) =>
              updatePref({ default_ops_view: e.target.value as 'map' | 'split' | 'table' })
            }
          >
            <option value="split">Split (Queues + 3D Map)</option>
            <option value="map">Map Focus</option>
            <option value="table">Table View</option>
          </Select>
        </FormField>

        <FormField label="Theme" htmlFor="ops-theme">
          <Select
            id="ops-theme"
            value={user.preferences.theme}
            onChange={(e) => updatePref({ theme: e.target.value as ThemePreference })}
          >
            <option value="system">System</option>
            <option value="dark">Dark</option>
            <option value="light">Light</option>
          </Select>
        </FormField>

        <FormField label="3D Quality Tier" htmlFor="ops-qual">
          <Select
            id="ops-qual"
            value={user.preferences.quality}
            onChange={(e) => updatePref({ quality: e.target.value as QualityTier })}
          >
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </Select>
        </FormField>

        <Toggle
          checked={user.preferences.ripple_cursor}
          onChange={(v) => updatePref({ ripple_cursor: v })}
          label="Water-ripple cursor (off by default)"
          description="Optional desktop cursor effect in the Attendant Console."
        />
        <Toggle
          checked={user.preferences.compact_density}
          onChange={(v) => updatePref({ compact_density: v })}
          label="Compact table density"
          description="Keeps operational tables tighter."
        />
      </Card>
    </div>
  );
};
