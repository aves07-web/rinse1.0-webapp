import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Minus,
  Package,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { ErpState, PaymentSplit } from '../types/erp';
import {
  computeLineNetAmount,
  formatMoney,
  getMoneySourceAccounts,
  toDateInputValue,
} from '../utils/accounting';
import {
  DEFAULT_ID_FORMATS,
  generateNextSmartId,
  getExistingIdsForType,
  validateCustomSmartId,
} from '../utils/smartId';
import { QuickAddMoneyAccountParams, SplitPaymentInput } from './SplitPaymentInput';
import { SqueezeExpandDrawer } from './SqueezeExpandDrawer';
import { ZeroPriceAffectedLine, ZeroPriceWarningModal } from './ZeroPriceWarningModal';

export interface QuickOrderCreatePayload {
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
  paymentAccountCode: string;
  paymentSplits?: PaymentSplit[];
}

interface DraftLineItem {
  key: string;
  productId: string;
  serviceId: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  saveAsCustomerPrice: boolean;
}

interface QuickOrderFloatingWindowProps {
  open: boolean;
  minimized: boolean;
  state: ErpState;
  onMinimize: () => void;
  onClose: () => void;
  onCreateOrder: (payload: QuickOrderCreatePayload) => void;
  onAddMoneyAccount?: (params: QuickAddMoneyAccountParams) => string | null;
  onDraftCountChange?: (itemCount: number) => void;
  onNotify?: (msg: string, variant?: 'success' | 'error' | 'info') => void;
}

