import { describe, expect, it } from 'vitest';
import { validatePasswordStrength } from './passwordValidator';
import { validatePasswordStrength as reExportedValidatePasswordStrength } from './aqiCalculator';

describe('validatePasswordStrength', () => {
  it('rejects passwords shorter than 8 characters', () => {
    const result = validatePasswordStrength('Ab1');
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('Password must be at least 8 characters long.');
  });

  it('rejects passwords without an uppercase letter', () => {
    const result = validatePasswordStrength('lowercase123');
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('Password must include at least one uppercase letter.');
  });

  it('rejects passwords without a lowercase letter', () => {
    const result = validatePasswordStrength('UPPERCASE123');
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('Password must include at least one lowercase letter.');
  });

  it('rejects passwords without a number', () => {
    const result = validatePasswordStrength('NoNumbersHere');
    expect(result.valid).toBe(false);
    expect(result.reason).toBe('Password must include at least one number.');
  });

  it('accepts valid passwords meeting all criteria', () => {
    const result = validatePasswordStrength('SecureP@ss123');
    expect(result.valid).toBe(true);
    expect(result.reason).toBeUndefined();
  });

  it('preserves backward-compatible export from aqiCalculator', () => {
    expect(reExportedValidatePasswordStrength).toBe(validatePasswordStrength);
  });
});
