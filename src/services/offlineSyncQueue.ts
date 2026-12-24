import type { ErpState } from '../types/erp';
import { recalculateAccountBalancesFromJournals } from '../utils/accounting';
import { migrateErpState } from '../utils/migration';
import { isResourceExhaustedError } from '../firebase';
import {
  computeBusinessStateHash,
  computeSectionHashes,
  STATIC_STATE_KEY,
} from './firestoreSync';

export const OFFLINE_WORKING_STATE_KEY = 'rinse_offline_working_state_v1';
export const PENDING_SYNC_QUEUE_KEY = 'rinse_pending_sync_queue_v1';
export const SYNC_DIAGNOSTICS_KEY = 'rinse_sync_diagnostics_v1';
const MAX_QUEUE_LENGTH = 50;

const OUTBOX_DB_NAME = 'rinse_offline_outbox_db';
const OUTBOX_DB_VERSION = 1;
const OUTBOX_STORE_NAME = 'pending_changes';
const OUTBOX_RECORD_KEY = 'latest_pending_state';

export function isQuotaExhaustedError(error: unknown): boolean {
  return isResourceExhaustedError(error);
}

export function isWriteTimeoutError(error: unknown): boolean {
  if (!error) return false;
  if (
    typeof error === 'object' &&
    'code' in error &&
    typeof (error as { code?: unknown }).code === 'string' &&
    (error as { code: string }).code.toLowerCase() === 'deadline-exceeded'
  ) {
    return true;
  }
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return (
    msg.includes('deadline-exceeded') ||
    msg.includes('write timeout') ||
    msg.includes('backend did not respond in time')
  );
}

export type CloudSyncUiState =
  | 'synced'
  | 'saving'
  | 'syncing'
  | 'pending'
  | 'failed'
  | 'paused'
  | 'unauthorized'
  | 'offline_local';

export interface SyncDiagnostics {
  lastSuccessfulWriteAt: string | null;
  lastErrorMessage: string | null;
  lastErrorCode: string | null;
  lastErrorAt: string | null;
}

export interface PendingSyncOperation {
  id: string;
  actionLabel: string;
  targetCollection: 'rinse_state';
  targetDocIds: string[];
  payloadHash: string;
  sectionHashes: Record<string, string>;
  timestamp: string;
  retryCount: number;
  status: 'pending' | 'syncing' | 'paused';
  lastError?: string;
}

export interface OfflineWorkingSnapshot {
  state: ErpState;
  savedAt: string;
  baselineRevision: number;
  baselineBusinessJson: string;
  baselineSectionHashes: Record<string, string>;
}

function safeLocalGet(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function shortDigest(input: string): string {
  // Fast deterministic dual 32-bit FNV-1a hex digest (~16 chars) so queue metadata stays tiny
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function compactHashString(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.length <= 40 ? value : shortDigest(value);
}

function compactSectionHashes(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string') {
      out[k] = compactHashString(v);
    }
  }
  return out;
}

function safeLocalSet(key: string, value: string): boolean {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
      return true;
    }
    return false;
  } catch (err) {
    console.warn(`[Rinse Storage] Could not persist "${key}" in localStorage (non-fatal):`, err);
    return false;
  }
}

function safeLocalRemove(key: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(key);
    }
  } catch (err) {
    console.warn(`[Rinse Storage] Could not remove "${key}" from localStorage (non-fatal):`, err);
  }
}

/**
 * Removes legacy bloated full-state keys from localStorage so existing browsers
 * immediately reclaim the 5 MB storage quota. Offline caching is handled by
 * Firestore's native IndexedDB multi-tab persistence.
 */
export function cleanupLegacyLocalStorageState(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(OFFLINE_WORKING_STATE_KEY);
  } catch (err) {
    console.warn(`[Rinse Storage] Could not clean up "${OFFLINE_WORKING_STATE_KEY}":`, err);
  }
  try {
    window.localStorage.removeItem(STATIC_STATE_KEY);
  } catch (err) {
    console.warn(`[Rinse Storage] Could not clean up "${STATIC_STATE_KEY}":`, err);
  }
}

