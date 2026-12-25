import assert from 'node:assert/strict';
import { INITIAL_ERP_STATE } from '../data/seedData';
import type { ErpState, Invoice, Order, ScheduledTask } from '../types/erp';
import {
  computeVerificationTotals,
  diffStateRecords,
  flattenStateToRecords,
  hydrateRecordsToState,
  RECORD_ENTITY_SPECS,
  runMigrationDryRun,
  sanitizeRecordDocId,
  sha256Hex,
  type V3CountersDoc,
} from './recordCodec';

function makeSampleLogo(tag: string, padLen = 2048): string {
  return `data:image/png;base64,${tag}${'A'.repeat(padLen)}`;
}

function makeOrder(id: string, customerId: string, totalAmount: number, paidAmount: number): Order {
  return {
    id,
    customerId,
    customerName: 'Test Customer',
    createdAt: '2026-06-01T10:00:00.000Z',
    expectedDeliveryAt: '2026-06-03T10:00:00.000Z',
    deliveryOptionId: 'del-std',
    deliveryOptionName: 'Standard',
    stage: 'New order',
    physicallyReceived: false,
    stageHistory: [{ stage: 'New order', timestamp: '2026-06-01T10:00:00.000Z', user: 'Staff' }],
    lines: [],
    exceptions: [],
    orderDiscount: 0,
    additionalCharge: 0,
    addAdditionalToOrder: false,
    totalAmount,
    paidAmount,
    notes: '',
  };
}

function makeInvoice(id: string, orderId: string, total: number, logoSnapshotDataUrl?: string): Invoice {
  return {
    id,
    orderId,
    customerId: 'CUS-0001',
    customerName: 'Test Customer',
    customerPhone: '01700000000',
    customerAddress: 'Dhaka',
    isCorporate: false,
    issuedAt: '2026-06-01T10:00:00.000Z',
    dueDate: '2026-06-05T10:00:00.000Z',
    lines: [],
    subtotal: total,
    discountTotal: 0,
    extraCharges: 0,
    grandTotal: total,
    paidAmount: 0,
    dueAmount: total,
    paymentTerms: 'Net 4',
    termsAndConditions: 'Standard terms',
    reprintCount: 0,
    ...(logoSnapshotDataUrl ? { logoSnapshotDataUrl } : {}),
    companyNameSnapshot: 'Rinse Test',
  };
}

