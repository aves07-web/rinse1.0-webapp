import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  type Firestore,
  type FirestoreSettings,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// CRITICAL: Pass firestoreDatabaseId so Firestore connects to the provisioned named database.
// Use Firestore's native IndexedDB persistence with multi-tab coordination (no 5 MB localStorage cap).
// Explicitly force standard XHR long-polling (experimentalForceLongPolling: true) and disable fetch
// streams (useFetchStreams: false) so Listen/channel does not hang for 45s+ on QUIC/HTTP3 proxies.
function createFirestoreDb(): Firestore {
  if (typeof window === 'undefined') {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  const primarySettings = {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
    experimentalForceLongPolling: true,
    useFetchStreams: false,
  } as FirestoreSettings;

  try {
    return initializeFirestore(app, primarySettings, firebaseConfig.firestoreDatabaseId);
  } catch (err) {
    console.warn(
      '[Rinse Firestore] Multi-tab IndexedDB cache unavailable; falling back to default Firestore instance:',
      err
    );
    try {
      const fallbackSettings = {
        experimentalForceLongPolling: true,
        useFetchStreams: false,
      } as FirestoreSettings;
      return initializeFirestore(app, fallbackSettings, firebaseConfig.firestoreDatabaseId);
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
}

export const db = createFirestoreDb();
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  code: string | null;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function extractFirestoreErrorCode(error: unknown): string | null {
  if (!error) return null;
  if (typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    const c = (error as { code: string }).code.trim();
    if (c) return c;
  }
  const raw = error instanceof Error ? error.message : String(error);
  try {
    const parsed = JSON.parse(raw) as { code?: unknown; error?: unknown };
    if (parsed && typeof parsed.code === 'string' && parsed.code.trim()) {
      return parsed.code.trim();
    }
    if (parsed && typeof parsed.error === 'string') {
      const match = parsed.error.match(
        /\b(permission-denied|resource-exhausted|invalid-argument|unavailable|deadline-exceeded|unauthenticated|failed-precondition|not-found|already-exists|aborted|cancelled|data-loss|internal|unknown|network-request-failed)\b/i
      );
      if (match) return match[1].toLowerCase();
    }
  } catch {
    // not JSON-wrapped
  }
  const match = raw.match(
    /\b(permission-denied|resource-exhausted|invalid-argument|unavailable|deadline-exceeded|unauthenticated|failed-precondition|not-found|already-exists|aborted|cancelled|data-loss|internal|network-request-failed)\b/i
  );
  return match ? match[1].toLowerCase() : null;
}

export function formatFirestoreErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error || 'Unknown Firestore error');
  try {
    const parsed = JSON.parse(raw) as { error?: unknown; code?: unknown };
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      const clean = parsed.error.trim();
      const code = typeof parsed.code === 'string' && parsed.code.trim() ? parsed.code.trim() : null;
      if (code && !clean.toLowerCase().includes(code.toLowerCase())) {
        return `${clean} (${code})`;
      }
      return clean;
    }
  } catch {
    // not JSON-wrapped
  }
  return raw;
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const code = extractFirestoreErrorCode(error);
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    code,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  const serialized = JSON.stringify(errInfo);
  console.error('Firestore Error:', code ? `[${code}]` : '[unknown]', serialized, error);
  throw new Error(serialized);
}

let sessionQuotaExhausted = false;

export function isSessionQuotaExhausted(): boolean {
  return sessionQuotaExhausted;
}

export function markSessionQuotaExhausted(): void {
  sessionQuotaExhausted = true;
}

/**
 * Resets the session quota circuit breaker strictly for an explicit manual user retry.
 */
export function resetSessionQuotaExhausted(): void {
  sessionQuotaExhausted = false;
}

export function isResourceExhaustedError(error: unknown): boolean {
  const code = extractFirestoreErrorCode(error);
  if (code === 'resource-exhausted') return true;
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    msg.includes('resource-exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('free daily read units')
  );
}

export async function testConnection(): Promise<void> {
  if (sessionQuotaExhausted) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (isResourceExhaustedError(error)) {
      markSessionQuotaExhausted();
      console.warn('[Rinse Firestore] Daily quota exhausted during connection check; entering offline mode.');
      return;
    }
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

// Intentionally do NOT call testConnection() automatically on boot to avoid burning daily read units.

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

let sessionFirestoreWriteCount = 0;

/**
 * Logs every Firestore mutation in one concise line for loop/quota diagnostics:
 * `[Firestore Write] <reason> (<docPath>)`
 */
export function logFirestoreWrite(reason: string, docPath: string): void {
  sessionFirestoreWriteCount += 1;
  console.log(`[Firestore Write] ${reason} (${docPath}) [count=${sessionFirestoreWriteCount}]`);
}

export function sanitizeStorageDatabaseId(dbId: string | undefined | null): string {
  const raw = (dbId || '(default)').trim().toLowerCase();
  if (!raw || raw === '(default)' || raw === 'default') {
    return 'default';
  }
  return raw.replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'default';
}

export const ACTIVE_FIRESTORE_DB_SCOPE = sanitizeStorageDatabaseId(
  firebaseConfig.firestoreDatabaseId
);

export function scopeStorageKey(baseKey: string, dbId = firebaseConfig.firestoreDatabaseId): string {
  return `${baseKey}__${sanitizeStorageDatabaseId(dbId)}`;
}

export const BOOTSTRAPPED_ADMIN_EMAILS = [
  'itsdevilsaddress@gmail.com',
  'easywashjsr01@gmail.com',
] as const;

export function isBootstrappedAdminEmail(
  email: string | null | undefined,
  emailVerified?: boolean | null
): boolean {
  if (emailVerified !== true) return false;
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized) return false;
  return (BOOTSTRAPPED_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

export const BOOTSTRAPPED_ADMIN_EMAIL = BOOTSTRAPPED_ADMIN_EMAILS[0];
export { firebaseConfig };
