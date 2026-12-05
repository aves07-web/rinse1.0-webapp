import {
  AlertTriangle,
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  PackageCheck,
  Plus,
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

interface DashboardViewProps {
  state: ErpState;
  onNavigate: (section: string) => void;
  onNewOrder: () => void;
  onCompleteTask: (taskId: string) => void;
}

export function DashboardView({
  state,
  onNavigate,
  onNewOrder,
  onCompleteTask,
}: DashboardViewProps) {
  const sym = state.settings.currencySymbol;
  const theme = state.settings.appearanceTheme || 'colorful';
  const statements = computeFinancialStatements(state.accounts);

  const pendingOrders = state.orders.filter((o) => o.stage !== 'Delivered');
  const readyOrders = state.orders.filter((o) => o.stage === 'Ready to deliver');
  const notReceivedOrders = state.orders.filter((o) => !o.physicallyReceived);

  const operationalOrders = state.orders.filter((o) => !o.isOpening);
  const standaloneOperationalInvoices = state.invoices.filter((inv) => !inv.isOpening && !inv.orderId);
  const totalNetSales =
    operationalOrders.reduce((s, o) => s + computeOrderMetrics(o).netSales, 0) +
    standaloneOperationalInvoices.reduce((s, inv) => s + computeInvoiceMetrics(inv).netSales, 0);
  const totalDiscountsTracked =
    operationalOrders.reduce((s, o) => s + computeOrderMetrics(o).totalDiscount, 0) +
    standaloneOperationalInvoices.reduce(
      (s, inv) => s + computeInvoiceMetrics(inv).totalDiscount,
      0
    );
  const totalCollections = operationalOrders.reduce((s, o) => s + o.paidAmount, 0);
  const totalExpenses = state.expenses
    .filter((e) => !e.isOpening)
    .reduce((s, e) => s + e.amount, 0);

  const moneyAccounts = getMoneySourceAccounts(state.accounts);
  const cashAndBank = moneyAccounts.reduce((s, a) => s + a.balance, 0);

  const retailAR = state.accounts.find((a) => a.code === '1100')?.balance || 0;
  const corpAR = state.accounts.find((a) => a.code === '1110')?.balance || 0;

  const lowStockChemicals = state.chemicals.filter((c) => c.currentQty <= c.lowStockThreshold);
  const upcomingTasks = [...state.tasks]
    .filter((t) => t.status !== 'Completed')
    .sort((a, b) => new Date(a.dueAt).getTime() - new Date(b.dueAt).getTime())
    .slice(0, 5);

  const corporatePendingSummary = state.corporateCustomers.map((corp) => {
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
  });

  return (
    <div className="space-y-3.5 sm:space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
            Operations &amp; Financial Overview
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            {state.settings.companyName} · {pendingOrders.length} active retail orders ·{' '}
            {upcomingTasks.length} tasks due
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={() => onNavigate('analytics')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl bg-white/80 dark:bg-[#161B26]/85 border border-slate-200/80 dark:border-white/14 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#1e293b] hover:border-[#0071E3] hover:text-[#0071E3] dark:hover:text-[#38BDF8] transition-all active:scale-[0.97] whitespace-nowrap"
          >
            <TrendingUp className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#38BDF8]" />
            Analytics
          </button>
          <button
            onClick={() => onNavigate('tasks')}
            className="inline-flex items-center justify-center min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-xl bg-white/80 dark:bg-[#161B26]/85 border border-slate-200/80 dark:border-white/14 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#1e293b] transition-all active:scale-[0.97] whitespace-nowrap"
          >
            Tasks
          </button>
          <button
            onClick={onNewOrder}
            className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 py-1.5 text-xs font-semibold rounded-xl btn-primary transition-all active:scale-[0.97] whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            New Order
          </button>
        </div>
      </div>

      {state.openingBalance?.status === 'draft' && (
        <div className="liquid-glass rounded-2xl px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-200">
            <Scale className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
            Opening Balance setup is saved as a draft (as of {state.openingBalance.asOfDate}).
          </span>
          <button
            onClick={() => onNavigate('opening-balance')}
            className="font-semibold text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap min-h-[36px]"
          >
            Resume &amp; Finalize Opening Balance
          </button>
        </div>
      )}

      {/* 4-Column KPI Drill-Down Strip (Compact 2x2 Mobile Grid) */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3.5">
        <button
          onClick={() => onNavigate('orders')}
          className={`text-left rounded-2xl p-2.5 sm:p-4 border-l-4 transition-all active:scale-[0.99] group backdrop-blur-xl shadow-xs min-w-0 ${
            theme === 'calm'
              ? 'bg-sky-50/65 dark:bg-sky-500/12 border border-sky-200/70 dark:border-sky-400/25 border-l-sky-500 hover:bg-sky-50/85 dark:hover:bg-sky-500/18'
              : theme === 'classic-blue'
              ? 'bg-blue-50/70 dark:bg-blue-500/12 border border-blue-200/80 dark:border-blue-400/25 border-l-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/18'
              : 'bg-blue-50/75 dark:bg-sky-500/12 border border-blue-200/80 dark:border-sky-400/25 border-l-[#0071E3] hover:bg-blue-50 dark:hover:bg-sky-500/18'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-blue-900 dark:text-sky-200 truncate">
              <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-blue-100 dark:bg-sky-500/25 text-[#0071E3] dark:text-sky-300 flex items-center justify-center shrink-0">
                <ClipboardList className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Active Orders</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-blue-400 dark:text-sky-400 group-hover:text-[#0071E3] dark:group-hover:text-sky-200 transition-colors shrink-0" />
          </div>
          <p className="text-lg sm:text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1.5 sm:mt-2 tabular-nums font-mono truncate">
            {pendingOrders.length}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 truncate">
            {readyOrders.length} ready · {notReceivedOrders.length} awaiting
          </p>
        </button>

        <button
          onClick={() => onNavigate('accounting')}
          className={`text-left rounded-2xl p-2.5 sm:p-4 border-l-4 transition-all active:scale-[0.99] group backdrop-blur-xl shadow-xs min-w-0 ${
            theme === 'calm'
              ? 'bg-emerald-50/60 dark:bg-emerald-500/12 border border-emerald-200/70 dark:border-emerald-400/25 border-l-emerald-500 hover:bg-emerald-50/85 dark:hover:bg-emerald-500/18'
              : theme === 'classic-blue'
              ? 'bg-sky-50/70 dark:bg-emerald-500/12 border border-sky-200/80 dark:border-emerald-400/25 border-l-sky-600 hover:bg-sky-50 dark:hover:bg-emerald-500/18'
              : 'bg-emerald-50/75 dark:bg-emerald-500/12 border border-emerald-200/80 dark:border-emerald-400/25 border-l-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-500/18'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-emerald-950 dark:text-emerald-200 truncate">
              <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-emerald-100 dark:bg-emerald-500/25 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                <Wallet className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Cash &amp; Bank</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400 group-hover:text-emerald-700 dark:group-hover:text-emerald-200 transition-colors shrink-0" />
          </div>
          <p className="text-lg sm:text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1.5 sm:mt-2 tabular-nums font-mono truncate">
            {formatMoney(cashAndBank, sym)}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums truncate">
            Due: {formatMoney(retailAR + corpAR, sym)}
          </p>
        </button>

        <button
          onClick={() => onNavigate('reports')}
          className={`text-left rounded-2xl p-2.5 sm:p-4 border-l-4 transition-all active:scale-[0.99] group backdrop-blur-xl shadow-xs min-w-0 ${
            theme === 'calm'
              ? 'bg-amber-50/55 dark:bg-amber-500/12 border border-amber-200/70 dark:border-amber-400/25 border-l-amber-500 hover:bg-amber-50/80 dark:hover:bg-amber-500/18'
              : theme === 'classic-blue'
              ? 'bg-indigo-50/65 dark:bg-indigo-500/12 border border-indigo-200/80 dark:border-indigo-400/25 border-l-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-500/18'
              : 'bg-orange-50/75 dark:bg-amber-500/12 border border-orange-200/80 dark:border-amber-400/25 border-l-orange-500 hover:bg-orange-50 dark:hover:bg-amber-500/18'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-orange-950 dark:text-amber-200 truncate">
              <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-lg bg-orange-100 dark:bg-amber-500/25 text-orange-600 dark:text-amber-300 flex items-center justify-center shrink-0">
                <TrendingUp className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Net Profit</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-orange-400 dark:text-amber-400 group-hover:text-orange-600 dark:group-hover:text-amber-200 transition-colors shrink-0" />
          </div>
          <p
            className={`text-lg sm:text-2xl font-semibold mt-1.5 sm:mt-2 tabular-nums font-mono truncate ${
              statements.netProfit >= 0
                ? 'text-emerald-700 dark:text-emerald-300'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {formatMoney(statements.netProfit, sym)}
          </p>
          <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums truncate">
            Rev {formatMoney(statements.totalRevenue, sym)} · Exp {formatMoney(statements.totalExpense, sym)}
          </p>
        </button>

        <button
          onClick={() => onNavigate('inventory')}
          className={`text-left rounded-2xl p-2.5 sm:p-4 border-l-4 transition-all active:scale-[0.99] group backdrop-blur-xl shadow-xs min-w-0 ${
            theme === 'calm'
              ? 'bg-purple-50/55 dark:bg-purple-500/12 border border-purple-200/70 dark:border-purple-400/25 border-l-purple-500 hover:bg-purple-50/80 dark:hover:bg-purple-500/18'
              : theme === 'classic-blue'
              ? 'bg-slate-50/75 dark:bg-indigo-500/12 border border-slate-200/80 dark:border-indigo-400/25 border-l-blue-700 hover:bg-slate-100/80 dark:hover:bg-indigo-500/18'
              : 'bg-purple-50/75 dark:bg-purple-500/12 border border-purple-200/80 dark:border-purple-400/25 border-l-purple-600 hover:bg-purple-50 dark:hover:bg-purple-500/18'
          }`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="inline-flex items-center gap-1.5 text-[11px] sm:text-xs font-semibold text-purple-950 dark:text-purple-200 truncate">
              <span
                className={`w-6 h-6 sm:w-7 sm:h-7 rounded-lg flex items-center justify-center shrink-0 ${
                  lowStockChemicals.length > 0
                    ? 'bg-red-100 dark:bg-red-500/25 text-red-600 dark:text-red-300'
                    : 'bg-purple-100 dark:bg-purple-500/25 text-purple-700 dark:text-purple-300'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
              </span>
              <span className="truncate">Net Sales</span>
            </span>
            <ArrowUpRight className="w-3.5 h-3.5 text-purple-400 group-hover:text-purple-700 dark:group-hover:text-purple-200 transition-colors shrink-0" />
          </div>
          <p className="text-lg sm:text-2xl font-semibold text-slate-900 dark:text-slate-100 mt-1.5 sm:mt-2 tabular-nums font-mono truncate">
            {formatMoney(totalNetSales, sym)}
          </p>
          <p className="text-[11px] mt-0.5 tabular-nums truncate">
            <span
              className={
                lowStockChemicals.length > 0
                  ? 'text-red-600 dark:text-red-400 font-semibold'
                  : 'text-slate-600 dark:text-slate-300'
              }
            >
              {lowStockChemicals.length} low-stock
            </span>
            {totalDiscountsTracked > 0 && (
              <span className="text-slate-500 dark:text-slate-400">
                {' '}
                · Disc {formatMoney(totalDiscountsTracked, sym)}
              </span>
            )}
          </p>
        </button>
      </div>

      {/* Main 2-Column Analytical & Task Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5 items-start">
        {/* Left 7 Columns: Tasks + Active Orders */}
        <div className="lg:col-span-7 space-y-3.5 sm:space-y-5">
          <div className="liquid-glass rounded-2xl p-3.5 sm:p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/12">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Scheduled Tasks &amp; Delivery Deadlines
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Synchronized with Calendar API feed and automated reminder rules
                </p>
              </div>
              <button
                onClick={() => onNavigate('tasks')}
                className="text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap shrink-0 min-h-[36px]"
              >
                View Calendar
              </button>
            </div>

            {upcomingTasks.length === 0 ? (
              <div className="py-8 text-center">
                <CalendarClock className="w-6 h-6 text-slate-400 dark:text-slate-400 mx-auto mb-2" />
                <p className="text-sm text-slate-600 dark:text-slate-400">No pending scheduled tasks.</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-200/60 dark:divide-white/10 mt-2">
                {upcomingTasks.map((task) => {
                  const isUrgent = task.priority === 'Urgent' || task.priority === 'High';
                  return (
                    <div key={task.id} className="py-3.5 flex items-start justify-between gap-3 sm:gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                          <span
                            className={
                              isUrgent
                                ? 'text-amber-600 dark:text-amber-400 font-semibold'
                                : 'text-slate-600 dark:text-slate-300 font-medium'
                            }
                          >
                            {task.priority}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{task.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums font-mono">
                            {new Date(task.dueAt).toLocaleString([], {
                              month: 'short',
                              day: 'numeric',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 mt-1">{task.title}</p>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">{task.description}</p>
                      </div>
                      <button
                        onClick={() => onCompleteTask(task.id)}
                        className="inline-flex items-center gap-1 min-h-[40px] sm:min-h-[34px] px-3 py-1.5 text-xs font-medium rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-700 dark:text-slate-200 hover:border-[#0071E3] hover:text-[#0071E3] dark:hover:text-[#38BDF8] transition-all active:scale-[0.97] whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Complete
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="liquid-glass rounded-2xl p-3.5 sm:p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/12">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Active Retail Order Queue</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Physical receipt, washing stage, and partial delivery status
                </p>
              </div>
              <button
                onClick={() => onNavigate('orders')}
                className="text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap shrink-0 min-h-[36px]"
              >
                Manage Orders
              </button>
            </div>

            <div className="overflow-x-auto mt-2 -mx-1 px-1">
              <table className="w-full text-left border-collapse erp-table">
                <thead>
                  <tr className="border-b border-slate-200/70 dark:border-white/12 text-[11px] font-semibold">
                    <th className="py-2 px-2.5">Order</th>
                    <th className="py-2 px-2.5">Customer</th>
                    <th className="py-2 px-2.5">Stage</th>
                    <th className="py-2 px-2.5">Delivery</th>
                    <th className="py-2 px-2.5 text-right">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/10 text-xs">
                  {state.orders.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-xs text-slate-400 dark:text-slate-400">
                        No retail orders yet. Tap &ldquo;+ Order&rdquo; to start.
                      </td>
                    </tr>
                  ) : (
                    state.orders.slice(0, 6).map((o) => {
                      const due = Math.max(0, o.totalAmount - o.paidAmount);
                      return (
                        <tr key={o.id}>
                          <td className="py-2.5 px-2.5 font-mono font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {o.id}
                          </td>
                          <td className="py-2.5 px-2.5 text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {o.customerName}
                          </td>
                          <td className="py-2.5 px-2.5 whitespace-nowrap">
                            <span className={getOrderStageBadgeStyle(o.stage, theme)}>{o.stage}</span>
                          </td>
                          <td className="py-2.5 px-2.5 text-slate-500 dark:text-slate-400 whitespace-nowrap">
                            {o.deliveryOptionName}
                          </td>
                          <td className="py-2.5 px-2.5 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                            {formatMoney(due, sym)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Right 5 Columns: Corporate Linen Summary + Financial Position */}
        <div className="lg:col-span-5 space-y-3.5 sm:space-y-5">
          <div className="liquid-glass rounded-2xl p-3.5 sm:p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/12">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Corporate Linen Balances</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Private catalogues &amp; physical movement tracking
                </p>
              </div>
              <button
                onClick={() => onNavigate('corporate')}
                className="text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap shrink-0 min-h-[36px]"
              >
                Open Corporate
              </button>
            </div>

            <div className="divide-y divide-slate-200/60 dark:divide-white/10 mt-2">
              {corporatePendingSummary.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400 dark:text-slate-400">
                  No corporate accounts added yet.
                </p>
              ) : (
                corporatePendingSummary.map(({ corp, totalReceived, totalDelivered, pending }, idx) => {
                  const brandColor = getCorporateBrandColor(idx, corp.brandColor);
                  return (
                    <div key={corp.id} className="py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-sm shrink-0 inline-block"
                            style={{ backgroundColor: brandColor }}
                          />
                          {corp.name}
                        </p>
                        <span className="text-xs font-medium" style={{ color: brandColor }}>
                          {corp.billingBasis}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
                        <span>
                          Recv {totalReceived} · Deliv {totalDelivered} ·{' '}
                          <strong className="text-slate-800 dark:text-slate-200">{pending} pcs pending</strong>
                        </span>
                        <span className="font-mono text-slate-900 dark:text-slate-100 font-medium">
                          Due {formatMoney(corp.outstandingBalance, sym)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="liquid-glass rounded-2xl p-3.5 sm:p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/12">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Double-Entry Balance Check</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Live Trial Balance &amp; Operating Position
                </p>
              </div>
              <button
                onClick={() => onNavigate('accounting')}
                className="text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline whitespace-nowrap shrink-0 min-h-[36px]"
              >
                Ledger
              </button>
            </div>

            <div className="space-y-3 mt-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Total Assets</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                  {formatMoney(statements.totalAssets, sym)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Total Liabilities</span>
                <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                  {formatMoney(statements.totalLiabilities, sym)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">Total Equity (incl. Net Profit)</span>
                <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-200">
                  {formatMoney(statements.totalEquityWithProfit, sym)}
                </span>
              </div>
              <div className="pt-3 border-t border-slate-200/70 dark:border-white/12 flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-400">Ledger Collections / Logged Expenses</span>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                  {formatMoney(totalCollections, sym)} / {formatMoney(totalExpenses, sym)}
                </span>
              </div>
              <div className="flex items-center justify-between text-emerald-700 dark:text-emerald-400 font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <PackageCheck className="w-3.5 h-3.5" />
                  Balance Sheet Variance
                </span>
                <span className="font-mono tabular-nums">{formatMoney(statements.balanceSheetDiff, sym)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