function makeRichState(): ErpState {
  const logo = makeSampleLogo('LOGO1', 4096);
  const s = structuredClone(INITIAL_ERP_STATE);
  s.syncRevision = 42;
  s.settings.companyLogoDataUrl = logo;
  s.settings.companyLogoMimeType = 'image/png';
  s.categories = [{ id: 'cat-1', name: 'VIP', color: '#0071E3', defaultDiscountPct: 5 }];
  s.customers = [
    {
      id: 'CUS-0001',
      name: 'Alice',
      phone: '01700000001',
      address: 'Road 1',
      categoryId: 'cat-1',
      registeredAt: '2026-01-01T00:00:00.000Z',
      notes: '',
      outstandingBalance: 120.5,
      advanceBalance: 10.25,
      active: true,
    },
    {
      id: 'CUS-0002',
      name: 'Bob',
      phone: '01700000002',
      address: 'Road 2',
      categoryId: 'cat-1',
      registeredAt: '2026-01-02T00:00:00.000Z',
      notes: '',
      outstandingBalance: 0,
      advanceBalance: 0,
      active: true,
    },
  ];
  s.products = [{ id: 'prod-1', name: 'Shirt', type: 'Apparel', active: true }];
  s.services = [{ id: 'svc-1', name: 'Wash & Iron', active: true }];
  s.prices = [{ id: 'pr-1', productId: 'prod-1', serviceId: 'svc-1', price: 80 }];
  s.customerCustomPrices = [
    { id: 'cpr-1', customerId: 'CUS-0001', productId: 'prod-1', serviceId: 'svc-1', price: 75 },
  ];
  s.deliveryOptions = [
    { id: 'del-std', name: 'Standard', targetHours: 48, multiplier: 1, surchargeFlat: 0, active: true },
  ];
  s.orders = [makeOrder('ORD-0001', 'CUS-0001', 500.75, 200.25)];
  s.corporateCustomers = [
    {
      id: 'CORP-0001',
      name: 'Grand Hotel',
      contactPerson: 'Manager',
      phone: '01800000001',
      address: 'Gulshan',
      billingBasis: 'Received-wise',
      billingCycle: 'Monthly',
      cutoffDayOrTime: 'Last day',
      discountPct: 10,
      outstandingBalance: 1000,
      advanceBalance: 50,
      registeredAt: '2026-01-01T00:00:00.000Z',
      notes: '',
      active: true,
      products: [],
      services: [],
      prices: [],
    },
  ];
  s.corporateMovements = [
    {
      id: 'CMOV-1',
      corporateId: 'CORP-0001',
      date: '2026-06-01',
      event: 'Received',
      productId: 'prod-1',
      productName: 'Sheet',
      serviceId: 'svc-1',
      serviceName: 'Wash',
      qtyDelta: 10,
      pendingAfter: 10,
      unitPriceSnapshot: 50,
      billedQty: 10,
      user: 'Staff',
    },
  ];
  s.corporateRewashRecords = [
    {
      id: 'CREW-1',
      corporateId: 'CORP-0001',
      itemName: 'Towel',
      quantity: 2,
      reason: 'Stain',
      loggedDate: '2026-06-01',
      status: 'Pending',
      loggedBy: 'Staff',
    },
  ];
  s.suppliers = [
    { id: 'sup-1', name: 'ChemCorp', phone: '01900000001', address: 'Mirpur', suppliedProducts: 'Soap', dueBalance: 300 },
  ];
  s.chemicals = [
    {
      id: 'chem-1',
      name: 'Detergent',
      category: 'Wash',
      supplierId: 'sup-1',
      unit: 'kg',
      purchaseCost: 150,
      currentQty: 10,
      lowStockThreshold: 2,
      batchNumber: 'B1',
      expiryDate: '2027-01-01',
    },
  ];
  s.stockMovements = [
    {
      id: 'smov-1',
      itemId: 'chem-1',
      itemName: 'Detergent',
      date: '2026-06-01',
      type: 'Received',
      qty: 10,
      unitCost: 150,
      reason: 'Initial',
      reference: 'PO-1',
    },
  ];
  s.accounts = [
    { code: '1000', name: 'Cash', type: 'Asset', balance: 5000, isSystem: true, active: true },
    { code: '4000', name: 'Sales', type: 'Revenue', balance: 5000, isSystem: true, active: true },
  ];
  s.journalEntries = [
    {
      id: 'JRN-1',
      date: '2026-06-01',
      reference: 'ORD-0001',
      description: 'Sale',
      category: 'Sales',
      lines: [
        { accountCode: '1000', accountName: 'Cash', debit: 500.75, credit: 0 },
        { accountCode: '4000', accountName: 'Sales', debit: 0, credit: 500.75 },
      ],
      createdBy: 'Staff',
    },
  ];
  s.employees = [
    {
      id: 'EMP-1',
      name: 'Karim',
      role: 'Washer',
      phone: '01600000001',
      payType: 'Monthly Salary',
      baseRate: 15000,
      advanceBalance: 500,
      salaryDue: 1200,
      active: true,
    },
  ];
  s.payrollRecords = [
    {
      id: 'PAY-1',
      employeeId: 'EMP-1',
      employeeName: 'Karim',
      date: '2026-06-01',
      type: 'Salary',
      grossAmount: 15000,
      deductionAmount: 500,
      netPaid: 14500,
      paymentAccountCode: '1000',
      note: 'June',
    },
  ];
  s.staffFines = [
    {
      id: 'FINE-1',
      employeeId: 'EMP-1',
      employeeName: 'Karim',
      amount: 100,
      reason: 'Late',
      date: '2026-06-01',
      createdBy: 'Owner',
      status: 'Active',
    },
  ];
  s.expenses = [
    {
      id: 'EXP-1',
      date: '2026-06-01',
      category: 'Utilities',
      amount: 250.5,
      paymentAccountCode: '1000',
      description: 'Electric',
      reference: 'BILL-1',
      recurring: false,
    },
  ];
  s.invoices = [
    makeInvoice('INV-0001', 'ORD-0001', 500.75, logo),
    makeInvoice('INV-0002', 'ORD-0001', 100, logo),
  ];
  s.tasks = [
    {
      id: 'TSK-1',
      title: 'Deliver ORD-0001',
      description: '',
      category: 'Order Delivery',
      priority: 'Normal',
      status: 'Pending',
      dueAt: '2026-06-03T10:00:00.000Z',
      reminderMinutesBefore: 60,
      assignee: 'Staff',
    },
  ];
  s.notifications = [
    {
      id: 'NOTIF-1',
      title: 'Reminder',
      message: 'Order due soon',
      severity: 'info',
      createdAt: '2026-06-01T12:00:00.000Z',
      read: false,
    },
  ];
  s.blackBox = [
    {
      id: 'BB-LEGACY-1',
      timestamp: '2026-01-01T00:00:00.000Z',
      user: 'Owner',
      role: 'Owner',
      action: 'LEGACY',
      module: 'System',
      recordId: 'SYS',
      summary: 'Old audit entry',
      integrityHash: 'HASH1',
    },
  ];
  return s;
}