export function loadSyncDiagnostics(): SyncDiagnostics {
  const raw = safeLocalGet(SYNC_DIAGNOSTICS_KEY);
  if (!raw) {
    return {
      lastSuccessfulWriteAt: null,
      lastErrorMessage: null,
      lastErrorCode: null,
      lastErrorAt: null,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<SyncDiagnostics>;
    return {
      lastSuccessfulWriteAt:
        typeof parsed.lastSuccessfulWriteAt === 'string' ? parsed.lastSuccessfulWriteAt : null,
      lastErrorMessage:
        typeof parsed.lastErrorMessage === 'string' ? parsed.lastErrorMessage : null,
      lastErrorCode: typeof parsed.lastErrorCode === 'string' ? parsed.lastErrorCode : null,
      lastErrorAt: typeof parsed.lastErrorAt === 'string' ? parsed.lastErrorAt : null,
    };
  } catch {
    return {
      lastSuccessfulWriteAt: null,
      lastErrorMessage: null,
      lastErrorCode: null,
      lastErrorAt: null,
    };
  }
}

export function recordSuccessfulSyncWrite(atIso = new Date().toISOString()): SyncDiagnostics {
  const next: SyncDiagnostics = {
    lastSuccessfulWriteAt: atIso,
    lastErrorMessage: null,
    lastErrorCode: null,
    lastErrorAt: null,
  };
  safeLocalSet(SYNC_DIAGNOSTICS_KEY, JSON.stringify(next));
  return next;
}

export function recordSyncError(message: string, code: string | null): SyncDiagnostics {
  const current = loadSyncDiagnostics();
  const next: SyncDiagnostics = {
    ...current,
    lastErrorMessage: message,
    lastErrorCode: code,
    lastErrorAt: new Date().toISOString(),
  };
  safeLocalSet(SYNC_DIAGNOSTICS_KEY, JSON.stringify(next));
  return next;
}

export function loadPendingQueue(): PendingSyncOperation[] {
  const raw = safeLocalGet(PENDING_SYNC_QUEUE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    let needsCompactRewrite = false;
    const cleaned = parsed
      .filter(
        (item): item is PendingSyncOperation =>
          Boolean(item && typeof item === 'object' && typeof item.id === 'string')
      )
      .map((item) => {
        if (
          (typeof item.payloadHash === 'string' && item.payloadHash.length > 40) ||
          Object.values(item.sectionHashes || {}).some((v) => typeof v === 'string' && v.length > 40)
        ) {
          needsCompactRewrite = true;
        }
        return {
          ...item,
          payloadHash: compactHashString(item.payloadHash),
          sectionHashes: compactSectionHashes(item.sectionHashes),
        };
      });
    const trimmed =
      cleaned.length > MAX_QUEUE_LENGTH ? cleaned.slice(cleaned.length - MAX_QUEUE_LENGTH) : cleaned;
    if (needsCompactRewrite || cleaned.length > MAX_QUEUE_LENGTH) {
      safeLocalSet(PENDING_SYNC_QUEUE_KEY, JSON.stringify(trimmed));
    }
    return trimmed;
  } catch {
    safeLocalRemove(PENDING_SYNC_QUEUE_KEY);
    return [];
  }
}

export function savePendingQueue(queue: PendingSyncOperation[]): void {
  if (queue.length === 0) {
    safeLocalRemove(PENDING_SYNC_QUEUE_KEY);
    return;
  }
  const compacted = queue
    .slice(Math.max(0, queue.length - MAX_QUEUE_LENGTH))
    .map((item) => ({
      ...item,
      payloadHash: compactHashString(item.payloadHash),
      sectionHashes: compactSectionHashes(item.sectionHashes),
    }));
  safeLocalSet(PENDING_SYNC_QUEUE_KEY, JSON.stringify(compacted));
}

export interface IndexedDbOutboxRecord {
  state: ErpState;
  savedAt: string;
  savedAtMs?: number;
  generation?: number;
  baselineRevision: number;
  baselineBusinessJson: string;
  baselineSectionHashes: Record<string, string>;
  pendingOps: PendingSyncOperation[];
}

let cachedOutboxDb: IDBDatabase | null = null;
let openingOutboxDbPromise: Promise<IDBDatabase | null> | null = null;
let inMemoryHasPendingOutbox = false;
let currentOutboxGeneration = 0;

export function getCurrentOutboxGeneration(): number {
  return currentOutboxGeneration;
}

export function nextOutboxGeneration(): number {
  currentOutboxGeneration += 1;
  inMemoryHasPendingOutbox = true;
  return currentOutboxGeneration;
}

export function hasQueuedOutboxInMemory(): boolean {
  return inMemoryHasPendingOutbox;
}

export function markOutboxPendingInMemory(pending: boolean, generation?: number): void {
  if (typeof generation === 'number' && generation > currentOutboxGeneration) {
    currentOutboxGeneration = generation;
  }
  inMemoryHasPendingOutbox = pending;
}

function openOutboxDb(): Promise<IDBDatabase | null> {
  if (cachedOutboxDb) {
    return Promise.resolve(cachedOutboxDb);
  }
  if (openingOutboxDbPromise) {
    return openingOutboxDbPromise;
  }
  openingOutboxDbPromise = new Promise((resolve) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      openingOutboxDbPromise = null;
      resolve(null);
      return;
    }
    try {
      const request = window.indexedDB.open(OUTBOX_DB_NAME, OUTBOX_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(OUTBOX_STORE_NAME)) {
          db.createObjectStore(OUTBOX_STORE_NAME);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          if (cachedOutboxDb === db) cachedOutboxDb = null;
        };
        db.onclose = () => {
          if (cachedOutboxDb === db) cachedOutboxDb = null;
        };
        cachedOutboxDb = db;
        openingOutboxDbPromise = null;
        resolve(db);
      };
      request.onerror = () => {
        console.warn('[Rinse Outbox] IndexedDB unavailable:', request.error);
        openingOutboxDbPromise = null;
        resolve(null);
      };
    } catch (err) {
      console.warn('[Rinse Outbox] IndexedDB open failed (non-fatal):', err);
      openingOutboxDbPromise = null;
      resolve(null);
    }
  });
  return openingOutboxDbPromise;
}

