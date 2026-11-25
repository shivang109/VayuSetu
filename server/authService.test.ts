import { describe, expect, it } from 'vitest';
import { mapAuthErrorMessage } from '../src/services/authService';

describe('Auth Service Error Mapping & Flow Consistency', () => {
  it('maps auth/operation-not-allowed to actionable console guidance', () => {
    const msg = mapAuthErrorMessage({ code: 'auth/operation-not-allowed' });
    expect(msg).toContain('Email/Password sign-in is not yet enabled in the Firebase Console');
    expect(msg).toContain('Authentication → Sign-in method');
  });

  it('maps auth/unauthorized-domain to domain authorization instructions', () => {
    const msg = mapAuthErrorMessage({ code: 'auth/unauthorized-domain' });
    expect(msg).toContain('Authorized domains');
    expect(msg).toContain('Authentication → Settings → Authorized domains');
  });

  it('maps auth/popup-blocked to popup blocker guidance', () => {
    const msg = mapAuthErrorMessage({ code: 'auth/popup-blocked' });
    expect(msg).toContain('Sign-in popup was blocked by your browser');
  });

  it('maps auth/popup-closed-by-user accurately', () => {
    const msg = mapAuthErrorMessage({ code: 'auth/popup-closed-by-user' });
    expect(msg).toContain('Sign-in popup was closed before completing authentication');
  });

  it('maps auth/network-request-failed cleanly', () => {
    const msg = mapAuthErrorMessage({ code: 'auth/network-request-failed' });
    expect(msg).toContain('Network connection failed');
  });

  it('maps invalid credential and wrong password correctly', () => {
    expect(mapAuthErrorMessage({ code: 'auth/invalid-credential' })).toBe('Invalid email address or password.');
    expect(mapAuthErrorMessage({ code: 'auth/wrong-password' })).toBe('Invalid email address or password.');
    expect(mapAuthErrorMessage({ code: 'auth/user-not-found' })).toBe('Invalid email address or password.');
  });

  it('maps weak password and too-many-requests correctly', () => {
    expect(mapAuthErrorMessage({ code: 'auth/weak-password' })).toBe('Password does not meet security requirements.');
    expect(mapAuthErrorMessage({ code: 'auth/too-many-requests' })).toBe('Too many attempts. Please wait a moment and try again.');
  });

  it('falls back cleanly on unknown error objects and standard Errors', () => {
    expect(mapAuthErrorMessage(new Error('Custom internal error'))).toBe('Custom internal error');
    expect(mapAuthErrorMessage('arbitrary string')).toBe('Authentication failed. Please try again.');
    expect(mapAuthErrorMessage(null)).toBe('Authentication failed. Please try again.');
  });
});
