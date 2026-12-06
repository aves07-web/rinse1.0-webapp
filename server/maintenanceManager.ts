import fs from 'fs';
import path from 'path';
import type { SecurityAuditLogManager } from './securityAuditLog.ts';

export const MAINTENANCE_CATEGORIES = [
  'Server Maintenance',
  'Database Maintenance',
  'Bug Fixing',
  'Software Update',
  'Security Update',
  'Backup & Data Migration',
  'Performance Optimization',
  'Custom Maintenance',
] as const;

export type MaintenanceCategory = (typeof MAINTENANCE_CATEGORIES)[number];

export const DEFAULT_MAINTENANCE_MESSAGE =
  'Rinse Web App is currently under maintenance. Please wait while we complete the maintenance. We apologize for the inconvenience.';

export type MaintenanceMode = 'off' | 'scheduled' | 'active';

export interface MaintenancePersistedState {
  mode: MaintenanceMode;
  category: MaintenanceCategory;
  customCategoryLabel: string;
  publicMessage: string;
  internalNotes: string;
  scheduledStartAt: string | null;
  startedAt: string | null;
  endsAt: string | null;
  durationMinutes: number | null;
  updatedAt: string;
  updatedBy: string;
}

export interface PublicMaintenanceStatus {
  active: boolean;
  scheduled: boolean;
  mode: MaintenanceMode;
  category: MaintenanceCategory;
  displayReason: string;
  publicMessage: string;
  startedAt: string | null;
  scheduledStartAt: string | null;
  estimatedEndAt: string | null;
  serverTime: string;
}

export interface DeveloperMaintenanceStatus extends PublicMaintenanceStatus {
  customCategoryLabel: string;
  internalNotes: string;
  durationMinutes: number | null;
  updatedAt: string;
}

export interface MaintenanceClockTransition {
  changed: boolean;
  previousMode: MaintenanceMode;
  nextMode: MaintenanceMode;
}

function isValidCategory(val: unknown): val is MaintenanceCategory {
  return typeof val === 'string' && (MAINTENANCE_CATEGORIES as readonly string[]).includes(val);
}

function defaultState(): MaintenancePersistedState {
  return {
    mode: 'off',
    category: 'Server Maintenance',
    customCategoryLabel: '',
    publicMessage: DEFAULT_MAINTENANCE_MESSAGE,
    internalNotes: '',
    scheduledStartAt: null,
    startedAt: null,
    endsAt: null,
    durationMinutes: 15,
    updatedAt: new Date().toISOString(),
    updatedBy: 'System',
  };
}

export class MaintenanceManager {
  private stateFile: string;
  private state: MaintenancePersistedState;
  private auditLog: SecurityAuditLogManager;

