import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const adminMocks = vi.hoisted(() => {
  const app = { options: {} as { credential?: unknown } };
  return {
    app,
    cert: vi.fn(),
    applicationDefault: vi.fn(),
    getApp: vi.fn(),
    getApps: vi.fn(),
    initializeApp: vi.fn(),
    getAuth: vi.fn(),
    getFirestore: vi.fn(),
  };
});

vi.mock('firebase-admin/app', () => ({
  applicationDefault: adminMocks.applicationDefault,
  cert: adminMocks.cert,
  getApp: adminMocks.getApp,
  getApps: adminMocks.getApps,
  initializeApp: adminMocks.initializeApp,
}));

vi.mock('firebase-admin/auth', () => ({ getAuth: adminMocks.getAuth }));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: vi.fn() },
  getFirestore: adminMocks.getFirestore,
}));

const firebaseProjectId = 'precise-quartet-kf900';

function serviceAccountJson(privateKey = 'synthetic-private-key'): string {
  return JSON.stringify({
    project_id: firebaseProjectId,
    client_email: 'synthetic-admin@example.invalid',
    private_key: privateKey,
  });
}

describe('Firebase Admin credential configuration', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', '');
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_BASE64', '');
    vi.stubEnv('GOOGLE_APPLICATION_CREDENTIALS', '');
    vi.stubEnv('K_SERVICE', '');
    adminMocks.app.options = {};
    adminMocks.cert.mockReturnValue({ kind: 'synthetic-cert' });
    adminMocks.applicationDefault.mockReturnValue({ kind: 'synthetic-adc' });
    adminMocks.getApp.mockReturnValue(adminMocks.app);
    adminMocks.getApps.mockReturnValue([]);
    adminMocks.initializeApp.mockReturnValue(adminMocks.app);
    adminMocks.getFirestore.mockReturnValue({ kind: 'synthetic-firestore' });
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('initializes Admin with a Base64 service account and normalized multiline private key', async () => {
    const privateKey = '-----BEGIN PRIVATE KEY-----\nsynthetic-key\n-----END PRIVATE KEY-----\n';
    const encoded = Buffer.from(serviceAccountJson(privateKey), 'utf8').toString('base64');
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_BASE64', encoded);

    const { getFirebaseAdminApp, hasAdminWriteCredentialsHint } = await import('./authAndRateLimit');
    getFirebaseAdminApp();

    expect(adminMocks.cert).toHaveBeenCalledWith({
      projectId: firebaseProjectId,
      clientEmail: 'synthetic-admin@example.invalid',
      privateKey: privateKey.trim(),
    });
    expect(adminMocks.initializeApp).toHaveBeenCalledWith({
      credential: { kind: 'synthetic-cert' },
      projectId: firebaseProjectId,
    });
    expect(hasAdminWriteCredentialsHint()).toBe(true);
  });

  it('initializes Admin from JSON with escaped private-key newlines', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', serviceAccountJson('line-one\\nline-two'));

    const { getFirebaseAdminApp } = await import('./authAndRateLimit');
    getFirebaseAdminApp();

    expect(adminMocks.cert).toHaveBeenCalledWith(
      expect.objectContaining({ privateKey: 'line-one\nline-two' })
    );
  });

  it('uses the existing app credential when another module initialized Admin first', async () => {
    adminMocks.app.options.credential = { kind: 'synthetic-existing-credential' };
    adminMocks.getApps.mockReturnValue([adminMocks.app]);

    const { getFirebaseAdminApp, hasAdminWriteCredentialsHint } = await import('./authAndRateLimit');
    expect(getFirebaseAdminApp()).toBe(adminMocks.app);
    expect(hasAdminWriteCredentialsHint()).toBe(true);
    expect(adminMocks.initializeApp).not.toHaveBeenCalled();
  });

  it('does not mistake an existing uncredentialed app for a configured Admin app', async () => {
    vi.stubEnv(
      'FIREBASE_SERVICE_ACCOUNT_BASE64',
      Buffer.from(serviceAccountJson(), 'utf8').toString('base64')
    );
    adminMocks.getApps.mockReturnValue([adminMocks.app]);

    const { getAdminFirestore, getAdminFirestoreConfigurationError } = await import('./authAndRateLimit');
    expect(getAdminFirestore()).toBeNull();
    expect(getAdminFirestoreConfigurationError()).toMatch(/Restart the server/);
  });

  it('keeps token-verification initialization available without claiming write credentials', async () => {
    const { getFirebaseAdminApp, hasAdminWriteCredentialsHint } = await import('./authAndRateLimit');
    getFirebaseAdminApp();

    expect(adminMocks.initializeApp).toHaveBeenCalledWith({ projectId: firebaseProjectId });
    expect(hasAdminWriteCredentialsHint()).toBe(false);
  });

  it('rejects malformed configuration with a safe actionable diagnostic', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', '{"private_key":"must-not-leak');

    const {
      getAdminFirestore,
      getAdminFirestoreConfigurationError,
      hasAdminWriteCredentialsHint,
    } = await import('./authAndRateLimit');

    expect(hasAdminWriteCredentialsHint()).toBe(true);
    expect(getAdminFirestore()).toBeNull();
    expect(getAdminFirestoreConfigurationError()).toMatch(/not valid JSON/);
    expect(getAdminFirestoreConfigurationError()).not.toContain('must-not-leak');
  });

  it('rejects JSON values that are not service-account objects', async () => {
    vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', 'null');

    const { getAdminFirestore, getAdminFirestoreConfigurationError } = await import('./authAndRateLimit');
    expect(getAdminFirestore()).toBeNull();
    expect(getAdminFirestoreConfigurationError()).toMatch(/must be an object/);
  });

  it('rejects service accounts from a different Firebase project', async () => {
    vi.stubEnv(
      'FIREBASE_SERVICE_ACCOUNT_JSON',
      JSON.stringify({
        project_id: 'another-project',
        client_email: 'synthetic-admin@example.invalid',
        private_key: 'synthetic-private-key',
      })
    );

    const { getAdminFirestore, getAdminFirestoreConfigurationError } = await import('./authAndRateLimit');
    expect(getAdminFirestore()).toBeNull();
    expect(getAdminFirestoreConfigurationError()).toContain(
      'must match the configured Firebase project'
    );
    expect(adminMocks.cert).not.toHaveBeenCalled();
  });
});
