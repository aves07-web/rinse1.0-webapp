import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

export type SecurityAuditEventType =
  | 'DEV_INITIAL_PROVISIONED'
  | 'DEV_PASSWORD_SETUP'
  | 'DEV_LOGIN_SUCCESS'
  | 'DEV_LOGIN_FAILED'
  | 'DEV_RATE_LIMITED'
  | 'DEV_MFA_CHALLENGE_FAILED'
  | 'DEV_MFA_ENABLED'
  | 'DEV_MFA_DISABLED'
  | 'DEV_PASSWORD_CHANGED'
  | 'DEV_LOGOUT'
  | 'UNAUTHORIZED_DEV_ROUTE_ACCESS'
  | 'FORBIDDEN_ROLE_ASSIGNMENT_ATTEMPT'
  | 'MAINTENANCE_STARTED'
  | 'MAINTENANCE_SCHEDULED'
  | 'MAINTENANCE_AUTO_STARTED'
  | 'MAINTENANCE_UPDATED'
  | 'MAINTENANCE_STOPPED'
  | 'MAINTENANCE_AUTO_EXPIRED'
  | 'MAINTENANCE_EXPIRED_ON_BOOT';

export interface SecurityAuditEntry {
  seq: number;
  id: string;
  timestamp: string;
  actor: string;
  eventType: SecurityAuditEventType;
  ip: string;
  summary: string;
  details?: Record<string, unknown>;
  prevHash: string;
  entryHash: string;
}

const GENESIS_HASH = '0'.repeat(64);

function computeEntryHash(
  prevHash: string,
  payload: Omit<SecurityAuditEntry, 'entryHash'>
): string {
  return crypto
    .createHash('sha256')
    .update(`${prevHash}|${JSON.stringify(payload)}`)
    .digest('hex');
}

export class SecurityAuditLogManager {
  private logFile: string;
  private entries: SecurityAuditEntry[] = [];

  constructor(dataDir: string) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.logFile = path.resolve(dataDir, 'security-audit.jsonl');
    this.loadFromDisk();
  }

  private loadFromDisk(): void {
    this.entries = [];
    if (!fs.existsSync(this.logFile)) return;
    try {
      const raw = fs.readFileSync(this.logFile, 'utf-8');
      const lines = raw
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      for (const line of lines) {
        try {
          const parsed = JSON.parse(line) as SecurityAuditEntry;
          this.entries.push(parsed);
        } catch {
          // preserve remaining lines; verifyChain will report integrity mismatch
        }
      }
    } catch {
      this.entries = [];
    }
  }

  append(params: {
    actor: string;
    eventType: SecurityAuditEventType;
    ip?: string;
    summary: string;
    details?: Record<string, unknown>;
  }): SecurityAuditEntry {
    const prev = this.entries[this.entries.length - 1];
    const seq = prev ? prev.seq + 1 : 1;
    const prevHash = prev ? prev.entryHash : GENESIS_HASH;
    const timestamp = new Date().toISOString();
    const base: Omit<SecurityAuditEntry, 'entryHash'> = {
      seq,
      id: `SEC-${String(seq).padStart(5, '0')}`,
      timestamp,
      actor: params.actor,
      eventType: params.eventType,
      ip: params.ip || 'system',
      summary: params.summary,
      ...(params.details ? { details: params.details } : {}),
      prevHash,
    };
    const entryHash = computeEntryHash(prevHash, base);
    const fullEntry: SecurityAuditEntry = { ...base, entryHash };
    this.entries.push(fullEntry);

    try {
      fs.appendFileSync(this.logFile, `${JSON.stringify(fullEntry)}\n`, {
        encoding: 'utf-8',
        mode: 0o600,
      });
    } catch {
      fs.appendFileSync(this.logFile, `${JSON.stringify(fullEntry)}\n`, 'utf-8');
    }

    return fullEntry;
  }

  verifyChain(): { valid: boolean; brokenAtSeq: number | null } {
    let expectedPrev = GENESIS_HASH;
    for (const entry of this.entries) {
      if (entry.prevHash !== expectedPrev) {
        return { valid: false, brokenAtSeq: entry.seq };
      }
      const { entryHash, ...rest } = entry;
      const expectedHash = computeEntryHash(entry.prevHash, rest);
      if (entryHash !== expectedHash) {
        return { valid: false, brokenAtSeq: entry.seq };
      }
      expectedPrev = entryHash;
    }
    return { valid: true, brokenAtSeq: null };
  }

  list(limit = 200): {
    valid: boolean;
    brokenAtSeq: number | null;
    totalEntries: number;
    entries: SecurityAuditEntry[];
  } {
    const check = this.verifyChain();
    const safeLimit = Math.max(1, Math.min(1000, Math.trunc(limit)));
    const newestFirst = this.entries.slice(-safeLimit).reverse();
    return {
      valid: check.valid,
      brokenAtSeq: check.brokenAtSeq,
      totalEntries: this.entries.length,
      entries: newestFirst,
    };
  }
}
