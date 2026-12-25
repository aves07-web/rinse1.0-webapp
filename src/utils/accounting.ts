import type {
  Account,
  AccountType,
  BlackBoxEvent,
  Invoice,
  JournalEntry,
  JournalLine,
  MoneySourceChannel,
  PaymentSplit,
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
  netProfit: number;
}

export function computePeriodProfitAndLoss(params: {
  accounts: Account[];
  journalEntries: JournalEntry[];
  orders?: Array<{
    isOpening?: boolean;
    createdAt: string;
    lines: Array<{ quantityOrdered: number; unitPrice: number; discount: number }>;
    orderDiscount: number;
    additionalCharge: number;
    addAdditionalToOrder: boolean;
  }>;
  invoices?: Array<{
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

  // Billing metrics (Gross - Discounts = Net Sales) avoiding double counting order + its auto-generated invoice
  let grossBilled = 0;
  let lineDiscounts = 0;
  let orderInvoiceDiscounts = 0;

  for (const o of orders) {
    if (o.isOpening || !inRange(o.createdAt)) continue;
    const m = computeOrderMetrics(o);
    grossBilled += m.gross;
    lineDiscounts += m.lineDiscount;
    orderInvoiceDiscounts += m.orderOrInvoiceDiscount;
  }

  for (const inv of invoices) {
    if (inv.isOpening || inv.orderId || !inRange(inv.issuedAt)) continue;
    const m = computeInvoiceMetrics(inv);
    grossBilled += m.gross;
    lineDiscounts += m.lineDiscount;
    orderInvoiceDiscounts += m.orderOrInvoiceDiscount;
  }

  const totalDiscountsAllowed = Number((lineDiscounts + orderInvoiceDiscounts).toFixed(2));
  const netSalesBilled = Number(Math.max(0, grossBilled - totalDiscountsAllowed).toFixed(2));

  // Accrual Ledger Revenue & Expense sums strictly from operating journals in range
  const revAccList = accounts.filter((a) => a.type === 'Revenue');
  const expAccList = accounts.filter((a) => a.type === 'Expense');
  const revMap = new Map<string, number>(revAccList.map((a) => [a.code, 0]));
  const expMap = new Map<string, number>(expAccList.map((a) => [a.code, 0]));

  for (const je of journalEntries) {
    if (je.isOpening || NON_OPERATING_JOURNAL_CATEGORIES.has(je.category)) continue;
    if (!inRange(je.date)) continue;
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


