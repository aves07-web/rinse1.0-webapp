import type {
  AppSettings,
  BlackBoxEvent,
  ErpState,
  IdDateToken,
  IdFormatKey,
  IdFormatRule,
  IdSeparator,
  Invoice,
  NotificationRule,
  OpeningBalanceDraft,
  RolePermissionConfig,
  UserAccount,
  UserRole,
} from '../types/erp';

/**
 * Pure v3 one-document-per-record codec & zero-write Dry Run estimator.
 *
 * Guarantees:
 * - Zero Firestore imports or write side effects.
 * - Safe to run BEFORE any migration lock and against live in-memory state.
 * - Never includes `memberUids` on `rinse_records`, `rinse_config`, or `rinse_logos`.
 * - Separates monotonic number counters (`rinse_config/counters`) from `rinse_config/settings`
 *   so authorized staff can reserve numbers inside an order transaction without settings access.
 * - Deduplicates company/invoice logos into immutable content-addressed `rinse_logos/{logoHash}`.
 * - Never emits, modifies, or deletes legacy `rinse_state/blackbox*` or `rinse_audit` records.
 */

export const RECORD_ENTITY_TYPES = [
  'category',
  'customer',
  'product',
  'service',
  'price',
  'custom_price',
  'delivery_opt',
  'order',
  'corp_customer',
  'corp_movement',
  'corp_rewash',
  'supplier',
  'chemical',
  'stock_movement',
  'account',
  'journal',
  'employee',
  'payroll',
  'staff_fine',
  'expense',
  'invoice',
  'task',
  'notification',
] as const;

export type RecordEntityType = (typeof RECORD_ENTITY_TYPES)[number];

export interface RecordEntitySpec {
  entityType: RecordEntityType;
  stateField:
    | 'categories'
    | 'customers'
    | 'products'
    | 'services'
    | 'prices'
    | 'customerCustomPrices'
    | 'deliveryOptions'
    | 'orders'
    | 'corporateCustomers'
    | 'corporateMovements'
    | 'corporateRewashRecords'
    | 'suppliers'
    | 'chemicals'
    | 'stockMovements'
    | 'accounts'
    | 'journalEntries'
    | 'employees'
    | 'payrollRecords'
    | 'staffFines'
    | 'expenses'
    | 'invoices'
    | 'tasks'
    | 'notifications';
  label: string;
  idField: 'id' | 'code';
}

export const RECORD_ENTITY_SPECS: readonly RecordEntitySpec[] = [
  { entityType: 'category', stateField: 'categories', label: 'Customer Categories', idField: 'id' },
  { entityType: 'customer', stateField: 'customers', label: 'Customers', idField: 'id' },
  { entityType: 'product', stateField: 'products', label: 'Products', idField: 'id' },
  { entityType: 'service', stateField: 'services', label: 'Services', idField: 'id' },
  { entityType: 'price', stateField: 'prices', label: 'Base Prices', idField: 'id' },
  {
    entityType: 'custom_price',
    stateField: 'customerCustomPrices',
    label: 'Customer Custom Prices',
    idField: 'id',
  },
  {
    entityType: 'delivery_opt',
    stateField: 'deliveryOptions',
    label: 'Delivery Options',
    idField: 'id',
  },
  { entityType: 'order', stateField: 'orders', label: 'Retail Orders', idField: 'id' },
  {
    entityType: 'corp_customer',
    stateField: 'corporateCustomers',
    label: 'Corporate Customers',
    idField: 'id',
  },
  {
    entityType: 'corp_movement',
    stateField: 'corporateMovements',
    label: 'Corporate Movements',
    idField: 'id',
  },
  {
    entityType: 'corp_rewash',
    stateField: 'corporateRewashRecords',
    label: 'Corporate Rewash',
    idField: 'id',
  },
  { entityType: 'supplier', stateField: 'suppliers', label: 'Suppliers', idField: 'id' },
  { entityType: 'chemical', stateField: 'chemicals', label: 'Chemicals / Inventory', idField: 'id' },
  {
    entityType: 'stock_movement',
    stateField: 'stockMovements',
    label: 'Stock Movements',
    idField: 'id',
  },
  { entityType: 'account', stateField: 'accounts', label: 'Chart of Accounts', idField: 'code' },
  { entityType: 'journal', stateField: 'journalEntries', label: 'Journal Entries', idField: 'id' },
  { entityType: 'employee', stateField: 'employees', label: 'Employees', idField: 'id' },
  { entityType: 'payroll', stateField: 'payrollRecords', label: 'Payroll Records', idField: 'id' },
  { entityType: 'staff_fine', stateField: 'staffFines', label: 'Staff Fines', idField: 'id' },
  { entityType: 'expense', stateField: 'expenses', label: 'Expenses', idField: 'id' },
  { entityType: 'invoice', stateField: 'invoices', label: 'Invoices', idField: 'id' },
  { entityType: 'task', stateField: 'tasks', label: 'Tasks', idField: 'id' },
  { entityType: 'notification', stateField: 'notifications', label: 'Notifications', idField: 'id' },
] as const;

export const ID_FORMAT_KEYS: readonly IdFormatKey[] = [
  'customer',
  'retailOrder',
  'corporateOrder',
  'retailInvoice',
  'corporateInvoice',
] as const;

export interface IdFormatRuleWithoutCounter {
  key: IdFormatKey;
  label: string;
  prefix: string;
  separator: IdSeparator;
  padding: number;
  dateToken: IdDateToken;
}

export interface V3AppSettings extends Omit<AppSettings, 'companyLogoDataUrl'> {
  logoRefHash?: string;
}

export interface V3InvoiceData extends Omit<Invoice, 'logoSnapshotDataUrl'> {
  logoRefHash?: string;
}

export interface V3CountersDoc {
  customer: number;
  retailOrder: number;
  corporateOrder: number;
  retailInvoice: number;
  corporateInvoice: number;
}

export interface V3SettingsDoc {
  settings: V3AppSettings;
  idFormatRules: Record<IdFormatKey, IdFormatRuleWithoutCounter>;
  openingBalance: OpeningBalanceDraft;
  openingBalancePromptDismissed?: boolean;
  settingsSeq: number;
}

export interface V3SecurityDoc {
  users: UserAccount[];
  rolePermissions: Record<UserRole, RolePermissionConfig>;
  notificationRules: NotificationRule[];
  securitySeq: number;
}

