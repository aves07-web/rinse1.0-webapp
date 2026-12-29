import assert from 'node:assert/strict';
import { INITIAL_ERP_STATE } from '../data/seedData';
import type { ErpState } from '../types/erp';
import {
  assembleErpStateFromDocs,
  detectEmptiedSections,
  evaluateCloudWriteSafety,
  evaluateSectionCompleteness,
  extractSectionFieldCountsFromDocs,
  extractSectionFieldCountsFromState,
  NON_AUDIT_SECTIONS,
  serializeErpStateToSections,
} from './firestoreSync';
import {
  createDailyBackupNow,
  formatLocalDateKey,
  getDailyBackupByDate,
  listDailyBackups,
  MAX_DAILY_BACKUPS,
  resetInMemoryDailyBackupsForTests,
  runDailyAutoBackupIfDue,
  selectBackupKeysToPrune,
  shouldRunDailyBackup,
} from './dailyBackup';

function makeRealState(): ErpState {
  const base = structuredClone(INITIAL_ERP_STATE);
  base.syncRevision = 12;
  base.settings = {
    ...base.settings,
    companyName: 'Fresh Device Test Laundry',
    autoBackupEnabled: true,
  };
  base.customers = [
    {
      id: 'CUS-1',
      name: 'Alice',
      phone: '01700000001',
      email: '',
      address: 'Dhaka',
      balance: 0,
      advanceBalance: 100,
      totalSpent: 500,
      totalOrders: 2,
      createdAt: '2026-12-01T00:00:00.000Z',
    },
    {
      id: 'CUS-2',
      name: 'Bob',
      phone: '01700000002',
      email: '',
      address: 'Chittagong',
      balance: 50,
      advanceBalance: 0,
      totalSpent: 200,
      totalOrders: 1,
      createdAt: '2026-12-02T00:00:00.000Z',
    },
  ] as unknown as ErpState['customers'];
  base.orders = [
    {
      id: 'ORD-1',
      customerId: 'CUS-1',
      customerName: 'Alice',
      status: 'Received',
      subtotal: 250,
      discount: 0,
      total: 250,
      paid: 250,
      due: 0,
      items: [],
      createdAt: '2026-12-05T00:00:00.000Z',
    },
    {
      id: 'ORD-2',
      customerId: 'CUS-2',
      customerName: 'Bob',
      status: 'Received',
      subtotal: 300,
      discount: 0,
      total: 300,
      paid: 100,
      due: 200,
      items: [],
      createdAt: '2026-12-06T00:00:00.000Z',
    },
  ] as unknown as ErpState['orders'];
  base.invoices = [
    {
      id: 'INV-1',
      orderId: 'ORD-1',
      customerId: 'CUS-1',
      customerName: 'Alice',
      total: 250,
      paid: 250,
      due: 0,
      status: 'Paid',
      logoSnapshotDataUrl: 'data:image/png;base64,AAAABBBBCCCC',
      createdAt: '2026-12-05T00:00:00.000Z',
    },
  ] as unknown as ErpState['invoices'];
  base.journalEntries = [
    {
      id: 'JRN-1',
      date: '2026-12-05',
      description: 'Order sale',
      lines: [
        { accountCode: '1000', accountName: 'Cash', debit: 250, credit: 0 },
        { accountCode: '4000', accountName: 'Revenue', debit: 0, credit: 250 },
      ],
      createdAt: '2026-12-05T00:00:00.000Z',
    },
  ] as unknown as ErpState['journalEntries'];
  base.tasks = [
    {
      id: 'TSK-1',
      title: 'Check detergent stock',
      status: 'Todo',
      priority: 'Normal',
      dueDate: '2026-12-20',
      createdAt: '2026-12-10T00:00:00.000Z',
    },
  ] as unknown as ErpState['tasks'];
  return base;
}

function toRawFirestoreDocs(state: ErpState, syncRevision = 12): Array<{ id: string; data: Record<string, unknown> }> {
  return serializeErpStateToSections(state).map((doc) => ({
    id: doc.docId,
    data: {
      section: doc.section,
      chunkIndex: doc.chunkIndex,
      totalChunks: doc.totalChunks,
      syncRevision,
      originClientId: 'device_a',
      payload: doc.payload,
    },
  }));
}

