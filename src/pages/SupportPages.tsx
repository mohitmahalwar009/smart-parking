import React, { Component, ErrorInfo, ReactNode, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  HelpCircle,
  Keyboard,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { ThemeToggle } from '../components/layout/TopControls';
import { Button, Card } from '../components/ui/Primitives';
import { useSmartParkStore } from '../store/useSmartParkStore';
import { apiFetch } from '../lib/api';

const FAQ_ITEMS = [
  {
    q: 'Why can two bookings happen on the same bay on the same day?',
    a: 'SmartPark uses half-open interval overlap checks [start_at, end_at). If one driver reserves 10:00–12:00 and another reserves 12:00–14:00, they do not overlap and both succeed cleanly. Overlapping times are blocked with an explanation.',
  },
  {
    q: 'How does SmartPark know when a vehicle enters or leaves?',
    a: 'Strictly through manual entry and exit records logged by a gate attendant in the Attendant Console. There are no cameras, ANPR scanners, ground sensors, GPS trackers, or automated barrier actuators.',
  },
  {
    q: 'Why might my preferred bay look free right now but fail for a later hour?',
    a: 'The 3D map defaults to current availability (or your selected time scrubber timestamp). Another driver may already hold a future confirmed reservation overlapping your target window.',
  },
  {
    q: 'How do reminders work?',
    a: 'All reminders (starts soon, ending soon, entry recorded, exit recorded) are generated and displayed strictly inside the SmartPark web app notification bell and drawer. SmartPark never sends SMS, email, or push notifications.',
  },
  {
    q: 'Can I cancel or extend a reservation?',
    a: 'Yes. Upcoming bookings can be cancelled cleanly before check-in. Active bookings can be extended provided the next interval on that bay has no conflicting reservation.',
  },
];

export const HowItWorksPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const setUser = useSmartParkStore((s) => s.setUser);
  const pushToast = useSmartParkStore((s) => s.pushToast);
  const navigate = useNavigate();
  const [openIdx, setOpenIdx] = useState<number | null>(0);
  const [replaying, setReplaying] = useState(false);

  const replayTour = async () => {
    if (!user) {
      navigate('/login');
      return;
    }
    setReplaying(true);
    try {
      const res = await apiFetch<{ user: typeof user }>('/api/profile', {
        method: 'PATCH',
        body: JSON.stringify({ preferences: { onboarding_completed: false } }),
      });
      setUser(res.user);
      pushToast({ type: 'info', title: 'Onboarding tour queued' });
      navigate(user.role === 'attendant' ? '/ops' : '/app');
    } catch {
      navigate(user.role === 'attendant' ? '/ops' : '/app');
    } finally {
      setReplaying(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)]">
      <header className="h-14 border-b border-[var(--sp-border)] bg-[var(--sp-surface)] px-4 sm:px-6 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2 text-sm font-display font-bold">
          <ArrowLeft className="h-4 w-4" />
          <span>SmartPark</span>
        </Link>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Link to="/transparency">
            <Button size="sm" variant="ghost">Transparency</Button>
          </Link>
          <Button
            size="sm"
            variant="primary"
            onClick={() => navigate(user ? (user.role === 'attendant' ? '/ops' : '/app') : '/login')}
          >
            {user ? 'Back to Portal' : 'Sign In'}
          </Button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-extrabold">How SmartPark Works &amp; FAQ</h1>
            <p className="text-sm text-[var(--sp-text-muted)] mt-1">
              Guides for drivers and gate attendants, keyboard shortcuts, and answers to common questions.
            </p>
          </div>
          {user && (
            <Button size="sm" variant="secondary" loading={replaying} onClick={replayTour}>
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Replay Onboarding Tour</span>
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="p-5 space-y-2.5 text-xs">
            <h2 className="text-sm font-bold text-[#168BFF]">Driver Flow (3 Steps)</h2>
            <ol className="list-decimal list-inside space-y-1.5 text-[var(--sp-text-muted)]">
              <li>Select your vehicle, time window, and destination on Reserve Slot.</li>
              <li>Pick one of the top 3 scored suggestions or choose any compatible green bay in 3D.</li>
              <li>Check your booking detail or Find My Car once the gate attendant logs entry.</li>
            </ol>
          </Card>

          <Card className="p-5 space-y-2.5 text-xs">
            <h2 className="text-sm font-bold text-[#0D9488] dark:text-[#16C7B7]">
              Attendant Flow (3 Steps)
            </h2>
            <ol className="list-decimal list-inside space-y-1.5 text-[var(--sp-text-muted)]">
              <li>Review incoming bookings on the Attendant Console Arrivals Queue.</li>
              <li>Click Record Entry when the vehicle arrives at the booth to start the visit.</li>
              <li>Spot overstays in Inside Now and click Record Exit when the driver departs.</li>
            </ol>
          </Card>
        </div>

        <section className="space-y-3">
          <h2 className="text-lg font-bold font-display flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-[#168BFF]" />
            <span>Frequently Asked Questions</span>
          </h2>
          <div className="space-y-2">
            {FAQ_ITEMS.map((item, idx) => {
              const open = openIdx === idx;
              return (
                <Card key={item.q} className="p-0 overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenIdx(open ? null : idx)}
                    className="w-full px-4 py-3.5 text-left flex items-center justify-between gap-3 hover:bg-[var(--sp-surface-elevated)] transition-colors"
                  >
                    <span className="text-sm font-semibold">{item.q}</span>
                    <ChevronDown
                      className={`h-4 w-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
                    />
                  </button>
                  {open && (
                    <div className="px-4 pb-4 text-xs text-[var(--sp-text-muted)] leading-relaxed border-t border-[var(--sp-border)] pt-3">
                      {item.a}
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        </section>

        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-[#168BFF]" />
            <span>Keyboard Shortcuts</span>
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
            <div className="flex justify-between py-1 border-b border-[var(--sp-border)]">
              <span className="text-[var(--sp-text-muted)]">Global Search (Attendant Console)</span>
              <kbd className="font-mono font-bold">/</kbd>
            </div>
            <div className="flex justify-between py-1 border-b border-[var(--sp-border)]">
              <span className="text-[var(--sp-text-muted)]">3D Presets (Iso / Top / Street / Reset)</span>
              <kbd className="font-mono font-bold">1 / 2 / 3 / R</kbd>
            </div>
            <div className="flex justify-between py-1 border-b border-[var(--sp-border)]">
              <span className="text-[var(--sp-text-muted)]">Pan 3D Camera</span>
              <kbd className="font-mono font-bold">Arrow keys</kbd>
            </div>
            <div className="flex justify-between py-1 border-b border-[var(--sp-border)]">
              <span className="text-[var(--sp-text-muted)]">Close Modal / Drawer / Tooltip</span>
              <kbd className="font-mono font-bold">Esc</kbd>
            </div>
          </div>
          <p className="text-[11px] text-[var(--sp-text-muted)] pt-1">
            Campus Operations Demo Desk: Gate Booth #1 (North Gate) · Demonstration Support Channel Only
          </p>
        </Card>
      </main>
    </div>
  );
};

export const TransparencyPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const navigate = useNavigate();

  const matrix = [
    {
      area: 'Reservations & Conflict Detection',
      status: 'Real Local Records',
      detail:
        'Persisted in server-side JSON storage (data/smartpark-db.json) with strict [start_at, end_at) overlap checks.',
    },
    {
      area: 'Occupancy & Vehicle Inside Status',
      status: 'Manual Attendant Entry',
      detail:
        'Updated strictly when an attendant clicks Record Entry, Record Exit, or toggles a manual bay override.',
    },
    {
      area: 'Parking Sensors, Cameras, ANPR & GPS',
      status: 'Not Used',
      detail:
        'SmartPark makes zero claims of hardware sensors, automatic license plate readers, or live GPS location tracking.',
    },
    {
      area: 'Authentication & Role Isolation',
      status: 'Demo Authentication',
      detail:
        'Seeded demo accounts hashed with per-user scrypt salts, signed HttpOnly session cookies, and server-side RBAC.',
    },
    {
      area: 'In-App Reminders',
      status: 'In-App Only',
      detail:
        'Notification bell alerts appear solely inside the SmartPark browser session; no SMS, email, or push messages are sent.',
    },
    {
      area: 'Smart Suggestions Scoring',
      status: 'Deterministic Math',
      detail:
        'Transparent weighted formula combining distance to chosen campus building, vehicle compatibility, EV priority, and favourites.',
    },
    {
      area: 'AI Parking Assistant',
      status: 'Gemini API or Mock Fallback',
      detail:
        'Calls @google/genai server-side when GEMINI_API_KEY is configured; otherwise transparently labels itself as Mock Mode.',
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)]">
      <header className="h-14 border-b border-[var(--sp-border)] bg-[var(--sp-surface)] px-4 sm:px-6 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2 text-sm font-display font-bold">
          <ArrowLeft className="h-4 w-4" />
          <span>SmartPark</span>
        </Link>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Link to="/how-it-works">
            <Button size="sm" variant="ghost">Help &amp; FAQ</Button>
          </Link>
          <Button
            size="sm"
            variant="primary"
            onClick={() => navigate(user ? (user.role === 'attendant' ? '/ops' : '/app') : '/login')}
          >
            {user ? 'Back to Portal' : 'Sign In'}
          </Button>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-[#0D9488] dark:text-[#16C7B7] font-semibold">
            <ShieldCheck className="h-4 w-4" />
            <span>HONESTY &amp; ARCHITECTURE TRANSPARENCY</span>
          </div>
          <h1 className="font-display text-3xl font-extrabold">What&apos;s Real vs Simulated</h1>
          <p className="text-sm text-[var(--sp-text-muted)]">
            Every feature in SmartPark documents clearly whether it operates on persisted app records,
            manual attendant input, deterministic math, or demo defaults.
          </p>
        </div>

        <Card className="p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--sp-surface-elevated)] border-b border-[var(--sp-border)] text-[var(--sp-text-muted)]">
                <tr>
                  <th className="px-4 py-3">Capability</th>
                  <th className="px-4 py-3">Mode</th>
                  <th className="px-4 py-3">How It Works</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--sp-border)]">
                {matrix.map((row) => (
                  <tr key={row.area}>
                    <td className="px-4 py-3 font-semibold text-[var(--sp-text)]">{row.area}</td>
                    <td className="px-4 py-3 font-mono font-semibold text-[#168BFF] whitespace-nowrap">
                      {row.status}
                    </td>
                    <td className="px-4 py-3 text-[var(--sp-text-muted)] leading-relaxed">
                      {row.detail}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        <Card className="p-5 flex items-start gap-3 text-xs">
          <CheckCircle2 className="h-4 w-4 text-[#0D9488] shrink-0 mt-0.5" />
          <p className="text-[var(--sp-text-muted)] leading-relaxed">
            Driver map endpoints strip all other users&apos; names, license plates, vehicle IDs, and
            reservation IDs on the Express server before sending JSON to the browser, so public and
            driver views never receive private operational records.
          </p>
        </Card>
      </main>
    </div>
  );
};

export const ForbiddenPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const navigate = useNavigate();

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)] flex items-center justify-center p-6">
      <Card className="max-w-md w-full p-8 text-center space-y-4">
        <div className="mx-auto h-12 w-12 rounded-full bg-red-500/15 text-red-500 flex items-center justify-center">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <p className="font-mono text-xs text-red-500 font-bold">HTTP 403 · ACCESS RESTRICTED</p>
        <h1 className="font-display text-2xl font-extrabold">Attendant Clearance Required</h1>
        <p className="text-xs text-[var(--sp-text-muted)] leading-relaxed">
          Your signed-in role ({user?.role ?? 'guest'}) does not have permission to open the
          Attendant Operations Console.
        </p>
        <div className="flex items-center justify-center gap-3 pt-2">
          <Button
            variant="primary"
            onClick={() => navigate(user?.role === 'driver' ? '/app' : '/login')}
          >
            {user?.role === 'driver' ? 'Return to Driver Portal' : 'Sign In'}
          </Button>
          <Button variant="secondary" onClick={() => navigate('/')}>
            Landing Page
          </Button>
        </div>
      </Card>
    </div>
  );
};

export const NotFoundPage: React.FC = () => {
  const navigate = useNavigate();
  const user = useSmartParkStore((s) => s.user);

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)] flex items-center justify-center p-6">
      <Card className="max-w-md w-full p-8 text-center space-y-4">
        <svg
          viewBox="0 0 180 96"
          className="mx-auto w-44 h-24 text-[var(--sp-text-muted)]"
          aria-hidden="true"
        >
          <rect
            x="16"
            y="14"
            width="148"
            height="68"
            rx="10"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeDasharray="8 6"
          />
          <text
            x="90"
            y="55"
            textAnchor="middle"
            fill="currentColor"
            fontSize="20"
            fontFamily="monospace"
            fontWeight="bold"
          >
            BAY 404
          </text>
        </svg>
        <h1 className="font-display text-2xl font-extrabold">This spot does not exist</h1>
        <p className="text-xs text-[var(--sp-text-muted)]">
          The route you requested isn&apos;t mapped in SmartPark. Let&apos;s steer you back to an
          open bay.
        </p>
        <div className="flex items-center justify-center gap-3 pt-1">
          <Button
            variant="primary"
            onClick={() =>
              navigate(user ? (user.role === 'attendant' ? '/ops' : '/app') : '/')
            }
          >
            Back to SmartPark
          </Button>
          <Button variant="secondary" onClick={() => navigate('/explore')}>
            Explore Map
          </Button>
        </div>
      </Card>
    </div>
  );
};

export const OfflinePage: React.FC = () => {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)] flex items-center justify-center p-6">
      <Card className="max-w-md w-full p-8 text-center space-y-4">
        <div className="mx-auto h-12 w-12 rounded-full bg-amber-500/15 text-amber-500 flex items-center justify-center">
          <WifiOff className="h-6 w-6" />
        </div>
        <h1 className="font-display text-2xl font-extrabold">Connection Unavailable</h1>
        <p className="text-xs text-[var(--sp-text-muted)]">
          Your browser appears to be offline. Reconnect to sync live reservations and bay records.
        </p>
        <div className="flex items-center justify-center gap-3">
          <Button variant="primary" onClick={() => window.location.reload()}>
            <RefreshCw className="h-4 w-4" />
            <span>Retry Connection</span>
          </Button>
          <Button variant="secondary" onClick={() => navigate('/')}>
            Home
          </Button>
        </div>
      </Card>
    </div>
  );
};

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('SmartPark ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[var(--sp-bg)] text-[var(--sp-text)] flex items-center justify-center p-6">
          <Card className="max-w-md w-full p-8 text-center space-y-4">
            <div className="mx-auto h-12 w-12 rounded-full bg-red-500/15 text-red-500 flex items-center justify-center">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h1 className="font-display text-xl font-extrabold">Something went wrong</h1>
            <p className="text-xs text-[var(--sp-text-muted)]">{this.state.message}</p>
            <Button
              variant="primary"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.assign('/');
              }}
            >
              Reload SmartPark
            </Button>
          </Card>
        </div>
      );
    }
    return this.props.children;
  }
}