export interface V3SyncMetaDoc {
  schemaVersion: 3;
  cutoverState: 'legacy' | 'migrating' | 'active' | 'rolling_back' | 'rolled_back';
  legacyWritesLocked: boolean;
  minClientVersion: 3;
  currentSeq: number;
  settingsSeq: number;
  securitySeq: number;
  cutoverSeq: number;
  cutoverSettingsSeq: number;
  cutoverSecuritySeq: number;
}

export interface V3LogoEnvelope {
  docId: string;
  logoHash: string;
  dataUrl: string;
  mimeType: string;
  byteLength: number;
  refCount: number;
}

export interface V3RecordEnvelope {
  docId: string;
  entityType: RecordEntityType;
  recordId: string;
  data: Record<string, unknown>;
  isDeleted: boolean;
  recordVersion: number;
  syncSeq: number;
  updatedAtMs: number;
  originClientId: string;
}

export interface FlattenedV3Bundle {
  records: V3RecordEnvelope[];
  logos: V3LogoEnvelope[];
  configs: {
    syncMeta: V3SyncMetaDoc;
    settings: V3SettingsDoc;
    counters: V3CountersDoc;
    security: V3SecurityDoc;
  };
  logoStats: LogoDedupeStats;
  excludedAuditCount: number;
}

export interface LogoDedupeStats {
  uniqueLogoCount: number;
  dedupedLogoBytes: number;
  oldDuplicatedInvoiceLogoBytes: number;
  invoiceLogoRefCount: number;
  bytesSaved: number;
}

export interface RecordDiffResult {
  upserts: V3RecordEnvelope[];
  tombstones: V3RecordEnvelope[];
  settingsChanged: boolean;
  securityChanged: boolean;
  countersChanged: boolean;
  totalRecordOps: number;
}

export interface VerificationTotals {
  recordCounts: Record<RecordEntityType, number>;
  totalRecords: number;
  moneyTotals: {
    ordersTotalAmount: number;
    ordersPaidAmount: number;
    invoicesGrandTotal: number;
    invoicesPaidAmount: number;
    invoicesDueAmount: number;
    customersOutstanding: number;
    customersAdvance: number;
    corporateOutstanding: number;
    corporateAdvance: number;
    suppliersDue: number;
    accountsBalanceSum: number;
    journalDebitTotal: number;
    journalCreditTotal: number;
    employeesSalaryDue: number;
    employeesAdvance: number;
    payrollGrossTotal: number;
    payrollNetPaidTotal: number;
    finesActiveTotal: number;
    finesAllTotal: number;
    expensesTotal: number;
    inventoryValuation: number;
  };
}

export interface ExplicitIndexSpec {
  id: string;
  collection: 'rinse_records' | 'rinse_audit';
  fields: readonly string[];
  purpose: string;
  required: boolean;
  retentionNote?: string;
}

export const V3_EXPLICIT_INDEXES: readonly ExplicitIndexSpec[] = [
  {
    id: 'rinse_records_syncSeq_name',
    collection: 'rinse_records',
    fields: ['syncSeq', '__name__'],
    purpose: 'Delta sync (syncSeq > lastSyncSeq) and live listener',
    required: true,
  },
  {
    id: 'rinse_records_isDeleted_name',
    collection: 'rinse_records',
    fields: ['isDeleted', '__name__'],
    purpose: 'Cold first load of active records',
    required: true,
  },
  {
    id: 'rinse_audit_timestamp_name',
    collection: 'rinse_audit',
    fields: ['timestampMs', '__name__'],
    purpose: 'Lazy paged audit history (v3)',
    required: true,
  },
  {
    id: 'rinse_audit_memberUids_timestamp_name',
    collection: 'rinse_audit',
    fields: ['memberUids', 'timestampMs', '__name__'],
    purpose: 'Post-rollback audit reads for old app staff accounts',
    required: true,
    retentionNote: 'Retained for rollback compatibility',
  },
  {
    id: 'rinse_records_entity_deleted_syncSeq',
    collection: 'rinse_records',
    fields: ['entityType', 'isDeleted', 'syncSeq'],
    purpose: 'Optional per-entity server-side verification queries',
    required: false,
  },
] as const;

export interface EntityDryRunRow {
  entityType: RecordEntityType;
  label: string;
  count: number;
  minBytes: number;
  avgBytes: number;
  maxBytes: number;
  totalBytes: number;
  docWriteUnits: number;
  indexEntries: number;
  indexBytes: number;
  indexWriteUnits: number;
  totalWriteUnits: number;
  warningCount: number; // docs > 100 KiB
  oversizedCount: number; // docs > 1,000,000 B (near 1 MiB Firestore hard limit)
  largestDocId: string | null;
}

export interface DryRunIndexRow {
  id: string;
  collection: 'rinse_records' | 'rinse_audit';
  fields: string[];
  purpose: string;
  included: boolean;
  entryCount: number;
  totalEntryBytes: number;
  writeUnits: number;
}

export interface DryRunScenarioEstimate {
  readUnits: number;
  docWriteUnits: number;
  indexWriteUnits: number;
  totalWriteUnits: number;
  notes: string;
}

export interface MigrationDryRunReport {
  generatedAt: string;
  writesPerformed: 0;
  requiresLock: false;
  includeOptionalVerificationIndex: boolean;
  freeTierDailyReadUnits: 50000;
  freeTierDailyWriteUnits: 40000;
  totalRecordDocs: number;
  totalConfigDocs: number;
  totalLogoDocs: number;
  totalDocsToWrite: number;
  excludedAuditCount: number;
  totalDocBytes: number;
  totalIndexEntries: number;
  totalIndexBytes: number;
  migrationDocWriteUnits: number;
  migrationIndexWriteUnits: number;
  migrationTotalWriteUnits: number;
  migrationEstimatedReadUnits: number;
  pctOfDailyWriteQuota: number;
  quotaWarningLevel: 'ok' | 'caution' | 'exceeds';
  recommendedBatchPacing: string;
  entityBreakdown: EntityDryRunRow[];
  indexBreakdown: DryRunIndexRow[];
  configSizes: Array<{ docId: string; bytes: number; writeUnits: number }>;
  logoStats: LogoDedupeStats;
  verificationTotals: VerificationTotals;
  oversizedDocs: Array<{ docId: string; entityType: string; bytes: number; severity: 'warning' | 'critical' }>;
  scenarios: {
    dryRun: DryRunScenarioEstimate;
    coldFirstLoad: DryRunScenarioEstimate;
    warmReloadZeroChanges: DryRunScenarioEstimate;
    warmReloadTenChanges: DryRunScenarioEstimate;
    oneNewOrder: DryRunScenarioEstimate;
  };
  optionalIndexExtraMigrationUnits: number;
  caveat: string;
}

