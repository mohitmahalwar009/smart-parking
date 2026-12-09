import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useSmartParkStore } from '../../store/useSmartParkStore';
import { apiFetch, setDemoSessionToken } from '../../lib/api';
import { Button, Modal } from '../ui/Primitives';

export const SessionManager: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const logout = useSmartParkStore((s) => s.logout);
  const syncNotifications = useSmartParkStore((s) => s.syncNotifications);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const [warningOpen, setWarningOpen] = useState(false);
  const [countdown, setCountdown] = useState(60);
  const lastActivityRef = useRef<number>(Date.now());
  const navigate = useNavigate();
  const location = useLocation();

  // Multi-tab logout synchronization
  useEffect(() => {
    const handleRemoteLogout = async () => {
      if (useSmartParkStore.getState().user) {
        await logout('signed_out');
        navigate('/logout', { replace: true });
      }
    };

    let ch: BroadcastChannel | null = null;
    try {
      ch = new BroadcastChannel('smartpark_auth');
      ch.onmessage = (ev) => {
        if (ev.data?.type === 'logout') {
          handleRemoteLogout();
        }
      };
    } catch {
      // Fallback to storage event below
    }

    const onStorage = (e: StorageEvent) => {
      if (e.key === 'smartpark_logout_signal') {
        handleRemoteLogout();
      }
    };
    window.addEventListener('storage', onStorage);

    return () => {
      ch?.close();
      window.removeEventListener('storage', onStorage);
    };
  }, [logout, navigate]);

  // Driver reminder scheduler (stops automatically when logged out)
  useEffect(() => {
    if (!user || user.role !== 'driver') return;
    syncNotifications().catch(() => {});
    const timer = window.setInterval(() => {
      syncNotifications().catch(() => {});
    }, 45_000);
    return () => window.clearInterval(timer);
  }, [user, syncNotifications]);

  // Inactivity timeout: 30 min driver, 15 min attendant, with 60s warning modal
  useEffect(() => {
    if (!user) {
      setWarningOpen(false);
      return;
    }

    const timeoutMs = (user.role === 'attendant' ? 15 : 30) * 60_000;
    const warnAtMs = timeoutMs - 60_000;
    lastActivityRef.current = Date.now();

    const bump = () => {
      if (!warningOpen) {
        lastActivityRef.current = Date.now();
      }
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, bump, { passive: true }));

    const interval = window.setInterval(() => {
      const idleMs = Date.now() - lastActivityRef.current;
      if (idleMs >= timeoutMs) {
        setWarningOpen(false);
        const nextUrl = encodeURIComponent(location.pathname + location.search);
        logout('expired').then(() => {
          pushToast({
            type: 'info',
            title: 'Session expired',
            description: 'Please sign in again.',
          });
          navigate(`/login?next=${nextUrl}&reason=expired`, { replace: true });
        });
      } else if (idleMs >= warnAtMs) {
        const remaining = Math.max(1, Math.ceil((timeoutMs - idleMs) / 1000));
        setCountdown(remaining);
        setWarningOpen(true);
      }
    }, 1000);

    return () => {
      window.clearInterval(interval);
      events.forEach((ev) => window.removeEventListener(ev, bump));
    };
  }, [user, warningOpen, logout, navigate, location.pathname, location.search, pushToast]);

  const staySignedIn = async () => {
    lastActivityRef.current = Date.now();
    setWarningOpen(false);
    try {
      const res = await apiFetch<{ ok: boolean; sessionToken?: string }>('/api/auth/keepalive', {
        method: 'POST',
      });
      if (res.sessionToken) setDemoSessionToken(res.sessionToken);
    } catch {
      // ignore
    }
  };

  const signOutNow = async () => {
    setWarningOpen(false);
    await logout('signed_out');
    navigate('/logout', { replace: true });
  };

  return (
    <Modal
      open={warningOpen}
      onClose={staySignedIn}
      title="Your session is about to expire"
      description="For your security, inactive sessions end automatically."
      maxWidthClass="max-w-md"
    >
      <p className="text-sm text-[var(--sp-text)] mb-5">
        You will be signed out in{' '}
        <span className="font-mono font-bold text-[#168BFF]">{countdown}s</span> due to
        inactivity.
      </p>
      <div className="flex items-center justify-end gap-3">
        <Button variant="secondary" onClick={signOutNow}>
          Sign out now
        </Button>
        <Button variant="primary" onClick={staySignedIn}>
          Stay signed in
        </Button>
      </div>
    </Modal>
  );
};
