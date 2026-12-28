import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, BarChart3, BookOpen, Building2, ClipboardList, Download, Filter, FlaskConical, Scale, ShieldCheck, Users, Wallet, X } from 'lucide-react';
import { ErpState, NavSection } from '../types/erp';
import {
  auditAccountingMismatches,
  computeInvoiceMetrics,
  computeOrderMetrics,
  computePeriodProfitAndLoss,
  formatMoney,
  getMoneySourceAccounts,
  isCancelledOrder,
  isDateKeyInRange,
  isVoidedInvoice,
  toDateInputValue,
} from '../utils/accounting';
import { useScrollMetrics } from '../hooks/useScrollMetrics';
import { useBottomSheetPull } from '../hooks/useBottomSheetPull';
import { SlidingTabs } from './SlidingTabs';
import { MobileSheetDragBar } from './MobileSheetDragBar';
import { ExpandableHistoryCard, WindowPaginationFooter } from './ExpandableHistoryCard';
import { AccountingMismatchReport } from './AccountingMismatchReport';

interface ReportsViewProps {
  state: ErpState;
  isOwner?: boolean;
  canAccessBlackBox?: boolean;
  canExportReports?: boolean;
  onNavigate?: (
    section: NavSection,
    options?: { accountingTab?: 'statements' | 'journals' | 'drawCashIn' | 'coa' }
  ) => void;
  onShowToast?: (msg: string, variant?: 'success' | 'info' | 'warning' | 'error') => void;
}

type ReportGroup =
  | 'Financial'
  | 'Customer'
  | 'Corporate'
  | 'Inventory'
  | 'Operations'
  | 'Staff'
  | 'Audit'
  | 'Mismatches';

