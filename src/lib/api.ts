import { auth } from './firebase';
import { FirebaseRepoError, dispatchFirebaseApi } from './firebaseRepo';

export class ApiError extends Error {
  public status: number;
  public data: Record<string, unknown>;

  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const DEMO_TOKEN_KEY = 'smartpark_demo_token';

export function getDemoSessionToken(): string | null {
  try {
    return sessionStorage.getItem(DEMO_TOKEN_KEY) || localStorage.getItem(DEMO_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setDemoSessionToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(DEMO_TOKEN_KEY, token);
      localStorage.setItem(DEMO_TOKEN_KEY, token);
    } else {
      sessionStorage.removeItem(DEMO_TOKEN_KEY);
      localStorage.removeItem(DEMO_TOKEN_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

const EXPRESS_ONLY_PREFIXES = [
  '/api/assistant',
  '/api/health',
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
];

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const pathname = new URL(url, 'http://localhost').pathname;
  const isExpressOnly = EXPRESS_ONLY_PREFIXES.some((p) => pathname.startsWith(p));

  if (!isExpressOnly && auth.currentUser) {
    try {
      return await dispatchFirebaseApi<T>(url, options);
    } catch (err) {
      if (err instanceof FirebaseRepoError) {
        throw new ApiError(err.message, err.status, err.data);
      }
      throw new ApiError(
        err instanceof Error ? err.message : 'Firebase request failed.',
        500,
      );
    }
  }

  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'SmartPark');

  if (auth.currentUser && !headers.has('Authorization')) {
    try {
      const idToken = await auth.currentUser.getIdToken();
      headers.set('Authorization', `Bearer ${idToken}`);
    } catch {
      // ignore token fetch error and proceed
    }
  } else if (!auth.currentUser && !headers.has('Authorization')) {
    const demoToken = getDemoSessionToken();
    if (demoToken) {
      headers.set('Authorization', `Bearer ${demoToken}`);
    }
  }

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  if (text) {
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { error: text };
    }
  }

  if (!res.ok) {
    const message =
      typeof json.error === 'string' && json.error
        ? json.error
        : `Request failed (${res.status})`;
    throw new ApiError(message, res.status, json);
  }

  return json as T;
}
