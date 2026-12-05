import { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Share2,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { ErpState, InvoiceLineSnapshot } from '../types/erp';
import {
  computeLineNetAmount,
  dateInputToIso,
  formatMoney,
  getMoneySourceAccounts,
  toDateInputValue,
} from '../utils/accounting';
import { exportInvoiceAsImage, shareInvoiceImage } from '../utils/invoiceImageExport';
import { exportInvoiceToA4Pdf } from '../utils/pdfExport';
import { buildOrderQrPayload } from '../utils/qrOrderLookup';
import {
  DEFAULT_ID_FORMATS,
  generateNextSmartId,
  getExistingIdsForType,
  validateCustomSmartId,
} from '../utils/smartId';
import { A4InvoiceDocument } from './A4InvoiceDocument';
import { DeleteConfirmationRequest } from './ConfirmDeleteModal';
import { QrCanvas } from './QrCanvas';

interface DocumentsPrintViewProps {
  state: ErpState;
  isOwner?: boolean;
  initialMode?: 'invoice' | 'token';
  initialId?: string;
  canEditIssuedIds?: boolean;
  onRecordPrint: (kind: 'Invoice' | 'Token', id: string) => void;
  onOpenQrScanner?: () => void;
  onRenameInvoiceId?: (oldId: string, newId: string) => boolean;
  onOwnerCreateCustomInvoice?: (params: {
    isCorporate: boolean;
    customerId: string;
    issuedAt: string;
    dueDate: string;
    periodCovered?: string;
    paymentTerms: string;
    termsAndConditions: string;
    lines: InvoiceLineSnapshot[];
    discountTotal: number;
    extraCharges: number;
    paidAmount: number;
    paymentAccountCode?: string;
    customInvoiceId?: string;
  }) => void;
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
  onRequestDelete?: (req: DeleteConfirmationRequest) => void;
  onGoToAccounting?: () => void;
}

export function DocumentsPrintView({
  state,
  isOwner = false,
  initialMode = 'invoice',
  initialId,
  canEditIssuedIds = false,
  onRecordPrint,
  onOpenQrScanner,
  onRenameInvoiceId,
  onOwnerCreateCustomInvoice,
  onOwnerCustomizeInvoice,
  onOwnerDeleteInvoice,
  onRequestDelete,
  onGoToAccounting,
}: DocumentsPrintViewProps) {
  const sym = state.settings.currencySymbol;
  const [docTab, setDocTab] = useState<'invoice' | 'token'>(initialMode);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState(
    initialMode === 'invoice' && initialId ? initialId : state.invoices[0]?.id || ''
  );
  const [selectedOrderId, setSelectedOrderId] = useState(
    initialMode === 'token' && initialId ? initialId : state.orders[0]?.id || ''
  );
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportingImage, setExportingImage] = useState<null | 'png' | 'jpg' | 'share'>(null);
  const [exportStatusMsg, setExportStatusMsg] = useState('');

  // Token Designer Customizations
  const [tokenWidthMm, setTokenWidthMm] = useState(state.settings.tokenWidthMm);
  const [tokenHeightMm, setTokenHeightMm] = useState(state.settings.tokenHeightMm);
  const [showQr, setShowQr] = useState(state.settings.tokenShowQr);
  const [showCustomerId, setShowCustomerId] = useState(true);
  const [showDates, setShowDates] = useState(true);
  const [showSummary, setShowSummary] = useState(true);
  const [customHeader, setCustomHeader] = useState(state.settings.companyName);

  const [editingInvId, setEditingInvId] = useState(false);
  const [renameInvInput, setRenameInvInput] = useState('');
  const [renameInvErr, setRenameInvErr] = useState('');

  const moneyAccounts = useMemo(() => getMoneySourceAccounts(state.accounts), [state.accounts]);
  const defaultMoneyCode = moneyAccounts[0]?.code || '1010';

  // Owner Customize Invoice Modal State
  const [custModalOpen, setCustModalOpen] = useState(false);
  const [cIssuedAt, setCIssuedAt] = useState('');
  const [cDueDate, setCDueDate] = useState('');
  const [cCustName, setCCustName] = useState('');
  const [cCustPhone, setCCustPhone] = useState('');
  const [cCustAddr, setCCustAddr] = useState('');
  const [cPeriod, setCPeriod] = useState('');
  const [cPayTerms, setCPayTerms] = useState('');
  const [cTermsCond, setCTermsCond] = useState('');
  const [cLines, setCLines] = useState<InvoiceLineSnapshot[]>([]);
  const [cDiscount, setCDiscount] = useState(0);
  const [cExtra, setCExtra] = useState(0);
  const [cPaid, setCPaid] = useState(0);
  const [cPayAcc, setCPayAcc] = useState(defaultMoneyCode);

  // Owner Create Custom Invoice Modal State
  const [newInvModalOpen, setNewInvModalOpen] = useState(false);
  const [nIsCorp, setNIsCorp] = useState(false);
  const [nCustomerId, setNCustomerId] = useState(state.customers[0]?.id || '');
  const [nCustomId, setNCustomId] = useState('');
  const [nIssuedAt, setNIssuedAt] = useState(() => toDateInputValue());
  const [nDueDate, setNDueDate] = useState(() => toDateInputValue());
  const [nPeriod, setNPeriod] = useState('');
  const [nPayTerms, setNPayTerms] = useState('Due on Receipt');
  const [nTermsCond, setNTermsCond] = useState(state.settings.invoiceTerms);
  const [nLines, setNLines] = useState<InvoiceLineSnapshot[]>([
    { productName: 'Shirt', serviceName: 'Wash & Iron', quantity: 1, unitPrice: 100, discount: 0, total: 100 },
  ]);
  const [nDiscount, setNDiscount] = useState(0);
  const [nExtra, setNExtra] = useState(0);
  const [nPaid, setNPaid] = useState(0);
  const [nPayAcc, setNPayAcc] = useState(defaultMoneyCode);

  const invoice =
    state.invoices.find((inv) => inv.id === selectedInvoiceId) || state.invoices[0] || null;
  const order = state.orders.find((o) => o.id === selectedOrderId) || state.orders[0] || null;

  const handlePrint = (kind: 'Invoice' | 'Token', id: string) => {
    onRecordPrint(kind, id);
    window.print();
  };

  const handleExportPdf = async () => {
    if (!invoice) return;
    setExportingPdf(true);
    setExportStatusMsg('');
    try {
      const res = await exportInvoiceToA4Pdf(invoice, state.settings);
      const kb = Math.max(1, Math.round(res.bytes / 1024));
      setExportStatusMsg(`Saved ${res.fileName} (${kb} KB)`);
    } catch (err) {
      setExportStatusMsg(err instanceof Error ? err.message : 'PDF export failed');
    } finally {
      setExportingPdf(false);
    }
  };

  const handleExportImage = async (format: 'png' | 'jpg') => {
    if (!invoice) return;
    setExportingImage(format);
    setExportStatusMsg('');
    try {
      const res = await exportInvoiceAsImage(invoice, state.settings, format);
      const kb = Math.max(1, Math.round(res.bytes / 1024));
      setExportStatusMsg(`Saved ${res.fileName} (${kb} KB${res.fromCache ? ', cached' : ''})`);
    } catch (err) {
      setExportStatusMsg(err instanceof Error ? err.message : 'Image export failed');
    } finally {
      setExportingImage(null);
    }
  };

  const handleShareImage = async () => {
    if (!invoice) return;
    setExportingImage('share');
    setExportStatusMsg('');
    try {
      const res = await shareInvoiceImage(invoice, state.settings, 'jpg');
      const kb = Math.max(1, Math.round(res.bytes / 1024));
      setExportStatusMsg(
        res.shared
          ? `Shared ${res.fileName} (${kb} KB)`
          : `Downloaded ${res.fileName} (${kb} KB) for sharing`
      );
    } catch (err) {
      setExportStatusMsg(err instanceof Error ? err.message : 'Share failed');
    } finally {
      setExportingImage(null);
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="no-print flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Invoices, Work Slips &amp; Token Printer
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            A4 white-background printable invoices with company branding &amp; PDF export, plus customizable compact laundry tokens
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {onOpenQrScanner && (
            <button
              type="button"
              onClick={onOpenQrScanner}
              className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-semibold rounded-xl btn-secondary whitespace-nowrap shrink-0"
            >
              <QrCode className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#38BDF8]" />
              Scan QR
            </button>
          )}
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-[#111621] rounded-xl">
            <button
              onClick={() => setDocTab('invoice')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                docTab === 'invoice'
                  ? 'bg-white dark:bg-[#1c263b] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              A4 Customer Invoice
            </button>
            <button
              onClick={() => setDocTab('token')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                docTab === 'token'
                  ? 'bg-white dark:bg-[#1c263b] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              Thermal Token &amp; Mini-Invoice
            </button>
          </div>
        </div>
      </div>

      {docTab === 'invoice' && (
        <div className="space-y-4">
          <div className="no-print liquid-glass rounded-2xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">Select Invoice:</label>
              <select
                value={invoice?.id || ''}
                onChange={(e) => setSelectedInvoiceId(e.target.value)}
                className="px-3 py-1.5 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-slate-900 border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              >
                {state.invoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.id} — {inv.customerName} ({formatMoney(inv.grandTotal, sym)})
                  </option>
                ))}
              </select>
              {invoice && (
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Reprints: <strong className="font-mono text-slate-900 dark:text-slate-100">{invoice.reprintCount}</strong>
                </span>
              )}
            </div>

            {invoice && (
              <div className="flex flex-wrap items-center gap-2">
                {isOwner && onOwnerCreateCustomInvoice && (
                  <button
                    type="button"
                    onClick={() => {
                      setNIsCorp(false);
                      setNCustomerId(state.customers[0]?.id || '');
                      setNCustomId(generateNextSmartId(state, 'retailInvoice').id);
                      setNIssuedAt(toDateInputValue());
                      setNDueDate(toDateInputValue());
                      setNPeriod('');
                      setNPayTerms('Due on Delivery');
                      setNTermsCond(state.settings.invoiceTerms);
                      setNLines([
                        {
                          productName: state.products[0]?.name || 'Garment',
                          serviceName: state.services[0]?.name || 'Laundry',
                          quantity: 1,
                          unitPrice: state.prices[0]?.price || 0,
                          discount: 0,
                          total: state.prices[0]?.price || 0,
                        },
                      ]);
                      setNDiscount(0);
                      setNExtra(0);
                      setNPaid(0);
                      setNPayAcc(defaultMoneyCode);
                      setNewInvModalOpen(true);
                    }}
                    className="btn-primary inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-semibold rounded-xl active:scale-[0.97]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    New Custom Invoice
                  </button>
                )}

                {isOwner && onOwnerCustomizeInvoice && (
                  <button
                    type="button"
                    onClick={() => {
                      setCIssuedAt(toDateInputValue(invoice.issuedAt));
                      setCDueDate(toDateInputValue(invoice.dueDate));
                      setCCustName(invoice.customerName);
                      setCCustPhone(invoice.customerPhone);
                      setCCustAddr(invoice.customerAddress);
                      setCPeriod(invoice.periodCovered || '');
                      setCPayTerms(invoice.paymentTerms);
                      setCTermsCond(invoice.termsAndConditions);
                      setCLines(invoice.lines.map((l) => ({ ...l })));
                      setCDiscount(invoice.discountTotal);
                      setCExtra(invoice.extraCharges);
                      setCPaid(invoice.paidAmount);
                      setCPayAcc(defaultMoneyCode);
                      setCustModalOpen(true);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-semibold rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/35 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25 transition-colors"
                    title="Owner Customize Invoice Date, Items, Amounts & Payment"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    Customize
                  </button>
                )}

                {canEditIssuedIds && onRenameInvoiceId && !editingInvId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingInvId(true);
                      setRenameInvInput(invoice.id);
                      setRenameInvErr('');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-medium rounded-xl btn-secondary"
                    title="Authorized Invoice ID change (logged to Black Box)"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Edit ID
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setPreviewModalOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-xl btn-secondary"
                >
                  <Eye className="w-3.5 h-3.5" />
                  Preview
                </button>

                <button
                  type="button"
                  onClick={handleExportPdf}
                  disabled={exportingPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-xl btn-secondary disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  {exportingPdf ? 'PDF...' : 'PDF'}
                </button>

                <button
                  type="button"
                  onClick={() => handleExportImage('png')}
                  disabled={exportingImage !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-xl btn-secondary disabled:opacity-50 whitespace-nowrap shrink-0"
                  title="Export lightweight PNG (< 1 MB)"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  {exportingImage === 'png' ? 'PNG...' : 'PNG'}
                </button>

                <button
                  type="button"
                  onClick={() => handleExportImage('jpg')}
                  disabled={exportingImage !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-xl btn-secondary disabled:opacity-50 whitespace-nowrap shrink-0"
                  title="Export compressed JPG (< 1 MB)"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  {exportingImage === 'jpg' ? 'JPG...' : 'JPG'}
                </button>

                <button
                  type="button"
                  onClick={handleShareImage}
                  disabled={exportingImage !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-xl btn-secondary disabled:opacity-50 whitespace-nowrap shrink-0"
                  title="Share compressed invoice image (< 1 MB)"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  {exportingImage === 'share' ? 'Sharing...' : 'Share'}
                </button>

                <button
                  type="button"
                  onClick={() => handlePrint('Invoice', invoice.id)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[44px] sm:min-h-[38px] text-xs font-semibold rounded-xl btn-primary whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>

                {onRequestDelete && (
                  <button
                    type="button"
                    onClick={() => {
                      if (isOwner && onOwnerDeleteInvoice) {
                        onRequestDelete({
                          itemType: 'Invoice (Owner Override)',
                          itemNameOrId: `${invoice.id} · ${invoice.customerName}`,
                          bodyText: `Permanently delete invoice ${invoice.id} (${formatMoney(
                            invoice.grandTotal,
                            sym
                          )}) and reverse its customer/corporate due balance and Sales journals?`,
                          linkedInfo:
                            'Owner override: Linked Sales journals and customer receivables will be cleanly reversed.',
                          accountingProtected: false,
                          onConfirmDelete: () => onOwnerDeleteInvoice(invoice.id),
                        });
                        return;
                      }
                      onRequestDelete({
                        itemType: 'Posted Invoice',
                        itemNameOrId: `${invoice.id} · ${invoice.customerName}`,
                        bodyText: `Posted invoice ${invoice.id} (${formatMoney(
                          invoice.grandTotal,
                          sym
                        )}) cannot be plain-deleted under double-entry accounting rules.`,
                        linkedInfo:
                          'To void or correct a posted invoice, post a reversing journal entry in Accounting so the audit trail stays intact.',
                        accountingProtected: true,
                        alternativeLabel: onGoToAccounting ? 'Go to Accounting Reversals' : undefined,
                        onAlternative: onGoToAccounting,
                      });
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 min-h-[38px] text-xs font-medium rounded-xl border border-red-200 dark:border-red-400/30 bg-white/85 dark:bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/20 transition-colors"
                    title={isOwner ? 'Delete Invoice (Owner Override)' : 'Delete Invoice (Accounting Protected)'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
            {!invoice && isOwner && onOwnerCreateCustomInvoice && (
              <button
                type="button"
                onClick={() => {
                  setNIsCorp(false);
                  setNCustomerId(state.customers[0]?.id || '');
                  setNCustomId(generateNextSmartId(state, 'retailInvoice').id);
                  setNIssuedAt(toDateInputValue());
                  setNDueDate(toDateInputValue());
                  setNewInvModalOpen(true);
                }}
                className="btn-primary inline-flex items-center gap-1 px-3.5 py-2 min-h-[38px] text-xs font-semibold rounded-xl active:scale-[0.97]"
              >
                <Plus className="w-3.5 h-3.5" />
                New Custom Invoice
              </button>
            )}
          </div>

          {exportStatusMsg && (
            <div className="no-print px-3.5 py-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-400/30 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center justify-between gap-2">
              <span className="font-mono">{exportStatusMsg}</span>
              <button
                type="button"
                onClick={() => setExportStatusMsg('')}
                className="text-emerald-700 dark:text-emerald-300 hover:text-emerald-950 dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {editingInvId && invoice && (
            <div className="no-print liquid-glass rounded-2xl p-4 flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">New Invoice ID:</span>
              <input
                value={renameInvInput}
                maxLength={30}
                onChange={(e) => {
                  setRenameInvInput(e.target.value);
                  setRenameInvErr('');
                }}
                className="px-3 py-1.5 min-h-[36px] text-xs font-mono rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => {
                  const rule = invoice.isCorporate
                    ? state.idFormats?.corporateInvoice || DEFAULT_ID_FORMATS.corporateInvoice
                    : state.idFormats?.retailInvoice || DEFAULT_ID_FORMATS.retailInvoice;
                  const existing = new Set(
                    Array.from(getExistingIdsForType(state, 'retailInvoice')).filter(
                      (x) => x !== invoice.id.toLowerCase()
                    )
                  );
                  const check = validateCustomSmartId(renameInvInput, existing, rule);
                  if (!check.valid) {
                    setRenameInvErr(check.error || 'Invalid Invoice ID');
                    return;
                  }
                  if (onRenameInvoiceId?.(invoice.id, check.cleanId)) {
                    setSelectedInvoiceId(check.cleanId);
                    setEditingInvId(false);
                  }
                }}
                className="px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg btn-primary"
              >
                Save &amp; Log
              </button>
              <button
                type="button"
                onClick={() => setEditingInvId(false)}
                className="px-2.5 py-1.5 text-xs text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
              >
                Cancel
              </button>
              {renameInvErr && <span className="text-xs text-red-600 dark:text-red-400">{renameInvErr}</span>}
            </div>
          )}

          {invoice ? (
            <div className="overflow-x-auto pb-4">
              <A4InvoiceDocument invoice={invoice} settings={state.settings} />
            </div>
          ) : (
            <div className="liquid-glass rounded-2xl p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No invoices available yet.
            </div>
          )}
        </div>
      )}

      {docTab === 'token' && (() => {
        const tokenInvoice = order
          ? (order.invoiceId
              ? state.invoices.find((inv) => inv.id === order.invoiceId)
              : undefined) || state.invoices.find((inv) => inv.orderId === order.id)
          : undefined;
        const tokenCustomer = order
          ? state.customers.find((c) => c.id === order.customerId)
          : undefined;
        const orderLinesGross = order
          ? order.lines.reduce((s, l) => s + Number(l.quantityOrdered) * Number(l.unitPrice), 0)
          : 0;
        const orderTotalDisc = order
          ? Math.max(
              0,
              Number(tokenInvoice?.discountTotal ?? 0) ||
                Number(order.orderDiscount ?? 0) +
                  order.lines.reduce((s, l) => s + (Number(l.discount) || 0), 0)
            )
          : 0;
        const orderNetTotal = Number((tokenInvoice?.grandTotal ?? order?.totalAmount ?? 0).toFixed(2));
        const orderPaid = Number((tokenInvoice?.paidAmount ?? order?.paidAmount ?? 0).toFixed(2));
        const orderDue = Number(Math.max(0, orderNetTotal - orderPaid).toFixed(2));
        const hasReturned = order?.exceptions?.some((e) => e.type === 'Returned') ?? false;
        const tokenQrPayload = order ? buildOrderQrPayload(order.id) : '';

        return (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5 items-start">
            <div className="no-print lg:col-span-5 liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Thermal Token &amp; Mini-Invoice
                </h2>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">{tokenWidthMm}mm</span>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Order</label>
                <select
                  value={order?.id || ''}
                  onChange={(e) => setSelectedOrderId(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-slate-900 border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                >
                  {state.orders.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.id} — {o.customerName} ({o.stage})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                  Thermal Paper Size
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setTokenWidthMm(58)}
                    className={`px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-xl border transition-colors ${
                      tokenWidthMm === 58
                        ? 'bg-[#0071E3] text-white border-[#0071E3]'
                        : 'bg-white/85 dark:bg-[#111621] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/15 hover:border-[#0071E3] dark:hover:border-[#38BDF8]'
                    }`}
                  >
                    58mm Roll
                  </button>
                  <button
                    type="button"
                    onClick={() => setTokenWidthMm(80)}
                    className={`px-2.5 py-2 min-h-[38px] text-xs font-medium rounded-xl border transition-colors ${
                      tokenWidthMm === 80
                        ? 'bg-[#0071E3] text-white border-[#0071E3]'
                        : 'bg-white/85 dark:bg-[#111621] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-white/15 hover:border-[#0071E3] dark:hover:border-[#38BDF8]'
                    }`}
                  >
                    80mm Roll
                  </button>
                  <div className="relative">
                    <input
                      type="number"
                      min={48}
                      max={110}
                      value={tokenWidthMm}
                      onChange={(e) => setTokenWidthMm(Math.max(48, Math.min(110, Number(e.target.value) || 58)))}
                      title="Custom thermal width (mm)"
                      className="w-full px-2.5 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Min Height (mm)</label>
                  <input
                    type="number"
                    min={40}
                    max={220}
                    value={tokenHeightMm}
                    onChange={(e) => setTokenHeightMm(Number(e.target.value))}
                    className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1">Header Text</label>
                  <input
                    value={customHeader}
                    onChange={(e) => setCustomHeader(e.target.value)}
                    className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div className="space-y-2 text-xs text-slate-700 dark:text-slate-200">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={showQr} onChange={(e) => setShowQr(e.target.checked)} />
                  Include Live Status QR Code
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showCustomerId}
                    onChange={(e) => setShowCustomerId(e.target.checked)}
                  />
                  Show Customer ID &amp; Phone
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showDates}
                    onChange={(e) => setShowDates(e.target.checked)}
                  />
                  Show Receive &amp; Expected Delivery Dates
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showSummary}
                    onChange={(e) => setShowSummary(e.target.checked)}
                  />
                  Show Itemized Mini-Invoice &amp; Totals
                </label>
              </div>

              {order && (
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => handlePrint('Token', order.id)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] sm:min-h-[38px] text-xs font-semibold rounded-xl btn-primary"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Print Thermal Token
                  </button>
                  {onOpenQrScanner && (
                    <button
                      type="button"
                      onClick={onOpenQrScanner}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[38px] text-xs font-semibold rounded-xl btn-secondary"
                    >
                      <QrCode className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#38BDF8]" />
                      Test Scanner
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="lg:col-span-7 flex items-center justify-center p-6 liquid-glass rounded-2xl overflow-x-auto">
              {order ? (
                <div
                  className="print-only-container thermal-token-sheet bg-white border border-slate-300 rounded-md p-3.5 text-black font-mono shadow-sm flex flex-col gap-2.5"
                  style={{
                    width: `${Math.max(230, Math.round(tokenWidthMm * 4.4))}px`,
                    minHeight: `${Math.max(180, Math.round(tokenHeightMm * 3.8))}px`,
                  }}
                >
                  {/* Thermal Receipt Header */}
                  <div className="text-center border-b border-dashed border-slate-400 pb-2 space-y-0.5">
                    <p className="text-sm font-bold uppercase tracking-wide text-black">
                      {customHeader}
                    </p>
                    {state.settings.companyAddress && (
                      <p className="text-[10px] text-slate-700 leading-tight">
                        {state.settings.companyAddress}
                      </p>
                    )}
                    {state.settings.companyPhone && (
                      <p className="text-[10px] text-slate-700">{state.settings.companyPhone}</p>
                    )}
                    <p className="text-[10px] font-bold uppercase tracking-widest text-slate-800 pt-1">
                      Customer Token &amp; Mini Invoice
                    </p>
                  </div>

                  {/* Token IDs & Live Stage */}
                  <div className="text-[11px] space-y-1 border-b border-dashed border-slate-400 pb-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">Order:</span>
                      <span className="font-bold text-xs text-black">{order.id}</span>
                    </div>
                    {(tokenInvoice?.id || order.invoiceId) && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-600">Invoice:</span>
                        <span className="font-semibold text-black">
                          {tokenInvoice?.id || order.invoiceId}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-600">Stage:</span>
                      <span className="px-1.5 py-0.5 rounded-sm bg-slate-900 text-white text-[10px] font-bold uppercase">
                        {hasReturned ? `${order.stage} · RETURNED` : order.stage}
                      </span>
                    </div>
                  </div>

                  {/* Customer & Dates */}
                  <div className="text-[11px] space-y-0.5 border-b border-dashed border-slate-400 pb-2">
                    <p className="font-bold text-black">{order.customerName}</p>
                    {showCustomerId && (
                      <p className="text-[10px] text-slate-700">
                        ID: {order.customerId}
                        {(tokenInvoice?.customerPhone || tokenCustomer?.phone) &&
                          ` · ${tokenInvoice?.customerPhone || tokenCustomer?.phone}`}
                      </p>
                    )}
                    {showDates && (
                      <div className="text-[10px] text-slate-700 pt-0.5 space-y-0.5">
                        <p>In: {new Date(order.createdAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
                        <p className="font-semibold text-black">
                          Due: {new Date(order.expectedDeliveryAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Itemized Mini-Invoice */}
                  {showSummary && (
                    <div className="space-y-1.5 border-b border-dashed border-slate-400 pb-2">
                      <div className="grid grid-cols-12 text-[10px] font-bold uppercase text-slate-700 border-b border-slate-300 pb-1">
                        <span className="col-span-6">Item</span>
                        <span className="col-span-2 text-right">Qty</span>
                        <span className="col-span-4 text-right">Amt</span>
                      </div>
                      <div className="space-y-1">
                        {order.lines.map((l) => {
                          const calc = computeLineNetAmount(
                            l.quantityOrdered,
                            l.unitPrice,
                            l.discount
                          );
                          return (
                            <div key={l.id} className="grid grid-cols-12 text-[10px] items-start">
                              <span className="col-span-6 pr-1 leading-tight text-black">
                                {l.productName}
                                <span className="block text-[9px] text-slate-600">
                                  {l.serviceName}
                                </span>
                              </span>
                              <span className="col-span-2 text-right tabular-nums">
                                {l.quantityOrdered}
                              </span>
                              <span className="col-span-4 text-right tabular-nums font-semibold">
                                {formatMoney(calc.net, sym)}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="pt-1.5 border-t border-slate-300 space-y-0.5 text-[11px] tabular-nums">
                        <div className="flex justify-between">
                          <span className="text-slate-700">Subtotal:</span>
                          <span>{formatMoney(orderLinesGross, sym)}</span>
                        </div>
                        {orderTotalDisc > 0 && (
                          <div className="flex justify-between">
                            <span className="text-slate-700">Discount:</span>
                            <span>-{formatMoney(orderTotalDisc, sym)}</span>
                          </div>
                        )}
                        <div className="flex justify-between font-bold text-xs border-t border-slate-400 pt-1">
                          <span>TOTAL:</span>
                          <span>{formatMoney(orderNetTotal, sym)}</span>
                        </div>
                        <div className="flex justify-between text-[10px]">
                          <span>Paid:</span>
                          <span>{formatMoney(orderPaid, sym)}</span>
                        </div>
                        <div className="flex justify-between font-bold text-[11px]">
                          <span>Due:</span>
                          <span>{formatMoney(orderDue, sym)}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Footer + Live QR Code */}
                  <div className="pt-1 flex flex-col items-center text-center gap-1.5">
                    {showQr && tokenQrPayload && (
                      <div className="flex flex-col items-center gap-1 pt-0.5">
                        <QrCanvas
                          value={tokenQrPayload}
                          size={tokenWidthMm <= 62 ? 88 : 104}
                        />
                        <p className="text-[9px] font-bold uppercase tracking-wider text-slate-800">
                          Scan for Live Status · {order.id}
                        </p>
                      </div>
                    )}
                    <div className="w-full flex items-center justify-between text-[9px] text-slate-600 pt-1 border-t border-dashed border-slate-300">
                      <span>{order.deliveryOptionName}</span>
                      <span>{state.settings.tokenCustomFooter}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">Select an order to preview thermal token.</p>
              )}
            </div>
          </div>
        );
      })()}

      {/* Full A4 Preview Modal */}
      {previewModalOpen && invoice && (
        <div
          className="no-print fixed inset-0 z-50 flex items-start justify-center p-4 sm:p-8 bg-slate-900/45 dark:bg-black/60 backdrop-blur-xs overflow-y-auto"
          onClick={() => setPreviewModalOpen(false)}
        >
          <div
            className="w-full max-w-4xl bg-slate-100/95 dark:bg-slate-900/95 backdrop-blur-xl rounded-2xl border border-slate-300 dark:border-white/15 shadow-2xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-white/90 dark:bg-slate-900/90 backdrop-blur-md px-5 py-3 border-b border-slate-200 dark:border-white/12 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                A4 Print Preview (210 × 297 mm) — {invoice.id}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportPdf}
                  disabled={exportingPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg btn-secondary whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  {exportingPdf ? 'PDF...' : 'PDF'}
                </button>
                <button
                  type="button"
                  onClick={() => handleExportImage('png')}
                  disabled={exportingImage !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg btn-secondary disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  {exportingImage === 'png' ? 'PNG...' : 'PNG'}
                </button>
                <button
                  type="button"
                  onClick={() => handleExportImage('jpg')}
                  disabled={exportingImage !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg btn-secondary disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  {exportingImage === 'jpg' ? 'JPG...' : 'JPG'}
                </button>
                <button
                  type="button"
                  onClick={handleShareImage}
                  disabled={exportingImage !== null}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium rounded-lg btn-secondary disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  {exportingImage === 'share' ? 'Sharing...' : 'Share'}
                </button>
                <button
                  type="button"
                  onClick={() => handlePrint('Invoice', invoice.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 min-h-[36px] text-xs font-semibold rounded-lg btn-primary whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewModalOpen(false)}
                  className="p-1.5 min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-[#1a2234]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 sm:p-6 overflow-x-auto max-h-[82vh] overflow-y-auto">
              <A4InvoiceDocument invoice={invoice} settings={state.settings} isPreviewFrame />
            </div>
          </div>
        </div>
      )}
      {/* Owner Customize Invoice Modal */}
      {isOwner && custModalOpen && invoice && onOwnerCustomizeInvoice && (
        <div
          className="no-print fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-slate-900/45 dark:bg-black/60 backdrop-blur-xs overflow-y-auto"
          onClick={() => setCustModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              onOwnerCustomizeInvoice(invoice.id, {
                issuedAt: dateInputToIso(cIssuedAt, invoice.issuedAt),
                dueDate: dateInputToIso(cDueDate, invoice.dueDate),
                customerName: cCustName,
                customerPhone: cCustPhone,
                customerAddress: cCustAddr,
                periodCovered: cPeriod || undefined,
                paymentTerms: cPayTerms,
                termsAndConditions: cTermsCond,
                lines: cLines,
                discountTotal: cDiscount,
                extraCharges: cExtra,
                paidAmount: cPaid,
                paymentAccountCode: cPayAcc,
              });
              setCustModalOpen(false);
            }}
            className="w-full max-w-4xl liquid-glass-elevated rounded-2xl p-4 sm:p-5 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Customize Invoice · {invoice.id}
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Owner override: Edit invoice date, due date, lines, discounts, charges &amp; paid amount
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCustModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Invoice Billing Date
                </label>
                <input
                  type="date"
                  required
                  value={cIssuedAt}
                  onChange={(e) => setCIssuedAt(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Due Date</label>
                <input
                  type="date"
                  required
                  value={cDueDate}
                  onChange={(e) => setCDueDate(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Period Covered (Optional)
                </label>
                <input
                  value={cPeriod}
                  onChange={(e) => setCPeriod(e.target.value)}
                  placeholder="e.g., Week 12 / Oct 2025"
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Customer Name
                </label>
                <input
                  required
                  value={cCustName}
                  onChange={(e) => setCCustName(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Phone</label>
                <input
                  value={cCustPhone}
                  onChange={(e) => setCCustPhone(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Address</label>
                <input
                  value={cCustAddr}
                  onChange={(e) => setCCustAddr(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Invoice Line Items</span>
                <button
                  type="button"
                  onClick={() =>
                    setCLines((prev) => [
                      ...prev,
                      {
                        productName: state.products[0]?.name || 'Item',
                        serviceName: state.services[0]?.name || 'Laundry',
                        quantity: 1,
                        unitPrice: 0,
                        discount: 0,
                        total: 0,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Line
                </button>
              </div>
              {cLines.map((line, i) => {
                const lineCalc = computeLineNetAmount(line.quantity, line.unitPrice, line.discount);
                return (
                <div
                  key={i}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end p-2.5 rounded-xl bg-slate-50/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12"
                >
                  <div className="md:col-span-3">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Item</label>
                    <input
                      value={line.productName}
                      onChange={(e) =>
                        setCLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i ? { ...row, productName: e.target.value } : row
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Service</label>
                    <input
                      value={line.serviceName}
                      onChange={(e) =>
                        setCLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i ? { ...row, serviceName: e.target.value } : row
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Qty</label>
                    <input
                      type="number"
                      min={0}
                      value={line.quantity}
                      onChange={(e) => {
                        const qty = Math.max(0, Number(e.target.value));
                        setCLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(qty, row.unitPrice, row.discount);
                            return { ...row, quantity: qty, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs font-mono rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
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
                        setCLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(row.quantity, price, row.discount);
                            return { ...row, unitPrice: price, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs font-mono rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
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
                        const raw = Math.max(0, Number(e.target.value));
                        setCLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(row.quantity, row.unitPrice, raw);
                            return { ...row, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs font-mono rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-1 flex items-center justify-end gap-1 pb-1">
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                      {formatMoney(lineCalc.net, sym)}
                    </span>
                    {cLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setCLines((prev) => prev.filter((_, idx) => idx !== i))}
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-200/70 dark:border-white/12">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Discount ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={cDiscount}
                  onChange={(e) => setCDiscount(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Extra Charges ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={cExtra}
                  onChange={(e) => setCExtra(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Paid Amount ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={cPaid}
                  onChange={(e) => setCPaid(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Payment Account
                </label>
                <select
                  value={cPayAcc}
                  onChange={(e) => setCPayAcc(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-slate-900 border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                >
                  {moneyAccounts.map((acc) => (
                    <option key={acc.code} value={acc.code}>
                      {acc.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Payment Terms
                </label>
                <input
                  value={cPayTerms}
                  onChange={(e) => setCPayTerms(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Terms &amp; Conditions
                </label>
                <input
                  value={cTermsCond}
                  onChange={(e) => setCTermsCond(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200/70 dark:border-white/12">
              <button
                type="button"
                onClick={() => setCustModalOpen(false)}
                className="px-4 py-2 min-h-[40px] text-xs font-medium rounded-xl btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 min-h-[40px] text-xs font-semibold rounded-xl btn-primary active:scale-[0.97]"
              >
                Save Invoice &amp; Sync Ledger
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Owner New Custom Invoice Modal */}
      {isOwner && newInvModalOpen && onOwnerCreateCustomInvoice && (
        <div
          className="no-print fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-5 bg-slate-900/45 dark:bg-black/60 backdrop-blur-xs overflow-y-auto"
          onClick={() => setNewInvModalOpen(false)}
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              if (!nCustomerId || nLines.length === 0) return;
              onOwnerCreateCustomInvoice({
                isCorporate: nIsCorp,
                customerId: nCustomerId,
                issuedAt: nIssuedAt,
                dueDate: nDueDate,
                periodCovered: nPeriod || undefined,
                paymentTerms: nPayTerms,
                termsAndConditions: nTermsCond,
                lines: nLines,
                discountTotal: nDiscount,
                extraCharges: nExtra,
                paidAmount: nPaid,
                paymentAccountCode: nPayAcc,
                customInvoiceId: nCustomId,
              });
              setSelectedInvoiceId(nCustomId);
              setNewInvModalOpen(false);
            }}
            className="w-full max-w-4xl liquid-glass-elevated rounded-2xl p-4 sm:p-5 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200/70 dark:border-white/12 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Create Custom / Backdated Invoice (Owner)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Add a missed retail or corporate invoice with custom billing date and automatic ledger posting
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewInvModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Account Type
                </label>
                <select
                  value={nIsCorp ? 'corp' : 'retail'}
                  onChange={(e) => {
                    const corp = e.target.value === 'corp';
                    setNIsCorp(corp);
                    setNCustomerId(
                      corp ? state.corporateCustomers[0]?.id || '' : state.customers[0]?.id || ''
                    );
                    setNCustomId(
                      generateNextSmartId(state, corp ? 'corporateInvoice' : 'retailInvoice').id
                    );
                  }}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-slate-900 border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                >
                  <option value="retail">Retail Customer</option>
                  <option value="corp">Corporate Account</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Customer / Client
                </label>
                <select
                  required
                  value={nCustomerId}
                  onChange={(e) => setNCustomerId(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-slate-900 border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                >
                  {(nIsCorp ? state.corporateCustomers : state.customers).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.id} — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Invoice Number
                </label>
                <input
                  required
                  value={nCustomId}
                  onChange={(e) => setNCustomId(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Billing Date
                </label>
                <input
                  type="date"
                  required
                  value={nIssuedAt}
                  onChange={(e) => setNIssuedAt(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">Due Date</label>
                <input
                  type="date"
                  required
                  value={nDueDate}
                  onChange={(e) => setNDueDate(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Period Covered
                </label>
                <input
                  value={nPeriod}
                  onChange={(e) => setNPeriod(e.target.value)}
                  placeholder="Optional period label..."
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Payment Terms
                </label>
                <input
                  value={nPayTerms}
                  onChange={(e) => setNPayTerms(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">Line Items</span>
                <button
                  type="button"
                  onClick={() =>
                    setNLines((prev) => [
                      ...prev,
                      {
                        productName: state.products[0]?.name || 'Item',
                        serviceName: state.services[0]?.name || 'Laundry',
                        quantity: 1,
                        unitPrice: 0,
                        discount: 0,
                        total: 0,
                      },
                    ])
                  }
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Line
                </button>
              </div>
              {nLines.map((line, i) => {
                const lineCalc = computeLineNetAmount(line.quantity, line.unitPrice, line.discount);
                return (
                <div
                  key={i}
                  className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end p-2.5 rounded-xl bg-slate-50/80 dark:bg-[#111621] border border-slate-200/80 dark:border-white/12"
                >
                  <div className="md:col-span-3">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Item</label>
                    <input
                      value={line.productName}
                      onChange={(e) =>
                        setNLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i ? { ...row, productName: e.target.value } : row
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Service</label>
                    <input
                      value={line.serviceName}
                      onChange={(e) =>
                        setNLines((prev) =>
                          prev.map((row, idx) =>
                            idx === i ? { ...row, serviceName: e.target.value } : row
                          )
                        )
                      }
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-[10px] text-slate-500 dark:text-slate-400 mb-0.5">Qty</label>
                    <input
                      type="number"
                      min={0}
                      value={line.quantity}
                      onChange={(e) => {
                        const qty = Math.max(0, Number(e.target.value));
                        setNLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(qty, row.unitPrice, row.discount);
                            return { ...row, quantity: qty, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs font-mono rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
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
                        setNLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(row.quantity, price, row.discount);
                            return { ...row, unitPrice: price, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs font-mono rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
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
                        const raw = Math.max(0, Number(e.target.value));
                        setNLines((prev) =>
                          prev.map((row, idx) => {
                            if (idx !== i) return row;
                            const calc = computeLineNetAmount(row.quantity, row.unitPrice, raw);
                            return { ...row, discount: calc.discount, total: calc.net };
                          })
                        );
                      }}
                      className="w-full px-2 py-1.5 min-h-[34px] text-xs font-mono rounded-lg bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="md:col-span-1 flex items-center justify-end gap-1 pb-1">
                    <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-700 dark:text-slate-200">
                      {formatMoney(lineCalc.net, sym)}
                    </span>
                    {nLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setNLines((prev) => prev.filter((_, idx) => idx !== i))}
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

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-200/70 dark:border-white/12">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Discount ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={nDiscount}
                  onChange={(e) => setNDiscount(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Extra Charges ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={nExtra}
                  onChange={(e) => setNExtra(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Paid Amount ({sym})
                </label>
                <input
                  type="number"
                  min={0}
                  value={nPaid}
                  onChange={(e) => setNPaid(Math.max(0, Number(e.target.value)))}
                  className="w-full px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl bg-white/85 dark:bg-[#111621] border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Payment Account
                </label>
                <select
                  value={nPayAcc}
                  onChange={(e) => setNPayAcc(e.target.value)}
                  className="w-full px-3 py-2 min-h-[38px] text-xs rounded-xl bg-white/85 dark:bg-slate-900 border border-slate-200 dark:border-white/15 text-slate-900 dark:text-slate-100"
                >
                  {moneyAccounts.map((acc) => (
                    <option key={acc.code} value={acc.code}>
                      {acc.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-200/70 dark:border-white/12">
              <button
                type="button"
                onClick={() => setNewInvModalOpen(false)}
                className="px-4 py-2 min-h-[40px] text-xs font-medium rounded-xl btn-secondary"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 min-h-[40px] text-xs font-semibold rounded-xl btn-primary active:scale-[0.97]"
              >
                Create Invoice &amp; Post Sales
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
