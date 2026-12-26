import assert from 'node:assert/strict';
import { INITIAL_ERP_STATE } from '../data/seedData';
import {
  ACTIVE_FIRESTORE_DB_SCOPE,
  firebaseConfig,
  sanitizeStorageDatabaseId,
  scopeStorageKey,
} from '../firebase';
import type { Customer, ErpState, Invoice, JournalEntry, Order } from '../types/erp';
import { migrateErpState } from '../utils/migration';
import {
  assembleErpStateFromDocs,
  buildAtomicWriteOps,
  computeBusinessStateHash,
  evaluateRevisionGuard,
  FIRESTORE_MIGRATED_KEY,
  serializeStateSectionHashes,
  STATIC_STATE_KEY,
} from './firestoreSync';
import {
  cleanupLegacyLocalStorageState,
  OFFLINE_WORKING_STATE_KEY,
  OUTBOX_DB_NAME,
  PENDING_SYNC_QUEUE_KEY,
  SYNC_DIAGNOSTICS_KEY,
} from './offlineSyncQueue';
import { reconcileIncomingSnapshot } from './syncCoordinator';

const OLD_DB_ID = 'ai-studio-atelierlinenerp-0f6d4643-f972-463e-a84e-d59d02137f2c';
const NEW_DB_ID = '(default)';

function makeBackupState(): ErpState {
  const s = structuredClone(INITIAL_ERP_STATE);
  s.syncRevision = 412;
  s.lastUpdatedAt = '2026-12-26T00:10:00.000Z';
  s.lastUpdatedBy = 'Owner';
  s.settings.companyName = 'Atelier Linen & Rinse';
  s.settings.companyAddress = 'House 12, Road 7, Banani, Dhaka';
  s.settings.companyPhone = '+8801700000000';
  s.settings.companyLogoDataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  // Number counters (idFormats + openingBalance.lastIds)
  s.idFormats.customer.nextNumber = 148;
  s.idFormats.retailOrder.nextNumber = 319;
  s.idFormats.corporateOrder.nextNumber = 42;
  s.idFormats.retailInvoice.nextNumber = 290;
  s.idFormats.corporateInvoice.nextNumber = 37;
  s.openingBalance.status = 'finalized';
  s.openingBalance.lastIds = {
    customerLastNum: 100,
    retailOrderLastNum: 200,
    corporateOrderLastNum: 20,
    retailInvoiceLastNum: 180,
    corporateInvoiceLastNum: 19,
  };

  s.customers = Array.from({ length: 5 }, (_, i): Customer => ({
    id: `CUS-K7Q-${String(i + 1).padStart(4, '0')}`,
    name: `Customer ${i + 1}`,
    phone: `0171100000${i}`,
    address: `Road ${i + 1}, Dhaka`,
    categoryId: 'cat-regular',
    registeredAt: '2026-06-01T10:00:00.000Z',
    notes: '',
    outstandingBalance: (i + 1) * 100,
    advanceBalance: i * 50,
    active: true,
  }));

  s.orders = Array.from({ length: 4 }, (_, i): Order => ({
    id: `ORD-K7Q-${String(i + 1).padStart(4, '0')}`,
    customerId: s.customers[i].id,
    customerName: s.customers[i].name,
    createdAt: '2026-06-05T10:00:00.000Z',
    expectedDeliveryAt: '2026-06-07T10:00:00.000Z',
    deliveryOptionId: 'del-std',
    deliveryOptionName: 'Standard',
    stage: i === 0 ? 'Delivered' : 'Processing',
    physicallyReceived: true,
    stageHistory: [{ stage: 'New order', timestamp: '2026-06-05T10:00:00.000Z', user: 'Owner' }],
    lines: [
      {
        id: `OL-${i + 1}`,
        productId: 'prod-shirt',
        productName: 'Shirt',
        serviceId: 'svc-wi',
        serviceName: 'Wash & Iron',
        quantityOrdered: i + 1,
        quantityReceived: i + 1,
        quantityDelivered: i === 0 ? 1 : 0,
        quantityRewash: 0,
        unitPrice: 120,
        discount: 0,
      },
    ],
    exceptions: [],
    orderDiscount: 0,
    additionalCharge: 0,
    addAdditionalToOrder: false,
    totalAmount: (i + 1) * 120,
    paidAmount: i % 2 === 0 ? (i + 1) * 120 : 100,
    notes: 'Backup restore order',
    invoiceId: `INV-K7Q-${String(i + 1).padStart(4, '0')}`,
  }));

  s.invoices = s.orders.map((ord, i): Invoice => ({
    id: ord.invoiceId!,
    orderId: ord.id,
    customerId: ord.customerId,
    customerName: ord.customerName,
    customerPhone: s.customers[i].phone,
    customerAddress: s.customers[i].address,
    isCorporate: false,
    issuedAt: ord.createdAt,
    dueDate: ord.expectedDeliveryAt,
    lines: [
      {
        productName: 'Shirt',
        serviceName: 'Wash & Iron',
        quantity: ord.lines[0].quantityOrdered,
        unitPrice: 120,
        discount: 0,
        total: ord.totalAmount,
      },
    ],
    subtotal: ord.totalAmount,
    discountTotal: 0,
    extraCharges: 0,
    grandTotal: ord.totalAmount,
    paidAmount: ord.paidAmount,
    dueAmount: ord.totalAmount - ord.paidAmount,
    paymentTerms: 'Due on Delivery',
    termsAndConditions: 'Thank you.',
    reprintCount: 0,
    logoSnapshotDataUrl: s.settings.companyLogoDataUrl,
    logoSizeSnapshot: 'Medium',
    showBrandNameSnapshot: true,
    companyNameSnapshot: s.settings.companyName,
    companyAddressSnapshot: s.settings.companyAddress,
    companyPhoneSnapshot: s.settings.companyPhone,
  }));

  s.accounts = s.accounts.map((acc) => {
    if (acc.code === '1010') return { ...acc, balance: 5000 };
    if (acc.code === '4010') return { ...acc, balance: 5000 };
    return acc;
  });

  s.journalEntries = Array.from({ length: 3 }, (_, i): JournalEntry => ({
    id: `JRN-${String(i + 1).padStart(4, '0')}`,
    date: '2026-06-05',
    reference: s.orders[i].id,
    description: 'Backup journal posting',
    category: 'Sales',
    lines: [
      { accountCode: '1010', accountName: 'Cash on Hand', debit: (i + 1) * 120, credit: 0 },
      { accountCode: '4010', accountName: 'Sales Revenue', debit: 0, credit: (i + 1) * 120 },
    ],
    createdBy: 'Owner',
  }));

  return s;
}

