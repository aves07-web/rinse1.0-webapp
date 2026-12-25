import assert from 'node:assert/strict';
import { INITIAL_ERP_STATE } from '../data/seedData';
import type { BlackBoxEvent, Customer, ErpState } from '../types/erp';
import { createBlackBoxEvent } from '../utils/accounting';
import {
  buildAtomicWriteOps,
  buildAuditWriteOps,
  computeAuditDocId,
  describeNonAuditRinseStateQuery,
  extractChangedFields,
  extractNewAuditEvents,
  mergeAuditEventLists,
  NON_AUDIT_SECTIONS,
  serializeStateSectionHashes,
} from './firestoreSync';
import {
  dedupePendingAuditEvents,
  mergeRemoteWithOfflineLocal,
  removeConfirmedAuditEvents,
} from './offlineSyncQueue';
import { canClearStuckPendingState, shouldScheduleMergeUpload } from './syncCoordinator';

function makeCustomer(id: string, name: string): Customer {
  return {
    id,
    name,
    phone: '01700000000',
    address: 'Dhaka',
    categoryId: 'cat-regular',
    registeredAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    outstandingBalance: 0,
    advanceBalance: 0,
    active: true,
  };
}

function makeBaseState(): ErpState {
  return structuredClone({
    ...INITIAL_ERP_STATE,
    syncRevision: 10,
    customers: [makeCustomer('CUS-0001', 'Baseline Customer')],
    blackBox: [
      {
        id: 'BB-1001',
        timestamp: '2026-01-01T10:00:00.000Z',
        user: 'Owner',
        role: 'Owner',
        action: 'LEGACY_ACTION',
        module: 'Customers',
        recordId: 'CUS-0001',
        summary: 'Legacy audit entry in rinse_state/blackbox',
        integrityHash: 'AAA111BBB222',
      },
    ],
  });
}

// TEST 1: One user action writes ONLY changed sections, meta, and ONE rinse_audit document (zero blackbox writes/deletes)
{
  const base = makeBaseState();
  const baseSer = serializeStateSectionHashes(base);
  const legacyKnownDocIds = [
    ...baseSer.docs.map((d) => d.docId),
    'blackbox',
    'blackbox__1',
    'blackbox__41',
  ];

  const newCustomer = makeCustomer('CUS-K7Q-0002', 'New Walk-In');
  const auditEvent = createBlackBoxEvent(base.blackBox, {
    user: 'Owner',
    role: 'Owner',
    action: 'CREATE_CUSTOMER',
    module: 'Customers',
    recordId: newCustomer.id,
    summary: 'Created customer New Walk-In',
    beforeValue: { id: newCustomer.id, name: 'Old Draft', phone: '01700000000', category: 'Regular' },
    afterValue: { id: newCustomer.id, name: 'New Walk-In', phone: '01700000000', category: 'Regular' },
    deviceCode: 'K7Q',
  });

  const next: ErpState = {
    ...base,
    syncRevision: 11,
    customers: [...base.customers, newCustomer],
    blackBox: [auditEvent, ...base.blackBox],
  };

  const nextSer = serializeStateSectionHashes(next);
  // serializeErpStateToSections MUST NOT emit any blackbox docs
  assert.equal(
    nextSer.docs.some((d) => d.section === 'blackbox' || d.docId.startsWith('blackbox')),
    false,
    'serializeErpStateToSections must never emit legacy blackbox documents'
  );

  const atomic = buildAtomicWriteOps({
    serializedDocs: nextSer.docs,
    sectionHashes: nextSer.sectionHashes,
    knownDocIds: legacyKnownDocIds,
    lastSyncedDocs: baseSer.sectionHashes,
    forceAll: false,
    blackBoxModified: true,
  });

  const writtenIds = atomic.docsToWrite.map((d) => d.docId).sort();
  assert.deepEqual(
    writtenIds,
    ['customers', 'meta'],
    `Expected ONLY ['customers', 'meta'] to be written, got ${JSON.stringify(writtenIds)}`
  );
  assert.deepEqual(
    atomic.staleDocIds,
    [],
    'Legacy blackbox / blackbox__* docs must NEVER be deleted as stale chunks'
  );
  assert.equal(
    atomic.docsToWrite.some((d) => d.docId.startsWith('blackbox')),
    false,
    'Legacy blackbox docs must NEVER be rewritten'
  );
  assert.equal(
    atomic.finalDocIds.some((id) => id.startsWith('blackbox')),
    false,
    'finalDocIds must not track/rewrite legacy blackbox docs'
  );

  const newAudits = extractNewAuditEvents(base.blackBox, next.blackBox);
  assert.equal(newAudits.length, 1, 'One user action should produce exactly ONE new audit event');

  const auditOps = buildAuditWriteOps({
    events: newAudits,
    ownerUid: 'owner_uid_1',
    memberUids: ['owner_uid_1'],
    createdByUid: 'owner_uid_1',
    createdAtValue: 'SERVER_TIMESTAMP',
  });
  assert.equal(auditOps.length, 1, 'Should write exactly ONE rinse_audit document');
  assert.deepEqual(
    auditOps[0].data.changedKeys,
    ['name'],
    'Audit document must store ONLY changed fields (omitting unchanged id/phone/category)'
  );
  assert.deepEqual(auditOps[0].data.beforeDiff, { name: 'Old Draft' });
  assert.deepEqual(auditOps[0].data.afterDiff, { name: 'New Walk-In' });
  assert.match(auditOps[0].docId, /^[a-zA-Z0-9_-]{1,128}$/);
  assert.equal(auditOps[0].eventId, auditEvent.id);
}

