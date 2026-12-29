import { ACTIVE_FIRESTORE_DB_SCOPE } from '../firebase';
import type { ErpState } from '../types/erp';
import { hasRealBusinessRecords } from './firestoreSync';

export const DAILY_BACKUP_DB_NAME = `rinse_daily_backups_db__${ACTIVE_FIRESTORE_DB_SCOPE}`;
const DAILY_BACKUP_DB_VERSION = 1;
const DAILY_BACKUP_STORE = 'daily_backups';
export const MAX_DAILY_BACKUPS = 14;

export interface DailyBackupRecordCounts {
  orders: number;
  customers: number;
  invoices: number;
  journalEntries: number;
  corporateCustomers: number;
  employees: number;
  tasks: number;
}

export interface DailyBackupMetadata {
  dateKey: string; // YYYY-MM-DD (local calendar date)
  createdAt: string; // ISO timestamp
  source: 'auto' | 'manual';
  syncRevision: number;
  byteSize: number;
  recordCounts: DailyBackupRecordCounts;
}

export interface DailyBackupEntry extends DailyBackupMetadata {
  state: ErpState;
}

const inMemoryBackupStore = new Map<string, DailyBackupEntry>();
let cachedBackupDb: IDBDatabase | null = null;
let openingBackupDbPromise: Promise<IDBDatabase | null> | null = null;

export function formatLocalDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function computeBackupRecordCounts(state: ErpState): DailyBackupRecordCounts {
  return {
    orders: Array.isArray(state.orders) ? state.orders.length : 0,
    customers: Array.isArray(state.customers) ? state.customers.length : 0,
    invoices: Array.isArray(state.invoices) ? state.invoices.length : 0,
    journalEntries: Array.isArray(state.journalEntries) ? state.journalEntries.length : 0,
    corporateCustomers: Array.isArray(state.corporateCustomers) ? state.corporateCustomers.length : 0,
    employees: Array.isArray(state.employees) ? state.employees.length : 0,
    tasks: Array.isArray(state.tasks) ? state.tasks.length : 0,
  };
}

export function shouldRunDailyBackup(params: {
  autoBackupEnabled: boolean;
  allSectionsLoadedFromServer: boolean;
  state: Partial<ErpState> | null | undefined;
  existingDateKeys: string[];
  todayKey?: string;
}): boolean {
  if (!params.autoBackupEnabled) return false;
  if (!params.allSectionsLoadedFromServer) return false;
  if (!hasRealBusinessRecords(params.state)) return false;
  const todayKey = params.todayKey || formatLocalDateKey();
  return !params.existingDateKeys.includes(todayKey);
}

export function selectBackupKeysToPrune(
  existingDateKeys: string[],
  maxBackups = MAX_DAILY_BACKUPS
): string[] {
  const safeMax = Math.max(1, Math.trunc(maxBackups));
  const sortedDesc = Array.from(new Set(existingDateKeys)).sort((a, b) => (a > b ? -1 : a < b ? 1 : 0));
  return sortedDesc.slice(safeMax);
}

function getIdbFactory(): IDBFactory | null {
  if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
    return globalThis.indexedDB;
  }
  if (typeof window !== 'undefined' && window.indexedDB) {
    return window.indexedDB;
  }
  return null;
}

function openBackupDb(): Promise<IDBDatabase | null> {
  if (cachedBackupDb) return Promise.resolve(cachedBackupDb);
  if (openingBackupDbPromise) return openingBackupDbPromise;
  const idb = getIdbFactory();
  if (!idb) return Promise.resolve(null);

  openingBackupDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = idb.open(DAILY_BACKUP_DB_NAME, DAILY_BACKUP_DB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(DAILY_BACKUP_STORE)) {
          database.createObjectStore(DAILY_BACKUP_STORE, { keyPath: 'dateKey' });
        }
      };
      req.onsuccess = () => {
        cachedBackupDb = req.result;
        cachedBackupDb.onclose = () => {
          cachedBackupDb = null;
        };
        openingBackupDbPromise = null;
        resolve(cachedBackupDb);
      };
      req.onerror = () => {
        openingBackupDbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        openingBackupDbPromise = null;
        resolve(null);
      };
    } catch {
      openingBackupDbPromise = null;
      resolve(null);
    }
  });
  return openingBackupDbPromise;
}

function estimateJsonBytes(value: unknown): number {
  try {
    const json = JSON.stringify(value);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(json).length;
    }
    return json.length;
  } catch {
    return 0;
  }
}

function toMetadata(entry: DailyBackupEntry): DailyBackupMetadata {
  return {
    dateKey: entry.dateKey,
    createdAt: entry.createdAt,
    source: entry.source,
    syncRevision: entry.syncRevision,
    byteSize: entry.byteSize,
    recordCounts: entry.recordCounts,
  };
}

function cloneStateForBackup(state: ErpState): ErpState {
  // Strip inline invoice logo snapshots so daily backups stay lightweight
  const sanitizedInvoices = Array.isArray(state.invoices)
    ? state.invoices.map((inv) => {
        if (!inv || typeof inv !== 'object' || !('logoSnapshotDataUrl' in inv)) {
          return inv;
        }
        const copy = { ...(inv as unknown as Record<string, unknown>) };
        delete copy.logoSnapshotDataUrl;
        return copy as unknown as ErpState['invoices'][number];
      })
    : [];
  const base: ErpState = { ...state, invoices: sanitizedInvoices };
  try {
    return JSON.parse(JSON.stringify(base)) as ErpState;
  } catch {
    return base;
  }
}