function sumBy<T>(items: T[], selector: (item: T) => number): number {
  return items.reduce((acc, item) => acc + selector(item), 0);
}

async function main() {
  // 1. Config points strictly to Standard edition (default)
  assert.equal(firebaseConfig.firestoreDatabaseId, '(default)');
  assert.equal(ACTIVE_FIRESTORE_DB_SCOPE, 'default');
  assert.equal(sanitizeStorageDatabaseId(NEW_DB_ID), 'default');
  assert.equal(sanitizeStorageDatabaseId(OLD_DB_ID), OLD_DB_ID);

  // 2. All local storage & IndexedDB keys are strictly separated by database ID
  const oldStaticKey = scopeStorageKey('rinse_static_erp_state_v2', OLD_DB_ID);
  const newStaticKey = scopeStorageKey('rinse_static_erp_state_v2', NEW_DB_ID);
  assert.notEqual(oldStaticKey, newStaticKey);
  assert.equal(STATIC_STATE_KEY, newStaticKey);

  const oldMigratedKey = scopeStorageKey('rinse_firestore_migrated', OLD_DB_ID);
  const newMigratedKey = scopeStorageKey('rinse_firestore_migrated', NEW_DB_ID);
  assert.notEqual(oldMigratedKey, newMigratedKey);
  assert.equal(FIRESTORE_MIGRATED_KEY, newMigratedKey);

  assert.ok(OUTBOX_DB_NAME.endsWith('__default'));
  assert.notEqual(OUTBOX_DB_NAME, 'rinse_offline_outbox_db');
  assert.ok(PENDING_SYNC_QUEUE_KEY.endsWith('__default'));
  assert.ok(SYNC_DIAGNOSTICS_KEY.endsWith('__default'));
  assert.ok(OFFLINE_WORKING_STATE_KEY.endsWith('__default'));

  // Verify cleanupLegacyLocalStorageState never deletes old unscoped keys
  const store = new Map<string, string>([
    ['rinse_static_erp_state_v2', '{"orders":[{"id":"OLD"}]}'],
    ['rinse_offline_working_state_v1', '{"orders":[{"id":"OLD"}]}'],
    ['rinse_firestore_migrated', 'true'],
    [STATIC_STATE_KEY, '{"temp":true}'],
    [OFFLINE_WORKING_STATE_KEY, '{"temp":true}'],
  ]);
  const prevWindow = (globalThis as { window?: unknown }).window;
  (globalThis as { window?: unknown }).window = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  };
  try {
    cleanupLegacyLocalStorageState();
    assert.ok(store.has('rinse_static_erp_state_v2'), 'legacy unscoped static state MUST stay untouched');
    assert.ok(store.has('rinse_offline_working_state_v1'), 'legacy unscoped offline state MUST stay untouched');
    assert.ok(store.has('rinse_firestore_migrated'), 'legacy migrated flag MUST stay untouched');
    assert.equal(store.has(STATIC_STATE_KEY), false);
    assert.equal(store.has(OFFLINE_WORKING_STATE_KEY), false);
  } finally {
    (globalThis as { window?: unknown }).window = prevWindow;
  }

  // 3. Simulate restoring a JSON backup into an EMPTY new (default) database
  const originalBackup = makeBackupState();
  const backupJson = JSON.stringify(originalBackup);
  const restored = migrateErpState(JSON.parse(backupJson) as ErpState);

  // Empty new database snapshot must NEVER overwrite a restored backup
  const emptyDecision = reconcileIncomingSnapshot({
    localState: restored,
    localBusinessJson: computeBusinessStateHash(restored),
    remoteState: INITIAL_ERP_STATE,
    remoteBusinessJson: computeBusinessStateHash(INITIAL_ERP_STATE),
    remoteSectionHashes: serializeStateSectionHashes(INITIAL_ERP_STATE).sectionHashes,
    remoteSyncRevision: 0,
    baselineSectionHashes: {},
    pendingOps: [],
    syncedRevision: 0,
    localEditBaseRevision: 0,
    lastLocalEditAtMs: Date.now(),
    lastSyncedJson: '',
    fromCache: false,
    hasPendingWrites: false,
    isFlushingInFlight: false,
    hasAnyPendingLocal: true,
  });
  assert.equal(emptyDecision.action, 'merge-with-local');
  if (emptyDecision.action === 'merge-with-local') {
    assert.equal(emptyDecision.mergedState.orders.length, originalBackup.orders.length);
    assert.equal(emptyDecision.mergedState.customers.length, originalBackup.customers.length);
    assert.equal(emptyDecision.mergedState.invoices.length, originalBackup.invoices.length);
  }

  // Empty new DB transaction guard allows first backup write
  assert.deepEqual(
    evaluateRevisionGuard({
      metaExists: false,
      liveRemoteRev: 0,
      localBaseRevision: 0,
      targetRevision: 1,
    }),
    { allowed: true }
  );

  // Force-all write uploads ALL sections in plain uncompressed format (no gzip fields)
  const serialized = serializeStateSectionHashes(restored);
  const writeOps = buildAtomicWriteOps({
    serializedDocs: serialized.docs,
    sectionHashes: serialized.sectionHashes,
    knownDocIds: [],
    forceAll: true,
  });

  const writtenSections = new Set(writeOps.docsToWrite.map((d) => d.section));
  for (const required of [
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
  ]) {
    assert.ok(writtenSections.has(required as never), `backup restore must upload section "${required}"`);
  }

  // Build plain uncompressed Firestore docs and verify NO gzip/compression fields exist
  const fakeDefaultDb = writeOps.docsToWrite.map((item) => {
    const data: Record<string, unknown> = {
      section: item.section,
      chunkIndex: item.chunkIndex,
      totalChunks: item.totalChunks,
      ownerUid: 'owner_uid',
      memberUids: ['owner_uid'],
      payload: item.payload,
      syncRevision: 1,
      originClientId: 'device-a',
      updatedByUid: 'owner_uid',
      updatedAt: 'SERVER_TIMESTAMP',
    };
    assert.equal('payloadEncoding' in data, false);
    assert.equal('payloadCompressed' in data, false);
    assert.equal('payloadUncompressedBytes' in data, false);
    assert.equal('formatVersion' in data, false);
    assert.equal('minPayloadVersion' in data, false);
    return { id: item.docId, data };
  });

  // 4. Reload from the new (default) DB and verify EVERY total matches the backup
  const reloaded = await assembleErpStateFromDocs(fakeDefaultDb);
  assert.ok(reloaded);

  // Orders
  assert.equal(reloaded.state.orders.length, originalBackup.orders.length);
  assert.equal(
    sumBy(reloaded.state.orders, (o) => o.totalAmount),
    sumBy(originalBackup.orders, (o) => o.totalAmount)
  );
  assert.equal(
    sumBy(reloaded.state.orders, (o) => o.paidAmount),
    sumBy(originalBackup.orders, (o) => o.paidAmount)
  );

  // Customers
  assert.equal(reloaded.state.customers.length, originalBackup.customers.length);
  assert.equal(
    sumBy(reloaded.state.customers, (c) => c.outstandingBalance),
    sumBy(originalBackup.customers, (c) => c.outstandingBalance)
  );
  assert.equal(
    sumBy(reloaded.state.customers, (c) => c.advanceBalance),
    sumBy(originalBackup.customers, (c) => c.advanceBalance)
  );

  // Invoices (no duplicated logo snapshot inside invoices, totals exact)
  assert.equal(reloaded.state.invoices.length, originalBackup.invoices.length);
  assert.equal(reloaded.state.invoices[0].logoSnapshotDataUrl, undefined);
  assert.equal(
    sumBy(reloaded.state.invoices, (inv) => inv.grandTotal),
    sumBy(originalBackup.invoices, (inv) => inv.grandTotal)
  );
  assert.equal(
    sumBy(reloaded.state.invoices, (inv) => inv.paidAmount),
    sumBy(originalBackup.invoices, (inv) => inv.paidAmount)
  );
  assert.equal(
    sumBy(reloaded.state.invoices, (inv) => inv.dueAmount),
    sumBy(originalBackup.invoices, (inv) => inv.dueAmount)
  );

  // Accounting (accounts + journal entries)
  assert.equal(reloaded.state.accounts.length, originalBackup.accounts.length);
  assert.equal(
    reloaded.state.accounts.find((a) => a.code === '1010')?.balance,
    originalBackup.accounts.find((a) => a.code === '1010')?.balance
  );
  assert.equal(
    reloaded.state.accounts.find((a) => a.code === '4010')?.balance,
    originalBackup.accounts.find((a) => a.code === '4010')?.balance
  );
  assert.equal(reloaded.state.journalEntries.length, originalBackup.journalEntries.length);
  assert.equal(
    sumBy(reloaded.state.journalEntries, (j) => sumBy(j.lines, (l) => l.debit)),
    sumBy(originalBackup.journalEntries, (j) => sumBy(j.lines, (l) => l.debit))
  );
  assert.equal(
    sumBy(reloaded.state.journalEntries, (j) => sumBy(j.lines, (l) => l.credit)),
    sumBy(originalBackup.journalEntries, (j) => sumBy(j.lines, (l) => l.credit))
  );

  // Settings (including logo fallback)
  assert.equal(reloaded.state.settings.companyName, originalBackup.settings.companyName);
  assert.equal(reloaded.state.settings.companyAddress, originalBackup.settings.companyAddress);
  assert.equal(reloaded.state.settings.companyPhone, originalBackup.settings.companyPhone);
  assert.equal(
    reloaded.state.settings.companyLogoDataUrl,
    originalBackup.settings.companyLogoDataUrl
  );

  // Number counters (idFormats + openingBalance.lastIds)
  assert.equal(reloaded.state.idFormats.customer.nextNumber, 148);
  assert.equal(reloaded.state.idFormats.retailOrder.nextNumber, 319);
  assert.equal(reloaded.state.idFormats.corporateOrder.nextNumber, 42);
  assert.equal(reloaded.state.idFormats.retailInvoice.nextNumber, 290);
  assert.equal(reloaded.state.idFormats.corporateInvoice.nextNumber, 37);
  assert.deepEqual(reloaded.state.openingBalance.lastIds, originalBackup.openingBalance.lastIds);

  // 5. Uncompressed chunk-count transitions (1->2, 2->3 with chunk 0 unchanged, 3->1 shrink)
  const sizedOrders = (count: number) =>
    Array.from({ length: count }, (_, i): Order => ({
      ...structuredClone(originalBackup.orders[0]),
      id: `ORD-UNC-${String(i + 1).padStart(4, '0')}`,
      notes: 'x'.repeat(20_000),
    }));

  const s1 = structuredClone(reloaded.state);
  s1.orders = sizedOrders(10);
  const ser1 = serializeStateSectionHashes(s1);
  assert.equal(ser1.sectionTotalChunks.orders, 1);

  const s2 = structuredClone(s1);
  s2.orders = sizedOrders(25);
  const ser2 = serializeStateSectionHashes(s2);
  assert.equal(ser2.sectionTotalChunks.orders, 2);
  const ops1to2 = buildAtomicWriteOps({
    serializedDocs: ser2.docs,
    sectionHashes: ser2.sectionHashes,
    knownDocIds: Object.keys(ser1.sectionHashes),
    lastSyncedDocs: ser1.sectionHashes,
    lastSyncedTotalChunks: ser1.sectionTotalChunks,
    forceAll: false,
  });
  assert.ok(ops1to2.docsToWrite.some((d) => d.docId === 'orders' && d.totalChunks === 2));
  assert.ok(ops1to2.docsToWrite.some((d) => d.docId === 'orders__1'));

  const s3 = structuredClone(s2);
  s3.orders = sizedOrders(45);
  const ser3 = serializeStateSectionHashes(s3);
  assert.equal(ser3.sectionTotalChunks.orders, 3);
  assert.equal(ser3.sectionHashes.orders, ser2.sectionHashes.orders);
  const ops2to3 = buildAtomicWriteOps({
    serializedDocs: ser3.docs,
    sectionHashes: ser3.sectionHashes,
    knownDocIds: ops1to2.finalDocIds,
    lastSyncedDocs: ser2.sectionHashes,
    lastSyncedTotalChunks: ser2.sectionTotalChunks,
    forceAll: false,
  });
  assert.ok(ops2to3.docsToWrite.some((d) => d.docId === 'orders' && d.totalChunks === 3));
  assert.ok(ops2to3.docsToWrite.some((d) => d.docId === 'orders__2'));

  const ops3to1 = buildAtomicWriteOps({
    serializedDocs: ser1.docs,
    sectionHashes: ser1.sectionHashes,
    knownDocIds: ops2to3.finalDocIds,
    lastSyncedDocs: ser3.sectionHashes,
    lastSyncedTotalChunks: ser3.sectionTotalChunks,
    forceAll: false,
  });
  assert.ok(ops3to1.docsToWrite.some((d) => d.docId === 'orders' && d.totalChunks === 1));
  assert.ok(ops3to1.staleDocIds.includes('orders__1'));
  assert.ok(ops3to1.staleDocIds.includes('orders__2'));

  console.log(
    'ALL Standard (default) DB migration, uncompressed format, storage isolation, and backup restore tests PASSED'
  );
}

void main().catch((err) => {
  console.error(err);
  process.exit(1);
});
