import assert from 'node:assert/strict';
import { INITIAL_ERP_STATE } from '../data/seedData';
import type { ErpState, Invoice, JournalEntry, Order } from '../types/erp';
import { lookupLiveRecordByQr } from '../utils/qrOrderLookup';
import {
  DEFAULT_ID_FORMATS,
  DEVICE_CODE_STORAGE_KEY,
  formatSequentialDeviceId,
  formatSmartId,
  generateNextSmartId,
  getOrCreateDeviceCode,
  isValidDeviceCode,
  parseSmartId,
  validateCustomSmartId,
} from '../utils/smartId';
import { computeBusinessStateHash, computeSectionHashes } from './firestoreSync';
import { mergeRemoteWithOfflineLocal } from './offlineSyncQueue';
import {
  canClearStuckPendingState,
  computeBoundedRestoreBackoffMs,
  createSingleListenerGuard,
  evaluatePostWritePendingStatus,
  MAX_RESTORE_RETRY_ATTEMPTS,
  planReconnectActions,
  reconcileIncomingSnapshot,
} from './syncCoordinator';

function cloneState<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

function makeMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key: string): string | null {
      return store.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    raw: store,
  };
}

function makeOrder(id: string, customerId: string, customerName: string, invoiceId: string, createdAt: string): Order {
  return {
    id,
    customerId,
    customerName,
    createdAt,
    expectedDeliveryAt: createdAt,
    deliveryOptionId: 'del-std',
    deliveryOptionName: 'Standard',
    stage: 'New order',
    physicallyReceived: true,
    stageHistory: [{ stage: 'New order', timestamp: createdAt, user: 'Staff' }],
    lines: [
      {
        id: `ol-${id}`,
        productId: 'prod-shirt',
        productName: 'Shirt',
        serviceId: 'srv-wash',
        serviceName: 'Wash & Iron',
        quantityOrdered: 1,
        quantityReceived: 1,
        quantityDelivered: 0,
        quantityRewash: 0,
        unitPrice: 100,
        discount: 0,
      },
    ],
    exceptions: [],
    orderDiscount: 0,
    additionalCharge: 0,
    addAdditionalToOrder: false,
    totalAmount: 100,
    paidAmount: 0,
    notes: '',
    invoiceId,
  };
}

function makeInvoice(id: string, orderId: string, customerId: string, customerName: string, issuedAt: string): Invoice {
  return {
    id,
    orderId,
    customerId,
    customerName,
    customerPhone: '01700000000',
    customerAddress: 'Dhaka',
    isCorporate: false,
    issuedAt,
    dueDate: issuedAt,
    lines: [
      {
        productName: 'Shirt',
        serviceName: 'Wash & Iron',
        quantity: 1,
        unitPrice: 100,
        discount: 0,
        total: 100,
      },
    ],
    subtotal: 100,
    discountTotal: 0,
    extraCharges: 0,
    grandTotal: 100,
    paidAmount: 0,
    dueAmount: 100,
    paymentTerms: 'Due on Delivery',
    termsAndConditions: '',
    reprintCount: 0,
  };
}

function makeJournal(id: string, reference: string, description: string, date: string): JournalEntry {
  return {
    id,
    date,
    reference,
    description,
    category: 'Sales',
    lines: [
      { accountCode: '1100', accountName: 'Accounts Receivable', debit: 100, credit: 0 },
      { accountCode: '4000', accountName: 'Laundry Revenue', debit: 0, credit: 100 },
    ],
    createdBy: 'Staff',
  };
}