export async function listDailyBackups(): Promise<DailyBackupMetadata[]> {
  const db = await openBackupDb();
  if (!db) {
    return Array.from(inMemoryBackupStore.values())
      .map(toMetadata)
      .sort((a, b) => (a.dateKey > b.dateKey ? -1 : a.dateKey < b.dateKey ? 1 : 0));
  }

  return new Promise<DailyBackupMetadata[]>((resolve) => {
    try {
      const tx = db.transaction(DAILY_BACKUP_STORE, 'readonly');
      const store = tx.objectStore(DAILY_BACKUP_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? (req.result as DailyBackupEntry[]) : [];
        const sorted = rows
          .filter((r) => r && typeof r.dateKey === 'string')
          .map(toMetadata)
          .sort((a, b) => (a.dateKey > b.dateKey ? -1 : a.dateKey < b.dateKey ? 1 : 0));
        resolve(sorted);
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export async function getDailyBackupByDate(dateKey: string): Promise<DailyBackupEntry | null> {
  const db = await openBackupDb();
  if (!db) {
    return inMemoryBackupStore.get(dateKey) || null;
  }

  return new Promise<DailyBackupEntry | null>((resolve) => {
    try {
      const tx = db.transaction(DAILY_BACKUP_STORE, 'readonly');
      const store = tx.objectStore(DAILY_BACKUP_STORE);
      const req = store.get(dateKey);
      req.onsuccess = () => {
        const row = req.result as DailyBackupEntry | undefined;
        resolve(row && row.state ? row : null);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function deleteDailyBackup(dateKey: string): Promise<boolean> {
  const db = await openBackupDb();
  if (!db) {
    return inMemoryBackupStore.delete(dateKey);
  }
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(DAILY_BACKUP_STORE, 'readwrite');
      const store = tx.objectStore(DAILY_BACKUP_STORE);
      store.delete(dateKey);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function saveBackupEntry(entry: DailyBackupEntry): Promise<DailyBackupMetadata> {
  const db = await openBackupDb();
  if (!db) {
    inMemoryBackupStore.set(entry.dateKey, entry);
    const toPrune = selectBackupKeysToPrune(Array.from(inMemoryBackupStore.keys()), MAX_DAILY_BACKUPS);
    for (const key of toPrune) {
      inMemoryBackupStore.delete(key);
    }
    return toMetadata(entry);
  }

  await new Promise<void>((resolve, reject) => {
    try {
      const tx = db.transaction(DAILY_BACKUP_STORE, 'readwrite');
      const store = tx.objectStore(DAILY_BACKUP_STORE);
      store.put(entry);
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const keys = Array.isArray(keysReq.result) ? keysReq.result.map(String) : [];
        const toPrune = selectBackupKeysToPrune(keys, MAX_DAILY_BACKUPS);
        for (const k of toPrune) {
          store.delete(k);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to write daily backup'));
    } catch (err) {
      reject(err);
    }
  });

  return toMetadata(entry);
}

/**
 * Saves an immediate daily backup snapshot for today (manual "Backup Now" action).
 * Never performs any Firestore reads or writes.
 */
export async function createDailyBackupNow(params: {
  state: ErpState;
  source?: 'auto' | 'manual';
  now?: Date;
}): Promise<DailyBackupMetadata> {
  const now = params.now || new Date();
  const dateKey = formatLocalDateKey(now);
  const snapshot = cloneStateForBackup(params.state);
  const entry: DailyBackupEntry = {
    dateKey,
    createdAt: now.toISOString(),
    source: params.source || 'manual',
    syncRevision: typeof params.state.syncRevision === 'number' ? Math.trunc(params.state.syncRevision) : 0,
    byteSize: estimateJsonBytes(snapshot),
    recordCounts: computeBackupRecordCounts(snapshot),
    state: snapshot,
  };
  return saveBackupEntry(entry);
}

/**
 * Runs the automatic daily backup strictly when:
 * - autoBackupEnabled is true
 * - all sections have loaded completely from the server
 * - state contains real business records (never saves an empty shell)
 * - no backup exists yet for today's local calendar date (YYYY-MM-DD)
 *
 * Stores snapshots locally in IndexedDB (scoped by database ID) with zero Firestore writes.
 */
export async function runDailyAutoBackupIfDue(params: {
  state: ErpState;
  allSectionsLoadedFromServer: boolean;
  now?: Date;
}): Promise<{ created: boolean; backup?: DailyBackupMetadata }> {
  const now = params.now || new Date();
  const todayKey = formatLocalDateKey(now);
  const existing = await listDailyBackups();
  const existingDateKeys = existing.map((b) => b.dateKey);

  const shouldRun = shouldRunDailyBackup({
    autoBackupEnabled: params.state.settings?.autoBackupEnabled !== false,
    allSectionsLoadedFromServer: params.allSectionsLoadedFromServer,
    state: params.state,
    existingDateKeys,
    todayKey,
  });

  if (!shouldRun) {
    return { created: false };
  }

  const backup = await createDailyBackupNow({
    state: params.state,
    source: 'auto',
    now,
  });
  return { created: true, backup };
}

/**
 * Test helper to reset the in-memory backup store between unit tests.
 */
export function resetInMemoryDailyBackupsForTests(): void {
  inMemoryBackupStore.clear();
}
