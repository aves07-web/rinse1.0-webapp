import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Calendar, FlaskConical, Plus, Search, Trash2, Truck, Wallet } from 'lucide-react';
import { ChemicalItem, ErpState, StockMovement, Supplier } from '../types/erp';
import {
  formatMoney,
  getMoneySourceAccounts,
  isDateKeyInRange,
  toDateInputValue,
} from '../utils/accounting';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import { DeleteConfirmationRequest } from './ConfirmDeleteModal';
import { SlidingTabs } from './SlidingTabs';
import { LiquidGlassSelect } from './LiquidGlassSelect';
import { ExpandableHistoryCard, WindowPaginationFooter } from './ExpandableHistoryCard';

interface InventoryViewProps {
  state: ErpState;
  initialSubTab?: 'stock' | 'suppliers' | 'movements';
  onSubTabChange?: (tab: 'stock' | 'suppliers' | 'movements') => void;
  onAddChemical: (chem: Omit<ChemicalItem, 'id'>) => void;
  onDeleteChemical?: (chemId: string) => void;
  onDeactivateChemical?: (chemId: string) => void;
  onRecordStockMovement: (params: {
    itemId: string;
    type: StockMovement['type'];
    qty: number;
    unitCost: number;
    reason: string;
    reference: string;
    paymentType?: 'Cash' | 'Bank' | 'Credit';
    paymentAccountCode?: string;
  }) => void;
  onAddSupplier: (supplier: Omit<Supplier, 'id' | 'dueBalance'>) => void;
  onDeleteSupplier?: (supplierId: string) => void;
  onDeactivateSupplier?: (supplierId: string) => void;
  onPaySupplier: (supplierId: string, amount: number, accountCode: string) => void;
  onGoToAccounting?: () => void;
  onRequestDelete?: (req: DeleteConfirmationRequest) => void;
}

