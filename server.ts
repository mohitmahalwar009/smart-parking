import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  DESTINATION_BUILDINGS,
  type Profile,
  type UserRole,
} from './src/shared/parking.ts';
import { isPostgresConfigured } from './server/db.ts';
import { DemoRepository } from './server/demoRepository.ts';
import { PostgresRepository } from './server/pgRepository.ts';
import { type AuthSessionUser, type ParkingRepository, RepoError } from './server/repository.ts';
import { defaultPreferences, hashPassword, verifyPassword } from './server/store.ts';

dotenv.config();

function resolveSessionSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const secretFile = path.resolve(process.cwd(), 'data', '.session-secret');
  try {
    if (fs.existsSync(secretFile)) {
      const existing = fs.readFileSync(secretFile, 'utf8').trim();
      if (existing.length >= 32) return existing;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const PORT = Number(process.env.PORT || 3000);
const SESSION_SECRET = resolveSessionSecret();
const COOKIE_NAME = 'sp_session';

const repo: ParkingRepository = isPostgresConfigured()
  ? new PostgresRepository()
  : new DemoRepository();

interface SessionPayload {
  uid: string;
  role: UserRole;
  iat: number;
  exp: number;
  remember: boolean;
}

function hashEmail(email: string): string {
  return crypto.createHash('sha256').update(email.trim().toLowerCase()).digest('hex');
}

function hashResetToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function stripAuthFields(u: AuthSessionUser): Profile {
  const { password_hash: _ph, min_token_iat: _m, ...profile } = u;
  return profile;
}

function signToken(payload: SessionPayload): string {
  const data = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token: string | undefined): SessionPayload | null {
  if (!token || !token.includes('.')) return null;
  const [data, sig] = token.split('.');
  if (!data || !sig) return null;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(data).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(data, 'base64url').toString('utf8')) as SessionPayload;
    if (!parsed.uid || !parsed.exp || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function extractToken(req: Request): string | undefined {
  const auth = req.headers.authorization;
  if (auth && auth.startsWith('Bearer ')) {
    return auth.slice(7).trim();
  }
  const cookies = parseCookies(req.headers.cookie);
  return cookies[COOKIE_NAME];
}

function setSessionCookie(res: Response, req: Request, token: string, remember: boolean): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const securePart = isHttps ? '; Secure' : '';
  const sameSitePart = isHttps ? '; SameSite=None; Partitioned' : '; SameSite=Lax';
  const maxAgePart = remember ? `; Max-Age=${7 * 24 * 60 * 60}` : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly${securePart}${sameSitePart}; Path=/${maxAgePart}`,
  );
}

function clearSessionCookie(res: Response, req: Request): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const securePart = isHttps ? '; Secure' : '';
  const sameSitePart = isHttps ? '; SameSite=None; Partitioned' : '; SameSite=Lax';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; HttpOnly${securePart}${sameSitePart}; Path=/; Max-Age=0`,
  );
}

let cachedFirebaseProjectId: string | null = null;
function getFirebaseProjectId(): string | null {
  if (cachedFirebaseProjectId) return cachedFirebaseProjectId;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (cfg.projectId) cachedFirebaseProjectId = cfg.projectId;
    }
  } catch {
    // ignore missing config
  }
  return cachedFirebaseProjectId;
}

let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedCerts && Date.now() < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
  );
  if (!resp.ok) return {};
  const certs = (await resp.json()) as Record<string, string>;
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600_000;
  cachedCerts = { certs, expiresAt: Date.now() + ttlMs };
  return certs;
}

async function verifyFirebaseIdToken(
  token: string,
): Promise<{ uid: string; email?: string; name?: string } | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      email?: string;
      name?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;
    if (payload.aud !== projectId || payload.iss !== `https://securetoken.google.com/${projectId}`) {
      return null;
    }
    if (!payload.sub || !payload.exp || payload.exp * 1000 <= Date.now()) return null;

    const certs = await getGooglePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    const valid = verifier.verify(cert, Buffer.from(parts[2], 'base64url'));
    if (!valid) return null;
    return { uid: payload.sub, email: payload.email, name: payload.name };
  } catch {
    return null;
  }
}

interface AuthedRequest extends Request {
  user?: AuthSessionUser;
  firebaseUser?: { uid: string; email?: string; name?: string };
  sessionPayload?: SessionPayload;
}