// =========================================================================
// STEP 2 TESTS: Permanent 3-char device code, old/new parsing, QR & merge
// =========================================================================
{
  // 2a. Permanent random 3-char device code persisted in storage
  const storage = makeMemoryStorage();
  const firstCode = getOrCreateDeviceCode(storage);
  assert.ok(isValidDeviceCode(firstCode), 'device code must be 3 uppercase alphanumeric chars');
  assert.equal(storage.raw.get(DEVICE_CODE_STORAGE_KEY), firstCode);
  const secondCode = getOrCreateDeviceCode(storage);
  assert.equal(secondCode, firstCode, 'device code must remain permanent across calls');

  // Invalid stored value is replaced with a valid 3-char code
  const badStorage = makeMemoryStorage({ [DEVICE_CODE_STORAGE_KEY]: 'invalid!' });
  const repairedCode = getOrCreateDeviceCode(badStorage);
  assert.ok(isValidDeviceCode(repairedCode));
  assert.equal(badStorage.raw.get(DEVICE_CODE_STORAGE_KEY), repairedCode);

  // 2b. formatSmartId & formatSequentialDeviceId produce ORD-K7Q-0001 and preserve legacy with ''
  const rule = DEFAULT_ID_FORMATS.retailOrder;
  const fixedDate = new Date('2026-12-25T10:00:00.000Z');
  assert.equal(formatSmartId(rule, 1, fixedDate, 'K7Q'), 'ORD-K7Q-0001');
  assert.equal(formatSmartId(rule, 1, fixedDate, ''), 'ORD-0001');
  assert.equal(
    formatSmartId({ ...rule, dateToken: 'YYYY-MM' }, 42, fixedDate, 'K7Q'),
    'ORD-K7Q-2026-12-0042'
  );
  assert.equal(formatSequentialDeviceId('JE', 1001, 0, undefined, 'K7Q'), 'JE-K7Q-1001');
  assert.equal(formatSequentialDeviceId('EMP', 3, 2, undefined, 'K7Q'), 'EMP-K7Q-03');
  assert.equal(formatSequentialDeviceId('FINE', 101, 0, '482', 'K7Q'), 'FINE-K7Q-101-482');

  // 2c. generateNextSmartId uses device code & skips collisions
  const base = cloneState(INITIAL_ERP_STATE);
  base.orders = [makeOrder('ORD-K7Q-0001', 'CUS-0001', 'Old', 'INV-K7Q-0001', fixedDate.toISOString())];
  const gen = generateNextSmartId(base, 'retailOrder', fixedDate, 'K7Q');
  assert.equal(gen.id, 'ORD-K7Q-0002');
  assert.equal(gen.nextCounter, 3);

  // 2d. parseSmartId & validateCustomSmartId work for BOTH old and new formats
  const parsedNew = parseSmartId('ORD-K7Q-0042', rule, fixedDate);
  assert.equal(parsedNew.matches, true);
  assert.equal(parsedNew.format, 'device');
  assert.equal(parsedNew.deviceCode, 'K7Q');
  assert.equal(parsedNew.number, 42);

  const parsedOtherDev = parseSmartId('ORD-X9M-0099', rule, fixedDate);
  assert.equal(parsedOtherDev.matches, true);
  assert.equal(parsedOtherDev.format, 'device');
  assert.equal(parsedOtherDev.deviceCode, 'X9M');
  assert.equal(parsedOtherDev.number, 99);

  const parsedLegacy = parseSmartId('ORD-0042', rule, fixedDate);
  assert.equal(parsedLegacy.matches, true);
  assert.equal(parsedLegacy.format, 'legacy');
  assert.equal(parsedLegacy.number, 42);

  const checkNew = validateCustomSmartId('ORD-K7Q-0055', new Set(['ord-0001']), rule, fixedDate);
  assert.equal(checkNew.valid, true);
  assert.equal(checkNew.matchedHigherNumber, 55);

  const checkOld = validateCustomSmartId('ORD-0066', new Set(['ord-k7q-0001']), rule, fixedDate);
  assert.equal(checkOld.valid, true);
  assert.equal(checkOld.matchedHigherNumber, 66);

  // 2e. QR / lookup works for BOTH old and new formats
  const qrState: Pick<ErpState, 'orders' | 'invoices' | 'customers' | 'corporateCustomers'> = {
    orders: [
      makeOrder('ORD-0001', 'CUS-0001', 'Legacy Cust', 'INV-0001', fixedDate.toISOString()),
      makeOrder('ORD-K7Q-0001', 'CUS-K7Q-0001', 'New Cust', 'INV-K7Q-0001', fixedDate.toISOString()),
    ],
    invoices: [
      makeInvoice('INV-0001', 'ORD-0001', 'CUS-0001', 'Legacy Cust', fixedDate.toISOString()),
      makeInvoice('INV-K7Q-0001', 'ORD-K7Q-0001', 'CUS-K7Q-0001', 'New Cust', fixedDate.toISOString()),
    ],
    customers: [],
    corporateCustomers: [],
  };
  assert.equal(lookupLiveRecordByQr('ORD-0001', qrState)?.order?.customerName, 'Legacy Cust');
  assert.equal(lookupLiveRecordByQr('ORD-K7Q-0001', qrState)?.order?.customerName, 'New Cust');
  assert.equal(lookupLiveRecordByQr('INV-K7Q-0001', qrState)?.invoice?.orderId, 'ORD-K7Q-0001');
  assert.equal(
    lookupLiveRecordByQr('https://example.com/?scan=ORD-K7Q-0001', qrState)?.order?.id,
    'ORD-K7Q-0001'
  );

  // 2f. Collision renumbering works for device-coded IDs while keeping old IDs untouched
  const baseline = cloneState(INITIAL_ERP_STATE);
  baseline.orders = [makeOrder('ORD-0001', 'CUS-0001', 'Existing', 'INV-0001', '2026-01-01T08:00:00.000Z')];
  baseline.invoices = [makeInvoice('INV-0001', 'ORD-0001', 'CUS-0001', 'Existing', '2026-01-01T08:00:00.000Z')];
  baseline.idFormats.retailOrder = { ...baseline.idFormats.retailOrder, nextNumber: 2 };
  baseline.idFormats.retailInvoice = { ...baseline.idFormats.retailInvoice, nextNumber: 2 };
  const baselineHashes = computeSectionHashes(baseline);

  const remote = cloneState(baseline);
  remote.orders.unshift(makeOrder('ORD-K7Q-0002', 'CUS-0001', 'Alice', 'INV-K7Q-0002', '2026-01-02T08:00:00.000Z'));
  remote.invoices.unshift(makeInvoice('INV-K7Q-0002', 'ORD-K7Q-0002', 'CUS-0001', 'Alice', '2026-01-02T08:00:00.000Z'));

  const local = cloneState(baseline);
  local.orders.unshift(makeOrder('ORD-K7Q-0002', 'CUS-0001', 'Bob', 'INV-K7Q-0002', '2026-01-02T09:00:00.000Z'));
  local.invoices.unshift(makeInvoice('INV-K7Q-0002', 'ORD-K7Q-0002', 'CUS-0001', 'Bob', '2026-01-02T09:00:00.000Z'));
  local.journalEntries.unshift(makeJournal('JE-K7Q-1002', 'ORD-K7Q-0002', 'Order ORD-K7Q-0002 (Bob)', '2026-01-02T09:00:00.000Z'));

  const merged = mergeRemoteWithOfflineLocal({
    remoteState: remote,
    remoteSectionHashes: computeSectionHashes(remote),
    localState: local,
    baselineSectionHashes: baselineHashes,
    pendingOps: [],
  });

  assert.equal(merged.mergedState.orders.length, 3);
  assert.ok(merged.mergedState.orders.some((o) => o.id === 'ORD-0001' && o.customerName === 'Existing'));
  assert.ok(merged.mergedState.orders.some((o) => o.id === 'ORD-K7Q-0002' && o.customerName === 'Alice'));
  const bobOrd = merged.mergedState.orders.find((o) => o.customerName === 'Bob');
  const bobInv = merged.mergedState.invoices.find((i) => i.customerName === 'Bob');
  const bobJe = merged.mergedState.journalEntries.find((j) => j.description.includes('Bob'));
  assert.equal(bobOrd?.id, 'ORD-K7Q-0003');
  assert.equal(bobInv?.id, 'INV-K7Q-0003');
  assert.equal(bobOrd?.invoiceId, 'INV-K7Q-0003');
  assert.equal(bobInv?.orderId, 'ORD-K7Q-0003');
  assert.equal(bobJe?.reference, 'ORD-K7Q-0003');
}

