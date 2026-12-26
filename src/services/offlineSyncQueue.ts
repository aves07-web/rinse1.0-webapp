import type { BlackBoxEvent, ErpState, IdFormatKey, IdFormatRule } from '../types/erp';
import { recalculateAccountBalancesFromJournals } from '../utils/accounting';
import { migrateErpState } from '../utils/migration';
import { DEFAULT_ID_FORMATS, formatSmartId, parseSmartId } from '../utils/smartId';
import {
  ACTIVE_FIRESTORE_DB_SCOPE,
  isResourceExhaustedError,
  scopeStorageKey,
} from '../firebase';
import {
  computeBusinessStateHash,
  computeSectionHashes,
  STATIC_STATE_KEY,
} from './firestoreSync';

export const OFFLINE_WORKING_STATE_KEY = scopeStorageKey('rinse_offline_working_state_v1');
export const PENDING_SYNC_QUEUE_KEY = scopeStorageKey('rinse_pending_sync_queue_v1');
export const SYNC_DIAGNOSTICS_KEY = scopeStorageKey('rinse_sync_diagnostics_v1');
const MAX_QUEUE_LENGTH = 50;

export const OUTBOX_DB_NAME = `rinse_offline_outbox_db__${ACTIVE_FIRESTORE_DB_SCOPE}`;
const OUTBOX_DB_VERSION = 1;
const OUTBOX_STORE_NAME = 'pending_changes';
export const LEGACY_OUTBOX_RECORD_KEY = 'latest_pending_state';
const OUTBOX_TAB_KEY_PREFIX = 'outbox_tab__';
const TAB_ID_SESSION_KEY = scopeStorageKey('rinse_outbox_tab_id_v1');
const ACTIVE_TABS_LOCAL_KEY = scopeStorageKey('rinse_active_outbox_tabs_v1');
const TAB_LOCK_PREFIX = `rinse-outbox-tab-${ACTIVE_FIRESTORE_DB_SCOPE}-`;
const ORPHAN_TAB_STALE_MS = 2 * 60 * 1000;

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
 * Cleans up only DB-scoped legacy full-state keys in localStorage so data saved
 * for any previous Firestore database ID remains stored and untouched.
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

let cachedTabId: string | null = null;
let tabLockAcquired = false;

function generateTabId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '');
  }
  return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Stable per-tab identifier stored in sessionStorage so page reloads in the same tab
 * keep the same outbox key while separate browser tabs stay completely isolated.
 */
export function getOutboxTabId(): string {
  if (cachedTabId) return cachedTabId;
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const existing = window.sessionStorage.getItem(TAB_ID_SESSION_KEY);
      if (existing && /^[a-zA-Z0-9_-]+$/.test(existing)) {
        cachedTabId = existing;
        return existing;
      }
      const next = generateTabId();
      window.sessionStorage.setItem(TAB_ID_SESSION_KEY, next);
      cachedTabId = next;
      return next;
    }
  } catch {
    // sessionStorage unavailable
  }
  cachedTabId = generateTabId();
  return cachedTabId;
}

export function getOutboxRecordKey(tabId = getOutboxTabId()): string {
  return `${OUTBOX_TAB_KEY_PREFIX}${tabId}`;
}

function getPendingQueueStorageKey(tabId = getOutboxTabId()): string {
  return `${PENDING_SYNC_QUEUE_KEY}__${tabId}`;
}

function readActiveTabRegistry(): Record<string, number> {
  const raw = safeLocalGet(ACTIVE_TABS_LOCAL_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        out[k] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writeActiveTabRegistry(map: Record<string, number>): void {
  const now = Date.now();
  const pruned: Record<string, number> = {};
  for (const [k, ts] of Object.entries(map)) {
    if (now - ts < ORPHAN_TAB_STALE_MS * 10) {
      pruned[k] = ts;
    }
  }
  safeLocalSet(ACTIVE_TABS_LOCAL_KEY, JSON.stringify(pruned));
}

export function registerOutboxTabPresence(tabId = getOutboxTabId()): void {
  if (typeof window === 'undefined') return;
  const reg = readActiveTabRegistry();
  reg[tabId] = Date.now();
  writeActiveTabRegistry(reg);

  if (!tabLockAcquired && typeof navigator !== 'undefined' && navigator.locks?.request) {
    tabLockAcquired = true;
    try {
      void navigator.locks
        .request(`${TAB_LOCK_PREFIX}${tabId}`, { mode: 'exclusive' }, () => new Promise<void>(() => {}))
        .catch(() => {
          tabLockAcquired = false;
        });
    } catch {
      tabLockAcquired = false;
    }
  }
}

export function unregisterOutboxTabPresence(tabId = getOutboxTabId()): void {
  if (typeof window === 'undefined') return;
  const reg = readActiveTabRegistry();
  if (tabId in reg) {
    delete reg[tabId];
    writeActiveTabRegistry(reg);
  }
}

async function getCurrentlyOpenTabIds(selfTabId: string, overrideActiveTabIds?: string[]): Promise<Set<string>> {
  if (overrideActiveTabIds) {
    return new Set(overrideActiveTabIds);
  }
  const active = new Set<string>([selfTabId]);
  if (typeof navigator !== 'undefined' && typeof navigator.locks?.query === 'function') {
    try {
      const snapshot = await navigator.locks.query();
      for (const lock of snapshot.held || []) {
        if (typeof lock.name === 'string' && lock.name.startsWith(TAB_LOCK_PREFIX)) {
          active.add(lock.name.slice(TAB_LOCK_PREFIX.length));
        }
      }
      return active;
    } catch {
      // fall through to localStorage registry fallback
    }
  }
  const now = Date.now();
  const reg = readActiveTabRegistry();
  for (const [id, lastSeen] of Object.entries(reg)) {
    if (now - lastSeen < ORPHAN_TAB_STALE_MS) {
      active.add(id);
    }
  }
  return active;
}

export function loadPendingQueue(tabId = getOutboxTabId()): PendingSyncOperation[] {
  const scopedKey = getPendingQueueStorageKey(tabId);
  let raw = safeLocalGet(scopedKey);
  let migratedFromLegacy = false;
  if (!raw) {
    raw = safeLocalGet(PENDING_SYNC_QUEUE_KEY);
    migratedFromLegacy = Boolean(raw);
  }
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
    if (needsCompactRewrite || cleaned.length > MAX_QUEUE_LENGTH || migratedFromLegacy) {
      safeLocalSet(scopedKey, JSON.stringify(trimmed));
      if (migratedFromLegacy) {
        safeLocalRemove(PENDING_SYNC_QUEUE_KEY);
      }
    }
    return trimmed;
  } catch {
    safeLocalRemove(scopedKey);
    return [];
  }
}

export function savePendingQueue(queue: PendingSyncOperation[], tabId = getOutboxTabId()): void {
  const scopedKey = getPendingQueueStorageKey(tabId);
  if (queue.length === 0) {
    safeLocalRemove(scopedKey);
    return;
  }
  const compacted = queue
    .slice(Math.max(0, queue.length - MAX_QUEUE_LENGTH))
    .map((item) => ({
      ...item,
      payloadHash: compactHashString(item.payloadHash),
      sectionHashes: compactSectionHashes(item.sectionHashes),
    }));
  safeLocalSet(scopedKey, JSON.stringify(compacted));
}

export interface IndexedDbOutboxRecord {
  state: ErpState;
  savedAt: string;
  savedAtMs?: number;
  generation?: number;
  tabId?: string;
  baselineRevision: number;
  baselineBusinessJson: string;
  baselineSectionHashes: Record<string, string>;
  pendingOps: PendingSyncOperation[];
  pendingAuditEvents?: BlackBoxEvent[];
}

export function dedupePendingAuditEvents(
  ...lists: Array<BlackBoxEvent[] | undefined>
): BlackBoxEvent[] {
  const byId = new Map<string, BlackBoxEvent>();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const ev of list) {
      if (!ev || !ev.id) continue;
      if (!byId.has(ev.id)) {
        byId.set(ev.id, ev);
      }
    }
  }
  return Array.from(byId.values()).sort((a, b) => {
    const tA = Date.parse(a.timestamp || '') || 0;
    const tB = Date.parse(b.timestamp || '') || 0;
    if (tB !== tA) return tB - tA;
    return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
  });
}

export function removeConfirmedAuditEvents(
  pending: BlackBoxEvent[],
  confirmedIds: string[]
): BlackBoxEvent[] {
  if (!Array.isArray(pending) || pending.length === 0) return [];
  if (!Array.isArray(confirmedIds) || confirmedIds.length === 0) return pending;
  const confirmedSet = new Set(confirmedIds);
  return pending.filter((ev) => ev && ev.id && !confirmedSet.has(ev.id));
}

export interface RecoverableOutboxEntry {
  key: string;
  record: IndexedDbOutboxRecord;
}

export interface RecoverableOutboxResult {
  ownKey: string;
  entries: RecoverableOutboxEntry[];
  recoverableKeys: string[];
  otherActiveTabKeys: string[];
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

function getIdbGlobal(): IDBFactory | null {
  if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
    return globalThis.indexedDB;
  }
  if (typeof window !== 'undefined' && window.indexedDB) {
    return window.indexedDB;
  }
  return null;
}

