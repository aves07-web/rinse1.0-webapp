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
// Enable experimentalAutoDetectLongPolling so Firestore automatically falls back from broken
// HTTP/3 QUIC streaming to reliable long-polling when a network/router/proxy drops UDP packets.
function createFirestoreDb(): Firestore {
  if (typeof window === 'undefined') {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
        experimentalAutoDetectLongPolling: true,
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch (err) {
    console.warn(
      '[Rinse Firestore] Multi-tab IndexedDB cache unavailable; falling back to default Firestore instance:',
      err
    );
    try {
      return initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
        },
        firebaseConfig.firestoreDatabaseId
      );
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

export async function testConnection(): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export const BOOTSTRAPPED_ADMIN_EMAIL = 'itsdevilsaddress@gmail.com';
export { firebaseConfig };
