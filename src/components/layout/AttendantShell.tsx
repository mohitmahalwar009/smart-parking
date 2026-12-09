import React, { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  Car,
  ClipboardList,
  Clock,
  Grid,
  History,
  LayoutDashboard,
  Menu,
  Search,
  X,
} from 'lucide-react';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { ThemeToggle, UserMenu } from './TopControls';
import { WaterRippleCursor } from '../ui/WaterRippleCursor';
import { OnboardingTour } from '../onboarding/OnboardingTour';

export const AttendantShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const user = useSmartParkStore((s) => s.user);
  const authMode = useSmartParkStore((s) => s.authMode);
  const firestoreSeeded = useSmartParkStore((s) => s.firestoreSeeded);
  const seedCampusFirestore = useSmartParkStore((s) => s.seedCampusFirestore);
  const pushToast = useSmartParkStore((s) => s.pushToast);
  const [seeding, setSeeding] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  // Ripple cursor OFF by default in Attendant app (only on if explicitly enabled in Settings)
  const rippleEnabled = Boolean(user?.preferences.ripple_cursor);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleGlobalSearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickQuery.trim()) return;
    navigate(`/ops/find?q=${encodeURIComponent(quickQuery.trim())}`);
  };

  const navItems = [
    { to: '/ops', label: 'Parking Overview', icon: LayoutDashboard, end: true },
    { to: '/ops/arrivals', label: 'Arrivals', icon: Clock },
    { to: '/ops/inside', label: 'Inside Now', icon: Car },
    { to: '/ops/find', label: 'Find Vehicle', icon: Search },
    { to: '/ops/history', label: 'Visit History', icon: History },
    { to: '/ops/reservations', label: 'Reservations', icon: ClipboardList },
    { to: '/ops/zones', label: 'Zones & Slots', icon: Grid },
    { to: '/ops/shift', label: 'Shift Summary', icon: Activity },
  ];

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)] flex flex-col">
      <WaterRippleCursor enabled={rippleEnabled} />

      <a
        href="#ops-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[80] focus:px-3 py-1.5 rounded bg-[#0D9488] text-white text-xs font-semibold"
      >
        Skip to content
      </a>

      {/* Top Compact Operational Header */}
      <header className="sticky top-0 z-30 h-14 border-b border-[var(--sp-border)] bg-[var(--sp-surface)] px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((s) => !s)}
            aria-label="Toggle operations sidebar"
            className="lg:hidden p-1.5 rounded-md border border-[var(--sp-border)] text-[var(--sp-text)]"
          >
            {sidebarOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
          <Link
            to="/ops"
            className="font-display font-extrabold text-base tracking-tight text-[var(--sp-text)] whitespace-nowrap shrink-0"
          >
            Attendant Console
          </Link>
          <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-[#0D9488]/15 text-[#0D9488] dark:text-[#16C7B7] border border-[#0D9488]/30 whitespace-nowrap shrink-0">
            Attendant
          </span>
        </div>

        <form onSubmit={handleGlobalSearch} className="hidden md:flex items-center flex-1 max-w-md">
          <div className="relative w-full">
            <Search className="h-3.5 w-3.5 text-[var(--sp-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={searchRef}
              type="search"
              value={quickQuery}
              onChange={(e) => setQuickQuery(e.target.value)}
              placeholder="Find plate, booking ID, bay, driver (press /)"
              aria-label="Global vehicle and reservation search"
              className="w-full rounded-md border border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] pl-8 pr-3 py-1.5 text-xs text-[var(--sp-text)] focus:outline-none focus:border-[#0D9488]"
            />
          </div>
        </form>

        <div className="flex items-center gap-2 shrink-0">
          <ThemeToggle />
          <UserMenu />
        </div>
      </header>

      {/* Mandatory No-Sensors Banner on Every Attendant Page */}
      <div className="border-b border-[#0D9488]/25 bg-[#0D9488]/10 px-4 py-2 text-xs text-[var(--sp-text)] flex items-center gap-2">
        <AlertTriangle className="h-3.5 w-3.5 text-[#0D9488] dark:text-[#16C7B7] shrink-0" />
        <span className="font-medium">
          Entry and exit are recorded manually by attendants. SmartPark does not use sensors or cameras.
        </span>
      </div>

      <div className="flex-1 flex relative">
        {/* Left Sidebar */}
        <aside
          className={`${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          } fixed lg:static inset-y-0 left-0 z-20 w-56 border-r border-[var(--sp-border)] bg-[var(--sp-surface)] pt-4 pb-6 px-3 transition-transform duration-150 shrink-0`}
        >
          <nav aria-label="Attendant operations navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  onClick={() => setSidebarOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2 rounded-md text-xs font-semibold transition-colors ${
                      isActive
                        ? 'bg-[#0D9488] text-white'
                        : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)]'
                    }`
                  }
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </aside>

        <main id="ops-main" className="flex-1 min-w-0 p-4 sm:p-5 overflow-x-hidden">
          {authMode === 'firebase' && !firestoreSeeded && (
            <div className="mb-4 rounded-xl border border-[#0D9488]/40 bg-[#0D9488]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <p className="text-[var(--sp-text)]">
                <strong>Firebase Connected:</strong> Campus zones &amp; 46 bays are not yet saved in Cloud Firestore.
              </p>
              <button
                type="button"
                disabled={seeding}
                onClick={async () => {
                  setSeeding(true);
                  try {
                    await seedCampusFirestore();
                  } catch (err) {
                    pushToast({
                      type: 'error',
                      title: 'Initialization failed',
                      description: err instanceof Error ? err.message : 'Unable to seed Firestore.',
                    });
                  } finally {
                    setSeeding(false);
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-[#0D9488] text-white font-semibold hover:bg-[#0F766E] disabled:opacity-60"
              >
                {seeding ? 'Initializing...' : 'Initialize Campus Bays in Firestore'}
              </button>
            </div>
          )}
          {children}
        </main>
      </div>

      <OnboardingTour />
    </div>
  );
};