/**
 * Pre-warms the dedicated IndexedDB outbox connection so beforeunload/visibilitychange
 * can start a readwrite transaction synchronously in the event handler tick.
 */
export async function warmOutboxDb(): Promise<void> {
  await openOutboxDb();
}

/**
 * Synchronously starts an IndexedDB put on the warm handle (no await before transaction),
 * falling back to async openOutboxDb() if the handle is not open yet.
 * Essential for flushing pending debounced edits on visibilitychange / pagehide / beforeunload.
 */
export function tryFlushQueuedStateSync(record: IndexedDbOutboxRecord): boolean {
  const gen = typeof record.generation === 'number' ? record.generation : currentOutboxGeneration;
  if (gen > currentOutboxGeneration) {
    currentOutboxGeneration = gen;
  }
  const normalized: IndexedDbOutboxRecord = {
    ...record,
    savedAtMs: typeof record.savedAtMs === 'number' ? record.savedAtMs : Date.now(),
    generation: gen,
  };
  inMemoryHasPendingOutbox = true;

  if (cachedOutboxDb) {
    try {
      const tx = cachedOutboxDb.transaction(OUTBOX_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE_NAME);
      store.put(normalized, OUTBOX_RECORD_KEY);
      tx.onerror = () => {
        console.warn('[Rinse Outbox] Sync flush to IndexedDB failed:', tx.error);
      };
      return true;
    } catch (err) {
      console.warn('[Rinse Outbox] Sync flush exception; retrying async:', err);
    }
  }
  void saveQueuedStateToIndexedDB(normalized);
  return false;
}

/**
 * Safely persists pending unsynced state edits in a dedicated IndexedDB outbox
 * (never in 5 MB localStorage, and never touches Firestore's own IndexedDB cache).
 */
