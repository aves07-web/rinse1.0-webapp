import { useCallback, useEffect, useState } from 'react';
import { Cloud, Eye, EyeOff, Lock, Shield, UserCheck, X } from 'lucide-react';
import { signInWithGoogle } from '../firebase';
import {
  checkDeveloperAuthStatus,
  setupDeveloperCredential,
  verifyDeveloperCredential,
} from '../services/devApi';
import type { StealthDeveloperSession } from '../types/erp';

interface PrivilegedAccessModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (session: StealthDeveloperSession) => void;
}

export function PrivilegedAccessModal({
  open,
  onClose,
  onAuthenticated,
}: PrivilegedAccessModalProps) {
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [adminSignedIn, setAdminSignedIn] = useState(false);
  const [adminEmail, setAdminEmail] = useState<string | null>(null);
  const [notAdminEmail, setNotAdminEmail] = useState<string | undefined>(undefined);
  const [configured, setConfigured] = useState(false);

  // Sign-in state (never prefilled)
  const [developerId, setDeveloperId] = useState('');
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const refreshStatus = useCallback(async () => {
    setCheckingStatus(true);
    setError('');
    try {
      const status = await checkDeveloperAuthStatus();
      setAdminSignedIn(status.adminSignedIn);
      setAdminEmail(status.adminEmail);
      setNotAdminEmail(status.notAdminEmail);
      setConfigured(status.configured);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to check Firestore developer security configuration.'
      );
    } finally {
      setCheckingStatus(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setDeveloperId('');
    setPasscode('');
    setConfirmPasscode('');
    setShowPasscode(false);
    setError('');
    void refreshStatus();
  }, [open, refreshStatus]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleConnectAdminGoogle = async () => {
    setError('');
    setBusy(true);
    try {
      await signInWithGoogle();
      await refreshStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (developerId.trim().length < 2) {
      setError('Developer ID must be at least 2 characters.');
      return;
    }
    if (passcode.length < 6) {
      setError('Passcode must be at least 6 characters.');
      return;
    }
    if (passcode !== confirmPasscode) {
      setError('Passcodes do not match.');
      return;
    }
    setBusy(true);
    try {
      const session = await setupDeveloperCredential({
        developerId: developerId.trim(),
        passcode,
      });
      setDeveloperId('');
      setPasscode('');
      setConfirmPasscode('');
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not provision developer access.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const session = await verifyDeveloperCredential({
        developerId: developerId.trim(),
        passcode,
      });
      setDeveloperId('');
      setPasscode('');
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid Developer ID or passcode.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/55 dark:bg-black/75 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Developer Access"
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
                {!adminSignedIn
                  ? 'Verify Admin Account'
                  : configured
                    ? 'Developer Access'
                    : 'Set Up Developer Passcode'}
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {!adminSignedIn
                  ? 'Firestore-verified Admin Google account required'
                  : configured
                    ? 'Session clears automatically when this tab closes'
                    : 'One-time setup stored as salted hash in Firestore'}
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
            Checking Firestore access...
          </div>
        ) : !adminSignedIn ? (
          <div className="space-y-3.5">
            {notAdminEmail ? (
              <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 space-y-1">
                <p className="font-semibold">Admin privileges required</p>
                <p>
                  Signed in as <span className="font-mono">{notAdminEmail}</span>. Switch to an Admin Google account to unlock Developer Maintenance Controls.
                </p>
              </div>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Sign in with your verified Admin Google account so Firestore security rules authorize changes to global maintenance state.
              </p>
            )}

            {error && (
              <div
                role="alert"
                className="p-2.5 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {error}
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConnectAdminGoogle()}
              className="w-full min-h-[44px] py-2.5 px-4 text-xs font-semibold rounded-xl btn-primary inline-flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <Cloud className="w-4 h-4" />
              {busy
                ? 'Connecting Google...'
                : notAdminEmail
                  ? 'Switch to Admin Google Account'
                  : 'Continue with Admin Google'}
            </button>
          </div>
        ) : !configured ? (
          <form onSubmit={handleSetupSubmit} className="space-y-3">
            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/25 text-[11px] text-sky-900 dark:text-sky-200">
              Verified as <span className="font-mono font-semibold">{adminEmail}</span>. Create your Developer ID and Passcode once—stored securely as a salted PBKDF2-SHA256 hash in Firestore.
            </div>

            <div>
              <label
                htmlFor="stealth-setup-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Developer ID
              </label>
              <input
                id="stealth-setup-id"
                type="text"
                required
                autoFocus
                value={developerId}
                onChange={(e) => setDeveloperId(e.target.value)}
                placeholder="e.g. Dev"
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="stealth-setup-pass"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Passcode (min 6 characters)
              </label>
              <input
                id="stealth-setup-pass"
                type={showPasscode ? 'text' : 'password'}
                required
                minLength={6}
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode"
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label
                htmlFor="stealth-setup-confirm"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Confirm Passcode
              </label>
              <input
                id="stealth-setup-confirm"
                type={showPasscode ? 'text' : 'password'}
                required
                minLength={6}
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder="Re-enter passcode"
                className="w-full min-h-[42px] px-3 py-2 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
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
              {busy ? 'Saving...' : 'Save & Open Maintenance Control'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSignInSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="priv-access-user"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Developer ID
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="priv-access-user"
                  type="text"
                  required
                  autoFocus
                  autoComplete="off"
                  value={developerId}
                  onChange={(e) => setDeveloperId(e.target.value)}
                  placeholder="Enter Developer ID"
                  className="w-full min-h-[44px] pl-10 pr-3.5 py-2 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="priv-access-pass"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Passcode
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="priv-access-pass"
                  type={showPasscode ? 'text' : 'password'}
                  required
                  autoComplete="off"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter passcode"
                  className="w-full min-h-[44px] pl-10 pr-11 py-2 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white"
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                >
                  {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
              {busy ? 'Verifying...' : 'Verify & Open Control Panel'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
