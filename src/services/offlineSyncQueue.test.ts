import assert from 'node:assert/strict';
import { INITIAL_ERP_STATE } from '../data/seedData';
import type {
  BlackBoxEvent,
  CorporateMovement,
  Customer,
  ErpState,
  Invoice,
  JournalEntry,
  Order,
  ScheduledTask,
} from '../types/erp';
import { computeSectionHashes } from './firestoreSync';
import {
  mergeRemoteWithOfflineLocal,
  remapNewLocalRecordIds,
} from './offlineSyncQueue';

function cloneState<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function makeCustomer(id: string, name: string, phone: string, registeredAt: string): Customer {
  return {
    id,
    name,
    phone,
    address: `${name} Street`,
    categoryId: 'cat-1',
    registeredAt,
    notes: '',
    outstandingBalance: 0,
    advanceBalance: 0,
  };
}

function makeOrder(params: {
  id: string;
  customerId: string;
  customerName: string;
  invoiceId: string;
  totalAmount: number;
  paidAmount: number;
  createdAt: string;
}): Order {
  return {
    id: params.id,
    customerId: params.customerId,
    customerName: params.customerName,
    createdAt: params.createdAt,
    expectedDeliveryAt: params.createdAt,
    deliveryOptionId: 'del-std',
    deliveryOptionName: 'Standard',
    stage: 'New order',
    physicallyReceived: true,
    stageHistory: [{ stage: 'New order', timestamp: params.createdAt, user: 'Staff' }],
    lines: [
      {
        id: `ol-${params.customerName}`,
        productId: 'prod-shirt',
        productName: 'Shirt',
        serviceId: 'srv-wash',
        serviceName: 'Wash & Iron',
        quantityOrdered: 2,
        quantityReceived: 2,
        quantityDelivered: 0,
        quantityRewash: 0,
        unitPrice: params.totalAmount / 2,
        discount: 0,
      },
    ],
    exceptions: [],
    orderDiscount: 0,
    additionalCharge: 0,
    addAdditionalToOrder: false,
    totalAmount: params.totalAmount,
    paidAmount: params.paidAmount,
    notes: `Order ${params.id} for ${params.customerName}`,
    invoiceId: params.invoiceId,
  };
}

function makeInvoice(params: {
  id: string;
  orderId: string;
  customerId: string;
  customerName: string;
  grandTotal: number;
  paidAmount: number;
  issuedAt: string;
  isCorporate?: boolean;
}): Invoice {
  return {
    id: params.id,
    orderId: params.orderId,
    customerId: params.customerId,
    corporateId: params.isCorporate ? params.customerId : undefined,
    customerName: params.customerName,
    customerPhone: '01700000000',
    customerAddress: 'Dhaka',
    isCorporate: Boolean(params.isCorporate),
    issuedAt: params.issuedAt,
    dueDate: params.issuedAt,
    lines: [
      {
        productName: 'Shirt',
        serviceName: 'Wash & Iron',
        quantity: 2,
        unitPrice: params.grandTotal / 2,
        discount: 0,
        total: params.grandTotal,
      },
    ],
    subtotal: params.grandTotal,
    discountTotal: 0,
    extraCharges: 0,
    grandTotal: params.grandTotal,
    paidAmount: params.paidAmount,
    dueAmount: params.grandTotal - params.paidAmount,
    paymentTerms: 'Due on Delivery',
    termsAndConditions: '',
    reprintCount: 0,
  };
}

function makeJournal(params: {
  id: string;
  reference: string;
  description: string;
  amount: number;
  date: string;
}): JournalEntry {
  return {
    id: params.id,
    date: params.date,
    reference: params.reference,
    description: params.description,
    category: 'Sales',
    lines: [
      { accountCode: '1010', accountName: 'Cash', debit: params.amount, credit: 0 },
      { accountCode: '4010', accountName: 'Laundry Revenue', debit: 0, credit: params.amount },
    ],
    createdBy: 'Staff',
  };
}