export async function saveQueuedStateToIndexedDB(
  record: IndexedDbOutboxRecord
): Promise<boolean> {
  const gen = typeof record.generation === 'number' ? record.generation : currentOutboxGeneration;
  if (gen > currentOutboxGeneration) {
    currentOutboxGeneration = gen;
  }
  const normalized: IndexedDbOutboxRecord = {
    ...record,
    savedAtMs: typeof record.savedAtMs === 'number' ? record.savedAtMs : Date.now(),
    generation: gen,
  };
  inMemoryHasPendingOutbox = true;

  const db = await openOutboxDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OUTBOX_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE_NAME);
      store.put(normalized, OUTBOX_RECORD_KEY);
      tx.oncomplete = () => {
        resolve(true);
      };
      tx.onerror = () => {
        console.warn('[Rinse Outbox] Failed to save queued changes to IndexedDB:', tx.error);
        resolve(false);
      };
    } catch (err) {
      console.warn('[Rinse Outbox] IndexedDB write exception (non-fatal):', err);
      resolve(false);
    }
  });
}

/**
 * Reads any unsynced edits saved locally in the IndexedDB outbox.
 */
export async function loadQueuedStateFromIndexedDB(): Promise<IndexedDbOutboxRecord | null> {
  const db = await openOutboxDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OUTBOX_STORE_NAME, 'readonly');
      const store = tx.objectStore(OUTBOX_STORE_NAME);
      const req = store.get(OUTBOX_RECORD_KEY);
      req.onsuccess = () => {
        const val = req.result as IndexedDbOutboxRecord | undefined;
        if (val && val.state && typeof val.savedAt === 'string') {
          inMemoryHasPendingOutbox = true;
          if (typeof val.generation === 'number' && val.generation > currentOutboxGeneration) {
            currentOutboxGeneration = val.generation;
          }
          resolve(val);
        } else {
          inMemoryHasPendingOutbox = false;
          resolve(null);
        }
      };
      req.onerror = () => {
        resolve(null);
      };
    } catch {
      resolve(null);
    }
  });
}

/**
 * Checks whether the dedicated IndexedDB outbox currently holds any unsynced record.
 */
export async function hasPendingOutboxInIndexedDB(): Promise<boolean> {
  if (inMemoryHasPendingOutbox) return true;
  const existing = await loadQueuedStateFromIndexedDB();
  return existing !== null;
}

/**
 * Removes the pending outbox snapshot ONLY after its exact Firestore writeBatch/setDoc promise
 * resolves cleanly on the server. If a newer edit arrived (higher generation), leaves the outbox untouched.
 * Never clears Firestore's own IndexedDB cache.
 */
export async function clearQueuedStateFromIndexedDB(opts?: {
  expectedGeneration?: number;
}): Promise<boolean> {
  const expectedGen = opts?.expectedGeneration;
  if (typeof expectedGen === 'number' && currentOutboxGeneration > expectedGen) {
    // A newer local edit was written while the previous server batch was in flight — do NOT clear it!
    return false;
  }

  const db = await openOutboxDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OUTBOX_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE_NAME);
      if (typeof expectedGen === 'number') {
        const readReq = store.get(OUTBOX_RECORD_KEY);
        readReq.onsuccess = () => {
          const existing = readReq.result as IndexedDbOutboxRecord | undefined;
          const existingGen = typeof existing?.generation === 'number' ? existing.generation : 0;
          if (existing && (existingGen > expectedGen || currentOutboxGeneration > expectedGen)) {
            // Keep newer unsynced record safely in IndexedDB
            resolve(false);
            return;
          }
          store.delete(OUTBOX_RECORD_KEY);
        };
        readReq.onerror = () => {
          resolve(false);
        };
      } else {
        store.delete(OUTBOX_RECORD_KEY);
      }
      tx.oncomplete = () => {
        if (typeof expectedGen !== 'number' || currentOutboxGeneration <= expectedGen) {
          inMemoryHasPendingOutbox = false;
        }
        resolve(true);
      };
      tx.onerror = () => {
        resolve(false);
      };
    } catch {
      resolve(false);
    }
  });
}

/**
 * Legacy localStorage full-state snapshot loader kept as a safe null stub.
 * Offline caching is now handled by Firestore's native IndexedDB multi-tab cache
 * and the dedicated IndexedDB outbox above.
 */