// =========================================================================
// STEP 3 TESTS: Single onSnapshot listener guard & merge on unsaved edits
// =========================================================================
{
  const guard = createSingleListenerGuard();
  let subscribeCalls = 0;
  let unsubscribeCalls = 0;

  const first = guard.attach('user-1', () => {
    subscribeCalls += 1;
    return () => {
      unsubscribeCalls += 1;
    };
  });
  assert.equal(first, true);
  assert.equal(subscribeCalls, 1);
  assert.equal(guard.isAttached(), true);

  // Duplicate attach for same user MUST be ignored
  const second = guard.attach('user-1', () => {
    subscribeCalls += 1;
    return () => {
      unsubscribeCalls += 1;
    };
  });
  assert.equal(second, false);
  assert.equal(subscribeCalls, 1, 'must never attach a second listener for same user');
  assert.equal(unsubscribeCalls, 0);

  // Switching user detaches old listener before attaching new one
  const switched = guard.attach('user-2', () => {
    subscribeCalls += 1;
    return () => {
      unsubscribeCalls += 1;
    };
  });
  assert.equal(switched, true);
  assert.equal(subscribeCalls, 2);
  assert.equal(unsubscribeCalls, 1);
  assert.equal(guard.getAttachedUid(), 'user-2');

  // Logout detaches cleanly
  guard.detach();
  assert.equal(guard.isAttached(), false);
  assert.equal(guard.getAttachedUid(), null);
  assert.equal(unsubscribeCalls, 2);

  // Incoming server snapshot with unsaved local edits MUST merge (never replace!)
  const baseline = cloneState(INITIAL_ERP_STATE);
  baseline.orders = [makeOrder('ORD-0001', 'CUS-0001', 'Base', 'INV-0001', '2026-01-01T08:00:00.000Z')];
  const baseHashes = computeSectionHashes(baseline);
  const baseJson = computeBusinessStateHash(baseline);

  const remote = cloneState(baseline);
  remote.syncRevision = 5;
  remote.orders.unshift(makeOrder('ORD-AAA-0001', 'CUS-0001', 'Remote Edit', 'INV-AAA-0001', '2026-01-02T08:00:00.000Z'));

  const local = cloneState(baseline);
  local.orders.unshift(makeOrder('ORD-BBB-0001', 'CUS-0001', 'Local Unsaved', 'INV-BBB-0001', '2026-01-02T08:05:00.000Z'));

  const mergeDecision = reconcileIncomingSnapshot({
    localState: local,
    localBusinessJson: computeBusinessStateHash(local),
    remoteState: remote,
    remoteBusinessJson: computeBusinessStateHash(remote),
    remoteSectionHashes: computeSectionHashes(remote),
    remoteSyncRevision: 5,
    baselineSectionHashes: baseHashes,
    pendingOps: [],
    syncedRevision: 4,
    localEditBaseRevision: 4,
    lastLocalEditAtMs: Date.now(),
    lastSyncedJson: baseJson,
    fromCache: false,
    hasPendingWrites: false,
    isFlushingInFlight: false,
    hasAnyPendingLocal: true,
  });

  assert.equal(mergeDecision.action, 'merge-with-local');
  assert.equal(mergeDecision.mergedState.orders.length, 3, 'base + remote + local unsaved must all survive');
  assert.ok(mergeDecision.mergedState.orders.some((o) => o.id === 'ORD-AAA-0001'));
  assert.ok(mergeDecision.mergedState.orders.some((o) => o.id === 'ORD-BBB-0001'));
  assert.equal(mergeDecision.alreadyMatchesRemote, false);

  // While a write is in flight, defer merge instead of mutating local state underneath it
  const deferDecision = reconcileIncomingSnapshot({
    localState: local,
    localBusinessJson: computeBusinessStateHash(local),
    remoteState: remote,
    remoteBusinessJson: computeBusinessStateHash(remote),
    remoteSectionHashes: computeSectionHashes(remote),
    remoteSyncRevision: 5,
    baselineSectionHashes: baseHashes,
    pendingOps: [],
    syncedRevision: 4,
    localEditBaseRevision: 4,
    lastLocalEditAtMs: Date.now(),
    lastSyncedJson: baseJson,
    fromCache: false,
    hasPendingWrites: false,
    isFlushingInFlight: true,
    hasAnyPendingLocal: true,
  });
  assert.equal(deferDecision.action, 'defer-in-flight');

  // Cached snapshots never overwrite pending local state
  const cacheDecision = reconcileIncomingSnapshot({
    localState: local,
    localBusinessJson: computeBusinessStateHash(local),
    remoteState: remote,
    remoteBusinessJson: computeBusinessStateHash(remote),
    remoteSectionHashes: computeSectionHashes(remote),
    remoteSyncRevision: 5,
    baselineSectionHashes: baseHashes,
    pendingOps: [],
    syncedRevision: 4,
    localEditBaseRevision: 4,
    lastLocalEditAtMs: Date.now(),
    lastSyncedJson: baseJson,
    fromCache: true,
    hasPendingWrites: false,
    isFlushingInFlight: true,
    hasAnyPendingLocal: true,
  });
  assert.equal(cacheDecision.action, 'ignore-unconfirmed');
  assert.equal(cacheDecision.hydrateInitialCache, false);
}