async function attachUser(req: AuthedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const token = extractToken(req);
    const payload = verifyToken(token);
    if (payload) {
      const user = await repo.findUserById(payload.uid);
      if (user) {
        const minIat = user.min_token_iat ?? (await repo.getMinTokenIat(user.id));
        if (!minIat || payload.iat >= minIat) {
          req.user = user;
          req.sessionPayload = payload;
        }
      }
    } else if (token && (req.path === '/assistant' || req.path === '/map')) {
      const fbUser = await verifyFirebaseIdToken(token);
      if (fbUser) req.firebaseUser = fbUser;
    }
    next();
  } catch (err) {
    next(err);
  }
}

function requireCsrfOnMutation(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
    const hasHeader = req.headers['x-requested-with'] === 'SmartPark';
    const origin = req.headers.origin;
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    let originMatchesHost = false;
    if (origin && host) {
      try {
        originMatchesHost = new URL(origin).host === host;
      } catch {
        originMatchesHost = false;
      }
    }
    if (!hasBearer && !hasHeader && !originMatchesHost) {
      res.status(403).json({ error: 'Missing required request verification header.' });
      return;
    }
  }
  next();
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  next();
}

function requireRole(role: UserRole) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    // Role always comes strictly from DB/server profile, never client input
    if (req.user.role !== role) {
      res.status(403).json({
        error:
          role === 'attendant'
            ? 'Attendant access only.'
            : 'Driver account required for this action.',
      });
      return;
    }
    next();
  };
}

type AsyncHandler = (req: AuthedRequest, res: Response, next: NextFunction) => Promise<void>;
const wrap =
  (fn: AsyncHandler) =>
  (req: AuthedRequest, res: Response, next: NextFunction): void => {
    fn(req, res, next).catch(next);
  };

