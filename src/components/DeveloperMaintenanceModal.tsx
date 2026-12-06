import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  KeyRound,
  LogOut,
  Power,
  RotateCcw,
  Shield,
  Wrench,
  X,
} from 'lucide-react';
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  isMaintenanceEffectivelyActive,
  rotateDeveloperCredential,
  saveMaintenanceControl,
} from '../services/devApi';
import type { MaintenanceControlState, StealthDeveloperSession } from '../types/erp';

interface DeveloperMaintenanceModalProps {
  open: boolean;
  session: StealthDeveloperSession;
  maintenance: MaintenanceControlState;
  onClose: () => void;
  onEndSession: () => void;
  onMaintenanceSaved?: (next: MaintenanceControlState) => void;
}

type TimerChoice = '15' | '30' | '60' | 'manual' | 'custom_minutes' | 'custom_end';

function toLocalDateTimeInput(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function formatLiveCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function DeveloperMaintenanceModal({
  open,
  session,
  maintenance,
  onClose,
  onEndSession,
  onMaintenanceSaved,
}: DeveloperMaintenanceModalProps) {
  const [timerChoice, setTimerChoice] = useState<TimerChoice>('15');
  const [customMinutes, setCustomMinutes] = useState('45');
  const [customEndLocal, setCustomEndLocal] = useState(() =>
    toLocalDateTimeInput(Date.now() + 30 * 60_000)
  );
  const [message, setMessage] = useState(maintenance.message || DEFAULT_MAINTENANCE_MESSAGE);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Passcode rotation drawer
  const [showRotate, setShowRotate] = useState(false);
  const [currentPass, setCurrentPass] = useState('');
  const [newPass, setNewPass] = useState('');

  useEffect(() => {
    if (!open) return;
    setMessage(maintenance.message || DEFAULT_MAINTENANCE_MESSAGE);
    if (maintenance.endTime && maintenance.endTime > Date.now()) {
      setCustomEndLocal(toLocalDateTimeInput(maintenance.endTime));
    }
    setFeedback(null);
  }, [open, maintenance.message, maintenance.endTime]);

  useEffect(() => {
    if (!open) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const effectivelyActive = isMaintenanceEffectivelyActive(maintenance, nowMs);
  const expiredWhileFlagged =
    maintenance.isActive && maintenance.endTime !== null && nowMs >= maintenance.endTime;

  const remainingMs = useMemo(() => {
    if (!effectivelyActive || maintenance.endTime === null) return null;
    return Math.max(0, maintenance.endTime - nowMs);
  }, [effectivelyActive, maintenance.endTime, nowMs]);

  if (!open) return null;

  const computeSelectedEndTime = (): number | null => {
    if (timerChoice === 'manual') return null;
    if (timerChoice === '15') return Date.now() + 15 * 60_000;
    if (timerChoice === '30') return Date.now() + 30 * 60_000;
    if (timerChoice === '60') return Date.now() + 60 * 60_000;
    if (timerChoice === 'custom_minutes') {
      const mins = Math.max(1, Math.min(10_080, Math.trunc(Number(customMinutes) || 15)));
      return Date.now() + mins * 60_000;
    }
    const parsed = Date.parse(customEndLocal);
    if (Number.isNaN(parsed) || parsed <= Date.now()) {
      throw new Error('Choose a future custom end time.');
    }
    return parsed;
  };

  const handleActivateOrUpdate = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const endTime = computeSelectedEndTime();
      const saved = await saveMaintenanceControl({
        isActive: true,
        endTime,
        message,
      });
      onMaintenanceSaved?.(saved);
      setFeedback({
        type: 'ok',
        text: 'Maintenance Mode is ON and synced to all connected browsers via Firestore.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to update maintenance state.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleTurnOff = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const saved = await saveMaintenanceControl({
        isActive: false,
        endTime: null,
        message,
      });
      onMaintenanceSaved?.(saved);
      setFeedback({
        type: 'ok',
        text: 'Maintenance Mode turned OFF. Workspace restored for all users.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to turn off maintenance mode.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleRotatePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      await rotateDeveloperCredential({
        currentPasscode: currentPass,
        newPasscode: newPass,
      });
      setCurrentPass('');
      setNewPass('');
      setShowRotate(false);
      setFeedback({ type: 'ok', text: 'Developer passcode updated in Firestore.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not update passcode.',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-4 bg-slate-950/55 dark:bg-black/75 backdrop-blur-sm overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Developer Maintenance Control"
    >
      <div
        className="w-full max-w-xl liquid-glass-elevated rounded-3xl p-5 sm:p-6 space-y-4 my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200/70 dark:border-white/12">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#0071E3]/12 dark:bg-sky-500/15 border border-[#0071E3]/25 dark:border-sky-400/25 flex items-center justify-center text-[#0071E3] dark:text-sky-400 shrink-0">
              <Wrench className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                  Developer Maintenance Control
                </h2>
                <span
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg text-[10px] font-semibold border ${
                    effectivelyActive
                      ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                      : expiredWhileFlagged
                        ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      effectivelyActive
                        ? 'bg-rose-500 animate-pulse'
                        : expiredWhileFlagged
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                    }`}
                  />
                  {effectivelyActive
                    ? 'MAINTENANCE ON'
                    : expiredWhileFlagged
                      ? 'TIMER EXPIRED'
                      : 'MAINTENANCE OFF'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                Stealth session ({session.userId}) · Workspace remains unlocked for live testing · Zero Black Box trace
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Minimize control panel"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Status & Immediate ON/OFF Bar */}
        <div className="p-3.5 rounded-2xl bg-white/75 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              {effectivelyActive
                ? 'Clients are seeing the Scheduled Maintenance screen'
                : 'Normal clients have full workspace access'}
            </p>
            {remainingMs !== null ? (
              <p className="text-xs font-mono text-[#0071E3] dark:text-sky-300 inline-flex items-center gap-1.5 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                Live countdown: {formatLiveCountdown(remainingMs)}
              </p>
            ) : (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Synced via Firestore <span className="font-mono">system_control/maintenance</span>
              </p>
            )}
          </div>

          {effectivelyActive || maintenance.isActive ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTurnOff()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-xs disabled:opacity-60"
            >
              <Power className="w-3.5 h-3.5" />
              Turn OFF Maintenance
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleActivateOrUpdate()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl btn-primary text-xs font-semibold disabled:opacity-60"
            >
              <Power className="w-3.5 h-3.5" />
              Turn ON Now
            </button>
          )}
        </div>

        {/* Countdown Timer Presets */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
            Countdown Timer
          </label>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: '15', label: '15 mins' },
                { id: '30', label: '30 mins' },
                { id: '60', label: '1 hour' },
                { id: 'manual', label: 'Manual OFF' },
                { id: 'custom_minutes', label: 'Custom mins' },
                { id: 'custom_end', label: 'Custom end time' },
              ] as Array<{ id: TimerChoice; label: string }>
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimerChoice(opt.id)}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-colors ${
                  timerChoice === opt.id
                    ? 'bg-[#0071E3] text-white border-[#0071E3]'
                    : 'bg-white/80 dark:bg-[#111621] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/15 hover:border-[#0071E3]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {timerChoice === 'custom_minutes' && (
            <div className="flex items-center gap-2 pt-1">
              <input
                type="number"
                min={1}
                max={10080}
                value={customMinutes}
                onChange={(e) => setCustomMinutes(e.target.value)}
                className="w-28 min-h-[38px] px-3 py-1.5 text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
              <span className="text-xs text-slate-500 dark:text-slate-400">minutes</span>
            </div>
          )}

          {timerChoice === 'custom_end' && (
            <div className="pt-1">
              <input
                type="datetime-local"
                value={customEndLocal}
                onChange={(e) => setCustomEndLocal(e.target.value)}
                className="w-full min-h-[38px] px-3 py-1.5 text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}
        </div>

        {/* Custom Message */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
              Maintenance Message (Displayed to Clients)
            </label>
            <button
              type="button"
              onClick={() => setMessage(DEFAULT_MAINTENANCE_MESSAGE)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0071E3] dark:text-sky-400 hover:underline"
            >
              <RotateCcw className="w-3 h-3" />
              Default
            </button>
          </div>
          <textarea
            rows={3}
            maxLength={1000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            className="w-full px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
          />
        </div>

        {feedback && (
          <div
            role="status"
            className={`p-3 rounded-xl border text-xs font-medium flex items-center gap-2 ${
              feedback.type === 'ok'
                ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                : 'bg-rose-500/12 border-rose-500/30 text-rose-700 dark:text-rose-300'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <Shield className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        {/* Primary Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-white/12">
          <button
            type="button"
            onClick={() => setShowRotate((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#0071E3] dark:hover:text-sky-400"
          >
            <KeyRound className="w-3.5 h-3.5" />
            {showRotate ? 'Hide Passcode Update' : 'Change Developer Passcode'}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleActivateOrUpdate()}
              className="min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl btn-primary disabled:opacity-60"
            >
              {busy
                ? 'Saving...'
                : effectivelyActive
                  ? 'Apply Timer / Message'
                  : 'Activate Maintenance'}
            </button>
          </div>
        </div>

        {showRotate && (
          <form
            onSubmit={handleRotatePasscode}
            className="p-3.5 rounded-2xl bg-white/60 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 space-y-2.5"
          >
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              Update Stealth Developer Passcode
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="password"
                required
                value={currentPass}
                onChange={(e) => setCurrentPass(e.target.value)}
                placeholder="Current passcode"
                className="min-h-[38px] px-3 py-1.5 text-xs rounded-xl bg-white/85 dark:bg-[#0d121c] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
              <input
                type="password"
                required
                minLength={6}
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="New passcode (min 6 chars)"
                className="min-h-[38px] px-3 py-1.5 text-xs rounded-xl bg-white/85 dark:bg-[#0d121c] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-xl btn-secondary disabled:opacity-60"
            >
              Update Passcode
            </button>
          </form>
        )}

        {/* Session Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-white/12">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-xl btn-secondary"
          >
            Keep Testing Live Workspace
          </button>
          <button
            type="button"
            onClick={onEndSession}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-xl border border-rose-200 dark:border-rose-400/30 bg-white/80 dark:bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/20"
          >
            <LogOut className="w-3.5 h-3.5" />
            End Stealth Dev Session
          </button>
        </div>
      </div>
    </div>
  );
}
