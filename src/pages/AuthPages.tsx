import React, { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { z } from 'zod';
import { AlertCircle, ArrowLeft, CheckCircle2, Lock, ShieldCheck } from 'lucide-react';
import { apiFetch, ApiError, setDemoSessionToken } from '../lib/api';
import { useSmartParkStore } from '../store/useSmartParkStore';
import { Profile, UserRole } from '../shared/parking';
import { ParkingSceneCanvas } from '../three/ParkingSceneCanvas';
import { ThemeToggle } from '../components/layout/TopControls';
import { Button, FormField, Input, PasswordInput } from '../components/ui/Primitives';

const loginFormSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.'),
  password: z.string().min(1, 'Password is required.'),
});

export const LoginPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const authReady = useSmartParkStore((s) => s.authReady);
  const setUser = useSmartParkStore((s) => s.setUser);
  const signInWithGoogle = useSmartParkStore((s) => s.signInWithGoogle);
  const fetchDriverData = useSmartParkStore((s) => s.fetchDriverData);
  const pushToast = useSmartParkStore((s) => s.pushToast);

  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const [roleHint, setRoleHint] = useState<UserRole>('driver');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [barrierSuccess, setBarrierSuccess] = useState<UserRole | null>(null);

  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const t = window.setInterval(() => {
      setCooldownSeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [cooldownSeconds]);

  // Redirect already signed-in visitors
  if (authReady && user && !barrierSuccess) {
    const next = searchParams.get('next');
    const safeNext = next && next.startsWith('/') ? next : null;
    if (safeNext) return <Navigate to={safeNext} replace />;
    return <Navigate to={user.role === 'attendant' ? '/ops' : '/app'} replace />;
  }

  const expiredMsg =
    searchParams.get('reason') === 'expired'
      ? 'Your previous session expired. Sign in again to continue.'
      : null;

  const fillDemo = (demoEmail: string, demoPassword: string, targetRole: UserRole) => {
    setRoleHint(targetRole);
    setEmail(demoEmail);
    setPassword(demoPassword);
    setFieldErrors({});
    setServerError(null);
  };

  const completeRedirect = (role: UserRole) => {
    const next = searchParams.get('next');
    const safeNext = next && next.startsWith('/') ? next : null;
    if (safeNext) {
      navigate(safeNext, { replace: true });
    } else {
      navigate(role === 'attendant' ? '/ops' : '/app', { replace: true });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const parsed = loginFormSchema.safeParse({ email, password });
    if (!parsed.success) {
      const errs: { email?: string; password?: string } = {};
      for (const issue of parsed.error.issues) {
        if (issue.path[0] === 'email') errs.email = issue.message;
        if (issue.path[0] === 'password') errs.password = issue.message;
      }
      setFieldErrors(errs);
      if (errs.email) emailRef.current?.focus();
      else if (errs.password) passwordRef.current?.focus();
      return;
    }

    setFieldErrors({});
    setLoading(true);
    try {
      const res = await apiFetch<{ user: Profile; sessionToken?: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: parsed.data.email,
          password: parsed.data.password,
          rememberMe,
          roleHint,
        }),
      });
      setDemoSessionToken(res.sessionToken ?? null);
      setUser(res.user);
      if (res.user.role === 'driver') {
        fetchDriverData().catch(() => {});
      }
      pushToast({
        type: 'success',
        title: `Welcome, ${res.user.display_name}`,
        description:
          res.user.role === 'attendant' ? 'Attendant Console ready.' : 'Driver portal ready.',
      });
      setBarrierSuccess(res.user.role);
      window.setTimeout(() => completeRedirect(res.user.role), 650);
    } catch (err) {
      if (err instanceof ApiError) {
        setServerError(err.message);
        if (typeof err.data.retryAfterSeconds === 'number') {
          setCooldownSeconds(err.data.retryAfterSeconds);
        }
      } else {
        setServerError('Network error while signing in. Please retry.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setServerError(null);
    setGoogleLoading(true);
    try {
      const signedIn = await signInWithGoogle(roleHint);
      pushToast({
        type: 'success',
        title: `Welcome, ${signedIn.display_name}`,
        description:
          signedIn.role === 'attendant'
            ? 'Signed in with Google · Attendant Console ready.'
            : 'Signed in with Google · Driver portal ready.',
      });
      setBarrierSuccess(signedIn.role);
      window.setTimeout(() => completeRedirect(signedIn.role), 650);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setServerError(msg);
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const isAttendant = roleHint === 'attendant';

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[var(--sp-bg)]">
      {/* Left 3D Looping Campus Lot Scene */}
      <div className="hidden lg:block lg:col-span-6 xl:col-span-7 relative p-5">
        <div className="relative h-full w-full rounded-2xl overflow-hidden border border-[var(--sp-border)]">
          <ParkingSceneCanvas mode="login" className="w-full h-full" showHud={false} />
          <div className="absolute inset-0 bg-gradient-to-t from-[#071426]/90 via-[#071426]/20 to-transparent pointer-events-none" />
          <div className="absolute bottom-8 left-8 right-8 text-white pointer-events-none">
            <p className="text-xs font-semibold tracking-wide text-[#21D4FD]">
              SmartPark Campus Mobility
            </p>
            <h2 className="text-3xl font-extrabold font-display mt-2 max-w-lg">
              Reserve your bay ahead of arrival. Verify every stay on record.
            </h2>
            <p className="text-sm text-[#AAB8C8] mt-2 max-w-md">
              No live sensors or hidden tracking. Bay status is driven strictly by confirmed reservations and manual attendant gate records.
            </p>
          </div>
        </div>
      </div>

      {/* Right Auth Form Column */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between gap-4">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--sp-text)] hover:text-[#168BFF] transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back to home</span>
          </Link>
          <div className="flex items-center gap-3">
            <span className="text-sm font-extrabold font-display tracking-tight text-[var(--sp-text)]">
              SmartPark
            </span>
            <ThemeToggle />
          </div>
        </div>

        <div className="w-full max-w-md mx-auto my-8">
          {barrierSuccess ? (
            <div className="sp-card p-8 text-center space-y-4">
              <div className="mx-auto w-24 h-16 relative flex items-end justify-center">
                <div className="w-3 h-10 bg-slate-700 rounded-t" />
                <div className="h-2 w-20 bg-emerald-500 rounded origin-left -rotate-45 transition-transform duration-500" />
              </div>
              <h1 className="text-xl font-bold font-display text-[var(--sp-text)]">
                Gate cleared
              </h1>
              <p className="text-sm text-[var(--sp-text-muted)]">
                Opening your {barrierSuccess === 'attendant' ? 'Attendant Console' : 'Driver Portal'}...
              </p>
              <Button size="sm" variant="secondary" onClick={() => completeRedirect(barrierSuccess)}>
                Continue now
              </Button>
            </div>
          ) : (
            <div className="sp-card p-6 sm:p-8 shadow-sm">
              {/* Role Selector Hint */}
              <div
                role="tablist"
                aria-label="Account portal selector"
                className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--sp-surface-elevated)] border border-[var(--sp-border)] mb-6"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isAttendant}
                  onClick={() => setRoleHint('driver')}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                    !isAttendant
                      ? 'bg-[#168BFF] text-white shadow-sm'
                      : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  Driver
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isAttendant}
                  onClick={() => setRoleHint('attendant')}
                  className={`py-2 text-xs font-semibold rounded-md transition-colors ${
                    isAttendant
                      ? 'bg-[#0D9488] text-white shadow-sm'
                      : 'text-[var(--sp-text-muted)] hover:text-[var(--sp-text)]'
                  }`}
                >
                  Attendant
                </button>
              </div>

              <h1 className="text-2xl font-extrabold font-display text-[var(--sp-text)]">
                {isAttendant ? 'Attendant sign in' : 'Welcome back'}
              </h1>
              <p className="text-sm text-[var(--sp-text-muted)] mt-1">
                {isAttendant
                  ? 'Sign in to record gate entries, exits, and inspect arrivals.'
                  : 'Sign in to reserve bays, manage vehicles, and view reminders.'}
              </p>

              {(expiredMsg || serverError || location.state?.error) && (
                <div
                  role="alert"
                  aria-live="assertive"
                  className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-semibold">
                      {serverError || expiredMsg || location.state?.error}
                    </p>
                    {cooldownSeconds > 0 && (
                      <p className="font-mono mt-1">Cooldown remaining: {cooldownSeconds}s</p>
                    )}
                  </div>
                </div>
              )}

              <div className="mt-5">
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full justify-center gap-2.5 font-semibold"
                  loading={googleLoading}
                  disabled={loading || cooldownSeconds > 0}
                  onClick={handleGoogleSignIn}
                >
                  <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                    />
                  </svg>
                  <span>Continue with Google (Firebase)</span>
                </Button>
                <div className="relative my-4 flex items-center">
                  <div className="flex-grow border-t border-[var(--sp-border)]" />
                  <span className="mx-3 text-[11px] uppercase tracking-wider text-[var(--sp-text-muted)]">
                    or demo credentials
                  </span>
                  <div className="flex-grow border-t border-[var(--sp-border)]" />
                </div>
              </div>

              <form onSubmit={handleSubmit} noValidate className="space-y-4">
                <FormField label="Email address" htmlFor="login-email" error={fieldErrors.email} required>
                  <Input
                    ref={emailRef}
                    id="login-email"
                    type="email"
                    autoComplete="username"
                    placeholder="name@smartpark.demo"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    hasError={Boolean(fieldErrors.email)}
                  />
                </FormField>

                <FormField label="Password" htmlFor="login-password" error={fieldErrors.password} required>
                  <PasswordInput
                    id="login-password"
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    hasError={Boolean(fieldErrors.password)}
                  />
                </FormField>

                <div className="flex items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 text-[var(--sp-text-muted)] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-[var(--sp-border)] accent-[#168BFF]"
                    />
                    <span>Remember me</span>
                  </label>
                  <Link
                    to="/forgot-password"
                    className="font-semibold text-[#168BFF] hover:underline"
                  >
                    Forgot password?
                  </Link>
                </div>

                <Button
                  type="submit"
                  variant={isAttendant ? 'teal' : 'primary'}
                  className="w-full"
                  loading={loading}
                  disabled={cooldownSeconds > 0}
                >
                  {cooldownSeconds > 0 ? `Wait ${cooldownSeconds}s` : 'Sign in'}
                </Button>
              </form>

              {!isAttendant && (
                <p className="mt-4 text-center text-xs text-[var(--sp-text-muted)]">
                  New to campus parking?{' '}
                  <Link to="/register" className="font-semibold text-[#168BFF] hover:underline">
                    Create a driver account
                  </Link>
                </p>
              )}

              {/* Labelled Demo Authentication Helper */}
              <div className="mt-6 pt-5 border-t border-[var(--sp-border)]">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--sp-text)] mb-2">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#168BFF]" />
                  <span>Demo authentication: click to fill</span>
                </div>
                <p className="text-[11px] text-[var(--sp-text-muted)] mb-2.5">
                  Seeded test accounts only (not real campus credentials):
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => fillDemo('driver1@smartpark.demo', 'Driver@123', 'driver')}
                    className="px-2.5 py-2 rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] hover:border-[#168BFF] text-left transition-colors"
                  >
                    <p className="text-xs font-bold text-[var(--sp-text)]">Demo Driver 1</p>
                    <p className="text-[10px] font-mono text-[var(--sp-text-muted)] truncate">
                      driver1@smartpark.demo
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => fillDemo('driver2@smartpark.demo', 'Driver@123', 'driver')}
                    className="px-2.5 py-2 rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] hover:border-[#168BFF] text-left transition-colors"
                  >
                    <p className="text-xs font-bold text-[var(--sp-text)]">Demo Driver 2</p>
                    <p className="text-[10px] font-mono text-[var(--sp-text-muted)] truncate">
                      driver2@smartpark.demo
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => fillDemo('attendant@smartpark.demo', 'Staff@123', 'attendant')}
                    className="px-2.5 py-2 rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] hover:border-[#0D9488] text-left transition-colors"
                  >
                    <p className="text-xs font-bold text-[var(--sp-text)]">Demo Attendant</p>
                    <p className="text-[10px] font-mono text-[var(--sp-text-muted)] truncate">
                      attendant@smartpark.demo
                    </p>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        <p className="text-center text-xs text-[var(--sp-text-muted)]">
          Demo authentication is used in this project.{' '}
          <Link to="/transparency" className="underline hover:text-[var(--sp-text)]">
            What’s real vs simulated
          </Link>
        </p>
      </div>
    </div>
  );
};