  constructor(dataDir: string, auditLog: SecurityAuditLogManager) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.stateFile = path.resolve(dataDir, 'maintenance-state.json');
    this.auditLog = auditLog;
    this.state = this.loadState();
    this.syncClock({ isBoot: true });
  }

  private loadState(): MaintenancePersistedState {
    if (!fs.existsSync(this.stateFile)) {
      const initial = defaultState();
      this.saveAtomic(initial);
      return initial;
    }
    try {
      const raw = JSON.parse(
        fs.readFileSync(this.stateFile, 'utf-8')
      ) as Partial<MaintenancePersistedState>;
      const base = defaultState();
      return {
        mode:
          raw.mode === 'active' || raw.mode === 'scheduled' || raw.mode === 'off'
            ? raw.mode
            : 'off',
        category: isValidCategory(raw.category) ? raw.category : base.category,
        customCategoryLabel:
          typeof raw.customCategoryLabel === 'string' ? raw.customCategoryLabel.slice(0, 120) : '',
        publicMessage:
          typeof raw.publicMessage === 'string' && raw.publicMessage.trim()
            ? raw.publicMessage.slice(0, 1000)
            : DEFAULT_MAINTENANCE_MESSAGE,
        internalNotes: typeof raw.internalNotes === 'string' ? raw.internalNotes.slice(0, 2000) : '',
        scheduledStartAt: typeof raw.scheduledStartAt === 'string' ? raw.scheduledStartAt : null,
        startedAt: typeof raw.startedAt === 'string' ? raw.startedAt : null,
        endsAt: typeof raw.endsAt === 'string' ? raw.endsAt : null,
        durationMinutes:
          typeof raw.durationMinutes === 'number' && raw.durationMinutes > 0
            ? raw.durationMinutes
            : null,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : base.updatedAt,
        updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : 'System',
      };
    } catch {
      const fallback = defaultState();
      this.saveAtomic(fallback);
      return fallback;
    }
  }

  private saveAtomic(nextState: MaintenancePersistedState): void {
    const tmp = `${this.stateFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(nextState, null, 2), 'utf-8');
    try {
      fs.renameSync(tmp, this.stateFile);
    } catch {
      fs.copyFileSync(tmp, this.stateFile);
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
    }
  }

  /**
   * Authoritative server-time clock synchronization.
   * Transitions scheduled -> active when scheduledStartAt <= now,
   * and active -> off when endsAt <= now (or logs boot-time expiry).
   */
  syncClock(opts: { isBoot?: boolean; nowMs?: number } = {}): MaintenanceClockTransition {
    const nowMs = opts.nowMs ?? Date.now();
    const prevMode = this.state.mode;

    if (this.state.mode === 'scheduled' && this.state.scheduledStartAt) {
      const startMs = Date.parse(this.state.scheduledStartAt);
      if (!Number.isNaN(startMs) && nowMs >= startMs) {
        const endMs =
          this.state.durationMinutes && this.state.durationMinutes > 0
            ? startMs + this.state.durationMinutes * 60_000
            : null;

        if (endMs !== null && nowMs >= endMs) {
          this.state = {
            ...this.state,
            mode: 'off',
            scheduledStartAt: null,
            startedAt: null,
            endsAt: null,
            updatedAt: new Date(nowMs).toISOString(),
            updatedBy: 'Server Scheduler',
          };
          this.saveAtomic(this.state);
          this.auditLog.append({
            actor: 'System',
            eventType: opts.isBoot ? 'MAINTENANCE_EXPIRED_ON_BOOT' : 'MAINTENANCE_AUTO_EXPIRED',
            ip: 'server',
            summary: 'Scheduled maintenance window already elapsed and was deactivated.',
          });
          return { changed: true, previousMode: prevMode, nextMode: 'off' };
        }

        this.state = {
          ...this.state,
          mode: 'active',
          startedAt: new Date(startMs).toISOString(),
          endsAt: endMs !== null ? new Date(endMs).toISOString() : null,
          scheduledStartAt: null,
          updatedAt: new Date(nowMs).toISOString(),
          updatedBy: 'Server Scheduler',
        };
        this.saveAtomic(this.state);
        this.auditLog.append({
          actor: 'System',
          eventType: 'MAINTENANCE_AUTO_STARTED',
          ip: 'server',
          summary: `Scheduled maintenance auto-started (${this.state.category}).`,
          details: {
            category: this.state.category,
            endsAt: this.state.endsAt,
            durationMinutes: this.state.durationMinutes,
          },
        });
        return { changed: true, previousMode: prevMode, nextMode: 'active' };
      }
    }

    if (this.state.mode === 'active' && this.state.endsAt) {
      const endMs = Date.parse(this.state.endsAt);
      if (!Number.isNaN(endMs) && nowMs >= endMs) {
        this.state = {
          ...this.state,
          mode: 'off',
          scheduledStartAt: null,
          startedAt: null,
          endsAt: null,
          updatedAt: new Date(nowMs).toISOString(),
          updatedBy: 'Server Scheduler',
        };
        this.saveAtomic(this.state);
        this.auditLog.append({
          actor: 'System',
          eventType: opts.isBoot ? 'MAINTENANCE_EXPIRED_ON_BOOT' : 'MAINTENANCE_AUTO_EXPIRED',
          ip: 'server',
          summary: opts.isBoot
            ? 'Maintenance window expired while server was offline and was deactivated at boot.'
            : 'Maintenance window expired automatically via authoritative server timer.',
        });
        return { changed: true, previousMode: prevMode, nextMode: 'off' };
      }
    }

    return { changed: false, previousMode: prevMode, nextMode: this.state.mode };
  }

  getPublicStatus(): PublicMaintenanceStatus {
    this.syncClock();
    const displayReason =
      this.state.category === 'Custom Maintenance' && this.state.customCategoryLabel.trim()
        ? this.state.customCategoryLabel.trim()
        : this.state.category;

    return {
      active: this.state.mode === 'active',
      scheduled: this.state.mode === 'scheduled',
      mode: this.state.mode,
      category: this.state.category,
      displayReason,
      publicMessage: this.state.publicMessage || DEFAULT_MAINTENANCE_MESSAGE,
      startedAt: this.state.startedAt,
      scheduledStartAt: this.state.scheduledStartAt,
      estimatedEndAt: this.state.endsAt,
      serverTime: new Date().toISOString(),
    };
  }

  getDeveloperStatus(): DeveloperMaintenanceStatus {
    const pub = this.getPublicStatus();
    return {
      ...pub,
      customCategoryLabel: this.state.customCategoryLabel,
      internalNotes: this.state.internalNotes,
      durationMinutes: this.state.durationMinutes,
      updatedAt: this.state.updatedAt,
    };
  }

  startImmediate(params: {
    category: MaintenanceCategory;
    customCategoryLabel?: string;
    publicMessage?: string;
    internalNotes?: string;
    durationMinutes?: number | null;
    ip?: string;
  }): DeveloperMaintenanceStatus {
    if (!isValidCategory(params.category)) {
      throw new Error('Invalid maintenance category.');
    }
    const nowMs = Date.now();
    const duration =
      params.durationMinutes === null || params.durationMinutes === undefined
        ? null
        : Number(params.durationMinutes);
    if (duration !== null && (!Number.isFinite(duration) || duration <= 0 || duration > 10080)) {
      throw new Error('Duration must be between 1 and 10080 minutes (or indefinite).');
    }

    const publicMessage =
      params.publicMessage?.trim() || DEFAULT_MAINTENANCE_MESSAGE;
    const customLabel =
      params.category === 'Custom Maintenance'
        ? (params.customCategoryLabel || '').trim().slice(0, 120)
        : '';
    const endsAt =
      duration !== null ? new Date(nowMs + Math.round(duration * 60_000)).toISOString() : null;

    this.state = {
      mode: 'active',
      category: params.category,
      customCategoryLabel: customLabel,
      publicMessage: publicMessage.slice(0, 1000),
      internalNotes: (params.internalNotes || '').trim().slice(0, 2000),
      scheduledStartAt: null,
      startedAt: new Date(nowMs).toISOString(),
      endsAt,
      durationMinutes: duration,
      updatedAt: new Date(nowMs).toISOString(),
      updatedBy: 'Dev',
    };
    this.saveAtomic(this.state);

    this.auditLog.append({
      actor: 'Dev',
      eventType: 'MAINTENANCE_STARTED',
      ip: params.ip || 'unknown',
      summary: `Maintenance Mode activated immediately (${params.category}${
        duration ? `, ${duration} min` : ', manual stop'
      }).`,
      details: {
        category: this.state.category,
        durationMinutes: duration,
        endsAt,
      },
    });

    return this.getDeveloperStatus();
  }

  schedule(params: {
    scheduledStartAt: string;
    category: MaintenanceCategory;
    customCategoryLabel?: string;
    publicMessage?: string;
    internalNotes?: string;
    durationMinutes?: number | null;
    ip?: string;
  }): DeveloperMaintenanceStatus {
    if (!isValidCategory(params.category)) {
      throw new Error('Invalid maintenance category.');
    }
    const startMs = Date.parse(params.scheduledStartAt);
    if (Number.isNaN(startMs)) {
      throw new Error('Invalid scheduled start date/time.');
    }
    const nowMs = Date.now();
    if (startMs < nowMs - 5000) {
      throw new Error('Scheduled start time cannot be in the past.');
    }
    const duration =
      params.durationMinutes === null || params.durationMinutes === undefined
        ? null
        : Number(params.durationMinutes);
    if (duration !== null && (!Number.isFinite(duration) || duration <= 0 || duration > 10080)) {
      throw new Error('Duration must be between 1 and 10080 minutes (or indefinite).');
    }

    const publicMessage = params.publicMessage?.trim() || DEFAULT_MAINTENANCE_MESSAGE;
    const customLabel =
      params.category === 'Custom Maintenance'
        ? (params.customCategoryLabel || '').trim().slice(0, 120)
        : '';

    this.state = {
      mode: 'scheduled',
      category: params.category,
      customCategoryLabel: customLabel,
      publicMessage: publicMessage.slice(0, 1000),
      internalNotes: (params.internalNotes || '').trim().slice(0, 2000),
      scheduledStartAt: new Date(startMs).toISOString(),
      startedAt: null,
      endsAt: duration !== null ? new Date(startMs + Math.round(duration * 60_000)).toISOString() : null,
      durationMinutes: duration,
      updatedAt: new Date(nowMs).toISOString(),
      updatedBy: 'Dev',
    };
    this.saveAtomic(this.state);

    this.auditLog.append({
      actor: 'Dev',
      eventType: 'MAINTENANCE_SCHEDULED',
      ip: params.ip || 'unknown',
      summary: `Maintenance scheduled for ${this.state.scheduledStartAt} (${params.category}).`,
      details: {
        category: this.state.category,
        scheduledStartAt: this.state.scheduledStartAt,
        durationMinutes: duration,
      },
    });

    return this.getDeveloperStatus();
  }

  updateConfig(params: {
    category?: MaintenanceCategory;
    customCategoryLabel?: string;
    publicMessage?: string;
    internalNotes?: string;
    durationMinutes?: number | null;
    ip?: string;
  }): DeveloperMaintenanceStatus {
    this.syncClock();
    const nowMs = Date.now();
    const nextCategory =
      params.category !== undefined ? params.category : this.state.category;
    if (!isValidCategory(nextCategory)) {
      throw new Error('Invalid maintenance category.');
    }

    let nextEndsAt = this.state.endsAt;
    let nextDuration = this.state.durationMinutes;

    if (params.durationMinutes !== undefined) {
      if (params.durationMinutes === null) {
        nextDuration = null;
        nextEndsAt = null;
      } else {
        const d = Number(params.durationMinutes);
        if (!Number.isFinite(d) || d <= 0 || d > 10080) {
          throw new Error('Duration must be between 1 and 10080 minutes.');
        }
        nextDuration = d;
        const anchorMs =
          this.state.mode === 'active' && this.state.startedAt
            ? Date.parse(this.state.startedAt)
            : this.state.mode === 'scheduled' && this.state.scheduledStartAt
              ? Date.parse(this.state.scheduledStartAt)
              : nowMs;
        nextEndsAt = new Date(
          (Number.isNaN(anchorMs) ? nowMs : anchorMs) + Math.round(d * 60_000)
        ).toISOString();
      }
    }

    this.state = {
      ...this.state,
      category: nextCategory,
      customCategoryLabel:
        nextCategory === 'Custom Maintenance'
          ? (params.customCategoryLabel ?? this.state.customCategoryLabel).trim().slice(0, 120)
          : '',
      publicMessage:
        params.publicMessage !== undefined
          ? (params.publicMessage.trim() || DEFAULT_MAINTENANCE_MESSAGE).slice(0, 1000)
          : this.state.publicMessage,
      internalNotes:
        params.internalNotes !== undefined
          ? params.internalNotes.trim().slice(0, 2000)
          : this.state.internalNotes,
      durationMinutes: nextDuration,
      endsAt: nextEndsAt,
      updatedAt: new Date(nowMs).toISOString(),
      updatedBy: 'Dev',
    };
    this.saveAtomic(this.state);

    this.auditLog.append({
      actor: 'Dev',
      eventType: 'MAINTENANCE_UPDATED',
      ip: params.ip || 'unknown',
      summary: `Maintenance settings updated (${this.state.category}, mode=${this.state.mode}).`,
    });

    return this.getDeveloperStatus();
  }

  stop(ip?: string): DeveloperMaintenanceStatus {
    const nowIso = new Date().toISOString();
    const prevMode = this.state.mode;
    this.state = {
      ...this.state,
      mode: 'off',
      scheduledStartAt: null,
      startedAt: null,
      endsAt: null,
      updatedAt: nowIso,
      updatedBy: 'Dev',
    };
    this.saveAtomic(this.state);

    this.auditLog.append({
      actor: 'Dev',
      eventType: 'MAINTENANCE_STOPPED',
      ip: ip || 'unknown',
      summary:
        prevMode === 'scheduled'
          ? 'Scheduled maintenance cancelled manually by Developer.'
          : 'Active Maintenance Mode stopped manually by Developer.',
    });

    return this.getDeveloperStatus();
  }
}
