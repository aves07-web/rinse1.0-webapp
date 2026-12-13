import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as echarts from 'echarts';
import {
  ArrowUpRight,
  BarChart2,
  BookOpen,
  CandlestickChart,
  Download,
  FileSpreadsheet,
  Filter,
  PieChart as PieChartIcon,
  RotateCcw,
  Wallet,
  X,
} from 'lucide-react';
import { CorporateCustomer, ErpState, NavSection } from '../types/erp';
import {
  computeInvoiceMetrics,
  computeOrderMetrics,
  computePeriodProfitAndLoss,
  extractLocalDateKey,
  formatMoney,
  getMoneySourceAccounts,
  isDateKeyInRange,
} from '../utils/accounting';
import { getCorporateBrandColor } from '../utils/migration';
import { useScrollMetrics } from '../hooks/useScrollMetrics';
import { SlidingTabs } from './SlidingTabs';
import { LiquidGlassSelect } from './LiquidGlassSelect';
import { MobileSheetDragBar } from './MobileSheetDragBar';
import { useBottomSheetPull } from '../hooks/useBottomSheetPull';

interface AnalyticsViewProps {
  state: ErpState;
  canExportReports?: boolean;
  isDarkMode?: boolean;
  onNavigate?: (
    section: NavSection,
    options?: { accountingTab?: 'statements' | 'journals' | 'drawCashIn' | 'coa' }
  ) => void;
}

type GroupingMode = 'Daily' | 'Weekly' | 'Monthly' | 'Yearly';
type DatePreset = 'Today' | 'Weekly' | 'Monthly' | 'Yearly' | 'Custom';
type HistogramTab = 'orderValue' | 'dailySales' | 'itemsPerOrder' | 'hourOfDay';

function toDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getBucketKey(isoDate: string, mode: GroupingMode): string {
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return isoDate.slice(0, 10);
  if (mode === 'Daily') return toDateStr(d);
  if (mode === 'Weekly') {
    const copy = new Date(d);
    const day = copy.getDay();
    const diff = copy.getDate() - day + (day === 0 ? -6 : 1);
    copy.setDate(diff);
    return `Wk ${toDateStr(copy)}`;
  }
  if (mode === 'Monthly') {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }
  return String(d.getFullYear());
}

function generatePeriodKeys(fromDate: string, toDate: string, mode: GroupingMode): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const start = new Date(`${fromDate}T00:00:00`);
  const end = new Date(`${toDate}T23:59:59`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return keys;

  const cursor = new Date(start);
  let guard = 0;
  while (cursor <= end && guard < 1500) {
    const k = getBucketKey(cursor.toISOString(), mode);
    if (!seen.has(k)) {
      seen.add(k);
      keys.push(k);
    }
    cursor.setDate(cursor.getDate() + 1);
    guard += 1;
  }
  return keys;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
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
}

interface EChartBoxProps {
  option: echarts.EChartsOption;
  height?: number;
  onInit?: (instance: echarts.ECharts) => void;
  onChartClick?: (params: unknown) => void;
}

function EChartBox({ option, height = 310, onInit, onChartClick }: EChartBoxProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let chart: echarts.ECharts | null = null;
    let ro: ResizeObserver | null = null;
    try {
      chart = echarts.init(el);
      chartRef.current = chart;
      onInit?.(chart);

      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => {
          chart?.resize();
        });
        ro.observe(el);
      }
    } catch (err) {
      console.error('Chart initialization failed:', err);
    }

    return () => {
      ro?.disconnect();
      chart?.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(option, { notMerge: true });
  }, [option]);

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart || !onChartClick) return;
    chart.off('click');
    chart.on('click', (params) => onChartClick(params));
    return () => {
      chart.off('click');
    };
  }, [onChartClick]);

  return <div ref={containerRef} style={{ width: '100%', height: `${height}px` }} />;
}