export function ReportsView({
  state,
  isOwner = false,
  canAccessBlackBox = false,
  canExportReports = true,
  onNavigate,
  onShowToast,
}: ReportsViewProps) {
  const sym = state.settings.currencySymbol;
  const [group, setGroup] = useState<ReportGroup>('Financial');
  const { isScrolled } = useScrollMetrics(40, 300);
  const [rangePreset, setRangePreset] = useState<
    'Daily' | 'Weekly' | 'Monthly' | 'Yearly' | 'Custom' | 'All'
  >('Monthly');
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return toDateInputValue(d.toISOString());
  });
  const [toDate, setToDate] = useState(() => toDateInputValue());
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [reportLimit, setReportLimit] = useState(30);
  useEffect(() => {
    setReportLimit(30);
  }, [group, rangePreset, fromDate, toDate]);
  const dismissMobileFilters = useCallback(() => setMobileFiltersOpen(false), []);
  const filterPull = useBottomSheetPull({
    isOpen: mobileFiltersOpen,
    onDismiss: dismissMobileFilters,
  });

  const inRange = (iso?: string) => {
    if (rangePreset === 'All') return true;
    return isDateKeyInRange(iso, fromDate, toDate);
  };

  const applyPreset = (preset: typeof rangePreset) => {
    setRangePreset(preset);
    const now = new Date();
    const toStr = toDateInputValue(now.toISOString());
    setToDate(toStr);
    if (preset === 'Daily') {
      setFromDate(toStr);
    } else if (preset === 'Weekly') {
      const s = new Date(now);
      s.setDate(s.getDate() - 7);
      setFromDate(toDateInputValue(s.toISOString()));
    } else if (preset === 'Monthly') {
      const s = new Date(now);
      s.setDate(s.getDate() - 30);
      setFromDate(toDateInputValue(s.toISOString()));
    } else if (preset === 'Yearly') {
      const s = new Date(now);
      s.setDate(s.getDate() - 365);
      setFromDate(toDateInputValue(s.toISOString()));
    }
  };

  const exportCsv = (filename: string, headers: string[], rows: Array<Array<string | number>>) => {
    const csv = [
      headers.join(','),
      ...rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- 1. FINANCIAL TAB (Strictly Date-Scoped) ---
  const periodPnl = useMemo(
    () =>
      computePeriodProfitAndLoss({
        accounts: state.accounts,
        journalEntries: state.journalEntries,
        orders: state.orders,
        invoices: state.invoices,
        fromDate,
        toDate,
        includeAllDates: rangePreset === 'All',
      }),
    [state.accounts, state.journalEntries, state.orders, state.invoices, fromDate, toDate, rangePreset]
  );

  const revenueBreakdown = useMemo(() => {
    const activeRevs = periodPnl.revenueAccounts.filter((r) => r.amount !== 0);
    const list = activeRevs.length > 0 ? activeRevs : periodPnl.revenueAccounts;
    const maxVal = Math.max(1, ...list.map((r) => Math.abs(r.amount)));
    return list.map((r) => ({
      code: r.code,
      label: r.name,
      value: r.amount,
      pct: Math.round((Math.max(0, r.amount) / maxVal) * 100),
    }));
  }, [periodPnl.revenueAccounts]);

  const expenseBreakdown = useMemo(() => {
    const activeExps = periodPnl.expenseAccounts.filter((e) => e.amount !== 0);
    const list = activeExps.length > 0 ? activeExps : periodPnl.expenseAccounts;
    const maxVal = Math.max(1, ...list.map((e) => Math.abs(e.amount)));
    return list.map((e) => ({
      code: e.code,
      label: e.name,
      value: e.amount,
      pct: Math.round((Math.max(0, e.amount) / maxVal) * 100),
    }));
  }, [periodPnl.expenseAccounts]);

  const moneySourceReport = useMemo(() => {
    const moneyAccounts = getMoneySourceAccounts(state.accounts);
    const inRangeJournals = state.journalEntries.filter((j) => inRange(j.date));
    return moneyAccounts.map((acc) => {
      let inflow = 0;
      let outflow = 0;
      for (const je of inRangeJournals) {
        for (const line of je.lines) {
          if (line.accountCode !== acc.code) continue;
          inflow += line.debit;
          outflow += line.credit;
        }
      }
      return {
        ...acc,
        inflow: Number(inflow.toFixed(2)),
        outflow: Number(outflow.toFixed(2)),
        netFlow: Number((inflow - outflow).toFixed(2)),
      };
    });
  }, [state.accounts, state.journalEntries, rangePreset, fromDate, toDate]);

  const suddenAdjustmentsInRange = useMemo(
    () =>
      state.journalEntries.filter(
        (j) => j.category === 'Sudden Adjustment' && inRange(j.date)
      ),
    [state.journalEntries, rangePreset, fromDate, toDate]
  );

  // --- 2. CUSTOMER TAB (Strictly Date-Scoped) ---
  const customerReportRows = useMemo(() => {
    return state.customers.map((c) => {
      const periodOrders = state.orders.filter(
        (o) => !o.isOpening && !isCancelledOrder(o) && o.customerId === c.id && inRange(o.createdAt)
      );
      const periodCustomInvs = state.invoices.filter(
        (inv) =>
          !inv.isOpening &&
          !inv.isCorporate &&
          !inv.orderId &&
          !isVoidedInvoice(inv) &&
          inv.customerId === c.id &&
          inRange(inv.issuedAt)
      );
      let gross = 0;
      let discounts = 0;
      let netBilled = 0;
      let paid = 0;
      for (const o of periodOrders) {
        const m = computeOrderMetrics(o);
        gross += m.gross;
        discounts += m.totalDiscount;
        netBilled += m.netSales;
        paid += o.paidAmount;
      }
      for (const inv of periodCustomInvs) {
        const m = computeInvoiceMetrics(inv);
        gross += m.gross;
        discounts += m.totalDiscount;
        netBilled += m.netSales;
        paid += inv.paidAmount;
      }
      return {
        customer: c,
        ordersCount: periodOrders.length + periodCustomInvs.length,
        gross: Number(gross.toFixed(2)),
        discounts: Number(discounts.toFixed(2)),
        netBilled: Number(netBilled.toFixed(2)),
        paid: Number(paid.toFixed(2)),
      };
    });
  }, [state.customers, state.orders, state.invoices, rangePreset, fromDate, toDate]);

  // --- 3. CORPORATE TAB (Strictly Date-Scoped) ---
  const corporateReportRows = useMemo(() => {
    return state.corporateCustomers.map((corp) => {
      const moves = state.corporateMovements.filter(
        (m) => !m.isOpening && m.corporateId === corp.id && inRange(m.date)
      );
      const recv = moves.filter((m) => m.qtyDelta > 0).reduce((s, m) => s + m.qtyDelta, 0);
      const deliv = moves
        .filter((m) => m.qtyDelta < 0)
        .reduce((s, m) => s + Math.abs(m.qtyDelta), 0);

      const periodCorpInvoices = state.invoices.filter(
        (inv) =>
          !inv.isOpening &&
          !isVoidedInvoice(inv) &&
          inv.isCorporate &&
          (inv.corporateId === corp.id || inv.customerId === corp.id) &&
          inRange(inv.issuedAt)
      );
      const netBilled = periodCorpInvoices.reduce(
        (s, inv) => s + computeInvoiceMetrics(inv).netSales,
        0
      );
      const periodDiscounts = periodCorpInvoices.reduce(
        (s, inv) => s + computeInvoiceMetrics(inv).totalDiscount,
        0
      );
      const corpInvIds = new Set(
        state.invoices
          .filter((inv) => inv.corporateId === corp.id || inv.customerId === corp.id)
          .map((inv) => inv.id)
      );
      const collected = state.journalEntries
        .filter(
          (j) =>
            !j.isOpening &&
            j.category === 'Collection' &&
            inRange(j.date) &&
            (j.reference === corp.id || corpInvIds.has(j.reference))
        )
        .reduce(
          (sum, j) =>
            sum +
            j.lines
              .filter((l) => l.accountCode === '1110')
              .reduce((ls, l) => ls + l.credit, 0),
          0
        );

      return {
        corp,
        recv,
        deliv,
        pending: Math.max(0, recv - deliv),
        netBilled: Number(netBilled.toFixed(2)),
        periodDiscounts: Number(periodDiscounts.toFixed(2)),
        collected: Number(collected.toFixed(2)),
      };
    });
  }, [
    state.corporateCustomers,
    state.corporateMovements,
    state.invoices,
    state.journalEntries,
    rangePreset,
    fromDate,
    toDate,
  ]);

  // --- 4. INVENTORY TAB (Strictly Date-Scoped Movement Activity + Valuation) ---
  const inventoryReportRows = useMemo(() => {
    const movesInRange = state.stockMovements.filter((m) => inRange(m.date));
    return state.chemicals.map((c) => {
      const itemMoves = movesInRange.filter((m) => m.itemId === c.id);
      const purchasedQty = itemMoves
        .filter((m) => m.type === 'Received')
        .reduce((s, m) => s + m.qty, 0);
      const purchasedCost = itemMoves
        .filter((m) => m.type === 'Received')
        .reduce((s, m) => s + m.qty * m.unitCost, 0);
      const consumedQty = itemMoves
        .filter((m) => m.type === 'Consumed' || m.type === 'Issued' || m.type === 'Damaged')
        .reduce((s, m) => s + m.qty, 0);
      const consumedCost = itemMoves
        .filter((m) => m.type === 'Consumed' || m.type === 'Issued' || m.type === 'Damaged')
        .reduce((s, m) => s + m.qty * m.unitCost, 0);
      return {
        chem: c,
        purchasedQty: Number(purchasedQty.toFixed(2)),
        purchasedCost: Number(purchasedCost.toFixed(2)),
        consumedQty: Number(consumedQty.toFixed(2)),
        consumedCost: Number(consumedCost.toFixed(2)),
      };
    });
  }, [state.chemicals, state.stockMovements, rangePreset, fromDate, toDate]);

  // --- 5. OPERATIONS TAB (Strictly Date-Scoped) ---
  const filteredOrders = useMemo(
    () => state.orders.filter((o) => !o.isOpening && !isCancelledOrder(o) && inRange(o.createdAt)),
    [state.orders, rangePreset, fromDate, toDate]
  );

  // --- 6. STAFF TAB (Strictly Date-Scoped Payroll & Fines) ---
  const staffReportRows = useMemo(() => {
    const payrollInRange = state.payrollRecords.filter((p) => inRange(p.date));
    const finesInRange = state.staffFines.filter((f) => inRange(f.date));
    return state.employees.map((e) => {
      const empPay = payrollInRange.filter((p) => p.employeeId === e.id);
      const periodGross = empPay.reduce((s, p) => s + p.grossAmount, 0);
      const periodDeductions = empPay.reduce((s, p) => s + p.deductionAmount, 0);
      const periodNetPaid = empPay.reduce((s, p) => s + p.netPaid, 0);
      const periodFines = finesInRange
        .filter((f) => f.employeeId === e.id && f.status === 'Active')
        .reduce((s, f) => s + f.amount, 0);
      return {
        employee: e,
        periodGross: Number(periodGross.toFixed(2)),
        periodDeductions: Number(periodDeductions.toFixed(2)),
        periodNetPaid: Number(periodNetPaid.toFixed(2)),
        periodFines: Number(periodFines.toFixed(2)),
      };
    });
  }, [state.employees, state.payrollRecords, state.staffFines, rangePreset, fromDate, toDate]);

  // --- 7. AUDIT TAB (Strictly Date-Scoped) ---
  const filteredAudit = useMemo(
    () => (canAccessBlackBox ? state.blackBox.filter((b) => inRange(b.timestamp)) : []),
    [canAccessBlackBox, state.blackBox, rangePreset, fromDate, toDate]
  );

  const groups: ReportGroup[] = [
    'Financial',
    'Customer',
    'Corporate',
    'Inventory',
    'Operations',
    'Staff',
    ...(canAccessBlackBox ? (['Audit'] as ReportGroup[]) : []),
    ...(isOwner ? (['Mismatches'] as ReportGroup[]) : []),
  ];

  const rangeLabel =
    rangePreset === 'All' ? 'All Time' : `${fromDate} to ${toDate}`;

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Reports &amp; Business Analytics
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Date-based financial, customer, corporate, inventory, operations, and staff analytics ({rangeLabel})
          </p>
        </div>

        {canExportReports && (
          <button
            onClick={() => {
              const suffix = rangePreset === 'All' ? 'all-time' : `${fromDate}_to_${toDate}`;
              if (group === 'Financial') {
                exportCsv(
                  `financial-report-${suffix}.csv`,
                  ['Section', 'Code', 'Account / Metric', 'Period Amount', 'Inflow', 'Outflow'],
                  [
                    ['Billing Summary', '', 'Gross Billed Charges', periodPnl.grossBilled, '', ''],
                    ['Billing Summary', '', 'Less Discounts Allowed', -periodPnl.totalDiscountsAllowed, '', ''],
                    ...periodPnl.revenueAccounts.map((r) => ['Revenue (Net)', r.code, r.name, r.amount, '', '']),
                    ...periodPnl.expenseAccounts.map((e) => ['Operating Expense', e.code, e.name, e.amount, '', '']),
                    ['Summary', '', 'Net Operating Profit', periodPnl.netProfit, '', ''],
                    ...moneySourceReport.map((m) => [
                      'Money Source Flow',
                      m.code,
                      m.name,
                      m.netFlow,
                      m.inflow,
                      m.outflow,
                    ]),
                  ]
                );
              } else if (group === 'Customer') {
                exportCsv(
                  `customer-report-${suffix}.csv`,
                  [
                    'ID',
                    'Name',
                    'Phone',
                    'Orders (Range)',
                    'Gross (Range)',
                    'Discounts (Range)',
                    'Net Billed (Range)',
                    'Paid (Range)',
                    'Current Due',
                    'Current Advance',
                  ],
                  customerReportRows.map((r) => [
                    r.customer.id,
                    r.customer.name,
                    r.customer.phone,
                    r.ordersCount,
                    r.gross,
                    r.discounts,
                    r.netBilled,
                    r.paid,
                    r.customer.outstandingBalance,
                    r.customer.advanceBalance,
                  ])
                );
              } else if (group === 'Corporate') {
                exportCsv(
                  `corporate-report-${suffix}.csv`,
                  [
                    'ID',
                    'Corporate Client',
                    'Billing Basis',
                    'Received Pcs (Range)',
                    'Delivered Pcs (Range)',
                    'Pending Pcs (Range)',
                    'Discounts (Range)',
                    'Net Billed (Range)',
                    'Collected (Range)',
                    'Current Due',
                  ],
                  corporateReportRows.map((r) => [
                    r.corp.id,
                    r.corp.name,
                    r.corp.billingBasis,
                    r.recv,
                    r.deliv,
                    r.pending,
                    r.periodDiscounts,
                    r.netBilled,
                    r.collected,
                    r.corp.outstandingBalance,
                  ])
                );
              } else if (group === 'Inventory') {
                exportCsv(
                  `chemical-inventory-${suffix}.csv`,
                  [
                    'ID',
                    'Name',
                    'Category',
                    'Purchased Qty (Range)',
                    'Consumed Qty (Range)',
                    'Consumption Cost (Range)',
                    'Current Qty',
                    'Unit',
                    'Unit Cost',
                    'Current Valuation',
                  ],
                  inventoryReportRows.map((r) => [
                    r.chem.id,
                    r.chem.name,
                    r.chem.category,
                    r.purchasedQty,
                    r.consumedQty,
                    r.consumedCost,
                    r.chem.currentQty,
                    r.chem.unit,
                    r.chem.purchaseCost,
                    Number((r.chem.currentQty * r.chem.purchaseCost).toFixed(2)),
                  ])
                );
              } else if (group === 'Staff') {
                exportCsv(
                  `staff-payroll-${suffix}.csv`,
                  [
                    'ID',
                    'Employee',
                    'Pay Type',
                    'Base Rate',
                    'Period Gross',
                    'Period Deductions',
                    'Period Net Paid',
                    'Period Fines',
                    'Advance Balance',
                    'Salary Due',
                  ],
                  staffReportRows.map((r) => [
                    r.employee.id,
                    r.employee.name,
                    r.employee.payType,
                    r.employee.baseRate,
                    r.periodGross,
                    r.periodDeductions,
                    r.periodNetPaid,
                    r.periodFines,
                    r.employee.advanceBalance,
                    r.employee.salaryDue,
                  ])
                );
              } else if (group === 'Mismatches' && isOwner) {
                const report = auditAccountingMismatches(state);
                exportCsv(
                  `accounting-mismatches-${suffix}.csv`,
                  ['Severity', 'Category', 'Record ID', 'Details', 'Expected', 'Actual', 'Difference'],
                  report.items.map((m) => [
                    m.severity,
                    m.category,
                    m.recordId || '',
                    m.summary,
                    m.expected ?? '',
                    m.actual ?? '',
                    m.difference ?? '',
                  ])
                );
              } else if (group === 'Audit') {
                exportCsv(
                  `audit-log-${suffix}.csv`,
                  ['Event ID', 'Timestamp', 'User', 'Action', 'Module', 'Record ID', 'Summary'],
                  filteredAudit.map((ev) => [
                    ev.id,
                    ev.timestamp,
                    ev.user,
                    ev.action,
                    ev.module,
                    ev.recordId,
                    ev.summary,
                  ])
                );
              } else {
                exportCsv(
                  `operations-orders-${suffix}.csv`,
                  ['Order ID', 'Date', 'Customer', 'Stage', 'Gross', 'Discount', 'Net Total', 'Paid'],
                  filteredOrders.map((o) => {
                    const m = computeOrderMetrics(o);
                    return [
                      o.id,
                      o.createdAt.slice(0, 10),
                      o.customerName,
                      o.stage,
                      m.gross,
                      m.totalDiscount,
                      m.netSales,
                      o.paidAmount,
                    ];
                  })
                );
              }
              onShowToast?.(`Exported ${group} CSV report`, 'success');
            }}
            className="btn-secondary inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-medium rounded-xl transition-colors self-start sm:self-auto"
          >
            <Download className="w-3.5 h-3.5" />
            Export {group} CSV
          </button>
        )}
      </div>

      {/* Scroll-Aware Sticky Controls: Report Group + Date Presets */}
      <div
        className={`sticky-filter-bar md:sticky md:top-[4.25rem] z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-3 rounded-2xl ${
          isScrolled ? 'py-2 px-3.5 liquid-glass-elevated' : 'p-3 liquid-glass'
        }`}
      >
        <SlidingTabs
          options={groups.map((g) => ({ id: g, label: g }))}
          value={group}
          onChange={setGroup}
          ariaLabel="Report category tabs"
        />

        <div className="flex flex-wrap items-center gap-2 text-xs max-md:w-full">
          <div className="flex items-center gap-1.5 max-md:w-full max-md:overflow-x-auto max-md:flex-nowrap glass-scroll-strip pb-0.5 md:pb-0">
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className={`md:hidden crystal-capsule shrink-0 inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-full font-semibold whitespace-nowrap ${
                rangePreset === 'Custom' ? 'btn-primary' : 'liquid-glass-subtle text-slate-900 dark:text-white'
              }`}
              aria-label="Open report date filters"
            >
              <Filter className="w-3.5 h-3.5 shrink-0" />
              <span>Dates</span>
            </button>
            {(['Daily', 'Weekly', 'Monthly', 'Yearly', 'All'] as const).map((p) => (
              <button
                key={p}
                onClick={() => applyPreset(p)}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-xl transition-colors whitespace-nowrap shrink-0 ${
                  rangePreset === p
                    ? 'btn-primary'
                    : 'btn-secondary'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
          <div className="hidden md:flex flex-wrap items-center gap-2">
            <input
              type="date"
              aria-label="From Date"
              value={fromDate}
              onChange={(e) => {
                setRangePreset('Custom');
                setFromDate(e.target.value);
              }}
              className="min-h-[38px] px-2.5 py-1 rounded-xl border font-mono text-slate-900 dark:text-slate-100"
            />
            <span className="text-slate-400 shrink-0">to</span>
            <input
              type="date"
              aria-label="To Date"
              value={toDate}
              onChange={(e) => {
                setRangePreset('Custom');
                setToDate(e.target.value);
              }}
              className="min-h-[38px] px-2.5 py-1 rounded-xl border font-mono text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      {/* Cross-Module Money Management Navigation Bar */}
      {onNavigate && (
        <div className="liquid-glass rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <Wallet className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
            <span className="font-medium text-slate-800 dark:text-slate-100">Money Management Hub:</span>
            <span>Synced live with Accounting, Charts &amp; Opening Balances</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('accounting', { accountingTab: 'statements' })}
              className="btn-secondary inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Accounting Ledger
            </button>
            <button
              type="button"
              onClick={() => onNavigate('accounting', { accountingTab: 'drawCashIn' })}
              className="inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl bg-[#1677E8]/12 dark:bg-sky-500/18 border border-[#1677E8]/35 dark:border-sky-400/35 text-[#0071E3] dark:text-[#38BDF8] hover:bg-[#1677E8]/20 dark:hover:bg-sky-500/28 transition-[background-color,border-color,color,box-shadow]"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              Sudden Add / Deduct
            </button>
            <button
              type="button"
              onClick={() => onNavigate('analytics')}
              className="btn-secondary inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              Analytics Charts
            </button>
            <button
              type="button"
              onClick={() => onNavigate('opening-balance')}
              className="btn-secondary inline-flex items-center gap-1 min-h-[38px] px-3 py-1.5 text-xs font-medium rounded-xl"
            >
              <Scale className="w-3.5 h-3.5" />
              Opening Balance
            </button>
          </div>
        </div>
      )}

      {group === 'Financial' && (
        <div className="space-y-3.5 sm:space-y-4">
          {/* Period Accrual P&L KPI Strip (Discounts Excluded from Net Revenue) */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3 tabular-nums">
            <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Gross Billed ({rangeLabel})</p>
              <p className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1">
                {formatMoney(periodPnl.grossBilled, sym)}
              </p>
            </div>
            <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5">
              <p className="text-[11px] text-amber-700 dark:text-amber-400">Discounts Allowed</p>
              <p className="text-base font-mono font-semibold text-amber-700 dark:text-amber-400 mt-1">
                -{formatMoney(periodPnl.totalDiscountsAllowed, sym)}
              </p>
            </div>
            <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5">
              <p className="text-[11px] text-[#0071E3] dark:text-[#38BDF8]">Net Operating Revenue</p>
              <p className="text-base font-mono font-semibold text-[#0071E3] dark:text-[#38BDF8] mt-1">
                {formatMoney(periodPnl.totalRevenue, sym)}
              </p>
            </div>
            <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Operating Expenses</p>
              <p className="text-base font-mono font-semibold text-slate-900 dark:text-slate-100 mt-1">
                {formatMoney(periodPnl.totalExpense, sym)}
              </p>
            </div>
            <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5 col-span-2 lg:col-span-1">
              <p className="text-[11px] text-slate-500 dark:text-slate-400">Net Operating Profit</p>
              <p
                className={`text-base font-mono font-semibold mt-1 ${
                  periodPnl.netProfit >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                }`}
              >
                {formatMoney(periodPnl.netProfit, sym)}
              </p>
            </div>
          </div>

          {/* Money Sources & Payment Channels Ledger Summary */}
          <ExpandableHistoryCard
            title="Money Sources & Payment Channels (Cash, Bank, E-Wallets)"
            subtitle={`Period inflows & outflows (${rangeLabel}) across all Cash, Bank, Wallet & custom accounts`}
            icon={<Wallet className="w-4 h-4" />}
            countBadge={
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                {moneySourceReport.length} accounts
              </span>
            }
            headerActions={
              onNavigate ? (
                <button
                  type="button"
                  onClick={() => onNavigate('accounting', { accountingTab: 'drawCashIn' })}
                  className="text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap"
                >
                  Adjust / Transfer →
                </button>
              ) : undefined
            }
            maxHeightClass="max-h-[340px]"
            expandLabel="Expand Money Sources Report"
            renderExpanded={() => (
              <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Money Source</th>
                    <th className="py-2 pr-3">Channel</th>
                    <th className="py-2 px-3 text-right">Period Inflow (+)</th>
                    <th className="py-2 px-3 text-right">Period Outflow (-)</th>
                    <th className="py-2 px-3 text-right">Period Net</th>
                    <th className="py-2 pl-3 text-right">Current Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
                  {moneySourceReport.map((m) => (
                    <tr key={m.code}>
                      <td className="py-2.5 pr-3 font-mono text-slate-500 dark:text-slate-400">{m.code}</td>
                      <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">{m.name}</td>
                      <td className="py-2.5 pr-3">
                        <span className="px-2 py-0.5 text-[10px] rounded bg-blue-50 dark:bg-[#38BDF8]/15 text-[#0071E3] dark:text-[#38BDF8] font-medium">
                          {m.channel || 'Asset'}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                        +{formatMoney(m.inflow, sym)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-red-600 dark:text-red-400">
                        -{formatMoney(m.outflow, sym)}
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right font-mono font-semibold ${
                          m.netFlow >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {m.netFlow >= 0 ? '+' : ''}
                        {formatMoney(m.netFlow, sym)}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {formatMoney(m.balance, sym)}
                      </td>
                    </tr>
                  ))}
                  <tr className="border-t-2 border-slate-300 dark:border-white/20 font-semibold text-slate-900 dark:text-slate-100">
                    <td colSpan={3} className="py-2.5 pr-3">
                      Total Across All Money Sources ({moneySourceReport.length})
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                      +{formatMoney(moneySourceReport.reduce((s, m) => s + m.inflow, 0), sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-red-600 dark:text-red-400">
                      -{formatMoney(moneySourceReport.reduce((s, m) => s + m.outflow, 0), sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono">
                      {formatMoney(moneySourceReport.reduce((s, m) => s + m.netFlow, 0), sym)}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono text-[#0071E3] dark:text-[#38BDF8]">
                      {formatMoney(moneySourceReport.reduce((s, m) => s + m.balance, 0), sym)}
                    </td>
                  </tr>
                </tbody>
              </table>
            )}
          >
            <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-3">Code</th>
                  <th className="py-2 px-3">Money Source</th>
                  <th className="py-2 px-3">Channel</th>
                  <th className="py-2 px-3 text-right">Period Inflow (+)</th>
                  <th className="py-2 px-3 text-right">Period Outflow (-)</th>
                  <th className="py-2 px-3 text-right">Period Net</th>
                  <th className="py-2 px-3 text-right">Current Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
                {moneySourceReport.map((m) => (
                  <tr key={m.code}>
                    <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">{m.code}</td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">{m.name}</td>
                    <td className="py-2.5 px-3">
                      <span className="px-2 py-0.5 text-[10px] rounded bg-blue-50 dark:bg-[#38BDF8]/15 text-[#0071E3] dark:text-[#38BDF8] font-medium">
                        {m.channel || 'Asset'}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                      +{formatMoney(m.inflow, sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-red-600 dark:text-red-400">
                      -{formatMoney(m.outflow, sym)}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono font-semibold ${
                        m.netFlow >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {m.netFlow >= 0 ? '+' : ''}
                      {formatMoney(m.netFlow, sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(m.balance, sym)}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-slate-300 dark:border-white/20 font-semibold text-slate-900 dark:text-slate-100">
                  <td colSpan={3} className="py-2.5 px-3">
                    Total Across All Money Sources ({moneySourceReport.length})
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                    +{formatMoney(moneySourceReport.reduce((s, m) => s + m.inflow, 0), sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-red-600 dark:text-red-400">
                    -{formatMoney(moneySourceReport.reduce((s, m) => s + m.outflow, 0), sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono">
                    {formatMoney(moneySourceReport.reduce((s, m) => s + m.netFlow, 0), sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-[#0071E3] dark:text-[#38BDF8]">
                    {formatMoney(moneySourceReport.reduce((s, m) => s + m.balance, 0), sym)}
                  </td>
                </tr>
              </tbody>
            </table>
          </ExpandableHistoryCard>

          <div className="bento-dense-grid grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            <div className="lg:col-span-6 liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Net Revenue Mix ({rangeLabel})
              </h2>
              <div className="space-y-3">
                {revenueBreakdown.map((item) => (
                  <div key={item.code} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-700 dark:text-slate-200 font-medium">
                        {item.code} · {item.label}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {formatMoney(item.value, sym)}
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0071E3]"
                        style={{ width: `${item.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-6 liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Operating Expense Breakdown ({rangeLabel})
              </h2>
              <div className="space-y-3">
                {expenseBreakdown.map((item) => (
                  <div key={item.code} className="space-y-1">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-700 dark:text-slate-200 font-medium">
                        {item.code} · {item.label}
                      </span>
                      <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                        {formatMoney(item.value, sym)}
                      </span>
                    </div>
                    <div className="h-2.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-slate-700 dark:bg-slate-400"
                        style={{ width: `${item.pct}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Sudden Money Adjustments in Selected Range */}
          <ExpandableHistoryCard
            title="Sudden Money Additions & Deductions"
            subtitle={`Adjustments recorded in ${rangeLabel}`}
            icon={<Wallet className="w-4 h-4" />}
            countBadge={
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                {suddenAdjustmentsInRange.length} entries
              </span>
            }
            headerActions={
              onNavigate ? (
                <button
                  type="button"
                  onClick={() => onNavigate('accounting', { accountingTab: 'drawCashIn' })}
                  className="text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap"
                >
                  New Adjustment →
                </button>
              ) : undefined
            }
            maxHeightClass="max-h-[300px]"
            bodyClassName="px-4 sm:px-5"
            expandLabel="Expand Sudden Adjustments Log"
            footer={
              <WindowPaginationFooter
                shownCount={Math.min(reportLimit, suddenAdjustmentsInRange.length)}
                totalCount={suddenAdjustmentsInRange.length}
                step={30}
                onShowMore={() => setReportLimit((n) => n + 30)}
                onShowAll={() => setReportLimit(suddenAdjustmentsInRange.length)}
                itemLabel="adjustments"
              />
            }
            renderExpanded={() =>
              suddenAdjustmentsInRange.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  No sudden money adjustments recorded in this date range.
                </p>
              ) : (
                <div className="divide-y divide-slate-200/60 dark:divide-white/10 text-xs">
                  {suddenAdjustmentsInRange.map((j) => {
                    const amt = j.lines.reduce((s, l) => s + l.debit, 0);
                    return (
                      <div key={j.id} className="py-2.5 flex items-center justify-between gap-4">
                        <div>
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 mr-2">{j.id}</span>
                          <span className="text-slate-700 dark:text-slate-300">{j.description}</span>
                        </div>
                        <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                          <span className="text-slate-500 dark:text-slate-400">
                            {new Date(j.date).toLocaleDateString()}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {formatMoney(amt, sym)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )
            }
          >
            {suddenAdjustmentsInRange.length === 0 ? (
              <p className="py-5 text-xs text-slate-500 dark:text-slate-400">
                No sudden money adjustments recorded in this date range.
              </p>
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-white/10 text-xs">
                {suddenAdjustmentsInRange.slice(0, reportLimit).map((j) => {
                  const amt = j.lines.reduce((s, l) => s + l.debit, 0);
                  return (
                    <div key={j.id} className="py-2.5 flex items-center justify-between gap-4">
                      <div>
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 mr-2">{j.id}</span>
                        <span className="text-slate-700 dark:text-slate-300">{j.description}</span>
                      </div>
                      <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                        <span className="text-slate-500 dark:text-slate-400">
                          {new Date(j.date).toLocaleDateString()}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {formatMoney(amt, sym)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </ExpandableHistoryCard>
        </div>
      )}

      {group === 'Customer' && (
        <ExpandableHistoryCard
          title="Customer Statement & Dues"
          subtitle={`Date-scoped retail revenue, discounts & outstanding dues (${rangeLabel})`}
          icon={<Users className="w-4 h-4" />}
          countBadge={
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {customerReportRows.length} customers
            </span>
          }
          maxHeightClass="max-h-[420px]"
          expandLabel="Expand Customer Report"
          footer={
            <WindowPaginationFooter
              shownCount={Math.min(reportLimit, customerReportRows.length)}
              totalCount={customerReportRows.length}
              step={30}
              onShowMore={() => setReportLimit((n) => n + 30)}
              onShowAll={() => setReportLimit(customerReportRows.length)}
              itemLabel="customers"
            />
          }
          renderExpanded={() => (
            <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 px-3">Orders in Range</th>
                  <th className="py-2 px-3 text-right">Gross (Range)</th>
                  <th className="py-2 px-3 text-right">Discounts</th>
                  <th className="py-2 px-3 text-right">Net Billed (Range)</th>
                  <th className="py-2 px-3 text-right">Paid (Range)</th>
                  <th className="py-2 px-3 text-right">Current Due</th>
                  <th className="py-2 pl-3 text-right">Advance Held</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
                {customerReportRows.map((row) => (
                  <tr key={row.customer.id}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">
                      {row.customer.id} · {row.customer.name}
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300">{row.ordersCount}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{formatMoney(row.gross, sym)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                      {row.discounts > 0 ? `-${formatMoney(row.discounts, sym)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(row.netBilled, sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                      {formatMoney(row.paid, sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                      {formatMoney(row.customer.outstandingBalance, sym)}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono text-[#0071E3] dark:text-[#38BDF8]">
                      {formatMoney(row.customer.advanceBalance, sym)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        >
          <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                <th className="py-2 px-3">Customer</th>
                <th className="py-2 px-3">Orders in Range</th>
                <th className="py-2 px-3 text-right">Gross (Range)</th>
                <th className="py-2 px-3 text-right">Discounts</th>
                <th className="py-2 px-3 text-right">Net Billed (Range)</th>
                <th className="py-2 px-3 text-right">Paid (Range)</th>
                <th className="py-2 px-3 text-right">Current Due</th>
                <th className="py-2 px-3 text-right">Advance Held</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
              {customerReportRows.slice(0, reportLimit).map((row) => (
                <tr key={row.customer.id}>
                  <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                    {row.customer.id} · {row.customer.name}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-300">{row.ordersCount}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{formatMoney(row.gross, sym)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                    {row.discounts > 0 ? `-${formatMoney(row.discounts, sym)}` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {formatMoney(row.netBilled, sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                    {formatMoney(row.paid, sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                    {formatMoney(row.customer.outstandingBalance, sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-[#0071E3] dark:text-[#38BDF8]">
                    {formatMoney(row.customer.advanceBalance, sym)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ExpandableHistoryCard>
      )}

      {group === 'Corporate' && (
        <ExpandableHistoryCard
          title="Corporate Movement & Billing Summary"
          subtitle={`Linen pieces received/delivered, invoicing & receivables (${rangeLabel})`}
          icon={<Building2 className="w-4 h-4" />}
          countBadge={
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {corporateReportRows.length} accounts
            </span>
          }
          maxHeightClass="max-h-[420px]"
          expandLabel="Expand Corporate Report"
          footer={
            <WindowPaginationFooter
              shownCount={Math.min(reportLimit, corporateReportRows.length)}
              totalCount={corporateReportRows.length}
              step={30}
              onShowMore={() => setReportLimit((n) => n + 30)}
              onShowAll={() => setReportLimit(corporateReportRows.length)}
              itemLabel="corporate accounts"
            />
          }
          renderExpanded={() => (
            <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Corporate Client</th>
                  <th className="py-2 px-3">Billing Basis</th>
                  <th className="py-2 px-3 text-right">Received Pcs</th>
                  <th className="py-2 px-3 text-right">Delivered Pcs</th>
                  <th className="py-2 px-3 text-right">Net Pending</th>
                  <th className="py-2 px-3 text-right">Discounts (Range)</th>
                  <th className="py-2 px-3 text-right">Net Billed (Range)</th>
                  <th className="py-2 px-3 text-right">Collected (Range)</th>
                  <th className="py-2 pl-3 text-right">Current Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
                {corporateReportRows.map((row) => (
                  <tr key={row.corp.id}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">{row.corp.name}</td>
                    <td className="py-2.5 px-3 text-[#0071E3] dark:text-[#38BDF8] font-medium">{row.corp.billingBasis}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{row.recv}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{row.deliv}</td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">{row.pending}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                      {row.periodDiscounts > 0 ? `-${formatMoney(row.periodDiscounts, sym)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(row.netBilled, sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                      {formatMoney(row.collected, sym)}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono text-slate-800 dark:text-slate-200">
                      {formatMoney(row.corp.outstandingBalance, sym)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        >
          <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                <th className="py-2 px-3">Corporate Client</th>
                <th className="py-2 px-3">Billing Basis</th>
                <th className="py-2 px-3 text-right">Received Pcs</th>
                <th className="py-2 px-3 text-right">Delivered Pcs</th>
                <th className="py-2 px-3 text-right">Net Pending</th>
                <th className="py-2 px-3 text-right">Discounts (Range)</th>
                <th className="py-2 px-3 text-right">Net Billed (Range)</th>
                <th className="py-2 px-3 text-right">Collected (Range)</th>
                <th className="py-2 px-3 text-right">Current Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
              {corporateReportRows.slice(0, reportLimit).map((row) => (
                <tr key={row.corp.id}>
                  <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">{row.corp.name}</td>
                  <td className="py-2.5 px-3 text-[#0071E3] dark:text-[#38BDF8] font-medium">{row.corp.billingBasis}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{row.recv}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{row.deliv}</td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">{row.pending}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                    {row.periodDiscounts > 0 ? `-${formatMoney(row.periodDiscounts, sym)}` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {formatMoney(row.netBilled, sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                    {formatMoney(row.collected, sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-800 dark:text-slate-200">
                    {formatMoney(row.corp.outstandingBalance, sym)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ExpandableHistoryCard>
      )}

      {group === 'Inventory' && (
        <ExpandableHistoryCard
          title="Chemical Activity & Current Valuation"
          subtitle={`Stock purchased, consumed & on-hand valuation (${rangeLabel})`}
          icon={<FlaskConical className="w-4 h-4" />}
          countBadge={
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {inventoryReportRows.length} items
            </span>
          }
          maxHeightClass="max-h-[420px]"
          expandLabel="Expand Inventory Report"
          footer={
            <WindowPaginationFooter
              shownCount={Math.min(reportLimit, inventoryReportRows.length)}
              totalCount={inventoryReportRows.length}
              step={30}
              onShowMore={() => setReportLimit((n) => n + 30)}
              onShowAll={() => setReportLimit(inventoryReportRows.length)}
              itemLabel="chemicals"
            />
          }
          renderExpanded={() => (
            <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Item</th>
                  <th className="py-2 px-3">Category · Batch</th>
                  <th className="py-2 px-3 text-right">Purchased (Range)</th>
                  <th className="py-2 px-3 text-right">Consumed (Range)</th>
                  <th className="py-2 px-3 text-right">Consumption Cost</th>
                  <th className="py-2 px-3 text-right">On Hand</th>
                  <th className="py-2 pl-3 text-right">Valuation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
                {inventoryReportRows.map(({ chem: c, purchasedQty, consumedQty, consumedCost }) => (
                  <tr key={c.id}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">{c.name}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                      {c.category} · {c.batchNumber}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                      {purchasedQty} {c.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                      {consumedQty} {c.unit}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                      {formatMoney(consumedCost, sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                      {c.currentQty} {c.unit}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(c.currentQty * c.purchaseCost, sym)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        >
          <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                <th className="py-2 px-3">Item</th>
                <th className="py-2 px-3">Category · Batch</th>
                <th className="py-2 px-3 text-right">Purchased (Range)</th>
                <th className="py-2 px-3 text-right">Consumed (Range)</th>
                <th className="py-2 px-3 text-right">Consumption Cost</th>
                <th className="py-2 px-3 text-right">On Hand</th>
                <th className="py-2 px-3 text-right">Valuation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
              {inventoryReportRows.slice(0, reportLimit).map(({ chem: c, purchasedQty, consumedQty, consumedCost }) => (
                <tr key={c.id}>
                  <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">{c.name}</td>
                  <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                    {c.category} · {c.batchNumber}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400">
                    {purchasedQty} {c.unit}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                    {consumedQty} {c.unit}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                    {formatMoney(consumedCost, sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                    {c.currentQty} {c.unit}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                    {formatMoney(c.currentQty * c.purchaseCost, sym)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ExpandableHistoryCard>
      )}

      {group === 'Operations' && (
        <ExpandableHistoryCard
          title="Orders by Stage & Exception Performance"
          subtitle={`${filteredOrders.length} orders in ${rangeLabel}`}
          icon={<ClipboardList className="w-4 h-4" />}
          countBadge={
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {filteredOrders.length} orders
            </span>
          }
          maxHeightClass="max-h-[420px]"
          expandLabel="Expand Operations Report"
          footer={
            <WindowPaginationFooter
              shownCount={Math.min(reportLimit, filteredOrders.length)}
              totalCount={filteredOrders.length}
              step={30}
              onShowMore={() => setReportLimit((n) => n + 30)}
              onShowAll={() => setReportLimit(filteredOrders.length)}
              itemLabel="orders"
            />
          }
          renderExpanded={() => (
            <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Order</th>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">Customer</th>
                  <th className="py-2 px-3">Stage</th>
                  <th className="py-2 px-3">Exceptions</th>
                  <th className="py-2 px-3 text-right">Gross</th>
                  <th className="py-2 px-3 text-right">Discount</th>
                  <th className="py-2 pl-3 text-right">Net Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
                {filteredOrders.map((o) => {
                  const m = computeOrderMetrics(o);
                  return (
                    <tr key={o.id}>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-slate-900 dark:text-slate-100">{o.id}</td>
                      <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                        {new Date(o.createdAt).toLocaleDateString()}
                      </td>
                      <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200">{o.customerName}</td>
                      <td className="py-2.5 px-3 font-medium text-[#0071E3] dark:text-[#38BDF8]">{o.stage}</td>
                      <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{o.exceptions.length}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{formatMoney(m.gross, sym)}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                        {m.totalDiscount > 0 ? `-${formatMoney(m.totalDiscount, sym)}` : '—'}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {formatMoney(m.netSales, sym)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        >
          <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                <th className="py-2 px-3">Order</th>
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3">Customer</th>
                <th className="py-2 px-3">Stage</th>
                <th className="py-2 px-3">Exceptions</th>
                <th className="py-2 px-3 text-right">Gross</th>
                <th className="py-2 px-3 text-right">Discount</th>
                <th className="py-2 px-3 text-right">Net Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
              {filteredOrders.slice(0, reportLimit).map((o) => {
                const m = computeOrderMetrics(o);
                return (
                  <tr key={o.id}>
                    <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 dark:text-slate-100">{o.id}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400">
                      {new Date(o.createdAt).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-3 text-slate-800 dark:text-slate-200">{o.customerName}</td>
                    <td className="py-2.5 px-3 font-medium text-[#0071E3] dark:text-[#38BDF8]">{o.stage}</td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{o.exceptions.length}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{formatMoney(m.gross, sym)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                      {m.totalDiscount > 0 ? `-${formatMoney(m.totalDiscount, sym)}` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {formatMoney(m.netSales, sym)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ExpandableHistoryCard>
      )}

      {group === 'Staff' && (
        <ExpandableHistoryCard
          title="Staff Payroll, Fines & Advances"
          subtitle={`Payroll & deduction summary (${rangeLabel})`}
          icon={<Users className="w-4 h-4" />}
          countBadge={
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {staffReportRows.length} staff
            </span>
          }
          maxHeightClass="max-h-[420px]"
          expandLabel="Expand Staff Payroll Report"
          footer={
            <WindowPaginationFooter
              shownCount={Math.min(reportLimit, staffReportRows.length)}
              totalCount={staffReportRows.length}
              step={30}
              onShowMore={() => setReportLimit((n) => n + 30)}
              onShowAll={() => setReportLimit(staffReportRows.length)}
              itemLabel="staff members"
            />
          }
          renderExpanded={() => (
            <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                  <th className="py-2 pr-3">Employee</th>
                  <th className="py-2 px-3">Pay Structure</th>
                  <th className="py-2 px-3 text-right">Base Rate</th>
                  <th className="py-2 px-3 text-right">Period Gross</th>
                  <th className="py-2 px-3 text-right">Period Net Paid</th>
                  <th className="py-2 px-3 text-right">Fines (Range)</th>
                  <th className="py-2 px-3 text-right">Advance Balance</th>
                  <th className="py-2 pl-3 text-right">Salary Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
                {staffReportRows.map(({ employee: e, periodGross, periodNetPaid, periodFines }) => (
                  <tr key={e.id}>
                    <td className="py-2.5 pr-3 font-medium text-slate-900 dark:text-slate-100">{e.name}</td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{e.payType}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{formatMoney(e.baseRate, sym)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{formatMoney(periodGross, sym)}</td>
                    <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                      {formatMoney(periodNetPaid, sym)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-rose-600 dark:text-rose-400">
                      {periodFines > 0 ? formatMoney(periodFines, sym) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                      {formatMoney(e.advanceBalance, sym)}
                    </td>
                    <td className="py-2.5 pl-3 text-right font-mono text-slate-800 dark:text-slate-200">{formatMoney(e.salaryDue, sym)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        >
          <table className="w-full text-left text-xs border-collapse erp-table whitespace-nowrap">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-white/12 text-slate-500 dark:text-slate-400">
                <th className="py-2 px-3">Employee</th>
                <th className="py-2 px-3">Pay Structure</th>
                <th className="py-2 px-3 text-right">Base Rate</th>
                <th className="py-2 px-3 text-right">Period Gross</th>
                <th className="py-2 px-3 text-right">Period Net Paid</th>
                <th className="py-2 px-3 text-right">Fines (Range)</th>
                <th className="py-2 px-3 text-right">Advance Balance</th>
                <th className="py-2 px-3 text-right">Salary Due</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 tabular-nums">
              {staffReportRows.slice(0, reportLimit).map(({ employee: e, periodGross, periodNetPaid, periodFines }) => (
                <tr key={e.id}>
                  <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">{e.name}</td>
                  <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{e.payType}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{formatMoney(e.baseRate, sym)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-700 dark:text-slate-300">{formatMoney(periodGross, sym)}</td>
                  <td className="py-2.5 px-3 text-right font-mono text-emerald-700 dark:text-emerald-400 font-semibold">
                    {formatMoney(periodNetPaid, sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-rose-600 dark:text-rose-400">
                    {periodFines > 0 ? formatMoney(periodFines, sym) : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-amber-700 dark:text-amber-400">
                    {formatMoney(e.advanceBalance, sym)}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono text-slate-800 dark:text-slate-200">{formatMoney(e.salaryDue, sym)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ExpandableHistoryCard>
      )}

      {group === 'Audit' && canAccessBlackBox && (
        <ExpandableHistoryCard
          title="Audit Exception Summary"
          subtitle={`${filteredAudit.length} events recorded in ${rangeLabel}`}
          icon={<ShieldCheck className="w-4 h-4" />}
          countBadge={
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {filteredAudit.length} events
            </span>
          }
          maxHeightClass="max-h-[420px]"
          bodyClassName="px-4 sm:px-5"
          expandLabel="Expand Audit Summary"
          footer={
            <WindowPaginationFooter
              shownCount={Math.min(reportLimit, filteredAudit.length)}
              totalCount={filteredAudit.length}
              step={30}
              onShowMore={() => setReportLimit((n) => n + 30)}
              onShowAll={() => setReportLimit(filteredAudit.length)}
              itemLabel="events"
            />
          }
          renderExpanded={() => (
            <div className="divide-y divide-slate-200/60 dark:divide-white/10 text-xs">
              {filteredAudit.map((ev) => (
                <div key={ev.id} className="py-2.5 flex justify-between gap-4">
                  <span className="text-slate-700 dark:text-slate-300">
                    <strong className="font-mono text-slate-900 dark:text-slate-100">{ev.id}</strong> · {ev.action} — {ev.summary}
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {new Date(ev.timestamp).toLocaleDateString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        >
          <div className="divide-y divide-slate-200/60 dark:divide-white/10 text-xs">
            {filteredAudit.slice(0, reportLimit).map((ev) => (
              <div key={ev.id} className="py-2.5 flex justify-between gap-4">
                <span className="text-slate-700 dark:text-slate-300">
                  <strong className="font-mono text-slate-900 dark:text-slate-100">{ev.id}</strong> · {ev.action} — {ev.summary}
                </span>
                <span className="font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                  {new Date(ev.timestamp).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        </ExpandableHistoryCard>
      )}

      {group === 'Mismatches' && isOwner && (
        <AccountingMismatchReport state={state} />
      )}

      {/* Mobile-Only (< 768px) Report Date Filters Pull-to-Dismiss Crystal Bottom Sheet */}
      {mobileFiltersOpen && (
        <div
          className="no-print md:hidden fixed inset-0 z-50 flex items-end justify-center bg-slate-950/35 dark:bg-black/60 md:backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-label="Report Date Range Filters"
          onClick={() => setMobileFiltersOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={filterPull.sheetStyle}
            className="w-full liquid-glass-elevated rounded-t-[28px] rounded-b-none px-4 pb-[calc(18px+env(safe-area-inset-bottom,0px))] pt-0.5 space-y-3.5 animate-[sheetSlideUp_260ms_cubic-bezier(0.34,1.45,0.64,1)_both]"
          >
            <MobileSheetDragBar
              dragHandlers={filterPull.dragHandlers}
              onDismiss={() => setMobileFiltersOpen(false)}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                Report Date Filters
              </span>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="crystal-capsule w-8 h-8 rounded-full liquid-glass-subtle flex items-center justify-center text-slate-600 dark:text-slate-300"
                aria-label="Close date filters"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  From Date
                </label>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setRangePreset('Custom');
                    setFromDate(e.target.value);
                  }}
                  className="w-full min-h-[40px] px-2.5 py-1.5 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  To Date
                </label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setRangePreset('Custom');
                    setToDate(e.target.value);
                  }}
                  className="w-full min-h-[40px] px-2.5 py-1.5 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="crystal-capsule btn-primary min-h-[42px] px-6 text-xs font-semibold rounded-full"
              >
                Apply Date Range
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