// TEST 1: Pure SHA-256 NIST vector & deterministic doc ID sanitization
{
  assert.equal(
    sha256Hex('abc'),
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  );
  assert.equal(sanitizeRecordDocId('order', 'ORD-K7Q-0001'), 'order__ORD-K7Q-0001');
  const weird1 = sanitizeRecordDocId('customer', 'CUS/2026 001');
  const weird2 = sanitizeRecordDocId('customer', 'CUS/2026:001');
  assert.match(weird1, /^[a-zA-Z0-9_-]{1,128}$/);
  assert.match(weird2, /^[a-zA-Z0-9_-]{1,128}$/);
  assert.notEqual(weird1, weird2, 'Distinct legacy IDs must never collide after sanitization');
  const veryLong = sanitizeRecordDocId('journal', `JRN-${'X'.repeat(200)}`);
  assert.ok(veryLong.length <= 128);
  assert.match(veryLong, /^[a-zA-Z0-9_-]{1,128}$/);
}

// TEST 2: Full flatten / hydrate round-trip across ALL 23 entities + zero memberUids + excluded blackBox
{
  const state = makeRichState();
  const bundle = flattenStateToRecords(state, { originClientId: 'dev-a', baseSyncSeq: 7 });

  assert.equal(RECORD_ENTITY_SPECS.length, 23);
  assert.equal(bundle.records.length, 26, 'All 23 entity lists (26 records total) should flatten');
  assert.equal(bundle.excludedAuditCount, 1, 'Legacy blackBox must be excluded from rinse_records');
  assert.equal(bundle.records.some((r) => (r.entityType as string) === 'blackbox'), false);

  // Ensure ZERO memberUids exist on ANY v3 record, config, or logo doc
  for (const r of bundle.records) {
    assert.equal('memberUids' in (r as unknown as Record<string, unknown>), false);
  }
  assert.equal('memberUids' in (bundle.configs.settings as unknown as Record<string, unknown>), false);
  assert.equal('memberUids' in (bundle.configs.counters as unknown as Record<string, unknown>), false);
  assert.equal('memberUids' in (bundle.configs.security as unknown as Record<string, unknown>), false);
  assert.equal('memberUids' in (bundle.configs.syncMeta as unknown as Record<string, unknown>), false);
  for (const l of bundle.logos) {
    assert.equal('memberUids' in (l as unknown as Record<string, unknown>), false);
  }

  // Round-trip hydration with invoice snapshots restored matches exact counts & money totals
  const hydrated = hydrateRecordsToState({
    records: bundle.records,
    configs: bundle.configs,
    logos: bundle.logos,
    blackBox: state.blackBox,
    restoreInvoiceLogoSnapshots: true,
    syncRevision: state.syncRevision,
  });

  assert.deepEqual(
    computeVerificationTotals(hydrated),
    computeVerificationTotals(state),
    'Round-trip hydrated state must match exact counts and money totals'
  );
  assert.equal(hydrated.settings.companyLogoDataUrl, state.settings.companyLogoDataUrl);
  assert.equal(hydrated.invoices[0].logoSnapshotDataUrl, state.invoices[0].logoSnapshotDataUrl);
  assert.deepEqual(hydrated.idFormats, state.idFormats);
  assert.deepEqual(hydrated.blackBox, state.blackBox);

  // Default v3 hydration omits logoSnapshotDataUrl from invoices
  const hydratedV3 = hydrateRecordsToState({
    records: bundle.records,
    configs: bundle.configs,
    logos: bundle.logos,
  });
  assert.equal(hydratedV3.invoices[0].logoSnapshotDataUrl, undefined);
}