function makeTask(params: {
  id: string;
  linkedRecordId: string;
  customerName: string;
  dueAt: string;
}): ScheduledTask {
  return {
    id: params.id,
    title: `Deliver ${params.linkedRecordId} (${params.customerName})`,
    description: `Follow up on ${params.linkedRecordId}`,
    category: 'Order Delivery',
    priority: 'Normal',
    status: 'Pending',
    dueAt: params.dueAt,
    reminderMinutesBefore: 60,
    linkedRecordId: params.linkedRecordId,
    assignee: 'Staff',
  };
}

function makeBlackBox(params: {
  id: string;
  recordId: string;
  summary: string;
  timestamp: string;
}): BlackBoxEvent {
  return {
    id: params.id,
    timestamp: params.timestamp,
    user: 'Staff',
    role: 'Owner',
    action: 'ORDER_CREATED',
    module: 'Orders',
    recordId: params.recordId,
    summary: params.summary,
    afterValue: { id: params.recordId },
    integrityHash: `hash-${params.id}`,
  };
}

function buildBaseline(): ErpState {
  const base = cloneState(INITIAL_ERP_STATE);
  base.customers = [makeCustomer('CUS-0001', 'Existing Customer', '01711111111', '2026-01-01T00:00:00.000Z')];
  base.orders = [
    makeOrder({
      id: 'ORD-0001',
      customerId: 'CUS-0001',
      customerName: 'Existing Customer',
      invoiceId: 'INV-0001',
      totalAmount: 100,
      paidAmount: 100,
      createdAt: '2026-01-01T01:00:00.000Z',
    }),
  ];
  base.invoices = [
    makeInvoice({
      id: 'INV-0001',
      orderId: 'ORD-0001',
      customerId: 'CUS-0001',
      customerName: 'Existing Customer',
      grandTotal: 100,
      paidAmount: 100,
      issuedAt: '2026-01-01T01:00:00.000Z',
    }),
  ];
  base.journalEntries = [
    makeJournal({
      id: 'JE-1001',
      reference: 'ORD-0001',
      description: 'Retail order ORD-0001 (Existing Customer)',
      amount: 100,
      date: '2026-01-01T01:00:00.000Z',
    }),
  ];
  base.tasks = [
    makeTask({
      id: 'TSK-101',
      linkedRecordId: 'ORD-0001',
      customerName: 'Existing Customer',
      dueAt: '2026-01-02T01:00:00.000Z',
    }),
  ];
  base.corporateCustomers = [];
  base.corporateMovements = [];
  base.corporateRewashRecords = [];
  base.blackBox = [];
  base.idFormats = {
    ...base.idFormats,
    customer: { ...base.idFormats.customer, nextNumber: 2 },
    retailOrder: { ...base.idFormats.retailOrder, nextNumber: 2 },
    retailInvoice: { ...base.idFormats.retailInvoice, nextNumber: 2 },
    corporateOrder: { ...base.idFormats.corporateOrder, nextNumber: 1 },
    corporateInvoice: { ...base.idFormats.corporateInvoice, nextNumber: 1 },
  };
  base.syncRevision = 1;
  return base;
}

