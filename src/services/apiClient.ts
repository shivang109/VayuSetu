import type { User } from 'firebase/auth';
import { auth } from '../firebase/config';

const API_PATH_PREFIX = '/api/';

/**
 * Credentials must only ever be sent to this app's own backend. Anything that is not a same-origin
 * `/api/...` URL is refused so a bug or injected URL can never leak the Firebase ID token to a
 * third party.
 */
function assertOwnApiUrl(input: RequestInfo | URL): void {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw, window.location.origin);
  if (url.origin !== window.location.origin || !url.pathname.startsWith(API_PATH_PREFIX)) {
    throw new Error('authFetch only sends credentials to this application\'s own /api/ endpoints.');
  }
}

async function sendWithToken(
  input: RequestInfo | URL,
  init: RequestInit,
  user: User,
  forceRefresh: boolean
): Promise<Response> {
  const token = await user.getIdToken(forceRefresh);
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  // A Request body can only be consumed once, so each attempt works on its own clone.
  const target = input instanceof Request ? input.clone() : input;
  return fetch(target, { ...init, headers });
}

async function readErrorCode(res: Response): Promise<string | undefined> {
  try {
    const body = (await res.clone().json()) as { code?: unknown };
    return typeof body?.code === 'string' ? body.code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Authenticated fetch wrapper for VayuSetu backend endpoints.
 *
 * Attaches the Firebase ID token as a Bearer header. If the server rejects the cached token (for
 * example the token predates an email verification, or it has expired), the user record and token
 * are refreshed and the request is retried exactly once.
 */
export async function authFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  assertOwnApiUrl(input);

  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required. Please sign in to access VayuSetu data services.');
  }

  const first = await sendWithToken(input, init, user, false);
  if (first.status !== 401 && first.status !== 403) return first;

  const code = await readErrorCode(first);
  if (code === 'INVALID_TOKEN') {
    return sendWithToken(input, init, user, true);
  }
  if (code === 'EMAIL_NOT_VERIFIED') {
    await user.reload();
    // Only retry when verification really happened, so unverified users do not trigger extra calls.
    return user.emailVerified ? sendWithToken(input, init, user, true) : first;
  }
  return first;
}