export function loadOfflineSnapshot(): OfflineWorkingSnapshot | null {
  return null;
}

/**
 * Full-state localStorage mirroring is intentionally disabled to prevent QuotaExceededError.
 * Use saveQueuedStateToIndexedDB() for unsynced local edits.
 */
export function saveOfflineSnapshot(_snapshot: OfflineWorkingSnapshot): void {
  // no-op: never mirror full ERP state into 5 MB localStorage
}

function docIdsToActionLabel(docIds: string[]): string {
  const sections = new Set(docIds.map((id) => id.split('__')[0]));
  const labels: string[] = [];
  if (sections.has('orders')) labels.push('Orders');
  if (sections.has('invoices')) labels.push('Invoices');
  if (sections.has('corporate')) labels.push('Corporate & Rewash');
  if (sections.has('customers')) labels.push('Customers');
  if (sections.has('employees')) labels.push('Staff, Fines & Expenses');
  if (sections.has('accounting')) labels.push('Accounting');
  if (sections.has('inventory')) labels.push('Inventory');
  if (sections.has('catalogue')) labels.push('Catalogue');
  if (sections.has('tasks')) labels.push('Tasks');
  if (sections.has('settings')) labels.push('Settings');
  if (sections.has('security')) labels.push('Team & Permissions');
  if (labels.length === 0) return 'Workspace Update';
  if (labels.length <= 2) return labels.join(' & ');
  return `${labels[0]}, ${labels[1]} +${labels.length - 2}`;
}

export function findChangedDocIds(
  prevHashes: Record<string, string>,
  nextHashes: Record<string, string>
): string[] {
  const keys = Array.from(new Set([...Object.keys(prevHashes), ...Object.keys(nextHashes)]));
  return keys.filter((docId) => {
    if (docId.startsWith('blackbox')) return false;
    return prevHashes[docId] !== nextHashes[docId];
  });
}

/**
 * Records a lightweight pending sync metadata entry (short hashes only, never full state).
 * Full offline document persistence is handled by Firestore's IndexedDB cache.
 */