// Test 1: Two devices offline create DIFFERENT orders, invoices, customers, payments (journalEntries),
// and tasks with the EXACT same IDs (ORD-0002, INV-0002, CUS-0002, JE-1002, TSK-102).
{
  const baseline = buildBaseline();
  const baselineHashes = computeSectionHashes(baseline);

  // Device A (already synced to server)
  const remote = cloneState(baseline);
  remote.syncRevision = 2;
  remote.customers.unshift(makeCustomer('CUS-0002', 'Alice Remote', '01722222222', '2026-01-02T09:00:00.000Z'));
  remote.orders.unshift(
    makeOrder({
      id: 'ORD-0002',
      customerId: 'CUS-0002',
      customerName: 'Alice Remote',
      invoiceId: 'INV-0002',
      totalAmount: 220,
      paidAmount: 220,
      createdAt: '2026-01-02T09:05:00.000Z',
    })
  );
  remote.invoices.unshift(
    makeInvoice({
      id: 'INV-0002',
      orderId: 'ORD-0002',
      customerId: 'CUS-0002',
      customerName: 'Alice Remote',
      grandTotal: 220,
      paidAmount: 220,
      issuedAt: '2026-01-02T09:05:00.000Z',
    })
  );
  remote.journalEntries.unshift(
    makeJournal({
      id: 'JE-1002',
      reference: 'ORD-0002',
      description: 'Retail order ORD-0002 (Alice Remote)',
      amount: 220,
      date: '2026-01-02T09:05:00.000Z',
    })
  );
  remote.tasks.unshift(
    makeTask({
      id: 'TSK-102',
      linkedRecordId: 'ORD-0002',
      customerName: 'Alice Remote',
      dueAt: '2026-01-03T09:05:00.000Z',
    })
  );
  remote.blackBox.unshift(
    makeBlackBox({
      id: 'BB-REMOTE-1',
      recordId: 'ORD-0002',
      summary: 'Created retail order ORD-0002 (Alice Remote)',
      timestamp: '2026-01-02T09:05:00.000Z',
    })
  );
  remote.idFormats.customer.nextNumber = 3;
  remote.idFormats.retailOrder.nextNumber = 3;
  remote.idFormats.retailInvoice.nextNumber = 3;

  // Device B (offline, created completely different records with the SAME IDs)
  const local = cloneState(baseline);
  local.customers.unshift(makeCustomer('CUS-0002', 'Bob Local', '01733333333', '2026-01-02T10:00:00.000Z'));
  local.orders.unshift(
    makeOrder({
      id: 'ORD-0002',
      customerId: 'CUS-0002',
      customerName: 'Bob Local',
      invoiceId: 'INV-0002',
      totalAmount: 540,
      paidAmount: 540,
      createdAt: '2026-01-02T10:05:00.000Z',
    })
  );
  local.invoices.unshift(
    makeInvoice({
      id: 'INV-0002',
      orderId: 'ORD-0002',
      customerId: 'CUS-0002',
      customerName: 'Bob Local',
      grandTotal: 540,
      paidAmount: 540,
      issuedAt: '2026-01-02T10:05:00.000Z',
    })
  );
  local.journalEntries.unshift(
    makeJournal({
      id: 'JE-1002',
      reference: 'ORD-0002',
      description: 'Retail order ORD-0002 (Bob Local)',
      amount: 540,
      date: '2026-01-02T10:05:00.000Z',
    })
  );
  local.tasks.unshift(
    makeTask({
      id: 'TSK-102',
      linkedRecordId: 'ORD-0002',
      customerName: 'Bob Local',
      dueAt: '2026-01-03T10:05:00.000Z',
    })
  );
  local.blackBox.unshift(
    makeBlackBox({
      id: 'BB-LOCAL-1',
      recordId: 'ORD-0002',
      summary: 'Created retail order ORD-0002 (Bob Local)',
      timestamp: '2026-01-02T10:05:00.000Z',
    })
  );
  local.idFormats.customer.nextNumber = 3;
  local.idFormats.retailOrder.nextNumber = 3;
  local.idFormats.retailInvoice.nextNumber = 3;

  const res = mergeRemoteWithOfflineLocal({
    remoteState: remote,
    remoteSectionHashes: computeSectionHashes(remote),
    localState: local,
    baselineSectionHashes: baselineHashes,
    pendingOps: [],
  });

  // All 3 orders, invoices, customers, journal entries, and tasks must survive!
  assert.equal(res.mergedState.orders.length, 3, 'both new orders + baseline must survive');
  assert.equal(res.mergedState.invoices.length, 3, 'both new invoices + baseline must survive');
  assert.equal(res.mergedState.customers.length, 3, 'both new customers + baseline must survive');
  assert.equal(res.mergedState.journalEntries.length, 3, 'both new journal entries + baseline must survive');
  assert.equal(res.mergedState.tasks.length, 3, 'both new tasks + baseline must survive');

  // Existing baseline record IDs must NEVER change
  assert.ok(res.mergedState.orders.some((o) => o.id === 'ORD-0001' && o.customerName === 'Existing Customer'));

  // Device A's (remote) IDs must remain untouched
  const aliceOrd = res.mergedState.orders.find((o) => o.customerName === 'Alice Remote');
  const aliceInv = res.mergedState.invoices.find((i) => i.customerName === 'Alice Remote');
  const aliceCust = res.mergedState.customers.find((c) => c.name === 'Alice Remote');
  const aliceJe = res.mergedState.journalEntries.find((j) => j.description.includes('Alice Remote'));
  const aliceTask = res.mergedState.tasks.find((t) => t.title.includes('Alice Remote'));
  assert.equal(aliceOrd?.id, 'ORD-0002');
  assert.equal(aliceOrd?.invoiceId, 'INV-0002');
  assert.equal(aliceOrd?.customerId, 'CUS-0002');
  assert.equal(aliceInv?.id, 'INV-0002');
  assert.equal(aliceInv?.orderId, 'ORD-0002');
  assert.equal(aliceCust?.id, 'CUS-0002');
  assert.equal(aliceJe?.id, 'JE-1002');
  assert.equal(aliceJe?.reference, 'ORD-0002');
  assert.equal(aliceTask?.id, 'TSK-102');
  assert.equal(aliceTask?.linkedRecordId, 'ORD-0002');

  // Device B's (local) records must be renumbered cleanly with ALL linked references updated
  const bobOrd = res.mergedState.orders.find((o) => o.customerName === 'Bob Local');
  const bobInv = res.mergedState.invoices.find((i) => i.customerName === 'Bob Local');
  const bobCust = res.mergedState.customers.find((c) => c.name === 'Bob Local');
  const bobJe = res.mergedState.journalEntries.find((j) => j.description.includes('Bob Local'));
  const bobTask = res.mergedState.tasks.find((t) => t.title.includes('Bob Local'));
  const bobBb = res.mergedState.blackBox.find((b) => b.id === 'BB-LOCAL-1');

  assert.equal(bobOrd?.id, 'ORD-0003');
  assert.equal(bobInv?.id, 'INV-0003');
  assert.equal(bobCust?.id, 'CUS-0003');
  assert.equal(bobJe?.id, 'JE-1003');
  assert.equal(bobTask?.id, 'TSK-103');

  assert.equal(bobOrd?.customerId, bobCust?.id);
  assert.equal(bobOrd?.invoiceId, bobInv?.id);
  assert.equal(bobInv?.orderId, bobOrd?.id);
  assert.equal(bobInv?.customerId, bobCust?.id);
  assert.equal(bobJe?.reference, bobOrd?.id);
  assert.ok(bobJe?.description.includes('ORD-0003'));
  assert.equal(bobTask?.linkedRecordId, bobOrd?.id);
  assert.ok(bobTask?.title.includes('ORD-0003'));
  assert.equal(bobBb?.recordId, bobOrd?.id);
  assert.ok(bobBb?.summary.includes('ORD-0003'));
  assert.ok(res.mergedState.idFormats.retailOrder.nextNumber >= 4);
  assert.ok(res.mergedState.idFormats.retailInvoice.nextNumber >= 4);
  assert.ok(res.mergedState.idFormats.customer.nextNumber >= 4);
  assert.ok(res.idRenames.length >= 5);
}

