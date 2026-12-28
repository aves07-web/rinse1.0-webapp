import assert from 'node:assert/strict';
import { INITIAL_ERP_STATE } from '../data/seedData';
import type {
  Account,
  CorporateMovement,
  Customer,
  Employee,
  ErpState,
  Invoice,
  JournalEntry,
  Order,
} from '../types/erp';
import {
  allocateCustomerDueCollection,
  auditAccountingMismatches,
  buildJournalEntry,
  buildOrderCancellationPlan,
  buildPayrollPosting,
  computeOrderLedgerPosition,
  computePeriodProfitAndLoss,
  findLinkedOrderOrInvoiceForJournal,
  isBilledCorporateMovement,
  isCancelledOrder,
  isVoidedInvoice,
  recalculateAccountBalancesFromJournals,
} from '../utils/accounting';

function makeBaseAccounts(): Account[] {
  return [
    { code: '1010', name: 'Cash Drawer', type: 'Asset', channel: 'Cash', balance: 5000, active: true },
    { code: '1020', name: 'Bank Checking', type: 'Asset', channel: 'Bank', balance: 5000, active: true },
    { code: '1100', name: 'Retail Accounts Receivable', type: 'Asset', balance: 0, active: true },
    { code: '1110', name: 'Corporate Accounts Receivable', type: 'Asset', balance: 0, active: true },
    { code: '1400', name: 'Staff Advances Receivable', type: 'Asset', balance: 0, active: true },
    { code: '2100', name: 'Customer Advances', type: 'Liability', balance: 0, active: true },
    { code: '3010', name: 'Owner Capital', type: 'Equity', balance: 10000, active: true },
    { code: '4010', name: 'Retail Laundry Revenue', type: 'Revenue', balance: 0, active: true },
    { code: '5020', name: 'Salaries & Wages', type: 'Expense', balance: 0, active: true },
    { code: '5090', name: 'Rent & Utilities', type: 'Expense', balance: 0, active: true },
  ];
}

function makeOrder(params: {
  id: string;
  invoiceId: string;
  customerId?: string;
  customerName?: string;
  totalAmount: number;
  paidAmount: number;
  advanceAppliedAmount?: number;
  createdAt?: string;
}): Order {
  return {
    id: params.id,
    customerId: params.customerId || 'CUST-1',
    customerName: params.customerName || 'Alice',
    createdAt: params.createdAt || '2026-05-01T10:00:00.000Z',
    expectedDeliveryAt: '2026-05-03T10:00:00.000Z',
    deliveryOptionId: 'del-reg',
    deliveryOptionName: 'Regular',
    stage: 'Received',
    physicallyReceived: true,
    lines: [
      {
        id: `ln-${params.id}`,
        productId: 'p1',
        productName: 'Shirt',
        serviceId: 's1',
        serviceName: 'Wash',
        quantityOrdered: 10,
        quantityReceived: 10,
        quantityDelivered: 0,
        quantityRewash: 0,
        unitPrice: params.totalAmount / 10,
        discount: 0,
      },
    ],
    orderDiscount: 0,
    additionalCharge: 0,
    additionalChargeLabel: '',
    addAdditionalToOrder: false,
    totalAmount: params.totalAmount,
    paidAmount: params.paidAmount,
    advanceAppliedAmount: params.advanceAppliedAmount,
    invoiceId: params.invoiceId,
    notes: '',
    exceptions: [],
    stageHistory: [{ stage: 'Received', timestamp: '2026-05-01T10:00:00.000Z', user: 'Owner' }],
  };
}

function makeInvoice(params: {
  id: string;
  orderId?: string;
  customerId?: string;
  customerName?: string;
  grandTotal: number;
  paidAmount: number;
  isCorporate?: boolean;
  issuedAt?: string;
}): Invoice {
  const dueAmount = Math.max(0, Number((params.grandTotal - params.paidAmount).toFixed(2)));
  return {
    id: params.id,
    orderId: params.orderId,
    customerId: params.customerId || 'CUST-1',
    customerName: params.customerName || 'Alice',
    customerPhone: '01700000001',
    customerAddress: 'Dhaka',
    isCorporate: Boolean(params.isCorporate),
    corporateId: params.isCorporate ? params.customerId || 'CORP-1' : undefined,
    issuedAt: params.issuedAt || '2026-05-01T10:00:00.000Z',
    dueDate: '2026-05-15T10:00:00.000Z',
    lines: [
      {
        productName: 'Shirt',
        serviceName: 'Wash',
        quantity: 10,
        unitPrice: params.grandTotal / 10,
        discount: 0,
        total: params.grandTotal,
      },
    ],
    subtotal: params.grandTotal,
    discountTotal: 0,
    extraCharges: 0,
    grandTotal: params.grandTotal,
    paidAmount: params.paidAmount,
    dueAmount,
    paymentTerms: 'Due on receipt',
    paymentMode: dueAmount === 0 ? 'Paid' : params.paidAmount > 0 ? 'Partial' : 'Credit',
    termsAndConditions: '',
    reprintCount: 0,
    status: 'Active',
  };
}

function assertJournalBalanced(je: JournalEntry | undefined, label: string): void {
  assert.ok(je, `${label}: journal entry should exist`);
  const dr = Number(je.lines.reduce((s, l) => s + l.debit, 0).toFixed(2));
  const cr = Number(je.lines.reduce((s, l) => s + l.credit, 0).toFixed(2));
  assert.equal(dr, cr, `${label}: debits (${dr}) must equal credits (${cr})`);
}

function sumLine(je: JournalEntry, code: string, side: 'debit' | 'credit'): number {
  return Number(
    je.lines
      .filter((l) => l.accountCode === code)
      .reduce((s, l) => s + l[side], 0)
      .toFixed(2)
  );
}

