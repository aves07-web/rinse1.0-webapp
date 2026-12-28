import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  Download,
  FileText,
  Filter,
  PackageCheck,
  Pencil,
  Plus,
  QrCode,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import {
  AppearanceTheme,
  ErpState,
  Order,
  OrderException,
  OrderLine,
  OrderStage,
  PaymentSplit,
  QuantityDiscountRule,
} from '../types/erp';
import {
  computeLineNetAmount,
  computeOrderLedgerPosition,
  dateInputToIso,
  formatMoney,
  getMoneySourceAccounts,
  isCancelledOrder,
  toDateInputValue,
} from '../utils/accounting';
import {
  DEFAULT_ID_FORMATS,
  generateNextSmartId,
  getExistingIdsForType,
  validateCustomSmartId,
} from '../utils/smartId';
import { getOrderStageBadgeStyle } from '../utils/theme';
import { useScrollMetrics } from '../hooks/useScrollMetrics';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { DeleteConfirmationRequest } from './ConfirmDeleteModal';
import { SlidingTabs } from './SlidingTabs';
import { QuickAddMoneyAccountParams, SplitPaymentInput } from './SplitPaymentInput';
import { SqueezeExpandDrawer } from './SqueezeExpandDrawer';
import { ZeroPriceAffectedLine, ZeroPriceWarningModal } from './ZeroPriceWarningModal';
import { LiquidGlassSelect } from './LiquidGlassSelect';
import { MobileSwipeActionCard } from './MobileSwipeActionCard';
import { MobileSheetDragBar } from './MobileSheetDragBar';
import { useBottomSheetPull } from '../hooks/useBottomSheetPull';
import { ExpandableHistoryCard, WindowPaginationFooter } from './ExpandableHistoryCard';

interface OrdersViewProps {
  state: ErpState;
  isOwner?: boolean;
  initialOpenCreate?: boolean;
  initialSelectedOrderId?: string;
  onClearInitialSelectedOrder?: () => void;
  canEditIssuedIds?: boolean;
  onCreateOrder: (params: {
    customOrderId?: string;
    advanceOrderCounterTo?: number;
    customInvoiceId?: string;
    advanceInvoiceCounterTo?: number;
    customerId: string;
    deliveryOptionId: string;
    physicallyReceived: boolean;
    lines: Array<{
      productId: string;
      serviceId: string;
      quantity: number;
      unitPrice: number;
      discount: number;
      saveAsCustomerPrice: boolean;
    }>;
    approvedZeroPriceLines?: Array<{ productName: string; serviceName: string; quantity: number }>;
    orderDiscount: number;
    additionalCharge: number;
    additionalChargeLabel: string;
    addAdditionalToOrder: boolean;
    notes: string;
    orderDate?: string;
    invoiceDate?: string;
    initialPaidAmount: number;
    advanceAmountToUse?: number;
    paymentAccountCode: string;
    paymentSplits?: PaymentSplit[];
  }) => void;
  onRenameOrderId?: (oldId: string, newId: string) => boolean;
  onDeleteOrder?: (orderId: string) => void;
  onCancelOrder?: (params: {
    orderId: string;
    cancelDate: string;
    reason: string;
    refundMode: 'refund' | 'advance';
    refundAccountCode?: string;
    refundSplits?: PaymentSplit[];
  }) => void;
  onOwnerCustomizeOrder?: (
    orderId: string,
    updated: {
      customerId: string;
      createdAt: string;
      expectedDeliveryAt: string;
      invoiceIssuedAt?: string;
      deliveryOptionId: string;
      stage: OrderStage;
      physicallyReceived: boolean;
      lines: OrderLine[];
      orderDiscount: number;
      additionalCharge: number;
      additionalChargeLabel?: string;
      addAdditionalToOrder: boolean;
      paidAmount: number;
      paymentSplits?: PaymentSplit[];
      notes: string;
    }
  ) => void;
  onGoToAccounting?: () => void;
  onRequestDelete?: (req: DeleteConfirmationRequest) => void;
  onAdvanceStage: (orderId: string, nextStage: OrderStage, note?: string) => void;
  onPartialDeliver: (orderId: string, deliveries: Record<string, number>) => void;
  onAddException: (
    orderId: string,
    exc: Omit<OrderException, 'id' | 'date' | 'resolved'>
  ) => void;
  onResolveException: (orderId: string, exceptionId: string) => void;
  onCollectOrderPayment: (
    orderId: string,
    amount: number,
    paymentAccountCode: string,
    paymentSplits?: PaymentSplit[]
  ) => void;
  onUpdateQuantityDiscountRules?: (rules: QuantityDiscountRule[]) => void;
  onAddMoneyAccount?: (params: QuickAddMoneyAccountParams) => string | null;
  onOpenDocument: (type: 'invoice' | 'token', id: string) => void;
  onOpenQrScanner?: () => void;
}

