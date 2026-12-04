import {
  CorporateCustomer,
  Customer,
  ErpState,
  Invoice,
  Order,
  OrderStage,
} from '../types/erp';

export const LIVE_ORDER_STAGES: OrderStage[] = [
  'Not yet received',
  'Received',
  'Processing',
  'Ready to deliver',
  'Delivered',
];

export interface QrLookupResult {
  lookupId: string;
  matchType: 'order' | 'invoice';
  order?: Order;
  invoice?: Invoice;
  customer?: Customer;
  corporate?: CorporateCustomer;
  currentStageLabel: string;
  hasReturnedException: boolean;
  hasActiveExceptions: boolean;
  totalOrderedPieces: number;
  totalReceivedPieces: number;
  totalDeliveredPieces: number;
  totalRewashPieces: number;
  grandTotal: number;
  paidAmount: number;
  dueAmount: number;
  nextStage?: OrderStage;
}

/**
 * Generates an immutable QR lookup payload pointing to the live order/invoice
 * so scanning always resolves live state from the ERP database rather than stale static text.
 */
export function buildOrderQrPayload(lookupId: string): string {
  const cleanId = (lookupId || '').trim();
  if (!cleanId) return '';
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}/?scan=${encodeURIComponent(cleanId)}`;
  }
  return `/?scan=${encodeURIComponent(cleanId)}`;
}

export function buildInvoiceQrPayload(invoice: Pick<Invoice, 'id' | 'orderId'>): string {
  const targetId = (invoice.orderId || invoice.id || '').trim();
  return buildOrderQrPayload(targetId);
}

/**
 * Extracts a normalized Order ID or Invoice ID from URLs, deep links, JSON payloads,
 * legacy pipe-delimited strings, or plain scanned strings.
 */
export function parseQrLookupCode(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';

  // Handle full URLs or relative `/?scan=...` / `#scan=...`
  if (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/?') ||
    trimmed.startsWith('?') ||
    trimmed.includes('scan=')
  ) {
    try {
      const urlObj = trimmed.startsWith('http')
        ? new URL(trimmed)
        : new URL(trimmed.startsWith('/') ? trimmed : `/${trimmed}`, 'https://rinse.local');
      const fromQuery =
        urlObj.searchParams.get('scan') ||
        urlObj.searchParams.get('orderId') ||
        urlObj.searchParams.get('invoiceId') ||
        urlObj.searchParams.get('id');
      if (fromQuery?.trim()) return fromQuery.trim();

      if (urlObj.hash) {
        const hashParams = new URLSearchParams(urlObj.hash.replace(/^#\/?/, '').replace(/^scan=/, 'scan='));
        const fromHash =
          hashParams.get('scan') || hashParams.get('orderId') || hashParams.get('id');
        if (fromHash?.trim()) return fromHash.trim();
      }
    } catch {
      const match = trimmed.match(/[?&#](?:scan|orderId|invoiceId|id)=([^&#]+)/i);
      if (match?.[1]) {
        try {
          return decodeURIComponent(match[1]).trim();
        } catch {
          return match[1].trim();
        }
      }
    }
  }

  // Handle JSON payloads
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const val = parsed.orderId || parsed.invoiceId || parsed.id || parsed.code;
      if (typeof val === 'string' && val.trim()) return val.trim();
    } catch {
      // fall through
    }
  }

  // Handle RINSE:<id> prefix
  if (/^RINSE:/i.test(trimmed)) {
    return trimmed.replace(/^RINSE:/i, '').trim();
  }

  // Handle legacy pipe-delimited strings like `INV-1001|CUST-1|500`
  if (trimmed.includes('|')) {
    const first = trimmed.split('|')[0]?.trim();
    if (first) return first;
  }

  return trimmed;
}

export function getNextOrderStage(stage: OrderStage): OrderStage | undefined {
  if (stage === 'New order' || stage === 'Not yet received') return 'Received';
  if (stage === 'Received') return 'Processing';
  if (stage === 'Processing') return 'Ready to deliver';
  if (stage === 'Ready to deliver') return 'Delivered';
  return undefined;
}

/**
 * Resolves a scanned code against live `state.orders` and `state.invoices`.
 */
export function lookupLiveRecordByQr(
  rawCode: string,
  state: Pick<ErpState, 'orders' | 'invoices' | 'customers' | 'corporateCustomers'>
): QrLookupResult | null {
  const lookupId = parseQrLookupCode(rawCode);
  if (!lookupId) return null;
  const normalized = lookupId.toLowerCase();

  let order =
    state.orders.find((o) => o.id.toLowerCase() === normalized) ||
    state.orders.find((o) => (o.invoiceId || '').toLowerCase() === normalized);

  let invoice =
    state.invoices.find((inv) => inv.id.toLowerCase() === normalized) ||
    (order?.invoiceId
      ? state.invoices.find((inv) => inv.id.toLowerCase() === order!.invoiceId!.toLowerCase())
      : undefined) ||
    (order
      ? state.invoices.find((inv) => (inv.orderId || '').toLowerCase() === order!.id.toLowerCase())
      : undefined);

  if (!order && invoice?.orderId) {
    order = state.orders.find((o) => o.id.toLowerCase() === invoice!.orderId!.toLowerCase());
  }

  if (!order && !invoice) return null;

  const customerId = order?.customerId || invoice?.customerId;
  const customer = customerId
    ? state.customers.find((c) => c.id === customerId)
    : undefined;
  const corporate =
    invoice?.corporateId
      ? state.corporateCustomers.find((c) => c.id === invoice!.corporateId)
      : customerId
      ? state.corporateCustomers.find((c) => c.id === customerId)
      : undefined;

  const exceptions = order?.exceptions || [];
  const activeExceptions = exceptions.filter((e) => !e.resolved);
  const hasReturnedException = exceptions.some((e) => e.type === 'Returned');
  const hasActiveExceptions = activeExceptions.length > 0;

  const totalOrderedPieces = order
    ? order.lines.reduce((s, l) => s + (Number(l.quantityOrdered) || 0), 0)
    : invoice
    ? invoice.lines.reduce((s, l) => s + (Number(l.quantity) || 0), 0)
    : 0;
  const totalReceivedPieces = order
    ? order.lines.reduce((s, l) => s + (Number(l.quantityReceived) || 0), 0)
    : totalOrderedPieces;
  const totalDeliveredPieces = order
    ? order.lines.reduce((s, l) => s + (Number(l.quantityDelivered) || 0), 0)
    : 0;
  const totalRewashPieces = order
    ? order.lines.reduce((s, l) => s + (Number(l.quantityRewash) || 0), 0)
    : 0;

  const grandTotal = Number((order?.totalAmount ?? invoice?.grandTotal ?? 0).toFixed(2));
  const paidAmount = Number((order?.paidAmount ?? invoice?.paidAmount ?? 0).toFixed(2));
  const dueAmount = Number(Math.max(0, grandTotal - paidAmount).toFixed(2));

  const currentStageLabel = order
    ? hasReturnedException && order.stage !== 'Delivered'
      ? `${order.stage} (Returned Exception)`
      : hasReturnedException
      ? 'Returned / Delivered'
      : order.stage
    : dueAmount <= 0.01
    ? 'Paid Invoice'
    : 'Issued Invoice';

  return {
    lookupId: order?.id || invoice?.id || lookupId,
    matchType: order ? 'order' : 'invoice',
    order,
    invoice,
    customer,
    corporate,
    currentStageLabel,
    hasReturnedException,
    hasActiveExceptions,
    totalOrderedPieces,
    totalReceivedPieces,
    totalDeliveredPieces,
    totalRewashPieces,
    grandTotal,
    paidAmount,
    dueAmount,
    nextStage: order ? getNextOrderStage(order.stage) : undefined,
  };
}
