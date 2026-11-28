import fs from 'fs';
import path from 'path';
import { NextFunction, Request, RequestHandler, Response } from 'express';
import { applicationDefault, cert, getApp, getApps, initializeApp, App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { Firestore, getFirestore } from 'firebase-admin/firestore';

export interface AuthenticatedUser {
  uid: string;
  emailVerified: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthenticatedUser;
    }
  }
}

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    if (parsed?.projectId) return parsed;
  } catch {
    // Fallback to environment variables
  }
  return {
    projectId: process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT || 'precise-quartet-kf900',
    firestoreDatabaseId: process.env.FIRESTORE_DATABASE_ID,
  };
}

const appletConfig = loadFirebaseAppletConfig();
let adminAppInstance: App | null = null;
let hasServiceCredentials = false;
let adminFirestoreConfigurationError: string | null = null;

interface FirebaseServiceAccountJson {
  project_id?: unknown;
  client_email?: unknown;
  private_key?: unknown;
}

function firebaseAdminConfigurationError(message: string): Error {
  return Object.assign(new Error(message), {
    name: 'FirebaseAdminConfigurationError',
    code: 'app/invalid-credential',
  });
}

function parseFirebaseServiceAccount(env: NodeJS.ProcessEnv): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  const json = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  const base64 = env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim();
  if (json && base64) {
    throw firebaseAdminConfigurationError(
      'Set only one of FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_SERVICE_ACCOUNT_BASE64.'
    );
  }
  if (!json && !base64) return null;

  let credentialJson = json || '';
  if (base64) {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.length % 4 !== 0) {
      throw firebaseAdminConfigurationError(
        'FIREBASE_SERVICE_ACCOUNT_BASE64 must contain a single-line, standard Base64-encoded service-account JSON value.'
      );
    }
    const decoded = Buffer.from(base64, 'base64');
    if (decoded.toString('base64') !== base64) {
      throw firebaseAdminConfigurationError(
        'FIREBASE_SERVICE_ACCOUNT_BASE64 is not valid Base64-encoded service-account JSON.'
      );
    }
    credentialJson = decoded.toString('utf8');
  }

  let parsed: FirebaseServiceAccountJson;
  try {
    parsed = JSON.parse(credentialJson) as FirebaseServiceAccountJson;
  } catch {
    throw firebaseAdminConfigurationError(
      'Firebase Admin service-account configuration is not valid JSON. Provide the original JSON or its Base64 encoding.'
    );
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw firebaseAdminConfigurationError(
      'Firebase Admin service-account JSON must be an object containing project_id, client_email, and private_key.'
    );
  }

  const projectId = typeof parsed.project_id === 'string' ? parsed.project_id.trim() : '';
  const clientEmail = typeof parsed.client_email === 'string' ? parsed.client_email.trim() : '';
  const privateKey = typeof parsed.private_key === 'string'
    ? parsed.private_key.replace(/\\n/g, '\n').replace(/\r\n/g, '\n').trim()
    : '';
  if (!projectId || !clientEmail || !privateKey) {
    throw firebaseAdminConfigurationError(
      'Firebase Admin service-account JSON must include project_id, client_email, and private_key.'
    );
  }
  if (projectId !== appletConfig.projectId) {
    throw firebaseAdminConfigurationError(
      `Firebase Admin service-account project must match the configured Firebase project "${appletConfig.projectId}".`
    );
  }

  return { projectId, clientEmail, privateKey };
}

function classifyFirebaseInitializationError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code || '';
  return (
    code === 'app/invalid-credential' ||
    code === 'app/no-app' ||
    code === 'app/invalid-app-credentials' ||
    code === 'auth/project-not-found' ||
    code === 'auth/invalid-project-id'
  );
}