export function QuickOrderFloatingWindow({
  open,
  minimized,
  state,
  onMinimize,
  onClose,
  onCreateOrder,
  onAddMoneyAccount,
  onDraftCountChange,
  onNotify,
}: QuickOrderFloatingWindowProps) {
  const sym = state.settings.currencySymbol;
  const activeProducts = useMemo(() => state.products.filter((p) => p.active), [state.products]);
  const activeServices = useMemo(() => state.services.filter((s) => s.active), [state.services]);
  const moneyAccounts = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const defaultMoneyAccountCode = moneyAccounts[0]?.code || '1010';

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerId, setCustomerId] = useState(() => state.customers[0]?.id || '');
  const [deliveryOptionId, setDeliveryOptionId] = useState(
    () => state.deliveryOptions[0]?.id || 'del-reg'
  );
  const [physicallyReceived, setPhysicallyReceived] = useState(true);
  const [selectedServiceId, setSelectedServiceId] = useState(() => activeServices[0]?.id || '');
  const [catalogueQuery, setCatalogueQuery] = useState('');
  const [autoApplyQtyRules, setAutoApplyQtyRules] = useState(true);

  const [draftLines, setDraftLines] = useState<DraftLineItem[]>([]);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [additionalCharge, setAdditionalCharge] = useState(0);
  const [additionalChargeLabel, setAdditionalChargeLabel] = useState('Stain / Spot Treatment');
  const [addAdditionalToOrder, setAddAdditionalToOrder] = useState(false);
  const [notes, setNotes] = useState('');
  const [orderDate, setOrderDate] = useState(() => toDateInputValue());
  const [invoiceDate, setInvoiceDate] = useState(() => toDateInputValue());
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [customOrderId, setCustomOrderId] = useState(
    () => generateNextSmartId(state, 'retailOrder').id
  );
  const [customInvoiceId, setCustomInvoiceId] = useState(
    () => generateNextSmartId(state, 'retailInvoice').id
  );
  const [formError, setFormError] = useState('');

  const [initialSplits, setInitialSplits] = useState<PaymentSplit[]>(() => [
    { accountCode: defaultMoneyAccountCode, accountName: moneyAccounts[0]?.name, amount: 0 },
  ]);

  const [zeroWarningLines, setZeroWarningLines] = useState<ZeroPriceAffectedLine[]>([]);
  const [zeroWarningOpen, setZeroWarningOpen] = useState(false);

  // Sync fresh smart IDs when opened with empty draft
  useEffect(() => {
    if (open && draftLines.length === 0) {
      setCustomOrderId(generateNextSmartId(state, 'retailOrder').id);
      setCustomInvoiceId(generateNextSmartId(state, 'retailInvoice').id);
      setOrderDate(toDateInputValue());
      setInvoiceDate(toDateInputValue());
      setFormError('');
    }
  }, [open, draftLines.length, state.orders.length, state.invoices.length, state.idFormats]);

  useEffect(() => {
    if (state.customers.length > 0 && !state.customers.some((c) => c.id === customerId)) {
      setCustomerId(state.customers[0].id);
    }
  }, [customerId, state.customers]);

  useEffect(() => {
    if (activeServices.length > 0 && !activeServices.some((s) => s.id === selectedServiceId)) {
      setSelectedServiceId(activeServices[0].id);
    }
  }, [selectedServiceId, activeServices]);

  const resolveUnitPrice = useCallback(
    (custId: string, prodId: string, srvId: string, delId: string) => {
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
    },
    [state.customerCustomPrices, state.prices, state.deliveryOptions]
  );

  const getAutoRuleDiscount = useCallback(
    (productId: string, qty: number, unitPrice: number): number => {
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
    },
    [state.products, state.settings.quantityDiscountRules]
  );

  // Recompute prices when customer or delivery tier switches
  const handleContextChange = (nextCustId: string, nextDelId: string) => {
    setCustomerId(nextCustId);
    setDeliveryOptionId(nextDelId);
    setDraftLines((prev) =>
      prev.map((line) => {
        const nextPrice = resolveUnitPrice(nextCustId, line.productId, line.serviceId, nextDelId);
        const nextDisc = autoApplyQtyRules
          ? getAutoRuleDiscount(line.productId, line.quantity, nextPrice)
          : computeLineNetAmount(line.quantity, nextPrice, line.discount).discount;
        return { ...line, unitPrice: nextPrice, discount: nextDisc };
      })
    );
  };

  // Report draft count to parent dock chip
  useEffect(() => {
    const totalQty = draftLines.reduce((sum, l) => sum + Math.max(0, Number(l.quantity) || 0), 0);
    onDraftCountChange?.(totalQty);
  }, [draftLines, onDraftCountChange]);

  // Escape minimizes sheet
  useEffect(() => {
    if (!open || minimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !zeroWarningOpen) {
        e.preventDefault();
        onMinimize();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, minimized, zeroWarningOpen, onMinimize]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return state.customers.slice(0, 12);
    return state.customers
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.id.toLowerCase().includes(q)
      )
      .slice(0, 14);
  }, [state.customers, customerSearch]);

  const filteredProducts = useMemo(() => {
    const q = catalogueQuery.trim().toLowerCase();
    if (!q) return activeProducts;
    return activeProducts.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.type || '').toLowerCase().includes(q)
    );
  }, [activeProducts, catalogueQuery]);

  const handleQuickTapProduct = (prodId: string) => {
    const srvId = selectedServiceId || activeServices[0]?.id || '';
    if (!srvId) return;
    setDraftLines((prev) => {
      const idx = prev.findIndex((l) => l.productId === prodId && l.serviceId === srvId);
      if (idx >= 0) {
        return prev.map((l, i) => {
          if (i !== idx) return l;
          const nextQty = l.quantity + 1;
          const nextDisc = autoApplyQtyRules
            ? getAutoRuleDiscount(l.productId, nextQty, l.unitPrice)
            : l.discount;
          return { ...l, quantity: nextQty, discount: nextDisc };
        });
      }
      const price = resolveUnitPrice(customerId, prodId, srvId, deliveryOptionId);
      const disc = autoApplyQtyRules ? getAutoRuleDiscount(prodId, 1, price) : 0;
      return [
        ...prev,
        {
          key: `qline-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: prodId,
          serviceId: srvId,
          quantity: 1,
          unitPrice: price,
          discount: disc,
          saveAsCustomerPrice: false,
        },
      ];
    });
    setFormError('');
  };

  const updateLine = (key: string, patch: Partial<DraftLineItem>) => {
    setDraftLines((prev) =>
      prev.map((line) => {
        if (line.key !== key) return line;
        const merged = { ...line, ...patch };
        if (patch.productId !== undefined || patch.serviceId !== undefined) {
          merged.unitPrice = resolveUnitPrice(
            customerId,
            merged.productId,
            merged.serviceId,
            deliveryOptionId
          );
        }
        if (
          autoApplyQtyRules &&
          patch.discount === undefined &&
          (patch.quantity !== undefined ||
            patch.unitPrice !== undefined ||
            patch.productId !== undefined ||
            patch.serviceId !== undefined)
        ) {
          merged.discount = getAutoRuleDiscount(
            merged.productId,
            merged.quantity,
            merged.unitPrice
          );
        } else {
          merged.discount = computeLineNetAmount(
            merged.quantity,
            merged.unitPrice,
            merged.discount
          ).discount;
        }
        return merged;
      })
    );
  };

  const subtotal = useMemo(
    () =>
      Number(
        draftLines
          .reduce(
            (sum, l) => sum + computeLineNetAmount(l.quantity, l.unitPrice, l.discount).net,
            0
          )
          .toFixed(2)
      ),
    [draftLines]
  );

  const itemDiscountTotal = useMemo(
    () =>
      Number(
        draftLines
          .reduce(
            (sum, l) => sum + computeLineNetAmount(l.quantity, l.unitPrice, l.discount).discount,
            0
          )
          .toFixed(2)
      ),
    [draftLines]
  );

  const grandTotal = useMemo(() => {
    const extra = addAdditionalToOrder ? Math.max(0, Number(additionalCharge) || 0) : 0;
    return Math.max(0, Number((subtotal - (Number(orderDiscount) || 0) + extra).toFixed(2)));
  }, [subtotal, orderDiscount, additionalCharge, addAdditionalToOrder]);

  const orderRule = state.idFormats?.retailOrder || DEFAULT_ID_FORMATS.retailOrder;
  const invRule = state.idFormats?.retailInvoice || DEFAULT_ID_FORMATS.retailInvoice;
  const existingOrderIds = getExistingIdsForType(state, 'retailOrder');
  const existingInvoiceIds = getExistingIdsForType(state, 'retailInvoice');
  const orderIdCheck = validateCustomSmartId(customOrderId, existingOrderIds, orderRule);
  const invoiceIdCheck = validateCustomSmartId(customInvoiceId, existingInvoiceIds, invRule);

  const resetDraft = () => {
    setDraftLines([]);
    setOrderDiscount(0);
    setAdditionalCharge(0);
    setAddAdditionalToOrder(false);
    setNotes('');
    setFormError('');
    setInitialSplits([
      { accountCode: defaultMoneyAccountCode, accountName: moneyAccounts[0]?.name, amount: 0 },
    ]);
  };

  const commitSubmission = (
    approvedZeroPriceLines?: Array<{ productName: string; serviceName: string; quantity: number }>
  ) => {
    const validSplits = initialSplits.filter((s) => Number(s.amount) > 0);
    const totalPaid = Number(
      validSplits.reduce((sum, s) => sum + Number(s.amount || 0), 0).toFixed(2)
    );
    const primaryAcc =
      validSplits[0]?.accountCode || initialSplits[0]?.accountCode || defaultMoneyAccountCode;

    onCreateOrder({
      customOrderId: orderIdCheck.valid ? orderIdCheck.cleanId : undefined,
      customInvoiceId: invoiceIdCheck.valid ? invoiceIdCheck.cleanId : undefined,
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
      orderDiscount: Math.max(0, Number(orderDiscount) || 0),
      additionalCharge: Math.max(0, Number(additionalCharge) || 0),
      additionalChargeLabel: additionalChargeLabel.trim() || 'Extra Charge',
      addAdditionalToOrder,
      notes,
      orderDate,
      invoiceDate,
      initialPaidAmount: totalPaid,
      paymentAccountCode: primaryAcc,
      paymentSplits: validSplits.length > 0 ? validSplits : undefined,
    });

    resetDraft();
    onClose();
    onNotify?.('Order created and saved!');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customerId) {
      setFormError('Please select a customer first.');
      return;
    }
    if (draftLines.length === 0) {
      setFormError('Tap at least one item from the quick catalogue to add to the order.');
      return;
    }
    if (!orderIdCheck.valid) {
      setFormError(orderIdCheck.error || 'Invalid Order ID');
      setShowAdvanced(true);
      return;
    }
    if (!invoiceIdCheck.valid) {
      setFormError(invoiceIdCheck.error || 'Invalid Invoice ID');
      setShowAdvanced(true);
      return;
    }
    const negativeLines = draftLines.filter(
      (l) => Number(l.unitPrice) < 0 || Number.isNaN(l.unitPrice)
    );
    if (negativeLines.length > 0) {
      setFormError('Negative unit prices are not allowed.');
      return;
    }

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

    commitSubmission();
  };

  if (!open) return null;

  const selectedCustomer = state.customers.find((c) => c.id === customerId);

  return (
    <div
      className={`no-print fixed inset-0 z-50 transition-opacity duration-200 ${
        minimized ? 'pointer-events-none opacity-0' : 'pointer-events-auto opacity-100'
      }`}
      aria-hidden={minimized}
    >
      {/* Dimmed click-outside backdrop smoothly minimizes order window */}
      {!minimized && (
        <div
          className="fixed inset-0 bg-slate-950/30 dark:bg-black/55 backdrop-blur-[2px]"
          onClick={onMinimize}
        />
      )}

      {/* Floating Glass Quick Order Sheet above Bottom Dock */}
      <div
        data-state={minimized ? 'minimized' : 'expanded'}
        role="dialog"
        aria-modal={!minimized}
        aria-label="New Quick Order"
        onClick={(e) => e.stopPropagation()}
        className="floating-window-panel liquid-glass-elevated fixed left-3 right-3 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-[680px] bottom-[calc(86px+env(safe-area-inset-bottom,0px))] z-10 max-h-[82vh] flex flex-col rounded-[26px] overflow-hidden"
      >
        {/* Top Bar */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#0071E3]/12 dark:bg-sky-500/20 text-[#0071E3] dark:text-sky-300 flex items-center justify-center shrink-0">
              <Package className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                New Retail Order
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {selectedCustomer ? selectedCustomer.name : 'Select customer'} ·{' '}
                <span className="font-mono font-semibold text-[#0071E3] dark:text-sky-300">
                  {formatMoney(grandTotal, sym)}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={onMinimize}
              className="w-10 h-10 rounded-xl liquid-glass-subtle text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center justify-center active:scale-[0.95] transition-all"
              aria-label="Minimize order draft"
              title="Minimize draft to dock (Esc)"
            >
              <Minus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                resetDraft();
                onClose();
              }}
              className="w-10 h-10 rounded-xl liquid-glass-subtle text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 flex items-center justify-center active:scale-[0.95] transition-all"
              aria-label="Discard and close order window"
              title="Discard & Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {formError && (
            <div className="p-3 rounded-xl bg-rose-500/12 border border-rose-500/30 text-xs font-medium text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          {/* 1. Quick Customer Picker */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <UserCheck className="w-3.5 h-3.5 text-[#0071E3] dark:text-sky-400" />
                Customer
              </label>
              {selectedCustomer && (
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {selectedCustomer.phone}
                </span>
              )}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={customerSearch}
                onChange={(e) => setCustomerSearch(e.target.value)}
                placeholder="Search customer by name, phone, or ID..."
                className="w-full min-h-[44px] pl-9 pr-3 py-2 text-xs rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/90 dark:border-white/12 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3]"
              />
            </div>

            <div className="flex gap-2 overflow-x-auto pb-1">
              {filteredCustomers.map((c) => {
                const active = c.id === customerId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => handleContextChange(c.id, deliveryOptionId)}
                    className={`shrink-0 min-h-[44px] px-3 py-1.5 rounded-xl text-left text-xs border transition-all active:scale-[0.97] ${
                      active
                        ? 'bg-[#0071E3] text-white border-[#0071E3] shadow-sm'
                        : 'liquid-glass-subtle text-slate-800 dark:text-slate-200 hover:border-[#0071E3]/50'
                    }`}
                  >
                    <p className="font-semibold leading-tight">{c.name}</p>
                    <p
                      className={`text-[10px] font-mono ${
                        active ? 'text-blue-100' : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {c.phone || c.id}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. Delivery Speed & Intake Flag */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Delivery Speed
              </span>
              <div className="flex flex-wrap gap-1.5">
                {state.deliveryOptions.map((del) => {
                  const active = del.id === deliveryOptionId;
                  return (
                    <button
                      key={del.id}
                      type="button"
                      onClick={() => handleContextChange(customerId, del.id)}
                      className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all active:scale-[0.97] ${
                        active
                          ? 'bg-slate-900 dark:bg-sky-500 text-white border-slate-900 dark:border-sky-400'
                          : 'liquid-glass-subtle text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {del.name}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                Physical Intake Status
              </span>
              <button
                type="button"
                onClick={() => setPhysicallyReceived((v) => !v)}
                className={`w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between transition-all active:scale-[0.98] ${
                  physicallyReceived
                    ? 'bg-emerald-500/12 border-emerald-500/35 text-emerald-800 dark:text-emerald-300'
                    : 'liquid-glass-subtle text-slate-700 dark:text-slate-300'
                }`}
              >
                <span>{physicallyReceived ? 'Received Physically Now' : 'Pickup / Scheduled'}</span>
                <CheckCircle2
                  className={`w-4 h-4 ${
                    physicallyReceived ? 'text-emerald-600 dark:text-emerald-400' : 'opacity-35'
                  }`}
                />
              </button>
            </div>
          </section>

          {/* 3. Tap-to-Add Quick Catalogue */}
          <section className="space-y-2.5 p-3 rounded-2xl liquid-glass-subtle">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Tap Items to Add
              </span>
              <input
                type="text"
                value={catalogueQuery}
                onChange={(e) => setCatalogueQuery(e.target.value)}
                placeholder="Filter garments..."
                className="px-3 py-1.5 min-h-[36px] text-xs rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/90 dark:border-white/12 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3] w-40 sm:w-48"
              />
            </div>

            {/* Active Service Strip */}
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              {activeServices.map((srv) => {
                const active = srv.id === selectedServiceId;
                return (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => setSelectedServiceId(srv.id)}
                    className={`shrink-0 min-h-[38px] px-3 py-1 rounded-full text-[11px] font-semibold border transition-all active:scale-[0.97] ${
                      active
                        ? 'bg-[#0071E3] text-white border-[#0071E3]'
                        : 'bg-white/70 dark:bg-[#111621] border-slate-200/80 dark:border-white/12 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {srv.name}
                  </button>
                );
              })}
            </div>

            {/* Product Tiles */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-0.5">
              {filteredProducts.map((prod) => {
                const price = resolveUnitPrice(
                  customerId,
                  prod.id,
                  selectedServiceId || activeServices[0]?.id || '',
                  deliveryOptionId
                );
                const qtyInDraft = draftLines
                  .filter(
                    (l) =>
                      l.productId === prod.id &&
                      l.serviceId === (selectedServiceId || activeServices[0]?.id || '')
                  )
                  .reduce((s, l) => s + l.quantity, 0);

                return (
                  <button
                    key={prod.id}
                    type="button"
                    onClick={() => handleQuickTapProduct(prod.id)}
                    className={`min-h-[48px] px-3 py-2 rounded-xl text-left border transition-all active:scale-[0.96] flex items-center justify-between gap-2 ${
                      qtyInDraft > 0
                        ? 'bg-[#0071E3]/10 dark:bg-sky-500/18 border-[#0071E3]/50 text-slate-900 dark:text-white'
                        : 'bg-white/75 dark:bg-[#111621] border-slate-200/80 dark:border-white/12 text-slate-800 dark:text-slate-200 hover:border-[#0071E3]/40'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold truncate">{prod.name}</p>
                      <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        {formatMoney(price, sym)}
                      </p>
                    </div>
                    {qtyInDraft > 0 ? (
                      <span className="w-6 h-6 rounded-full bg-[#0071E3] text-white text-[11px] font-bold flex items-center justify-center shrink-0 tabular-nums">
                        {qtyInDraft}
                      </span>
                    ) : (
                      <Plus className="w-4 h-4 text-[#0071E3] dark:text-sky-400 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4. Draft Line Items with 44px Steppers & Optional Discounts */}
          {draftLines.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Order Items ({draftLines.length})
                </span>
                <button
                  type="button"
                  onClick={() => setAutoApplyQtyRules((v) => !v)}
                  className={`inline-flex items-center gap-1 text-[11px] font-medium px-2.5 py-1 rounded-lg border transition-colors ${
                    autoApplyQtyRules
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'liquid-glass-subtle text-slate-500 dark:text-slate-400'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  Bulk Rules: {autoApplyQtyRules ? 'On' : 'Off'}
                </button>
              </div>

              <div className="space-y-2">
                {draftLines.map((line) => {
                  const prodName =
                    state.products.find((p) => p.id === line.productId)?.name || 'Item';
                  const srvName =
                    state.services.find((s) => s.id === line.serviceId)?.name || 'Service';
                  const lineCalc = computeLineNetAmount(
                    line.quantity,
                    line.unitPrice,
                    line.discount
                  );

                  return (
                    <div
                      key={line.key}
                      className="p-3 rounded-2xl liquid-glass-subtle space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900 dark:text-slate-100 truncate">
                            {prodName}{' '}
                            <span className="font-medium text-slate-500 dark:text-slate-400">
                              · {srvName}
                            </span>
                          </p>
                          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            Net: <strong className="text-slate-900 dark:text-white">{formatMoney(lineCalc.net, sym)}</strong>
                            {lineCalc.discount > 0 && (
                              <span className="ml-2 text-amber-600 dark:text-amber-400">
                                (-{formatMoney(lineCalc.discount, sym)})
                              </span>
                            )}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setDraftLines((prev) => prev.filter((l) => l.key !== line.key))
                          }
                          className="w-9 h-9 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-500/10 flex items-center justify-center shrink-0"
                          aria-label="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {/* 44px Qty Stepper */}
                        <div className="inline-flex items-center rounded-xl border border-slate-200/80 dark:border-white/15 bg-white/80 dark:bg-[#111621] overflow-hidden">
                          <button
                            type="button"
                            onClick={() =>
                              updateLine(line.key, { quantity: Math.max(1, line.quantity - 1) })
                            }
                            className="w-11 h-11 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a2234] active:scale-[0.94]"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            value={line.quantity}
                            onChange={(e) =>
                              updateLine(line.key, {
                                quantity: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="w-11 h-11 text-center text-xs font-bold font-mono bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => updateLine(line.key, { quantity: line.quantity + 1 })}
                            className="w-11 h-11 flex items-center justify-center text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1a2234] active:scale-[0.94]"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Rate Input */}
                        <div className="flex-1 min-w-[92px]">
                          <label className="block text-[10px] text-slate-500 dark:text-slate-400">
                            Rate ({sym})
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={line.unitPrice}
                            onChange={(e) =>
                              updateLine(line.key, { unitPrice: Math.max(0, Number(e.target.value)) })
                            }
                            className="w-full h-9 px-2.5 text-xs font-mono rounded-lg bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0071E3]"
                          />
                        </div>

                        {/* Item Discount Input */}
                        <div className="flex-1 min-w-[92px]">
                          <label className="block text-[10px] text-slate-500 dark:text-slate-400">
                            Item Disc ({sym})
                          </label>
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={line.discount || ''}
                            placeholder="0"
                            onChange={(e) =>
                              updateLine(line.key, {
                                discount: Math.max(0, Number(e.target.value) || 0),
                              })
                            }
                            className="w-full h-9 px-2.5 text-xs font-mono rounded-lg bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0071E3]"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* 5. Quick Payment & Order Discount */}
          <section className="p-3.5 rounded-2xl liquid-glass-subtle space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Order Discount ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={orderDiscount || ''}
                  placeholder="0"
                  onChange={(e) => setOrderDiscount(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full min-h-[44px] px-3 py-2 text-xs font-mono rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0071E3]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Order Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional garment instructions..."
                  className="w-full min-h-[44px] px-3 py-2 text-xs rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3]"
                />
              </div>
            </div>

            <SplitPaymentInput
              accounts={state.accounts}
              currencySymbol={sym}
              splits={initialSplits}
              onChange={setInitialSplits}
              onAddMoneyAccount={onAddMoneyAccount}
              maxTotal={grandTotal}
              label="Initial Payment Collected"
              compact
              allowZero
            />
          </section>

          {/* 6. Smooth Squeeze/Expand Advanced IDs & Extra Charges */}
          <div className="rounded-2xl liquid-glass-subtle overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <span>Order / Invoice IDs, Dates &amp; Extra Charge</span>
              <ChevronDown
                className={`w-4 h-4 transition-transform duration-200 ${
                  showAdvanced ? 'rotate-180' : ''
                }`}
              />
            </button>
            <SqueezeExpandDrawer open={showAdvanced}>
              <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-slate-200/60 dark:border-white/12">
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Order #
                    </label>
                    <input
                      type="text"
                      value={customOrderId}
                      onChange={(e) => setCustomOrderId(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 text-xs font-mono rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Invoice #
                    </label>
                    <input
                      type="text"
                      value={customInvoiceId}
                      onChange={(e) => setCustomInvoiceId(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 text-xs font-mono rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Order Date
                    </label>
                    <input
                      type="date"
                      value={orderDate}
                      onChange={(e) => setOrderDate(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 text-xs rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                      Invoice Date
                    </label>
                    <input
                      type="date"
                      value={invoiceDate}
                      onChange={(e) => setInvoiceDate(e.target.value)}
                      className="w-full min-h-[40px] px-2.5 text-xs rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 min-h-[36px]">
                    <input
                      type="checkbox"
                      checked={addAdditionalToOrder}
                      onChange={(e) => setAddAdditionalToOrder(e.target.checked)}
                      className="w-4 h-4 accent-[#0071E3]"
                    />
                    Add extra charge
                  </label>
                  {addAdditionalToOrder && (
                    <>
                      <input
                        type="text"
                        value={additionalChargeLabel}
                        onChange={(e) => setAdditionalChargeLabel(e.target.value)}
                        placeholder="Charge label"
                        className="flex-1 min-w-[120px] min-h-[38px] px-2.5 text-xs rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="number"
                        min={0}
                        step="0.01"
                        value={additionalCharge || ''}
                        onChange={(e) =>
                          setAdditionalCharge(Math.max(0, Number(e.target.value) || 0))
                        }
                        placeholder={sym}
                        className="w-24 min-h-[38px] px-2.5 text-xs font-mono rounded-xl bg-white/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12 text-slate-900 dark:text-slate-100"
                      />
                    </>
                  )}
                </div>
              </div>
            </SqueezeExpandDrawer>
          </div>
        </form>

        {/* Sticky Glass Summary Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200/70 dark:border-white/12 liquid-glass-subtle flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0 tabular-nums">
            <div className="flex items-baseline gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total
              </span>
              <span className="text-base sm:text-lg font-bold font-mono text-slate-900 dark:text-white">
                {formatMoney(grandTotal, sym)}
              </span>
            </div>
            {(itemDiscountTotal > 0 || orderDiscount > 0) && (
              <p className="text-[10px] text-amber-600 dark:text-amber-400 font-mono truncate">
                Saved discount: {formatMoney(itemDiscountTotal + orderDiscount, sym)}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => handleSubmit(e as unknown as React.FormEvent)}
            className="min-h-[46px] px-5 py-2.5 rounded-2xl btn-primary text-xs sm:text-sm font-bold inline-flex items-center gap-2 shrink-0"
          >
            <CheckCircle2 className="w-4 h-4" />
            Create Order
          </button>
        </div>
      </div>

      <ZeroPriceWarningModal
        open={zeroWarningOpen}
        lines={zeroWarningLines}
        currencySymbol={sym}
        onGoBackAndFix={() => setZeroWarningOpen(false)}
        onContinue={() => {
          setZeroWarningOpen(false);
          commitSubmission(
            zeroWarningLines
              .filter((l) => l.issue === 'zero-price')
              .map((l) => ({
                productName: l.productName,
                serviceName: l.serviceName,
                quantity: l.quantity,
              }))
          );
        }}
      />
    </div>
  );
}