export const RegisterPage: React.FC = () => {
  const user = useSmartParkStore((s) => s.user);
  const setUser = useSmartParkStore((s) => s.setUser);
  const signInWithGoogle = useSmartParkStore((s) => s.signInWithGoogle);
  const fetchDriverData = useSmartParkStore((s) => s.fetchDriverData);
  const navigate = useNavigate();

  const [fullName, setFullName] = useState('');
  const [campusId, setCampusId] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  if (user) {
    return <Navigate to={user.role === 'attendant' ? '/ops' : '/app'} replace />;
  }

  const strength = (() => {
    let s = 0;
    if (password.length >= 8) s++;
    if (/[A-Za-z]/.test(password) && /[0-9]/.test(password)) s++;
    if (/[^A-Za-z0-9]/.test(password) && password.length >= 10) s++;
    return s;
  })();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setServerError(null);
    const nextErrors: Record<string, string> = {};
    if (fullName.trim().length < 2) nextErrors.fullName = 'Full name is required.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) nextErrors.email = 'Valid email is required.';
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      nextErrors.password = 'Use at least 8 characters with a letter and a number.';
    }
    if (confirm !== password) nextErrors.confirm = 'Passwords do not match.';
    if (!acceptTerms) nextErrors.terms = 'Accept the campus parking terms to continue.';

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setErrors({});
    setLoading(true);
    try {
      const res = await apiFetch<{ user: Profile; sessionToken?: string }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          display_name: fullName.trim(),
          campus_id: campusId.trim(),
          email: email.trim(),
          phone: phone.trim(),
          password,
        }),
      });
      setDemoSessionToken(res.sessionToken ?? null);
      setUser(res.user);
      await fetchDriverData().catch(() => {});
      navigate('/app', { replace: true });
    } catch (err) {
      setServerError(err instanceof Error ? err.message : 'Unable to register.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] flex flex-col justify-between p-6">
      <div className="max-w-lg w-full mx-auto flex items-center justify-between">
        <Link to="/login" className="inline-flex items-center gap-2 text-sm font-semibold text-[var(--sp-text)]">
          <ArrowLeft className="h-4 w-4" />
          <span>Back to sign in</span>
        </Link>
        <ThemeToggle />
      </div>

      <div className="max-w-lg w-full mx-auto my-8 sp-card p-6 sm:p-8">
        <h1 className="text-2xl font-extrabold font-display text-[var(--sp-text)]">
          Create driver account
        </h1>
        <p className="text-xs text-[var(--sp-text-muted)] mt-1">
          Attendant accounts are provisioned by administrators only; public sign-up creates a Driver account.
        </p>

        {serverError && (
          <div role="alert" className="mt-4 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-300">
            {serverError}
          </div>
        )}

        <div className="mt-5">
          <Button
            type="button"
            variant="secondary"
            className="w-full justify-center gap-2.5 font-semibold"
            loading={googleLoading}
            disabled={loading}
            onClick={async () => {
              setServerError(null);
              setGoogleLoading(true);
              try {
                await signInWithGoogle('driver');
                navigate('/app', { replace: true });
              } catch (err) {
                const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
                if (!msg.includes('popup-closed-by-user')) setServerError(msg);
              } finally {
                setGoogleLoading(false);
              }
            }}
          >
            <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z" />
              <path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z" />
              <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z" />
            </svg>
            <span>Sign up with Google (Firebase)</span>
          </Button>
          <div className="relative my-4 flex items-center">
            <div className="flex-grow border-t border-[var(--sp-border)]" />
            <span className="mx-3 text-[11px] uppercase tracking-wider text-[var(--sp-text-muted)]">
              or demo registration
            </span>
            <div className="flex-grow border-t border-[var(--sp-border)]" />
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Full name" htmlFor="reg-name" error={errors.fullName} required>
              <Input
                id="reg-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                hasError={Boolean(errors.fullName)}
              />
            </FormField>
            <FormField label="Campus ID (optional)" htmlFor="reg-campus">
              <Input
                id="reg-campus"
                placeholder="e.g. SP-CS-2026-102"
                value={campusId}
                onChange={(e) => setCampusId(e.target.value)}
              />
            </FormField>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField label="Email address" htmlFor="reg-email" error={errors.email} required>
              <Input
                id="reg-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                hasError={Boolean(errors.email)}
              />
            </FormField>
            <FormField label="Phone (optional)" htmlFor="reg-phone">
              <Input
                id="reg-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </FormField>
          </div>

          <FormField label="Password" htmlFor="reg-password" error={errors.password} required>
            <PasswordInput
              id="reg-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              hasError={Boolean(errors.password)}
            />
            <div className="mt-2 flex items-center gap-1.5" aria-label="Password strength">
              {[1, 2, 3].map((lvl) => (
                <div
                  key={lvl}
                  className={`h-1.5 flex-1 rounded-full ${
                    strength >= lvl
                      ? strength === 3
                        ? 'bg-emerald-500'
                        : strength === 2
                          ? 'bg-[#168BFF]'
                          : 'bg-amber-500'
                      : 'bg-slate-200 dark:bg-slate-700'
                  }`}
                />
              ))}
              <span className="text-[11px] text-[var(--sp-text-muted)] ml-1">
                {strength === 3 ? 'Strong' : strength === 2 ? 'Good' : strength === 1 ? 'Fair' : 'Min 8 chars, letter + number'}
              </span>
            </div>
          </FormField>

          <FormField label="Confirm password" htmlFor="reg-confirm" error={errors.confirm} required>
            <PasswordInput
              id="reg-confirm"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              hasError={Boolean(errors.confirm)}
            />
          </FormField>

          <div>
            <label className="inline-flex items-start gap-2 text-xs text-[var(--sp-text-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={acceptTerms}
                onChange={(e) => setAcceptTerms(e.target.checked)}
                className="mt-0.5 accent-[#168BFF]"
              />
              <span>
                I understand SmartPark uses demo authentication and manual attendant gate records without live sensors.
              </span>
            </label>
            {errors.terms && <p className="text-xs text-red-500 mt-1">{errors.terms}</p>}
          </div>

          <Button type="submit" className="w-full" loading={loading}>
            Create account & sign in
          </Button>
        </form>
      </div>

      <p className="text-center text-xs text-[var(--sp-text-muted)]">
        Demo authentication is used in this project.
      </p>
    </div>
  );
};

