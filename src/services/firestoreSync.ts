import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocFromCache,
  getDocFromServer,
  getDocs,
  getDocsFromCache,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  isBootstrappedAdminEmail,
  db,
  extractFirestoreErrorCode,
  handleFirestoreError,
  isResourceExhaustedError,
  isSessionQuotaExhausted,
  logFirestoreWrite,
  markSessionQuotaExhausted,
  OperationType,
  scopeStorageKey,
} from '../firebase';
import { INITIAL_ERP_STATE } from '../data/seedData';
import type { BlackBoxEvent, ErpState, UserRole } from '../types/erp';
import { migrateErpState } from '../utils/migration';

function stripInvoiceLogoSnapshot<T extends Record<string, unknown>>(
  invoice: T
): Omit<T, 'logoSnapshotDataUrl'> {
  if (!('logoSnapshotDataUrl' in invoice)) {
    return invoice;
  }
  const copy = { ...invoice };
  delete copy.logoSnapshotDataUrl;
  return copy;
}

export const STATIC_STATE_KEY = scopeStorageKey('rinse_static_erp_state_v2');
export const FIRESTORE_MIGRATED_KEY = scopeStorageKey('rinse_firestore_migrated');
export const RINSE_STATE_COLLECTION = 'rinse_state';
export const RINSE_AUDIT_COLLECTION = 'rinse_audit';

const WORKSPACE_CONFIG_COLLECTION = 'workspace_config';
const WORKSPACE_PRIMARY_DOC = 'primary';
const ADMINS_COLLECTION = 'admins';
const USERS_COLLECTION = 'users';
const INVITES_COLLECTION = 'workspace_invites';

const MAX_SECTION_BYTES = 350_000;
const MAX_BATCH_OPS = 400;

export type RinseSectionName =
  | 'meta'
  | 'settings'
  | 'security'
  | 'catalogue'
  | 'customers'
  | 'corporate'
  | 'orders'
  | 'invoices'
  | 'accounting'
  | 'inventory'
  | 'employees'
  | 'tasks'
  | 'blackbox';

export const NON_AUDIT_SECTIONS: RinseSectionName[] = [
  'meta',
  'settings',
  'security',
  'catalogue',
  'customers',
  'corporate',
  'orders',
  'invoices',
  'accounting',
  'inventory',
  'employees',
  'tasks',
];

const ALL_SECTIONS: RinseSectionName[] = [...NON_AUDIT_SECTIONS, 'blackbox'];

export interface WorkspaceContext {
  ownerUid: string;
  memberUids: string[];
  isAdmin: boolean;
  isBootstrappedAdmin: boolean;
}

export interface WorkspaceInviteRecord {
  email: string;
  invitedByUid: string;
  roleNote: string;
}

export interface IncompleteSectionInfo {
  section: RinseSectionName;
  expectedChunks: number;
  loadedChunks: number;
  missingChunkZero: boolean;
}

export interface SectionCompletenessReport {
  isComplete: boolean;
  loadedSections: RinseSectionName[];
  missingSections: RinseSectionName[];
  incompleteSections: IncompleteSectionInfo[];
}

export interface EmptiedSectionWarning {
  section: RinseSectionName;
  field: string;
  key: string; // `${section}:${field}`
  label: string;
  previousCount: number;
  nextCount: number;
}

export type SectionFieldCounts = Partial<Record<string, number>>;

export interface RemoteStateSnapshot {
  state: ErpState;
  syncRevision: number;
  remoteUpdatedAtMs?: number;
  originClientId: string;
  docIds: string[];
  sectionHashes: Record<string, string>;
  sectionTotalChunks?: Record<string, number>;
  businessJson: string;
  fromCache?: boolean;
  hasPendingWrites?: boolean;
  isComplete?: boolean;
  loadedSections?: RinseSectionName[];
  missingSections?: RinseSectionName[];
  incompleteSections?: IncompleteSectionInfo[];
  sectionFieldCounts?: SectionFieldCounts;
}

function normalizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'client_default';
}