const OrderTableRow = memo(function OrderTableRow({
  order,
  sym,
  theme,
  onSelect,
  onOpenToken,
}: {
  order: Order;
  sym: string;
  theme: AppearanceTheme;
  onSelect: (id: string) => void;
  onOpenToken: (id: string) => void;
}) {
  const due = Math.max(0, order.totalAmount - order.paidAmount);
  return (
    <tr onClick={() => onSelect(order.id)} className="cursor-pointer">
      <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">{order.id}</td>
      <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
        {new Date(order.createdAt).toLocaleDateString()}
      </td>
      <td className="py-2.5 px-3 font-medium">{order.customerName}</td>
      <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
        {order.deliveryOptionName}
      </td>
      <td className="py-2.5 px-3">
        <span className={getOrderStageBadgeStyle(order.stage, theme)}>{order.stage}</span>
      </td>
      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
        {formatMoney(order.totalAmount, sym)}
      </td>
      <td
        className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
          due > 0.01 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
        }`}
      >
        {due > 0.01 ? formatMoney(due, sym) : 'Paid'}
      </td>
      <td
        className="py-2.5 px-3 text-right whitespace-nowrap"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => onOpenToken(order.id)}
          className="btn-secondary px-2 py-1 text-[11px] font-medium"
        >
          Token
        </button>
      </td>
    </tr>
  );
});

export function OrdersView({
  state,
  isOwner = false,
  initialOpenCreate = false,
  initialSelectedOrderId,
  onClearInitialSelectedOrder,
  canEditIssuedIds = false,
  onCreateOrder,
  onRenameOrderId,
  onDeleteOrder,
  onCancelOrder,
  onOwnerCustomizeOrder,
  onGoToAccounting,
  onRequestDelete,
  onAdvanceStage,
  onPartialDeliver,
  onAddException,
  onResolveException,
  onCollectOrderPayment,
  onUpdateQuantityDiscountRules,
  onAddMoneyAccount,
  onOpenDocument,
  onOpenQrScanner,
}: OrdersViewProps) {
  const sym = state.settings.currencySymbol;
  const theme = state.settings.appearanceTheme || 'colorful';
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 150);
  const [stageFilter, setStageFilter] = useState<string>('ALL');
  const [orderLimit, setOrderLimit] = useState(25);
  const [showCreate, setShowCreate] = useState(initialOpenCreate);
  const [selectedOrderId, setSelectedOrderId] = useState<string>(
    initialSelectedOrderId || state.orders[0]?.id || ''
  );
  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(
    initialSelectedOrderId || null
  );
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const dismissMobileFilter = useCallback(() => setMobileFilterOpen(false), []);
  const filterSheetPull = useBottomSheetPull({
    isOpen: mobileFilterOpen,
    onDismiss: dismissMobileFilter,
  });
  const { isScrolled } = useScrollMetrics(40, 300);

  useEffect(() => {
    setOrderLimit(25);
  }, [debouncedSearch, stageFilter]);

  useEffect(() => {
    if (initialSelectedOrderId && state.orders.some((o) => o.id === initialSelectedOrderId)) {
      setSelectedOrderId(initialSelectedOrderId);
      setExpandedOrderId(initialSelectedOrderId);
      onClearInitialSelectedOrder?.();
    }
  }, [initialSelectedOrderId, state.orders, onClearInitialSelectedOrder]);

  useEffect(() => {
    if (!selectedOrderId && state.orders.length > 0) {
      setSelectedOrderId(state.orders[0].id);
    }
  }, [selectedOrderId, state.orders]);

  // New Order Form State
  const [customOrderId, setCustomOrderId] = useState(() =>
    generateNextSmartId(state, 'retailOrder').id
  );
  const [continueOrderNum, setContinueOrderNum] = useState(false);
  const [customInvoiceId, setCustomInvoiceId] = useState(() =>
    generateNextSmartId(state, 'retailInvoice').id
  );
  const [continueInvoiceNum, setContinueInvoiceNum] = useState(false);
  const [idFormError, setIdFormError] = useState('');
  const [zeroWarningLines, setZeroWarningLines] = useState<ZeroPriceAffectedLine[]>([]);
  const [zeroWarningOpen, setZeroWarningOpen] = useState(false);
  const [highlightedLineKeys, setHighlightedLineKeys] = useState<Set<string>>(new Set());

  // Authorized Order ID rename state
  const [editingOrderId, setEditingOrderId] = useState(false);
  const [renameOrderInput, setRenameOrderInput] = useState('');
  const [renameOrderErr, setRenameOrderErr] = useState('');

  useEffect(() => {
    if (showCreate) {
      setCustomOrderId(generateNextSmartId(state, 'retailOrder').id);
      setCustomInvoiceId(generateNextSmartId(state, 'retailInvoice').id);
      setContinueOrderNum(false);
      setContinueInvoiceNum(false);
      setIdFormError('');
    }
  }, [showCreate, state.orders.length, state.invoices.length, state.idFormats]);

  const [customerId, setCustomerId] = useState(state.customers[0]?.id || '');
  useEffect(() => {
    if (state.customers.length > 0 && !state.customers.some((c) => c.id === customerId)) {
      setCustomerId(state.customers[0].id);
    }
  }, [customerId, state.customers]);
  const [deliveryOptionId, setDeliveryOptionId] = useState(state.deliveryOptions[0]?.id || 'del-reg');
  const [physicallyReceived, setPhysicallyReceived] = useState(true);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [additionalCharge, setAdditionalCharge] = useState(0);
  const [additionalChargeLabel, setAdditionalChargeLabel] = useState('Stain / Spot Treatment');
  const [addAdditionalToOrder, setAddAdditionalToOrder] = useState(false);
  const moneyAccounts = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const defaultMoneyAccountCode = moneyAccounts[0]?.code || '1010';
  const [notes, setNotes] = useState('');
  const [orderDate, setOrderDate] = useState(() => toDateInputValue());
  const [invoiceDate, setInvoiceDate] = useState(() => toDateInputValue());
  const [initialSplits, setInitialSplits] = useState<PaymentSplit[]>(() => [
    { accountCode: defaultMoneyAccountCode, accountName: moneyAccounts[0]?.name, amount: 0 },
  ]);
  const [advanceToUse, setAdvanceToUse] = useState(0);
  const [autoApplyQtyRules, setAutoApplyQtyRules] = useState(true);
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [rulesDraft, setRulesDraft] = useState<QuantityDiscountRule[]>([]);

  // Cancel Order Modal State
  const [cancelTargetOrder, setCancelTargetOrder] = useState<Order | null>(null);
  const [cancelDate, setCancelDate] = useState(() => toDateInputValue());
  const [cancelReason, setCancelReason] = useState('');
  const [cancelRefundMode, setCancelRefundMode] = useState<'refund' | 'advance'>('refund');
  const [cancelRefundSplits, setCancelRefundSplits] = useState<PaymentSplit[]>([]);

  // Owner Customize Order Modal State
  const [customizeOrderOpen, setCustomizeOrderOpen] = useState(false);
  const [custOrderCustomerId, setCustOrderCustomerId] = useState('');
  const [custOrderDate, setCustOrderDate] = useState('');
  const [custExpectedDate, setCustExpectedDate] = useState('');
  const [custInvoiceDate, setCustInvoiceDate] = useState('');
  const [custDeliveryOptionId, setCustDeliveryOptionId] = useState('');
  const [custStage, setCustStage] = useState<OrderStage>('Received');
  const [custPhysicallyReceived, setCustPhysicallyReceived] = useState(true);
  const [custLines, setCustLines] = useState<OrderLine[]>([]);
  const [custDiscount, setCustDiscount] = useState(0);
  const [custExtraCharge, setCustExtraCharge] = useState(0);
  const [custExtraLabel, setCustExtraLabel] = useState('Extra Charge');
  const [custAddExtra, setCustAddExtra] = useState(false);
  const [custPaidSplits, setCustPaidSplits] = useState<PaymentSplit[]>([]);
  const [custNotes, setCustNotes] = useState('');

  const activeProducts = useMemo(() => state.products.filter((p) => p.active), [state.products]);
  const activeServices = useMemo(() => state.services.filter((s) => s.active), [state.services]);

  useEffect(() => {
    if (!customerId && state.customers.length > 0) {
      const nextCust = state.customers[0].id;
      setCustomerId(nextCust);
      updateDraftContextPrices(nextCust, deliveryOptionId);
    }
  }, [customerId, state.customers]);

  useEffect(() => {
    const firstProd = activeProducts[0]?.id || '';
    const firstSrv = activeServices[0]?.id || '';
    if (!firstProd && !firstSrv) return;
    setDraftLines((prev) => {
      let changed = false;
      const next = prev.map((line) => {
        const nextP = line.productId || firstProd;
        const nextS = line.serviceId || firstSrv;
        if (nextP !== line.productId || nextS !== line.serviceId) {
          changed = true;
          return {
            ...line,
            productId: nextP,
            serviceId: nextS,
            unitPrice: resolveDefaultUnitPrice(customerId, nextP, nextS, deliveryOptionId),
          };
        }
        return line;
      });
      return changed ? next : prev;
    });
  }, [activeProducts, activeServices]);

  const resolveDefaultUnitPrice = (custId: string, prodId: string, srvId: string, delId: string) => {
    const custom = state.customerCustomPrices.find(
      (cp) => cp.customerId === custId && cp.productId === prodId && cp.serviceId === srvId
    );
    const base =
      custom?.price ??
      state.prices.find((p) => p.productId === prodId && p.serviceId === srvId)?.price ??
      0;
    const del = state.deliveryOptions.find((d) => d.id === delId);
    const mult = del ? del.multiplier : 1;
    const flat = del ? del.surchargeFlat : 0;
    return Number((base * mult + flat).toFixed(2));
  };

  const [draftLines, setDraftLines] = useState<
    Array<{
      key: string;
      productId: string;
      serviceId: string;
      quantity: number;
      unitPrice: number;
      discount: number;
      saveAsCustomerPrice: boolean;
      isCustomOrDefault: string;
    }>
  >(() => {
    const pId = activeProducts[0]?.id || '';
    const sId = activeServices[0]?.id || '';
    const cust = state.customers[0]?.id || '';
    return [
      {
        key: 'line-1',
        productId: pId,
        serviceId: sId,
        quantity: 2,
        unitPrice: resolveDefaultUnitPrice(cust, pId, sId, 'del-reg'),
        discount: 0,
        saveAsCustomerPrice: false,
        isCustomOrDefault: 'Default rate',
      },
    ];
  });

  // Partial delivery & Exception & Payment inputs
  const [deliverQtyMap, setDeliverQtyMap] = useState<Record<string, number>>({});
  const [excLineId, setExcLineId] = useState('');
  const [excType, setExcType] = useState<OrderException['type']>('Rewash');
  const [excQty, setExcQty] = useState(1);
  const [excReason, setExcReason] = useState('');
  const [collectSplits, setCollectSplits] = useState<PaymentSplit[]>(() => [
    { accountCode: defaultMoneyAccountCode, accountName: moneyAccounts[0]?.name, amount: 0 },
  ]);

  const getAutoRuleDiscount = (productId: string, qty: number, unitPrice: number): number => {
    const safeQty = Math.max(0, Number(qty) || 0);
    const safePrice = Math.max(0, Number(unitPrice) || 0);
    const gross = Number((safeQty * safePrice).toFixed(2));
    if (gross <= 0) return 0;
    const prod = state.products.find((p) => p.id === productId);
    const prodType = (prod?.type || '').toLowerCase();
    const rules = state.settings.quantityDiscountRules || [];
    let bestDisc = 0;
    for (const rule of rules) {
      if (!rule.active) continue;
      if (safeQty < rule.minQuantity) continue;
      const cat = (rule.productCategory || 'ALL').trim().toLowerCase();
      if (cat !== 'all' && cat !== '' && cat !== prodType) continue;
      const candidate =
        rule.discountType === 'percent'
          ? (gross * Math.min(100, Math.max(0, Number(rule.discountValue) || 0))) / 100
          : Math.max(0, Number(rule.discountValue) || 0);
      if (candidate > bestDisc) bestDisc = candidate;
    }
    return computeLineNetAmount(safeQty, safePrice, bestDisc).discount;
  };

  const updateDraftContextPrices = (nextCustId: string, nextDelId: string) => {
    setDraftLines((prev) =>
      prev.map((line) => {
        const hasCustom = state.customerCustomPrices.some(
          (cp) =>
            cp.customerId === nextCustId &&
            cp.productId === line.productId &&
            cp.serviceId === line.serviceId
        );
        const nextPrice = resolveDefaultUnitPrice(nextCustId, line.productId, line.serviceId, nextDelId);
        const nextDisc = autoApplyQtyRules
          ? getAutoRuleDiscount(line.productId, line.quantity, nextPrice)
          : computeLineNetAmount(line.quantity, nextPrice, line.discount).discount;
        return {
          ...line,
          unitPrice: nextPrice,
          discount: nextDisc,
          isCustomOrDefault: hasCustom ? 'Saved customer rate' : 'Retail default',
        };
      })
    );
  };

  const draftItemDiscountTotal = useMemo(() => {
    return Number(
      draftLines
        .reduce(
          (s, l) => s + computeLineNetAmount(l.quantity, l.unitPrice, l.discount).discount,
          0
        )
        .toFixed(2)
    );
  }, [draftLines]);

  const draftTotal = useMemo(() => {
    const lineSum = draftLines.reduce(
      (s, l) => s + computeLineNetAmount(l.quantity, l.unitPrice, l.discount).net,
      0
    );
    const extra = addAdditionalToOrder ? additionalCharge : 0;
    return Math.max(0, Number((lineSum - orderDiscount + extra).toFixed(2)));
  }, [draftLines, orderDiscount, additionalCharge, addAdditionalToOrder]);

  const selectedDraftCustomer = useMemo(
    () => state.customers.find((c) => c.id === customerId) || null,
    [state.customers, customerId]
  );
  const availableCustomerAdvance = Math.max(0, Number(selectedDraftCustomer?.advanceBalance || 0));
  const effectiveAdvanceToUse = Math.min(
    availableCustomerAdvance,
    draftTotal,
    Math.max(0, Number(advanceToUse) || 0)
  );
  const remainingAfterAdvance = Math.max(
    0,
    Number((draftTotal - effectiveAdvanceToUse).toFixed(2))
  );

  const filteredOrders = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return state.orders.filter((o) => {
      const matchesStage = stageFilter === 'ALL' || o.stage === stageFilter;
      const matchesSearch =
        !q ||
        o.id.toLowerCase().includes(q) ||
        o.customerName.toLowerCase().includes(q) ||
        o.customerId.toLowerCase().includes(q);
      return matchesStage && matchesSearch;
    });
  }, [state.orders, stageFilter, debouncedSearch]);

  const exportFilteredOrdersCsv = useCallback(() => {
    const headers = ['Order ID', 'Date', 'Customer', 'Delivery Option', 'Stage', 'Total', 'Paid', 'Due'];
    const rows = filteredOrders.map((o) => {
      const due = Math.max(0, o.totalAmount - o.paidAmount);
      return [
        o.id,
        new Date(o.createdAt).toLocaleDateString(),
        o.customerName,
        o.deliveryOptionName,
        o.stage,
        o.totalAmount.toFixed(2),
        o.paidAmount.toFixed(2),
        due.toFixed(2),
      ];
    });
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rinse-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [filteredOrders]);

  const activeOrder: Order | null =
    state.orders.find((o) => o.id === selectedOrderId) || filteredOrders[0] || null;

  const orderRule = state.idFormats?.retailOrder || DEFAULT_ID_FORMATS.retailOrder;
  const invRule = state.idFormats?.retailInvoice || DEFAULT_ID_FORMATS.retailInvoice;
  const existingOrderIds = getExistingIdsForType(state, 'retailOrder');
  const existingInvoiceIds = getExistingIdsForType(state, 'retailInvoice');
  const orderIdCheck = validateCustomSmartId(customOrderId, existingOrderIds, orderRule);
  const invoiceIdCheck = validateCustomSmartId(customInvoiceId, existingInvoiceIds, invRule);

  const commitOrderSubmission = (
    approvedZeroPriceLines?: Array<{ productName: string; serviceName: string; quantity: number }>
  ) => {
    const validSplits = initialSplits.filter((s) => Number(s.amount) > 0);
    const totalInitialPaid = Number(
      validSplits.reduce((sum, s) => sum + Number(s.amount || 0), 0).toFixed(2)
    );
    const primaryAcc = validSplits[0]?.accountCode || initialSplits[0]?.accountCode || defaultMoneyAccountCode;

    onCreateOrder({
      customOrderId: orderIdCheck.cleanId,
      advanceOrderCounterTo:
        continueOrderNum && orderIdCheck.matchedHigherNumber
          ? orderIdCheck.matchedHigherNumber + 1
          : undefined,
      customInvoiceId: invoiceIdCheck.cleanId,
      advanceInvoiceCounterTo:
        continueInvoiceNum && invoiceIdCheck.matchedHigherNumber
          ? invoiceIdCheck.matchedHigherNumber + 1
          : undefined,
      customerId,
      deliveryOptionId,
      physicallyReceived,
      lines: draftLines.map((l) => ({
        productId: l.productId,
        serviceId: l.serviceId,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        discount: l.discount,
        saveAsCustomerPrice: l.saveAsCustomerPrice,
      })),
      approvedZeroPriceLines,
      orderDiscount,
      additionalCharge,
      additionalChargeLabel,
      addAdditionalToOrder,
      notes,
      orderDate,
      invoiceDate,
      initialPaidAmount: totalInitialPaid,
      advanceAmountToUse: effectiveAdvanceToUse > 0 ? Number(effectiveAdvanceToUse.toFixed(2)) : undefined,
      paymentAccountCode: primaryAcc,
      paymentSplits: validSplits.length > 0 ? validSplits : undefined,
    });
    setSelectedOrderId(orderIdCheck.cleanId);
    setShowCreate(false);
    setNotes('');
    setOrderDiscount(0);
    setAdditionalCharge(0);
    setAdvanceToUse(0);
    setInitialSplits([{ accountCode: defaultMoneyAccountCode, accountName: moneyAccounts[0]?.name, amount: 0 }]);
    setIdFormError('');
    setHighlightedLineKeys(new Set());
  };

  const handleSubmitOrder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId || draftLines.length === 0) return;
    if (!orderIdCheck.valid) {
      setIdFormError(orderIdCheck.error || 'Invalid Order Number');
      return;
    }
    if (!invoiceIdCheck.valid) {
      setIdFormError(invoiceIdCheck.error || 'Invalid Invoice Number');
      return;
    }

    // Reject negative unit prices
    const negativeLines = draftLines.filter((l) => Number(l.unitPrice) < 0 || Number.isNaN(l.unitPrice));
    if (negativeLines.length > 0) {
      setIdFormError('Negative unit prices are not allowed. Fix highlighted line(s) before continuing.');
      setHighlightedLineKeys(new Set(negativeLines.map((l) => l.key)));
      return;
    }

    // Scan for zero-price or zero-quantity lines before generating order + invoice
    const flagged: ZeroPriceAffectedLine[] = [];
    for (const l of draftLines) {
      const prodName = state.products.find((p) => p.id === l.productId)?.name || 'Item';
      const srvName = state.services.find((s) => s.id === l.serviceId)?.name || 'Service';
      if (!l.quantity || l.quantity <= 0) {
        flagged.push({
          rowKey: l.key,
          productName: prodName,
          serviceName: srvName,
          quantity: l.quantity || 0,
          unitPrice: l.unitPrice || 0,
          issue: 'zero-qty',
        });
      } else if (!l.unitPrice || l.unitPrice <= 0) {
        flagged.push({
          rowKey: l.key,
          productName: prodName,
          serviceName: srvName,
          quantity: l.quantity,
          unitPrice: 0,
          issue: 'zero-price',
        });
      }
    }

    if (flagged.length > 0) {
      setZeroWarningLines(flagged);
      setZeroWarningOpen(true);
      return;
    }

    commitOrderSubmission();
  };

  const stages: Array<'ALL' | OrderStage> = [
    'ALL',
    'Not yet received',
    'Received',
    'Processing',
    'Ready to deliver',
    'Delivered',
    'Cancelled',
  ];

  const customerPhoneById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of state.customers) {
      map.set(c.id, c.phone?.replace(/\D/g, '') || '');
    }
    return map;
  }, [state.customers]);

  const handleOpenTokenDoc = useCallback(
    (orderId: string) => onOpenDocument('token', orderId),
    [onOpenDocument]
  );

  const activeQueueCount = useMemo(
    () =>
      state.orders.filter(
        (o) => !o.isOpening && o.stage !== 'Delivered' && !isCancelledOrder(o)
      ).length,
    [state.orders]
  );
  const readyQueueCount = useMemo(
    () =>
      state.orders.filter(
        (o) => !o.isOpening && o.stage === 'Ready to deliver' && !isCancelledOrder(o)
      ).length,
    [state.orders]
  );
  const filteredTotalNet = useMemo(
    () =>
      filteredOrders
        .filter((o) => !isCancelledOrder(o))
        .reduce((s, o) => s + o.totalAmount, 0),
    [filteredOrders]
  );
  const filteredTotalDue = useMemo(
    () =>
      filteredOrders
        .filter((o) => !isCancelledOrder(o))
        .reduce((s, o) => s + Math.max(0, o.totalAmount - o.paidAmount), 0),
    [filteredOrders]
  );

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Retail Orders &amp; Tracking
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            Receipt confirmation, wash stages, partial delivery &amp; invoicing
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenQrScanner && (
            <button
              type="button"
              onClick={onOpenQrScanner}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-semibold rounded-xl btn-secondary transition-[transform,background-color,border-color,color] active:scale-[0.97] whitespace-nowrap"
            >
              <QrCode className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#38BDF8]" />
              Scan QR
            </button>
          )}
          <button
            onClick={() => setShowCreate((v) => !v)}
            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-xl bg-[#0071E3] text-white hover:bg-[#0077ED] transition-[transform,background-color,border-color,color] active:scale-[0.97] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            {showCreate ? 'Close Intake' : 'New Order'}
          </button>
        </div>
      </div>

      {/* Compact 2x2 Summary KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
        <div className="liquid-glass rounded-2xl p-2.5 sm:p-3 min-w-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">Active Queue</span>
          <p className="text-base sm:text-lg font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5 truncate">
            {activeQueueCount} <span className="text-[11px] font-sans font-normal text-slate-500 dark:text-slate-400">orders</span>
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-2.5 sm:p-3 min-w-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">Ready to Deliver</span>
          <p className="text-base sm:text-lg font-mono font-semibold text-teal-700 dark:text-teal-300 tabular-nums mt-0.5 truncate">
            {readyQueueCount} <span className="text-[11px] font-sans font-normal text-slate-500 dark:text-slate-400">ready</span>
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-2.5 sm:p-3 min-w-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">Filtered Sales</span>
          <p className="text-base sm:text-lg font-mono font-semibold text-[#0071E3] dark:text-[#38BDF8] tabular-nums mt-0.5 truncate">
            {formatMoney(filteredTotalNet, sym)}
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-2.5 sm:p-3 min-w-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">Balance Due</span>
          <p className={`text-base sm:text-lg font-mono font-semibold tabular-nums mt-0.5 truncate ${
            filteredTotalDue > 0.01 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
          }`}>
            {formatMoney(filteredTotalDue, sym)}
          </p>
        </div>
      </div>

      {/* New Order Intake Form */}
      {showCreate && (
        <form onSubmit={handleSubmitOrder} className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-white/12">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">New Retail Order Intake</h2>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer min-h-[38px]">
                <input
                  type="checkbox"
                  checked={physicallyReceived}
                  onChange={(e) => setPhysicallyReceived(e.target.checked)}
                  className="rounded border-slate-300 dark:border-white/20 text-[#0071E3]"
                />
                Items physically received &amp; counted now
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-xl liquid-glass-subtle">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Order Number (Auto-filled, editable)
              </label>
              <input
                required
                maxLength={30}
                value={customOrderId}
                onChange={(e) => {
                  setCustomOrderId(e.target.value);
                  setIdFormError('');
                }}
                placeholder="ORD-0001"
                className={`w-full px-3 py-2 min-h-[40px] text-xs font-mono rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border focus:outline-none ${
                  !orderIdCheck.valid ? 'border-red-400 dark:border-red-400/70' : 'focus:border-[#0071E3]'
                }`}
              />
              {!orderIdCheck.valid && (
                <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">{orderIdCheck.error}</p>
              )}
              {orderIdCheck.valid && orderIdCheck.matchedHigherNumber && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#0071E3] dark:text-[#38BDF8] mt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={continueOrderNum}
                    onChange={(e) => setContinueOrderNum(e.target.checked)}
                  />
                  Continue order numbering from {orderIdCheck.matchedHigherNumber + 1}
                </label>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Retail Invoice Number (Auto-filled, editable)
              </label>
              <input
                required
                maxLength={30}
                value={customInvoiceId}
                onChange={(e) => {
                  setCustomInvoiceId(e.target.value);
                  setIdFormError('');
                }}
                placeholder="INV-0001"
                className={`w-full px-3 py-2 min-h-[40px] text-xs font-mono rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border focus:outline-none ${
                  !invoiceIdCheck.valid ? 'border-red-400 dark:border-red-400/70' : 'focus:border-[#0071E3]'
                }`}
              />
              {!invoiceIdCheck.valid && (
                <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">{invoiceIdCheck.error}</p>
              )}
              {invoiceIdCheck.valid && invoiceIdCheck.matchedHigherNumber && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#0071E3] dark:text-[#38BDF8] mt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={continueInvoiceNum}
                    onChange={(e) => setContinueInvoiceNum(e.target.checked)}
                  />
                  Continue invoice numbering from {invoiceIdCheck.matchedHigherNumber + 1}
                </label>
              )}
            </div>

            {idFormError && (
              <p className="md:col-span-2 text-xs font-medium text-red-600 dark:text-red-400">{idFormError}</p>
            )}
          </div>

          {(state.customers.length === 0 || activeProducts.length === 0 || activeServices.length === 0) && (
            <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs text-amber-800 dark:text-amber-300">
              To create a retail order, make sure you have at least one{' '}
              {state.customers.length === 0 ? 'Retail Customer' : ''}
              {state.customers.length === 0 && (activeProducts.length === 0 || activeServices.length === 0)
                ? ', and '
                : ''}
              {activeProducts.length === 0 || activeServices.length === 0
                ? 'Product & Service in Products & Services'
                : ''}
              .
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Retail Customer</label>
              <LiquidGlassSelect
                value={customerId}
                onChange={(e) => {
                  setCustomerId(e.target.value);
                  setAdvanceToUse(0);
                  updateDraftContextPrices(e.target.value, deliveryOptionId);
                }}
                className="w-full px-3 py-2 min-h-[40px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
              >
                {state.customers.length === 0 && (
                  <option value="" disabled>
                    No customers added yet
                  </option>
                )}
                {state.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.id} — {c.name} ({c.phone})
                  </option>
                ))}
              </LiquidGlassSelect>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Delivery Option</label>
              <LiquidGlassSelect
                value={deliveryOptionId}
                onChange={(e) => {
                  setDeliveryOptionId(e.target.value);
                  updateDraftContextPrices(customerId, e.target.value);
                }}
                className="w-full px-3 py-2 min-h-[40px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
              >
                {state.deliveryOptions
                  .filter((d) => d.active)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.targetHours}h · {d.multiplier}x)
                    </option>
                  ))}
              </LiquidGlassSelect>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Physical Receipt Status
              </label>
              <div className="px-3 py-2 min-h-[40px] flex items-center text-xs rounded-xl liquid-glass-subtle font-medium">
                {physicallyReceived ? (
                  <span className="text-emerald-700 dark:text-emerald-400">Confirmed: Received at Counter</span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400">Recorded as Not Yet Received</span>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Order Date</label>
              <input
                type="date"
                value={orderDate}
                onChange={(e) => setOrderDate(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Billing / Invoice Date
              </label>
              <input
                type="date"
                value={invoiceDate}
                onChange={(e) => setInvoiceDate(e.target.value)}
                className="w-full px-3 py-2 min-h-[40px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>

          {/* Line Items */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">Order Lines (Pieces)</h3>
                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer min-h-[34px]">
                  <input
                    type="checkbox"
                    checked={autoApplyQtyRules}
                    onChange={(e) => setAutoApplyQtyRules(e.target.checked)}
                  />
                  Auto-apply qty discount rules
                </label>
                {onUpdateQuantityDiscountRules && (
                  <button
                    type="button"
                    onClick={() => {
                      setRulesDraft(
                        (state.settings.quantityDiscountRules || []).map((r) => ({ ...r }))
                      );
                      setShowRulesModal(true);
                    }}
                    className="btn-secondary inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 text-[11px] font-medium rounded-lg whitespace-nowrap shrink-0"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    Bulk Rules ({(state.settings.quantityDiscountRules || []).filter((r) => r.active).length})
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  const pId = activeProducts[0]?.id || '';
                  const sId = activeServices[0]?.id || '';
                  const uPrice = resolveDefaultUnitPrice(customerId, pId, sId, deliveryOptionId);
                  setDraftLines((prev) => [
                    ...prev,
                    {
                      key: `line-${Date.now()}`,
                      productId: pId,
                      serviceId: sId,
                      quantity: 1,
                      unitPrice: uPrice,
                      discount: autoApplyQtyRules ? getAutoRuleDiscount(pId, 1, uPrice) : 0,
                      saveAsCustomerPrice: false,
                      isCustomOrDefault: 'Retail default',
                    },
                  ]);
                }}
                className="inline-flex items-center gap-1 min-h-[36px] text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Line
              </button>
            </div>

            {draftLines.map((line, idx) => {
              const isHighlighted = highlightedLineKeys.has(line.key);
              const prodName = state.products.find((p) => p.id === line.productId)?.name || 'Item';
              const srvName = state.services.find((s) => s.id === line.serviceId)?.name || 'Service';
              const lineCalc = computeLineNetAmount(line.quantity, line.unitPrice, line.discount);
              return (
              <div
                key={line.key}
                className={`p-3 rounded-xl border grid grid-cols-1 md:grid-cols-12 gap-3 items-end transition-colors ${
                  isHighlighted
                    ? 'bg-red-500/15 border-red-500 dark:border-red-400/60 ring-2 ring-red-400/25'
                    : 'liquid-glass-subtle'
                }`}
              >
                <div className="md:col-span-3">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Product</label>
                  <LiquidGlassSelect
                    value={line.productId}
                    onChange={(e) => {
                      const nextP = e.target.value;
                      const nextPrice = resolveDefaultUnitPrice(
                        customerId,
                        nextP,
                        line.serviceId,
                        deliveryOptionId
                      );
                      const nextDisc = autoApplyQtyRules
                        ? getAutoRuleDiscount(nextP, line.quantity, nextPrice)
                        : computeLineNetAmount(line.quantity, nextPrice, line.discount).discount;
                      setDraftLines((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, productId: nextP, unitPrice: nextPrice, discount: nextDisc }
                            : item
                        )
                      );
                    }}
                    className="w-full px-2.5 py-1.5 min-h-[38px] text-xs rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {activeProducts.length === 0 && (
                      <option value="">Select product...</option>
                    )}
                    {activeProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </LiquidGlassSelect>
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Service</label>
                  <LiquidGlassSelect
                    value={line.serviceId}
                    onChange={(e) => {
                      const nextS = e.target.value;
                      const nextPrice = resolveDefaultUnitPrice(
                        customerId,
                        line.productId,
                        nextS,
                        deliveryOptionId
                      );
                      const nextDisc = autoApplyQtyRules
                        ? getAutoRuleDiscount(line.productId, line.quantity, nextPrice)
                        : computeLineNetAmount(line.quantity, nextPrice, line.discount).discount;
                      setDraftLines((prev) =>
                        prev.map((item, i) =>
                          i === idx
                            ? { ...item, serviceId: nextS, unitPrice: nextPrice, discount: nextDisc }
                            : item
                        )
                      );
                    }}
                    className="w-full px-2.5 py-1.5 min-h-[38px] text-xs rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {activeServices.length === 0 && (
                      <option value="">Select service...</option>
                    )}
                    {activeServices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </LiquidGlassSelect>
                </div>

                <div className="md:col-span-1">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Qty</label>
                  <input
                    type="number"
                    min={0}
                    value={line.quantity}
                    onChange={(e) => {
                      const val = Math.max(0, Number(e.target.value));
                      setDraftLines((prev) =>
                        prev.map((item, i) => {
                          if (i !== idx) return item;
                          const nextDisc = autoApplyQtyRules
                            ? getAutoRuleDiscount(item.productId, val, item.unitPrice)
                            : computeLineNetAmount(val, item.unitPrice, item.discount).discount;
                          return { ...item, quantity: val, discount: nextDisc };
                        })
                      );
                      setHighlightedLineKeys((prev) => {
                        const next = new Set(prev);
                        next.delete(line.key);
                        return next;
                      });
                    }}
                    className={`w-full px-2 py-1.5 min-h-[38px] text-xs font-mono rounded-lg text-slate-900 dark:text-slate-100 border ${
                      isHighlighted && line.quantity <= 0 ? 'border-red-500 text-red-700 dark:text-red-400' : ''
                    }`}
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Rate ({sym}) · {line.isCustomOrDefault}
                  </label>
                  <input
                    type="number"
                    step="0.5"
                    value={line.unitPrice}
                    onChange={(e) => {
                      const nextPrice = Number(e.target.value);
                      setDraftLines((prev) =>
                        prev.map((item, i) => {
                          if (i !== idx) return item;
                          const nextDisc = autoApplyQtyRules
                            ? getAutoRuleDiscount(item.productId, item.quantity, nextPrice)
                            : computeLineNetAmount(item.quantity, nextPrice, item.discount).discount;
                          return { ...item, unitPrice: nextPrice, discount: nextDisc };
                        })
                      );
                      setIdFormError('');
                      setHighlightedLineKeys((prev) => {
                        const next = new Set(prev);
                        next.delete(line.key);
                        return next;
                      });
                    }}
                    className={`w-full px-2.5 py-1.5 min-h-[38px] text-xs font-mono rounded-lg text-slate-900 dark:text-slate-100 border ${
                      isHighlighted ? 'border-red-500 text-red-700 dark:text-red-400 font-semibold' : ''
                    }`}
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Disc ({sym}){lineCalc.discountPct > 0 ? ` · ${lineCalc.discountPct}%` : ''}
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={lineCalc.gross}
                    step="0.5"
                    value={line.discount}
                    onChange={(e) => {
                      const clamped = computeLineNetAmount(
                        line.quantity,
                        line.unitPrice,
                        Math.max(0, Number(e.target.value))
                      ).discount;
                      setDraftLines((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, discount: clamped } : item))
                      );
                    }}
                    className="w-full px-2.5 py-1.5 min-h-[38px] text-xs font-mono rounded-lg text-slate-900 dark:text-slate-100 border"
                  />
                </div>

                <div className="md:col-span-2 flex items-center justify-between gap-2 pb-1">
                  <div className="min-w-0">
                    <p className="text-[11px] font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(lineCalc.net, sym)}
                    </p>
                    <label className="inline-flex items-center gap-1 text-[10px] text-slate-500 dark:text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={line.saveAsCustomerPrice}
                        onChange={(e) =>
                          setDraftLines((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, saveAsCustomerPrice: e.target.checked } : item
                            )
                          )
                        }
                      />
                      Save rate
                    </label>
                  </div>
                  {draftLines.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const removeLine = () =>
                          setDraftLines((prev) => prev.filter((_, i) => i !== idx));
                        if (onRequestDelete) {
                          onRequestDelete({
                            itemType: 'Order Line',
                            itemNameOrId: `${prodName} · ${srvName}`,
                            bodyText: `Remove ${line.quantity}x ${prodName} (${srvName}) from this draft order?`,
                            onConfirmDelete: removeLine,
                          });
                        } else {
                          removeLine();
                        }
                      }}
                      className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                      title="Delete order line"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              );
            })}
          </div>

          {/* Discounts, Add-to-Order Extra Charge & Payment */}
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 pt-3 border-t border-slate-200/70 dark:border-white/12 items-start">
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
                Order Discount ({sym})
              </label>
              <input
                type="number"
                min={0}
                value={orderDiscount}
                onChange={(e) => setOrderDiscount(Number(e.target.value))}
                className="w-full px-3 py-2 min-h-[40px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="md:col-span-4 p-3 rounded-xl liquid-glass-subtle space-y-2">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={addAdditionalToOrder}
                  onChange={(e) => setAddAdditionalToOrder(e.target.checked)}
                />
                Add to Order: Extra Treatment / Charge
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  disabled={!addAdditionalToOrder}
                  value={additionalChargeLabel}
                  onChange={(e) => setAdditionalChargeLabel(e.target.value)}
                  className="px-2.5 py-1.5 min-h-[38px] text-xs rounded-lg border text-slate-900 dark:text-slate-100 disabled:opacity-50"
                />
                <input
                  type="number"
                  min={0}
                  disabled={!addAdditionalToOrder}
                  value={additionalCharge}
                  onChange={(e) => setAdditionalCharge(Number(e.target.value))}
                  placeholder={`Amount (${sym})`}
                  className="px-2.5 py-1.5 min-h-[38px] text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 disabled:opacity-50"
                />
              </div>
            </div>

            <div className="md:col-span-6 p-3 rounded-xl liquid-glass-subtle space-y-3">
              {availableCustomerAdvance > 0 && (
                <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-400/30 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                      Customer Advance Available: {formatMoney(availableCustomerAdvance, sym)}
                    </p>
                    <p className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                      Applied advance reduces cash/bank payment and posts DR 2100 Customer Advances.
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      max={Math.min(availableCustomerAdvance, draftTotal)}
                      step="0.01"
                      value={advanceToUse}
                      onChange={(e) => setAdvanceToUse(Math.max(0, Number(e.target.value) || 0))}
                      className="w-24 px-2 py-1 min-h-[34px] text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                      aria-label="Customer advance amount to apply"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setAdvanceToUse(
                          Number(Math.min(availableCustomerAdvance, draftTotal).toFixed(2))
                        )
                      }
                      className="px-2.5 py-1 min-h-[34px] text-[11px] font-semibold rounded-lg btn-secondary whitespace-nowrap"
                    >
                      Use Max
                    </button>
                  </div>
                </div>
              )}
              <SplitPaymentInput
                accounts={state.accounts}
                currencySymbol={sym}
                splits={initialSplits}
                onChange={setInitialSplits}
                maxTotal={remainingAfterAdvance}
                label={
                  effectiveAdvanceToUse > 0
                    ? `Cash / Bank Payment (${sym}) — Remaining ${formatMoney(remainingAfterAdvance, sym)}`
                    : `Initial Payment (${sym}) — Single or Split`
                }
                allowZero
                onAddMoneyAccount={onAddMoneyAccount}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Order notes or special garment care instructions..."
              className="flex-1 min-w-[240px] px-3 py-2 min-h-[40px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
            />
            <div className="flex items-center gap-4">
              <div className="text-right">
                {draftItemDiscountTotal > 0 && (
                  <p className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 tabular-nums">
                    Item Discounts: -{formatMoney(draftItemDiscountTotal, sym)}
                  </p>
                )}
                <span className="text-xs text-slate-500 dark:text-slate-400">Order Total</span>
                <p className="text-lg font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {formatMoney(draftTotal, sym)}
                </p>
              </div>
              <button
                type="submit"
                className="btn-primary min-h-[44px] sm:min-h-[38px] px-5 py-2.5 text-xs font-semibold rounded-xl active:scale-[0.97] whitespace-nowrap"
              >
                Create Order &amp; Sync Calendar
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Scroll-Aware Sticky Search & Stage Filter */}
      <div
        className={`sticky-filter-bar md:sticky md:top-[4.25rem] z-10 flex flex-col md:flex-row md:items-center justify-between gap-2 rounded-2xl ${
          isScrolled ? 'py-1.5 px-3 liquid-glass-elevated' : 'p-2.5 liquid-glass'
        }`}
      >
        <div className="flex items-center gap-2 flex-1 md:max-w-sm">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order ID or customer..."
              className="w-full pl-9 pr-3 py-1.5 min-h-[38px] text-xs rounded-full md:rounded-xl border text-slate-900 dark:text-[#F8FAFC] placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          <button
            type="button"
            onClick={() => setMobileFilterOpen(true)}
            className={`md:hidden crystal-capsule shrink-0 inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap ${
              stageFilter !== 'ALL' ? 'btn-primary' : 'liquid-glass-subtle text-slate-900 dark:text-white'
            }`}
            aria-label="Open order stage filters"
          >
            <Filter className="w-3.5 h-3.5 shrink-0" />
            <span>{stageFilter === 'ALL' ? 'Filters' : stageFilter}</span>
          </button>
        </div>

        <div className="hidden md:block">
          <SlidingTabs
            options={stages.map((st) => ({
              id: st,
              label: st === 'ALL' ? 'All' : st,
            }))}
            value={stageFilter as 'ALL' | OrderStage}
            onChange={(next) => setStageFilter(next)}
            ariaLabel="Filter orders by stage"
          />
        </div>
      </div>

      {/* Order Queue + Detail Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <ExpandableHistoryCard
          className="lg:col-span-5"
          title="Orders Queue"
          icon={<PackageCheck className="w-4 h-4" />}
          countBadge={
            <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-500/10 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {filteredOrders.length}
            </span>
          }
          maxHeightClass="max-h-[420px]"
          bodyClassName="divide-y divide-slate-200/60 dark:divide-white/10"
          modalTitle="Retail Orders History & Queue"
          modalSubtitle={`${filteredOrders.length} orders · Net ${formatMoney(filteredTotalNet, sym)} · Due ${formatMoney(filteredTotalDue, sym)}`}
          headerActions={
            <button
              type="button"
              onClick={exportFilteredOrdersCsv}
              className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium"
              title="Export filtered orders CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          }
          footer={
            <WindowPaginationFooter
              shownCount={Math.min(orderLimit, filteredOrders.length)}
              totalCount={filteredOrders.length}
              onShowMore={() => setOrderLimit((n) => n + 25)}
              onShowAll={() => setOrderLimit(filteredOrders.length)}
              itemLabel="orders"
            />
          }
          renderExpanded={() => (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse erp-table">
                <thead>
                  <tr className="border-b border-slate-200/70 dark:border-white/12 font-semibold whitespace-nowrap">
                    <th className="py-2.5 px-3">Order ID</th>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Customer</th>
                    <th className="py-2.5 px-3">Delivery</th>
                    <th className="py-2.5 px-3">Stage</th>
                    <th className="py-2.5 px-3 text-right">Total</th>
                    <th className="py-2.5 px-3 text-right">Due</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                  {filteredOrders.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        No orders match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredOrders.map((o) => (
                      <OrderTableRow
                        key={o.id}
                        order={o}
                        sym={sym}
                        theme={theme}
                        onSelect={setSelectedOrderId}
                        onOpenToken={handleOpenTokenDoc}
                      />
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        >
          {filteredOrders.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No orders match the current filter.
            </div>
          ) : (
            filteredOrders.slice(0, orderLimit).map((o) => {
              const isSelected = activeOrder?.id === o.id;
              const isExpanded = expandedOrderId === o.id;
              const due = Math.max(0, o.totalAmount - o.paidAmount);
              const lineDiscountSum = o.lines.reduce((s, l) => s + (l.discount || 0), 0);
              const totalDiscountSum = Number((lineDiscountSum + (o.orderDiscount || 0)).toFixed(2));
              const totalRewashQty = o.lines.reduce((s, l) => s + (l.quantityRewash || 0), 0);
              const remainingPieces = o.lines.reduce(
                (s, l) => s + Math.max(0, l.quantityReceived - l.quantityDelivered),
                0
              );

              const quickAdvance = !o.physicallyReceived || o.stage === 'Not yet received'
                ? {
                    label: 'Confirm Recv',
                    onRun: () =>
                      onAdvanceStage(o.id, 'Received', 'Physical garment count verified via 1-tap'),
                  }
                : o.stage === 'Received'
                  ? {
                      label: 'Start Wash',
                      onRun: () =>
                        onAdvanceStage(o.id, 'Processing', 'Loaded into wash batch via 1-tap'),
                    }
                  : o.stage === 'Processing'
                    ? {
                        label: 'Mark Ready',
                        onRun: () =>
                          onAdvanceStage(o.id, 'Ready to deliver', 'QC & pressing done via 1-tap'),
                      }
                    : o.stage === 'Ready to deliver' && remainingPieces > 0
                      ? {
                          label: 'Deliver All',
                          onRun: () => {
                            const map: Record<string, number> = {};
                            o.lines.forEach((ln) => {
                              const rem = Math.max(0, ln.quantityReceived - ln.quantityDelivered);
                              if (rem > 0) map[ln.id] = rem;
                            });
                            onPartialDeliver(o.id, map);
                          },
                        }
                      : null;

              const orderCustomerPhone = customerPhoneById.get(o.customerId) || '';
              const waText = encodeURIComponent(
                `${state.settings.companyName || 'Rinse'} · Order ${o.id}\nCustomer: ${
                  o.customerName
                }\nStatus: ${o.stage}\nTotal: ${formatMoney(o.totalAmount, sym)}${
                  due > 0.01 ? `\nBalance Due: ${formatMoney(due, sym)}` : '\nPaid in Full'
                }`
              );
              const whatsappHref = orderCustomerPhone
                ? `https://wa.me/${orderCustomerPhone}?text=${waText}`
                : `https://wa.me/?text=${waText}`;

              return (
                <MobileSwipeActionCard
                  key={o.id}
                  rightActionLabel={
                    quickAdvance
                      ? quickAdvance.label === 'Deliver All'
                        ? 'Delivered'
                        : quickAdvance.label
                      : undefined
                  }
                  onRightAction={
                    quickAdvance
                      ? () => {
                          setSelectedOrderId(o.id);
                          quickAdvance.onRun();
                        }
                      : undefined
                  }
                  whatsappHref={whatsappHref}
                  whatsappLabel="WhatsApp"
                  onPrintAction={() => onOpenDocument('token', o.id)}
                  printLabel="Token"
                >
                  <div
                    className={`transition-colors border-l-2 ${
                      isExpanded
                        ? 'border-l-[#0071E3] bg-sky-500/10'
                        : isSelected
                        ? 'border-l-[#0071E3]/70 bg-white/40 dark:bg-white/10'
                        : 'border-l-transparent hover:bg-white/30 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      setSelectedOrderId(o.id);
                      setDeliverQtyMap({});
                      setExcLineId(o.lines[0]?.id || '');
                      setExpandedOrderId((prev) => (prev === o.id ? null : o.id));
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedOrderId(o.id);
                        setDeliverQtyMap({});
                        setExcLineId(o.lines[0]?.id || '');
                        setExpandedOrderId((prev) => (prev === o.id ? null : o.id));
                      }
                    }}
                    aria-expanded={isExpanded}
                    className="w-full text-left p-2.5 sm:p-3 space-y-1 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]"
                  >
                    {/* Compact Row 1: Order ID + Customer + Stage */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-slate-400 dark:text-slate-400 shrink-0 transition-transform duration-200 ${
                            isExpanded ? 'rotate-180 text-[#0071E3] dark:text-[#38BDF8]' : ''
                          }`}
                        />
                        <span className="font-mono text-xs font-bold text-slate-900 dark:text-slate-100 shrink-0">
                          {o.id}
                        </span>
                        <span className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
                          · {o.customerName}
                        </span>
                      </div>
                      <span className={`${getOrderStageBadgeStyle(o.stage, theme)} shrink-0`}>
                        {o.stage}
                      </span>
                    </div>

                    {/* Compact Row 2: Total / Due + Date + 1-Tap Stage Advance */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pl-5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                          {formatMoney(o.totalAmount, sym)}
                        </span>
                        <span
                          className={`font-mono ${
                            due > 0.01
                              ? 'text-amber-700 dark:text-amber-400 font-semibold'
                              : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {due > 0.01 ? `Due ${formatMoney(due, sym)}` : 'Paid'}
                        </span>
                        <span className="hidden sm:inline truncate">
                          · {o.deliveryOptionName}
                        </span>
                      </div>
                      {quickAdvance && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedOrderId(o.id);
                            quickAdvance.onRun();
                          }}
                          className="shrink-0 min-h-[38px] md:min-h-[28px] px-2.5 py-1 md:py-0.5 rounded-lg text-[11px] font-semibold bg-[#0071E3]/12 dark:bg-sky-500/20 text-[#0071E3] dark:text-sky-300 border border-[#0071E3]/30 dark:border-sky-400/35 hover:bg-[#0071E3] hover:text-white dark:hover:bg-sky-500 dark:hover:text-white transition-colors whitespace-nowrap"
                        >
                          {quickAdvance.label} →
                        </button>
                      )}
                    </div>
                  </div>

                  <SqueezeExpandDrawer open={isExpanded}>
                    <div className="px-3.5 pb-3 pt-2 border-t border-slate-200/60 dark:border-white/12 space-y-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <div className="flex items-center justify-between font-medium text-slate-700 dark:text-slate-200">
                        <span>
                          Items ({o.lines.length}) · Due{' '}
                          {new Date(o.expectedDeliveryAt).toLocaleDateString()}
                        </span>
                        <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                          Net {formatMoney(o.totalAmount, sym)}
                        </span>
                      </div>
                      <ul className="space-y-1">
                        {o.lines.map((line) => (
                          <li key={line.id} className="flex items-center justify-between gap-2">
                            <span className="truncate">
                              {line.quantityOrdered}x {line.productName} · {line.serviceName}
                              {line.discount > 0 && (
                                <span className="ml-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                  (-{formatMoney(line.discount, sym)})
                                </span>
                              )}
                            </span>
                            <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200 shrink-0">
                              {formatMoney(
                                computeLineNetAmount(
                                  line.quantityOrdered,
                                  line.unitPrice,
                                  line.discount
                                ).net,
                                sym
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                      {o.notes && (
                        <p className="text-[11px] italic text-slate-500 dark:text-slate-400 truncate">
                          Note: {o.notes}
                        </p>
                      )}
                      {(totalDiscountSum > 0 || totalRewashQty > 0 || o.exceptions.length > 0) && (
                        <div className="pt-1.5 border-t border-slate-200/50 dark:border-white/12 flex flex-wrap items-center justify-between gap-2">
                          {totalDiscountSum > 0 && (
                            <span className="text-emerald-700 dark:text-emerald-400 font-medium font-mono tabular-nums">
                              Discounts: -{formatMoney(totalDiscountSum, sym)}
                            </span>
                          )}
                          {(totalRewashQty > 0 || o.exceptions.length > 0) && (
                            <span className="text-amber-700 dark:text-amber-400 font-medium">
                              Rewash/Exceptions: {Math.max(totalRewashQty, o.exceptions.length)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </SqueezeExpandDrawer>
                  </div>
                </MobileSwipeActionCard>
              );
            })
          )}
        </ExpandableHistoryCard>

        <div className="lg:col-span-7 space-y-4 min-w-0">
          {activeOrder ? (
            <>
              <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-white/12">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{activeOrder.id}</span>
                      {canEditIssuedIds && onRenameOrderId && !editingOrderId && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingOrderId(true);
                            setRenameOrderInput(activeOrder.id);
                            setRenameOrderErr('');
                          }}
                          className="inline-flex items-center gap-1 text-[11px] text-[#0071E3] dark:text-[#38BDF8] hover:underline"
                          title="Authorized Order ID change (logged to Black Box)"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit ID
                        </button>
                      )}
                      <span>·</span>
                      <span>{activeOrder.deliveryOptionName}</span>
                      <span>·</span>
                      <span
                        className={
                          activeOrder.physicallyReceived
                            ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                            : 'text-amber-700 dark:text-amber-400 font-medium'
                        }
                      >
                        {activeOrder.physicallyReceived ? 'Physically Received' : 'Awaiting Physical Receipt'}
                      </span>
                    </div>
                    {editingOrderId && (
                      <div className="mt-2 p-2.5 rounded-xl liquid-glass-subtle flex flex-wrap items-center gap-2">
                        <input
                          value={renameOrderInput}
                          maxLength={30}
                          onChange={(e) => {
                            setRenameOrderInput(e.target.value);
                            setRenameOrderErr('');
                          }}
                          className="px-2.5 py-1 min-h-[34px] text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const res = validateCustomSmartId(
                              renameOrderInput,
                              new Set(
                                Array.from(existingOrderIds).filter(
                                  (x) => x !== activeOrder.id.toLowerCase()
                                )
                              ),
                              orderRule
                            );
                            if (!res.valid) {
                              setRenameOrderErr(res.error || 'Invalid Order ID');
                              return;
                            }
                            if (onRenameOrderId?.(activeOrder.id, res.cleanId)) {
                              setSelectedOrderId(res.cleanId);
                              setEditingOrderId(false);
                            }
                          }}
                          className="px-2.5 py-1 min-h-[34px] text-xs font-semibold rounded-lg bg-[#0071E3] text-white"
                        >
                          Save ID
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingOrderId(false)}
                          className="px-2 py-1 min-h-[34px] text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                        >
                          Cancel
                        </button>
                        {renameOrderErr && (
                          <span className="text-[11px] text-red-600 dark:text-red-400 w-full">{renameOrderErr}</span>
                        )}
                      </div>
                    )}
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1">
                      {activeOrder.customerName}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                      Expected delivery:{' '}
                      {new Date(activeOrder.expectedDeliveryAt).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {isOwner && onOwnerCustomizeOrder && !isCancelledOrder(activeOrder) && (
                      <button
                        type="button"
                        onClick={() => {
                          const linkedInv = activeOrder.invoiceId
                            ? state.invoices.find((i) => i.id === activeOrder.invoiceId)
                            : undefined;
                          setCustOrderCustomerId(activeOrder.customerId);
                          setCustOrderDate(toDateInputValue(activeOrder.createdAt));
                          setCustExpectedDate(toDateInputValue(activeOrder.expectedDeliveryAt));
                          setCustInvoiceDate(
                            toDateInputValue(linkedInv?.issuedAt || activeOrder.createdAt)
                          );
                          setCustDeliveryOptionId(activeOrder.deliveryOptionId);
                          setCustStage(activeOrder.stage);
                          setCustPhysicallyReceived(activeOrder.physicallyReceived);
                          setCustLines(activeOrder.lines.map((l) => ({ ...l })));
                          setCustDiscount(activeOrder.orderDiscount);
                          setCustExtraCharge(activeOrder.additionalCharge);
                          setCustExtraLabel(activeOrder.additionalChargeLabel || 'Extra Charge');
                          setCustAddExtra(activeOrder.addAdditionalToOrder);
                          setCustPaidSplits(
                            activeOrder.paymentSplits && activeOrder.paymentSplits.length > 0
                              ? activeOrder.paymentSplits.map((s) => ({ ...s }))
                              : [
                                  {
                                    accountCode: defaultMoneyAccountCode,
                                    accountName: moneyAccounts[0]?.name,
                                    amount: activeOrder.paidAmount,
                                  },
                                ]
                          );
                          setCustNotes(activeOrder.notes || '');
                          setCustomizeOrderOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 active:scale-[0.97] whitespace-nowrap"
                        title="Owner Customize Order, Items, Dates & Payments"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                        Customize
                      </button>
                    )}
                    {activeOrder.invoiceId && (
                      <button
                        onClick={() => onOpenDocument('invoice', activeOrder.invoiceId!)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl btn-secondary active:scale-[0.97] whitespace-nowrap"
                      >
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                        Invoice {activeOrder.invoiceId}
                      </button>
                    )}
                    <button
                      onClick={() => onOpenDocument('token', activeOrder.id)}
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl btn-secondary active:scale-[0.97] whitespace-nowrap"
                    >
                      <Tag className="w-3.5 h-3.5 shrink-0" />
                      Print Token / QR
                    </button>
                    {onCancelOrder &&
                      !isCancelledOrder(activeOrder) &&
                      !activeOrder.isOpening &&
                      (activeOrder.paidAmount > 0 || Boolean(activeOrder.invoiceId)) && (
                        <button
                          type="button"
                          onClick={() => {
                            const linkedInv = state.invoices.find(
                              (inv) => inv.id === activeOrder.invoiceId || inv.orderId === activeOrder.id
                            );
                            const ledgerPos = computeOrderLedgerPosition({
                              order: activeOrder,
                              invoice: linkedInv,
                              accounts: state.accounts,
                              journalEntries: state.journalEntries,
                            });
                            const cashPaid = Math.max(0, ledgerPos.netCashDebit);
                            const firstCashAcc =
                              ledgerPos.cashByAccount.find((c) => c.netDebit > 0)?.accountCode ||
                              activeOrder.paymentSplits?.[0]?.accountCode ||
                              defaultMoneyAccountCode;
                            setCancelTargetOrder(activeOrder);
                            setCancelDate(toDateInputValue());
                            setCancelReason('');
                            setCancelRefundMode('refund');
                            setCancelRefundSplits(
                              cashPaid > 0
                                ? [
                                    {
                                      accountCode: firstCashAcc,
                                      accountName: moneyAccounts.find((a) => a.code === firstCashAcc)?.name,
                                      amount: cashPaid,
                                    },
                                  ]
                                : []
                            );
                          }}
                          className="inline-flex items-center justify-center min-h-[38px] gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border border-rose-300/60 dark:border-rose-400/35 bg-rose-500/10 text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 active:scale-[0.97] whitespace-nowrap"
                          title="Cancel order, void invoice & post dated reversing journal"
                        >
                          <Ban className="w-3.5 h-3.5 shrink-0" />
                          Cancel Order
                        </button>
                      )}
                    {onRequestDelete &&
                      !isCancelledOrder(activeOrder) &&
                      !activeOrder.isOpening &&
                      !(activeOrder.paidAmount > 0 || Boolean(activeOrder.invoiceId)) && (
                        <button
                          type="button"
                          onClick={() => {
                            onRequestDelete({
                              itemType: 'Retail Order',
                              itemNameOrId: `${activeOrder.id} (${activeOrder.customerName})`,
                              bodyText: `Order ${activeOrder.id} for ${activeOrder.customerName} will be permanently deleted. This cannot be undone.`,
                              onConfirmDelete: () => onDeleteOrder?.(activeOrder.id),
                            });
                          }}
                          className="inline-flex items-center justify-center min-h-[38px] gap-1 px-2.5 py-1.5 text-xs font-medium rounded-xl border border-red-300/40 dark:border-red-400/30 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 active:scale-[0.97]"
                          title="Delete unposted order"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                  </div>
                </div>

                {isCancelledOrder(activeOrder) && (
                  <div className="p-3 rounded-xl border border-rose-300/50 dark:border-rose-400/30 bg-rose-500/10 text-xs text-rose-800 dark:text-rose-200 space-y-1">
                    <p className="font-semibold flex items-center gap-1.5">
                      <Ban className="w-4 h-4 shrink-0" />
                      Order Cancelled — Invoice Voided &amp; Sales Reversed
                    </p>
                    <p className="text-[11px] opacity-90">
                      {activeOrder.cancelledAt ? `Cancelled on ${new Date(activeOrder.cancelledAt).toLocaleDateString()}. ` : ''}
                      {activeOrder.cancelReason ? `Reason: ${activeOrder.cancelReason}. ` : ''}
                      {activeOrder.cancelledRefundMode === 'refund' && (activeOrder.cancelledRefundAmount || 0) > 0
                        ? `Refunded ${formatMoney(activeOrder.cancelledRefundAmount || 0, sym)}. `
                        : ''}
                      {activeOrder.cancelledRefundMode === 'advance' && (activeOrder.cancelledRefundAmount || 0) > 0
                        ? `Kept ${formatMoney(activeOrder.cancelledRefundAmount || 0, sym)} as customer advance. `
                        : ''}
                      {(activeOrder.cancelledAdvanceReturned || 0) > 0
                        ? `Returned applied advance ${formatMoney(activeOrder.cancelledAdvanceReturned || 0, sym)}.`
                        : ''}
                    </p>
                  </div>
                )}

                {/* Stage Transition Controls */}
                {!isCancelledOrder(activeOrder) && (
                  <div className="flex flex-wrap items-center gap-2">
                    {!activeOrder.physicallyReceived && (
                      <button
                        onClick={() =>
                          onAdvanceStage(
                            activeOrder.id,
                            'Received',
                            'Physical garment count verified at intake'
                          )
                        }
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 active:scale-[0.97]"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        Confirm Physical Receipt
                      </button>
                    )}
                    {activeOrder.stage === 'Received' && (
                      <button
                        onClick={() => onAdvanceStage(activeOrder.id, 'Processing', 'Loaded into wash batch')}
                        className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#0071E3] text-white hover:bg-[#0077ED] active:scale-[0.97]"
                      >
                        Start Processing
                      </button>
                    )}
                    {activeOrder.stage === 'Processing' && (
                      <button
                        onClick={() =>
                          onAdvanceStage(activeOrder.id, 'Ready to deliver', 'Pressing & QC complete')
                        }
                        className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-[#0071E3] text-white hover:bg-[#0077ED] active:scale-[0.97]"
                      >
                        Mark Ready to Deliver
                      </button>
                    )}
                  </div>
                )}

                {/* Order Items & Partial Delivery */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
                    <thead>
                      <tr className="border-b border-slate-200/70 dark:border-white/12">
                        <th className="py-2 pr-2">Item &amp; Service</th>
                        <th className="py-2 px-2 text-right">Recv</th>
                        <th className="py-2 px-2 text-right">Deliv</th>
                        <th className="py-2 px-2 text-right">Rewash</th>
                        <th className="py-2 px-2 text-right">Pending</th>
                        <th className="py-2 pl-2 text-right">Deliver Now</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                      {activeOrder.lines.map((line: OrderLine) => {
                        const remaining = Math.max(
                          0,
                          line.quantityReceived - line.quantityDelivered
                        );
                        return (
                          <tr key={line.id}>
                            <td className="py-3 pr-2">
                              <p className="font-semibold text-slate-900 dark:text-slate-100">
                                {line.productName} · {line.serviceName}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                {line.quantityOrdered} pcs @ {formatMoney(line.unitPrice, sym)}
                              </p>
                            </td>
                            <td className="py-3 px-2 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {line.quantityReceived}
                            </td>
                            <td className="py-3 px-2 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 font-medium">
                              {line.quantityDelivered}
                            </td>
                            <td className="py-3 px-2 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                              {line.quantityRewash}
                            </td>
                            <td className="py-3 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                              {remaining}
                            </td>
                            <td className="py-3 pl-2 text-right">
                              {remaining > 0 && activeOrder.physicallyReceived ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={remaining}
                                  value={deliverQtyMap[line.id] ?? 0}
                                  onChange={(e) =>
                                    setDeliverQtyMap((prev) => ({
                                      ...prev,
                                      [line.id]: Math.min(
                                        remaining,
                                        Math.max(0, Number(e.target.value))
                                      ),
                                    }))
                                  }
                                  className="w-16 px-2 py-1 min-h-[34px] text-right font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                                />
                              ) : (
                                <span className="text-slate-400 dark:text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {activeOrder.physicallyReceived &&
                  activeOrder.lines.some((l) => l.quantityReceived > l.quantityDelivered) && (
                    <div className="flex justify-end">
                      <button
                        onClick={() => {
                          onPartialDeliver(activeOrder.id, deliverQtyMap);
                          setDeliverQtyMap({});
                        }}
                        className="btn-primary min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl active:scale-[0.97]"
                      >
                        Record Partial / Full Delivery
                      </button>
                    </div>
                  )}

                {/* Order Financial Summary & Payment */}
                <div className="pt-4 border-t border-slate-200/70 dark:border-white/12 flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="text-xs space-y-1 tabular-nums">
                    <p className="text-slate-600 dark:text-slate-300">
                      Total: <strong className="font-mono text-slate-900 dark:text-slate-100">{formatMoney(activeOrder.totalAmount, sym)}</strong>
                      {activeOrder.addAdditionalToOrder && (
                        <span> (includes {activeOrder.additionalChargeLabel}: {formatMoney(activeOrder.additionalCharge, sym)})</span>
                      )}
                    </p>
                    <p className="text-slate-600 dark:text-slate-300">
                      Paid: <span className="font-mono text-emerald-700 dark:text-emerald-400">{formatMoney(activeOrder.paidAmount, sym)}</span> · Due:{' '}
                      <strong className="font-mono text-slate-900 dark:text-slate-100">
                        {formatMoney(Math.max(0, activeOrder.totalAmount - activeOrder.paidAmount), sym)}
                      </strong>
                    </p>
                    {activeOrder.paymentSplits && activeOrder.paymentSplits.length > 0 && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Channels:{' '}
                        {activeOrder.paymentSplits
                          .map((s) => `${s.accountName || s.accountCode} ${formatMoney(s.amount, sym)}`)
                          .join(' + ')}
                      </p>
                    )}
                  </div>

                    {!isCancelledOrder(activeOrder) &&
                      activeOrder.totalAmount - activeOrder.paidAmount > 0.01 && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const remainingDue = Math.max(
                          0,
                          Number((activeOrder.totalAmount - activeOrder.paidAmount).toFixed(2))
                        );
                        const valid = collectSplits.filter((s) => Number(s.amount) > 0);
                        const totalCollect = Number(
                          valid.reduce((s, sp) => s + Number(sp.amount || 0), 0).toFixed(2)
                        );
                        if (totalCollect <= 0 || totalCollect > remainingDue + 0.01) return;
                        onCollectOrderPayment(
                          activeOrder.id,
                          totalCollect,
                          valid[0].accountCode,
                          valid
                        );
                        setCollectSplits([
                          {
                            accountCode: defaultMoneyAccountCode,
                            accountName: moneyAccounts[0]?.name,
                            amount: 0,
                          },
                        ]);
                      }}
                      className="flex flex-col sm:flex-row sm:items-end gap-2 w-full lg:w-auto lg:min-w-[340px]"
                    >
                      <div className="flex-1">
                        <SplitPaymentInput
                          accounts={state.accounts}
                          currencySymbol={sym}
                          splits={collectSplits}
                          onChange={setCollectSplits}
                          maxTotal={Math.max(
                            0,
                            Number((activeOrder.totalAmount - activeOrder.paidAmount).toFixed(2))
                          )}
                          compact
                          label="After Delivery / Final Payment"
                          onAddMoneyAccount={onAddMoneyAccount}
                        />
                      </div>
                      <button
                        type="submit"
                        className="min-h-[38px] px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#0071E3] text-white hover:bg-[#0077ED] active:scale-[0.97] whitespace-nowrap self-end"
                      >
                        Collect
                      </button>
                    </form>
                  )}
                </div>
              </div>

              {/* Rewash & Exception Log + Stage History */}
              <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Rewash, Damage &amp; Exception Log
                </h3>

                {activeOrder.exceptions.length > 0 && (
                  <div className="space-y-2">
                    {activeOrder.exceptions.map((exc) => (
                      <div
                        key={exc.id}
                        className="p-3 rounded-xl liquid-glass-subtle flex items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {exc.type} ({exc.qty}x {exc.productName})
                            </span>
                            <span className="text-slate-400 dark:text-slate-400">·</span>
                            <span className="text-slate-500 dark:text-slate-400 font-mono">
                              {new Date(exc.date).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 mt-0.5">{exc.reason}</p>
                        </div>
                        {!exc.resolved ? (
                          <button
                            onClick={() => onResolveException(activeOrder.id, exc.id)}
                            className="btn-secondary inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg hover:border-emerald-600 hover:text-emerald-700 dark:hover:text-emerald-400 whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Resolve
                          </button>
                        ) : (
                          <span className="text-emerald-700 dark:text-emerald-400 font-medium">Resolved</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const targetLine =
                      activeOrder.lines.find((l) => l.id === excLineId) || activeOrder.lines[0];
                    if (!targetLine || !excReason.trim()) return;
                    onAddException(activeOrder.id, {
                      type: excType,
                      lineId: targetLine.id,
                      productName: targetLine.productName,
                      serviceName: targetLine.serviceName,
                      qty: excQty,
                      reason: excReason.trim(),
                    });
                    setExcReason('');
                  }}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2.5 pt-2 border-t border-slate-200/70 dark:border-white/12"
                >
                  <LiquidGlassSelect
                    value={excLineId || activeOrder.lines[0]?.id || ''}
                    onChange={(e) => setExcLineId(e.target.value)}
                    className="md:col-span-3 px-2.5 py-1.5 min-h-[38px] text-xs rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {activeOrder.lines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.productName} ({l.serviceName})
                      </option>
                    ))}
                  </LiquidGlassSelect>
                  <LiquidGlassSelect
                    value={excType}
                    onChange={(e) => setExcType(e.target.value as OrderException['type'])}
                    className="md:col-span-2 px-2.5 py-1.5 min-h-[38px] text-xs rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    <option value="Rewash">Rewash</option>
                    <option value="Damaged">Damaged</option>
                    <option value="Missing">Missing</option>
                    <option value="Rejected">Rejected</option>
                    <option value="Returned">Returned</option>
                  </LiquidGlassSelect>
                  <input
                    type="number"
                    min={1}
                    value={excQty}
                    onChange={(e) => setExcQty(Math.max(1, Number(e.target.value)))}
                    className="md:col-span-1 px-2.5 py-1.5 min-h-[38px] text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                  />
                  <input
                    type="text"
                    required
                    value={excReason}
                    onChange={(e) => setExcReason(e.target.value)}
                    placeholder="Reason for exception..."
                    className="md:col-span-4 px-2.5 py-1.5 min-h-[38px] text-xs rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                  />
                  <button
                    type="submit"
                    className="md:col-span-2 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 text-white hover:bg-amber-700 active:scale-[0.97]"
                  >
                    Log Event
                  </button>
                </form>

                {/* Stage History */}
                <div className="pt-3 border-t border-slate-200/70 dark:border-white/12">
                  <h4 className="text-xs font-semibold text-slate-500 dark:text-slate-400 mb-2">Stage Timeline</h4>
                  <div className="space-y-1.5 text-xs">
                    {activeOrder.stageHistory.map((ev, idx) => (
                      <div key={idx} className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                        <span>
                          <strong className="text-slate-800 dark:text-slate-100">{ev.stage}</strong>
                          {ev.note ? ` — ${ev.note}` : ''} · {ev.user}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400 dark:text-slate-400 tabular-nums">
                          {new Date(ev.timestamp).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="liquid-glass rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Select an order to inspect physical tracking, partial delivery, and billing.
            </div>
          )}
        </div>
      </div>

      <ZeroPriceWarningModal
        open={zeroWarningOpen}
        lines={zeroWarningLines}
        currencySymbol={sym}
        onGoBackAndFix={() => {
          setHighlightedLineKeys(new Set(zeroWarningLines.map((l) => l.rowKey)));
          setZeroWarningOpen(false);
        }}
        onContinue={() => {
          const approved = zeroWarningLines.map((l) => ({
            productName: l.productName,
            serviceName: l.serviceName,
            quantity: l.quantity,
          }));
          setZeroWarningOpen(false);
          commitOrderSubmission(approved);
        }}
      />

      {/* Owner-Only Customize Order Modal */}
      {isOwner && customizeOrderOpen && activeOrder && onOwnerCustomizeOrder && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center p-2.5 sm:p-6 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs overflow-y-auto"
          onClick={() => setCustomizeOrderOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              const validSplits = custPaidSplits.filter((s) => Number(s.amount) > 0);
              const totalPaid = Number(
                validSplits.reduce((s, sp) => s + Number(sp.amount || 0), 0).toFixed(2)
              );
              onOwnerCustomizeOrder(activeOrder.id, {
                customerId: custOrderCustomerId,
                createdAt: dateInputToIso(custOrderDate, activeOrder.createdAt),
                expectedDeliveryAt: dateInputToIso(
                  custExpectedDate,
                  activeOrder.expectedDeliveryAt
                ),
                invoiceIssuedAt: dateInputToIso(custInvoiceDate, activeOrder.createdAt),
                deliveryOptionId: custDeliveryOptionId,
                stage: custStage,
                physicallyReceived: custPhysicallyReceived,
                lines: custLines,
                orderDiscount: custDiscount,
                additionalCharge: custExtraCharge,
                additionalChargeLabel: custExtraLabel,
                addAdditionalToOrder: custAddExtra,
                paidAmount: totalPaid,
                paymentSplits: validSplits,
                notes: custNotes,
              });
              setCustomizeOrderOpen(false);
            }}
            className="w-full max-w-4xl liquid-glass-elevated rounded-2xl p-4 sm:p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Customize Order · {activeOrder.id}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Owner override: Edit dates, customer, garment lines, discounts, payments, or delete
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustomizeOrderOpen(false)}
                className="p-2 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Customer</label>
                <LiquidGlassSelect
                  value={custOrderCustomerId}
                  onChange={(e) => setCustOrderCustomerId(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  {state.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.id} — {c.name}
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Order Date</label>
                <input
                  type="date"
                  value={custOrderDate}
                  onChange={(e) => setCustOrderDate(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Invoice / Billing Date
                </label>
                <input
                  type="date"
                  value={custInvoiceDate}
                  onChange={(e) => setCustInvoiceDate(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Expected Delivery Date
                </label>
                <input
                  type="date"
                  value={custExpectedDate}
                  onChange={(e) => setCustExpectedDate(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Delivery Option
                </label>
                <LiquidGlassSelect
                  value={custDeliveryOptionId}
                  onChange={(e) => setCustDeliveryOptionId(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  {state.deliveryOptions.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Stage</label>
                <LiquidGlassSelect
                  value={custStage}
                  onChange={(e) => setCustStage(e.target.value as OrderStage)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  {(
                    [
                      'Not yet received',
                      'Received',
                      'Processing',
                      'Ready to deliver',
                      'Delivered',
                    ] as OrderStage[]
                  ).map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={custPhysicallyReceived}
                onChange={(e) => setCustPhysicallyReceived(e.target.checked)}
              />
              Items physically received
            </label>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Order Lines</span>
                <button
                  type="button"
                  onClick={() => {
                    const p = state.products[0];
                    const s = state.services[0];
                    setCustLines((prev) => [
                      ...prev,
                      {
                        id: `ol-cust-${Date.now()}`,
                        productId: p?.id || '',
                        productName: p?.name || 'Item',
                        serviceId: s?.id || '',
                        serviceName: s?.name || 'Service',
                        quantityOrdered: 1,
                        quantityReceived: custPhysicallyReceived ? 1 : 0,
                        quantityDelivered: 0,
                        quantityRewash: 0,
                        unitPrice: p && s ? resolveDefaultUnitPrice(custOrderCustomerId, p.id, s.id, custDeliveryOptionId) : 0,
                        discount: 0,
                      },
                    ]);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Item Line
                </button>
              </div>

              {custLines.map((line, i) => {
                const lineCalc = computeLineNetAmount(
                  line.quantityOrdered,
                  line.unitPrice,
                  line.discount
                );
                return (
                <div
                  key={line.id}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end p-2.5 rounded-xl liquid-glass-subtle"
                >
                  <div className="md:col-span-3">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Product</label>
                    <LiquidGlassSelect
                      value={line.productId}
                      onChange={(e) => {
                        const prod = state.products.find((p) => p.id === e.target.value);
                        setCustLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i
                              ? { ...row, productId: e.target.value, productName: prod?.name || row.productName }
                              : row
                          )
                        );
                      }}
                      className="w-full min-h-[34px] px-2 py-1.5 text-xs rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      {state.products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </LiquidGlassSelect>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Service</label>
                    <LiquidGlassSelect
                      value={line.serviceId}
                      onChange={(e) => {
                        const srv = state.services.find((s) => s.id === e.target.value);
                        setCustLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i
                              ? { ...row, serviceId: e.target.value, serviceName: srv?.name || row.serviceName }
                              : row
                          )
                        );
                      }}
                      className="w-full min-h-[34px] px-2 py-1.5 text-xs rounded-lg text-slate-900 dark:text-slate-100"
                    >
                      {state.services.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </LiquidGlassSelect>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Qty</label>
                    <input
                      type="number"
                      min={0}
                      value={line.quantityOrdered}
                      onChange={(e) => {
                        const q = Math.max(0, Number(e.target.value));
                        setCustLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const clampedDisc = computeLineNetAmount(
                              q,
                              row.unitPrice,
                              row.discount
                            ).discount;
                            return {
                              ...row,
                              quantityOrdered: q,
                              quantityReceived: custPhysicallyReceived ? q : 0,
                              discount: clampedDisc,
                            };
                          })
                        );
                      }}
                      className="w-full min-h-[34px] px-2 py-1.5 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Unit Price</label>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={line.unitPrice}
                      onChange={(e) => {
                        const price = Math.max(0, Number(e.target.value));
                        setCustLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const clampedDisc = computeLineNetAmount(
                              row.quantityOrdered,
                              price,
                              row.discount
                            ).discount;
                            return { ...row, unitPrice: price, discount: clampedDisc };
                          })
                        );
                      }}
                      className="w-full min-h-[34px] px-2 py-1.5 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                      Disc ({sym}){lineCalc.discountPct > 0 ? ` · ${lineCalc.discountPct}%` : ''}
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={lineCalc.gross}
                      step="0.5"
                      value={line.discount}
                      onChange={(e) => {
                        const clamped = computeLineNetAmount(
                          line.quantityOrdered,
                          line.unitPrice,
                          Math.max(0, Number(e.target.value))
                        ).discount;
                        setCustLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i ? { ...row, discount: clamped } : row
                          )
                        );
                      }}
                      className="w-full min-h-[34px] px-2 py-1.5 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-1 flex items-center justify-end gap-1 pb-1">
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                      {formatMoney(lineCalc.net, sym)}
                    </span>
                    {custLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCustLines((prev) => prev.filter((_, idx) => idx !== i))}
                        className="p-1 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 rounded-lg"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                );
              })}
            </div>

            {(() => {
              const lineSub = custLines.reduce(
                (s, l) => s + computeLineNetAmount(l.quantityOrdered, l.unitPrice, l.discount).net,
                0
              );
              const calcTotal = Math.max(
                0,
                Number((lineSub - custDiscount + (custAddExtra ? custExtraCharge : 0)).toFixed(2))
              );
              return (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3 pt-3 border-t border-slate-200/70 dark:border-white/12 items-start">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                      Order Discount ({sym})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={custDiscount}
                      onChange={(e) => setCustDiscount(Math.max(0, Number(e.target.value)))}
                      className="w-full min-h-[38px] px-2.5 py-2 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-4 space-y-1.5">
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={custAddExtra}
                        onChange={(e) => setCustAddExtra(e.target.checked)}
                      />
                      Include Extra Charge
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        disabled={!custAddExtra}
                        value={custExtraLabel}
                        onChange={(e) => setCustExtraLabel(e.target.value)}
                        className="px-2.5 py-1.5 text-xs rounded-lg border text-slate-900 dark:text-slate-100 disabled:opacity-50"
                      />
                      <input
                        type="number"
                        min={0}
                        disabled={!custAddExtra}
                        value={custExtraCharge}
                        onChange={(e) => setCustExtraCharge(Math.max(0, Number(e.target.value)))}
                        className="px-2.5 py-1.5 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100 disabled:opacity-50"
                      />
                    </div>
                  </div>
                  <div className="md:col-span-6">
                    <SplitPaymentInput
                      accounts={state.accounts}
                      currencySymbol={sym}
                      splits={custPaidSplits}
                      onChange={setCustPaidSplits}
                      maxTotal={calcTotal}
                      allowZero
                      label={`Paid Amount (Order Total: ${formatMoney(calcTotal, sym)})`}
                      onAddMoneyAccount={onAddMoneyAccount}
                    />
                  </div>
                </div>
              );
            })()}

            <div>
              <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Notes</label>
              <input
                value={custNotes}
                onChange={(e) => setCustNotes(e.target.value)}
                className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-200/70 dark:border-white/12">
              {onRequestDelete ? (
                <button
                  type="button"
                  onClick={() => {
                    setCustomizeOrderOpen(false);
                    onRequestDelete({
                      itemType: 'Retail Order (Owner Override)',
                      itemNameOrId: `${activeOrder.id} (${activeOrder.customerName})`,
                      bodyText: `Permanently delete order ${activeOrder.id} and reverse its linked invoice & ledger journals?`,
                      accountingProtected: false,
                      onConfirmDelete: () => onDeleteOrder?.(activeOrder.id),
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-xl border border-red-200 dark:border-red-400/30 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete Order
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCustomizeOrderOpen(false)}
                  className="btn-secondary px-4 py-2 min-h-[38px] text-xs font-medium rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn-primary px-5 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold rounded-xl active:scale-[0.97]"
                >
                  Save Customized Order &amp; Ledger
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Quantity Discount Rules Configuration Modal */}
      {showRulesModal && onUpdateQuantityDiscountRules && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs"
          onClick={() => setShowRulesModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl liquid-glass-elevated rounded-2xl p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Quantity &amp; Category Discount Rules
                </h3>
                <p className="text-slate-500 dark:text-slate-400">
                  Auto-fills per-item discounts when quantity reaches threshold; you can always override any line manually.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                className="p-2 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {rulesDraft.length === 0 && (
                <p className="text-slate-500 dark:text-slate-400 py-4 text-center">
                  No quantity discount rules yet. Click &ldquo;Add Rule&rdquo; to set up a threshold.
                </p>
              )}
              {rulesDraft.map((rule, idx) => (
                <div
                  key={rule.id}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end p-3 rounded-xl liquid-glass-subtle"
                >
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Rule Name</label>
                    <input
                      value={rule.name}
                      onChange={(e) =>
                        setRulesDraft((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r))
                        )
                      }
                      className="w-full px-2.5 py-1.5 min-h-[38px] rounded-lg border text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Category</label>
                    <input
                      value={rule.productCategory || 'ALL'}
                      onChange={(e) =>
                        setRulesDraft((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, productCategory: e.target.value } : r
                          )
                        )
                      }
                      placeholder="ALL or Bedding"
                      className="w-full px-2.5 py-1.5 min-h-[38px] rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Min Qty</label>
                    <input
                      type="number"
                      min={1}
                      value={rule.minQuantity}
                      onChange={(e) =>
                        setRulesDraft((prev) =>
                          prev.map((r, i) =>
                            i === idx
                              ? { ...r, minQuantity: Math.max(1, Number(e.target.value)) }
                              : r
                          )
                        )
                      }
                      className="w-full px-2.5 py-1.5 min-h-[38px] font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Type &amp; Val</label>
                    <div className="flex gap-1">
                      <LiquidGlassSelect
                        value={rule.discountType}
                        onChange={(e) =>
                          setRulesDraft((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? { ...r, discountType: e.target.value as 'percent' | 'amount' }
                                : r
                            )
                          )
                        }
                        className="px-1.5 py-1.5 min-h-[38px] rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        <option value="percent">%</option>
                        <option value="amount">{sym}</option>
                      </LiquidGlassSelect>
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={rule.discountValue}
                        onChange={(e) =>
                          setRulesDraft((prev) =>
                            prev.map((r, i) =>
                              i === idx
                                ? { ...r, discountValue: Math.max(0, Number(e.target.value)) }
                                : r
                            )
                          )
                        }
                        className="w-full px-2 py-1.5 min-h-[38px] font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-2 flex items-center justify-end gap-2 pb-1">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700 dark:text-slate-200">
                      <input
                        type="checkbox"
                        checked={rule.active}
                        onChange={(e) =>
                          setRulesDraft((prev) =>
                            prev.map((r, i) =>
                              i === idx ? { ...r, active: e.target.checked } : r
                            )
                          )
                        }
                      />
                      Active
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setRulesDraft((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="p-2 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 rounded-lg transition-colors"
                      aria-label="Delete rule"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200/70 dark:border-white/12">
              <button
                type="button"
                onClick={() =>
                  setRulesDraft((prev) => [
                    ...prev,
                    {
                      id: `qdr-${Date.now()}`,
                      name: '10+ Pieces Discount',
                      minQuantity: 10,
                      discountType: 'percent',
                      discountValue: 10,
                      productCategory: 'ALL',
                      active: true,
                    },
                  ])
                }
                className="btn-secondary inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl font-medium"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Rule
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowRulesModal(false)}
                  className="btn-secondary px-4 py-2 min-h-[38px] rounded-xl font-medium"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onUpdateQuantityDiscountRules(rulesDraft);
                    setShowRulesModal(false);
                  }}
                  className="btn-primary px-4 py-2 min-h-[44px] sm:min-h-[38px] rounded-xl font-semibold active:scale-[0.97]"
                >
                  Save Rules
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Mobile-Only (< 768px) Stage Filters Pull-to-Dismiss Crystal Bottom Sheet */}
      {mobileFilterOpen && (
        <div
          className="no-print md:hidden fixed inset-0 z-50 flex items-end justify-center bg-slate-950/35 dark:bg-black/60 md:backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-label="Filter Retail Orders by Stage"
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={filterSheetPull.sheetStyle}
            className="w-full liquid-glass-elevated rounded-t-[28px] rounded-b-none px-4 pb-[calc(18px+env(safe-area-inset-bottom,0px))] pt-0.5 space-y-3 animate-[sheetSlideUp_260ms_cubic-bezier(0.34,1.45,0.64,1)_both]"
          >
            <MobileSheetDragBar
              dragHandlers={filterSheetPull.dragHandlers}
              onDismiss={() => setMobileFilterOpen(false)}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Filter Orders by Stage
              </span>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="crystal-capsule w-8 h-8 rounded-full liquid-glass-subtle flex items-center justify-center text-slate-600 dark:text-slate-300"
                aria-label="Close stage filters"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {stages.map((st, idx) => {
                const isActive = stageFilter === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setStageFilter(st);
                      setMobileFilterOpen(false);
                    }}
                    style={{ '--fan-index': idx } as React.CSSProperties}
                    className={`crystal-capsule crystal-capsule-fan min-h-[44px] px-3.5 py-2 rounded-full text-xs font-semibold text-left flex items-center justify-between ${
                      isActive ? 'btn-primary' : 'liquid-glass-subtle text-slate-900 dark:text-white'
                    }`}
                  >
                    <span className="truncate">{st === 'ALL' ? 'All Orders' : st}</span>
                    {isActive && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Cancel Order Modal */}
      {cancelTargetOrder && (() => {
        const linkedInv = state.invoices.find(
          (inv) => inv.id === cancelTargetOrder.invoiceId || inv.orderId === cancelTargetOrder.id
        );
        const ledgerPos = computeOrderLedgerPosition({
          order: cancelTargetOrder,
          invoice: linkedInv,
          accounts: state.accounts,
          journalEntries: state.journalEntries,
        });
        const remainingRev = Math.max(0, ledgerPos.netRevenueCredit);
        const remainingDue = Math.max(0, ledgerPos.netReceivableDebit);
        const advApplied = Math.max(0, ledgerPos.netAdvanceDebit);
        const cashPaid = Math.max(0, ledgerPos.netCashDebit);
        const hasAnyPriorReversal =
          ledgerPos.alreadyReversedRevenue > 0 ||
          ledgerPos.alreadyReversedReceivable > 0 ||
          ledgerPos.alreadyReversedCash > 0 ||
          ledgerPos.alreadyReversedAdvance > 0;
        const fullyReversed =
          ledgerPos.hasLinkedJournals &&
          Math.abs(ledgerPos.netRevenueCredit) < 0.01 &&
          Math.abs(ledgerPos.netReceivableDebit) < 0.01 &&
          Math.abs(ledgerPos.netCashDebit) < 0.01 &&
          Math.abs(ledgerPos.netAdvanceDebit) < 0.01;
        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 dark:bg-black/65 md:backdrop-blur-xs p-4"
            onClick={() => setCancelTargetOrder(null)}
          >
            <form
              onClick={(e) => e.stopPropagation()}
              onSubmit={(e) => {
                e.preventDefault();
                if (!onCancelOrder) return;
                const validSplits = cancelRefundSplits.filter((s) => Number(s.amount) > 0);
                onCancelOrder({
                  orderId: cancelTargetOrder.id,
                  cancelDate,
                  reason: cancelReason.trim(),
                  refundMode: cashPaid > 0 ? cancelRefundMode : 'advance',
                  refundAccountCode: validSplits[0]?.accountCode || defaultMoneyAccountCode,
                  refundSplits:
                    cashPaid > 0 && cancelRefundMode === 'refund' && validSplits.length > 0
                      ? validSplits
                      : undefined,
                });
                setCancelTargetOrder(null);
              }}
              className="w-full max-w-lg liquid-glass-elevated rounded-2xl p-5 space-y-4 border border-slate-200/80 dark:border-white/15"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <Ban className="w-4 h-4 text-rose-600 dark:text-rose-400" />
                    Cancel Order {cancelTargetOrder.id}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {cancelTargetOrder.customerName} · Keeps order, voids invoice &amp; reverses only remaining ledger balances.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCancelTargetOrder(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  aria-label="Close cancel modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Cancellation Date
                  </label>
                  <input
                    type="date"
                    required
                    value={cancelDate}
                    onChange={(e) => setCancelDate(e.target.value)}
                    className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Reason
                  </label>
                  <input
                    type="text"
                    required
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="e.g. Customer cancelled pickup"
                    className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl liquid-glass-subtle text-xs space-y-1 font-mono tabular-nums">
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">Order Total</span>
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {formatMoney(cancelTargetOrder.totalAmount, sym)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">Revenue Left to Reverse</span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {formatMoney(remainingRev, sym)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">Unpaid Due Left to Clear</span>
                  <span className="text-slate-700 dark:text-slate-200">
                    {formatMoney(remainingDue, sym)}
                  </span>
                </div>
                {advApplied > 0 && (
                  <div className="flex justify-between text-emerald-700 dark:text-emerald-400">
                    <span className="font-sans">Applied Advance Left (auto-returned)</span>
                    <span>{formatMoney(advApplied, sym)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500 dark:text-slate-400 font-sans">Cash / Bank Left to Refund</span>
                  <span className="font-semibold text-rose-700 dark:text-rose-300">
                    {formatMoney(cashPaid, sym)}
                  </span>
                </div>
                {(hasAnyPriorReversal || fullyReversed) && (
                  <p className="pt-1.5 mt-1 border-t border-slate-200/70 dark:border-white/10 font-sans text-[11px] text-amber-700 dark:text-amber-300">
                    {fullyReversed
                      ? 'Already fully reversed in the ledger — cancelling will only mark the order Cancelled and void the invoice without posting another reversal or refund.'
                      : 'Previous reversals detected in the ledger — only remaining unreversed amounts will be posted, and already-reversed money will not be refunded again.'}
                  </p>
                )}
                {!ledgerPos.hasLinkedJournals && (
                  <p className="pt-1.5 mt-1 border-t border-slate-200/70 dark:border-white/10 font-sans text-[11px] text-amber-700 dark:text-amber-300">
                    No posted journal entries were found for this order or invoice — no reversing journal or refund will be posted.
                  </p>
                )}
              </div>

              {cashPaid > 0 && (
                <div className="space-y-2.5 text-xs">
                  <p className="font-semibold text-slate-800 dark:text-slate-200">
                    What should happen to the paid money ({formatMoney(cashPaid, sym)})?
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label
                      className={`p-2.5 rounded-xl border cursor-pointer flex items-start gap-2 ${
                        cancelRefundMode === 'refund'
                          ? 'border-[#0071E3] bg-[#0071E3]/10'
                          : 'border-slate-200/80 dark:border-white/15'
                      }`}
                    >
                      <input
                        type="radio"
                        name="cancelRefundMode"
                        checked={cancelRefundMode === 'refund'}
                        onChange={() => setCancelRefundMode('refund')}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="block text-slate-900 dark:text-slate-100">Refund paid money</strong>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Credits Cash / Bank account
                        </span>
                      </span>
                    </label>
                    <label
                      className={`p-2.5 rounded-xl border cursor-pointer flex items-start gap-2 ${
                        cancelRefundMode === 'advance'
                          ? 'border-[#0071E3] bg-[#0071E3]/10'
                          : 'border-slate-200/80 dark:border-white/15'
                      }`}
                    >
                      <input
                        type="radio"
                        name="cancelRefundMode"
                        checked={cancelRefundMode === 'advance'}
                        onChange={() => setCancelRefundMode('advance')}
                        className="mt-0.5"
                      />
                      <span>
                        <strong className="block text-slate-900 dark:text-slate-100">Keep as customer advance</strong>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Credits 2100 Customer Advances
                        </span>
                      </span>
                    </label>
                  </div>
                  {cancelRefundMode === 'refund' && (
                    <SplitPaymentInput
                      accounts={state.accounts}
                      currencySymbol={sym}
                      splits={cancelRefundSplits}
                      onChange={setCancelRefundSplits}
                      maxTotal={cashPaid}
                      compact
                      label="Refund From Account(s)"
                      onAddMoneyAccount={onAddMoneyAccount}
                    />
                  )}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCancelTargetOrder(null)}
                  className="btn-secondary px-4 py-2 min-h-[38px] text-xs rounded-xl"
                >
                  Keep Order
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 min-h-[38px] text-xs font-semibold rounded-xl bg-rose-600 text-white hover:bg-rose-700"
                >
                  Confirm Cancellation
                </button>
              </div>
            </form>
          </div>
        );
      })()}
    </div>
  );
}