export const ForgotPasswordPage: React.FC = () => {
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ message: string; demoResetPath: string } | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.includes('@')) {
      setError('Enter a valid email address.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ message: string; demoResetPath: string }>(
        '/api/auth/forgot-password',
        {
          method: 'POST',
          body: JSON.stringify({ email }),
        },
      );
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] flex flex-col justify-center p-6">
      <div className="max-w-md w-full mx-auto sp-card p-6 sm:p-8">
        <div className="flex items-center justify-between mb-4">
          <Link to="/login" className="text-xs font-semibold text-[#168BFF] hover:underline">
            Back to sign in
          </Link>
          <ThemeToggle />
        </div>
        <h1 className="text-xl font-bold font-display text-[var(--sp-text)]">Reset password</h1>
        <p className="text-xs text-[var(--sp-text-muted)] mt-1">
          Demo mode: no email is sent. A local reset link is prepared on screen.
        </p>

        {result ? (
          <div className="mt-5 space-y-4">
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-700 dark:text-emerald-300">
              {result.message}
            </div>
            <div className="rounded-lg border border-[var(--sp-border)] bg-[var(--sp-surface-elevated)] p-3 text-xs">
              <p className="font-semibold text-[var(--sp-text)] mb-1">Demo mode: no email is sent</p>
              <Link to={result.demoResetPath} className="text-[#168BFF] font-mono break-all underline">
                Open prepared reset link
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            <FormField label="Account email" htmlFor="fp-email" error={error ?? undefined} required>
              <Input
                id="fp-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="driver1@smartpark.demo"
              />
            </FormField>
            <Button type="submit" className="w-full" loading={loading}>
              Prepare reset link
            </Button>
          </form>
        )}
      </div>
    </div>
  );
};