// 1. Cancel unpaid order
{
  const accounts = makeBaseAccounts();
  const customer: Customer = {
    id: 'CUST-1',
    name: 'Alice',
    phone: '01700000001',
    address: 'Dhaka',
    categoryId: 'cat-std',
    registeredAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    outstandingBalance: 1000,
    advanceBalance: 0,
    active: true,
  };
  const order = makeOrder({ id: 'ORD-101', invoiceId: 'INV-101', totalAmount: 1000, paidAmount: 0 });
  const invoice = makeInvoice({ id: 'INV-101', orderId: 'ORD-101', grandTotal: 1000, paidAmount: 0 });

  const plan = buildOrderCancellationPlan({
    order,
    invoice,
    customer,
    accounts,
    journalId: 'JE-REV-101',
    cancelDateIso: '2026-05-05T12:00:00.000Z',
    reason: 'Customer changed mind',
    refundMode: 'refund',
    userName: 'Owner',
  });

  assert.equal(plan.ok, true);
  assert.equal(plan.updatedOrder?.stage, 'Cancelled');
  assert.equal(isCancelledOrder(plan.updatedOrder), true);
  assert.equal(plan.updatedInvoice?.status, 'Voided');
  assert.equal(isVoidedInvoice(plan.updatedInvoice), true);
  assert.equal(plan.updatedInvoice?.dueAmount, 0);
  assert.equal(plan.updatedCustomer?.outstandingBalance, 0);
  assert.equal(plan.updatedCustomer?.advanceBalance, 0);
  assertJournalBalanced(plan.reversingJournal, 'unpaid cancel');
  assert.equal(plan.reversingJournal?.date, '2026-05-05T12:00:00.000Z');
  assert.equal(sumLine(plan.reversingJournal!, '4010', 'debit'), 1000);
  assert.equal(sumLine(plan.reversingJournal!, '1100', 'credit'), 1000);
}

// 2. Cancel part-paid order — refund vs keep as advance
{
  const accounts = makeBaseAccounts();
  const baseCustomer: Customer = {
    id: 'CUST-1',
    name: 'Alice',
    phone: '01700000001',
    address: 'Dhaka',
    categoryId: 'cat-std',
    registeredAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    outstandingBalance: 600,
    advanceBalance: 0,
    active: true,
  };
  const order = makeOrder({ id: 'ORD-102', invoiceId: 'INV-102', totalAmount: 1000, paidAmount: 400 });
  const invoice = makeInvoice({ id: 'INV-102', orderId: 'ORD-102', grandTotal: 1000, paidAmount: 400 });

  const refundPlan = buildOrderCancellationPlan({
    order,
    invoice,
    customer: baseCustomer,
    accounts,
    journalId: 'JE-REV-102R',
    cancelDateIso: '2026-05-06T00:00:00.000Z',
    reason: 'Item damaged',
    refundMode: 'refund',
    refundAccountCode: '1010',
    userName: 'Owner',
  });
  assert.equal(refundPlan.ok, true);
  assert.equal(refundPlan.refundAmount, 400);
  assert.equal(refundPlan.updatedCustomer?.outstandingBalance, 0);
  assert.equal(refundPlan.updatedCustomer?.advanceBalance, 0);
  assertJournalBalanced(refundPlan.reversingJournal, 'part-paid refund');
  assert.equal(sumLine(refundPlan.reversingJournal!, '4010', 'debit'), 1000);
  assert.equal(sumLine(refundPlan.reversingJournal!, '1100', 'credit'), 600);
  assert.equal(sumLine(refundPlan.reversingJournal!, '1010', 'credit'), 400);

  const advPlan = buildOrderCancellationPlan({
    order,
    invoice,
    customer: baseCustomer,
    accounts,
    journalId: 'JE-REV-102A',
    cancelDateIso: '2026-05-06T00:00:00.000Z',
    reason: 'Keep credit',
    refundMode: 'advance',
    userName: 'Owner',
  });
  assert.equal(advPlan.ok, true);
  assert.equal(advPlan.updatedCustomer?.outstandingBalance, 0);
  assert.equal(advPlan.updatedCustomer?.advanceBalance, 400);
  assertJournalBalanced(advPlan.reversingJournal, 'part-paid keep as advance');
  assert.equal(sumLine(advPlan.reversingJournal!, '4010', 'debit'), 1000);
  assert.equal(sumLine(advPlan.reversingJournal!, '1100', 'credit'), 600);
  assert.equal(sumLine(advPlan.reversingJournal!, '2100', 'credit'), 400);
}

// 3. Cancel paid order — refund vs advance, AND order with applied customer advance
{
  const accounts = makeBaseAccounts();
  const baseCustomer: Customer = {
    id: 'CUST-1',
    name: 'Alice',
    phone: '01700000001',
    address: 'Dhaka',
    categoryId: 'cat-std',
    registeredAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    outstandingBalance: 0,
    advanceBalance: 100,
    active: true,
  };
  const orderPaid = makeOrder({ id: 'ORD-103', invoiceId: 'INV-103', totalAmount: 800, paidAmount: 800 });
  const invPaid = makeInvoice({ id: 'INV-103', orderId: 'ORD-103', grandTotal: 800, paidAmount: 800 });

  const paidRefund = buildOrderCancellationPlan({
    order: orderPaid,
    invoice: invPaid,
    customer: baseCustomer,
    accounts,
    journalId: 'JE-REV-103R',
    cancelDateIso: '2026-05-07T00:00:00.000Z',
    reason: 'Full refund',
    refundMode: 'refund',
    refundAccountCode: '1020',
    userName: 'Owner',
  });
  assert.equal(paidRefund.ok, true);
  assert.equal(paidRefund.updatedCustomer?.advanceBalance, 100);
  assertJournalBalanced(paidRefund.reversingJournal, 'paid refund');
  assert.equal(sumLine(paidRefund.reversingJournal!, '4010', 'debit'), 800);
  assert.equal(sumLine(paidRefund.reversingJournal!, '1020', 'credit'), 800);

  const paidAdvance = buildOrderCancellationPlan({
    order: orderPaid,
    invoice: invPaid,
    customer: baseCustomer,
    accounts,
    journalId: 'JE-REV-103A',
    cancelDateIso: '2026-05-07T00:00:00.000Z',
    reason: 'Store credit',
    refundMode: 'advance',
    userName: 'Owner',
  });
  assert.equal(paidAdvance.ok, true);
  assert.equal(paidAdvance.updatedCustomer?.advanceBalance, 900);
  assertJournalBalanced(paidAdvance.reversingJournal, 'paid keep as advance');
  assert.equal(sumLine(paidAdvance.reversingJournal!, '2100', 'credit'), 800);

  // Order funded with 300 advance + 200 cash + 500 due = 1000
  const advOrder = makeOrder({
    id: 'ORD-104',
    invoiceId: 'INV-104',
    totalAmount: 1000,
    paidAmount: 500,
    advanceAppliedAmount: 300,
  });
  const advInv = makeInvoice({ id: 'INV-104', orderId: 'ORD-104', grandTotal: 1000, paidAmount: 500 });
  const advCancel = buildOrderCancellationPlan({
    order: advOrder,
    invoice: advInv,
    customer: { ...baseCustomer, outstandingBalance: 500, advanceBalance: 0 },
    accounts,
    journalId: 'JE-REV-104',
    cancelDateIso: '2026-05-08T00:00:00.000Z',
    reason: 'Cancel mixed advance',
    refundMode: 'refund',
    refundAccountCode: '1010',
    userName: 'Owner',
  });
  assert.equal(advCancel.ok, true);
  assert.equal(advCancel.advanceReturned, 300);
  assert.equal(advCancel.cashPaid, 200);
  assert.equal(advCancel.updatedCustomer?.advanceBalance, 300);
  assert.equal(advCancel.updatedCustomer?.outstandingBalance, 0);
  assertJournalBalanced(advCancel.reversingJournal, 'mixed advance cancel');
  assert.equal(sumLine(advCancel.reversingJournal!, '4010', 'debit'), 1000);
  assert.equal(sumLine(advCancel.reversingJournal!, '1100', 'credit'), 500);
  assert.equal(sumLine(advCancel.reversingJournal!, '2100', 'credit'), 300);
  assert.equal(sumLine(advCancel.reversingJournal!, '1010', 'credit'), 200);
}