// --- Pure UTF-8 & Synchronous SHA-256 (Browser + Node, zero dependencies) ---

const textEncoder = new TextEncoder();

export function utf8ByteLength(value: string): number {
  return textEncoder.encode(value).length;
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

export function sha256Hex(input: string): string {
  const bytes = textEncoder.encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((v) => v.toString(16).padStart(8, '0'))
    .join('');
}

// --- Deterministic Doc IDs ---

const VALID_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export function sanitizeRecordDocId(entityType: RecordEntityType, rawId: string): string {
  const prefix = `${entityType}__`;
  const trimmed = String(rawId ?? '').trim();
  const direct = `${prefix}${trimmed}`;
  if (VALID_DOC_ID_RE.test(direct)) {
    return direct;
  }
  const safeSlug = trimmed.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  const hash12 = sha256Hex(`${entityType}:${trimmed}`).slice(0, 12);
  const maxSlugLen = Math.max(1, 128 - prefix.length - 1 - hash12.length);
  const boundedSlug = safeSlug.slice(0, maxSlugLen) || 'rec';
  return `${prefix}${boundedSlug}_${hash12}`;
}

function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function inferMimeTypeFromDataUrl(dataUrl: string, fallback?: string): string {
  if (fallback && fallback.trim()) return fallback.trim();
  const match = /^data:([^;,]+)[;,]/i.exec(dataUrl);
  return match?.[1] ? match[1].toLowerCase() : 'image/png';
}

function stableJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJsonStringify(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableJsonStringify(obj[k])}`).join(',')}}`;
}

function stripUndefinedDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => stripUndefinedDeep(v)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefinedDeep(v);
    }
  }
  return out as T;
}

// --- Logo Extraction & Deduplication ---

export function extractAndDedupeLogos(state: ErpState): {
  logos: V3LogoEnvelope[];
  settingsLogoRefHash: string | undefined;
  invoiceLogoHashes: Map<string, string>;
  stats: LogoDedupeStats;
} {
  const logoMap = new Map<string, V3LogoEnvelope>();
  const invoiceLogoHashes = new Map<string, string>();
  let oldDuplicatedInvoiceLogoBytes = 0;
  let invoiceLogoRefCount = 0;

  const registerLogo = (dataUrl: string, mimeFallback?: string): string => {
    const hash = sha256Hex(dataUrl);
    const existing = logoMap.get(hash);
    if (existing) {
      existing.refCount += 1;
      return hash;
    }
    logoMap.set(hash, {
      docId: hash,
      logoHash: hash,
      dataUrl,
      mimeType: inferMimeTypeFromDataUrl(dataUrl, mimeFallback),
      byteLength: utf8ByteLength(dataUrl),
      refCount: 1,
    });
    return hash;
  };

  let settingsLogoRefHash: string | undefined;
  const companyLogo = state.settings?.companyLogoDataUrl;
  if (typeof companyLogo === 'string' && companyLogo.trim().length > 0) {
    settingsLogoRefHash = registerLogo(companyLogo, state.settings.companyLogoMimeType);
  }

  for (const inv of state.invoices || []) {
    const snapLogo = inv.logoSnapshotDataUrl;
    if (typeof snapLogo === 'string' && snapLogo.trim().length > 0) {
      oldDuplicatedInvoiceLogoBytes += utf8ByteLength(snapLogo);
      invoiceLogoRefCount += 1;
      const hash = registerLogo(snapLogo);
      invoiceLogoHashes.set(inv.id, hash);
    }
  }

  const logos = Array.from(logoMap.values()).sort((a, b) => a.logoHash.localeCompare(b.logoHash));
  const dedupedLogoBytes = logos.reduce((sum, logo) => sum + logo.byteLength, 0);
  const bytesSaved = Math.max(0, oldDuplicatedInvoiceLogoBytes - (invoiceLogoRefCount > 0 ? Math.max(0, dedupedLogoBytes - (settingsLogoRefHash ? (logoMap.get(settingsLogoRefHash)?.byteLength ?? 0) : 0)) : 0));

  return {
    logos,
    settingsLogoRefHash,
    invoiceLogoHashes,
    stats: {
      uniqueLogoCount: logos.length,
      dedupedLogoBytes,
      oldDuplicatedInvoiceLogoBytes,
      invoiceLogoRefCount,
      bytesSaved,
    },
  };
}

// --- Flatten & Hydrate ---

export interface FlattenOptions {
  originClientId?: string;
  updatedAtMs?: number;
  baseSyncSeq?: number;
  settingsSeq?: number;
  securitySeq?: number;
}

export function splitIdFormats(
  idFormats: Record<IdFormatKey, IdFormatRule>
): {
  idFormatRules: Record<IdFormatKey, IdFormatRuleWithoutCounter>;
  counters: V3CountersDoc;
} {
  const idFormatRules = {} as Record<IdFormatKey, IdFormatRuleWithoutCounter>;
  const counters: V3CountersDoc = {
    customer: 1,
    retailOrder: 1,
    corporateOrder: 1,
    retailInvoice: 1,
    corporateInvoice: 1,
  };

  for (const key of ID_FORMAT_KEYS) {
    const rule = idFormats[key];
    idFormatRules[key] = {
      key: rule.key,
      label: rule.label,
      prefix: rule.prefix,
      separator: rule.separator,
      padding: rule.padding,
      dateToken: rule.dateToken,
    };
    counters[key] = Math.max(1, Math.floor(Number(rule.nextNumber) || 1));
  }

  return { idFormatRules, counters };
}

export function combineIdFormats(
  idFormatRules: Record<IdFormatKey, IdFormatRuleWithoutCounter>,
  counters: V3CountersDoc
): Record<IdFormatKey, IdFormatRule> {
  const out = {} as Record<IdFormatKey, IdFormatRule>;
  for (const key of ID_FORMAT_KEYS) {
    const rule = idFormatRules[key];
    out[key] = {
      ...rule,
      nextNumber: Math.max(1, Math.floor(Number(counters[key]) || 1)),
    };
  }
  return out;
}