export function getFirebaseAdminApp(): App {
  if (adminAppInstance) return adminAppInstance;
  if (getApps().length > 0) {
    adminAppInstance = getApp();
    if (
      hasConfiguredAdminCredentialSource(process.env) &&
      !adminAppInstance.options.credential
    ) {
      throw firebaseAdminConfigurationError(
        'Firebase Admin was initialized before the configured credentials were loaded. Restart the server so it can initialize with the configured credential source.'
      );
    }
    if (
      adminAppInstance.options.projectId &&
      adminAppInstance.options.projectId !== appletConfig.projectId
    ) {
      throw firebaseAdminConfigurationError(
        'The existing Firebase Admin app does not match the configured Firebase project.'
      );
    }
    hasServiceCredentials = Boolean(adminAppInstance.options.credential);
    return adminAppInstance;
  }

  const serviceAccount = parseFirebaseServiceAccount(process.env);
  if (serviceAccount) {
    try {
      adminAppInstance = initializeApp({
        credential: cert(serviceAccount),
        projectId: serviceAccount.projectId,
      });
      hasServiceCredentials = true;
      return adminAppInstance;
    } catch {
      throw firebaseAdminConfigurationError(
        'Firebase Admin could not initialize the supplied service account. Verify the key is valid and belongs to the configured Firebase project.'
      );
    }
  }

  if (process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim() || process.env.K_SERVICE) {
    try {
      adminAppInstance = initializeApp({
        credential: applicationDefault(),
        projectId: appletConfig.projectId,
      });
      hasServiceCredentials = true;
      return adminAppInstance;
    } catch {
      throw firebaseAdminConfigurationError(
        'Firebase Application Default Credentials could not be initialized. Verify GOOGLE_APPLICATION_CREDENTIALS or the Google Cloud runtime identity.'
      );
    }
  }

  try {
    adminAppInstance = initializeApp({
      projectId: appletConfig.projectId,
    });
    return adminAppInstance;
  } catch {
    throw firebaseAdminConfigurationError(
      'Firebase Admin could not initialize. Verify the configured Firebase project and Admin SDK setup.'
    );
  }
}

let cachedAdminDb: Firestore | null = null;

export function getAdminFirestore(): Firestore | null {
  if (cachedAdminDb) return cachedAdminDb;
  try {
    const app = getFirebaseAdminApp();
    cachedAdminDb = appletConfig.firestoreDatabaseId
      ? getFirestore(app, appletConfig.firestoreDatabaseId)
      : getFirestore(app);
    adminFirestoreConfigurationError = null;
    return cachedAdminDb;
  } catch (err) {
    adminFirestoreConfigurationError =
      err instanceof Error && err.name === 'FirebaseAdminConfigurationError'
        ? err.message
        : 'Firebase Admin could not initialize Firestore. Verify the server credential configuration and Firestore access.';
    return null;
  }
}

export function hasAdminWriteCredentialsHint(): boolean {
  return hasServiceCredentials || hasConfiguredAdminCredentialSource(process.env);
}

export function getAdminFirestoreConfigurationError(): string | null {
  return adminFirestoreConfigurationError;
}

function hasConfiguredAdminCredentialSource(env: NodeJS.ProcessEnv): boolean {
  return Boolean(
    env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() ||
    env.FIREBASE_SERVICE_ACCOUNT_BASE64?.trim() ||
    env.GOOGLE_APPLICATION_CREDENTIALS?.trim() ||
    env.K_SERVICE
  );
}

/**
 * Revocation checks cost one extra Firebase Auth lookup per request but ensure that disabled or
 * revoked sessions stop working immediately instead of at ID-token expiry (up to 60 minutes).
 * Set AUTH_CHECK_REVOKED=false to opt out (not recommended).
 */
export function shouldCheckTokenRevocation(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.AUTH_CHECK_REVOKED?.trim().toLowerCase() !== 'false';
}

let hasWarnedRevocationFallback = false;