// 4. Block direct Reverse/Edit/Delete on order- and invoice-linked journals
{
  const ord = makeOrder({ id: 'ORD-201', invoiceId: 'INV-201', totalAmount: 500, paidAmount: 0 });
  const inv = makeInvoice({ id: 'INV-201', orderId: 'ORD-201', grandTotal: 500, paidAmount: 0 });
  const corpInv = makeInvoice({
    id: 'CINV-201',
    customerId: 'CORP-1',
    isCorporate: true,
    grandTotal: 1200,
    paidAmount: 0,
  });
  const jeOrder = buildJournalEntry({
    id: 'JE-1',
    date: '2026-05-01T10:00:00.000Z',
    reference: 'ORD-201',
    description: 'Order ORD-201',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1100', accountName: 'Retail AR', debit: 500, credit: 0 },
      { accountCode: '4010', accountName: 'Revenue', debit: 0, credit: 500 },
    ],
  });
  const jeRev = buildJournalEntry({
    id: 'JE-2',
    date: '2026-05-02T10:00:00.000Z',
    reference: 'REV-ORD-201',
    description: 'Cancel ORD-201',
    category: 'Reversal',
    createdBy: 'Owner',
    reversesEntryId: 'JE-1',
    lines: [
      { accountCode: '4010', accountName: 'Revenue', debit: 500, credit: 0 },
      { accountCode: '1100', accountName: 'Retail AR', debit: 0, credit: 500 },
    ],
  });
  const jeCorp = buildJournalEntry({
    id: 'JE-3',
    date: '2026-05-02T10:00:00.000Z',
    reference: 'CINV-201',
    description: 'Corporate invoice CINV-201',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1110', accountName: 'Corp AR', debit: 1200, credit: 0 },
      { accountCode: '4010', accountName: 'Revenue', debit: 0, credit: 1200 },
    ],
  });
  const jeManual = buildJournalEntry({
    id: 'JE-4',
    date: '2026-05-02T10:00:00.000Z',
    reference: 'EXP-1',
    description: 'Shop rent',
    category: 'Expense',
    createdBy: 'Owner',
    lines: [
      { accountCode: '5090', accountName: 'Rent & Utilities', debit: 200, credit: 0 },
      { accountCode: '1010', accountName: 'Cash', debit: 0, credit: 200 },
    ],
  });

  const allJes = [jeOrder, jeRev, jeCorp, jeManual];
  assert.equal(findLinkedOrderOrInvoiceForJournal(jeOrder, [ord], [inv, corpInv], allJes)?.id, 'ORD-201');
  assert.equal(findLinkedOrderOrInvoiceForJournal(jeRev, [ord], [inv, corpInv], allJes)?.id, 'ORD-201');
  assert.equal(findLinkedOrderOrInvoiceForJournal(jeCorp, [ord], [inv, corpInv], allJes)?.id, 'CINV-201');
  assert.equal(findLinkedOrderOrInvoiceForJournal(jeManual, [ord], [inv, corpInv], allJes), null);
}

// 5. Due collection applied to specific unpaid orders/invoices (skips cancelled orders)
{
  const ordA = makeOrder({
    id: 'ORD-A',
    invoiceId: 'INV-A',
    totalAmount: 500,
    paidAmount: 0,
    createdAt: '2026-05-01T10:00:00.000Z',
  });
  const invA = makeInvoice({ id: 'INV-A', orderId: 'ORD-A', grandTotal: 500, paidAmount: 0 });
  const ordCancelled: Order = {
    ...makeOrder({
      id: 'ORD-C',
      invoiceId: 'INV-C',
      totalAmount: 400,
      paidAmount: 0,
      createdAt: '2026-05-02T10:00:00.000Z',
    }),
    stage: 'Cancelled',
  };
  const invCancelled: Invoice = {
    ...makeInvoice({ id: 'INV-C', orderId: 'ORD-C', grandTotal: 400, paidAmount: 0 }),
    status: 'Voided',
    dueAmount: 0,
  };
  const ordB = makeOrder({
    id: 'ORD-B',
    invoiceId: 'INV-B',
    totalAmount: 600,
    paidAmount: 100,
    createdAt: '2026-05-03T10:00:00.000Z',
  });
  const invB = makeInvoice({ id: 'INV-B', orderId: 'ORD-B', grandTotal: 600, paidAmount: 100 });
  const standaloneInv = makeInvoice({
    id: 'INV-S',
    grandTotal: 300,
    paidAmount: 0,
    issuedAt: '2026-05-04T10:00:00.000Z',
  });

  // Explicit allocation targeting ORD-B (200) and INV-S (150)
  const explicit = allocateCustomerDueCollection({
    customerId: 'CUST-1',
    customerOutstandingBalance: 1300,
    amount: 350,
    orders: [ordA, ordCancelled, ordB],
    invoices: [invA, invCancelled, invB, standaloneInv],
    splits: [{ accountCode: '1010', accountName: 'Cash Drawer', amount: 350 }],
    allocations: [
      { orderId: 'ORD-B', amount: 200 },
      { invoiceId: 'INV-S', amount: 150 },
      { orderId: 'ORD-C', amount: 100 }, // must be skipped (cancelled)
    ],
  });
  assert.equal(explicit.appliedTotal, 350);
  assert.equal(explicit.orders.find((o) => o.id === 'ORD-A')?.paidAmount, 0);
  assert.equal(explicit.orders.find((o) => o.id === 'ORD-B')?.paidAmount, 300);
  assert.equal(explicit.invoices.find((i) => i.id === 'INV-B')?.dueAmount, 300);
  assert.equal(explicit.invoices.find((i) => i.id === 'INV-S')?.dueAmount, 150);
  assert.equal(explicit.orders.find((o) => o.id === 'ORD-C')?.paidAmount, 0);

  // FIFO fallback skips cancelled ORD-C
  const fifo = allocateCustomerDueCollection({
    customerId: 'CUST-1',
    customerOutstandingBalance: 1300,
    amount: 650,
    orders: [ordA, ordCancelled, ordB],
    invoices: [invA, invCancelled, invB, standaloneInv],
    splits: [{ accountCode: '1010', accountName: 'Cash Drawer', amount: 650 }],
  });
  assert.equal(fifo.appliedTotal, 650);
  assert.equal(fifo.orders.find((o) => o.id === 'ORD-A')?.paidAmount, 500);
  assert.equal(fifo.orders.find((o) => o.id === 'ORD-C')?.paidAmount, 0);
  assert.equal(fifo.orders.find((o) => o.id === 'ORD-B')?.paidAmount, 250);
}

