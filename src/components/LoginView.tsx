import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Cloud, CloudOff, Eye, EyeOff, Lock, Shield, UserCheck } from 'lucide-react';
import rinseLogo from '../assets/images/rinse_logo_1795028808300.jpg';
import { DeveloperSessionInfo, UserAccount, UserRole } from '../types/erp';
import { PrivilegedAccessModal } from './PrivilegedAccessModal';
import {
  applyColorScheme,
  ColorScheme,
  getInitialColorScheme,
  ThemeToggleSwitch,
} from './ThemeToggleSwitch';

interface LoginViewProps {
  companyName: string;
  companyTagline: string;
  users: UserAccount[];
  onLoginSuccess: (user: UserAccount) => void;
  onDevAuthenticated?: (result: { sessionToken: string; session: DeveloperSessionInfo }) => void;
  firebaseAuthReady?: boolean;
  firebaseUser?: User | null;
  firestoreStatus?: 'disconnected' | 'connecting' | 'synced' | 'unauthorized' | 'error';
  firestoreStatusMessage?: string;
  onGoogleSignIn?: () => Promise<void>;
  onGoogleSignOut?: () => Promise<void>;
}

const ROLES: UserRole[] = ['Owner', 'Manager', 'Counter Staff', 'Floor Operator'];