export function InventoryView({
  state,
  initialSubTab,
  onSubTabChange,
  onAddChemical,
  onDeleteChemical,
  onDeactivateChemical,
  onRecordStockMovement,
  onAddSupplier,
  onDeleteSupplier,
  onDeactivateSupplier,
  onPaySupplier,
  onGoToAccounting,
  onRequestDelete,
}: InventoryViewProps) {
  const sym = state.settings.currencySymbol;
  const [subTab, setSubTab] = useState<'stock' | 'suppliers' | 'movements'>(
    initialSubTab || 'stock'
  );
  const [stockSearch, setStockSearch] = useState('');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const debouncedStockSearch = useDebouncedValue(stockSearch, 150);
  const debouncedLedgerSearch = useDebouncedValue(ledgerSearch, 150);
  const [stockLimit, setStockLimit] = useState(25);
  const [ledgerLimit, setLedgerLimit] = useState(25);
  const [supplierLimit, setSupplierLimit] = useState(25);

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);

  useEffect(() => {
    onSubTabChange?.(subTab);
  }, [subTab, onSubTabChange]);

  const moneyAccounts = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const defaultBankOrFirstCode =
    moneyAccounts.find((a) => a.channel === 'Bank')?.code || moneyAccounts[0]?.code || '1020';

  // Stock Movement Form
  const [movItemId, setMovItemId] = useState(state.chemicals[0]?.id || '');
  const [movType, setMovType] = useState<StockMovement['type']>('Consumed');
  const [movQty, setMovQty] = useState(5);
  const [movCost, setMovCost] = useState(state.chemicals[0]?.purchaseCost || 200);
  const [movSettlementCode, setMovSettlementCode] = useState<string>('CREDIT');
  const [movReason, setMovReason] = useState('');
  const [movRef, setMovRef] = useState('');

  // New Chemical Form
  const [showNewChem, setShowNewChem] = useState(false);
  const [chemName, setChemName] = useState('');
  const [chemCat, setChemCat] = useState('Detergent');
  const [chemSupId, setChemSupId] = useState(state.suppliers[0]?.id || '');
  const [chemUnit, setChemUnit] = useState('kg');
  const [chemCost, setChemCost] = useState(200);
  const [chemQty, setChemQty] = useState(0);
  const [chemThreshold, setChemThreshold] = useState(15);
  const [chemBatch, setChemBatch] = useState('BCH-2026-11');
  const [chemExpiry, setChemExpiry] = useState(() =>
    new Date(Date.now() + 180 * 86400000).toISOString().slice(0, 10)
  );

  // Supplier Payment & New Supplier
  const [supName, setSupName] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supAddr, setSupAddr] = useState('');
  const [supProducts, setSupProducts] = useState('');
  const [payAmounts, setPayAmounts] = useState<Record<string, string>>({});
  const [payAccounts, setPayAccounts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!movItemId && state.chemicals.length > 0) {
      setMovItemId(state.chemicals[0].id);
      setMovCost(state.chemicals[0].purchaseCost);
    }
  }, [movItemId, state.chemicals]);

  useEffect(() => {
    if (!chemSupId && state.suppliers.length > 0) {
      setChemSupId(state.suppliers[0].id);
    }
  }, [chemSupId, state.suppliers]);

  const [rangePreset, setRangePreset] = useState<'Today' | '7D' | '30D' | 'Month' | 'Custom' | 'All'>('30D');
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return toDateInputValue(d.toISOString());
  });
  const [endDate, setEndDate] = useState(() => toDateInputValue());

  const applyChemRangePreset = (preset: 'Today' | '7D' | '30D' | 'Month' | 'Custom' | 'All') => {
    setRangePreset(preset);
    const now = new Date();
    const today = toDateInputValue(now.toISOString());
    if (preset === 'Today') {
      setStartDate(today);
      setEndDate(today);
    } else if (preset === '7D') {
      const s = new Date(now);
      s.setDate(s.getDate() - 7);
      setStartDate(toDateInputValue(s.toISOString()));
      setEndDate(today);
    } else if (preset === '30D') {
      const s = new Date(now);
      s.setDate(s.getDate() - 30);
      setStartDate(toDateInputValue(s.toISOString()));
      setEndDate(today);
    } else if (preset === 'Month') {
      setStartDate(`${today.slice(0, 7)}-01`);
      setEndDate(today);
    }
  };

  const filteredMovements = useMemo(() => {
    if (rangePreset === 'All') return state.stockMovements;
    return state.stockMovements.filter((m) => isDateKeyInRange(m.date, startDate, endDate));
  }, [state.stockMovements, rangePreset, startDate, endDate]);

  useEffect(() => {
    setStockLimit(25);
  }, [debouncedStockSearch]);

  useEffect(() => {
    setLedgerLimit(25);
  }, [debouncedLedgerSearch, rangePreset, startDate, endDate]);

  const filteredChemicals = useMemo(() => {
    const q = debouncedStockSearch.trim().toLowerCase();
    if (!q) return state.chemicals;
    return state.chemicals.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.category.toLowerCase().includes(q) ||
        c.batchNumber.toLowerCase().includes(q)
    );
  }, [state.chemicals, debouncedStockSearch]);

  const visibleChemicals = useMemo(
    () => filteredChemicals.slice(0, stockLimit),
    [filteredChemicals, stockLimit]
  );

  const filteredLedgerMovements = useMemo(() => {
    const rev = [...filteredMovements].reverse();
    const q = debouncedLedgerSearch.trim().toLowerCase();
    if (!q) return rev;
    return rev.filter(
      (m) =>
        m.itemName.toLowerCase().includes(q) ||
        m.type.toLowerCase().includes(q) ||
        m.reference.toLowerCase().includes(q) ||
        m.reason.toLowerCase().includes(q)
    );
  }, [filteredMovements, debouncedLedgerSearch]);

  const visibleLedgerMovements = useMemo(
    () => filteredLedgerMovements.slice(0, ledgerLimit),
    [filteredLedgerMovements, ledgerLimit]
  );

  const visibleSuppliers = useMemo(
    () => state.suppliers.slice(0, supplierLimit),
    [state.suppliers, supplierLimit]
  );

  const consumptionByCategory = useMemo(() => {
    const chemMap = new Map(state.chemicals.map((c) => [c.id, c]));
    const catMap = new Map<
      string,
      {
        category: string;
        totalCost: number;
        movementCount: number;
        unitTotals: Map<string, number>;
        items: Map<
          string,
          { itemId: string; itemName: string; unit: string; qty: number; cost: number; count: number }
        >;
      }
    >();

    let grandTotalCost = 0;
    let totalMovements = 0;

    for (const m of filteredMovements) {
      if (m.type !== 'Consumed' && m.type !== 'Issued' && m.type !== 'Damaged') continue;
      const chem = chemMap.get(m.itemId);
      const category = (chem?.category || 'Uncategorized').trim() || 'Uncategorized';
      const unit = chem?.unit || 'unit';
      const qty = Math.max(0, Number(m.qty) || 0);
      const cost = Number((qty * (Number(m.unitCost) || 0)).toFixed(2));
      grandTotalCost = Number((grandTotalCost + cost).toFixed(2));
      totalMovements += 1;

      const catGroup = catMap.get(category) || {
        category,
        totalCost: 0,
        movementCount: 0,
        unitTotals: new Map<string, number>(),
        items: new Map(),
      };
      catGroup.totalCost = Number((catGroup.totalCost + cost).toFixed(2));
      catGroup.movementCount += 1;
      catGroup.unitTotals.set(unit, Number(((catGroup.unitTotals.get(unit) || 0) + qty).toFixed(2)));

      const itemKey = m.itemId || m.itemName;
      const existingItem = catGroup.items.get(itemKey) || {
        itemId: m.itemId,
        itemName: chem?.name || m.itemName,
        unit,
        qty: 0,
        cost: 0,
        count: 0,
      };
      existingItem.qty = Number((existingItem.qty + qty).toFixed(2));
      existingItem.cost = Number((existingItem.cost + cost).toFixed(2));
      existingItem.count += 1;
      catGroup.items.set(itemKey, existingItem);
      catMap.set(category, catGroup);
    }

    const categories = Array.from(catMap.values())
      .map((cat) => ({
        category: cat.category,
        totalCost: cat.totalCost,
        movementCount: cat.movementCount,
        sharePct: grandTotalCost > 0 ? Number(((cat.totalCost / grandTotalCost) * 100).toFixed(1)) : 0,
        unitSummary: Array.from(cat.unitTotals.entries())
          .map(([u, q]) => `${q} ${u}`)
          .join(' · '),
        items: Array.from(cat.items.values()).sort((a, b) => b.cost - a.cost || b.qty - a.qty),
      }))
      .sort((a, b) => b.totalCost - a.totalCost || b.movementCount - a.movementCount);

    return { categories, grandTotalCost, totalMovements };
  }, [filteredMovements, state.chemicals]);

  const totalValuation = state.chemicals.reduce(
    (s, c) => s + c.currentQty * c.purchaseCost,
    0
  );
  const lowStockCount = state.chemicals.filter((c) => c.currentQty <= c.lowStockThreshold).length;

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Chemical Inventory &amp; Suppliers
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            Consumable stock, batch expiry, low-stock alerts &amp; supplier payables
          </p>
        </div>

        <SlidingTabs
          options={[
            { id: 'stock', label: 'Stock', count: state.chemicals.length },
            { id: 'suppliers', label: 'Suppliers', count: state.suppliers.length },
            { id: 'movements', label: 'Stock Ledger' },
          ]}
          value={subTab}
          onChange={setSubTab}
          className="self-start sm:self-auto"
          ariaLabel="Inventory tabs"
        />
      </div>

      {/* Compact 2x2 Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5 min-w-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">Stock Valuation</span>
          <p className="text-base sm:text-xl font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums truncate">
            {formatMoney(totalValuation, sym)}
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5 min-w-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">Period Consumption</span>
          <p className="text-base sm:text-xl font-mono font-semibold text-[#0071E3] dark:text-[#38BDF8] mt-0.5 tabular-nums truncate">
            {formatMoney(consumptionByCategory.grandTotalCost, sym)}
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5 min-w-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">Low-Stock Alerts</span>
          <p
            className={`text-base sm:text-xl font-mono font-semibold mt-0.5 tabular-nums truncate ${
              lowStockCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
            }`}
          >
            {lowStockCount} item(s)
          </p>
        </div>
        <div className="liquid-glass rounded-2xl p-2.5 sm:p-3.5 min-w-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate block">Supplier Payables</span>
          <p className="text-base sm:text-xl font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums truncate">
            {formatMoney(
              state.suppliers.reduce((s, sup) => s + sup.dueBalance, 0),
              sym
            )}
          </p>
        </div>
      </div>

      {/* Custom Date Range Filter Bar + Category Consumption Breakdown */}
      {subTab !== 'suppliers' && (
        <ExpandableHistoryCard
          title="Category Consumption Breakdown"
          subtitle="Grouped by chemical category (Consumed, Issued & Damaged)"
          icon={<Calendar className="w-4 h-4" />}
          countBadge={
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {consumptionByCategory.categories.length} categories
            </span>
          }
          maxHeightClass="max-h-[300px]"
          bodyClassName="p-3.5 sm:p-4"
          expandLabel="Expand Category Consumption Breakdown"
          toolbar={
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(['Today', '7D', '30D', 'Month', 'All'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => applyChemRangePreset(preset)}
                  className={`px-3 py-1.5 min-h-[36px] rounded-lg ${
                    rangePreset === preset ? 'btn-primary' : 'btn-secondary'
                  }`}
                >
                  {preset === '7D'
                    ? '7 Days'
                    : preset === '30D'
                    ? '30 Days'
                    : preset === 'Month'
                    ? 'This Month'
                    : preset}
                </button>
              ))}
              <input
                type="date"
                aria-label="Start Date"
                value={startDate}
                onChange={(e) => {
                  setRangePreset('Custom');
                  setStartDate(e.target.value);
                }}
                className="px-2.5 py-1.5 min-h-[36px] rounded-lg border text-slate-900 dark:text-slate-100 font-mono"
              />
              <span className="text-slate-400 dark:text-slate-400">to</span>
              <input
                type="date"
                aria-label="End Date"
                value={endDate}
                onChange={(e) => {
                  setRangePreset('Custom');
                  setEndDate(e.target.value);
                }}
                className="px-2.5 py-1.5 min-h-[36px] rounded-lg border text-slate-900 dark:text-slate-100 font-mono"
              />
            </div>
          }
          renderExpanded={() =>
            consumptionByCategory.categories.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                No chemical consumption movements recorded in the selected date range.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
                {consumptionByCategory.categories.map((cat) => (
                  <div
                    key={cat.category}
                    className="liquid-glass-subtle rounded-xl p-4 space-y-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{cat.category}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                          {cat.unitSummary} · {cat.movementCount} movement(s)
                        </p>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <p className="font-semibold text-[#0071E3] dark:text-[#38BDF8]">
                          {formatMoney(cat.totalCost, sym)}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400">{cat.sharePct}% share</p>
                      </div>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0071E3]"
                        style={{ width: `${Math.min(100, Math.max(4, cat.sharePct))}%` }}
                      />
                    </div>
                    <div className="pt-2 border-t border-slate-100 dark:border-white/12 space-y-1 tabular-nums">
                      {cat.items.map((item) => (
                        <div key={item.itemId || item.itemName} className="flex justify-between gap-2 text-[11px]">
                          <span className="text-slate-700 dark:text-slate-300 truncate">{item.itemName}</span>
                          <span className="font-mono text-slate-900 dark:text-slate-100 shrink-0">
                            {item.qty} {item.unit} ({formatMoney(item.cost, sym)})
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          }
        >
          {consumptionByCategory.categories.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
              No chemical consumption movements recorded in the selected date range.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
              {consumptionByCategory.categories.map((cat) => (
                <div
                  key={cat.category}
                  className="liquid-glass-subtle rounded-xl p-4 space-y-2.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-slate-100">{cat.category}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                        {cat.unitSummary} · {cat.movementCount} movement(s)
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <p className="font-semibold text-[#0071E3] dark:text-[#38BDF8]">
                        {formatMoney(cat.totalCost, sym)}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400">{cat.sharePct}% share</p>
                    </div>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0071E3]"
                      style={{ width: `${Math.min(100, Math.max(4, cat.sharePct))}%` }}
                    />
                  </div>
                  <div className="pt-2 border-t border-slate-100 dark:border-white/12 space-y-1 tabular-nums">
                    {cat.items.map((item) => (
                      <div key={item.itemId || item.itemName} className="flex justify-between gap-2 text-[11px]">
                        <span className="text-slate-700 dark:text-slate-300 truncate">{item.itemName}</span>
                        <span className="font-mono text-slate-900 dark:text-slate-100 shrink-0">
                          {item.qty} {item.unit} ({formatMoney(item.cost, sym)})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </ExpandableHistoryCard>
      )}

      {subTab === 'stock' && (
        <div className="space-y-6">
          {/* Stock Receive / Issue / Consume Action Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const target = state.chemicals.find((c) => c.id === movItemId) || state.chemicals[0];
              if (!target || movQty <= 0) return;
              onRecordStockMovement({
                itemId: target.id,
                type: movType,
                qty: movQty,
                unitCost: movCost,
                reason: movReason.trim() || `${movType} operation`,
                reference: movRef.trim() || `REF-${Date.now().toString().slice(-4)}`,
                paymentType:
                  movType === 'Received'
                    ? movSettlementCode === 'CREDIT'
                      ? 'Credit'
                      : moneyAccounts.find((a) => a.code === movSettlementCode)?.channel === 'Cash'
                      ? 'Cash'
                      : 'Bank'
                    : undefined,
                paymentAccountCode: movType === 'Received' ? movSettlementCode : undefined,
              });
              setMovReason('');
              setMovRef('');
            }}
            className="liquid-glass rounded-2xl p-6 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Record Stock Purchase, Issue, Consumption or Adjustment (Auto-Posts Accounting)
              </h2>
              <button
                type="button"
                onClick={() => setShowNewChem((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline"
              >
                <Plus className="w-3.5 h-3.5" />
                {showNewChem ? 'Hide New Chemical' : 'Add Chemical SKU'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-3">
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Chemical / Consumable</label>
                <LiquidGlassSelect
                  value={movItemId}
                  onChange={(e) => {
                    setMovItemId(e.target.value);
                    const found = state.chemicals.find((c) => c.id === e.target.value);
                    if (found) setMovCost(found.purchaseCost);
                  }}
                  className="w-full px-2.5 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  {state.chemicals.length === 0 && (
                    <option value="">No chemicals in stock yet</option>
                  )}
                  {state.chemicals.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.currentQty} {c.unit})
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Movement Type</label>
                <LiquidGlassSelect
                  value={movType}
                  onChange={(e) => setMovType(e.target.value as StockMovement['type'])}
                  className="w-full px-2.5 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  <option value="Received">Received (Purchase)</option>
                  <option value="Consumed">Consumed in Wash</option>
                  <option value="Issued">Issued to Floor</option>
                  <option value="Returned">Returned to Supplier</option>
                  <option value="Damaged">Damaged / Spoiled</option>
                  <option value="Adjusted">Stock Adjustment</option>
                </LiquidGlassSelect>
              </div>
              <div className="md:col-span-1">
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Qty</label>
                <input
                  type="number"
                  min={0.5}
                  step="0.5"
                  value={movQty}
                  onChange={(e) => setMovQty(Number(e.target.value))}
                  className="w-full px-2.5 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Unit Cost ({sym})</label>
                <input
                  type="number"
                  min={0}
                  value={movCost}
                  onChange={(e) => setMovCost(Number(e.target.value))}
                  className="w-full px-2.5 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              {movType === 'Received' && (
                <div className="md:col-span-2">
                  <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Settlement</label>
                  <LiquidGlassSelect
                    value={movSettlementCode}
                    onChange={(e) => setMovSettlementCode(e.target.value)}
                    className="w-full px-2.5 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                  >
                    <option value="CREDIT">Supplier Credit (AP)</option>
                    {moneyAccounts.map((acc) => (
                      <option key={acc.code} value={acc.code}>
                        {acc.name} ({acc.channel || 'Asset'})
                      </option>
                    ))}
                  </LiquidGlassSelect>
                </div>
              )}
              <div className={movType === 'Received' ? 'md:col-span-2 flex gap-2' : 'md:col-span-4 flex gap-2'}>
                <input
                  type="text"
                  value={movReason}
                  onChange={(e) => setMovReason(e.target.value)}
                  placeholder="Reason / Batch ref..."
                  className="flex-1 min-w-0 px-2.5 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                />
                <button
                  type="submit"
                  className="btn-primary px-4 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold rounded-xl whitespace-nowrap active:scale-[0.97]"
                >
                  Post
                </button>
              </div>
            </div>
          </form>

          {showNewChem && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!chemName.trim()) return;
                onAddChemical({
                  name: chemName.trim(),
                  category: chemCat,
                  supplierId: chemSupId,
                  unit: chemUnit,
                  purchaseCost: chemCost,
                  currentQty: chemQty,
                  lowStockThreshold: chemThreshold,
                  batchNumber: chemBatch,
                  expiryDate: new Date(chemExpiry).toISOString(),
                });
                setChemName('');
                setShowNewChem(false);
              }}
              className="liquid-glass rounded-2xl p-6 grid grid-cols-2 md:grid-cols-4 gap-3"
            >
              <input
                required
                value={chemName}
                onChange={(e) => setChemName(e.target.value)}
                placeholder="Chemical / Consumable name"
                className="col-span-2 px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
              />
              <input
                value={chemCat}
                onChange={(e) => setChemCat(e.target.value)}
                placeholder="Category (Detergent, Bleach...)"
                className="px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
              />
              <LiquidGlassSelect
                value={chemUnit}
                onChange={(e) => setChemUnit(e.target.value)}
                className="px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
              >
                <option value="kg">kg</option>
                <option value="litre">litre</option>
                <option value="bottle">bottle</option>
                <option value="pack">pack</option>
              </LiquidGlassSelect>
              <LiquidGlassSelect
                value={chemSupId}
                onChange={(e) => setChemSupId(e.target.value)}
                className="px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
              >
                {state.suppliers.length === 0 && (
                  <option value="">No supplier (Optional)</option>
                )}
                {state.suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </LiquidGlassSelect>
              <input
                type="number"
                value={chemCost}
                onChange={(e) => setChemCost(Number(e.target.value))}
                placeholder="Unit cost"
                className="px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
              />
              <input
                type="number"
                value={chemThreshold}
                onChange={(e) => setChemThreshold(Number(e.target.value))}
                placeholder="Alert threshold"
                className="px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
              />
              <input
                type="date"
                value={chemExpiry}
                onChange={(e) => setChemExpiry(e.target.value)}
                className="px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
              />
              <button
                type="submit"
                className="btn-primary col-span-2 md:col-span-4 px-4 py-2.5 min-h-[40px] text-xs font-semibold rounded-xl active:scale-[0.97]"
              >
                Save Chemical SKU
              </button>
            </form>
          )}

          {/* Stock Table inside Compact Bounded Scroll Window */}
          <ExpandableHistoryCard
            title="Chemical & Consumable Stock Matrix"
            subtitle="Live on-hand quantities, low-stock thresholds, expiry countdowns & valuations"
            icon={<FlaskConical className="w-4 h-4" />}
            countBadge={
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                {filteredChemicals.length} SKUs
              </span>
            }
            maxHeightClass="max-h-[380px]"
            expandLabel="Expand Chemical Stock Matrix"
            toolbar={
              <div className="relative max-w-md">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={stockSearch}
                  onChange={(e) => setStockSearch(e.target.value)}
                  placeholder="Search chemical, category, or batch..."
                  className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none"
                />
              </div>
            }
            footer={
              <WindowPaginationFooter
                shownCount={visibleChemicals.length}
                totalCount={filteredChemicals.length}
                onShowMore={() => setStockLimit((n) => n + 25)}
                onShowAll={() => setStockLimit(filteredChemicals.length)}
                itemLabel="chemicals"
              />
            }
            renderExpanded={() => (
              <table className="w-full text-left text-xs border-collapse erp-table">
                <thead>
                  <tr className="border-b border-slate-200/80 dark:border-white/12 font-semibold whitespace-nowrap">
                    <th className="py-3 px-4">Chemical / Consumable</th>
                    <th className="py-3 px-4">Category · Batch</th>
                    <th className="py-3 px-4">Expiry</th>
                    <th className="py-3 px-4 text-right">Stock on Hand</th>
                    <th className="py-3 px-4 text-right">Unit Cost</th>
                    <th className="py-3 px-4 text-right">Valuation</th>
                    {onRequestDelete && <th className="py-3 px-4 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                  {filteredChemicals.length === 0 && (
                    <tr>
                      <td
                        colSpan={onRequestDelete ? 7 : 6}
                        className="py-8 text-center text-xs text-slate-400 dark:text-slate-400"
                      >
                        No chemical SKUs match your filter.
                      </td>
                    </tr>
                  )}
                  {filteredChemicals.map((c) => {
                    const isLow = c.currentQty <= c.lowStockThreshold;
                    const daysToExp = Math.ceil(
                      (new Date(c.expiryDate).getTime() - Date.now()) / 86400000
                    );
                    const expiringSoon = daysToExp <= 30;
                    const hasMovements = state.stockMovements.some((m) => m.itemId === c.id);

                    return (
                      <tr key={c.id} className={c.active === false ? 'opacity-55' : ''}>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <p className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                            <FlaskConical className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400" />
                            <span className={c.active === false ? 'line-through text-slate-400 dark:text-slate-400' : ''}>
                              {c.name}
                            </span>
                            {c.active === false && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded liquid-glass-subtle text-slate-600 dark:text-slate-300">
                                Inactive
                              </span>
                            )}
                          </p>
                          {isLow && c.active !== false && (
                            <p className="text-[11px] text-amber-700 dark:text-amber-400 font-medium flex items-center gap-1 mt-0.5">
                              <AlertTriangle className="w-3 h-3" />
                              Low stock (below {c.lowStockThreshold} {c.unit})
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {c.category} · <span className="font-mono">{c.batchNumber}</span>
                        </td>
                        <td
                          className={`py-3 px-4 font-mono tabular-nums whitespace-nowrap ${
                            expiringSoon ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {new Date(c.expiryDate).toLocaleDateString()} ({daysToExp}d)
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {c.currentQty} {c.unit}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                          {formatMoney(c.purchaseCost, sym)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {formatMoney(c.currentQty * c.purchaseCost, sym)}
                        </td>
                        {onRequestDelete && (
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                onRequestDelete({
                                  itemType: 'Stock Item',
                                  itemNameOrId: `${c.name} (${c.batchNumber})`,
                                  bodyText:
                                    hasMovements || c.currentQty > 0
                                      ? `"${c.name}" has ${c.currentQty} ${c.unit} on hand or posted stock ledger movements.`
                                      : `Delete chemical SKU "${c.name}"?`,
                                  linkedInfo:
                                    hasMovements || c.currentQty > 0
                                      ? 'Inventory items with stock history or valuation should be deactivated to preserve asset records.'
                                      : undefined,
                                  alternativeLabel:
                                    c.active !== false && onDeactivateChemical
                                      ? 'Deactivate Instead'
                                      : undefined,
                                  onAlternative:
                                    c.active !== false && onDeactivateChemical
                                      ? () => onDeactivateChemical(c.id)
                                      : undefined,
                                  onConfirmDelete:
                                    !hasMovements && c.currentQty <= 0 && onDeleteChemical
                                      ? () => onDeleteChemical(c.id)
                                      : undefined,
                                })
                              }
                              className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors"
                              title={`Delete or deactivate ${c.name}`}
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
            )}
          >
            <table className="w-full text-left text-xs border-collapse erp-table">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/12 font-semibold whitespace-nowrap">
                  <th className="py-3 px-4">Chemical / Consumable</th>
                  <th className="py-3 px-4">Category · Batch</th>
                  <th className="py-3 px-4">Expiry</th>
                  <th className="py-3 px-4 text-right">Stock on Hand</th>
                  <th className="py-3 px-4 text-right">Unit Cost</th>
                  <th className="py-3 px-4 text-right">Valuation</th>
                  {onRequestDelete && <th className="py-3 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                {visibleChemicals.length === 0 && (
                  <tr>
                    <td
                      colSpan={onRequestDelete ? 7 : 6}
                      className="py-8 text-center text-xs text-slate-400 dark:text-slate-400"
                    >
                      {state.chemicals.length === 0
                        ? 'No chemical SKUs added yet. Click "Add Chemical SKU" above to add your inventory items.'
                        : 'No chemical SKUs match your search.'}
                    </td>
                  </tr>
                )}
                {visibleChemicals.map((c) => {
                  const isLow = c.currentQty <= c.lowStockThreshold;
                  const daysToExp = Math.ceil(
                    (new Date(c.expiryDate).getTime() - Date.now()) / 86400000
                  );
                  const expiringSoon = daysToExp <= 30;
                  const hasMovements = state.stockMovements.some((m) => m.itemId === c.id);

                  return (
                    <tr key={c.id} className={c.active === false ? 'opacity-55' : ''}>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <p className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                          <FlaskConical className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400" />
                          <span className={c.active === false ? 'line-through text-slate-400 dark:text-slate-400' : ''}>
                            {c.name}
                          </span>
                          {c.active === false && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded liquid-glass-subtle text-slate-600 dark:text-slate-300">
                              Inactive
                            </span>
                          )}
                        </p>
                        {isLow && c.active !== false && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-400 font-medium flex items-center gap-1 mt-0.5">
                            <AlertTriangle className="w-3 h-3" />
                            Low stock (below {c.lowStockThreshold} {c.unit})
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {c.category} · <span className="font-mono">{c.batchNumber}</span>
                      </td>
                      <td
                        className={`py-3 px-4 font-mono tabular-nums whitespace-nowrap ${
                          expiringSoon ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {new Date(c.expiryDate).toLocaleDateString()} ({daysToExp}d)
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {c.currentQty} {c.unit}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatMoney(c.purchaseCost, sym)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {formatMoney(c.currentQty * c.purchaseCost, sym)}
                      </td>
                      {onRequestDelete && (
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() =>
                              onRequestDelete({
                                itemType: 'Stock Item',
                                itemNameOrId: `${c.name} (${c.batchNumber})`,
                                bodyText:
                                  hasMovements || c.currentQty > 0
                                    ? `"${c.name}" has ${c.currentQty} ${c.unit} on hand or posted stock ledger movements.`
                                    : `Delete chemical SKU "${c.name}"?`,
                                linkedInfo:
                                  hasMovements || c.currentQty > 0
                                    ? 'Inventory items with stock history or valuation should be deactivated to preserve asset records.'
                                    : undefined,
                                alternativeLabel:
                                  c.active !== false && onDeactivateChemical
                                    ? 'Deactivate Instead'
                                    : undefined,
                                onAlternative:
                                  c.active !== false && onDeactivateChemical
                                    ? () => onDeactivateChemical(c.id)
                                    : undefined,
                                onConfirmDelete:
                                  !hasMovements && c.currentQty <= 0 && onDeleteChemical
                                    ? () => onDeleteChemical(c.id)
                                    : undefined,
                              })
                            }
                            className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors"
                            title={`Delete or deactivate ${c.name}`}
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
          </ExpandableHistoryCard>
        </div>
      )}

      {subTab === 'suppliers' && (
        <div className="bento-dense-grid grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-7">
            <ExpandableHistoryCard
              title="Chemical & Consumable Suppliers"
              subtitle="Payable balances & direct settlement channels"
              icon={<Truck className="w-4 h-4" />}
              countBadge={
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                  {state.suppliers.length} suppliers
                </span>
              }
              maxHeightClass="max-h-[420px]"
              bodyClassName="p-3.5 sm:p-4 space-y-3"
              expandLabel="Expand Suppliers Directory"
              footer={
                <WindowPaginationFooter
                  shownCount={visibleSuppliers.length}
                  totalCount={state.suppliers.length}
                  onShowMore={() => setSupplierLimit((n) => n + 25)}
                  onShowAll={() => setSupplierLimit(state.suppliers.length)}
                  itemLabel="suppliers"
                />
              }
              renderExpanded={() => (
                <div className="space-y-3">
                  {state.suppliers.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-400 dark:text-slate-400">
                      No suppliers added yet.
                    </div>
                  ) : (
                    state.suppliers.map((sup) => (
                      <div key={sup.id} className="liquid-glass-subtle rounded-2xl p-4 sm:p-5 space-y-3.5">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div>
                            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                              <span className="font-mono font-semibold">{sup.id}</span>
                              <span>·</span>
                              <span>{sup.phone}</span>
                            </div>
                            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-1 flex items-center gap-1.5">
                              <Truck className="w-4 h-4 text-slate-400 dark:text-slate-400" />
                              {sup.name}
                            </h3>
                            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                              {sup.address} · Supplies: {sup.suppliedProducts}
                            </p>
                          </div>
                          <div className="flex items-start gap-3">
                            <div className="text-right tabular-nums">
                              <span className="text-xs text-slate-500 dark:text-slate-400">Payable Due</span>
                              <p
                                className={`text-lg font-mono font-semibold ${
                                  sup.dueBalance > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
                                }`}
                              >
                                {formatMoney(sup.dueBalance, sym)}
                              </p>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            >
              {state.suppliers.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-400 dark:text-slate-400">
                  No suppliers added yet. Use the form on the right to add a supplier.
                </div>
              )}
              {visibleSuppliers.map((sup) => (
                <div key={sup.id} className="liquid-glass-subtle rounded-2xl p-4 sm:p-5 space-y-3.5">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono font-semibold">{sup.id}</span>
                        <span>·</span>
                        <span>{sup.phone}</span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mt-1 flex items-center gap-1.5">
                        <Truck className="w-4 h-4 text-slate-400 dark:text-slate-400" />
                        {sup.name}
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        {sup.address} · Supplies: {sup.suppliedProducts}
                      </p>
                    </div>

                    <div className="flex items-start gap-3">
                      <div className="text-right tabular-nums">
                        <span className="text-xs text-slate-500 dark:text-slate-400">Payable Due</span>
                        <p
                          className={`text-lg font-mono font-semibold ${
                            sup.dueBalance > 0 ? 'text-amber-700 dark:text-amber-400' : 'text-emerald-700 dark:text-emerald-400'
                          }`}
                        >
                          {formatMoney(sup.dueBalance, sym)}
                        </p>
                      </div>
                      {onRequestDelete && (
                        <button
                          type="button"
                          onClick={() => {
                            const linkedChems = state.chemicals.filter(
                              (ch) => ch.supplierId === sup.id
                            ).length;
                            const hasPayable = sup.dueBalance > 0;
                            onRequestDelete({
                              itemType: 'Supplier',
                              itemNameOrId: `${sup.name} (${sup.id})`,
                              bodyText:
                                hasPayable || linkedChems > 0
                                  ? `Supplier "${sup.name}" has ${linkedChems} linked chemical(s) and ${formatMoney(sup.dueBalance, sym)} payable balance.`
                                  : `Permanently delete supplier "${sup.name}"?`,
                              linkedInfo:
                                hasPayable || linkedChems > 0
                                  ? 'Suppliers with outstanding payables or linked stock items should be deactivated instead of deleted.'
                                  : undefined,
                              alternativeLabel:
                                sup.active !== false && onDeactivateSupplier
                                  ? 'Deactivate Instead'
                                  : undefined,
                              onAlternative:
                                sup.active !== false && onDeactivateSupplier
                                  ? () => onDeactivateSupplier(sup.id)
                                  : undefined,
                              accountingProtected: hasPayable,
                              onConfirmDelete:
                                !hasPayable && linkedChems === 0 && onDeleteSupplier
                                  ? () => onDeleteSupplier(sup.id)
                                  : undefined,
                            });
                          }}
                          className="p-2 rounded-lg border border-red-300/40 dark:border-red-400/30 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 transition-colors"
                          title="Delete or Deactivate supplier"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {sup.dueBalance > 0 && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const amt = Number(payAmounts[sup.id] || 0);
                        if (Number.isNaN(amt) || amt <= 0) return;
                        const chosenCode = payAccounts[sup.id] || defaultBankOrFirstCode;
                        onPaySupplier(sup.id, amt, chosenCode);
                        setPayAmounts((prev) => ({ ...prev, [sup.id]: '' }));
                      }}
                      className="pt-3 border-t border-slate-200/70 dark:border-white/12 flex flex-wrap items-center justify-end gap-2"
                    >
                      <LiquidGlassSelect
                        value={payAccounts[sup.id] || defaultBankOrFirstCode}
                        onChange={(e) =>
                          setPayAccounts((prev) => ({ ...prev, [sup.id]: e.target.value }))
                        }
                        className="px-2.5 py-1.5 min-h-[38px] text-xs rounded-lg text-slate-900 dark:text-slate-100"
                      >
                        {moneyAccounts.map((acc) => (
                          <option key={acc.code} value={acc.code}>
                            {acc.name} ({acc.channel || 'Asset'})
                          </option>
                        ))}
                      </LiquidGlassSelect>
                      <input
                        type="number"
                        min={1}
                        max={sup.dueBalance}
                        value={payAmounts[sup.id] || ''}
                        onChange={(e) =>
                          setPayAmounts((prev) => ({ ...prev, [sup.id]: e.target.value }))
                        }
                        placeholder={`Pay (${sym})`}
                        className="w-28 px-2.5 py-1.5 min-h-[38px] text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                      />
                      <button
                        type="submit"
                        className="btn-primary inline-flex items-center gap-1 px-3.5 py-1.5 min-h-[38px] text-xs font-semibold rounded-lg"
                      >
                        <Wallet className="w-3.5 h-3.5" />
                        Pay Payable
                      </button>
                    </form>
                  )}
                </div>
              ))}
            </ExpandableHistoryCard>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!supName.trim()) return;
              onAddSupplier({
                name: supName.trim(),
                phone: supPhone.trim(),
                address: supAddr.trim(),
                suppliedProducts: supProducts.trim(),
              });
              setSupName('');
              setSupPhone('');
              setSupAddr('');
              setSupProducts('');
            }}
            className="lg:col-span-5 liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3"
          >
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">Add Chemical / Consumable Supplier</h3>
            <input
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              placeholder="Supplier company name"
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
            />
            <input
              required
              value={supPhone}
              onChange={(e) => setSupPhone(e.target.value)}
              placeholder="Phone number"
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
            />
            <input
              value={supAddr}
              onChange={(e) => setSupAddr(e.target.value)}
              placeholder="Address"
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
            />
            <input
              value={supProducts}
              onChange={(e) => setSupProducts(e.target.value)}
              placeholder="Supplied chemicals / packaging..."
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
            />
            <button
              type="submit"
              className="btn-primary w-full px-4 py-2.5 min-h-[44px] sm:min-h-[38px] text-xs font-semibold rounded-xl active:scale-[0.97]"
            >
              Save Supplier Profile
            </button>
          </form>
        </div>
      )}

      {subTab === 'movements' && (
        <ExpandableHistoryCard
          title="Stock Movement Ledger"
          subtitle="Audit-protected chemical purchases, washroom consumption, issues & adjustments"
          icon={<FlaskConical className="w-4 h-4" />}
          countBadge={
            <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-slate-900/5 dark:bg-white/10 text-slate-600 dark:text-slate-300">
              {filteredLedgerMovements.length} entries
            </span>
          }
          maxHeightClass="max-h-[400px]"
          expandLabel="Expand Stock Movement Ledger"
          toolbar={
            <div className="relative max-w-md">
              <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="Search item, event type, reference, or reason..."
                className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none"
              />
            </div>
          }
          footer={
            <WindowPaginationFooter
              shownCount={visibleLedgerMovements.length}
              totalCount={filteredLedgerMovements.length}
              onShowMore={() => setLedgerLimit((n) => n + 25)}
              onShowAll={() => setLedgerLimit(filteredLedgerMovements.length)}
              itemLabel="movements"
            />
          }
          renderExpanded={() => (
            <table className="w-full text-left text-xs border-collapse erp-table">
              <thead>
                <tr className="border-b border-slate-200/80 dark:border-white/12 font-semibold whitespace-nowrap">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Item</th>
                  <th className="py-3 px-4">Event</th>
                  <th className="py-3 px-4">Reference &amp; Reason</th>
                  <th className="py-3 px-4 text-right">Qty</th>
                  <th className="py-3 px-4 text-right">Value</th>
                  {onRequestDelete && <th className="py-3 px-4 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                {filteredLedgerMovements.length === 0 && (
                  <tr>
                    <td
                      colSpan={onRequestDelete ? 7 : 6}
                      className="py-8 text-center text-xs text-slate-400 dark:text-slate-400"
                    >
                      No stock movements found in this date range.
                    </td>
                  </tr>
                )}
                {filteredLedgerMovements.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {new Date(m.date).toLocaleDateString()}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">{m.itemName}</td>
                    <td className="py-2.5 px-4 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">{m.type}</td>
                    <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                      {m.reference} — {m.reason}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">{m.qty}</td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatMoney(m.qty * m.unitCost, sym)}
                    </td>
                    {onRequestDelete && (
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() =>
                            onRequestDelete({
                              itemType: 'Stock Movement',
                              itemNameOrId: `${m.reference} (${m.itemName} · ${m.type})`,
                              bodyText:
                                'Posted stock movements update chemical inventory asset balances and supplier payables in the General Ledger.',
                              linkedInfo:
                                'Cannot plain-delete posted stock movements. Post an opposite Stock Adjustment or reverse the ledger journal entry in Accounting.',
                              accountingProtected: true,
                              alternativeLabel: onGoToAccounting
                                ? 'Reverse in Accounting'
                                : undefined,
                              onAlternative: onGoToAccounting,
                            })
                          }
                          className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors"
                          title="Audit-protected stock ledger entry"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        >
          <table className="w-full text-left text-xs border-collapse erp-table">
            <thead>
              <tr className="border-b border-slate-200/80 dark:border-white/12 font-semibold whitespace-nowrap">
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Item</th>
                <th className="py-3 px-4">Event</th>
                <th className="py-3 px-4">Reference &amp; Reason</th>
                <th className="py-3 px-4 text-right">Qty</th>
                <th className="py-3 px-4 text-right">Value</th>
                {onRequestDelete && <th className="py-3 px-4 text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
              {visibleLedgerMovements.length === 0 && (
                <tr>
                  <td
                    colSpan={onRequestDelete ? 7 : 6}
                    className="py-8 text-center text-xs text-slate-400 dark:text-slate-400"
                  >
                    No stock movements found in this date range.
                  </td>
                </tr>
              )}
              {visibleLedgerMovements.map((m) => (
                <tr key={m.id}>
                  <td className="py-2.5 px-4 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {new Date(m.date).toLocaleDateString()}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">{m.itemName}</td>
                  <td className="py-2.5 px-4 font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap">{m.type}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                    {m.reference} — {m.reason}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">{m.qty}</td>
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {formatMoney(m.qty * m.unitCost, sym)}
                  </td>
                  {onRequestDelete && (
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          onRequestDelete({
                            itemType: 'Stock Movement',
                            itemNameOrId: `${m.reference} (${m.itemName} · ${m.type})`,
                            bodyText:
                              'Posted stock movements update chemical inventory asset balances and supplier payables in the General Ledger.',
                            linkedInfo:
                              'Cannot plain-delete posted stock movements. Post an opposite Stock Adjustment or reverse the ledger journal entry in Accounting.',
                            accountingProtected: true,
                            alternativeLabel: onGoToAccounting
                              ? 'Reverse in Accounting'
                              : undefined,
                            onAlternative: onGoToAccounting,
                          })
                        }
                        className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors"
                        title="Audit-protected stock ledger entry"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </ExpandableHistoryCard>
      )}
    </div>
  );
}