export function flattenStateToRecords(
  state: ErpState,
  options: FlattenOptions = {}
): FlattenedV3Bundle {
  const originClientId = options.originClientId || 'dry-run';
  const updatedAtMs = options.updatedAtMs ?? 0;
  const baseSyncSeq = Math.max(1, Math.floor(options.baseSyncSeq ?? 1));
  const settingsSeq = Math.max(1, Math.floor(options.settingsSeq ?? 1));
  const securitySeq = Math.max(1, Math.floor(options.securitySeq ?? 1));

  const { logos, settingsLogoRefHash, invoiceLogoHashes, stats: logoStats } =
    extractAndDedupeLogos(state);

  const records: V3RecordEnvelope[] = [];
  for (const spec of RECORD_ENTITY_SPECS) {
    const list = (state[spec.stateField] as unknown as Array<Record<string, unknown>>) || [];
    for (const item of list) {
      const rawId = String(item[spec.idField] ?? '');
      const docId = sanitizeRecordDocId(spec.entityType, rawId);
      let data: Record<string, unknown>;

      if (spec.entityType === 'invoice') {
        const clone = { ...item };
        delete clone.logoSnapshotDataUrl;
        const hash = invoiceLogoHashes.get(rawId);
        if (hash) {
          clone.logoRefHash = hash;
        }
        data = stripUndefinedDeep(clone);
      } else {
        data = stripUndefinedDeep({ ...item });
      }

      records.push({
        docId,
        entityType: spec.entityType,
        recordId: rawId,
        data,
        isDeleted: false,
        recordVersion: 1,
        syncSeq: baseSyncSeq,
        updatedAtMs,
        originClientId,
      });
    }
  }

  const { companyLogoDataUrl: _omittedLogo, ...restSettings } = state.settings;
  const v3Settings: V3AppSettings = stripUndefinedDeep({
    ...restSettings,
    ...(settingsLogoRefHash ? { logoRefHash: settingsLogoRefHash } : {}),
  });

  const { idFormatRules, counters } = splitIdFormats(state.idFormats);

  const settingsDoc: V3SettingsDoc = stripUndefinedDeep({
    settings: v3Settings,
    idFormatRules,
    openingBalance: state.openingBalance,
    ...(state.openingBalancePromptDismissed !== undefined
      ? { openingBalancePromptDismissed: state.openingBalancePromptDismissed }
      : {}),
    settingsSeq,
  });

  const securityDoc: V3SecurityDoc = stripUndefinedDeep({
    users: state.users || [],
    rolePermissions: state.rolePermissions,
    notificationRules: state.notificationRules || [],
    securitySeq,
  });

  const syncMetaDoc: V3SyncMetaDoc = {
    schemaVersion: 3,
    cutoverState: 'legacy',
    legacyWritesLocked: false,
    minClientVersion: 3,
    currentSeq: baseSyncSeq,
    settingsSeq,
    securitySeq,
    cutoverSeq: baseSyncSeq,
    cutoverSettingsSeq: settingsSeq,
    cutoverSecuritySeq: securitySeq,
  };

  return {
    records,
    logos,
    configs: {
      syncMeta: syncMetaDoc,
      settings: settingsDoc,
      counters,
      security: securityDoc,
    },
    logoStats,
    excludedAuditCount: Array.isArray(state.blackBox) ? state.blackBox.length : 0,
  };
}

export function hydrateRecordsToState(params: {
  records: V3RecordEnvelope[];
  configs: {
    settings: V3SettingsDoc;
    counters: V3CountersDoc;
    security: V3SecurityDoc;
  };
  logos?: V3LogoEnvelope[] | Record<string, string>;
  blackBox?: BlackBoxEvent[];
  restoreInvoiceLogoSnapshots?: boolean;
  syncRevision?: number;
}): ErpState {
  const logoLookup: Record<string, string> = {};
  if (Array.isArray(params.logos)) {
    for (const logo of params.logos) {
      logoLookup[logo.logoHash] = logo.dataUrl;
    }
  } else if (params.logos) {
    Object.assign(logoLookup, params.logos);
  }

  const buckets = new Map<RecordEntityType, Array<Record<string, unknown>>>();
  for (const entityType of RECORD_ENTITY_TYPES) {
    buckets.set(entityType, []);
  }

  for (const rec of params.records) {
    if (rec.isDeleted) continue;
    const arr = buckets.get(rec.entityType);
    if (!arr) continue;

    if (rec.entityType === 'invoice') {
      const invData: Record<string, unknown> = { ...rec.data };
      const refHash = typeof invData.logoRefHash === 'string' ? invData.logoRefHash : undefined;
      if (params.restoreInvoiceLogoSnapshots && refHash && logoLookup[refHash]) {
        invData.logoSnapshotDataUrl = logoLookup[refHash];
      }
      delete invData.logoRefHash;
      arr.push(stripUndefinedDeep(invData));
    } else {
      arr.push(stripUndefinedDeep({ ...rec.data }));
    }
  }

  const { logoRefHash: settingsLogoHash, ...restSettings } = params.configs.settings.settings;
  const settings: AppSettings = stripUndefinedDeep({
    ...restSettings,
    ...(settingsLogoHash && logoLookup[settingsLogoHash]
      ? { companyLogoDataUrl: logoLookup[settingsLogoHash] }
      : {}),
  });

  const idFormats = combineIdFormats(
    params.configs.settings.idFormatRules,
    params.configs.counters
  );

  const state: ErpState = {
    ...(params.syncRevision !== undefined ? { syncRevision: params.syncRevision } : {}),
    settings,
    idFormats,
    openingBalance: params.configs.settings.openingBalance,
    ...(params.configs.settings.openingBalancePromptDismissed !== undefined
      ? { openingBalancePromptDismissed: params.configs.settings.openingBalancePromptDismissed }
      : {}),
    users: params.configs.security.users,
    rolePermissions: params.configs.security.rolePermissions,
    notificationRules: params.configs.security.notificationRules,
    categories: (buckets.get('category') || []) as unknown as ErpState['categories'],
    customers: (buckets.get('customer') || []) as unknown as ErpState['customers'],
    products: (buckets.get('product') || []) as unknown as ErpState['products'],
    services: (buckets.get('service') || []) as unknown as ErpState['services'],
    prices: (buckets.get('price') || []) as unknown as ErpState['prices'],
    customerCustomPrices: (buckets.get('custom_price') || []) as unknown as ErpState['customerCustomPrices'],
    deliveryOptions: (buckets.get('delivery_opt') || []) as unknown as ErpState['deliveryOptions'],
    orders: (buckets.get('order') || []) as unknown as ErpState['orders'],
    corporateCustomers: (buckets.get('corp_customer') || []) as unknown as ErpState['corporateCustomers'],
    corporateMovements: (buckets.get('corp_movement') || []) as unknown as ErpState['corporateMovements'],
    corporateRewashRecords: (buckets.get('corp_rewash') || []) as unknown as ErpState['corporateRewashRecords'],
    suppliers: (buckets.get('supplier') || []) as unknown as ErpState['suppliers'],
    chemicals: (buckets.get('chemical') || []) as unknown as ErpState['chemicals'],
    stockMovements: (buckets.get('stock_movement') || []) as unknown as ErpState['stockMovements'],
    accounts: (buckets.get('account') || []) as unknown as ErpState['accounts'],
    journalEntries: (buckets.get('journal') || []) as unknown as ErpState['journalEntries'],
    employees: (buckets.get('employee') || []) as unknown as ErpState['employees'],
    payrollRecords: (buckets.get('payroll') || []) as unknown as ErpState['payrollRecords'],
    staffFines: (buckets.get('staff_fine') || []) as unknown as ErpState['staffFines'],
    expenses: (buckets.get('expense') || []) as unknown as ErpState['expenses'],
    invoices: (buckets.get('invoice') || []) as unknown as ErpState['invoices'],
    tasks: (buckets.get('task') || []) as unknown as ErpState['tasks'],
    notifications: (buckets.get('notification') || []) as unknown as ErpState['notifications'],
    blackBox: params.blackBox || [],
  };

  return state;
}

