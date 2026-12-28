import { useEffect, useMemo, useState } from 'react';
import { Clock, Pencil, Plus, Search, SlidersHorizontal, Trash2, UserPlus, Users, Wallet, X } from 'lucide-react';
import { Customer, CustomerCategory, ErpState, PaymentSplit } from '../types/erp';
import {
  DueAllocationInput,
  formatMoney,
  getMoneySourceAccounts,
  isCancelledOrder,
  isVoidedInvoice,
  toDateInputValue,
} from '../utils/accounting';
import { useDebouncedValue } from '../hooks/useDebouncedValue';
import {
  DEFAULT_ID_FORMATS,
  generateNextSmartId,
  getExistingIdsForType,
  validateCustomSmartId,
} from '../utils/smartId';
import { DeleteConfirmationRequest } from './ConfirmDeleteModal';
import { QuickAddMoneyAccountParams, SplitPaymentInput } from './SplitPaymentInput';
import { LiquidGlassSelect } from './LiquidGlassSelect';
import { ExpandableHistoryCard, WindowPaginationFooter } from './ExpandableHistoryCard';

interface CustomersViewProps {
  state: ErpState;
  isOwner?: boolean;
  canEditIssuedIds?: boolean;
  onAddCustomer: (
    customer: Omit<Customer, 'id' | 'registeredAt' | 'outstandingBalance' | 'advanceBalance'>,
    options?: { customId?: string; advanceCounterTo?: number }
  ) => void;
  onOwnerUpdateCustomer?: (
    customerId: string,
    patch: {
      name: string;
      phone: string;
      altPhone?: string;
      address: string;
      categoryId: string;
      notes: string;
      outstandingBalance?: number;
      advanceBalance?: number;
      adjustmentDate?: string;
      adjustmentOffsetCode?: string;
      reason?: string;
    }
  ) => void;
  onRenameCustomerId?: (oldId: string, newId: string) => boolean;
  onDeleteCustomer?: (customerId: string) => void;
  onDeactivateCustomer?: (customerId: string) => void;
  onAddCategory: (cat: Omit<CustomerCategory, 'id'>) => void;
  onDeleteCategory?: (catId: string) => void;
  onUpsertCustomPrice: (customerId: string, productId: string, serviceId: string, price: number) => void;
  onDeleteCustomerCustomPrice?: (priceId: string) => void;
  onCollectDueOrAdvance: (params: {
    customerId: string;
    amount: number;
    mode: 'Due Collection' | 'Customer Advance';
    paymentAccountCode: string;
    paymentSplits?: PaymentSplit[];
    allocations?: DueAllocationInput[];
  }) => void;
  onAddMoneyAccount?: (params: QuickAddMoneyAccountParams) => string | null;
  onRequestDelete?: (req: DeleteConfirmationRequest) => void;
}

