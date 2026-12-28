import { useEffect, useMemo, useState } from 'react';
import { Building2, CheckCircle2, Package, Users, Wallet, X } from 'lucide-react';
import { ErpState, PaymentSplit } from '../types/erp';
import { formatMoney, getMoneySourceAccounts } from '../utils/accounting';
import { LiquidGlassSelect } from './LiquidGlassSelect';
import { QuickAddMoneyAccountParams, SplitPaymentInput } from './SplitPaymentInput';

type QuickPayTarget = 'order' | 'customer' | 'corporate';

interface QuickPaymentModalProps {
  open: boolean;
  state: ErpState;
  onClose: () => void;
  onCollectOrderPayment: (
    orderId: string,
    amount: number,
    paymentAccountCode: string,
    paymentSplits?: PaymentSplit[]
  ) => void;
  onCollectCustomerPayment: (params: {
    customerId: string;
    amount: number;
    mode: 'Due Collection' | 'Customer Advance';
    paymentAccountCode: string;
    paymentSplits?: PaymentSplit[];
  }) => void;
  onCollectCorporatePayment: (
    corpId: string,
    amount: number,
    accountCode: string,
    paymentSplits?: PaymentSplit[],
    targetInvoiceId?: string
  ) => void;
  onAddMoneyAccount?: (params: QuickAddMoneyAccountParams) => string | null;
  onNotify?: (msg: string, variant?: 'success' | 'info' | 'warning' | 'error') => void;
}

