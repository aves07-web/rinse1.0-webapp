import { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, Shield, UserCheck, X } from 'lucide-react';
import {
  fetchDevAuthStatus,
  loginDeveloper,
  submitDevOneTimeSetup,
  verifyDeveloperMfa,
} from '../services/devApi';
import type { DeveloperSessionInfo } from '../types/erp';

interface PrivilegedAccessModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (result: { sessionToken: string; session: DeveloperSessionInfo }) => void;
}

export function PrivilegedAccessModal({
  open,
  onClose,
  onAuthenticated,
}: PrivilegedAccessModalProps) {
  const [setupRequired, setSetupRequired] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);

  // Sign-in state (never prefilled)
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  // Protected one-time initial setup state (only shown if server has no credential configured yet)
  const [ownerUserId, setOwnerUserId] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setNotice('');
    setChallengeToken(null);
    setMfaCode('');
    setCheckingStatus(true);
    let cancelled = false;
    fetchDevAuthStatus()
      .then((res) => {
        if (cancelled) return;
        setSetupRequired(Boolean(res.setupRequired));
      })
      .catch((err) => {
        if (cancelled) return;
        setSetupRequired(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to reach the Developer authentication service.'
        );
      })
      .finally(() => {
        if (!cancelled) setCheckingStatus(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await loginDeveloper({
        userId: userId.trim(),
        password,
      });
      if (res.mfaRequired) {
        setChallengeToken(res.challengeToken);
        setPassword('');
        setNotice('Enter the 6-digit verification code from your authenticator app or a recovery code.');
        return;
      }
      setUserId('');
      setPassword('');
      onAuthenticated({
        sessionToken: res.sessionToken,
        session: res.session,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeToken) return;
    setError('');
    setBusy(true);
    try {
      const res = await verifyDeveloperMfa({
        challengeToken,
        code: mfaCode.trim(),
      });
      setUserId('');
      setPassword('');
      setMfaCode('');
      setChallengeToken(null);
      onAuthenticated({
        sessionToken: res.sessionToken,
        session: res.session,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleOneTimeSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword.trim().length < 10) {
      setError('Password must be at least 10 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await submitDevOneTimeSetup({
        password: newPassword.trim(),
        ownerUserId: ownerUserId.trim(),
        ownerPassword,
      });
      setSetupRequired(false);
      setOwnerUserId('');
      setOwnerPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice('Initial system credential configured. Please sign in below.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 dark:bg-black/75 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="System Access Verification"
    >
      <div
        className="w-full max-w-md liquid-glass-elevated rounded-3xl p-5 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200/70 dark:border-white/12">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-900/5 dark:bg-white/10 flex items-center justify-center text-[#0071E3] dark:text-sky-400">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {setupRequired
                  ? 'Initial System Credential Setup'
                  : challengeToken
                    ? 'Two-Factor Verification'
                    : 'Authorized System Access'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {setupRequired
                  ? 'Verify Business Owner credentials to provision one-time access'
                  : challengeToken
                    ? 'Verify your authenticator session to continue'
                    : 'Server-verified credentials required'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {checkingStatus ? (
          <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            Verifying server configuration...
          </div>
        ) : setupRequired ? (
          <form onSubmit={handleOneTimeSetup} className="space-y-3">
            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-300">
              No system credential is provisioned in server environment. Confirm an active Business Owner account to set a strong initial password (10+ characters).
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Owner User ID
                </label>
                <input
                  type="text"
                  required
                  value={ownerUserId}
                  onChange={(e) => setOwnerUserId(e.target.value)}
                  placeholder="Owner ID"
                  className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Owner Password
                </label>
                <input
                  type="password"
                  required
                  value={ownerPassword}
                  onChange={(e) => setOwnerPassword(e.target.value)}
                  placeholder="Owner password"
                  className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                New Privileged Password (min 10 chars)
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Enter strong password"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300 mb-1">
                Confirm Password
              </label>
              <input
                type="password"
                required
                minLength={10}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
            </div>

            {error && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] py-2.5 px-4 text-xs font-semibold rounded-xl btn-primary disabled:opacity-60"
            >
              {busy ? 'Provisioning...' : 'Complete One-Time Setup'}
            </button>
          </form>
        ) : challengeToken ? (
          <form onSubmit={handleVerifyMfa} className="space-y-3.5">
            {notice && (
              <p className="text-xs text-slate-600 dark:text-slate-300">{notice}</p>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Authenticator or Recovery Code
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  autoFocus
                  value={mfaCode}
                  onChange={(e) => setMfaCode(e.target.value)}
                  placeholder="6-digit code or XXXX-XXXX"
                  className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300"
              >
                {error}
              </div>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setChallengeToken(null);
                  setMfaCode('');
                  setError('');
                }}
                className="min-h-[44px] px-4 py-2 text-xs font-medium rounded-xl btn-secondary"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex-1 min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl btn-primary disabled:opacity-60"
              >
                {busy ? 'Verifying...' : 'Verify & Continue'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-3.5">
            {notice && (
              <div className="p-2.5 rounded-xl bg-emerald-500/12 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300">
                {notice}
              </div>
            )}
            <div>
              <label
                htmlFor="priv-access-user"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                User ID
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="priv-access-user"
                  type="text"
                  required
                  autoFocus
                  autoComplete="off"
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  placeholder="Enter authorized User ID"
                  className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="priv-access-pass"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="priv-access-pass"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full min-h-[44px] pl-10 pr-11 py-2 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[44px] py-2.5 px-4 text-xs font-semibold rounded-xl btn-primary disabled:opacity-60"
            >
              {busy ? 'Verifying...' : 'Verify Access'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