export function AnalyticsView({
  state,
  canExportReports = true,
  isDarkMode = false,
  onNavigate,
}: AnalyticsViewProps) {
  const sym = state.settings.currencySymbol;
  const moneySources = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const totalLiquidity = moneySources.reduce((s, a) => s + a.balance, 0);
  const todayStr = useMemo(() => toDateStr(new Date()), []);
  const defaultFromStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return toDateStr(d);
  }, []);

  const [preset, setPreset] = useState<DatePreset>('Monthly');
  const [fromDate, setFromDate] = useState(defaultFromStr);
  const [toDate, setToDate] = useState(todayStr);
  const [grouping, setGrouping] = useState<GroupingMode>('Weekly');
  const [customerScope, setCustomerScope] = useState<string>('ALL'); // 'ALL' | 'RETAIL' | corp.id
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const dismissMobileFilters = useCallback(() => setMobileFiltersOpen(false), []);
  const filterPull = useBottomSheetPull({
    isOpen: mobileFiltersOpen,
    onDismiss: dismissMobileFilters,
  });
  const { isScrolled } = useScrollMetrics(40, 300);

  const [showCashVolume, setShowCashVolume] = useState(true);
  const [showArVolume, setShowArVolume] = useState(true);
  const [histTab, setHistTab] = useState<HistogramTab>('orderValue');
  const [histBinCount, setHistBinCount] = useState<number>(6);
  const [histBinStep, setHistBinStep] = useState<string>('');
  const [drillSlice, setDrillSlice] = useState<{
    key: string;
    label: string;
    isRetail: boolean;
    corp?: CorporateCustomer;
  } | null>(null);
  const [expenseDrillCategory, setExpenseDrillCategory] = useState<string | null>(null);

  // Chart refs for PNG export
  const salesPieRef = useRef<echarts.ECharts | null>(null);
  const expensePieRef = useRef<echarts.ECharts | null>(null);
  const cashCandleRef = useRef<echarts.ECharts | null>(null);
  const arCandleRef = useRef<echarts.ECharts | null>(null);
  const histChartRef = useRef<echarts.ECharts | null>(null);

  const chartColors = useMemo(
    () => ({
      tooltipBg: isDarkMode ? 'rgba(12, 18, 32, 0.78)' : 'rgba(246, 250, 255, 0.78)',
      tooltipBorder: isDarkMode ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.65)',
      tooltipExtraCss:
        'backdrop-filter: blur(20px) saturate(190%); -webkit-backdrop-filter: blur(20px) saturate(190%); border-radius: 12px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);',
      tooltipText: isDarkMode ? '#F8FAFC' : '#0F172A',
      mutedText: isDarkMode ? '#94A3B8' : '#475569',
      legendText: isDarkMode ? '#CBD5E1' : '#334155',
      pieBorder: isDarkMode ? 'rgba(15, 23, 42, 0.55)' : 'rgba(255, 255, 255, 0.65)',
      splitLine: isDarkMode ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.07)',
      axisLine: isDarkMode ? 'rgba(255,255,255,0.18)' : 'rgba(15,23,42,0.16)',
      bullish: isDarkMode ? '#10B981' : '#0D9B72',
      bearish: isDarkMode ? '#F43F5E' : '#E5484D',
      primary: isDarkMode ? '#38BDF8' : '#1677E8',
    }),
    [isDarkMode]
  );

  const formatCompactAxis = (val: number) => {
    const abs = Math.abs(val);
    if (abs >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
    if (abs >= 1_000) return `${(val / 1_000).toFixed(abs % 1_000 === 0 ? 0 : 1)}k`;
    return String(val);
  };

  const exportPng = (chart: echarts.ECharts | null, filename: string) => {
    if (!chart) return;
    if (typeof chart.isDisposed === 'function' && chart.isDisposed()) return;
    const dataUrl = chart.getDataURL({
      type: 'png',
      pixelRatio: 2,
      backgroundColor: isDarkMode ? '#0b0f17' : '#ffffff',
    });
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    a.click();
  };

  const applyPreset = (p: DatePreset) => {
    setPreset(p);
    const now = new Date();
    const to = toDateStr(now);
    setToDate(to);
    if (p === 'Today') {
      setFromDate(to);
      setGrouping('Daily');
    } else if (p === 'Weekly') {
      const start = new Date(now);
      start.setDate(start.getDate() - 7);
      setFromDate(toDateStr(start));
      setGrouping('Daily');
    } else if (p === 'Monthly') {
      const start = new Date(now);
      start.setDate(start.getDate() - 30);
      setFromDate(toDateStr(start));
      setGrouping('Weekly');
    } else if (p === 'Yearly') {
      const start = new Date(now);
      start.setDate(start.getDate() - 365);
      setFromDate(toDateStr(start));
      setGrouping('Monthly');
    }
  };

  const hasCustomFilters =
    preset !== 'Monthly' ||
    fromDate !== defaultFromStr ||
    toDate !== todayStr ||
    grouping !== 'Weekly' ||
    customerScope !== 'ALL';

  const resetFilters = () => {
    setPreset('Monthly');
    setFromDate(defaultFromStr);
    setToDate(todayStr);
    setGrouping('Weekly');
    setCustomerScope('ALL');
    setDrillSlice(null);
    setExpenseDrillCategory(null);
  };

  const isInRange = (iso: string) => isDateKeyInRange(iso, fromDate, toDate);

  // Strictly exclude Opening Balance / Opening Adjustment records from Sales & Expense analytics
  const operationalOrders = useMemo(
    () => state.orders.filter((o) => !o.isOpening && isInRange(o.createdAt)),
    [state.orders, fromDate, toDate]
  );

  const operationalInvoices = useMemo(
    () => state.invoices.filter((inv) => !inv.isOpening && isInRange(inv.issuedAt)),
    [state.invoices, fromDate, toDate]
  );

  const operationalMovements = useMemo(
    () => state.corporateMovements.filter((m) => !m.isOpening && isInRange(m.date)),
    [state.corporateMovements, fromDate, toDate]
  );

  const operationalExpenses = useMemo(
    () => state.expenses.filter((e) => !e.isOpening && isInRange(e.date)),
    [state.expenses, fromDate, toDate]
  );

  const periodPnlSummary = useMemo(
    () =>
      computePeriodProfitAndLoss({
        accounts: state.accounts,
        journalEntries: state.journalEntries,
        orders: state.orders,
        invoices: state.invoices,
        fromDate,
        toDate,
      }),
    [state.accounts, state.journalEntries, state.orders, state.invoices, fromDate, toDate]
  );

  // --- CHART 1: SALES SHARE PIE/DONUT ---
  const salesShareData = useMemo(() => {
    const slices: Array<{
      key: string;
      name: string;
      value: number;
      color: string;
      isRetail: boolean;
      corp?: CorporateCustomer;
    }> = [];

    if (customerScope === 'ALL' || customerScope === 'RETAIL') {
      const retailFromOrders = operationalOrders.reduce(
        (s, o) => s + computeOrderMetrics(o).netSales,
        0
      );
      const retailFromCustomInvoices = operationalInvoices
        .filter((inv) => !inv.isCorporate && !inv.orderId)
        .reduce((s, inv) => s + computeInvoiceMetrics(inv).netSales, 0);
      const retailTotal = retailFromOrders + retailFromCustomInvoices;
      if (retailTotal > 0) {
        slices.push({
          key: 'RETAIL',
          name: 'Retail Customers',
          value: Number(retailTotal.toFixed(2)),
          color: isDarkMode ? '#38BDF8' : '#172033',
          isRetail: true,
        });
      }
    }

    state.corporateCustomers.forEach((corp, idx) => {
      if (customerScope !== 'ALL' && customerScope !== corp.id) return;
      const corpColor = getCorporateBrandColor(idx, corp.brandColor);
      const discFactor = 1 - (corp.discountPct || 0) / 100;

      // Issued corporate invoices use exact netSales (Gross - Line Discounts - Custom/Invoice Discount)
      const billedNet = operationalInvoices
        .filter((inv) => inv.isCorporate && (inv.corporateId === corp.id || inv.customerId === corp.id))
        .reduce((sum, inv) => sum + computeInvoiceMetrics(inv).netSales, 0);

      // Unbilled eligible movements in range contribute estimated net until invoiced
      const unbilledNet = operationalMovements
        .filter((m) => {
          if (m.corporateId !== corp.id) return false;
          const eligible =
            corp.billingBasis === 'Delivered-wise'
              ? m.event === 'Delivered'
              : m.event === 'Received';
          return eligible && Math.abs(m.qtyDelta) - m.billedQty > 0;
        })
        .reduce((sum, m) => {
          const unbilledQty = Math.max(0, Math.abs(m.qtyDelta) - m.billedQty);
          const rate =
            corp.prices.find((p) => p.productId === m.productId && p.serviceId === m.serviceId)
              ?.price ?? m.unitPriceSnapshot;
          return sum + unbilledQty * rate * discFactor;
        }, 0);

      const corpTotal = billedNet + unbilledNet;
      if (corpTotal > 0) {
        slices.push({
          key: corp.id,
          name: corp.name,
          value: Number(corpTotal.toFixed(2)),
          color: corpColor,
          isRetail: false,
          corp,
        });
      }
    });

    return slices;
  }, [operationalOrders, operationalInvoices, operationalMovements, state.corporateCustomers, customerScope, isDarkMode]);

  const totalSalesShare = useMemo(
    () => salesShareData.reduce((s, d) => s + d.value, 0),
    [salesShareData]
  );

  const salesPieOption = useMemo<echarts.EChartsOption>(
    () => ({
      tooltip: {
        trigger: 'item',
        backgroundColor: chartColors.tooltipBg,
        borderColor: chartColors.tooltipBorder,
        extraCssText: chartColors.tooltipExtraCss,
        textStyle: { color: chartColors.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { name: string; value: number; percent: number };
          return `<div style="font-weight:600;margin-bottom:2px">${p.name}</div>
                  <div>Sales: <b>${formatMoney(p.value, sym)}</b> (${p.percent}%)</div>
                  <div style="font-size:11px;color:${chartColors.mutedText};margin-top:2px">Click slice to inspect period orders</div>`;
        },
      },
      legend: {
        bottom: 0,
        type: 'scroll',
        textStyle: { color: chartColors.legendText, fontSize: 11 },
        pageTextStyle: { color: chartColors.legendText },
        formatter: (name: string) => {
          const item = salesShareData.find((d) => d.name === name);
          if (!item || totalSalesShare <= 0) return name;
          const pct = ((item.value / totalSalesShare) * 100).toFixed(1);
          return `${name} (${sym} ${item.value.toLocaleString()} · ${pct}%)`;
        },
      },
      series: [
        {
          name: 'Sales Share',
          type: 'pie',
          radius: ['44%', '70%'],
          center: ['50%', '43%'],
          avoidLabelOverlap: true,
          itemStyle: { borderRadius: 6, borderColor: chartColors.pieBorder, borderWidth: 2 },
          label: {
            show: true,
            formatter: '{d}%',
            fontSize: 11,
            color: chartColors.legendText,
          },
          data: salesShareData.map((d) => ({
            value: d.value,
            name: d.name,
            itemStyle: { color: d.color },
          })),
        },
      ],
    }),
    [salesShareData, totalSalesShare, sym, chartColors]
  );

  // Drill-down orders/movements when slice clicked
  const drillRecords = useMemo(() => {
    if (!drillSlice) return [];
    if (drillSlice.isRetail) {
      return [
        ...operationalOrders.map((o) => ({
          id: o.id,
          date: o.createdAt,
          title: o.customerName,
          detail: `${o.lines.reduce((s, l) => s + l.quantityOrdered, 0)} pcs · ${o.stage}`,
          amount: computeOrderMetrics(o).netSales,
        })),
        ...operationalInvoices
          .filter((inv) => !inv.isCorporate && !inv.orderId)
          .map((inv) => ({
            id: inv.id,
            date: inv.issuedAt,
            title: inv.customerName,
            detail: `Custom Invoice · ${inv.lines.reduce((s, l) => s + l.quantity, 0)} pcs`,
            amount: computeInvoiceMetrics(inv).netSales,
          })),
      ];
    }
    const corp = drillSlice.corp;
    if (!corp) return [];
    const discFactor = 1 - (corp.discountPct || 0) / 100;
    const billedRows = operationalInvoices
      .filter((inv) => inv.isCorporate && (inv.corporateId === corp.id || inv.customerId === corp.id))
      .map((inv) => ({
        id: inv.id,
        date: inv.issuedAt,
        title: inv.periodCovered || 'Corporate Invoice',
        detail: `${inv.lines.reduce((s, l) => s + l.quantity, 0)} pcs · Disc ${formatMoney(
          computeInvoiceMetrics(inv).totalDiscount,
          sym
        )}`,
        amount: computeInvoiceMetrics(inv).netSales,
      }));
    const unbilledRows = operationalMovements
      .filter((m) => {
        if (m.corporateId !== corp.id) return false;
        const eligible =
          corp.billingBasis === 'Delivered-wise' ? m.event === 'Delivered' : m.event === 'Received';
        return eligible && Math.abs(m.qtyDelta) - m.billedQty > 0;
      })
      .map((m) => {
        const unbilledQty = Math.max(0, Math.abs(m.qtyDelta) - m.billedQty);
        const rate =
          corp.prices.find((p) => p.productId === m.productId && p.serviceId === m.serviceId)
            ?.price ?? m.unitPriceSnapshot;
        return {
          id: m.orderId || m.id,
          date: m.date,
          title: `${m.productName} · ${m.serviceName}`,
          detail: `Unbilled ${m.event} ${unbilledQty} pcs`,
          amount: Number((unbilledQty * rate * discFactor).toFixed(2)),
        };
      });
    return [...billedRows, ...unbilledRows];
  }, [drillSlice, operationalOrders, operationalInvoices, operationalMovements, sym]);

  // --- CHART 2: EXPENSE CATEGORY PIE ---
  const expensePieData = useMemo(() => {
    const map = new Map<string, number>();

    // Operating expenses (exclude opening)
    for (const exp of operationalExpenses) {
      if (exp.category === 'Owner Draw') continue;
      map.set(exp.category, (map.get(exp.category) || 0) + exp.amount);
    }

    // Chemical consumptions / issues (exclude opening)
    for (const sm of state.stockMovements) {
      if (!isInRange(sm.date)) continue;
      if (sm.type === 'Consumed' || sm.type === 'Issued' || sm.type === 'Damaged') {
        const cost = Number((sm.qty * sm.unitCost).toFixed(2));
        if (cost > 0) {
          map.set('Chemicals', (map.get('Chemicals') || 0) + cost);
        }
      }
    }

    // Staff salaries / payroll (exclude advances & owner draw)
    for (const pr of state.payrollRecords) {
      if (!isInRange(pr.date)) continue;
      if (pr.type !== 'Advance' && pr.netPaid > 0) {
        map.set('Staff Salaries', (map.get('Staff Salaries') || 0) + pr.netPaid);
      }
    }

    const palette = [
      '#1677E8',
      '#0D9B72',
      '#6366F1',
      '#E99A28',
      '#0EA5E9',
      '#14B8A6',
      '#EC4899',
      '#64748B',
      '#F97316',
    ];
    return Array.from(map.entries())
      .map(([name, value], i) => ({
        name,
        value: Number(value.toFixed(2)),
        color: palette[i % palette.length],
      }))
      .sort((a, b) => b.value - a.value);
  }, [operationalExpenses, state.stockMovements, state.payrollRecords, fromDate, toDate]);

  const totalExpensePie = useMemo(
    () => expensePieData.reduce((s, d) => s + d.value, 0),
    [expensePieData]
  );

  const accountNameByCode = useMemo(
    () => new Map(state.accounts.map((a) => [a.code, a.name])),
    [state.accounts]
  );

  const expenseDrillRecords = useMemo(() => {
    if (!expenseDrillCategory) return [];
    const accountLabel = (code: string) =>
      accountNameByCode.get(code) || (code ? `Account ${code}` : 'Operating Expense');
    if (expenseDrillCategory === 'Chemicals') {
      const fromStock = state.stockMovements
        .filter(
          (sm) =>
            isInRange(sm.date) &&
            (sm.type === 'Consumed' || sm.type === 'Issued' || sm.type === 'Damaged') &&
            sm.qty * sm.unitCost > 0
        )
        .map((sm) => ({
          id: sm.id,
          date: sm.date,
          title: sm.itemName,
          detail: `${sm.type} · ${sm.qty} units`,
          amount: Number((sm.qty * sm.unitCost).toFixed(2)),
        }));
      const directChem = operationalExpenses
        .filter((e) => e.category === 'Chemicals')
        .map((e) => ({
          id: e.id,
          date: e.date,
          title: e.description || e.category,
          detail: e.reference || accountLabel(e.paymentAccountCode),
          amount: e.amount,
        }));
      return [...fromStock, ...directChem].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
    }
    if (expenseDrillCategory === 'Staff Salaries') {
      const fromPayroll = state.payrollRecords
        .filter((pr) => isInRange(pr.date) && pr.type !== 'Advance' && pr.netPaid > 0)
        .map((pr) => ({
          id: pr.id,
          date: pr.date,
          title: pr.employeeName,
          detail: `${pr.type} · ${pr.note || accountLabel(pr.paymentAccountCode)}`,
          amount: pr.netPaid,
        }));
      const directSalary = operationalExpenses
        .filter((e) => e.category === 'Staff Salaries')
        .map((e) => ({
          id: e.id,
          date: e.date,
          title: e.description || e.category,
          detail: e.reference || accountLabel(e.paymentAccountCode),
          amount: e.amount,
        }));
      return [...fromPayroll, ...directSalary].sort(
        (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()
      );
    }
    return operationalExpenses
      .filter((e) => e.category === expenseDrillCategory)
      .map((e) => ({
        id: e.id,
        date: e.date,
        title: e.description || e.category,
        detail: e.reference || accountLabel(e.paymentAccountCode),
        amount: e.amount,
      }))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [expenseDrillCategory, operationalExpenses, state.stockMovements, state.payrollRecords, accountNameByCode, fromDate, toDate]);

  const expensePieOption = useMemo<echarts.EChartsOption>(
    () => ({
      tooltip: {
        trigger: 'item',
        backgroundColor: chartColors.tooltipBg,
        borderColor: chartColors.tooltipBorder,
        extraCssText: chartColors.tooltipExtraCss,
        textStyle: { color: chartColors.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const p = params as { name: string; value: number; percent: number };
          return `<div style="font-weight:600;margin-bottom:2px">${p.name}</div>
                  <div>Spend: <b>${formatMoney(p.value, sym)}</b> (${p.percent}%)</div>
                  <div style="font-size:11px;color:${chartColors.mutedText};margin-top:2px">Click slice to inspect expense entries</div>`;
        },
      },
      legend: {
        bottom: 0,
        type: 'scroll',
        textStyle: { color: chartColors.legendText, fontSize: 11 },
        pageTextStyle: { color: chartColors.legendText },
        formatter: (name: string) => {
          const item = expensePieData.find((d) => d.name === name);
          if (!item || totalExpensePie <= 0) return name;
          const pct = ((item.value / totalExpensePie) * 100).toFixed(1);
          return `${name} (${sym} ${item.value.toLocaleString()} · ${pct}%)`;
        },
      },
      series: [
        {
          name: 'Expenses',
          type: 'pie',
          radius: ['46%', '72%'],
          center: ['50%', '43%'],
          avoidLabelOverlap: true,
          itemStyle: { borderRadius: 6, borderColor: chartColors.pieBorder, borderWidth: 2 },
          label: { show: true, formatter: '{d}%', fontSize: 11, color: chartColors.legendText },
          data: expensePieData.map((d) => ({
            value: d.value,
            name: d.name,
            itemStyle: { color: d.color },
          })),
        },
      ],
    }),
    [expensePieData, totalExpensePie, sym, chartColors]
  );

  // --- CHART 3: CASH FLOW CANDLESTICK (All Active & Historical Money Sources OHLC) ---
  const cashCandleSeries = useMemo(() => {
    const cashCodes = new Set(
      state.accounts
        .filter((a) => a.type === 'Asset' && (a.code === '1010' || a.code === '1020' || a.code.startsWith('10') || Boolean(a.channel && a.channel !== 'Other')))
        .map((a) => a.code)
    );

    const sortedJournals = [...state.journalEntries].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );

    let running = 0;
    const periodMap = new Map<
      string,
      { open: number; high: number; low: number; close: number; cashIn: number; cashOut: number }
    >();

    // Determine initial starting balance before fromDate using local calendar date keys
    for (const je of sortedJournals) {
      const jeDate = extractLocalDateKey(je.date);
      let delta = 0;
      let cashIn = 0;
      let cashOut = 0;
      for (const l of je.lines) {
        if (!cashCodes.has(l.accountCode)) continue;
        delta += l.debit - l.credit;
        if (!je.isOpening && je.category !== 'Opening Balance' && je.category !== 'Opening Adjustment') {
          cashIn += l.debit;
          cashOut += l.credit;
        }
      }
      if (Math.abs(delta) < 0.001 && cashIn === 0 && cashOut === 0) continue;

      if (jeDate < fromDate) {
        running = Number((running + delta).toFixed(2));
        continue;
      }
      if (jeDate > toDate) continue;

      const key = getBucketKey(je.date, grouping);
      const existing = periodMap.get(key) || {
        open: running,
        high: running,
        low: running,
        close: running,
        cashIn: 0,
        cashOut: 0,
      };
      running = Number((running + delta).toFixed(2));
      existing.high = Math.max(existing.high, running);
      existing.low = Math.min(existing.low, running);
      existing.close = running;
      existing.cashIn = Number((existing.cashIn + cashIn).toFixed(2));
      existing.cashOut = Number((existing.cashOut + cashOut).toFixed(2));
      periodMap.set(key, existing);
    }

    const keys = generatePeriodKeys(fromDate, toDate, grouping);
    const result: Array<{
      label: string;
      open: number;
      close: number;
      low: number;
      high: number;
      cashIn: number;
      cashOut: number;
      net: number;
    }> = [];

    // Re-compute carry-forward starting balance accurately for empty periods
    let carry = 0;
    for (const je of sortedJournals) {
      if (extractLocalDateKey(je.date) >= fromDate) break;
      for (const l of je.lines) {
        if (cashCodes.has(l.accountCode)) {
          carry += l.debit - l.credit;
        }
      }
    }
    carry = Number(carry.toFixed(2));

    for (const k of keys) {
      const hit = periodMap.get(k);
      if (hit) {
        carry = hit.close;
        result.push({
          label: k,
          ...hit,
          net: Number((hit.cashIn - hit.cashOut).toFixed(2)),
        });
      } else {
        result.push({
          label: k,
          open: carry,
          high: carry,
          low: carry,
          close: carry,
          cashIn: 0,
          cashOut: 0,
          net: 0,
        });
      }
    }
    return result;
  }, [state.accounts, state.journalEntries, fromDate, toDate, grouping]);

  const cashCandleOption = useMemo<echarts.EChartsOption>(() => {
    const categories = cashCandleSeries.map((d) => d.label);
    const kData = cashCandleSeries.map((d) => ({
      value: [d.open, d.close, d.low, d.high],
      itemStyle: {
        color: d.close >= d.open ? chartColors.bullish : chartColors.bearish,
        color0: d.close >= d.open ? chartColors.bullish : chartColors.bearish,
        borderColor: d.close >= d.open ? chartColors.bullish : chartColors.bearish,
        borderColor0: d.close >= d.open ? chartColors.bullish : chartColors.bearish,
      },
    }));

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
        backgroundColor: chartColors.tooltipBg,
        borderColor: chartColors.tooltipBorder,
        extraCssText: chartColors.tooltipExtraCss,
        textStyle: { color: chartColors.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const list = params as Array<{ dataIndex: number }>;
          const idx = list?.[0]?.dataIndex ?? 0;
          const row = cashCandleSeries[idx];
          if (!row) return '';
          const netColor = row.net >= 0 ? chartColors.bullish : chartColors.bearish;
          return `<div style="font-weight:600;margin-bottom:4px">${row.label}</div>
                  <div>Open: <b>${formatMoney(row.open, sym)}</b></div>
                  <div>High: <b>${formatMoney(row.high, sym)}</b></div>
                  <div>Low: <b>${formatMoney(row.low, sym)}</b></div>
                  <div>Close: <b>${formatMoney(row.close, sym)}</b></div>
                  <hr style="margin:4px 0;border-color:${chartColors.tooltipBorder}"/>
                  <div style="color:${chartColors.bullish}">Cash In: +${formatMoney(row.cashIn, sym)}</div>
                  <div style="color:${chartColors.bearish}">Cash Out: -${formatMoney(row.cashOut, sym)}</div>
                  <div style="color:${netColor};font-weight:600">Net: ${row.net >= 0 ? '+' : ''}${formatMoney(row.net, sym)}</div>`;
        },
      },
      grid: showCashVolume
        ? [
            { left: 56, right: 16, top: 18, height: '56%' },
            { left: 56, right: 16, top: '76%', height: '16%' },
          ]
        : [{ left: 56, right: 16, top: 18, bottom: 32 }],
      xAxis: showCashVolume
        ? [
            { type: 'category', data: categories, axisLine: { lineStyle: { color: chartColors.axisLine } }, axisLabel: { show: false } },
            { type: 'category', gridIndex: 1, data: categories, axisLabel: { color: chartColors.mutedText, fontSize: 10 } },
          ]
        : [{ type: 'category', data: categories, axisLine: { lineStyle: { color: chartColors.axisLine } }, axisLabel: { color: chartColors.mutedText, fontSize: 10 } }],
      yAxis: showCashVolume
        ? [
            {
              scale: true,
              splitLine: { lineStyle: { color: chartColors.splitLine } },
              axisLabel: { color: chartColors.mutedText, fontSize: 10, formatter: (v: number) => formatCompactAxis(v) },
            },
            { scale: true, gridIndex: 1, splitNumber: 2, axisLabel: { show: false }, splitLine: { show: false } },
          ]
        : [
            {
              scale: true,
              splitLine: { lineStyle: { color: chartColors.splitLine } },
              axisLabel: { color: chartColors.mutedText, fontSize: 10, formatter: (v: number) => formatCompactAxis(v) },
            },
          ],
      series: [
        {
          name: 'Cash + Bank',
          type: 'candlestick',
          data: kData,
        },
        ...(showCashVolume
          ? [
              {
                name: 'Cash In',
                type: 'bar' as const,
                xAxisIndex: 1,
                yAxisIndex: 1,
                itemStyle: { color: isDarkMode ? 'rgba(16, 185, 129, 0.65)' : 'rgba(13, 155, 114, 0.72)' },
                data: cashCandleSeries.map((d) => d.cashIn),
              },
              {
                name: 'Cash Out',
                type: 'bar' as const,
                xAxisIndex: 1,
                yAxisIndex: 1,
                itemStyle: { color: isDarkMode ? 'rgba(244, 63, 94, 0.65)' : 'rgba(229, 72, 77, 0.72)' },
                data: cashCandleSeries.map((d) => d.cashOut),
              },
            ]
          : []),
      ],
    };
  }, [cashCandleSeries, showCashVolume, sym, chartColors, isDarkMode]);

  // --- CHART 4: SALES CREDIT/DEBIT (RECEIVABLES / DUES) CANDLESTICK ---
  const arCandleSeries = useMemo(() => {
    const corpInvoicesSet = new Set<string>();
    let targetCorp: CorporateCustomer | undefined;
    if (customerScope !== 'ALL' && customerScope !== 'RETAIL') {
      targetCorp = state.corporateCustomers.find((c) => c.id === customerScope);
      state.invoices
        .filter((inv) => inv.corporateId === customerScope)
        .forEach((inv) => corpInvoicesSet.add(inv.id));
    }

    const sortedJournals = [...state.journalEntries].sort(
      (a, b) => new Date(a.date).getTime() - new Date(b.date).getTime()
    );

    const matchesScope = (je: ErpState['journalEntries'][number], accountCode: string) => {
      if (customerScope === 'ALL') {
        return accountCode === '1100' || accountCode === '1110';
      }
      if (customerScope === 'RETAIL') {
        return accountCode === '1100';
      }
      if (accountCode !== '1110') return false;
      if (!targetCorp) return false;
      return (
        je.reference === targetCorp.id ||
        corpInvoicesSet.has(je.reference) ||
        je.description.toLowerCase().includes(targetCorp.name.toLowerCase()) ||
        je.description.includes(targetCorp.id)
      );
    };

    let running = 0;
    let carry = 0;
    const periodMap = new Map<
      string,
      { open: number; high: number; low: number; close: number; billed: number; collected: number }
    >();

    for (const je of sortedJournals) {
      const jeDate = extractLocalDateKey(je.date);
      let delta = 0;
      let billed = 0;
      let collected = 0;
      for (const l of je.lines) {
        if (!matchesScope(je, l.accountCode)) continue;
        delta += l.debit - l.credit;
        if (!je.isOpening && je.category !== 'Opening Balance' && je.category !== 'Opening Adjustment') {
          billed += l.debit;
          collected += l.credit;
        }
      }
      if (Math.abs(delta) < 0.001 && billed === 0 && collected === 0) continue;

      if (jeDate < fromDate) {
        running = Number((running + delta).toFixed(2));
        carry = running;
        continue;
      }
      if (jeDate > toDate) continue;

      const key = getBucketKey(je.date, grouping);
      const existing = periodMap.get(key) || {
        open: running,
        high: running,
        low: running,
        close: running,
        billed: 0,
        collected: 0,
      };
      running = Number((running + delta).toFixed(2));
      existing.high = Math.max(existing.high, running);
      existing.low = Math.min(existing.low, running);
      existing.close = running;
      existing.billed = Number((existing.billed + billed).toFixed(2));
      existing.collected = Number((existing.collected + collected).toFixed(2));
      periodMap.set(key, existing);
    }

    const keys = generatePeriodKeys(fromDate, toDate, grouping);
    const result: Array<{
      label: string;
      open: number;
      close: number;
      low: number;
      high: number;
      billed: number;
      collected: number;
      net: number;
    }> = [];

    for (const k of keys) {
      const hit = periodMap.get(k);
      if (hit) {
        carry = hit.close;
        result.push({
          label: k,
          ...hit,
          net: Number((hit.billed - hit.collected).toFixed(2)),
        });
      } else {
        result.push({
          label: k,
          open: carry,
          high: carry,
          low: carry,
          close: carry,
          billed: 0,
          collected: 0,
          net: 0,
        });
      }
    }
    return result;
  }, [state.journalEntries, state.corporateCustomers, state.invoices, customerScope, fromDate, toDate, grouping]);

  const arCandleOption = useMemo<echarts.EChartsOption>(() => {
    const categories = arCandleSeries.map((d) => d.label);
    // Green when dues decrease or stay flat (close <= open), Red when dues increase (close > open)
    const kData = arCandleSeries.map((d) => {
      const isFavorable = d.close <= d.open;
      const color = isFavorable ? chartColors.bullish : chartColors.bearish;
      return {
        value: [d.open, d.close, d.low, d.high],
        itemStyle: {
          color,
          color0: color,
          borderColor: color,
          borderColor0: color,
        },
      };
    });

    return {
      tooltip: {
        trigger: 'axis',
        axisPointer: { type: 'cross' },
        backgroundColor: chartColors.tooltipBg,
        borderColor: chartColors.tooltipBorder,
        extraCssText: chartColors.tooltipExtraCss,
        textStyle: { color: chartColors.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const list = params as Array<{ dataIndex: number }>;
          const idx = list?.[0]?.dataIndex ?? 0;
          const row = arCandleSeries[idx];
          if (!row) return '';
          return `<div style="font-weight:600;margin-bottom:4px">${row.label}</div>
                  <div>Open Dues: <b>${formatMoney(row.open, sym)}</b></div>
                  <div>High Dues: <b>${formatMoney(row.high, sym)}</b></div>
                  <div>Low Dues: <b>${formatMoney(row.low, sym)}</b></div>
                  <div>Close Dues: <b>${formatMoney(row.close, sym)}</b></div>
                  <hr style="margin:4px 0;border-color:${chartColors.tooltipBorder}"/>
                  <div style="color:${chartColors.bearish}">Billed / Added Dues: +${formatMoney(row.billed, sym)}</div>
                  <div style="color:${chartColors.bullish}">Collected: -${formatMoney(row.collected, sym)}</div>
                  <div style="font-weight:600">Net Change: ${row.net >= 0 ? '+' : ''}${formatMoney(row.net, sym)}</div>`;
        },
      },
      grid: showArVolume
        ? [
            { left: 56, right: 16, top: 18, height: '56%' },
            { left: 56, right: 16, top: '76%', height: '16%' },
          ]
        : [{ left: 56, right: 16, top: 18, bottom: 32 }],
      xAxis: showArVolume
        ? [
            { type: 'category', data: categories, axisLine: { lineStyle: { color: chartColors.axisLine } }, axisLabel: { show: false } },
            { type: 'category', gridIndex: 1, data: categories, axisLabel: { color: chartColors.mutedText, fontSize: 10 } },
          ]
        : [{ type: 'category', data: categories, axisLine: { lineStyle: { color: chartColors.axisLine } }, axisLabel: { color: chartColors.mutedText, fontSize: 10 } }],
      yAxis: showArVolume
        ? [
            {
              scale: true,
              splitLine: { lineStyle: { color: chartColors.splitLine } },
              axisLabel: { color: chartColors.mutedText, fontSize: 10, formatter: (v: number) => formatCompactAxis(v) },
            },
            { scale: true, gridIndex: 1, splitNumber: 2, axisLabel: { show: false }, splitLine: { show: false } },
          ]
        : [
            {
              scale: true,
              splitLine: { lineStyle: { color: chartColors.splitLine } },
              axisLabel: { color: chartColors.mutedText, fontSize: 10, formatter: (v: number) => formatCompactAxis(v) },
            },
          ],
      series: [
        { name: 'Customer Dues', type: 'candlestick', data: kData },
        ...(showArVolume
          ? [
              {
                name: 'Billed Dues',
                type: 'bar' as const,
                xAxisIndex: 1,
                yAxisIndex: 1,
                itemStyle: { color: isDarkMode ? 'rgba(244, 63, 94, 0.65)' : 'rgba(229, 72, 77, 0.72)' },
                data: arCandleSeries.map((d) => d.billed),
              },
              {
                name: 'Collected',
                type: 'bar' as const,
                xAxisIndex: 1,
                yAxisIndex: 1,
                itemStyle: { color: isDarkMode ? 'rgba(16, 185, 129, 0.65)' : 'rgba(13, 155, 114, 0.72)' },
                data: arCandleSeries.map((d) => d.collected),
              },
            ]
          : []),
      ],
    };
  }, [arCandleSeries, showArVolume, sym, chartColors, isDarkMode]);

  // --- CHART 5: TABBED SALES HISTOGRAMS ---
  const histogramData = useMemo(() => {
    // Prepare scoped operational values
    const scopedCorp =
      customerScope !== 'ALL' && customerScope !== 'RETAIL'
        ? state.corporateCustomers.find((c) => c.id === customerScope)
        : undefined;

    const orderValues: number[] = [];
    const itemsPerOrder: number[] = [];
    const dailyTotals = new Map<string, number>();
    const hourCounts = Array.from({ length: 24 }, () => 0);
    const orderHours: number[] = [];

    if (customerScope === 'ALL' || customerScope === 'RETAIL') {
      for (const o of operationalOrders) {
        const net = computeOrderMetrics(o).netSales;
        orderValues.push(net);
        const pcs = o.lines.reduce((s, l) => s + l.quantityOrdered, 0);
        itemsPerOrder.push(pcs);
        const dayKey = extractLocalDateKey(o.createdAt);
        dailyTotals.set(dayKey, (dailyTotals.get(dayKey) || 0) + net);
        const hr = new Date(o.createdAt).getHours();
        if (!Number.isNaN(hr) && hr >= 0 && hr < 24) {
          hourCounts[hr] += 1;
          orderHours.push(hr);
        }
      }
      for (const inv of operationalInvoices) {
        if (inv.isCorporate || inv.orderId) continue;
        const net = computeInvoiceMetrics(inv).netSales;
        orderValues.push(net);
        const pcs = inv.lines.reduce((s, l) => s + l.quantity, 0);
        itemsPerOrder.push(pcs);
        const dayKey = extractLocalDateKey(inv.issuedAt);
        dailyTotals.set(dayKey, (dailyTotals.get(dayKey) || 0) + net);
        if (inv.issuedAt.includes('T')) {
          const hr = new Date(inv.issuedAt).getHours();
          if (!Number.isNaN(hr) && hr >= 0 && hr < 24) {
            hourCounts[hr] += 1;
            orderHours.push(hr);
          }
        }
      }
    }

    if (customerScope === 'ALL' || scopedCorp) {
      for (const inv of operationalInvoices) {
        if (!inv.isCorporate) continue;
        if (scopedCorp && inv.corporateId !== scopedCorp.id && inv.customerId !== scopedCorp.id) {
          continue;
        }
        const net = computeInvoiceMetrics(inv).netSales;
        orderValues.push(net);
        const pcs = inv.lines.reduce((s, l) => s + l.quantity, 0);
        itemsPerOrder.push(pcs);
        const dayKey = extractLocalDateKey(inv.issuedAt);
        dailyTotals.set(dayKey, (dailyTotals.get(dayKey) || 0) + net);
      }

      for (const m of operationalMovements) {
        if (scopedCorp && m.corporateId !== scopedCorp.id) continue;
        const corp = state.corporateCustomers.find((c) => c.id === m.corporateId);
        if (!corp) continue;
        const eligible =
          corp.billingBasis === 'Delivered-wise' ? m.event === 'Delivered' : m.event === 'Received';
        const unbilledQty = Math.max(0, Math.abs(m.qtyDelta) - m.billedQty);
        if (!eligible || unbilledQty <= 0) continue;
        const rate =
          corp.prices.find((p) => p.productId === m.productId && p.serviceId === m.serviceId)
            ?.price ?? m.unitPriceSnapshot;
        const amt = Number((unbilledQty * rate * (1 - (corp.discountPct || 0) / 100)).toFixed(2));
        orderValues.push(amt);
        itemsPerOrder.push(unbilledQty);
        const dayKey = extractLocalDateKey(m.date);
        dailyTotals.set(dayKey, (dailyTotals.get(dayKey) || 0) + amt);
        const hr = new Date(m.date).getHours();
        if (!Number.isNaN(hr) && hr >= 0 && hr < 24) {
          hourCounts[hr] += 1;
          orderHours.push(hr);
        }
      }
    }

    const computeStats = (arr: number[]) => {
      if (arr.length === 0) return { mean: 0, median: 0 };
      const sorted = [...arr].sort((a, b) => a - b);
      const mean = sorted.reduce((s, n) => s + n, 0) / sorted.length;
      const mid = Math.floor(sorted.length / 2);
      const median =
        sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
      return { mean: Number(mean.toFixed(2)), median: Number(median.toFixed(2)) };
    };

    if (histTab === 'hourOfDay') {
      const bins = hourCounts.map((count, hr) => ({
        label: `${String(hr).padStart(2, '0')}:00`,
        count,
      }));
      const stats = computeStats(orderHours);
      return {
        bins,
        stats,
        unitLabel: 'hr',
        sampleCount: orderHours.length,
      };
    }

    const sourceValues =
      histTab === 'orderValue'
        ? orderValues
        : histTab === 'dailySales'
        ? Array.from(dailyTotals.values())
        : itemsPerOrder;

    const stats = computeStats(sourceValues);
    if (sourceValues.length === 0) {
      return { bins: [], stats, unitLabel: histTab === 'itemsPerOrder' ? 'pcs' : sym, sampleCount: 0 };
    }

    const minVal = Math.min(...sourceValues);
    const maxVal = Math.max(...sourceValues);
    const parsedStep = Number(histBinStep);
    const useCustomStep = !Number.isNaN(parsedStep) && parsedStep > 0;
    const bins: Array<{ label: string; count: number }> = [];

    if (useCustomStep) {
      const start = Math.floor(minVal / parsedStep) * parsedStep;
      const end = Math.max(start + parsedStep, Math.ceil((maxVal + 0.001) / parsedStep) * parsedStep);
      const numBins = Math.min(24, Math.max(1, Math.ceil((end - start) / parsedStep)));
      for (let i = 0; i < numBins; i++) {
        const lo = start + i * parsedStep;
        const hi = lo + parsedStep;
        const count = sourceValues.filter((v) =>
          i === numBins - 1 ? v >= lo && v <= hi : v >= lo && v < hi
        ).length;
        bins.push({ label: `${Math.round(lo)}–${Math.round(hi)}`, count });
      }
    } else {
      const count = Math.max(3, Math.min(16, histBinCount || 6));
      const span = Math.max(1, maxVal - minVal);
      const step = Math.max(1, Math.ceil(span / count));
      const start = Math.floor(minVal);
      for (let i = 0; i < count; i++) {
        const lo = start + i * step;
        const hi = lo + step;
        const c = sourceValues.filter((v) =>
          i === count - 1 ? v >= lo : v >= lo && v < hi
        ).length;
        bins.push({ label: `${Math.round(lo)}–${Math.round(hi)}`, count: c });
      }
    }

    return {
      bins,
      stats,
      unitLabel: histTab === 'itemsPerOrder' ? 'pcs' : sym,
      sampleCount: sourceValues.length,
    };
  }, [
    histTab,
    histBinCount,
    histBinStep,
    operationalOrders,
    operationalInvoices,
    operationalMovements,
    state.corporateCustomers,
    customerScope,
    sym,
  ]);

  const histogramOption = useMemo<echarts.EChartsOption>(
    () => ({
      tooltip: {
        trigger: 'axis',
        backgroundColor: chartColors.tooltipBg,
        borderColor: chartColors.tooltipBorder,
        extraCssText: chartColors.tooltipExtraCss,
        textStyle: { color: chartColors.tooltipText, fontSize: 12 },
        formatter: (params: unknown) => {
          const arr = params as Array<{ name: string; value: number }>;
          const item = arr?.[0];
          if (!item) return '';
          return `<div style="font-weight:600">${item.name}</div><div>Count: <b>${item.value}</b></div>`;
        },
      },
      grid: { left: 48, right: 20, top: 20, bottom: 42 },
      xAxis: {
        type: 'category',
        data: histogramData.bins.map((b) => b.label),
        axisLabel: { color: chartColors.mutedText, fontSize: 10, rotate: histTab === 'hourOfDay' ? 35 : 0 },
      },
      yAxis: {
        type: 'value',
        minInterval: 1,
        splitLine: { lineStyle: { color: chartColors.splitLine } },
        axisLabel: { color: chartColors.mutedText, fontSize: 10 },
      },
      series: [
        {
          name: 'Frequency',
          type: 'bar',
          barWidth: '80%',
          itemStyle: { color: chartColors.primary, borderRadius: [5, 5, 0, 0] },
          data: histogramData.bins.map((b) => b.count),
        },
      ],
    }),
    [histogramData, histTab, chartColors]
  );

  const netSalesRevenue = periodPnlSummary.totalRevenue || periodPnlSummary.netSalesBilled;
  const effectiveCardClass = 'liquid-glass rounded-2xl';

  return (
    <div className="space-y-4">
      {/* Page Header & Direct Action Shortcuts */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-[20px] sm:text-[22px] font-semibold tracking-tight text-[#172033] dark:text-slate-100">
            Analytics &amp; Financial Charts
          </h1>
          <p className="text-[13px] text-[#718096] dark:text-slate-400 mt-0.5">
            Sales share, category spend, cash &amp; receivables OHLC candlesticks, and order distributions
          </p>
        </div>

        {onNavigate && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="btn-secondary inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-[10px]"
            >
              <BarChart2 className="w-3.5 h-3.5" />
              Financial Reports
            </button>
            <button
              type="button"
              onClick={() => onNavigate('accounting', { accountingTab: 'statements' })}
              className="btn-secondary inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-[10px]"
            >
              <BookOpen className="w-3.5 h-3.5" />
              Accounting Ledger
            </button>
            <button
              type="button"
              onClick={() => onNavigate('accounting', { accountingTab: 'drawCashIn' })}
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-xl bg-[#1677E8]/12 dark:bg-sky-500/18 border border-[#1677E8]/35 dark:border-sky-400/35 text-[#1677E8] dark:text-[#38BDF8] hover:bg-[#1677E8]/20 dark:hover:bg-sky-500/28 transition-all"
            >
              <ArrowUpRight className="w-3.5 h-3.5" />
              Sudden Add / Deduct
            </button>
          </div>
        )}
      </div>

      {/* Money Sources Liquidity */}
      <section className={`${effectiveCardClass} p-4 space-y-3`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#172033] dark:text-slate-100">
            <Wallet className="w-4 h-4 text-[#1677E8] dark:text-[#38BDF8]" />
            <span>Money Sources Liquidity (Cash, Bank &amp; E-Wallets)</span>
          </div>
          <div className="inline-flex items-center gap-1.5 text-xs">
            <span className="text-[#718096] dark:text-slate-400">Total Liquidity:</span>
            <span className="font-mono font-semibold text-[#1677E8] dark:text-[#38BDF8] tabular-nums">
              {formatMoney(totalLiquidity, sym)}
            </span>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {moneySources.map((acc) => (
            <div
              key={acc.code}
              className="px-3 py-2.5 rounded-xl liquid-glass-subtle flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#172033] dark:text-slate-100 truncate">
                  {acc.name}
                </p>
                <p className="text-[11px] font-mono text-[#718096] dark:text-slate-400 truncate">
                  {acc.code} · {acc.channel || 'Asset'}
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-[#172033] dark:text-slate-100 tabular-nums shrink-0">
                {formatMoney(acc.balance, sym)}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* Date Range, Aggregation & Customer Scope Bar */}
      <section
        className={`sticky-filter-bar md:sticky md:top-[4.15rem] z-10 rounded-2xl flex flex-col xl:flex-row xl:items-center justify-between gap-2.5 ${
          isScrolled ? 'py-2.5 px-3.5 liquid-glass-elevated' : 'p-3.5 liquid-glass'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1.5 max-md:w-full">
          <div className="flex items-center gap-1.5 max-md:w-full max-md:overflow-x-auto max-md:flex-nowrap glass-scroll-strip pb-0.5 md:pb-0">
            <button
              type="button"
              onClick={() => setMobileFiltersOpen(true)}
              className={`md:hidden crystal-capsule shrink-0 inline-flex items-center gap-1.5 h-8 px-3 text-xs font-semibold rounded-full whitespace-nowrap ${
                hasCustomFilters ? 'btn-primary' : 'liquid-glass-subtle text-slate-900 dark:text-white'
              }`}
              aria-label="Open analytics filters sheet"
            >
              <Filter className="w-3.5 h-3.5 shrink-0" />
              <span>Filters</span>
            </button>
            <span className="hidden md:inline-flex items-center gap-1.5 text-xs font-semibold text-[#475569] dark:text-slate-300 pr-1 shrink-0">
              <Filter className="w-3.5 h-3.5 text-[#1677E8] dark:text-[#38BDF8]" />
              Range
            </span>
            {(['Today', 'Weekly', 'Monthly', 'Yearly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => applyPreset(p)}
                className={`h-8 px-2.5 text-xs font-medium rounded-xl transition-all whitespace-nowrap shrink-0 ${
                  preset === p
                    ? 'btn-primary'
                    : 'btn-secondary'
                }`}
              >
                {p}
              </button>
            ))}
            {preset === 'Custom' && (
              <span className="h-8 inline-flex items-center px-2.5 text-[11px] font-medium rounded-xl bg-[#1677E8]/12 dark:bg-sky-500/18 text-[#1677E8] dark:text-sky-300 border border-[#1677E8]/30 dark:border-sky-400/30 whitespace-nowrap shrink-0">
                Custom
              </span>
            )}
          </div>
          <div className="hidden md:flex flex-wrap items-center gap-1.5 pl-0.5">
            <input
              type="date"
              aria-label="Start date"
              value={fromDate}
              onChange={(e) => {
                setPreset('Custom');
                setFromDate(e.target.value);
              }}
              className="h-8 px-2 text-xs font-mono rounded-xl border text-[#172033] dark:text-slate-100"
            />
            <span className="text-[11px] text-[#718096] dark:text-slate-400 shrink-0">to</span>
            <input
              type="date"
              aria-label="End date"
              value={toDate}
              onChange={(e) => {
                setPreset('Custom');
                setToDate(e.target.value);
              }}
              className="h-8 px-2 text-xs font-mono rounded-xl border text-[#172033] dark:text-slate-100"
            />
          </div>
        </div>

        <div className="hidden md:flex flex-wrap items-center gap-2">
          <SlidingTabs
            options={(['Daily', 'Weekly', 'Monthly', 'Yearly'] as const).map((g) => ({
              id: g,
              label: g,
            }))}
            value={grouping}
            onChange={setGrouping}
            ariaLabel="Chart time grouping"
          />

          <LiquidGlassSelect
            aria-label="Customer scope"
            value={customerScope}
            onChange={(e) => {
              setCustomerScope(e.target.value);
              setDrillSlice(null);
            }}
            className="h-9 px-2.5 text-xs font-medium rounded-[8px] text-[#172033] dark:text-slate-100"
          >
            <option value="ALL">All Customers (Retail + Corporate)</option>
            <option value="RETAIL">Retail Customers Only</option>
            {state.corporateCustomers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.billingBasis})
              </option>
            ))}
          </LiquidGlassSelect>

          {hasCustomFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="btn-secondary inline-flex items-center gap-1 h-9 px-2.5 text-xs font-medium rounded-[8px]"
              title="Reset date range and scope"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>
          )}
        </div>
      </section>

      {/* 4 Financial KPIs (Accrual: Discounts Excluded from Revenue) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 tabular-nums">
        <div className={`${effectiveCardClass} p-3.5`}>
          <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#718096] dark:text-slate-400 truncate">
            Gross Charges (Before Disc.)
          </p>
          <p className="text-lg sm:text-[21px] font-mono font-semibold text-[#172033] dark:text-slate-100 mt-1">
            {formatMoney(periodPnlSummary.grossBilled, sym)}
          </p>
        </div>

        <div className={`${effectiveCardClass} p-3.5`}>
          <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#B45309] dark:text-amber-400 truncate">
            Discounts Allowed
          </p>
          <p className="text-lg sm:text-[21px] font-mono font-semibold text-[#D97706] dark:text-amber-300 mt-1">
            -{formatMoney(periodPnlSummary.totalDiscountsAllowed, sym)}
          </p>
        </div>

        <div className={`${effectiveCardClass} p-3.5`}>
          <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#1677E8] dark:text-[#38BDF8] truncate">
            Net Sales Revenue
          </p>
          <p className="text-lg sm:text-[21px] font-mono font-semibold text-[#1677E8] dark:text-[#38BDF8] mt-1">
            {formatMoney(netSalesRevenue, sym)}
          </p>
        </div>

        <div className={`${effectiveCardClass} p-3.5`}>
          <p className="text-[11px] font-medium uppercase tracking-[0.04em] text-[#718096] dark:text-slate-400 truncate">
            Net Operating Profit
          </p>
          <p
            className={`text-lg sm:text-[21px] font-mono font-semibold mt-1 ${
              periodPnlSummary.netProfit >= 0
                ? 'text-[#0D9B72] dark:text-emerald-400'
                : 'text-[#E5484D] dark:text-rose-400'
            }`}
          >
            {formatMoney(periodPnlSummary.netProfit, sym)}
          </p>
        </div>
      </section>

      {/* Row 1: Chart 1 (Sales Share Donut) + Chart 2 (Expense Category Donut) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        <section className={`${effectiveCardClass} p-4 sm:p-5 space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <PieChartIcon className="w-4 h-4 text-[#1677E8] dark:text-[#38BDF8] shrink-0" />
                <h2 className="text-[15px] font-semibold text-[#172033] dark:text-slate-100">
                  Sales Share (Corporate vs Retail)
                </h2>
                {totalSalesShare > 0 && (
                  <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded-lg liquid-glass-subtle text-[#172033] dark:text-slate-200 tabular-nums shrink-0">
                    {formatMoney(totalSalesShare, sym)}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#718096] dark:text-slate-400 mt-0.5">
                Delivered-wise or Received-wise basis · Click any slice to inspect entries
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => exportPng(salesPieRef.current, 'sales-share.png')}
                className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px] whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                PNG
              </button>
              {canExportReports && (
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'sales-share.csv',
                      ['Segment', 'Amount', 'Share %'],
                      salesShareData.map((d) => [
                        d.name,
                        d.value,
                        totalSalesShare > 0 ? ((d.value / totalSalesShare) * 100).toFixed(2) : 0,
                      ])
                    )
                  }
                  className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px] whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3 h-3" />
                  CSV
                </button>
              )}
            </div>
          </div>

          {salesShareData.length === 0 ? (
            <div className="h-[340px] flex items-center justify-center rounded-[10px] border border-dashed border-[#E5EAF0] dark:border-white/12 text-xs text-[#718096] dark:text-slate-400">
              No operational sales recorded in {fromDate} to {toDate}.
            </div>
          ) : (
            <EChartBox
              option={salesPieOption}
              height={340}
              onInit={(inst) => {
                salesPieRef.current = inst;
              }}
              onChartClick={(params) => {
                const p = params as { name?: string };
                const found = salesShareData.find((s) => s.name === p?.name);
                if (found) {
                  setDrillSlice({
                    key: found.key,
                    label: found.name,
                    isRetail: found.isRetail,
                    corp: found.corp,
                  });
                }
              }}
            />
          )}

          {drillSlice && (
            <div className="pt-3 border-t border-[#E5EAF0] dark:border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                  Drill-down: {drillSlice.label} ({drillRecords.length} entries)
                </p>
                <button
                  type="button"
                  onClick={() => setDrillSlice(null)}
                  className="p-1 rounded-md text-[#718096] hover:text-[#172033] dark:hover:text-slate-200"
                  aria-label="Close sales drill-down"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-[#E5EAF0] dark:divide-white/10 text-xs">
                {drillRecords.length === 0 ? (
                  <p className="py-3 text-[#718096] dark:text-slate-400">
                    No entries found for this segment in {fromDate} to {toDate}.
                  </p>
                ) : (
                  drillRecords.map((rec, idx) => (
                    <div key={`${rec.id}-${idx}`} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[#475569] dark:text-slate-200">
                        <span className="font-mono font-semibold text-[#172033] dark:text-slate-100">{rec.id}</span> ·{' '}
                        {rec.title} <span className="text-[#718096] dark:text-slate-400">({rec.detail})</span>
                      </span>
                      <span className="font-mono font-semibold text-[#172033] dark:text-slate-100 whitespace-nowrap tabular-nums">
                        {formatMoney(rec.amount, sym)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </section>

        {/* Chart 2: Expense Category Donut */}
        <section className={`${effectiveCardClass} p-4 sm:p-5 space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <PieChartIcon className="w-4 h-4 text-[#1677E8] dark:text-[#38BDF8] shrink-0" />
                <h2 className="text-[15px] font-semibold text-[#172033] dark:text-slate-100">
                  Expense Breakdown by Category
                </h2>
                {totalExpensePie > 0 && (
                  <span className="px-2 py-0.5 text-[11px] font-mono font-semibold rounded-lg liquid-glass-subtle text-[#172033] dark:text-slate-200 tabular-nums shrink-0">
                    {formatMoney(totalExpensePie, sym)}
                  </span>
                )}
              </div>
              <p className="text-xs text-[#718096] dark:text-slate-400 mt-0.5">
                Expenses, chemicals used &amp; payroll · Excludes Owner Draw &amp; Opening Balance · Click slice to inspect
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => exportPng(expensePieRef.current, 'expense-breakdown.png')}
                className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px] whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                PNG
              </button>
              {canExportReports && (
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'expense-breakdown.csv',
                      ['Category', 'Amount', 'Share %'],
                      expensePieData.map((d) => [
                        d.name,
                        d.value,
                        totalExpensePie > 0 ? ((d.value / totalExpensePie) * 100).toFixed(2) : 0,
                      ])
                    )
                  }
                  className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px] whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3 h-3" />
                  CSV
                </button>
              )}
            </div>
          </div>

          {expensePieData.length === 0 ? (
            <div className="h-[340px] flex items-center justify-center rounded-[10px] border border-dashed border-[#E5EAF0] dark:border-white/12 text-xs text-[#718096] dark:text-slate-400">
              No operating expenses logged in {fromDate} to {toDate}.
            </div>
          ) : (
            <EChartBox
              option={expensePieOption}
              height={340}
              onInit={(inst) => {
                expensePieRef.current = inst;
              }}
              onChartClick={(params) => {
                const p = params as { name?: string };
                if (p?.name) {
                  setExpenseDrillCategory((prev) => (prev === p.name ? null : p.name!));
                }
              }}
            />
          )}

          {expenseDrillCategory && (
            <div className="pt-3 border-t border-[#E5EAF0] dark:border-white/10 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold text-[#172033] dark:text-slate-100">
                  Category Entries: {expenseDrillCategory} ({expenseDrillRecords.length})
                </p>
                <button
                  type="button"
                  onClick={() => setExpenseDrillCategory(null)}
                  className="p-1 rounded-md text-[#718096] hover:text-[#172033] dark:hover:text-slate-200"
                  aria-label="Close expense drill-down"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-[#E5EAF0] dark:divide-white/10 text-xs">
                {expenseDrillRecords.length === 0 ? (
                  <p className="py-3 text-[#718096] dark:text-slate-400">
                    No entries found for {expenseDrillCategory} in {fromDate} to {toDate}.
                  </p>
                ) : (
                  expenseDrillRecords.map((rec, idx) => (
                    <div key={`${rec.id}-${idx}`} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="truncate text-[#475569] dark:text-slate-200">
                        <span className="font-mono font-semibold text-[#172033] dark:text-slate-100">{rec.date.slice(0, 10)}</span> ·{' '}
                        {rec.title} <span className="text-[#718096] dark:text-slate-400">({rec.detail})</span>
                      </span>
                      <span className="font-mono font-semibold text-[#172033] dark:text-slate-100 whitespace-nowrap tabular-nums">
                        {formatMoney(rec.amount, sym)}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Row 2: Chart 3 (Cash Flow Candlestick) + Chart 4 (Receivables / Dues Candlestick) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        {/* Chart 3: Cash Flow Candlestick */}
        <section className={`${effectiveCardClass} p-4 sm:p-5 space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-[#172033] dark:text-slate-100 flex items-center gap-2">
                <CandlestickChart className="w-4 h-4 text-[#1677E8] dark:text-[#38BDF8] shrink-0" />
                <span>Cash Flow Candlestick (Cash + Bank OHLC)</span>
              </h2>
              <p className="text-xs text-[#718096] dark:text-slate-400 mt-0.5">
                Green = net inflow (close ≥ open) · Red = net outflow (close &lt; open) · From opening balance
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#475569] dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showCashVolume}
                  onChange={(e) => setShowCashVolume(e.target.checked)}
                  className="rounded border-[#D7E0EA] text-[#1677E8] focus:ring-[#1677E8]"
                />
                In/Out Bars
              </label>
              <button
                type="button"
                onClick={() => exportPng(cashCandleRef.current, 'cash-flow-candlestick.png')}
                className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px]"
              >
                <Download className="w-3 h-3" />
                PNG
              </button>
              {canExportReports && (
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'cash-flow-ohlc.csv',
                      ['Period', 'Open', 'High', 'Low', 'Close', 'Cash In', 'Cash Out', 'Net'],
                      cashCandleSeries.map((r) => [
                        r.label,
                        r.open,
                        r.high,
                        r.low,
                        r.close,
                        r.cashIn,
                        r.cashOut,
                        r.net,
                      ])
                    )
                  }
                  className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px]"
                >
                  <FileSpreadsheet className="w-3 h-3" />
                  CSV
                </button>
              )}
            </div>
          </div>

          {cashCandleSeries.length === 0 ? (
            <div className="h-[350px] flex items-center justify-center rounded-[10px] border border-dashed border-[#E5EAF0] dark:border-white/12 text-xs text-[#718096] dark:text-slate-400">
              Select a valid date range to view Cash + Bank balance candles.
            </div>
          ) : (
            <EChartBox
              option={cashCandleOption}
              height={350}
              onInit={(inst) => {
                cashCandleRef.current = inst;
              }}
            />
          )}
        </section>

        {/* Chart 4: Sales Credit/Debit Candlestick */}
        <section className={`${effectiveCardClass} p-4 sm:p-5 space-y-3`}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-[15px] font-semibold text-[#172033] dark:text-slate-100 flex items-center gap-2">
                <CandlestickChart className="w-4 h-4 text-[#1677E8] dark:text-[#38BDF8] shrink-0" />
                <span>Sales Credit / Debit Candlestick (Customer Dues OHLC)</span>
              </h2>
              <p className="text-xs text-[#718096] dark:text-slate-400 mt-0.5">
                Green = dues collected/reduced (close ≤ open) · Red = new credit dues added (close &gt; open)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#475569] dark:text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showArVolume}
                  onChange={(e) => setShowArVolume(e.target.checked)}
                  className="rounded border-[#D7E0EA] text-[#1677E8] focus:ring-[#1677E8]"
                />
                In/Out Bars
              </label>
              <button
                type="button"
                onClick={() => exportPng(arCandleRef.current, 'receivables-candlestick.png')}
                className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px]"
              >
                <Download className="w-3 h-3" />
                PNG
              </button>
              {canExportReports && (
                <button
                  type="button"
                  onClick={() =>
                    downloadCsv(
                      'receivables-ohlc.csv',
                      ['Period', 'Open Dues', 'High Dues', 'Low Dues', 'Close Dues', 'Billed', 'Collected', 'Net'],
                      arCandleSeries.map((r) => [
                        r.label,
                        r.open,
                        r.high,
                        r.low,
                        r.close,
                        r.billed,
                        r.collected,
                        r.net,
                      ])
                    )
                  }
                  className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px]"
                >
                  <FileSpreadsheet className="w-3 h-3" />
                  CSV
                </button>
              )}
            </div>
          </div>

          {arCandleSeries.length === 0 ? (
            <div className="h-[350px] flex items-center justify-center rounded-[10px] border border-dashed border-[#E5EAF0] dark:border-white/12 text-xs text-[#718096] dark:text-slate-400">
              Select a valid date range to view Receivables balance candles.
            </div>
          ) : (
            <EChartBox
              option={arCandleOption}
              height={350}
              onInit={(inst) => {
                arCandleRef.current = inst;
              }}
            />
          )}
        </section>
      </div>

      {/* Row 3: Chart 5 (Tabbed Sales Histograms) */}
      <section className={`${effectiveCardClass} p-4 sm:p-5 space-y-3.5`}>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="text-[15px] font-semibold text-[#172033] dark:text-slate-100 flex items-center gap-2">
              <BarChart2 className="w-4 h-4 text-[#1677E8] dark:text-[#38BDF8]" />
              Sales Distribution Histograms
            </h2>
            <p className="text-xs text-[#718096] dark:text-slate-400 mt-0.5">
              Analyze order ticket size, daily revenue spread, basket size, and peak intake hours
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {histTab !== 'hourOfDay' && (
              <div className="flex items-center gap-2 text-xs">
                <label className="text-[#718096] dark:text-slate-400">Bins:</label>
                <input
                  type="number"
                  min={3}
                  max={16}
                  value={histBinCount}
                  onChange={(e) => {
                    setHistBinStep('');
                    setHistBinCount(Math.max(3, Math.min(16, Number(e.target.value) || 6)));
                  }}
                  className="w-14 h-8 px-2 font-mono rounded-xl border text-[#172033] dark:text-slate-100"
                />
                <label className="text-[#718096] dark:text-slate-400">or Step:</label>
                <input
                  type="number"
                  min={1}
                  placeholder="Auto"
                  value={histBinStep}
                  onChange={(e) => setHistBinStep(e.target.value)}
                  className="w-20 h-8 px-2 font-mono rounded-xl border text-[#172033] dark:text-slate-100"
                />
              </div>
            )}

            <button
              type="button"
              onClick={() => exportPng(histChartRef.current, `sales-histogram-${histTab}.png`)}
              className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px]"
            >
              <Download className="w-3 h-3" />
              PNG
            </button>
            {canExportReports && (
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    `sales-histogram-${histTab}.csv`,
                    ['Bucket', 'Count'],
                    histogramData.bins.map((b) => [b.label, b.count])
                  )
                }
                className="btn-secondary inline-flex items-center gap-1 h-8 px-2.5 text-[11px] font-medium rounded-[8px]"
              >
                <FileSpreadsheet className="w-3 h-3" />
                CSV
              </button>
            )}
          </div>
        </div>

        <SlidingTabs
          options={[
            { id: 'orderValue', label: 'Order Value Distribution' },
            { id: 'dailySales', label: 'Daily Sales Distribution' },
            { id: 'itemsPerOrder', label: 'Items Per Order' },
            { id: 'hourOfDay', label: 'Orders by Hour of Day' },
          ]}
          value={histTab}
          onChange={(next) => {
            setHistTab(next);
            setHistBinStep('');
          }}
          ariaLabel="Histogram distribution view"
        />

        {histogramData.sampleCount === 0 ? (
          <div className="h-[300px] flex items-center justify-center rounded-[10px] border border-dashed border-[#E5EAF0] dark:border-white/12 text-xs text-[#718096] dark:text-slate-400">
            No operational orders or corporate movements found in {fromDate} to {toDate}.
          </div>
        ) : (
          <EChartBox
            option={histogramOption}
            height={300}
            onInit={(inst) => {
              histChartRef.current = inst;
            }}
          />
        )}

        {/* Mean & Median Stats */}
        <div className="pt-3 border-t border-slate-200/60 dark:border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <div className="p-3 rounded-xl liquid-glass-subtle">
            <span className="text-[#718096] dark:text-slate-400">Samples</span>
            <p className="text-base font-mono font-semibold text-[#172033] dark:text-slate-100 mt-0.5 tabular-nums">
              {histogramData.sampleCount}
            </p>
          </div>
          <div className="p-3 rounded-xl liquid-glass-subtle">
            <span className="text-[#718096] dark:text-slate-400">Mean (Average)</span>
            <p className="text-base font-mono font-semibold text-[#1677E8] dark:text-[#38BDF8] mt-0.5 tabular-nums">
              {histTab === 'hourOfDay'
                ? `${Math.round(histogramData.stats.mean)}:00`
                : histTab === 'itemsPerOrder'
                ? `${histogramData.stats.mean} pcs`
                : formatMoney(histogramData.stats.mean, sym)}
            </p>
          </div>
          <div className="p-3 rounded-xl liquid-glass-subtle">
            <span className="text-[#718096] dark:text-slate-400">Median (Middle Value)</span>
            <p className="text-base font-mono font-semibold text-[#172033] dark:text-slate-100 mt-0.5 tabular-nums">
              {histTab === 'hourOfDay'
                ? `${Math.round(histogramData.stats.median)}:00`
                : histTab === 'itemsPerOrder'
                ? `${histogramData.stats.median} pcs`
                : formatMoney(histogramData.stats.median, sym)}
            </p>
          </div>
        </div>
      </section>

      {/* Mobile-Only (< 768px) Analytics Filters Pull-to-Dismiss Crystal Bottom Sheet */}
      {mobileFiltersOpen && (
        <div
          className="no-print md:hidden fixed inset-0 z-50 flex items-end justify-center bg-slate-950/35 dark:bg-black/60 backdrop-blur-[3px]"
          role="dialog"
          aria-modal="true"
          aria-label="Analytics Filters"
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
                Analytics Date &amp; Scope Filters
              </span>
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="crystal-capsule w-8 h-8 rounded-full liquid-glass-subtle flex items-center justify-center text-slate-600 dark:text-slate-300"
                aria-label="Close analytics filters"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  Start Date
                </label>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => {
                    setPreset('Custom');
                    setFromDate(e.target.value);
                  }}
                  className="w-full min-h-[40px] px-2.5 py-1.5 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                  End Date
                </label>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => {
                    setPreset('Custom');
                    setToDate(e.target.value);
                  }}
                  className="w-full min-h-[40px] px-2.5 py-1.5 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Chart Grouping
              </span>
              <div className="grid grid-cols-4 gap-1.5">
                {(['Daily', 'Weekly', 'Monthly', 'Yearly'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGrouping(g)}
                    className={`crystal-capsule min-h-[38px] px-2 text-xs font-semibold rounded-full ${
                      grouping === g ? 'btn-primary' : 'liquid-glass-subtle text-slate-900 dark:text-white'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Customer Scope
              </span>
              <LiquidGlassSelect
                aria-label="Mobile customer scope"
                value={customerScope}
                onChange={(e) => {
                  setCustomerScope(e.target.value);
                  setDrillSlice(null);
                }}
                className="w-full min-h-[40px] px-3 text-xs font-medium rounded-xl text-slate-900 dark:text-slate-100"
              >
                <option value="ALL">All Customers (Retail + Corporate)</option>
                <option value="RETAIL">Retail Customers Only</option>
                {state.corporateCustomers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.billingBasis})
                  </option>
                ))}
              </LiquidGlassSelect>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              {hasCustomFilters ? (
                <button
                  type="button"
                  onClick={() => {
                    resetFilters();
                    setMobileFiltersOpen(false);
                  }}
                  className="crystal-capsule btn-secondary min-h-[42px] px-4 text-xs font-semibold rounded-full inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setMobileFiltersOpen(false)}
                className="crystal-capsule btn-primary min-h-[42px] px-6 text-xs font-semibold rounded-full"
              >
                Apply Filters
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