// Test 2: Identical retry upload must NOT duplicate records
{
  const baseline = buildBaseline();
  const baselineHashes = computeSectionHashes(baseline);
  const sharedOrder = makeOrder({
    id: 'ORD-0002',
    customerId: 'CUS-0001',
    customerName: 'Existing Customer',
    invoiceId: 'INV-0002',
    totalAmount: 300,
    paidAmount: 300,
    createdAt: '2026-01-02T11:00:00.000Z',
  });
  const remote = cloneState(baseline);
  remote.orders.unshift(cloneState(sharedOrder));
  const local = cloneState(baseline);
  local.orders.unshift(cloneState(sharedOrder));

  const res = mergeRemoteWithOfflineLocal({
    remoteState: remote,
    remoteSectionHashes: computeSectionHashes(remote),
    localState: local,
    baselineSectionHashes: baselineHashes,
    pendingOps: [],
  });
  assert.equal(res.mergedState.orders.length, 2, 'identical retry must not create a duplicate order');
  assert.equal(res.idRenames.length, 0);
}

// Test 3: Editing an EXISTING baseline order must NOT duplicate it
{
  const baseline = buildBaseline();
  const baselineHashes = computeSectionHashes(baseline);
  const remote = cloneState(baseline);
  remote.orders[0].stage = 'Processing';
  const local = cloneState(baseline);
  local.orders[0].notes = 'Updated note locally';

  const res = mergeRemoteWithOfflineLocal({
    remoteState: remote,
    remoteSectionHashes: computeSectionHashes(remote),
    localState: local,
    baselineSectionHashes: baselineHashes,
    pendingOps: [],
  });
  assert.equal(res.mergedState.orders.length, 1, 'editing existing order must not duplicate it');
  assert.equal(res.mergedState.orders[0].id, 'ORD-0001');
  assert.equal(res.idRenames.length, 0);
}