// 6. Salary advance posted to 1400 (NOT expense 5020) and recovered on salary payment
{
  const accounts = makeBaseAccounts();
  const emp: Pick<Employee, 'id' | 'name' | 'advanceBalance'> = {
    id: 'EMP-1',
    name: 'Rahim',
    advanceBalance: 0,
  };
  const advPost = buildPayrollPosting({
    accounts,
    employee: emp,
    type: 'Advance',
    grossAmount: 2000,
    deductionAmount: 0,
    paymentAccountCode: '1010',
    journalId: 'JE-ADV-1',
    dateIso: '2026-05-05T00:00:00.000Z',
    reference: 'PAY-ADV-1',
    createdBy: 'Owner',
  });
  assert.equal(advPost.ok, true);
  assert.equal(advPost.expenseAmount, 0);
  assert.equal(advPost.advanceDelta, 2000);
  assertJournalBalanced(advPost.journalEntry, 'staff advance');
  assert.equal(sumLine(advPost.journalEntry!, '1400', 'debit'), 2000);
  assert.equal(sumLine(advPost.journalEntry!, '5020', 'debit'), 0);
  assert.equal(sumLine(advPost.journalEntry!, '1010', 'credit'), 2000);

  // Pay 5000 salary, deducting 2000 advance recovery
  const salPost = buildPayrollPosting({
    accounts,
    employee: { ...emp, advanceBalance: 2000 },
    type: 'Salary',
    grossAmount: 5000,
    deductionAmount: 2000,
    paymentAccountCode: '1010',
    journalId: 'JE-SAL-1',
    dateIso: '2026-05-30T00:00:00.000Z',
    reference: 'PAY-SAL-1',
    createdBy: 'Owner',
  });
  assert.equal(salPost.ok, true);
  assert.equal(salPost.expenseAmount, 5000);
  assert.equal(salPost.advanceRecovered, 2000);
  assert.equal(salPost.netPaid, 3000);
  assert.equal(salPost.advanceDelta, -2000);
  assertJournalBalanced(salPost.journalEntry, 'salary with advance recovery');
  assert.equal(sumLine(salPost.journalEntry!, '5020', 'debit'), 5000);
  assert.equal(sumLine(salPost.journalEntry!, '1400', 'credit'), 2000);
  assert.equal(sumLine(salPost.journalEntry!, '1010', 'credit'), 3000);
}

// 7. Blocked deleting billed corporate movements
{
  const unbilled: CorporateMovement = {
    id: 'CM-1',
    corporateId: 'CORP-1',
    date: '2026-05-01T00:00:00.000Z',
    event: 'Received',
    productId: 'p1',
    productName: 'Bedsheet',
    serviceId: 's1',
    serviceName: 'Wash',
    qtyDelta: 20,
    unitPriceSnapshot: 5,
    billedQty: 0,
    pendingAfter: 20,
    user: 'Owner',
    reason: '',
  };
  const billed: CorporateMovement = { ...unbilled, id: 'CM-2', billedQty: 10, invoiceId: 'CINV-1' };
  const invRefOnly: CorporateMovement = { ...unbilled, id: 'CM-3', billedQty: 0, invoiceId: 'CINV-2' };
  assert.equal(isBilledCorporateMovement(unbilled), false);
  assert.equal(isBilledCorporateMovement(billed), true);
  assert.equal(isBilledCorporateMovement(invRefOnly), true);
}