export const ResetPasswordPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const navigate = useNavigate();

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
      setError('Password must be at least 8 characters and include a letter and number.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      await apiFetch('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      });
      setDone(true);
      setTimeout(() => navigate('/login', { replace: true }), 1500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] flex flex-col justify-center p-6">
      <div className="max-w-md w-full mx-auto sp-card p-6 sm:p-8">
        <div className="flex items-center justify-between mb-4">
          <span className="text-xs font-semibold text-[var(--sp-text-muted)]">Demo password reset</span>
          <ThemeToggle />
        </div>
        <h1 className="text-xl font-bold font-display text-[var(--sp-text)]">Choose new password</h1>
        {done ? (
          <div className="mt-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Password updated. Redirecting to sign in...</span>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {error && (
              <div role="alert" className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-600 dark:text-red-300">
                {error}
              </div>
            )}
            <FormField label="New password" htmlFor="rp-pass" required>
              <PasswordInput id="rp-pass" value={password} onChange={(e) => setPassword(e.target.value)} />
            </FormField>
            <FormField label="Confirm new password" htmlFor="rp-conf" required>
              <PasswordInput id="rp-conf" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            </FormField>
            <Button type="submit" className="w-full" loading={loading}>
              Update password
            </Button>
          </form>
        )}
      </div>
    </div>
  );
};