// TEST 2: Startup, cache, server, and onSnapshot queries read ZERO audit documents (old or new)
{
  const adminQuery = describeNonAuditRinseStateQuery(true);
  assert.equal(adminQuery.collection, 'rinse_state');
  assert.equal(adminQuery.excludesBlackbox, true);
  assert.equal(adminQuery.excludesRinseAudit, true);
  assert.equal(adminQuery.includedSections.includes('blackbox'), false);
  assert.equal(adminQuery.includedSections.length, NON_AUDIT_SECTIONS.length);
  assert.equal(adminQuery.memberUidFilter, null);

  const staffQuery = describeNonAuditRinseStateQuery(false, 'staff_uid_123');
  assert.equal(staffQuery.excludesBlackbox, true);
  assert.equal(staffQuery.excludesRinseAudit, true);
  assert.equal(staffQuery.memberUidFilter, 'staff_uid_123');

  const serialized = serializeStateSectionHashes(makeBaseState()).docs;
  assert.equal(serialized.every((d) => d.section !== 'blackbox'), true);
}

// TEST 3: extractChangedFields omits unchanged keys & handles create/delete cleanly
{
  const diff = extractChangedFields(
    { a: 1, b: 'same', c: { x: 10 }, removed: true },
    { a: 2, b: 'same', c: { x: 10 }, added: 'yes' }
  );
  assert.deepEqual(diff.changedKeys, ['a', 'added', 'removed']);
  assert.deepEqual(diff.beforeDiff, { a: 1, removed: true });
  assert.deepEqual(diff.afterDiff, { a: 2, added: 'yes' });
}

// TEST 4: Device-only audit entries deduplicate cleanly and stay in outbox until server confirms
{
  const evA = createBlackBoxEvent([], {
    user: 'Staff A',
    role: 'Manager',
    action: 'PRINT_INVOICE',
    module: 'Invoices',
    recordId: 'INV-K7Q-0001',
    summary: 'Printed invoice',
    deviceCode: 'K7Q',
  });
  const evB = createBlackBoxEvent([], {
    user: 'Staff B',
    role: 'Manager',
    action: 'PRINT_INVOICE',
    module: 'Invoices',
    recordId: 'INV-M9P-0001',
    summary: 'Printed invoice on device B',
    deviceCode: 'M9P',
  });
  assert.notEqual(evA.id, evB.id, 'Two devices with empty prevEvents must not generate colliding audit IDs');
  assert.equal(computeAuditDocId(evA.id), computeAuditDocId(evA.id), 'Audit doc ID must be deterministic');

  const deduped = dedupePendingAuditEvents([evA], [evA, evB], [evB]);
  assert.equal(deduped.length, 2, 'Duplicate device-only audit entries must collapse to 2 unique events');

  // Cannot clear stuck pending while unconfirmed audit entries exist
  const canClearWhilePending = canClearStuckPendingState({
    localBusinessJson: '{"ok":true}',
    lastSyncedJson: '{"ok":true}',
    serverConfirmedOnce: true,
    lastSnapshotFromCache: false,
    isFlushingInFlight: false,
    hasActiveDebounceTimer: false,
    isDebouncePending: false,
    pendingFollowupFlush: false,
    hasPendingAuditEvents: true,
  });
  assert.equal(canClearWhilePending, false, 'Must not clear pending status while audit entries are unconfirmed');

  // Partial confirmation keeps ONLY unconfirmed entry in outbox
  const afterPartial = removeConfirmedAuditEvents(deduped, [evA.id]);
  assert.deepEqual(
    afterPartial.map((e) => e.id),
    [evB.id]
  );

  // Full confirmation empties outbox
  const afterFull = removeConfirmedAuditEvents(afterPartial, [evB.id]);
  assert.equal(afterFull.length, 0);
}