function openOutboxDb(): Promise<IDBDatabase | null> {
  if (cachedOutboxDb) {
    return Promise.resolve(cachedOutboxDb);
  }
  if (openingOutboxDbPromise) {
    return openingOutboxDbPromise;
  }
  openingOutboxDbPromise = new Promise((resolve) => {
    const idb = getIdbGlobal();
    if (!idb) {
      openingOutboxDbPromise = null;
      resolve(null);
      return;
    }
    try {
      const request = idb.open(OUTBOX_DB_NAME, OUTBOX_DB_VERSION);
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
  registerOutboxTabPresence();
  await openOutboxDb();
}

function normalizeOutboxRecord(record: IndexedDbOutboxRecord, tabId?: string): {
  key: string;
  normalized: IndexedDbOutboxRecord;
} {
  const effectiveTabId = tabId || record.tabId || getOutboxTabId();
  const isOwnTab = effectiveTabId === getOutboxTabId();
  const gen = typeof record.generation === 'number' ? record.generation : currentOutboxGeneration;
  if (isOwnTab && gen > currentOutboxGeneration) {
    currentOutboxGeneration = gen;
  }
  const normalized: IndexedDbOutboxRecord = {
    ...record,
    tabId: effectiveTabId,
    savedAtMs: typeof record.savedAtMs === 'number' ? record.savedAtMs : Date.now(),
    generation: gen,
  };
  if (isOwnTab) {
    inMemoryHasPendingOutbox = true;
  }
  return {
    key: getOutboxRecordKey(effectiveTabId),
    normalized,
  };
}

/**
 * Synchronously starts an IndexedDB put on the warm handle (no await before transaction),
 * scoped strictly to this tab's own outbox key (`outbox_tab__<tabId>`).
 * Essential for flushing pending debounced edits on visibilitychange / pagehide / beforeunload.
 */
export function tryFlushQueuedStateSync(record: IndexedDbOutboxRecord, tabId?: string): boolean {
  const { key, normalized } = normalizeOutboxRecord(record, tabId);
  registerOutboxTabPresence(normalized.tabId);

  if (cachedOutboxDb) {
    try {
      const tx = cachedOutboxDb.transaction(OUTBOX_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE_NAME);
      store.put(normalized, key);
      tx.onerror = () => {
        console.warn('[Rinse Outbox] Sync flush to IndexedDB failed:', tx.error);
      };
      return true;
    } catch (err) {
      console.warn('[Rinse Outbox] Sync flush exception; retrying async:', err);
    }
  }
  void saveQueuedStateToIndexedDB(normalized, normalized.tabId);
  return false;
}

/**
 * Safely persists pending unsynced state edits strictly under this tab's own key
 * in the dedicated IndexedDB outbox so concurrent tabs never overwrite each other.
 */
export async function saveQueuedStateToIndexedDB(
  record: IndexedDbOutboxRecord,
  tabId?: string
): Promise<boolean> {
  const { key, normalized } = normalizeOutboxRecord(record, tabId);
  registerOutboxTabPresence(normalized.tabId);

  const db = await openOutboxDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OUTBOX_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE_NAME);
      store.put(normalized, key);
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

function isValidOutboxValue(val: unknown): val is IndexedDbOutboxRecord {
  return Boolean(
    val &&
      typeof val === 'object' &&
      (val as IndexedDbOutboxRecord).state &&
      typeof (val as IndexedDbOutboxRecord).savedAt === 'string'
  );
}

/**
 * Reads all recoverable outbox records for this tab:
 * - this tab's own key (`outbox_tab__<tabId>`)
 * - any legacy single-key record (`latest_pending_state`)
 * - any orphaned `outbox_tab__<otherId>` records left behind by closed tabs
 * Leaves records belonging to currently open sibling tabs completely untouched.
 */
export async function loadAllRecoverableOutboxRecords(opts?: {
  tabId?: string;
  activeTabIds?: string[];
}): Promise<RecoverableOutboxResult> {
  const selfTabId = opts?.tabId || getOutboxTabId();
  const ownKey = getOutboxRecordKey(selfTabId);
  const emptyResult: RecoverableOutboxResult = {
    ownKey,
    entries: [],
    recoverableKeys: [],
    otherActiveTabKeys: [],
  };

  const db = await openOutboxDb();
  if (!db) return emptyResult;

  const openTabs = await getCurrentlyOpenTabIds(selfTabId, opts?.activeTabIds);

  const rawEntries = await new Promise<Array<{ key: string; value: unknown }>>((resolve) => {
    try {
      const tx = db.transaction(OUTBOX_STORE_NAME, 'readonly');
      const store = tx.objectStore(OUTBOX_STORE_NAME);
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const keys = Array.isArray(keysReq.result) ? keysReq.result.map(String) : [];
        if (keys.length === 0) {
          resolve([]);
          return;
        }
        const results: Array<{ key: string; value: unknown }> = [];
        let remaining = keys.length;
        for (const k of keys) {
          const getReq = store.get(k);
          getReq.onsuccess = () => {
            results.push({ key: k, value: getReq.result });
            remaining -= 1;
            if (remaining === 0) resolve(results);
          };
          getReq.onerror = () => {
            remaining -= 1;
            if (remaining === 0) resolve(results);
          };
        }
      };
      keysReq.onerror = () => {
        resolve([]);
      };
    } catch {
      resolve([]);
    }
  });

  const entries: RecoverableOutboxEntry[] = [];
  const recoverableKeys: string[] = [];
  const otherActiveTabKeys: string[] = [];

  for (const { key, value } of rawEntries) {
    if (!isValidOutboxValue(value)) continue;
    if (key === ownKey) {
      entries.push({ key, record: value });
      recoverableKeys.push(key);
      if (selfTabId === getOutboxTabId()) {
        inMemoryHasPendingOutbox = true;
        if (typeof value.generation === 'number' && value.generation > currentOutboxGeneration) {
          currentOutboxGeneration = value.generation;
        }
      }
    } else if (key === LEGACY_OUTBOX_RECORD_KEY) {
      entries.push({ key, record: value });
      recoverableKeys.push(key);
      if (selfTabId === getOutboxTabId()) {
        inMemoryHasPendingOutbox = true;
      }
    } else if (key.startsWith(OUTBOX_TAB_KEY_PREFIX)) {
      const otherTabId = key.slice(OUTBOX_TAB_KEY_PREFIX.length);
      if (openTabs.has(otherTabId)) {
        otherActiveTabKeys.push(key);
      } else {
        entries.push({ key, record: value });
        recoverableKeys.push(key);
        if (selfTabId === getOutboxTabId()) {
          inMemoryHasPendingOutbox = true;
        }
      }
    }
  }

  // Sort oldest-first so merging replays earlier orphaned edits before newer ones
  entries.sort((a, b) => (a.record.savedAtMs || 0) - (b.record.savedAtMs || 0));

  return {
    ownKey,
    entries,
    recoverableKeys,
    otherActiveTabKeys,
  };
}

/**
 * Reads this tab's own pending outbox record (or falls back to a recoverable legacy/closed-tab entry).
 */
export async function loadQueuedStateFromIndexedDB(opts?: {
  tabId?: string;
  activeTabIds?: string[];
}): Promise<IndexedDbOutboxRecord | null> {
  const recovered = await loadAllRecoverableOutboxRecords(opts);
  if (recovered.entries.length === 0) {
    return null;
  }
  const own = recovered.entries.find((e) => e.key === recovered.ownKey);
  return own ? own.record : recovered.entries[recovered.entries.length - 1].record;
}

/**
 * Checks whether this tab has any unsynced record in its own outbox or recoverable closed-tab entries.
 */
export async function hasPendingOutboxInIndexedDB(opts?: {
  tabId?: string;
  activeTabIds?: string[];
}): Promise<boolean> {
  const selfTabId = opts?.tabId || getOutboxTabId();
  if (selfTabId === getOutboxTabId() && inMemoryHasPendingOutbox) return true;
  const recovered = await loadAllRecoverableOutboxRecords(opts);
  return recovered.entries.length > 0;
}

/**
 * Removes ONLY this tab's own pending outbox record (and any explicitly passed recovered closed-tab/legacy keys)
 * after its exact Firestore commit resolves on the server. Never clears sibling active tabs' records.
 * If a newer edit arrived (higher generation), leaves this tab's own record untouched.
 */
export async function clearQueuedStateFromIndexedDB(opts?: {
  expectedGeneration?: number;
  tabId?: string;
  recoveredKeysToClear?: string[];
}): Promise<boolean> {
  const selfTabId = opts?.tabId || getOutboxTabId();
  const isSelfTab = selfTabId === getOutboxTabId();
  const ownKey = getOutboxRecordKey(selfTabId);
  const expectedGen = opts?.expectedGeneration;

  if (isSelfTab && typeof expectedGen === 'number' && currentOutboxGeneration > expectedGen) {
    // A newer local edit was written while the previous server batch was in flight — do NOT clear it!
    return false;
  }

  const extraKeys = Array.from(
    new Set(
      (opts?.recoveredKeysToClear || []).filter(
        (k) => k && k !== ownKey && (k === LEGACY_OUTBOX_RECORD_KEY || k.startsWith(OUTBOX_TAB_KEY_PREFIX))
      )
    )
  );

  const db = await openOutboxDb();
  if (!db) return false;
  return new Promise((resolve) => {
    let ownKeptBecauseNewer = false;
    try {
      const tx = db.transaction(OUTBOX_STORE_NAME, 'readwrite');
      const store = tx.objectStore(OUTBOX_STORE_NAME);

      const handleOwnAndExtras = () => {
        for (const extraKey of extraKeys) {
          store.delete(extraKey);
        }
      };

      if (typeof expectedGen === 'number') {
        const readReq = store.get(ownKey);
        readReq.onsuccess = () => {
          const existing = readReq.result as IndexedDbOutboxRecord | undefined;
          const existingGen = typeof existing?.generation === 'number' ? existing.generation : 0;
          if (
            existing &&
            (existingGen > expectedGen || (isSelfTab && currentOutboxGeneration > expectedGen))
          ) {
            ownKeptBecauseNewer = true;
            handleOwnAndExtras();
            return;
          }
          if (existing) {
            store.delete(ownKey);
          }
          handleOwnAndExtras();
        };
        readReq.onerror = () => {
          ownKeptBecauseNewer = true;
        };
      } else {
        store.delete(ownKey);
        handleOwnAndExtras();
      }
      tx.oncomplete = () => {
        if (ownKeptBecauseNewer) {
          resolve(false);
          return;
        }
        if (isSelfTab && (typeof expectedGen !== 'number' || currentOutboxGeneration <= expectedGen)) {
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

function stableCanonicalJson(value: unknown): string {
  if (value === null || value === undefined || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableCanonicalJson(v)).join(',')}]`;
  }
  const rec = value as Record<string, unknown>;
  const keys = Object.keys(rec)
    .filter((k) => rec[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableCanonicalJson(rec[k])}`).join(',')}}`;
}

function getRecordTimestampMs(item: unknown): number {
  if (!item || typeof item !== 'object') return 0;
  const rec = item as Record<string, unknown>;
  const raw =
    (typeof rec.updatedAt === 'string' && rec.updatedAt) ||
    (typeof rec.waivedAt === 'string' && rec.waivedAt) ||
    (typeof rec.loggedDate === 'string' && rec.loggedDate) ||
    (typeof rec.registeredAt === 'string' && rec.registeredAt) ||
    (typeof rec.createdAt === 'string' && rec.createdAt) ||
    (typeof rec.date === 'string' && rec.date) ||
    '';
  if (!raw) return 0;
  const ms = new Date(raw).getTime();
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Reconstructs parsed baseline section payloads directly from baselineSectionHashes
 * (which already store canonical JSON of every non-blackbox chunk).
 * Enables deletion-safe 3-way merging without storing a duplicate baseline state copy.
 */
function parseBaselineSectionChunks(
  baselineSectionHashes: Record<string, string>,
  section: string
): Array<{ chunkIndex: number; payload: Record<string, unknown> }> {
  const chunks: Array<{ chunkIndex: number; payload: Record<string, unknown> }> = [];
  for (const [docId, rawJson] of Object.entries(baselineSectionHashes)) {
    const isMain = docId === section;
    const isOverflow = docId.startsWith(`${section}__`);
    if (!isMain && !isOverflow) continue;
    if (!rawJson) continue;
    try {
      const payload = JSON.parse(rawJson) as Record<string, unknown>;
      if (!payload || typeof payload !== 'object') continue;
      const chunkIndex = isMain ? 0 : Number.parseInt(docId.slice(section.length + 2), 10) || 0;
      chunks.push({ chunkIndex, payload });
    } catch {
      // ignore unparseable entry
    }
  }
  chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
  return chunks;
}

function getBaselineArray<T>(
  baselineSectionHashes: Record<string, string>,
  section: string,
  field: string,
  onlyFirstChunk = false
): T[] {
  const chunks = parseBaselineSectionChunks(baselineSectionHashes, section);
  if (chunks.length === 0) return [];
  if (onlyFirstChunk) {
    const val = chunks[0].payload[field];
    return Array.isArray(val) ? (val as T[]) : [];
  }
  return chunks.flatMap((c) => {
    const val = c.payload[field];
    return Array.isArray(val) ? (val as T[]) : [];
  });
}

function getBaselineObjectField<T>(
  baselineSectionHashes: Record<string, string>,
  section: string,
  field: string
): T | undefined {
  const chunks = parseBaselineSectionChunks(baselineSectionHashes, section);
  if (chunks.length === 0) return undefined;
  return chunks[0].payload[field] as T | undefined;
}

/**
 * Simple union merge used only when no baseline is available or for append-only audit logs.
 */
function mergeKeyedArrays<T>(
  remoteArr: T[],
  localArr: T[],
  getKey: (item: T) => string
): T[] {
  const byKey = new Map<string, { item: T; ts: number }>();

  for (const r of remoteArr) {
    const k = getKey(r);
    if (!k) continue;
    byKey.set(k, { item: r, ts: getRecordTimestampMs(r) });
  }

  for (const l of localArr) {
    const k = getKey(l);
    if (!k) continue;
    const existing = byKey.get(k);
    if (!existing) {
      byKey.set(k, { item: l, ts: getRecordTimestampMs(l) });
    } else {
      const localTs = getRecordTimestampMs(l);
      if (localTs >= existing.ts) {
        byKey.set(k, { item: l, ts: localTs });
      }
    }
  }

  return Array.from(byKey.values()).map((entry) => entry.item);
}

/**
 * True deletion-safe 3-way merge for arrays of keyed records (`id` or `code`).
 * - Keeps new records added on EITHER device (keys absent from baseline).
 * - Respects deletions made on EITHER device (keys present in baseline but removed on remote or local).
 * - For records modified on one side only, keeps the modified version.
 * - For records modified on both sides, picks the newer timestamp (preferring local on tie/missing timestamp).
 */
function mergeKeyedArrays3Way<T>(
  baselineArr: T[] | null,
  remoteArr: T[],
  localArr: T[],
  getKey: (item: T) => string
): T[] {
  if (!baselineArr) {
    return mergeKeyedArrays(remoteArr, localArr, getKey);
  }

  const baseMap = new Map<string, T>();
  for (const b of baselineArr) {
    const k = getKey(b);
    if (k) baseMap.set(k, b);
  }
  const remoteMap = new Map<string, T>();
  for (const r of remoteArr) {
    const k = getKey(r);
    if (k) remoteMap.set(k, r);
  }
  const localMap = new Map<string, T>();
  for (const l of localArr) {
    const k = getKey(l);
    if (k) localMap.set(k, l);
  }

  // Preserve remote order first, then append newly created local items
  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  for (const r of remoteArr) {
    const k = getKey(r);
    if (k && !seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  }
  for (const l of localArr) {
    const k = getKey(l);
    if (k && !seen.has(k)) {
      seen.add(k);
      orderedKeys.push(k);
    }
  }

  const result: T[] = [];
  for (const k of orderedKeys) {
    const hasBase = baseMap.has(k);
    const hasRemote = remoteMap.has(k);
    const hasLocal = localMap.has(k);

    if (hasRemote && hasLocal) {
      const rItem = remoteMap.get(k)!;
      const lItem = localMap.get(k)!;
      if (hasBase) {
        const bJson = stableCanonicalJson(baseMap.get(k));
        const rChanged = stableCanonicalJson(rItem) !== bJson;
        const lChanged = stableCanonicalJson(lItem) !== bJson;
        if (lChanged && !rChanged) {
          result.push(lItem);
          continue;
        }
        if (rChanged && !lChanged) {
          result.push(rItem);
          continue;
        }
        if (!rChanged && !lChanged) {
          result.push(rItem);
          continue;
        }
      }
      const rTs = getRecordTimestampMs(rItem);
      const lTs = getRecordTimestampMs(lItem);
      result.push(lTs >= rTs ? lItem : rItem);
    } else if (hasLocal && !hasRemote) {
      // If present in baseline, remote explicitly deleted it -> do NOT resurrect.
      // If absent from baseline, it was newly created locally -> KEEP.
      if (!hasBase) {
        result.push(localMap.get(k)!);
      }
    } else if (hasRemote && !hasLocal) {
      // If present in baseline, local explicitly deleted it -> do NOT resurrect.
      // If absent from baseline, it was newly created remotely -> KEEP.
      if (!hasBase) {
        result.push(remoteMap.get(k)!);
      }
    }
  }

  return result;
}

function mergeStringArrays3Way(
  baselineArr: string[] | null,
  remoteArr: string[],
  localArr: string[]
): string[] {
  if (!baselineArr) {
    return Array.from(new Set([...remoteArr, ...localArr]));
  }
  const baseSet = new Set(baselineArr);
  const remoteSet = new Set(remoteArr);
  const localSet = new Set(localArr);
  const out: string[] = [];
  const seen = new Set<string>();

  for (const val of remoteArr) {
    if (seen.has(val)) continue;
    // Deleted locally if in baseline and removed from local
    if (baseSet.has(val) && !localSet.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  for (const val of localArr) {
    if (seen.has(val)) continue;
    // Deleted remotely if in baseline and removed from remote
    if (baseSet.has(val) && !remoteSet.has(val)) continue;
    seen.add(val);
    out.push(val);
  }
  return out;
}

export type RenameRecordType =
  | 'customer'
  | 'corporateCustomer'
  | 'retailOrder'
  | 'corporateOrder'
  | 'retailInvoice'
  | 'corporateInvoice'
  | 'journalEntry'
  | 'corporateMovement'
  | 'corporateRewash'
  | 'task'
  | 'chemical'
  | 'stockMovement'
  | 'supplier'
  | 'employee'
  | 'payroll'
  | 'staffFine'
  | 'expense';

export interface IdRenameEntry {
  type: RenameRecordType;
  oldId: string;
  newId: string;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function replaceIdToken(text: string | undefined, renameMap: Map<string, string>): string | undefined {
  if (!text || renameMap.size === 0) return text;
  let out = text;
  // Sort longest-first so longer IDs match before shorter prefixes
  const entries = Array.from(renameMap.entries()).sort((a, b) => b[0].length - a[0].length);
  for (const [oldId, newId] of entries) {
    if (!oldId || oldId === newId) continue;
    const pattern = new RegExp(`(?<![A-Za-z0-9_\\-])${escapeRegExp(oldId)}(?![A-Za-z0-9_\\-])`, 'g');
    out = out.replace(pattern, newId);
  }
  return out;
}

function cloneItem<T>(item: T): T {
  if (item === null || typeof item !== 'object') return item;
  if (Array.isArray(item)) return item.map((el) => cloneItem(el)) as unknown as T;
  return { ...(item as Record<string, unknown>) } as T;
}

function allocateNextSequentialId(
  usedLower: Set<string>,
  existingId: string,
  fallbackPrefix: string,
  fallbackStart: number
): string {
  const clean = (existingId || '').trim();
  const match = /^(.*?)(\d+)$/.exec(clean);
  if (match) {
    const prefix = match[1];
    const digits = match[2];
    const pad = digits.length;
    let num = Number.parseInt(digits, 10) + 1;
    let guard = 0;
    while (guard < 50_000) {
      const candidate = `${prefix}${String(num).padStart(pad, '0')}`;
      if (!usedLower.has(candidate.toLowerCase())) {
        usedLower.add(candidate.toLowerCase());
        return candidate;
      }
      num += 1;
      guard += 1;
    }
  }
  // Handle IDs with middle numbers (e.g. FINE-101-482 or CRW-101-482) or custom strings
  let suffix = Math.max(2, fallbackStart);
  if (clean) {
    let guard = 0;
    while (guard < 50_000) {
      const candidate = `${clean}-${suffix}`;
      if (!usedLower.has(candidate.toLowerCase())) {
        usedLower.add(candidate.toLowerCase());
        return candidate;
      }
      suffix += 1;
      guard += 1;
    }
  }
  let num = Math.max(1, fallbackStart);
  while (num < 100_000) {
    const candidate = `${fallbackPrefix}${num}`;
    if (!usedLower.has(candidate.toLowerCase())) {
      usedLower.add(candidate.toLowerCase());
      return candidate;
    }
    num += 1;
  }
  const fallback = `${fallbackPrefix}${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  usedLower.add(fallback.toLowerCase());
  return fallback;
}

function allocateNextSmartIdAvoiding(
  usedLower: Set<string>,
  rule: IdFormatRule,
  minStart = 1,
  collidingId?: string
): { id: string; nextCounter: number } {
  let deviceCodeOverride: string | undefined;
  if (collidingId) {
    const parsed = parseSmartId(collidingId, rule);
    if (parsed.matches) {
      deviceCodeOverride = parsed.format === 'device' ? parsed.deviceCode : '';
    }
  }
  let num = Math.max(1, Math.floor(minStart), Math.floor(rule.nextNumber || 1));
  let guard = 0;
  while (guard < 50_000) {
    const candidate = formatSmartId(rule, num, undefined, deviceCodeOverride);
    if (!usedLower.has(candidate.toLowerCase())) {
      usedLower.add(candidate.toLowerCase());
      return { id: candidate, nextCounter: num + 1 };
    }
    num += 1;
    guard += 1;
  }
  const fallback = `${formatSmartId(rule, num, undefined, deviceCodeOverride)}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`;
  usedLower.add(fallback.toLowerCase());
  return { id: fallback, nextCounter: num + 1 };
}

function isLikelyDistinctNewRecord(
  type: RenameRecordType,
  remoteItem: unknown,
  localItem: unknown
): boolean {
  if (stableCanonicalJson(remoteItem) === stableCanonicalJson(localItem)) {
    return false;
  }
  const r = remoteItem as Record<string, unknown>;
  const l = localItem as Record<string, unknown>;
  const str = (obj: Record<string, unknown>, key: string) =>
    typeof obj[key] === 'string' ? (obj[key] as string).trim() : '';

  switch (type) {
    case 'retailOrder':
    case 'corporateOrder':
      return (
        str(r, 'customerId') !== str(l, 'customerId') ||
        str(r, 'customerName').toLowerCase() !== str(l, 'customerName').toLowerCase() ||
        (str(r, 'createdAt') !== str(l, 'createdAt') &&
          stableCanonicalJson(r.lines) !== stableCanonicalJson(l.lines))
      );
    case 'retailInvoice':
    case 'corporateInvoice':
      return (
        str(r, 'customerId') !== str(l, 'customerId') ||
        str(r, 'orderId') !== str(l, 'orderId') ||
        str(r, 'corporateId') !== str(l, 'corporateId') ||
        (str(r, 'issuedAt') !== str(l, 'issuedAt') && r.grandTotal !== l.grandTotal)
      );
    case 'customer':
    case 'corporateCustomer':
      return (
        str(r, 'name').toLowerCase() !== str(l, 'name').toLowerCase() ||
        str(r, 'phone') !== str(l, 'phone') ||
        str(r, 'registeredAt') !== str(l, 'registeredAt')
      );
    case 'journalEntry':
      return (
        str(r, 'category') !== str(l, 'category') ||
        str(r, 'reference') !== str(l, 'reference') ||
        str(r, 'createdBy') !== str(l, 'createdBy') ||
        (str(r, 'date') !== str(l, 'date') && str(r, 'description') !== str(l, 'description'))
      );
    case 'corporateMovement':
      return (
        str(r, 'corporateId') !== str(l, 'corporateId') ||
        str(r, 'orderId') !== str(l, 'orderId') ||
        str(r, 'event') !== str(l, 'event') ||
        str(r, 'productId') !== str(l, 'productId') ||
        str(r, 'date') !== str(l, 'date')
      );
    case 'corporateRewash':
      return (
        str(r, 'corporateId') !== str(l, 'corporateId') ||
        str(r, 'itemName').toLowerCase() !== str(l, 'itemName').toLowerCase() ||
        str(r, 'loggedDate') !== str(l, 'loggedDate')
      );
    case 'task':
      return (
        str(r, 'category') !== str(l, 'category') ||
        str(r, 'linkedRecordId') !== str(l, 'linkedRecordId') ||
        (str(r, 'title') !== str(l, 'title') && str(r, 'dueAt') !== str(l, 'dueAt'))
      );
    case 'chemical':
    case 'supplier':
    case 'employee':
      return str(r, 'name').toLowerCase() !== str(l, 'name').toLowerCase();
    case 'stockMovement':
      return (
        str(r, 'itemId') !== str(l, 'itemId') ||
        str(r, 'date') !== str(l, 'date') ||
        r.qty !== l.qty
      );
    case 'payroll':
    case 'staffFine':
      return (
        str(r, 'employeeId') !== str(l, 'employeeId') ||
        str(r, 'date') !== str(l, 'date')
      );
    case 'expense':
      return (
        str(r, 'category') !== str(l, 'category') ||
        str(r, 'date') !== str(l, 'date') ||
        r.amount !== l.amount
      );
  }
}

interface CollisionMergeResult<T> {
  items: T[];
  localNewItems: Set<T>;
  renames: IdRenameEntry[];
}

function mergeKeyedArrays3WayWithCollisions<T extends { id: string }>(params: {
  baselineArr: T[] | null;
  remoteArr: T[];
  localArr: T[];
  recordType: RenameRecordType | ((item: T) => RenameRecordType);
  usedLower: Set<string>;
  allocateNewId: (item: T, type: RenameRecordType) => string;
}): CollisionMergeResult<T> {
  const { baselineArr, remoteArr, localArr, recordType, usedLower, allocateNewId } = params;
  const resolveType = (item: T): RenameRecordType =>
    typeof recordType === 'function' ? recordType(item) : recordType;

  // Register all known IDs before allocating any replacement ID
  for (const r of remoteArr) {
    if (r.id) usedLower.add(r.id.toLowerCase());
  }
  for (const l of localArr) {
    if (l.id) usedLower.add(l.id.toLowerCase());
  }
  if (baselineArr) {
    for (const b of baselineArr) {
      if (b.id) usedLower.add(b.id.toLowerCase());
    }
  }

  const baseMap = new Map<string, T>();
  if (baselineArr) {
    for (const b of baselineArr) {
      if (b.id) baseMap.set(b.id, b);
    }
  }
  const remoteMap = new Map<string, T>();
  for (const r of remoteArr) {
    if (r.id) remoteMap.set(r.id, r);
  }
  const localMap = new Map<string, T>();
  for (const l of localArr) {
    if (l.id) localMap.set(l.id, l);
  }

  const orderedKeys: string[] = [];
  const seen = new Set<string>();
  for (const r of remoteArr) {
    if (r.id && !seen.has(r.id)) {
      seen.add(r.id);
      orderedKeys.push(r.id);
    }
  }
  for (const l of localArr) {
    if (l.id && !seen.has(l.id)) {
      seen.add(l.id);
      orderedKeys.push(l.id);
    }
  }

  const items: T[] = [];
  const localNewItems = new Set<T>();
  const renames: IdRenameEntry[] = [];

  for (const k of orderedKeys) {
    const hasBase = baselineArr ? baseMap.has(k) : false;
    const hasRemote = remoteMap.has(k);
    const hasLocal = localMap.has(k);

    if (hasRemote && hasLocal) {
      const rItem = remoteMap.get(k)!;
      const lItem = localMap.get(k)!;

      // Exact same record (e.g. retried upload) — never duplicate
      if (stableCanonicalJson(rItem) === stableCanonicalJson(lItem)) {
        items.push(rItem);
        continue;
      }

      if (baselineArr && hasBase) {
        // Both devices started from the same existing record -> standard 3-way edit merge
        const bJson = stableCanonicalJson(baseMap.get(k));
        const rChanged = stableCanonicalJson(rItem) !== bJson;
        const lChanged = stableCanonicalJson(lItem) !== bJson;
        if (lChanged && !rChanged) {
          items.push(lItem);
          continue;
        }
        if (rChanged && !lChanged) {
          items.push(rItem);
          continue;
        }
        const rTs = getRecordTimestampMs(rItem);
        const lTs = getRecordTimestampMs(lItem);
        items.push(lTs >= rTs ? lItem : rItem);
        continue;
      }

      // Neither device had this ID in the common baseline (or legacy merge without baseline
      // where the two records have clearly distinct creation fields):
      // Keep the REMOTE record ID completely untouched and renumber the LOCAL record!
      const type = resolveType(lItem);
      const isCollision = baselineArr
        ? !hasBase
        : isLikelyDistinctNewRecord(type, rItem, lItem);

      if (isCollision) {
        items.push(rItem);
        const newId = allocateNewId(lItem, type);
        const clonedLocal: T = { ...cloneItem(lItem), id: newId };
        items.push(clonedLocal);
        localNewItems.add(clonedLocal);
        renames.push({ type, oldId: k, newId });
        continue;
      }

      const rTs = getRecordTimestampMs(rItem);
      const lTs = getRecordTimestampMs(lItem);
      items.push(lTs >= rTs ? lItem : rItem);
    } else if (hasLocal && !hasRemote) {
      if (!baselineArr || !hasBase) {
        const clonedLocal = cloneItem(localMap.get(k)!);
        items.push(clonedLocal);
        localNewItems.add(clonedLocal);
      }
    } else if (hasRemote && !hasLocal) {
      if (!baselineArr || !hasBase) {
        items.push(remoteMap.get(k)!);
      }
    }
  }

  return { items, localNewItems, renames };
}

function buildRenameMap(renames: IdRenameEntry[], types?: RenameRecordType[]): Map<string, string> {
  const map = new Map<string, string>();
  const allow = types ? new Set<RenameRecordType>(types) : null;
  for (const r of renames) {
    if (allow && !allow.has(r.type)) continue;
    if (r.oldId && r.newId && r.oldId !== r.newId) {
      map.set(r.oldId, r.newId);
    }
  }
  return map;
}

function applyLinkedReferenceRenames(params: {
  state: ErpState;
  renames: IdRenameEntry[];
  localNewSets: {
    orders: Set<ErpState['orders'][number]>;
    invoices: Set<ErpState['invoices'][number]>;
    customers: Set<ErpState['customers'][number]>;
    corporateCustomers: Set<ErpState['corporateCustomers'][number]>;
    corporateMovements: Set<ErpState['corporateMovements'][number]>;
    corporateRewashRecords: Set<ErpState['corporateRewashRecords'][number]>;
    journalEntries: Set<ErpState['journalEntries'][number]>;
    tasks: Set<ErpState['tasks'][number]>;
    chemicals: Set<ErpState['chemicals'][number]>;
    stockMovements: Set<ErpState['stockMovements'][number]>;
    suppliers: Set<ErpState['suppliers'][number]>;
    employees: Set<ErpState['employees'][number]>;
    payrollRecords: Set<ErpState['payrollRecords'][number]>;
    staffFines: Set<ErpState['staffFines'][number]>;
    expenses: Set<ErpState['expenses'][number]>;
    notifications: Set<ErpState['notifications'][number]>;
    blackBox: Set<ErpState['blackBox'][number]>;
    customerCustomPrices: Set<ErpState['customerCustomPrices'][number]>;
  };
}): void {
  const { state, renames, localNewSets } = params;
  if (renames.length === 0) return;

  const customerMap = buildRenameMap(renames, ['customer', 'corporateCustomer']);
  const orderMap = buildRenameMap(renames, ['retailOrder', 'corporateOrder']);
  const invoiceMap = buildRenameMap(renames, ['retailInvoice', 'corporateInvoice']);
  const journalMap = buildRenameMap(renames, ['journalEntry']);
  const chemicalMap = buildRenameMap(renames, ['chemical']);
  const supplierMap = buildRenameMap(renames, ['supplier']);
  const employeeMap = buildRenameMap(renames, ['employee']);
  const allRefMap = buildRenameMap(renames);

  // Orders -> customerId, invoiceId, notes
  for (const ord of state.orders) {
    if (!localNewSets.orders.has(ord)) continue;
    if (customerMap.has(ord.customerId)) ord.customerId = customerMap.get(ord.customerId)!;
    if (ord.invoiceId && invoiceMap.has(ord.invoiceId)) ord.invoiceId = invoiceMap.get(ord.invoiceId)!;
    if (ord.notes) ord.notes = replaceIdToken(ord.notes, allRefMap) || ord.notes;
  }

  // Invoices -> orderId, customerId, corporateId
  for (const inv of state.invoices) {
    if (!localNewSets.invoices.has(inv)) continue;
    if (inv.orderId && orderMap.has(inv.orderId)) inv.orderId = orderMap.get(inv.orderId)!;
    if (customerMap.has(inv.customerId)) inv.customerId = customerMap.get(inv.customerId)!;
    if (inv.corporateId && customerMap.has(inv.corporateId)) {
      inv.corporateId = customerMap.get(inv.corporateId)!;
    }
  }

  // Corporate movements -> orderId, invoiceId, corporateId, reason
  for (const mov of state.corporateMovements) {
    if (!localNewSets.corporateMovements.has(mov)) continue;
    if (customerMap.has(mov.corporateId)) mov.corporateId = customerMap.get(mov.corporateId)!;
    if (mov.orderId && orderMap.has(mov.orderId)) mov.orderId = orderMap.get(mov.orderId)!;
    if (mov.invoiceId && invoiceMap.has(mov.invoiceId)) mov.invoiceId = invoiceMap.get(mov.invoiceId)!;
    if (mov.reason) mov.reason = replaceIdToken(mov.reason, allRefMap);
  }

  // Corporate rewash records -> corporateId, originalOrderRef, originalInvoiceRef, reason
  for (const rw of state.corporateRewashRecords || []) {
    if (!localNewSets.corporateRewashRecords.has(rw)) continue;
    if (customerMap.has(rw.corporateId)) rw.corporateId = customerMap.get(rw.corporateId)!;
    if (rw.originalOrderRef && orderMap.has(rw.originalOrderRef)) {
      rw.originalOrderRef = orderMap.get(rw.originalOrderRef)!;
    }
    if (rw.originalInvoiceRef && invoiceMap.has(rw.originalInvoiceRef)) {
      rw.originalInvoiceRef = invoiceMap.get(rw.originalInvoiceRef)!;
    }
    if (rw.reason) rw.reason = replaceIdToken(rw.reason, allRefMap) || rw.reason;
  }

  // Customer custom prices -> customerId
  for (const cp of state.customerCustomPrices) {
    if (!localNewSets.customerCustomPrices.has(cp)) continue;
    if (customerMap.has(cp.customerId)) cp.customerId = customerMap.get(cp.customerId)!;
  }

  // Journal entries (including payments/collections/expenses/advances) -> reference, description, reversal links
  for (const je of state.journalEntries) {
    if (!localNewSets.journalEntries.has(je)) continue;
    if (allRefMap.has(je.reference)) {
      je.reference = allRefMap.get(je.reference)!;
    } else if (je.reference) {
      je.reference = replaceIdToken(je.reference, allRefMap) || je.reference;
    }
    if (je.description) {
      je.description = replaceIdToken(je.description, allRefMap) || je.description;
    }
    if (je.reversedByEntryId && journalMap.has(je.reversedByEntryId)) {
      je.reversedByEntryId = journalMap.get(je.reversedByEntryId)!;
    }
    if (je.reversesEntryId && journalMap.has(je.reversesEntryId)) {
      je.reversesEntryId = journalMap.get(je.reversesEntryId)!;
    }
  }

  // Chemicals -> supplierId
  for (const chem of state.chemicals) {
    if (!localNewSets.chemicals.has(chem)) continue;
    if (supplierMap.has(chem.supplierId)) chem.supplierId = supplierMap.get(chem.supplierId)!;
  }

  // Stock movements -> itemId, reference, reason
  for (const sm of state.stockMovements) {
    if (!localNewSets.stockMovements.has(sm)) continue;
    if (chemicalMap.has(sm.itemId)) sm.itemId = chemicalMap.get(sm.itemId)!;
    if (sm.reference && allRefMap.has(sm.reference)) sm.reference = allRefMap.get(sm.reference)!;
    if (sm.reason) sm.reason = replaceIdToken(sm.reason, allRefMap) || sm.reason;
  }

  // Payroll records -> employeeId, note
  for (const pr of state.payrollRecords) {
    if (!localNewSets.payrollRecords.has(pr)) continue;
    if (employeeMap.has(pr.employeeId)) pr.employeeId = employeeMap.get(pr.employeeId)!;
    if (pr.note) pr.note = replaceIdToken(pr.note, allRefMap) || pr.note;
  }

  // Staff fines -> employeeId, reason
  for (const fine of state.staffFines || []) {
    if (!localNewSets.staffFines.has(fine)) continue;
    if (employeeMap.has(fine.employeeId)) fine.employeeId = employeeMap.get(fine.employeeId)!;
    if (fine.reason) fine.reason = replaceIdToken(fine.reason, allRefMap) || fine.reason;
  }

  // Expenses -> reference, description
  for (const exp of state.expenses) {
    if (!localNewSets.expenses.has(exp)) continue;
    if (exp.reference && allRefMap.has(exp.reference)) exp.reference = allRefMap.get(exp.reference)!;
    if (exp.description) exp.description = replaceIdToken(exp.description, allRefMap) || exp.description;
  }

  // Tasks -> linkedRecordId, title, description
  for (const t of state.tasks) {
    if (!localNewSets.tasks.has(t)) continue;
    if (t.linkedRecordId && allRefMap.has(t.linkedRecordId)) {
      t.linkedRecordId = allRefMap.get(t.linkedRecordId)!;
    }
    if (t.title) t.title = replaceIdToken(t.title, allRefMap) || t.title;
    if (t.description) t.description = replaceIdToken(t.description, allRefMap) || t.description;
  }

  // Notifications -> linkedRecordId, title, message
  for (const n of state.notifications) {
    if (!localNewSets.notifications.has(n)) continue;
    if (n.linkedRecordId && allRefMap.has(n.linkedRecordId)) {
      n.linkedRecordId = allRefMap.get(n.linkedRecordId)!;
    }
    if (n.title) n.title = replaceIdToken(n.title, allRefMap) || n.title;
    if (n.message) n.message = replaceIdToken(n.message, allRefMap) || n.message;
  }

  // BlackBox audit log (only newly added local events) -> recordId, summary, afterValue.id
  for (const bb of state.blackBox) {
    if (!localNewSets.blackBox.has(bb)) continue;
    if (bb.recordId && allRefMap.has(bb.recordId)) {
      const oldId = bb.recordId;
      const newId = allRefMap.get(oldId)!;
      bb.recordId = newId;
      if (bb.afterValue && typeof bb.afterValue === 'object' && !Array.isArray(bb.afterValue)) {
        const after = bb.afterValue as Record<string, unknown>;
        if (after.id === oldId) {
          bb.afterValue = { ...after, id: newId };
        }
      }
    }
    if (bb.summary) bb.summary = replaceIdToken(bb.summary, allRefMap) || bb.summary;
  }
}

/**
 * Remaps newly created local record IDs (e.g., after reserving sequential IDs via a Firestore
 * transaction) and updates EVERY linked reference on local-only new records before saving.
 * Never alters existing/baseline records.
 */
export function remapNewLocalRecordIds(params: {
  state: ErpState;
  baselineSectionHashes: Record<string, string>;
  renames: IdRenameEntry[];
  updatedIdFormats?: Partial<Record<IdFormatKey, IdFormatRule>>;
}): ErpState {
  const { state, baselineSectionHashes, renames, updatedIdFormats } = params;
  if (renames.length === 0 && !updatedIdFormats) return state;

  const next = cloneItem(state);
  if (updatedIdFormats) {
    next.idFormats = {
      ...DEFAULT_ID_FORMATS,
      ...(next.idFormats || {}),
      ...updatedIdFormats,
    };
  }
  if (renames.length === 0) return next;

  const baseOrderIds = new Set(
    getBaselineArray<ErpState['orders'][number]>(baselineSectionHashes, 'orders', 'items').map((o) => o.id)
  );
  const baseInvoiceIds = new Set(
    getBaselineArray<ErpState['invoices'][number]>(baselineSectionHashes, 'invoices', 'items').map((i) => i.id)
  );
  const baseCustomerIds = new Set(
    getBaselineArray<ErpState['customers'][number]>(baselineSectionHashes, 'customers', 'items').map((c) => c.id)
  );
  const baseCorpIds = new Set(
    getBaselineArray<ErpState['corporateCustomers'][number]>(baselineSectionHashes, 'corporate', 'corporateCustomers', true).map((c) => c.id)
  );
  const baseCorpMovIds = new Set(
    getBaselineArray<ErpState['corporateMovements'][number]>(baselineSectionHashes, 'corporate', 'corporateMovements').map((m) => m.id)
  );
  const baseRewashIds = new Set(
    getBaselineArray<ErpState['corporateRewashRecords'][number]>(baselineSectionHashes, 'corporate', 'corporateRewashRecords', true).map((r) => r.id)
  );
  const baseJeIds = new Set(
    getBaselineArray<ErpState['journalEntries'][number]>(baselineSectionHashes, 'accounting', 'journalEntries').map((j) => j.id)
  );
  const baseTaskIds = new Set(
    getBaselineArray<ErpState['tasks'][number]>(baselineSectionHashes, 'tasks', 'tasks', true).map((t) => t.id)
  );
  const baseNotifIds = new Set(
    getBaselineArray<ErpState['notifications'][number]>(baselineSectionHashes, 'tasks', 'notifications').map((n) => n.id)
  );
  const baseCpIds = new Set(
    getBaselineArray<ErpState['customerCustomPrices'][number]>(baselineSectionHashes, 'catalogue', 'customerCustomPrices', true).map((c) => c.id)
  );

  const localNewSets = {
    orders: new Set(next.orders.filter((o) => !baseOrderIds.has(o.id))),
    invoices: new Set(next.invoices.filter((i) => !baseInvoiceIds.has(i.id))),
    customers: new Set(next.customers.filter((c) => !baseCustomerIds.has(c.id))),
    corporateCustomers: new Set(next.corporateCustomers.filter((c) => !baseCorpIds.has(c.id))),
    corporateMovements: new Set(next.corporateMovements.filter((m) => !baseCorpMovIds.has(m.id))),
    corporateRewashRecords: new Set((next.corporateRewashRecords || []).filter((r) => !baseRewashIds.has(r.id))),
    journalEntries: new Set(next.journalEntries.filter((j) => !baseJeIds.has(j.id))),
    tasks: new Set(next.tasks.filter((t) => !baseTaskIds.has(t.id))),
    chemicals: new Set<ErpState['chemicals'][number]>(),
    stockMovements: new Set<ErpState['stockMovements'][number]>(),
    suppliers: new Set<ErpState['suppliers'][number]>(),
    employees: new Set<ErpState['employees'][number]>(),
    payrollRecords: new Set<ErpState['payrollRecords'][number]>(),
    staffFines: new Set<ErpState['staffFines'][number]>(),
    expenses: new Set<ErpState['expenses'][number]>(),
    notifications: new Set(next.notifications.filter((n) => !baseNotifIds.has(n.id))),
    blackBox: new Set(next.blackBox.filter((b) => renames.some((r) => r.oldId === b.recordId || (b.summary || '').includes(r.oldId)))),
    customerCustomPrices: new Set(next.customerCustomPrices.filter((c) => !baseCpIds.has(c.id))),
  };

  const orderMap = buildRenameMap(renames, ['retailOrder', 'corporateOrder']);
  const invoiceMap = buildRenameMap(renames, ['retailInvoice', 'corporateInvoice']);
  const customerMap = buildRenameMap(renames, ['customer', 'corporateCustomer']);

  for (const ord of localNewSets.orders) {
    if (orderMap.has(ord.id)) ord.id = orderMap.get(ord.id)!;
  }
  for (const inv of localNewSets.invoices) {
    if (invoiceMap.has(inv.id)) inv.id = invoiceMap.get(inv.id)!;
  }
  for (const c of localNewSets.customers) {
    if (customerMap.has(c.id)) c.id = customerMap.get(c.id)!;
  }
  for (const c of localNewSets.corporateCustomers) {
    if (customerMap.has(c.id)) c.id = customerMap.get(c.id)!;
  }

  applyLinkedReferenceRenames({ state: next, renames, localNewSets });
  return migrateErpState(next);
}

/**
 * Safe deletion-aware & collision-safe 3-way merge when reconciling concurrent edits
 * or reconnecting with pending local browser edits.
 * - Preserves remote updates in untouched sections.
 * - Never resurrects deletions from either side.
 * - If two devices independently created different new records with the same ID
 *   (orders, invoices, customers, corporate orders/invoices, journal entries, tasks, etc.),
 *   keeps the existing remote record ID untouched, renumbers the colliding local record to
 *   the next unused number, and updates every linked reference on the new local records.
 */
export function mergeRemoteWithOfflineLocal(params: {
  remoteState: ErpState;
  remoteSectionHashes: Record<string, string>;
  localState: ErpState;
  baselineSectionHashes: Record<string, string>;
  pendingOps: PendingSyncOperation[];
  baselineState?: ErpState;
}): {
  mergedState: ErpState;
  hadRemoteChanges: boolean;
  conflictedSections: string[];
  idRenames: IdRenameEntry[];
} {
  const {
    remoteState,
    remoteSectionHashes,
    localState,
    baselineSectionHashes,
    pendingOps,
    baselineState,
  } = params;
  const localHashes = computeSectionHashes(localState);
  const localDirtySections = new Set<string>();
  const hasBaseline = Object.keys(baselineSectionHashes).length > 0 || Boolean(baselineState);
  const effectiveBaselineHashes =
    Object.keys(baselineSectionHashes).length > 0
      ? baselineSectionHashes
      : baselineState
        ? computeSectionHashes(baselineState)
        : {};

  for (const op of pendingOps) {
    for (const docId of op.targetDocIds) {
      const sec = docId.split('__')[0];
      if (sec && sec !== 'meta' && sec !== 'blackbox') {
        localDirtySections.add(sec);
      }
    }
  }

  if (hasBaseline) {
    const allLocalAndBaseKeys = new Set([
      ...Object.keys(effectiveBaselineHashes),
      ...Object.keys(localHashes),
    ]);
    for (const docId of allLocalAndBaseKeys) {
      if (docId.startsWith('blackbox') || docId === 'meta') continue;
      if (effectiveBaselineHashes[docId] !== localHashes[docId]) {
        localDirtySections.add(docId.split('__')[0]);
      }
    }
  } else {
    // No baseline available: compare local against remote directly so no local additions are lost
    const allKeys = new Set([...Object.keys(remoteSectionHashes), ...Object.keys(localHashes)]);
    for (const docId of allKeys) {
      if (docId.startsWith('blackbox') || docId === 'meta') continue;
      if (remoteSectionHashes[docId] !== localHashes[docId]) {
        localDirtySections.add(docId.split('__')[0]);
      }
    }
  }

  if (localDirtySections.size === 0) {
    const mergedAudit = dedupePendingAuditEvents(remoteState.blackBox, localState.blackBox);
    return {
      mergedState:
        mergedAudit.length === remoteState.blackBox.length
          ? remoteState
          : { ...remoteState, blackBox: mergedAudit },
      hadRemoteChanges: true,
      conflictedSections: [],
      idRenames: [],
    };
  }

  const remoteChangedSections = new Set<string>();
  if (hasBaseline) {
    const allRemoteAndBaseKeys = new Set([
      ...Object.keys(effectiveBaselineHashes),
      ...Object.keys(remoteSectionHashes),
    ]);
    for (const docId of allRemoteAndBaseKeys) {
      if (docId.startsWith('blackbox') || docId === 'meta') continue;
      if (effectiveBaselineHashes[docId] !== remoteSectionHashes[docId]) {
        remoteChangedSections.add(docId.split('__')[0]);
      }
    }
  } else {
    for (const docId of Object.keys(remoteSectionHashes)) {
      if (!docId.startsWith('blackbox') && docId !== 'meta') {
        remoteChangedSections.add(docId.split('__')[0]);
      }
    }
  }

  const hasSectionBaseline = (sec: string): boolean => {
    if (baselineState) return true;
    return Object.keys(effectiveBaselineHashes).some(
      (k) => k === sec || k.startsWith(`${sec}__`)
    );
  };

  const baseList = <T>(sec: string, field: string, onlyFirstChunk = false): T[] | null => {
    if (baselineState) {
      const val = (baselineState as unknown as Record<string, unknown>)[field];
      return Array.isArray(val) ? (val as T[]) : [];
    }
    if (!hasSectionBaseline(sec)) return null;
    return getBaselineArray<T>(effectiveBaselineHashes, sec, field, onlyFirstChunk);
  };

  const baseObj = <T>(sec: string, field: string): T | undefined => {
    if (baselineState) {
      return (baselineState as unknown as Record<string, unknown>)[field] as T | undefined;
    }
    if (!hasSectionBaseline(sec)) return undefined;
    return getBaselineObjectField<T>(effectiveBaselineHashes, sec, field);
  };

  const conflictedSections: string[] = [];
  const merged: ErpState = { ...remoteState };
  const allRenames: IdRenameEntry[] = [];

  // Shared used-ID registries seeded across remote + local + baseline so newly allocated IDs never collide
  const usedCustomerIds = new Set<string>();
  const usedOrderIds = new Set<string>();
  const usedInvoiceIds = new Set<string>();
  const usedJournalIds = new Set<string>();
  const usedCorpMovIds = new Set<string>();
  const usedRewashIds = new Set<string>();
  const usedTaskIds = new Set<string>();
  const usedChemicalIds = new Set<string>();
  const usedStockMovIds = new Set<string>();
  const usedSupplierIds = new Set<string>();
  const usedEmployeeIds = new Set<string>();
  const usedPayrollIds = new Set<string>();
  const usedFineIds = new Set<string>();
  const usedExpenseIds = new Set<string>();

  const seedSet = (target: Set<string>, values: Array<string | undefined>) => {
    for (const v of values) {
      if (v) target.add(v.toLowerCase());
    }
  };
  seedSet(usedCustomerIds, [
    ...remoteState.customers.map((c) => c.id),
    ...localState.customers.map((c) => c.id),
    ...remoteState.corporateCustomers.map((c) => c.id),
    ...localState.corporateCustomers.map((c) => c.id),
  ]);
  seedSet(usedOrderIds, [
    ...remoteState.orders.map((o) => o.id),
    ...localState.orders.map((o) => o.id),
    ...remoteState.corporateMovements.map((m) => m.orderId),
    ...localState.corporateMovements.map((m) => m.orderId),
  ]);
  seedSet(usedInvoiceIds, [
    ...remoteState.invoices.map((i) => i.id),
    ...localState.invoices.map((i) => i.id),
  ]);

  // Merged idFormats rules to allocate smart IDs and keep counters monotonic
  const nextIdFormats: Record<IdFormatKey, IdFormatRule> = {
    ...DEFAULT_ID_FORMATS,
    ...(remoteState.idFormats || {}),
  };
  for (const key of Object.keys(localState.idFormats || {}) as IdFormatKey[]) {
    const rRule = remoteState.idFormats?.[key] || DEFAULT_ID_FORMATS[key];
    const lRule = localState.idFormats?.[key];
    if (lRule) {
      nextIdFormats[key] = {
        ...rRule,
        nextNumber: Math.max(rRule.nextNumber || 1, lRule.nextNumber || 1),
      };
    }
  }

  const allocateSmart = (key: IdFormatKey, usedSet: Set<string>, collidingId?: string): string => {
    const rule = nextIdFormats[key] || DEFAULT_ID_FORMATS[key];
    const { id, nextCounter } = allocateNextSmartIdAvoiding(usedSet, rule, 1, collidingId);
    nextIdFormats[key] = { ...rule, nextNumber: Math.max(rule.nextNumber || 1, nextCounter) };
    return id;
  };

  const localNewSets = {
    orders: new Set<ErpState['orders'][number]>(),
    invoices: new Set<ErpState['invoices'][number]>(),
    customers: new Set<ErpState['customers'][number]>(),
    corporateCustomers: new Set<ErpState['corporateCustomers'][number]>(),
    corporateMovements: new Set<ErpState['corporateMovements'][number]>(),
    corporateRewashRecords: new Set<ErpState['corporateRewashRecords'][number]>(),
    journalEntries: new Set<ErpState['journalEntries'][number]>(),
    tasks: new Set<ErpState['tasks'][number]>(),
    chemicals: new Set<ErpState['chemicals'][number]>(),
    stockMovements: new Set<ErpState['stockMovements'][number]>(),
    suppliers: new Set<ErpState['suppliers'][number]>(),
    employees: new Set<ErpState['employees'][number]>(),
    payrollRecords: new Set<ErpState['payrollRecords'][number]>(),
    staffFines: new Set<ErpState['staffFines'][number]>(),
    expenses: new Set<ErpState['expenses'][number]>(),
    notifications: new Set<ErpState['notifications'][number]>(),
    blackBox: new Set<ErpState['blackBox'][number]>(),
    customerCustomPrices: new Set<ErpState['customerCustomPrices'][number]>(),
  };

  const resolveSection = (sec: string): 'remote' | 'local' | 'both' => {
    const localChanged = localDirtySections.has(sec);
    const remoteChanged = remoteChangedSections.has(sec);
    if (localChanged && remoteChanged) {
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
    merged.idFormats = nextIdFormats;
    merged.openingBalance = localState.openingBalance;
  } else if (settingsMode === 'both') {
    const baseSettings = baseObj<ErpState['settings']>('settings', 'settings');
    const mergedSettings: ErpState['settings'] = { ...remoteState.settings };
    if (baseSettings) {
      const allKeys = new Set([
        ...Object.keys(remoteState.settings || {}),
        ...Object.keys(localState.settings || {}),
      ]) as Set<keyof ErpState['settings']>;
      for (const k of allKeys) {
        if (k === 'expenseCategories' || k === 'staffRoles' || k === 'quantityDiscountRules') continue;
        const bJson = stableCanonicalJson(baseSettings[k]);
        const rVal = remoteState.settings[k];
        const lVal = localState.settings[k];
        const lChanged = stableCanonicalJson(lVal) !== bJson;
        const rChanged = stableCanonicalJson(rVal) !== bJson;
        if (lChanged && !rChanged) {
          (mergedSettings as unknown as Record<string, unknown>)[k] = lVal;
        } else if (lChanged && rChanged) {
          (mergedSettings as unknown as Record<string, unknown>)[k] = lVal;
        }
      }
    } else {
      Object.assign(mergedSettings, localState.settings);
    }
    mergedSettings.expenseCategories = mergeStringArrays3Way(
      baseSettings ? baseSettings.expenseCategories || [] : null,
      remoteState.settings.expenseCategories || [],
      localState.settings.expenseCategories || []
    );
    mergedSettings.staffRoles = mergeStringArrays3Way(
      baseSettings ? baseSettings.staffRoles || [] : null,
      remoteState.settings.staffRoles || [],
      localState.settings.staffRoles || []
    );
    mergedSettings.quantityDiscountRules = mergeKeyedArrays3Way(
      baseSettings ? baseSettings.quantityDiscountRules || [] : null,
      remoteState.settings.quantityDiscountRules || [],
      localState.settings.quantityDiscountRules || [],
      (r) => r.id
    );
    merged.settings = mergedSettings;
    merged.idFormats = nextIdFormats;

    const baseOb = baseObj<ErpState['openingBalance']>('settings', 'openingBalance');
    if (baseOb && stableCanonicalJson(localState.openingBalance) !== stableCanonicalJson(baseOb)) {
      merged.openingBalance = localState.openingBalance;
    }
  } else {
    merged.idFormats = nextIdFormats;
  }

  // security
  const secMode = resolveSection('security');
  if (secMode === 'local') {
    merged.users = localState.users;
    merged.rolePermissions = localState.rolePermissions;
  } else if (secMode === 'both') {
    merged.users = mergeKeyedArrays3Way(
      baseList('security', 'users', true),
      remoteState.users,
      localState.users,
      (u) => u.id
    );
    const basePerms = baseObj<ErpState['rolePermissions']>('security', 'rolePermissions');
    if (
      !basePerms ||
      stableCanonicalJson(localState.rolePermissions) !== stableCanonicalJson(basePerms)
    ) {
      merged.rolePermissions = localState.rolePermissions;
    }
  }

  // catalogue
  const catMode = resolveSection('catalogue');
  if (catMode === 'local') {
    merged.categories = localState.categories;
    merged.products = localState.products;
    merged.services = localState.services;
    merged.prices = localState.prices;
    const baseCp = new Set(
      (baseList<ErpState['customerCustomPrices'][number]>('catalogue', 'customerCustomPrices', true) || []).map(
        (cp) => `${cp.customerId}::${cp.productId}::${cp.serviceId}`
      )
    );
    merged.customerCustomPrices = localState.customerCustomPrices.map((cp) => {
      const cloned = cloneItem(cp);
      if (!baseCp.has(`${cp.customerId}::${cp.productId}::${cp.serviceId}`)) {
        localNewSets.customerCustomPrices.add(cloned);
      }
      return cloned;
    });
    merged.deliveryOptions = localState.deliveryOptions;
  } else if (catMode === 'both') {
    merged.categories = mergeKeyedArrays3Way(
      baseList('catalogue', 'categories', true),
      remoteState.categories,
      localState.categories,
      (c) => c.id
    );
    merged.products = mergeKeyedArrays3Way(
      baseList('catalogue', 'products', true),
      remoteState.products,
      localState.products,
      (p) => p.id
    );
    merged.services = mergeKeyedArrays3Way(
      baseList('catalogue', 'services', true),
      remoteState.services,
      localState.services,
      (s) => s.id
    );
    merged.prices = mergeKeyedArrays3Way(
      baseList('catalogue', 'prices', true),
      remoteState.prices,
      localState.prices,
      (p) => `${p.productId}::${p.serviceId}`
    );
    const remoteCpKeys = new Set(
      remoteState.customerCustomPrices.map((p) => `${p.customerId}::${p.productId}::${p.serviceId}`)
    );
    const baseCpList = baseList<ErpState['customerCustomPrices'][number]>('catalogue', 'customerCustomPrices', true);
    const baseCpKeys = new Set(
      (baseCpList || []).map((p) => `${p.customerId}::${p.productId}::${p.serviceId}`)
    );
    merged.customerCustomPrices = mergeKeyedArrays3Way(
      baseCpList,
      remoteState.customerCustomPrices,
      localState.customerCustomPrices,
      (p) => `${p.customerId}::${p.productId}::${p.serviceId}`
    ).map((cp) => {
      const k = `${cp.customerId}::${cp.productId}::${cp.serviceId}`;
      if (!remoteCpKeys.has(k) && !baseCpKeys.has(k)) {
        const cloned = cloneItem(cp);
        localNewSets.customerCustomPrices.add(cloned);
        return cloned;
      }
      return cp;
    });
    merged.deliveryOptions = mergeKeyedArrays3Way(
      baseList('catalogue', 'deliveryOptions', true),
      remoteState.deliveryOptions,
      localState.deliveryOptions,
      (d) => d.id
    );
  }

  // customers
  const custMode = resolveSection('customers');
  if (custMode === 'local') {
    const baseIds = new Set((baseList<ErpState['customers'][number]>('customers', 'items') || []).map((c) => c.id));
    merged.customers = localState.customers.map((c) => {
      const cloned = cloneItem(c);
      if (!baseIds.has(c.id)) localNewSets.customers.add(cloned);
      return cloned;
    });
  } else if (custMode === 'both') {
    const res = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['customers'][number]>('customers', 'items'),
      remoteArr: remoteState.customers,
      localArr: localState.customers,
      recordType: 'customer',
      usedLower: usedCustomerIds,
      allocateNewId: (item) => allocateSmart('customer', usedCustomerIds, item.id),
    });
    merged.customers = res.items;
    localNewSets.customers = res.localNewItems;
    allRenames.push(...res.renames);
  }

  // corporate
  const corpMode = resolveSection('corporate');
  if (corpMode === 'local') {
    const baseCorpIds = new Set(
      (baseList<ErpState['corporateCustomers'][number]>('corporate', 'corporateCustomers', true) || []).map((c) => c.id)
    );
    const baseMovIds = new Set(
      (baseList<ErpState['corporateMovements'][number]>('corporate', 'corporateMovements') || []).map((m) => m.id)
    );
    const baseRwIds = new Set(
      (baseList<ErpState['corporateRewashRecords'][number]>('corporate', 'corporateRewashRecords', true) || []).map((r) => r.id)
    );
    merged.corporateCustomers = localState.corporateCustomers.map((c) => {
      const cloned = cloneItem(c);
      if (!baseCorpIds.has(c.id)) localNewSets.corporateCustomers.add(cloned);
      return cloned;
    });
    merged.corporateMovements = localState.corporateMovements.map((m) => {
      const cloned = cloneItem(m);
      if (!baseMovIds.has(m.id)) localNewSets.corporateMovements.add(cloned);
      return cloned;
    });
    merged.corporateRewashRecords = (localState.corporateRewashRecords || []).map((r) => {
      const cloned = cloneItem(r);
      if (!baseRwIds.has(r.id)) localNewSets.corporateRewashRecords.add(cloned);
      return cloned;
    });
  } else if (corpMode === 'both') {
    const corpRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['corporateCustomers'][number]>('corporate', 'corporateCustomers', true),
      remoteArr: remoteState.corporateCustomers,
      localArr: localState.corporateCustomers,
      recordType: 'corporateCustomer',
      usedLower: usedCustomerIds,
      allocateNewId: (item) => allocateSmart('customer', usedCustomerIds, item.id),
    });
    merged.corporateCustomers = corpRes.items;
    localNewSets.corporateCustomers = corpRes.localNewItems;
    allRenames.push(...corpRes.renames);

    const movRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['corporateMovements'][number]>('corporate', 'corporateMovements'),
      remoteArr: remoteState.corporateMovements,
      localArr: localState.corporateMovements,
      recordType: 'corporateMovement',
      usedLower: usedCorpMovIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedCorpMovIds, item.id, 'CMOV-', 101 + remoteState.corporateMovements.length),
    });
    merged.corporateMovements = movRes.items;
    localNewSets.corporateMovements = movRes.localNewItems;
    allRenames.push(...movRes.renames);

    // Also guard corporate batch orderId collisions when two devices created different corporate batches offline
    const baseMovs = baseList<ErpState['corporateMovements'][number]>('corporate', 'corporateMovements') || [];
    const baseCorpOrderIds = new Set(baseMovs.map((m) => m.orderId).filter(Boolean) as string[]);
    const remoteCorpOrderIds = new Set(
      remoteState.corporateMovements.map((m) => m.orderId).filter(Boolean) as string[]
    );
    const localRenamedCorpOrders = new Map<string, string>();
    for (const mov of localNewSets.corporateMovements) {
      if (
        mov.orderId &&
        remoteCorpOrderIds.has(mov.orderId) &&
        !baseCorpOrderIds.has(mov.orderId)
      ) {
        const oldOrderId = mov.orderId;
        let newOrderId = localRenamedCorpOrders.get(oldOrderId);
        if (!newOrderId) {
          newOrderId = allocateSmart('corporateOrder', usedOrderIds, oldOrderId);
          localRenamedCorpOrders.set(oldOrderId, newOrderId);
          allRenames.push({ type: 'corporateOrder', oldId: oldOrderId, newId: newOrderId });
        }
        mov.orderId = newOrderId;
      }
    }

    const rwRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['corporateRewashRecords'][number]>('corporate', 'corporateRewashRecords', true),
      remoteArr: remoteState.corporateRewashRecords || [],
      localArr: localState.corporateRewashRecords || [],
      recordType: 'corporateRewash',
      usedLower: usedRewashIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(
          usedRewashIds,
          item.id,
          'CRW-',
          101 + (remoteState.corporateRewashRecords?.length || 0)
        ),
    });
    merged.corporateRewashRecords = rwRes.items;
    localNewSets.corporateRewashRecords = rwRes.localNewItems;
    allRenames.push(...rwRes.renames);
  }

  // orders
  const ordMode = resolveSection('orders');
  if (ordMode === 'local') {
    const baseIds = new Set((baseList<ErpState['orders'][number]>('orders', 'items') || []).map((o) => o.id));
    merged.orders = localState.orders.map((o) => {
      const cloned = cloneItem(o);
      if (!baseIds.has(o.id)) localNewSets.orders.add(cloned);
      return cloned;
    });
  } else if (ordMode === 'both') {
    const ordRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['orders'][number]>('orders', 'items'),
      remoteArr: remoteState.orders,
      localArr: localState.orders,
      recordType: (o) => {
        const corpPrefix = (nextIdFormats.corporateOrder?.prefix || 'CORD').toUpperCase();
        return o.id.toUpperCase().startsWith(`${corpPrefix}${nextIdFormats.corporateOrder?.separator || '-'}`)
          ? 'corporateOrder'
          : 'retailOrder';
      },
      usedLower: usedOrderIds,
      allocateNewId: (item, type) =>
        allocateSmart(type === 'corporateOrder' ? 'corporateOrder' : 'retailOrder', usedOrderIds, item.id),
    });
    merged.orders = ordRes.items;
    localNewSets.orders = ordRes.localNewItems;
    allRenames.push(...ordRes.renames);
  }

  // invoices
  const invMode = resolveSection('invoices');
  if (invMode === 'local') {
    const baseIds = new Set((baseList<ErpState['invoices'][number]>('invoices', 'items') || []).map((i) => i.id));
    merged.invoices = localState.invoices.map((i) => {
      const cloned = cloneItem(i);
      if (!baseIds.has(i.id)) localNewSets.invoices.add(cloned);
      return cloned;
    });
  } else if (invMode === 'both') {
    const invRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['invoices'][number]>('invoices', 'items'),
      remoteArr: remoteState.invoices,
      localArr: localState.invoices,
      recordType: (inv) => (inv.isCorporate ? 'corporateInvoice' : 'retailInvoice'),
      usedLower: usedInvoiceIds,
      allocateNewId: (item, type) =>
        allocateSmart(type === 'corporateInvoice' ? 'corporateInvoice' : 'retailInvoice', usedInvoiceIds, item.id),
    });
    merged.invoices = invRes.items;
    localNewSets.invoices = invRes.localNewItems;
    allRenames.push(...invRes.renames);
  }

  // accounting
  const accMode = resolveSection('accounting');
  if (accMode === 'local') {
    const baseIds = new Set(
      (baseList<ErpState['journalEntries'][number]>('accounting', 'journalEntries') || []).map((j) => j.id)
    );
    merged.journalEntries = localState.journalEntries.map((j) => {
      const cloned = cloneItem(j);
      if (!baseIds.has(j.id)) localNewSets.journalEntries.add(cloned);
      return cloned;
    });
    merged.accounts = localState.accounts;
  } else if (accMode === 'both') {
    const jeRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['journalEntries'][number]>('accounting', 'journalEntries'),
      remoteArr: remoteState.journalEntries,
      localArr: localState.journalEntries,
      recordType: 'journalEntry',
      usedLower: usedJournalIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedJournalIds, item.id, 'JE-', 1001 + remoteState.journalEntries.length),
    });
    merged.journalEntries = jeRes.items;
    localNewSets.journalEntries = jeRes.localNewItems;
    allRenames.push(...jeRes.renames);

    const mergedAccountsBase = mergeKeyedArrays3Way(
      baseList<ErpState['accounts'][number]>('accounting', 'accounts', true),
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
    const baseSupIds = new Set((baseList<ErpState['suppliers'][number]>('inventory', 'suppliers', true) || []).map((s) => s.id));
    const baseChemIds = new Set((baseList<ErpState['chemicals'][number]>('inventory', 'chemicals', true) || []).map((c) => c.id));
    const baseSmIds = new Set((baseList<ErpState['stockMovements'][number]>('inventory', 'stockMovements') || []).map((m) => m.id));
    merged.suppliers = localState.suppliers.map((s) => {
      const cloned = cloneItem(s);
      if (!baseSupIds.has(s.id)) localNewSets.suppliers.add(cloned);
      return cloned;
    });
    merged.chemicals = localState.chemicals.map((c) => {
      const cloned = cloneItem(c);
      if (!baseChemIds.has(c.id)) localNewSets.chemicals.add(cloned);
      return cloned;
    });
    merged.stockMovements = localState.stockMovements.map((m) => {
      const cloned = cloneItem(m);
      if (!baseSmIds.has(m.id)) localNewSets.stockMovements.add(cloned);
      return cloned;
    });
  } else if (inventoryMode === 'both') {
    const supRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['suppliers'][number]>('inventory', 'suppliers', true),
      remoteArr: remoteState.suppliers,
      localArr: localState.suppliers,
      recordType: 'supplier',
      usedLower: usedSupplierIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedSupplierIds, item.id, 'SUP-', 10 + remoteState.suppliers.length),
    });
    merged.suppliers = supRes.items;
    localNewSets.suppliers = supRes.localNewItems;
    allRenames.push(...supRes.renames);

    const chemRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['chemicals'][number]>('inventory', 'chemicals', true),
      remoteArr: remoteState.chemicals,
      localArr: localState.chemicals,
      recordType: 'chemical',
      usedLower: usedChemicalIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedChemicalIds, item.id, 'CHEM-', 10 + remoteState.chemicals.length),
    });
    merged.chemicals = chemRes.items;
    localNewSets.chemicals = chemRes.localNewItems;
    allRenames.push(...chemRes.renames);

    const smRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['stockMovements'][number]>('inventory', 'stockMovements'),
      remoteArr: remoteState.stockMovements,
      localArr: localState.stockMovements,
      recordType: 'stockMovement',
      usedLower: usedStockMovIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedStockMovIds, item.id, 'SMOV-', 10 + remoteState.stockMovements.length),
    });
    merged.stockMovements = smRes.items;
    localNewSets.stockMovements = smRes.localNewItems;
    allRenames.push(...smRes.renames);
  }

  // employees (staff, fines, payroll, expenses)
  const empMode = resolveSection('employees');
  if (empMode === 'local') {
    const baseEmpIds = new Set((baseList<ErpState['employees'][number]>('employees', 'employees', true) || []).map((e) => e.id));
    const baseFineIds = new Set((baseList<ErpState['staffFines'][number]>('employees', 'staffFines', true) || []).map((f) => f.id));
    const basePayIds = new Set((baseList<ErpState['payrollRecords'][number]>('employees', 'payrollRecords') || []).map((p) => p.id));
    const baseExpIds = new Set((baseList<ErpState['expenses'][number]>('employees', 'expenses', true) || []).map((e) => e.id));
    merged.employees = localState.employees.map((e) => {
      const cloned = cloneItem(e);
      if (!baseEmpIds.has(e.id)) localNewSets.employees.add(cloned);
      return cloned;
    });
    merged.staffFines = (localState.staffFines || []).map((f) => {
      const cloned = cloneItem(f);
      if (!baseFineIds.has(f.id)) localNewSets.staffFines.add(cloned);
      return cloned;
    });
    merged.payrollRecords = localState.payrollRecords.map((p) => {
      const cloned = cloneItem(p);
      if (!basePayIds.has(p.id)) localNewSets.payrollRecords.add(cloned);
      return cloned;
    });
    merged.expenses = localState.expenses.map((e) => {
      const cloned = cloneItem(e);
      if (!baseExpIds.has(e.id)) localNewSets.expenses.add(cloned);
      return cloned;
    });
  } else if (empMode === 'both') {
    const empRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['employees'][number]>('employees', 'employees', true),
      remoteArr: remoteState.employees,
      localArr: localState.employees,
      recordType: 'employee',
      usedLower: usedEmployeeIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedEmployeeIds, item.id, 'EMP-', remoteState.employees.length + 1),
    });
    merged.employees = empRes.items;
    localNewSets.employees = empRes.localNewItems;
    allRenames.push(...empRes.renames);

    const fineRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['staffFines'][number]>('employees', 'staffFines', true),
      remoteArr: remoteState.staffFines || [],
      localArr: localState.staffFines || [],
      recordType: 'staffFine',
      usedLower: usedFineIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(
          usedFineIds,
          item.id,
          'FINE-',
          101 + (remoteState.staffFines?.length || 0)
        ),
    });
    merged.staffFines = fineRes.items;
    localNewSets.staffFines = fineRes.localNewItems;
    allRenames.push(...fineRes.renames);

    const payRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['payrollRecords'][number]>('employees', 'payrollRecords'),
      remoteArr: remoteState.payrollRecords,
      localArr: localState.payrollRecords,
      recordType: 'payroll',
      usedLower: usedPayrollIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedPayrollIds, item.id, 'PAY-', 201 + remoteState.payrollRecords.length),
    });
    merged.payrollRecords = payRes.items;
    localNewSets.payrollRecords = payRes.localNewItems;
    allRenames.push(...payRes.renames);

    const expRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['expenses'][number]>('employees', 'expenses', true),
      remoteArr: remoteState.expenses,
      localArr: localState.expenses,
      recordType: 'expense',
      usedLower: usedExpenseIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedExpenseIds, item.id, 'EXP-', 101 + remoteState.expenses.length),
    });
    merged.expenses = expRes.items;
    localNewSets.expenses = expRes.localNewItems;
    allRenames.push(...expRes.renames);
  }

  // tasks & notifications
  const tasksMode = resolveSection('tasks');
  if (tasksMode === 'local') {
    const baseTaskIds = new Set((baseList<ErpState['tasks'][number]>('tasks', 'tasks', true) || []).map((t) => t.id));
    const baseNotifIds = new Set((baseList<ErpState['notifications'][number]>('tasks', 'notifications') || []).map((n) => n.id));
    merged.tasks = localState.tasks.map((t) => {
      const cloned = cloneItem(t);
      if (!baseTaskIds.has(t.id)) localNewSets.tasks.add(cloned);
      return cloned;
    });
    merged.notifications = localState.notifications.map((n) => {
      const cloned = cloneItem(n);
      if (!baseNotifIds.has(n.id)) localNewSets.notifications.add(cloned);
      return cloned;
    });
    merged.notificationRules = localState.notificationRules;
  } else if (tasksMode === 'both') {
    const taskRes = mergeKeyedArrays3WayWithCollisions({
      baselineArr: baseList<ErpState['tasks'][number]>('tasks', 'tasks', true),
      remoteArr: remoteState.tasks,
      localArr: localState.tasks,
      recordType: 'task',
      usedLower: usedTaskIds,
      allocateNewId: (item) =>
        allocateNextSequentialId(usedTaskIds, item.id, 'TSK-', 101 + remoteState.tasks.length),
    });
    merged.tasks = taskRes.items;
    localNewSets.tasks = taskRes.localNewItems;
    allRenames.push(...taskRes.renames);

    const remoteNotifIds = new Set(remoteState.notifications.map((n) => n.id));
    const baseNotifIds = new Set(
      (baseList<ErpState['notifications'][number]>('tasks', 'notifications') || []).map((n) => n.id)
    );
    merged.notifications = mergeKeyedArrays(remoteState.notifications, localState.notifications, (n) => n.id).map(
      (n) => {
        if (!remoteNotifIds.has(n.id) && !baseNotifIds.has(n.id)) {
          const cloned = cloneItem(n);
          localNewSets.notifications.add(cloned);
          return cloned;
        }
        return n;
      }
    );

    const baseRules = baseList<ErpState['notificationRules'][number]>('tasks', 'notificationRules', true);
    merged.notificationRules = mergeKeyedArrays3Way(
      baseRules,
      remoteState.notificationRules,
      localState.notificationRules,
      (r) => r.id
    );
  }

  // blackBox audit log is append-only: union newest-first, tracking newly added local entries
  const remoteBlackBoxIds = new Set(remoteState.blackBox.map((b) => b.id));
  merged.blackBox = mergeKeyedArrays(remoteState.blackBox, localState.blackBox, (b) => b.id).map((b) => {
    if (!remoteBlackBoxIds.has(b.id)) {
      const cloned = cloneItem(b);
      localNewSets.blackBox.add(cloned);
      return cloned;
    }
    return b;
  });

  // Update every linked reference on newly added local records for any renumbered IDs!
  if (allRenames.length > 0) {
    applyLinkedReferenceRenames({ state: merged, renames: allRenames, localNewSets });
    merged.idFormats = nextIdFormats;
  }

  // Preserve remote syncRevision as base for the next write
  merged.syncRevision = remoteState.syncRevision;

  return {
    mergedState: migrateErpState(merged),
    hadRemoteChanges: remoteChangedSections.size > 0,
    conflictedSections,
    idRenames: allRenames,
  };
}