export async function verifyFirebaseBearerToken(
  idToken: string,
  checkRevoked: boolean = shouldCheckTokenRevocation()
): Promise<AuthenticatedUser> {
  const app = getFirebaseAdminApp();
  let decoded;
  try {
    decoded = await getAuth(app).verifyIdToken(idToken, checkRevoked);
  } catch (err) {
    // If revocation check was requested but failed because server credentials (ADC or service account)
    // are not present to call the remote Identity Toolkit endpoint, fall back to cryptographic verification.
    if (
      checkRevoked &&
      (err as { code?: string } | null)?.code === 'app/invalid-credential' &&
      !hasAdminWriteCredentialsHint()
    ) {
      if (!hasWarnedRevocationFallback) {
        hasWarnedRevocationFallback = true;
        console.warn(
          'Firebase Admin credentials not configured on server; falling back to cryptographic ID token verification without remote revocation check.'
        );
      }
      decoded = await getAuth(app).verifyIdToken(idToken, false);
    } else {
      throw err;
    }
  }
  return {
    uid: decoded.uid,
    emailVerified: Boolean(decoded.email_verified),
  };
}

export function extractBearerToken(authorizationHeader: unknown): string | null {
  if (typeof authorizationHeader !== 'string') return null;
  const trimmed = authorizationHeader.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  if (!token || token.length < 20 || token.length > 8192) return null;
  return token;
}

export type TokenVerifierFn = (token: string) => Promise<AuthenticatedUser>;

export function createAuthMiddleware(
  verifyFn: TokenVerifierFn = verifyFirebaseBearerToken,
  options: { requireEmailVerified?: boolean } = {}
) {
  const requireEmailVerified = options.requireEmailVerified !== false;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'Authentication required. Please sign in to continue.',
        code: 'UNAUTHENTICATED',
      });
      return;
    }

    try {
      const user = await verifyFn(token);
      if (!user?.uid) {
        res.status(401).json({
          error: 'Invalid authentication token.',
          code: 'INVALID_TOKEN',
        });
        return;
      }

      if (requireEmailVerified && !user.emailVerified) {
        res.status(403).json({
          error: 'Verified email address required to access VayuSetu data services.',
          code: 'EMAIL_NOT_VERIFIED',
        });
        return;
      }

      req.authUser = user;
      next();
    } catch (err) {
      const errCode = (err as { code?: string } | null)?.code;
      if (classifyFirebaseInitializationError(err)) {
        console.error('Firebase Admin verification configuration unavailable.');
        res.status(503).json({
          error: 'Authentication service is temporarily unavailable. Please retry.',
          code: 'AUTH_SERVICE_UNAVAILABLE',
        });
        return;
      }
      if (errCode !== 'auth/id-token-expired' &&
          errCode !== 'auth/id-token-revoked' &&
          errCode !== 'auth/argument-error' &&
          errCode !== 'auth/invalid-id-token') {
        console.warn('Unexpected Firebase token verification error:', errCode || 'unknown');
      }
      res.status(401).json({
        error: 'Authentication session expired or invalid. Please sign in again.',
        code: errCode === 'auth/id-token-revoked' ? 'TOKEN_REVOKED' : 'INVALID_TOKEN',
      });
    }
  };
}

export const requireAuthenticatedUser = createAuthMiddleware();

// -----------------------------------------------------------------------------
// Configurable Server-Side Sliding Window Rate Limiter (Per-User + Per-IP)
// -----------------------------------------------------------------------------
export interface RateLimiterOptions {
  name: string;
  windowMs: number;
  maxPerUser: number;
  maxPerIp: number;
  /** Hard cap on tracked keys so memory stays bounded under key-flooding. Default 10,000. */
  maxKeys?: number;
}

export type RateLimitMiddleware = RequestHandler & {
  /** Number of keys currently tracked (exposed for tests and diagnostics). */
  bucketCount: () => number;
  /** Stops the background pruning timer. */
  dispose: () => void;
};

/**
 * Resolves the client address strictly from Express's proxy-validated `req.ip`.
 * Never parse X-Forwarded-For manually: its leftmost entry is client-controlled. Configure the
 * `trust proxy` setting (see resolveTrustProxy) so Express picks the correct hop instead.
 */
