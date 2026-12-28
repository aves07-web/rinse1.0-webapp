import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  ChevronDown,
  FileText,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  BillingBasis,
  BillingCycle,
  CorporateCustomer,
  CorporateMovement,
  CorporateMovementType,
  CorporateRewashRecord,
  ErpState,
  Invoice,
  InvoiceLineSnapshot,
  PaymentSplit,
  RewashStatus,
} from '../types/erp';
import {
  computeLineNetAmount,
  dateInputToIso,
  formatMoney,
  getMoneySourceAccounts,
  isBilledCorporateMovement,
  toDateInputValue,
} from '../utils/accounting';
import { getCorporateBrandColor } from '../utils/migration';
import {
  DEFAULT_ID_FORMATS,
  generateNextSmartId,
  getExistingIdsForType,
  validateCustomSmartId,
} from '../utils/smartId';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { DeleteConfirmationRequest } from './ConfirmDeleteModal';
import { SlidingTabs } from './SlidingTabs';
import { QuickAddMoneyAccountParams, SplitPaymentInput } from './SplitPaymentInput';
import { SqueezeExpandDrawer } from './SqueezeExpandDrawer';
import { ZeroPriceAffectedLine, ZeroPriceWarningModal } from './ZeroPriceWarningModal';
import { LiquidGlassSelect } from './LiquidGlassSelect';
import { MobileSwipeActionCard } from './MobileSwipeActionCard';
import { ExpandableHistoryCard, WindowPaginationFooter } from './ExpandableHistoryCard';

interface CorporateViewProps {
  state: ErpState;
  isOwner?: boolean;
  initialSelectedCorpId?: string;
  onClearInitialSelectedCorp?: () => void;
  onCreateCorporate: (params: {
    name: string;
    contactPerson: string;
    phone: string;
    address: string;
    billingBasis: BillingBasis;
    billingCycle: BillingCycle;
    cutoffDayOrTime: string;
    copyRetailCatalogueOnce: boolean;
  }) => void;
  onUpdateCorporateBillingBasis: (corpId: string, basis: BillingBasis) => void;
  onOwnerUpdateCorporateProfile?: (
    corpId: string,
    patch: {
      name: string;
      contactPerson: string;
      phone: string;
      address: string;
      billingBasis: BillingBasis;
      billingCycle: BillingCycle;
      cutoffDayOrTime: string;
      discountPct: number;
      notes: string;
      outstandingBalance?: number;
      adjustmentDate?: string;
      adjustmentOffsetCode?: string;
      reason?: string;
    }
  ) => void;
  onAddCorporateProduct: (corpId: string, name: string, type: string) => void;
  onAddCorporateService: (corpId: string, name: string) => void;
  onUpsertCorporatePrice: (corpId: string, productId: string, serviceId: string, price: number) => void;
  onLogCorporateMovement: (params: {
    customOrderId?: string;
    advanceOrderCounterTo?: number;
    corporateId: string;
    event: CorporateMovementType;
    productId: string;
    serviceId: string;
    qty: number;
    reason: string;
    date?: string;
  }) => void;
  onOwnerCustomizeCorporateMovement?: (
    movId: string,
    updated: {
      date: string;
      orderId?: string;
      event: CorporateMovementType;
      productId: string;
      serviceId: string;
      qty: number;
      unitPriceSnapshot: number;
      reason?: string;
    }
  ) => void;
  onOwnerDeleteCorporateMovement?: (movId: string) => void;
  onGenerateCorporateInvoice: (
    corpId: string,
    periodLabel: string,
    options?: {
      customInvoiceId?: string;
      advanceCounterTo?: number;
      issuedAt?: string;
      dueDate?: string;
      customDiscountType?: 'percent' | 'amount';
      customDiscountValue?: number;
      lineDiscounts?: Record<string, number>;
      approvedZeroPriceLines?: Array<{ productName: string; serviceName: string; quantity: number }>;
    }
  ) => void;
  onOwnerCustomizeInvoice?: (
    invoiceId: string,
    updated: {
      issuedAt: string;
      dueDate: string;
      customerName: string;
      customerPhone: string;
      customerAddress: string;
      periodCovered?: string;
      paymentTerms: string;
      termsAndConditions: string;
      lines: InvoiceLineSnapshot[];
      discountTotal: number;
      extraCharges: number;
      paidAmount: number;
      paymentAccountCode?: string;
    }
  ) => void;
  onOwnerDeleteInvoice?: (invoiceId: string) => void;
  onCollectCorporatePayment: (
    corpId: string,
    amount: number,
    accountCode: string,
    paymentSplits?: PaymentSplit[],
    targetInvoiceId?: string
  ) => void;
  onAddCorporateRewash?: (params: {
    corporateId: string;
    itemName: string;
    category?: string;
    serviceName?: string;
    quantity: number;
    originalOrderRef?: string;
    originalInvoiceRef?: string;
    reason: string;
    loggedDate?: string;
    status?: RewashStatus;
  }) => void;
  onUpdateCorporateRewash?: (
    rewashId: string,
    patch: Partial<
      Pick<
        CorporateRewashRecord,
        | 'itemName'
        | 'category'
        | 'serviceName'
        | 'quantity'
        | 'originalOrderRef'
        | 'originalInvoiceRef'
        | 'reason'
        | 'loggedDate'
        | 'status'
      >
    >
  ) => void;
  onDeleteCorporateRewash?: (rewashId: string) => void;
  onOpenInvoice: (invoiceId: string) => void;
  onDeleteCorporate?: (corpId: string) => void;
  onDeactivateCorporate?: (corpId: string) => void;
  onDeleteCorporateProduct?: (corpId: string, productId: string) => void;
  onDeleteCorporateService?: (corpId: string, serviceId: string) => void;
  onDeleteCorporatePrice?: (corpId: string, productId: string, serviceId: string) => void;
  onGoToAccounting?: () => void;
  onAddMoneyAccount?: (params: QuickAddMoneyAccountParams) => string | null;
  onRequestDelete?: (req: DeleteConfirmationRequest) => void;
}

