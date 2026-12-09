import React, { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  MapPin,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import { useSmartParkStore, EnrichedReservation } from '../../store/useSmartParkStore';
import { apiFetch } from '../../lib/api';
import {
  campusDateTimeToUtcIso,
  formatCampusDate,
  formatCampusDateTime,
  formatCampusTime,
  formatDurationMinutes,
  isBlockingStatus,
  toCampusDateInput,
} from '../../shared/parking';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FormField,
  Input,
  Modal,
  Select,
  StatCard,
  StatusBadge,
  Tabs,
} from '../../components/ui/Primitives';

export const DriverReservationsPage: React.FC = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = searchParams.get('tab') === 'history' ? 'history' : 'current';
  const [activeTab, setActiveTab] = useState<'current' | 'history'>(initialTab);

  useEffect(() => {
    setActiveTab(searchParams.get('tab') === 'history' ? 'history' : 'current');
  }, [searchParams]);

  const reservations = useSmartParkStore((s) => s.reservations);
  const zones = useSmartParkStore((s) => s.zones);
  const vehicles = useSmartParkStore((s) => s.vehicles);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const fetchDriverData = useSmartParkStore((s) => s.fetchDriverData);
  const fetchMap = useSmartParkStore((s) => s.fetchMap);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const pushToast = useSmartParkStore((s) => s.pushToast);
  const navigate = useNavigate();

  // History filters & pagination
  const [histSearch, setHistSearch] = useState('');
  const [histStatus, setHistStatus] = useState('all');
  const [histZone, setHistZone] = useState('all');
  const [histVehicle, setHistVehicle] = useState('all');
  const [histSort, setHistSort] = useState<'newest' | 'oldest'>('newest');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const pageSize = 6;

  // Modify / Extend / Cancel state
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [modifyRes, setModifyRes] = useState<EnrichedReservation | null>(null);
  const [modDate, setModDate] = useState('');
  const [modStart, setModStart] = useState('');
  const [modEnd, setModEnd] = useState('');
  const [modSlotId, setModSlotId] = useState('');
  const [modError, setModError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchDriverData().catch(() => {});
    fetchMap().catch(() => {});
  }, [fetchDriverData, fetchMap]);

  const currentBookings = useMemo(
    () => reservations.filter((r) => isBlockingStatus(r.derived_status)),
    [reservations],
  );

  const historyBookings = useMemo(() => {
    const q = histSearch.trim().toLowerCase();
    return reservations
      .filter((r) => !isBlockingStatus(r.derived_status))
      .filter((r) => {
        if (histStatus !== 'all' && r.derived_status !== histStatus) return false;
        if (histZone !== 'all' && r.zone?.id !== histZone) return false;
        if (histVehicle !== 'all' && r.vehicle_id !== histVehicle) return false;
        if (
          q &&
          !r.id.toLowerCase().includes(q) &&
          !(r.slot?.label ?? '').toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const ta = new Date(a.start_at).getTime();
        const tb = new Date(b.start_at).getTime();
        return histSort === 'newest' ? tb - ta : ta - tb;
      });
  }, [reservations, histStatus, histZone, histVehicle, histSearch, histSort]);

  const totalPages = Math.max(1, Math.ceil(historyBookings.length / pageSize));
  const pagedHistory = historyBookings.slice((page - 1) * pageSize, page * pageSize);

  const historyStats = useMemo(() => {
    const allHist = reservations.filter((r) => !isBlockingStatus(r.derived_status));
    const completed = allHist.filter((r) => r.derived_status === 'completed');
    const cancelled = allHist.filter((r) => r.derived_status === 'cancelled');
    const noShows = allHist.filter((r) => r.derived_status === 'no_show');
    const totalMins = completed.reduce((acc, r) => {
      const s = r.visit?.entered_at ?? r.start_at;
      const e = r.visit?.exited_at ?? r.end_at;
      return acc + Math.max(0, (new Date(e).getTime() - new Date(s).getTime()) / 60_000);
    }, 0);

    const zoneCounts = new Map<string, number>();
    for (const r of allHist) {
      const code = r.zone?.code ?? 'Other';
      zoneCounts.set(code, (zoneCounts.get(code) ?? 0) + 1);
    }
    const topZone = [...zoneCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '—';

    return {
      total: allHist.length,
      hours: (totalMins / 60).toFixed(1),
      topZone,
      cancelRate: allHist.length ? Math.round((cancelled.length / allHist.length) * 100) : 0,
      noShowCount: noShows.length,
      zoneCounts: [...zoneCounts.entries()],
      statusCounts: [
        { label: 'Completed', count: completed.length, color: '#22C55E' },
        { label: 'Cancelled', count: cancelled.length, color: '#EF4444' },
        { label: 'No-show', count: noShows.length, color: '#94A3B8' },
      ],
    };
  }, [reservations]);

  const openModify = (r: EnrichedReservation) => {
    setModifyRes(r);
    setModDate(toCampusDateInput(new Date(r.start_at)));
    setModStart(formatCampusTime(r.start_at));
    setModEnd(formatCampusTime(r.end_at));
    setModSlotId(r.slot_id);
    setModError(null);
  };

  const submitModify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modifyRes) return;
    setModError(null);
    setBusy(true);
    try {
      const nextStartIso = campusDateTimeToUtcIso(modDate, modStart);
      const nextEndIso = campusDateTimeToUtcIso(modDate, modEnd);
      await apiFetch(`/api/reservations/${modifyRes.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          slot_id: modSlotId,
          start_at: nextStartIso,
          end_at: nextEndIso,
        }),
      });
      pushToast({ type: 'success', title: `Updated reservation ${modifyRes.id}` });
      setModifyRes(null);
      await Promise.all([fetchDriverData(), fetchMap()]);
    } catch (err) {
      setModError(err instanceof Error ? err.message : 'Could not update reservation.');
    } finally {
      setBusy(false);
    }
  };

  const confirmCancel = async () => {
    if (!cancelId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/reservations/${cancelId}/cancel`, { method: 'POST' });
      pushToast({ type: 'success', title: 'Reservation cancelled' });
      setCancelId(null);
      await Promise.all([fetchDriverData(), fetchMap()]);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Cannot cancel',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = () => {
    const header = [
      'ID',
      'Date',
      'Zone',
      'Slot',
      'Vehicle',
      'Start',
      'End',
      'Status',
      'Entered At',
      'Exited At',
    ].join(',');
    const rows = historyBookings.map((r) =>
      [
        r.id,
        formatCampusDate(r.start_at),
        r.zone?.code ?? '',
        r.slot?.label ?? '',
        `"${r.vehicle?.nickname ?? 'Unlinked'}"`,
        formatCampusTime(r.start_at),
        formatCampusTime(r.end_at),
        r.derived_status,
        r.visit?.entered_at ? formatCampusTime(r.visit.entered_at) : '',
        r.visit?.exited_at ? formatCampusTime(r.visit.exited_at) : '',
      ].join(','),
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `smartpark-history-${toCampusDateInput()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-[#168BFF]">My Reservations</p>
          <h1 className="text-2xl sm:text-3xl font-extrabold font-display text-[var(--sp-text)] mt-1">
            Bookings & Parking History
          </h1>
        </div>
        <Tabs
          tabs={[
            { id: 'current', label: 'Current & Upcoming', count: currentBookings.length },
            { id: 'history', label: 'History', count: historyStats.total },
          ]}
          activeId={activeTab}
          onChange={(id) => {
            const next = id as 'current' | 'history';
            setActiveTab(next);
            setSearchParams(next === 'history' ? { tab: 'history' } : {});
          }}
        />
      </div>

      {activeTab === 'current' ? (
        currentBookings.length === 0 ? (
          <EmptyState
            icon={<CalendarClock className="h-5 w-5" />}
            title="No current or upcoming reservations"
            description="Reserve a bay in advance so your space is held on campus."
            action={
              <Link to="/app/reserve">
                <Button>Reserve Slot</Button>
              </Link>
            }
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {currentBookings.map((r) => (
              <Card key={r.id} className="space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-mono text-[var(--sp-text-muted)]">
                      {r.id} · {r.zone?.code}
                    </p>
                    <h2 className="text-xl font-extrabold font-display text-[var(--sp-text)] mt-0.5">
                      Bay {r.slot?.label}
                    </h2>
                    <p className="text-xs text-[var(--sp-text-muted)] mt-1">
                      {formatCampusDate(r.start_at)} ·{' '}
                      <span className="font-mono font-semibold text-[var(--sp-text)]">
                        {formatCampusTime(r.start_at)}–{formatCampusTime(r.end_at)}
                      </span>
                    </p>
                  </div>
                  <StatusBadge status={r.derived_status} />
                </div>

                {r.vehicle && (
                  <p className="text-xs text-[var(--sp-text-muted)]">
                    Vehicle: <span className="font-semibold text-[var(--sp-text)]">{r.vehicle.nickname}</span>
                    {r.vehicle.plate_number && <span className="font-mono"> · {r.vehicle.plate_number}</span>}
                  </p>
                )}

                {r.visit?.entered_at && !r.visit.exited_at && (
                  <p className="text-xs text-[#168BFF] font-medium">
                    Recorded inside at {formatCampusTime(r.visit.entered_at)}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      navigate('/app');
                      if (r.slot) setTimeout(() => flyToSlot(r.slot!.id), 100);
                    }}
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    <span>Show on map</span>
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => openModify(r)}>
                    <Clock className="h-3.5 w-3.5" />
                    <span>Extend / Modify</span>
                  </Button>
                  <Link to={`/app/reservations/${r.id}`}>
                    <Button size="sm" variant="ghost">
                      Details
                    </Button>
                  </Link>
                  {!r.visit?.entered_at && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-red-600 dark:text-red-400"
                      onClick={() => setCancelId(r.id)}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )
      ) : (
        <div className="space-y-5">
          {/* History Summary Stats + 2 SVG Charts */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <StatCard label="Past Reservations" value={historyStats.total} />
            <StatCard label="Hours Parked" value={`${historyStats.hours}h`} accentClass="text-[#168BFF]" />
            <StatCard label="Most-Used Zone" value={historyStats.topZone} />
            <StatCard
              label="Cancel / No-show"
              value={`${historyStats.cancelRate}% / ${historyStats.noShowCount}`}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <h3 className="text-xs font-bold text-[var(--sp-text)] mb-3">Bookings by Zone</h3>
              <div className="space-y-2.5">
                {historyStats.zoneCounts.length === 0 ? (
                  <p className="text-xs text-[var(--sp-text-muted)]">No history records yet.</p>
                ) : (
                  historyStats.zoneCounts.map(([code, cnt]) => {
                    const pct = Math.max(8, Math.round((cnt / Math.max(1, historyStats.total)) * 100));
                    return (
                      <div key={code} className="space-y-1">
                        <div className="flex justify-between text-xs">
                          <span className="font-medium text-[var(--sp-text)]">{code}</span>
                          <span className="font-mono text-[var(--sp-text-muted)]">{cnt}</span>
                        </div>
                        <div className="h-2 rounded-full bg-[var(--sp-surface-elevated)] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#168BFF]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Card>

            <Card>
              <h3 className="text-xs font-bold text-[var(--sp-text)] mb-3">Outcome Breakdown</h3>
              <svg viewBox="0 0 300 72" className="w-full h-20" aria-label="Reservation status breakdown chart">
                {historyStats.statusCounts.map((st, idx) => {
                  const max = Math.max(1, ...historyStats.statusCounts.map((s) => s.count));
                  const barW = Math.round((st.count / max) * 165);
                  const y = idx * 24 + 4;
                  return (
                    <g key={st.label}>
                      <text x="0" y={y + 12} fontSize="11" fill="currentColor" opacity="0.8">
                        {st.label}
                      </text>
                      <rect x="78" y={y + 2} width={Math.max(4, barW)} height="12" rx="4" fill={st.color} />
                      <text x={86 + Math.max(4, barW)} y={y + 12} fontSize="11" fontFamily="JetBrains Mono" fill="currentColor">
                        {st.count}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </Card>
          </div>

          {/* History Filters + CSV Export */}
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <Input
                placeholder="Search ID or bay..."
                value={histSearch}
                onChange={(e) => {
                  setHistSearch(e.target.value);
                  setPage(1);
                }}
                className="max-w-[180px] text-xs"
              />
              <Select
                aria-label="Filter status"
                value={histStatus}
                onChange={(e) => {
                  setHistStatus(e.target.value);
                  setPage(1);
                }}
                className="w-auto text-xs"
              >
                <option value="all">All outcomes</option>
                <option value="completed">Completed</option>
                <option value="cancelled">Cancelled</option>
                <option value="no_show">No-show</option>
              </Select>
              <Select
                aria-label="Filter zone"
                value={histZone}
                onChange={(e) => {
                  setHistZone(e.target.value);
                  setPage(1);
                }}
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
                aria-label="Filter vehicle"
                value={histVehicle}
                onChange={(e) => {
                  setHistVehicle(e.target.value);
                  setPage(1);
                }}
                className="w-auto text-xs"
              >
                <option value="all">All vehicles</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.nickname}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Sort order"
                value={histSort}
                onChange={(e) => setHistSort(e.target.value as 'newest' | 'oldest')}
                className="w-auto text-xs"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
              </Select>
            </div>
            <Button size="sm" variant="secondary" onClick={exportCsv}>
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
          </Card>

          {pagedHistory.length === 0 ? (
            <EmptyState
              icon={<Clock className="h-5 w-5" />}
              title="No matching history records"
              description="Adjust filters or create your first reservation."
              action={
                <Link to="/app/reserve">
                  <Button size="sm">Reserve Slot</Button>
                </Link>
              }
            />
          ) : (
            <div className="space-y-3">
              {pagedHistory.map((r) => {
                const isExpanded = expandedId === r.id;
                const actualMins =
                  r.visit?.entered_at && r.visit?.exited_at
                    ? Math.round(
                        (new Date(r.visit.exited_at).getTime() -
                          new Date(r.visit.entered_at).getTime()) /
                          60_000,
                      )
                    : 0;
                return (
                  <Card key={r.id} className="p-4">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-[var(--sp-text)]">
                            {r.id}
                          </span>
                          <span className="text-xs text-[var(--sp-text-muted)]">·</span>
                          <span className="text-xs font-semibold text-[var(--sp-text)]">
                            Bay {r.slot?.label} ({r.zone?.code})
                          </span>
                          <StatusBadge status={r.derived_status} />
                          {(r.extended_count ?? 0) > 0 && (
                            <span className="text-[11px] text-[#168BFF] font-medium">Extended</span>
                          )}
                          {(r.modified_count ?? 0) > 0 && (
                            <span className="text-[11px] text-amber-500 font-medium">Modified</span>
                          )}
                        </div>
                        <p className="text-xs text-[var(--sp-text-muted)] font-mono">
                          {formatCampusDate(r.start_at)} · {formatCampusTime(r.start_at)}–
                          {formatCampusTime(r.end_at)}
                          {r.visit?.entered_at &&
                            ` · Stay ${formatDurationMinutes(actualMins)}`}
                          {r.vehicle && ` · ${r.vehicle.nickname}`}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            navigate(
                              `/app/reserve?slotId=${r.slot_id}&vehicleId=${r.vehicle_id ?? ''}`,
                            )
                          }
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                          <span>Book again</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            navigate('/app');
                            if (r.slot) setTimeout(() => flyToSlot(r.slot!.id), 100);
                          }}
                        >
                          Show on map
                        </Button>
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : r.id)}
                          aria-expanded={isExpanded}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#168BFF] px-2 py-1"
                        >
                          <span>Timeline</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-4 pt-3 border-t border-[var(--sp-border)] space-y-2 text-xs">
                        {r.audit.length === 0 ? (
                          <p className="text-[var(--sp-text-muted)]">No audit events recorded.</p>
                        ) : (
                          r.audit.map((a) => (
                            <div key={a.id} className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[var(--sp-text)]">
                                {a.action.replace(/_/g, ' ')}
                              </span>
                              <span className="font-mono text-[var(--sp-text-muted)]">
                                {formatCampusDateTime(a.created_at)}
                              </span>
                            </div>
                          ))
                        )}
                      </div>
                    )}
                  </Card>
                );
              })}

              {totalPages > 1 && (
                <div className="flex items-center justify-between pt-2 text-xs">
                  <span className="text-[var(--sp-text-muted)]">
                    Page {page} of {totalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={page <= 1}
                      onClick={() => setPage((p) => p - 1)}
                    >
                      Previous
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={page >= totalPages}
                      onClick={() => setPage((p) => p + 1)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modify / Extend Modal with Before/After Comparison */}
      <Modal
        open={Boolean(modifyRes)}
        onClose={() => setModifyRes(null)}
        title={`Modify or extend ${modifyRes?.id ?? ''}`}
        description="Checks availability excluding this reservation's own ID."
      >
        {modifyRes && (
          <form onSubmit={submitModify} className="space-y-4">
            {modError && (
              <div role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-300">
                {modError}
              </div>
            )}
            <div className="sp-surface-subtle rounded-lg p-3 text-xs">
              <p className="font-semibold text-[var(--sp-text)]">Current booking</p>
              <p className="font-mono text-[var(--sp-text-muted)] mt-0.5">
                Bay {modifyRes.slot?.label} · {formatCampusDate(modifyRes.start_at)} ·{' '}
                {formatCampusTime(modifyRes.start_at)}–{formatCampusTime(modifyRes.end_at)}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <FormField label="Bay" htmlFor="mod-slot">
                <Select
                  id="mod-slot"
                  value={modSlotId}
                  disabled={Boolean(modifyRes.visit?.entered_at)}
                  onChange={(e) => setModSlotId(e.target.value)}
                >
                  {mapSlots.map((m) => (
                    <option key={m.slot.id} value={m.slot.id}>
                      {m.slot.label} ({m.zone.code} · {m.slot.type})
                    </option>
                  ))}
                </Select>
              </FormField>
              <FormField label="Date" htmlFor="mod-date">
                <Input
                  id="mod-date"
                  type="date"
                  disabled={modifyRes.derived_status === 'active'}
                  value={modDate}
                  onChange={(e) => setModDate(e.target.value)}
                />
              </FormField>
              <FormField label="Start" htmlFor="mod-start">
                <Input
                  id="mod-start"
                  type="time"
                  disabled={modifyRes.derived_status === 'active'}
                  value={modStart}
                  onChange={(e) => setModStart(e.target.value)}
                />
              </FormField>
              <FormField label="End" htmlFor="mod-end">
                <Input
                  id="mod-end"
                  type="time"
                  value={modEnd}
                  onChange={(e) => setModEnd(e.target.value)}
                />
              </FormField>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="secondary" onClick={() => setModifyRes(null)}>
                Cancel
              </Button>
              <Button type="submit" loading={busy}>
                Save changes
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(cancelId)}
        onClose={() => setCancelId(null)}
        onConfirm={confirmCancel}
        title="Cancel reservation?"
        message="This frees the bay immediately for other drivers."
        confirmLabel="Cancel booking"
        danger
        loading={busy}
      />
    </div>
  );
};

export const DriverReservationDetailPage: React.FC = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const [resData, setResData] = useState<EnrichedReservation | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    apiFetch<{ reservation: EnrichedReservation }>(`/api/reservations/${id}`)
      .then((d) => setResData(d.reservation))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load booking.'));
  }, [id]);

  if (error) {
    return (
      <Card className="max-w-xl mx-auto space-y-3">
        <p className="text-sm font-bold text-red-500">{error}</p>
        <Link to="/app/reservations">
          <Button size="sm" variant="secondary">
            Back to reservations
          </Button>
        </Link>
      </Card>
    );
  }

  if (!resData) {
    return <Card className="max-w-xl mx-auto p-8 text-sm text-[var(--sp-text-muted)]">Loading...</Card>;
  }

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <Link
        to="/app/reservations"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#168BFF] hover:underline"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Back to My Reservations</span>
      </Link>

      <Card className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-[var(--sp-text-muted)]">{resData.id}</p>
            <h1 className="text-2xl font-extrabold font-display text-[var(--sp-text)] mt-1">
              Bay {resData.slot?.label} · {resData.zone?.label}
            </h1>
            <p className="text-sm text-[var(--sp-text-muted)] mt-1 font-mono">
              {formatCampusDate(resData.start_at)} · {formatCampusTime(resData.start_at)} –{' '}
              {formatCampusTime(resData.end_at)}
            </p>
          </div>
          <StatusBadge status={resData.derived_status} />
        </div>

        {/* Lookup Code for Attendant (explicitly not automatic detection) */}
        <div className="sp-surface-subtle rounded-xl p-4 flex flex-col sm:flex-row items-center gap-4">
          <div className="h-20 w-20 rounded-lg bg-white text-slate-900 border border-slate-200 flex flex-col items-center justify-center shrink-0">
            <QrCode className="h-11 w-11" />
            <span className="font-mono text-[9px] font-bold mt-0.5">{resData.id}</span>
          </div>
          <div className="text-xs space-y-1">
            <p className="font-bold text-[var(--sp-text)]">Attendant Lookup Code: {resData.id}</p>
            <p className="text-[var(--sp-text-muted)]">
              Show this reservation ID to the gate attendant on arrival. SmartPark does not use automatic scanners or ANPR cameras.
            </p>
          </div>
        </div>

        {resData.vehicle && (
          <div className="text-xs space-y-1">
            <p className="font-semibold text-[var(--sp-text)]">
              Vehicle: {resData.vehicle.nickname} ({resData.vehicle.type})
            </p>
            {resData.vehicle.plate_number && (
              <p className="font-mono text-[var(--sp-text-muted)]">
                Plate: {resData.vehicle.plate_number}
              </p>
            )}
          </div>
        )}

        <div className="pt-2 border-t border-[var(--sp-border)] space-y-2">
          <h2 className="text-xs font-bold text-[var(--sp-text)]">Audit Timeline</h2>
          {resData.audit.map((a) => (
            <div key={a.id} className="flex items-center justify-between text-xs">
              <span className="text-[var(--sp-text)]">{a.action.replace(/_/g, ' ')}</span>
              <span className="font-mono text-[var(--sp-text-muted)]">
                {formatCampusDateTime(a.created_at)}
              </span>
            </div>
          ))}
        </div>

        <div className="flex gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              navigate('/app');
              if (resData.slot) setTimeout(() => flyToSlot(resData.slot!.id), 100);
            }}
          >
            <MapPin className="h-3.5 w-3.5" />
            <span>Show on 3D map</span>
          </Button>
        </div>
      </Card>
    </div>
  );
};