export function normalizeClientIp(req: Request): string {
  return String(req.ip || req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

/**
 * Chooses the Express `trust proxy` value.
 * - TRUST_PROXY=<n>: trust exactly n proxy hops (e.g. 1 behind Cloud Run / a single load balancer).
 * - TRUST_PROXY=<csv of IPs/CIDRs or names such as "loopback">: trust only those proxies.
 * - Unset: 1 hop in production (Cloud Run / App Hosting), none otherwise so local clients cannot spoof.
 * - TRUST_PROXY=true is rejected because it trusts every hop and re-enables spoofing.
 */
export function resolveTrustProxy(env: NodeJS.ProcessEnv = process.env): number | string | false {
  const fallback = env.NODE_ENV === 'production' ? 1 : false;
  const raw = env.TRUST_PROXY?.trim();
  if (!raw) return fallback;

  const lowered = raw.toLowerCase();
  if (lowered === 'false' || lowered === '0') return false;
  if (lowered === 'true') {
    console.warn('TRUST_PROXY=true is unsafe (trusts all hops); using the default instead.');
    return fallback;
  }
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

function parsePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const num = Number(raw);
  return Number.isInteger(num) && num > 0 ? num : fallback;
}

export function createRateLimiter(opts: RateLimiterOptions): RateLimitMiddleware {
  const maxKeys = opts.maxKeys ?? 10_000;
  // Map insertion order doubles as age order: the first key is the oldest-inserted one.
  const buckets = new Map<string, number[]>();

  const activeHits = (key: string, now: number): number[] => {
    const cutoff = now - opts.windowMs;
    const hits = buckets.get(key);
    if (!hits) return [];
    const firstLive = hits.findIndex((ts) => ts > cutoff);
    if (firstLive === -1) return [];
    return firstLive === 0 ? hits : hits.slice(firstLive);
  };

  const evictIfFull = () => {
    while (buckets.size >= maxKeys) {
      const oldest = buckets.keys().next();
      if (oldest.done) break;
      buckets.delete(oldest.value);
    }
  };

  const store = (key: string, hits: number[]) => {
    if (!buckets.has(key)) evictIfFull();
    buckets.set(key, hits);
  };

  const check = (
    key: string,
    maxRequests: number,
    now: number
  ): { allowed: boolean; retryAfterSec: number } => {
    const hits = activeHits(key, now);
    if (hits.length >= maxRequests) {
      const oldest = hits[0] ?? now;
      const retryAfterMs = Math.max(1000, oldest + opts.windowMs - now);
      return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1000) };
    }
    return { allowed: true, retryAfterSec: 0 };
  };

  const record = (key: string, now: number) => {
    const hits = activeHits(key, now);
    hits.push(now);
    store(key, hits);
  };

  // Expired keys are swept on a fixed schedule, never on the request path.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const key of Array.from(buckets.keys())) {
      if (activeHits(key, now).length === 0) buckets.delete(key);
    }
  }, Math.max(1000, opts.windowMs));
  // Do not let the sweep timer keep the process (or a test run) alive.
  (sweep as unknown as { unref?: () => void }).unref?.();

  const middleware: RequestHandler = (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const ipKey = `${opts.name}:ip:${normalizeClientIp(req)}`;
    const userKey = req.authUser?.uid ? `${opts.name}:user:${req.authUser.uid}` : null;

    const ipCheck = check(ipKey, opts.maxPerIp, now);
    if (!ipCheck.allowed) {
      res.setHeader('Retry-After', String(ipCheck.retryAfterSec));
      res.status(429).json({
        error: 'Too many requests from this network address. Please wait before retrying.',
        code: 'RATE_LIMITED',
        retryAfterSeconds: ipCheck.retryAfterSec,
      });
      return;
    }

    if (userKey) {
      const userCheck = check(userKey, opts.maxPerUser, now);
      if (!userCheck.allowed) {
        res.setHeader('Retry-After', String(userCheck.retryAfterSec));
        res.status(429).json({
          error: 'You have reached the request limit for this feature. Please wait briefly before retrying.',
          code: 'RATE_LIMITED',
          retryAfterSeconds: userCheck.retryAfterSec,
        });
        return;
      }
      record(userKey, now);
    }

    record(ipKey, now);
    next();
  };

  return Object.assign(middleware, {
    bucketCount: () => buckets.size,
    dispose: () => clearInterval(sweep),
  });
}