export function CorporateView({
  state,
  isOwner = false,
  initialSelectedCorpId,
  onClearInitialSelectedCorp,
  onCreateCorporate,
  onUpdateCorporateBillingBasis,
  onOwnerUpdateCorporateProfile,
  onAddCorporateProduct,
  onAddCorporateService,
  onUpsertCorporatePrice,
  onLogCorporateMovement,
  onOwnerCustomizeCorporateMovement,
  onOwnerDeleteCorporateMovement,
  onGenerateCorporateInvoice,
  onOwnerCustomizeInvoice,
  onOwnerDeleteInvoice,
  onCollectCorporatePayment,
  onAddCorporateRewash,
  onUpdateCorporateRewash,
  onDeleteCorporateRewash,
  onOpenInvoice,
  onDeleteCorporate,
  onDeactivateCorporate,
  onDeleteCorporateProduct,
  onDeleteCorporateService,
  onDeleteCorporatePrice,
  onGoToAccounting,
  onAddMoneyAccount,
  onRequestDelete,
}: CorporateViewProps) {
  const sym = state.settings.currencySymbol;
  const [selectedCorpId, setSelectedCorpId] = useState(
    initialSelectedCorpId || state.corporateCustomers[0]?.id || ''
  );
  const [subTab, setSubTab] = useState<'movements' | 'catalogue' | 'billing' | 'rewash'>('movements');
  const [showNewCorp, setShowNewCorp] = useState(false);

  useEffect(() => {
    if (
      initialSelectedCorpId &&
      state.corporateCustomers.some((c) => c.id === initialSelectedCorpId)
    ) {
      setSelectedCorpId(initialSelectedCorpId);
      onClearInitialSelectedCorp?.();
    }
  }, [initialSelectedCorpId, state.corporateCustomers, onClearInitialSelectedCorp]);

  useEffect(() => {
    if (
      state.corporateCustomers.length > 0 &&
      !state.corporateCustomers.some((c) => c.id === selectedCorpId)
    ) {
      setSelectedCorpId(state.corporateCustomers[0].id);
    }
  }, [selectedCorpId, state.corporateCustomers]);
  const [expandedCorpInvId, setExpandedCorpInvId] = useState<string | null>(null);
  const [expandedRewashId, setExpandedRewashId] = useState<string | null>(null);
  const [corpListLimit, setCorpListLimit] = useState(25);
  const [movSearch, setMovSearch] = useState('');
  const debouncedMovSearch = useDebouncedValue(movSearch, 150);
  const [movLimit, setMovLimit] = useState(25);
  const [invLimit, setInvLimit] = useState(25);
  const [rwLimit, setRwLimit] = useState(25);

  // New Corporate Form
  const [cName, setCName] = useState('');
  const [cContact, setCContact] = useState('');
  const [cPhone, setCPhone] = useState('');
  const [cAddress, setCAddress] = useState('');
  const [cBasis, setCBasis] = useState<BillingBasis>('Delivered-wise');
  const [cCycle, setCCycle] = useState<BillingCycle>('Weekly');
  const [cCutoff, setCCutoff] = useState('Sunday 18:00');
  const [copyRetail, setCopyRetail] = useState(false);

  // Movement Log Form
  const [movOrderId, setMovOrderId] = useState(() =>
    generateNextSmartId(state, 'corporateOrder').id
  );
  const [continueCorpOrderNum, setContinueCorpOrderNum] = useState(false);
  const [movOrderErr, setMovOrderErr] = useState('');
  const [movDate, setMovDate] = useState(() => toDateInputValue());
  const [movEvent, setMovEvent] = useState<CorporateMovementType>('Received');
  const [movProdId, setMovProdId] = useState('');
  const [movSrvId, setMovSrvId] = useState('');
  const [movQty, setMovQty] = useState(10);
  const [movReason, setMovReason] = useState('');

  // Private Catalogue Inline Editing
  const [newProdName, setNewProdName] = useState('');
  const [newProdType, setNewProdType] = useState('Commercial Linen');
  const [newSrvName, setNewSrvName] = useState('');
  const [editingPriceCell, setEditingPriceCell] = useState<{
    productId: string;
    serviceId: string;
    value: string;
  } | null>(null);

  // Billing, Invoice Dialog & Payment
  const [periodLabel, setPeriodLabel] = useState(() => {
    const d = new Date();
    return `Period ending ${d.toLocaleDateString()}`;
  });
  const [invoiceDialogOpen, setInvoiceDialogOpen] = useState(false);
  const [invIssueDate, setInvIssueDate] = useState(() => toDateInputValue());
  const [invDueDate, setInvDueDate] = useState(() =>
    toDateInputValue(new Date(Date.now() + 7 * 86400000).toISOString())
  );
  const [customCorpInvId, setCustomCorpInvId] = useState(() =>
    generateNextSmartId(state, 'corporateInvoice').id
  );
  const [continueCorpInvNum, setContinueCorpInvNum] = useState(false);
  const moneyAccounts = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const defaultCorpMoneyCode =
    moneyAccounts.find((a) => a.channel === 'Bank')?.code || moneyAccounts[0]?.code || '1020';
  const [corpInvErr, setCorpInvErr] = useState('');
  const [targetPayInvoiceId, setTargetPayInvoiceId] = useState('');
  const [paySplits, setPaySplits] = useState<PaymentSplit[]>(() => [
    {
      accountCode: defaultCorpMoneyCode,
      accountName: moneyAccounts.find((a) => a.code === defaultCorpMoneyCode)?.name,
      amount: 0,
    },
  ]);
  const [zeroWarningOpen, setZeroWarningOpen] = useState(false);
  const [zeroWarningLines, setZeroWarningLines] = useState<ZeroPriceAffectedLine[]>([]);
  const [approvedCorpZeroLines, setApprovedCorpZeroLines] = useState<
    Array<{ productName: string; serviceName: string; quantity: number }> | undefined
  >(undefined);
  const [highlightedMovementIds, setHighlightedMovementIds] = useState<Set<string>>(new Set());
  const [billingRateError, setBillingRateError] = useState('');
  const [customDiscountType, setCustomDiscountType] = useState<'percent' | 'amount'>('percent');
  const [customDiscountValue, setCustomDiscountValue] = useState<string>(() =>
    String(state.corporateCustomers[0]?.discountPct ?? 0)
  );

  // Owner Customize Corporate Profile & Balance Modal
  const [custCorpOpen, setCustCorpOpen] = useState(false);
  const [ecName, setEcName] = useState('');
  const [ecContact, setEcContact] = useState('');
  const [ecPhone, setEcPhone] = useState('');
  const [ecAddress, setEcAddress] = useState('');
  const [ecBasis, setEcBasis] = useState<BillingBasis>('Delivered-wise');
  const [ecCycle, setEcCycle] = useState<BillingCycle>('Weekly');
  const [ecCutoff, setEcCutoff] = useState('');
  const [ecDiscount, setEcDiscount] = useState(0);
  const [ecNotes, setEcNotes] = useState('');
  const [ecOutstanding, setEcOutstanding] = useState(0);
  const [ecAdjDate, setEcAdjDate] = useState(() => toDateInputValue());
  const [ecAdjOffset, setEcAdjOffset] = useState('3040');
  const [ecAdjReason, setEcAdjReason] = useState('Owner balance adjustment');

  // Owner Customize Corporate Movement Modal
  const [editMovTarget, setEditMovTarget] = useState<CorporateMovement | null>(null);
  const [emDate, setEmDate] = useState('');
  const [emOrderId, setEmOrderId] = useState('');
  const [emEvent, setEmEvent] = useState<CorporateMovementType>('Received');
  const [emProdId, setEmProdId] = useState('');
  const [emSrvId, setEmSrvId] = useState('');
  const [emQty, setEmQty] = useState(1);
  const [emUnitPrice, setEmUnitPrice] = useState(0);
  const [emReason, setEmReason] = useState('');

  // Owner Customize Corporate Invoice Modal
  const [editInvTarget, setEditInvTarget] = useState<Invoice | null>(null);
  const [eiIssuedAt, setEiIssuedAt] = useState('');
  const [eiDueDate, setEiDueDate] = useState('');
  const [eiPeriod, setEiPeriod] = useState('');
  const [eiPayTerms, setEiPayTerms] = useState('');
  const [eiTermsCond, setEiTermsCond] = useState('');
  const [eiLines, setEiLines] = useState<InvoiceLineSnapshot[]>([]);
  const [eiDiscount, setEiDiscount] = useState(0);
  const [eiExtra, setEiExtra] = useState(0);
  const [eiPaid, setEiPaid] = useState(0);
  const [eiPayAcc, setEiPayAcc] = useState(defaultCorpMoneyCode);

  // Per-item custom discounts on unbilled corporate movements
  const [lineDiscounts, setLineDiscounts] = useState<Record<string, number>>({});

  // Corporate Rewash Inventory Tracker State
  const [rwSelectedProdId, setRwSelectedProdId] = useState<string>('');
  const [rwCustomItemName, setRwCustomItemName] = useState('');
  const [rwCategory, setRwCategory] = useState('');
  const [rwServiceName, setRwServiceName] = useState('');
  const [rwQty, setRwQty] = useState(1);
  const [rwOrderRef, setRwOrderRef] = useState('');
  const [rwInvoiceRef, setRwInvoiceRef] = useState('');
  const [rwDate, setRwDate] = useState(() => toDateInputValue());
  const [rwStatus, setRwStatus] = useState<RewashStatus>('Pending');
  const [rwReason, setRwReason] = useState('');
  const [rwSearch, setRwSearch] = useState('');
  const [rwStatusFilter, setRwStatusFilter] = useState<'ALL' | RewashStatus>('ALL');
  const [rwDateFrom, setRwDateFrom] = useState('');
  const [rwDateTo, setRwDateTo] = useState('');

  // Edit Rewash Modal
  const [editRewashTarget, setEditRewashTarget] = useState<CorporateRewashRecord | null>(null);
  const [erItemName, setErItemName] = useState('');
  const [erCategory, setErCategory] = useState('');
  const [erServiceName, setErServiceName] = useState('');
  const [erQty, setErQty] = useState(1);
  const [erOrderRef, setErOrderRef] = useState('');
  const [erInvoiceRef, setErInvoiceRef] = useState('');
  const [erDate, setErDate] = useState('');
  const [erStatus, setErStatus] = useState<RewashStatus>('Pending');
  const [erReason, setErReason] = useState('');

  useEffect(() => {
    setMovOrderId(generateNextSmartId(state, 'corporateOrder').id);
    setContinueCorpOrderNum(false);
    setMovOrderErr('');
  }, [state.corporateMovements.length, state.idFormats]);

  useEffect(() => {
    if (invoiceDialogOpen) {
      setCustomCorpInvId(generateNextSmartId(state, 'corporateInvoice').id);
      setContinueCorpInvNum(false);
      setCorpInvErr('');
    }
  }, [invoiceDialogOpen, state.invoices.length, state.idFormats]);

  const corpOrderRule = state.idFormats?.corporateOrder || DEFAULT_ID_FORMATS.corporateOrder;
  const existingCorpOrderIds = getExistingIdsForType(state, 'corporateOrder');
  const movOrderCheck = validateCustomSmartId(movOrderId, existingCorpOrderIds, corpOrderRule);

  const corpInvRule = state.idFormats?.corporateInvoice || DEFAULT_ID_FORMATS.corporateInvoice;
  const existingCorpInvIds = getExistingIdsForType(state, 'corporateInvoice');
  const corpInvCheck = validateCustomSmartId(customCorpInvId, existingCorpInvIds, corpInvRule);

  const activeCorp: CorporateCustomer | null =
    state.corporateCustomers.find((c) => c.id === selectedCorpId) ||
    state.corporateCustomers[0] ||
    null;

  const corpMovements = useMemo(() => {
    if (!activeCorp) return [];
    return state.corporateMovements.filter((m) => m.corporateId === activeCorp.id);
  }, [state.corporateMovements, activeCorp]);

  // Totals by product + service
  const balanceByPair = useMemo(() => {
    if (!activeCorp) return [];
    const map = new Map<
      string,
      {
        productId: string;
        serviceId: string;
        productName: string;
        serviceName: string;
        received: number;
        delivered: number;
        pending: number;
        unitPrice: number;
      }
    >();

    for (const m of corpMovements) {
      const key = `${m.productId}::${m.serviceId}`;
      const existing = map.get(key) || {
        productId: m.productId,
        serviceId: m.serviceId,
        productName: m.productName,
        serviceName: m.serviceName,
        received: 0,
        delivered: 0,
        pending: 0,
        unitPrice: m.unitPriceSnapshot,
      };
      if (m.qtyDelta > 0) existing.received += m.qtyDelta;
      if (m.qtyDelta < 0) existing.delivered += Math.abs(m.qtyDelta);
      existing.pending = Math.max(0, existing.received - existing.delivered);
      map.set(key, existing);
    }
    return Array.from(map.values());
  }, [corpMovements, activeCorp]);

  // Calculate unbilled billable movements per customer's billing basis
  const unbilledItems = useMemo(() => {
    if (!activeCorp) return [];
    return corpMovements
      .filter((m) => {
        if (activeCorp.billingBasis === 'Delivered-wise') {
          return m.event === 'Delivered' && Math.abs(m.qtyDelta) > m.billedQty;
        } else {
          return m.event === 'Received' && m.qtyDelta > m.billedQty;
        }
      })
      .map((m) => {
        const totalEligible = Math.abs(m.qtyDelta);
        const unbilledQty = totalEligible - m.billedQty;
        const rate =
          activeCorp.prices.find((p) => p.productId === m.productId && p.serviceId === m.serviceId)
            ?.price ?? m.unitPriceSnapshot;
        const calc = computeLineNetAmount(unbilledQty, rate, lineDiscounts[m.id] ?? 0);
        return {
          movement: m,
          unbilledQty,
          rate,
          gross: calc.gross,
          discount: calc.discount,
          discountPct: calc.discountPct,
          lineTotal: calc.net,
        };
      });
  }, [corpMovements, activeCorp, lineDiscounts]);

  const unbilledTotal = Number(unbilledItems.reduce((s, i) => s + i.lineTotal, 0).toFixed(2));

  useEffect(() => {
    setCustomDiscountType('percent');
    setCustomDiscountValue(String(activeCorp?.discountPct ?? 0));
    setLineDiscounts({});
    setRwSelectedProdId(activeCorp?.products[0]?.id || '__custom__');
    setRwCategory(activeCorp?.products[0]?.type || '');
    setRwServiceName(activeCorp?.services[0]?.name || '');
  }, [activeCorp?.id, activeCorp?.discountPct]);

  const parsedCustomDiscVal = Math.max(0, Number(customDiscountValue) || 0);
  const corpBillDiscountAmount =
    customDiscountType === 'amount'
      ? Number(Math.min(unbilledTotal, parsedCustomDiscVal).toFixed(2))
      : Number(((unbilledTotal * Math.min(100, parsedCustomDiscVal)) / 100).toFixed(2));
  const corpBillNetTotal = Number(Math.max(0, unbilledTotal - corpBillDiscountAmount).toFixed(2));

  const corpInvoices = activeCorp
    ? state.invoices.filter((inv) => inv.corporateId === activeCorp.id)
    : [];

  const corpRewashRecords = useMemo(() => {
    if (!activeCorp) return [];
    return (state.corporateRewashRecords || []).filter((r) => r.corporateId === activeCorp.id);
  }, [state.corporateRewashRecords, activeCorp]);

  const debouncedRwSearch = useDebouncedValue(rwSearch, 150);

  const filteredCorpMovements = useMemo(() => {
    const q = debouncedMovSearch.trim().toLowerCase();
    const reversed = [...corpMovements].reverse();
    if (!q) return reversed;
    return reversed.filter(
      (m) =>
        m.productName.toLowerCase().includes(q) ||
        m.serviceName.toLowerCase().includes(q) ||
        m.event.toLowerCase().includes(q) ||
        (m.orderId || '').toLowerCase().includes(q) ||
        (m.reason || '').toLowerCase().includes(q),
    );
  }, [corpMovements, debouncedMovSearch]);

  useEffect(() => {
    setMovLimit(25);
    setInvLimit(25);
    setRwLimit(25);
  }, [activeCorp?.id]);

  useEffect(() => {
    setMovLimit(25);
  }, [debouncedMovSearch]);

  const filteredCorpRewash = useMemo(() => {
    const q = debouncedRwSearch.trim().toLowerCase();
    return corpRewashRecords.filter((rec) => {
      if (rwStatusFilter !== 'ALL' && rec.status !== rwStatusFilter) return false;
      const dateStr = rec.loggedDate.slice(0, 10);
      if (rwDateFrom && dateStr < rwDateFrom) return false;
      if (rwDateTo && dateStr > rwDateTo) return false;
      if (!q) return true;
      return (
        rec.itemName.toLowerCase().includes(q) ||
        (rec.category || '').toLowerCase().includes(q) ||
        (rec.serviceName || '').toLowerCase().includes(q) ||
        rec.reason.toLowerCase().includes(q) ||
        (rec.originalOrderRef || '').toLowerCase().includes(q) ||
        (rec.originalInvoiceRef || '').toLowerCase().includes(q)
      );
    });
  }, [corpRewashRecords, debouncedRwSearch, rwStatusFilter, rwDateFrom, rwDateTo]);

  useEffect(() => {
    setRwLimit(25);
  }, [debouncedRwSearch, rwStatusFilter, rwDateFrom, rwDateTo]);

  const rewashSummary = useMemo(() => {
    const currentMonthPrefix = new Date().toISOString().slice(0, 7);
    let totalPieces = 0;
    let thisMonthPieces = 0;
    let pendingPieces = 0;
    let inRewashPieces = 0;
    let completedPieces = 0;
    let pendingCount = 0;
    for (const r of corpRewashRecords) {
      totalPieces += r.quantity;
      if (r.loggedDate.slice(0, 7) === currentMonthPrefix) {
        thisMonthPieces += r.quantity;
      }
      if (r.status === 'Pending') {
        pendingPieces += r.quantity;
        pendingCount += 1;
      } else if (r.status === 'In Rewash') {
        inRewashPieces += r.quantity;
      } else {
        completedPieces += r.quantity;
      }
    }
    return {
      totalPieces,
      thisMonthPieces,
      pendingPieces,
      inRewashPieces,
      completedPieces,
      pendingCount,
    };
  }, [corpRewashRecords]);

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Corporate Accounts &amp; Linen Movement
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            Private client catalogues, physical linen logs, and cycle billing
          </p>
        </div>

        <button
          onClick={() => setShowNewCorp((v) => !v)}
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-xl btn-primary self-start sm:self-auto whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          {showNewCorp ? 'Close Form' : 'New Corporate Account'}
        </button>
      </div>

      {showNewCorp && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!cName.trim()) return;
            onCreateCorporate({
              name: cName.trim(),
              contactPerson: cContact.trim(),
              phone: cPhone.trim(),
              address: cAddress.trim(),
              billingBasis: cBasis,
              billingCycle: cCycle,
              cutoffDayOrTime: cCutoff,
              copyRetailCatalogueOnce: copyRetail,
            });
            setCName('');
            setCContact('');
            setCPhone('');
            setCAddress('');
            setShowNewCorp(false);
          }}
          className="liquid-glass rounded-2xl p-3.5 sm:p-5 grid grid-cols-1 md:grid-cols-3 gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Organization Name</label>
            <input
              required
              value={cName}
              onChange={(e) => setCName(e.target.value)}
              placeholder="e.g., Westin Hotel Dhaka"
              className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Contact Person</label>
            <input
              required
              value={cContact}
              onChange={(e) => setCContact(e.target.value)}
              className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Phone</label>
            <input
              required
              value={cPhone}
              onChange={(e) => setCPhone(e.target.value)}
              className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Billing Basis</label>
            <LiquidGlassSelect
              value={cBasis}
              onChange={(e) => setCBasis(e.target.value as BillingBasis)}
              className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
            >
              <option value="Delivered-wise">Delivered-wise (bill upon delivery)</option>
              <option value="Received-wise">Received-wise (bill upon receipt)</option>
            </LiquidGlassSelect>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Billing Cycle</label>
            <LiquidGlassSelect
              value={cCycle}
              onChange={(e) => setCCycle(e.target.value as BillingCycle)}
              className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
            >
              <option value="Daily">Daily</option>
              <option value="Weekly">Weekly</option>
              <option value="Monthly">Monthly</option>
              <option value="Fixed-date">Fixed-date</option>
              <option value="Custom">Custom</option>
            </LiquidGlassSelect>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Cutoff Schedule</label>
            <input
              value={cCutoff}
              onChange={(e) => setCCutoff(e.target.value)}
              className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="md:col-span-2 flex flex-wrap items-center gap-3">
            <input
              value={cAddress}
              onChange={(e) => setCAddress(e.target.value)}
              placeholder="Facility address..."
              className="flex-1 min-w-[200px] min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
            />
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200 cursor-pointer whitespace-nowrap">
              <input
                type="checkbox"
                checked={copyRetail}
                onChange={(e) => setCopyRetail(e.target.checked)}
              />
              Copy retail list once as private starting catalogue
            </label>
          </div>
          <div className="text-right">
            <button
              type="submit"
              className="min-h-[44px] sm:min-h-[38px] px-5 py-2 text-xs font-semibold rounded-xl btn-primary"
            >
              Create Private Account
            </button>
          </div>
        </form>
      )}

      {/* Corporate Account Switcher + Main Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <ExpandableHistoryCard
          className="lg:col-span-4"
          title="Corporate Accounts"
          icon={<Building2 className="w-4 h-4" />}
          countBadge={
            <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-500/10 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {state.corporateCustomers.length}
            </span>
          }
          maxHeightClass="max-h-[420px]"
          bodyClassName="divide-y divide-slate-200/60 dark:divide-white/10"
          modalTitle="Corporate Accounts Directory"
          footer={
            <WindowPaginationFooter
              shownCount={Math.min(corpListLimit, state.corporateCustomers.length)}
              totalCount={state.corporateCustomers.length}
              onShowMore={() => setCorpListLimit((n) => n + 25)}
              onShowAll={() => setCorpListLimit(state.corporateCustomers.length)}
              itemLabel="accounts"
            />
          }
        >
          {state.corporateCustomers.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              No corporate accounts yet. Click &ldquo;New Corporate Account&rdquo; to add one.
            </div>
          ) : (
            state.corporateCustomers.slice(0, corpListLimit).map((corp, idx) => {
            const isSelected = activeCorp?.id === corp.id;
            const brandColor = getCorporateBrandColor(idx, corp.brandColor);
            const latestCorpInv = state.invoices.find(
              (inv) => inv.isCorporate && (inv.corporateId === corp.id || inv.customerId === corp.id)
            );
            const corpDigits = corp.phone?.replace(/\D/g, '') || '';
            const corpWaText = encodeURIComponent(
              `${state.settings.companyName || 'Rinse'} · Corporate Account: ${corp.name}\nBasis: ${
                corp.billingBasis
              } (${corp.billingCycle})\nBalance Due: ${formatMoney(corp.outstandingBalance, sym)}`
            );
            const corpWhatsappHref = corpDigits
              ? `https://wa.me/${corpDigits}?text=${corpWaText}`
              : `https://wa.me/?text=${corpWaText}`;
            return (
              <MobileSwipeActionCard
                key={corp.id}
                rightActionLabel="Deliver Linen"
                onRightAction={() => {
                  setSelectedCorpId(corp.id);
                  setSubTab('movements');
                  setMovEvent('Delivered');
                  setMovProdId(corp.products[0]?.id || '');
                  setMovSrvId(corp.services[0]?.id || '');
                }}
                whatsappHref={corpWhatsappHref}
                whatsappLabel="WhatsApp"
                onPrintAction={latestCorpInv ? () => onOpenInvoice(latestCorpInv.id) : undefined}
                printLabel="Invoice"
              >
                <button
                  onClick={() => {
                    setSelectedCorpId(corp.id);
                    setMovProdId(corp.products[0]?.id || '');
                    setMovSrvId(corp.services[0]?.id || '');
                  }}
                  className={`w-full text-left p-3 transition-colors border-l-2 ${
                    isSelected
                      ? 'bg-white/40 dark:bg-white/10 border-l-[#0071E3] dark:border-l-[#38BDF8]'
                      : 'border-l-transparent hover:bg-white/30 dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono font-semibold text-slate-500 dark:text-slate-400">{corp.id}</span>
                    <span className="font-semibold" style={{ color: brandColor }}>
                      {corp.billingBasis}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0 inline-block"
                      style={{ backgroundColor: brandColor }}
                    />
                    <Building2 className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 shrink-0" />
                    <span className={`truncate ${corp.active === false ? 'line-through text-slate-400 dark:text-slate-400' : ''}`}>
                      {corp.name}
                    </span>
                    {corp.active === false && (
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-500/15 dark:bg-white/10 text-slate-600 dark:text-slate-300 shrink-0">
                        Inactive
                      </span>
                    )}
                  </p>
                  <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                    <span>{corp.billingCycle} · {corp.products.length} items</span>
                    <span className="font-mono text-slate-900 dark:text-slate-100 font-medium">
                      Due {formatMoney(corp.outstandingBalance, sym)}
                    </span>
                  </div>
                </button>
              </MobileSwipeActionCard>
            );
          })
          )}
        </ExpandableHistoryCard>

        <div className="lg:col-span-8 space-y-4">
          {activeCorp ? (
            <>
              {/* Account Header + Mode Tabs */}
              <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{activeCorp.id}</span>
                      <span>·</span>
                      <span>{activeCorp.contactPerson}</span>
                      <span>·</span>
                      <span>{activeCorp.billingCycle} ({activeCorp.cutoffDayOrTime})</span>
                    </div>
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1">{activeCorp.name}</h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="text-right">
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">Billing Basis</span>
                      <LiquidGlassSelect
                        value={activeCorp.billingBasis}
                        onChange={(e) =>
                          onUpdateCorporateBillingBasis(activeCorp.id, e.target.value as BillingBasis)
                        }
                        className="mt-0.5 min-h-[34px] px-2.5 py-1 text-xs font-semibold rounded-lg text-[#0071E3] dark:text-[#38BDF8]"
                      >
                        <option value="Delivered-wise">Delivered-wise</option>
                        <option value="Received-wise">Received-wise</option>
                      </LiquidGlassSelect>
                    </div>
                    <div className="text-right tabular-nums">
                      <span className="block text-[11px] text-slate-500 dark:text-slate-400">Balance Due</span>
                      <span className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {formatMoney(activeCorp.outstandingBalance, sym)}
                      </span>
                    </div>
                    {isOwner && onOwnerUpdateCorporateProfile && (
                      <button
                        type="button"
                        onClick={() => {
                          setEcName(activeCorp.name);
                          setEcContact(activeCorp.contactPerson);
                          setEcPhone(activeCorp.phone);
                          setEcAddress(activeCorp.address);
                          setEcBasis(activeCorp.billingBasis);
                          setEcCycle(activeCorp.billingCycle);
                          setEcCutoff(activeCorp.cutoffDayOrTime);
                          setEcDiscount(activeCorp.discountPct);
                          setEcNotes(activeCorp.notes || '');
                          setEcOutstanding(activeCorp.outstandingBalance);
                          setEcAdjDate(toDateInputValue());
                          setEcAdjOffset('3040');
                          setEcAdjReason('Owner balance adjustment');
                          setCustCorpOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 active:scale-[0.97]"
                        title="Owner Customize Corporate Profile & Balance"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Customize
                      </button>
                    )}
                    {onRequestDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          const hasLinked =
                            corpMovements.length > 0 ||
                            corpInvoices.length > 0 ||
                            activeCorp.outstandingBalance > 0;
                          onRequestDelete({
                            itemType: 'Corporate Account',
                            itemNameOrId: `${activeCorp.name} (${activeCorp.id})`,
                            bodyText: hasLinked
                              ? `Corporate account "${activeCorp.name}" has ${corpMovements.length} movement event(s), ${corpInvoices.length} invoice(s), and ${formatMoney(activeCorp.outstandingBalance, sym)} due balance.`
                              : `Permanently delete corporate account "${activeCorp.name}" and its private catalogue?`,
                            linkedInfo: hasLinked
                              ? 'Because ledger history and linen logs exist, deactivating preserves audit integrity while hiding it from new operations.'
                              : undefined,
                            alternativeLabel:
                              activeCorp.active !== false && onDeactivateCorporate
                                ? 'Deactivate Instead'
                                : undefined,
                            onAlternative:
                              activeCorp.active !== false && onDeactivateCorporate
                                ? () => onDeactivateCorporate(activeCorp.id)
                                : undefined,
                            accountingProtected: hasLinked && activeCorp.outstandingBalance > 0,
                            onConfirmDelete:
                              !hasLinked && onDeleteCorporate
                                ? () => onDeleteCorporate(activeCorp.id)
                                : undefined,
                          });
                        }}
                        className="p-2 rounded-xl border border-red-200 dark:border-red-400/30 bg-red-500/10 dark:bg-red-500/15 text-red-600 dark:text-red-400 hover:bg-red-500/20 dark:hover:bg-red-500/25"
                        title="Delete or Deactivate corporate account"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <SlidingTabs
                  options={[
                    { id: 'movements', label: 'Movement Log & Pending' },
                    {
                      id: 'catalogue',
                      label: 'Private Catalogue',
                      count: activeCorp.products.length,
                    },
                    {
                      id: 'billing',
                      label: `Billing & Statements (${unbilledItems.length} unbilled)`,
                    },
                    {
                      id: 'rewash',
                      label: 'Rewash Inventory',
                      icon: <RotateCcw className="w-3.5 h-3.5" />,
                      count: corpRewashRecords.length,
                    },
                  ]}
                  value={subTab}
                  onChange={setSubTab}
                  ariaLabel="Corporate workspace tabs"
                />
              </div>

              {subTab === 'movements' && (
                <div className="space-y-4">
                  {/* Log Movement Form (strictly from activeCorp private catalogue) */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const pId = movProdId || activeCorp.products[0]?.id;
                      const sId = movSrvId || activeCorp.services[0]?.id;
                      if (!pId || !sId || movQty <= 0) return;
                      if (!movOrderCheck.valid) {
                        setMovOrderErr(movOrderCheck.error || 'Invalid Batch / Order ID');
                        return;
                      }
                      onLogCorporateMovement({
                        customOrderId: movOrderCheck.cleanId,
                        advanceOrderCounterTo:
                          continueCorpOrderNum && movOrderCheck.matchedHigherNumber
                            ? movOrderCheck.matchedHigherNumber + 1
                            : undefined,
                        corporateId: activeCorp.id,
                        event: movEvent,
                        productId: pId,
                        serviceId: sId,
                        qty: movQty,
                        reason: movReason.trim() || `${movEvent} batch`,
                        date: movDate,
                      });
                      setMovReason('');
                      setMovOrderErr('');
                    }}
                    className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Record Movement Event (Draws Only From {activeCorp.name} Private Catalogue)
                      </h3>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300">Date:</label>
                        <input
                          type="date"
                          value={movDate}
                          onChange={(e) => setMovDate(e.target.value)}
                          className="min-h-[34px] px-2.5 py-1 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                        />
                        <label className="text-[11px] font-medium text-slate-600 dark:text-slate-300 ml-1">
                          Batch / Order ID:
                        </label>
                        <input
                          required
                          maxLength={30}
                          value={movOrderId}
                          onChange={(e) => {
                            setMovOrderId(e.target.value);
                            setMovOrderErr('');
                          }}
                          className={`w-36 min-h-[34px] px-2.5 py-1 text-xs font-mono rounded-lg text-slate-900 dark:text-slate-100 border ${
                            !movOrderCheck.valid || movOrderErr
                              ? 'border-red-400 dark:border-red-400/70'
                              : 'border-slate-200 dark:border-white/15 focus:border-[#0071E3] dark:focus:border-[#38BDF8]'
                          }`}
                        />
                        {movOrderCheck.valid && movOrderCheck.matchedHigherNumber && (
                          <label className="inline-flex items-center gap-1 text-[11px] text-[#0071E3] dark:text-[#38BDF8] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={continueCorpOrderNum}
                              onChange={(e) => setContinueCorpOrderNum(e.target.checked)}
                            />
                            Continue from {movOrderCheck.matchedHigherNumber + 1}
                          </label>
                        )}
                      </div>
                    </div>
                    {(!movOrderCheck.valid || movOrderErr) && (
                      <p className="text-[11px] text-red-600 dark:text-red-400">{movOrderErr || movOrderCheck.error}</p>
                    )}

                    {activeCorp.products.length === 0 || activeCorp.services.length === 0 ? (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        Add at least one product and one service in the Private Catalogue tab before logging movements.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                        <div className="md:col-span-2">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Event</label>
                          <LiquidGlassSelect
                            value={movEvent}
                            onChange={(e) => setMovEvent(e.target.value as CorporateMovementType)}
                            className="w-full min-h-[38px] px-2.5 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
                          >
                            <option value="Received">Received (+)</option>
                            <option value="Delivered">Delivered (-)</option>
                            <option value="Returned">Returned (-)</option>
                            <option value="Rewash">Rewash</option>
                            <option value="Damaged">Damaged (-)</option>
                            <option value="Missing">Missing (-)</option>
                            <option value="Adjustment">Adjustment (+)</option>
                          </LiquidGlassSelect>
                        </div>
                        <div className="md:col-span-3">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Private Product</label>
                          <LiquidGlassSelect
                            value={movProdId || activeCorp.products[0]?.id || ''}
                            onChange={(e) => setMovProdId(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
                          >
                            {activeCorp.products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name}
                              </option>
                            ))}
                          </LiquidGlassSelect>
                        </div>
                        <div className="md:col-span-3">
                          <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Private Service</label>
                          <LiquidGlassSelect
                            value={movSrvId || activeCorp.services[0]?.id || ''}
                            onChange={(e) => setMovSrvId(e.target.value)}
                            className="w-full min-h-[38px] px-2.5 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
                          >
                            {activeCorp.services.map((s) => (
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
                            min={1}
                            value={movQty}
                            onChange={(e) => setMovQty(Math.max(1, Number(e.target.value)))}
                            className="w-full min-h-[38px] px-2.5 py-2 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                          />
                        </div>
                        <div className="md:col-span-3 flex gap-2">
                          <input
                            type="text"
                            value={movReason}
                            onChange={(e) => setMovReason(e.target.value)}
                            placeholder="Batch note..."
                            className="flex-1 min-w-0 min-h-[38px] px-2.5 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                          />
                          <button
                            type="submit"
                            className="min-h-[38px] px-3.5 py-2 text-xs font-semibold rounded-xl btn-primary whitespace-nowrap"
                          >
                            Post
                          </button>
                        </div>
                      </div>
                    )}
                  </form>

                  {/* Product + Service Physical Balance Summary */}
                  <ExpandableHistoryCard
                    title="Physical Linen Summary by Product + Service"
                    countBadge={
                      <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-500/10 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                        {balanceByPair.length} lines
                      </span>
                    }
                    maxHeightClass="max-h-[340px]"
                    bodyClassName="p-3.5 sm:p-4"
                    modalTitle={`Physical Linen Summary · ${activeCorp.name}`}
                    renderExpanded={() => (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse erp-table">
                          <thead>
                            <tr className="border-b border-slate-200/70 dark:border-white/12">
                              <th className="py-2.5 px-3 whitespace-nowrap">Product + Service</th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Received</th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">Total Delivered</th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">Current Pending</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums font-mono">
                            {balanceByPair.map((row, i) => (
                              <tr key={i}>
                                <td className="py-2.5 px-3 font-sans font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {row.productName} · {row.serviceName}
                                </td>
                                <td className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-200">{row.received}</td>
                                <td className="py-2.5 px-3 text-right text-emerald-700 dark:text-emerald-400">{row.delivered}</td>
                                <td className="py-2.5 px-3 text-right font-semibold text-[#0071E3] dark:text-[#38BDF8]">{row.pending}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  >
                    {/* Mobile-only (< 768px) Swipeable Crystal Linen Cards */}
                    <div className="md:hidden space-y-2.5">
                      {balanceByPair.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                          No physical linen movements logged yet.
                        </p>
                      ) : (
                        balanceByPair.map((row, i) => {
                          const corpDigits = activeCorp.phone?.replace(/\D/g, '') || '';
                          const rowWaText = encodeURIComponent(
                            `${state.settings.companyName || 'Rinse'} · ${activeCorp.name}\nLinen: ${
                              row.productName
                            } (${row.serviceName})\nReceived: ${row.received} | Delivered: ${
                              row.delivered
                            } | Pending: ${row.pending}`
                          );
                          const rowWaHref = corpDigits
                            ? `https://wa.me/${corpDigits}?text=${rowWaText}`
                            : `https://wa.me/?text=${rowWaText}`;
                          const latestInv = corpInvoices[0];

                          return (
                            <MobileSwipeActionCard
                              key={`${row.productId}-${row.serviceId}-${i}`}
                              rightActionLabel={row.pending > 0 ? 'Delivered' : undefined}
                              onRightAction={
                                row.pending > 0
                                  ? () => {
                                      onLogCorporateMovement({
                                        corporateId: activeCorp.id,
                                        event: 'Delivered',
                                        productId: row.productId,
                                        serviceId: row.serviceId,
                                        qty: row.pending,
                                        reason: 'Delivered via mobile swipe',
                                        date: movDate,
                                      });
                                    }
                                  : undefined
                              }
                              whatsappHref={rowWaHref}
                              whatsappLabel="WhatsApp"
                              onPrintAction={latestInv ? () => onOpenInvoice(latestInv.id) : undefined}
                              printLabel="Invoice"
                            >
                              <div className="liquid-glass-subtle rounded-2xl p-3 space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-slate-950 dark:text-white truncate">
                                    {row.productName} · {row.serviceName}
                                  </span>
                                  <span
                                    className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full ${
                                      row.pending > 0
                                        ? 'bg-[#0A84FF]/15 text-[#0A84FF] dark:text-sky-300'
                                        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    }`}
                                  >
                                    {row.pending} pending
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
                                  <span>Recv: {row.received}</span>
                                  <span className="text-emerald-700 dark:text-emerald-400">
                                    Deliv: {row.delivered}
                                  </span>
                                </div>
                              </div>
                            </MobileSwipeActionCard>
                          );
                        })
                      )}
                    </div>

                    {/* Desktop/Tablet (>= 768px) Table */}
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse erp-table">
                        <thead>
                          <tr className="border-b border-slate-200/70 dark:border-white/12">
                            <th className="py-2 px-2 whitespace-nowrap">Product + Service</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Total Received</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Total Delivered</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Current Pending</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums font-mono">
                          {balanceByPair.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="py-6 text-center font-sans text-slate-400">
                                No physical linen movements logged yet.
                              </td>
                            </tr>
                          ) : (
                            balanceByPair.map((row, i) => (
                              <tr key={i}>
                                <td className="py-2.5 px-2 font-sans font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {row.productName} · {row.serviceName}
                                </td>
                                <td className="py-2.5 px-2 text-right text-slate-700 dark:text-slate-200">{row.received}</td>
                                <td className="py-2.5 px-2 text-right text-emerald-700 dark:text-emerald-400">{row.delivered}</td>
                                <td className="py-2.5 px-2 text-right font-semibold text-[#0071E3] dark:text-[#38BDF8]">{row.pending}</td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </ExpandableHistoryCard>

                  {/* Append-Only Movement Log */}
                  <ExpandableHistoryCard
                    title="Append-Only Movement Log"
                    subtitle="Immutable audit trail"
                    countBadge={
                      <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-500/10 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                        {filteredCorpMovements.length}
                      </span>
                    }
                    maxHeightClass="max-h-[380px]"
                    bodyClassName="p-3 sm:p-4"
                    modalTitle={`Corporate Linen Movement Log · ${activeCorp.name}`}
                    toolbar={
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                        <input
                          value={movSearch}
                          onChange={(e) => setMovSearch(e.target.value)}
                          placeholder="Search movements by batch ID, item, event, or reason..."
                          className="w-full min-h-[34px] pl-8 pr-3 py-1 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                        />
                      </div>
                    }
                    footer={
                      <WindowPaginationFooter
                        shownCount={Math.min(movLimit, filteredCorpMovements.length)}
                        totalCount={filteredCorpMovements.length}
                        onShowMore={() => setMovLimit((n) => n + 25)}
                        onShowAll={() => setMovLimit(filteredCorpMovements.length)}
                        itemLabel="movements"
                      />
                    }
                    renderExpanded={() => (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse erp-table">
                          <thead>
                            <tr className="border-b border-slate-200/70 dark:border-white/12">
                              <th className="py-2.5 px-3 whitespace-nowrap">Date / Batch</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Event</th>
                              <th className="py-2.5 px-3 whitespace-nowrap">Item &amp; Service</th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">Qty</th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">Pending After</th>
                              <th className="py-2.5 px-3 text-right whitespace-nowrap">Billed Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                            {filteredCorpMovements.map((m) => (
                              <tr key={m.id}>
                                <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {new Date(m.date).toLocaleDateString()} {m.orderId ? `· ${m.orderId}` : ''}
                                </td>
                                <td className="py-2.5 px-3 font-semibold">{m.event}</td>
                                <td className="py-2.5 px-3">
                                  <span className="font-medium">{m.productName} · {m.serviceName}</span>
                                  {m.reason && <p className="text-[11px] text-slate-500 dark:text-slate-400">{m.reason}</p>}
                                </td>
                                <td
                                  className={`py-2.5 px-3 text-right font-mono tabular-nums font-semibold ${
                                    m.qtyDelta >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#0071E3] dark:text-[#38BDF8]'
                                  }`}
                                >
                                  {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums">{m.pendingAfter}</td>
                                <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                  {m.billedQty > 0 ? `Billed (${m.billedQty}) ${m.invoiceId || ''}` : 'Unbilled'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  >
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse erp-table">
                        <thead>
                          <tr className="border-b border-slate-200/70 dark:border-white/12">
                            <th className="py-2 px-2 whitespace-nowrap">Date / Batch</th>
                            <th className="py-2 px-2 whitespace-nowrap">Event</th>
                            <th className="py-2 px-2 whitespace-nowrap">Item &amp; Service</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Qty</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Pending After</th>
                            <th className="py-2 px-2 text-right whitespace-nowrap">Billed Status</th>
                            {onRequestDelete && <th className="py-2 px-2 text-right whitespace-nowrap">Action</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                          {filteredCorpMovements.length === 0 ? (
                            <tr>
                              <td colSpan={onRequestDelete ? 7 : 6} className="py-8 text-center text-slate-400">
                                No corporate movements match your filter.
                              </td>
                            </tr>
                          ) : (
                            filteredCorpMovements.slice(0, movLimit).map((m) => (
                              <tr key={m.id}>
                                <td className="py-2.5 px-2 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  <p>{new Date(m.date).toLocaleDateString()}</p>
                                  {m.orderId && (
                                    <p className="text-[10px] text-slate-400 dark:text-slate-400">{m.orderId}</p>
                                  )}
                                </td>
                                <td className="py-2.5 px-2 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                  {m.event}
                                  {m.isOpening && (
                                    <span className="ml-1.5 text-[10px] font-mono text-[#0071E3] dark:text-[#38BDF8]">
                                      Opening
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-2">
                                  <p className="text-slate-900 dark:text-slate-100 font-medium">
                                    {m.productName} · {m.serviceName}
                                  </p>
                                  {m.reason && <p className="text-[11px] text-slate-500 dark:text-slate-400">{m.reason}</p>}
                                </td>
                                <td
                                  className={`py-2.5 px-2 text-right font-mono tabular-nums font-semibold ${
                                    m.qtyDelta >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#0071E3] dark:text-[#38BDF8]'
                                  }`}
                                >
                                  {m.qtyDelta > 0 ? `+${m.qtyDelta}` : m.qtyDelta}
                                </td>
                                <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                                  {m.pendingAfter}
                                </td>
                                <td className="py-2.5 px-2 text-right text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                  {m.billedQty > 0
                                    ? `Billed (${m.billedQty}) ${m.invoiceId || ''}`
                                    : 'Unbilled'}
                                </td>
                                {(onRequestDelete || isOwner) && (
                                  <td className="py-2.5 px-2 text-right whitespace-nowrap">
                                    <div className="inline-flex items-center justify-end gap-1">
                                      {isOwner && onOwnerCustomizeCorporateMovement && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setEditMovTarget(m);
                                            setEmDate(toDateInputValue(m.date));
                                            setEmOrderId(m.orderId || '');
                                            setEmEvent(m.event);
                                            setEmProdId(m.productId);
                                            setEmSrvId(m.serviceId);
                                            setEmQty(Math.abs(m.qtyDelta));
                                            setEmUnitPrice(m.unitPriceSnapshot);
                                            setEmReason(m.reason || '');
                                          }}
                                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-400/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25"
                                          title="Customize movement (Owner)"
                                        >
                                          <SlidersHorizontal className="w-3 h-3" />
                                          Customize
                                        </button>
                                      )}
                                      {onRequestDelete && (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (isBilledCorporateMovement(m)) {
                                              onRequestDelete({
                                                itemType: 'Billed Corporate Movement',
                                                itemNameOrId: `${m.orderId || m.id} (${m.event} · ${m.productName})`,
                                                bodyText: `This movement is already billed (${m.billedQty} pcs on invoice ${m.invoiceId || 'linked invoice'}) and cannot be deleted.`,
                                                linkedInfo:
                                                  'Billed movements protect corporate invoice and ledger integrity. Post an Adjustment movement instead.',
                                                accountingProtected: true,
                                              });
                                              return;
                                            }
                                            if (isOwner && onOwnerDeleteCorporateMovement) {
                                              onRequestDelete({
                                                itemType: 'Corporate Movement (Owner Override)',
                                                itemNameOrId: `${m.orderId || m.id} (${m.event} · ${m.productName})`,
                                                bodyText: `Permanently delete this ${m.event} movement (${Math.abs(
                                                  m.qtyDelta
                                                )}x ${m.productName}) and recalculate pending linen balances?`,
                                                accountingProtected: false,
                                                onConfirmDelete: () => onOwnerDeleteCorporateMovement(m.id),
                                              });
                                              return;
                                            }
                                            onRequestDelete({
                                              itemType: 'Movement Log Entry',
                                              itemNameOrId: `${m.orderId || m.id} (${m.event} · ${m.productName})`,
                                              bodyText:
                                                'Physical linen movement log entries form an immutable append-only audit trail and cannot be deleted.',
                                              linkedInfo:
                                                'To correct an entry error, post an Adjustment movement event instead so pending counts stay auditable.',
                                              accountingProtected: true,
                                              alternativeLabel: 'Log Adjustment Entry',
                                              onAlternative: () => {
                                                setMovEvent('Adjustment');
                                                setMovProdId(m.productId);
                                                setMovSrvId(m.serviceId);
                                                setMovReason(`Correction for ${m.orderId || m.id}`);
                                              },
                                            });
                                          }}
                                          className="p-1 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                          title={
                                            isOwner
                                              ? 'Delete movement (Owner Override)'
                                              : 'Movement entries are audit-protected'
                                          }
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                )}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </ExpandableHistoryCard>
                </div>
              )}

                {subTab === 'catalogue' && (
                  <div className="liquid-glass rounded-2xl p-6 space-y-5">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                        Private Catalogue for {activeCorp.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Changes here apply strictly to {activeCorp.name} and never affect retail or other corporate accounts. Click any price cell to edit inline.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!newProdName.trim()) return;
                          onAddCorporateProduct(activeCorp.id, newProdName.trim(), newProdType);
                          setNewProdName('');
                        }}
                        className="flex gap-2"
                      >
                        <input
                          value={newProdName}
                          onChange={(e) => setNewProdName(e.target.value)}
                          placeholder="New private product..."
                          className="flex-1 px-3 py-1.5 text-xs rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                        />
                        <input
                          value={newProdType}
                          onChange={(e) => setNewProdType(e.target.value)}
                          placeholder="Type"
                          className="w-28 px-2.5 py-1.5 text-xs rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                        />
                        <button
                          type="submit"
                          className="px-3 py-1.5 text-xs font-medium rounded-lg btn-primary"
                        >
                          Add Product
                        </button>
                      </form>

                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!newSrvName.trim()) return;
                          onAddCorporateService(activeCorp.id, newSrvName.trim());
                          setNewSrvName('');
                        }}
                        className="flex gap-2"
                      >
                        <input
                          value={newSrvName}
                          onChange={(e) => setNewSrvName(e.target.value)}
                          placeholder="New private service..."
                          className="flex-1 px-3 py-1.5 text-xs rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                        />
                        <button
                          type="submit"
                          className="px-3 py-1.5 text-xs font-medium rounded-lg btn-primary active:scale-[0.97]"
                        >
                          Add Service
                        </button>
                      </form>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs border-collapse erp-table">
                        <thead>
                          <tr className="border-b border-slate-200/70 dark:border-white/12">
                            <th className="py-2.5 px-3">Product</th>
                            <th className="py-2.5 px-3">Type</th>
                            {activeCorp.services.map((s) => {
                              const usedSrv = corpMovements.some((m) => m.serviceId === s.id);
                              return (
                                <th key={s.id} className="py-2.5 px-3 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <span>{s.name}</span>
                                    {onRequestDelete && onDeleteCorporateService && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          onRequestDelete({
                                            itemType: 'Corporate Service',
                                            itemNameOrId: `${s.name} (${activeCorp.name})`,
                                            bodyText: usedSrv
                                              ? `"${s.name}" is referenced in historical movement logs for ${activeCorp.name}. Removing it removes future price matrix columns.`
                                              : `Delete private service "${s.name}" from ${activeCorp.name}?`,
                                            linkedInfo: usedSrv
                                              ? 'Past movements and issued invoices keep their recorded service names.'
                                              : undefined,
                                            onConfirmDelete: () =>
                                              onDeleteCorporateService(activeCorp.id, s.id),
                                          })
                                        }
                                        className="text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                        title={`Delete service ${s.name}`}
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </th>
                              );
                            })}
                            {onRequestDelete && <th className="py-2.5 px-3 text-right">Action</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                          {activeCorp.products.map((p) => {
                            const usedProd = corpMovements.some((m) => m.productId === p.id);
                            return (
                              <tr key={p.id}>
                                <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                                  {p.name}
                                </td>
                                <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                                  {p.type}
                                </td>
                                {activeCorp.services.map((s) => {
                                  const entry = activeCorp.prices.find(
                                    (pr) => pr.productId === p.id && pr.serviceId === s.id
                                  );
                                  const isEditing =
                                    editingPriceCell?.productId === p.id &&
                                    editingPriceCell?.serviceId === s.id;
                                  return (
                                    <td key={s.id} className="py-2.5 px-3 text-right font-mono tabular-nums">
                                      {isEditing ? (
                                        <input
                                          autoFocus
                                          type="number"
                                          min={0}
                                          step="0.5"
                                          value={editingPriceCell.value}
                                          onChange={(e) =>
                                            setEditingPriceCell({
                                              ...editingPriceCell,
                                              value: e.target.value,
                                            })
                                          }
                                          onBlur={() => {
                                            const val = Number(editingPriceCell.value);
                                            if (!Number.isNaN(val) && val >= 0) {
                                              onUpsertCorporatePrice(activeCorp.id, p.id, s.id, val);
                                            }
                                            setEditingPriceCell(null);
                                          }}
                                          onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                              const val = Number(editingPriceCell.value);
                                              if (!Number.isNaN(val) && val >= 0) {
                                                onUpsertCorporatePrice(activeCorp.id, p.id, s.id, val);
                                              }
                                              setEditingPriceCell(null);
                                            } else if (e.key === 'Escape') {
                                              setEditingPriceCell(null);
                                            }
                                          }}
                                          className="w-20 px-2 py-1 text-right rounded border border-[#0071E3] dark:border-[#38BDF8] text-slate-900 dark:text-slate-100"
                                        />
                                      ) : (
                                        <div className="inline-flex items-center justify-end gap-1">
                                          <button
                                            onClick={() =>
                                              setEditingPriceCell({
                                                productId: p.id,
                                                serviceId: s.id,
                                                value: entry ? String(entry.price) : '',
                                              })
                                            }
                                            className="hover:text-[#0071E3] dark:hover:text-[#38BDF8]"
                                          >
                                            {entry ? formatMoney(entry.price, sym) : 'Set price'}
                                          </button>
                                          {entry && onRequestDelete && onDeleteCorporatePrice && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                onRequestDelete({
                                                  itemType: 'Private Rate',
                                                  itemNameOrId: `${p.name} · ${s.name} (${formatMoney(entry.price, sym)})`,
                                                  bodyText: `Clear the private rate for "${p.name} · ${s.name}" on ${activeCorp.name}? Future unbilled lines without a rate will trigger a zero-price warning.`,
                                                  onConfirmDelete: () =>
                                                    onDeleteCorporatePrice(activeCorp.id, p.id, s.id),
                                                })
                                              }
                                              className="p-0.5 text-slate-300 dark:text-slate-600 hover:text-red-600 dark:hover:text-red-400"
                                              title="Clear price"
                                            >
                                              <Trash2 className="w-3 h-3" />
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </td>
                                  );
                                })}
                                {onRequestDelete && (
                                  <td className="py-2.5 px-3 text-right">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onRequestDelete({
                                          itemType: 'Corporate Product',
                                          itemNameOrId: `${p.name} (${activeCorp.name})`,
                                          bodyText: usedProd
                                            ? `Product "${p.name}" has historical movement records for ${activeCorp.name}. Deleting it hides it from future movements while preserving history.`
                                            : `Delete private product "${p.name}" from ${activeCorp.name}?`,
                                          onConfirmDelete: () =>
                                            onDeleteCorporateProduct?.(activeCorp.id, p.id),
                                        })
                                      }
                                      className="p-1 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                      title={`Delete ${p.name}`}
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {subTab === 'billing' && (
                  <div className="space-y-4">
                    <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div>
                          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                            Unbilled Eligible Movements ({activeCorp.billingBasis})
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            {activeCorp.billingBasis === 'Delivered-wise'
                              ? 'Only physically delivered quantities not yet invoiced are eligible.'
                              : 'Received quantities not yet invoiced are eligible upon receipt.'}{' '}
                            Billed quantities are locked to prevent duplicate billing.
                          </p>
                        </div>
                        <div className="text-right tabular-nums">
                          <span className="text-xs text-slate-500 dark:text-slate-400">
                            Billable Total
                          </span>
                          <p className="text-lg font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {formatMoney(unbilledTotal, sym)}
                          </p>
                        </div>
                      </div>

                      {billingRateError && (
                        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-400/30 text-xs text-red-700 dark:text-red-300 font-medium">
                          {billingRateError}
                        </div>
                      )}

                      {unbilledItems.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400 py-4">
                          All eligible {activeCorp.billingBasis.toLowerCase()} movements have been billed.
                        </p>
                      ) : (
                        <>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs border-collapse erp-table">
                              <thead>
                                <tr className="border-b border-slate-200/70 dark:border-white/12">
                                  <th className="py-2 px-2">Date &amp; Event</th>
                                  <th className="py-2 px-2">Product &amp; Service</th>
                                  <th className="py-2 px-2 text-right">Unbilled Qty</th>
                                  <th className="py-2 px-2 text-right">Private Rate</th>
                                  <th className="py-2 px-2 text-right">Discount ({sym})</th>
                                  <th className="py-2 px-2 text-right">Net Amount</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
                                {unbilledItems.map((item) => {
                                  const isHighlighted = highlightedMovementIds.has(item.movement.id);
                                  return (
                                    <tr
                                      key={item.movement.id}
                                      className={isHighlighted ? 'bg-red-50/90 dark:bg-red-500/15' : ''}
                                    >
                                      <td className="py-2.5 px-2 font-mono text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                        {new Date(item.movement.date).toLocaleDateString()} · {item.movement.event}
                                      </td>
                                      <td className="py-2.5 px-2 font-medium text-slate-900 dark:text-slate-100">
                                        {item.movement.productName} · {item.movement.serviceName}
                                      </td>
                                      <td
                                        className={`py-2.5 px-2 text-right font-mono ${
                                          isHighlighted && item.unbilledQty <= 0
                                            ? 'text-red-600 dark:text-red-400 font-bold'
                                            : ''
                                        }`}
                                      >
                                        {item.unbilledQty}
                                      </td>
                                      <td
                                        className={`py-2.5 px-2 text-right font-mono ${
                                          item.rate <= 0 ? 'text-red-600 dark:text-red-400 font-semibold' : ''
                                        }`}
                                      >
                                        {formatMoney(item.rate, sym)}
                                      </td>
                                      <td className="py-2 px-2 text-right">
                                        <div className="inline-flex flex-col items-end">
                                          <input
                                            type="number"
                                            min={0}
                                            max={item.gross}
                                            step="0.5"
                                            value={lineDiscounts[item.movement.id] ?? 0}
                                            onChange={(e) => {
                                              const clamped = computeLineNetAmount(
                                                item.unbilledQty,
                                                item.rate,
                                                Math.max(0, Number(e.target.value))
                                              ).discount;
                                              setLineDiscounts((prev) => ({
                                                ...prev,
                                                [item.movement.id]: clamped,
                                              }));
                                            }}
                                            aria-label={`Discount for ${item.movement.productName}`}
                                            className="w-20 px-2 py-1 text-right text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                                          />
                                          {item.discountPct > 0 && (
                                            <span className="text-[10px] font-mono text-emerald-700 dark:text-emerald-400">
                                              -{item.discountPct}%
                                            </span>
                                          )}
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-2 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                                        {formatMoney(item.lineTotal, sym)}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>

                          <div className="p-4 rounded-xl liquid-glass-subtle flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs">
                            <div className="space-y-1">
                              <p className="font-semibold text-slate-800 dark:text-slate-200">
                                Custom Discount (Applied After Private Rates)
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                Any billing user can set a custom percentage or flat discount for this invoice
                                {activeCorp.discountPct > 0
                                  ? ` · Contract default: ${activeCorp.discountPct}%`
                                  : ''}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-3">
                              <div className="inline-flex p-0.5 rounded-lg liquid-glass-subtle">
                                <button
                                  type="button"
                                  onClick={() => setCustomDiscountType('percent')}
                                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                                    customDiscountType === 'percent'
                                      ? 'liquid-glass text-slate-900 dark:text-white'
                                      : 'text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  % Percent
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setCustomDiscountType('amount')}
                                  className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors ${
                                    customDiscountType === 'amount'
                                      ? 'liquid-glass text-slate-900 dark:text-white'
                                      : 'text-slate-600 dark:text-slate-300'
                                  }`}
                                >
                                  {sym} Flat
                                </button>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <input
                                  type="number"
                                  min={0}
                                  max={customDiscountType === 'percent' ? 100 : unbilledTotal}
                                  step="0.01"
                                  value={customDiscountValue}
                                  onChange={(e) => setCustomDiscountValue(e.target.value)}
                                  aria-label="Custom billing discount"
                                  className="w-24 px-2.5 py-1.5 text-xs font-mono text-right rounded-lg border text-slate-900 dark:text-slate-100"
                                />
                                <span className="font-mono text-slate-500 dark:text-slate-400">
                                  {customDiscountType === 'percent' ? '%' : sym}
                                </span>
                              </div>

                              <div className="text-right font-mono tabular-nums pl-2 border-l border-slate-200 dark:border-white/15 space-y-0.5">
                                <p className="text-[11px] font-medium text-violet-700 dark:text-violet-400">
                                  Subtotal: {formatMoney(unbilledTotal, sym)}
                                </p>
                                {corpBillDiscountAmount > 0 && (
                                  <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                    Discount: -{formatMoney(corpBillDiscountAmount, sym)}
                                  </p>
                                )}
                                <p className="text-sm font-semibold text-[#0071E3] dark:text-[#38BDF8]">
                                  Net Total: {formatMoney(corpBillNetTotal, sym)}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-3 pt-3 border-t border-slate-200/70 dark:border-white/12">
                            <input
                              type="text"
                              value={periodLabel}
                              onChange={(e) => setPeriodLabel(e.target.value)}
                              placeholder="Billing period description..."
                              className="px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 w-64"
                            />
                          <button
                            type="button"
                            onClick={() => {
                              setBillingRateError('');
                              const negItems = unbilledItems.filter(
                                (it) => Number(it.rate) < 0 || Number.isNaN(it.rate)
                              );
                              if (negItems.length > 0) {
                                setBillingRateError(
                                  'Negative unit prices are not allowed in Private Catalogue. Update highlighted rate(s) before generating an invoice.'
                                );
                                setHighlightedMovementIds(
                                  new Set(negItems.map((it) => it.movement.id))
                                );
                                return;
                              }

                              const flagged: ZeroPriceAffectedLine[] = [];
                              for (const it of unbilledItems) {
                                if (!it.unbilledQty || it.unbilledQty <= 0) {
                                  flagged.push({
                                    rowKey: it.movement.id,
                                    productName: it.movement.productName,
                                    serviceName: it.movement.serviceName,
                                    quantity: it.unbilledQty || 0,
                                    unitPrice: it.rate || 0,
                                    issue: 'zero-qty',
                                  });
                                } else if (!it.rate || it.rate <= 0) {
                                  flagged.push({
                                    rowKey: it.movement.id,
                                    productName: it.movement.productName,
                                    serviceName: it.movement.serviceName,
                                    quantity: it.unbilledQty,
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

                              setApprovedCorpZeroLines(undefined);
                              setHighlightedMovementIds(new Set());
                              setInvoiceDialogOpen(true);
                            }}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl btn-primary"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            Generate Corporate Invoice
                          </button>
                        </div>
                      </>
                    )}
                  </div>

                  {/* Corporate Invoices & Payment Collection */}
                  <ExpandableHistoryCard
                    title="Issued Corporate Invoices & Collections"
                    icon={<FileText className="w-4 h-4" />}
                    countBadge={
                      <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-500/10 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                        {corpInvoices.length}
                      </span>
                    }
                    maxHeightClass="max-h-[380px]"
                    bodyClassName="px-4 sm:px-5 py-1"
                    modalTitle={`Issued Corporate Invoices · ${activeCorp.name}`}
                    toolbar={
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const valid = paySplits.filter((s) => Number(s.amount) > 0);
                          const totalAmt = Number(
                            valid.reduce((s, sp) => s + Number(sp.amount || 0), 0).toFixed(2)
                          );
                          if (totalAmt <= 0) return;
                          onCollectCorporatePayment(
                            activeCorp.id,
                            totalAmt,
                            valid[0].accountCode,
                            valid,
                            targetPayInvoiceId.trim() || undefined
                          );
                          setTargetPayInvoiceId('');
                          setPaySplits([
                            {
                              accountCode: defaultCorpMoneyCode,
                              accountName: moneyAccounts.find((a) => a.code === defaultCorpMoneyCode)?.name,
                              amount: 0,
                            },
                          ]);
                        }}
                        className="flex flex-col sm:flex-row sm:items-end gap-2.5 w-full"
                      >
                        <div className="sm:w-48">
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Invoice # (Optional)
                          </label>
                          <input
                            type="text"
                            list={`corp-pay-inv-${activeCorp.id}`}
                            value={targetPayInvoiceId}
                            onChange={(e) => setTargetPayInvoiceId(e.target.value)}
                            placeholder="Auto: Oldest Unpaid"
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                          />
                          <datalist id={`corp-pay-inv-${activeCorp.id}`}>
                            {[...corpInvoices]
                              .filter((inv) => inv.dueAmount > 0)
                              .sort(
                                (a, b) =>
                                  new Date(a.issuedAt).getTime() - new Date(b.issuedAt).getTime()
                              )
                              .map((inv) => (
                                <option
                                  key={inv.id}
                                  value={inv.id}
                                >{`${inv.id} · Due ${formatMoney(inv.dueAmount, sym)} (${new Date(inv.issuedAt).toLocaleDateString()})`}</option>
                              ))}
                          </datalist>
                        </div>
                        <div className="flex-1">
                          <SplitPaymentInput
                            accounts={state.accounts}
                            currencySymbol={sym}
                            splits={paySplits}
                            onChange={setPaySplits}
                            maxTotal={
                              activeCorp.outstandingBalance > 0
                                ? activeCorp.outstandingBalance
                                : undefined
                            }
                            compact
                            label="Collection Method(s)"
                            onAddMoneyAccount={onAddMoneyAccount}
                          />
                        </div>
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-1 px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded-lg btn-primary active:scale-[0.97] whitespace-nowrap self-end"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          Record Payment
                        </button>
                      </form>
                    }
                    footer={
                      <WindowPaginationFooter
                        shownCount={Math.min(invLimit, corpInvoices.length)}
                        totalCount={corpInvoices.length}
                        onShowMore={() => setInvLimit((n) => n + 25)}
                        onShowAll={() => setInvLimit(corpInvoices.length)}
                        itemLabel="invoices"
                      />
                    }
                    renderExpanded={() => (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse erp-table">
                          <thead>
                            <tr className="border-b border-slate-200/70 dark:border-white/12">
                              <th className="py-2.5 px-3">Invoice #</th>
                              <th className="py-2.5 px-3">Period</th>
                              <th className="py-2.5 px-3">Issued</th>
                              <th className="py-2.5 px-3 text-right">Total</th>
                              <th className="py-2.5 px-3 text-right">Paid</th>
                              <th className="py-2.5 px-3 text-right">Due</th>
                              <th className="py-2.5 px-3 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                            {corpInvoices.map((inv) => (
                              <tr key={inv.id}>
                                <td className="py-2.5 px-3 font-mono font-semibold">{inv.id}</td>
                                <td className="py-2.5 px-3">{inv.periodCovered}</td>
                                <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                                  {new Date(inv.issuedAt).toLocaleDateString()}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                                  {formatMoney(inv.grandTotal, sym)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                                  {formatMoney(inv.paidAmount, sym)}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-amber-700 dark:text-amber-400">
                                  {inv.dueAmount > 0 ? formatMoney(inv.dueAmount, sym) : 'Paid'}
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => onOpenInvoice(inv.id)}
                                    className="btn-secondary px-2.5 py-1 text-[11px] font-medium"
                                  >
                                    View / Print
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  >
                    {corpInvoices.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                        No corporate invoices generated yet.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200/60 dark:divide-white/10">
                        {corpInvoices.slice(0, invLimit).map((inv) => {
                          const isExpanded = expandedCorpInvId === inv.id;
                          const itemDiscounts = inv.lines.reduce(
                            (sum, line) => sum + (line.discount || 0),
                            0
                          );
                          const totalDiscount = Number(
                            (inv.discountTotal + itemDiscounts).toFixed(2)
                          );
                          const linkedRewashes = corpRewashRecords.filter(
                            (rw) => rw.originalInvoiceRef === inv.id
                          );

                          return (
                            <div
                              key={inv.id}
                              className={`transition-colors border-l-2 ${
                                isExpanded
                                  ? 'border-l-[#0071E3] dark:border-l-[#38BDF8] bg-blue-50/35 dark:bg-sky-500/10 px-3 -mx-3 rounded-xl'
                                  : 'border-l-transparent'
                              }`}
                            >
                              <div className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedCorpInvId((prev) =>
                                      prev === inv.id ? null : inv.id
                                    )
                                  }
                                  aria-expanded={isExpanded}
                                  className="text-left flex items-start gap-2 min-w-0 flex-1"
                                >
                                  <ChevronDown
                                    className={`w-4 h-4 mt-0.5 text-slate-400 dark:text-slate-400 shrink-0 transition-transform duration-200 ${
                                      isExpanded ? 'rotate-180 text-[#0071E3] dark:text-[#38BDF8]' : ''
                                    }`}
                                  />
                                  <div className="min-w-0">
                                    <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                      {inv.id} ·{' '}
                                      <span className="font-sans text-[#0071E3] dark:text-[#38BDF8]">
                                        {inv.billingBasis}
                                      </span>
                                    </p>
                                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                                      {inv.periodCovered} · Issued{' '}
                                      {new Date(inv.issuedAt).toLocaleDateString()} ·{' '}
                                      {inv.lines.length} item(s)
                                    </p>
                                  </div>
                                </button>
                                <div className="flex flex-wrap items-center gap-2.5">
                                  <div className="text-right font-mono tabular-nums">
                                    <p className="font-semibold text-slate-900 dark:text-slate-100">
                                      {formatMoney(inv.grandTotal, sym)}
                                    </p>
                                    <p
                                      className={
                                        inv.dueAmount > 0
                                          ? 'text-amber-700 dark:text-amber-400 font-medium'
                                          : 'text-emerald-700 dark:text-emerald-400'
                                      }
                                    >
                                      {inv.dueAmount > 0
                                        ? `Due ${formatMoney(inv.dueAmount, sym)}`
                                        : 'Paid'}
                                    </p>
                                  </div>
                                  {inv.dueAmount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setTargetPayInvoiceId(inv.id);
                                        setPaySplits([
                                          {
                                            accountCode: defaultCorpMoneyCode,
                                            accountName: moneyAccounts.find(
                                              (a) => a.code === defaultCorpMoneyCode
                                            )?.name,
                                            amount: inv.dueAmount,
                                          },
                                        ]);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-400/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 active:scale-[0.98]"
                                      title={`Select ${inv.id} for payment`}
                                    >
                                      <Wallet className="w-3.5 h-3.5" />
                                      Pay
                                    </button>
                                  )}
                                  <button
                                    onClick={() => onOpenInvoice(inv.id)}
                                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg btn-secondary"
                                  >
                                    <FileText className="w-3.5 h-3.5" />
                                    View / Print
                                  </button>
                                  {isOwner && onOwnerCustomizeInvoice && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditInvTarget(inv);
                                        setEiIssuedAt(toDateInputValue(inv.issuedAt));
                                        setEiDueDate(toDateInputValue(inv.dueDate));
                                        setEiPeriod(inv.periodCovered || '');
                                        setEiPayTerms(inv.paymentTerms);
                                        setEiTermsCond(inv.termsAndConditions);
                                        setEiLines(inv.lines.map((l) => ({ ...l })));
                                        setEiDiscount(inv.discountTotal);
                                        setEiExtra(inv.extraCharges);
                                        setEiPaid(inv.paidAmount);
                                        setEiPayAcc(defaultCorpMoneyCode);
                                      }}
                                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-400/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 active:scale-[0.98]"
                                      title="Customize corporate invoice (Owner)"
                                    >
                                      <SlidersHorizontal className="w-3.5 h-3.5" />
                                      Customize
                                    </button>
                                  )}
                                  {onRequestDelete && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (isOwner && onOwnerDeleteInvoice) {
                                          onRequestDelete({
                                            itemType: 'Corporate Invoice (Owner Override)',
                                            itemNameOrId: `${inv.id} (${inv.customerName})`,
                                            bodyText: `Permanently delete corporate invoice ${inv.id} (${formatMoney(
                                              inv.grandTotal,
                                              sym
                                            )}), unbill linked movements, and reverse its Sales journal & client due balance?`,
                                            accountingProtected: false,
                                            onConfirmDelete: () => onOwnerDeleteInvoice(inv.id),
                                          });
                                          return;
                                        }
                                        onRequestDelete({
                                          itemType: 'Posted Invoice',
                                          itemNameOrId: `${inv.id} (${inv.customerName})`,
                                          bodyText: `Invoice ${inv.id} (${formatMoney(inv.grandTotal, sym)}) is already posted to the accounting ledger and linked corporate movements.`,
                                          linkedInfo:
                                            'Under double-entry accounting rules, issued invoices cannot be plain-deleted. Reverse the sales journal entry in Accounting instead.',
                                          accountingProtected: true,
                                          alternativeLabel: onGoToAccounting
                                            ? 'Reverse in Accounting'
                                            : undefined,
                                          onAlternative: onGoToAccounting,
                                        });
                                      }}
                                      className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                                      title={
                                        isOwner
                                          ? 'Delete invoice (Owner Override)'
                                          : 'Posted invoice protection'
                                      }
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>

                              <SqueezeExpandDrawer open={isExpanded}>
                                <div className="pb-3.5 pl-6 pr-2 space-y-2.5 text-[11px] text-slate-600 dark:text-slate-300">
                                  <div className="rounded-xl liquid-glass-subtle p-3 space-y-1.5">
                                    <div className="flex items-center justify-between font-semibold text-slate-700 dark:text-slate-200 pb-1 border-b border-slate-200/60 dark:border-white/12">
                                      <span>Billed Line Breakdown</span>
                                      <span className="font-mono">
                                        Mode: {inv.paymentMode || inv.paymentTerms}
                                      </span>
                                    </div>
                                    {inv.lines.map((line, lIdx) => (
                                      <div
                                        key={`${inv.id}-${lIdx}`}
                                        className="flex items-center justify-between gap-2"
                                      >
                                        <span className="truncate">
                                          {line.quantity}x {line.productName} · {line.serviceName} @{' '}
                                          {formatMoney(line.unitPrice, sym)}
                                          {(line.discount || 0) > 0 && (
                                            <span className="ml-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                              (Disc -{formatMoney(line.discount || 0, sym)})
                                            </span>
                                          )}
                                        </span>
                                        <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 shrink-0">
                                          {formatMoney(line.total, sym)}
                                        </span>
                                      </div>
                                    ))}
                                    <div className="pt-1.5 border-t border-slate-200/60 dark:border-white/12 flex flex-wrap items-center justify-between gap-2 font-mono tabular-nums">
                                      <span>
                                        Subtotal: {formatMoney(inv.subtotal, sym)}
                                        {totalDiscount > 0
                                          ? ` · Discount: -${formatMoney(totalDiscount, sym)}`
                                          : ''}
                                        {inv.extraCharges > 0
                                          ? ` · Extra: +${formatMoney(inv.extraCharges, sym)}`
                                          : ''}
                                      </span>
                                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                        Paid: {formatMoney(inv.paidAmount, sym)}
                                      </span>
                                    </div>
                                  </div>
                                  {linkedRewashes.length > 0 && (
                                    <div className="rounded-xl bg-amber-50/80 dark:bg-amber-500/15 border border-amber-200/80 dark:border-amber-400/30 px-3 py-2 text-amber-900 dark:text-amber-200">
                                      Linked Rewash History:{' '}
                                      {linkedRewashes
                                        .map((rw) => `${rw.quantity}x ${rw.itemName} (${rw.status})`)
                                        .join(', ')}
                                    </div>
                                  )}
                                </div>
                              </SqueezeExpandDrawer>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </ExpandableHistoryCard>
                </div>
              )}

              {subTab === 'rewash' && (
                <div className="space-y-4">
                  {/* Isolation Notice + KPI Summary */}
                  <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2.5">
                      <div>
                        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                          Rewash Inventory Tracker · {activeCorp.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          Non-billable corporate rewash log strictly isolated to {activeCorp.name} — excluded from invoice totals &amp; revenue journals.
                        </p>
                      </div>
                      <span className="text-[11px] font-medium px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-400/30 text-amber-800 dark:text-amber-300 whitespace-nowrap">
                        Non-Billable Tracker
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 tabular-nums">
                      <div className="p-2.5 rounded-xl liquid-glass-subtle">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Total Rewash Pcs
                        </p>
                        <p className="text-base sm:text-lg font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                          {rewashSummary.totalPieces}
                        </p>
                      </div>
                      <div className="p-2.5 rounded-xl liquid-glass-subtle">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">This Month</p>
                        <p className="text-base sm:text-lg font-mono font-semibold text-[#0071E3] dark:text-[#38BDF8] mt-0.5">
                          {rewashSummary.thisMonthPieces}
                        </p>
                      </div>
                      <div className="p-2.5 rounded-xl liquid-glass-subtle">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Pending</p>
                        <p className="text-base sm:text-lg font-mono font-semibold text-amber-700 dark:text-amber-400 mt-0.5">
                          {rewashSummary.pendingPieces}
                        </p>
                      </div>
                      <div className="p-2.5 rounded-xl liquid-glass-subtle">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">In Rewash</p>
                        <p className="text-base sm:text-lg font-mono font-semibold text-violet-700 dark:text-violet-400 mt-0.5">
                          {rewashSummary.inRewashPieces}
                        </p>
                      </div>
                      <div className="p-2.5 rounded-xl liquid-glass-subtle col-span-2 sm:col-span-1">
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">Completed</p>
                        <p className="text-base sm:text-lg font-mono font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5">
                          {rewashSummary.completedPieces}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* Log New Rewash Entry */}
                  {onAddCorporateRewash && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const selectedProd = activeCorp.products.find(
                          (p) => p.id === rwSelectedProdId
                        );
                        const resolvedItemName =
                          rwSelectedProdId === '__custom__' || !selectedProd
                            ? rwCustomItemName.trim()
                            : selectedProd.name;
                        if (!resolvedItemName || !rwReason.trim() || rwQty <= 0) return;
                        onAddCorporateRewash({
                          corporateId: activeCorp.id,
                          itemName: resolvedItemName,
                          category: rwCategory.trim() || selectedProd?.type || undefined,
                          serviceName: rwServiceName.trim() || undefined,
                          quantity: rwQty,
                          originalOrderRef: rwOrderRef.trim() || undefined,
                          originalInvoiceRef: rwInvoiceRef.trim() || undefined,
                          reason: rwReason.trim(),
                          loggedDate: rwDate,
                          status: rwStatus,
                        });
                        setRwCustomItemName('');
                        setRwQty(1);
                        setRwOrderRef('');
                        setRwInvoiceRef('');
                        setRwReason('');
                      }}
                      className="liquid-glass rounded-2xl p-6 space-y-4 text-xs"
                    >
                      <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Log Corporate Rewash Item
                      </h4>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Item (Private Catalogue or Custom)
                          </label>
                          <LiquidGlassSelect
                            value={rwSelectedProdId}
                            onChange={(e) => {
                              const val = e.target.value;
                              setRwSelectedProdId(val);
                              const prod = activeCorp.products.find((p) => p.id === val);
                              if (prod) setRwCategory(prod.type || '');
                            }}
                            className="w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100"
                          >
                            {activeCorp.products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.type})
                              </option>
                            ))}
                            <option value="__custom__">+ Custom Item Name</option>
                          </LiquidGlassSelect>
                        </div>

                        {rwSelectedProdId === '__custom__' ? (
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                              Custom Item Name
                            </label>
                            <input
                              required
                              value={rwCustomItemName}
                              onChange={(e) => setRwCustomItemName(e.target.value)}
                              placeholder="e.g., King Duvet Cover"
                              className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                            />
                          </div>
                        ) : (
                          <div>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                              Category
                            </label>
                            <input
                              value={rwCategory}
                              onChange={(e) => setRwCategory(e.target.value)}
                              placeholder="e.g., Commercial Linen"
                              className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                            />
                          </div>
                        )}

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Service (Optional)
                          </label>
                          <input
                            list={`corp-srv-list-${activeCorp.id}`}
                            value={rwServiceName}
                            onChange={(e) => setRwServiceName(e.target.value)}
                            placeholder="Wash & Press..."
                            className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                          />
                          <datalist id={`corp-srv-list-${activeCorp.id}`}>
                            {activeCorp.services.map((s) => (
                              <option key={s.id} value={s.name} />
                            ))}
                          </datalist>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Quantity (Pcs)
                          </label>
                          <input
                            type="number"
                            required
                            min={1}
                            value={rwQty}
                            onChange={(e) => setRwQty(Math.max(1, Number(e.target.value)))}
                            className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Original Batch / Order Ref
                          </label>
                          <input
                            list={`corp-ord-refs-${activeCorp.id}`}
                            value={rwOrderRef}
                            onChange={(e) => setRwOrderRef(e.target.value)}
                            placeholder="Optional e.g. CORD-001"
                            className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                          />
                          <datalist id={`corp-ord-refs-${activeCorp.id}`}>
                            {Array.from(
                              new Set(
                                corpMovements
                                  .map((m) => m.orderId)
                                  .filter((v): v is string => Boolean(v))
                              )
                            ).map((id) => (
                              <option key={id} value={id} />
                            ))}
                          </datalist>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Original Invoice Ref
                          </label>
                          <input
                            list={`corp-inv-refs-${activeCorp.id}`}
                            value={rwInvoiceRef}
                            onChange={(e) => setRwInvoiceRef(e.target.value)}
                            placeholder="Optional e.g. CINV-001"
                            className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                          />
                          <datalist id={`corp-inv-refs-${activeCorp.id}`}>
                            {corpInvoices.map((inv) => (
                              <option key={inv.id} value={inv.id} />
                            ))}
                          </datalist>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Date Logged
                          </label>
                          <input
                            type="date"
                            value={rwDate}
                            onChange={(e) => setRwDate(e.target.value)}
                            className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Initial Status
                          </label>
                          <LiquidGlassSelect
                            value={rwStatus}
                            onChange={(e) => setRwStatus(e.target.value as RewashStatus)}
                            className="w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100"
                          >
                            <option value="Pending">Pending</option>
                            <option value="In Rewash">In Rewash</option>
                            <option value="Completed">Completed</option>
                          </LiquidGlassSelect>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-3">
                        <input
                          required
                          value={rwReason}
                          onChange={(e) => setRwReason(e.target.value)}
                          placeholder="Reason / quality note (e.g. stubborn oil stain on edge, press crease)..."
                          className="flex-1 px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                        />
                        <button
                          type="submit"
                          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold rounded-xl btn-primary whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Log Rewash Entry
                        </button>
                      </div>
                    </form>
                  )}

                  {/* Bounded Scroll Rewash Records Window */}
                  <ExpandableHistoryCard
                    title="Corporate Rewash Records"
                    icon={<RotateCcw className="w-4 h-4" />}
                    countBadge={
                      <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-500/10 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                        {filteredCorpRewash.length}
                      </span>
                    }
                    maxHeightClass="max-h-[380px]"
                    bodyClassName="p-3 sm:p-4 text-xs"
                    modalTitle={`Rewash Records · ${activeCorp.name}`}
                    toolbar={
                      <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            value={rwSearch}
                            onChange={(e) => setRwSearch(e.target.value)}
                            placeholder="Filter by item, reason, order or invoice ref..."
                            className="w-full min-h-[34px] pl-8 pr-3 py-1 rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <LiquidGlassSelect
                            value={rwStatusFilter}
                            onChange={(e) =>
                              setRwStatusFilter(e.target.value as 'ALL' | RewashStatus)
                            }
                            className="min-h-[34px] px-2.5 py-1 rounded-xl text-slate-900 dark:text-slate-100"
                          >
                            <option value="ALL">All Statuses</option>
                            <option value="Pending">Pending</option>
                            <option value="In Rewash">In Rewash</option>
                            <option value="Completed">Completed</option>
                          </LiquidGlassSelect>
                          <input
                            type="date"
                            value={rwDateFrom}
                            onChange={(e) => setRwDateFrom(e.target.value)}
                            title="From date"
                            className="min-h-[34px] px-2.5 py-1 font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                          />
                          <input
                            type="date"
                            value={rwDateTo}
                            onChange={(e) => setRwDateTo(e.target.value)}
                            title="To date"
                            className="min-h-[34px] px-2.5 py-1 font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              const now = new Date();
                              const ym = now.toISOString().slice(0, 7);
                              setRwDateFrom(`${ym}-01`);
                              setRwDateTo(toDateInputValue());
                            }}
                            className="px-2.5 py-1 rounded-xl btn-secondary hover:border-[#0071E3] dark:hover:border-[#38BDF8] hover:text-[#0071E3] dark:hover:text-[#38BDF8] whitespace-nowrap"
                          >
                            This Month
                          </button>
                          {(rwSearch || rwStatusFilter !== 'ALL' || rwDateFrom || rwDateTo) && (
                            <button
                              type="button"
                              onClick={() => {
                                setRwSearch('');
                                setRwStatusFilter('ALL');
                                setRwDateFrom('');
                                setRwDateTo('');
                              }}
                              className="px-2 py-1 rounded-xl text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 whitespace-nowrap"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>
                    }
                    footer={
                      <WindowPaginationFooter
                        shownCount={Math.min(rwLimit, filteredCorpRewash.length)}
                        totalCount={filteredCorpRewash.length}
                        onShowMore={() => setRwLimit((n) => n + 25)}
                        onShowAll={() => setRwLimit(filteredCorpRewash.length)}
                        itemLabel="rewash entries"
                      />
                    }
                    renderExpanded={() => (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse erp-table">
                          <thead>
                            <tr className="border-b border-slate-200/70 dark:border-white/12">
                              <th className="py-2.5 px-3">Date</th>
                              <th className="py-2.5 px-3">Item &amp; Details</th>
                              <th className="py-2.5 px-3">Origin Refs</th>
                              <th className="py-2.5 px-3 text-right">Qty</th>
                              <th className="py-2.5 px-3">Reason</th>
                              <th className="py-2.5 px-3">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                            {filteredCorpRewash.map((rec) => (
                              <tr key={rec.id}>
                                <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                  {new Date(rec.loggedDate).toLocaleDateString()}
                                </td>
                                <td className="py-2.5 px-3 font-semibold">{rec.itemName}</td>
                                <td className="py-2.5 px-3 font-mono text-[11px]">
                                  {[rec.originalOrderRef, rec.originalInvoiceRef].filter(Boolean).join(' · ') || '—'}
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                                  {rec.quantity}
                                </td>
                                <td className="py-2.5 px-3">{rec.reason}</td>
                                <td className="py-2.5 px-3 font-semibold">{rec.status}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  >
                    {filteredCorpRewash.length === 0 ? (
                      <p className="text-center text-slate-500 dark:text-slate-400 py-8">
                        {corpRewashRecords.length === 0
                          ? `No rewash items logged for ${activeCorp.name} yet.`
                          : 'No rewash entries match the current filters.'}
                      </p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse erp-table">
                          <thead>
                            <tr className="border-b border-slate-200/70 dark:border-white/12">
                              <th className="py-2 px-2">Date</th>
                              <th className="py-2 px-2">Item &amp; Details</th>
                              <th className="py-2 px-2">Origin Refs</th>
                              <th className="py-2 px-2 text-right">Qty</th>
                              <th className="py-2 px-2">Reason</th>
                              <th className="py-2 px-2">Status</th>
                              <th className="py-2 px-2 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                            {filteredCorpRewash.slice(0, rwLimit).map((rec) => {
                              const isRwExpanded = expandedRewashId === rec.id;
                              return (
                                <Fragment key={rec.id}>
                                  <tr
                                    onClick={() =>
                                      setExpandedRewashId((prev) =>
                                        prev === rec.id ? null : rec.id
                                      )
                                    }
                                    className={`cursor-pointer transition-colors border-l-2 ${
                                      isRwExpanded
                                        ? 'border-l-[#0071E3] dark:border-l-[#38BDF8] bg-blue-50/35 dark:bg-sky-500/10'
                                        : 'border-l-transparent hover:bg-white/30 dark:hover:bg-white/[0.06]'
                                    }`}
                                  >
                                    <td className="py-2.5 px-2 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                                      <p className="inline-flex items-center gap-1">
                                        <ChevronDown
                                          className={`w-3.5 h-3.5 text-slate-400 dark:text-slate-400 transition-transform duration-200 ${
                                            isRwExpanded ? 'rotate-180 text-[#0071E3] dark:text-[#38BDF8]' : ''
                                          }`}
                                        />
                                        {new Date(rec.loggedDate).toLocaleDateString()}
                                      </p>
                                      <p className="text-[10px] text-slate-400 dark:text-slate-400 pl-4">
                                        {rec.id}
                                      </p>
                                    </td>
                                    <td className="py-2.5 px-2">
                                      <p className="font-semibold text-slate-900 dark:text-slate-100">
                                        {rec.itemName}
                                      </p>
                                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                        {[rec.category, rec.serviceName]
                                          .filter(Boolean)
                                          .join(' · ') || 'Rewash Item'}
                                      </p>
                                    </td>
                                    <td className="py-2.5 px-2 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                                      {rec.originalOrderRef && <p>Ord: {rec.originalOrderRef}</p>}
                                      {rec.originalInvoiceRef && (
                                        <p>Inv: {rec.originalInvoiceRef}</p>
                                      )}
                                      {!rec.originalOrderRef && !rec.originalInvoiceRef && (
                                        <span className="text-slate-400 dark:text-slate-400">—</span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                                      {rec.quantity}
                                    </td>
                                    <td className="py-2.5 px-2">
                                      <p className="text-slate-700 dark:text-slate-200">{rec.reason}</p>
                                      <p className="text-[10px] text-slate-400 dark:text-slate-400">
                                        By {rec.loggedBy}
                                      </p>
                                    </td>
                                    <td
                                      className="py-2.5 px-2"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {onUpdateCorporateRewash ? (
                                        <LiquidGlassSelect
                                          value={rec.status}
                                          onChange={(e) =>
                                            onUpdateCorporateRewash(rec.id, {
                                              status: e.target.value as RewashStatus,
                                            })
                                          }
                                          className={`px-2 py-1 text-[11px] font-semibold rounded-lg ${
                                            rec.status === 'Completed'
                                              ? 'text-emerald-700 dark:text-emerald-400'
                                              : rec.status === 'In Rewash'
                                                ? 'text-violet-700 dark:text-violet-400'
                                                : 'text-amber-700 dark:text-amber-400'
                                          }`}
                                        >
                                          <option value="Pending">Pending</option>
                                          <option value="In Rewash">In Rewash</option>
                                          <option value="Completed">Completed</option>
                                        </LiquidGlassSelect>
                                      ) : (
                                        <span className="font-semibold text-slate-700 dark:text-slate-200">
                                          {rec.status}
                                        </span>
                                      )}
                                    </td>
                                    <td
                                      className="py-2.5 px-2 text-right whitespace-nowrap"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <div className="inline-flex items-center gap-1">
                                        {onUpdateCorporateRewash && (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditRewashTarget(rec);
                                              setErItemName(rec.itemName);
                                              setErCategory(rec.category || '');
                                              setErServiceName(rec.serviceName || '');
                                              setErQty(rec.quantity);
                                              setErOrderRef(rec.originalOrderRef || '');
                                              setErInvoiceRef(rec.originalInvoiceRef || '');
                                              setErDate(toDateInputValue(rec.loggedDate));
                                              setErStatus(rec.status);
                                              setErReason(rec.reason);
                                            }}
                                            className="p-1 text-slate-500 dark:text-slate-400 hover:text-[#0071E3] dark:hover:text-[#38BDF8] rounded"
                                            title="Edit rewash record"
                                          >
                                            <Pencil className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                        {onDeleteCorporateRewash && onRequestDelete && (
                                          <button
                                            type="button"
                                            onClick={() =>
                                              onRequestDelete({
                                                itemType: 'Corporate Rewash Entry',
                                                itemNameOrId: `${rec.id} · ${rec.quantity}x ${rec.itemName}`,
                                                bodyText: `Delete non-billable rewash record "${rec.quantity}x ${rec.itemName}" from ${activeCorp.name}?`,
                                                onConfirmDelete: () =>
                                                  onDeleteCorporateRewash(rec.id),
                                              })
                                            }
                                            className="p-1 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded"
                                            title="Delete rewash entry"
                                          >
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  </tr>
                                  <tr className="border-0">
                                    <td colSpan={7} className="p-0 border-0">
                                      <SqueezeExpandDrawer open={isRwExpanded}>
                                        <div className="px-4 py-2.5 bg-blue-50/30 dark:bg-sky-500/10 border-b border-slate-200/70 dark:border-white/12 text-[11px] text-slate-600 dark:text-slate-300 flex flex-wrap items-center justify-between gap-2">
                                          <span>
                                            Rewash Audit: <b>{rec.quantity}</b> pcs of{' '}
                                            <b>{rec.itemName}</b> ({rec.serviceName || 'Laundry'}) ·
                                            Logged by <b>{rec.loggedBy}</b>
                                          </span>
                                          <span className="font-mono text-slate-500 dark:text-slate-400">
                                            Status: {rec.status}
                                            {rec.originalInvoiceRef
                                              ? ` · Orig Inv: ${rec.originalInvoiceRef}`
                                              : ''}
                                            {rec.originalOrderRef
                                              ? ` · Orig Ord: ${rec.originalOrderRef}`
                                              : ''}
                                          </span>
                                        </div>
                                      </SqueezeExpandDrawer>
                                    </td>
                                  </tr>
                                </Fragment>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </ExpandableHistoryCard>
                </div>
              )}
            </>
          ) : (
            <div className="liquid-glass rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Select a corporate account to manage private pricing, movements, and billing.
            </div>
          )}
        </div>
      </div>

      {/* Generate Corporate Invoice Modal with Custom Invoice ID */}
      {invoiceDialogOpen && activeCorp && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs"
          onClick={() => setInvoiceDialogOpen(false)}
        >
          <div
            className="w-full max-w-md liquid-glass-elevated rounded-2xl p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-200/70 dark:border-white/12">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Generate Corporate Invoice
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {activeCorp.name} · {activeCorp.billingBasis}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInvoiceDialogOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Corporate Invoice ID (Auto-filled, editable)
                </label>
                <input
                  required
                  maxLength={30}
                  value={customCorpInvId}
                  onChange={(e) => {
                    setCustomCorpInvId(e.target.value);
                    setCorpInvErr('');
                  }}
                  placeholder="CINV-0001"
                  className={`w-full px-3 py-2 font-mono rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border focus:outline-none ${
                    !corpInvCheck.valid || corpInvErr
                      ? 'border-red-400 dark:border-red-400/70'
                      : 'border-slate-200 dark:border-white/15 focus:border-[#0071E3] dark:focus:border-[#38BDF8]'
                  }`}
                />
                {(!corpInvCheck.valid || corpInvErr) && (
                  <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">
                    {corpInvErr || corpInvCheck.error}
                  </p>
                )}
                {corpInvCheck.valid && corpInvCheck.matchedHigherNumber && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-[#0071E3] dark:text-[#38BDF8] mt-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={continueCorpInvNum}
                      onChange={(e) => setContinueCorpInvNum(e.target.checked)}
                    />
                    Continue numbering from {corpInvCheck.matchedHigherNumber + 1}
                  </label>
                )}
              </div>

              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Period Covered
                </label>
                <input
                  value={periodLabel}
                  onChange={(e) => setPeriodLabel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Invoice Date
                  </label>
                  <input
                    type="date"
                    value={invIssueDate}
                    onChange={(e) => setInvIssueDate(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={invDueDate}
                    onChange={(e) => setInvDueDate(e.target.value)}
                    className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl liquid-glass-subtle space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="font-medium text-slate-700 dark:text-slate-300">
                    Custom Discount (After Private Rate)
                  </label>
                  <div className="inline-flex p-0.5 rounded-lg liquid-glass-subtle">
                    <button
                      type="button"
                      onClick={() => setCustomDiscountType('percent')}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded-md ${
                        customDiscountType === 'percent'
                          ? 'liquid-glass text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      %
                    </button>
                    <button
                      type="button"
                      onClick={() => setCustomDiscountType('amount')}
                      className={`px-2 py-0.5 text-[11px] font-semibold rounded-md ${
                        customDiscountType === 'amount'
                          ? 'liquid-glass text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {sym}
                    </button>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={0}
                    max={customDiscountType === 'percent' ? 100 : unbilledTotal}
                    step="0.01"
                    value={customDiscountValue}
                    onChange={(e) => setCustomDiscountValue(e.target.value)}
                    placeholder="0"
                    className="w-full px-3 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                  />
                  <span className="text-slate-500 dark:text-slate-400 font-mono shrink-0">
                    {customDiscountType === 'percent' ? '%' : sym}
                  </span>
                </div>
              </div>

              <div className="p-3 rounded-xl liquid-glass-subtle space-y-1.5 tabular-nums">
                <div className="flex items-center justify-between text-violet-700 dark:text-violet-400 font-medium">
                  <span>{unbilledItems.length} unbilled line(s) (Private Rate Subtotal)</span>
                  <span className="font-mono">{formatMoney(unbilledTotal, sym)}</span>
                </div>
                {corpBillDiscountAmount > 0 && (
                  <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400 font-medium">
                    <span>
                      Custom Discount (
                      {customDiscountType === 'percent'
                        ? `${Math.min(100, parsedCustomDiscVal)}%`
                        : 'Flat'}
                      )
                    </span>
                    <span className="font-mono">-{formatMoney(corpBillDiscountAmount, sym)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between pt-1.5 border-t border-slate-200/70 dark:border-white/12 font-semibold text-[#0071E3] dark:text-[#38BDF8]">
                  <span>Final Invoice Total</span>
                  <span className="font-mono">
                    {formatMoney(corpBillNetTotal, sym)}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInvoiceDialogOpen(false)}
                className="px-3.5 py-2 text-xs font-medium rounded-xl btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!corpInvCheck.valid) {
                    setCorpInvErr(corpInvCheck.error || 'Invalid Invoice ID');
                    return;
                  }
                  onGenerateCorporateInvoice(activeCorp.id, periodLabel, {
                    customInvoiceId: corpInvCheck.cleanId,
                    advanceCounterTo:
                      continueCorpInvNum && corpInvCheck.matchedHigherNumber
                        ? corpInvCheck.matchedHigherNumber + 1
                        : undefined,
                    issuedAt: invIssueDate,
                    dueDate: invDueDate,
                    customDiscountType,
                    customDiscountValue: parsedCustomDiscVal,
                    lineDiscounts,
                    approvedZeroPriceLines: approvedCorpZeroLines,
                  });
                  setApprovedCorpZeroLines(undefined);
                  setCustomDiscountType('percent');
                  setCustomDiscountValue(String(activeCorp.discountPct ?? 0));
                  setLineDiscounts({});
                  setInvoiceDialogOpen(false);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl btn-primary"
              >
                <Receipt className="w-3.5 h-3.5" />
                Issue Invoice
              </button>
            </div>
          </div>
        </div>
      )}

      <ZeroPriceWarningModal
        open={zeroWarningOpen}
        lines={zeroWarningLines}
        currencySymbol={sym}
        onGoBackAndFix={() => {
          setHighlightedMovementIds(new Set(zeroWarningLines.map((l) => l.rowKey)));
          setZeroWarningOpen(false);
        }}
        onContinue={() => {
          setApprovedCorpZeroLines(
            zeroWarningLines.map((l) => ({
              productName: l.productName,
              serviceName: l.serviceName,
              quantity: l.quantity,
            }))
          );
          setHighlightedMovementIds(new Set());
          setZeroWarningOpen(false);
          setInvoiceDialogOpen(true);
        }}
      />

      {/* Owner Customize Corporate Account & Balance Modal */}
      {isOwner && custCorpOpen && activeCorp && onOwnerUpdateCorporateProfile && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center p-4 sm:p-6 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs overflow-y-auto"
          onClick={() => setCustCorpOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              onOwnerUpdateCorporateProfile(activeCorp.id, {
                name: ecName,
                contactPerson: ecContact,
                phone: ecPhone,
                address: ecAddress,
                billingBasis: ecBasis,
                billingCycle: ecCycle,
                cutoffDayOrTime: ecCutoff,
                discountPct: ecDiscount,
                notes: ecNotes,
                outstandingBalance: ecOutstanding,
                adjustmentDate: ecAdjDate,
                adjustmentOffsetCode: ecAdjOffset,
                reason: ecAdjReason,
              });
              setCustCorpOpen(false);
            }}
            className="w-full max-w-2xl liquid-glass-elevated rounded-2xl shadow-2xl p-6 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Customize Corporate Account · {activeCorp.id}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Edit profile, discount, billing rules, or adjust Balance Due anytime (Owner)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustCorpOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white/30 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Organization Name
                </label>
                <input
                  required
                  value={ecName}
                  onChange={(e) => setEcName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Contact Person
                </label>
                <input
                  value={ecContact}
                  onChange={(e) => setEcContact(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Phone
                </label>
                <input
                  value={ecPhone}
                  onChange={(e) => setEcPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Discount (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={ecDiscount}
                  onChange={(e) => setEcDiscount(Number(e.target.value))}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Billing Basis
                </label>
                <LiquidGlassSelect
                  value={ecBasis}
                  onChange={(e) => setEcBasis(e.target.value as BillingBasis)}
                  className="w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100 min-h-[38px]"
                >
                  <option value="Delivered-wise">Delivered-wise</option>
                  <option value="Received-wise">Received-wise</option>
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Billing Cycle
                </label>
                <LiquidGlassSelect
                  value={ecCycle}
                  onChange={(e) => setEcCycle(e.target.value as BillingCycle)}
                  className="w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100 min-h-[38px]"
                >
                  <option value="Daily">Daily</option>
                  <option value="Weekly">Weekly</option>
                  <option value="Monthly">Monthly</option>
                  <option value="Fixed-date">Fixed-date</option>
                  <option value="Custom">Custom</option>
                </LiquidGlassSelect>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Address &amp; Cutoff
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={ecAddress}
                    onChange={(e) => setEcAddress(e.target.value)}
                    placeholder="Address..."
                    className="px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 min-h-[38px]"
                  />
                  <input
                    value={ecCutoff}
                    onChange={(e) => setEcCutoff(e.target.value)}
                    placeholder="Cutoff schedule..."
                    className="px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 min-h-[38px]"
                  />
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/90 md:bg-amber-500/10 md:dark:bg-amber-500/15 border border-amber-400/35 dark:border-amber-400/30 md:backdrop-blur-md space-y-3 text-xs">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                Adjust Outstanding Balance (Posts balanced ledger adjustment)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Balance Due ({sym})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={ecOutstanding}
                    onChange={(e) => setEcOutstanding(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 min-h-[36px]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Adjustment Date
                  </label>
                  <input
                    type="date"
                    value={ecAdjDate}
                    onChange={(e) => setEcAdjDate(e.target.value)}
                    className="w-full px-3 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 min-h-[36px]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Offset Account
                  </label>
                  <LiquidGlassSelect
                    value={ecAdjOffset}
                    onChange={(e) => setEcAdjOffset(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg text-slate-900 dark:text-slate-100 min-h-[36px]"
                  >
                    {state.accounts
                      .filter((a) => a.code !== '1110')
                      .map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                  </LiquidGlassSelect>
                </div>
              </div>
              <input
                value={ecAdjReason}
                onChange={(e) => setEcAdjReason(e.target.value)}
                placeholder="Reason for adjustment..."
                className="w-full px-3 py-1.5 rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 min-h-[36px]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-white/12">
              <button
                type="button"
                onClick={() => setCustCorpOpen(false)}
                className="px-4 py-2 text-xs font-medium rounded-xl btn-secondary min-h-[44px] sm:min-h-[38px] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 text-xs font-semibold rounded-xl btn-primary min-h-[44px] sm:min-h-[38px] active:scale-[0.97]"
              >
                Save Corporate Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Owner Customize Corporate Movement Modal */}
      {isOwner && editMovTarget && activeCorp && onOwnerCustomizeCorporateMovement && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs overflow-y-auto"
          onClick={() => setEditMovTarget(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              onOwnerCustomizeCorporateMovement(editMovTarget.id, {
                date: dateInputToIso(emDate, editMovTarget.date),
                orderId: emOrderId,
                event: emEvent,
                productId: emProdId,
                serviceId: emSrvId,
                qty: emQty,
                unitPriceSnapshot: emUnitPrice,
                reason: emReason,
              });
              setEditMovTarget(null);
            }}
            className="w-full max-w-lg liquid-glass-elevated rounded-2xl shadow-2xl p-6 space-y-4 text-xs my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Customize Movement · {editMovTarget.orderId || editMovTarget.id}
              </h3>
              <button
                type="button"
                onClick={() => setEditMovTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white/30 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Movement Date
                </label>
                <input
                  type="date"
                  required
                  value={emDate}
                  onChange={(e) => setEmDate(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Batch / Order ID
                </label>
                <input
                  value={emOrderId}
                  onChange={(e) => setEmOrderId(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Event
                </label>
                <LiquidGlassSelect
                  value={emEvent}
                  onChange={(e) => setEmEvent(e.target.value as CorporateMovementType)}
                  className="w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100 min-h-[38px]"
                >
                  <option value="Received">Received (+)</option>
                  <option value="Delivered">Delivered (-)</option>
                  <option value="Returned">Returned (-)</option>
                  <option value="Rewash">Rewash</option>
                  <option value="Damaged">Damaged (-)</option>
                  <option value="Missing">Missing (-)</option>
                  <option value="Adjustment">Adjustment (+)</option>
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Quantity
                </label>
                <input
                  type="number"
                  min={0}
                  value={emQty}
                  onChange={(e) => setEmQty(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Private Product
                </label>
                <LiquidGlassSelect
                  value={emProdId}
                  onChange={(e) => setEmProdId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100 min-h-[38px]"
                >
                  {activeCorp.products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Private Service
                </label>
                <LiquidGlassSelect
                  value={emSrvId}
                  onChange={(e) => setEmSrvId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100 min-h-[38px]"
                >
                  {activeCorp.services.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Rate ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  step="0.5"
                  value={emUnitPrice}
                  onChange={(e) => setEmUnitPrice(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Reason / Note
                </label>
                <input
                  value={emReason}
                  onChange={(e) => setEmReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-white/12">
              <button
                type="button"
                onClick={() => setEditMovTarget(null)}
                className="px-4 py-2 font-medium rounded-xl btn-secondary min-h-[44px] sm:min-h-[38px] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 font-semibold rounded-xl btn-primary min-h-[44px] sm:min-h-[38px] active:scale-[0.97]"
              >
                Save Movement
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Owner Customize Corporate Invoice Modal */}
      {isOwner && editInvTarget && activeCorp && onOwnerCustomizeInvoice && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center p-4 sm:p-6 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs overflow-y-auto"
          onClick={() => setEditInvTarget(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              onOwnerCustomizeInvoice(editInvTarget.id, {
                issuedAt: dateInputToIso(eiIssuedAt, editInvTarget.issuedAt),
                dueDate: dateInputToIso(eiDueDate, editInvTarget.dueDate),
                customerName: editInvTarget.customerName,
                customerPhone: editInvTarget.customerPhone,
                customerAddress: editInvTarget.customerAddress,
                periodCovered: eiPeriod || undefined,
                paymentTerms: eiPayTerms,
                termsAndConditions: eiTermsCond,
                lines: eiLines,
                discountTotal: eiDiscount,
                extraCharges: eiExtra,
                paidAmount: eiPaid,
                paymentAccountCode: eiPayAcc,
              });
              setEditInvTarget(null);
            }}
            className="w-full max-w-3xl liquid-glass-elevated rounded-2xl shadow-2xl p-6 space-y-4 my-auto text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Customize Corporate Invoice · {editInvTarget.id}
                </h3>
                <p className="text-slate-500 dark:text-slate-400">
                  Edit billing date, due date, lines, discounts, charges, and collected amount
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditInvTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white/30 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Invoice Billing Date
                </label>
                <input
                  type="date"
                  required
                  value={eiIssuedAt}
                  onChange={(e) => setEiIssuedAt(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Due Date
                </label>
                <input
                  type="date"
                  required
                  value={eiDueDate}
                  onChange={(e) => setEiDueDate(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Period Covered
                </label>
                <input
                  value={eiPeriod}
                  onChange={(e) => setEiPeriod(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700 dark:text-slate-200">
                  Billed Lines
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setEiLines((prev) => [
                      ...prev,
                      {
                        productName: activeCorp.products[0]?.name || 'Linen',
                        serviceName: activeCorp.services[0]?.name || 'Laundry',
                        quantity: 1,
                        unitPrice: 0,
                        discount: 0,
                        total: 0,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Line
                </button>
              </div>
              {eiLines.map((line, i) => {
                const lineCalc = computeLineNetAmount(line.quantity, line.unitPrice, line.discount);
                return (
                <div
                  key={i}
                  className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-end p-2.5 rounded-xl liquid-glass-subtle"
                >
                  <div className="col-span-2 sm:col-span-3">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                      Item
                    </label>
                    <input
                      value={line.productName}
                      onChange={(e) =>
                        setEiLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i ? { ...row, productName: e.target.value } : row
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 rounded-lg border text-slate-900 dark:text-slate-100 min-h-[34px]"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                      Service
                    </label>
                    <input
                      value={line.serviceName}
                      onChange={(e) =>
                        setEiLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i ? { ...row, serviceName: e.target.value } : row
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 rounded-lg border text-slate-900 dark:text-slate-100 min-h-[34px]"
                    />
                  </div>
                  <div className="col-span-1 sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                      Qty
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={line.quantity}
                      onChange={(e) => {
                        const qty = Math.max(0, Number(e.target.value));
                        setEiLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(qty, row.unitPrice, row.discount);
                            return { ...row, quantity: qty, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 min-h-[34px]"
                    />
                  </div>
                  <div className="col-span-1 sm:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">
                      Price
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={line.unitPrice}
                      onChange={(e) => {
                        const price = Math.max(0, Number(e.target.value));
                        setEiLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(row.quantity, price, row.discount);
                            return { ...row, unitPrice: price, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 min-h-[34px]"
                    />
                  </div>
                  <div className="col-span-1 sm:col-span-2">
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
                        const raw = Math.max(0, Number(e.target.value));
                        setEiLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(row.quantity, row.unitPrice, raw);
                            return { ...row, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 min-h-[34px]"
                    />
                  </div>
                  <div className="col-span-1 sm:col-span-1 flex items-center justify-end gap-1 pb-1">
                    <span className="text-[10px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                      {formatMoney(lineCalc.net, sym)}
                    </span>
                    {eiLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setEiLines((prev) => prev.filter((_, idx) => idx !== i))}
                        className="p-1 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200/70 dark:border-white/12">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Discount ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={eiDiscount}
                  onChange={(e) => setEiDiscount(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 min-h-[36px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Extra Charges ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={eiExtra}
                  onChange={(e) => setEiExtra(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 min-h-[36px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Paid Amount ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={eiPaid}
                  onChange={(e) => setEiPaid(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-1.5 font-mono rounded-lg border text-slate-900 dark:text-slate-100 min-h-[36px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Payment Account
                </label>
                <LiquidGlassSelect
                  value={eiPayAcc}
                  onChange={(e) => setEiPayAcc(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg text-slate-900 dark:text-slate-100 min-h-[36px]"
                >
                  {moneyAccounts.map((acc) => (
                    <option key={acc.code} value={acc.code}>
                      {acc.name}
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200/70 dark:border-white/12">
              <button
                type="button"
                onClick={() => setEditInvTarget(null)}
                className="px-4 py-2 font-medium rounded-xl btn-secondary min-h-[44px] sm:min-h-[38px] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 font-semibold rounded-xl btn-primary min-h-[44px] sm:min-h-[38px] active:scale-[0.97]"
              >
                Save Invoice &amp; Sync Ledger
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Corporate Rewash Modal */}
      {editRewashTarget && onUpdateCorporateRewash && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs overflow-y-auto"
          onClick={() => setEditRewashTarget(null)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!erItemName.trim() || !erReason.trim()) return;
              onUpdateCorporateRewash(editRewashTarget.id, {
                itemName: erItemName.trim(),
                category: erCategory.trim() || undefined,
                serviceName: erServiceName.trim() || undefined,
                quantity: Math.max(1, Math.round(Number(erQty) || 1)),
                originalOrderRef: erOrderRef.trim() || undefined,
                originalInvoiceRef: erInvoiceRef.trim() || undefined,
                loggedDate: dateInputToIso(erDate, editRewashTarget.loggedDate),
                status: erStatus,
                reason: erReason.trim(),
              });
              setEditRewashTarget(null);
            }}
            className="w-full max-w-lg liquid-glass-elevated rounded-2xl shadow-2xl p-6 space-y-4 text-xs my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Edit Rewash Entry · {editRewashTarget.id}
                </h3>
                <p className="text-slate-500 dark:text-slate-400">
                  Non-billable corporate rewash record
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditRewashTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white/30 dark:hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Item Name
                </label>
                <input
                  required
                  value={erItemName}
                  onChange={(e) => setErItemName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Category
                </label>
                <input
                  value={erCategory}
                  onChange={(e) => setErCategory(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Service
                </label>
                <input
                  value={erServiceName}
                  onChange={(e) => setErServiceName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Quantity
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={erQty}
                  onChange={(e) => setErQty(Math.max(1, Number(e.target.value)))}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Original Order Ref
                </label>
                <input
                  value={erOrderRef}
                  onChange={(e) => setErOrderRef(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Original Invoice Ref
                </label>
                <input
                  value={erInvoiceRef}
                  onChange={(e) => setErInvoiceRef(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Date Logged
                </label>
                <input
                  type="date"
                  required
                  value={erDate}
                  onChange={(e) => setErDate(e.target.value)}
                  className="w-full px-3 py-2 font-mono rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Status
                </label>
                <LiquidGlassSelect
                  value={erStatus}
                  onChange={(e) => setErStatus(e.target.value as RewashStatus)}
                  className="w-full px-3 py-2 rounded-xl text-slate-900 dark:text-slate-100 min-h-[38px]"
                >
                  <option value="Pending">Pending</option>
                  <option value="In Rewash">In Rewash</option>
                  <option value="Completed">Completed</option>
                </LiquidGlassSelect>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">
                Reason / Notes
              </label>
              <input
                required
                value={erReason}
                onChange={(e) => setErReason(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border text-slate-900 dark:text-slate-100 min-h-[38px]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-white/12">
              <button
                type="button"
                onClick={() => setEditRewashTarget(null)}
                className="px-4 py-2 font-medium rounded-xl btn-secondary min-h-[44px] sm:min-h-[38px] active:scale-[0.97]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 font-semibold rounded-xl btn-primary min-h-[44px] sm:min-h-[38px] active:scale-[0.97]"
              >
                Save Rewash Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