// TEST 5: mergeRemoteWithOfflineLocal + backup merge keep old & new history without duplicates or rewriting blackbox
{
  const base = makeBaseState();
  const baseHashes = serializeStateSectionHashes(base).sectionHashes;
  const legacyEvent: BlackBoxEvent = base.blackBox[0];
  const localOnlyEvent: BlackBoxEvent = {
    id: 'BB-K7Q-M1-01',
    timestamp: '2026-01-02T12:00:00.000Z',
    user: 'Owner',
    role: 'Owner',
    action: 'UPDATE_CUSTOMER',
    module: 'Customers',
    recordId: 'CUS-0001',
    summary: 'Edited offline',
    integrityHash: 'CCC333DDD444',
  };
  const newCloudEvent: BlackBoxEvent = {
    id: 'BB-M9P-M2-01',
    timestamp: '2026-01-03T12:00:00.000Z',
    user: 'Manager',
    role: 'Manager',
    action: 'CREATE_ORDER',
    module: 'Orders',
    recordId: 'ORD-M9P-0001',
    summary: 'Created order on device B',
    integrityHash: 'EEE555FFF666',
  };

  const remoteState: ErpState = {
    ...base,
    syncRevision: 11,
    blackBox: [newCloudEvent, legacyEvent],
  };
  const localState: ErpState = {
    ...base,
    syncRevision: 10,
    blackBox: [localOnlyEvent, legacyEvent],
  };

  const merged = mergeRemoteWithOfflineLocal({
    remoteState,
    remoteSectionHashes: serializeStateSectionHashes(remoteState).sectionHashes,
    localState,
    baselineSectionHashes: baseHashes,
    pendingOps: [],
  });

  // No duplicate legacyEvent, and both cloud + local-only entries preserved
  const backupCombined = mergeAuditEventLists(merged.mergedState.blackBox, [legacyEvent, newCloudEvent]);
  assert.deepEqual(
    backupCombined.map((e) => e.id),
    ['BB-M9P-M2-01', 'BB-K7Q-M1-01', 'BB-1001'],
    'Combined backup history must include new + local-only + legacy entries newest-first with zero duplicates'
  );
}

// TEST 6: applyRemoteSnapshot merge-with-local schedules exactly ONE debounced upload (no loops)
{
  assert.equal(
    shouldScheduleMergeUpload({
      alreadyMatchesRemote: false,
      hasPendingAuditEvents: false,
      hasActiveDebounceTimer: false,
      isFlushingInFlight: false,
      isQuotaExhausted: false,
      isOnline: true,
      hasBackoffTimer: false,
    }),
    true,
    'Merge leaving unsaved local edits must schedule one debounced upload'
  );
  assert.equal(
    shouldScheduleMergeUpload({
      alreadyMatchesRemote: true,
      hasPendingAuditEvents: true,
      hasActiveDebounceTimer: false,
      isFlushingInFlight: false,
      isQuotaExhausted: false,
      isOnline: true,
      hasBackoffTimer: false,
    }),
    true,
    'Pending device-only audit entries after merge must schedule one debounced upload'
  );
  assert.equal(
    shouldScheduleMergeUpload({
      alreadyMatchesRemote: false,
      hasActiveDebounceTimer: true,
      isFlushingInFlight: false,
      isQuotaExhausted: false,
      isOnline: true,
      hasBackoffTimer: false,
    }),
    false,
    'Must NOT schedule duplicate timers when a debounced upload is already pending'
  );
  assert.equal(
    shouldScheduleMergeUpload({
      alreadyMatchesRemote: false,
      hasActiveDebounceTimer: false,
      isFlushingInFlight: true,
      isQuotaExhausted: false,
      isOnline: true,
      hasBackoffTimer: false,
    }),
    false,
    'Must NOT schedule while a write is already in flight'
  );
  assert.equal(
    shouldScheduleMergeUpload({
      alreadyMatchesRemote: true,
      hasPendingAuditEvents: false,
      hasActiveDebounceTimer: false,
      isFlushingInFlight: false,
      isQuotaExhausted: false,
      isOnline: true,
      hasBackoffTimer: false,
    }),
    false,
    'Must NOT upload when merged state already matches server and no audit entries are pending'
  );
}

console.log('ALL 6 rinse_audit & no-loop merge upload tests PASSED');