export async function createSmartParkApp(options?: { attachFrontend?: boolean }) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', requireCsrfOnMutation, attachUser);

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, mode: repo.mode });
  });

  // --- AUTH ---
  app.get('/api/auth/me', (req: AuthedRequest, res: Response) => {
    if (!req.user) {
      res.json({ user: null, mode: repo.mode });
      return;
    }
    res.json({ user: stripAuthFields(req.user), mode: repo.mode });
  });

  app.post(
    '/api/auth/login',
    wrap(async (req: AuthedRequest, res: Response) => {
      const schema = z.object({
        email: z.string().trim().email('Enter a valid email address.'),
        password: z.string().min(1, 'Password is required.'),
        rememberMe: z.boolean().optional().default(true),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid credentials.' });
        return;
      }

      const normEmail = parsed.data.email.toLowerCase();
      const emailH = hashEmail(normEmail);
      const clientIp = req.ip ?? null;

      const lockRemaining = await repo.getLoginLockRemainingSeconds(emailH);
      if (lockRemaining > 0) {
        await repo.recordAuthEvent({ emailHash: emailH, event: 'login_locked', ip: clientIp });
        res.status(429).json({
          error: `Too many failed attempts. Try again in ${lockRemaining}s.`,
          retryAfterSeconds: lockRemaining,
        });
        return;
      }

      const user = await repo.findUserByEmail(normEmail);
      if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
        await repo.recordAuthEvent({
          userId: user?.id ?? null,
          emailHash: emailH,
          event: 'login_failed',
          ip: clientIp,
        });
        res.status(401).json({ error: 'Incorrect email or password.' });
        return;
      }

      if (user.disabled) {
        res.status(403).json({ error: 'This account has been disabled.' });
        return;
      }

      await repo.recordAuthEvent({
        userId: user.id,
        emailHash: emailH,
        event: 'login_success',
        ip: clientIp,
      });
      await repo.markLastSignIn(user.id);

      const ttlMs = (parsed.data.rememberMe ? 7 * 24 * 60 : 8 * 60) * 60_000;
      const token = signToken({
        uid: user.id,
        role: user.role,
        iat: Date.now(),
        exp: Date.now() + ttlMs,
        remember: parsed.data.rememberMe,
      });
      setSessionCookie(res, req, token, parsed.data.rememberMe);
      res.json({ user: stripAuthFields(user), mode: repo.mode, sessionToken: token });
    }),
  );

  app.post(
    '/api/auth/register',
    wrap(async (req: AuthedRequest, res: Response) => {
      const schema = z.object({
        display_name: z.string().trim().min(2, 'Full name must be at least 2 characters.').max(60),
        email: z.string().trim().email('Enter a valid email address.'),
        password: z
          .string()
          .min(8, 'Password must be at least 8 characters.')
          .regex(/[A-Za-z]/, 'Password must contain a letter.')
          .regex(/[0-9]/, 'Password must contain a number.'),
        phone: z.string().trim().max(24).optional().default(''),
        campus_id: z.string().trim().max(40).optional().default(''),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid registration data.' });
        return;
      }

      const normEmail = parsed.data.email.toLowerCase();
      // Public self-registration ALWAYS creates a 'driver' role; client role fields are ignored
      const created = await repo.createDriverAccount({
        display_name: parsed.data.display_name,
        email: normEmail,
        password_hash: hashPassword(parsed.data.password),
        phone: parsed.data.phone,
        campus_id: parsed.data.campus_id,
        preferences: defaultPreferences('driver'),
      });

      await repo.recordAuthEvent({
        userId: created.id,
        emailHash: hashEmail(normEmail),
        event: 'register',
        ip: req.ip ?? null,
      });

      const token = signToken({
        uid: created.id,
        role: 'driver',
        iat: Date.now(),
        exp: Date.now() + 7 * 24 * 60 * 60_000,
        remember: true,
      });
      setSessionCookie(res, req, token, true);
      res.status(201).json({ user: created, sessionToken: token });
    }),
  );

  app.post(
    '/api/auth/logout',
    wrap(async (req: AuthedRequest, res: Response) => {
      if (req.user) {
        await repo.recordAuthEvent({
          userId: req.user.id,
          emailHash: hashEmail(req.user.email),
          event: 'logout',
          ip: req.ip ?? null,
        });
      }
      clearSessionCookie(res, req);
      res.json({ ok: true });
    }),
  );

  app.post('/api/auth/keepalive', requireAuth, (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const remember = req.sessionPayload?.remember ?? true;
    const ttlMs = (remember ? 7 * 24 * 60 : 8 * 60) * 60_000;
    const token = signToken({
      uid: user.id,
      role: user.role,
      iat: Date.now(),
      exp: Date.now() + ttlMs,
      remember,
    });
    setSessionCookie(res, req, token, remember);
    res.json({ ok: true, sessionToken: token });
  });

  app.post(
    '/api/auth/forgot-password',
    wrap(async (req: AuthedRequest, res: Response) => {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Enter a valid email address.' });
        return;
      }
      const user = await repo.findUserByEmail(email);
      let demoResetPath: string;
      if (user) {
        const rawToken = crypto.randomBytes(16).toString('hex');
        const tokenHash = repo.mode === 'postgres' ? hashResetToken(rawToken) : rawToken;
        await repo.createResetToken(
          user.id,
          tokenHash,
          new Date(Date.now() + 30 * 60_000).toISOString(),
        );
        await repo.recordAuthEvent({
          userId: user.id,
          emailHash: hashEmail(email),
          event: 'password_reset_request',
          ip: req.ip ?? null,
        });
        demoResetPath = `/reset-password?token=${rawToken}`;
      } else {
        demoResetPath = `/reset-password?token=${crypto.randomBytes(16).toString('hex')}`;
      }
      res.json({
        ok: true,
        message: 'If an account exists, a reset link has been prepared.',
        demoResetPath,
      });
    }),
  );

  app.post(
    '/api/auth/reset-password',
    wrap(async (req: AuthedRequest, res: Response) => {
      const schema = z.object({
        token: z.string().min(8),
        password: z
          .string()
          .min(8, 'Password must be at least 8 characters.')
          .regex(/[A-Za-z]/, 'Password must contain a letter.')
          .regex(/[0-9]/, 'Password must contain a number.'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid reset input.' });
        return;
      }
      const tokenLookup =
        repo.mode === 'postgres' ? hashResetToken(parsed.data.token) : parsed.data.token;
      await repo.consumeResetToken(tokenLookup, hashPassword(parsed.data.password));
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/auth/change-password',
    requireAuth,
    wrap(async (req: AuthedRequest, res: Response) => {
      const schema = z.object({
        currentPassword: z.string().min(1, 'Current password is required.'),
        newPassword: z
          .string()
          .min(8, 'New password must be at least 8 characters.')
          .regex(/[A-Za-z]/, 'Password must contain a letter.')
          .regex(/[0-9]/, 'Password must contain a number.'),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid input.' });
        return;
      }
      const user = req.user!;
      if (!verifyPassword(parsed.data.currentPassword, user.password_hash)) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      await repo.updatePassword(user.id, hashPassword(parsed.data.newPassword));
      await repo.recordAuthEvent({
        userId: user.id,
        emailHash: hashEmail(user.email),
        event: 'password_change',
        ip: req.ip ?? null,
      });
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/auth/sign-out-all',
    requireAuth,
    wrap(async (req: AuthedRequest, res: Response) => {
      await repo.revokeAllSessions(req.user!.id, Date.now());
      clearSessionCookie(res, req);
      res.json({ ok: true });
    }),
  );

  // --- PROFILE & AUDIT ---
  app.patch(
    '/api/profile',
    requireAuth,
    wrap(async (req: AuthedRequest, res: Response) => {
      const user = req.user!;
      const {
        display_name,
        phone,
        campus_id,
        department,
        email,
        currentPassword,
        avatar_url,
        preferences,
      } = req.body ?? {};

      const patch: Parameters<ParkingRepository['updateProfile']>[1] = {};
      if (typeof display_name === 'string') {
        const trimmed = display_name.trim();
        if (trimmed.length < 2) {
          res.status(400).json({ error: 'Display name must be at least 2 characters.' });
          return;
        }
        patch.display_name = trimmed;
      }
      if (typeof phone === 'string') patch.phone = phone.trim().slice(0, 24);
      if (typeof campus_id === 'string' && user.role === 'driver') {
        patch.campus_id = campus_id.trim().slice(0, 40);
      }
      if (typeof department === 'string') patch.department = department.trim().slice(0, 80);

      if (typeof email === 'string' && email.trim().toLowerCase() !== user.email.toLowerCase()) {
        const nextEmail = email.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
          res.status(400).json({ error: 'Enter a valid email address.' });
          return;
        }
        if (!currentPassword || !verifyPassword(String(currentPassword), user.password_hash)) {
          res.status(400).json({ error: 'Re-enter your current password to change email.' });
          return;
        }
        patch.email = nextEmail;
      }

      if (avatar_url === null) {
        patch.avatar_url = null;
      } else if (typeof avatar_url === 'string') {
        if (!avatar_url.startsWith('data:image/') || avatar_url.length > 350_000) {
          res.status(400).json({ error: 'Avatar must be a cropped image under 250 KB.' });
          return;
        }
        patch.avatar_url = avatar_url;
      }

      if (preferences && typeof preferences === 'object') {
        patch.preferences = preferences;
      }

      const updated = await repo.updateProfile(user.id, patch);
      res.json({ user: updated });
    }),
  );

  app.get(
    '/api/profile/export',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const payload = await repo.exportDriverData(req.user!.id);
      res.json(payload);
    }),
  );

  app.delete(
    '/api/profile',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      if (req.body?.confirmText !== 'DELETE') {
        res.status(400).json({ error: 'Type DELETE to confirm account deletion.' });
        return;
      }
      await repo.deleteDriverAccount(req.user!.id);
      clearSessionCookie(res, req);
      res.json({ ok: true });
    }),
  );

  app.get(
    '/api/audit/mine',
    requireAuth,
    wrap(async (req: AuthedRequest, res: Response) => {
      const entries = await repo.getMyAudit(req.user!.id, req.user!.role);
      res.json({ audit: entries });
    }),
  );

  // --- MAP (SANITIZED BY ROLE) ---
  app.get(
    '/api/map',
    wrap(async (req: AuthedRequest, res: Response) => {
      const atParam = typeof req.query.at === 'string' ? req.query.at : undefined;
      const parsedMs = atParam ? new Date(atParam).getTime() : Date.now();
      const atMs = Number.isNaN(parsedMs) ? Date.now() : parsedMs;
      const viewer = req.user ? stripAuthFields(req.user) : undefined;
      const snap = await repo.getMapSnapshot(atMs, viewer);
      res.json({
        ...snap,
        buildings: DESTINATION_BUILDINGS,
      });
    }),
  );

  // --- DRIVER RESERVATIONS ---
  app.get(
    '/api/reservations',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const items = await repo.listDriverReservations(req.user!.id);
      res.json({ reservations: items });
    }),
  );

  app.get(
    '/api/reservations/:id',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const reservation = await repo.getDriverReservationById(req.user!.id, String(req.params.id));
      res.json({ reservation });
    }),
  );

  app.post(
    '/api/reservations/suggestions',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const { start_at, end_at, vehicle_id, destination_id, exclude_reservation_id } = req.body ?? {};
      if (!start_at || !end_at || new Date(end_at).getTime() <= new Date(start_at).getTime()) {
        res.status(400).json({ error: 'End time must be after start time.' });
        return;
      }
      const result = await repo.getSmartSuggestions(req.user!.id, {
        start_at,
        end_at,
        vehicle_id,
        destination_id,
        exclude_reservation_id,
      });
      res.json(result);
    }),
  );

  app.post(
    '/api/reservations',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const schema = z.object({
        slot_id: z.string().min(1, 'Select a parking slot.'),
        vehicle_id: z.string().nullable().optional(),
        start_at: z.string().min(1),
        end_at: z.string().min(1),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid booking input.' });
        return;
      }
      const reservation = await repo.createReservation(req.user!.id, parsed.data);
      res.status(201).json({ reservation });
    }),
  );

  app.patch(
    '/api/reservations/:id',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const reservation = await repo.modifyReservation(req.user!.id, String(req.params.id), {
        slot_id: typeof req.body?.slot_id === 'string' ? req.body.slot_id : undefined,
        start_at: typeof req.body?.start_at === 'string' ? req.body.start_at : undefined,
        end_at: typeof req.body?.end_at === 'string' ? req.body.end_at : undefined,
      });
      res.json({ reservation });
    }),
  );

  app.post(
    '/api/reservations/:id/cancel',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const reservation = await repo.cancelReservation(req.user!.id, String(req.params.id));
      res.json({ reservation });
    }),
  );

  // --- DRIVER VEHICLES ---
  app.get(
    '/api/vehicles',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const vehicles = await repo.listVehicles(req.user!.id);
      res.json({ vehicles });
    }),
  );

  const vehicleSchema = z.object({
    nickname: z.string().trim().min(2, 'Vehicle nickname is required.').max(40),
    type: z.enum(['hatchback', 'sedan', 'suv', 'motorbike', 'ev']),
    colour: z.string().regex(/^#[0-9A-Fa-f]{6}$/, 'Pick a valid hex colour.'),
    plate_number: z.string().trim().max(20).optional().default(''),
    accessibility_flag: z.boolean().optional().default(false),
  });

  app.post(
    '/api/vehicles',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const parsed = vehicleSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid vehicle data.' });
        return;
      }
      const vehicle = await repo.createVehicle(req.user!.id, parsed.data);
      res.status(201).json({ vehicle });
    }),
  );

  app.patch(
    '/api/vehicles/:id',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const parsed = vehicleSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message ?? 'Invalid vehicle data.' });
        return;
      }
      const vehicle = await repo.updateVehicle(req.user!.id, String(req.params.id), parsed.data);
      res.json({ vehicle });
    }),
  );

  app.delete(
    '/api/vehicles/:id',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      await repo.deleteVehicle(req.user!.id, String(req.params.id));
      res.json({ ok: true });
    }),
  );

  // --- DRIVER FAVOURITES ---
  app.get(
    '/api/favourites',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const favourites = await repo.listFavourites(req.user!.id);
      res.json({ favourites });
    }),
  );

  app.post(
    '/api/favourites/toggle',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const slot_id = typeof req.body?.slot_id === 'string' ? req.body.slot_id : null;
      const zone_id = typeof req.body?.zone_id === 'string' ? req.body.zone_id : null;
      const result = await repo.toggleFavourite(req.user!.id, { slot_id, zone_id });
      res.json(result);
    }),
  );

  // --- NOTIFICATIONS ---
  app.get(
    '/api/notifications',
    requireAuth,
    wrap(async (req: AuthedRequest, res: Response) => {
      const notifications = await repo.listNotifications(req.user!.id);
      res.json({ notifications });
    }),
  );

  app.post(
    '/api/notifications/sync',
    requireRole('driver'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const result = await repo.syncDriverNotifications(stripAuthFields(req.user!));
      res.json(result);
    }),
  );

  app.post(
    '/api/notifications/:id/read',
    requireAuth,
    wrap(async (req: AuthedRequest, res: Response) => {
      await repo.markNotificationRead(req.user!.id, String(req.params.id));
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/notifications/read-all',
    requireAuth,
    wrap(async (req: AuthedRequest, res: Response) => {
      await repo.markAllNotificationsRead(req.user!.id);
      res.json({ ok: true });
    }),
  );

  // --- ATTENDANT OPERATIONS (/api/ops/*) ---
  app.get(
    '/api/ops/board',
    requireRole('attendant'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const board = await repo.getOpsBoard(req.user!.id);
      res.json(board);
    }),
  );

  app.get(
    '/api/ops/reservations',
    requireRole('attendant'),
    wrap(async (_req: AuthedRequest, res: Response) => {
      const reservations = await repo.listOpsReservations();
      res.json({ reservations });
    }),
  );

  app.get(
    '/api/ops/history',
    requireRole('attendant'),
    wrap(async (_req: AuthedRequest, res: Response) => {
      const records = await repo.listOpsHistory();
      res.json({ records });
    }),
  );

  app.get(
    '/api/ops/find',
    requireRole('attendant'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const results = await repo.findOpsRecords(String(req.query.q ?? ''));
      res.json({ results });
    }),
  );

  app.post(
    '/api/ops/entry',
    requireRole('attendant'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const reservation_id = String(req.body?.reservation_id ?? '');
      if (!reservation_id) {
        res.status(400).json({ error: 'reservation_id is required.' });
        return;
      }
      const result = await repo.recordEntry(req.user!.id, {
        reservation_id,
        plate_number: typeof req.body?.plate_number === 'string' ? req.body.plate_number : undefined,
        vehicle_type: req.body?.vehicle_type,
      });
      res.status(201).json(result);
    }),
  );

  app.post(
    '/api/ops/exit',
    requireRole('attendant'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const reservation_id = String(req.body?.reservation_id ?? '');
      if (!reservation_id) {
        res.status(400).json({ error: 'reservation_id is required.' });
        return;
      }
      const result = await repo.recordExit(req.user!.id, reservation_id);
      res.json(result);
    }),
  );

  app.patch(
    '/api/ops/slots/:id',
    requireRole('attendant'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const blocked = Boolean(req.body?.manual_occupied ?? req.body?.is_blocked);
      const reason = typeof req.body?.blocked_reason === 'string' ? req.body.blocked_reason : null;
      const slot = await repo.toggleSlotBlocked(String(req.params.id), blocked, reason);
      res.json({ slot });
    }),
  );

  app.get(
    '/api/ops/shift',
    requireRole('attendant'),
    wrap(async (req: AuthedRequest, res: Response) => {
      const shift = await repo.getOpsShiftSummary(stripAuthFields(req.user!));
      res.json({ shift });
    }),
  );

  // --- DEMO RESET ---
  app.post(
    '/api/demo/reset',
    wrap(async (_req: AuthedRequest, res: Response) => {
      await repo.resetDemoData();
      res.json({ ok: true, mode: repo.mode, message: 'Demo dataset reset to initial seed.' });
    }),
  );

  // --- PARKING ASSISTANT (SERVER-SIDE GEMINI OR HONEST MOCK) ---
  app.post(
    '/api/assistant',
    wrap(async (req: AuthedRequest, res: Response) => {
      if (!req.user && !req.firebaseUser) {
        res.status(401).json({ error: 'Authentication required.' });
        return;
      }

      const prompt = String(req.body?.message ?? '').trim();
      if (!prompt) {
        res.status(400).json({ error: 'Enter a question for the assistant.' });
        return;
      }

      const fbCtx = req.firebaseUser && req.body?.firebaseContext ? req.body.firebaseContext : null;

      let zoneSummaries: string[] = [];
      let totalBays = 46;
      let freeBays = 0;
      let roleContext = '';

      if (fbCtx && Array.isArray(fbCtx.zones)) {
        const zList = fbCtx.zones as Array<{
          id: string;
          code: string;
          label: string;
          total: number;
          freeCount: number;
          sampleFreeLabels: string[];
        }>;
        zoneSummaries = zList.map((z) => `${z.code} (${z.label}): ${z.freeCount} free of ${z.total} bays`);
        totalBays = Number(fbCtx.stats?.total ?? 46);
        freeBays = Number(fbCtx.stats?.available ?? 0);
        const role = fbCtx.role === 'attendant' ? 'attendant' : 'driver';
        const dName = String(fbCtx.display_name || req.firebaseUser?.name || 'User');
        const mySlots = Array.isArray(fbCtx.mySlots) ? fbCtx.mySlots : [];
        roleContext =
          role === 'driver'
            ? `User is a driver (${dName}). Never reveal any other driver's personal data. Only discuss overall zone counts and the user's own bookings: ${JSON.stringify(mySlots)}.`
            : `User is an attendant (${dName}). Overstays: ${Number(fbCtx.overstaysCount ?? 0)}.`;
      } else {
        const viewer = req.user ? stripAuthFields(req.user) : undefined;
        const snap = await repo.getMapSnapshot(Date.now(), viewer);
        zoneSummaries = snap.zones.map((z) => {
          const zSlots = snap.slots.filter((s) => s.zone.id === z.id);
          const free = zSlots.filter((s) => s.state === 'available').length;
          return `${z.code} (${z.label}): ${free} free of ${zSlots.length} bays`;
        });
        totalBays = snap.stats.total;
        freeBays = snap.stats.available;
        roleContext =
          req.user!.role === 'driver'
            ? `User is a driver (${req.user!.display_name}). Never reveal any other driver's personal data. Only discuss overall zone counts and the user's own bookings: ${JSON.stringify(
                snap.slots
                  .filter((s) => s.is_mine)
                  .map((s) => ({
                    slot: s.slot.label,
                    zone: s.zone.code,
                    state: s.state,
                    reservation: s.reservation_summary,
                  })),
              )}.`
            : `User is an attendant (${req.user!.display_name}). Overstays: ${snap.slots.filter((s) => s.is_overstay).length}.`;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      const hasRealKey = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY' && apiKey.length > 12);

      if (!hasRealKey) {
        const q = prompt.toLowerCase();
        let reply = '';
        let flyToZoneId: string | null = null;
        let flyToSlotId: string | null = null;

        if (fbCtx && Array.isArray(fbCtx.zones)) {
          const zList = fbCtx.zones as Array<{
            id: string;
            code: string;
            freeCount: number;
            sampleFreeLabels: string[];
          }>;
          const byCode = (code: string) => zList.find((z) => z.code === code);
          const mySlots = (Array.isArray(fbCtx.mySlots) ? fbCtx.mySlots : []) as Array<{
            slotId: string;
            slotLabel: string;
            zoneCode: string;
            state: string;
          }>;
          if (q.includes('zone a') || q.includes('north')) {
            const z = byCode('Zone A');
            flyToZoneId = z?.id ?? null;
            reply = `Zone A currently has ${z?.freeCount ?? 0} available bays (${(z?.sampleFreeLabels ?? []).join(', ')}). Availability reflects reservations and manual attendant records.`;
          } else if (q.includes('zone b') || q.includes('innovation')) {
            const z = byCode('Zone B');
            flyToZoneId = z?.id ?? null;
            reply = `Zone B has ${z?.freeCount ?? 0} free bays (${(z?.sampleFreeLabels ?? []).join(', ')}).`;
          } else if (q.includes('zone c') || q.includes('library')) {
            const z = byCode('Zone C');
            flyToZoneId = z?.id ?? null;
            reply = `Zone C has ${z?.freeCount ?? 0} free bays (${(z?.sampleFreeLabels ?? []).join(', ')}).`;
          } else if (q.includes('zone d') || q.includes('bike') || q.includes('ev')) {
            const z = byCode('Zone D');
            const evLabels = Array.isArray(fbCtx.evFreeLabels) ? (fbCtx.evFreeLabels as string[]) : [];
            flyToZoneId = z?.id ?? null;
            reply = `Zone D has ${z?.freeCount ?? 0} free bays, and across campus there are free EV bays (${evLabels.join(', ')}).`;
          } else if (q.includes('my car') || q.includes('parked') || q.includes('where')) {
            const mine = mySlots.find((s) => s.state === 'occupied');
            if (mine) {
              flyToSlotId = mine.slotId;
              reply = `Your vehicle was recorded inside bay ${mine.slotLabel} (${mine.zoneCode}). Note: based on attendant entry records, not live GPS.`;
            } else if (mySlots[0]) {
              flyToSlotId = mySlots[0].slotId;
              reply = `No vehicle is currently recorded inside, but your reservation is for bay ${mySlots[0].slotLabel} (${mySlots[0].zoneCode}).`;
            } else {
              reply = 'You have no active parked vehicle or upcoming reservation right now.';
            }
          } else {
            reply = `Across all 4 zones, ${freeBays} of ${totalBays} bays are currently free. ${zoneSummaries.join('; ')}.`;
          }
          res.json({ mode: 'mock', reply, flyToZoneId, flyToSlotId });
          return;
        }

        const viewer = stripAuthFields(req.user!);
        const snap = await repo.getMapSnapshot(Date.now(), viewer);
        const byCode = (code: string) => snap.zones.find((z) => z.code === code);
        if (q.includes('zone a') || q.includes('north')) {
          const z = byCode('Zone A');
          const free = snap.slots.filter((s) => s.zone.code === 'Zone A' && s.state === 'available');
          flyToZoneId = z?.id ?? null;
          reply = `Zone A currently has ${free.length} available bays (${free.slice(0, 4).map((s) => s.slot.label).join(', ')}). Availability reflects reservations and manual attendant records.`;
        } else if (q.includes('zone b') || q.includes('innovation')) {
          const z = byCode('Zone B');
          const free = snap.slots.filter((s) => s.zone.code === 'Zone B' && s.state === 'available');
          flyToZoneId = z?.id ?? null;
          reply = `Zone B has ${free.length} free bays (${free.slice(0, 4).map((s) => s.slot.label).join(', ')}).`;
        } else if (q.includes('zone c') || q.includes('library')) {
          const z = byCode('Zone C');
          const free = snap.slots.filter((s) => s.zone.code === 'Zone C' && s.state === 'available');
          flyToZoneId = z?.id ?? null;
          reply = `Zone C has ${free.length} free bays (${free.slice(0, 4).map((s) => s.slot.label).join(', ')}).`;
        } else if (q.includes('zone d') || q.includes('bike') || q.includes('ev')) {
          const z = byCode('Zone D');
          const free = snap.slots.filter((s) => s.zone.code === 'Zone D' && s.state === 'available');
          const freeEv = snap.slots.filter((s) => s.slot.type === 'ev' && s.state === 'available');
          flyToZoneId = z?.id ?? null;
          reply = `Zone D has ${free.length} free bays, and across campus there are ${freeEv.length} free EV bays (${freeEv.slice(0, 4).map((s) => s.slot.label).join(', ')}).`;
        } else if (q.includes('my car') || q.includes('parked') || q.includes('where')) {
          const mine = snap.slots.find((s) => s.is_mine && s.state === 'occupied');
          if (mine) {
            flyToSlotId = mine.slot.id;
            reply = `Your vehicle was recorded inside bay ${mine.slot.label} (${mine.zone.code}). Note: based on attendant entry records, not live GPS.`;
          } else {
            const next = snap.slots.find((s) => s.is_mine);
            if (next) {
              flyToSlotId = next.slot.id;
              reply = `No vehicle is currently recorded inside, but your reservation is for bay ${next.slot.label} (${next.zone.code}).`;
            } else {
              reply = 'You have no active parked vehicle or upcoming reservation right now.';
            }
          }
        } else {
          reply = `Across all 4 zones, ${snap.stats.available} of ${snap.stats.total} bays are currently free. ${zoneSummaries.join('; ')}.`;
        }

        res.json({ mode: 'mock', reply, flyToZoneId, flyToSlotId });
        return;
      }

      try {
        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
        });

        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            systemInstruction: `You are SmartPark Assistant. Be concise (2-3 sentences max), honest, and strictly grounded in this facility snapshot. Never claim live sensors, cameras, or GPS exist—availability comes from reservations and manual attendant entry/exit. Zone summary: ${zoneSummaries.join(' | ')}. ${roleContext}`,
          },
        });
        res.json({
          mode: 'gemini',
          reply: response.text ?? 'Unable to generate a reply right now.',
          flyToZoneId: null,
          flyToSlotId: null,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gemini API error.';
        res.status(502).json({ error: msg });
      }
    }),
  );

  // Sanitized API error handler
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof RepoError) {
      res.status(err.status).json({ error: err.message, ...(err.extra ?? {}) });
      return;
    }
    console.error('Unhandled API error:', err);
    res.status(500).json({ error: 'An internal server error occurred.' });
  });

  // --- VITE / STATIC SERVING ---
  if (options?.attachFrontend !== false) {
    const isProduction =
      process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE);
    if (isProduction) {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: { middlewareMode: true },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    }
  }

  return app;
}

if (process.env.NODE_ENV !== 'test') {
  createSmartParkApp()
    .then((app) => {
      app.listen(PORT, '0.0.0.0', () => {
        console.log(`SmartPark server listening on http://localhost:${PORT} [mode=${repo.mode}]`);
      });
    })
    .catch((err) => {
      console.error('Failed to start SmartPark server:', err);
      process.exit(1);
    });
}