// 8. Customer advance use on new order + totals matching P&L across screens (excluding cancelled)
{
  const baseAccounts = makeBaseAccounts();
  const openingJe: JournalEntry = {
    ...buildJournalEntry({
      id: 'JE-OPEN',
      date: '2026-05-01T00:00:00.000Z',
      reference: 'OPEN',
      description: 'Opening capital',
      category: 'Opening Balance',
      createdBy: 'Owner',
      lines: [
        { accountCode: '1010', accountName: 'Cash Drawer', debit: 5000, credit: 0 },
        { accountCode: '1020', accountName: 'Bank Checking', debit: 5000, credit: 0 },
        { accountCode: '3010', accountName: 'Owner Capital', debit: 0, credit: 10000 },
      ],
    }),
    isOpening: true,
  };
  // Customer deposits 300 advance
  const advDepJe = buildJournalEntry({
    id: 'JE-DEP',
    date: '2026-05-02T00:00:00.000Z',
    reference: 'CUST-1',
    description: 'Advance deposit',
    category: 'Advance',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 300, credit: 0 },
      { accountCode: '2100', accountName: 'Customer Advances', debit: 0, credit: 300 },
    ],
  });
  // Order 1 (1000): uses 300 advance + 200 cash + 500 AR
  const ord1 = makeOrder({
    id: 'ORD-1',
    invoiceId: 'INV-1',
    totalAmount: 1000,
    paidAmount: 500,
    advanceAppliedAmount: 300,
  });
  const inv1 = makeInvoice({ id: 'INV-1', orderId: 'ORD-1', grandTotal: 1000, paidAmount: 500 });
  const sale1Je = buildJournalEntry({
    id: 'JE-S1',
    date: '2026-05-03T00:00:00.000Z',
    reference: 'ORD-1',
    description: 'Order ORD-1',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '2100', accountName: 'Customer Advances', debit: 300, credit: 0 },
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 200, credit: 0 },
      { accountCode: '1100', accountName: 'Retail AR', debit: 500, credit: 0 },
      { accountCode: '4010', accountName: 'Revenue', debit: 0, credit: 1000 },
    ],
  });
  // Order 2 (800): paid 300 cash, then cancelled & refunded
  const ord2 = makeOrder({ id: 'ORD-2', invoiceId: 'INV-2', totalAmount: 800, paidAmount: 300 });
  const inv2 = makeInvoice({ id: 'INV-2', orderId: 'ORD-2', grandTotal: 800, paidAmount: 300 });
  const sale2Je = buildJournalEntry({
    id: 'JE-S2',
    date: '2026-05-04T00:00:00.000Z',
    reference: 'ORD-2',
    description: 'Order ORD-2',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 300, credit: 0 },
      { accountCode: '1100', accountName: 'Retail AR', debit: 500, credit: 0 },
      { accountCode: '4010', accountName: 'Revenue', debit: 0, credit: 800 },
    ],
  });
  const cancel2 = buildOrderCancellationPlan({
    order: ord2,
    invoice: inv2,
    customer: {
      id: 'CUST-1',
      name: 'Alice',
      phone: '01700000001',
      address: 'Dhaka',
      categoryId: 'cat-std',
      registeredAt: '2026-01-01T00:00:00.000Z',
      notes: '',
      outstandingBalance: 1000,
      advanceBalance: 0,
      active: true,
    },
    accounts: baseAccounts,
    journalId: 'JE-REV-2',
    cancelDateIso: '2026-05-05T00:00:00.000Z',
    reason: 'Cancelled',
    refundMode: 'refund',
    refundAccountCode: '1010',
    userName: 'Owner',
  });
  const expJe = buildJournalEntry({
    id: 'JE-EXP',
    date: '2026-05-06T00:00:00.000Z',
    reference: 'EXP-1',
    description: 'Rent',
    category: 'Expense',
    createdBy: 'Owner',
    lines: [
      { accountCode: '5090', accountName: 'Rent & Utilities', debit: 250, credit: 0 },
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 0, credit: 250 },
    ],
  });

  const journalEntries = [openingJe, advDepJe, sale1Je, sale2Je, cancel2.reversingJournal!, expJe];
  const accounts = recalculateAccountBalancesFromJournals(baseAccounts, journalEntries);
  const pnl = computePeriodProfitAndLoss({
    accounts,
    journalEntries,
    orders: [ord1, cancel2.updatedOrder!],
    invoices: [inv1, cancel2.updatedInvoice!],
    includeAllDates: true,
  });

  assert.equal(pnl.netSalesBilled, 1000, 'billed sales must exclude cancelled order');
  assert.equal(pnl.totalRevenue, 1000, 'ledger revenue must match net billed sales');
  assert.equal(pnl.totalExpense, 250, 'ledger expense must reflect Rent JE only');
  assert.equal(pnl.netProfit, 750);
  assert.equal(pnl.totalCollections, 200, 'ledger collections exclude refunded cancelled order cash');
  assert.equal(accounts.find((a) => a.code === '2100')?.balance, 0, 'customer advance fully consumed');
}

// 9. Owner mismatch report detects injected mismatches without mutating state
{
  const accounts = makeBaseAccounts();
  const brokenJe: JournalEntry = {
    id: 'JE-BAD',
    date: '2026-05-01T00:00:00.000Z',
    reference: 'BAD',
    description: 'Unbalanced test entry',
    category: 'Sudden Adjustment',
    createdBy: 'Owner',
    lines: [
      { accountCode: '5090', accountName: 'Rent & Utilities', debit: 100, credit: 0 },
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 0, credit: 80 },
    ],
  };
  const state: ErpState = {
    ...INITIAL_ERP_STATE,
    accounts,
    journalEntries: [brokenJe],
    customers: [
      {
        id: 'CUST-X',
        name: 'Bob',
        phone: '01700000002',
        address: 'Dhaka',
        categoryId: 'cat-std',
        registeredAt: '2026-01-01T00:00:00.000Z',
        notes: '',
        outstandingBalance: 500, // mismatch: no unpaid orders
        advanceBalance: 0,
        active: true,
      },
    ],
    orders: [
      {
        ...makeOrder({ id: 'ORD-BAD-CANCEL', invoiceId: 'INV-STILL-ACTIVE', totalAmount: 300, paidAmount: 0 }),
        stage: 'Cancelled',
      },
    ],
    invoices: [makeInvoice({ id: 'INV-STILL-ACTIVE', orderId: 'ORD-BAD-CANCEL', grandTotal: 300, paidAmount: 0 })],
    corporateMovements: [
      {
        id: 'CM-ORPHAN',
        corporateId: 'CORP-1',
        date: '2026-05-01T00:00:00.000Z',
        event: 'Received',
        productId: 'p1',
        productName: 'Towel',
        serviceId: 's1',
        serviceName: 'Wash',
        qtyDelta: 5,
        unitPriceSnapshot: 10,
        billedQty: 5,
        pendingAfter: 5,
        user: 'Owner',
        invoiceId: 'CINV-MISSING',
        reason: '',
      },
    ],
  };
  const snapshotBefore = JSON.stringify(state);
  const report = auditAccountingMismatches(state);
  const snapshotAfter = JSON.stringify(state);

  assert.equal(snapshotBefore, snapshotAfter, 'auditAccountingMismatches must never mutate state');
  assert.ok(report.counts.total >= 4, `expected >= 4 findings, got ${report.counts.total}`);
  assert.ok(report.items.some((i) => i.category === 'Unbalanced Journal' && i.recordId === 'JE-BAD'));
  assert.ok(report.items.some((i) => i.category === 'Customer Due Mismatch' && i.recordId === 'CUST-X'));
  assert.ok(report.items.some((i) => i.category === 'Cancelled Order Issue' && i.recordId === 'ORD-BAD-CANCEL'));
  assert.ok(report.items.some((i) => i.category === 'Corporate Billing Link' && i.recordId === 'CM-ORPHAN'));
}