const DEFAULT_WINDOW_MS = parsePositiveIntEnv('RATE_LIMIT_WINDOW_MS', 60_000);

export const rateLimiters = {
  // Runs BEFORE authentication so floods of forged tokens are throttled before any signature
  // verification work. Per-IP only (no user is known yet).
  preAuth: createRateLimiter({
    name: 'preauth',
    windowMs: DEFAULT_WINDOW_MS,
    maxPerUser: parsePositiveIntEnv('RATE_LIMIT_PREAUTH_IP_PER_MIN', 120),
    maxPerIp: parsePositiveIntEnv('RATE_LIMIT_PREAUTH_IP_PER_MIN', 120),
  }),
  ai: createRateLimiter({
    name: 'ai',
    windowMs: DEFAULT_WINDOW_MS,
    maxPerUser: parsePositiveIntEnv('RATE_LIMIT_AI_PER_MIN', 12),
    maxPerIp: parsePositiveIntEnv('RATE_LIMIT_AI_IP_PER_MIN', 24),
  }),
  // Sustained-volume ceiling shared by every Gemini-backed endpoint (assistant, alert explanations,
  // recommendations). The per-minute limits alone still allow thousands of model calls per user per day.
  aiHourly: createRateLimiter({
    name: 'ai_hour',
    windowMs: 60 * 60 * 1000,
    maxPerUser: parsePositiveIntEnv('RATE_LIMIT_AI_HOURLY', 120),
    maxPerIp: parsePositiveIntEnv('RATE_LIMIT_AI_IP_HOURLY', 240),
  }),
  recommendations: createRateLimiter({
    name: 'rec',
    windowMs: DEFAULT_WINDOW_MS,
    maxPerUser: parsePositiveIntEnv('RATE_LIMIT_REC_PER_MIN', 15),
    maxPerIp: parsePositiveIntEnv('RATE_LIMIT_REC_IP_PER_MIN', 30),
  }),
  routes: createRateLimiter({
    name: 'routes',
    windowMs: DEFAULT_WINDOW_MS,
    maxPerUser: parsePositiveIntEnv('RATE_LIMIT_ROUTES_PER_MIN', 6),
    maxPerIp: parsePositiveIntEnv('RATE_LIMIT_ROUTES_IP_PER_MIN', 12),
  }),
  geocode: createRateLimiter({
    name: 'geocode',
    windowMs: DEFAULT_WINDOW_MS,
    maxPerUser: parsePositiveIntEnv('RATE_LIMIT_GEOCODE_PER_MIN', 25),
    maxPerIp: parsePositiveIntEnv('RATE_LIMIT_GEOCODE_IP_PER_MIN', 45),
  }),
  env: createRateLimiter({
    name: 'env',
    windowMs: DEFAULT_WINDOW_MS,
    maxPerUser: parsePositiveIntEnv('RATE_LIMIT_ENV_PER_MIN', 40),
    maxPerIp: parsePositiveIntEnv('RATE_LIMIT_ENV_IP_PER_MIN', 80),
  }),
  tiles: createRateLimiter({
    name: 'tiles',
    windowMs: DEFAULT_WINDOW_MS,
    maxPerUser: parsePositiveIntEnv('RATE_LIMIT_TILES_PER_MIN', 180),
    maxPerIp: parsePositiveIntEnv('RATE_LIMIT_TILES_IP_PER_MIN', 300),
  }),
};