// =========================================================================
// STEP 4 TESTS: Reconnect upload & bounded restore-upload backoff
// =========================================================================
{
  // Bounded exponential backoff: 5s -> 10s -> 20s -> null (stops after MAX_RESTORE_RETRY_ATTEMPTS)
  assert.equal(MAX_RESTORE_RETRY_ATTEMPTS, 3);
  assert.equal(computeBoundedRestoreBackoffMs(0, 0), 5_000);
  assert.equal(computeBoundedRestoreBackoffMs(1, 0), 10_000);
  assert.equal(computeBoundedRestoreBackoffMs(2, 0), 20_000);
  assert.equal(computeBoundedRestoreBackoffMs(3, 0), null, 'must stop after max attempts');
  assert.equal(computeBoundedRestoreBackoffMs(-1, 0), null);

  // Coming online with pending edits & existing baseline flushes pending edits immediately
  const flushPlan = planReconnectActions({
    hasLastSyncedJson: true,
    hasListenerAttached: true,
    hasPendingEdits: true,
    hasFailedRestoreUpload: false,
    isQuotaExhausted: false,
    isFlushing: false,
  });
  assert.equal(flushPlan.shouldStartStartupSync, false);
  assert.equal(flushPlan.shouldFlushPending, true);
  assert.equal(flushPlan.shouldRetryRestoreUpload, false);

  // Coming online after a failed restore upload retries the restore upload AND re-attaches listener if needed
  const restorePlan = planReconnectActions({
    hasLastSyncedJson: true,
    hasListenerAttached: false,
    hasPendingEdits: true,
    hasFailedRestoreUpload: true,
    isQuotaExhausted: false,
    isFlushing: false,
  });
  assert.equal(restorePlan.shouldRetryRestoreUpload, true);
  assert.equal(restorePlan.shouldAttachListener, true);
  assert.equal(restorePlan.shouldFlushPending, false);

  // Coming online with quota exhausted does nothing (no retry storm)
  const quotaPlan = planReconnectActions({
    hasLastSyncedJson: true,
    hasListenerAttached: false,
    hasPendingEdits: true,
    hasFailedRestoreUpload: true,
    isQuotaExhausted: true,
    isFlushing: false,
  });
  assert.equal(quotaPlan.shouldStartStartupSync, false);
  assert.equal(quotaPlan.shouldFlushPending, false);
  assert.equal(quotaPlan.shouldRetryRestoreUpload, false);
  assert.equal(quotaPlan.shouldAttachListener, false);
}

