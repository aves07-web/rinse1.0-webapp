import type {
  Account,
  AccountType,
  BlackBoxEvent,
  CorporateMovement,
  Customer,
  Employee,
  ErpState,
  Invoice,
  JournalEntry,
  JournalLine,
  MoneySourceChannel,
  Order,
  PaymentSplit,
  PayrollRecord,
  UserRole,
} from '../types/erp.ts';
import { getOrCreateDeviceCode } from './smartId.ts';

export function formatMoney(amount: number, symbol = 'Tk'): string {
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return amount < 0 ? `-${symbol} ${formatted}` : `${symbol} ${formatted}`;
}

export function computeLineNetAmount(
  quantity: number,
  unitPrice: number,
  discount: number
): { gross: number; discount: number; net: number; discountPct: number } {
  const safeQty = Math.max(0, Number(quantity) || 0);
  const safePrice = Math.max(0, Number(unitPrice) || 0);
  const gross = Number((safeQty * safePrice).toFixed(2));
  const clampedDisc = Number(Math.min(gross, Math.max(0, Number(discount) || 0)).toFixed(2));
  const net = Number(Math.max(0, gross - clampedDisc).toFixed(2));
  const discountPct = gross > 0 && clampedDisc > 0 ? Number(((clampedDisc / gross) * 100).toFixed(1)) : 0;
  return { gross, discount: clampedDisc, net, discountPct };
}

export function derivePaymentModeLabel(
  paidAmount: number,
  grandTotal: number,
  splits?: PaymentSplit[],
  fallbackLabel?: string
): string {
  if (fallbackLabel?.trim()) return fallbackLabel.trim();
  const paid = Math.max(0, Number(paidAmount) || 0);
  if (paid <= 0) return grandTotal > 0 ? 'Credit / Unpaid' : 'N/A';
  const activeSplits = (splits || []).filter((s) => Number(s.amount) > 0);
  if (activeSplits.length > 0) {
    const names = Array.from(
      new Set(activeSplits.map((s) => (s.accountName || s.accountCode || '').trim()).filter(Boolean))
    );
    if (names.length > 0) return names.join(' + ');
  }
  return paid >= grandTotal ? 'Paid' : 'Partial Payment';
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seven', 'Eighty', 'Ninety'];
TENS[7] = 'Seventy';

function wordsUnderThousand(n: number): string {
  const num = Math.trunc(n);
  if (num === 0) return '';
  if (num < 20) return ONES[num];
  if (num < 100) {
    const ten = Math.floor(num / 10);
    const rem = num % 10;
    return rem ? `${TENS[ten]} ${ONES[rem]}` : TENS[ten];
  }
  const hundred = Math.floor(num / 100);
  const rem = num % 100;
  return rem ? `${ONES[hundred]} Hundred ${wordsUnderThousand(rem)}` : `${ONES[hundred]} Hundred`;
}

export function amountToWords(amount: number, currencyCode = 'BDT'): string {
  const safe = Math.max(0, Number(amount) || 0);
  const whole = Math.floor(safe + 1e-6);
  const fraction = Math.round((safe - whole) * 100);

  const unitLabel = currencyCode === 'BDT' ? 'Taka' : currencyCode === 'USD' ? 'Dollars' : currencyCode;
  const subLabel = currencyCode === 'BDT' ? 'Paisa' : 'Cents';

  const integerToWords = (num: number): string => {
    if (num === 0) return 'Zero';
    const scales = ['', 'Thousand', 'Million', 'Billion'];
    const parts: string[] = [];
    let rem = num;
    let idx = 0;
    while (rem > 0) {
      const chunk = rem % 1000;
      if (chunk > 0) {
        const chunkWords = wordsUnderThousand(chunk);
        parts.unshift(scales[idx] ? `${chunkWords} ${scales[idx]}` : chunkWords);
      }
      rem = Math.floor(rem / 1000);
      idx += 1;
    }
    return parts.join(' ');
  };

  const wholeWords = `${integerToWords(whole)} ${unitLabel}`;
  if (fraction > 0) {
    return `${wholeWords} and ${integerToWords(fraction)} ${subLabel} Only`;
  }
  return `${wholeWords} Only`;
}

export function inferMoneyChannel(name: string, fallback?: MoneySourceChannel): MoneySourceChannel {
  const n = name.toLowerCase();
  if (
    n.includes('bkash') ||
    n.includes('nagad') ||
    n.includes('rocket') ||
    n.includes('upay') ||
    n.includes('wallet') ||
    n.includes('mobile') ||
    n.includes('mfs') ||
    n.includes('cellfin') ||
    n.includes('tap')
  ) {
    return 'E-Wallet';
  }
  if (n.includes('cash') || n.includes('drawer') || n.includes('petty') || n.includes('till')) {
    return 'Cash';
  }
  if (
    n.includes('bank') ||
    n.includes('brac') ||
    n.includes('city') ||
    n.includes('dbbl') ||
    n.includes('islami') ||
    n.includes('prime') ||
    n.includes('ebl') ||
    n.includes('card') ||
    n.includes('pos')
  ) {
    return 'Bank';
  }
  return fallback || 'Other';
}

export function isMoneySourceAccount(acc: Account): boolean {
  if (acc.type !== 'Asset' || acc.active === false) return false;
  return acc.code.startsWith('10') || acc.channel !== undefined;
}

export function getMoneySourceAccounts(accounts: Account[]): Account[] {
  return accounts
    .filter(isMoneySourceAccount)
    .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
}

export function generateNextMoneyAccountCode(
  accounts: Account[],
  extraCodes: string[] = []
): string {
  const used = new Set([
    ...accounts.map((a) => a.code.trim()),
    ...extraCodes.map((c) => c.trim()),
  ]);
  let candidate = 1031;
  while (used.has(String(candidate))) {
    candidate += 1;
  }
  return String(candidate);
}

export function calculateCashOutFee(account: Account | undefined, amount: number): number {
  if (!account || amount <= 0) return 0;
  const pct = Number(account.cashOutChargePercent) || 0;
  const flat = Number(account.cashOutChargeFlat) || 0;
  if (pct <= 0 && flat <= 0) return 0;
  return Number(((amount * pct) / 100 + flat).toFixed(2));
}

export function normalizePaymentSplits(params: {
  accounts: Account[];
  paymentSplits?: Array<{ accountCode: string; amount: number }>;
  fallbackAccountCode?: string;
  fallbackAmount?: number;
  capTotal?: number;
}): PaymentSplit[] {
  const moneyAccounts = getMoneySourceAccounts(params.accounts);
  const rawList =
    params.paymentSplits && params.paymentSplits.length > 0
      ? params.paymentSplits
      : params.fallbackAccountCode && (params.fallbackAmount || 0) > 0
      ? [{ accountCode: params.fallbackAccountCode, amount: params.fallbackAmount || 0 }]
      : [];

  const merged = new Map<string, number>();
  for (const row of rawList) {
    const amt = Number(row.amount);
    if (Number.isNaN(amt) || amt <= 0) continue;
    const acc =
      params.accounts.find((a) => a.code === row.accountCode) ||
      moneyAccounts[0];
    if (!acc) continue;
    merged.set(acc.code, Number(((merged.get(acc.code) || 0) + amt).toFixed(2)));
  }

  let result: PaymentSplit[] = Array.from(merged.entries()).map(([code, amount]) => {
    const acc = params.accounts.find((a) => a.code === code);
    return {
      accountCode: code,
      accountName: acc?.name || code,
      amount,
    };
  });

  if (typeof params.capTotal === 'number' && params.capTotal >= 0) {
    let remaining = Number(params.capTotal.toFixed(2));
    const capped: PaymentSplit[] = [];
    for (const item of result) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, item.amount);
      if (take > 0) {
        capped.push({ ...item, amount: Number(take.toFixed(2)) });
        remaining = Number((remaining - take).toFixed(2));
      }
    }
    result = capped;
  }

  return result;
}

export function isDebitNormal(type: AccountType): boolean {
  return type === 'Asset' || type === 'Expense';
}

export function applyJournalToAccounts(accounts: Account[], entry: JournalEntry): Account[] {
  const totalDebit = entry.lines.reduce((s, l) => s + l.debit, 0);
  const totalCredit = entry.lines.reduce((s, l) => s + l.credit, 0);
  if (Math.abs(totalDebit - totalCredit) > 0.009) {
    throw new Error(`Unbalanced journal entry ${entry.id}: Debit ${totalDebit} != Credit ${totalCredit}`);
  }

  return accounts.map((acc) => {
    const matching = entry.lines.filter((l) => l.accountCode === acc.code);
    if (matching.length === 0) return acc;

    let delta = 0;
    for (const line of matching) {
      if (isDebitNormal(acc.type)) {
        delta += line.debit - line.credit;
      } else {
        delta += line.credit - line.debit;
      }
    }
    return {
      ...acc,
      balance: Number((acc.balance + delta).toFixed(2)),
    };
  });
}

export function recalculateAccountBalancesFromJournals(
  accounts: Account[],
  journalEntries: JournalEntry[]
): Account[] {
  const balances = new Map<string, number>();
  for (const acc of accounts) {
    balances.set(acc.code, 0);
  }
  const typeMap = new Map<string, AccountType>(accounts.map((a) => [a.code, a.type]));
  for (const entry of journalEntries) {
    for (const line of entry.lines) {
      const accType = typeMap.get(line.accountCode);
      if (!accType) continue;
      const cur = balances.get(line.accountCode) || 0;
      const delta = isDebitNormal(accType)
        ? line.debit - line.credit
        : line.credit - line.debit;
      balances.set(line.accountCode, Number((cur + delta).toFixed(2)));
    }
  }
  return accounts.map((acc) => ({
    ...acc,
    balance: balances.get(acc.code) ?? 0,
  }));
}

export function toDateInputValue(isoStr?: string): string {
  if (!isoStr) return new Date().toISOString().slice(0, 10);
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function dateInputToIso(dateStr?: string, fallbackIso?: string): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return fallbackIso || new Date().toISOString();
  }
  return `${dateStr}T12:00:00.000Z`;
}

