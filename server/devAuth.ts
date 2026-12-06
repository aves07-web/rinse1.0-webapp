import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import type { UserAccount } from '../src/types/erp.ts';
import type { SecurityAuditLogManager } from './securityAuditLog.ts';

export const DEVELOPER_USER_ID = 'Dev';
export const DEVELOPER_ROLE = 'Developer' as const;
export const DEV_SESSION_COOKIE_NAME = 'rinse_dev_session';

interface StoredSessionRecord {
  id: string;
  tokenHash: string;
  userId: string;
  role: 'Developer';
  ip: string;
  issuedAt: string;
  expiresAt: string;
}

interface StoredDevSecurityRecord {
  userId: string;
  role: 'Developer';
  passwordHash: string | null;
  passwordSalt: string | null;
  provisionedBy: 'env' | 'setup' | 'unconfigured';
  mfaEnabled: boolean;
  totpSecret: string | null;
  pendingTotpSecret: string | null;
  lastTotpStep: number | null;
  recoveryCodeHashes: string[];
  updatedAt: string;
  sessions: StoredSessionRecord[];
}

export interface DeveloperSessionPublic {
  sessionId: string;
  userId: string;
  role: 'Developer';
  ip: string;
  issuedAt: string;
  expiresAt: string;
  mfaEnabled: boolean;
}

export interface DevAuthManagerOptions {
  devInitialPassword?: string;
  sessionTtlMinutes?: number;
  rateLimitMaxAttempts?: number;
  lockoutDurationMs?: number;
}

interface RateLimitBucket {
  failures: number[];
  lockedUntil: number;
}

