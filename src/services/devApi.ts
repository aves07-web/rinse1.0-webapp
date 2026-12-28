import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAILS,
  db,
  extractFirestoreErrorCode,
  handleFirestoreError,
  isSessionQuotaExhausted,
  logFirestoreWrite,
  markSessionQuotaExhausted,
  OperationType,
} from '../firebase';
import type { MaintenanceControlState, StealthDeveloperSession } from '../types/erp';

export const DEFAULT_MAINTENANCE_MESSAGE =
  "Server is currently under scheduled maintenance. Please wait—we'll be back shortly. Sorry for the inconvenience.";

export const SYSTEM_CONTROL_COLLECTION = 'system_control';
export const MAINTENANCE_DOC_ID = 'maintenance';
export const DEV_AUTH_DOC_ID = 'dev_auth';
export const STEALTH_DEV_SESSION_KEY = 'rinse_stealth_dev_session_v1';
const MAINTENANCE_CACHE_KEY = 'rinse_maintenance_cache_v1';
const MAINTENANCE_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes

let inMemoryMaintenanceCache: { state: MaintenanceControlState; fetchedAtMs: number } | null = null;
let hasFetchedMaintenanceThisSession = false;

const PBKDF2_ITERATIONS = 100_000;

function readCachedMaintenance(): MaintenanceControlState | null {
  const now = Date.now();
  if (inMemoryMaintenanceCache && now - inMemoryMaintenanceCache.fetchedAtMs < MAINTENANCE_CACHE_TTL_MS) {
    return inMemoryMaintenanceCache.state;
  }
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(MAINTENANCE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { state?: MaintenanceControlState; fetchedAtMs?: number };
    if (
      parsed &&
      parsed.state &&
      typeof parsed.fetchedAtMs === 'number' &&
      now - parsed.fetchedAtMs < MAINTENANCE_CACHE_TTL_MS
    ) {
      inMemoryMaintenanceCache = { state: parsed.state, fetchedAtMs: parsed.fetchedAtMs };
      return parsed.state;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedMaintenance(state: MaintenanceControlState): void {
  const entry = { state, fetchedAtMs: Date.now() };
  inMemoryMaintenanceCache = entry;
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(MAINTENANCE_CACHE_KEY, JSON.stringify(entry));
    }
  } catch {
    // ignore storage errors
  }
}

export function getDefaultMaintenanceState(): MaintenanceControlState {
  return {
    isActive: false,
    endTime: null,
    message: DEFAULT_MAINTENANCE_MESSAGE,
    updatedAtMs: null,
  };
}

export function isMaintenanceEffectivelyActive(
  state: MaintenanceControlState | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!state || !state.isActive) return false;
  if (state.endTime === null || state.endTime === undefined) return true;
  return nowMs < state.endTime;
}

function parseMaintenanceSnapshot(data: Record<string, unknown> | undefined): MaintenanceControlState {
  if (!data) return getDefaultMaintenanceState();
  const rawEnd = data.endTime;
  const endTime =
    typeof rawEnd === 'number' && Number.isFinite(rawEnd) && rawEnd >= 0
      ? Math.trunc(rawEnd)
      : null;
  const rawMsg = typeof data.message === 'string' && data.message.trim() ? data.message : DEFAULT_MAINTENANCE_MESSAGE;
  const updatedAtObj = data.updatedAt as { toMillis?: () => number } | undefined;
  const updatedAtMs =
    updatedAtObj && typeof updatedAtObj.toMillis === 'function' ? updatedAtObj.toMillis() : null;

  return {
    isActive: Boolean(data.isActive),
    endTime,
    message: rawMsg,
    updatedAtMs,
  };
}

export function loadStealthDevSession(): StealthDeveloperSession | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(STEALTH_DEV_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StealthDeveloperSession>;
    if (
      parsed &&
      parsed.role === 'Developer' &&
      typeof parsed.userId === 'string' &&
      parsed.userId.trim() &&
      typeof parsed.authenticatedAt === 'string'
    ) {
      return {
        userId: parsed.userId,
        role: 'Developer',
        authenticatedAt: parsed.authenticatedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStealthDevSession(session: StealthDeveloperSession): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(STEALTH_DEV_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage restriction
  }
}

export function clearStealthDevSession(): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(STEALTH_DEV_SESSION_KEY);
    }
  } catch {
    // ignore
  }
}

/**
 * Real-time Firestore listener on system_control/maintenance.
 * Works on static hosting (GitHub Pages) with zero backend API calls.
 */