export function buildJournalEntry(params: {
  id: string;
  date: string;
  reference: string;
  description: string;
  category: JournalEntry['category'];
  lines: JournalLine[];
  createdBy: string;
  reversesEntryId?: string;
}): JournalEntry {
  const totalDebit = Number(params.lines.reduce((s, l) => s + l.debit, 0).toFixed(2));
  const totalCredit = Number(params.lines.reduce((s, l) => s + l.credit, 0).toFixed(2));
  if (Math.abs(totalDebit - totalCredit) > 0.01) {
    throw new Error(`Journal entry must balance. Debit (${totalDebit}) != Credit (${totalCredit})`);
  }
  return {
    id: params.id,
    date: params.date,
    reference: params.reference,
    description: params.description,
    category: params.category,
    lines: params.lines.map((l) => ({
      ...l,
      debit: Number(l.debit.toFixed(2)),
      credit: Number(l.credit.toFixed(2)),
    })),
    createdBy: params.createdBy,
    reversesEntryId: params.reversesEntryId,
  };
}

export function computeSimpleHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).toUpperCase();
  return combined.padStart(12, '0');
}

let auditEventSeqCounter = 0;

export function createBlackBoxEvent(
  prevEvents: BlackBoxEvent[],
  params: {
    user: string;
    role: UserRole;
    action: string;
    module: string;
    recordId: string;
    summary: string;
    beforeValue?: unknown;
    afterValue?: unknown;
    deviceCode?: string;
  }
): BlackBoxEvent {
  const prevHash = prevEvents.length > 0 ? prevEvents[0].integrityHash : 'GENESIS00000';
  const nowMs = Date.now();
  const timestamp = new Date(nowMs).toISOString();
  const deviceCode = params.deviceCode || getOrCreateDeviceCode();
  auditEventSeqCounter = (auditEventSeqCounter + 1) % 1679616; // 36^4
  const tsPart = nowMs.toString(36).toUpperCase();
  const seqPart = auditEventSeqCounter.toString(36).toUpperCase().padStart(2, '0');
  const id = `BB-${deviceCode}-${tsPart}-${seqPart}`;
  const payload = `${prevHash}|${id}|${timestamp}|${params.user}|${params.action}|${params.recordId}|${params.summary}`;
  return {
    id,
    timestamp,
    user: params.user,
    role: params.role,
    action: params.action,
    module: params.module,
    recordId: params.recordId,
    summary: params.summary,
    beforeValue: params.beforeValue,
    afterValue: params.afterValue,
    integrityHash: computeSimpleHash(payload),
  };
}

export function computeFinancialStatements(accounts: Account[]) {
  const assets = accounts.filter((a) => a.type === 'Asset');
  const liabilities = accounts.filter((a) => a.type === 'Liability');
  const equityAccounts = accounts.filter((a) => a.type === 'Equity');
  const revenues = accounts.filter((a) => a.type === 'Revenue');
  const expenses = accounts.filter((a) => a.type === 'Expense');

  const totalAssets = assets.reduce((s, a) => s + a.balance, 0);
  const totalLiabilities = liabilities.reduce((s, a) => s + a.balance, 0);
  const totalRevenue = revenues.reduce((s, a) => s + a.balance, 0);
  const totalExpense = expenses.reduce((s, a) => s + a.balance, 0);
  const netProfit = totalRevenue - totalExpense;
  const totalEquityBase = equityAccounts.reduce((s, a) => s + a.balance, 0);
  const totalEquityWithProfit = totalEquityBase + netProfit;

  const trialBalance = accounts.map((a) => {
    const debitNormal = isDebitNormal(a.type);
    const debit = debitNormal
      ? a.balance >= 0
        ? a.balance
        : 0
      : a.balance < 0
      ? Math.abs(a.balance)
      : 0;
    const credit = !debitNormal
      ? a.balance >= 0
        ? a.balance
        : 0
      : a.balance < 0
      ? Math.abs(a.balance)
      : 0;
    return {
      code: a.code,
      name: a.name,
      type: a.type,
      debit: Number(debit.toFixed(2)),
      credit: Number(credit.toFixed(2)),
    };
  });

  const trialDebitTotal = trialBalance.reduce((s, r) => s + r.debit, 0);
  const trialCreditTotal = trialBalance.reduce((s, r) => s + r.credit, 0);

  return {
    assets,
    liabilities,
    equityAccounts,
    revenues,
    expenses,
    totalAssets: Number(totalAssets.toFixed(2)),
    totalLiabilities: Number(totalLiabilities.toFixed(2)),
    totalRevenue: Number(totalRevenue.toFixed(2)),
    totalExpense: Number(totalExpense.toFixed(2)),
    netProfit: Number(netProfit.toFixed(2)),
    totalEquityWithProfit: Number(totalEquityWithProfit.toFixed(2)),
    balanceSheetDiff: Number((totalAssets - (totalLiabilities + totalEquityWithProfit)).toFixed(2)),
    trialBalance,
    trialDebitTotal: Number(trialDebitTotal.toFixed(2)),
    trialCreditTotal: Number(trialCreditTotal.toFixed(2)),
  };
}

