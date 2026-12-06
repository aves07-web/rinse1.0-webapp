import { useEffect, useMemo, useState } from 'react';
import { Clock, Lock, RefreshCw, ShieldAlert, Wrench } from 'lucide-react';
import rinseLogo from '../assets/images/rinse_logo_1795028808300.jpg';
import type { DeveloperSessionInfo, PublicMaintenanceStatus } from '../types/erp';
import { PrivilegedAccessModal } from './PrivilegedAccessModal';
import {
  applyColorScheme,
  ColorScheme,
  getInitialColorScheme,
  ThemeToggleSwitch,
} from './ThemeToggleSwitch';

interface MaintenanceScreenProps {
  maintenance: PublicMaintenanceStatus;
  companyName?: string;
  onRefreshStatus: () => Promise<void>;
  onDevAuthenticated: (result: { sessionToken: string; session: DeveloperSessionInfo }) => void;
}

function formatRemainingTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  }
  return `${mins}m ${String(secs).padStart(2, '0')}s`;
}

export function MaintenanceScreen({
  maintenance,
  companyName,
  onRefreshStatus,
  onDevAuthenticated,
}: MaintenanceScreenProps) {
  const [scheme, setScheme] = useState<ColorScheme>(() => getInitialColorScheme());
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  const serverClockOffsetMs = useMemo(() => {
    const srv = Date.parse(maintenance.serverTime);
    if (Number.isNaN(srv)) return 0;
    return srv - Date.now();
  }, [maintenance.serverTime]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setAccessModalOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const estimatedEndMs = maintenance.estimatedEndAt
    ? Date.parse(maintenance.estimatedEndAt)
    : Number.NaN;
  const remainingMs =
    !Number.isNaN(estimatedEndMs) ? estimatedEndMs - (nowTickMs + serverClockOffsetMs) : null;

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col items-center justify-center p-4 sm:p-8 relative overflow-hidden">
      <div className="fixed top-4 right-4 z-20">
        <ThemeToggleSwitch
          scheme={scheme}
          onToggle={() => {
            const next: ColorScheme = scheme === 'dark' ? 'light' : 'dark';
            applyColorScheme(next);
            setScheme(next);
          }}
        />
      </div>

      <div className="w-full max-w-lg space-y-5 relative z-10">
        <div className="text-center space-y-2.5">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-white p-1.5 shadow-md border border-slate-200/80 dark:border-white/20 overflow-hidden">
            <img
              src={rinseLogo}
              alt="Rinse logo"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          <p className="text-xs font-semibold tracking-wider uppercase text-slate-500 dark:text-slate-400">
            {companyName || 'Rinse'}
          </p>
        </div>

        <div className="liquid-glass-elevated rounded-3xl p-6 sm:p-8 space-y-5 text-center">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-[#0071E3]/10 dark:bg-sky-500/15 border border-[#0071E3]/20 dark:border-sky-400/25 flex items-center justify-center text-[#0071E3] dark:text-sky-400">
            <Wrench className="w-7 h-7 animate-pulse" />
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/12 border border-amber-500/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300">
              <ShieldAlert className="w-3.5 h-3.5" />
              Maintenance in progress
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              We&apos;ll be back shortly!
            </h1>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#0071E3] dark:text-sky-300">
              {maintenance.displayReason}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white/70 dark:bg-[#111621]/90 border border-slate-200/80 dark:border-white/12">
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {maintenance.publicMessage}
            </p>
          </div>

          {maintenance.estimatedEndAt && (
            <div className="flex flex-col sm:flex-row items-center justify-center gap-3 p-3.5 rounded-2xl bg-slate-100/70 dark:bg-[#111621]/70 border border-slate-200/70 dark:border-white/10 text-xs">
              <div className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                <Clock className="w-4 h-4 text-[#0071E3] dark:text-sky-400" />
                <span>Estimated completion:</span>
                <strong className="text-slate-900 dark:text-white font-mono">
                  {new Date(maintenance.estimatedEndAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </strong>
              </div>
              {remainingMs !== null && (
                <span className="px-2.5 py-1 rounded-lg bg-white/85 dark:bg-[#182032] border border-slate-200 dark:border-white/15 font-mono font-semibold text-[#0071E3] dark:text-sky-300 tabular-nums">
                  {remainingMs > 0 ? `${formatRemainingTime(remainingMs)} left` : 'Finalizing...'}
                </span>
              )}
            </div>
          )}

          <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
              Application will resume automatically once complete.
            </span>
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl btn-secondary text-xs font-medium disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              Check Status
            </button>
          </div>
        </div>

        <div className="flex items-center justify-center">
          <button
            type="button"
            onClick={() => setAccessModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300 transition-colors"
            title="System Access"
          >
            <Lock className="w-3 h-3" />
            System Access
          </button>
        </div>
      </div>

      <PrivilegedAccessModal
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        onAuthenticated={(res) => {
          setAccessModalOpen(false);
          onDevAuthenticated(res);
        }}
      />
    </div>
  );
}
