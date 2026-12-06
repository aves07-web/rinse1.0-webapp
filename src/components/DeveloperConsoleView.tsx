import { useCallback, useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  KeyRound,
  Lock,
  LogOut,
  Play,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import {
  changeDeveloperPassword,
  confirmDeveloperMfa,
  DEFAULT_MAINTENANCE_MESSAGE,
  disableDeveloperMfa,
  enrollDeveloperMfa,
  fetchDeveloperMaintenance,
  fetchSecurityAuditLogs,
  MAINTENANCE_CATEGORIES,
  scheduleMaintenanceWindow,
  startMaintenanceImmediate,
  stopMaintenanceMode,
  updateMaintenanceSettings,
} from '../services/devApi';
import type {
  DeveloperMaintenanceStatus,
  DeveloperSessionInfo,
  MaintenanceCategory,
  SecurityAuditEntry,
} from '../types/erp';

interface DeveloperConsoleViewProps {
  devToken: string | null;
  devSession: DeveloperSessionInfo;
  onMaintenanceChanged?: (status: DeveloperMaintenanceStatus) => void;
  onSessionUpdated?: (session: DeveloperSessionInfo) => void;
  onLogoutDeveloper: () => Promise<void>;
}

const DURATION_PRESETS: Array<{ label: string; minutes: number | null }> = [
  { label: '5 min', minutes: 5 },
  { label: '10 min', minutes: 10 },
  { label: '15 min', minutes: 15 },
  { label: '30 min', minutes: 30 },
  { label: '1 hour', minutes: 60 },
  { label: '2 hours', minutes: 120 },
  { label: 'Manual Stop', minutes: null },
];

function toLocalDateTimeInputValue(iso?: string | null): string {
  const date = iso ? new Date(iso) : new Date(Date.now() + 10 * 60_000);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

function formatCountdown(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return h > 0
    ? `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`
    : `${m}m ${String(s).padStart(2, '0')}s`;
}

export function DeveloperConsoleView({
  devToken,
  devSession,
  onMaintenanceChanged,
  onSessionUpdated,
  onLogoutDeveloper,
}: DeveloperConsoleViewProps) {
  const [status, setStatus] = useState<DeveloperMaintenanceStatus | null>(null);
  const [auditLogs, setAuditLogs] = useState<SecurityAuditEntry[]>([]);
  const [chainValid, setChainValid] = useState(true);
  const [totalAuditEntries, setTotalAuditEntries] = useState(0);
  const [auditFilter, setAuditFilter] = useState('');

  // Form states
  const [startMode, setStartMode] = useState<'immediate' | 'scheduled'>('immediate');
  const [scheduledLocal, setScheduledLocal] = useState(() => toLocalDateTimeInputValue());
  const [durationMode, setDurationMode] = useState<number | 'custom' | null>(15);
  const [customMinutes, setCustomMinutes] = useState('45');
  const [category, setCategory] = useState<MaintenanceCategory>('Server Maintenance');
  const [customCategoryLabel, setCustomCategoryLabel] = useState('');
  const [publicMessage, setPublicMessage] = useState(DEFAULT_MAINTENANCE_MESSAGE);
  const [internalNotes, setInternalNotes] = useState('');

  // Security controls state
  const [currPass, setCurrPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [mfaEnrollSecret, setMfaEnrollSecret] = useState('');
  const [mfaQrDataUrl, setMfaQrDataUrl] = useState('');
  const [mfaConfirmCode, setMfaConfirmCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [disableMfaPass, setDisableMfaPass] = useState('');

  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());

  const loadConsoleData = useCallback(async () => {
    try {
      const [mStatus, logs] = await Promise.all([
        fetchDeveloperMaintenance(devToken),
        fetchSecurityAuditLogs(devToken, 200),
      ]);
      setStatus(mStatus);
      onMaintenanceChanged?.(mStatus);
      setCategory(mStatus.category);
      setCustomCategoryLabel(mStatus.customCategoryLabel || '');
      setPublicMessage(mStatus.publicMessage || DEFAULT_MAINTENANCE_MESSAGE);
      setInternalNotes(mStatus.internalNotes || '');
      if (mStatus.durationMinutes === null) {
        setDurationMode(null);
      } else if ([5, 10, 15, 30, 60, 120].includes(mStatus.durationMinutes)) {
        setDurationMode(mStatus.durationMinutes);
      } else {
        setDurationMode('custom');
        setCustomMinutes(String(mStatus.durationMinutes));
      }
      if (mStatus.scheduledStartAt) {
        setScheduledLocal(toLocalDateTimeInputValue(mStatus.scheduledStartAt));
      }

      setAuditLogs(logs.entries);
      setChainValid(logs.valid);
      setTotalAuditEntries(logs.totalEntries);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load Developer Console state.',
      });
    }
  }, [devToken, onMaintenanceChanged]);

  useEffect(() => {
    void loadConsoleData();
  }, [loadConsoleData]);

  useEffect(() => {
    const tick = window.setInterval(() => {
      setNowTick(Date.now());
    }, 1000);
    return () => window.clearInterval(tick);
  }, []);

  // Poll console data every 5 seconds while scheduled/active to keep countdown & auto-transitions synced
  useEffect(() => {
    if (!status || status.mode === 'off') return;
    const id = window.setInterval(() => {
      void loadConsoleData();
    }, 5000);
    return () => window.clearInterval(id);
  }, [status?.mode, loadConsoleData]);

  const effectiveDurationMinutes = useMemo<number | null>(() => {
    if (durationMode === null) return null;
    if (durationMode === 'custom') {
      const parsed = Math.trunc(Number(customMinutes));
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 15;
    }
    return durationMode;
  }, [durationMode, customMinutes]);

  const serverOffsetMs = useMemo(() => {
    if (!status?.serverTime) return 0;
    const srv = Date.parse(status.serverTime);
    return Number.isNaN(srv) ? 0 : srv - Date.now();
  }, [status?.serverTime]);

  const activeRemainingMs = useMemo(() => {
    if (!status) return null;
    const targetIso =
      status.mode === 'active'
        ? status.estimatedEndAt
        : status.mode === 'scheduled'
          ? status.scheduledStartAt
          : null;
    if (!targetIso) return null;
    const targetMs = Date.parse(targetIso);
    if (Number.isNaN(targetMs)) return null;
    return targetMs - (nowTick + serverOffsetMs);
  }, [status, nowTick, serverOffsetMs]);

  const handleApplyMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      let next: DeveloperMaintenanceStatus;
      if (startMode === 'scheduled') {
        const parsedStart = new Date(scheduledLocal);
        if (Number.isNaN(parsedStart.getTime())) {
          throw new Error('Select a valid future date and time.');
        }
        const res = await scheduleMaintenanceWindow(devToken, {
          scheduledStartAt: parsedStart.toISOString(),
          category,
          customCategoryLabel,
          publicMessage,
          internalNotes,
          durationMinutes: effectiveDurationMinutes,
        });
        next = res.status;
        setFeedback({ type: 'ok', text: 'Maintenance window scheduled on server.' });
      } else {
        const res = await startMaintenanceImmediate(devToken, {
          category,
          customCategoryLabel,
          publicMessage,
          internalNotes,
          durationMinutes: effectiveDurationMinutes,
        });
        next = res.status;
        setFeedback({ type: 'ok', text: 'Maintenance Mode activated globally.' });
      }
      setStatus(next);
      onMaintenanceChanged?.(next);
      const logs = await fetchSecurityAuditLogs(devToken, 200);
      setAuditLogs(logs.entries);
      setChainValid(logs.valid);
      setTotalAuditEntries(logs.totalEntries);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to apply maintenance configuration.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateLive = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await updateMaintenanceSettings(devToken, {
        category,
        customCategoryLabel,
        publicMessage,
        internalNotes,
        durationMinutes: effectiveDurationMinutes,
      });
      setStatus(res.status);
      onMaintenanceChanged?.(res.status);
      setFeedback({ type: 'ok', text: 'Live maintenance settings updated.' });
      const logs = await fetchSecurityAuditLogs(devToken, 200);
      setAuditLogs(logs.entries);
      setChainValid(logs.valid);
      setTotalAuditEntries(logs.totalEntries);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Update failed.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStopMaintenance = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await stopMaintenanceMode(devToken);
      setStatus(res.status);
      onMaintenanceChanged?.(res.status);
      setFeedback({ type: 'ok', text: 'Maintenance Mode deactivated. Normal service restored.' });
      const logs = await fetchSecurityAuditLogs(devToken, 200);
      setAuditLogs(logs.entries);
      setChainValid(logs.valid);
      setTotalAuditEntries(logs.totalEntries);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not stop maintenance mode.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      await changeDeveloperPassword(devToken, {
        currentPassword: currPass,
        newPassword: newPass,
      });
      setCurrPass('');
      setNewPass('');
      setFeedback({ type: 'ok', text: 'Developer password rotated successfully.' });
      await loadConsoleData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to change password.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStartMfaEnroll = async () => {
    setFeedback(null);
    setBusy(true);
    try {
      const res = await enrollDeveloperMfa(devToken);
      setMfaEnrollSecret(res.secret);
      const qr = await QRCode.toDataURL(res.otpauthUrl, { width: 180, margin: 1 });
      setMfaQrDataUrl(qr);
      setRecoveryCodes([]);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to initiate MFA enrollment.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      const res = await confirmDeveloperMfa(devToken, mfaConfirmCode);
      setRecoveryCodes(res.recoveryCodes);
      setMfaEnrollSecret('');
      setMfaQrDataUrl('');
      setMfaConfirmCode('');
      onSessionUpdated?.({ ...devSession, mfaEnabled: true });
      setFeedback({
        type: 'ok',
        text: 'TOTP MFA enabled. Save the one-time recovery codes shown below.',
      });
      await loadConsoleData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Invalid MFA confirmation code.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDisableMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    try {
      await disableDeveloperMfa(devToken, disableMfaPass);
      setDisableMfaPass('');
      setRecoveryCodes([]);
      onSessionUpdated?.({ ...devSession, mfaEnabled: false });
      setFeedback({ type: 'ok', text: 'MFA disabled for Developer account.' });
      await loadConsoleData();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not disable MFA.',
      });
    } finally {
      setBusy(false);
    }
  };

  const filteredLogs = useMemo(() => {
    const q = auditFilter.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.eventType.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q) ||
        l.actor.toLowerCase().includes(q) ||
        l.ip.toLowerCase().includes(q)
    );
  }, [auditLogs, auditFilter]);

  return (
    <div className="space-y-4">
      {/* Developer Header & Live Status Banner */}
      <div className="liquid-glass-elevated rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-900 text-white dark:bg-sky-500/20 dark:text-sky-300 border border-slate-700 dark:border-sky-400/30 text-[11px] font-semibold">
              <Terminal className="w-3.5 h-3.5" />
              Developer Console
            </span>
            {status && (
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
                  status.mode === 'active'
                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
                    : status.mode === 'scheduled'
                      ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                      : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    status.mode === 'active'
                      ? 'bg-rose-500 animate-pulse'
                      : status.mode === 'scheduled'
                        ? 'bg-amber-500 animate-pulse'
                        : 'bg-emerald-500'
                  }`}
                />
                {status.mode === 'active'
                  ? 'MAINTENANCE ACTIVE'
                  : status.mode === 'scheduled'
                    ? 'MAINTENANCE SCHEDULED'
                    : 'OPERATIONAL (MAINTENANCE OFF)'}
              </span>
            )}
            {status && activeRemainingMs !== null && activeRemainingMs > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/80 dark:bg-[#111621] border border-slate-200 dark:border-white/15 font-mono text-[11px] font-semibold text-[#0071E3] dark:text-sky-300 tabular-nums">
                <Clock className="w-3.5 h-3.5" />
                {status.mode === 'scheduled' ? 'Starts in ' : 'Auto-expires in '}
                {formatCountdown(activeRemainingMs)}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Authoritative server maintenance controls, session security, and tamper-evident security audit logs. Hidden from all staff accounts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {status && status.mode !== 'off' && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStopMaintenance()}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm transition-colors disabled:opacity-60"
            >
              <Power className="w-4 h-4" />
              STOP MAINTENANCE
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadConsoleData()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl btn-secondary text-xs font-medium"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void onLogoutDeveloper()}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-400/30 bg-white/80 dark:bg-rose-500/10 text-rose-600 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/20 text-xs font-medium"
          >
            <LogOut className="w-3.5 h-3.5" />
            End Dev Session
          </button>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3.5 rounded-2xl border text-xs font-medium flex items-center gap-2 ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-200 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-500/15 border-rose-200 dark:border-rose-400/30 text-rose-800 dark:text-rose-300'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left 7 Cols: Maintenance Configuration & Scheduler */}
        <form
          onSubmit={handleApplyMaintenance}
          className="lg:col-span-7 liquid-glass rounded-2xl p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/12">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
                Maintenance Mode Controls
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Start immediately or schedule an automated maintenance window enforced on server clock
              </p>
            </div>
            <div className="inline-flex p-1 rounded-xl bg-slate-200/70 dark:bg-[#111621]">
              <button
                type="button"
                onClick={() => setStartMode('immediate')}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  startMode === 'immediate'
                    ? 'bg-white dark:bg-[#1c263b] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Start Immediately
              </button>
              <button
                type="button"
                onClick={() => setStartMode('scheduled')}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  startMode === 'scheduled'
                    ? 'bg-white dark:bg-[#1c263b] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Schedule Window
              </button>
            </div>
          </div>

          {startMode === 'scheduled' && (
            <div className="p-3.5 rounded-xl bg-amber-500/8 border border-amber-500/25 space-y-2">
              <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <CalendarClock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                Scheduled Start Date &amp; Time (Local Browser → Converted to Authoritative Server UTC)
              </label>
              <input
                type="datetime-local"
                required
                value={scheduledLocal}
                onChange={(e) => setScheduledLocal(e.target.value)}
                className="w-full min-h-[40px] px-3 py-2 text-xs font-mono rounded-xl bg-white/90 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
            </div>
          )}

          {/* Duration Selector */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
              Auto-Expiry Duration
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DURATION_PRESETS.map((preset) => {
                const selected = durationMode === preset.minutes;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setDurationMode(preset.minutes)}
                    className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-all ${
                      selected
                        ? 'bg-[#0071E3] text-white border-[#0071E3] shadow-xs'
                        : 'bg-white/75 dark:bg-[#111621] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/15 hover:border-[#0071E3]'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setDurationMode('custom')}
                className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-xl border transition-all ${
                  durationMode === 'custom'
                    ? 'bg-[#0071E3] text-white border-[#0071E3] shadow-xs'
                    : 'bg-white/75 dark:bg-[#111621] text-slate-700 dark:text-slate-300 border-slate-200 dark:border-white/15 hover:border-[#0071E3]'
                }`}
              >
                Custom
              </button>
            </div>
            {durationMode === 'custom' && (
              <div className="flex items-center gap-2 pt-1">
                <input
                  type="number"
                  min={1}
                  max={10080}
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(e.target.value)}
                  className="w-28 min-h-[38px] px-3 py-1.5 text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  minutes (1 – 10,080)
                </span>
              </div>
            )}
          </div>

          {/* Maintenance Category */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                Maintenance Category / Public Reason
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as MaintenanceCategory)}
                className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-slate-900 border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              >
                {MAINTENANCE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
            {category === 'Custom Maintenance' && (
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1">
                  Custom Public Label
                </label>
                <input
                  type="text"
                  value={customCategoryLabel}
                  onChange={(e) => setCustomCategoryLabel(e.target.value)}
                  placeholder="e.g. Scheduled Cloud Upgrade"
                  className="w-full min-h-[40px] px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}
          </div>

          {/* Public Notification Message */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                Public Notification Message (Shown to All Users)
              </label>
              <button
                type="button"
                onClick={() => setPublicMessage(DEFAULT_MAINTENANCE_MESSAGE)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0071E3] dark:text-sky-400 hover:underline"
              >
                <RotateCcw className="w-3 h-3" />
                Reset Default
              </button>
            </div>
            <textarea
              rows={3}
              value={publicMessage}
              onChange={(e) => setPublicMessage(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
            />
          </div>

          {/* Developer Private Internal Notes */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              Private Internal Notes (Developer-Only — Never Exposed Publicly)
            </label>
            <textarea
              rows={2}
              value={internalNotes}
              onChange={(e) => setInternalNotes(e.target.value)}
              placeholder="Optional ticket ID, deployment notes, or rollback reference..."
              className="w-full px-3 py-2 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
            />
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-white/12">
            {status && status.mode !== 'off' && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleUpdateLive()}
                className="inline-flex items-center gap-1.5 min-h-[42px] px-4 py-2 text-xs font-semibold rounded-xl btn-secondary disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                Save Changes to Active/Scheduled Window
              </button>
            )}
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 min-h-[42px] px-5 py-2 text-xs font-semibold rounded-xl btn-primary disabled:opacity-60"
            >
              {startMode === 'scheduled' ? (
                <>
                  <CalendarClock className="w-3.5 h-3.5" />
                  Schedule Maintenance
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  Activate Maintenance Mode Now
                </>
              )}
            </button>
          </div>
        </form>

        {/* Right 5 Cols: Developer Session, Password & TOTP MFA */}
        <div className="lg:col-span-5 space-y-4">
          <div className="liquid-glass rounded-2xl p-4 sm:p-5 space-y-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Shield className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
              Current Privileged Session
            </h2>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-xl bg-white/75 dark:bg-[#111621] border border-slate-200/70 dark:border-white/12">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">Account</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white">
                  {devSession.userId} ({devSession.role})
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-white/75 dark:bg-[#111621] border border-slate-200/70 dark:border-white/12">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">IP Address</span>
                <span className="font-mono font-semibold text-slate-900 dark:text-white truncate block">
                  {devSession.ip}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-white/75 dark:bg-[#111621] border border-slate-200/70 dark:border-white/12">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">Login Time</span>
                <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200">
                  {new Date(devSession.issuedAt).toLocaleString()}
                </span>
              </div>
              <div className="p-2.5 rounded-xl bg-white/75 dark:bg-[#111621] border border-slate-200/70 dark:border-white/12">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">Expires At</span>
                <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200">
                  {new Date(devSession.expiresAt).toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          {/* TOTP Multi-Factor Authentication */}
          <div className="liquid-glass rounded-2xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
                Two-Factor Auth (TOTP MFA)
              </h2>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                  devSession.mfaEnabled
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                    : 'bg-slate-200/70 dark:bg-[#182032] text-slate-600 dark:text-slate-300'
                }`}
              >
                {devSession.mfaEnabled ? 'Enabled' : 'Disabled'}
              </span>
            </div>

            {!devSession.mfaEnabled ? (
              mfaQrDataUrl ? (
                <form onSubmit={handleConfirmMfa} className="space-y-3">
                  <div className="flex flex-col sm:flex-row items-center gap-3 p-3 rounded-xl bg-white dark:bg-[#111621] border border-slate-200 dark:border-white/12">
                    <img
                      src={mfaQrDataUrl}
                      alt="TOTP QR code"
                      className="w-28 h-28 rounded-lg border border-slate-200 bg-white p-1"
                    />
                    <div className="text-[11px] space-y-1 text-slate-600 dark:text-slate-300 min-w-0">
                      <p className="font-semibold text-slate-800 dark:text-slate-100">
                        Scan with Google Authenticator / 1Password
                      </p>
                      <p className="font-mono break-all text-[10px] text-slate-500 dark:text-slate-400">
                        Secret: {mfaEnrollSecret}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      required
                      value={mfaConfirmCode}
                      onChange={(e) => setMfaConfirmCode(e.target.value)}
                      placeholder="Enter 6-digit code"
                      className="flex-1 min-h-[38px] px-3 py-1.5 text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="min-h-[38px] px-3.5 py-1.5 text-xs font-semibold rounded-xl btn-primary"
                    >
                      Verify &amp; Enable
                    </button>
                  </div>
                </form>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStartMfaEnroll()}
                  className="w-full min-h-[40px] px-3 py-2 text-xs font-semibold rounded-xl btn-secondary"
                >
                  Enable TOTP Authenticator MFA
                </button>
              )
            ) : (
              <form onSubmit={handleDisableMfa} className="space-y-2.5">
                {recoveryCodes.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-500/12 border border-amber-500/30 space-y-1.5 text-[11px]">
                    <p className="font-semibold text-amber-900 dark:text-amber-200">
                      One-Time Recovery Codes (Store Securely Now):
                    </p>
                    <div className="grid grid-cols-2 gap-1 font-mono text-slate-800 dark:text-slate-200">
                      {recoveryCodes.map((c) => (
                        <span key={c}>{c}</span>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    type="password"
                    required
                    value={disableMfaPass}
                    onChange={(e) => setDisableMfaPass(e.target.value)}
                    placeholder="Password to disable MFA"
                    className="flex-1 min-h-[38px] px-3 py-1.5 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl border border-rose-200 dark:border-rose-400/30 text-rose-600 dark:text-rose-300"
                  >
                    Disable MFA
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Password Rotation */}
          <form onSubmit={handleChangePassword} className="liquid-glass rounded-2xl p-4 sm:p-5 space-y-2.5">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Rotate Developer Password
            </h2>
            <input
              type="password"
              required
              value={currPass}
              onChange={(e) => setCurrPass(e.target.value)}
              placeholder="Current password"
              className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
            />
            <input
              type="password"
              required
              minLength={10}
              value={newPass}
              onChange={(e) => setNewPass(e.target.value)}
              placeholder="New password (min 10 characters)"
              className="w-full min-h-[38px] px-3 py-1.5 text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl btn-secondary"
            >
              Update Developer Password
            </button>
          </form>
        </div>
      </div>

      {/* Immutable Developer-Only Security Audit Log */}
      <div className="liquid-glass rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200/70 dark:border-white/12">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Immutable Security Audit Log (Developer-Only)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Append-only SHA-256 hash-chained log of privileged logins, rate limits, forbidden role checks, and maintenance transitions
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span
              className={`text-[11px] font-semibold px-2.5 py-1 rounded-lg border ${
                chainValid
                  ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                  : 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30'
              }`}
            >
              {chainValid
                ? `Hash Chain Verified (${totalAuditEntries} events)`
                : 'Integrity Mismatch Detected'}
            </span>
            <input
              type="text"
              value={auditFilter}
              onChange={(e) => setAuditFilter(e.target.value)}
              placeholder="Filter event, actor, IP..."
              className="min-h-[34px] px-2.5 py-1 text-xs rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="max-h-96 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/10">
          {filteredLogs.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No security audit entries match the current filter.
            </p>
          ) : (
            filteredLogs.map((entry) => (
              <div key={entry.id} className="py-2.5 text-xs space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900 dark:text-white">
                      {entry.id}
                    </span>
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-[#182032] text-[#0071E3] dark:text-sky-300">
                      {entry.eventType}
                    </span>
                    <span className="text-slate-600 dark:text-slate-300">
                      Actor: <strong>{entry.actor}</strong>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      IP: {entry.ip}
                    </span>
                  </div>
                  <div className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                    {new Date(entry.timestamp).toLocaleString()} · #{entry.entryHash.slice(0, 12)}
                  </div>
                </div>
                <p className="text-slate-700 dark:text-slate-200">{entry.summary}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
