import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bell,
  CheckCheck,
  ChevronDown,
  HelpCircle,
  LogOut,
  MapPin,
  Moon,
  Settings,
  Sun,
  User as UserIcon,
} from 'lucide-react';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { apiFetch } from '../../lib/api';
import { formatCampusTime } from '../../shared/parking';
import { Avatar, Button, ConfirmDialog } from '../ui/Primitives';

export const ThemeToggle: React.FC<{ className?: string }> = ({ className = '' }) => {
  const resolvedDark = useSmartParkStore((s) => s.resolvedDark);
  const toggleDarkLight = useSmartParkStore((s) => s.toggleDarkLight);

  return (
    <button
      type="button"
      onClick={toggleDarkLight}
      aria-label={resolvedDark ? 'Switch to light mode' : 'Switch to dark mode'}
      title={resolvedDark ? 'Switch to light mode' : 'Switch to dark mode'}
      className={`relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)] transition-colors shrink-0 ${className}`}
    >
      <Sun
        className={`h-4 w-4 transition-all duration-300 ${
          resolvedDark ? 'rotate-0 scale-100 opacity-100 text-amber-400' : '-rotate-90 scale-0 opacity-0 absolute'
        }`}
      />
      <Moon
        className={`h-4 w-4 transition-all duration-300 ${
          resolvedDark ? 'rotate-90 scale-0 opacity-0 absolute' : 'rotate-0 scale-100 opacity-100 text-slate-700'
        }`}
      />
    </button>
  );
};