export function QuickPaymentModal({
  open,
  state,
  onClose,
  onCollectOrderPayment,
  onCollectCustomerPayment,
  onCollectCorporatePayment,
  onAddMoneyAccount,
  onNotify,
}: QuickPaymentModalProps) {
  const sym = state.settings.currencySymbol;
  const moneyAccounts = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const defaultCode = moneyAccounts[0]?.code || '1010';

  const unpaidOrders = useMemo(
    () =>
      state.orders.filter((o) => !o.isOpening && o.totalAmount - o.paidAmount > 0.01),
    [state.orders]
  );

  const [targetType, setTargetType] = useState<QuickPayTarget>('order');
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [customerPayMode, setCustomerPayMode] = useState<'Due Collection' | 'Customer Advance'>(
    'Due Collection'
  );
  const [selectedCorpId, setSelectedCorpId] = useState<string>('');
  const [selectedCorpInvoiceId, setSelectedCorpInvoiceId] = useState<string>('');
  const [splits, setSplits] = useState<PaymentSplit[]>([
    { accountCode: defaultCode, accountName: moneyAccounts[0]?.name, amount: 0 },
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    if (unpaidOrders.length > 0) {
      setTargetType('order');
      const first = unpaidOrders[0];
      setSelectedOrderId(first.id);
      const due = Math.max(0, Number((first.totalAmount - first.paidAmount).toFixed(2)));
      setSplits([{ accountCode: defaultCode, accountName: moneyAccounts[0]?.name, amount: due }]);
    } else if (state.corporateCustomers.some((c) => c.outstandingBalance > 0.01)) {
      const corp = state.corporateCustomers.find((c) => c.outstandingBalance > 0.01)!;
      setTargetType('corporate');
      setSelectedCorpId(corp.id);
      setSelectedCorpInvoiceId('');
      setSplits([
        {
          accountCode: defaultCode,
          accountName: moneyAccounts[0]?.name,
          amount: Number(corp.outstandingBalance.toFixed(2)),
        },
      ]);
    } else {
      const firstCust = state.customers[0];
      setTargetType('customer');
      setSelectedCustomerId(firstCust?.id || '');
      const due = Math.max(0, Number((firstCust?.outstandingBalance || 0).toFixed(2)));
      setSplits([{ accountCode: defaultCode, accountName: moneyAccounts[0]?.name, amount: due }]);
    }
  }, [open]);

  const corpUnpaidInvoices = useMemo(
    () =>
      state.invoices.filter(
        (inv) =>
          inv.isCorporate &&
          (inv.corporateId === selectedCorpId || inv.customerId === selectedCorpId) &&
          inv.dueAmount > 0.01
      ),
    [state.invoices, selectedCorpId]
  );

  if (!open) return null;

  const totalPaying = Number(
    splits.reduce((s, x) => s + (Number(x.amount) || 0), 0).toFixed(2)
  );
  const activeAccountCode = splits.find((s) => s.amount > 0)?.accountCode || defaultCode;

  const selectedOrder = state.orders.find((o) => o.id === selectedOrderId);
  const selectedCustomer = state.customers.find((c) => c.id === selectedCustomerId);
  const selectedCorp = state.corporateCustomers.find((c) => c.id === selectedCorpId);

  const handleOrderChange = (orderId: string) => {
    setSelectedOrderId(orderId);
    const ord = state.orders.find((o) => o.id === orderId);
    const due = ord ? Math.max(0, Number((ord.totalAmount - ord.paidAmount).toFixed(2))) : 0;
    setSplits([{ accountCode: defaultCode, accountName: moneyAccounts[0]?.name, amount: due }]);
  };

  const handleCustomerChange = (customerId: string) => {
    setSelectedCustomerId(customerId);
    const cust = state.customers.find((c) => c.id === customerId);
    const due = cust ? Math.max(0, Number(cust.outstandingBalance.toFixed(2))) : 0;
    setSplits([{ accountCode: defaultCode, accountName: moneyAccounts[0]?.name, amount: due }]);
  };

  const handleCorpChange = (corpId: string) => {
    setSelectedCorpId(corpId);
    setSelectedCorpInvoiceId('');
    const corp = state.corporateCustomers.find((c) => c.id === corpId);
    const due = corp ? Math.max(0, Number(corp.outstandingBalance.toFixed(2))) : 0;
    setSplits([{ accountCode: defaultCode, accountName: moneyAccounts[0]?.name, amount: due }]);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (totalPaying <= 0) {
      onNotify?.('Enter a payment amount greater than 0.', 'warning');
      return;
    }

    if (targetType === 'order') {
      if (!selectedOrder) {
        onNotify?.('Select an order to collect payment.', 'warning');
        return;
      }
      onCollectOrderPayment(selectedOrder.id, totalPaying, activeAccountCode, splits);
      onClose();
      return;
    }

    if (targetType === 'customer') {
      if (!selectedCustomer) {
        onNotify?.('Select a customer first.', 'warning');
        return;
      }
      onCollectCustomerPayment({
        customerId: selectedCustomer.id,
        amount: totalPaying,
        mode: customerPayMode,
        paymentAccountCode: activeAccountCode,
        paymentSplits: splits,
      });
      onClose();
      return;
    }

    if (targetType === 'corporate') {
      if (!selectedCorp) {
        onNotify?.('Select a corporate account first.', 'warning');
        return;
      }
      onCollectCorporatePayment(
        selectedCorp.id,
        totalPaying,
        activeAccountCode,
        splits,
        selectedCorpInvoiceId || undefined
      );
      onClose();
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#172033]/40 dark:bg-black/65 md:backdrop-blur-[2px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-payment-title"
    >
      <div
        className="w-full max-w-lg rounded-3xl liquid-glass-popover overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/25 dark:border-white/12">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#1677E8]/12 dark:bg-sky-500/18 text-[#1677E8] dark:text-sky-300 flex items-center justify-center">
              <Wallet className="w-4 h-4" />
            </div>
            <div>
              <h2 id="quick-payment-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Quick Payment Collection
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Posts directly to ledger &amp; updates balances immediately
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick payment"
            className="w-8 h-8 rounded-xl flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-white/30 dark:hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl liquid-glass-subtle">
            {(
              [
                { id: 'order', label: 'Retail Order', icon: Package },
                { id: 'customer', label: 'Customer Due', icon: Users },
                { id: 'corporate', label: 'Corporate', icon: Building2 },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = targetType === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setTargetType(tab.id);
                    if (tab.id === 'order') handleOrderChange(selectedOrderId || unpaidOrders[0]?.id || '');
                    if (tab.id === 'customer') handleCustomerChange(selectedCustomerId || state.customers[0]?.id || '');
                    if (tab.id === 'corporate') handleCorpChange(selectedCorpId || state.corporateCustomers[0]?.id || '');
                  }}
                  className={`flex items-center justify-center gap-1.5 min-h-[36px] px-2.5 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white/65 dark:bg-white/14 text-slate-950 dark:text-white shadow-2xs border border-white/60 dark:border-white/20 font-semibold'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {targetType === 'order' && (
            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Select Unpaid Order ({unpaidOrders.length} open)
              </label>
              <LiquidGlassSelect
                value={selectedOrderId}
                onChange={(e) => handleOrderChange(e.target.value)}
                className="min-h-[40px] px-3 py-2 text-xs rounded-xl"
              >
                {unpaidOrders.length === 0 ? (
                  <option value="">All retail orders are fully paid</option>
                ) : (
                  unpaidOrders.map((o) => {
                    const due = Math.max(0, o.totalAmount - o.paidAmount);
                    return (
                      <option key={o.id} value={o.id}>
                        {o.id} — {o.customerName} (Due {formatMoney(due, sym)})
                      </option>
                    );
                  })
                )}
              </LiquidGlassSelect>
              {selectedOrder && (
                <div className="flex items-center justify-between text-xs px-3 py-2 rounded-xl liquid-glass-subtle tabular-nums">
                  <span className="text-slate-600 dark:text-slate-400">
                    Total {formatMoney(selectedOrder.totalAmount, sym)} · Paid {formatMoney(selectedOrder.paidAmount, sym)}
                  </span>
                  <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                    Remaining: {formatMoney(Math.max(0, selectedOrder.totalAmount - selectedOrder.paidAmount), sym)}
                  </span>
                </div>
              )}
            </div>
          )}

          {targetType === 'customer' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Customer
                </label>
                <LiquidGlassSelect
                  value={selectedCustomerId}
                  onChange={(e) => handleCustomerChange(e.target.value)}
                  className="min-h-[40px] px-3 py-2 text-xs rounded-xl"
                >
                  {state.customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (Due {formatMoney(c.outstandingBalance, sym)})
                    </option>
                  ))}
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Transaction Type
                </label>
                <LiquidGlassSelect
                  value={customerPayMode}
                  onChange={(e) =>
                    setCustomerPayMode(e.target.value as 'Due Collection' | 'Customer Advance')
                  }
                  className="min-h-[40px] px-3 py-2 text-xs rounded-xl"
                >
                  <option value="Due Collection">Due Collection</option>
                  <option value="Customer Advance">Customer Advance Deposit</option>
                </LiquidGlassSelect>
              </div>
            </div>
          )}

          {targetType === 'corporate' && (
            <div className="space-y-2.5">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Corporate Account
                </label>
                <LiquidGlassSelect
                  value={selectedCorpId}
                  onChange={(e) => handleCorpChange(e.target.value)}
                  className="min-h-[40px] px-3 py-2 text-xs rounded-xl"
                >
                  {state.corporateCustomers.length === 0 ? (
                    <option value="">No corporate accounts yet</option>
                  ) : (
                    state.corporateCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} (Due {formatMoney(c.outstandingBalance, sym)})
                      </option>
                    ))
                  )}
                </LiquidGlassSelect>
              </div>
              {corpUnpaidInvoices.length > 0 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Allocate to Specific Invoice (Optional)
                  </label>
                  <LiquidGlassSelect
                    value={selectedCorpInvoiceId}
                    onChange={(e) => {
                      const invId = e.target.value;
                      setSelectedCorpInvoiceId(invId);
                      const inv = corpUnpaidInvoices.find((i) => i.id === invId);
                      if (inv) {
                        setSplits([
                          {
                            accountCode: defaultCode,
                            accountName: moneyAccounts[0]?.name,
                            amount: Number(inv.dueAmount.toFixed(2)),
                          },
                        ]);
                      } else if (selectedCorp) {
                        setSplits([
                          {
                            accountCode: defaultCode,
                            accountName: moneyAccounts[0]?.name,
                            amount: Math.max(0, Number(selectedCorp.outstandingBalance.toFixed(2))),
                          },
                        ]);
                      }
                    }}
                    className="min-h-[40px] px-3 py-2 text-xs rounded-xl"
                  >
                    <option value="">General Account Payment (FIFO)</option>
                    {corpUnpaidInvoices.map((inv) => (
                      <option key={inv.id} value={inv.id}>
                        {inv.id} ({inv.periodCovered || 'Invoice'}) — Due {formatMoney(inv.dueAmount, sym)}
                      </option>
                    ))}
                  </LiquidGlassSelect>
                </div>
              )}
            </div>
          )}

          <SplitPaymentInput
            accounts={state.accounts}
            currencySymbol={sym}
            splits={splits}
            onChange={setSplits}
            onAddMoneyAccount={onAddMoneyAccount}
            maxTotal={
              targetType === 'order' && selectedOrder
                ? Math.max(0, Number((selectedOrder.totalAmount - selectedOrder.paidAmount).toFixed(2)))
                : undefined
            }
            label="Payment Method & Amount"
            compact
          />

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E5EAF0] dark:border-white/12">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 text-xs font-medium rounded-xl btn-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={totalPaying <= 0}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 text-xs font-semibold rounded-xl btn-primary disabled:opacity-50"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              Collect {formatMoney(totalPaying, sym)}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
