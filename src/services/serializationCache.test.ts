import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { INITIAL_ERP_STATE } from '../data/seedData';
import { ErpState, Order } from '../types/erp';
import {
  clearSerializationCache,
  computeBusinessStateHash,
  computeSectionHashes,
  getSerializationCacheStats,
  serializeErpStateToSections,
  serializeStateSectionHashes,
} from './firestoreSync';

const MAX_SECTION_BYTES = 350_000;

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

function stripUndefinedDeepRef<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeepRef(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v === undefined) continue;
    out[k] = stripUndefinedDeepRef(v);
  }
  return out as T;
}

function stripHashExcludedKeysRef(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((i) => stripHashExcludedKeysRef(i));
  const out: Record<string, unknown> = {};
  const rec = value as Record<string, unknown>;
  for (const key of Object.keys(rec).sort()) {
    if (HASH_EXCLUDED_KEYS.has(key)) continue;
    const val = rec[key];
    if (val === undefined) continue;
    out[key] = stripHashExcludedKeysRef(val);
  }
  return out;
}

function estimateBytesRef(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

function splitArrayByBytesRef<T>(items: T[], maxBytes: number): T[][] {
  if (items.length === 0) return [[]];
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 2;
  for (const item of items) {
    const itemBytes = estimateBytesRef(item) + 2;
    if (current.length > 0 && currentBytes + itemBytes > maxBytes) {
      chunks.push(current);
      current = [item];
      currentBytes = itemBytes + 2;
    } else {
      current.push(item);
      currentBytes += itemBytes;
    }
  }
  if (current.length > 0) chunks.push(current);
  return chunks.length > 0 ? chunks : [[]];
}

function stripInvoiceLogoSnapshotRef(inv: Record<string, unknown>): Record<string, unknown> {
  if (!('logoSnapshotDataUrl' in inv)) return inv;
  const copy = { ...inv };
  delete copy.logoSnapshotDataUrl;
  return copy;
}

function uncachedReferenceSerialize(state: ErpState) {
  const s = stripUndefinedDeepRef(state);
  const docs: Array<{
    docId: string;
    section: string;
    chunkIndex: number;
    totalChunks: number;
    payload: Record<string, unknown>;
  }> = [];

  docs.push({
    docId: 'meta',
    section: 'meta',
    chunkIndex: 0,
    totalChunks: 1,
    payload: {
      schemaVersion: s.schemaVersion ?? 2,
      lastUpdatedAt: s.lastUpdatedAt || new Date().toISOString(),
      lastUpdatedBy: s.lastUpdatedBy || 'User',
      openingBalancePromptDismissed: Boolean(s.openingBalancePromptDismissed),
    },
  });

  const settingsCopy = { ...s.settings };
  if (settingsCopy.companyLogoDataUrl && estimateBytesRef(settingsCopy.companyLogoDataUrl) > 450_000) {
    delete settingsCopy.companyLogoDataUrl;
    delete settingsCopy.companyLogoMimeType;
  }
  docs.push({
    docId: 'settings',
    section: 'settings',
    chunkIndex: 0,
    totalChunks: 1,
    payload: {
      settings: settingsCopy,
      idFormats: s.idFormats,
      openingBalance: s.openingBalance,
    },
  });

  docs.push({
    docId: 'security',
    section: 'security',
    chunkIndex: 0,
    totalChunks: 1,
    payload: {
      users: s.users,
      rolePermissions: s.rolePermissions,
    },
  });

  docs.push({
    docId: 'catalogue',
    section: 'catalogue',
    chunkIndex: 0,
    totalChunks: 1,
    payload: {
      categories: s.categories,
      products: s.products,
      services: s.services,
      prices: s.prices,
      customerCustomPrices: s.customerCustomPrices,
      deliveryOptions: s.deliveryOptions,
    },
  });

  const customerChunks = splitArrayByBytesRef(s.customers, MAX_SECTION_BYTES);
  customerChunks.forEach((items, idx) => {
    docs.push({
      docId: idx === 0 ? 'customers' : `customers__${idx}`,
      section: 'customers',
      chunkIndex: idx,
      totalChunks: customerChunks.length,
      payload: { items },
    });
  });

  const corpChunks = splitArrayByBytesRef(s.corporateMovements, MAX_SECTION_BYTES);
  corpChunks.forEach((movements, idx) => {
    docs.push({
      docId: idx === 0 ? 'corporate' : `corporate__${idx}`,
      section: 'corporate',
      chunkIndex: idx,
      totalChunks: corpChunks.length,
      payload:
        idx === 0
          ? {
              corporateCustomers: s.corporateCustomers,
              corporateRewashRecords: s.corporateRewashRecords || [],
              corporateMovements: movements,
            }
          : { corporateMovements: movements },
    });
  });

  const orderChunks = splitArrayByBytesRef(s.orders, MAX_SECTION_BYTES);
  orderChunks.forEach((items, idx) => {
    docs.push({
      docId: idx === 0 ? 'orders' : `orders__${idx}`,
      section: 'orders',
      chunkIndex: idx,
      totalChunks: orderChunks.length,
      payload: { items },
    });
  });

  const sanitizedInvoices = s.invoices.map(
    (inv) => stripInvoiceLogoSnapshotRef(inv as unknown as Record<string, unknown>)
  );
  const invChunks = splitArrayByBytesRef(sanitizedInvoices, MAX_SECTION_BYTES);
  invChunks.forEach((items, idx) => {
    docs.push({
      docId: idx === 0 ? 'invoices' : `invoices__${idx}`,
      section: 'invoices',
      chunkIndex: idx,
      totalChunks: invChunks.length,
      payload: { items },
    });
  });

  const journalChunks = splitArrayByBytesRef(s.journalEntries, MAX_SECTION_BYTES);
  journalChunks.forEach((entries, idx) => {
    docs.push({
      docId: idx === 0 ? 'accounting' : `accounting__${idx}`,
      section: 'accounting',
      chunkIndex: idx,
      totalChunks: journalChunks.length,
      payload: idx === 0 ? { accounts: s.accounts, journalEntries: entries } : { journalEntries: entries },
    });
  });

  const stockChunks = splitArrayByBytesRef(s.stockMovements, MAX_SECTION_BYTES);
  stockChunks.forEach((movements, idx) => {
    docs.push({
      docId: idx === 0 ? 'inventory' : `inventory__${idx}`,
      section: 'inventory',
      chunkIndex: idx,
      totalChunks: stockChunks.length,
      payload:
        idx === 0
          ? { suppliers: s.suppliers, chemicals: s.chemicals, stockMovements: movements }
          : { stockMovements: movements },
    });
  });

  const payrollChunks = splitArrayByBytesRef(s.payrollRecords, MAX_SECTION_BYTES);
  payrollChunks.forEach((records, idx) => {
    docs.push({
      docId: idx === 0 ? 'employees' : `employees__${idx}`,
      section: 'employees',
      chunkIndex: idx,
      totalChunks: payrollChunks.length,
      payload:
        idx === 0
          ? {
              employees: s.employees,
              payrollRecords: records,
              staffFines: s.staffFines || [],
              expenses: s.expenses,
            }
          : { payrollRecords: records },
    });
  });

  const notifChunks = splitArrayByBytesRef(s.notifications, MAX_SECTION_BYTES);
  notifChunks.forEach((notifs, idx) => {
    docs.push({
      docId: idx === 0 ? 'tasks' : `tasks__${idx}`,
      section: 'tasks',
      chunkIndex: idx,
      totalChunks: notifChunks.length,
      payload:
        idx === 0
          ? { tasks: s.tasks, notifications: notifs, notificationRules: s.notificationRules }
          : { notifications: notifs },
    });
  });

  const sectionHashes: Record<string, string> = {};
  const sectionTotalChunks: Record<string, number> = {};
  const entries: Array<[string, string]> = [];
  for (const d of docs) {
    const hashJson = JSON.stringify(stripHashExcludedKeysRef(d.payload));
    sectionHashes[d.docId] = hashJson;
    if (d.section === 'blackbox') continue;
    sectionTotalChunks[d.section] = Math.max(sectionTotalChunks[d.section] || 0, Math.trunc(d.totalChunks));
    if (d.section === 'tasks' && d.chunkIndex > 0) continue;
    entries.push([d.docId, hashJson]);
  }
  for (const [sec, count] of Object.entries(sectionTotalChunks)) {
    entries.push([`__chunkCount:${sec}`, String(count)]);
  }
  entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

  return {
    docs,
    sectionHashes,
    sectionTotalChunks,
    businessJson: JSON.stringify(entries),
  };
}

function makeOrder(i: number): Order {
  const num = String(i + 1).padStart(4, '0');
  return {
    id: `ORD-TST-${num}`,
    customerId: 'cust-1',
    customerName: `Test Customer ${i % 50}`,
    deliveryOptionId: 'del-reg',
    deliveryOptionName: 'Regular (48h)',
    createdAt: '2026-12-01T10:00:00.000Z',
    expectedDeliveryAt: '2026-12-03T10:00:00.000Z',
    physicallyReceived: true,
    stage: 'Received',
    stageHistory: [{ stage: 'Received', timestamp: '2026-12-01T10:00:00.000Z', user: 'Owner', note: 'Seed' }],
    lines: [
      {
        id: `ln-${num}-1`,
        productId: 'prod-1',
        productName: 'Shirt',
        serviceId: 'srv-1',
        serviceName: 'Wash & Press',
        unitPrice: 50,
        quantityOrdered: 2,
        quantityReceived: 2,
        quantityDelivered: 0,
        quantityRewash: 0,
        discount: 0,
      },
      {
        id: `ln-${num}-2`,
        productId: 'prod-2',
        productName: 'Trouser',
        serviceId: 'srv-1',
        serviceName: 'Dry Clean',
        unitPrice: 120,
        quantityOrdered: 1,
        quantityReceived: 1,
        quantityDelivered: 0,
        quantityRewash: 0,
        discount: 0,
      },
    ],
    orderDiscount: 0,
    additionalCharge: 0,
    additionalChargeLabel: '',
    addAdditionalToOrder: false,
    totalAmount: 220,
    paidAmount: 0,
    notes: `Benchmark in-memory order #${num} with standard garment care instructions.`,
    exceptions: [],
  };
}

function buildStateWithOrders(count: number): ErpState {
  const orders: Order[] = [];
  for (let i = 0; i < count; i++) orders.push(makeOrder(i));
  return {
    ...INITIAL_ERP_STATE,
    lastUpdatedAt: '2026-12-01T10:00:00.000Z',
    orders,
  };
}

// --- Test 1: Parity on cold 2,000-order state ---
clearSerializationCache();
const state2000 = buildStateWithOrders(2000);

const t0 = performance.now();
const cachedCold = serializeStateSectionHashes(state2000);
const afterColdMs = performance.now() - t0;

const refCold = uncachedReferenceSerialize(state2000);
assert.deepEqual(cachedCold.sectionTotalChunks, refCold.sectionTotalChunks, 'chunk counts match');
assert.deepEqual(cachedCold.sectionHashes, refCold.sectionHashes, 'section hashes match');
assert.equal(cachedCold.businessJson, refCold.businessJson, 'businessJson matches');
assert.deepEqual(serializeErpStateToSections(state2000), refCold.docs, 'docs match');

const coldStats = getSerializationCacheStats();
assert.equal(coldStats.sectionRecomputes, 12, 'cold run computes all 12 non-audit sections');

// --- Test 2: Repeated calls on same state reference hit WeakMap cache ---
const beforeWeak = getSerializationCacheStats();
assert.equal(computeBusinessStateHash(state2000), refCold.businessJson);
assert.deepEqual(computeSectionHashes(state2000), refCold.sectionHashes);
const afterWeak = getSerializationCacheStats();
assert.equal(afterWeak.stateWeakHits - beforeWeak.stateWeakHits, 2, 'WeakMap hits both repeat calls');
assert.equal(afterWeak.sectionRecomputes, beforeWeak.sectionRecomputes, 'no section recompute on repeat');

// --- Test 3: Adding 1 order recomputes ONLY orders section ---
const state2001: ErpState = {
  ...state2000,
  orders: [...state2000.orders, makeOrder(2000)],
};
const beforeOrder = getSerializationCacheStats();
const t1 = performance.now();
const cachedAddOrder = serializeStateSectionHashes(state2001);
const afterOrderAddMs = performance.now() - t1;
const afterOrder = getSerializationCacheStats();
assert.equal(afterOrder.sectionRecomputes - beforeOrder.sectionRecomputes, 1, 'only orders recomputed');
assert.equal(afterOrder.sectionCacheHits - beforeOrder.sectionCacheHits, 11, '11 sections reused');

const refAddOrder = uncachedReferenceSerialize(state2001);
assert.deepEqual(cachedAddOrder.sectionHashes, refAddOrder.sectionHashes, 'add-order hashes match');
assert.deepEqual(cachedAddOrder.sectionTotalChunks, refAddOrder.sectionTotalChunks, 'add-order chunks match');
assert.equal(cachedAddOrder.businessJson, refAddOrder.businessJson, 'add-order businessJson matches');

// --- Test 4: Editing 1 setting recomputes ONLY settings section (orders reused!) ---
const stateSettingEdit: ErpState = {
  ...state2001,
  settings: { ...state2001.settings, companyTagline: 'Updated Perf Tagline' },
};
const beforeSetting = getSerializationCacheStats();
const t2 = performance.now();
const cachedSetting = serializeStateSectionHashes(stateSettingEdit);
const afterSettingEditMs = performance.now() - t2;
const afterSetting = getSerializationCacheStats();
assert.equal(afterSetting.sectionRecomputes - beforeSetting.sectionRecomputes, 1, 'only settings recomputed');
assert.equal(afterSetting.sectionCacheHits - beforeSetting.sectionCacheHits, 11, 'orders and 10 others reused');

const refSetting = uncachedReferenceSerialize(stateSettingEdit);
assert.deepEqual(cachedSetting.sectionHashes, refSetting.sectionHashes, 'setting-edit hashes match');
assert.equal(cachedSetting.businessJson, refSetting.businessJson, 'setting-edit businessJson matches');

// --- Test 5: Changing lastUpdatedAt leaves businessJson identical ---
const stateMetaBump: ErpState = {
  ...stateSettingEdit,
  lastUpdatedAt: '2026-12-27T23:59:59.000Z',
};
const cachedMetaBump = serializeStateSectionHashes(stateMetaBump);
assert.equal(cachedMetaBump.businessJson, cachedSetting.businessJson, 'lastUpdatedAt ignored in businessJson');

// --- Test 6: Shrink from multi-chunk back to 1 chunk matches reference ---
const stateShrink: ErpState = {
  ...stateSettingEdit,
  orders: stateSettingEdit.orders.slice(0, 10),
};
const cachedShrink = serializeStateSectionHashes(stateShrink);
const refShrink = uncachedReferenceSerialize(stateShrink);
assert.equal(cachedShrink.sectionTotalChunks.orders, 1, 'orders shrank to 1 chunk');
assert.deepEqual(cachedShrink.sectionTotalChunks, refShrink.sectionTotalChunks, 'shrink chunk counts match');
assert.equal(cachedShrink.businessJson, refShrink.businessJson, 'shrink businessJson matches');

console.log(
  JSON.stringify(
    {
      status: 'PASS',
      ordersCount: 2000,
      docsCount: cachedCold.docs.length,
      ordersChunks: cachedCold.sectionTotalChunks.orders,
      afterColdMs: Number(afterColdMs.toFixed(2)),
      afterOrderAddMs: Number(afterOrderAddMs.toFixed(2)),
      afterSettingEditMs: Number(afterSettingEditMs.toFixed(2)),
      totalPayloadBytes: cachedCold.docs.reduce(
        (sum, d) => sum + new TextEncoder().encode(JSON.stringify(d.payload)).length,
        0
      ),
      businessJsonBytes: new TextEncoder().encode(cachedCold.businessJson).length,
    },
    null,
    2
  )
);