// 10. Ledger-aware Cancel Order: fully reversed sale (via reversesEntryId AND old manual REV-<jeId>)
{
  const accounts = makeBaseAccounts();
  const customer: Customer = {
    id: 'CUST-REV1',
    name: 'Bob',
    phone: '01700000010',
    address: 'Dhaka',
    categoryId: 'cat-std',
    registeredAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    outstandingBalance: 0,
    advanceBalance: 0,
    active: true,
  };
  const order = makeOrder({ id: 'ORD-REV-1', invoiceId: 'INV-REV-1', customerId: 'CUST-REV1', customerName: 'Bob', totalAmount: 1000, paidAmount: 1000 });
  const invoice = makeInvoice({ id: 'INV-REV-1', orderId: 'ORD-REV-1', customerId: 'CUST-REV1', customerName: 'Bob', grandTotal: 1000, paidAmount: 1000 });

  // Case 10a: Paid sale fully reversed via reversesEntryId
  const saleJe = buildJournalEntry({
    id: 'JE-SALE-10A',
    date: '2026-06-01T00:00:00.000Z',
    reference: 'ORD-REV-1',
    description: 'Retail order ORD-REV-1 (Bob)',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 1000, credit: 0 },
      { accountCode: '4010', accountName: 'Retail Laundry Revenue', debit: 0, credit: 1000 },
    ],
  });
  const manualRevJe = buildJournalEntry({
    id: 'JE-REV-10A',
    date: '2026-06-02T00:00:00.000Z',
    reference: 'REV-JE-SALE-10A',
    description: 'Old manual reversal',
    category: 'Reversal',
    createdBy: 'Owner',
    reversesEntryId: 'JE-SALE-10A',
    lines: [
      { accountCode: '4010', accountName: 'Retail Laundry Revenue', debit: 1000, credit: 0 },
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 0, credit: 1000 },
    ],
  });

  const planA = buildOrderCancellationPlan({
    order,
    invoice,
    customer,
    accounts,
    journalEntries: [saleJe, manualRevJe],
    journalId: 'JE-CANCEL-10A',
    cancelDateIso: '2026-06-05T00:00:00.000Z',
    reason: 'Already reversed earlier',
    refundMode: 'refund',
    userName: 'Owner',
  });
  assert.equal(planA.ok, true);
  assert.equal(planA.alreadyFullyReversed, true);
  assert.equal(planA.reversingJournal, undefined, 'must NOT post a second reversing journal');
  assert.equal(planA.refundAmount, 0, 'must NOT refund already-reversed cash');
  assert.equal(planA.cashPaid, 0);
  assert.equal(planA.advanceReturned, 0);
  assert.equal(planA.origDue, 0);
  assert.equal(planA.updatedOrder?.stage, 'Cancelled');
  assert.equal(planA.updatedInvoice?.status, 'Voided');
  assert.equal(planA.updatedCustomer?.advanceBalance, 0);
  assert.equal(planA.updatedCustomer?.outstandingBalance, 0);

  // Case 10b: Old manual reversal WITHOUT reversesEntryId (linked only via reference: REV-JE-SALE-10A)
  const legacyManualRevJe = { ...manualRevJe, id: 'JE-REV-10B', reversesEntryId: undefined };
  const planB = buildOrderCancellationPlan({
    order,
    invoice,
    customer,
    accounts,
    journalEntries: [saleJe, legacyManualRevJe],
    journalId: 'JE-CANCEL-10B',
    cancelDateIso: '2026-06-05T00:00:00.000Z',
    reason: 'Legacy manual reversal',
    refundMode: 'advance',
    userName: 'Owner',
  });
  assert.equal(planB.ok, true);
  assert.equal(planB.alreadyFullyReversed, true);
  assert.equal(planB.reversingJournal, undefined, 'legacy REV-<jeId> must also prevent duplicate reversal');
  assert.equal(planB.refundAmount, 0);
  assert.equal(planB.advanceReturned, 0);
}

// 11. Ledger-aware Cancel Order: reversed payment on an order (sale remains, payment already reversed)
{
  const accounts = makeBaseAccounts();
  const customer: Customer = {
    id: 'CUST-REV2',
    name: 'Cara',
    phone: '01700000011',
    address: 'Dhaka',
    categoryId: 'cat-std',
    registeredAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    outstandingBalance: 1000,
    advanceBalance: 0,
    active: true,
  };
  // Order still shows paidAmount: 400 from before the manual payment reversal
  const order = makeOrder({ id: 'ORD-REV-2', invoiceId: 'INV-REV-2', customerId: 'CUST-REV2', customerName: 'Cara', totalAmount: 1000, paidAmount: 400 });
  const invoice = makeInvoice({ id: 'INV-REV-2', orderId: 'ORD-REV-2', customerId: 'CUST-REV2', customerName: 'Cara', grandTotal: 1000, paidAmount: 400 });

  const saleJe = buildJournalEntry({
    id: 'JE-SALE-11',
    date: '2026-06-01T00:00:00.000Z',
    reference: 'ORD-REV-2',
    description: 'Retail order ORD-REV-2 (Cara)',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 1000, credit: 0 },
      { accountCode: '4010', accountName: 'Retail Laundry Revenue', debit: 0, credit: 1000 },
    ],
  });
  const colJe = buildJournalEntry({
    id: 'JE-COL-11',
    date: '2026-06-02T00:00:00.000Z',
    reference: 'INV-REV-2',
    description: 'Payment for INV-REV-2',
    category: 'Collection',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1020', accountName: 'Bank Checking', debit: 400, credit: 0 },
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 0, credit: 400 },
    ],
  });
  const revColJe = buildJournalEntry({
    id: 'JE-REV-COL-11',
    date: '2026-06-03T00:00:00.000Z',
    reference: 'REV-JE-COL-11',
    description: 'Bounced payment reversal',
    category: 'Reversal',
    createdBy: 'Owner',
    reversesEntryId: 'JE-COL-11',
    lines: [
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 400, credit: 0 },
      { accountCode: '1020', accountName: 'Bank Checking', debit: 0, credit: 400 },
    ],
  });

  const plan = buildOrderCancellationPlan({
    order,
    invoice,
    customer,
    accounts,
    journalEntries: [saleJe, colJe, revColJe],
    journalId: 'JE-CANCEL-11',
    cancelDateIso: '2026-06-05T00:00:00.000Z',
    reason: 'Cancelled after bounced payment',
    refundMode: 'refund',
    userName: 'Owner',
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.cashPaid, 0, 'reversed payment must NOT be refunded again');
  assert.equal(plan.refundAmount, 0);
  assert.equal(plan.advanceReturned, 0);
  assert.equal(plan.origDue, 1000, 'full AR of 1000 remains to clear');
  assertJournalBalanced(plan.reversingJournal, 'cancel after reversed payment');
  assert.equal(sumLine(plan.reversingJournal!, '4010', 'debit'), 1000);
  assert.equal(sumLine(plan.reversingJournal!, '1100', 'credit'), 1000);
  assert.equal(sumLine(plan.reversingJournal!, '1020', 'credit'), 0);
  assert.equal(plan.updatedCustomer?.outstandingBalance, 0);

  // Recalculating ledger balances should zero out Revenue, AR, and Bank impact from this order
  const recalc = recalculateAccountBalancesFromJournals(
    makeBaseAccounts().map((a) => ({ ...a, balance: 0 })),
    [saleJe, colJe, revColJe, plan.reversingJournal!]
  );
  assert.equal(recalc.find((a) => a.code === '4010')?.balance, 0);
  assert.equal(recalc.find((a) => a.code === '1100')?.balance, 0);
  assert.equal(recalc.find((a) => a.code === '1020')?.balance, 0);
}

