import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownUp,
  ArrowUpRight,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Plus,
  QrCode,
  Scale,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { ErpState } from '../types/erp';
import {
  computeFinancialStatements,
  computeInvoiceMetrics,
  computeOrderMetrics,
  formatMoney,
  getMoneySourceAccounts,
} from '../utils/accounting';
import { getCorporateBrandColor } from '../utils/migration';
import { getOrderStageBadgeStyle } from '../utils/theme';
import { ExpandableHistoryCard, WindowPaginationFooter } from './ExpandableHistoryCard';

interface DashboardViewProps {
  state: ErpState;
  isLoading?: boolean;
  errorMessage?: string;
  onNavigate: (section: string) => void;
  onOpenOrder?: (orderId: string) => void;
  onOpenCorporate?: (corpId: string) => void;
  onNewOrder: () => void;
  onOpenQrScan?: () => void;
  onOpenQuickPayment?: () => void;
  onOpenNewTask?: () => void;
  onCompleteTask: (taskId: string) => void;
}

type OrderSortKey = 'recent' | 'dueDesc' | 'stage';

export function DashboardView({
  state,
  isLoading = false,
  errorMessage,
  onNavigate,
  onOpenOrder,
  onOpenCorporate,
  onNewOrder,
  onOpenQrScan,
  onOpenQuickPayment,
  onOpenNewTask,
  onCompleteTask,
}: DashboardViewProps) {
  const sym = state.settings.currencySymbol;
  const theme = state.settings.appearanceTheme || 'colorful';
  const [orderSort, setOrderSort] = useState<OrderSortKey>('recent');
  const [taskLimit, setTaskLimit] = useState(25);
  const [queueLimit, setQueueLimit] = useState(25);
  const [corpLimit, setCorpLimit] = useState(25);
  const statements = useMemo(() => computeFinancialStatements(state.accounts), [state.accounts]);

  const pendingOrders = useMemo(
    () => state.orders.filter((o) => o.stage !== 'Delivered'),
    [state.orders]
  );
  const readyOrders = useMemo(
    () => state.orders.filter((o) => o.stage === 'Ready to deliver'),
    [state.orders]
  );
  const notReceivedOrders = useMemo(
    () => state.orders.filter((o) => !o.physicallyReceived),
    [state.orders]
  );

  const operationalOrders = useMemo(
    () => state.orders.filter((o) => !o.isOpening),
    [state.orders]
  );
  const standaloneOperationalInvoices = useMemo(
    () => state.invoices.filter((inv) => !inv.isOpening && !inv.orderId),
    [state.invoices]
  );

  const totalNetSales = useMemo(
    () =>
      operationalOrders.reduce((s, o) => s + computeOrderMetrics(o).netSales, 0) +
      standaloneOperationalInvoices.reduce((s, inv) => s + computeInvoiceMetrics(inv).netSales, 0),
    [operationalOrders, standaloneOperationalInvoices]
  );

  const totalDiscountsTracked = useMemo(
    () =>
      operationalOrders.reduce((s, o) => s + computeOrderMetrics(o).totalDiscount, 0) +
      standaloneOperationalInvoices.reduce(
        (s, inv) => s + computeInvoiceMetrics(inv).totalDiscount,
        0
      ),
    [operationalOrders, standaloneOperationalInvoices]
  );

  const totalCollections = useMemo(
    () => operationalOrders.reduce((s, o) => s + o.paidAmount, 0),
    [operationalOrders]
  );
  const totalExpenses = useMemo(
    () => state.expenses.filter((e) => !e.isOpening).reduce((s, e) => s + e.amount, 0),
    [state.expenses]
  );

  const moneyAccounts = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const cashAndBank = moneyAccounts.reduce((s, a) => s + a.balance, 0);

  const retailAR = state.accounts.find((a) => a.code === '1100')?.balance || 0;
  const corpAR = state.accounts.find((a) => a.code === '1110')?.balance || 0;

  const lowStockChemicals = useMemo(
    () => state.chemicals.filter((c) => c.currentQty <= c.lowStockThreshold),
    [state.chemicals]
  );

  const upcomingTasks = useMemo(
    () =>
      [...state.tasks]
        .filter((t) => t.status !== 'Completed')
        .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime()),
    [state.tasks]
  );

  const visibleTasks = useMemo(
    () => upcomingTasks.slice(0, taskLimit),
    [upcomingTasks, taskLimit]
  );

  const orderById = useMemo(() => {
    const map = new Map<string, (typeof state.orders)[number]>();
    for (const o of state.orders) {
      map.set(o.id, o);
    }
    return map;
  }, [state.orders]);

  const sortedRetailQueue = useMemo(() => {
    const base = [...state.orders];
    if (orderSort === 'recent') {
      base.sort((a, b) => {
        const tb = new Date(b.createdAt).getTime();
        const ta = new Date(a.createdAt).getTime();
        if (!Number.isNaN(tb) && !Number.isNaN(ta) && tb !== ta) return tb - ta;
        return b.id.localeCompare(a.id);
      });
    } else if (orderSort === 'dueDesc') {
      base.sort(
        (a, b) =>
          Math.max(0, b.totalAmount - b.paidAmount) - Math.max(0, a.totalAmount - a.paidAmount)
      );
    } else if (orderSort === 'stage') {
      const rank: Record<string, number> = {
        'Ready to deliver': 0,
        Processing: 1,
        Received: 2,
        'Not yet received': 3,
        'New order': 4,
        Delivered: 5,
      };
      base.sort((a, b) => (rank[a.stage] ?? 9) - (rank[b.stage] ?? 9));
    }
    return base;
  }, [state.orders, orderSort]);

  const visibleRetailQueue = useMemo(
    () => sortedRetailQueue.slice(0, queueLimit),
    [sortedRetailQueue, queueLimit]
  );

  const corporatePendingSummary = useMemo(
    () =>
      state.corporateCustomers.map((corp) => {
        const moves = state.corporateMovements.filter((m) => m.corporateId === corp.id);
        const totalReceived = moves
          .filter((m) => m.qtyDelta > 0)
          .reduce((s, m) => s + m.qtyDelta, 0);
        const totalDelivered = moves
          .filter((m) => m.qtyDelta < 0)
          .reduce((s, m) => s + Math.abs(m.qtyDelta), 0);
        return {
          corp,
          totalReceived,
          totalDelivered,
          pending: Math.max(0, totalReceived - totalDelivered),
        };
      }),
    [state.corporateCustomers, state.corporateMovements]
  );

  const hasVariance = Math.abs(statements.balanceSheetDiff) > 0.01;
  const nowMs = Date.now();

  if (isLoading) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading dashboard">
        <div className="h-12 rounded-2xl liquid-glass" />
        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3.5">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-24 rounded-2xl liquid-glass"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 h-72 rounded-2xl liquid-glass" />
          <div className="lg:col-span-5 h-72 rounded-2xl liquid-glass" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Page Header & Direct Action Area */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-[#172033] dark:text-slate-100 text-balance">
            Operations &amp; Financial Overview
          </h1>
          <p className="text-xs text-[#718096] dark:text-slate-400 mt-0.5 truncate">
            {state.settings.companyName} · {pendingOrders.length} active retail orders ·{' '}
            {upcomingTasks.length} tasks due
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onNewOrder}
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-[10px] btn-primary whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            New Order
          </button>

          {onOpenQrScan && (
            <button
              type="button"
              onClick={onOpenQrScan}
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-[10px] btn-secondary whitespace-nowrap shrink-0"
            >
              <QrCode className="w-3.5 h-3.5 text-[#1677E8] dark:text-sky-400" />
              QR Scan
            </button>
          )}

          {onOpenQuickPayment && (
            <button
              type="button"
              onClick={onOpenQuickPayment}
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-[10px] btn-secondary whitespace-nowrap shrink-0"
            >
              <Wallet className="w-3.5 h-3.5 text-[#0D9B72] dark:text-emerald-400" />
              Quick Payment
            </button>
          )}

          {onOpenNewTask && (
            <button
              type="button"
              onClick={onOpenNewTask}
              className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-[10px] btn-secondary whitespace-nowrap shrink-0"
            >
              <CalendarClock className="w-3.5 h-3.5 text-[#E99A28] dark:text-amber-400" />
              New Task
            </button>
          )}

          <button
            type="button"
            onClick={() => onNavigate('analytics')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-[10px] btn-secondary whitespace-nowrap shrink-0"
          >
            <TrendingUp className="w-3.5 h-3.5 text-[#1677E8] dark:text-sky-400" />
            Analytics
          </button>
        </div>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="rounded-xl px-4 py-3 bg-rose-50 dark:bg-rose-500/12 border border-rose-200 dark:border-rose-400/30 text-xs font-medium text-[#E5484D] dark:text-rose-300 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {state.openingBalance?.status === 'draft' && (
        <div className="rounded-2xl px-4 py-2.5 liquid-glass flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="inline-flex items-center gap-2 text-[#172033] dark:text-slate-200">
            <Scale className="w-4 h-4 text-[#1677E8] dark:text-sky-400 shrink-0" />
            Opening Balance setup is saved as a draft (as of {state.openingBalance.asOfDate}).
          </span>
          <button
            type="button"
            onClick={() => onNavigate('opening-balance')}
            className="font-semibold text-[#1677E8] dark:text-sky-400 hover:underline whitespace-nowrap min-h-[32px]"
          >
            Resume &amp; Finalize Opening Balance
          </button>
        </div>
      )}

      {lowStockChemicals.length > 0 && (
        <div className="rounded-xl px-4 py-2.5 bg-rose-50/75 dark:bg-rose-500/10 border border-rose-200/80 dark:border-rose-400/25 flex flex-wrap items-center justify-between gap-3 text-xs shadow-2xs">
          <span className="inline-flex items-center gap-2 text-[#172033] dark:text-slate-200">
            <AlertTriangle className="w-4 h-4 text-[#E5484D] dark:text-rose-400 shrink-0" />
            <span>
              <strong className="font-semibold text-[#E5484D] dark:text-rose-300">
                {lowStockChemicals.length} chemical{lowStockChemicals.length === 1 ? '' : 's'}
              </strong>{' '}
              below low-stock threshold (
              {lowStockChemicals
                .slice(0, 3)
                .map((c) => c.name)
                .join(', ')}
              {lowStockChemicals.length > 3 ? ` +${lowStockChemicals.length - 3} more` : ''}).
            </span>
          </span>
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="font-semibold text-[#E5484D] dark:text-rose-300 hover:underline whitespace-nowrap min-h-[32px]"
          >
            Open Chemicals &amp; Inventory
          </button>
        </div>
      )}

      {/* SECTION A: 4 Financial & Operational KPI Cards */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('orders')}
          className="text-left rounded-2xl p-3.5 sm:p-4 liquid-glass hover:border-[#1677E8]/60 dark:hover:border-sky-400/50 hover:-translate-y-0.5 transition-all group min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-medium text-[#718096] dark:text-slate-400 truncate">
              <span className="w-6 h-6 rounded-lg bg-[#1677E8]/12 dark:bg-sky-500/18 text-[#1677E8] dark:text-sky-300 flex items-center justify-center shrink-0">
                <ClipboardList className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Active Orders</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#718096] dark:text-slate-400 group-hover:text-[#1677E8] dark:group-hover:text-sky-300 transition-colors shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-semibold text-[#172033] dark:text-slate-100 mt-2 tabular-nums font-mono truncate">
            {pendingOrders.length}
          </p>
          <p className="text-[11.5px] text-[#718096] dark:text-slate-400 mt-1 truncate tabular-nums">
            {readyOrders.length} ready to deliver · {notReceivedOrders.length} awaiting
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('accounting')}
          className="text-left rounded-2xl p-3.5 sm:p-4 liquid-glass hover:border-[#0D9B72]/60 dark:hover:border-emerald-400/50 hover:-translate-y-0.5 transition-all group min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-medium text-[#718096] dark:text-slate-400 truncate">
              <span className="w-6 h-6 rounded-lg bg-emerald-500/12 dark:bg-emerald-500/18 text-[#0D9B72] dark:text-emerald-300 flex items-center justify-center shrink-0">
                <Wallet className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Cash &amp; Bank</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#718096] dark:text-slate-400 group-hover:text-[#0D9B72] dark:group-hover:text-emerald-300 transition-colors shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-semibold text-[#172033] dark:text-slate-100 mt-2 tabular-nums font-mono truncate">
            {formatMoney(cashAndBank, sym)}
          </p>
          <p className="text-[11.5px] text-[#718096] dark:text-slate-400 mt-1 tabular-nums truncate">
            Customer dues: {formatMoney(retailAR + corpAR, sym)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="text-left rounded-2xl p-3.5 sm:p-4 liquid-glass hover:border-[#1677E8]/60 dark:hover:border-sky-400/50 hover:-translate-y-0.5 transition-all group min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-medium text-[#718096] dark:text-slate-400 truncate">
              <span className="w-6 h-6 rounded-lg bg-amber-50 dark:bg-amber-500/15 text-[#E99A28] dark:text-amber-300 flex items-center justify-center shrink-0">
                <TrendingUp className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Net Profit</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#718096] dark:text-slate-400 group-hover:text-[#1677E8] dark:group-hover:text-sky-300 transition-colors shrink-0" />
          </div>
          <p
            className={`text-xl sm:text-2xl font-semibold mt-2 tabular-nums font-mono truncate ${
              statements.netProfit >= 0
                ? 'text-[#0D9B72] dark:text-emerald-400'
                : 'text-[#E5484D] dark:text-rose-400'
            }`}
          >
            {formatMoney(statements.netProfit, sym)}
          </p>
          <p className="text-[11.5px] text-[#718096] dark:text-slate-400 mt-1 tabular-nums truncate">
            Rev {formatMoney(statements.totalRevenue, sym)} · Exp{' '}
            {formatMoney(statements.totalExpense, sym)}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('analytics')}
          className="text-left rounded-2xl p-3.5 sm:p-4 liquid-glass hover:border-[#1677E8]/60 dark:hover:border-sky-400/50 hover:-translate-y-0.5 transition-all group min-w-0"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-medium text-[#718096] dark:text-slate-400 truncate">
              <span
                className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                  lowStockChemicals.length > 0
                    ? 'bg-rose-50 dark:bg-rose-500/15 text-[#E5484D] dark:text-rose-300'
                    : 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Net Sales</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-[#718096] dark:text-slate-400 group-hover:text-[#1677E8] dark:group-hover:text-sky-300 transition-colors shrink-0" />
          </div>
          <p className="text-xl sm:text-2xl font-semibold text-[#172033] dark:text-slate-100 mt-2 tabular-nums font-mono truncate">
            {formatMoney(totalNetSales, sym)}
          </p>
          <p className="text-[11.5px] mt-1 tabular-nums truncate">
            <span
              className={
                lowStockChemicals.length > 0
                  ? 'text-[#E5484D] dark:text-rose-400 font-semibold'
                  : 'text-[#718096] dark:text-slate-400'
              }
            >
              {lowStockChemicals.length} low-stock alerts
            </span>
            {totalDiscountsTracked > 0 && (
              <span className="text-[#718096] dark:text-slate-400">
                {' '}
                · Disc {formatMoney(totalDiscountsTracked, sym)}
              </span>
            )}
          </p>
        </button>
      </div>

      {/* SECTION B: Balanced Dense Bento Operational Workspace */}
      <div className="bento-dense-grid grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5 items-start">
        {/* LEFT COLUMN: Scheduled Tasks + Active Retail Order Queue */}
        <div className="lg:col-span-7 space-y-4 sm:space-y-5 min-w-0">
          {/* Scheduled Tasks & Delivery Deadlines */}
          <ExpandableHistoryCard
            title="Scheduled Tasks & Delivery Deadlines"
            subtitle="Calendar deadlines, pickup schedules & automated operational reminders"
            icon={<CalendarClock className="w-4 h-4" />}
            countBadge={
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                {upcomingTasks.length} due
              </span>
            }
            headerActions={
              <div className="flex items-center gap-1.5">
                {onOpenNewTask && (
                  <button
                    type="button"
                    onClick={onOpenNewTask}
                    className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-xs font-medium rounded-lg btn-secondary whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Task
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onNavigate('tasks')}
                  className="text-xs font-medium text-[#1677E8] dark:text-sky-400 hover:underline whitespace-nowrap px-1"
                >
                  Calendar
                </button>
              </div>
            }
            maxHeightClass="max-h-[320px]"
            expandLabel="Expand Scheduled Tasks"
            footer={
              upcomingTasks.length > 0 ? (
                <WindowPaginationFooter
                  shownCount={visibleTasks.length}
                  totalCount={upcomingTasks.length}
                  onShowMore={() => setTaskLimit((n) => n + 25)}
                  onShowAll={() => setTaskLimit(upcomingTasks.length)}
                  itemLabel="tasks"
                />
              ) : undefined
            }
            renderExpanded={() =>
              upcomingTasks.length === 0 ? (
                <div className="py-8 px-4 text-center space-y-2">
                  <CalendarClock className="w-6 h-6 text-[#718096] dark:text-slate-400 mx-auto" />
                  <p className="text-xs font-medium text-[#475569] dark:text-slate-300">
                    No pending scheduled tasks.
                  </p>
                </div>
              ) : (
                <table className="w-full text-left border-collapse erp-table">
                  <thead>
                    <tr className="border-b border-[#E5EAF0] dark:border-white/12 text-[11px] font-semibold">
                      <th className="py-2.5 px-4">Task &amp; Details</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Priority</th>
                      <th className="py-2.5 px-3 whitespace-nowrap">Due</th>
                      <th className="py-2.5 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5EAF0] dark:divide-white/10 text-xs">
                    {upcomingTasks.map((task) => {
                      const dueMs = new Date(task.dueAt).getTime();
                      const isOverdue = !Number.isNaN(dueMs) && dueMs < nowMs;
                      const linkedOrder = task.linkedRecordId
                        ? orderById.get(task.linkedRecordId)
                        : undefined;
                      const isUrgent = task.priority === 'Urgent' || task.priority === 'High';
                      return (
                        <tr key={task.id} className={isOverdue ? 'bg-rose-50/45 dark:bg-rose-500/8' : undefined}>
                          <td className="py-2.5 px-4 min-w-[210px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium text-[#172033] dark:text-slate-100">{task.title}</span>
                              {isOverdue && (
                                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-rose-100 dark:bg-rose-500/20 text-[#E5484D] dark:text-rose-300">
                                  Overdue
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#718096] dark:text-slate-400 mt-0.5">
                              {task.category}
                              {linkedOrder ? ` · ${linkedOrder.id} (${linkedOrder.customerName})` : ''}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium ${
                                task.priority === 'Urgent'
                                  ? 'bg-rose-50 dark:bg-rose-500/15 text-[#E5484D] dark:text-rose-300'
                                  : isUrgent
                                    ? 'bg-amber-500/12 dark:bg-amber-500/18 text-[#E99A28] dark:text-amber-300'
                                    : 'liquid-glass-subtle text-[#475569] dark:text-slate-300'
                              }`}
                            >
                              {task.priority}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap font-mono tabular-nums text-[11px] text-[#475569] dark:text-slate-300">
                            {new Date(task.dueAt).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onCompleteTask(task.id)}
                              className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-lg btn-secondary whitespace-nowrap"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#0D9B72] dark:text-emerald-400" />
                              Complete
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )
            }
          >
            {visibleTasks.length === 0 ? (
              <div className="py-8 px-4 text-center space-y-2">
                <CalendarClock className="w-6 h-6 text-[#718096] dark:text-slate-400 mx-auto" />
                <p className="text-xs font-medium text-[#475569] dark:text-slate-300">
                  No pending scheduled tasks.
                </p>
                {onOpenNewTask && (
                  <button
                    type="button"
                    onClick={onOpenNewTask}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg btn-secondary"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Schedule First Task
                  </button>
                )}
              </div>
            ) : (
              <table className="w-full text-left border-collapse erp-table">
                <thead>
                  <tr className="border-b border-[#E5EAF0] dark:border-white/12 text-[11px] font-semibold">
                    <th className="py-2.5 px-4">Task &amp; Details</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Priority</th>
                    <th className="py-2.5 px-3 whitespace-nowrap">Due</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0] dark:divide-white/10 text-xs">
                  {visibleTasks.map((task) => {
                    const dueMs = new Date(task.dueAt).getTime();
                    const isOverdue = !Number.isNaN(dueMs) && dueMs < nowMs;
                    const linkedOrder = task.linkedRecordId
                      ? orderById.get(task.linkedRecordId)
                      : undefined;
                    const orderItemSummary = linkedOrder
                      ? linkedOrder.lines
                          .map((l) => `${l.productName} ×${l.quantityOrdered}`)
                          .slice(0, 2)
                          .join(', ') +
                        (linkedOrder.lines.length > 2
                          ? ` +${linkedOrder.lines.length - 2} more`
                          : '')
                      : '';
                    const isUrgent = task.priority === 'Urgent' || task.priority === 'High';

                    return (
                      <tr
                        key={task.id}
                        className={
                          isOverdue
                            ? 'bg-rose-50/45 dark:bg-rose-500/8'
                            : undefined
                        }
                      >
                        <td className="py-2.5 px-4 min-w-[210px]">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-medium text-[#172033] dark:text-slate-100">
                              {task.title}
                            </span>
                            {isOverdue && (
                              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-rose-100 dark:bg-rose-500/20 text-[#E5484D] dark:text-rose-300">
                                Overdue
                              </span>
                            )}
                            {!isOverdue && task.status === 'In Progress' && (
                              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-sky-100 dark:bg-sky-500/20 text-[#1677E8] dark:text-sky-300">
                                In Progress
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#718096] dark:text-slate-400 mt-0.5">
                            <span>{task.category}</span>
                            {linkedOrder ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenOrder
                                      ? onOpenOrder(linkedOrder.id)
                                      : onNavigate('orders')
                                  }
                                  className="font-mono font-medium text-[#1677E8] dark:text-sky-400 hover:underline"
                                >
                                  {linkedOrder.id}
                                </button>
                                <span aria-hidden="true">·</span>
                                <span className="text-[#475569] dark:text-slate-300">
                                  {linkedOrder.customerName}
                                </span>
                                {orderItemSummary && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate max-w-[180px]">
                                      {orderItemSummary}
                                    </span>
                                  </>
                                )}
                              </>
                            ) : (
                              <>
                                {task.linkedRecordId && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono">{task.linkedRecordId}</span>
                                  </>
                                )}
                                {task.description && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate max-w-[240px]">
                                      {task.description}
                                    </span>
                                  </>
                                )}
                              </>
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium ${
                              task.priority === 'Urgent'
                                ? 'bg-rose-50 dark:bg-rose-500/15 text-[#E5484D] dark:text-rose-300'
                                : isUrgent
                                  ? 'bg-amber-500/12 dark:bg-amber-500/18 text-[#E99A28] dark:text-amber-300'
                                  : 'liquid-glass-subtle text-[#475569] dark:text-slate-300'
                            }`}
                          >
                            {task.priority}
                          </span>
                        </td>

                        <td
                          className={`py-2.5 px-3 whitespace-nowrap font-mono tabular-nums text-[11px] ${
                            isOverdue
                              ? 'text-[#E5484D] dark:text-rose-400 font-semibold'
                              : 'text-[#475569] dark:text-slate-300'
                          }`}
                        >
                          {new Date(task.dueAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </td>

                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onCompleteTask(task.id)}
                            className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-lg btn-secondary whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-[#0D9B72] dark:text-emerald-400" />
                            Complete
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </ExpandableHistoryCard>

          {/* Active Retail Order Queue */}
          <ExpandableHistoryCard
            title="Active Retail Order Queue"
            subtitle="Click any order to open details, receipt status, and payment collection"
            icon={<ClipboardList className="w-4 h-4" />}
            countBadge={
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                {sortedRetailQueue.length} orders
              </span>
            }
            headerActions={
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    setOrderSort((prev) =>
                      prev === 'recent' ? 'dueDesc' : prev === 'dueDesc' ? 'stage' : 'recent'
                    )
                  }
                  className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-lg btn-secondary whitespace-nowrap"
                  title="Cycle table sort order"
                >
                  <ArrowDownUp className="w-3 h-3" />
                  {orderSort === 'recent'
                    ? 'Recent'
                    : orderSort === 'dueDesc'
                      ? 'Highest Due'
                      : 'Stage'}
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('orders')}
                  className="text-xs font-medium text-[#1677E8] dark:text-sky-400 hover:underline whitespace-nowrap px-1"
                >
                  All
                </button>
              </div>
            }
            maxHeightClass="max-h-[340px]"
            expandLabel="Expand Retail Order Queue"
            footer={
              sortedRetailQueue.length > 0 ? (
                <WindowPaginationFooter
                  shownCount={visibleRetailQueue.length}
                  totalCount={sortedRetailQueue.length}
                  onShowMore={() => setQueueLimit((n) => n + 25)}
                  onShowAll={() => setQueueLimit(sortedRetailQueue.length)}
                  itemLabel="orders"
                />
              ) : undefined
            }
            renderExpanded={() => (
              <table className="w-full text-left border-collapse erp-table">
                <thead>
                  <tr className="border-b border-[#E5EAF0] dark:border-white/12 text-[11px] font-semibold">
                    <th className="py-2.5 px-4">Order</th>
                    <th className="py-2.5 px-3">Customer</th>
                    <th className="py-2.5 px-3">Stage</th>
                    <th className="py-2.5 px-3">Delivery</th>
                    <th className="py-2.5 px-4 text-right">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5EAF0] dark:divide-white/10 text-xs">
                  {sortedRetailQueue.map((o) => {
                    const due = Math.max(0, o.totalAmount - o.paidAmount);
                    const openExceptions = o.exceptions.filter((ex) => !ex.resolved).length;
                    return (
                      <tr
                        key={o.id}
                        onClick={() =>
                          onOpenOrder ? onOpenOrder(o.id) : onNavigate('orders')
                        }
                        className="cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono font-medium text-[#1677E8] dark:text-sky-300 whitespace-nowrap">
                          {o.id}
                        </td>
                        <td className="py-2.5 px-3 text-[#172033] dark:text-slate-200 whitespace-nowrap">
                          <span className="font-medium">{o.customerName}</span>
                          {!o.physicallyReceived && (
                            <span className="ml-1.5 text-[10.5px] text-[#E99A28] dark:text-amber-300">
                              · Awaiting intake
                            </span>
                          )}
                          {openExceptions > 0 && (
                            <span className="ml-1.5 text-[10.5px] text-[#E5484D] dark:text-rose-400">
                              · {openExceptions} issue
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className={getOrderStageBadgeStyle(o.stage, theme)}>
                            {o.stage}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[#718096] dark:text-slate-400 whitespace-nowrap">
                          {o.deliveryOptionName}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap font-medium ${
                            due > 0.01
                              ? 'text-[#172033] dark:text-slate-100'
                              : 'text-[#0D9B72] dark:text-emerald-400'
                          }`}
                        >
                          {due > 0.01 ? formatMoney(due, sym) : 'Paid'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          >
            <table className="w-full text-left border-collapse erp-table">
              <thead>
                <tr className="border-b border-[#E5EAF0] dark:border-white/12 text-[11px] font-semibold">
                  <th className="py-2.5 px-4">Order</th>
                  <th className="py-2.5 px-3">Customer</th>
                  <th className="py-2.5 px-3">Stage</th>
                  <th className="py-2.5 px-3">Delivery</th>
                  <th className="py-2.5 px-4 text-right">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5EAF0] dark:divide-white/10 text-xs">
                {visibleRetailQueue.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-8 px-4 text-center space-y-2">
                      <p className="text-xs text-[#718096] dark:text-slate-400">
                        No retail orders yet. Create an order to start tracking intake and deliveries.
                      </p>
                      <button
                        type="button"
                        onClick={onNewOrder}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg btn-primary"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        New Order
                      </button>
                    </td>
                  </tr>
                ) : (
                  visibleRetailQueue.map((o) => {
                    const due = Math.max(0, o.totalAmount - o.paidAmount);
                    const openExceptions = o.exceptions.filter((ex) => !ex.resolved).length;
                    return (
                      <tr
                        key={o.id}
                        onClick={() =>
                          onOpenOrder ? onOpenOrder(o.id) : onNavigate('orders')
                        }
                        className="cursor-pointer transition-colors"
                        title={`Open order ${o.id}`}
                      >
                        <td className="py-2.5 px-4 font-mono font-medium text-[#1677E8] dark:text-sky-300 whitespace-nowrap">
                          {o.id}
                        </td>
                        <td className="py-2.5 px-3 text-[#172033] dark:text-slate-200 whitespace-nowrap">
                          <span className="font-medium">{o.customerName}</span>
                          {!o.physicallyReceived && (
                            <span className="ml-1.5 text-[10.5px] text-[#E99A28] dark:text-amber-300">
                              · Awaiting intake
                            </span>
                          )}
                          {openExceptions > 0 && (
                            <span className="ml-1.5 text-[10.5px] text-[#E5484D] dark:text-rose-400">
                              · {openExceptions} issue
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span className={getOrderStageBadgeStyle(o.stage, theme)}>
                            {o.stage}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-[#718096] dark:text-slate-400 whitespace-nowrap">
                          {o.deliveryOptionName}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap font-medium ${
                            due > 0.01
                              ? 'text-[#172033] dark:text-slate-100'
                              : 'text-[#0D9B72] dark:text-emerald-400'
                          }`}
                        >
                          {due > 0.01 ? formatMoney(due, sym) : 'Paid'}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </ExpandableHistoryCard>
        </div>

        {/* RIGHT COLUMN: Corporate Linen Balances + Double-Entry Balance Check */}
        <div className="lg:col-span-5 space-y-4 sm:space-y-5 min-w-0">
          {/* Corporate Linen Balances */}
          <ExpandableHistoryCard
            title="Corporate Linen Balances"
            subtitle="Physical linen movements, pending pieces & receivable balances"
            icon={<Building2 className="w-4 h-4" />}
            countBadge={
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                {corporatePendingSummary.length} accounts
              </span>
            }
            headerActions={
              <button
                type="button"
                onClick={() => onNavigate('corporate')}
                className="text-xs font-medium text-[#1677E8] dark:text-sky-400 hover:underline whitespace-nowrap"
              >
                Open Corporate
              </button>
            }
            maxHeightClass="max-h-[340px]"
            expandLabel="Expand Corporate Linen Balances"
            footer={
              corporatePendingSummary.length > 0 ? (
                <WindowPaginationFooter
                  shownCount={Math.min(corpLimit, corporatePendingSummary.length)}
                  totalCount={corporatePendingSummary.length}
                  onShowMore={() => setCorpLimit((n) => n + 25)}
                  onShowAll={() => setCorpLimit(corporatePendingSummary.length)}
                  itemLabel="corporate accounts"
                />
              ) : undefined
            }
            renderExpanded={() => (
              <div className="divide-y divide-[#E5EAF0] dark:divide-white/10">
                {corporatePendingSummary.map(
                  ({ corp, totalReceived, totalDelivered, pending }, idx) => {
                    const brandColor = getCorporateBrandColor(idx, corp.brandColor);
                    return (
                      <button
                        key={corp.id}
                        type="button"
                        onClick={() =>
                          onOpenCorporate
                            ? onOpenCorporate(corp.id)
                            : onNavigate('corporate')
                        }
                        className="w-full text-left px-4 sm:px-5 py-3 hover:bg-white/30 dark:hover:bg-white/[0.06] transition-colors flex items-center justify-between gap-3 group"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0 inline-block"
                              style={{ backgroundColor: brandColor }}
                            />
                            <span className="text-xs sm:text-sm font-semibold text-[#172033] dark:text-slate-100 truncate group-hover:text-[#1677E8] dark:group-hover:text-sky-300 transition-colors">
                              {corp.name}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#718096] dark:text-slate-400 mt-1 tabular-nums">
                            <span>Recv {totalReceived}</span>
                            <span aria-hidden="true">·</span>
                            <span>Deliv {totalDelivered}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-[#172033] dark:text-slate-200">
                              {pending} pcs pending
                            </span>
                          </div>
                        </div>

                        <div className="text-right shrink-0 tabular-nums">
                          <p className="text-xs sm:text-sm font-mono font-semibold text-[#172033] dark:text-slate-100">
                            {formatMoney(corp.outstandingBalance, sym)}
                          </p>
                          <p className="text-[10.5px] font-medium mt-0.5" style={{ color: brandColor }}>
                            {corp.billingBasis}
                          </p>
                        </div>
                      </button>
                    );
                  }
                )}
              </div>
            )}
          >
            {corporatePendingSummary.length === 0 ? (
              <div className="py-8 px-4 text-center space-y-2">
                <Building2 className="w-6 h-6 text-[#718096] dark:text-slate-400 mx-auto" />
                <p className="text-xs text-[#718096] dark:text-slate-400">
                  No corporate accounts added yet.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('corporate')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg btn-secondary"
                >
                  Open Corporate Setup
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#E5EAF0] dark:divide-white/10">
                {corporatePendingSummary.slice(0, corpLimit).map(
                  ({ corp, totalReceived, totalDelivered, pending }, idx) => {
                    const brandColor = getCorporateBrandColor(idx, corp.brandColor);
                    return (
                      <button
                        key={corp.id}
                        type="button"
                        onClick={() =>
                          onOpenCorporate
                            ? onOpenCorporate(corp.id)
                            : onNavigate('corporate')
                        }
                        className="w-full text-left px-4 sm:px-5 py-3 hover:bg-white/30 dark:hover:bg-white/[0.06] transition-colors flex items-center justify-between gap-3 group"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="w-2.5 h-2.5 rounded-xs shrink-0 inline-block"
                              style={{ backgroundColor: brandColor }}
                            />
                            <span className="text-xs sm:text-sm font-semibold text-[#172033] dark:text-slate-100 truncate group-hover:text-[#1677E8] dark:group-hover:text-sky-300 transition-colors">
                              {corp.name}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#718096] dark:text-slate-400 mt-1 tabular-nums">
                            <span>Recv {totalReceived}</span>
                            <span aria-hidden="true">·</span>
                            <span>Deliv {totalDelivered}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-semibold text-[#172033] dark:text-slate-200">
                              {pending} pcs pending
                            </span>
                          </div>
                        </div>

                        <div className="text-right shrink-0 tabular-nums">
                          <p className="text-xs sm:text-sm font-mono font-semibold text-[#172033] dark:text-slate-100">
                            {formatMoney(corp.outstandingBalance, sym)}
                          </p>
                          <p className="text-[10.5px] font-medium mt-0.5" style={{ color: brandColor }}>
                            {corp.billingBasis}
                          </p>
                        </div>
                      </button>
                    );
                  }
                )}
              </div>
            )}
          </ExpandableHistoryCard>

          {/* Double-Entry Balance Check */}
          <section className="rounded-2xl liquid-glass overflow-hidden">
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3.5 border-b border-slate-200/60 dark:border-white/12">
              <div>
                <h2 className="text-sm font-semibold text-[#172033] dark:text-slate-100">
                  Double-Entry Balance Check
                </h2>
                <p className="text-xs text-[#718096] dark:text-slate-400 mt-0.5">
                  Live Trial Balance &amp; Operating Health
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('accounting')}
                className="text-xs font-medium text-[#1677E8] dark:text-sky-400 hover:underline whitespace-nowrap shrink-0 min-h-[32px]"
              >
                Ledger
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#718096] dark:text-slate-400">Total Assets</span>
                <span className="font-mono tabular-nums font-semibold text-[#172033] dark:text-slate-100">
                  {formatMoney(statements.totalAssets, sym)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#718096] dark:text-slate-400">Total Liabilities</span>
                <span className="font-mono tabular-nums font-medium text-[#172033] dark:text-slate-200">
                  {formatMoney(statements.totalLiabilities, sym)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#718096] dark:text-slate-400">
                  Total Equity (incl. Net Profit)
                </span>
                <span className="font-mono tabular-nums font-medium text-[#172033] dark:text-slate-200">
                  {formatMoney(statements.totalEquityWithProfit, sym)}
                </span>
              </div>

              <div className="pt-2.5 border-t border-[#E5EAF0] dark:border-white/12 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#718096] dark:text-slate-400">Ledger Collections</span>
                  <span className="font-mono tabular-nums text-[#172033] dark:text-slate-200">
                    {formatMoney(totalCollections, sym)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#718096] dark:text-slate-400">Logged Expenses</span>
                  <span className="font-mono tabular-nums text-[#172033] dark:text-slate-200">
                    {formatMoney(totalExpenses, sym)}
                  </span>
                </div>
              </div>

              <div
                className={`mt-2 px-3 py-2.5 rounded-lg border flex items-center justify-between font-medium ${
                  hasVariance
                    ? 'bg-rose-50 dark:bg-rose-500/12 border-rose-200 dark:border-rose-400/30 text-[#E5484D] dark:text-rose-300'
                    : 'bg-emerald-50/70 dark:bg-emerald-500/12 border-emerald-200/80 dark:border-emerald-400/25 text-[#0D9B72] dark:text-emerald-300'
                }`}
              >
                <span className="inline-flex items-center gap-1.5">
                  {hasVariance ? (
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                  Balance Sheet Variance
                </span>
                <span className="font-mono tabular-nums font-semibold">
                  {formatMoney(statements.balanceSheetDiff, sym)}
                </span>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