// --- Record-Level Diff (Minimal Writes) ---

export function diffStateRecords(params: {
  prevState: ErpState;
  nextState: ErpState;
  baseVersions?: Record<string, number>;
  nextSyncSeq: number;
  updatedAtMs: number;
  originClientId: string;
}): RecordDiffResult {
  const prev = flattenStateToRecords(params.prevState, {
    originClientId: params.originClientId,
    updatedAtMs: params.updatedAtMs,
    baseSyncSeq: params.nextSyncSeq,
  });
  const next = flattenStateToRecords(params.nextState, {
    originClientId: params.originClientId,
    updatedAtMs: params.updatedAtMs,
    baseSyncSeq: params.nextSyncSeq,
  });

  const prevById = new Map<string, V3RecordEnvelope>();
  for (const r of prev.records) prevById.set(r.docId, r);

  const nextById = new Map<string, V3RecordEnvelope>();
  for (const r of next.records) nextById.set(r.docId, r);

  const upserts: V3RecordEnvelope[] = [];
  for (const r of next.records) {
    const old = prevById.get(r.docId);
    if (!old || stableJsonStringify(old.data) !== stableJsonStringify(r.data)) {
      const prevVersion = params.baseVersions?.[r.docId] ?? (old ? 1 : 0);
      upserts.push({
        ...r,
        recordVersion: prevVersion + 1,
        syncSeq: params.nextSyncSeq,
        updatedAtMs: params.updatedAtMs,
        originClientId: params.originClientId,
      });
    }
  }

  const tombstones: V3RecordEnvelope[] = [];
  for (const old of prev.records) {
    if (!nextById.has(old.docId)) {
      const prevVersion = params.baseVersions?.[old.docId] ?? 1;
      tombstones.push({
        docId: old.docId,
        entityType: old.entityType,
        recordId: old.recordId,
        data: {},
        isDeleted: true,
        recordVersion: prevVersion + 1,
        syncSeq: params.nextSyncSeq,
        updatedAtMs: params.updatedAtMs,
        originClientId: params.originClientId,
      });
    }
  }

  const settingsChanged =
    stableJsonStringify(prev.configs.settings) !== stableJsonStringify(next.configs.settings);
  const securityChanged =
    stableJsonStringify(prev.configs.security) !== stableJsonStringify(next.configs.security);
  const countersChanged =
    stableJsonStringify(prev.configs.counters) !== stableJsonStringify(next.configs.counters);

  return {
    upserts,
    tombstones,
    settingsChanged,
    securityChanged,
    countersChanged,
    totalRecordOps: upserts.length + tombstones.length,
  };
}

// --- Verification Totals (Exact Counts & Rounded Money Totals) ---

export function computeVerificationTotals(state: ErpState): VerificationTotals {
  const recordCounts = {} as Record<RecordEntityType, number>;
  let totalRecords = 0;

  for (const spec of RECORD_ENTITY_SPECS) {
    const list = (state[spec.stateField] as unknown[]) || [];
    recordCounts[spec.entityType] = list.length;
    totalRecords += list.length;
  }

  const orders = state.orders || [];
  const invoices = state.invoices || [];
  const customers = state.customers || [];
  const corporate = state.corporateCustomers || [];
  const suppliers = state.suppliers || [];
  const accounts = state.accounts || [];
  const journals = state.journalEntries || [];
  const employees = state.employees || [];
  const payroll = state.payrollRecords || [];
  const fines = state.staffFines || [];
  const expenses = state.expenses || [];
  const chemicals = state.chemicals || [];

  let journalDebitTotal = 0;
  let journalCreditTotal = 0;
  for (const j of journals) {
    for (const line of j.lines || []) {
      journalDebitTotal += Number(line.debit) || 0;
      journalCreditTotal += Number(line.credit) || 0;
    }
  }

  return {
    recordCounts,
    totalRecords,
    moneyTotals: {
      ordersTotalAmount: roundMoney(orders.reduce((s, o) => s + (Number(o.totalAmount) || 0), 0)),
      ordersPaidAmount: roundMoney(orders.reduce((s, o) => s + (Number(o.paidAmount) || 0), 0)),
      invoicesGrandTotal: roundMoney(invoices.reduce((s, i) => s + (Number(i.grandTotal) || 0), 0)),
      invoicesPaidAmount: roundMoney(invoices.reduce((s, i) => s + (Number(i.paidAmount) || 0), 0)),
      invoicesDueAmount: roundMoney(invoices.reduce((s, i) => s + (Number(i.dueAmount) || 0), 0)),
      customersOutstanding: roundMoney(
        customers.reduce((s, c) => s + (Number(c.outstandingBalance) || 0), 0)
      ),
      customersAdvance: roundMoney(
        customers.reduce((s, c) => s + (Number(c.advanceBalance) || 0), 0)
      ),
      corporateOutstanding: roundMoney(
        corporate.reduce((s, c) => s + (Number(c.outstandingBalance) || 0), 0)
      ),
      corporateAdvance: roundMoney(
        corporate.reduce((s, c) => s + (Number(c.advanceBalance) || 0), 0)
      ),
      suppliersDue: roundMoney(suppliers.reduce((s, x) => s + (Number(x.dueBalance) || 0), 0)),
      accountsBalanceSum: roundMoney(accounts.reduce((s, a) => s + (Number(a.balance) || 0), 0)),
      journalDebitTotal: roundMoney(journalDebitTotal),
      journalCreditTotal: roundMoney(journalCreditTotal),
      employeesSalaryDue: roundMoney(employees.reduce((s, e) => s + (Number(e.salaryDue) || 0), 0)),
      employeesAdvance: roundMoney(
        employees.reduce((s, e) => s + (Number(e.advanceBalance) || 0), 0)
      ),
      payrollGrossTotal: roundMoney(payroll.reduce((s, p) => s + (Number(p.grossAmount) || 0), 0)),
      payrollNetPaidTotal: roundMoney(payroll.reduce((s, p) => s + (Number(p.netPaid) || 0), 0)),
      finesActiveTotal: roundMoney(
        fines
          .filter((f) => f.status === 'Active')
          .reduce((s, f) => s + (Number(f.amount) || 0), 0)
      ),
      finesAllTotal: roundMoney(fines.reduce((s, f) => s + (Number(f.amount) || 0), 0)),
      expensesTotal: roundMoney(expenses.reduce((s, x) => s + (Number(x.amount) || 0), 0)),
      inventoryValuation: roundMoney(
        chemicals.reduce(
          (s, c) => s + (Number(c.currentQty) || 0) * (Number(c.purchaseCost) || 0),
          0
        )
      ),
    },
  };
}

