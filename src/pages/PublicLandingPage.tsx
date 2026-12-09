import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CalendarCheck,
  Car,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  FastForward,
  HelpCircle,
  Lock,
  MapPin,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Zap,
} from 'lucide-react';
import { ParkingSceneCanvas } from '../three/ParkingSceneCanvas';
import { ThemeToggle } from '../components/layout/TopControls';
import { WaterRippleCursor } from '../components/ui/WaterRippleCursor';
import { Button, Card, ConfirmDialog, Select } from '../components/ui/Primitives';
import { useSmartParkStore } from '../store/useSmartParkStore';
import { apiFetch } from '../lib/api';

export const PublicLandingPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const fetchMap = useSmartParkStore((s) => s.fetchMap);
  const mapStats = useSmartParkStore((s) => s.mapStats);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const [introSeen, setIntroSeen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('smartpark_intro_seen') === '1';
    } catch {
      return false;
    }
  });
  const [introSkipped, setIntroSkipped] = useState(introSeen);
  const [landingProgress, setLandingProgress] = useState(0);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);

  const storyContainerRef = useRef<HTMLDivElement>(null);
  const actionsAnchorRef = useRef<HTMLElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    fetchMap().catch(() => {});
  }, [fetchMap]);

  useEffect(() => {
    const onScroll = () => {
      const el = storyContainerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const maxScroll = Math.max(1, el.offsetHeight - window.innerHeight);
      const passed = Math.min(maxScroll, Math.max(0, -rect.top));
      setLandingProgress(passed / maxScroll);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleSkipIntro = () => {
    setIntroSkipped(true);
    try {
      localStorage.setItem('smartpark_intro_seen', '1');
      setIntroSeen(true);
    } catch {
      // ignore storage errors
    }
    actionsAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && window.scrollY < 160 && !introSkipped) {
        const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
        if (activeTag !== 'A' && activeTag !== 'BUTTON' && activeTag !== 'INPUT') {
          handleSkipIntro();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [introSkipped]);

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      await apiFetch('/api/demo/reset', { method: 'POST' });
      await fetchMap();
      pushToast({
        type: 'success',
        title: 'Demo dataset restored',
        description: 'All zones, bookings, and attendant logs returned to initial seed state.',
      });
      setResetOpen(false);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Reset failed',
        description: err instanceof Error ? err.message : 'Unable to reset demo data.',
      });
    } finally {
      setResetting(false);
    }
  };

  const primaryCtaTarget = user
    ? user.role === 'attendant'
      ? '/ops'
      : '/app'
    : '/login';

  const storyStage =
    landingProgress < 0.33 ? 0 : landingProgress < 0.68 ? 1 : 2;

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)]">
      <WaterRippleCursor enabled={true} />

      {/* Floating top bar */}
      <header className="fixed top-0 inset-x-0 z-40 border-b border-[var(--sp-border)]/70 bg-[var(--sp-bg)]/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-14 px-4 sm:px-6 flex items-center justify-between gap-3">
          <Link to="/" className="flex items-center gap-2.5 shrink-0">
            <div className="h-8 w-8 rounded-lg bg-[#168BFF] text-white flex items-center justify-center font-display font-extrabold text-sm">
              SP
            </div>
            <span className="font-display font-bold tracking-tight text-sm sm:text-base">
              SmartPark
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-5 text-xs font-medium text-[var(--sp-text-muted)]">
            <Link to="/explore" className="hover:text-[var(--sp-text)] transition-colors">
              Explore Parking
            </Link>
            <Link to="/how-it-works" className="hover:text-[var(--sp-text)] transition-colors">
              How It Works
            </Link>
            <Link to="/transparency" className="hover:text-[var(--sp-text)] transition-colors">
              What&apos;s Real vs Simulated
            </Link>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle />
            <Link
              to="/explore"
              className="hidden sm:inline-flex items-center justify-center rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--sp-surface-elevated)] transition-colors whitespace-nowrap"
            >
              Explore Map
            </Link>
            <Button
              size="sm"
              variant="primary"
              onClick={() => navigate(primaryCtaTarget)}
            >
              {user ? 'Open Workspace' : 'Get Started'}
            </Button>
          </div>
        </div>
      </header>

      {/* Scroll-driven 3D Hero Story */}
      <section ref={storyContainerRef} className="relative h-[220vh] pt-14">
        <div className="sticky top-14 h-[calc(100vh-3.5rem)] w-full overflow-hidden">
          <ParkingSceneCanvas
            mode="landing"
            landingProgress={introSkipped ? Math.max(0.65, landingProgress) : landingProgress}
            showHud={false}
          />

          {/* Subtle gradient scrim for legible editorial typography */}
          <div
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[var(--sp-bg)] via-transparent to-[var(--sp-bg)]/55"
            aria-hidden="true"
          />

          <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-5 sm:p-10 max-w-7xl mx-auto">
            <div className="flex items-start justify-between gap-4 pt-2">
              <div className="pointer-events-auto max-w-xl">
                <p className="text-xs font-mono uppercase tracking-[0.18em] text-[#168BFF] font-semibold">
                  Campus Mobility &amp; Bay Operations
                </p>
                <div className="overflow-hidden mt-2">
                  <h1
                    className={`font-display text-4xl sm:text-6xl font-extrabold tracking-tight leading-[1.03] transition-transform duration-700 ${
                      introSkipped ? 'translate-y-0' : 'translate-y-0'
                    }`}
                  >
                    SmartPark
                  </h1>
                </div>
                <p className="mt-3 text-sm sm:text-base text-[var(--sp-text-muted)] max-w-lg leading-relaxed">
                  Reserve compatible campus parking bays in 3D before you drive in, with honest
                  conflict-free scheduling and dedicated gate attendant check-in.
                </p>

                <div className="mt-5 flex flex-wrap items-center gap-3">
                  <Button
                    size="lg"
                    variant="primary"
                    onClick={() => navigate(primaryCtaTarget)}
                  >
                    <span>{user ? 'Go to My Portal' : 'Get Started'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </Button>
                  <Button
                    size="lg"
                    variant="secondary"
                    onClick={() => navigate('/explore')}
                  >
                    <Compass className="h-4 w-4" />
                    <span>Explore Parking</span>
                  </Button>
                </div>
              </div>

              <div className="pointer-events-auto flex flex-col items-end gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={handleSkipIntro}
                  title="Skip intro (Enter)"
                >
                  <FastForward className="h-3.5 w-3.5" />
                  <span>Skip intro</span>
                </Button>
                <div className="hidden sm:block sp-card px-3.5 py-2.5 text-right text-xs">
                  <p className="text-[var(--sp-text-muted)]">Demo Campus Inventory</p>
                  <p className="font-mono font-bold text-sm mt-0.5 tabular-nums">
                    {mapStats.available} free / {mapStats.total} bays
                  </p>
                </div>
              </div>
            </div>

            {/* Bottom narrative chapter indicator */}
            <div className="pointer-events-auto grid grid-cols-1 md:grid-cols-3 gap-3 pb-2">
              {[
                {
                  step: '01 · Campus Zones',
                  title: '46 bays across 4 colour-coded zones',
                  copy: 'North Gate, Central EV Hub, East Two-Wheeler Deck, and South Accessible Bays.',
                },
                {
                  step: '02 · Gate & Entry',
                  title: 'Conflict-free time windows',
                  copy: 'Half-open [start, end) overlap checks prevent double-booking any slot.',
                },
                {
                  step: '03 · Manual Records',
                  title: 'Attendant-verified occupancy',
                  copy: 'Gate staff record real arrivals and exits cleanly without fake sensor claims.',
                },
              ].map((chapter, idx) => {
                const active = storyStage === idx;
                return (
                  <div
                    key={chapter.step}
                    className={`rounded-xl border px-4 py-3 backdrop-blur-md transition-all ${
                      active
                        ? 'border-[#168BFF] bg-[var(--sp-surface)]/92 shadow-lg'
                        : 'border-[var(--sp-border)] bg-[var(--sp-surface)]/72 opacity-80'
                    }`}
                  >
                    <p className="text-[11px] font-mono text-[#168BFF] font-semibold">
                      {chapter.step}
                    </p>
                    <p className="text-sm font-bold mt-0.5">{chapter.title}</p>
                    <p className="text-xs text-[var(--sp-text-muted)] mt-1">{chapter.copy}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Anchor (Skip intro target) */}
      <section ref={actionsAnchorRef} className="max-w-7xl mx-auto px-4 sm:px-6 py-16 space-y-16">
        {/* Honesty Banner */}
        <Card className="p-5 sm:p-6 border-[#0D9488]/40 bg-[#0D9488]/5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="h-5 w-5 text-[#0D9488] dark:text-[#16C7B7] shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-bold">
                No sensors. Availability comes from reservations and attendant records.
              </h2>
              <p className="text-xs text-[var(--sp-text-muted)] mt-1">
                SmartPark never simulates hidden cameras, ANPR readers, or automated boom gates.
                Every occupancy change is backed by a reservation or manual attendant entry/exit.
              </p>
            </div>
          </div>
          <Link to="/transparency" className="shrink-0">
            <Button size="sm" variant="teal">
              See what&apos;s real vs simulated
            </Button>
          </Link>
        </Card>

        {/* Core Features */}
        <div className="space-y-6">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold tracking-tight">
              Built for Drivers and Gate Operations
            </h2>
            <p className="text-sm text-[var(--sp-text-muted)] mt-2">
              Two purpose-built workspaces sharing one validated campus parking ledger.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              {
                icon: Sparkles,
                title: 'Deterministic Smart Scoring',
                desc: 'Top 3 compatible bay suggestions scored transparently by building proximity, vehicle match, favourites, and EV priority.',
              },
              {
                icon: CalendarCheck,
                title: 'Half-Open Interval Checks',
                desc: 'Back-to-back bookings like 10:00–12:00 and 12:00–14:00 work cleanly while overlaps are rejected.',
              },
              {
                icon: Lock,
                title: 'Strict Role Isolation',
                desc: 'Driver API responses sanitize other drivers’ plates and identities; operational routes enforce attendant clearance.',
              },
              {
                icon: Zap,
                title: '3D Navigation & Route Trace',
                desc: 'Zoom-to-cursor camera controls, destination walking paths, and Find My Car bay fly-to.',
              },
            ].map((feat) => {
              const Icon = feat.icon;
              return (
                <Card key={feat.title} className="p-5 space-y-2.5">
                  <div className="h-9 w-9 rounded-lg bg-[#168BFF]/12 text-[#168BFF] flex items-center justify-center">
                    <Icon className="h-4 w-4" />
                  </div>
                  <h3 className="text-sm font-bold">{feat.title}</h3>
                  <p className="text-xs text-[var(--sp-text-muted)] leading-relaxed">{feat.desc}</p>
                </Card>
              );
            })}
          </div>
        </div>

        {/* 3-Step How It Works */}
        <div className="space-y-6">
          <h2 className="font-display text-2xl font-extrabold tracking-tight">
            How SmartPark Works in 3 Steps
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {[
              {
                num: 'Step 1',
                title: 'Inspect 3D Availability',
                copy: 'Pick your arrival date, time window, and campus destination to inspect compatible free bays.',
              },
              {
                num: 'Step 2',
                title: 'Reserve Your Slot',
                copy: 'Select one of the top 3 suggested bays or pick directly on the 3D canvas to lock your booking.',
              },
              {
                num: 'Step 3',
                title: 'Gate Check-In & Exit',
                copy: 'An attendant verifies your reservation at the booth, records entry, and releases the bay on exit.',
              },
            ].map((s) => (
              <Card key={s.num} className="p-5 space-y-2">
                <p className="text-xs font-mono font-semibold text-[#168BFF]">{s.num}</p>
                <h3 className="text-base font-bold">{s.title}</h3>
                <p className="text-xs text-[var(--sp-text-muted)] leading-relaxed">{s.copy}</p>
              </Card>
            ))}
          </div>
        </div>

        {/* For Drivers / For Attendants Split */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Car className="h-5 w-5 text-[#168BFF]" />
              <h3 className="font-display text-xl font-bold">For Drivers</h3>
            </div>
            <ul className="space-y-2 text-xs text-[var(--sp-text-muted)]">
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#168BFF] shrink-0" />
                <span>Interactive 3D map with saved favourites and vehicle profiles</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#168BFF] shrink-0" />
                <span>Conflict-checked Reserve Slot &amp; extend/cancel controls</span>
              </li>
              <li className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#168BFF] shrink-0" />
                <span>Record-based Find My Car &amp; in-app start/end reminders</span>
              </li>
            </ul>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Button variant="primary" size="sm" onClick={() => navigate('/login')}>
                Sign in as Driver
              </Button>
              <span className="text-[11px] font-mono text-[var(--sp-text-muted)]">
                driver1@smartpark.demo / Driver@123
              </span>
            </div>
          </Card>

          <Card className="p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <ClipboardCheck className="h-5 w-5 text-[#0D9488] dark:text-[#16C7B7]" />
              <h3 className="font-display text-xl font-bold">For Attendants</h3>
            </div>
            <ul className="space-y-2 text-xs text-[var(--sp-text-muted)]">
              <li className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#0D9488] shrink-0" />
                <span>Dedicated Attendant Console with live Arrivals Queue &amp; Inside Now</span>
              </li>
              <li className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#0D9488] shrink-0" />
                <span>One-click manual Record Entry, Record Exit, and overstay alerts</span>
              </li>
              <li className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-[#0D9488] shrink-0" />
                <span>Plate &amp; reservation lookup, visit ledger CSV export, and shift summary</span>
              </li>
            </ul>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <Button variant="teal" size="sm" onClick={() => navigate('/login')}>
                Sign in as Attendant
              </Button>
              <span className="text-[11px] font-mono text-[var(--sp-text-muted)]">
                attendant@smartpark.demo / Staff@123
              </span>
            </div>
          </Card>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-[var(--sp-border)] bg-[var(--sp-surface)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs text-[var(--sp-text-muted)]">
          <div className="space-y-1">
            <p className="font-bold text-[var(--sp-text)]">
              SmartPark · Campus Parking Reservation &amp; Attendant Operations
            </p>
            <p>
              Demo authentication mode with local file persistence (`Asia/Kolkata`). No live sensors
              or external gate hardware.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Link to="/explore" className="hover:text-[var(--sp-text)]">
              Explore Map
            </Link>
            <Link to="/how-it-works" className="hover:text-[var(--sp-text)] flex items-center gap-1">
              <HelpCircle className="h-3.5 w-3.5" />
              <span>Help &amp; FAQ</span>
            </Link>
            <Link to="/transparency" className="hover:text-[var(--sp-text)]">
              Transparency
            </Link>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setResetOpen(true)}
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Demo Data</span>
            </Button>
          </div>
        </div>
      </footer>

      <ConfirmDialog
        open={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={handleResetDemo}
        title="Restore seeded demo data?"
        message="This resets all reservations, manual entry/exit visits, and audit entries back to the initial campus showcase state."
        confirmLabel="Restore Demo Data"
        danger
        loading={resetting}
      />
    </div>
  );
};

export const ExplorePublicMapPage: React.FC = () => {
  const zones = useSmartParkStore((s) => s.zones);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const mapStats = useSmartParkStore((s) => s.mapStats);
  const selectedSlotId = useSmartParkStore((s) => s.selectedSlotId);
  const filterZoneId = useSmartParkStore((s) => s.filterZoneId);
  const filterStatus = useSmartParkStore((s) => s.filterStatus);
  const filterSlotType = useSmartParkStore((s) => s.filterSlotType);
  const fetchMap = useSmartParkStore((s) => s.fetchMap);
  const setMapFilters = useSmartParkStore((s) => s.setMapFilters);
  const flyToZone = useSmartParkStore((s) => s.flyToZone);

  const navigate = useNavigate();

  useEffect(() => {
    fetchMap().catch(() => {});
  }, [fetchMap]);

  const selectedSnap = mapSlots.find((m) => m.slot.id === selectedSlotId) ?? null;

  return (
    <div className="h-screen flex flex-col bg-[var(--sp-bg)] text-[var(--sp-text)]">
      <header className="h-14 shrink-0 border-b border-[var(--sp-border)] bg-[var(--sp-surface)] px-4 sm:px-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2 font-display font-bold text-sm">
            <span className="h-7 w-7 rounded-md bg-[#168BFF] text-white flex items-center justify-center text-xs font-extrabold">
              SP
            </span>
            <span>SmartPark</span>
          </Link>
          <span className="text-xs text-[var(--sp-text-muted)] hidden sm:inline">
            Public Read-Only Map
          </span>
        </div>

        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Link to="/how-it-works">
            <Button size="sm" variant="ghost">Help</Button>
          </Link>
          <Button size="sm" variant="primary" onClick={() => navigate('/login')}>
            Sign In to Reserve
          </Button>
        </div>
      </header>

      <div className="px-4 py-2 bg-[#168BFF]/10 border-b border-[var(--sp-border)] text-xs flex flex-wrap items-center justify-between gap-2">
        <p className="text-[var(--sp-text)]">
          <strong>Public Preview:</strong> Generic bay statuses only (Available / Reserved /
          Occupied). Driver names, plates, and booking IDs are never exposed here.
        </p>
        <p className="font-mono font-semibold tabular-nums">
          {mapStats.available} Free · {mapStats.reserved} Reserved · {mapStats.occupied} Occupied
        </p>
      </div>

      <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
        <aside className="lg:w-80 shrink-0 border-b lg:border-b-0 lg:border-r border-[var(--sp-border)] bg-[var(--sp-surface)] p-4 space-y-4 overflow-y-auto">
          <div className="space-y-2.5">
            <h1 className="text-sm font-bold">Filter Public Bays</h1>
            <Select
              aria-label="Zone filter"
              value={filterZoneId}
              onChange={(e) => {
                setMapFilters({ filterZoneId: e.target.value });
                if (e.target.value !== 'all') flyToZone(e.target.value);
              }}
              className="text-xs"
            >
              <option value="all">All 4 Campus Zones</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.code} — {z.label}
                </option>
              ))}
            </Select>

            <div className="grid grid-cols-2 gap-2">
              <Select
                aria-label="Status filter"
                value={filterStatus}
                onChange={(e) => setMapFilters({ filterStatus: e.target.value })}
                className="text-xs"
              >
                <option value="all">Any status</option>
                <option value="available">Available</option>
                <option value="reserved">Reserved</option>
                <option value="occupied">Occupied</option>
              </Select>
              <Select
                aria-label="Bay type filter"
                value={filterSlotType}
                onChange={(e) => setMapFilters({ filterSlotType: e.target.value })}
                className="text-xs"
              >
                <option value="all">All types</option>
                <option value="car">Car</option>
                <option value="ev">EV</option>
                <option value="bike">Bike</option>
                <option value="accessible">Accessible</option>
              </Select>
            </div>
          </div>

          {selectedSnap ? (
            <Card className="p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold text-sm">Bay {selectedSnap.slot.label}</span>
                <span className="uppercase font-mono font-semibold text-[#168BFF]">
                  {selectedSnap.state}
                </span>
              </div>
              <p className="text-[var(--sp-text-muted)]">
                {selectedSnap.zone.code} ({selectedSnap.zone.label}) · Type:{' '}
                <span className="uppercase font-mono">{selectedSnap.slot.type}</span>
              </p>
              <Button
                size="sm"
                variant="primary"
                className="w-full mt-2"
                onClick={() => navigate(`/login?next=${encodeURIComponent('/app/reserve')}`)}
              >
                <MapPin className="h-3.5 w-3.5" />
                <span>Sign In to Book Bay {selectedSnap.slot.label}</span>
              </Button>
            </Card>
          ) : (
            <Card className="p-4 text-xs text-[var(--sp-text-muted)]">
              Click any bay in the 3D canvas to inspect its zone, vehicle compatibility, and status.
            </Card>
          )}
        </aside>

        <div className="flex-1 min-h-[380px] relative">
          <ParkingSceneCanvas mode="explore" showHud={true} />
        </div>
      </div>
    </div>
  );
};