export function extractLocalDateKey(isoOrDate?: string): string {
  if (!isoOrDate) return toDateInputValue();
  const trimmed = isoOrDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed.slice(0, 10);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function isDateKeyInRange(
  isoOrDate: string | undefined,
  fromDate?: string,
  toDate?: string
): boolean {
  if (!isoOrDate) return false;
  const key = extractLocalDateKey(isoOrDate);
  if (fromDate && key < fromDate) return false;
  if (toDate && key > toDate) return false;
  return true;
}

export interface BillingMetrics {
  gross: number;
  lineDiscount: number;
  orderOrInvoiceDiscount: number;
  totalDiscount: number;
  netSales: number;
}

export function computeOrderMetrics(order: {
  lines: Array<{ quantityOrdered: number; unitPrice: number; discount: number }>;
  orderDiscount: number;
  additionalCharge: number;
  addAdditionalToOrder: boolean;
}): BillingMetrics {
  let itemsGross = 0;
  let lineDiscount = 0;
  for (const l of order.lines || []) {
    const calc = computeLineNetAmount(l.quantityOrdered, l.unitPrice, l.discount);
    itemsGross += calc.gross;
    lineDiscount += calc.discount;
  }
  const extra = order.addAdditionalToOrder ? Math.max(0, Number(order.additionalCharge) || 0) : 0;
  const gross = Number((itemsGross + extra).toFixed(2));
  const afterLine = Math.max(0, Number((gross - lineDiscount).toFixed(2)));
  const orderDiscount = Number(
    Math.min(afterLine, Math.max(0, Number(order.orderDiscount) || 0)).toFixed(2)
  );
  const totalDiscount = Number((lineDiscount + orderDiscount).toFixed(2));
  const netSales = Number(Math.max(0, gross - totalDiscount).toFixed(2));
  return {
    gross,
    lineDiscount: Number(lineDiscount.toFixed(2)),
    orderOrInvoiceDiscount: orderDiscount,
    totalDiscount,
    netSales,
  };
}

export function computeInvoiceMetrics(invoice: {
  lines: Array<{ quantity: number; unitPrice: number; discount: number }>;
  discountTotal: number;
  extraCharges: number;
}): BillingMetrics {
  let itemsGross = 0;
  let lineDiscount = 0;
  for (const l of invoice.lines || []) {
    const calc = computeLineNetAmount(l.quantity, l.unitPrice, l.discount);
    itemsGross += calc.gross;
    lineDiscount += calc.discount;
  }
  const extra = Math.max(0, Number(invoice.extraCharges) || 0);
  const gross = Number((itemsGross + extra).toFixed(2));
  const afterLine = Math.max(0, Number((gross - lineDiscount).toFixed(2)));
  const invoiceDiscount = Number(
    Math.min(afterLine, Math.max(0, Number(invoice.discountTotal) || 0)).toFixed(2)
  );
  const totalDiscount = Number((lineDiscount + invoiceDiscount).toFixed(2));
  const netSales = Number(Math.max(0, gross - totalDiscount).toFixed(2));
  return {
    gross,
    lineDiscount: Number(lineDiscount.toFixed(2)),
    orderOrInvoiceDiscount: invoiceDiscount,
    totalDiscount,
    netSales,
  };
}

const NON_OPERATING_JOURNAL_CATEGORIES = new Set<JournalEntry['category']>([
  'Owner Draw',
  'Owner Capital',
  'Loan',
  'Opening Balance',
  'Opening Adjustment',
]);

export function isCancelledOrder(order?: { stage?: string } | null): boolean {
  return order?.stage === 'Cancelled';
}

export function isVoidedInvoice(invoice?: { status?: string } | null): boolean {
  return invoice?.status === 'Voided';
}

export function isBilledCorporateMovement(
  mov?: Pick<CorporateMovement, 'invoiceId' | 'billedQty'> | null
): boolean {
  if (!mov) return false;
  return Boolean(mov.invoiceId?.trim()) || Number(mov.billedQty || 0) > 0;
}

export interface LinkedJournalTarget {
  type: 'order' | 'invoice';
  id: string;
}

export function findLinkedOrderOrInvoiceForJournal(
  entry: Pick<JournalEntry, 'id' | 'reference' | 'description' | 'category' | 'reversesEntryId'>,
  orders: Array<Pick<Order, 'id' | 'invoiceId'>>,
  invoices: Array<Pick<Invoice, 'id' | 'orderId'>>,
  allJournals?: Array<Pick<JournalEntry, 'id' | 'reference' | 'description' | 'category' | 'reversesEntryId'>>,
  visited: Set<string> = new Set()
): LinkedJournalTarget | null {
  if (!entry || visited.has(entry.id)) return null;
  visited.add(entry.id);

  const refRaw = (entry.reference || '').trim();
  const refNorm = refRaw.toLowerCase();
  const strippedRef = refNorm.startsWith('rev-') ? refNorm.slice(4) : refNorm;

  if (strippedRef) {
    const orderMatch = orders.find((o) => o.id.toLowerCase() === strippedRef);
    if (orderMatch) return { type: 'order', id: orderMatch.id };

    const invMatch = invoices.find((inv) => inv.id.toLowerCase() === strippedRef);
    if (invMatch) return { type: 'invoice', id: invMatch.id };
  }

  // Follow reversal links to detect reversals of order/invoice journals
  if (entry.reversesEntryId && allJournals) {
    const targetJe = allJournals.find((j) => j.id === entry.reversesEntryId);
    if (targetJe) {
      const linked = findLinkedOrderOrInvoiceForJournal(targetJe, orders, invoices, allJournals, visited);
      if (linked) return linked;
    }
  }

  // For Sales/Collection/Reversal entries, also inspect description references to known IDs
  if (
    entry.category === 'Sales' ||
    entry.category === 'Collection' ||
    entry.category === 'Reversal'
  ) {
    const desc = (entry.description || '').toLowerCase();
    for (const o of orders) {
      const oid = o.id.toLowerCase();
      if (oid && desc.includes(oid)) return { type: 'order', id: o.id };
    }
    for (const inv of invoices) {
      const iid = inv.id.toLowerCase();
      if (iid && desc.includes(iid)) return { type: 'invoice', id: inv.id };
    }
  }

  return null;
}

export interface PeriodProfitAndLossResult {
  grossBilled: number;
  lineDiscounts: number;
  orderInvoiceDiscounts: number;
  totalDiscountsAllowed: number;
  netSalesBilled: number;
  revenueAccounts: Array<{ code: string; name: string; amount: number }>;
  expenseAccounts: Array<{ code: string; name: string; amount: number }>;
  totalRevenue: number;
  totalExpense: number;
  totalCollections: number;
  netProfit: number;
}

export function computePeriodProfitAndLoss(params: {
  accounts: Account[];
  journalEntries: JournalEntry[];
  orders?: Array<{
    id?: string;
    stage?: string;
    isOpening?: boolean;
    createdAt: string;
    lines: Array<{ quantityOrdered: number; unitPrice: number; discount: number }>;
    orderDiscount: number;
    additionalCharge: number;
    addAdditionalToOrder: boolean;
  }>;
  invoices?: Array<{
    id?: string;
    status?: string;
    isOpening?: boolean;
    orderId?: string;
    issuedAt: string;
    lines: Array<{ quantity: number; unitPrice: number; discount: number }>;
    discountTotal: number;
    extraCharges: number;
  }>;
  fromDate?: string;
  toDate?: string;
  includeAllDates?: boolean;
}): PeriodProfitAndLossResult {
  const { accounts, journalEntries, orders = [], invoices = [], fromDate, toDate, includeAllDates } = params;

  const inRange = (iso?: string) =>
    includeAllDates ? true : isDateKeyInRange(iso, fromDate, toDate);

  const cancelledOrderIds = new Set<string>();
  for (const o of orders) {
    if (o.id && isCancelledOrder(o)) {
      cancelledOrderIds.add(o.id.toLowerCase());
    }
  }

  // Billing metrics (Gross - Discounts = Net Sales), excluding opening, cancelled orders, and voided invoices
  let grossBilled = 0;
  let lineDiscounts = 0;
  let orderInvoiceDiscounts = 0;

  for (const o of orders) {
    if (o.isOpening || isCancelledOrder(o) || !inRange(o.createdAt)) continue;
    const m = computeOrderMetrics(o);
    grossBilled += m.gross;
    lineDiscounts += m.lineDiscount;
    orderInvoiceDiscounts += m.orderOrInvoiceDiscount;
  }

  for (const inv of invoices) {
    if (inv.isOpening || inv.orderId || isVoidedInvoice(inv) || !inRange(inv.issuedAt)) continue;
    const m = computeInvoiceMetrics(inv);
    grossBilled += m.gross;
    lineDiscounts += m.lineDiscount;
    orderInvoiceDiscounts += m.orderOrInvoiceDiscount;
  }

  const totalDiscountsAllowed = Number((lineDiscounts + orderInvoiceDiscounts).toFixed(2));
  const netSalesBilled = Number(Math.max(0, grossBilled - totalDiscountsAllowed).toFixed(2));

  // Accrual Ledger Revenue, Expense & Collections sums strictly from operating journals in range
  const revAccList = accounts.filter((a) => a.type === 'Revenue');
  const expAccList = accounts.filter((a) => a.type === 'Expense');
  const moneyCodes = new Set(
    accounts.filter((a) => isMoneySourceAccount(a)).map((a) => a.code)
  );
  const revMap = new Map<string, number>(revAccList.map((a) => [a.code, 0]));
  const expMap = new Map<string, number>(expAccList.map((a) => [a.code, 0]));
  let totalCollections = 0;

  const jeById = new Map(journalEntries.map((j) => [j.id, j]));

  for (const je of journalEntries) {
    if (je.isOpening || NON_OPERATING_JOURNAL_CATEGORIES.has(je.category)) continue;
    if (!inRange(je.date)) continue;

    // Determine whether this journal impacts customer cash collections
    const isCollectionCategory =
      je.category === 'Sales' || je.category === 'Collection';
    const isSalesOrCollectionReversal =
      je.category === 'Reversal' &&
      (() => {
        if (je.reversesEntryId) {
          const orig = jeById.get(je.reversesEntryId);
          if (orig && (orig.category === 'Sales' || orig.category === 'Collection')) {
            return true;
          }
        }
        const refLow = (je.reference || '').toLowerCase();
        if (refLow.startsWith('rev-') && cancelledOrderIds.has(refLow.slice(4))) {
          return true;
        }
        if (je.lines.some((l) => revMap.has(l.accountCode) || l.accountCode === '1100' || l.accountCode === '1110')) {
          return true;
        }
        return false;
      })();

    for (const line of je.lines) {
      if (revMap.has(line.accountCode)) {
        revMap.set(
          line.accountCode,
          Number(((revMap.get(line.accountCode) || 0) + (line.credit - line.debit)).toFixed(2))
        );
      } else if (expMap.has(line.accountCode)) {
        expMap.set(
          line.accountCode,
          Number(((expMap.get(line.accountCode) || 0) + (line.debit - line.credit)).toFixed(2))
        );
      }
      if ((isCollectionCategory || isSalesOrCollectionReversal) && moneyCodes.has(line.accountCode)) {
        totalCollections = Number((totalCollections + (line.debit - line.credit)).toFixed(2));
      }
    }
  }

  const revenueAccounts = revAccList.map((a) => ({
    code: a.code,
    name: a.name,
    amount: Number((revMap.get(a.code) || 0).toFixed(2)),
  }));
  const expenseAccounts = expAccList.map((a) => ({
    code: a.code,
    name: a.name,
    amount: Number((expMap.get(a.code) || 0).toFixed(2)),
  }));

  const totalRevenue = Number(revenueAccounts.reduce((s, r) => s + r.amount, 0).toFixed(2));
  const totalExpense = Number(expenseAccounts.reduce((s, e) => s + e.amount, 0).toFixed(2));
  const netProfit = Number((totalRevenue - totalExpense).toFixed(2));

  return {
    grossBilled: Number(grossBilled.toFixed(2)),
    lineDiscounts: Number(lineDiscounts.toFixed(2)),
    orderInvoiceDiscounts: Number(orderInvoiceDiscounts.toFixed(2)),
    totalDiscountsAllowed,
    netSalesBilled,
    revenueAccounts,
    expenseAccounts,
    totalRevenue,
    totalExpense,
    totalCollections: Number(totalCollections.toFixed(2)),
    netProfit,
  };
}

export function allocateCorporatePaymentToInvoices(params: {
  invoices: Invoice[];
  corpId: string;
  totalPaid: number;
  splits: PaymentSplit[];
  targetInvoiceId?: string;
}): Invoice[] {
  const { invoices, corpId, totalPaid, splits, targetInvoiceId } = params;
  if (totalPaid <= 0) return invoices;

  const unpaidSorted = invoices
    .filter(
      (inv) =>
        !isVoidedInvoice(inv) &&
        (inv.corporateId === corpId || (inv.isCorporate && inv.customerId === corpId)) &&
        inv.dueAmount > 0
    )
    .sort((a, b) => {
      const ta = new Date(a.issuedAt).getTime();
      const tb = new Date(b.issuedAt).getTime();
      if (!Number.isNaN(ta) && !Number.isNaN(tb) && ta !== tb) {
        return ta - tb;
      }
      return a.id.localeCompare(b.id);
    });

  if (unpaidSorted.length === 0) return invoices;

  const trimmedTarget = targetInvoiceId?.trim().toLowerCase();
  const orderedTargets = trimmedTarget
    ? [
        ...unpaidSorted.filter((inv) => inv.id.toLowerCase() === trimmedTarget),
        ...unpaidSorted.filter((inv) => inv.id.toLowerCase() !== trimmedTarget),
      ]
    : unpaidSorted;

  let remaining = Number(totalPaid.toFixed(2));
  const nowIso = new Date().toISOString();
  const updates = new Map<string, Invoice>();

  for (const inv of orderedTargets) {
    if (remaining <= 0) break;
    const apply = Math.min(remaining, inv.dueAmount);
    if (apply <= 0) continue;
    remaining = Number((remaining - apply).toFixed(2));
    const nextPaid = Number((inv.paidAmount + apply).toFixed(2));
    const nextDue = Number(Math.max(0, inv.dueAmount - apply).toFixed(2));
    updates.set(inv.id, {
      ...inv,
      paidAmount: nextPaid,
      dueAmount: nextDue,
      paymentMode: derivePaymentModeLabel(nextPaid, inv.grandTotal, splits),
      updatedAt: nowIso,
    });
  }

  return invoices.map((inv) => updates.get(inv.id) || inv);
}

export interface OrderLedgerCashAccount {
  accountCode: string;
  accountName: string;
  netDebit: number;
}

export interface OrderLedgerPosition {
  hasLinkedJournals: boolean;
  linkedJournalIds: string[];
  netRevenueCredit: number;
  netReceivableDebit: number;
  netCashDebit: number;
  netAdvanceDebit: number;
  alreadyReversedRevenue: number;
  alreadyReversedReceivable: number;
  alreadyReversedCash: number;
  alreadyReversedAdvance: number;
  revenueByAccount: Array<{ accountCode: string; accountName: string; netCredit: number }>;
  receivableByAccount: Array<{ accountCode: string; accountName: string; netDebit: number }>;
  cashByAccount: OrderLedgerCashAccount[];
  otherByAccount: Array<{ accountCode: string; accountName: string; netDebit: number }>;
}

function roundMoney2(n: number): number {
  const v = Number((n || 0).toFixed(2));
  return Object.is(v, -0) ? 0 : v;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeToken(text: string, token: string): boolean {
  if (!text || !token) return false;
  const re = new RegExp(`(?:^|[^a-z0-9-])${escapeRegExp(token)}(?:$|[^a-z0-9-])`, 'i');
  return re.test(text);
}

/**
 * Extracts the amount allocated specifically to targetIds from a Due Collection
 * description such as:
 * "Due Collection from Alice (Cash: 1000) · Applied to ORD-101/INV-101: 400, ORD-102: 600"
 * Returns null when the journal is not a multi-allocation Due Collection description.
 */
function extractAllocatedAmountForTargets(
  description: string,
  targetIds: Set<string>
): { matchedAmount: number; totalAmount: number } | null {
  const markerIdx = description.toLowerCase().indexOf('applied to ');
  if (markerIdx === -1) return null;
  const tail = description.slice(markerIdx + 'applied to '.length);
  const parts = tail.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;

  let matchedAmount = 0;
  let totalAmount = 0;
  let sawAnyTarget = false;

  for (const part of parts) {
    const colonIdx = part.lastIndexOf(':');
    if (colonIdx === -1) continue;
    const labelPart = part.slice(0, colonIdx).trim().toLowerCase();
    const numRaw = part.slice(colonIdx + 1).trim().replace(/[^0-9.-]/g, '');
    const amt = Number(numRaw);
    if (!Number.isFinite(amt) || amt <= 0) continue;
    totalAmount += amt;

    const labelIds = labelPart.split('/').map((s) => s.trim()).filter(Boolean);
    if (labelIds.some((id) => targetIds.has(id))) {
      matchedAmount += amt;
      sawAnyTarget = true;
    }
  }

  if (!sawAnyTarget || totalAmount <= 0) return null;
  return {
    matchedAmount: roundMoney2(matchedAmount),
    totalAmount: roundMoney2(totalAmount),
  };
}

/**
 * Computes the net unreversed ledger position for an order and its linked invoice
 * across all posted journals, including old manual reversals linked via
 * reversesEntryId, REV-<id> references, or whole-ID description matches.
 */
export function computeOrderLedgerPosition(params: {
  order: Pick<Order, 'id' | 'invoiceId'>;
  invoice?: Pick<Invoice, 'id' | 'orderId'>;
  accounts: Account[];
  journalEntries: JournalEntry[];
}): OrderLedgerPosition {
  const { order, invoice, accounts, journalEntries } = params;
  const targetIds = new Set<string>();
  if (order.id?.trim()) targetIds.add(order.id.trim().toLowerCase());
  if (order.invoiceId?.trim()) targetIds.add(order.invoiceId.trim().toLowerCase());
  if (invoice?.id?.trim()) targetIds.add(invoice.id.trim().toLowerCase());

  const accByCode = new Map(accounts.map((a) => [a.code, a]));
  const moneyCodes = new Set(accounts.filter((a) => isMoneySourceAccount(a)).map((a) => a.code));
  const revCodes = new Set(accounts.filter((a) => a.type === 'Revenue').map((a) => a.code));
  const isArCode = (code: string) => code === '1100' || code === '1110';
  const isAdvCode = (code: string) => code === '2100';

  const jeById = new Map<string, JournalEntry>();
  const jeByIdLower = new Map<string, JournalEntry>();
  for (const je of journalEntries) {
    jeById.set(je.id, je);
    jeByIdLower.set(je.id.toLowerCase(), je);
  }

  // Track scale factor (1 for full order journals, fractional for multi-order due collections)
  const matchedScale = new Map<string, number>();

  const setMatched = (jeId: string, scale: number) => {
    const existing = matchedScale.get(jeId);
    if (existing === undefined || scale > existing) {
      matchedScale.set(jeId, Math.min(1, Math.max(0, scale)));
    }
  };

  // Pass 1: direct matches by reference or description
  for (const je of journalEntries) {
    const refNorm = (je.reference || '').trim().toLowerCase();
    const strippedRef = refNorm.startsWith('rev-') ? refNorm.slice(4) : refNorm;
    if (strippedRef && targetIds.has(strippedRef)) {
      setMatched(je.id, 1);
      continue;
    }

    if (
      je.category === 'Sales' ||
      je.category === 'Collection' ||
      je.category === 'Reversal' ||
      je.category === 'Advance'
    ) {
      const desc = je.description || '';
      const allocInfo = extractAllocatedAmountForTargets(desc, targetIds);
      if (allocInfo) {
        setMatched(je.id, allocInfo.matchedAmount / allocInfo.totalAmount);
        continue;
      }
      // Do not falsely attribute an unrelated multi-order Due Collection to this order
      if (desc.toLowerCase().includes('applied to ')) {
        continue;
      }
      for (const tid of targetIds) {
        if (containsWholeToken(desc, tid)) {
          setMatched(je.id, 1);
          break;
        }
      }
    }
  }

  // Pass 2: transitive closure over reversals (both reversesEntryId and REV-<jeId> references)
  let changed = true;
  while (changed) {
    changed = false;
    for (const je of journalEntries) {
      const currentScale = matchedScale.get(je.id);
      const refNorm = (je.reference || '').trim().toLowerCase();
      const revTargetFromRef = refNorm.startsWith('rev-')
        ? jeByIdLower.get(refNorm.slice(4))
        : undefined;
      const revTargetFromField = je.reversesEntryId
        ? jeById.get(je.reversesEntryId)
        : undefined;

      for (const parent of [revTargetFromField, revTargetFromRef]) {
        if (!parent) continue;
        const parentScale = matchedScale.get(parent.id);
        if (parentScale !== undefined && (currentScale === undefined || currentScale < parentScale)) {
          matchedScale.set(je.id, parentScale);
          changed = true;
        } else if (
          currentScale !== undefined &&
          (parentScale === undefined || parentScale < currentScale)
        ) {
          matchedScale.set(parent.id, currentScale);
          changed = true;
        }
      }
    }
  }

  const revNetMap = new Map<string, { accountName: string; netCredit: number }>();
  const arNetMap = new Map<string, { accountName: string; netDebit: number }>();
  const cashNetMap = new Map<string, { accountName: string; netDebit: number }>();
  const otherNetMap = new Map<string, { accountName: string; netDebit: number }>();

  let netAdvanceDebit = 0;
  let alreadyReversedRevenue = 0;
  let alreadyReversedReceivable = 0;
  let alreadyReversedCash = 0;
  let alreadyReversedAdvance = 0;

  for (const [jeId, scale] of matchedScale.entries()) {
    const je = jeById.get(jeId);
    if (!je || scale <= 0) continue;

    for (const line of je.lines) {
      const dr = line.debit * scale;
      const cr = line.credit * scale;
      const accName = accByCode.get(line.accountCode)?.name || line.accountName || line.accountCode;

      if (revCodes.has(line.accountCode)) {
        const cur = revNetMap.get(line.accountCode) || { accountName: accName, netCredit: 0 };
        cur.netCredit += cr - dr;
        revNetMap.set(line.accountCode, cur);
        if (dr > 0) alreadyReversedRevenue += dr;
      } else if (isArCode(line.accountCode)) {
        const cur = arNetMap.get(line.accountCode) || { accountName: accName, netDebit: 0 };
        cur.netDebit += dr - cr;
        arNetMap.set(line.accountCode, cur);
        if (je.category === 'Reversal' && cr > 0) alreadyReversedReceivable += cr;
      } else if (moneyCodes.has(line.accountCode)) {
        const cur = cashNetMap.get(line.accountCode) || { accountName: accName, netDebit: 0 };
        cur.netDebit += dr - cr;
        cashNetMap.set(line.accountCode, cur);
        if (cr > 0) alreadyReversedCash += cr;
      } else if (isAdvCode(line.accountCode)) {
        netAdvanceDebit += dr - cr;
        if (cr > 0) alreadyReversedAdvance += cr;
      } else {
        const cur = otherNetMap.get(line.accountCode) || { accountName: accName, netDebit: 0 };
        cur.netDebit += dr - cr;
        otherNetMap.set(line.accountCode, cur);
      }
    }
  }

  const revenueByAccount = Array.from(revNetMap.entries())
    .map(([accountCode, v]) => ({
      accountCode,
      accountName: v.accountName,
      netCredit: roundMoney2(v.netCredit),
    }))
    .filter((x) => Math.abs(x.netCredit) >= 0.01);

  const receivableByAccount = Array.from(arNetMap.entries())
    .map(([accountCode, v]) => ({
      accountCode,
      accountName: v.accountName,
      netDebit: roundMoney2(v.netDebit),
    }))
    .filter((x) => Math.abs(x.netDebit) >= 0.01);

  const cashByAccount = Array.from(cashNetMap.entries())
    .map(([accountCode, v]) => ({
      accountCode,
      accountName: v.accountName,
      netDebit: roundMoney2(v.netDebit),
    }))
    .filter((x) => Math.abs(x.netDebit) >= 0.01);

  const otherByAccount = Array.from(otherNetMap.entries())
    .map(([accountCode, v]) => ({
      accountCode,
      accountName: v.accountName,
      netDebit: roundMoney2(v.netDebit),
    }))
    .filter((x) => Math.abs(x.netDebit) >= 0.01);

  const netRevenueCredit = roundMoney2(
    revenueByAccount.reduce((s, r) => s + r.netCredit, 0)
  );
  const netReceivableDebit = roundMoney2(
    receivableByAccount.reduce((s, r) => s + r.netDebit, 0)
  );
  const netCashDebit = roundMoney2(
    cashByAccount.reduce((s, r) => s + r.netDebit, 0)
  );
  const cleanAdvanceDebit = roundMoney2(netAdvanceDebit);

  return {
    hasLinkedJournals: matchedScale.size > 0,
    linkedJournalIds: Array.from(matchedScale.keys()),
    netRevenueCredit,
    netReceivableDebit,
    netCashDebit,
    netAdvanceDebit: Math.abs(cleanAdvanceDebit) >= 0.01 ? cleanAdvanceDebit : 0,
    alreadyReversedRevenue: roundMoney2(alreadyReversedRevenue),
    alreadyReversedReceivable: roundMoney2(alreadyReversedReceivable),
    alreadyReversedCash: roundMoney2(alreadyReversedCash),
    alreadyReversedAdvance: roundMoney2(alreadyReversedAdvance),
    revenueByAccount,
    receivableByAccount,
    cashByAccount,
    otherByAccount,
  };
}

export interface OrderCancellationPlan {
  ok: boolean;
  error?: string;
  updatedOrder?: Order;
  updatedInvoice?: Invoice;
  updatedCustomer?: Customer;
  reversingJournal?: JournalEntry;
  origDue: number;
  cashPaid: number;
  advanceApplied: number;
  refundAmount: number;
  advanceReturned: number;
  alreadyFullyReversed?: boolean;
  alreadyReversedRevenue?: number;
  alreadyReversedReceivable?: number;
  alreadyReversedCash?: number;
  alreadyReversedAdvance?: number;
}

export function buildOrderCancellationPlan(params: {
  order: Order;
  invoice?: Invoice;
  customer?: Customer;
  accounts: Account[];
  journalEntries?: JournalEntry[];
  journalId: string;
  cancelDateIso: string;
  reason: string;
  refundMode: 'refund' | 'advance';
  refundAccountCode?: string;
  refundSplits?: Array<{ accountCode: string; amount: number }>;
  userName: string;
}): OrderCancellationPlan {
  const {
    order,
    invoice,
    customer,
    accounts,
    journalEntries,
    journalId,
    cancelDateIso,
    reason,
    refundMode,
    refundAccountCode,
    refundSplits,
    userName,
  } = params;

  if (isCancelledOrder(order)) {
    return {
      ok: false,
      error: `Order ${order.id} is already cancelled.`,
      origDue: 0,
      cashPaid: 0,
      advanceApplied: 0,
      refundAmount: 0,
      advanceReturned: 0,
    };
  }
  if (order.isOpening) {
    return {
      ok: false,
      error: `Opening balance order ${order.id} cannot be cancelled here. Adjust Opening Balance instead.`,
      origDue: 0,
      cashPaid: 0,
      advanceApplied: 0,
      refundAmount: 0,
      advanceReturned: 0,
    };
  }

  const revAcc = accounts.find((a) => a.code === '4010');
  const arAcc = accounts.find((a) => a.code === '1100');
  const advAcc = accounts.find((a) => a.code === '2100');

  const ledgerPos = Array.isArray(journalEntries)
    ? computeOrderLedgerPosition({
        order,
        invoice,
        accounts,
        journalEntries,
      })
    : null;

  let origDue = 0;
  let advanceApplied = 0;
  let cashPaid = 0;
  let refundAmount = 0;
  let advanceReturned = 0;
  let effectiveRefundMode: 'refund' | 'advance' | 'none' = 'none';
  let reversingJournal: JournalEntry | undefined;
  let alreadyFullyReversed = false;

  const cleanReason = reason.trim() || 'Order cancelled';

  if (ledgerPos) {
    // Ledger-aware path: reverse ONLY what is still unreversed across order/invoice journals.
    const revEntries = ledgerPos.revenueByAccount;
    const arEntries = ledgerPos.receivableByAccount;
    const cashEntries = ledgerPos.cashByAccount;
    const otherEntries = ledgerPos.otherByAccount;
    const netAdvDebit = ledgerPos.netAdvanceDebit;

    origDue = ledgerPos.netReceivableDebit;
    advanceApplied = Math.max(0, netAdvDebit);
    cashPaid = Math.max(0, ledgerPos.netCashDebit);

    const hasAnythingToReverse =
      revEntries.length > 0 ||
      arEntries.length > 0 ||
      cashEntries.length > 0 ||
      otherEntries.length > 0 ||
      Math.abs(netAdvDebit) >= 0.01;

    alreadyFullyReversed = ledgerPos.hasLinkedJournals && !hasAnythingToReverse;

    effectiveRefundMode = cashPaid > 0 ? refundMode : 'none';
    refundAmount = effectiveRefundMode === 'refund' ? cashPaid : 0;
    advanceReturned = roundMoney2(
      advanceApplied + (effectiveRefundMode === 'advance' ? cashPaid : 0)
    );

    if (hasAnythingToReverse) {
      const jeLines: JournalLine[] = [];

      // 1. Reverse remaining Revenue (normally netCredit > 0 -> Dr Revenue)
      for (const r of revEntries) {
        if (r.netCredit > 0) {
          jeLines.push({
            accountCode: r.accountCode,
            accountName: r.accountName,
            debit: r.netCredit,
            credit: 0,
          });
        } else if (r.netCredit < 0) {
          jeLines.push({
            accountCode: r.accountCode,
            accountName: r.accountName,
            debit: 0,
            credit: roundMoney2(-r.netCredit),
          });
        }
      }

      // 2. Reverse remaining Receivable (normally netDebit > 0 -> Cr AR)
      for (const ar of arEntries) {
        if (ar.netDebit > 0) {
          jeLines.push({
            accountCode: ar.accountCode,
            accountName: ar.accountName,
            debit: 0,
            credit: ar.netDebit,
          });
        } else if (ar.netDebit < 0) {
          jeLines.push({
            accountCode: ar.accountCode,
            accountName: ar.accountName,
            debit: roundMoney2(-ar.netDebit),
            credit: 0,
          });
        }
      }

      // 3. Reverse remaining Customer Advance (positive netDebit = advance applied on order -> return via Cr 2100;
      //    negative netDebit = advance over-returned -> Dr 2100 to balance)
      const advCreditTotal =
        effectiveRefundMode === 'advance'
          ? roundMoney2(netAdvDebit + cashPaid)
          : roundMoney2(netAdvDebit);
      if (Math.abs(advCreditTotal) >= 0.01) {
        if (!advAcc) {
          return {
            ok: false,
            error: 'Customer Advances account (2100) is missing from Chart of Accounts.',
            origDue,
            cashPaid,
            advanceApplied,
            refundAmount,
            advanceReturned,
            alreadyFullyReversed,
            alreadyReversedRevenue: ledgerPos.alreadyReversedRevenue,
            alreadyReversedReceivable: ledgerPos.alreadyReversedReceivable,
            alreadyReversedCash: ledgerPos.alreadyReversedCash,
            alreadyReversedAdvance: ledgerPos.alreadyReversedAdvance,
          };
        }
        if (advCreditTotal > 0) {
          jeLines.push({
            accountCode: advAcc.code,
            accountName: advAcc.name,
            debit: 0,
            credit: advCreditTotal,
          });
        } else {
          jeLines.push({
            accountCode: advAcc.code,
            accountName: advAcc.name,
            debit: roundMoney2(-advCreditTotal),
            credit: 0,
          });
        }
      }

      // 4. Reverse remaining Cash / Bank (never refund money already reversed!)
      if (refundAmount > 0) {
        const hasExplicitSplits = Array.isArray(refundSplits) && refundSplits.some((s) => Number(s.amount) > 0);
        if (hasExplicitSplits) {
          const fallbackAccCode =
            refundAccountCode ||
            cashEntries.find((c) => c.netDebit > 0)?.accountCode ||
            order.paymentSplits?.[0]?.accountCode ||
            accounts.find((a) => isMoneySourceAccount(a))?.code ||
            '1010';
          const normalizedRefundSplits = normalizePaymentSplits({
            accounts,
            paymentSplits: refundSplits,
            fallbackAccountCode: fallbackAccCode,
            fallbackAmount: refundAmount,
            capTotal: refundAmount,
          });
          const splitSum = roundMoney2(normalizedRefundSplits.reduce((s, sp) => s + sp.amount, 0));
          if (Math.abs(splitSum - refundAmount) > 0.01) {
            const payAcc =
              accounts.find((a) => a.code === fallbackAccCode) ||
              accounts.find((a) => isMoneySourceAccount(a));
            if (!payAcc) {
              return {
                ok: false,
                error: 'No valid cash or bank account found for refund.',
                origDue,
                cashPaid,
                advanceApplied,
                refundAmount,
                advanceReturned,
                alreadyFullyReversed,
              };
            }
            jeLines.push({
              accountCode: payAcc.code,
              accountName: payAcc.name,
              debit: 0,
              credit: refundAmount,
            });
          } else {
            for (const sp of normalizedRefundSplits) {
              if (sp.amount > 0) {
                jeLines.push({
                  accountCode: sp.accountCode,
                  accountName: sp.accountName || sp.accountCode,
                  debit: 0,
                  credit: sp.amount,
                });
              }
            }
          }
        } else if (cashEntries.every((c) => c.netDebit >= 0)) {
          // Default to refunding back to the exact money account(s) that still hold the unreversed cash
          let remainingToCredit = refundAmount;
          for (const c of cashEntries) {
            if (c.netDebit <= 0 || remainingToCredit <= 0) continue;
            const amt = roundMoney2(Math.min(c.netDebit, remainingToCredit));
            if (amt > 0) {
              jeLines.push({
                accountCode: c.accountCode,
                accountName: c.accountName,
                debit: 0,
                credit: amt,
              });
              remainingToCredit = roundMoney2(remainingToCredit - amt);
            }
          }
          if (remainingToCredit > 0.009) {
            const payAcc =
              accounts.find((a) => a.code === refundAccountCode) ||
              accounts.find((a) => isMoneySourceAccount(a));
            if (payAcc) {
              jeLines.push({
                accountCode: payAcc.code,
                accountName: payAcc.name,
                debit: 0,
                credit: remainingToCredit,
              });
            }
          }
        } else {
          // Mixed positive/negative cash accounts: reverse each account to net zero
          for (const c of cashEntries) {
            if (c.netDebit > 0) {
              jeLines.push({
                accountCode: c.accountCode,
                accountName: c.accountName,
                debit: 0,
                credit: c.netDebit,
              });
            } else if (c.netDebit < 0) {
              jeLines.push({
                accountCode: c.accountCode,
                accountName: c.accountName,
                debit: roundMoney2(-c.netDebit),
                credit: 0,
              });
            }
          }
        }
      } else if (effectiveRefundMode === 'advance' && cashEntries.some((c) => c.netDebit < 0)) {
        // Balance any negative cash account residual while keeping net cash positive in advance
        const negTotal = roundMoney2(
          cashEntries.filter((c) => c.netDebit < 0).reduce((s, c) => s + -c.netDebit, 0)
        );
        for (const c of cashEntries) {
          if (c.netDebit < 0) {
            jeLines.push({
              accountCode: c.accountCode,
              accountName: c.accountName,
              debit: roundMoney2(-c.netDebit),
              credit: 0,
            });
          }
        }
        // Offset the gross positive cash that moved into advance
        const posTotal = roundMoney2(cashPaid + negTotal);
        if (advAcc && negTotal > 0 && posTotal > cashPaid) {
          const existingAdvIdx = jeLines.findIndex((l) => l.accountCode === advAcc.code && l.credit > 0);
          if (existingAdvIdx >= 0) {
            jeLines[existingAdvIdx] = {
              ...jeLines[existingAdvIdx],
              credit: roundMoney2(jeLines[existingAdvIdx].credit + negTotal),
            };
          } else {
            jeLines.push({
              accountCode: advAcc.code,
              accountName: advAcc.name,
              debit: 0,
              credit: negTotal,
            });
          }
        }
      } else if (ledgerPos.netCashDebit < 0) {
        // Over-reversed/over-refunded cash: do NOT refund again; debit back only the excess to zero
        for (const c of cashEntries) {
          if (c.netDebit > 0) {
            jeLines.push({
              accountCode: c.accountCode,
              accountName: c.accountName,
              debit: 0,
              credit: c.netDebit,
            });
          } else if (c.netDebit < 0) {
            jeLines.push({
              accountCode: c.accountCode,
              accountName: c.accountName,
              debit: roundMoney2(-c.netDebit),
              credit: 0,
            });
          }
        }
      }

      // 5. Reverse any remaining miscellaneous accounts so the entry always balances
      for (const o of otherEntries) {
        if (o.netDebit > 0) {
          jeLines.push({
            accountCode: o.accountCode,
            accountName: o.accountName,
            debit: 0,
            credit: o.netDebit,
          });
        } else if (o.netDebit < 0) {
          jeLines.push({
            accountCode: o.accountCode,
            accountName: o.accountName,
            debit: roundMoney2(-o.netDebit),
            credit: 0,
          });
        }
      }

      if (jeLines.length >= 2) {
        const modeDesc =
          cashPaid > 0
            ? effectiveRefundMode === 'refund'
              ? `Refunded ${refundAmount}`
              : `Kept ${cashPaid} as advance`
            : ledgerPos.alreadyReversedCash > 0 || ledgerPos.alreadyReversedRevenue > 0
              ? 'Reversed remaining unreversed ledger balance'
              : 'Unpaid order voided';

        reversingJournal = buildJournalEntry({
          id: journalId,
          date: cancelDateIso,
          reference: `REV-${order.id}`,
          description: `Order cancellation ${order.id} (${order.customerName}) · ${modeDesc} · ${cleanReason}`,
          category: 'Reversal',
          createdBy: userName,
          lines: jeLines,
        });
      }
    }
  } else {
    // Legacy fallback when journalEntries are not supplied
    const totalAmount = Math.max(0, roundMoney2(order.totalAmount || 0));
    const totalPaid = Math.min(totalAmount, Math.max(0, roundMoney2(order.paidAmount || 0)));
    origDue = roundMoney2(Math.max(0, totalAmount - totalPaid));
    advanceApplied = Math.min(totalPaid, Math.max(0, roundMoney2(order.advanceAppliedAmount || 0)));
    cashPaid = roundMoney2(Math.max(0, totalPaid - advanceApplied));

    effectiveRefundMode = cashPaid > 0 ? refundMode : 'none';
    refundAmount = effectiveRefundMode === 'refund' ? cashPaid : 0;
    advanceReturned = roundMoney2(
      advanceApplied + (effectiveRefundMode === 'advance' ? cashPaid : 0)
    );

    if (totalAmount > 0 && revAcc) {
      const jeLines: JournalLine[] = [
        {
          accountCode: revAcc.code,
          accountName: revAcc.name,
          debit: totalAmount,
          credit: 0,
        },
      ];

      if (origDue > 0 && arAcc) {
        jeLines.push({
          accountCode: arAcc.code,
          accountName: arAcc.name,
          debit: 0,
          credit: origDue,
        });
      }

      if (advanceReturned > 0) {
        if (!advAcc) {
          return {
            ok: false,
            error: 'Customer Advances account (2100) is missing from Chart of Accounts.',
            origDue,
            cashPaid,
            advanceApplied,
            refundAmount,
            advanceReturned,
          };
        }
        jeLines.push({
          accountCode: advAcc.code,
          accountName: advAcc.name,
          debit: 0,
          credit: advanceReturned,
        });
      }

      if (refundAmount > 0) {
        const fallbackAccCode =
          refundAccountCode ||
          order.paymentSplits?.[0]?.accountCode ||
          accounts.find((a) => isMoneySourceAccount(a))?.code ||
          '1010';
        const normalizedRefundSplits = normalizePaymentSplits({
          accounts,
          paymentSplits: refundSplits,
          fallbackAccountCode: fallbackAccCode,
          fallbackAmount: refundAmount,
          capTotal: refundAmount,
        });
        const splitSum = roundMoney2(normalizedRefundSplits.reduce((s, sp) => s + sp.amount, 0));
        if (Math.abs(splitSum - refundAmount) > 0.01) {
          const payAcc =
            accounts.find((a) => a.code === fallbackAccCode) ||
            accounts.find((a) => isMoneySourceAccount(a));
          if (!payAcc) {
            return {
              ok: false,
              error: 'No valid cash or bank account found for refund.',
              origDue,
              cashPaid,
              advanceApplied,
              refundAmount,
              advanceReturned,
            };
          }
          jeLines.push({
            accountCode: payAcc.code,
            accountName: payAcc.name,
            debit: 0,
            credit: refundAmount,
          });
        } else {
          for (const sp of normalizedRefundSplits) {
            if (sp.amount > 0) {
              jeLines.push({
                accountCode: sp.accountCode,
                accountName: sp.accountName || sp.accountCode,
                debit: 0,
                credit: sp.amount,
              });
            }
          }
        }
      }

      const modeDesc =
        cashPaid > 0
          ? effectiveRefundMode === 'refund'
            ? `Refunded ${refundAmount}`
            : `Kept ${cashPaid} as advance`
          : 'Unpaid order voided';

      reversingJournal = buildJournalEntry({
        id: journalId,
        date: cancelDateIso,
        reference: `REV-${order.id}`,
        description: `Order cancellation ${order.id} (${order.customerName}) · ${modeDesc} · ${cleanReason}`,
        category: 'Reversal',
        createdBy: userName,
        lines: jeLines,
      });
    }
  }

  const updatedOrder: Order = {
    ...order,
    stage: 'Cancelled',
    cancelledAt: cancelDateIso,
    cancelReason: cleanReason,
    cancelledRefundMode: effectiveRefundMode,
    cancelledRefundAmount: refundAmount,
    cancelledAdvanceReturned: advanceReturned,
    stageHistory: [
      ...order.stageHistory,
      {
        stage: 'Cancelled',
        timestamp: cancelDateIso,
        user: userName,
        note: alreadyFullyReversed
          ? `${cleanReason} · Already reversed in ledger (no duplicate reversal posted)`
          : cashPaid > 0
            ? `${cleanReason} · Paid ${effectiveRefundMode === 'refund' ? `refunded (${refundAmount})` : `kept as advance (${cashPaid})`}`
            : cleanReason,
      },
    ],
  };

  const updatedInvoice: Invoice | undefined = invoice
    ? {
        ...invoice,
        status: 'Voided',
        voidedAt: cancelDateIso,
        voidReason: cleanReason,
        dueAmount: 0,
        updatedAt: new Date().toISOString(),
      }
    : undefined;

  const updatedCustomer: Customer | undefined = customer
    ? {
        ...customer,
        outstandingBalance: Math.max(
          0,
          roundMoney2(customer.outstandingBalance - origDue)
        ),
        advanceBalance: roundMoney2(customer.advanceBalance + advanceReturned),
      }
    : undefined;

  return {
    ok: true,
    updatedOrder,
    updatedInvoice,
    updatedCustomer,
    reversingJournal,
    origDue,
    cashPaid,
    advanceApplied,
    refundAmount,
    advanceReturned,
    alreadyFullyReversed,
    alreadyReversedRevenue: ledgerPos?.alreadyReversedRevenue,
    alreadyReversedReceivable: ledgerPos?.alreadyReversedReceivable,
    alreadyReversedCash: ledgerPos?.alreadyReversedCash,
    alreadyReversedAdvance: ledgerPos?.alreadyReversedAdvance,
  };
}

export interface DueAllocationInput {
  orderId?: string;
  invoiceId?: string;
  amount: number;
}

export interface DueAllocationResult {
  orders: Order[];
  invoices: Invoice[];
  appliedToOrders: Array<{ orderId: string; invoiceId?: string; amount: number }>;
  appliedToInvoices: Array<{ invoiceId: string; amount: number }>;
  appliedToOpeningDue: number;
  appliedTotal: number;
  unallocatedAmount: number;
  summaryText: string;
}

export function allocateCustomerDueCollection(params: {
  customerId: string;
  customerOutstandingBalance: number;
  amount: number;
  orders: Order[];
  invoices: Invoice[];
  splits: PaymentSplit[];
  allocations?: DueAllocationInput[];
}): DueAllocationResult {
  const {
    customerId,
    customerOutstandingBalance,
    amount,
    orders,
    invoices,
    splits,
    allocations,
  } = params;

  const targetTotal = Math.max(0, Number(amount.toFixed(2)));
  if (targetTotal <= 0) {
    return {
      orders,
      invoices,
      appliedToOrders: [],
      appliedToInvoices: [],
      appliedToOpeningDue: 0,
      appliedTotal: 0,
      unallocatedAmount: 0,
      summaryText: '',
    };
  }

  const orderUpdates = new Map<string, Order>();
  const invoiceUpdates = new Map<string, Invoice>();
  const appliedToOrders: Array<{ orderId: string; invoiceId?: string; amount: number }> = [];
  const appliedToInvoices: Array<{ invoiceId: string; amount: number }> = [];
  const nowIso = new Date().toISOString();

  const applyToOrder = (ord: Order, rawAmt: number): number => {
    if (isCancelledOrder(ord) || ord.isOpening || ord.customerId !== customerId) return 0;
    const currentDue = Math.max(0, Number((ord.totalAmount - ord.paidAmount).toFixed(2)));
    const apply = Math.min(currentDue, Math.max(0, Number(rawAmt.toFixed(2))));
    if (apply <= 0) return 0;

    const combinedSplits = [...(ord.paymentSplits || []), ...splits.map((s) => ({ ...s }))];
    const nextPaid = Number((ord.paidAmount + apply).toFixed(2));
    const nextOrd: Order = {
      ...ord,
      paidAmount: nextPaid,
      paymentSplits: combinedSplits,
    };
    orderUpdates.set(ord.id, nextOrd);
    appliedToOrders.push({ orderId: ord.id, invoiceId: ord.invoiceId, amount: apply });

    for (const inv of invoices) {
      if (inv.isCorporate || isVoidedInvoice(inv)) continue;
      if (inv.orderId === ord.id || (ord.invoiceId && inv.id === ord.invoiceId)) {
        const nextInvPaid = Number((inv.paidAmount + apply).toFixed(2));
        const nextInvDue = Math.max(0, Number((inv.grandTotal - nextInvPaid).toFixed(2)));
        invoiceUpdates.set(inv.id, {
          ...inv,
          paidAmount: nextInvPaid,
          dueAmount: nextInvDue,
          paymentMode: derivePaymentModeLabel(nextInvPaid, inv.grandTotal, combinedSplits),
          updatedAt: nowIso,
        });
      }
    }
    return apply;
  };

  const applyToStandaloneInvoice = (inv: Invoice, rawAmt: number): number => {
    if (inv.isCorporate || inv.orderId || isVoidedInvoice(inv) || inv.isOpening || inv.customerId !== customerId) {
      return 0;
    }
    const currentDue = Math.max(0, Number((inv.dueAmount ?? inv.grandTotal - inv.paidAmount).toFixed(2)));
    const apply = Math.min(currentDue, Math.max(0, Number(rawAmt.toFixed(2))));
    if (apply <= 0) return 0;

    const nextPaid = Number((inv.paidAmount + apply).toFixed(2));
    const nextDue = Math.max(0, Number((inv.grandTotal - nextPaid).toFixed(2)));
    invoiceUpdates.set(inv.id, {
      ...inv,
      paidAmount: nextPaid,
      dueAmount: nextDue,
      paymentMode: derivePaymentModeLabel(nextPaid, inv.grandTotal, splits),
      updatedAt: nowIso,
    });
    appliedToInvoices.push({ invoiceId: inv.id, amount: apply });
    return apply;
  };

  let remaining = targetTotal;

  if (allocations && allocations.length > 0) {
    for (const alloc of allocations) {
      if (remaining <= 0) break;
      const requested = Math.min(remaining, Math.max(0, Number(alloc.amount) || 0));
      if (requested <= 0) continue;

      if (alloc.orderId) {
        const ord = orders.find((o) => o.id === alloc.orderId);
        if (ord) {
          const used = applyToOrder(ord, requested);
          remaining = Number((remaining - used).toFixed(2));
        }
      } else if (alloc.invoiceId) {
        const inv = invoices.find((i) => i.id === alloc.invoiceId);
        if (inv) {
          if (inv.orderId) {
            const ord = orders.find((o) => o.id === inv.orderId);
            if (ord) {
              const used = applyToOrder(ord, requested);
              remaining = Number((remaining - used).toFixed(2));
            }
          } else {
            const used = applyToStandaloneInvoice(inv, requested);
            remaining = Number((remaining - used).toFixed(2));
          }
        }
      }
    }
  } else {
    // Default FIFO oldest-first across unpaid non-cancelled orders & standalone non-voided invoices
    const unpaidOrders = orders
      .filter(
        (o) =>
          o.customerId === customerId &&
          !o.isOpening &&
          !isCancelledOrder(o) &&
          o.totalAmount - o.paidAmount > 0.009
      )
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    for (const ord of unpaidOrders) {
      if (remaining <= 0) break;
      const used = applyToOrder(ord, remaining);
      remaining = Number((remaining - used).toFixed(2));
    }

    const unpaidStandaloneInvoices = invoices
      .filter(
        (inv) =>
          inv.customerId === customerId &&
          !inv.isCorporate &&
          !inv.orderId &&
          !inv.isOpening &&
          !isVoidedInvoice(inv) &&
          inv.dueAmount > 0.009
      )
      .sort((a, b) => new Date(a.issuedAt).getTime() - new Date(b.issuedAt).getTime());

    for (const inv of unpaidStandaloneInvoices) {
      if (remaining <= 0) break;
      const used = applyToStandaloneInvoice(inv, remaining);
      remaining = Number((remaining - used).toFixed(2));
    }
  }

  // Any remaining unlinked opening balance due may also absorb the residual (only if customer actually has that due)
  const appliedToDocs = Number((targetTotal - remaining).toFixed(2));
  const openingOrderDue = orders
    .filter((o) => o.customerId === customerId && o.isOpening && !isCancelledOrder(o))
    .reduce((s, o) => s + Math.max(0, o.totalAmount - o.paidAmount), 0);
  const openingInvDue = invoices
    .filter((inv) => inv.customerId === customerId && !inv.isCorporate && !inv.orderId && inv.isOpening && !isVoidedInvoice(inv))
    .reduce((s, inv) => s + Math.max(0, inv.dueAmount), 0);
  const maxUnlinkedDue = Math.max(
    0,
    Number((customerOutstandingBalance - appliedToDocs).toFixed(2)),
    Number((openingOrderDue + openingInvDue).toFixed(2))
  );
  const hasExplicitAllocations = Boolean(allocations && allocations.length > 0);
  const appliedToOpeningDue = hasExplicitAllocations
    ? 0
    : Number(Math.min(remaining, maxUnlinkedDue).toFixed(2));
  remaining = Number((remaining - appliedToOpeningDue).toFixed(2));

  const appliedTotal = Number((appliedToDocs + appliedToOpeningDue).toFixed(2));
  const parts: string[] = [];
  for (const a of appliedToOrders) {
    parts.push(`${a.orderId}${a.invoiceId ? `/${a.invoiceId}` : ''}: ${a.amount}`);
  }
  for (const a of appliedToInvoices) {
    parts.push(`${a.invoiceId}: ${a.amount}`);
  }
  if (appliedToOpeningDue > 0) {
    parts.push(`Opening Due: ${appliedToOpeningDue}`);
  }

  return {
    orders: orderUpdates.size > 0 ? orders.map((o) => orderUpdates.get(o.id) || o) : orders,
    invoices: invoiceUpdates.size > 0 ? invoices.map((i) => invoiceUpdates.get(i.id) || i) : invoices,
    appliedToOrders,
    appliedToInvoices,
    appliedToOpeningDue,
    appliedTotal,
    unallocatedAmount: Math.max(0, remaining),
    summaryText: parts.join(', '),
  };
}

export interface PayrollPostingResult {
  ok: boolean;
  error?: string;
  journalEntry?: JournalEntry;
  netPaid: number;
  advanceDelta: number;
  advanceRecovered: number;
  expenseAmount: number;
}

export function buildPayrollPosting(params: {
  accounts: Account[];
  employee: Pick<Employee, 'id' | 'name' | 'advanceBalance'>;
  type: PayrollRecord['type'];
  grossAmount: number;
  deductionAmount: number;
  paymentAccountCode: string;
  journalId: string;
  dateIso: string;
  reference: string;
  createdBy: string;
  note?: string;
}): PayrollPostingResult {
  const {
    accounts,
    employee,
    type,
    grossAmount,
    deductionAmount,
    paymentAccountCode,
    journalId,
    dateIso,
    reference,
    createdBy,
    note,
  } = params;

  const gross = Math.max(0, Number(grossAmount) || 0);
  const ded = Math.max(0, Number(deductionAmount) || 0);
  const netPaid = Math.max(0, Number((gross - ded).toFixed(2)));
  const payAcc = accounts.find((a) => a.code === paymentAccountCode);
  if (!payAcc) {
    return {
      ok: false,
      error: `Payment account (${paymentAccountCode}) not found.`,
      netPaid,
      advanceDelta: 0,
      advanceRecovered: 0,
      expenseAmount: 0,
    };
  }

  const advAcc = accounts.find((a) => a.code === '1400') || {
    code: '1400',
    name: 'Staff Advances Receivable',
  };
  const salaryExpAcc = accounts.find((a) => a.code === '5020');

  if (type === 'Advance') {
    if (netPaid <= 0) {
      return {
        ok: true,
        journalEntry: undefined,
        netPaid: 0,
        advanceDelta: 0,
        advanceRecovered: 0,
        expenseAmount: 0,
      };
    }
    const je = buildJournalEntry({
      id: journalId,
      date: dateIso,
      reference,
      description: `Staff Advance (Receivable): ${employee.name}${note ? ` · ${note}` : ''}`,
      category: 'Payroll',
      createdBy,
      lines: [
        { accountCode: advAcc.code, accountName: advAcc.name, debit: netPaid, credit: 0 },
        { accountCode: payAcc.code, accountName: payAcc.name, debit: 0, credit: netPaid },
      ],
    });
    return {
      ok: true,
      journalEntry: je,
      netPaid,
      advanceDelta: netPaid,
      advanceRecovered: 0,
      expenseAmount: 0,
    };
  }

  if (!salaryExpAcc) {
    return {
      ok: false,
      error: 'Salary Expense account (5020) not found in Chart of Accounts.',
      netPaid,
      advanceDelta: 0,
      advanceRecovered: 0,
      expenseAmount: 0,
    };
  }

  const clampedDed = Math.min(gross, ded);
  const advanceRecovered = Number(
    Math.min(Math.max(0, employee.advanceBalance || 0), clampedDed).toFixed(2)
  );
  const otherDeduction = Number(Math.max(0, clampedDed - advanceRecovered).toFixed(2));
  const expenseAmount = Number(Math.max(0, gross - otherDeduction).toFixed(2));

  const jeLines: JournalLine[] = [];
  if (expenseAmount > 0) {
    jeLines.push({
      accountCode: salaryExpAcc.code,
      accountName: salaryExpAcc.name,
      debit: expenseAmount,
      credit: 0,
    });
  }
  if (advanceRecovered > 0) {
    jeLines.push({
      accountCode: advAcc.code,
      accountName: advAcc.name,
      debit: 0,
      credit: advanceRecovered,
    });
  }
  if (netPaid > 0) {
    jeLines.push({
      accountCode: payAcc.code,
      accountName: payAcc.name,
      debit: 0,
      credit: netPaid,
    });
  }

  const je =
    jeLines.length >= 2
      ? buildJournalEntry({
          id: journalId,
          date: dateIso,
          reference,
          description: `Payroll (${type}): ${employee.name}${
            advanceRecovered > 0 ? ` · Adv recovered ${advanceRecovered}` : ''
          }`,
          category: 'Payroll',
          createdBy,
          lines: jeLines,
        })
      : undefined;

  return {
    ok: true,
    journalEntry: je,
    netPaid,
    advanceDelta: -advanceRecovered,
    advanceRecovered,
    expenseAmount,
  };
}

export type AccountingMismatchSeverity = 'high' | 'medium' | 'low';

export interface AccountingMismatchItem {
  id: string;
  category:
    | 'Unbalanced Journal'
    | 'Account Balance Drift'
    | 'Customer Due Mismatch'
    | 'Corporate Due Mismatch'
    | 'Order / Invoice Mismatch'
    | 'Cancelled Order Issue'
    | 'Staff Advance / Payroll'
    | 'Corporate Billing Link'
    | 'Revenue vs P&L Drift';
  severity: AccountingMismatchSeverity;
  recordId: string;
  summary: string;
  expected?: number;
  actual?: number;
  difference?: number;
}

export interface AccountingMismatchReportResult {
  items: AccountingMismatchItem[];
  counts: { high: number; medium: number; low: number; total: number };
  checkedAt: string;
}

/**
 * Pure, read-only audit of existing accounting records. Never mutates state.
 */
export function auditAccountingMismatches(state: ErpState): AccountingMismatchReportResult {
  const items: AccountingMismatchItem[] = [];

  // 1. Unbalanced journals
  for (const je of state.journalEntries) {
    const dr = Number(je.lines.reduce((s, l) => s + Number(l.debit || 0), 0).toFixed(2));
    const cr = Number(je.lines.reduce((s, l) => s + Number(l.credit || 0), 0).toFixed(2));
    const diff = Number((dr - cr).toFixed(2));
    if (Math.abs(diff) > 0.01) {
      items.push({
        id: `unbal-${je.id}`,
        category: 'Unbalanced Journal',
        severity: 'high',
        recordId: je.id,
        summary: `Journal ${je.id} (${je.description}) debits (${dr}) do not equal credits (${cr}).`,
        expected: dr,
        actual: cr,
        difference: diff,
      });
    }
  }

  // 2. Stored account balances vs recalculated from journals
  const recalcAccounts = recalculateAccountBalancesFromJournals(state.accounts, state.journalEntries);
  const recalcByCode = new Map(recalcAccounts.map((a) => [a.code, a.balance]));
  for (const acc of state.accounts) {
    const expected = recalcByCode.get(acc.code) ?? 0;
    const diff = Number((acc.balance - expected).toFixed(2));
    if (Math.abs(diff) > 0.01) {
      items.push({
        id: `acc-drift-${acc.code}`,
        category: 'Account Balance Drift',
        severity: 'high',
        recordId: acc.code,
        summary: `Account ${acc.code} (${acc.name}) stored balance differs from recalculated ledger balance.`,
        expected,
        actual: acc.balance,
        difference: diff,
      });
    }
  }

  // 3. Order vs linked Invoice mismatches & Cancelled order checks
  const invById = new Map(state.invoices.map((i) => [i.id, i]));
  const invByOrderId = new Map<string, Invoice>();
  for (const inv of state.invoices) {
    if (inv.orderId) invByOrderId.set(inv.orderId, inv);
  }
  const revRefs = new Set(
    state.journalEntries
      .filter((j) => j.category === 'Reversal')
      .map((j) => (j.reference || '').toLowerCase())
  );

  for (const ord of state.orders) {
    const linkedInv = (ord.invoiceId ? invById.get(ord.invoiceId) : undefined) || invByOrderId.get(ord.id);
    if (isCancelledOrder(ord)) {
      if (linkedInv && !isVoidedInvoice(linkedInv)) {
        items.push({
          id: `cancel-inv-${ord.id}`,
          category: 'Cancelled Order Issue',
          severity: 'high',
          recordId: ord.id,
          summary: `Cancelled order ${ord.id} still has an active (non-voided) invoice ${linkedInv.id}.`,
        });
      }
      if (!ord.isOpening && ord.totalAmount > 0 && !revRefs.has(`rev-${ord.id.toLowerCase()}`)) {
        items.push({
          id: `cancel-je-${ord.id}`,
          category: 'Cancelled Order Issue',
          severity: 'high',
          recordId: ord.id,
          summary: `Cancelled order ${ord.id} is missing a reversing journal entry (REF: REV-${ord.id}).`,
        });
      }
      continue;
    }

    if (linkedInv) {
      const ordDue = Number(Math.max(0, ord.totalAmount - ord.paidAmount).toFixed(2));
      if (
        Math.abs(ord.totalAmount - linkedInv.grandTotal) > 0.01 ||
        Math.abs(ord.paidAmount - linkedInv.paidAmount) > 0.01 ||
        Math.abs(ordDue - linkedInv.dueAmount) > 0.01
      ) {
        items.push({
          id: `ord-inv-${ord.id}`,
          category: 'Order / Invoice Mismatch',
          severity: 'medium',
          recordId: ord.id,
          summary: `Order ${ord.id} (total ${ord.totalAmount}, paid ${ord.paidAmount}, due ${ordDue}) disagrees with invoice ${linkedInv.id} (total ${linkedInv.grandTotal}, paid ${linkedInv.paidAmount}, due ${linkedInv.dueAmount}).`,
          expected: ordDue,
          actual: linkedInv.dueAmount,
          difference: Number((ordDue - linkedInv.dueAmount).toFixed(2)),
        });
      }
    }
  }

  // 4. Customer outstandingBalance vs unpaid non-cancelled orders + standalone non-voided invoices
  for (const cust of state.customers) {
    const orderDue = state.orders
      .filter((o) => o.customerId === cust.id && !isCancelledOrder(o))
      .reduce((s, o) => s + Math.max(0, o.totalAmount - o.paidAmount), 0);
    const invDue = state.invoices
      .filter(
        (inv) =>
          inv.customerId === cust.id &&
          !inv.isCorporate &&
          !inv.orderId &&
          !isVoidedInvoice(inv)
      )
      .reduce((s, inv) => s + Math.max(0, inv.dueAmount), 0);
    const expectedDue = Number((orderDue + invDue).toFixed(2));
    const diff = Number((cust.outstandingBalance - expectedDue).toFixed(2));
    if (Math.abs(diff) > 0.01) {
      items.push({
        id: `cust-due-${cust.id}`,
        category: 'Customer Due Mismatch',
        severity: 'medium',
        recordId: cust.id,
        summary: `Customer ${cust.name} (${cust.id}) stored due (${cust.outstandingBalance}) differs from unpaid orders/invoices (${expectedDue}).`,
        expected: expectedDue,
        actual: cust.outstandingBalance,
        difference: diff,
      });
    }
  }

  // 5. Corporate account outstandingBalance vs unpaid non-voided corporate invoices
  for (const corp of state.corporateCustomers) {
    const expectedDue = Number(
      state.invoices
        .filter(
          (inv) =>
            inv.isCorporate &&
            !isVoidedInvoice(inv) &&
            (inv.corporateId === corp.id || inv.customerId === corp.id)
        )
        .reduce((s, inv) => s + Math.max(0, inv.dueAmount), 0)
        .toFixed(2)
    );
    const diff = Number((corp.outstandingBalance - expectedDue).toFixed(2));
    if (Math.abs(diff) > 0.01) {
      items.push({
        id: `corp-due-${corp.id}`,
        category: 'Corporate Due Mismatch',
        severity: 'medium',
        recordId: corp.id,
        summary: `Corporate client ${corp.name} (${corp.id}) stored due (${corp.outstandingBalance}) differs from unpaid invoices (${expectedDue}).`,
        expected: expectedDue,
        actual: corp.outstandingBalance,
        difference: diff,
      });
    }
  }

  // 6. Billed corporate movements missing an invoice
  for (const mov of state.corporateMovements) {
    if (isBilledCorporateMovement(mov)) {
      const inv = mov.invoiceId ? invById.get(mov.invoiceId) : undefined;
      if (!inv || isVoidedInvoice(inv)) {
        items.push({
          id: `corp-mov-${mov.id}`,
          category: 'Corporate Billing Link',
          severity: 'medium',
          recordId: mov.id,
          summary: `Corporate movement ${mov.id} is marked billed (qty ${mov.billedQty}, ref ${mov.invoiceId || 'none'}) but its invoice is missing or voided.`,
        });
      }
    }
  }

  // 7. Staff advances posted to expense 5020 instead of 1400 + Staff advanceBalance vs 1400 ledger
  for (const pr of state.payrollRecords) {
    if (pr.type !== 'Advance') continue;
    const je = state.journalEntries.find((j) => j.reference === pr.id);
    if (je && je.lines.some((l) => l.accountCode === '5020' && l.debit > 0)) {
      items.push({
        id: `adv-exp-${pr.id}`,
        category: 'Staff Advance / Payroll',
        severity: 'medium',
        recordId: pr.id,
        summary: `Staff advance ${pr.id} (${pr.employeeName}, ${pr.netPaid}) was posted to Salary Expense (5020) instead of Staff Advances Receivable (1400).`,
        expected: 0,
        actual: pr.netPaid,
        difference: pr.netPaid,
      });
    }
  }

  const totalEmpAdvance = Number(
    state.employees.reduce((s, e) => s + Math.max(0, e.advanceBalance || 0), 0).toFixed(2)
  );
  const ledger1400 = Number((recalcByCode.get('1400') ?? 0).toFixed(2));
  if (Math.abs(totalEmpAdvance - ledger1400) > 0.01) {
    items.push({
      id: 'staff-adv-1400',
      category: 'Staff Advance / Payroll',
      severity: 'medium',
      recordId: '1400',
      summary: `Total employee advance balances (${totalEmpAdvance}) differ from Staff Advances Receivable (1400) ledger balance (${ledger1400}).`,
      expected: ledger1400,
      actual: totalEmpAdvance,
      difference: Number((totalEmpAdvance - ledger1400).toFixed(2)),
    });
  }

  // 8. Total customer advanceBalance vs 2100 Customer Advances ledger
  const totalCustAdvance = Number(
    state.customers.reduce((s, c) => s + Math.max(0, c.advanceBalance || 0), 0).toFixed(2)
  );
  const ledger2100 = Number((recalcByCode.get('2100') ?? 0).toFixed(2));
  if (Math.abs(totalCustAdvance - ledger2100) > 0.01) {
    items.push({
      id: 'cust-adv-2100',
      category: 'Customer Due Mismatch',
      severity: 'medium',
      recordId: '2100',
      summary: `Total customer advance balances (${totalCustAdvance}) differ from Customer Advances liability (2100) ledger balance (${ledger2100}).`,
      expected: ledger2100,
      actual: totalCustAdvance,
      difference: Number((totalCustAdvance - ledger2100).toFixed(2)),
    });
  }

  // 9. Billed net sales (active orders + standalone invoices) vs P&L ledger revenue
  const allTimePnl = computePeriodProfitAndLoss({
    accounts: recalcAccounts,
    journalEntries: state.journalEntries,
    orders: state.orders,
    invoices: state.invoices,
    includeAllDates: true,
  });
  const revDiff = Number((allTimePnl.netSalesBilled - allTimePnl.totalRevenue).toFixed(2));
  if (Math.abs(revDiff) > 0.01) {
    items.push({
      id: 'rev-pnl-drift',
      category: 'Revenue vs P&L Drift',
      severity: 'low',
      recordId: 'P&L',
      summary: `Active billed net sales (${allTimePnl.netSalesBilled}) differ from ledger P&L net revenue (${allTimePnl.totalRevenue}).`,
      expected: allTimePnl.totalRevenue,
      actual: allTimePnl.netSalesBilled,
      difference: revDiff,
    });
  }

  const high = items.filter((i) => i.severity === 'high').length;
  const medium = items.filter((i) => i.severity === 'medium').length;
  const low = items.filter((i) => i.severity === 'low').length;

  return {
    items,
    counts: { high, medium, low, total: items.length },
    checkedAt: new Date().toISOString(),
  };
}