async function runTests(): Promise<void> {
  const realState = makeRealState();
  const fullDocs = toRawFirestoreDocs(realState, 12);

  // 1. Fresh device with cleared storage: all writes MUST be blocked until all sections load from server
  {
    const freshCheck = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: false,
      serverConfirmedEmptyDatabase: false,
      nextState: INITIAL_ERP_STATE,
      isAdmin: true,
      adminConfirmedEmptySections: true,
    });
    assert.equal(freshCheck.allowed, false);
    if (!freshCheck.allowed) {
      assert.equal(freshCheck.reason, 'partial-load-blocked');
    }

    // Even if a user types a new order on a fresh device before server finishes loading, sync stays blocked
    const freshWithEdit = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: false,
      serverConfirmedEmptyDatabase: false,
      nextState: realState,
      isAdmin: false,
    });
    assert.equal(freshWithEdit.allowed, false);
    if (!freshWithEdit.allowed) {
      assert.equal(freshWithEdit.reason, 'partial-load-blocked');
    }

    // Even on a server-confirmed empty database, uploading an untouched empty/default shell is refused
    const emptyShellOnEmptyDb = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: false,
      serverConfirmedEmptyDatabase: true,
      allowFirstMigrationOrRestoreOnEmptyDb: true,
      nextState: INITIAL_ERP_STATE,
      isAdmin: true,
    });
    assert.equal(emptyShellOnEmptyDb.allowed, false);
    if (!emptyShellOnEmptyDb.allowed) {
      assert.equal(emptyShellOnEmptyDb.reason, 'empty-state-blocked');
    }

    // Restoring real business data onto a server-confirmed empty DB IS allowed
    const restoreRealOnEmptyDb = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: false,
      serverConfirmedEmptyDatabase: true,
      allowFirstMigrationOrRestoreOnEmptyDb: true,
      nextState: realState,
      isAdmin: true,
    });
    assert.equal(restoreRealOnEmptyDb.allowed, true);
  }

  // 2. Section completeness checks (missing sections, missing chunk 0, truncated multi-chunk section)
  {
    const fullReport = evaluateSectionCompleteness(fullDocs);
    assert.equal(fullReport.isComplete, true);
    assert.equal(fullReport.loadedSections.length, NON_AUDIT_SECTIONS.length);
    assert.equal(fullReport.missingSections.length, 0);
    assert.equal(fullReport.incompleteSections.length, 0);

    // Assembled full snapshot carries isComplete = true and exact field counts
    const fullAssembled = await assembleErpStateFromDocs(fullDocs);
    assert.ok(fullAssembled);
    assert.equal(fullAssembled.isComplete, true);
    assert.equal(fullAssembled.sectionFieldCounts?.['orders:orders'], 2);
    assert.equal(fullAssembled.sectionFieldCounts?.['customers:customers'], 2);
    assert.equal(fullAssembled.sectionFieldCounts?.['invoices:invoices'], 1);

    // Legacy blackbox doc should NOT affect completeness
    const withLegacy = [
      ...fullDocs,
      {
        id: 'blackbox',
        data: { section: 'blackbox', chunkIndex: 0, totalChunks: 5, syncRevision: 1, payload: { events: [] } },
      },
    ];
    assert.equal(evaluateSectionCompleteness(withLegacy).isComplete, true);

    // Fresh device receives only a subset of sections (missing customers, invoices, accounting)
    const missingSome = fullDocs.filter(
      (d) => !['customers', 'invoices', 'accounting'].includes(String(d.data.section))
    );
    const missingReport = evaluateSectionCompleteness(missingSome);
    assert.equal(missingReport.isComplete, false);
    assert.deepEqual(
      missingReport.missingSections.sort(),
      ['accounting', 'customers', 'invoices']
    );
    const partialAssembled = await assembleErpStateFromDocs(missingSome);
    assert.ok(partialAssembled);
    assert.equal(partialAssembled.isComplete, false);

    // Multi-chunk orders section truncated (chunk 0 says totalChunks: 3, only 0 and 1 arrived)
    const truncated = fullDocs.map((d) =>
      d.id === 'orders'
        ? { ...d, data: { ...d.data, totalChunks: 3 } }
        : d
    );
    truncated.push({
      id: 'orders__1',
      data: {
        section: 'orders',
        chunkIndex: 1,
        totalChunks: 3,
        syncRevision: 12,
        originClientId: 'device_a',
        payload: { items: [] },
      },
    });
    const truncReport = evaluateSectionCompleteness(truncated);
    assert.equal(truncReport.isComplete, false);
    assert.equal(truncReport.incompleteSections.length, 1);
    assert.equal(truncReport.incompleteSections[0].section, 'orders');
    assert.equal(truncReport.incompleteSections[0].expectedChunks, 3);
    assert.equal(truncReport.incompleteSections[0].loadedChunks, 2);
    assert.equal(truncReport.incompleteSections[0].missingChunkZero, false);

    // Missing chunk 0 (only chunk 1 arrived)
    const missingChunk0 = fullDocs.filter((d) => d.id !== 'orders');
    missingChunk0.push({
      id: 'orders__1',
      data: {
        section: 'orders',
        chunkIndex: 1,
        totalChunks: 2,
        syncRevision: 12,
        originClientId: 'device_a',
        payload: { items: [{ id: 'ORD-X' }] },
      },
    });
    const c0Report = evaluateSectionCompleteness(missingChunk0);
    assert.equal(c0Report.isComplete, false);
    assert.equal(c0Report.incompleteSections[0].section, 'orders');
    assert.equal(c0Report.incompleteSections[0].missingChunkZero, true);
  }

  // 3. Refuse replacing non-empty section with empty one unless verified admin confirms
  {
    const prevCounts = extractSectionFieldCountsFromDocs(fullDocs);
    const stateCounts = extractSectionFieldCountsFromState(realState);
    assert.equal(prevCounts['orders:orders'], stateCounts['orders:orders']);
    assert.equal(prevCounts['customers:customers'], 2);

    // Deleting 1 of 2 orders is allowed (not replacing non-empty with empty)
    const oneOrderRemoved: ErpState = {
      ...realState,
      orders: [realState.orders[0]],
    };
    assert.equal(
      detectEmptiedSections({ nextState: oneOrderRemoved, previousCounts: prevCounts }).length,
      0
    );
    assert.equal(
      evaluateCloudWriteSafety({
        allSectionsLoadedFromServer: true,
        nextState: oneOrderRemoved,
        previousCounts: prevCounts,
        isAdmin: false,
      }).allowed,
      true
    );

    // Wiping orders + customers to empty arrays is blocked
    const wipedOrdersAndCustomers: ErpState = {
      ...realState,
      orders: [],
      customers: [],
    };
    const warnings = detectEmptiedSections({
      nextState: wipedOrdersAndCustomers,
      previousCounts: prevCounts,
    });
    assert.deepEqual(
      warnings.map((w) => w.key).sort(),
      ['customers:customers', 'orders:orders']
    );

    // Non-admin is strictly blocked even if adminConfirmedEmptySections = true
    const staffBlocked = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: true,
      nextState: wipedOrdersAndCustomers,
      previousCounts: prevCounts,
      isAdmin: false,
      adminConfirmedEmptySections: true,
      confirmedEmptyKeys: new Set(['orders:orders', 'customers:customers']),
    });
    assert.equal(staffBlocked.allowed, false);
    if (!staffBlocked.allowed) {
      assert.equal(staffBlocked.reason, 'would-empty-section');
      assert.equal(staffBlocked.emptiedSections?.length, 2);
    }

    // Admin WITHOUT confirmation is blocked
    const adminUnconfirmed = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: true,
      nextState: wipedOrdersAndCustomers,
      previousCounts: prevCounts,
      isAdmin: true,
      adminConfirmedEmptySections: false,
    });
    assert.equal(adminUnconfirmed.allowed, false);
    if (!adminUnconfirmed.allowed) {
      assert.equal(adminUnconfirmed.reason, 'would-empty-section');
    }

    // Admin confirming ONLY orders is still blocked on customers
    const adminPartialConfirm = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: true,
      nextState: wipedOrdersAndCustomers,
      previousCounts: prevCounts,
      isAdmin: true,
      adminConfirmedEmptySections: true,
      confirmedEmptyKeys: new Set(['orders:orders']),
    });
    assert.equal(adminPartialConfirm.allowed, false);
    if (!adminPartialConfirm.allowed) {
      assert.deepEqual(
        adminPartialConfirm.emptiedSections?.map((w) => w.key),
        ['customers:customers']
      );
    }

    // Admin explicitly confirming BOTH emptied sections IS allowed
    const adminConfirmed = evaluateCloudWriteSafety({
      allSectionsLoadedFromServer: true,
      nextState: wipedOrdersAndCustomers,
      previousCounts: prevCounts,
      isAdmin: true,
      adminConfirmedEmptySections: true,
      confirmedEmptyKeys: new Set(['orders:orders', 'customers:customers']),
    });
    assert.equal(adminConfirmed.allowed, true);
  }

  // 4. Daily automatic backup on fresh device / cleared storage
  {
    resetInMemoryDailyBackupsForTests();

    // Fresh device before all sections load MUST NOT create a backup
    const beforeLoad = await runDailyAutoBackupIfDue({
      state: realState,
      allSectionsLoadedFromServer: false,
      now: new Date(2026, 11, 28, 10, 0, 0),
    });
    assert.equal(beforeLoad.created, false);
    assert.equal((await listDailyBackups()).length, 0);

    // Empty default state MUST NOT create a backup
    const emptyStateRes = await runDailyAutoBackupIfDue({
      state: INITIAL_ERP_STATE,
      allSectionsLoadedFromServer: true,
      now: new Date(2026, 11, 28, 10, 5, 0),
    });
    assert.equal(emptyStateRes.created, false);

    // autoBackupEnabled = false skips automatic backup
    const disabledState: ErpState = {
      ...realState,
      settings: { ...realState.settings, autoBackupEnabled: false },
    };
    assert.equal(
      shouldRunDailyBackup({
        autoBackupEnabled: false,
        allSectionsLoadedFromServer: true,
        state: disabledState,
        existingDateKeys: [],
        todayKey: '2026-12-28',
      }),
      false
    );

    // Once all sections load with real data, today's automatic backup IS created
    const day1 = new Date(2026, 11, 28, 10, 15, 0);
    const createdDay1 = await runDailyAutoBackupIfDue({
      state: realState,
      allSectionsLoadedFromServer: true,
      now: day1,
    });
    assert.equal(createdDay1.created, true);
    assert.equal(createdDay1.backup?.dateKey, formatLocalDateKey(day1));
    assert.equal(createdDay1.backup?.source, 'auto');
    assert.equal(createdDay1.backup?.recordCounts.orders, 2);
    assert.equal(createdDay1.backup?.recordCounts.customers, 2);
    assert.equal(createdDay1.backup?.recordCounts.invoices, 1);

    // Stored backup strips inline logoSnapshotDataUrl from invoices
    const restored = await getDailyBackupByDate(formatLocalDateKey(day1));
    assert.ok(restored);
    assert.equal('logoSnapshotDataUrl' in (restored.state.invoices[0] as unknown as Record<string, unknown>), false);
    assert.equal(restored.state.orders.length, 2);
    assert.equal(
      restored.state.orders.reduce((sum, o) => sum + Number((o as unknown as { total: number }).total || 0), 0),
      550
    );

    // Running again on the same day does NOT create a duplicate
    const sameDayAgain = await runDailyAutoBackupIfDue({
      state: realState,
      allSectionsLoadedFromServer: true,
      now: new Date(2026, 11, 28, 18, 0, 0),
    });
    assert.equal(sameDayAgain.created, false);

    // Running on the next day creates a new snapshot
    const day2 = new Date(2026, 11, 29, 9, 0, 0);
    const createdDay2 = await runDailyAutoBackupIfDue({
      state: realState,
      allSectionsLoadedFromServer: true,
      now: day2,
    });
    assert.equal(createdDay2.created, true);
    assert.equal(createdDay2.backup?.dateKey, formatLocalDateKey(day2));
    assert.equal((await listDailyBackups()).length, 2);

    // Retention prunes oldest entries beyond MAX_DAILY_BACKUPS (14 days)
    resetInMemoryDailyBackupsForTests();
    const keys = Array.from({ length: MAX_DAILY_BACKUPS + 3 }, (_, i) => {
      const d = new Date(2026, 11, 1 + i, 12, 0, 0);
      return formatLocalDateKey(d);
    });
    const toPrune = selectBackupKeysToPrune(keys, MAX_DAILY_BACKUPS);
    assert.equal(toPrune.length, 3);
    assert.deepEqual(toPrune.sort(), keys.slice(0, 3).sort());

    for (let i = 0; i < MAX_DAILY_BACKUPS + 2; i += 1) {
      await createDailyBackupNow({
        state: realState,
        source: 'auto',
        now: new Date(2026, 11, 1 + i, 12, 0, 0),
      });
    }
    const kept = await listDailyBackups();
    assert.equal(kept.length, MAX_DAILY_BACKUPS);
    assert.equal(kept[0].dateKey, formatLocalDateKey(new Date(2026, 11, 1 + MAX_DAILY_BACKUPS + 1, 12, 0, 0)));
  }

  console.log('syncSafetyGuards.test.ts: ALL PASSED');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