export function subscribeMaintenanceControl(
  onChange: (state: MaintenanceControlState) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const path = `${SYSTEM_CONTROL_COLLECTION}/${MAINTENANCE_DOC_ID}`;
  const ref = doc(db, SYSTEM_CONTROL_COLLECTION, MAINTENANCE_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onChange(getDefaultMaintenanceState());
        return;
      }
      onChange(parseMaintenanceSnapshot(snap.data() as Record<string, unknown>));
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function fetchMaintenanceControlOnce(opts?: {
  forceRefresh?: boolean;
}): Promise<{ state: MaintenanceControlState; quotaExhausted: boolean }> {
  const cached = !opts?.forceRefresh ? readCachedMaintenance() : null;
  if (cached) {
    hasFetchedMaintenanceThisSession = true;
    return { state: cached, quotaExhausted: false };
  }
  if (!opts?.forceRefresh && hasFetchedMaintenanceThisSession) {
    return {
      state: inMemoryMaintenanceCache?.state || getDefaultMaintenanceState(),
      quotaExhausted: isSessionQuotaExhausted(),
    };
  }
  if (isSessionQuotaExhausted()) {
    return { state: inMemoryMaintenanceCache?.state || getDefaultMaintenanceState(), quotaExhausted: true };
  }

  hasFetchedMaintenanceThisSession = true;
  try {
    const snap = await getDoc(doc(db, SYSTEM_CONTROL_COLLECTION, MAINTENANCE_DOC_ID));
    const nextState = snap.exists()
      ? parseMaintenanceSnapshot(snap.data() as Record<string, unknown>)
      : getDefaultMaintenanceState();
    writeCachedMaintenance(nextState);
    return { state: nextState, quotaExhausted: false };
  } catch (error) {
    const code = extractFirestoreErrorCode(error);
    if (code === 'resource-exhausted') {
      markSessionQuotaExhausted();
      console.warn(
        '[Rinse Maintenance] Quota exhausted reading system_control/maintenance; falling back to cached/default state.'
      );
      return {
        state: inMemoryMaintenanceCache?.state || getDefaultMaintenanceState(),
        quotaExhausted: true,
      };
    }
    console.warn(`[Rinse Maintenance] One-shot read failed (${code || 'unknown'}):`, error);
    return {
      state: inMemoryMaintenanceCache?.state || getDefaultMaintenanceState(),
      quotaExhausted: false,
    };
  }
}

export async function saveMaintenanceControl(params: {
  isActive: boolean;
  endTime: number | null;
  message: string;
}): Promise<MaintenanceControlState> {
  const path = `${SYSTEM_CONTROL_COLLECTION}/${MAINTENANCE_DOC_ID}`;
  const cleanMessage =
    params.message.trim().slice(0, 1000) || DEFAULT_MAINTENANCE_MESSAGE;
  const cleanEndTime =
    params.endTime !== null && Number.isFinite(params.endTime) && params.endTime >= 0
      ? Math.trunc(params.endTime)
      : null;

  try {
    logFirestoreWrite('maintenance-control-save', path);
    await setDoc(doc(db, SYSTEM_CONTROL_COLLECTION, MAINTENANCE_DOC_ID), {
      isActive: Boolean(params.isActive),
      endTime: cleanEndTime,
      message: cleanMessage,
      updatedAt: serverTimestamp(),
    });
    const nextState: MaintenanceControlState = {
      isActive: Boolean(params.isActive),
      endTime: cleanEndTime,
      message: cleanMessage,
      updatedAtMs: Date.now(),
    };
    writeCachedMaintenance(nextState);
    return nextState;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

function constantTimeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function derivePasscodeHash(passcode: string, saltHex: string): Promise<string> {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.subtle) {
    throw new Error('Web Crypto API is required for developer authentication.');
  }
  const encoder = new TextEncoder();
  const keyMaterial = await cryptoObj.subtle.importKey(
    'raw',
    encoder.encode(passcode),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const saltBytes = hexToBytes(saltHex);
  const bits = await cryptoObj.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes.buffer as ArrayBuffer,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function generateSaltHex(byteLength = 16): string {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error('Secure random generator is unavailable in this browser.');
  }
  const bytes = new Uint8Array(byteLength);
  cryptoObj.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export interface DevAuthStatusResult {
  adminSignedIn: boolean;
  adminEmail: string | null;
  configured: boolean;
  notAdminEmail?: string;
}

export async function checkDeveloperAuthStatus(): Promise<DevAuthStatusResult> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    return {
      adminSignedIn: false,
      adminEmail: null,
      configured: false,
    };
  }

  const email = user.email || null;
  const path = `${SYSTEM_CONTROL_COLLECTION}/${DEV_AUTH_DOC_ID}`;

  try {
    const snap = await getDoc(doc(db, SYSTEM_CONTROL_COLLECTION, DEV_AUTH_DOC_ID));
    return {
      adminSignedIn: true,
      adminEmail: email,
      configured: snap.exists(),
    };
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === 'permission-denied') {
      return {
        adminSignedIn: false,
        adminEmail: email,
        configured: false,
        notAdminEmail: email || 'Unknown account',
      };
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function setupDeveloperCredential(params: {
  developerId: string;
  passcode: string;
}): Promise<StealthDeveloperSession> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error(
      `Sign in with a verified Admin Google account (${BOOTSTRAPPED_ADMIN_EMAILS.join(' or ')}) first.`
    );
  }
  const cleanId = params.developerId.trim();
  if (cleanId.length < 2 || cleanId.length > 64) {
    throw new Error('Developer ID must be between 2 and 64 characters.');
  }
  if (params.passcode.length < 6 || params.passcode.length > 128) {
    throw new Error('Passcode must be at least 6 characters.');
  }

  const salt = generateSaltHex(16);
  const passcodeHash = await derivePasscodeHash(params.passcode, salt);
  const path = `${SYSTEM_CONTROL_COLLECTION}/${DEV_AUTH_DOC_ID}`;

  try {
    logFirestoreWrite('dev-auth-setup', path);
    await setDoc(doc(db, SYSTEM_CONTROL_COLLECTION, DEV_AUTH_DOC_ID), {
      developerId: cleanId,
      salt,
      passcodeHash,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }

  const session: StealthDeveloperSession = {
    userId: cleanId,
    role: 'Developer',
    authenticatedAt: new Date().toISOString(),
  };
  saveStealthDevSession(session);
  return session;
}

export async function verifyDeveloperCredential(params: {
  developerId: string;
  passcode: string;
}): Promise<StealthDeveloperSession> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Verified Admin Google session is required.');
  }

  const path = `${SYSTEM_CONTROL_COLLECTION}/${DEV_AUTH_DOC_ID}`;
  let data: Record<string, unknown> | undefined;
  try {
    const snap = await getDoc(doc(db, SYSTEM_CONTROL_COLLECTION, DEV_AUTH_DOC_ID));
    if (!snap.exists()) {
      throw new Error('Developer credentials have not been configured yet.');
    }
    data = snap.data() as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error && error.message.includes('not been configured')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }

  const storedId = String(data?.developerId || '').trim();
  const salt = String(data?.salt || '');
  const expectedHash = String(data?.passcodeHash || '');
  const enteredId = params.developerId.trim();

  if (!storedId || !salt || !expectedHash) {
    throw new Error('Developer credential record is incomplete. Please reconfigure.');
  }

  const candidateHash = await derivePasscodeHash(params.passcode, salt);
  const idMatches = storedId.toLowerCase() === enteredId.toLowerCase();
  const hashMatches = constantTimeEqualHex(candidateHash, expectedHash);

  if (!idMatches || !hashMatches) {
    throw new Error('Invalid Developer ID or passcode.');
  }

  const session: StealthDeveloperSession = {
    userId: storedId,
    role: 'Developer',
    authenticatedAt: new Date().toISOString(),
  };
  saveStealthDevSession(session);
  return session;
}

export async function rotateDeveloperCredential(params: {
  currentPasscode: string;
  newPasscode: string;
  newDeveloperId?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) {
    throw new Error('Verified Admin Google session is required.');
  }
  if (params.newPasscode.length < 6 || params.newPasscode.length > 128) {
    throw new Error('New passcode must be at least 6 characters.');
  }

  const path = `${SYSTEM_CONTROL_COLLECTION}/${DEV_AUTH_DOC_ID}`;
  let data: Record<string, unknown> | undefined;
  try {
    const snap = await getDoc(doc(db, SYSTEM_CONTROL_COLLECTION, DEV_AUTH_DOC_ID));
    if (!snap.exists()) {
      throw new Error('Developer credential record not found.');
    }
    data = snap.data() as Record<string, unknown>;
  } catch (error) {
    if (error instanceof Error && error.message.includes('not found')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }

  const storedId = String(data?.developerId || '').trim();
  const oldSalt = String(data?.salt || '');
  const oldHash = String(data?.passcodeHash || '');
  const verifyHash = await derivePasscodeHash(params.currentPasscode, oldSalt);
  if (!constantTimeEqualHex(verifyHash, oldHash)) {
    throw new Error('Current passcode is incorrect.');
  }

  const nextId = (params.newDeveloperId || storedId).trim();
  if (nextId.length < 2 || nextId.length > 64) {
    throw new Error('Developer ID must be between 2 and 64 characters.');
  }
  const nextSalt = generateSaltHex(16);
  const nextHash = await derivePasscodeHash(params.newPasscode, nextSalt);

  try {
    logFirestoreWrite('dev-auth-rotate', path);
    await setDoc(doc(db, SYSTEM_CONTROL_COLLECTION, DEV_AUTH_DOC_ID), {
      developerId: nextId,
      salt: nextSalt,
      passcodeHash: nextHash,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