export const LogoutPage: React.FC = () => {
  const reason = useSmartParkStore((s) => s.sessionExpiredReason);

  return (
    <div className="min-h-screen bg-[var(--sp-bg)] flex flex-col justify-center items-center p-6">
      <div className="max-w-md w-full sp-card p-8 text-center space-y-5">
        <div className="mx-auto w-24 h-16 flex flex-col items-center justify-end">
          <div className="w-24 h-2 bg-red-500 rounded-full origin-left transition-transform duration-700" />
          <div className="w-3 h-9 bg-slate-700 rounded-b mt-0.5 self-start ml-2" />
        </div>
        <div className="mx-auto h-10 w-10 rounded-full bg-[var(--sp-surface-elevated)] border border-[var(--sp-border)] flex items-center justify-center text-[#168BFF]">
          <Lock className="h-5 w-5" />
        </div>
        <h1 className="text-2xl font-extrabold font-display text-[var(--sp-text)]">
          {reason === 'expired'
            ? 'Your session expired for security'
            : 'You have been signed out'}
        </h1>
        <p className="text-sm text-[var(--sp-text-muted)]">
          All private bookings, vehicle profiles, and cached reminders have been cleared from this browser session.
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
          <Link to="/login">
            <Button className="w-full sm:w-auto">Sign in again</Button>
          </Link>
          <Link to="/">
            <Button variant="secondary" className="w-full sm:w-auto">Back to home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
};