// 12. Ledger-aware Cancel Order: partly paid order (normal + partial reversal + advance already returned)
{
  const accounts = makeBaseAccounts();
  const baseCustomer: Customer = {
    id: 'CUST-REV3',
    name: 'Dan',
    phone: '01700000012',
    address: 'Dhaka',
    categoryId: 'cat-std',
    registeredAt: '2026-01-01T00:00:00.000Z',
    notes: '',
    outstandingBalance: 600,
    advanceBalance: 0,
    active: true,
  };
  const order = makeOrder({ id: 'ORD-REV-3', invoiceId: 'INV-REV-3', customerId: 'CUST-REV3', customerName: 'Dan', totalAmount: 1000, paidAmount: 400 });
  const invoice = makeInvoice({ id: 'INV-REV-3', orderId: 'ORD-REV-3', customerId: 'CUST-REV3', customerName: 'Dan', grandTotal: 1000, paidAmount: 400 });

  const saleJe = buildJournalEntry({
    id: 'JE-SALE-12',
    date: '2026-06-01T00:00:00.000Z',
    reference: 'ORD-REV-3',
    description: 'Retail order ORD-REV-3 (Dan)',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 400, credit: 0 },
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 600, credit: 0 },
      { accountCode: '4010', accountName: 'Retail Laundry Revenue', debit: 0, credit: 1000 },
    ],
  });

  // 12a. Normal partly paid cancel (refund)
  const normalRefund = buildOrderCancellationPlan({
    order,
    invoice,
    customer: baseCustomer,
    accounts,
    journalEntries: [saleJe],
    journalId: 'JE-CANCEL-12A',
    cancelDateIso: '2026-06-05T00:00:00.000Z',
    reason: 'Part-paid cancel refund',
    refundMode: 'refund',
    userName: 'Owner',
  });
  assert.equal(normalRefund.ok, true);
  assert.equal(normalRefund.refundAmount, 400);
  assert.equal(normalRefund.origDue, 600);
  assertJournalBalanced(normalRefund.reversingJournal, 'part-paid ledger refund');
  assert.equal(sumLine(normalRefund.reversingJournal!, '4010', 'debit'), 1000);
  assert.equal(sumLine(normalRefund.reversingJournal!, '1100', 'credit'), 600);
  assert.equal(sumLine(normalRefund.reversingJournal!, '1010', 'credit'), 400);

  // 12b. Normal partly paid cancel (keep as advance)
  const normalAdv = buildOrderCancellationPlan({
    order,
    invoice,
    customer: baseCustomer,
    accounts,
    journalEntries: [saleJe],
    journalId: 'JE-CANCEL-12B',
    cancelDateIso: '2026-06-05T00:00:00.000Z',
    reason: 'Part-paid cancel advance',
    refundMode: 'advance',
    userName: 'Owner',
  });
  assert.equal(normalAdv.ok, true);
  assert.equal(normalAdv.refundAmount, 0);
  assert.equal(normalAdv.advanceReturned, 400);
  assert.equal(normalAdv.updatedCustomer?.advanceBalance, 400);
  assertJournalBalanced(normalAdv.reversingJournal, 'part-paid ledger advance');
  assert.equal(sumLine(normalAdv.reversingJournal!, '2100', 'credit'), 400);

  // 12c. Partial payment reversal (150 cash already reversed to AR -> only 250 cash left to refund, 750 AR left)
  const partialRev = buildJournalEntry({
    id: 'JE-PART-REV-12C',
    date: '2026-06-02T00:00:00.000Z',
    reference: 'ORD-REV-3',
    description: 'Partial refund reversal ORD-REV-3',
    category: 'Reversal',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 150, credit: 0 },
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 0, credit: 150 },
    ],
  });
  const partialPlan = buildOrderCancellationPlan({
    order,
    invoice,
    customer: { ...baseCustomer, outstandingBalance: 750 },
    accounts,
    journalEntries: [saleJe, partialRev],
    journalId: 'JE-CANCEL-12C',
    cancelDateIso: '2026-06-05T00:00:00.000Z',
    reason: 'Cancel after partial cash reversal',
    refundMode: 'refund',
    userName: 'Owner',
  });
  assert.equal(partialPlan.ok, true);
  assert.equal(partialPlan.refundAmount, 250, 'must refund only remaining 250');
  assert.equal(partialPlan.origDue, 750, 'must clear remaining 750 AR');
  assertJournalBalanced(partialPlan.reversingJournal, 'part-paid after partial reversal');
  assert.equal(sumLine(partialPlan.reversingJournal!, '4010', 'debit'), 1000);
  assert.equal(sumLine(partialPlan.reversingJournal!, '1100', 'credit'), 750);
  assert.equal(sumLine(partialPlan.reversingJournal!, '1010', 'credit'), 250);
  assert.equal(partialPlan.updatedCustomer?.outstandingBalance, 0);

  // 12d. Order with applied advance where advance was already returned manually -> do NOT return twice
  const advOrder = makeOrder({
    id: 'ORD-ADV-12D',
    invoiceId: 'INV-ADV-12D',
    customerId: 'CUST-REV3',
    customerName: 'Dan',
    totalAmount: 1000,
    paidAmount: 500,
    advanceAppliedAmount: 300,
  });
  const advInv = makeInvoice({ id: 'INV-ADV-12D', orderId: 'ORD-ADV-12D', customerId: 'CUST-REV3', customerName: 'Dan', grandTotal: 1000, paidAmount: 500 });
  const advSaleJe = buildJournalEntry({
    id: 'JE-SALE-12D',
    date: '2026-06-01T00:00:00.000Z',
    reference: 'ORD-ADV-12D',
    description: 'Retail order ORD-ADV-12D (Dan)',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 200, credit: 0 },
      { accountCode: '2100', accountName: 'Customer Advances', debit: 300, credit: 0 },
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 500, credit: 0 },
      { accountCode: '4010', accountName: 'Retail Laundry Revenue', debit: 0, credit: 1000 },
    ],
  });
  const advAlreadyReturnedJe = buildJournalEntry({
    id: 'JE-ADV-REV-12D',
    date: '2026-06-02T00:00:00.000Z',
    reference: 'REV-ORD-ADV-12D',
    description: 'Advance returned early',
    category: 'Reversal',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 300, credit: 0 },
      { accountCode: '2100', accountName: 'Customer Advances', debit: 0, credit: 300 },
    ],
  });
  const advPlan = buildOrderCancellationPlan({
    order: advOrder,
    invoice: advInv,
    customer: { ...baseCustomer, outstandingBalance: 800, advanceBalance: 300 },
    accounts,
    journalEntries: [advSaleJe, advAlreadyReturnedJe],
    journalId: 'JE-CANCEL-12D',
    cancelDateIso: '2026-06-05T00:00:00.000Z',
    reason: 'Cancel with advance already reversed',
    refundMode: 'refund',
    userName: 'Owner',
  });
  assert.equal(advPlan.ok, true);
  assert.equal(advPlan.advanceReturned, 0, 'advance already returned must NOT be returned again');
  assert.equal(advPlan.refundAmount, 200);
  assert.equal(advPlan.origDue, 800);
  assert.equal(advPlan.updatedCustomer?.advanceBalance, 300);
  assert.equal(advPlan.updatedCustomer?.outstandingBalance, 0);
  assertJournalBalanced(advPlan.reversingJournal, 'advance already returned cancel');
  assert.equal(sumLine(advPlan.reversingJournal!, '2100', 'credit'), 0);
  assert.equal(sumLine(advPlan.reversingJournal!, '1010', 'credit'), 200);
  assert.equal(sumLine(advPlan.reversingJournal!, '1100', 'credit'), 800);
  assert.equal(sumLine(advPlan.reversingJournal!, '4010', 'debit'), 1000);
}

