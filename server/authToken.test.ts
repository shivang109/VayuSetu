import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Request, Response } from 'express';

const fakes = vi.hoisted(() => ({
  verifyIdToken: vi.fn(async (_token: string, _checkRevoked?: boolean) => ({ uid: 'uid_1', email_verified: true })),
}));

vi.mock('firebase-admin/app', () => ({
  cert: vi.fn(),
  getApp: vi.fn(() => ({ options: {} })),
  getApps: vi.fn(() => [{ options: {} }]),
  initializeApp: vi.fn(() => ({ options: {} })),
}));
vi.mock('firebase-admin/auth', () => ({
  getAuth: () => ({ verifyIdToken: fakes.verifyIdToken }),
}));
vi.mock('firebase-admin/firestore', () => ({
  getFirestore: vi.fn(),
  FieldValue: {},
}));

import { createAuthMiddleware, shouldCheckTokenRevocation, verifyFirebaseBearerToken } from './authAndRateLimit';

const token = 'a_reasonably_long_test_token_value_123';

describe('Medium 4 · token revocation', () => {
  beforeEach(() => {
    fakes.verifyIdToken.mockClear();
  });

  it('checks revocation by default and lets operators opt out explicitly', async () => {
    expect(shouldCheckTokenRevocation({} as NodeJS.ProcessEnv)).toBe(true);
    expect(shouldCheckTokenRevocation({ AUTH_CHECK_REVOKED: 'false' } as NodeJS.ProcessEnv)).toBe(false);

    await verifyFirebaseBearerToken(token);
    expect(fakes.verifyIdToken).toHaveBeenLastCalledWith(token, true);

    await verifyFirebaseBearerToken(token, false);
    expect(fakes.verifyIdToken).toHaveBeenLastCalledWith(token, false);
  });

  it('reports revoked sessions with a distinct error code', async () => {
    const revoked = Object.assign(new Error('revoked'), { code: 'auth/id-token-revoked' });
    const middleware = createAuthMiddleware(async () => {
      throw revoked;
    });

    const res = {
      statusCode: 0,
      body: undefined as unknown,
      status(code: number) {
        res.statusCode = code;
        return res;
      },
      json(payload: unknown) {
        res.body = payload;
        return res;
      },
    };
    const next = vi.fn();
    await middleware({ headers: { authorization: `Bearer ${token}` } } as unknown as Request, res as unknown as Response, next);

    expect(res.statusCode).toBe(401);
    expect((res.body as { code: string }).code).toBe('TOKEN_REVOKED');
    expect(next).not.toHaveBeenCalled();
  });

  it('distinguishes authentication service configuration failures from invalid tokens', async () => {
    const unavailable = Object.assign(new Error('Firebase Admin credentials unavailable'), {
      code: 'app/invalid-credential',
    });
    const middleware = createAuthMiddleware(async () => {
      throw unavailable;
    });

    const res = {
      statusCode: 0,
      body: undefined as unknown,
      status(code: number) {
        res.statusCode = code;
        return res;
      },
      json(payload: unknown) {
        res.body = payload;
        return res;
      },
    };
    await middleware(
      { headers: { authorization: `Bearer ${token}` } } as unknown as Request,
      res as unknown as Response,
      vi.fn()
    );

    expect(res.statusCode).toBe(503);
    expect((res.body as { code: string }).code).toBe('AUTH_SERVICE_UNAVAILABLE');
  });

  it('falls back to cryptographic verification without revocation check when server has no service credentials', async () => {
    // Simulate verifyIdToken failing with app/invalid-credential when checkRevoked is true,
    // but succeeding when checkRevoked is false.
    fakes.verifyIdToken.mockImplementation(async (_token: string, checkRevoked?: boolean) => {
      if (checkRevoked) {
        throw Object.assign(new Error('Could not load the default credentials.'), {
          code: 'app/invalid-credential',
        });
      }
      return { uid: 'uid_fallback', email_verified: true };
    });

    const user = await verifyFirebaseBearerToken(token, true);
    expect(user.uid).toBe('uid_fallback');
    expect(fakes.verifyIdToken).toHaveBeenCalledTimes(2);
    expect(fakes.verifyIdToken).toHaveBeenNthCalledWith(1, token, true);
    expect(fakes.verifyIdToken).toHaveBeenNthCalledWith(2, token, false);
  });
});