// Test 4: Legacy merge with NO baseline where two devices created different orders with ORD-0005
{
  const remote = buildBaseline();
  remote.orders.unshift(
    makeOrder({
      id: 'ORD-0005',
      customerId: 'CUS-0001',
      customerName: 'Existing Customer',
      invoiceId: 'INV-0005',
      totalAmount: 150,
      paidAmount: 0,
      createdAt: '2026-01-05T08:00:00.000Z',
    })
  );
  const local = buildBaseline();
  local.orders.unshift(
    makeOrder({
      id: 'ORD-0005',
      customerId: 'CUS-0099',
      customerName: 'Walk-in Bob',
      invoiceId: 'INV-0005',
      totalAmount: 450,
      paidAmount: 450,
      createdAt: '2026-01-05T08:10:00.000Z',
    })
  );
  const res = mergeRemoteWithOfflineLocal({
    remoteState: remote,
    remoteSectionHashes: computeSectionHashes(remote),
    localState: local,
    baselineSectionHashes: {},
    pendingOps: [],
  });
  assert.equal(res.mergedState.orders.length, 3, 'both distinct ORD-0005 orders must survive even without baseline');
  assert.ok(res.mergedState.orders.some((o) => o.id === 'ORD-0005' && o.customerName === 'Existing Customer'));
  assert.ok(res.mergedState.orders.some((o) => o.id !== 'ORD-0005' && o.customerName === 'Walk-in Bob'));
}