// TEST 3: Logo deduplication (100 invoices sharing 1 logo -> 1 rinse_logos doc, 0 inline copies)
{
  const sharedLogo = makeSampleLogo('SHARED', 8192);
  const s = makeRichState();
  s.settings.companyLogoDataUrl = sharedLogo;
  s.invoices = Array.from({ length: 100 }, (_, i) =>
    makeInvoice(`INV-${String(i + 1).padStart(4, '0')}`, 'ORD-0001', 100, sharedLogo)
  );

  const bundle = flattenStateToRecords(s);
  assert.equal(bundle.logos.length, 1, '100 invoices sharing 1 logo must produce 1 rinse_logos doc');
  assert.equal(bundle.logoStats.invoiceLogoRefCount, 100);
  assert.ok(bundle.logoStats.bytesSaved > 800_000, 'Logo dedupe must save ~100x logo bytes');

  const invoiceDocs = bundle.records.filter((r) => r.entityType === 'invoice');
  assert.equal(invoiceDocs.length, 100);
  for (const inv of invoiceDocs) {
    assert.equal('logoSnapshotDataUrl' in inv.data, false, 'Invoice must not store logoSnapshotDataUrl');
    assert.equal(inv.data.logoRefHash, bundle.logos[0].logoHash);
  }
}

// TEST 4: Minimal record diff + dedicated counters isolated from settings & security
{
  const prev = makeRichState();
  const next = structuredClone(prev);

  // Case A: Adding 1 order + deleting 1 task + updating 1 customer touches ONLY those 3 docs
  next.orders.push(makeOrder('ORD-K7Q-0002', 'CUS-0001', 250, 0));
  next.customers[0].outstandingBalance = 370.5;
  next.tasks = next.tasks.filter((t: ScheduledTask) => t.id !== 'TSK-1');

  const diffA = diffStateRecords({
    prevState: prev,
    nextState: next,
    nextSyncSeq: 8,
    updatedAtMs: 12345,
    originClientId: 'dev-k7q',
  });
  assert.deepEqual(
    diffA.upserts.map((u) => u.docId).sort(),
    ['customer__CUS-0001', 'order__ORD-K7Q-0002']
  );
  assert.deepEqual(
    diffA.tombstones.map((t) => t.docId),
    ['task__TSK-1']
  );
  assert.equal(diffA.tombstones[0].isDeleted, true);
  assert.deepEqual(diffA.tombstones[0].data, {});
  assert.equal(diffA.settingsChanged, false);
  assert.equal(diffA.securityChanged, false);
  assert.equal(diffA.countersChanged, false);

  // Case B: Updating ONLY nextNumber changes countersChanged ONLY (NOT settingsChanged!)
  const nextCounter = structuredClone(prev);
  nextCounter.idFormats.retailOrder.nextNumber = 2;
  const diffB = diffStateRecords({
    prevState: prev,
    nextState: nextCounter,
    nextSyncSeq: 9,
    updatedAtMs: 12346,
    originClientId: 'dev-k7q',
  });
  assert.equal(diffB.totalRecordOps, 0);
  assert.equal(diffB.countersChanged, true, 'Counter increment must flag countersChanged');
  assert.equal(diffB.settingsChanged, false, 'Counter increment must NOT flag settingsChanged');
  assert.equal(diffB.securityChanged, false);

  // Case C: Updating company name flags settingsChanged ONLY (NOT countersChanged)
  const nextSettings = structuredClone(prev);
  nextSettings.settings.companyName = 'Rinse Renamed';
  const diffC = diffStateRecords({
    prevState: prev,
    nextState: nextSettings,
    nextSyncSeq: 10,
    updatedAtMs: 12347,
    originClientId: 'dev-k7q',
  });
  assert.equal(diffC.settingsChanged, true);
  assert.equal(diffC.countersChanged, false);
  assert.equal(diffC.securityChanged, false);
}