// 13. Multi-order Due Collection attribution & reversal isolation
{
  const accounts = makeBaseAccounts();
  const orderA = makeOrder({ id: 'ORD-MULTI-A', invoiceId: 'INV-MULTI-A', totalAmount: 500, paidAmount: 400 });
  const invA = makeInvoice({ id: 'INV-MULTI-A', orderId: 'ORD-MULTI-A', grandTotal: 500, paidAmount: 400 });
  const saleA = buildJournalEntry({
    id: 'JE-SALE-MA',
    date: '2026-06-01T00:00:00.000Z',
    reference: 'ORD-MULTI-A',
    description: 'Retail order ORD-MULTI-A (Alice)',
    category: 'Sales',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 500, credit: 0 },
      { accountCode: '4010', accountName: 'Retail Laundry Revenue', debit: 0, credit: 500 },
    ],
  });
  const sharedDueCol = buildJournalEntry({
    id: 'JE-DUE-MULTI',
    date: '2026-06-02T00:00:00.000Z',
    reference: 'CUST-1',
    description: 'Due Collection from Alice (Cash Drawer: 1000) · Applied to ORD-MULTI-A/INV-MULTI-A: 400, ORD-MULTI-B/INV-MULTI-B: 600',
    category: 'Collection',
    createdBy: 'Owner',
    lines: [
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 1000, credit: 0 },
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 0, credit: 1000 },
    ],
  });

  const posA = computeOrderLedgerPosition({
    order: orderA,
    invoice: invA,
    accounts,
    journalEntries: [saleA, sharedDueCol],
  });
  assert.equal(posA.netRevenueCredit, 500);
  assert.equal(posA.netCashDebit, 400, 'must attribute only 400 to ORD-MULTI-A, not full 1000');
  assert.equal(posA.netReceivableDebit, 100);

  const planA = buildOrderCancellationPlan({
    order: orderA,
    invoice: invA,
    customer: {
      id: 'CUST-1',
      name: 'Alice',
      phone: '01700000001',
      address: 'Dhaka',
      categoryId: 'cat-std',
      registeredAt: '2026-01-01T00:00:00.000Z',
      notes: '',
      outstandingBalance: 100,
      advanceBalance: 0,
      active: true,
    },
    accounts,
    journalEntries: [saleA, sharedDueCol],
    journalId: 'JE-CANCEL-MA',
    cancelDateIso: '2026-06-05T00:00:00.000Z',
    reason: 'Cancel sibling order',
    refundMode: 'refund',
    userName: 'Owner',
  });
  assert.equal(planA.ok, true);
  assert.equal(planA.refundAmount, 400);
  assert.equal(planA.origDue, 100);
  assertJournalBalanced(planA.reversingJournal, 'multi-order due collection cancel');

  // If the shared Due Collection is later reversed, remaining cash on ORD-MULTI-A drops to 0
  const revDueCol = buildJournalEntry({
    id: 'JE-REV-DUE-MULTI',
    date: '2026-06-03T00:00:00.000Z',
    reference: 'REV-JE-DUE-MULTI',
    description: 'Reversal of due collection',
    category: 'Reversal',
    createdBy: 'Owner',
    reversesEntryId: 'JE-DUE-MULTI',
    lines: [
      { accountCode: '1100', accountName: 'Retail Accounts Receivable', debit: 1000, credit: 0 },
      { accountCode: '1010', accountName: 'Cash Drawer', debit: 0, credit: 1000 },
    ],
  });
  const posARev = computeOrderLedgerPosition({
    order: orderA,
    invoice: invA,
    accounts,
    journalEntries: [saleA, sharedDueCol, revDueCol],
  });
  assert.equal(posARev.netCashDebit, 0);
  assert.equal(posARev.netReceivableDebit, 500);
  assert.equal(posARev.netRevenueCredit, 500);
}

console.log('accountingLogic.test.ts: ALL PASSED');
