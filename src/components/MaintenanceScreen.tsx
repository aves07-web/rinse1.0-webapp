import { useEffect, useRef, useState } from 'react';
import { Clock, ShieldAlert, Wrench } from 'lucide-react';
import rinseLogo from '../assets/images/rinse_logo_1795028808300.jpg';
import type { MaintenanceControlState, StealthDeveloperSession } from '../types/erp';
import { PrivilegedAccessModal } from './PrivilegedAccessModal';
import {
  applyColorScheme,
  ColorScheme,
  getInitialColorScheme,
  ThemeToggleSwitch,
} from './ThemeToggleSwitch';

interface MaintenanceScreenProps {
  maintenance: MaintenanceControlState;
  companyName?: string;
  onDevAuthenticated: (session: StealthDeveloperSession) => void;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function MaintenanceScreen({
  maintenance,
  companyName,
  onDevAuthenticated,
}: MaintenanceScreenProps) {
  const [scheme, setScheme] = useState<ColorScheme>(() => getInitialColorScheme());
  const [accessModalOpen, setAccessModalOpen] = useState(false);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const logoClicksRef = useRef<number[]>([]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        setAccessModalOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleStealthLogoTap = () => {
    const now = Date.now();
    const recent = logoClicksRef.current.filter((t) => now - t < 2200);
    recent.push(now);
    logoClicksRef.current = recent;
    if (recent.length >= 5) {
      logoClicksRef.current = [];
      setAccessModalOpen(true);
    }
  };

  const remainingMs =
    maintenance.endTime !== null ? Math.max(0, maintenance.endTime - nowTickMs) : null;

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
          <div
            onClick={handleStealthLogoTap}
            className="w-16 h-16 mx-auto rounded-2xl bg-white p-1.5 shadow-md border border-slate-200/80 dark:border-white/20 overflow-hidden select-none"
          >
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
              Scheduled Maintenance
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              We&apos;ll be back shortly!
            </h1>
          </div>

          <div className="p-4 rounded-2xl bg-white/75 dark:bg-[#111621]/90 border border-slate-200/80 dark:border-white/12">
            <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
              {maintenance.message}
            </p>
          </div>

          {maintenance.endTime !== null && remainingMs !== null && (
            <div className="p-4 rounded-2xl bg-slate-100/80 dark:bg-[#111621]/80 border border-slate-200/70 dark:border-white/12 space-y-1.5">
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <Clock className="w-3.5 h-3.5 text-[#0071E3] dark:text-sky-400" />
                Time Remaining
              </div>
              <div className="text-3xl sm:text-4xl font-mono font-bold tracking-tight text-[#0071E3] dark:text-sky-300 tabular-nums">
                {formatCountdown(remainingMs)}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Expected resume at{' '}
                <strong className="text-slate-800 dark:text-slate-200 font-mono">
                  {new Date(maintenance.endTime).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </strong>
              </p>
            </div>
          )}

          <div className="pt-1 flex items-center justify-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
            <span>Workspace access will resume automatically once maintenance finishes.</span>
          </div>
        </div>
      </div>

      <PrivilegedAccessModal
        open={accessModalOpen}
        onClose={() => setAccessModalOpen(false)}
        onAuthenticated={(session) => {
          setAccessModalOpen(false);
          onDevAuthenticated(session);
        }}
      />
    </div>
  );
}