// TEST 5: Staff counter reservation model (atomic tx, non-decreasing, no settings write, no duplicate numbers)
// NOTE: This unit test validates the transaction/counter contract in memory.
// Actual Firestore security-rules EMULATOR tests are NOT RUN in this environment (Java is unavailable).
{
  let serverCounters: V3CountersDoc = {
    customer: 1,
    retailOrder: 1,
    corporateOrder: 1,
    retailInvoice: 1,
    corporateInvoice: 1,
  };
  let serverSettings = { companyName: 'Original Name' };
  const writerUids = new Set(['staff_writer_uid']);

  const commitCounterAndOrder = (
    uid: string,
    target: 'counters' | 'settings',
    requestedNext: number
  ): number => {
    if (target === 'settings') {
      throw new Error('PERMISSION_DENIED: staff cannot write rinse_config/settings');
    }
    if (!writerUids.has(uid)) {
      throw new Error('PERMISSION_DENIED: read-only staff cannot update counters');
    }
    if (requestedNext <= serverCounters.retailOrder) {
      throw new Error('PERMISSION_DENIED: counter must strictly increase');
    }
    const reserved = serverCounters.retailOrder;
    serverCounters = { ...serverCounters, retailOrder: requestedNext };
    return reserved;
  };

  // Device 1 (staff) and Device 2 (staff) reserve sequentially via tx -> strictly unique numbers
  const num1 = commitCounterAndOrder('staff_writer_uid', 'counters', serverCounters.retailOrder + 1);
  const num2 = commitCounterAndOrder('staff_writer_uid', 'counters', serverCounters.retailOrder + 1);
  assert.notEqual(num1, num2, 'Two devices must never receive the same reserved number');
  assert.deepEqual([num1, num2], [1, 2]);
  assert.equal(serverCounters.retailOrder, 3);

  // Decrement / reuse rejected
  assert.throws(() => commitCounterAndOrder('staff_writer_uid', 'counters', 2), /strictly increase/);
  // Read-only staff rejected
  assert.throws(() => commitCounterAndOrder('readonly_uid', 'counters', 4), /read-only staff/);
  // Settings write rejected even for authorized staff
  assert.throws(() => commitCounterAndOrder('staff_writer_uid', 'settings', 4), /settings/);
  assert.equal(serverSettings.companyName, 'Original Name');
}

// TEST 6: Verification totals catch 1-paisa (0.01) mismatch
{
  const a = makeRichState();
  const b = makeRichState();
  b.orders[0].totalAmount += 0.01;
  assert.notDeepEqual(computeVerificationTotals(a), computeVerificationTotals(b));
}

// TEST 7: Zero-write Dry Run (runs before lock, counts every index entry, flags oversized docs)
{
  const s = makeRichState();
  // Add an oversized corporate customer doc (>100 KiB warning)
  s.corporateCustomers[0].notes = 'N'.repeat(120_000);

  const reportBase = runMigrationDryRun(s, {
    includeOptionalVerificationIndex: false,
    nowIso: '2026-12-25T00:00:00.000Z',
  });
  const reportWithOpt = runMigrationDryRun(s, {
    includeOptionalVerificationIndex: true,
    nowIso: '2026-12-25T00:00:00.000Z',
  });

  assert.equal(reportBase.writesPerformed, 0);
  assert.equal(reportBase.requiresLock, false);
  assert.equal(reportBase.totalRecordDocs, 26);
  assert.equal(reportBase.totalConfigDocs, 5, 'sync_meta, migration_status, settings, counters, security');
  assert.equal(reportBase.totalLogoDocs, 1);
  assert.equal(reportBase.totalDocsToWrite, 32);
  assert.equal(reportBase.excludedAuditCount, 1);

  assert.equal(
    reportBase.migrationTotalWriteUnits,
    reportBase.migrationDocWriteUnits + reportBase.migrationIndexWriteUnits
  );
  assert.equal(reportBase.totalIndexEntries, 52, '26 records * 2 required indexes = 52 entries');
  assert.equal(reportWithOpt.totalIndexEntries, 78, '26 records * 3 indexes = 78 entries');
  assert.ok(
    reportWithOpt.migrationIndexWriteUnits > reportBase.migrationIndexWriteUnits,
    'Enabling optional 3rd index must increase estimated index write units'
  );
  assert.equal(
    reportWithOpt.migrationIndexWriteUnits - reportBase.migrationIndexWriteUnits,
    reportBase.optionalIndexExtraMigrationUnits
  );

  // Oversized doc warning triggered
  assert.equal(reportBase.oversizedDocs.length, 1);
  assert.equal(reportBase.oversizedDocs[0].docId, 'corp_customer__CORP-0001');
  assert.equal(reportBase.oversizedDocs[0].severity, 'warning');

  // Reload & new-order scenarios account for lookup + index entries
  assert.equal(reportBase.scenarios.warmReloadZeroChanges.readUnits, 2);
  assert.equal(reportBase.scenarios.warmReloadTenChanges.readUnits, 13);
  assert.equal(reportBase.scenarios.dryRun.totalWriteUnits, 0);
  assert.equal(
    reportBase.scenarios.oneNewOrder.totalWriteUnits,
    reportBase.scenarios.oneNewOrder.docWriteUnits +
      reportBase.scenarios.oneNewOrder.indexWriteUnits
  );
  assert.ok(reportBase.scenarios.oneNewOrder.indexWriteUnits >= 14);
}

console.log('ALL 7 recordCodec & Dry Run tests PASSED (note: Firestore emulator tests NOT RUN — Java unavailable)');