// --- Firestore Document & Index Entry Byte Sizing (Enterprise Edition) ---

function estimateFirestoreValueBytes(value: unknown): number {
  if (value === null || value === undefined) return 1;
  const t = typeof value;
  if (t === 'boolean') return 1;
  if (t === 'number') return 8;
  if (t === 'string') return utf8ByteLength(value as string) + 1;
  if (Array.isArray(value)) {
    let sum = 0;
    for (const item of value) sum += estimateFirestoreValueBytes(item);
    return sum;
  }
  if (t === 'object') {
    let sum = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      sum += utf8ByteLength(k) + 1 + estimateFirestoreValueBytes(v);
    }
    return sum;
  }
  return 0;
}

export function estimateDocPathBytes(collection: string, docId: string): number {
  // Collection + doc ID UTF-8 + 16-byte Firestore resource name framing
  return utf8ByteLength(collection) + 1 + utf8ByteLength(docId) + 1 + 16;
}

export function estimateFirestoreDocBytes(
  collection: string,
  docId: string,
  data: Record<string, unknown>
): number {
  return 32 + estimateDocPathBytes(collection, docId) + estimateFirestoreValueBytes(data);
}

export function bytesToWriteUnits(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / 1024));
}

export function bytesToReadUnits(bytes: number): number {
  return Math.max(1, Math.ceil(bytes / 4096));
}

function estimateIndexEntryBytes(collection: string, docId: string, values: unknown[]): number {
  let valueBytes = 0;
  for (const v of values) valueBytes += estimateFirestoreValueBytes(v);
  // 32-byte index entry framing + doc name + encoded index key values
  return 32 + estimateDocPathBytes(collection, docId) + valueBytes;
}

// --- Zero-Write Migration Dry Run (Safe Before Any Lock) ---

export interface DryRunOptions {
  includeOptionalVerificationIndex?: boolean;
  estimatedLegacyReadUnits?: number;
  nowIso?: string;
}