export function LoginView({
  companyName,
  companyTagline,
  users,
  onLoginSuccess,
  onDevAuthenticated,
  firebaseAuthReady = false,
  firebaseUser = null,
  firestoreStatus = 'disconnected',
  firestoreStatusMessage = '',
  onGoogleSignIn,
  onGoogleSignOut,
}: LoginViewProps) {
  const [scheme, setScheme] = useState<ColorScheme>(() => getInitialColorScheme());
  const [selectedRole, setSelectedRole] = useState<UserRole>('Owner');
  const [userId, setUserId] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleError, setGoogleError] = useState('');
  const [privAccessOpen, setPrivAccessOpen] = useState(false);

  useEffect(() => {
    if (!onDevAuthenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setPrivAccessOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onDevAuthenticated]);

  const handleToggleScheme = () => {
    setScheme((prev) => {
      const next: ColorScheme = prev === 'dark' ? 'light' : 'dark';
      applyColorScheme(next);
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const trimmedId = userId.trim().toLowerCase();
    const matched = users.find((u) => u.id.toLowerCase() === trimmedId);

    if (!matched) {
      setError('User ID not found. Please check your credentials.');
      return;
    }
    if (!matched.active) {
      setError('This user account has been deactivated by the Owner.');
      return;
    }
    if (matched.role !== selectedRole) {
      setError(
        `Role mismatch: "${matched.id}" is assigned to ${matched.role}, not ${selectedRole}.`
      );
      return;
    }
    if (matched.password !== password) {
      setError('Incorrect password for this User ID.');
      return;
    }

    onLoginSuccess(matched);
  };

  const handleGoogleConnect = async () => {
    if (!onGoogleSignIn) return;
    setGoogleBusy(true);
    setGoogleError('');
    try {
      await onGoogleSignIn();
    } catch (err) {
      setGoogleError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 sm:p-8 relative">
      <div className="fixed top-4 right-4 z-20">
        <ThemeToggleSwitch scheme={scheme} onToggle={handleToggleScheme} />
      </div>

      <div className="w-full max-w-md space-y-4 sm:space-y-5">
        <div className="text-center space-y-2.5">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-white p-1.5 shadow-md border border-slate-200/80 dark:border-white/20 overflow-hidden">
            <img
              src={rinseLogo}
              alt="Rinse logo"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <div className="space-y-1">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Rinse
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400">
              {companyName && companyName !== 'Rinse' ? `${companyName} · ` : ''}
              {companyTagline}
            </p>
          </div>
        </div>

        <div className="liquid-glass-elevated rounded-3xl p-5 sm:p-7 space-y-5">
          <div className="flex items-center justify-between pb-4 border-b border-slate-200/70 dark:border-white/12">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Workstation Sign In
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Enter your User ID, password, and assigned role
              </p>
            </div>
            <Shield className="w-5 h-5 text-[#0071E3] dark:text-sky-400" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Select Role
              </label>
              <div className="grid grid-cols-2 gap-1.5 p-1 liquid-glass-subtle rounded-2xl">
                {ROLES.map((role) => (
                  <button
                    key={role}
                    type="button"
                    onClick={() => {
                      setSelectedRole(role);
                      setError('');
                    }}
                    className={`min-h-[42px] px-3 py-2 text-xs font-medium rounded-xl transition-all whitespace-nowrap active:scale-[0.98] ${
                      selectedRole === role
                        ? 'bg-white dark:bg-[#1c263b] text-slate-900 dark:text-white shadow-xs border border-white/70 dark:border-white/20'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {role}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label
                htmlFor="login-user-id"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                User ID
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-user-id"
                  type="text"
                  required
                  autoComplete="username"
                  value={userId}
                  onChange={(e) => setUserId(e.target.value)}
                  placeholder="Enter your User ID"
                  className="w-full min-h-[46px] pl-10 pr-3.5 py-2.5 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3]"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                Password
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter password"
                  className="w-full min-h-[46px] pl-10 pr-11 py-2.5 text-sm rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3]"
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
                className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs font-medium text-rose-700 dark:text-rose-300"
              >
                {error}
              </div>
            )}

            <button
              type="submit"
              className="w-full min-h-[48px] py-2.5 px-4 text-sm font-semibold rounded-2xl btn-primary"
            >
              Sign In as {selectedRole}
            </button>
          </form>

          {onGoogleSignIn && (
            <div className="pt-4 border-t border-slate-200/70 dark:border-white/12 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                  {firebaseUser && firestoreStatus === 'synced' ? (
                    <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <CloudOff className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  Cloud Real-Time Sync (Firestore)
                </span>
                {firebaseUser && onGoogleSignOut && (
                  <button
                    type="button"
                    onClick={() => void onGoogleSignOut()}
                    className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400"
                  >
                    Disconnect
                  </button>
                )}
              </div>

              {!firebaseAuthReady ? (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Checking cloud session...
                </p>
              ) : firebaseUser ? (
                <div
                  className={`p-2.5 rounded-xl border text-[11px] space-y-1 ${
                    firestoreStatus === 'synced'
                      ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                      : firestoreStatus === 'unauthorized' || firestoreStatus === 'error'
                        ? 'bg-amber-500/12 border-amber-500/30 text-amber-800 dark:text-amber-300'
                        : 'liquid-glass-subtle text-slate-700 dark:text-slate-200'
                  }`}
                >
                  <p className="font-medium truncate">
                    {firebaseUser.email || firebaseUser.displayName}
                  </p>
                  <p className="opacity-90">
                    {firestoreStatusMessage ||
                      (firestoreStatus === 'synced'
                        ? 'Live multi-user Firestore sync active.'
                        : 'Connecting to Firestore...')}
                  </p>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleGoogleConnect()}
                  disabled={googleBusy}
                  className="w-full min-h-[44px] py-2 px-3.5 text-xs font-semibold rounded-xl btn-secondary inline-flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <Cloud className="w-3.5 h-3.5 text-[#0071E3] dark:text-sky-400" />
                  {googleBusy ? 'Connecting Google Sync...' : 'Connect Cloud Sync with Google'}
                </button>
              )}

              {googleError && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
                  {googleError}
                </p>
              )}
            </div>
          )}
        </div>

        {onDevAuthenticated && (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={() => setPrivAccessOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-[11px] text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 transition-colors"
              title="System Access"
            >
              <Lock className="w-3 h-3" />
              System Access
            </button>
          </div>
        )}
      </div>

      {onDevAuthenticated && (
        <PrivilegedAccessModal
          open={privAccessOpen}
          onClose={() => setPrivAccessOpen(false)}
          onAuthenticated={(res) => {
            setPrivAccessOpen(false);
            onDevAuthenticated(res);
          }}
        />
      )}
    </div>
  );
}