export function stripUndefinedDeep<T>(value: T): T {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'number') {
    return (Number.isFinite(value) ? value : 0) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

/**
 * Checks whether localStorage state contains actual business records rather than
 * an untouched empty/default shell. Never uploads demo/default seed data.
 */
export function hasRealBusinessRecords(raw: Partial<ErpState> | null | undefined): boolean {
  if (!raw || typeof raw !== 'object') return false;

  if (
    (Array.isArray(raw.orders) && raw.orders.length > 0) ||
    (Array.isArray(raw.customers) && raw.customers.length > 0) ||
    (Array.isArray(raw.corporateCustomers) && raw.corporateCustomers.length > 0) ||
    (Array.isArray(raw.corporateMovements) && raw.corporateMovements.length > 0) ||
    (Array.isArray(raw.corporateRewashRecords) && raw.corporateRewashRecords.length > 0) ||
    (Array.isArray(raw.products) && raw.products.length > 0) ||
    (Array.isArray(raw.services) && raw.services.length > 0) ||
    (Array.isArray(raw.prices) && raw.prices.length > 0) ||
    (Array.isArray(raw.customerCustomPrices) && raw.customerCustomPrices.length > 0) ||
    (Array.isArray(raw.suppliers) && raw.suppliers.length > 0) ||
    (Array.isArray(raw.chemicals) && raw.chemicals.length > 0) ||
    (Array.isArray(raw.stockMovements) && raw.stockMovements.length > 0) ||
    (Array.isArray(raw.journalEntries) && raw.journalEntries.length > 0) ||
    (Array.isArray(raw.employees) && raw.employees.length > 0) ||
    (Array.isArray(raw.payrollRecords) && raw.payrollRecords.length > 0) ||
    (Array.isArray(raw.staffFines) && raw.staffFines.length > 0) ||
    (Array.isArray(raw.expenses) && raw.expenses.length > 0) ||
    (Array.isArray(raw.invoices) && raw.invoices.length > 0) ||
    (Array.isArray(raw.tasks) && raw.tasks.length > 0) ||
    (Array.isArray(raw.notifications) && raw.notifications.length > 0)
  ) {
    return true;
  }

  if (Array.isArray(raw.categories) && raw.categories.length > INITIAL_ERP_STATE.categories.length) {
    return true;
  }

  if (Array.isArray(raw.blackBox) && raw.blackBox.some((b) => b.module !== 'Auth')) {
    return true;
  }

  if (raw.openingBalance) {
    if (raw.openingBalance.status && raw.openingBalance.status !== 'not_started') {
      return true;
    }
    if ((raw.openingBalance.ownerCapitalAmount || 0) !== 0) {
      return true;
    }
    if (
      Array.isArray(raw.openingBalance.cashAndBanks) &&
      raw.openingBalance.cashAndBanks.some((c) => Number(c.balance || 0) !== 0)
    ) {
      return true;
    }
  }

  if (Array.isArray(raw.accounts)) {
    const hasNonZeroBalance = raw.accounts.some((a) => Number(a.balance || 0) !== 0);
    const hasCustomAccounts = raw.accounts.some(
      (a) => !INITIAL_ERP_STATE.accounts.some((seedAcc) => seedAcc.code === a.code)
    );
    if (hasNonZeroBalance || hasCustomAccounts) {
      return true;
    }
  }

  if (raw.settings) {
    if (
      (raw.settings.companyName && raw.settings.companyName !== INITIAL_ERP_STATE.settings.companyName) ||
      Boolean(raw.settings.companyAddress?.trim()) ||
      Boolean(raw.settings.companyPhone?.trim()) ||
      Boolean(raw.settings.companyLogoDataUrl)
    ) {
      return true;
    }
  }

  if (Array.isArray(raw.users)) {
    const defaultIds = new Set(INITIAL_ERP_STATE.users.map((u) => u.id.toLowerCase()));
    const hasCustomUsers =
      raw.users.length > INITIAL_ERP_STATE.users.length ||
      raw.users.some((u) => !defaultIds.has(u.id.toLowerCase()) && u.id.toLowerCase() !== 'owner');
    if (hasCustomUsers) {
      return true;
    }
  }

  return false;
}

const sharedTextEncoder = new TextEncoder();

function estimateBytes(obj: unknown): number {
  try {
    return sharedTextEncoder.encode(JSON.stringify(obj)).length;
  } catch {
    return 0;
  }
}

function estimateJsonStringBytes(json: string): number {
  try {
    return sharedTextEncoder.encode(json).length;
  } catch {
    return json.length;
  }
}

function splitArrayByBytes<T>(items: T[], maxBytes: number): T[][] {
  if (items.length === 0) return [[]];
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 2;

  for (const item of items) {
    const itemBytes = estimateBytes(item) + 2;
    if (current.length > 0 && currentBytes + itemBytes > maxBytes) {
      chunks.push(current);
      current = [item];
      currentBytes = itemBytes + 2;
    } else {
      current.push(item);
      currentBytes += itemBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks.length > 0 ? chunks : [[]];
}

interface SerializedSectionDoc {
  docId: string;
  section: RinseSectionName;
  chunkIndex: number;
  totalChunks: number;
  payload: Record<string, unknown>;
}

interface CachedSectionResult {
  deps: unknown[];
  lengths: number[];
  docs: SerializedSectionDoc[];
  sectionHashes: Record<string, string>;
  totalChunks: number;
  entries: Array<[string, string]>;
}

export interface SerializedStateSectionHashesResult {
  docs: SerializedSectionDoc[];
  sectionHashes: Record<string, string>;
  sectionTotalChunks: Record<string, number>;
  businessJson: string;
}

const sectionResultCache = new Map<RinseSectionName, CachedSectionResult>();
const stateResultWeakCache = new WeakMap<ErpState, SerializedStateSectionHashesResult>();
const perItemByteCache = new WeakMap<object, number>();
let serializationStats = {
  sectionRecomputes: 0,
  sectionCacheHits: 0,
  stateWeakHits: 0,
};

export function clearSerializationCache(): void {
  sectionResultCache.clear();
  serializationStats = {
    sectionRecomputes: 0,
    sectionCacheHits: 0,
    stateWeakHits: 0,
  };
}

export function getSerializationCacheStats(): {
  sectionRecomputes: number;
  sectionCacheHits: number;
  stateWeakHits: number;
} {
  return { ...serializationStats };
}

function splitArrayByBytesCached<T>(items: T[], maxBytes: number): T[][] {
  if (items.length === 0) return [[]];
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 2;

  for (const item of items) {
    let itemBytes: number;
    if (item && typeof item === 'object') {
      const cached = perItemByteCache.get(item as object);
      if (cached !== undefined) {
        itemBytes = cached;
      } else {
        itemBytes = estimateJsonStringBytes(JSON.stringify(item)) + 2;
        perItemByteCache.set(item as object, itemBytes);
      }
    } else {
      itemBytes = estimateBytes(item) + 2;
    }
    if (current.length > 0 && currentBytes + itemBytes > maxBytes) {
      chunks.push(current);
      current = [item];
      currentBytes = itemBytes + 2;
    } else {
      current.push(item);
      currentBytes += itemBytes;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks.length > 0 ? chunks : [[]];
}

function depsMatch(prev: CachedSectionResult | undefined, deps: unknown[], lengths: number[]): boolean {
  if (!prev) return false;
  if (prev.deps.length !== deps.length || prev.lengths.length !== lengths.length) return false;
  for (let i = 0; i < deps.length; i++) {
    if (prev.deps[i] !== deps[i]) return false;
  }
  for (let i = 0; i < lengths.length; i++) {
    if (prev.lengths[i] !== lengths[i]) return false;
  }
  return true;
}

function finalizeSectionDocs(
  section: RinseSectionName,
  docs: SerializedSectionDoc[],
  deps: unknown[],
  lengths: number[]
): CachedSectionResult {
  const sectionHashes: Record<string, string> = {};
  const entries: Array<[string, string]> = [];
  let totalChunks = 0;

  for (const d of docs) {
    const normalizedPayload = normalizeSectionPayloadForHash(d.section, d.payload);
    const hashJson = JSON.stringify(normalizedPayload);
    sectionHashes[d.docId] = hashJson;
    if (d.section === 'blackbox') continue;
    totalChunks = Math.max(totalChunks, Math.trunc(d.totalChunks));
    if (d.section === 'tasks' && d.chunkIndex > 0) continue;
    entries.push([d.docId, hashJson]);
  }

  return {
    deps,
    lengths,
    docs,
    sectionHashes,
    totalChunks,
    entries,
  };
}

function getOrComputeSection(
  section: RinseSectionName,
  deps: unknown[],
  buildDocs: () => SerializedSectionDoc[]
): CachedSectionResult {
  const lengths = deps.map((d) => (Array.isArray(d) ? d.length : -1));
  const prev = sectionResultCache.get(section);
  if (depsMatch(prev, deps, lengths)) {
    serializationStats.sectionCacheHits += 1;
    return prev!;
  }
  serializationStats.sectionRecomputes += 1;
  const computed = finalizeSectionDocs(section, buildDocs(), deps, lengths);
  sectionResultCache.set(section, computed);
  return computed;
}

function computeAllSectionResults(state: ErpState): CachedSectionResult[] {
  const results: CachedSectionResult[] = [];

  // 1. meta
  results.push(
    getOrComputeSection(
      'meta',
      [
        state.schemaVersion,
        state.lastUpdatedAt,
        state.lastUpdatedBy,
        state.openingBalancePromptDismissed,
      ],
      () => [
        {
          docId: 'meta',
          section: 'meta',
          chunkIndex: 0,
          totalChunks: 1,
          payload: {
            schemaVersion: state.schemaVersion ?? 2,
            lastUpdatedAt: state.lastUpdatedAt || new Date().toISOString(),
            lastUpdatedBy: state.lastUpdatedBy || 'User',
            openingBalancePromptDismissed: Boolean(state.openingBalancePromptDismissed),
          },
        },
      ]
    )
  );

  // 2. settings (guard oversized inline data URLs so doc stays well under 1MB)
  results.push(
    getOrComputeSection(
      'settings',
      [state.settings, state.idFormats, state.openingBalance],
      () => {
        const cleanSettings = stripUndefinedDeep(state.settings);
        const settingsCopy = { ...cleanSettings };
        if (settingsCopy.companyLogoDataUrl && estimateBytes(settingsCopy.companyLogoDataUrl) > 450_000) {
          console.warn(
            '[Rinse Sync] Company logo exceeds 450KB inline limit and was omitted from the Firestore settings document.'
          );
          delete settingsCopy.companyLogoDataUrl;
          delete settingsCopy.companyLogoMimeType;
        }
        return [
          {
            docId: 'settings',
            section: 'settings',
            chunkIndex: 0,
            totalChunks: 1,
            payload: stripUndefinedDeep({
              settings: settingsCopy,
              idFormats: state.idFormats,
              openingBalance: state.openingBalance,
            }),
          },
        ];
      }
    )
  );

  // 3. security
  results.push(
    getOrComputeSection('security', [state.users, state.rolePermissions], () => [
      {
        docId: 'security',
        section: 'security',
        chunkIndex: 0,
        totalChunks: 1,
        payload: stripUndefinedDeep({
          users: state.users,
          rolePermissions: state.rolePermissions,
        }),
      },
    ])
  );

  // 4. catalogue
  results.push(
    getOrComputeSection(
      'catalogue',
      [
        state.categories,
        state.products,
        state.services,
        state.prices,
        state.customerCustomPrices,
        state.deliveryOptions,
      ],
      () => [
        {
          docId: 'catalogue',
          section: 'catalogue',
          chunkIndex: 0,
          totalChunks: 1,
          payload: stripUndefinedDeep({
            categories: state.categories,
            products: state.products,
            services: state.services,
            prices: state.prices,
            customerCustomPrices: state.customerCustomPrices,
            deliveryOptions: state.deliveryOptions,
          }),
        },
      ]
    )
  );

  // 5. customers (chunkable)
  results.push(
    getOrComputeSection('customers', [state.customers], () => {
      const cleanCustomers = stripUndefinedDeep(state.customers);
      const chunks = splitArrayByBytesCached(cleanCustomers, MAX_SECTION_BYTES);
      return chunks.map((items, idx) => ({
        docId: idx === 0 ? 'customers' : `customers__${idx}`,
        section: 'customers' as const,
        chunkIndex: idx,
        totalChunks: chunks.length,
        payload: { items },
      }));
    })
  );

  // 6. corporate (chunk corporateMovements if large)
  results.push(
    getOrComputeSection(
      'corporate',
      [state.corporateCustomers, state.corporateRewashRecords, state.corporateMovements],
      () => {
        const cleanCorpCustomers = stripUndefinedDeep(state.corporateCustomers);
        const cleanRewash = stripUndefinedDeep(state.corporateRewashRecords || []);
        const cleanMovements = stripUndefinedDeep(state.corporateMovements);
        const chunks = splitArrayByBytesCached(cleanMovements, MAX_SECTION_BYTES);
        return chunks.map((movements, idx) => ({
          docId: idx === 0 ? 'corporate' : `corporate__${idx}`,
          section: 'corporate' as const,
          chunkIndex: idx,
          totalChunks: chunks.length,
          payload:
            idx === 0
              ? {
                  corporateCustomers: cleanCorpCustomers,
                  corporateRewashRecords: cleanRewash,
                  corporateMovements: movements,
                }
              : { corporateMovements: movements },
        }));
      }
    )
  );

  // 7. orders (chunkable)
  results.push(
    getOrComputeSection('orders', [state.orders], () => {
      const cleanOrders = stripUndefinedDeep(state.orders);
      const chunks = splitArrayByBytesCached(cleanOrders, MAX_SECTION_BYTES);
      return chunks.map((items, idx) => ({
        docId: idx === 0 ? 'orders' : `orders__${idx}`,
        section: 'orders' as const,
        chunkIndex: idx,
        totalChunks: chunks.length,
        payload: { items },
      }));
    })
  );

  // 8. invoices (chunkable; never save inline logoSnapshotDataUrl in Firestore)
  results.push(
    getOrComputeSection('invoices', [state.invoices], () => {
      const cleanInvoices = stripUndefinedDeep(state.invoices);
      const sanitizedInvoices = cleanInvoices.map(
        (inv) =>
          stripInvoiceLogoSnapshot(inv as unknown as Record<string, unknown>) as unknown as ErpState['invoices'][number]
      );
      const chunks = splitArrayByBytesCached(sanitizedInvoices, MAX_SECTION_BYTES);
      return chunks.map((items, idx) => ({
        docId: idx === 0 ? 'invoices' : `invoices__${idx}`,
        section: 'invoices' as const,
        chunkIndex: idx,
        totalChunks: chunks.length,
        payload: { items },
      }));
    })
  );

  // 9. accounting (chunk journalEntries)
  results.push(
    getOrComputeSection('accounting', [state.accounts, state.journalEntries], () => {
      const cleanAccounts = stripUndefinedDeep(state.accounts);
      const cleanJournals = stripUndefinedDeep(state.journalEntries);
      const chunks = splitArrayByBytesCached(cleanJournals, MAX_SECTION_BYTES);
      return chunks.map((entries, idx) => ({
        docId: idx === 0 ? 'accounting' : `accounting__${idx}`,
        section: 'accounting' as const,
        chunkIndex: idx,
        totalChunks: chunks.length,
        payload:
          idx === 0
            ? {
                accounts: cleanAccounts,
                journalEntries: entries,
              }
            : { journalEntries: entries },
      }));
    })
  );

  // 10. inventory (chunk stockMovements)
  results.push(
    getOrComputeSection(
      'inventory',
      [state.suppliers, state.chemicals, state.stockMovements],
      () => {
        const cleanSuppliers = stripUndefinedDeep(state.suppliers);
        const cleanChemicals = stripUndefinedDeep(state.chemicals);
        const cleanStock = stripUndefinedDeep(state.stockMovements);
        const chunks = splitArrayByBytesCached(cleanStock, MAX_SECTION_BYTES);
        return chunks.map((movements, idx) => ({
          docId: idx === 0 ? 'inventory' : `inventory__${idx}`,
          section: 'inventory' as const,
          chunkIndex: idx,
          totalChunks: chunks.length,
          payload:
            idx === 0
              ? {
                  suppliers: cleanSuppliers,
                  chemicals: cleanChemicals,
                  stockMovements: movements,
                }
              : { stockMovements: movements },
        }));
      }
    )
  );

  // 11. employees (chunk payrollRecords)
  results.push(
    getOrComputeSection(
      'employees',
      [state.employees, state.payrollRecords, state.staffFines, state.expenses],
      () => {
        const cleanEmployees = stripUndefinedDeep(state.employees);
        const cleanPayroll = stripUndefinedDeep(state.payrollRecords);
        const cleanFines = stripUndefinedDeep(state.staffFines || []);
        const cleanExpenses = stripUndefinedDeep(state.expenses);
        const chunks = splitArrayByBytesCached(cleanPayroll, MAX_SECTION_BYTES);
        return chunks.map((records, idx) => ({
          docId: idx === 0 ? 'employees' : `employees__${idx}`,
          section: 'employees' as const,
          chunkIndex: idx,
          totalChunks: chunks.length,
          payload:
            idx === 0
              ? {
                  employees: cleanEmployees,
                  payrollRecords: records,
                  staffFines: cleanFines,
                  expenses: cleanExpenses,
                }
              : { payrollRecords: records },
        }));
      }
    )
  );

  // 12. tasks (chunk notifications if large)
  results.push(
    getOrComputeSection(
      'tasks',
      [state.tasks, state.notifications, state.notificationRules],
      () => {
        const cleanTasks = stripUndefinedDeep(state.tasks);
        const cleanNotifs = stripUndefinedDeep(state.notifications);
        const cleanRules = stripUndefinedDeep(state.notificationRules);
        const chunks = splitArrayByBytesCached(cleanNotifs, MAX_SECTION_BYTES);
        return chunks.map((notifs, idx) => ({
          docId: idx === 0 ? 'tasks' : `tasks__${idx}`,
          section: 'tasks' as const,
          chunkIndex: idx,
          totalChunks: chunks.length,
          payload:
            idx === 0
              ? {
                  tasks: cleanTasks,
                  notifications: notifs,
                  notificationRules: cleanRules,
                }
              : { notifications: notifs },
        }));
      }
    )
  );

  return results;
}

export function serializeErpStateToSections(state: ErpState): SerializedSectionDoc[] {
  const sections = computeAllSectionResults(state);
  const docs: SerializedSectionDoc[] = [];
  for (const s of sections) {
    for (const d of s.docs) docs.push(d);
  }
  // Legacy `blackbox` chunks in `rinse_state` are kept read-only forever and NEVER serialized,
  // rewritten, or deleted. All new audit entries are stored in `rinse_audit` (one doc per action).
  return docs;
}



const HASH_EXCLUDED_KEYS = new Set([
  'lastUpdatedAt',
  'lastUpdatedBy',
  'syncRevision',
  'alerts',
  'notifications',
  'lastBackupAt',
  'autoBackup',
  'autoBackupEnabled',
  'auditLogs',
  'blackBox',
]);

function stripHashExcludedKeys(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripHashExcludedKeys(item));
  }
  // Sort keys alphabetically so JSON hashes remain 100% deterministic after Firestore round-trips
  const out: Record<string, unknown> = {};
  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort();
  for (const key of sortedKeys) {
    if (HASH_EXCLUDED_KEYS.has(key)) continue;
    const val = record[key];
    if (val === undefined) continue;
    out[key] = stripHashExcludedKeys(val);
  }
  return out;
}

function normalizeSectionPayloadForHash(
  section: RinseSectionName,
  payload: Record<string, unknown>
): Record<string, unknown> {
  if (section === 'blackbox') {
    return {};
  }
  return stripHashExcludedKeys(payload) as Record<string, unknown>;
}

export function serializeStateSectionHashes(state: ErpState): SerializedStateSectionHashesResult {
  const cachedWhole = stateResultWeakCache.get(state);
  if (cachedWhole) {
    serializationStats.stateWeakHits += 1;
    return cachedWhole;
  }

  const sections = computeAllSectionResults(state);
  const docs: SerializedSectionDoc[] = [];
  const sectionHashes: Record<string, string> = {};
  const sectionTotalChunks: Record<string, number> = {};
  const entries: Array<[string, string]> = [];

  for (const s of sections) {
    for (const d of s.docs) docs.push(d);
    Object.assign(sectionHashes, s.sectionHashes);
    if (s.docs.length > 0 && s.docs[0].section !== 'blackbox') {
      sectionTotalChunks[s.docs[0].section] = s.totalChunks;
    }
    for (const entry of s.entries) entries.push(entry);
  }

  // Include every non-audit section's chunk count in businessJson so chunk-count
  // transitions (growth, shrink, or regrowth) are always detected across restarts
  // while keeping sectionHashes[docId] pure canonical JSON for 3-way merges.
  for (const [sec, count] of Object.entries(sectionTotalChunks)) {
    entries.push([`__chunkCount:${sec}`, String(count)]);
  }

  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  const result: SerializedStateSectionHashesResult = {
    docs,
    sectionHashes,
    sectionTotalChunks,
    businessJson: JSON.stringify(entries),
  };
  stateResultWeakCache.set(state, result);
  return result;
}

export function computeBusinessStateHash(state: ErpState): string {
  return serializeStateSectionHashes(state).businessJson;
}

export function computeSectionHashes(state: ErpState): Record<string, string> {
  return serializeStateSectionHashes(state).sectionHashes;
}

export async function assembleErpStateFromDocs(
  rawDocs: Array<{ id: string; data: Record<string, unknown> }>
): Promise<RemoteStateSnapshot | null> {
  if (rawDocs.length === 0) return null;

  const bySection = new Map<
    RinseSectionName,
    Map<
      number,
      { docId: string; chunkIndex: number; totalChunks: number; syncRevision: number; payload: Record<string, unknown> }
    >
  >();
  let maxRevision = 0;
  let maxRevOriginClientId = '';

  for (const d of rawDocs) {
    const data = d.data;
    const section = data.section as RinseSectionName | undefined;
    // Never hydrate legacy blackbox docs into the workspace snapshot loader / onSnapshot stream
    if (!section || section === 'blackbox' || !NON_AUDIT_SECTIONS.includes(section)) continue;
    const chunkIndex = typeof data.chunkIndex === 'number' ? data.chunkIndex : 0;
    const totalChunks =
      typeof data.totalChunks === 'number' && data.totalChunks >= 1 ? Math.trunc(data.totalChunks) : 1;
    const rawPayload = data.payload;
    const payload =
      rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
        ? (rawPayload as Record<string, unknown>)
        : {};
    const rev = typeof data.syncRevision === 'number' ? data.syncRevision : 1;
    const docOrigin = typeof data.originClientId === 'string' ? data.originClientId : '';
    if (rev > maxRevision) {
      maxRevision = rev;
      if (docOrigin) {
        maxRevOriginClientId = docOrigin;
      }
    } else if (rev === maxRevision && docOrigin && (section === 'meta' || !maxRevOriginClientId)) {
      maxRevOriginClientId = docOrigin;
    }
    const sectionMap = bySection.get(section) || new Map();
    const existingEntry = sectionMap.get(chunkIndex);
    if (!existingEntry || rev >= existingEntry.syncRevision) {
      sectionMap.set(chunkIndex, { docId: d.id, chunkIndex, totalChunks, syncRevision: rev, payload });
    }
    bySection.set(section, sectionMap);
  }
  if (maxRevision === 0) maxRevision = 1;

  const completeness = evaluateSectionCompleteness(rawDocs);
  const sectionFieldCounts = extractSectionFieldCountsFromDocs(rawDocs);

  // Keep only active chunks bounded by chunk 0's totalChunks so any leftover tail chunks
  // never duplicate stale rows and never pollute active docIds or sectionTotalChunks.
  const activeChunksBySection = new Map<
    RinseSectionName,
    Array<{ chunkIndex: number; payload: Record<string, unknown> }>
  >();
  const sectionTotalChunks: Record<string, number> = {};
  const docIds: string[] = [];
  for (const [section, sectionMap] of bySection.entries()) {
    const entries = Array.from(sectionMap.values()).sort((a, b) => a.chunkIndex - b.chunkIndex);
    const chunk0 = entries.find((e) => e.chunkIndex === 0);
    const activeTotalChunks = chunk0 ? chunk0.totalChunks : Number.POSITIVE_INFINITY;
    const activeEntries = entries.filter((e) => e.chunkIndex < activeTotalChunks);
    sectionTotalChunks[section] = chunk0 ? chunk0.totalChunks : activeEntries.length;
    for (const e of activeEntries) {
      docIds.push(e.docId);
    }
    activeChunksBySection.set(
      section,
      activeEntries.map((e) => ({ chunkIndex: e.chunkIndex, payload: e.payload }))
    );
  }

  const partial: Partial<ErpState> = {
    syncRevision: maxRevision,
  };

  const metaChunks = activeChunksBySection.get('meta');
  if (metaChunks && metaChunks[0]) {
    const p = metaChunks[0].payload;
    if (typeof p.schemaVersion === 'number') partial.schemaVersion = p.schemaVersion;
    if (typeof p.lastUpdatedAt === 'string') partial.lastUpdatedAt = p.lastUpdatedAt;
    if (typeof p.lastUpdatedBy === 'string') partial.lastUpdatedBy = p.lastUpdatedBy;
    if (typeof p.openingBalancePromptDismissed === 'boolean') {
      partial.openingBalancePromptDismissed = p.openingBalancePromptDismissed;
    }
  }

  const settingsChunks = activeChunksBySection.get('settings');
  if (settingsChunks && settingsChunks[0]) {
    const p = settingsChunks[0].payload;
    if (p.settings) partial.settings = p.settings as ErpState['settings'];
    if (p.idFormats) partial.idFormats = p.idFormats as ErpState['idFormats'];
    if (p.openingBalance) partial.openingBalance = p.openingBalance as ErpState['openingBalance'];
  }

  const securityChunks = activeChunksBySection.get('security');
  if (securityChunks && securityChunks[0]) {
    const p = securityChunks[0].payload;
    if (Array.isArray(p.users)) partial.users = p.users as ErpState['users'];
    if (p.rolePermissions) partial.rolePermissions = p.rolePermissions as ErpState['rolePermissions'];
  }

  const catalogueChunks = activeChunksBySection.get('catalogue');
  if (catalogueChunks && catalogueChunks[0]) {
    const p = catalogueChunks[0].payload;
    if (Array.isArray(p.categories)) partial.categories = p.categories as ErpState['categories'];
    if (Array.isArray(p.products)) partial.products = p.products as ErpState['products'];
    if (Array.isArray(p.services)) partial.services = p.services as ErpState['services'];
    if (Array.isArray(p.prices)) partial.prices = p.prices as ErpState['prices'];
    if (Array.isArray(p.customerCustomPrices)) {
      partial.customerCustomPrices = p.customerCustomPrices as ErpState['customerCustomPrices'];
    }
    if (Array.isArray(p.deliveryOptions)) {
      partial.deliveryOptions = p.deliveryOptions as ErpState['deliveryOptions'];
    }
  }

  const customerChunks = activeChunksBySection.get('customers');
  if (customerChunks) {
    partial.customers = customerChunks.flatMap((c) =>
      Array.isArray(c.payload.items) ? (c.payload.items as ErpState['customers']) : []
    );
  }

  const corpChunks = activeChunksBySection.get('corporate');
  if (corpChunks) {
    if (corpChunks[0]) {
      if (Array.isArray(corpChunks[0].payload.corporateCustomers)) {
        partial.corporateCustomers = corpChunks[0].payload.corporateCustomers as ErpState['corporateCustomers'];
      }
      if (Array.isArray(corpChunks[0].payload.corporateRewashRecords)) {
        partial.corporateRewashRecords = corpChunks[0].payload.corporateRewashRecords as ErpState['corporateRewashRecords'];
      }
    }
    partial.corporateMovements = corpChunks.flatMap((c) =>
      Array.isArray(c.payload.corporateMovements)
        ? (c.payload.corporateMovements as ErpState['corporateMovements'])
        : []
    );
  }

  const orderChunks = activeChunksBySection.get('orders');
  if (orderChunks) {
    partial.orders = orderChunks.flatMap((c) =>
      Array.isArray(c.payload.items) ? (c.payload.items as ErpState['orders']) : []
    );
  }

  const invoiceChunks = activeChunksBySection.get('invoices');
  if (invoiceChunks) {
    partial.invoices = invoiceChunks.flatMap((c) =>
      Array.isArray(c.payload.items) ? (c.payload.items as ErpState['invoices']) : []
    );
  }

  const accountingChunks = activeChunksBySection.get('accounting');
  if (accountingChunks) {
    if (accountingChunks[0] && Array.isArray(accountingChunks[0].payload.accounts)) {
      partial.accounts = accountingChunks[0].payload.accounts as ErpState['accounts'];
    }
    partial.journalEntries = accountingChunks.flatMap((c) =>
      Array.isArray(c.payload.journalEntries)
        ? (c.payload.journalEntries as ErpState['journalEntries'])
        : []
    );
  }

  const inventoryChunks = activeChunksBySection.get('inventory');
  if (inventoryChunks) {
    if (inventoryChunks[0]) {
      if (Array.isArray(inventoryChunks[0].payload.suppliers)) {
        partial.suppliers = inventoryChunks[0].payload.suppliers as ErpState['suppliers'];
      }
      if (Array.isArray(inventoryChunks[0].payload.chemicals)) {
        partial.chemicals = inventoryChunks[0].payload.chemicals as ErpState['chemicals'];
      }
    }
    partial.stockMovements = inventoryChunks.flatMap((c) =>
      Array.isArray(c.payload.stockMovements)
        ? (c.payload.stockMovements as ErpState['stockMovements'])
        : []
    );
  }

  const employeeChunks = activeChunksBySection.get('employees');
  if (employeeChunks) {
    if (employeeChunks[0]) {
      if (Array.isArray(employeeChunks[0].payload.employees)) {
        partial.employees = employeeChunks[0].payload.employees as ErpState['employees'];
      }
      if (Array.isArray(employeeChunks[0].payload.staffFines)) {
        partial.staffFines = employeeChunks[0].payload.staffFines as ErpState['staffFines'];
      }
      if (Array.isArray(employeeChunks[0].payload.expenses)) {
        partial.expenses = employeeChunks[0].payload.expenses as ErpState['expenses'];
      }
    }
    partial.payrollRecords = employeeChunks.flatMap((c) =>
      Array.isArray(c.payload.payrollRecords)
        ? (c.payload.payrollRecords as ErpState['payrollRecords'])
        : []
    );
  }

  const taskChunks = activeChunksBySection.get('tasks');
  if (taskChunks) {
    if (taskChunks[0]) {
      if (Array.isArray(taskChunks[0].payload.tasks)) {
        partial.tasks = taskChunks[0].payload.tasks as ErpState['tasks'];
      }
      if (Array.isArray(taskChunks[0].payload.notificationRules)) {
        partial.notificationRules = taskChunks[0].payload
          .notificationRules as ErpState['notificationRules'];
      }
    }
    partial.notifications = taskChunks.flatMap((c) =>
      Array.isArray(c.payload.notifications)
        ? (c.payload.notifications as ErpState['notifications'])
        : []
    );
  }

  // Legacy `blackbox` documents are intentionally NOT loaded here; BlackBoxView loads them on demand.

  // Ensure settings & accounts exist before running migrateErpState
  const hydratedInput: Partial<ErpState> = {
    ...INITIAL_ERP_STATE,
    ...partial,
    settings: partial.settings || INITIAL_ERP_STATE.settings,
    accounts: partial.accounts || INITIAL_ERP_STATE.accounts,
  };

  const finalState = migrateErpState(hydratedInput);
  const { sectionHashes, businessJson } = serializeStateSectionHashes(finalState);
  const parsedUpdatedAt =
    typeof finalState.lastUpdatedAt === 'string' ? Date.parse(finalState.lastUpdatedAt) : NaN;
  const remoteUpdatedAtMs = Number.isFinite(parsedUpdatedAt) ? parsedUpdatedAt : 0;

  return {
    state: finalState,
    syncRevision: maxRevision,
    remoteUpdatedAtMs,
    originClientId: maxRevOriginClientId,
    docIds,
    sectionHashes,
    sectionTotalChunks,
    businessJson,
    isComplete: completeness.isComplete,
    loadedSections: completeness.loadedSections,
    missingSections: completeness.missingSections,
    incompleteSections: completeness.incompleteSections,
    sectionFieldCounts,
  };
}

const WORKSPACE_ACCESS_CACHE_KEY = scopeStorageKey('rinse_workspace_access_cache_v1');
const WORKSPACE_ACCESS_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes
const USER_PROFILE_SYNCED_KEY = scopeStorageKey('rinse_user_profile_synced_v1');

interface VerifiedProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  verifiedAtMs: number;
}

const inMemoryWorkspaceAccess = new Map<string, { context: WorkspaceContext; cachedAtMs: number }>();
const inMemoryVerifiedProfiles = new Map<string, VerifiedProfileRecord>();

function readVerifiedProfile(uid: string): VerifiedProfileRecord | null {
  const mem = inMemoryVerifiedProfiles.get(uid);
  if (mem) return mem;
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(USER_PROFILE_SYNCED_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VerifiedProfileRecord>;
    if (parsed && parsed.uid === uid && typeof parsed.email === 'string') {
      const rec: VerifiedProfileRecord = {
        uid: parsed.uid,
        email: parsed.email,
        displayName: typeof parsed.displayName === 'string' ? parsed.displayName : '',
        photoURL: typeof parsed.photoURL === 'string' ? parsed.photoURL : '',
        verifiedAtMs: typeof parsed.verifiedAtMs === 'number' ? parsed.verifiedAtMs : Date.now(),
      };
      inMemoryVerifiedProfiles.set(uid, rec);
      return rec;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeVerifiedProfile(record: VerifiedProfileRecord): void {
  inMemoryVerifiedProfiles.set(record.uid, record);
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(USER_PROFILE_SYNCED_KEY, JSON.stringify(record));
    }
  } catch {
    // ignore storage errors
  }
}

function readCachedWorkspaceAccess(uid: string): WorkspaceContext | null {
  const mem = inMemoryWorkspaceAccess.get(uid);
  if (mem && Date.now() - mem.cachedAtMs < WORKSPACE_ACCESS_CACHE_TTL_MS) {
    return mem.context;
  }
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(WORKSPACE_ACCESS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      uid?: string;
      context?: WorkspaceContext;
      cachedAtMs?: number;
    };
    if (
      parsed &&
      parsed.uid === uid &&
      parsed.context &&
      typeof parsed.cachedAtMs === 'number' &&
      Date.now() - parsed.cachedAtMs < WORKSPACE_ACCESS_CACHE_TTL_MS
    ) {
      inMemoryWorkspaceAccess.set(uid, { context: parsed.context, cachedAtMs: parsed.cachedAtMs });
      return parsed.context;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function writeCachedWorkspaceAccess(uid: string, context: WorkspaceContext): void {
  const cachedAtMs = Date.now();
  inMemoryWorkspaceAccess.set(uid, { context, cachedAtMs });
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(
        WORKSPACE_ACCESS_CACHE_KEY,
        JSON.stringify({ uid, context, cachedAtMs })
      );
    }
  } catch {
    // ignore storage errors
  }
}

/**
 * Ensures the signed-in Google user has a profile document and checks / initializes
 * workspace access using cache-first reads (30-min sessionStorage cache + IndexedDB cache)
 * without ever writing demo ERP records or burning daily read/write quota.
 */
export async function ensureWorkspaceAccess(
  user: User,
  opts?: { forceRefresh?: boolean }
): Promise<
  | { authorized: true; context: WorkspaceContext }
  | { authorized: false; reason: string; quotaExhausted?: boolean }
> {
  const email = (user.email || '').trim().toLowerCase();
  if (!user.emailVerified || !email) {
    return {
      authorized: false,
      reason: 'A verified Google email address is required for cloud sync.',
    };
  }

  const isBootstrappedAdmin = isBootstrappedAdminEmail(email, user.emailVerified);

  // Fast path: reuse verified workspace context from sessionStorage (saves 3–4 Firestore reads per reload)
  if (!opts?.forceRefresh) {
    const cachedCtx = readCachedWorkspaceAccess(user.uid);
    if (cachedCtx) {
      return { authorized: true, context: cachedCtx };
    }
  }

  const userDocPath = `${USERS_COLLECTION}/${user.uid}`;
  const wsPath = `${WORKSPACE_CONFIG_COLLECTION}/${WORKSPACE_PRIMARY_DOC}`;
  const wsRef = doc(db, WORKSPACE_CONFIG_COLLECTION, WORKSPACE_PRIMARY_DOC);

  // If daily quota is already known exhausted in this session, fall back to IndexedDB cache only
  if (isSessionQuotaExhausted()) {
    try {
      const cachedWs = await getDocFromCache(wsRef);
      if (cachedWs.exists()) {
        const rawWs = cachedWs.data();
        const fallbackCtx: WorkspaceContext = {
          ownerUid: String(rawWs.ownerUid || user.uid),
          memberUids: Array.isArray(rawWs.memberUids)
            ? rawWs.memberUids.map(String)
            : [user.uid],
          isAdmin: isBootstrappedAdmin || rawWs.ownerUid === user.uid,
          isBootstrappedAdmin,
        };
        return { authorized: true, context: fallbackCtx };
      }
    } catch {
      // no cached workspace doc
    }
    if (isBootstrappedAdmin) {
      return {
        authorized: true,
        context: {
          ownerUid: user.uid,
          memberUids: [user.uid],
          isAdmin: true,
          isBootstrappedAdmin: true,
        },
      };
    }
    return {
      authorized: false,
      quotaExhausted: true,
      reason: 'Daily database quota reached — resets at 2:00 PM BST. Working in offline mode.',
    };
  }

  // 1. Verify/upsert private user profile ONLY if not already verified locally OR email/displayName/photoURL changed.
  // Eliminates repeated getDoc/setDoc calls on users/{uid} across reloads, auth refreshes, and sync cycles.
  const nextDisplayName = (user.displayName || email.split('@')[0] || 'User').slice(0, 120);
  const nextPhotoUrl = user.photoURL ? user.photoURL.slice(0, 1000) : '';
  const prevVerified = readVerifiedProfile(user.uid);
  const profileAlreadySynced =
    !opts?.forceRefresh &&
    prevVerified !== null &&
    prevVerified.email === email &&
    prevVerified.displayName === nextDisplayName &&
    prevVerified.photoURL === nextPhotoUrl;

  if (!profileAlreadySynced) {
    try {
      const userRef = doc(db, USERS_COLLECTION, user.uid);
      let userSnap = null;
      if (!opts?.forceRefresh) {
        try {
          userSnap = await getDocFromCache(userRef);
        } catch {
          userSnap = null;
        }
      }
      if (!userSnap || !userSnap.exists()) {
        userSnap = await getDoc(userRef);
        if (!userSnap.exists()) {
          logFirestoreWrite('profile-create', userDocPath);
          await setDoc(userRef, {
            uid: user.uid,
            email,
            displayName: nextDisplayName,
            ...(nextPhotoUrl ? { photoURL: nextPhotoUrl } : {}),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const existingProfile = userSnap.data();
          const profileChanged =
            existingProfile.email !== email ||
            existingProfile.displayName !== nextDisplayName ||
            (existingProfile.photoURL || '') !== nextPhotoUrl;
          if (profileChanged) {
            logFirestoreWrite('profile-update', userDocPath);
            await updateDoc(userRef, {
              email,
              displayName: nextDisplayName,
              ...(nextPhotoUrl ? { photoURL: nextPhotoUrl } : {}),
              updatedAt: serverTimestamp(),
            });
          }
        }
      } else {
        const existingProfile = userSnap.data();
        const profileChanged =
          existingProfile.email !== email ||
          existingProfile.displayName !== nextDisplayName ||
          (existingProfile.photoURL || '') !== nextPhotoUrl;
        if (profileChanged) {
          logFirestoreWrite('profile-update', userDocPath);
          await updateDoc(userRef, {
            email,
            displayName: nextDisplayName,
            ...(nextPhotoUrl ? { photoURL: nextPhotoUrl } : {}),
            updatedAt: serverTimestamp(),
          });
        }
      }
      writeVerifiedProfile({
        uid: user.uid,
        email,
        displayName: nextDisplayName,
        photoURL: nextPhotoUrl,
        verifiedAtMs: Date.now(),
      });
    } catch (err) {
      if (isResourceExhaustedError(err)) {
        markSessionQuotaExhausted();
        console.warn(
          `[Rinse Sync] Quota exhausted updating ${userDocPath}; continuing in offline cache mode.`
        );
        if (isBootstrappedAdmin) {
          return {
            authorized: true,
            context: {
              ownerUid: user.uid,
              memberUids: [user.uid],
              isAdmin: true,
              isBootstrappedAdmin: true,
            },
          };
        }
        return {
          authorized: false,
          quotaExhausted: true,
          reason: 'Offline / Quota Limit – Changes Saved Locally',
        };
      }
      handleFirestoreError(err, OperationType.WRITE, userDocPath);
    }
  }

  // 2. Check or atomically bootstrap workspace_config/primary + admins/{uid} (cache-first)
  let wsData: {
    ownerUid: string;
    memberUids: string[];
  } | null = null;

  try {
    let wsSnap = null;
    if (!opts?.forceRefresh) {
      try {
        wsSnap = await getDocFromCache(wsRef);
      } catch {
        wsSnap = null;
      }
    }
    if (!wsSnap || !wsSnap.exists()) {
      wsSnap = await getDoc(wsRef);
    }

    if (!wsSnap.exists()) {
      // Atomic first-owner bootstrap (workspace_config/primary + admins/{uid})
      const batch = writeBatch(db);
      logFirestoreWrite('workspace-bootstrap', wsPath);
      batch.set(wsRef, {
        workspaceId: WORKSPACE_PRIMARY_DOC,
        ownerUid: user.uid,
        ownerEmail: email,
        memberUids: [user.uid],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const adminRef = doc(db, ADMINS_COLLECTION, user.uid);
      logFirestoreWrite('admin-bootstrap', `${ADMINS_COLLECTION}/${user.uid}`);
      batch.set(adminRef, {
        uid: user.uid,
        email,
        grantedBy: user.uid,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      const createdCtx: WorkspaceContext = {
        ownerUid: user.uid,
        memberUids: [user.uid],
        isAdmin: true,
        isBootstrappedAdmin,
      };
      writeCachedWorkspaceAccess(user.uid, createdCtx);
      return {
        authorized: true,
        context: createdCtx,
      };
    }

    const rawWs = wsSnap.data();
    wsData = {
      ownerUid: String(rawWs.ownerUid || ''),
      memberUids: Array.isArray(rawWs.memberUids) ? rawWs.memberUids.map(String) : [],
    };
  } catch (err) {
    const code = extractFirestoreErrorCode(err);
    if (code === 'resource-exhausted') {
      markSessionQuotaExhausted();
      if (isBootstrappedAdmin) {
        return {
          authorized: true,
          context: {
            ownerUid: user.uid,
            memberUids: [user.uid],
            isAdmin: true,
            isBootstrappedAdmin: true,
          },
        };
      }
      return {
        authorized: false,
        quotaExhausted: true,
        reason: 'Daily database quota reached — resets at 2:00 PM BST. Working in offline mode.',
      };
    }
    if (code === 'permission-denied') {
      return {
        authorized: false,
        reason: `Signed in as ${email}. This Google account is not yet authorized on this Rinse workspace. Ask the Business Owner to add "${email}" in Settings -> Cloud Team Access.`,
      };
    }
    handleFirestoreError(err, OperationType.GET, wsPath);
  }

  if (!wsData) {
    return {
      authorized: false,
      reason: 'Unable to load workspace configuration.',
    };
  }

  let isAdmin = isBootstrappedAdmin || wsData.ownerUid === user.uid;
  if (!isAdmin) {
    try {
      const adminSnap = await getDoc(doc(db, ADMINS_COLLECTION, user.uid));
      isAdmin = adminSnap.exists();
    } catch {
      isAdmin = false;
    }
  }

  let memberUids = Array.from(new Set(wsData.memberUids.filter(Boolean)));
  const alreadyMember = memberUids.includes(user.uid) || wsData.ownerUid === user.uid;

  if (!alreadyMember) {
    // Check if invited (or bootstrapped admin)
    let invited = isBootstrappedAdmin;
    if (!invited) {
      try {
        const inviteSnap = await getDoc(doc(db, INVITES_COLLECTION, email));
        invited = inviteSnap.exists();
      } catch {
        invited = false;
      }
    }

    if (!invited) {
      return {
        authorized: false,
        reason: `Signed in as ${email}. Ask the Business Owner to authorize "${email}" in Settings -> Cloud Team Access.`,
      };
    }

    // Enroll UID into workspace_config/primary and existing rinse_state docs
    memberUids = Array.from(new Set([...memberUids, user.uid])).slice(0, 50);
    try {
      logFirestoreWrite('workspace-enroll-member', wsPath);
      await updateDoc(doc(db, WORKSPACE_CONFIG_COLLECTION, WORKSPACE_PRIMARY_DOC), {
        memberUids,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, wsPath);
    }

    // Also update memberUids on known base rinse_state docs (if they exist) so onSnapshot query sees them
    try {
      const enrollBatch = writeBatch(db);
      let pendingOps = 0;
      for (const sec of NON_AUDIT_SECTIONS) {
        const ref = doc(db, RINSE_STATE_COLLECTION, sec);
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const d = snap.data();
          const currentMembers = Array.isArray(d.memberUids) ? d.memberUids.map(String) : [];
          if (!currentMembers.includes(user.uid)) {
            logFirestoreWrite('member-enroll', `${RINSE_STATE_COLLECTION}/${sec}`);
            enrollBatch.update(ref, {
              memberUids: Array.from(new Set([...currentMembers, user.uid])).slice(0, 50),
              updatedByUid: user.uid,
              updatedAt: serverTimestamp(),
            });
            pendingOps += 1;
          }
          const totalChunks = typeof d.totalChunks === 'number' ? d.totalChunks : 1;
          for (let i = 1; i < totalChunks; i += 1) {
            const chunkRef = doc(db, RINSE_STATE_COLLECTION, `${sec}__${i}`);
            const chunkSnap = await getDoc(chunkRef);
            if (chunkSnap.exists()) {
              const cd = chunkSnap.data();
              const cm = Array.isArray(cd.memberUids) ? cd.memberUids.map(String) : [];
              if (!cm.includes(user.uid)) {
                logFirestoreWrite('member-enroll', `${RINSE_STATE_COLLECTION}/${sec}__${i}`);
                enrollBatch.update(chunkRef, {
                  memberUids: Array.from(new Set([...cm, user.uid])).slice(0, 50),
                  updatedByUid: user.uid,
                  updatedAt: serverTimestamp(),
                });
                pendingOps += 1;
              }
            }
          }
        }
      }
      if (pendingOps > 0) {
        await enrollBatch.commit();
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, RINSE_STATE_COLLECTION);
    }
  }

  const finalCtx: WorkspaceContext = {
    ownerUid: wsData.ownerUid,
    memberUids: memberUids.length > 0 ? memberUids : [wsData.ownerUid || user.uid],
    isAdmin,
    isBootstrappedAdmin,
  };
  writeCachedWorkspaceAccess(user.uid, finalCtx);
  return {
    authorized: true,
    context: finalCtx,
  };
}

function withFirestoreTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return new Promise<T>((resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`${label} timed out after ${timeoutMs}ms.`) as Error & {
        code?: string;
      };
      err.code = 'deadline-exceeded';
      reject(err);
    }, timeoutMs);
    promise.then(
      (value) => {
        if (timer !== null) clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        if (timer !== null) clearTimeout(timer);
        reject(error);
      }
    );
  });
}

let consecutiveWriteTimeouts = 0;

export function recordWriteTimeoutFailure(): number {
  consecutiveWriteTimeouts += 1;
  // Timeouts are NOT quota errors — never call markSessionQuotaExhausted() here.
  return consecutiveWriteTimeouts;
}

export function resetWriteTimeoutFailures(): void {
  consecutiveWriteTimeouts = 0;
}

export interface TrackedListFieldSpec {
  section: RinseSectionName;
  docId: string;
  stateKey: keyof ErpState;
  payloadKey: string;
  label: string;
  chunked: boolean;
}

export const TRACKED_LIST_FIELDS: TrackedListFieldSpec[] = [
  { section: 'orders', docId: 'orders', stateKey: 'orders', payloadKey: 'items', label: 'Orders', chunked: true },
  { section: 'invoices', docId: 'invoices', stateKey: 'invoices', payloadKey: 'items', label: 'Invoices', chunked: true },
  { section: 'customers', docId: 'customers', stateKey: 'customers', payloadKey: 'items', label: 'Customers', chunked: true },
  { section: 'corporate', docId: 'corporate', stateKey: 'corporateCustomers', payloadKey: 'corporateCustomers', label: 'Corporate Customers', chunked: false },
  { section: 'corporate', docId: 'corporate', stateKey: 'corporateMovements', payloadKey: 'corporateMovements', label: 'Corporate Movements', chunked: true },
  { section: 'corporate', docId: 'corporate', stateKey: 'corporateRewashRecords', payloadKey: 'corporateRewashRecords', label: 'Corporate Rewash Records', chunked: false },
  { section: 'accounting', docId: 'accounting', stateKey: 'accounts', payloadKey: 'accounts', label: 'Chart of Accounts', chunked: false },
  { section: 'accounting', docId: 'accounting', stateKey: 'journalEntries', payloadKey: 'journalEntries', label: 'Journal Entries', chunked: true },
  { section: 'catalogue', docId: 'catalogue', stateKey: 'categories', payloadKey: 'categories', label: 'Categories', chunked: false },
  { section: 'catalogue', docId: 'catalogue', stateKey: 'products', payloadKey: 'products', label: 'Products', chunked: false },
  { section: 'catalogue', docId: 'catalogue', stateKey: 'services', payloadKey: 'services', label: 'Services', chunked: false },
  { section: 'catalogue', docId: 'catalogue', stateKey: 'prices', payloadKey: 'prices', label: 'Prices', chunked: false },
  { section: 'catalogue', docId: 'catalogue', stateKey: 'customerCustomPrices', payloadKey: 'customerCustomPrices', label: 'Custom Prices', chunked: false },
  { section: 'catalogue', docId: 'catalogue', stateKey: 'deliveryOptions', payloadKey: 'deliveryOptions', label: 'Delivery Options', chunked: false },
  { section: 'inventory', docId: 'inventory', stateKey: 'suppliers', payloadKey: 'suppliers', label: 'Suppliers', chunked: false },
  { section: 'inventory', docId: 'inventory', stateKey: 'chemicals', payloadKey: 'chemicals', label: 'Chemicals', chunked: false },
  { section: 'inventory', docId: 'inventory', stateKey: 'stockMovements', payloadKey: 'stockMovements', label: 'Stock Movements', chunked: true },
  { section: 'employees', docId: 'employees', stateKey: 'employees', payloadKey: 'employees', label: 'Employees', chunked: false },
  { section: 'employees', docId: 'employees', stateKey: 'payrollRecords', payloadKey: 'payrollRecords', label: 'Payroll Records', chunked: true },
  { section: 'employees', docId: 'employees', stateKey: 'staffFines', payloadKey: 'staffFines', label: 'Staff Fines', chunked: false },
  { section: 'employees', docId: 'employees', stateKey: 'expenses', payloadKey: 'expenses', label: 'Expenses', chunked: false },
  { section: 'tasks', docId: 'tasks', stateKey: 'tasks', payloadKey: 'tasks', label: 'Tasks', chunked: false },
  { section: 'security', docId: 'security', stateKey: 'users', payloadKey: 'users', label: 'Staff Accounts', chunked: false },
];

export function extractSectionFieldCountsFromState(state: Partial<ErpState>): SectionFieldCounts {
  const counts: SectionFieldCounts = {};
  for (const spec of TRACKED_LIST_FIELDS) {
    const val = state[spec.stateKey];
    counts[`${spec.section}:${spec.stateKey}`] = Array.isArray(val) ? val.length : 0;
  }
  return counts;
}

export function extractSectionFieldCountsFromDocs(
  rawDocs: Array<{ id: string; data: Record<string, unknown> }>
): SectionFieldCounts {
  const counts: SectionFieldCounts = {};
  const bySection = new Map<
    RinseSectionName,
    Array<{ chunkIndex: number; totalChunks: number; syncRevision: number; payload: Record<string, unknown> }>
  >();

  for (const d of rawDocs) {
    const section = d.data.section as RinseSectionName | undefined;
    if (!section || section === 'blackbox' || !NON_AUDIT_SECTIONS.includes(section)) continue;
    const chunkIndex = typeof d.data.chunkIndex === 'number' ? Math.trunc(d.data.chunkIndex) : 0;
    const totalChunks =
      typeof d.data.totalChunks === 'number' && d.data.totalChunks >= 1
        ? Math.trunc(d.data.totalChunks)
        : 1;
    const syncRevision = typeof d.data.syncRevision === 'number' ? d.data.syncRevision : 1;
    const payload =
      d.data.payload && typeof d.data.payload === 'object' && !Array.isArray(d.data.payload)
        ? (d.data.payload as Record<string, unknown>)
        : {};
    const list = bySection.get(section) || [];
    const existingIdx = list.findIndex((item) => item.chunkIndex === chunkIndex);
    if (existingIdx >= 0) {
      if (syncRevision >= list[existingIdx].syncRevision) {
        list[existingIdx] = { chunkIndex, totalChunks, syncRevision, payload };
      }
    } else {
      list.push({ chunkIndex, totalChunks, syncRevision, payload });
    }
    bySection.set(section, list);
  }

  for (const spec of TRACKED_LIST_FIELDS) {
    const chunks = bySection.get(spec.section);
    if (!chunks || chunks.length === 0) continue;
    chunks.sort((a, b) => a.chunkIndex - b.chunkIndex);
    const chunk0 = chunks.find((c) => c.chunkIndex === 0);
    if (!chunk0) continue;
    const active = chunks.filter((c) => c.chunkIndex < chunk0.totalChunks);
    if (spec.chunked) {
      let total = 0;
      for (const c of active) {
        const arr = c.payload[spec.payloadKey];
        if (Array.isArray(arr)) total += arr.length;
      }
      counts[`${spec.section}:${spec.stateKey}`] = total;
    } else {
      const arr = chunk0.payload[spec.payloadKey];
      if (Array.isArray(arr)) {
        counts[`${spec.section}:${spec.stateKey}`] = arr.length;
      }
    }
  }
  return counts;
}

/**
 * Verifies that every non-audit section (`NON_AUDIT_SECTIONS`) has chunk 0 AND
 * every chunk index in `0 .. chunk0.totalChunks - 1` loaded from Firestore.
 */
export function evaluateSectionCompleteness(
  rawDocs: Array<{ id: string; data: Record<string, unknown> }>
): SectionCompletenessReport {
  const bySection = new Map<
    RinseSectionName,
    Map<number, { totalChunks: number; syncRevision: number }>
  >();

  for (const d of rawDocs) {
    const data = d.data;
    const section = data.section as RinseSectionName | undefined;
    if (!section || section === 'blackbox' || !NON_AUDIT_SECTIONS.includes(section)) continue;
    const chunkIndex = typeof data.chunkIndex === 'number' ? Math.trunc(data.chunkIndex) : 0;
    const totalChunks =
      typeof data.totalChunks === 'number' && data.totalChunks >= 1
        ? Math.trunc(data.totalChunks)
        : 1;
    const syncRevision = typeof data.syncRevision === 'number' ? data.syncRevision : 1;
    const map = bySection.get(section) || new Map();
    const prev = map.get(chunkIndex);
    if (!prev || syncRevision >= prev.syncRevision) {
      map.set(chunkIndex, { totalChunks, syncRevision });
    }
    bySection.set(section, map);
  }

  const loadedSections: RinseSectionName[] = [];
  const missingSections: RinseSectionName[] = [];
  const incompleteSections: IncompleteSectionInfo[] = [];

  for (const section of NON_AUDIT_SECTIONS) {
    const map = bySection.get(section);
    if (!map || map.size === 0) {
      missingSections.push(section);
      continue;
    }
    const chunk0 = map.get(0);
    if (!chunk0) {
      const maxExpected = Math.max(...Array.from(map.values()).map((v) => v.totalChunks), map.size);
      incompleteSections.push({
        section,
        expectedChunks: maxExpected,
        loadedChunks: map.size,
        missingChunkZero: true,
      });
      continue;
    }
    let presentCount = 0;
    for (let i = 0; i < chunk0.totalChunks; i += 1) {
      if (map.has(i)) presentCount += 1;
    }
    if (presentCount < chunk0.totalChunks) {
      incompleteSections.push({
        section,
        expectedChunks: chunk0.totalChunks,
        loadedChunks: presentCount,
        missingChunkZero: false,
      });
      continue;
    }
    loadedSections.push(section);
  }

  return {
    isComplete: missingSections.length === 0 && incompleteSections.length === 0,
    loadedSections,
    missingSections,
    incompleteSections,
  };
}

/**
 * Detects any tracked list field that previously had > 0 records and would now
 * be overwritten with 0 records.
 */
export function detectEmptiedSections(params: {
  nextState: Partial<ErpState>;
  previousCounts?: SectionFieldCounts;
  confirmedKeys?: ReadonlySet<string> | string[];
}): EmptiedSectionWarning[] {
  const { nextState, previousCounts, confirmedKeys } = params;
  if (!previousCounts) return [];
  const confirmedSet =
    confirmedKeys instanceof Set
      ? confirmedKeys
      : Array.isArray(confirmedKeys)
        ? new Set(confirmedKeys)
        : null;

  const warnings: EmptiedSectionWarning[] = [];
  for (const spec of TRACKED_LIST_FIELDS) {
    const key = `${spec.section}:${spec.stateKey}`;
    const prevCount = previousCounts[key];
    if (typeof prevCount !== 'number' || prevCount <= 0) continue;
    const nextVal = nextState[spec.stateKey];
    const nextCount = Array.isArray(nextVal) ? nextVal.length : 0;
    if (nextCount === 0) {
      if (confirmedSet && confirmedSet.has(key)) continue;
      warnings.push({
        section: spec.section,
        field: String(spec.stateKey),
        key,
        label: spec.label,
        previousCount: prevCount,
        nextCount: 0,
      });
    }
  }
  return warnings;
}

export type CloudWriteSafetyResult =
  | { allowed: true }
  | {
      allowed: false;
      reason: 'partial-load-blocked' | 'empty-state-blocked' | 'would-empty-section';
      message: string;
      emptiedSections?: EmptiedSectionWarning[];
    };

/**
 * Pure safety gate executed before any cloud write to `rinse_state`.
 * Blocks writes from empty/default shells, blocks writes before all sections
 * have loaded from the server, and refuses to replace non-empty sections
 * with empty ones unless a verified admin explicitly confirms.
 */
export function evaluateCloudWriteSafety(params: {
  allSectionsLoadedFromServer: boolean;
  serverConfirmedEmptyDatabase?: boolean;
  allowFirstMigrationOrRestoreOnEmptyDb?: boolean;
  nextState: Partial<ErpState>;
  previousCounts?: SectionFieldCounts;
  isAdmin?: boolean;
  adminConfirmedEmptySections?: boolean;
  confirmedEmptyKeys?: ReadonlySet<string> | string[];
}): CloudWriteSafetyResult {
  const {
    allSectionsLoadedFromServer,
    serverConfirmedEmptyDatabase = false,
    allowFirstMigrationOrRestoreOnEmptyDb = false,
    nextState,
    previousCounts,
    isAdmin = false,
    adminConfirmedEmptySections = false,
    confirmedEmptyKeys,
  } = params;

  const canWriteOnConfirmedEmptyDb =
    serverConfirmedEmptyDatabase && allowFirstMigrationOrRestoreOnEmptyDb;

  if (!allSectionsLoadedFromServer && !canWriteOnConfirmedEmptyDb) {
    return {
      allowed: false,
      reason: 'partial-load-blocked',
      message:
        'Cloud sync is paused until all sections have finished loading from the server. Your edits are saved safely on this device.',
    };
  }

  if (serverConfirmedEmptyDatabase && !hasRealBusinessRecords(nextState)) {
    return {
      allowed: false,
      reason: 'empty-state-blocked',
      message:
        'Refused to upload an empty default workspace to cloud storage.',
    };
  }

  const emptied = detectEmptiedSections({
    nextState,
    previousCounts,
    confirmedKeys: isAdmin && adminConfirmedEmptySections ? confirmedEmptyKeys : undefined,
  });

  if (emptied.length > 0 && !(isAdmin && adminConfirmedEmptySections && !confirmedEmptyKeys)) {
    const names = emptied.map((w) => `${w.label} (${w.previousCount} -> 0)`).join(', ');
    return {
      allowed: false,
      reason: 'would-empty-section',
      message: isAdmin
        ? `Blocked overwriting non-empty cloud section(s) with empty data: ${names}. Admin confirmation required.`
        : `Blocked overwriting non-empty cloud section(s) with empty data: ${names}. Ask a verified Admin to confirm.`,
      emptiedSections: emptied,
    };
  }

  return { allowed: true };
}

export function evaluateRevisionGuard(params: {
  metaExists: boolean;
  liveRemoteRev: number;
  localBaseRevision?: number;
  targetRevision: number;
}): { allowed: true } | { allowed: false; remoteRevision: number } {
  const { metaExists, liveRemoteRev, localBaseRevision, targetRevision } = params;
  if (!metaExists) {
    return { allowed: true };
  }
  const safeTarget = Math.max(1, Math.trunc(targetRevision));
  const safeRemote = Math.max(0, Math.trunc(liveRemoteRev));
  if (
    safeRemote >= safeTarget ||
    (typeof localBaseRevision === 'number' && safeRemote > Math.trunc(localBaseRevision))
  ) {
    return { allowed: false, remoteRevision: safeRemote };
  }
  return { allowed: true };
}

export function isLegacyBlackBoxDocId(docId: string): boolean {
  return docId === 'blackbox' || docId.startsWith('blackbox__');
}

export function buildAtomicWriteOps(params: {
  serializedDocs: SerializedSectionDoc[];
  sectionHashes: Record<string, string>;
  knownDocIds: string[];
  lastSyncedDocs?: Record<string, string>;
  lastSyncedTotalChunks?: Record<string, number>;
  forceAll: boolean;
  blackBoxModified?: boolean;
}): {
  docsToWrite: SerializedSectionDoc[];
  staleDocIds: string[];
  finalDocIds: string[];
} {
  const {
    serializedDocs,
    sectionHashes,
    knownDocIds,
    lastSyncedDocs,
    lastSyncedTotalChunks,
    forceAll,
  } = params;
  // Hard invariant: never write or delete any legacy rinse_state/blackbox* document.
  const nonAuditDocs = serializedDocs.filter(
    (d) => d.section !== 'blackbox' && !isLegacyBlackBoxDocId(d.docId)
  );
  const nextDocIds = nonAuditDocs.map((d) => d.docId);
  const nextDocIdSet = new Set(nextDocIds);

  // Count previous active chunks from lastSyncedDocs (NOT knownDocIds, which can include
  // archived leftover tail chunks after shrinkage) AND compare against the server's
  // last-known chunk-0 totalChunks when available.
  const prevHashChunkCounts = new Map<string, number>();
  if (lastSyncedDocs) {
    for (const id of Object.keys(lastSyncedDocs)) {
      if (isLegacyBlackBoxDocId(id)) continue;
      const sec = id.split('__')[0];
      prevHashChunkCounts.set(sec, (prevHashChunkCounts.get(sec) || 0) + 1);
    }
  }
  const prevKnownChunkCounts = new Map<string, number>();
  for (const id of knownDocIds) {
    if (isLegacyBlackBoxDocId(id)) continue;
    const sec = id.split('__')[0];
    prevKnownChunkCounts.set(sec, (prevKnownChunkCounts.get(sec) || 0) + 1);
  }
  const nextChunkCounts = new Map<string, number>();
  for (const d of nonAuditDocs) {
    nextChunkCounts.set(d.section, Math.max(nextChunkCounts.get(d.section) || 0, Math.trunc(d.totalChunks)));
  }

  // Detect any non-audit section whose chunk count changed (up or down) since the last sync/restart.
  const chunkCountChangedSections = new Set<string>();
  if (lastSyncedDocs) {
    for (const [sec, nextCount] of nextChunkCounts.entries()) {
      const prevHashCount = prevHashChunkCounts.get(sec) || 0;
      const prevServerTotal =
        lastSyncedTotalChunks && typeof lastSyncedTotalChunks[sec] === 'number'
          ? Math.trunc(lastSyncedTotalChunks[sec])
          : undefined;
      if (prevHashCount !== nextCount || (prevServerTotal !== undefined && prevServerTotal !== nextCount)) {
        chunkCountChangedSections.add(sec);
      }
    }
  }

  const changedDocs = nonAuditDocs.filter((item) => {
    if (forceAll || !lastSyncedDocs) return true;
    if (lastSyncedDocs[item.docId] !== sectionHashes[item.docId]) return true;
    // Whenever a section's chunk count changes (growth, shrink, or regrowth over leftovers),
    // ALWAYS rewrite chunk 0 in the same transaction so chunk 0 carries the new totalChunks.
    if (item.chunkIndex === 0 && chunkCountChangedSections.has(item.section)) return true;
    // On regrowth over previously inactive chunks, ensure any chunk at or above the prior
    // server totalChunks is also rewritten with the current syncRevision and payload.
    const prevServerTotal =
      lastSyncedTotalChunks && typeof lastSyncedTotalChunks[item.section] === 'number'
        ? Math.trunc(lastSyncedTotalChunks[item.section])
        : undefined;
    if (prevServerTotal !== undefined && item.chunkIndex >= prevServerTotal) return true;
    return false;
  });

  // Only report overflow chunk cleanup for a non-audit section that was actually modified
  // in this write AND strictly shrunk in chunk count. Never delete or rewrite blackbox* docs!
  const modifiedSections = new Set([
    ...changedDocs.map((d) => d.section),
    ...Array.from(chunkCountChangedSections),
  ]);

  const staleDocIds = knownDocIds.filter((id) => {
    if (isLegacyBlackBoxDocId(id)) return false;
    if (nextDocIdSet.has(id)) return false;
    const sec = id.split('__')[0] as RinseSectionName;
    if (sec === 'blackbox') return false;
    const prevCount = prevKnownChunkCounts.get(sec) || 0;
    const nextCount = nextChunkCounts.get(sec) || 0;
    if (prevCount <= nextCount) return false;
    return modifiedSections.has(sec);
  });

  // Always include `meta` whenever any doc is written or deleted so meta.syncRevision
  // advances atomically inside the Firestore transaction (even though lastUpdatedAt /
  // lastUpdatedBy are excluded from the content hash).
  let docsToWrite = changedDocs;
  if (docsToWrite.length > 0 || staleDocIds.length > 0) {
    const hasMeta = docsToWrite.some((d) => d.docId === 'meta');
    if (!hasMeta) {
      const metaDoc = nonAuditDocs.find((d) => d.docId === 'meta');
      if (metaDoc) {
        docsToWrite = [metaDoc, ...docsToWrite];
      }
    }
  }

  const staleDocIdSet = new Set(staleDocIds);
  // Preserve references to untouched non-audit doc IDs without ever tracking/touching legacy blackbox* docs
  const finalDocIds = Array.from(
    new Set([
      ...nextDocIds,
      ...knownDocIds.filter((id) => !isLegacyBlackBoxDocId(id) && !staleDocIdSet.has(id)),
    ])
  );

  return { docsToWrite, staleDocIds, finalDocIds };
}

const MAX_AUDIT_FIELD_JSON_CHARS = 8_000;
const MAX_AUDIT_CHANGED_KEYS = 80;

function trimForAuditJson(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    return value.length > MAX_AUDIT_FIELD_JSON_CHARS
      ? `${value.slice(0, MAX_AUDIT_FIELD_JSON_CHARS)}…[truncated]`
      : value;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : 0;
  }
  if (typeof value === 'boolean') return value;
  const cleaned = stripUndefinedDeep(value);
  try {
    const serialized = JSON.stringify(cleaned);
    if (serialized.length <= MAX_AUDIT_FIELD_JSON_CHARS) {
      return cleaned;
    }
    return `${serialized.slice(0, MAX_AUDIT_FIELD_JSON_CHARS)}…[truncated]`;
  } catch {
    return String(value).slice(0, 500);
  }
}

function stableEqualsForAudit(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== typeof b) return false;
  try {
    return JSON.stringify(stripUndefinedDeep(a)) === JSON.stringify(stripUndefinedDeep(b));
  } catch {
    return false;
  }
}

/**
 * Computes ONLY the changed fields between `beforeValue` and `afterValue` so each
 * `rinse_audit` document stays compact and never stores redundant unchanged data.
 */
export function extractChangedFields(
  beforeValue: unknown,
  afterValue: unknown
): {
  changedKeys: string[];
  beforeDiff: Record<string, unknown>;
  afterDiff: Record<string, unknown>;
} {
  const isPlainObj = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

  const beforeDiff: Record<string, unknown> = {};
  const afterDiff: Record<string, unknown> = {};
  const changedKeys: string[] = [];

  if (isPlainObj(beforeValue) && isPlainObj(afterValue)) {
    const allKeys = Array.from(
      new Set([...Object.keys(beforeValue), ...Object.keys(afterValue)])
    ).sort();
    for (const key of allKeys) {
      const bVal = beforeValue[key];
      const aVal = afterValue[key];
      if (!stableEqualsForAudit(bVal, aVal)) {
        if (changedKeys.length >= MAX_AUDIT_CHANGED_KEYS) break;
        changedKeys.push(key);
        if (bVal !== undefined) beforeDiff[key] = trimForAuditJson(bVal);
        if (aVal !== undefined) afterDiff[key] = trimForAuditJson(aVal);
      }
    }
    return { changedKeys, beforeDiff, afterDiff };
  }

  if (beforeValue === undefined && isPlainObj(afterValue)) {
    const keys = Object.keys(afterValue).sort().slice(0, MAX_AUDIT_CHANGED_KEYS);
    for (const key of keys) {
      if (afterValue[key] !== undefined) {
        changedKeys.push(key);
        afterDiff[key] = trimForAuditJson(afterValue[key]);
      }
    }
    return { changedKeys, beforeDiff, afterDiff };
  }

  if (isPlainObj(beforeValue) && afterValue === undefined) {
    const keys = Object.keys(beforeValue).sort().slice(0, MAX_AUDIT_CHANGED_KEYS);
    for (const key of keys) {
      if (beforeValue[key] !== undefined) {
        changedKeys.push(key);
        beforeDiff[key] = trimForAuditJson(beforeValue[key]);
      }
    }
    return { changedKeys, beforeDiff, afterDiff };
  }

  if (!stableEqualsForAudit(beforeValue, afterValue)) {
    changedKeys.push('value');
    if (beforeValue !== undefined) beforeDiff.value = trimForAuditJson(beforeValue);
    if (afterValue !== undefined) afterDiff.value = trimForAuditJson(afterValue);
  }
  return { changedKeys, beforeDiff, afterDiff };
}

/**
 * Deterministic Firestore document ID for a BlackBoxEvent so retries and device-only
 * uploads are strictly idempotent and duplicate-free.
 */
export function computeAuditDocId(eventId: string): string {
  const cleaned = String(eventId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned) return cleaned;
  return `BB_${Date.now().toString(36)}`;
}

/**
 * Returns events present in `nextEvents` that did not exist in `prevEvents` (preserving order).
 */
export function extractNewAuditEvents(
  prevEvents: BlackBoxEvent[],
  nextEvents: BlackBoxEvent[]
): BlackBoxEvent[] {
  if (!Array.isArray(nextEvents) || nextEvents.length === 0) return [];
  const prevIds = new Set((prevEvents || []).map((e) => e.id));
  const seen = new Set<string>();
  const added: BlackBoxEvent[] = [];
  for (const ev of nextEvents) {
    if (!ev || !ev.id || prevIds.has(ev.id) || seen.has(ev.id)) continue;
    seen.add(ev.id);
    added.push(ev);
  }
  return added;
}

/**
 * Deduplicates multiple audit event lists by `id` and sorts newest-first by `timestamp`.
 */
export function mergeAuditEventLists(...lists: Array<BlackBoxEvent[] | undefined>): BlackBoxEvent[] {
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

export interface RinseAuditDocPayload {
  eventId: string;
  timestamp: string;
  timestampMs: number;
  user: string;
  role: string;
  action: string;
  module: string;
  recordId: string;
  summary: string;
  integrityHash: string;
  changedKeys: string[];
  beforeDiff: Record<string, unknown>;
  afterDiff: Record<string, unknown>;
  ownerUid: string;
  memberUids: string[];
  createdByUid: string;
  createdAt: unknown;
}

export function buildRinseAuditDocData(params: {
  event: BlackBoxEvent;
  ownerUid: string;
  memberUids: string[];
  createdByUid: string;
  createdAtValue?: unknown;
}): RinseAuditDocPayload {
  const { event, ownerUid, memberUids, createdByUid, createdAtValue } = params;
  const parsedMs = Date.parse(event.timestamp || '');
  const timestampMs = Number.isFinite(parsedMs) && parsedMs >= 0 ? Math.trunc(parsedMs) : Date.now();
  const safeMemberUids = Array.from(
    new Set([ownerUid, ...memberUids, createdByUid].filter(Boolean))
  ).slice(0, 50);
  const { changedKeys, beforeDiff, afterDiff } = extractChangedFields(
    event.beforeValue,
    event.afterValue
  );

  return {
    eventId: String(event.id || '').slice(0, 128),
    timestamp: String(event.timestamp || new Date(timestampMs).toISOString()).slice(0, 64),
    timestampMs,
    user: String(event.user || 'Unknown').slice(0, 120),
    role: String(event.role || 'Staff').slice(0, 40),
    action: String(event.action || 'UPDATE').slice(0, 120),
    module: String(event.module || 'System').slice(0, 80),
    recordId: String(event.recordId || '').slice(0, 128),
    summary: String(event.summary || '').slice(0, 2000),
    integrityHash: String(event.integrityHash || '').slice(0, 64),
    changedKeys,
    beforeDiff: stripUndefinedDeep(beforeDiff),
    afterDiff: stripUndefinedDeep(afterDiff),
    ownerUid: normalizeId(ownerUid),
    memberUids: safeMemberUids,
    createdByUid: normalizeId(createdByUid),
    createdAt: createdAtValue !== undefined ? createdAtValue : serverTimestamp(),
  };
}

/**
 * Pure helper returning the audit document write operations for a sync commit.
 * Deduplicates by event ID and stores only changed fields per event.
 */
export function buildAuditWriteOps(params: {
  events: BlackBoxEvent[];
  ownerUid: string;
  memberUids: string[];
  createdByUid: string;
  createdAtValue?: unknown;
}): Array<{ docId: string; eventId: string; data: RinseAuditDocPayload }> {
  const seen = new Set<string>();
  const ops: Array<{ docId: string; eventId: string; data: RinseAuditDocPayload }> = [];
  for (const event of params.events || []) {
    if (!event || !event.id) continue;
    const docId = computeAuditDocId(event.id);
    if (seen.has(docId)) continue;
    seen.add(docId);
    ops.push({
      docId,
      eventId: event.id,
      data: buildRinseAuditDocData({
        event,
        ownerUid: params.ownerUid,
        memberUids: params.memberUids,
        createdByUid: params.createdByUid,
        createdAtValue: params.createdAtValue,
      }),
    });
  }
  return ops;
}

/**
 * Pure query descriptor used by startup cache load, one-shot server load, and onSnapshot
 * so both runtime code and unit tests guarantee zero audit documents are queried.
 */
export function describeNonAuditRinseStateQuery(isBootstrappedAdmin: boolean, uid?: string): {
  collection: string;
  includedSections: RinseSectionName[];
  excludesBlackbox: boolean;
  excludesRinseAudit: boolean;
  memberUidFilter: string | null;
} {
  return {
    collection: RINSE_STATE_COLLECTION,
    includedSections: [...NON_AUDIT_SECTIONS],
    excludesBlackbox: !NON_AUDIT_SECTIONS.includes('blackbox'),
    excludesRinseAudit: true,
    memberUidFilter: isBootstrappedAdmin ? null : uid || null,
  };
}

function buildNonAuditRinseStateQuery(user: User, workspace: WorkspaceContext) {
  const colRef = collection(db, RINSE_STATE_COLLECTION);
  const sectionFilter = where('section', 'in', NON_AUDIT_SECTIONS);
  return workspace.isBootstrappedAdmin
    ? query(colRef, sectionFilter)
    : query(colRef, where('memberUids', 'array-contains', user.uid), sectionFilter);
}

/**
 * Atomically writes changed partitioned rinse_state documents AND `meta` inside a
 * Firestore transaction (`runTransaction`).
 * - Reads `meta.syncRevision` directly from the server inside the transaction (NEVER falls back to cache).
 * - Aborts with `{ abortedReason: 'stale-revision', remoteRevision }` if server is newer than `localBaseRevision`.
 * - Enforces a business-hash kill-switch (never writes unless computeBusinessStateHash differs from lastSyncedJson).
 * - Always writes `meta` atomically alongside changed docs so `meta.syncRevision` always advances.
 * - Only cleans up overflow chunks for a section that was actually modified and strictly shrunk in chunk count.
 * - Never attaches blackbox__* cleanup-chunk deletes to unrelated edits (e.g., customers or settings).
 */
export async function uploadPendingAuditEvents(params: {
  events: BlackBoxEvent[];
  user: User;
  workspace: WorkspaceContext;
  reason?: string;
}): Promise<{
  confirmedAuditEventIds: string[];
  writtenCount: number;
  skippedDuplicateCount: number;
  quotaExhausted?: boolean;
}> {
  const { events, user, workspace, reason = 'audit-upload' } = params;
  if (!Array.isArray(events) || events.length === 0) {
    return { confirmedAuditEventIds: [], writtenCount: 0, skippedDuplicateCount: 0 };
  }
  if (isSessionQuotaExhausted()) {
    return {
      confirmedAuditEventIds: [],
      writtenCount: 0,
      skippedDuplicateCount: 0,
      quotaExhausted: true,
    };
  }

  const auditOps = buildAuditWriteOps({
    events,
    ownerUid: workspace.ownerUid,
    memberUids: workspace.memberUids,
    createdByUid: user.uid,
  });

  if (auditOps.length === 0) {
    return { confirmedAuditEventIds: [], writtenCount: 0, skippedDuplicateCount: 0 };
  }

  const confirmedAuditEventIds: string[] = [];
  let writtenCount = 0;
  let skippedDuplicateCount = 0;
  const CHUNK_SIZE = 50;

  try {
    for (let i = 0; i < auditOps.length; i += CHUNK_SIZE) {
      const slice = auditOps.slice(i, i + CHUNK_SIZE);
      const txStats = await runTransaction(db, async (transaction) => {
        // Read all target docs BEFORE writing so append-only rules never hit `update`
        const existingChecks = await Promise.all(
          slice.map((op) => transaction.get(doc(db, RINSE_AUDIT_COLLECTION, op.docId)))
        );
        let localWritten = 0;
        let localSkipped = 0;
        for (let idx = 0; idx < slice.length; idx += 1) {
          const op = slice[idx];
          const snap = existingChecks[idx];
          if (snap.exists()) {
            localSkipped += 1;
            continue;
          }
          logFirestoreWrite(reason, `${RINSE_AUDIT_COLLECTION}/${op.docId}`);
          transaction.set(doc(db, RINSE_AUDIT_COLLECTION, op.docId), op.data);
          localWritten += 1;
        }
        return { localWritten, localSkipped };
      });
      writtenCount += txStats.localWritten;
      skippedDuplicateCount += txStats.localSkipped;
      for (const op of slice) {
        confirmedAuditEventIds.push(op.eventId);
      }
    }
    resetWriteTimeoutFailures();
  } catch (err) {
    if (isResourceExhaustedError(err)) {
      markSessionQuotaExhausted();
    } else if (extractFirestoreErrorCode(err) === 'deadline-exceeded') {
      recordWriteTimeoutFailure();
    }
    handleFirestoreError(err, OperationType.WRITE, RINSE_AUDIT_COLLECTION);
  }

  return { confirmedAuditEventIds, writtenCount, skippedDuplicateCount };
}

/**
 * Atomically writes changed partitioned rinse_state documents, `meta`, AND any new
 * `rinse_audit` document(s) inside a single Firestore transaction (`runTransaction`).
 * - Reads `meta.syncRevision` and target audit refs directly from the server inside the transaction.
 * - Aborts with `{ abortedReason: 'stale-revision', remoteRevision }` if server is newer than `localBaseRevision`.
 * - Enforces a business-hash kill-switch (never writes rinse_state unless business hash differs).
 * - If only device-only audit entries are pending (no business changes), writes ONLY `rinse_audit` docs.
 * - NEVER writes or deletes any legacy `rinse_state/blackbox*` document.
 */
export async function saveStateToFirestoreBatch(params: {
  state: ErpState;
  user: User;
  workspace: WorkspaceContext;
  syncRevision: number;
  localBaseRevision?: number;
  remoteSyncRevision?: number;
  originClientId: string;
  knownDocIds?: string[];
  lastSyncedDocs?: Record<string, string>;
  lastSyncedTotalChunks?: Record<string, number>;
  lastSyncedJson?: string;
  forceAll?: boolean;
  blackBoxModified?: boolean;
  pendingAuditEvents?: BlackBoxEvent[];
  reason?: string;
  allSectionsLoadedFromServer?: boolean;
  serverConfirmedEmptyDatabase?: boolean;
  previousSectionCounts?: SectionFieldCounts;
  adminConfirmedEmptySections?: boolean;
  confirmedEmptyKeys?: ReadonlySet<string> | string[];
}): Promise<{
  docIds: string[];
  sectionHashes: Record<string, string>;
  sectionTotalChunks: Record<string, number>;
  businessJson: string;
  writtenCount: number;
  auditWrittenCount: number;
  confirmedAuditEventIds: string[];
  isServerConfirmedWrite: boolean;
  abortedReason?:
    | 'unchanged-hash'
    | 'not-synced-yet'
    | 'stale-revision'
    | 'quota-exhausted'
    | 'partial-load-blocked'
    | 'empty-state-blocked'
    | 'would-empty-section';
  remoteRevision?: number;
  emptiedSections?: EmptiedSectionWarning[];
}> {
  const {
    state,
    user,
    workspace,
    syncRevision,
    localBaseRevision,
    remoteSyncRevision,
    originClientId,
    knownDocIds = [],
    lastSyncedDocs,
    lastSyncedTotalChunks,
    lastSyncedJson,
    forceAll = false,
    pendingAuditEvents = [],
    reason = 'user-edit',
    allSectionsLoadedFromServer,
    serverConfirmedEmptyDatabase = false,
    previousSectionCounts,
    adminConfirmedEmptySections = false,
    confirmedEmptyKeys,
  } = params;
  const {
    docs: serializedDocs,
    sectionHashes,
    sectionTotalChunks,
    businessJson,
  } = serializeStateSectionHashes(state);

  const allowEmptyOverwrite = Boolean(workspace.isAdmin && adminConfirmedEmptySections);

  // Kill-switch #0a: block writes from partial loads, empty default shells, or emptied sections
  if (typeof allSectionsLoadedFromServer === 'boolean' || previousSectionCounts) {
    const safety = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: allSectionsLoadedFromServer ?? true,
      serverConfirmedEmptyDatabase,
      allowFirstMigrationOrRestoreOnEmptyDb: forceAll,
      nextState: state,
      previousCounts: previousSectionCounts,
      isAdmin: workspace.isAdmin,
      adminConfirmedEmptySections: allowEmptyOverwrite,
      confirmedEmptyKeys,
    });
    if (!safety.allowed) {
      return {
        docIds: knownDocIds.filter((id) => !isLegacyBlackBoxDocId(id)),
        sectionHashes: lastSyncedDocs || sectionHashes,
        sectionTotalChunks: lastSyncedTotalChunks || sectionTotalChunks,
        businessJson,
        writtenCount: 0,
        auditWrittenCount: 0,
        confirmedAuditEventIds: [],
        isServerConfirmedWrite: false,
        abortedReason: safety.reason,
        emptiedSections: safety.emptiedSections,
      };
    }
  }

  // Kill-switch #0: if session quota circuit breaker is tripped (real resource-exhausted only), stop immediately
  if (isSessionQuotaExhausted()) {
    return {
      docIds: knownDocIds.filter((id) => !isLegacyBlackBoxDocId(id)),
      sectionHashes: lastSyncedDocs || sectionHashes,
      sectionTotalChunks: lastSyncedTotalChunks || sectionTotalChunks,
      businessJson,
      writtenCount: 0,
      auditWrittenCount: 0,
      confirmedAuditEventIds: [],
      isServerConfirmedWrite: false,
      abortedReason: 'quota-exhausted',
    };
  }

  const auditOps = buildAuditWriteOps({
    events: pendingAuditEvents,
    ownerUid: workspace.ownerUid,
    memberUids: workspace.memberUids,
    createdByUid: user.uid,
  });

  // Kill-switch #1: never allow a rinse_state write unless business state hash differs from lastSyncedJsonRef
  if (!forceAll) {
    if (!lastSyncedJson) {
      return {
        docIds: knownDocIds.filter((id) => !isLegacyBlackBoxDocId(id)),
        sectionHashes: lastSyncedDocs || sectionHashes,
        sectionTotalChunks: lastSyncedTotalChunks || sectionTotalChunks,
        businessJson,
        writtenCount: 0,
        auditWrittenCount: 0,
        confirmedAuditEventIds: [],
        isServerConfirmedWrite: false,
        abortedReason: 'not-synced-yet',
      };
    }
    if (businessJson === lastSyncedJson) {
      // No business section changed — still flush any device-only audit entries to rinse_audit!
      if (auditOps.length > 0) {
        const auditRes = await uploadPendingAuditEvents({
          events: pendingAuditEvents,
          user,
          workspace,
          reason: `${reason}:audit-only`,
        });
        return {
          docIds: knownDocIds.filter((id) => !isLegacyBlackBoxDocId(id)),
          sectionHashes: lastSyncedDocs || sectionHashes,
          sectionTotalChunks: lastSyncedTotalChunks || sectionTotalChunks,
          businessJson,
          writtenCount: auditRes.writtenCount,
          auditWrittenCount: auditRes.writtenCount,
          confirmedAuditEventIds: auditRes.confirmedAuditEventIds,
          isServerConfirmedWrite: auditRes.confirmedAuditEventIds.length > 0,
          abortedReason: auditRes.quotaExhausted ? 'quota-exhausted' : 'unchanged-hash',
        };
      }
      return {
        docIds: knownDocIds.filter((id) => !isLegacyBlackBoxDocId(id)),
        sectionHashes: lastSyncedDocs || sectionHashes,
        sectionTotalChunks: lastSyncedTotalChunks || sectionTotalChunks,
        businessJson,
        writtenCount: 0,
        auditWrittenCount: 0,
        confirmedAuditEventIds: [],
        isServerConfirmedWrite: false,
        abortedReason: 'unchanged-hash',
      };
    }
  }

  const safeRevision = Math.max(1, Math.trunc(syncRevision));
  const effectiveBaseRev =
    typeof localBaseRevision === 'number' ? Math.trunc(localBaseRevision) : safeRevision - 1;

  // Kill-switch #2a: abort immediately if known incoming remote syncRevision is already newer than localBaseRevision
  if (
    typeof remoteSyncRevision === 'number' &&
    (remoteSyncRevision >= safeRevision ||
      (typeof localBaseRevision === 'number' && remoteSyncRevision > effectiveBaseRev))
  ) {
    return {
      docIds: knownDocIds.filter((id) => !isLegacyBlackBoxDocId(id)),
      sectionHashes: lastSyncedDocs || sectionHashes,
      sectionTotalChunks: lastSyncedTotalChunks || sectionTotalChunks,
      businessJson,
      writtenCount: 0,
      auditWrittenCount: 0,
      confirmedAuditEventIds: [],
      isServerConfirmedWrite: false,
      abortedReason: 'stale-revision',
      remoteRevision: remoteSyncRevision,
    };
  }

  const { docsToWrite, staleDocIds, finalDocIds } = buildAtomicWriteOps({
    serializedDocs,
    sectionHashes,
    knownDocIds,
    lastSyncedDocs,
    lastSyncedTotalChunks,
    forceAll,
  });

  if (docsToWrite.length === 0 && staleDocIds.length === 0) {
    if (auditOps.length > 0) {
      const auditRes = await uploadPendingAuditEvents({
        events: pendingAuditEvents,
        user,
        workspace,
        reason: `${reason}:audit-only`,
      });
      return {
        docIds: finalDocIds,
        sectionHashes,
        sectionTotalChunks,
        businessJson,
        writtenCount: auditRes.writtenCount,
        auditWrittenCount: auditRes.writtenCount,
        confirmedAuditEventIds: auditRes.confirmedAuditEventIds,
        isServerConfirmedWrite: auditRes.confirmedAuditEventIds.length > 0,
        abortedReason: auditRes.quotaExhausted ? 'quota-exhausted' : 'unchanged-hash',
      };
    }
    return {
      docIds: finalDocIds,
      sectionHashes,
      sectionTotalChunks,
      businessJson,
      writtenCount: 0,
      auditWrittenCount: 0,
      confirmedAuditEventIds: [],
      isServerConfirmedWrite: false,
      abortedReason: 'unchanged-hash',
    };
  }

  const safeMemberUids = Array.from(
    new Set([workspace.ownerUid, ...workspace.memberUids, user.uid].filter(Boolean))
  ).slice(0, 50);
  const safeOriginId = normalizeId(originClientId);

  type BatchOp =
    | { kind: 'set'; docId: string; data: Record<string, unknown> }
    | { kind: 'delete'; docId: string };

  const ops: BatchOp[] = [
    ...docsToWrite.map((item) => ({
      kind: 'set' as const,
      docId: item.docId,
      data: {
        section: item.section,
        chunkIndex: Math.trunc(item.chunkIndex),
        totalChunks: Math.trunc(item.totalChunks),
        ownerUid: workspace.ownerUid,
        memberUids: safeMemberUids,
        payload: item.payload,
        syncRevision: safeRevision,
        originClientId: safeOriginId,
        updatedByUid: user.uid,
        updatedAt: serverTimestamp(),
      },
    })),
    ...staleDocIds
      .filter((docId) => docId !== 'meta' && !isLegacyBlackBoxDocId(docId))
      .map((docId) => ({
        kind: 'delete' as const,
        docId,
      })),
  ];

  // Embed inline audit writes directly inside the same atomic transaction (bounded so tx stays well under 500 ops)
  const inlineAuditLimit = Math.max(0, Math.min(auditOps.length, 40));
  const inlineAuditOps = ops.length + inlineAuditLimit <= MAX_BATCH_OPS ? auditOps.slice(0, inlineAuditLimit) : [];
  const overflowAuditEvents =
    inlineAuditOps.length < auditOps.length
      ? pendingAuditEvents.filter((ev) => !inlineAuditOps.some((op) => op.eventId === ev.id))
      : [];

  const metaRef = doc(db, RINSE_STATE_COLLECTION, 'meta');
  let auditWrittenCount = 0;
  let confirmedAuditEventIds: string[] = [];

  try {
    // Handle rare massive migrations (> 400 ops) by pre-writing non-meta chunks first,
    // then atomically verifying meta.syncRevision and committing meta + tail ops in a transaction.
    let transactionOps = ops;
    if (ops.length > MAX_BATCH_OPS) {
      const nonMetaOps = ops.filter((op) => op.docId !== 'meta');
      const metaOp = ops.find((op) => op.docId === 'meta');
      const tailNonMeta = nonMetaOps.slice(MAX_BATCH_OPS - 1);
      const headNonMeta = nonMetaOps.slice(0, nonMetaOps.length - tailNonMeta.length);

      for (let i = 0; i < headNonMeta.length; i += MAX_BATCH_OPS) {
        const slice = headNonMeta.slice(i, i + MAX_BATCH_OPS);
        const batch = writeBatch(db);
        for (const op of slice) {
          const ref = doc(db, RINSE_STATE_COLLECTION, op.docId);
          if (op.kind === 'set') {
            logFirestoreWrite(reason, `${RINSE_STATE_COLLECTION}/${op.docId}`);
            batch.set(ref, op.data);
          } else {
            logFirestoreWrite(`${reason}:cleanup-chunk`, `${RINSE_STATE_COLLECTION}/${op.docId}`);
            batch.delete(ref);
          }
        }
        await batch.commit();
      }
      transactionOps = metaOp ? [metaOp, ...tailNonMeta] : tailNonMeta;
    }

    const candidateEmptySpecs = TRACKED_LIST_FIELDS.filter((spec) => {
      const nextVal = state[spec.stateKey];
      return !Array.isArray(nextVal) || nextVal.length === 0;
    });
    const candidateEmptyDocIds = Array.from(
      new Set(candidateEmptySpecs.map((spec) => spec.docId))
    ).filter((docId) => ops.some((op) => op.kind === 'set' && op.docId === docId));

    const txResult = await runTransaction(db, async (transaction) => {
      // Strictly server-authoritative reads inside the Firestore transaction — all reads BEFORE writes!
      const metaSnap = await transaction.get(metaRef);
      const liveRemoteRev = metaSnap.exists() ? Number(metaSnap.data()?.syncRevision ?? 1) : 0;
      const guard = evaluateRevisionGuard({
        metaExists: metaSnap.exists(),
        liveRemoteRev,
        localBaseRevision: typeof localBaseRevision === 'number' ? effectiveBaseRev : undefined,
        targetRevision: safeRevision,
      });

      if (!guard.allowed) {
        return {
          aborted: true as const,
          reason: 'stale-revision' as const,
          remoteRevision: guard.remoteRevision,
          emptiedSections: [] as EmptiedSectionWarning[],
          inlineWrittenAudit: 0,
          inlineConfirmedIds: [] as string[],
        };
      }

      // Server-side guard: never upload an empty/default shell into an empty database
      if (!metaSnap.exists() && !hasRealBusinessRecords(state)) {
        return {
          aborted: true as const,
          reason: 'empty-state-blocked' as const,
          remoteRevision: 0,
          emptiedSections: [] as EmptiedSectionWarning[],
          inlineWrittenAudit: 0,
          inlineConfirmedIds: [] as string[],
        };
      }

      // Server-side guard: ONLY when an outgoing doc sets a tracked list to empty (0),
      // read that live server chunk 0 inside the transaction to confirm we are not
      // accidentally wiping non-empty cloud data. Zero extra reads on normal saves.
      if (candidateEmptyDocIds.length > 0 && metaSnap.exists()) {
        const liveSnaps = await Promise.all(
          candidateEmptyDocIds.map((id) => transaction.get(doc(db, RINSE_STATE_COLLECTION, id)))
        );
        const liveRawDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
        for (let i = 0; i < candidateEmptyDocIds.length; i += 1) {
          const snap = liveSnaps[i];
          if (snap.exists()) {
            liveRawDocs.push({
              id: candidateEmptyDocIds[i],
              data: snap.data() as Record<string, unknown>,
            });
          }
        }
        if (liveRawDocs.length > 0) {
          const liveCounts = extractSectionFieldCountsFromDocs(liveRawDocs);
          const emptiedLive = detectEmptiedSections({
            nextState: state,
            previousCounts: liveCounts,
            confirmedKeys: allowEmptyOverwrite ? confirmedEmptyKeys : undefined,
          });
          if (emptiedLive.length > 0 && !(allowEmptyOverwrite && !confirmedEmptyKeys)) {
            return {
              aborted: true as const,
              reason: 'would-empty-section' as const,
              remoteRevision: liveRemoteRev,
              emptiedSections: emptiedLive,
              inlineWrittenAudit: 0,
              inlineConfirmedIds: [] as string[],
            };
          }
        }
      }

      // Check existing inline audit docs so retries never hit append-only `update` deny rule
      const existingAuditSnaps = await Promise.all(
        inlineAuditOps.map((op) => transaction.get(doc(db, RINSE_AUDIT_COLLECTION, op.docId)))
      );

      for (const op of transactionOps) {
        const docPath = `${RINSE_STATE_COLLECTION}/${op.docId}`;
        const ref = doc(db, RINSE_STATE_COLLECTION, op.docId);
        if (op.kind === 'set') {
          logFirestoreWrite(reason, docPath);
          transaction.set(ref, op.data);
        } else {
          logFirestoreWrite(`${reason}:cleanup-chunk`, docPath);
          transaction.delete(ref);
        }
      }

      let inlineWrittenAudit = 0;
      const inlineConfirmedIds: string[] = [];
      for (let i = 0; i < inlineAuditOps.length; i += 1) {
        const aOp = inlineAuditOps[i];
        const aSnap = existingAuditSnaps[i];
        if (!aSnap.exists()) {
          logFirestoreWrite(`${reason}:audit`, `${RINSE_AUDIT_COLLECTION}/${aOp.docId}`);
          transaction.set(doc(db, RINSE_AUDIT_COLLECTION, aOp.docId), aOp.data);
          inlineWrittenAudit += 1;
        }
        inlineConfirmedIds.push(aOp.eventId);
      }

      return {
        aborted: false as const,
        reason: null,
        remoteRevision: safeRevision,
        emptiedSections: [] as EmptiedSectionWarning[],
        inlineWrittenAudit,
        inlineConfirmedIds,
      };
    });

    if (txResult.aborted) {
      return {
        docIds: knownDocIds.filter((id) => !isLegacyBlackBoxDocId(id)),
        sectionHashes: lastSyncedDocs || sectionHashes,
        sectionTotalChunks: lastSyncedTotalChunks || sectionTotalChunks,
        businessJson,
        writtenCount: 0,
        auditWrittenCount: 0,
        confirmedAuditEventIds: [],
        isServerConfirmedWrite: false,
        abortedReason: txResult.reason,
        remoteRevision: txResult.remoteRevision,
        emptiedSections: txResult.emptiedSections,
      };
    }

    auditWrittenCount = txResult.inlineWrittenAudit;
    confirmedAuditEventIds = [...txResult.inlineConfirmedIds];

    if (overflowAuditEvents.length > 0 && !isSessionQuotaExhausted()) {
      const overflowRes = await uploadPendingAuditEvents({
        events: overflowAuditEvents,
        user,
        workspace,
        reason: `${reason}:audit-overflow`,
      });
      auditWrittenCount += overflowRes.writtenCount;
      confirmedAuditEventIds.push(...overflowRes.confirmedAuditEventIds);
    }

    resetWriteTimeoutFailures();
  } catch (err) {
    if (isResourceExhaustedError(err)) {
      markSessionQuotaExhausted();
    } else if (extractFirestoreErrorCode(err) === 'deadline-exceeded') {
      recordWriteTimeoutFailure();
    }
    handleFirestoreError(err, OperationType.WRITE, RINSE_STATE_COLLECTION);
  }

  return {
    docIds: finalDocIds,
    sectionHashes,
    sectionTotalChunks,
    businessJson,
    writtenCount: ops.length + auditWrittenCount,
    auditWrittenCount,
    confirmedAuditEventIds,
    isServerConfirmedWrite: ops.length > 0 || confirmedAuditEventIds.length > 0,
  };
}

/**
 * Startup localStorage -> Firestore migration.
 * Checks localStorage for existing real business records first:
 * if localStorage has real records and rinse_firestore_migrated !== "true",
 * uploads those records to Firestore rinse_state via writeBatch and sets
 * rinse_firestore_migrated = "true" while leaving the original localStorage
 * backup completely untouched.
 */
export async function migrateLocalStorageToFirestoreIfNeeded(params: {
  user: User;
  workspace: WorkspaceContext;
  originClientId: string;
}): Promise<{
  migrated: boolean;
  state?: ErpState;
  docIds?: string[];
  sectionHashes?: Record<string, string>;
  sectionTotalChunks?: Record<string, number>;
  businessJson?: string;
  syncRevision?: number;
}> {
  if (typeof window === 'undefined') return { migrated: false };

  let alreadyMigrated = false;
  let rawJson: string | null = null;
  try {
    alreadyMigrated = window.localStorage.getItem(FIRESTORE_MIGRATED_KEY) === 'true';
    rawJson = window.localStorage.getItem(STATIC_STATE_KEY);
  } catch {
    return { migrated: false };
  }

  if (alreadyMigrated || !rawJson) {
    return { migrated: false };
  }

  let parsed: Partial<ErpState> | null = null;
  try {
    parsed = JSON.parse(rawJson) as Partial<ErpState>;
  } catch {
    return { migrated: false };
  }

  if (!hasRealBusinessRecords(parsed)) {
    return { migrated: false };
  }

  const migratedState = migrateErpState(parsed);
  const nextRevision = Math.max(1, Math.trunc(migratedState.syncRevision ?? 1));
  const stateToUpload: ErpState = {
    ...migratedState,
    syncRevision: nextRevision,
    lastUpdatedAt: migratedState.lastUpdatedAt || new Date().toISOString(),
    lastUpdatedBy: migratedState.lastUpdatedBy || 'LocalStorage Migration',
  };

  const batchResult = await saveStateToFirestoreBatch({
    state: stateToUpload,
    user: params.user,
    workspace: params.workspace,
    syncRevision: nextRevision,
    localBaseRevision: 0,
    originClientId: params.originClientId,
    forceAll: true,
    reason: 'local-storage-migration',
  });

  if (batchResult.abortedReason || batchResult.writtenCount === 0) {
    return { migrated: false };
  }

  try {
    // Mark migration complete only after Firestore writeBatch resolved successfully
    window.localStorage.setItem(FIRESTORE_MIGRATED_KEY, 'true');
  } catch (err) {
    console.warn('[Rinse Sync] Could not save FIRESTORE_MIGRATED_KEY (non-fatal):', err);
  }

  return {
    migrated: true,
    state: stateToUpload,
    docIds: batchResult.docIds,
    sectionHashes: batchResult.sectionHashes,
    sectionTotalChunks: batchResult.sectionTotalChunks,
    businessJson: batchResult.businessJson,
    syncRevision: nextRevision,
  };
}

/**
 * Fast one-shot read from Firestore's local IndexedDB cache so the dashboard
 * renders real business data immediately on reload (never Tk 0.00 while syncing).
 */
export async function fetchRinseStateFromCache(params: {
  user: User;
  workspace: WorkspaceContext;
}): Promise<RemoteStateSnapshot | null> {
  const { user, workspace } = params;
  const q = buildNonAuditRinseStateQuery(user, workspace);

  try {
    const querySnapshot = await getDocsFromCache(q);
    if (querySnapshot.empty) return null;
    const rawDocs = querySnapshot.docs.map((d) => ({
      id: d.id,
      data: d.data() as Record<string, unknown>,
    }));
    const assembled = await assembleErpStateFromDocs(rawDocs);
    if (!assembled) return null;
    return {
      ...assembled,
      fromCache: true,
      hasPendingWrites: querySnapshot.metadata.hasPendingWrites,
    };
  } catch {
    return null;
  }
}

/**
 * Fast one-shot read directly from the Firestore server with a strict timeout
 * (default 4s) so initial load and "Sync Now" never stall waiting for Listen/channel.
 */
export async function fetchRinseStateFromServer(params: {
  user: User;
  workspace: WorkspaceContext;
  timeoutMs?: number;
}): Promise<{ status: 'data'; snapshot: RemoteStateSnapshot } | { status: 'empty' }> {
  const { user, workspace, timeoutMs = 4_000 } = params;
  if (isSessionQuotaExhausted()) {
    const quotaErr = new Error('Offline / Quota Limit – Changes Saved Locally') as Error & {
      code?: string;
    };
    quotaErr.code = 'resource-exhausted';
    throw quotaErr;
  }
  const q = buildNonAuditRinseStateQuery(user, workspace);

  try {
    const querySnapshot = await withFirestoreTimeout(
      getDocsFromServer(q),
      timeoutMs,
      'Firestore server fetch'
    );
    if (querySnapshot.empty) {
      return { status: 'empty' };
    }
    const rawDocs = querySnapshot.docs.map((d) => ({
      id: d.id,
      data: d.data() as Record<string, unknown>,
    }));
    const assembled = await assembleErpStateFromDocs(rawDocs);
    if (!assembled) {
      return { status: 'empty' };
    }
    return {
      status: 'data',
      snapshot: {
        ...assembled,
        fromCache: false,
        hasPendingWrites: false,
      },
    };
  } catch (error) {
    if (isResourceExhaustedError(error)) {
      markSessionQuotaExhausted();
    }
    handleFirestoreError(error, OperationType.LIST, RINSE_STATE_COLLECTION);
  }
}

// Module-level singleton guard so only ONE onSnapshot listener can ever be active per session,
// even under React StrictMode double-mounts or transient reconnects.
let activeRinseStateListener: {
  uid: string;
  unsubscribe: Unsubscribe;
  onSnapshotState: (snapshot: RemoteStateSnapshot) => void;
  onEmpty: (meta: { fromCache: boolean }) => void;
  onError: (err: Error) => void;
  subscribers: number;
} | null = null;

/**
 * Subscribes to rinse_state via a single shared modular onSnapshot listener.
 * Never seeds demo or default data if Firestore is empty.
 */
export function subscribeRinseState(params: {
  user: User;
  workspace: WorkspaceContext;
  onSnapshotState: (snapshot: RemoteStateSnapshot) => void;
  onEmpty: (meta: { fromCache: boolean }) => void;
  onError: (err: Error) => void;
}): Unsubscribe {
  const { user, workspace, onSnapshotState, onEmpty, onError } = params;

  if (isSessionQuotaExhausted()) {
    return () => {};
  }

  // Reuse existing singleton listener for the same user instead of creating duplicate streams
  if (activeRinseStateListener && activeRinseStateListener.uid === user.uid) {
    activeRinseStateListener.onSnapshotState = onSnapshotState;
    activeRinseStateListener.onEmpty = onEmpty;
    activeRinseStateListener.onError = onError;
    activeRinseStateListener.subscribers += 1;
    let released = false;
    return () => {
      if (released || !activeRinseStateListener || activeRinseStateListener.uid !== user.uid) return;
      released = true;
      activeRinseStateListener.subscribers = Math.max(0, activeRinseStateListener.subscribers - 1);
      if (activeRinseStateListener.subscribers === 0) {
        const toClose = activeRinseStateListener.unsubscribe;
        activeRinseStateListener = null;
        toClose();
      }
    };
  }

  if (activeRinseStateListener) {
    const prevClose = activeRinseStateListener.unsubscribe;
    activeRinseStateListener = null;
    prevClose();
  }

  const q = buildNonAuditRinseStateQuery(user, workspace);

  const holder = {
    uid: user.uid,
    onSnapshotState,
    onEmpty,
    onError,
    subscribers: 1,
    unsubscribe: (() => {}) as Unsubscribe,
  };

  let latestSnapshotSeq = 0;

  holder.unsubscribe = onSnapshot(
    q,
    (querySnapshot) => {
      const seq = ++latestSnapshotSeq;
      const fromCache = querySnapshot.metadata.fromCache;
      const hasPendingWrites = querySnapshot.metadata.hasPendingWrites;
      // Never propagate an empty snapshot while Firestore still has uncommitted local writes
      if (querySnapshot.empty) {
        if (hasPendingWrites) {
          return;
        }
        holder.onEmpty({ fromCache });
        return;
      }
      const rawDocs = querySnapshot.docs.map((d) => ({
        id: d.id,
        data: d.data() as Record<string, unknown>,
      }));
      void assembleErpStateFromDocs(rawDocs)
        .then((assembled) => {
          // Drop stale async decompression results if a newer snapshot already arrived
          if (seq !== latestSnapshotSeq || activeRinseStateListener !== holder) {
            return;
          }
          if (!assembled) {
            if (hasPendingWrites) {
              return;
            }
            holder.onEmpty({ fromCache });
            return;
          }
          holder.onSnapshotState({
            ...assembled,
            fromCache,
            hasPendingWrites,
          });
        })
        .catch((err) => {
          if (seq !== latestSnapshotSeq || activeRinseStateListener !== holder) {
            return;
          }
          holder.onError(err instanceof Error ? err : new Error(String(err)));
        });
    },
    (error) => {
      if (isResourceExhaustedError(error)) {
        markSessionQuotaExhausted();
      }
      try {
        handleFirestoreError(error, OperationType.LIST, RINSE_STATE_COLLECTION);
      } catch (wrapped) {
        holder.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );

  activeRinseStateListener = holder;

  let released = false;
  return () => {
    if (released || activeRinseStateListener !== holder) return;
    released = true;
    holder.subscribers = Math.max(0, holder.subscribers - 1);
    if (holder.subscribers === 0) {
      activeRinseStateListener = null;
      holder.unsubscribe();
    }
  };
}

/**
 * Immediately tears down the active singleton onSnapshot listener (if any),
 * e.g. on Firebase logout or session quota exhaustion.
 */
export function unsubscribeActiveRinseStateListener(): void {
  if (!activeRinseStateListener) return;
  const toClose = activeRinseStateListener.unsubscribe;
  activeRinseStateListener = null;
  toClose();
}

export function hasActiveRinseStateListener(): boolean {
  return activeRinseStateListener !== null;
}

export async function listWorkspaceInvites(user: User, isBootstrappedAdmin: boolean): Promise<WorkspaceInviteRecord[]> {
  try {
    const q = isBootstrappedAdmin
      ? collection(db, INVITES_COLLECTION)
      : query(collection(db, INVITES_COLLECTION), where('invitedByUid', '==', user.uid));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        email: String(data.email || d.id),
        invitedByUid: String(data.invitedByUid || ''),
        roleNote: String(data.roleNote || ''),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, INVITES_COLLECTION);
  }
}

export async function inviteTeamEmail(params: {
  email: string;
  roleNote: string;
  invitedByUser: User;
}): Promise<void> {
  const normalized = params.email.trim().toLowerCase();
  const path = `${INVITES_COLLECTION}/${normalized}`;
  try {
    logFirestoreWrite('invite-team-email', path);
    await setDoc(doc(db, INVITES_COLLECTION, normalized), {
      email: normalized,
      invitedByUid: params.invitedByUser.uid,
      roleNote: params.roleNote.trim().slice(0, 80) || 'Staff',
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function revokeTeamInvite(email: string): Promise<void> {
  const normalized = email.trim().toLowerCase();
  const path = `${INVITES_COLLECTION}/${normalized}`;
  try {
    logFirestoreWrite('revoke-team-invite', path);
    await deleteDoc(doc(db, INVITES_COLLECTION, normalized));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function mapAuditDocToBlackBoxEvent(docId: string, data: Record<string, unknown>): BlackBoxEvent {
  const beforeDiff =
    data.beforeDiff && typeof data.beforeDiff === 'object' && !Array.isArray(data.beforeDiff)
      ? (data.beforeDiff as Record<string, unknown>)
      : undefined;
  const afterDiff =
    data.afterDiff && typeof data.afterDiff === 'object' && !Array.isArray(data.afterDiff)
      ? (data.afterDiff as Record<string, unknown>)
      : undefined;
  const hasBefore = Boolean(beforeDiff && Object.keys(beforeDiff).length > 0);
  const hasAfter = Boolean(afterDiff && Object.keys(afterDiff).length > 0);
  return {
    id: String(data.eventId || docId),
    timestamp: String(data.timestamp || new Date(Number(data.timestampMs || Date.now())).toISOString()),
    user: String(data.user || 'Unknown'),
    role: String(data.role || 'Staff') as UserRole,
    action: String(data.action || 'UPDATE'),
    module: String(data.module || 'System'),
    recordId: String(data.recordId || ''),
    summary: String(data.summary || ''),
    ...(hasBefore ? { beforeValue: beforeDiff } : {}),
    ...(hasAfter ? { afterValue: afterDiff } : {}),
    integrityHash: String(data.integrityHash || ''),
  };
}

/**
 * Loads one page of new `rinse_audit` documents on demand (ONLY when the audit screen opens).
 * Never attaches an `onSnapshot` listener or polling loop.
 */
export async function fetchRinseAuditPage(params: {
  user: User;
  workspace: WorkspaceContext;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<{
  events: BlackBoxEvent[];
  nextCursor: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const { user, workspace, pageSize = 25, cursor = null } = params;
  const colRef = collection(db, RINSE_AUDIT_COLLECTION);
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(pageSize)));

  const constraints = [
    ...(workspace.isBootstrappedAdmin ? [] : [where('memberUids', 'array-contains', user.uid)]),
    orderBy('timestampMs', 'desc'),
    orderBy(documentId(), 'desc'),
    ...(cursor ? [startAfter(cursor)] : []),
    limit(safeLimit),
  ];
  const q = query(colRef, ...constraints);

  try {
    const snap = await getDocs(q);
    const events = snap.docs.map((d) =>
      mapAuditDocToBlackBoxEvent(d.id, d.data() as Record<string, unknown>)
    );
    const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
    return {
      events,
      nextCursor: snap.docs.length === safeLimit ? lastDoc : null,
      hasMore: snap.docs.length === safeLimit,
    };
  } catch (err) {
    if (isResourceExhaustedError(err)) {
      markSessionQuotaExhausted();
    }
    handleFirestoreError(err, OperationType.LIST, RINSE_AUDIT_COLLECTION);
  }
}

/**
 * Reads ONE legacy `rinse_state/blackbox` (chunk 0) or `rinse_state/blackbox__N` chunk strictly
 * on demand. Never writes or deletes legacy audit documents.
 */
export async function fetchLegacyBlackBoxChunk(params: {
  chunkIndex: number;
  preferCache?: boolean;
}): Promise<{
  events: BlackBoxEvent[];
  totalChunks: number;
  hasMore: boolean;
  nextChunkIndex: number | null;
}> {
  const idx = Math.max(0, Math.trunc(params.chunkIndex));
  const docId = idx === 0 ? 'blackbox' : `blackbox__${idx}`;
  const ref = doc(db, RINSE_STATE_COLLECTION, docId);

  try {
    let snap = null;
    if (params.preferCache !== false) {
      try {
        snap = await getDocFromCache(ref);
      } catch {
        snap = null;
      }
    }
    if (!snap || !snap.exists()) {
      if (isSessionQuotaExhausted()) {
        return { events: [], totalChunks: 0, hasMore: false, nextChunkIndex: null };
      }
      snap = await getDoc(ref);
    }
    if (!snap.exists()) {
      return { events: [], totalChunks: idx, hasMore: false, nextChunkIndex: null };
    }
    const data = snap.data() as Record<string, unknown>;
    const rawPayload = data.payload;
    const payload =
      rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
        ? (rawPayload as Record<string, unknown>)
        : {};
    const items = Array.isArray(payload.items) ? (payload.items as BlackBoxEvent[]) : [];
    const totalChunks = typeof data.totalChunks === 'number' && data.totalChunks >= 1 ? Math.trunc(data.totalChunks) : idx + 1;
    const hasMore = idx + 1 < totalChunks;
    return {
      events: items,
      totalChunks,
      hasMore,
      nextChunkIndex: hasMore ? idx + 1 : null,
    };
  } catch (err) {
    if (isResourceExhaustedError(err)) {
      markSessionQuotaExhausted();
    }
    return { events: [], totalChunks: idx, hasMore: false, nextChunkIndex: null };
  }
}

/**
 * Read-only backup helper that gathers ALL audit history:
 * 1) all `rinse_audit` documents (paged)
 * 2) all legacy `rinse_state/blackbox*` chunks (read-only)
 * 3) any local unsynced events on this device
 * Deduplicates by event ID and sorts newest-first without ever rewriting old audit docs.
 */
export async function fetchAllAuditHistoryForBackup(params: {
  user: User | null;
  workspace: WorkspaceContext | null;
  localEvents: BlackBoxEvent[];
  maxAuditPages?: number;
  maxLegacyChunks?: number;
}): Promise<BlackBoxEvent[]> {
  const { user, workspace, localEvents, maxAuditPages = 50, maxLegacyChunks = 200 } = params;
  if (!user || !workspace || isSessionQuotaExhausted()) {
    return mergeAuditEventLists(localEvents);
  }

  const collectedNew: BlackBoxEvent[] = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  for (let p = 0; p < maxAuditPages; p += 1) {
    try {
      const page = await fetchRinseAuditPage({ user, workspace, pageSize: 100, cursor });
      collectedNew.push(...page.events);
      if (!page.hasMore || !page.nextCursor) break;
      cursor = page.nextCursor;
    } catch {
      break;
    }
  }

  const collectedLegacy: BlackBoxEvent[] = [];
  let chunkIndex: number | null = 0;
  for (let c = 0; c < maxLegacyChunks && chunkIndex !== null; c += 1) {
    const chunk = await fetchLegacyBlackBoxChunk({ chunkIndex, preferCache: true });
    collectedLegacy.push(...chunk.events);
    if (!chunk.hasMore || chunk.nextChunkIndex === null) break;
    chunkIndex = chunk.nextChunkIndex;
  }

  return mergeAuditEventLists(localEvents, collectedNew, collectedLegacy);
}