export function runMigrationDryRun(
  state: ErpState,
  options: DryRunOptions = {}
): MigrationDryRunReport {
  const includeOptional = Boolean(options.includeOptionalVerificationIndex);
  const generatedAt = options.nowIso ?? new Date().toISOString();

  const bundle = flattenStateToRecords(state, {
    originClientId: 'dry-run',
    updatedAtMs: Date.now(),
    baseSyncSeq: 1,
  });

  const verificationTotals = computeVerificationTotals(state);

  const entityMap = new Map<RecordEntityType, EntityDryRunRow>();
  for (const spec of RECORD_ENTITY_SPECS) {
    entityMap.set(spec.entityType, {
      entityType: spec.entityType,
      label: spec.label,
      count: 0,
      minBytes: Number.POSITIVE_INFINITY,
      avgBytes: 0,
      maxBytes: 0,
      totalBytes: 0,
      docWriteUnits: 0,
      indexEntries: 0,
      indexBytes: 0,
      indexWriteUnits: 0,
      totalWriteUnits: 0,
      warningCount: 0,
      oversizedCount: 0,
      largestDocId: null,
    });
  }

  const oversizedDocs: MigrationDryRunReport['oversizedDocs'] = [];
  let totalDocBytes = 0;
  let migrationDocWriteUnits = 0;
  let syncSeqIdxBytes = 0;
  let syncSeqIdxUnits = 0;
  let isDeletedIdxBytes = 0;
  let isDeletedIdxUnits = 0;
  let optionalIdxBytes = 0;
  let optionalIdxUnits = 0;
  let totalColdLoadReadUnits = 0;

  for (const rec of bundle.records) {
    const payload = {
      entityType: rec.entityType,
      recordId: rec.recordId,
      data: rec.data,
      isDeleted: rec.isDeleted,
      recordVersion: rec.recordVersion,
      syncSeq: rec.syncSeq,
      updatedAtMs: rec.updatedAtMs,
      originClientId: rec.originClientId,
      updatedByUid: 'uid_placeholder_28chars_0000',
      updatedAt: 0, // timestamp = 8 bytes
    };
    const bytes = estimateFirestoreDocBytes('rinse_records', rec.docId, payload);
    const docUnits = bytesToWriteUnits(bytes);
    totalColdLoadReadUnits += bytesToReadUnits(bytes);

    const eSyncSeqBytes = estimateIndexEntryBytes('rinse_records', rec.docId, [rec.syncSeq]);
    const eSyncSeqUnits = bytesToWriteUnits(eSyncSeqBytes);
    const eIsDeletedBytes = estimateIndexEntryBytes('rinse_records', rec.docId, [rec.isDeleted]);
    const eIsDeletedUnits = bytesToWriteUnits(eIsDeletedBytes);
    const eOptBytes = estimateIndexEntryBytes('rinse_records', rec.docId, [
      rec.entityType,
      rec.isDeleted,
      rec.syncSeq,
    ]);
    const eOptUnits = bytesToWriteUnits(eOptBytes);

    syncSeqIdxBytes += eSyncSeqBytes;
    syncSeqIdxUnits += eSyncSeqUnits;
    isDeletedIdxBytes += eIsDeletedBytes;
    isDeletedIdxUnits += eIsDeletedUnits;
    optionalIdxBytes += eOptBytes;
    optionalIdxUnits += eOptUnits;

    const rowIndexEntries = includeOptional ? 3 : 2;
    const rowIndexBytes = eSyncSeqBytes + eIsDeletedBytes + (includeOptional ? eOptBytes : 0);
    const rowIndexUnits = eSyncSeqUnits + eIsDeletedUnits + (includeOptional ? eOptUnits : 0);

    const row = entityMap.get(rec.entityType)!;
    row.count += 1;
    row.minBytes = Math.min(row.minBytes, bytes);
    if (bytes > row.maxBytes) {
      row.maxBytes = bytes;
      row.largestDocId = rec.docId;
    }
    row.totalBytes += bytes;
    row.docWriteUnits += docUnits;
    row.indexEntries += rowIndexEntries;
    row.indexBytes += rowIndexBytes;
    row.indexWriteUnits += rowIndexUnits;
    row.totalWriteUnits += docUnits + rowIndexUnits;

    if (bytes > 1_000_000) {
      row.oversizedCount += 1;
      oversizedDocs.push({ docId: rec.docId, entityType: rec.entityType, bytes, severity: 'critical' });
    } else if (bytes > 100_000) {
      row.warningCount += 1;
      oversizedDocs.push({ docId: rec.docId, entityType: rec.entityType, bytes, severity: 'warning' });
    }

    totalDocBytes += bytes;
    migrationDocWriteUnits += docUnits;
  }

  const entityBreakdown: EntityDryRunRow[] = RECORD_ENTITY_SPECS.map((spec) => {
    const row = entityMap.get(spec.entityType)!;
    if (row.count === 0) {
      row.minBytes = 0;
      row.avgBytes = 0;
    } else {
      row.avgBytes = Math.round(row.totalBytes / row.count);
    }
    return row;
  });

  // Config documents (0 indexes, direct doc ID access)
  const configEntries: Array<{ docId: string; data: Record<string, unknown> }> = [
    { docId: 'sync_meta', data: bundle.configs.syncMeta as unknown as Record<string, unknown> },
    {
      docId: 'migration_status',
      data: {
        status: 'dry_run',
        sourceRev: state.syncRevision ?? 1,
        completedBuckets: RECORD_ENTITY_TYPES.slice(),
        cursorOffset: 0,
        sourceTotals: verificationTotals.recordCounts,
        targetTotals: verificationTotals.recordCounts,
      },
    },
    { docId: 'settings', data: bundle.configs.settings as unknown as Record<string, unknown> },
    {
      docId: 'counters',
      data: {
        ...bundle.configs.counters,
        updatedByUid: 'uid_placeholder_28chars_0000',
        updatedAt: 0,
      },
    },
    { docId: 'security', data: bundle.configs.security as unknown as Record<string, unknown> },
  ];

  const configSizes = configEntries.map((entry) => {
    const bytes = estimateFirestoreDocBytes('rinse_config', entry.docId, entry.data);
    const writeUnits = bytesToWriteUnits(bytes);
    totalDocBytes += bytes;
    migrationDocWriteUnits += writeUnits;
    if (entry.docId === 'settings' || entry.docId === 'security' || entry.docId === 'counters' || entry.docId === 'sync_meta') {
      totalColdLoadReadUnits += bytesToReadUnits(bytes);
    }
    return { docId: `rinse_config/${entry.docId}`, bytes, writeUnits };
  });

  // Logo documents (0 indexes, immutable content-addressed)
  for (const logo of bundle.logos) {
    const bytes = estimateFirestoreDocBytes('rinse_logos', logo.docId, {
      logoHash: logo.logoHash,
      dataUrl: logo.dataUrl,
      mimeType: logo.mimeType,
      byteLength: logo.byteLength,
      createdByUid: 'uid_placeholder_28chars_0000',
      createdAt: 0,
    });
    const writeUnits = bytesToWriteUnits(bytes);
    totalDocBytes += bytes;
    migrationDocWriteUnits += writeUnits;
    totalColdLoadReadUnits += bytesToReadUnits(bytes);
    if (bytes > 450_000) {
      oversizedDocs.push({
        docId: `rinse_logos/${logo.docId.slice(0, 16)}...`,
        entityType: 'logo',
        bytes,
        severity: bytes > 1_000_000 ? 'critical' : 'warning',
      });
    }
  }

  const recordCount = bundle.records.length;
  const indexBreakdown: DryRunIndexRow[] = [
    {
      id: 'rinse_records_syncSeq_name',
      collection: 'rinse_records',
      fields: ['syncSeq ASC', '__name__ ASC'],
      purpose: 'Delta sync (syncSeq > lastSyncSeq) & live listener',
      included: true,
      entryCount: recordCount,
      totalEntryBytes: syncSeqIdxBytes,
      writeUnits: syncSeqIdxUnits,
    },
    {
      id: 'rinse_records_isDeleted_name',
      collection: 'rinse_records',
      fields: ['isDeleted ASC', '__name__ ASC'],
      purpose: 'Cold initial load of active records',
      included: true,
      entryCount: recordCount,
      totalEntryBytes: isDeletedIdxBytes,
      writeUnits: isDeletedIdxUnits,
    },
    {
      id: 'rinse_audit_timestamp_name',
      collection: 'rinse_audit',
      fields: ['timestampMs DESC', '__name__ DESC'],
      purpose: 'Lazy paged audit screen (v3)',
      included: true,
      entryCount: 0, // existing audit docs are NOT rewritten during migration
      totalEntryBytes: 0,
      writeUnits: 0,
    },
    {
      id: 'rinse_audit_memberUids_timestamp_name',
      collection: 'rinse_audit',
      fields: ['memberUids CONTAINS', 'timestampMs DESC', '__name__ DESC'],
      purpose: 'Post-rollback audit reads for old app staff accounts',
      included: true,
      entryCount: 0, // existing audit docs are NOT rewritten during migration
      totalEntryBytes: 0,
      writeUnits: 0,
    },
    {
      id: 'rinse_records_entity_deleted_syncSeq',
      collection: 'rinse_records',
      fields: ['entityType ASC', 'isDeleted ASC', 'syncSeq ASC'],
      purpose: 'Optional per-entity server-side verification queries',
      included: includeOptional,
      entryCount: includeOptional ? recordCount : 0,
      totalEntryBytes: includeOptional ? optionalIdxBytes : 0,
      writeUnits: includeOptional ? optionalIdxUnits : 0,
    },
  ];

  const totalIndexEntries = indexBreakdown.reduce((s, r) => s + r.entryCount, 0);
  const totalIndexBytes = indexBreakdown.reduce((s, r) => s + r.totalEntryBytes, 0);
  const migrationIndexWriteUnits = indexBreakdown.reduce((s, r) => s + r.writeUnits, 0);
  const migrationTotalWriteUnits = migrationDocWriteUnits + migrationIndexWriteUnits;

  const estimatedLegacyReadUnits =
    options.estimatedLegacyReadUnits ?? Math.max(50, Math.ceil(totalDocBytes / 4096) + 20);
  const pctOfDailyWriteQuota = roundMoney((migrationTotalWriteUnits / 40_000) * 100);

  let quotaWarningLevel: MigrationDryRunReport['quotaWarningLevel'] = 'ok';
  let recommendedBatchPacing = 'Safe to complete in one run (resumable batches of 150–200 docs).';
  if (migrationTotalWriteUnits > 40_000) {
    quotaWarningLevel = 'exceeds';
    const days = Math.ceil(migrationTotalWriteUnits / 32_000);
    recommendedBatchPacing = `Exceeds 40,000 daily free write units. Split migration across ~${days} days using resumable checkpoints (recommended max ~32,000 units/day).`;
  } else if (migrationTotalWriteUnits > 28_000) {
    quotaWarningLevel = 'caution';
    recommendedBatchPacing =
      'Uses >70% of one day’s free write quota. Run early after quota reset (midnight Pacific) or pause/resume across two sessions.';
  }

  // Per-order cost model: 1 new order + 1 new invoice + 1 updated customer + 1 new journal
  // + 2 updated accounts + updated rinse_config/counters + updated sync_meta + 1 new rinse_audit
  const avgOrderBytes = Math.max(600, entityMap.get('order')?.avgBytes || 1200);
  const avgInvoiceBytes = Math.max(500, entityMap.get('invoice')?.avgBytes || 900);
  const avgCustomerBytes = Math.max(300, entityMap.get('customer')?.avgBytes || 500);
  const avgJournalBytes = Math.max(350, entityMap.get('journal')?.avgBytes || 600);
  const avgAccountBytes = Math.max(200, entityMap.get('account')?.avgBytes || 280);
  const oneOrderDocWriteUnits =
    bytesToWriteUnits(avgOrderBytes) +
    bytesToWriteUnits(avgInvoiceBytes) +
    bytesToWriteUnits(avgCustomerBytes) +
    bytesToWriteUnits(avgJournalBytes) +
    bytesToWriteUnits(avgAccountBytes) * 2 +
    1 + // rinse_config/counters
    1 + // rinse_config/sync_meta
    2; // 1 new rinse_audit (~1.2–1.8 KiB)

  // Index writes for 1 new order:
  // - 3 new rinse_records (order, invoice, journal) * (2 or 3) indexes
  // - 3 updated rinse_records (customer, 2 accounts): syncSeq delete+insert = 2 units (+ optional index delete+insert = 2)
  // - 1 new rinse_audit * 2 indexes (v3 timestamp + rollback compat memberUids) = 2
  const oneOrderIndexWriteUnits =
    3 * (includeOptional ? 3 : 2) +
    3 * (includeOptional ? 4 : 2) +
    2;

  return {
    generatedAt,
    writesPerformed: 0,
    requiresLock: false,
    includeOptionalVerificationIndex: includeOptional,
    freeTierDailyReadUnits: 50_000,
    freeTierDailyWriteUnits: 40_000,
    totalRecordDocs: recordCount,
    totalConfigDocs: configSizes.length,
    totalLogoDocs: bundle.logos.length,
    totalDocsToWrite: recordCount + configSizes.length + bundle.logos.length,
    excludedAuditCount: bundle.excludedAuditCount,
    totalDocBytes,
    totalIndexEntries,
    totalIndexBytes,
    migrationDocWriteUnits,
    migrationIndexWriteUnits,
    migrationTotalWriteUnits,
    migrationEstimatedReadUnits: estimatedLegacyReadUnits,
    pctOfDailyWriteQuota,
    quotaWarningLevel,
    recommendedBatchPacing,
    entityBreakdown,
    indexBreakdown,
    configSizes,
    logoStats: bundle.logoStats,
    verificationTotals,
    oversizedDocs,
    scenarios: {
      dryRun: {
        readUnits: 0, // When run over in-memory/cached ErpState; server read noted below
        docWriteUnits: 0,
        indexWriteUnits: 0,
        totalWriteUnits: 0,
        notes: 'Runs strictly in memory on loaded state (0 Firestore writes, 0 server reads).',
      },
      coldFirstLoad: {
        readUnits: totalColdLoadReadUnits + 4, // + workspace_config/primary lookups across initial queries
        docWriteUnits: 0,
        indexWriteUnits: 0,
        totalWriteUnits: 0,
        notes: 'New browser with empty IndexedDB cache; cached locally afterwards.',
      },
      warmReloadZeroChanges: {
        readUnits: 2, // 1 sync_meta + 1 workspace_config/primary rule lookup
        docWriteUnits: 0,
        indexWriteUnits: 0,
        totalWriteUnits: 0,
        notes: '1 sync_meta read + 1 workspace membership lookup; 0 record/config reads when unchanged.',
      },
      warmReloadTenChanges: {
        readUnits: 13, // sync_meta + 10 records + 2 rule lookups
        docWriteUnits: 0,
        indexWriteUnits: 0,
        totalWriteUnits: 0,
        notes: '1 sync_meta + 10 changed records + 2 workspace lookups (+1 if settings/security changed).',
      },
      oneNewOrder: {
        readUnits: 10, // workspace lookup + sync_meta + counters + order/cust/journal/2 accts + audit check
        docWriteUnits: oneOrderDocWriteUnits,
        indexWriteUnits: oneOrderIndexWriteUnits,
        totalWriteUnits: oneOrderDocWriteUnits + oneOrderIndexWriteUnits,
        notes:
          'Includes order + invoice + customer + journal + 2 accounts + counters + sync_meta + 1 rinse_audit + all index entries (incl. syncSeq delete+insert on updated docs).',
      },
    },
    optionalIndexExtraMigrationUnits: optionalIdxUnits,
    caveat:
      'Estimates follow Firestore Enterprise Edition billing (1 KiB write tranches per doc and per affected index entry; 4 KiB read units; +1 lookup per request for workspace_config/primary). Live Firebase Console usage metrics remain authoritative.',
  };
}