// =========================================================================
// STEP 5 TESTS: Edit during an in-flight save & clearing stuck "Pending"
// =========================================================================
{
  const stateA = cloneState(INITIAL_ERP_STATE);
  stateA.orders = [makeOrder('ORD-K7Q-0001', 'CUS-0001', 'Edit 1', 'INV-K7Q-0001', '2026-01-01T08:00:00.000Z')];
  const hashA = computeBusinessStateHash(stateA);

  const stateB = cloneState(stateA);
  stateB.orders.unshift(makeOrder('ORD-K7Q-0002', 'CUS-0001', 'Edit 2 During Save', 'INV-K7Q-0002', '2026-01-01T08:01:00.000Z'));
  const hashB = computeBusinessStateHash(stateB);

  // Save #1 finishes (hashA, gen 1), while Edit #2 arrived mid-flight (hashB, gen 2)
  const afterSave1 = evaluatePostWritePendingStatus({
    writeGeneration: 1,
    currentGeneration: 2,
    confirmedBusinessJson: hashA,
    latestLocalBusinessJson: hashB,
    hasActiveDebounceTimer: false,
    isDebouncePending: false,
    pendingFollowupFlush: true,
  });
  assert.equal(afterSave1.hasNewerMidFlightEdits, true);
  assert.equal(afterSave1.shouldClearOutboxAndPending, false, 'must NOT clear outbox while Edit 2 is unsaved');
  assert.equal(afterSave1.shouldScheduleFollowupFlush, true, 'must flush Edit 2 right after Save #1');

  // Follow-up Save #2 finishes (hashB, gen 2) with NO newer edits -> clears outbox & pending flags!
  const afterSave2 = evaluatePostWritePendingStatus({
    writeGeneration: 2,
    currentGeneration: 2,
    confirmedBusinessJson: hashB,
    latestLocalBusinessJson: hashB,
    hasActiveDebounceTimer: false,
    isDebouncePending: false,
    pendingFollowupFlush: false,
  });
  assert.equal(afterSave2.hasNewerMidFlightEdits, false);
  assert.equal(afterSave2.shouldClearOutboxAndPending, true, 'must clear outbox after Edit 2 is confirmed');
  assert.equal(afterSave2.shouldScheduleFollowupFlush, false);

  // Clearing stuck Pending: allowed ONLY when local equals confirmed server data & nothing is in flight
  assert.equal(
    canClearStuckPendingState({
      localBusinessJson: hashB,
      lastSyncedJson: hashB,
      serverConfirmedOnce: true,
      lastSnapshotFromCache: false,
      isFlushingInFlight: false,
      hasActiveDebounceTimer: false,
      isDebouncePending: false,
      pendingFollowupFlush: false,
    }),
    true
  );

  // Blocked if cache-only, not confirmed, flushing, or debounce still pending
  assert.equal(
    canClearStuckPendingState({
      localBusinessJson: hashB,
      lastSyncedJson: hashB,
      serverConfirmedOnce: false,
      lastSnapshotFromCache: true,
      isFlushingInFlight: false,
      hasActiveDebounceTimer: false,
      isDebouncePending: false,
      pendingFollowupFlush: false,
    }),
    false
  );
  assert.equal(
    canClearStuckPendingState({
      localBusinessJson: hashB,
      lastSyncedJson: hashB,
      serverConfirmedOnce: true,
      lastSnapshotFromCache: false,
      isFlushingInFlight: true,
      hasActiveDebounceTimer: false,
      isDebouncePending: false,
      pendingFollowupFlush: false,
    }),
    false
  );
  assert.equal(
    canClearStuckPendingState({
      localBusinessJson: hashA,
      lastSyncedJson: hashB,
      serverConfirmedOnce: true,
      lastSnapshotFromCache: false,
      isFlushingInFlight: false,
      hasActiveDebounceTimer: false,
      isDebouncePending: false,
      pendingFollowupFlush: false,
    }),
    false
  );
}

console.log('ALL sync coordinator & device ID tests (Steps 2–5) PASSED');