export function CustomersView({
  state,
  isOwner = false,
  canEditIssuedIds = false,
  onAddCustomer,
  onOwnerUpdateCustomer,
  onRenameCustomerId,
  onDeleteCustomer,
  onDeactivateCustomer,
  onAddCategory,
  onDeleteCategory,
  onUpsertCustomPrice,
  onDeleteCustomerCustomPrice,
  onCollectDueOrAdvance,
  onAddMoneyAccount,
  onRequestDelete,
}: CustomersViewProps) {
  const sym = state.settings.currencySymbol;
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 150);
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<string>('ALL');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(state.customers[0]?.id || '');
  const [custLimit, setCustLimit] = useState(25);
  const [custOrderLimit, setCustOrderLimit] = useState(25);
  const [showNewForm, setShowNewForm] = useState(false);

  // New Customer Form
  const [customId, setCustomId] = useState(() => generateNextSmartId(state, 'customer').id);
  const [continueNumbering, setContinueNumbering] = useState(false);
  const [idError, setIdError] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [altPhone, setAltPhone] = useState('');
  const [address, setAddress] = useState('');
  const [categoryId, setCategoryId] = useState(state.categories[0]?.id || 'cat-std');
  const [notes, setNotes] = useState('');

  // Authorized Issued ID Edit state
  const [editingIdMode, setEditingIdMode] = useState(false);
  const [renameIdInput, setRenameIdInput] = useState('');
  const [renameIdError, setRenameIdError] = useState('');

  useEffect(() => {
    if (showNewForm) {
      setCustomId(generateNextSmartId(state, 'customer').id);
      setIdError('');
      setContinueNumbering(false);
    }
  }, [showNewForm, state.customers.length, state.idFormats]);

  // Custom Price Form
  const [cpProdId, setCpProdId] = useState(state.products[0]?.id || '');
  const [cpSrvId, setCpSrvId] = useState(state.services[0]?.id || '');
  const [cpPrice, setCpPrice] = useState('');

  useEffect(() => {
    const firstProd = state.products.find((p) => p.active)?.id || '';
    const firstSrv = state.services.find((s) => s.active)?.id || '';
    if (!cpProdId && firstProd) setCpProdId(firstProd);
    if (!cpSrvId && firstSrv) setCpSrvId(firstSrv);
  }, [state.products, state.services, cpProdId, cpSrvId]);

  const moneyAccounts = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const defaultMoneyAccountCode = moneyAccounts[0]?.code || '1010';

  // Payment / Advance Form
  const [payMode, setPayMode] = useState<'Due Collection' | 'Customer Advance'>('Due Collection');
  const [paySplits, setPaySplits] = useState<PaymentSplit[]>(() => [
    { accountCode: defaultMoneyAccountCode, accountName: moneyAccounts[0]?.name, amount: 0 },
  ]);
  const [allocAmounts, setAllocAmounts] = useState<Record<string, string>>({});

  useEffect(() => {
    setAllocAmounts({});
  }, [selectedCustomerId, payMode]);

  // New Category inline
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState('#0071E3');

  // Owner Customize Customer Modal
  const [custModalOpen, setCustModalOpen] = useState(false);
  const [eName, setEName] = useState('');
  const [ePhone, setEPhone] = useState('');
  const [eAltPhone, setEAltPhone] = useState('');
  const [eAddress, setEAddress] = useState('');
  const [eCatId, setECatId] = useState('');
  const [eNotes, setENotes] = useState('');
  const [eOutBal, setEOutBal] = useState(0);
  const [eAdvBal, setEAdvBal] = useState(0);
  const [eAdjDate, setEAdjDate] = useState(() => toDateInputValue());
  const [eAdjOffset, setEAdjOffset] = useState('3040');
  const [eAdjReason, setEAdjReason] = useState('Owner customer balance adjustment');

  const filteredCustomers = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    return state.customers.filter((c) => {
      const matchesCat = selectedCategoryFilter === 'ALL' || c.categoryId === selectedCategoryFilter;
      const matchesSearch =
        !q ||
        c.id.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q);
      return matchesCat && matchesSearch;
    });
  }, [state.customers, selectedCategoryFilter, debouncedSearch]);

  useEffect(() => {
    setCustLimit(25);
  }, [debouncedSearch, selectedCategoryFilter]);

  const activeCustomer =
    state.customers.find((c) => c.id === selectedCustomerId) || filteredCustomers[0] || null;

  useEffect(() => {
    setCustOrderLimit(25);
  }, [activeCustomer?.id]);

  const activeCategory = activeCustomer
    ? state.categories.find((cat) => cat.id === activeCustomer.categoryId)
    : null;

  const customerCustomPrices = activeCustomer
    ? state.customerCustomPrices.filter((cp) => cp.customerId === activeCustomer.id)
    : [];

  const customerOrders = activeCustomer
    ? state.orders.filter((o) => o.customerId === activeCustomer.id)
    : [];

  const customerIdRule = state.idFormats?.customer || DEFAULT_ID_FORMATS.customer;
  const existingCustomerIds = getExistingIdsForType(state, 'customer');
  const idCheck = validateCustomSmartId(customId, existingCustomerIds, customerIdRule);

  const handleCreateCustomer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) return;
    if (!idCheck.valid) {
      setIdError(idCheck.error || 'Invalid Customer ID');
      return;
    }
    onAddCustomer(
      {
        name: name.trim(),
        phone: phone.trim(),
        altPhone: altPhone.trim() || undefined,
        address: address.trim(),
        categoryId,
        notes: notes.trim(),
      },
      {
        customId: idCheck.cleanId,
        advanceCounterTo:
          continueNumbering && idCheck.matchedHigherNumber
            ? idCheck.matchedHigherNumber + 1
            : undefined,
      }
    );
    setSelectedCustomerId(idCheck.cleanId);
    setName('');
    setPhone('');
    setAltPhone('');
    setAddress('');
    setNotes('');
    setIdError('');
    setContinueNumbering(false);
    setShowNewForm(false);
  };

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
        <div className="min-w-0">
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Retail Customer Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
            Profiles, color categories, custom prices, and due/advance balances
          </p>
        </div>

        <button
          onClick={() => setShowNewForm((v) => !v)}
          className="btn-primary inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 min-h-[40px] text-xs font-semibold rounded-xl self-start sm:self-auto whitespace-nowrap active:scale-[0.97] shrink-0"
        >
          <UserPlus className="w-3.5 h-3.5" />
          {showNewForm ? 'Close Form' : 'New Customer'}
        </button>
      </div>

      {showNewForm && (
        <form
          onSubmit={handleCreateCustomer}
          className="liquid-glass rounded-2xl p-3.5 sm:p-5 grid grid-cols-1 md:grid-cols-3 gap-3"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">
              Customer ID (Auto-filled, editable)
            </label>
            <input
              required
              maxLength={30}
              value={customId}
              onChange={(e) => {
                setCustomId(e.target.value);
                setIdError('');
              }}
              placeholder="CUS-0001"
              className={`w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border focus:outline-none ${
                !idCheck.valid || idError
                  ? 'border-red-400 dark:border-red-400/70 focus:border-red-500'
                  : 'focus:border-[#0071E3] dark:focus:border-[#38BDF8]'
              }`}
            />
            {(!idCheck.valid || idError) && (
              <p className="text-[11px] text-red-600 dark:text-red-400 mt-1">{idError || idCheck.error}</p>
            )}
            {idCheck.valid && idCheck.matchedHigherNumber && (
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#0071E3] dark:text-[#38BDF8] mt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={continueNumbering}
                  onChange={(e) => setContinueNumbering(e.target.checked)}
                />
                Continue numbering from {idCheck.matchedHigherNumber + 1}
              </label>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Customer Name</label>
            <input
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3] dark:focus:border-[#38BDF8]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Primary Phone</label>
            <input
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+880 17XX-XXXXXX"
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3] dark:focus:border-[#38BDF8]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Category</label>
            <LiquidGlassSelect
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
            >
              {state.categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name} ({cat.defaultDiscountPct}% default discount)
                </option>
              ))}
            </LiquidGlassSelect>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Alt Phone (Optional)</label>
            <input
              value={altPhone}
              onChange={(e) => setAltPhone(e.target.value)}
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0071E3] dark:focus:border-[#38BDF8]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Address</label>
            <input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0071E3] dark:focus:border-[#38BDF8]"
            />
          </div>
          <div className="flex items-end gap-2">
            <div className="flex-1">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Notes</label>
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Garment preferences..."
                className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3] dark:focus:border-[#38BDF8]"
              />
            </div>
            <button
              type="submit"
              className="btn-primary px-4 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold rounded-xl whitespace-nowrap active:scale-[0.97]"
            >
              Save Profile
            </button>
          </div>
        </form>
      )}

      {/* Search & Category Filter */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by Customer ID, name, or phone..."
            className="w-full pl-9 pr-4 py-2 min-h-[40px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3] dark:focus:border-[#38BDF8]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 liquid-glass-subtle rounded-xl">
          <button
            onClick={() => setSelectedCategoryFilter('ALL')}
            className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg transition-colors ${
              selectedCategoryFilter === 'ALL'
                ? 'liquid-glass text-slate-900 dark:text-slate-100 font-semibold'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            All
          </button>
          {state.categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategoryFilter(cat.id)}
              className={`px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg transition-colors ${
                selectedCategoryFilter === cat.id
                  ? 'liquid-glass text-slate-900 dark:text-slate-100 font-semibold'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Customer Directory + Category Manager */}
        <div className="lg:col-span-5 space-y-4">
          <ExpandableHistoryCard
            title="Customer Directory"
            icon={<Users className="w-4 h-4" />}
            countBadge={
              <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-500/10 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                {filteredCustomers.length}
              </span>
            }
            maxHeightClass="max-h-[380px]"
            bodyClassName="divide-y divide-slate-200/60 dark:divide-white/10"
            modalTitle="Retail Customer Directory"
            modalSubtitle={`${filteredCustomers.length} customers matching filter`}
            footer={
              <WindowPaginationFooter
                shownCount={Math.min(custLimit, filteredCustomers.length)}
                totalCount={filteredCustomers.length}
                onShowMore={() => setCustLimit((n) => n + 25)}
                onShowAll={() => setCustLimit(filteredCustomers.length)}
                itemLabel="customers"
              />
            }
            renderExpanded={() => (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse erp-table">
                  <thead>
                    <tr className="border-b border-slate-200/70 dark:border-white/12 font-semibold whitespace-nowrap">
                      <th className="py-2.5 px-3">ID</th>
                      <th className="py-2.5 px-3">Name</th>
                      <th className="py-2.5 px-3">Phone</th>
                      <th className="py-2.5 px-3">Category</th>
                      <th className="py-2.5 px-3 text-right">Due</th>
                      <th className="py-2.5 px-3 text-right">Advance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                    {filteredCustomers.map((c) => {
                      const cat = state.categories.find((ct) => ct.id === c.categoryId);
                      return (
                        <tr
                          key={c.id}
                          onClick={() => setSelectedCustomerId(c.id)}
                          className="cursor-pointer"
                        >
                          <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">{c.id}</td>
                          <td className="py-2.5 px-3 font-semibold">{c.name}</td>
                          <td className="py-2.5 px-3 font-mono">{c.phone}</td>
                          <td className="py-2.5 px-3 font-semibold" style={{ color: cat?.color || '#475569' }}>
                            {cat?.name || 'Standard'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700 dark:text-amber-400">
                            {formatMoney(c.outstandingBalance, sym)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#0071E3] dark:text-[#38BDF8]">
                            {formatMoney(c.advanceBalance, sym)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          >
            {filteredCustomers.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                No matching retail customers found.
              </div>
            ) : (
              filteredCustomers.slice(0, custLimit).map((c) => {
                const cat = state.categories.find((ct) => ct.id === c.categoryId);
                const isSelected = activeCustomer?.id === c.id;
                return (
                  <button
                    key={c.id}
                    onClick={() => setSelectedCustomerId(c.id)}
                    className={`w-full text-left p-3 transition-colors ${
                      isSelected ? 'bg-white/40 dark:bg-white/10' : 'hover:bg-white/30 dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500 dark:text-slate-400">{c.id}</span>
                      <span className="text-xs font-semibold" style={{ color: cat?.color || '#475569' }}>
                        {cat?.name || 'Standard'}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 mt-0.5 flex items-center gap-1.5">
                      <span className={`truncate ${c.active === false ? 'line-through text-slate-400 dark:text-slate-400' : ''}`}>
                        {c.name}
                      </span>
                      {c.active === false && (
                        <span className="text-[10px] font-medium px-1.5 py-0.5 rounded liquid-glass-subtle text-slate-600 dark:text-slate-300 shrink-0">
                          Inactive
                        </span>
                      )}
                    </p>
                    <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                      <span className="truncate">{c.phone}</span>
                      <span className={c.outstandingBalance > 0 ? 'text-amber-700 dark:text-amber-400 font-medium shrink-0' : 'shrink-0'}>
                        Due {formatMoney(c.outstandingBalance, sym)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </ExpandableHistoryCard>

          {/* Quick Category Creator + Removable Categories */}
          <div className="liquid-glass rounded-[28px] p-4 space-y-2.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!newCatName.trim()) return;
                onAddCategory({
                  name: newCatName.trim(),
                  color: newCatColor,
                  defaultDiscountPct: 0,
                });
                setNewCatName('');
              }}
              className="flex items-center gap-2"
            >
              <input
                type="color"
                value={newCatColor}
                onChange={(e) => setNewCatColor(e.target.value)}
                className="w-8 h-8 rounded border-0 bg-transparent cursor-pointer shrink-0"
                title="Category label color"
              />
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="New category name..."
                className="flex-1 min-w-0 px-2.5 py-1.5 min-h-[38px] text-xs rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-[#0071E3] dark:focus:border-[#38BDF8]"
              />
              <button
                type="submit"
                className="btn-primary px-3 py-1.5 min-h-[38px] text-xs font-semibold rounded-lg whitespace-nowrap"
              >
                Add Category
              </button>
            </form>

            {onRequestDelete && onDeleteCategory && state.categories.length > 1 && (
              <div className="flex flex-wrap gap-1.5">
                {state.categories.map((cat) => {
                  const linkedCustCount = state.customers.filter((c) => c.categoryId === cat.id).length;
                  return (
                    <div
                      key={cat.id}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md liquid-glass-subtle text-[11px]"
                    >
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="font-medium text-slate-700 dark:text-slate-200">{cat.name}</span>
                      {cat.id !== 'cat-std' && (
                        <button
                          type="button"
                          onClick={() =>
                            onRequestDelete({
                              itemType: 'Customer Category',
                              itemNameOrId: cat.name,
                              bodyText:
                                linkedCustCount > 0
                                  ? `Category "${cat.name}" is assigned to ${linkedCustCount} customer(s). Deleting it will reassign them to Standard.`
                                  : `Delete customer category "${cat.name}"?`,
                              linkedInfo:
                                linkedCustCount > 0
                                  ? `${linkedCustCount} customer profile(s) currently use this category.`
                                  : undefined,
                              onConfirmDelete: () => onDeleteCategory(cat.id),
                            })
                          }
                          className="text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                          title={`Delete category ${cat.name}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Active Customer Detail, Custom Prices & Due Collection */}
        <div className="lg:col-span-7 space-y-4">
          {activeCustomer ? (
            <>
              <div className="liquid-glass rounded-2xl p-3.5 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200/70 dark:border-white/12">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">{activeCustomer.id}</span>
                      {canEditIssuedIds && onRenameCustomerId && !editingIdMode && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingIdMode(true);
                            setRenameIdInput(activeCustomer.id);
                            setRenameIdError('');
                          }}
                          className="inline-flex items-center gap-1 text-[11px] text-[#0071E3] dark:text-[#38BDF8] hover:underline"
                          title="Authorized ID change (logged to Black Box)"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit ID
                        </button>
                      )}
                      <span>·</span>
                      <span className="font-semibold" style={{ color: activeCategory?.color }}>
                        {activeCategory?.name}
                      </span>
                      <span>·</span>
                      <span>Since {new Date(activeCustomer.registeredAt).toLocaleDateString()}</span>
                    </div>
                    {editingIdMode && (
                      <div className="mt-2 p-2.5 rounded-xl liquid-glass-subtle flex flex-wrap items-center gap-2">
                        <input
                          value={renameIdInput}
                          maxLength={30}
                          onChange={(e) => {
                            setRenameIdInput(e.target.value);
                            setRenameIdError('');
                          }}
                          className="px-2.5 py-1.5 min-h-[34px] text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const res = validateCustomSmartId(
                              renameIdInput,
                              new Set(
                                Array.from(existingCustomerIds).filter(
                                  (x) => x !== activeCustomer.id.toLowerCase()
                                )
                              ),
                              customerIdRule
                            );
                            if (!res.valid) {
                              setRenameIdError(res.error || 'Invalid ID');
                              return;
                            }
                            if (onRenameCustomerId?.(activeCustomer.id, res.cleanId)) {
                              setSelectedCustomerId(res.cleanId);
                              setEditingIdMode(false);
                            }
                          }}
                          className="btn-primary px-3 py-1.5 text-xs font-semibold rounded-lg"
                        >
                          Save ID
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingIdMode(false)}
                          className="px-2.5 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                        >
                          Cancel
                        </button>
                        {renameIdError && (
                          <span className="text-[11px] text-red-600 dark:text-red-400 w-full">{renameIdError}</span>
                        )}
                      </div>
                    )}
                    <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mt-1">{activeCustomer.name}</h2>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      {activeCustomer.phone}
                      {activeCustomer.altPhone ? ` / ${activeCustomer.altPhone}` : ''} ·{' '}
                      {activeCustomer.address || 'No address recorded'}
                    </p>
                  </div>

                  <div className="flex items-start gap-3">
                    <div className="text-right tabular-nums">
                      <p className="text-xs text-slate-500 dark:text-slate-400">Outstanding Due</p>
                      <p className="text-lg font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {formatMoney(activeCustomer.outstandingBalance, sym)}
                      </p>
                      <p className="text-xs text-[#0071E3] dark:text-[#38BDF8] font-mono mt-0.5">
                        Advance Held: {formatMoney(activeCustomer.advanceBalance, sym)}
                      </p>
                    </div>
                    {isOwner && onOwnerUpdateCustomer && (
                      <button
                        type="button"
                        onClick={() => {
                          setEName(activeCustomer.name);
                          setEPhone(activeCustomer.phone);
                          setEAltPhone(activeCustomer.altPhone || '');
                          setEAddress(activeCustomer.address);
                          setECatId(activeCustomer.categoryId);
                          setENotes(activeCustomer.notes || '');
                          setEOutBal(activeCustomer.outstandingBalance);
                          setEAdvBal(activeCustomer.advanceBalance);
                          setEAdjDate(toDateInputValue());
                          setEAdjOffset('3040');
                          setEAdjReason('Owner customer balance adjustment');
                          setCustModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-semibold rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/35 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 transition-colors"
                        title="Owner Customize Customer Profile & Balances"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        Customize
                      </button>
                    )}
                    {onRequestDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          const hasFinancial =
                            activeCustomer.outstandingBalance > 0 || activeCustomer.advanceBalance > 0;
                          const hasOrders = customerOrders.length > 0;
                          onRequestDelete({
                            itemType: 'Retail Customer',
                            itemNameOrId: `${activeCustomer.name} (${activeCustomer.id})`,
                            bodyText:
                              hasOrders || hasFinancial
                                ? `Customer "${activeCustomer.name}" has ${customerOrders.length} order(s), ${formatMoney(activeCustomer.outstandingBalance, sym)} due, and ${formatMoney(activeCustomer.advanceBalance, sym)} advance balance.`
                                : `Permanently delete retail customer "${activeCustomer.name}" (${activeCustomer.id})?`,
                            linkedInfo:
                              hasOrders || hasFinancial
                                ? 'Because ledger balances or order records exist, deactivating is recommended so historical invoices stay valid.'
                                : undefined,
                            alternativeLabel:
                              activeCustomer.active !== false && onDeactivateCustomer
                                ? 'Deactivate Instead'
                                : undefined,
                            onAlternative:
                              activeCustomer.active !== false && onDeactivateCustomer
                                ? () => onDeactivateCustomer(activeCustomer.id)
                                : undefined,
                            accountingProtected: hasFinancial,
                            onConfirmDelete:
                              !hasFinancial && onDeleteCustomer
                                ? () => onDeleteCustomer(activeCustomer.id)
                                : undefined,
                          });
                        }}
                        className="p-2.5 min-h-[38px] rounded-xl border border-red-300/40 dark:border-red-400/30 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20 transition-colors"
                        title="Delete or Deactivate customer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Due Collection / Advance Deposit */}
                {(() => {
                  const unpaidCustomerOrders = state.orders
                    .filter(
                      (o) =>
                        !o.isOpening &&
                        !isCancelledOrder(o) &&
                        o.customerId === activeCustomer.id &&
                        o.totalAmount - o.paidAmount > 0.009
                    )
                    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
                  const unpaidStandaloneInvoices = state.invoices
                    .filter(
                      (inv) =>
                        !inv.isOpening &&
                        !inv.isCorporate &&
                        !inv.orderId &&
                        !isVoidedInvoice(inv) &&
                        inv.customerId === activeCustomer.id &&
                        inv.dueAmount > 0.009
                    )
                    .sort((a, b) => new Date(a.issuedAt).getTime() - new Date(b.issuedAt).getTime());
                  const hasUnpaidDocs =
                    unpaidCustomerOrders.length > 0 || unpaidStandaloneInvoices.length > 0;
                  const paymentTotal = Number(
                    paySplits.reduce((s, sp) => s + Number(sp.amount || 0), 0).toFixed(2)
                  );
                  return (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const valid = paySplits.filter((s) => Number(s.amount) > 0);
                        const totalAmt = Number(
                          valid.reduce((s, sp) => s + Number(sp.amount || 0), 0).toFixed(2)
                        );
                        if (totalAmt <= 0) return;
                        const explicitAllocations: DueAllocationInput[] = [];
                        if (payMode === 'Due Collection') {
                          for (const o of unpaidCustomerOrders) {
                            const amt = Number(allocAmounts[`ord:${o.id}`] || 0);
                            if (amt > 0) explicitAllocations.push({ orderId: o.id, amount: amt });
                          }
                          for (const inv of unpaidStandaloneInvoices) {
                            const amt = Number(allocAmounts[`inv:${inv.id}`] || 0);
                            if (amt > 0) explicitAllocations.push({ invoiceId: inv.id, amount: amt });
                          }
                        }
                        onCollectDueOrAdvance({
                          customerId: activeCustomer.id,
                          amount: totalAmt,
                          mode: payMode,
                          paymentAccountCode: valid[0].accountCode,
                          paymentSplits: valid,
                          allocations:
                            explicitAllocations.length > 0 ? explicitAllocations : undefined,
                        });
                        setPaySplits([
                          {
                            accountCode: defaultMoneyAccountCode,
                            accountName: moneyAccounts[0]?.name,
                            amount: 0,
                          },
                        ]);
                        setAllocAmounts({});
                      }}
                      className="mt-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-end gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">
                            Transaction Type
                          </label>
                          <LiquidGlassSelect
                            value={payMode}
                            onChange={(e) =>
                              setPayMode(e.target.value as 'Due Collection' | 'Customer Advance')
                            }
                            className="px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                          >
                            <option value="Due Collection">Collect Outstanding Due</option>
                            <option value="Customer Advance">Receive Advance Deposit</option>
                          </LiquidGlassSelect>
                        </div>
                        <div className="flex-1 min-w-[260px]">
                          <SplitPaymentInput
                            accounts={state.accounts}
                            currencySymbol={sym}
                            splits={paySplits}
                            onChange={setPaySplits}
                            label="Payment Method(s) & Amount"
                            onAddMoneyAccount={onAddMoneyAccount}
                          />
                        </div>
                        <button
                          type="submit"
                          className="btn-primary inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold rounded-xl whitespace-nowrap active:scale-[0.97]"
                        >
                          <Wallet className="w-3.5 h-3.5" />
                          Post to Ledger
                        </button>
                      </div>

                      {payMode === 'Due Collection' && hasUnpaidDocs && (
                        <div className="p-3 rounded-xl liquid-glass-subtle space-y-2 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              Apply to specific unpaid orders / invoices (optional — leave blank for FIFO oldest-first)
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                let rem = paymentTotal;
                                const next: Record<string, string> = {};
                                for (const o of unpaidCustomerOrders) {
                                  if (rem <= 0) break;
                                  const due = Math.max(0, Number((o.totalAmount - o.paidAmount).toFixed(2)));
                                  const apply = Math.min(rem, due);
                                  if (apply > 0) next[`ord:${o.id}`] = apply.toFixed(2);
                                  rem = Number((rem - apply).toFixed(2));
                                }
                                for (const inv of unpaidStandaloneInvoices) {
                                  if (rem <= 0) break;
                                  const due = Math.max(0, Number(inv.dueAmount.toFixed(2)));
                                  const apply = Math.min(rem, due);
                                  if (apply > 0) next[`inv:${inv.id}`] = apply.toFixed(2);
                                  rem = Number((rem - apply).toFixed(2));
                                }
                                setAllocAmounts(next);
                              }}
                              className="px-2.5 py-1 text-[11px] font-medium rounded-lg btn-secondary whitespace-nowrap"
                            >
                              Auto-fill FIFO
                            </button>
                          </div>
                          <div className="max-h-40 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/10">
                            {unpaidCustomerOrders.map((o) => {
                              const due = Math.max(0, Number((o.totalAmount - o.paidAmount).toFixed(2)));
                              return (
                                <div key={`ord:${o.id}`} className="py-1.5 flex items-center justify-between gap-2">
                                  <div className="min-w-0 truncate">
                                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                      {o.id}
                                    </span>
                                    <span className="text-slate-500 dark:text-slate-400 ml-2">
                                      {new Date(o.createdAt).toLocaleDateString()} · Due {formatMoney(due, sym)}
                                    </span>
                                  </div>
                                  <input
                                    type="number"
                                    min={0}
                                    max={due}
                                    step="0.01"
                                    placeholder="0.00"
                                    value={allocAmounts[`ord:${o.id}`] ?? ''}
                                    onChange={(e) =>
                                      setAllocAmounts((prev) => ({
                                        ...prev,
                                        [`ord:${o.id}`]: e.target.value,
                                      }))
                                    }
                                    className="w-24 px-2 py-1 text-right font-mono text-xs rounded-lg border text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                              );
                            })}
                            {unpaidStandaloneInvoices.map((inv) => {
                              const due = Math.max(0, Number(inv.dueAmount.toFixed(2)));
                              return (
                                <div key={`inv:${inv.id}`} className="py-1.5 flex items-center justify-between gap-2">
                                  <div className="min-w-0 truncate">
                                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                                      {inv.id}
                                    </span>
                                    <span className="text-slate-500 dark:text-slate-400 ml-2">
                                      Invoice {new Date(inv.issuedAt).toLocaleDateString()} · Due {formatMoney(due, sym)}
                                    </span>
                                  </div>
                                  <input
                                    type="number"
                                    min={0}
                                    max={due}
                                    step="0.01"
                                    placeholder="0.00"
                                    value={allocAmounts[`inv:${inv.id}`] ?? ''}
                                    onChange={(e) =>
                                      setAllocAmounts((prev) => ({
                                        ...prev,
                                        [`inv:${inv.id}`]: e.target.value,
                                      }))
                                    }
                                    className="w-24 px-2 py-1 text-right font-mono text-xs rounded-lg border text-slate-900 dark:text-slate-100"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </form>
                  );
                })()}
              </div>

              {/* Customer-Specific Retail Prices */}
              <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
                <div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Customer-Specific Retail Prices
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Overrides default retail rates automatically when creating orders for {activeCustomer.name}
                  </p>
                </div>

                {customerCustomPrices.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No custom price overrides saved yet. Default retail matrix prices apply.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs border-collapse erp-table">
                      <thead>
                        <tr className="border-b border-slate-200/70 dark:border-white/12 whitespace-nowrap">
                          <th className="py-2 px-2">Product</th>
                          <th className="py-2 px-2">Service</th>
                          <th className="py-2 px-2 text-right">Default</th>
                          <th className="py-2 px-2 text-right">Customer Rate</th>
                          {onRequestDelete && onDeleteCustomerCustomPrice && (
                            <th className="py-2 px-2 text-right">Action</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                        {customerCustomPrices.map((cp) => {
                          const prod = state.products.find((p) => p.id === cp.productId);
                          const srv = state.services.find((s) => s.id === cp.serviceId);
                          const def = state.prices.find(
                            (p) => p.productId === cp.productId && p.serviceId === cp.serviceId
                          );
                          return (
                            <tr key={cp.id}>
                              <td className="py-2.5 px-2 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">{prod?.name}</td>
                              <td className="py-2.5 px-2 text-slate-600 dark:text-slate-300 whitespace-nowrap">{srv?.name}</td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums text-slate-400 dark:text-slate-400 whitespace-nowrap">
                                {def ? formatMoney(def.price, sym) : '—'}
                              </td>
                              <td className="py-2.5 px-2 text-right font-mono tabular-nums font-semibold text-[#0071E3] dark:text-[#38BDF8] whitespace-nowrap">
                                {formatMoney(cp.price, sym)}
                              </td>
                              {onRequestDelete && onDeleteCustomerCustomPrice && (
                                <td className="py-2.5 px-2 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onRequestDelete({
                                        itemType: 'Custom Customer Price',
                                        itemNameOrId: `${prod?.name || 'Item'} · ${srv?.name || 'Service'} (${formatMoney(cp.price, sym)})`,
                                        bodyText: `Remove the custom rate override for "${prod?.name || 'Item'} · ${srv?.name || 'Service'}" on ${activeCustomer.name}? Future orders will use the default retail price.`,
                                        onConfirmDelete: () => onDeleteCustomerCustomPrice(cp.id),
                                      })
                                    }
                                    className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/15 transition-colors"
                                    title="Delete custom price override"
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
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const p = Number(cpPrice);
                    if (Number.isNaN(p) || p < 0 || !cpProdId || !cpSrvId) return;
                    onUpsertCustomPrice(activeCustomer.id, cpProdId, cpSrvId, p);
                    setCpPrice('');
                  }}
                  className="pt-3 border-t border-slate-200/70 dark:border-white/12 flex flex-wrap items-end gap-2.5"
                >
                  <LiquidGlassSelect
                    value={cpProdId}
                    onChange={(e) => setCpProdId(e.target.value)}
                    className="px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                  >
                    {state.products.filter((p) => p.active).length === 0 && (
                      <option value="">No products yet</option>
                    )}
                    {state.products
                      .filter((p) => p.active)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </LiquidGlassSelect>
                  <LiquidGlassSelect
                    value={cpSrvId}
                    onChange={(e) => setCpSrvId(e.target.value)}
                    className="px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                  >
                    {state.services.filter((s) => s.active).length === 0 && (
                      <option value="">No services yet</option>
                    )}
                    {state.services
                      .filter((s) => s.active)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </LiquidGlassSelect>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={cpPrice}
                    onChange={(e) => setCpPrice(e.target.value)}
                    placeholder={`Custom (${sym})`}
                    className="w-28 px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                  />
                  <button
                    type="submit"
                    className="btn-primary inline-flex items-center gap-1 px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-xl active:scale-[0.97]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Save Rate
                  </button>
                </form>
              </div>

              {/* Customer Order History */}
              <ExpandableHistoryCard
                title="Order & Service History"
                icon={<Clock className="w-4 h-4" />}
                countBadge={
                  <span className="text-[11px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-500/10 dark:bg-white/10 text-slate-600 dark:text-slate-300">
                    {customerOrders.length}
                  </span>
                }
                maxHeightClass="max-h-[320px]"
                bodyClassName="px-4 sm:px-5 py-1"
                modalTitle={`Order History · ${activeCustomer.name}`}
                modalSubtitle={`${customerOrders.length} retail orders`}
                footer={
                  <WindowPaginationFooter
                    shownCount={Math.min(custOrderLimit, customerOrders.length)}
                    totalCount={customerOrders.length}
                    onShowMore={() => setCustOrderLimit((n) => n + 25)}
                    onShowAll={() => setCustOrderLimit(customerOrders.length)}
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
                          <th className="py-2.5 px-3">Stage</th>
                          <th className="py-2.5 px-3">Items</th>
                          <th className="py-2.5 px-3 text-right">Total</th>
                          <th className="py-2.5 px-3 text-right">Paid</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                        {customerOrders.map((o) => (
                          <tr key={o.id}>
                            <td className="py-2.5 px-3 font-mono font-semibold whitespace-nowrap">{o.id}</td>
                            <td className="py-2.5 px-3 font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {new Date(o.createdAt).toLocaleDateString()}
                            </td>
                            <td className="py-2.5 px-3 text-[#0071E3] dark:text-[#38BDF8] font-medium whitespace-nowrap">
                              {o.stage}
                            </td>
                            <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">
                              {o.lines.map((l) => `${l.quantityOrdered}x ${l.productName} (${l.serviceName})`).join(', ')}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold">
                              {formatMoney(o.totalAmount, sym)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                              {formatMoney(o.paidAmount, sym)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              >
                {customerOrders.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                    No retail orders recorded for this customer yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-200/60 dark:divide-white/10">
                    {customerOrders.slice(0, custOrderLimit).map((o) => (
                      <div key={o.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <p className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {o.id} · <span className="font-sans text-[#0071E3] dark:text-[#38BDF8]">{o.stage}</span>
                          </p>
                          <p className="text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                            {o.lines.map((l) => `${l.quantityOrdered}x ${l.productName} (${l.serviceName})`).join(', ')}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <p className="font-semibold text-slate-900 dark:text-slate-100">{formatMoney(o.totalAmount, sym)}</p>
                          <p className="text-slate-500 dark:text-slate-400">Paid {formatMoney(o.paidAmount, sym)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </ExpandableHistoryCard>
            </>
          ) : (
            <div className="liquid-glass rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Select a customer to view profile details and custom pricing.
            </div>
          )}
        </div>
      </div>

      {/* Owner Customize Customer & Balance Modal */}
      {isOwner && custModalOpen && activeCustomer && onOwnerUpdateCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs"
          onClick={() => setCustModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              onOwnerUpdateCustomer(activeCustomer.id, {
                name: eName,
                phone: ePhone,
                altPhone: eAltPhone,
                address: eAddress,
                categoryId: eCatId,
                notes: eNotes,
                outstandingBalance: eOutBal,
                advanceBalance: eAdvBal,
                adjustmentDate: eAdjDate,
                adjustmentOffsetCode: eAdjOffset,
                reason: eAdjReason,
              });
              setCustModalOpen(false);
            }}
            className="w-full max-w-xl liquid-glass-elevated rounded-2xl p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Customize Customer · {activeCustomer.id}
                </h3>
                <p className="text-slate-500 dark:text-slate-400">
                  Edit profile or adjust Outstanding Due &amp; Advance Held anytime (Owner)
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustModalOpen(false)}
                className="p-2 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Name</label>
                <input
                  required
                  value={eName}
                  onChange={(e) => setEName(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Phone</label>
                <input
                  required
                  value={ePhone}
                  onChange={(e) => setEPhone(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Alt Phone</label>
                <input
                  value={eAltPhone}
                  onChange={(e) => setEAltPhone(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Category</label>
                <LiquidGlassSelect
                  value={eCatId}
                  onChange={(e) => setECatId(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] rounded-xl text-slate-900 dark:text-slate-100"
                >
                  {state.categories.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Address</label>
                <input
                  value={eAddress}
                  onChange={(e) => setEAddress(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-medium text-slate-600 dark:text-slate-300 mb-1">Notes</label>
                <input
                  value={eNotes}
                  onChange={(e) => setENotes(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/90 md:bg-amber-500/10 md:dark:bg-amber-500/15 border border-amber-400/35 dark:border-amber-400/30 md:backdrop-blur-md space-y-3">
              <p className="font-semibold text-amber-900 dark:text-amber-200">
                Adjust Balances (Posts balanced ledger adjustment automatically)
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Outstanding Due ({sym})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={eOutBal}
                    onChange={(e) => setEOutBal(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 min-h-[36px] font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Advance Held ({sym})
                  </label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={eAdvBal}
                    onChange={(e) => setEAdvBal(Math.max(0, Number(e.target.value)))}
                    className="w-full px-3 py-1.5 min-h-[36px] font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Adjustment Date
                  </label>
                  <input
                    type="date"
                    value={eAdjDate}
                    onChange={(e) => setEAdjDate(e.target.value)}
                    className="w-full px-3 py-1.5 min-h-[36px] font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                    Offset Account
                  </label>
                  <LiquidGlassSelect
                    value={eAdjOffset}
                    onChange={(e) => setEAdjOffset(e.target.value)}
                    className="w-full px-2.5 py-1.5 min-h-[36px] rounded-lg text-slate-900 dark:text-slate-100"
                  >
                    {state.accounts
                      .filter((a) => a.code !== '1100' && a.code !== '2100')
                      .map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code} · {a.name}
                        </option>
                      ))}
                  </LiquidGlassSelect>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Reason</label>
                  <input
                    value={eAdjReason}
                    onChange={(e) => setEAdjReason(e.target.value)}
                    className="w-full px-3 py-1.5 min-h-[36px] rounded-lg border text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200/70 dark:border-white/12">
              <button
                type="button"
                onClick={() => setCustModalOpen(false)}
                className="btn-secondary px-4 py-2 min-h-[38px] font-medium rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary px-5 py-2 min-h-[44px] sm:min-h-[38px] font-semibold rounded-xl active:scale-[0.97]"
              >
                Save Customer Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