// Test 5: Corporate batch orderId collision on two devices
{
  const baseline = buildBaseline();
  const baselineHashes = computeSectionHashes(baseline);
  const movA: CorporateMovement = {
    id: 'CMOV-101',
    orderId: 'CORD-0001',
    corporateId: 'CORP-1',
    date: '2026-01-02T09:00:00.000Z',
    event: 'Received',
    productId: 'p1',
    productName: 'Sheet',
    serviceId: 's1',
    serviceName: 'Wash',
    qtyDelta: 10,
    pendingAfter: 10,
    unitPriceSnapshot: 20,
    billedQty: 0,
    user: 'A',
  };
  const movB: CorporateMovement = {
    ...movA,
    corporateId: 'CORP-2',
    qtyDelta: 25,
    pendingAfter: 25,
    date: '2026-01-02T10:00:00.000Z',
    user: 'B',
  };
  const remote = cloneState(baseline);
  remote.corporateMovements = [movA];
  remote.idFormats.corporateOrder.nextNumber = 2;
  const local = cloneState(baseline);
  local.corporateMovements = [movB];
  local.idFormats.corporateOrder.nextNumber = 2;

  const res = mergeRemoteWithOfflineLocal({
    remoteState: remote,
    remoteSectionHashes: computeSectionHashes(remote),
    localState: local,
    baselineSectionHashes: baselineHashes,
    pendingOps: [],
  });
  assert.equal(res.mergedState.corporateMovements.length, 2, 'both corporate movements must survive');
  const mA = res.mergedState.corporateMovements.find((m) => m.corporateId === 'CORP-1');
  const mB = res.mergedState.corporateMovements.find((m) => m.corporateId === 'CORP-2');
  assert.equal(mA?.id, 'CMOV-101');
  assert.equal(mA?.orderId, 'CORD-0001');
  assert.notEqual(mB?.id, mA?.id);
  assert.notEqual(mB?.orderId, mA?.orderId);
}

// Test 6: remapNewLocalRecordIds after Firestore transaction ID reservation
{
  const baseline = buildBaseline();
  const baselineHashes = computeSectionHashes(baseline);
  const local = cloneState(baseline);
  local.orders.unshift(
    makeOrder({
      id: 'ORD-0002',
      customerId: 'CUS-0001',
      customerName: 'Existing Customer',
      invoiceId: 'INV-0002',
      totalAmount: 300,
      paidAmount: 300,
      createdAt: '2026-01-02T10:00:00.000Z',
    })
  );
  local.invoices.unshift(
    makeInvoice({
      id: 'INV-0002',
      orderId: 'ORD-0002',
      customerId: 'CUS-0001',
      customerName: 'Existing Customer',
      grandTotal: 300,
      paidAmount: 300,
      issuedAt: '2026-01-02T10:00:00.000Z',
    })
  );
  local.journalEntries.unshift(
    makeJournal({
      id: 'JE-1002',
      reference: 'ORD-0002',
      description: 'Retail order ORD-0002 (Existing Customer)',
      amount: 300,
      date: '2026-01-02T10:00:00.000Z',
    })
  );

  const remapped = remapNewLocalRecordIds({
    state: local,
    baselineSectionHashes: baselineHashes,
    renames: [
      { type: 'retailOrder', oldId: 'ORD-0002', newId: 'ORD-0009' },
      { type: 'retailInvoice', oldId: 'INV-0002', newId: 'INV-0009' },
    ],
    updatedIdFormats: {
      retailOrder: { ...local.idFormats.retailOrder, nextNumber: 10 },
      retailInvoice: { ...local.idFormats.retailInvoice, nextNumber: 10 },
    },
  });

  // Existing ORD-0001 must NEVER be touched
  assert.ok(remapped.orders.some((o) => o.id === 'ORD-0001' && o.invoiceId === 'INV-0001'));
  // New order, invoice, and journal entry must all point to ORD-0009 / INV-0009
  const newOrd = remapped.orders.find((o) => o.id === 'ORD-0009');
  const newInv = remapped.invoices.find((i) => i.id === 'INV-0009');
  const newJe = remapped.journalEntries.find((j) => j.id === 'JE-1002');
  assert.equal(newOrd?.invoiceId, 'INV-0009');
  assert.equal(newInv?.orderId, 'ORD-0009');
  assert.equal(newJe?.reference, 'ORD-0009');
  assert.ok(newJe?.description.includes('ORD-0009'));
  assert.equal(remapped.idFormats.retailOrder.nextNumber, 10);
  assert.equal(remapped.idFormats.retailInvoice.nextNumber, 10);
}

console.log('ALL 6 duplicate-record-number merge & remap tests PASSED');