interface MfaChallengeRecord {
  token: string;
  ip: string;
  expiresAt: number;
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function base32Decode(str: string): Buffer {
  const clean = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function computeTotpAtStep(secretBase32: string, step: number): string {
  const key = base32Decode(secretBase32);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeBigUInt64BE(BigInt(step));
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

function scryptHashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
  return { salt, hash: derived.toString('hex') };
}

function scryptVerifyPassword(password: string, saltHex: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, saltHex, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

export function extractClientIp(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export class DevAuthManager {
  private securityFile: string;
  private auditLog: SecurityAuditLogManager;
  private record: StoredDevSecurityRecord;
  private rateBuckets = new Map<string, RateLimitBucket>();
  private mfaChallenges = new Map<string, MfaChallengeRecord>();
  private sessionTtlMs: number;
  private rateLimitMaxAttempts: number;
  private lockoutDurationMs: number;

  constructor(
    dataDir: string,
    auditLog: SecurityAuditLogManager,
    opts: DevAuthManagerOptions = {}
  ) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.securityFile = path.resolve(dataDir, 'dev-security.json');
    this.auditLog = auditLog;

    const envTtlMin = Number(process.env.DEV_SESSION_TTL_MINUTES);
    const ttlMinutes =
      opts.sessionTtlMinutes ||
      (Number.isFinite(envTtlMin) && envTtlMin > 0 ? envTtlMin : 480);
    this.sessionTtlMs = ttlMinutes * 60_000;
    this.rateLimitMaxAttempts = opts.rateLimitMaxAttempts ?? 5;
    this.lockoutDurationMs = opts.lockoutDurationMs ?? 15 * 60_000;

    this.record = this.loadOrInitialize(opts.devInitialPassword);
  }

  private loadOrInitialize(explicitInitialPass?: string): StoredDevSecurityRecord {
    let loaded: Partial<StoredDevSecurityRecord> | null = null;
    if (fs.existsSync(this.securityFile)) {
      try {
        loaded = JSON.parse(
          fs.readFileSync(this.securityFile, 'utf-8')
        ) as Partial<StoredDevSecurityRecord>;
      } catch {
        loaded = null;
      }
    }

    const base: StoredDevSecurityRecord = {
      userId: DEVELOPER_USER_ID,
      role: DEVELOPER_ROLE,
      passwordHash: loaded?.passwordHash ?? null,
      passwordSalt: loaded?.passwordSalt ?? null,
      provisionedBy: loaded?.provisionedBy ?? 'unconfigured',
      mfaEnabled: Boolean(loaded?.mfaEnabled),
      totpSecret: loaded?.totpSecret ?? null,
      pendingTotpSecret: null,
      lastTotpStep: typeof loaded?.lastTotpStep === 'number' ? loaded.lastTotpStep : null,
      recoveryCodeHashes: Array.isArray(loaded?.recoveryCodeHashes)
        ? loaded.recoveryCodeHashes
        : [],
      updatedAt: loaded?.updatedAt || new Date().toISOString(),
      sessions: Array.isArray(loaded?.sessions) ? loaded.sessions : [],
    };

    // Prune expired sessions on boot
    const nowMs = Date.now();
    base.sessions = base.sessions.filter((s) => Date.parse(s.expiresAt) > nowMs);

    const envPassword =
      explicitInitialPass !== undefined
        ? explicitInitialPass.trim()
        : (process.env.DEV_INITIAL_PASSWORD || '').trim();

    if (!base.passwordHash && envPassword) {
      const { salt, hash } = scryptHashPassword(envPassword);
      base.passwordHash = hash;
      base.passwordSalt = salt;
      base.provisionedBy = 'env';
      base.updatedAt = new Date().toISOString();
      this.saveAtomic(base);
      this.auditLog.append({
        actor: 'System',
        eventType: 'DEV_INITIAL_PROVISIONED',
        ip: 'server',
        summary: 'Developer credential provisioned from environment configuration.',
      });
    } else if (!fs.existsSync(this.securityFile)) {
      this.saveAtomic(base);
    }

    return base;
  }

  private saveAtomic(next: StoredDevSecurityRecord): void {
    const tmp = `${this.securityFile}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), { encoding: 'utf-8', mode: 0o600 });
    } catch {
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf-8');
    }
    try {
      fs.renameSync(tmp, this.securityFile);
    } catch {
      fs.copyFileSync(tmp, this.securityFile);
      try {
        fs.unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
    }
  }

  isConfigured(): boolean {
    return Boolean(this.record.passwordHash && this.record.passwordSalt);
  }

  getAuthStatus(): { configured: boolean; setupRequired: boolean } {
    const configured = this.isConfigured();
    return {
      configured,
      setupRequired: !configured,
    };
  }

  private checkRateLimit(ip: string): { allowed: boolean; retryAfterSec: number } {
    const now = Date.now();
    const bucket = this.rateBuckets.get(ip);
    if (!bucket) return { allowed: true, retryAfterSec: 0 };
    if (bucket.lockedUntil > now) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000)),
      };
    }
    bucket.failures = bucket.failures.filter((ts) => now - ts < this.lockoutDurationMs);
    return { allowed: true, retryAfterSec: 0 };
  }

  private recordFailure(ip: string, reason: string): { lockedNow: boolean; retryAfterSec: number } {
    const now = Date.now();
    const bucket = this.rateBuckets.get(ip) || { failures: [], lockedUntil: 0 };
    bucket.failures = bucket.failures.filter((ts) => now - ts < this.lockoutDurationMs);
    bucket.failures.push(now);
    let lockedNow = false;
    if (bucket.failures.length >= this.rateLimitMaxAttempts) {
      bucket.lockedUntil = now + this.lockoutDurationMs;
      lockedNow = true;
      this.auditLog.append({
        actor: 'Anonymous',
        eventType: 'DEV_RATE_LIMITED',
        ip,
        summary: `Rate limit lockout triggered after repeated failures (${reason}).`,
      });
    }
    this.rateBuckets.set(ip, bucket);
    return {
      lockedNow,
      retryAfterSec: Math.max(1, Math.ceil(this.lockoutDurationMs / 1000)),
    };
  }

  private clearFailures(ip: string): void {
    this.rateBuckets.delete(ip);
  }

  /**
   * Protected one-time setup when DEV_INITIAL_PASSWORD is not configured.
   * Requires verifying an active Business Owner administrator's credentials
   * (or DEV_SETUP_TOKEN if set). Permanently closes once Developer is configured.
   */
  completeOneTimeSetup(params: {
    password: string;
    ownerUserId?: string;
    ownerPassword?: string;
    setupToken?: string;
    ownerAccounts: UserAccount[];
    ip: string;
  }): { ok: true } | { ok: false; status: number; error: string; retryAfterSec?: number } {
    if (this.isConfigured()) {
      return {
        ok: false,
        status: 403,
        error: 'Initial setup is already completed and locked.',
      };
    }

    const rl = this.checkRateLimit(params.ip);
    if (!rl.allowed) {
      return {
        ok: false,
        status: 429,
        error: 'Too many authentication attempts. Please try again later.',
        retryAfterSec: rl.retryAfterSec,
      };
    }

    const expectedSetupToken = (process.env.DEV_SETUP_TOKEN || '').trim();
    let authorized = false;

    if (expectedSetupToken && params.setupToken) {
      const a = Buffer.from(expectedSetupToken);
      const b = Buffer.from(params.setupToken.trim());
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        authorized = true;
      }
    }

    if (!authorized) {
      const owners = params.ownerAccounts.filter((u) => u.role === 'Owner' && u.active);
      if (owners.length > 0 && params.ownerUserId && params.ownerPassword) {
        const matchedOwner = owners.find(
          (o) => o.id.toLowerCase() === params.ownerUserId!.trim().toLowerCase()
        );
        if (matchedOwner && matchedOwner.password === params.ownerPassword) {
          authorized = true;
        }
      }
    }

    if (!authorized) {
      const fail = this.recordFailure(params.ip, 'invalid one-time setup verification');
      this.auditLog.append({
        actor: 'Anonymous',
        eventType: 'DEV_LOGIN_FAILED',
        ip: params.ip,
        summary: 'Protected one-time Developer setup rejected due to invalid administrator verification.',
      });
      if (fail.lockedNow) {
        return {
          ok: false,
          status: 429,
          error: 'Too many authentication attempts. Please try again later.',
          retryAfterSec: fail.retryAfterSec,
        };
      }
      return {
        ok: false,
        status: 403,
        error: 'Administrator verification failed for initial setup.',
      };
    }

    const cleanPass = (params.password || '').trim();
    if (cleanPass.length < 10) {
      return {
        ok: false,
        status: 400,
        error: 'Password must be at least 10 characters long.',
      };
    }

    const { salt, hash } = scryptHashPassword(cleanPass);
    this.record.passwordHash = hash;
    this.record.passwordSalt = salt;
    this.record.provisionedBy = 'setup';
    this.record.updatedAt = new Date().toISOString();
    this.saveAtomic(this.record);
    this.clearFailures(params.ip);

    this.auditLog.append({
      actor: DEVELOPER_USER_ID,
      eventType: 'DEV_PASSWORD_SETUP',
      ip: params.ip,
      summary: 'Protected one-time Developer credential setup completed.',
    });

    return { ok: true };
  }

  login(params: {
    userId: string;
    password: string;
    ip: string;
  }):
    | {
        status: 'authenticated';
        sessionToken: string;
        session: DeveloperSessionPublic;
      }
    | {
        status: 'mfa_required';
        challengeToken: string;
      }
    | {
        status: 'error';
        httpStatus: number;
        error: string;
        retryAfterSec?: number;
      } {
    const rl = this.checkRateLimit(params.ip);
    if (!rl.allowed) {
      return {
        status: 'error',
        httpStatus: 429,
        error: 'Too many authentication attempts. Please try again later.',
        retryAfterSec: rl.retryAfterSec,
      };
    }

    if (!this.isConfigured() || !this.record.passwordHash || !this.record.passwordSalt) {
      return {
        status: 'error',
        httpStatus: 503,
        error: 'Privileged access is not configured yet.',
      };
    }

    const cleanUserId = (params.userId || '').trim();
    const isValidUser = cleanUserId.toLowerCase() === DEVELOPER_USER_ID.toLowerCase();
    const passwordOk =
      isValidUser &&
      scryptVerifyPassword(
        params.password || '',
        this.record.passwordSalt,
        this.record.passwordHash
      );

    if (!passwordOk) {
      const fail = this.recordFailure(params.ip, 'invalid credentials');
      this.auditLog.append({
        actor: cleanUserId || 'unknown',
        eventType: 'DEV_LOGIN_FAILED',
        ip: params.ip,
        summary: 'Failed privileged sign-in attempt.',
      });
      if (fail.lockedNow) {
        return {
          status: 'error',
          httpStatus: 429,
          error: 'Too many authentication attempts. Please try again later.',
          retryAfterSec: fail.retryAfterSec,
        };
      }
      return {
        status: 'error',
        httpStatus: 401,
        error: 'Invalid credentials.',
      };
    }

    if (this.record.mfaEnabled && this.record.totpSecret) {
      this.pruneMfaChallenges();
      const challengeToken = crypto.randomBytes(24).toString('base64url');
      this.mfaChallenges.set(challengeToken, {
        token: challengeToken,
        ip: params.ip,
        expiresAt: Date.now() + 5 * 60_000,
      });
      return {
        status: 'mfa_required',
        challengeToken,
      };
    }

    this.clearFailures(params.ip);
    const issued = this.issueSession(params.ip);
    this.auditLog.append({
      actor: DEVELOPER_USER_ID,
      eventType: 'DEV_LOGIN_SUCCESS',
      ip: params.ip,
      summary: 'Developer authenticated successfully.',
      details: { sessionId: issued.session.sessionId, mfaUsed: false },
    });

    return {
      status: 'authenticated',
      sessionToken: issued.sessionToken,
      session: issued.session,
    };
  }

  private pruneMfaChallenges(): void {
    const now = Date.now();
    for (const [k, v] of this.mfaChallenges.entries()) {
      if (v.expiresAt <= now) {
        this.mfaChallenges.delete(k);
      }
    }
  }

  verifyTotpWithReplayGuard(code: string, secretOverride?: string): { valid: boolean; step: number } {
    const secret = secretOverride || this.record.totpSecret;
    if (!secret) return { valid: false, step: -1 };
    const clean = (code || '').trim().replace(/\s+/g, '');
    if (!/^\d{6}$/.test(clean)) return { valid: false, step: -1 };

    const currentStep = Math.floor(Date.now() / 30_000);
    for (const delta of [-1, 0, 1]) {
      const candidateStep = currentStep + delta;
      if (!secretOverride && this.record.lastTotpStep !== null && candidateStep <= this.record.lastTotpStep) {
        continue;
      }
      const expected = computeTotpAtStep(secret, candidateStep);
      const a = Buffer.from(clean);
      const b = Buffer.from(expected);
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return { valid: true, step: candidateStep };
      }
    }
    return { valid: false, step: -1 };
  }

  verifyMfaChallenge(params: {
    challengeToken: string;
    code: string;
    ip: string;
  }):
    | { ok: true; sessionToken: string; session: DeveloperSessionPublic }
    | { ok: false; status: number; error: string; retryAfterSec?: number } {
    const rl = this.checkRateLimit(params.ip);
    if (!rl.allowed) {
      return {
        ok: false,
        status: 429,
        error: 'Too many authentication attempts. Please try again later.',
        retryAfterSec: rl.retryAfterSec,
      };
    }

    this.pruneMfaChallenges();
    const challenge = this.mfaChallenges.get(params.challengeToken);
    if (!challenge || challenge.expiresAt <= Date.now()) {
      return {
        ok: false,
        status: 401,
        error: 'MFA verification challenge expired. Please sign in again.',
      };
    }

    const totpCheck = this.verifyTotpWithReplayGuard(params.code);
    let recoveryUsed = false;

    if (totpCheck.valid) {
      this.record.lastTotpStep = totpCheck.step;
    } else {
      const codeDigest = sha256Hex((params.code || '').trim().toUpperCase());
      const recIdx = this.record.recoveryCodeHashes.indexOf(codeDigest);
      if (recIdx !== -1) {
        this.record.recoveryCodeHashes.splice(recIdx, 1);
        recoveryUsed = true;
      } else {
        const fail = this.recordFailure(params.ip, 'invalid MFA code');
        this.auditLog.append({
          actor: DEVELOPER_USER_ID,
          eventType: 'DEV_MFA_CHALLENGE_FAILED',
          ip: params.ip,
          summary: 'Invalid authenticator verification code submitted.',
        });
        if (fail.lockedNow) {
          this.mfaChallenges.delete(params.challengeToken);
          return {
            ok: false,
            status: 429,
            error: 'Too many authentication attempts. Please try again later.',
            retryAfterSec: fail.retryAfterSec,
          };
        }
        return {
          ok: false,
          status: 401,
          error: 'Invalid verification code.',
        };
      }
    }

    this.mfaChallenges.delete(params.challengeToken);
    this.clearFailures(params.ip);
    this.saveAtomic(this.record);
    const issued = this.issueSession(params.ip);

    this.auditLog.append({
      actor: DEVELOPER_USER_ID,
      eventType: 'DEV_LOGIN_SUCCESS',
      ip: params.ip,
      summary: recoveryUsed
        ? 'Developer authenticated using one-time MFA recovery code.'
        : 'Developer authenticated with MFA verification.',
      details: { sessionId: issued.session.sessionId, mfaUsed: true, recoveryUsed },
    });

    return {
      ok: true,
      sessionToken: issued.sessionToken,
      session: issued.session,
    };
  }

  private issueSession(ip: string): { sessionToken: string; session: DeveloperSessionPublic } {
    const now = Date.now();
    const sessionToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = sha256Hex(sessionToken);
    const sessionId = `DEVSESS-${crypto.randomBytes(6).toString('hex')}`;
    const issuedAt = new Date(now).toISOString();
    const expiresAt = new Date(now + this.sessionTtlMs).toISOString();

    const stored: StoredSessionRecord = {
      id: sessionId,
      tokenHash,
      userId: DEVELOPER_USER_ID,
      role: DEVELOPER_ROLE,
      ip,
      issuedAt,
      expiresAt,
    };

    this.record.sessions = [
      ...this.record.sessions.filter((s) => Date.parse(s.expiresAt) > now),
      stored,
    ].slice(-20);
    this.saveAtomic(this.record);

    return {
      sessionToken,
      session: {
        sessionId,
        userId: DEVELOPER_USER_ID,
        role: DEVELOPER_ROLE,
        ip,
        issuedAt,
        expiresAt,
        mfaEnabled: this.record.mfaEnabled,
      },
    };
  }

  verifySessionToken(token: string | undefined | null): DeveloperSessionPublic | null {
    if (!token || typeof token !== 'string') return null;
    const digest = sha256Hex(token.trim());
    const now = Date.now();
    const active = this.record.sessions.filter((s) => Date.parse(s.expiresAt) > now);
    if (active.length !== this.record.sessions.length) {
      this.record.sessions = active;
      this.saveAtomic(this.record);
    }
    const found = active.find((s) => {
      const a = Buffer.from(s.tokenHash);
      const b = Buffer.from(digest);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    });
    if (!found) return null;
    return {
      sessionId: found.id,
      userId: DEVELOPER_USER_ID,
      role: DEVELOPER_ROLE,
      ip: found.ip,
      issuedAt: found.issuedAt,
      expiresAt: found.expiresAt,
      mfaEnabled: this.record.mfaEnabled,
    };
  }

  extractTokenFromRequest(req: express.Request): string | null {
    const authHeader = req.headers.authorization;
    if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
      const raw = authHeader.slice(7).trim();
      if (raw) return raw;
    }
    const cookies = parseCookieHeader(req.headers.cookie);
    if (cookies[DEV_SESSION_COOKIE_NAME]) {
      return cookies[DEV_SESSION_COOKIE_NAME];
    }
    return null;
  }

  verifyRequestSession(req: express.Request): DeveloperSessionPublic | null {
    return this.verifySessionToken(this.extractTokenFromRequest(req));
  }

  revokeSession(token: string | undefined | null, ip: string): void {
    if (!token) return;
    const digest = sha256Hex(token.trim());
    const before = this.record.sessions.length;
    this.record.sessions = this.record.sessions.filter((s) => s.tokenHash !== digest);
    if (this.record.sessions.length !== before) {
      this.saveAtomic(this.record);
      this.auditLog.append({
        actor: DEVELOPER_USER_ID,
        eventType: 'DEV_LOGOUT',
        ip,
        summary: 'Developer signed out and session was invalidated.',
      });
    }
  }

  changePassword(params: {
    currentPassword: string;
    newPassword: string;
    ip: string;
    keepToken?: string | null;
  }): { ok: true } | { ok: false; status: number; error: string } {
    if (!this.record.passwordHash || !this.record.passwordSalt) {
      return { ok: false, status: 400, error: 'Developer credential is not configured.' };
    }
    if (
      !scryptVerifyPassword(
        params.currentPassword || '',
        this.record.passwordSalt,
        this.record.passwordHash
      )
    ) {
      return { ok: false, status: 401, error: 'Current password is incorrect.' };
    }
    const cleanNew = (params.newPassword || '').trim();
    if (cleanNew.length < 10) {
      return { ok: false, status: 400, error: 'New password must be at least 10 characters.' };
    }
    const { salt, hash } = scryptHashPassword(cleanNew);
    this.record.passwordHash = hash;
    this.record.passwordSalt = salt;
    this.record.updatedAt = new Date().toISOString();
    const keepDigest = params.keepToken ? sha256Hex(params.keepToken.trim()) : null;
    this.record.sessions = keepDigest
      ? this.record.sessions.filter((s) => s.tokenHash === keepDigest)
      : [];
    this.saveAtomic(this.record);

    this.auditLog.append({
      actor: DEVELOPER_USER_ID,
      eventType: 'DEV_PASSWORD_CHANGED',
      ip: params.ip,
      summary: 'Developer password rotated; other active sessions invalidated.',
    });

    return { ok: true };
  }

  beginMfaEnrollment(issuerName = 'Rinse'): { secret: string; otpauthUrl: string } {
    const secret = base32Encode(crypto.randomBytes(20));
    this.record.pendingTotpSecret = secret;
    this.saveAtomic(this.record);
    const label = encodeURIComponent(`${issuerName}:${DEVELOPER_USER_ID}`);
    const issuer = encodeURIComponent(issuerName);
    const otpauthUrl = `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
    return { secret, otpauthUrl };
  }

  confirmMfaEnrollment(params: {
    code: string;
    ip: string;
  }): { ok: true; recoveryCodes: string[] } | { ok: false; status: number; error: string } {
    if (!this.record.pendingTotpSecret) {
      return { ok: false, status: 400, error: 'No pending MFA enrollment found.' };
    }
    const check = this.verifyTotpWithReplayGuard(params.code, this.record.pendingTotpSecret);
    if (!check.valid) {
      return { ok: false, status: 401, error: 'Authenticator verification code did not match.' };
    }

    const recoveryCodes = Array.from({ length: 6 }, () =>
      `${crypto.randomBytes(3).toString('hex').toUpperCase()}-${crypto
        .randomBytes(3)
        .toString('hex')
        .toUpperCase()}`
    );

    this.record.totpSecret = this.record.pendingTotpSecret;
    this.record.pendingTotpSecret = null;
    this.record.mfaEnabled = true;
    this.record.lastTotpStep = check.step;
    this.record.recoveryCodeHashes = recoveryCodes.map((c) => sha256Hex(c));
    this.record.updatedAt = new Date().toISOString();
    this.saveAtomic(this.record);

    this.auditLog.append({
      actor: DEVELOPER_USER_ID,
      eventType: 'DEV_MFA_ENABLED',
      ip: params.ip,
      summary: 'TOTP Multi-Factor Authentication enabled for Developer account.',
    });

    return { ok: true, recoveryCodes };
  }

  disableMfa(params: {
    password: string;
    ip: string;
  }): { ok: true } | { ok: false; status: number; error: string } {
    if (!this.record.passwordHash || !this.record.passwordSalt) {
      return { ok: false, status: 400, error: 'Developer account is not configured.' };
    }
    if (
      !scryptVerifyPassword(
        params.password || '',
        this.record.passwordSalt,
        this.record.passwordHash
      )
    ) {
      return { ok: false, status: 401, error: 'Password verification failed.' };
    }
    this.record.mfaEnabled = false;
    this.record.totpSecret = null;
    this.record.pendingTotpSecret = null;
    this.record.lastTotpStep = null;
    this.record.recoveryCodeHashes = [];
    this.record.updatedAt = new Date().toISOString();
    this.saveAtomic(this.record);

    this.auditLog.append({
      actor: DEVELOPER_USER_ID,
      eventType: 'DEV_MFA_DISABLED',
      ip: params.ip,
      summary: 'TOTP Multi-Factor Authentication disabled by Developer.',
    });

    return { ok: true };
  }
}
