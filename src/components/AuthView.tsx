import React, { useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, Mail, MapPin } from 'lucide-react';
import {
  loginWithEmail,
  mapAuthErrorMessage,
  refreshAuthUser,
  registerWithEmail,
  resendVerificationEmail,
  signInWithGoogle,
} from '../services/authService';
import { validatePasswordStrength } from '../utils/passwordValidator';
import {
  INDIA_STATES_AND_UTS,
  getDistrictsForState,
} from '../data/indiaDistricts';

interface AuthViewProps {
  initialMode: 'login' | 'signup';
  pendingVerificationUser: User | null;
  onBackLanding: () => void;
  onAuthenticated: (cityHint?: string, nameHint?: string) => void;
  onLogout: () => Promise<void>;
}

export const AuthView: React.FC<AuthViewProps> = ({
  initialMode,
  pendingVerificationUser,
  onBackLanding,
  onAuthenticated,
  onLogout,
}) => {
  const [mode, setMode] = useState<'login' | 'signup'>(initialMode);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [selectedState, setSelectedState] = useState<string>('');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const availableDistricts = useMemo(() => {
    if (!selectedState) return [];
    return getDistrictsForState(selectedState);
  }, [selectedState]);

  const handleStateChange = (newState: string) => {
    setSelectedState(newState);
    if (selectedDistrict) {
      const validDistricts = getDistrictsForState(newState);
      const isStillValid = validDistricts.some(
        (d) => d.name.toLowerCase() === selectedDistrict.toLowerCase()
      );
      if (!isStillValid) {
        setSelectedDistrict('');
      }
    }
  };

  const getEffectiveLocationHint = (): string | undefined => {
    if (selectedDistrict && selectedState) {
      return `${selectedDistrict}, ${selectedState}`;
    }
    if (selectedDistrict) {
      return selectedDistrict;
    }
    return undefined;
  };

  const passwordCheck = validatePasswordStrength(password);

  const handleGoogleSignIn = async () => {
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await signInWithGoogle();
      onAuthenticated(getEffectiveLocationHint());
    } catch (err) {
      setError(mapAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMsg(null);

    if (mode === 'signup') {
      if (fullName.trim().length < 2) {
        setError('Please enter your full name (at least 2 characters).');
        return;
      }
      if (!passwordCheck.valid) {
        setError(passwordCheck.reason || 'Password does not meet requirements.');
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === 'signup') {
        await registerWithEmail(fullName, email, password);
        setInfoMsg('Account created. Please check your inbox to verify your email address.');
        onAuthenticated(getEffectiveLocationHint(), fullName);
      } else {
        await loginWithEmail(email, password);
        onAuthenticated();
      }
    } catch (err) {
      setError(mapAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleResendVerification = async () => {
    if (!pendingVerificationUser) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      await resendVerificationEmail(pendingVerificationUser);
      setInfoMsg(`Verification email sent to ${pendingVerificationUser.email}.`);
    } catch (err) {
      setError(mapAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const handleCheckVerified = async () => {
    if (!pendingVerificationUser) return;
    setError(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      const updated = await refreshAuthUser(pendingVerificationUser);
      if (updated.emailVerified) {
        onAuthenticated(getEffectiveLocationHint(), fullName || updated.displayName || undefined);
      } else {
        setError('Email is not verified yet. Please click the verification link in your inbox first.');
      }
    } catch (err) {
      setError(mapAuthErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  if (pendingVerificationUser && !pendingVerificationUser.emailVerified) {
    return (
      <div className="min-h-screen bg-[#F1E8D8] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-8">
          <div className="w-11 h-11 rounded-xl bg-[#A3B1A0]/25 text-[#66836B] flex items-center justify-center mb-5">
            <Mail className="w-5 h-5" />
          </div>
          <h1 className="text-2xl font-semibold text-[#302F2C] mb-2">Verify your email address</h1>
          <p className="text-sm text-[#85877F] leading-relaxed mb-6">
            To protect private family location records, VayuSetu requires a verified email before
            activating database access. We sent a link to{' '}
            <span className="text-[#302F2C] font-medium">{pendingVerificationUser.email}</span>.
          </p>

          {error && (
            <div className="mb-4 p-3.5 rounded-lg bg-[#B63838]/10 border border-[#B63838]/30 text-xs text-[#B63838]">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="mb-4 p-3.5 rounded-lg bg-[#66836B]/10 border border-[#66836B]/30 text-xs text-[#66836B]">
              {infoMsg}
            </div>
          )}

          <div className="space-y-3">
            <button
              type="button"
              disabled={loading}
              onClick={handleCheckVerified}
              className="w-full py-2.5 px-4 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors disabled:opacity-50"
            >
              {loading ? 'Checking...' : 'I Have Verified My Email'}
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handleResendVerification}
              className="w-full py-2.5 px-4 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] text-[#302F2C] text-sm font-medium hover:border-[#642D3D]/40 transition-colors"
            >
              Resend Verification Email
            </button>
            <button
              type="button"
              onClick={() => void onLogout()}
              className="w-full py-2 text-xs text-[#85877F] hover:text-[#302F2C] transition-colors"
            >
              Sign out and use another account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F1E8D8] flex flex-col justify-center py-10 px-6">
      <div className="max-w-md w-full mx-auto">
        <button
          type="button"
          onClick={onBackLanding}
          className="inline-flex items-center gap-2 text-sm text-[#85877F] hover:text-[#302F2C] transition-colors mb-6"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to overview</span>
        </button>

        <div className="bg-[#FAF7F0] border border-[#DED7CA] rounded-2xl p-8">
          <div className="mb-6">
            <p className="text-xs font-medium text-[#642D3D] mb-1">VayuSetu Account</p>
            <h1 className="text-2xl font-semibold text-[#302F2C]">
              {mode === 'signup' ? 'Create your safety profile' : 'Sign in to VayuSetu'}
            </h1>
            <p className="text-sm text-[#85877F] mt-1">
              {mode === 'signup'
                ? 'Monitor local AQI and coordinate privately with your family.'
                : 'Access your environmental dashboard, maps, and safety groups.'}
            </p>
          </div>

          {/* Mode Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-[#F1E8D8] rounded-lg mb-6">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError(null);
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors ${
                mode === 'login'
                  ? 'bg-[#FAF7F0] text-[#302F2C] shadow-xs'
                  : 'text-[#85877F] hover:text-[#302F2C]'
              }`}
            >
              Log In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('signup');
                setError(null);
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors ${
                mode === 'signup'
                  ? 'bg-[#FAF7F0] text-[#302F2C] shadow-xs'
                  : 'text-[#85877F] hover:text-[#302F2C]'
              }`}
            >
              Sign Up
            </button>
          </div>

          {error && (
            <div className="mb-4 p-3.5 rounded-lg bg-[#B63838]/10 border border-[#B63838]/30 text-xs text-[#B63838] leading-relaxed">
              {error}
            </div>
          )}
          {infoMsg && (
            <div className="mb-4 p-3.5 rounded-lg bg-[#66836B]/10 border border-[#66836B]/30 text-xs text-[#66836B] leading-relaxed">
              {infoMsg}
            </div>
          )}

          {/* Primary Google Sign-In */}
          <button
            type="button"
            disabled={loading}
            onClick={handleGoogleSignIn}
            className="w-full py-2.5 px-4 rounded-lg bg-[#FAF7F0] border border-[#DED7CA] hover:border-[#642D3D]/50 text-[#302F2C] text-sm font-medium transition-colors flex items-center justify-center gap-2.5 mb-5 disabled:opacity-50"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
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
            <span>Continue with Google</span>
          </button>

          <div className="relative flex items-center justify-center mb-5">
            <div className="border-t border-[#DED7CA] w-full" />
            <span className="bg-[#FAF7F0] px-3 text-xs text-[#85877F] whitespace-nowrap">
              or with email
            </span>
            <div className="border-t border-[#DED7CA] w-full" />
          </div>

          <form onSubmit={handleEmailSubmit} className="space-y-4">
            {mode === 'signup' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="auth-name">
                    Full Name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    maxLength={80}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Aarav Sharma"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] placeholder:text-[#85877F]/70 focus:outline-none focus:border-[#642D3D]"
                  />
                </div>

                <div className="space-y-3 pt-1">
                  <div className="flex items-center gap-1.5 text-xs font-medium text-[#302F2C]">
                    <MapPin className="w-3.5 h-3.5 text-[#642D3D]" />
                    <span>Monitoring Location (State &amp; District)</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-medium text-[#85877F] mb-1" htmlFor="auth-state">
                        State / Union Territory
                      </label>
                      <select
                        id="auth-state"
                        value={selectedState}
                        onChange={(e) => handleStateChange(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-xs text-[#302F2C] focus:outline-none focus:border-[#642D3D]"
                      >
                        <option value="">-- Select State/UT --</option>
                        {INDIA_STATES_AND_UTS.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[#85877F] mb-1" htmlFor="auth-district">
                        District
                      </label>
                      <select
                        id="auth-district"
                        disabled={!selectedState}
                        value={selectedDistrict}
                        onChange={(e) => setSelectedDistrict(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-xs text-[#302F2C] focus:outline-none focus:border-[#642D3D] disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <option value="">
                          {selectedState ? '-- Select District --' : '-- Choose State/UT First --'}
                        </option>
                        {availableDistricts.map((d) => (
                          <option key={d.name} value={d.name}>
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>
              </>
            )}

            <div>
              <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="auth-email">
                Email Address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@example.com"
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] placeholder:text-[#85877F]/70 focus:outline-none focus:border-[#642D3D]"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#302F2C] mb-1.5" htmlFor="auth-password">
                Password
              </label>
              <div className="relative">
                <input
                  id="auth-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 8 characters"
                  className="w-full px-3.5 py-2.5 pr-10 rounded-lg bg-[#F1E8D8]/60 border border-[#DED7CA] text-sm text-[#302F2C] placeholder:text-[#85877F]/70 focus:outline-none focus:border-[#642D3D]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-[#85877F] hover:text-[#302F2C]"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              {mode === 'signup' && password.length > 0 && (
                <div className="mt-2 flex items-center gap-1.5 text-xs">
                  <CheckCircle2
                    className={`w-3.5 h-3.5 shrink-0 ${
                      passwordCheck.valid ? 'text-[#66836B]' : 'text-[#C18B4A]'
                    }`}
                  />
                  <span className={passwordCheck.valid ? 'text-[#66836B]' : 'text-[#85877F]'}>
                    {passwordCheck.valid
                      ? 'Strong password verified'
                      : passwordCheck.reason}
                  </span>
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-[#642D3D] text-[#FAF7F0] text-sm font-medium hover:bg-[#522432] transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Lock className="w-4 h-4" />
              <span>
                {loading
                  ? 'Authenticating...'
                  : mode === 'signup'
                    ? 'Create Account'
                    : 'Sign In'}
              </span>
            </button>
          </form>

          <p className="mt-5 text-xs text-[#85877F] text-center leading-relaxed">
            Your location sharing stays disabled by default until you explicitly enable it for a
            trusted group.
          </p>
        </div>
      </div>
    </div>
  );
};
