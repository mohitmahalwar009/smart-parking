import React from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import {
  Bell,
  CalendarClock,
  Car,
  Compass,
  Heart,
  MapPin,
  Navigation,
  PlusCircle,
} from 'lucide-react';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { WaterRippleCursor } from '../ui/WaterRippleCursor';
import { NotificationBell, ThemeToggle, UserMenu } from './TopControls';
import { OnboardingTour } from '../onboarding/OnboardingTour';
import { ParkingAssistant } from '../assistant/ParkingAssistant';
import { DESTINATION_BUILDINGS } from '../../shared/parking';

export const DriverShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const user = useSmartParkStore((s) => s.user);
  const authMode = useSmartParkStore((s) => s.authMode);
  const isFirebaseAdmin = useSmartParkStore((s) => s.isFirebaseAdmin);
  const firestoreSeeded = useSmartParkStore((s) => s.firestoreSeeded);
  const seedCampusFirestore = useSmartParkStore((s) => s.seedCampusFirestore);
  const mapSlots = useSmartParkStore((s) => s.mapSlots);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);
  const pushToast = useSmartParkStore((s) => s.pushToast);
  const [seeding, setSeeding] = React.useState(false);
  const navigate = useNavigate();

  const rippleEnabled = user?.preferences.ripple_cursor ?? true;

  const handleFindMyCar = () => {
    const activeVisitSlot = mapSlots.find((m) => m.is_mine && m.state === 'occupied');
    const reservedSlot = mapSlots.find((m) => m.is_mine && m.state === 'reserved');
    const target = activeVisitSlot ?? reservedSlot;

    if (!target) {
      pushToast({
        type: 'info',
        title: 'No parked vehicle recorded',
        description: 'You have no active visit or current reservation.',
      });
      return;
    }

    const destId = user?.preferences.default_destination_id ?? 'entry_gate';
    const b = DESTINATION_BUILDINGS.find((x) => x.id === destId) ?? DESTINATION_BUILDINGS[0];
    navigate('/app');
    setTimeout(() => {
      flyToSlot(target.slot.id, { x: b.x, z: b.z, label: b.label });
    }, 100);
    pushToast({
      type: 'success',
      title: activeVisitSlot
        ? `Vehicle recorded in ${target.slot.label}`
        : `Reserved bay ${target.slot.label} (not yet entered)`,
      description: 'Location comes from attendant-recorded entry, not live tracking.',
    });
  };

  const navItems = [
    { to: '/app', label: 'Parking Overview', end: true },
    { to: '/app/reserve', label: 'Reserve Slot' },
    { to: '/app/reservations', label: 'My Reservations' },
    { to: '/app/vehicles', label: 'My Vehicles' },
    { to: '/app/favourites', label: 'Favourites' },
  ];

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)] pb-20 md:pb-8">
      <WaterRippleCursor enabled={rippleEnabled} />

      <a
        href="#driver-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[80] focus:px-4 focus:py-2 focus:rounded-lg focus:bg-[#168BFF] focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-30 border-b border-[var(--sp-border)] bg-[var(--sp-surface)]/95 backdrop-blur-sm">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-6 min-w-0">
            <Link
              to="/app"
              className="flex items-center gap-2 font-display font-extrabold text-lg tracking-tight text-[var(--sp-text)] whitespace-nowrap shrink-0"
            >
              <Compass className="h-5 w-5 text-[#168BFF]" aria-hidden="true" />
              <span>SmartPark</span>
            </Link>
            <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#168BFF]/12 text-[#168BFF] border border-[#168BFF]/25 whitespace-nowrap shrink-0">
              Driver
            </span>

            <nav className="hidden lg:flex items-center gap-5" aria-label="Driver navigation">
              {navItems.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `text-sm font-medium whitespace-nowrap shrink-0 transition-colors border-b-2 py-5 ${
                      isActive
                        ? 'text-[#168BFF] border-[#168BFF]'
                        : 'text-[var(--sp-text-muted)] border-transparent hover:text-[var(--sp-text)]'
                    }`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={handleFindMyCar}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#168BFF]/35 bg-[#168BFF]/10 text-xs font-semibold text-[#168BFF] hover:bg-[#168BFF]/20 transition-colors whitespace-nowrap shrink-0"
            >
              <Navigation className="h-3.5 w-3.5" />
              <span>Find my car</span>
            </button>
            <NotificationBell />
            <ThemeToggle />
            <UserMenu />
          </div>
        </div>
      </header>

      <main id="driver-main" className="max-w-[1440px] mx-auto px-4 sm:px-6 pt-6">
        {authMode === 'firebase' && !firestoreSeeded && (
          <div className="mb-4 rounded-xl border border-[#168BFF]/40 bg-[#168BFF]/10 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <p className="text-[var(--sp-text)]">
              <strong>Firebase Connected:</strong> Campus parking bays are not yet initialized in Cloud Firestore.
              {!isFirebaseAdmin && ' Ask an administrator to initialize campus bays before booking.'}
            </p>
            {isFirebaseAdmin && (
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
                className="px-3 py-1.5 rounded-lg bg-[#168BFF] text-white font-semibold hover:bg-[#0F76E0] disabled:opacity-60"
              >
                {seeding ? 'Initializing...' : 'Initialize Campus Bays in Firestore'}
              </button>
            )}
          </div>
        )}
        {children}
      </main>

      {/* Mobile Bottom Tab Bar */}
      <nav
        aria-label="Mobile driver navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t border-[var(--sp-border)] bg-[var(--sp-surface)] flex items-center justify-around h-16 px-1"
      >
        <NavLink
          to="/app"
          end
          className={({ isActive }) =>
            `flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#168BFF]' : 'text-[var(--sp-text-muted)]'
            }`
          }
        >
          <MapPin className="h-4 w-4" />
          <span>Overview</span>
        </NavLink>
        <NavLink
          to="/app/reserve"
          className={({ isActive }) =>
            `flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#168BFF]' : 'text-[var(--sp-text-muted)]'
            }`
          }
        >
          <PlusCircle className="h-4 w-4" />
          <span>Reserve</span>
        </NavLink>
        <NavLink
          to="/app/reservations"
          className={({ isActive }) =>
            `flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#168BFF]' : 'text-[var(--sp-text-muted)]'
            }`
          }
        >
          <CalendarClock className="h-4 w-4" />
          <span>Bookings</span>
        </NavLink>
        <NavLink
          to="/app/vehicles"
          className={({ isActive }) =>
            `flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#168BFF]' : 'text-[var(--sp-text-muted)]'
            }`
          }
        >
          <Car className="h-4 w-4" />
          <span>Vehicles</span>
        </NavLink>
        <NavLink
          to="/app/notifications"
          className={({ isActive }) =>
            `flex flex-col items-center gap-0.5 px-2 py-1 text-[11px] font-medium ${
              isActive ? 'text-[#168BFF]' : 'text-[var(--sp-text-muted)]'
            }`
          }
        >
          <Bell className="h-4 w-4" />
          <span>Alerts</span>
        </NavLink>
      </nav>

      <OnboardingTour />
      <ParkingAssistant />
    </div>
  );
};