export const NotificationBell: React.FC = () => {
  const notifications = useSmartParkStore((s) => s.notifications);
  const markRead = useSmartParkStore((s) => s.markNotificationRead);
  const markAllRead = useSmartParkStore((s) => s.markAllNotificationsRead);
  const flyToSlot = useSmartParkStore((s) => s.flyToSlot);

  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  const unread = notifications.filter((n) => !n.read_at);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (open && containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`Notifications (${unread.length} unread)`}
        aria-expanded={open}
        className="relative inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)] transition-colors shrink-0"
      >
        <Bell className={`h-4 w-4 ${unread.length > 0 ? 'animate-bell-wiggle text-[#168BFF]' : ''}`} />
        {unread.length > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-[#168BFF] text-white text-[10px] font-bold font-mono flex items-center justify-center">
            {unread.length > 9 ? '9+' : unread.length}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 sp-card shadow-xl z-50 overflow-hidden">
          <div className="px-4 py-3 border-b border-[var(--sp-border)] flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[var(--sp-text)]">In-app Reminders</h3>
              <p className="text-[11px] text-[var(--sp-text-muted)]">
                Reminders appear inside SmartPark only. No SMS or push sent.
              </p>
            </div>
            {unread.length > 0 && (
              <button
                type="button"
                onClick={() => markAllRead()}
                className="text-xs font-semibold text-[#168BFF] hover:underline flex items-center gap-1 shrink-0"
              >
                <CheckCheck className="h-3.5 w-3.5" />
                Mark all
              </button>
            )}
          </div>

          <div className="max-h-72 overflow-y-auto divide-y divide-[var(--sp-border)]">
            {notifications.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--sp-text-muted)]">
                No reminders yet.
              </div>
            ) : (
              notifications.slice(0, 6).map((n) => (
                <div
                  key={n.id}
                  className={`p-3.5 text-xs transition-colors ${
                    n.read_at ? 'opacity-75' : 'bg-[#168BFF]/5'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-semibold text-[var(--sp-text)]">{n.title}</p>
                    <span className="font-mono text-[11px] text-[var(--sp-text-muted)] shrink-0">
                      {formatCampusTime(n.created_at)}
                    </span>
                  </div>
                  <p className="text-[var(--sp-text-muted)] mt-1">{n.message}</p>
                  <div className="flex items-center gap-3 mt-2">
                    {n.slot_id && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpen(false);
                          navigate('/app');
                          setTimeout(() => flyToSlot(n.slot_id!), 120);
                        }}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#168BFF] hover:underline"
                      >
                        <MapPin className="h-3 w-3" />
                        Show on map
                      </button>
                    )}
                    {!n.read_at && (
                      <button
                        type="button"
                        onClick={() => markRead(n.id)}
                        className="text-[11px] font-medium text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="px-4 py-2.5 border-t border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] flex justify-between items-center">
            <Link
              to="/app/notifications"
              onClick={() => setOpen(false)}
              className="text-xs font-semibold text-[#168BFF] hover:underline"
            >
              View all reminders
            </Link>
            <Link
              to="/app/settings"
              onClick={() => setOpen(false)}
              className="text-xs text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]"
            >
              Lead times
            </Link>
          </div>
        </div>
      )}
    </div>
  );
};

export const UserMenu: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const isFirebaseAdmin = useSmartParkStore((s) => s.isFirebaseAdmin);
  const switchPortalRole = useSmartParkStore((s) => s.switchPortalRole);
  const logout = useSmartParkStore((s) => s.logout);
  const [open, setOpen] = useState(false);
  const [confirmExitOpen, setConfirmExitOpen] = useState(false);
  const [shiftSummary, setShiftSummary] = useState<{ entries: number; exits: number } | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (open && menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!user) return null;
  const base = user.role === 'attendant' ? '/ops' : '/app';

  const handleSignOutClick = async () => {
    setOpen(false);
    if (user.role === 'attendant') {
      try {
        const res = await apiFetch<{
          shift: { entries_recorded: number; exits_recorded: number };
        }>('/api/ops/shift');
        setShiftSummary({
          entries: res.shift.entries_recorded,
          exits: res.shift.exits_recorded,
        });
      } catch {
        setShiftSummary({ entries: 0, exits: 0 });
      }
      setConfirmExitOpen(true);
    } else {
      setSigningOut(true);
      await logout('signed_out');
      setSigningOut(false);
      navigate('/logout', { replace: true });
    }
  };

  const confirmAttendantLogout = async () => {
    setSigningOut(true);
    await logout('signed_out');
    setSigningOut(false);
    setConfirmExitOpen(false);
    navigate('/logout', { replace: true });
  };

  return (
    <>
      <div ref={menuRef} className="relative">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-haspopup="menu"
          className="inline-flex items-center gap-2 rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface)] px-2 py-1.5 hover:bg-[var(--sp-surface-elevated)] transition-colors shrink-0"
        >
          <Avatar
            name={user.display_name}
            colour={user.avatar_colour}
            avatarUrl={user.avatar_url}
            size="sm"
          />
          <span className="hidden sm:inline text-xs font-semibold text-[var(--sp-text)] max-w-[110px] truncate">
            {user.display_name.split(' ')[0]}
          </span>
          <ChevronDown className="h-3.5 w-3.5 text-[var(--sp-text-muted)]" />
        </button>

        {open && (
          <div
            role="menu"
            className="absolute right-0 mt-2 w-60 sp-card shadow-xl z-50 overflow-hidden py-1"
          >
            <div className="px-4 py-3 border-b border-[var(--sp-border)]">
              <p className="text-sm font-bold text-[var(--sp-text)] truncate">{user.display_name}</p>
              <p className="text-xs text-[var(--sp-text-muted)] truncate">{user.email}</p>
              <p className="text-[11px] font-semibold mt-1 text-[#168BFF]">
                {user.role === 'attendant' ? 'Attendant Console' : 'Driver Account'}
              </p>
            </div>

            <div className="py-1">
              <Link
                role="menuitem"
                to={`${base}/profile`}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2 text-sm text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)]"
              >
                <UserIcon className="h-4 w-4 text-[var(--sp-text-muted)]" />
                <span>Profile</span>
              </Link>
              <Link
                role="menuitem"
                to={`${base}/settings`}
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2 text-sm text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)]"
              >
                <Settings className="h-4 w-4 text-[var(--sp-text-muted)]" />
                <span>Settings</span>
              </Link>
              <Link
                role="menuitem"
                to="/how-it-works"
                onClick={() => setOpen(false)}
                className="flex items-center gap-2.5 px-4 py-2 text-sm text-[var(--sp-text)] hover:bg-[var(--sp-surface-elevated)]"
              >
                <HelpCircle className="h-4 w-4 text-[var(--sp-text-muted)]" />
                <span>Help & FAQ</span>
              </Link>
              {isFirebaseAdmin && (
                <button
                  role="menuitem"
                  type="button"
                  onClick={async () => {
                    setOpen(false);
                    const nextRole = user.role === 'attendant' ? 'driver' : 'attendant';
                    await switchPortalRole(nextRole);
                    navigate(nextRole === 'attendant' ? '/ops' : '/app', { replace: true });
                  }}
                  className="w-full flex items-center gap-2.5 px-4 py-2 text-sm font-semibold text-[#168BFF] hover:bg-[var(--sp-surface-elevated)] text-left"
                >
                  <UserIcon className="h-4 w-4" />
                  <span>
                    {user.role === 'attendant' ? 'Switch to Driver Portal' : 'Switch to Attendant Console'}
                  </span>
                </button>
              )}
            </div>

            <div className="border-t border-[var(--sp-border)] pt-1">
              <button
                role="menuitem"
                type="button"
                onClick={handleSignOutClick}
                className="w-full flex items-center gap-2.5 px-4 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-500/10 text-left"
              >
                <LogOut className="h-4 w-4" />
                <span>Sign out</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmExitOpen}
        onClose={() => setConfirmExitOpen(false)}
        onConfirm={confirmAttendantLogout}
        title="Sign out of Attendant Console"
        message={`You recorded ${shiftSummary?.entries ?? 0} entries and ${shiftSummary?.exits ?? 0} exits in recent shift activity. Confirm sign out?`}
        confirmLabel="Sign out"
        loading={signingOut}
      />
    </>
  );
};