export function saveLocalAndQueueSync(params: {
  prevState: ErpState;
  nextState: ErpState;
  baselineRevision: number;
  baselineBusinessJson: string;
  baselineSectionHashes: Record<string, string>;
}): {
  queued: boolean;
  queue: PendingSyncOperation[];
  nextHash: string;
  targetDocIds: string[];
} {
  const { prevState, nextState } = params;

  const prevHashes = computeSectionHashes(prevState);
  const nextHashes = computeSectionHashes(nextState);
  const nextHash = computeBusinessStateHash(nextState);
  const changedDocIds = findChangedDocIds(prevHashes, nextHashes);
  const nowIso = new Date().toISOString();

  const existingQueue = loadPendingQueue();
  if (changedDocIds.length === 0 && computeBusinessStateHash(prevState) === nextHash) {
    return { queued: false, queue: existingQueue, nextHash, targetDocIds: [] };
  }

  const targetDocs = changedDocIds.length > 0 ? changedDocIds : ['meta'];
  const changedSectionHashes: Record<string, string> = {};
  for (const docId of targetDocs) {
    if (nextHashes[docId]) {
      changedSectionHashes[docId] = shortDigest(nextHashes[docId]);
    }
  }

  const op: PendingSyncOperation = {
    id: `op-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    actionLabel: docIdsToActionLabel(targetDocs),
    targetCollection: 'rinse_state',
    targetDocIds: targetDocs,
    payloadHash: shortDigest(nextHash),
    sectionHashes: changedSectionHashes,
    timestamp: nowIso,
    retryCount: 0,
    status: 'pending',
  };

  const nextQueue = [...existingQueue, op];
  savePendingQueue(nextQueue);
  return { queued: true, queue: nextQueue, nextHash, targetDocIds: targetDocs };
}

export function markQueueStatus(
  status: 'pending' | 'syncing' | 'paused',
  opts?: { incrementRetry?: boolean; errorMessage?: string }
): PendingSyncOperation[] {
  const current = loadPendingQueue();
  if (current.length === 0) return [];
  const next = current.map((op) => ({
    ...op,
    status,
    retryCount: opts?.incrementRetry ? op.retryCount + 1 : op.retryCount,
    lastError: opts?.errorMessage !== undefined ? opts.errorMessage : op.lastError,
  }));
  savePendingQueue(next);
  return next;
}

export function clearConfirmedQueue(_params: {
  confirmedState: ErpState;
  confirmedRevision: number;
  confirmedBusinessJson: string;
  confirmedSectionHashes: Record<string, string>;
}): PendingSyncOperation[] {
  savePendingQueue([]);
  return [];
}

/**
 * Exponential backoff with deterministic bounded jitter to prevent tight-loop retries.
 */
export function computeNextRetryDelayMs(retryCount: number, isQuotaError: boolean): number {
  const attempt = Math.max(0, Math.min(retryCount, 6));
  const jitter = Math.floor(Math.random() * 1500);
  if (isQuotaError) {
    return Math.min(900_000, 60_000 * Math.pow(2, Math.min(attempt, 4))) + jitter;
  }
  return Math.min(300_000, 5_000 * Math.pow(2, attempt)) + jitter;
}

export async function withWriteTimeout<T>(promise: Promise<T>, timeoutMs = 12_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error(
            'Firestore write timeout — backend did not respond in time (possible quota limit or network stall).'
          ) as Error & { code?: string };
          timeoutErr.code = 'deadline-exceeded';
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

function getRecordTimestampMs(item: unknown): number {
  if (!item || typeof item !== 'object') return 0;
  const rec = item as Record<string, unknown>;
  const raw =
    (typeof rec.updatedAt === 'string' && rec.updatedAt) ||
    (typeof rec.waivedAt === 'string' && rec.waivedAt) ||
    (typeof rec.loggedDate === 'string' && rec.loggedDate) ||
    (typeof rec.createdAt === 'string' && rec.createdAt) ||
    (typeof rec.date === 'string' && rec.date) ||
    '';
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Record-level timestamp-aware merge for arrays of keyed records (`id` or `code`).
 */
function mergeKeyedArrays<T>(
  remoteArr: T[],
  localArr: T[],
  getKey: (item: T) => string
): T[] {
  const byKey = new Map<string, { item: T; source: 'remote' | 'local'; ts: number }>();

  for (const r of remoteArr) {
    const k = getKey(r);
    if (!k) continue;
    byKey.set(k, { item: r, source: 'remote', ts: getRecordTimestampMs(r) });
  }

  for (const l of localArr) {
    const k = getKey(l);
    if (!k) continue;
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, { item: l, source: 'local', ts: getRecordTimestampMs(l) });
    } else {
      const localTs = getRecordTimestampMs(l);
      // Prefer whichever record has a strictly newer timestamp; if equal/missing timestamps, prefer local pending change
      if (localTs >= existing.ts) {
        byKey.set(k, { item: l, source: 'local', ts: localTs });
      }
    }
  }

  return Array.from(byKey.values()).map((entry) => entry.item);
}

/**
 * Safe 3-way merge when reconnecting with pending local browser edits.
 * Ensures remote updates made by another device in untouched sections are preserved,
 * and concurrent edits within the same section merge cleanly by record ID & timestamp.
 */
export function mergeRemoteWithOfflineLocal(params: {
  remoteState: ErpState;
  remoteSectionHashes: Record<string, string>;
  localState: ErpState;
  baselineSectionHashes: Record<string, string>;
  pendingOps: PendingSyncOperation[];
}): {
  mergedState: ErpState;
  hadRemoteChanges: boolean;
  conflictedSections: string[];
} {
  const { remoteState, remoteSectionHashes, localState, baselineSectionHashes, pendingOps } = params;
  const localHashes = computeSectionHashes(localState);
  const localDirtySections = new Set<string>();

  for (const op of pendingOps) {
    for (const docId of op.targetDocIds) {
      localDirtySections.add(docId.split('__')[0]);
    }
  }

  const hasBaseline = Object.keys(baselineSectionHashes).length > 0;
  if (hasBaseline) {
    for (const [docId, hash] of Object.entries(localHashes)) {
      if (docId.startsWith('blackbox')) continue;
      if (baselineSectionHashes[docId] !== hash) {
        localDirtySections.add(docId.split('__')[0]);
      }
    }
  }

  if (localDirtySections.size === 0) {
    return { mergedState: remoteState, hadRemoteChanges: true, conflictedSections: [] };
  }

  const remoteChangedSections = new Set<string>();
  for (const [docId, hash] of Object.entries(remoteSectionHashes)) {
    if (docId.startsWith('blackbox')) continue;
    if (!hasBaseline || baselineSectionHashes[docId] !== hash) {
      remoteChangedSections.add(docId.split('__')[0]);
    }
  }

  const conflictedSections: string[] = [];
  const merged: ErpState = { ...remoteState };

  const resolveSection = (sec: string): 'remote' | 'local' | 'both' => {
    const localChanged = localDirtySections.has(sec);
    const remoteChanged = remoteChangedSections.has(sec);
    if (localChanged && remoteChanged && hasBaseline) {
      conflictedSections.push(sec);
      return 'both';
    }
    if (localChanged) return 'local';
    return 'remote';
  };

  // settings
  const settingsMode = resolveSection('settings');
  if (settingsMode === 'local') {
    merged.settings = localState.settings;
    merged.idFormats = localState.idFormats;
    merged.openingBalance = localState.openingBalance;
  } else if (settingsMode === 'both') {
    merged.settings = {
      ...remoteState.settings,
      ...localState.settings,
      expenseCategories: Array.from(
        new Set([...remoteState.settings.expenseCategories, ...localState.settings.expenseCategories])
      ),
      staffRoles: Array.from(
        new Set([...(remoteState.settings.staffRoles || []), ...(localState.settings.staffRoles || [])])
      ),
      quantityDiscountRules: mergeKeyedArrays(
        remoteState.settings.quantityDiscountRules || [],
        localState.settings.quantityDiscountRules || [],
        (r) => r.id
      ),
    };
  }

  // security
  if (resolveSection('security') === 'local') {
    merged.users = localState.users;
    merged.rolePermissions = localState.rolePermissions;
  } else if (conflictedSections.includes('security')) {
    merged.users = mergeKeyedArrays(remoteState.users, localState.users, (u) => u.id);
    merged.rolePermissions = localState.rolePermissions;
  }

  // catalogue
  const catMode = resolveSection('catalogue');
  if (catMode === 'local') {
    merged.categories = localState.categories;
    merged.products = localState.products;
    merged.services = localState.services;
    merged.prices = localState.prices;
    merged.customerCustomPrices = localState.customerCustomPrices;
    merged.deliveryOptions = localState.deliveryOptions;
  } else if (catMode === 'both') {
    merged.categories = mergeKeyedArrays(remoteState.categories, localState.categories, (c) => c.id);
    merged.products = mergeKeyedArrays(remoteState.products, localState.products, (p) => p.id);
    merged.services = mergeKeyedArrays(remoteState.services, localState.services, (s) => s.id);
    merged.prices = mergeKeyedArrays(
      remoteState.prices,
      localState.prices,
      (p) => `${p.productId}::${p.serviceId}`
    );
    merged.customerCustomPrices = mergeKeyedArrays(
      remoteState.customerCustomPrices,
      localState.customerCustomPrices,
      (p) => `${p.customerId}::${p.productId}::${p.serviceId}`
    );
    merged.deliveryOptions = mergeKeyedArrays(
      remoteState.deliveryOptions,
      localState.deliveryOptions,
      (d) => d.id
    );
  }

  // customers
  const custMode = resolveSection('customers');
  if (custMode === 'local') {
    merged.customers = localState.customers;
  } else if (custMode === 'both') {
    merged.customers = mergeKeyedArrays(remoteState.customers, localState.customers, (c) => c.id);
  }

  // corporate
  const corpMode = resolveSection('corporate');
  if (corpMode === 'local') {
    merged.corporateCustomers = localState.corporateCustomers;
    merged.corporateMovements = localState.corporateMovements;
    merged.corporateRewashRecords = localState.corporateRewashRecords;
  } else if (corpMode === 'both') {
    merged.corporateCustomers = mergeKeyedArrays(
      remoteState.corporateCustomers,
      localState.corporateCustomers,
      (c) => c.id
    );
    merged.corporateMovements = mergeKeyedArrays(
      remoteState.corporateMovements,
      localState.corporateMovements,
      (m) => m.id
    );
    merged.corporateRewashRecords = mergeKeyedArrays(
      remoteState.corporateRewashRecords || [],
      localState.corporateRewashRecords || [],
      (r) => r.id
    );
  }

  // orders
  const ordMode = resolveSection('orders');
  if (ordMode === 'local') {
    merged.orders = localState.orders;
  } else if (ordMode === 'both') {
    merged.orders = mergeKeyedArrays(remoteState.orders, localState.orders, (o) => o.id);
  }

  // invoices
  const invMode = resolveSection('invoices');
  if (invMode === 'local') {
    merged.invoices = localState.invoices;
  } else if (invMode === 'both') {
    merged.invoices = mergeKeyedArrays(remoteState.invoices, localState.invoices, (i) => i.id);
  }

  // accounting
  const accMode = resolveSection('accounting');
  if (accMode === 'local') {
    merged.accounts = localState.accounts;
    merged.journalEntries = localState.journalEntries;
  } else if (accMode === 'both') {
    merged.journalEntries = mergeKeyedArrays(
      remoteState.journalEntries,
      localState.journalEntries,
      (j) => j.id
    );
    const mergedAccountsBase = mergeKeyedArrays(
      remoteState.accounts,
      localState.accounts,
      (a) => a.code
    );
    merged.accounts = recalculateAccountBalancesFromJournals(
      mergedAccountsBase,
      merged.journalEntries
    );
  }

  // inventory
  const inventoryMode = resolveSection('inventory');
  if (inventoryMode === 'local') {
    merged.suppliers = localState.suppliers;
    merged.chemicals = localState.chemicals;
    merged.stockMovements = localState.stockMovements;
  } else if (inventoryMode === 'both') {
    merged.suppliers = mergeKeyedArrays(remoteState.suppliers, localState.suppliers, (s) => s.id);
    merged.chemicals = mergeKeyedArrays(remoteState.chemicals, localState.chemicals, (c) => c.id);
    merged.stockMovements = mergeKeyedArrays(
      remoteState.stockMovements,
      localState.stockMovements,
      (m) => m.id
    );
  }

  // employees (staff, fines, payroll, expenses)
  const empMode = resolveSection('employees');
  if (empMode === 'local') {
    merged.employees = localState.employees;
    merged.staffFines = localState.staffFines;
    merged.payrollRecords = localState.payrollRecords;
    merged.expenses = localState.expenses;
  } else if (empMode === 'both') {
    merged.employees = mergeKeyedArrays(remoteState.employees, localState.employees, (e) => e.id);
    merged.staffFines = mergeKeyedArrays(
      remoteState.staffFines || [],
      localState.staffFines || [],
      (f) => f.id
    );
    merged.payrollRecords = mergeKeyedArrays(
      remoteState.payrollRecords,
      localState.payrollRecords,
      (p) => p.id
    );
    merged.expenses = mergeKeyedArrays(remoteState.expenses, localState.expenses, (e) => e.id);
  }

  // tasks
  const tasksMode = resolveSection('tasks');
  if (tasksMode === 'local') {
    merged.tasks = localState.tasks;
    merged.notificationRules = localState.notificationRules;
  } else if (tasksMode === 'both') {
    merged.tasks = mergeKeyedArrays(remoteState.tasks, localState.tasks, (t) => t.id);
  }

  // blackBox audit log union (kept newest-first)
  merged.blackBox = mergeKeyedArrays(remoteState.blackBox, localState.blackBox, (b) => b.id);

  // Preserve remote syncRevision as base for the next write
  merged.syncRevision = remoteState.syncRevision;

  return {
    mergedState: migrateErpState(merged),
    hadRemoteChanges: remoteChangedSections.size > 0,
    conflictedSections,
  };
}
