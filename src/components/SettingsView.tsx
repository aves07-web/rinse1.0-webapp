import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  Eye,
  HardDriveUpload,
  Hash,
  Image as ImageIcon,
  KeyRound,
  Lock,
  Palette,
  Printer,
  RefreshCw,
  Shield,
  Trash2,
  Undo2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import rinseLogo from '../assets/images/rinse_logo_1795028808300.jpg';
import { LiquidGlassSelect } from './LiquidGlassSelect';
import {
  inviteTeamEmail,
  listWorkspaceInvites,
  revokeTeamInvite,
  type WorkspaceContext,
  type WorkspaceInviteRecord,
} from '../services/firestoreSync';
import { formatFirestoreErrorMessage, extractFirestoreErrorCode } from '../firebase';
import type {
  CloudSyncUiState,
  PendingSyncOperation,
  SyncDiagnostics,
} from '../services/offlineSyncQueue';
import {
  AppearanceTheme,
  AppSettings,
  DeliveryOption,
  ErpState,
  IdDateToken,
  IdFormatKey,
  IdFormatRule,
  IdSeparator,
  Invoice,
  LogoSizePreset,
  NavSection,
  RoleActionPermissions,
  UserAccount,
  UserRole,
} from '../types/erp';
import { exportInvoiceToA4Pdf } from '../utils/pdfExport';
import { DEFAULT_ID_FORMATS, formatSmartId, getOrCreateDeviceCode } from '../utils/smartId';
import { getLogoMaxHeightPx, THEME_OPTIONS } from '../utils/theme';
import { ScaledA4InvoicePreview } from './A4InvoiceDocument';
import { DeleteConfirmationRequest } from './ConfirmDeleteModal';
import { DryRunPanel } from './DryRunPanel';
import type { DailyBackupMetadata } from '../services/dailyBackup';

interface SettingsViewProps {
  state: ErpState;
  currentUserRole: UserRole;
  onUpdateSettings: (patch: Partial<AppSettings>) => void;
  onRemoveLogo: () => void;
  onUpdateIdFormat: (key: IdFormatKey, patch: Partial<IdFormatRule>) => void;
  onUpdateDeliveryOption: (id: string, patch: Partial<DeliveryOption>) => void;
  onTriggerBackup: () => Promise<void>;
  onExportFullBackup?: () => Promise<ErpState>;
  onRestoreState: (restored: ErpState) => Promise<void>;
  onCreateUser: (user: Omit<UserAccount, 'createdAt' | 'active'>) => void;
  onUpdateUser: (id: string, patch: Partial<UserAccount>) => void;
  onToggleRoleSection: (role: Exclude<UserRole, 'Owner'>, section: NavSection) => void;
  onToggleRoleAction: (
    role: Exclude<UserRole, 'Owner'>,
    action: keyof RoleActionPermissions
  ) => void;
  onRequestDelete: (req: DeleteConfirmationRequest) => void;
  firebaseUser?: User | null;
  workspaceContext?: WorkspaceContext | null;
  firestoreStatus?: 'disconnected' | 'connecting' | 'synced' | 'unauthorized' | 'error';
  firestoreStatusMessage?: string;
  cloudSyncUiState?: CloudSyncUiState;
  pendingSyncQueue?: PendingSyncOperation[];
  syncNextRetryAt?: number | null;
  syncDiagnostics?: SyncDiagnostics;
  isSyncWriting?: boolean;
  onGoogleSignIn?: () => Promise<void>;
  onGoogleSignOut?: () => Promise<void>;
  onForceFirestoreSync?: () => Promise<void>;
  dailyBackups?: DailyBackupMetadata[];
  onLoadDailyBackup?: (dateKey: string) => Promise<ErpState | null>;
}

const SECTION_OPTIONS: Array<{ id: Exclude<NavSection, 'blackbox'>; label: string }> = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'analytics', label: 'Analytics & Charts' },
  { id: 'tasks', label: 'Tasks & Calendar' },
  { id: 'orders', label: 'Retail Orders' },
  { id: 'customers', label: 'Customers' },
  { id: 'corporate', label: 'Corporate Accounts' },
  { id: 'catalogue', label: 'Products & Services' },
  { id: 'inventory', label: 'Chemicals & Suppliers' },
  { id: 'accounting', label: 'Accounting' },
  { id: 'opening-balance', label: 'Opening Balance' },
  { id: 'employees', label: 'Staff & Expenses' },
  { id: 'documents', label: 'Invoices & Tokens' },
  { id: 'reports', label: 'Reports' },
  { id: 'settings', label: 'Settings' },
];

const ACTION_OPTIONS: Array<{ key: keyof RoleActionPermissions; label: string }> = [
  { key: 'canCreateOrders', label: 'Create Retail Orders' },
  { key: 'canOverridePrices', label: 'Edit Catalogue & Override Prices' },
  { key: 'canCollectPayments', label: 'Collect Retail & Corporate Payments' },
  { key: 'canManageCorporate', label: 'Create Corporate Accounts & Invoices' },
  { key: 'canAdjustInventory', label: 'Record Chemical Stock Movements' },
  { key: 'canPostAccounting', label: 'Post Accounting Journals & Reversals' },
  { key: 'canManagePayrollExpenses', label: 'Process Payroll & Operating Expenses' },
  { key: 'canManageTasks', label: 'Create, Complete & Delete Tasks' },
  { key: 'canExportReports', label: 'Export Reports (CSV)' },
  { key: 'canManageBackups', label: 'Create & Restore Backups' },
];

const MAX_LOGO_BYTES = 2 * 1024 * 1024;

interface LogoDiagnostics {
  width: number;
  height: number;
  isSvg: boolean;
  hasTransparency: boolean;
  lowResolution: boolean;
}

function inspectLogoDataUrl(dataUrl: string, mimeType: string): Promise<LogoDiagnostics> {
  const isSvg = mimeType === 'image/svg+xml' || dataUrl.startsWith('data:image/svg+xml');
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth || 600;
      const height = img.naturalHeight || 200;
      if (isSvg) {
        resolve({ width, height, isSvg: true, hasTransparency: true, lowResolution: false });
        return;
      }
      const sampleW = Math.min(width, 256);
      const sampleH = Math.min(height, 256);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, sampleW);
      canvas.height = Math.max(1, sampleH);
      const ctx = canvas.getContext('2d');
      let hasTransparency = false;
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] < 250) {
            hasTransparency = true;
            break;
          }
        }
      }
      resolve({
        width,
        height,
        isSvg: false,
        hasTransparency,
        lowResolution: width < 300,
      });
    };
    img.onerror = () => {
      resolve({
        width: 0,
        height: 0,
        isSvg,
        hasTransparency: true,
        lowResolution: false,
      });
    };
    img.src = dataUrl;
  });
}

export function SettingsView({
  state,
  currentUserRole,
  onUpdateSettings,
  onRemoveLogo,
  onUpdateIdFormat,
  onUpdateDeliveryOption,
  onTriggerBackup,
  onExportFullBackup,
  onRestoreState,
  onCreateUser,
  onUpdateUser,
  onToggleRoleSection,
  onToggleRoleAction,
  onRequestDelete,
  firebaseUser = null,
  workspaceContext = null,
  firestoreStatus = 'disconnected',
  firestoreStatusMessage = '',
  cloudSyncUiState = 'offline_local',
  pendingSyncQueue = [],
  syncNextRetryAt = null,
  syncDiagnostics,
  isSyncWriting = false,
  onGoogleSignIn,
  onGoogleSignOut,
  onForceFirestoreSync,
  dailyBackups = [],
  onLoadDailyBackup,
}: SettingsViewProps) {
  const isOwner = currentUserRole === 'Owner';

  const [companyName, setCompanyName] = useState(state.settings.companyName);
  const [companyAddress, setCompanyAddress] = useState(state.settings.companyAddress);
  const [companyPhone, setCompanyPhone] = useState(state.settings.companyPhone);
  const [currencyCode, setCurrencyCode] = useState(state.settings.currencyCode);
  const [currencySymbol, setCurrencySymbol] = useState(state.settings.currencySymbol);
  const [invoiceTerms, setInvoiceTerms] = useState(state.settings.invoiceTerms);
  const [statusMessage, setStatusMessage] = useState('');

  const [teamInvites, setTeamInvites] = useState<WorkspaceInviteRecord[]>([]);
  const [inviteEmailInput, setInviteEmailInput] = useState('');
  const [inviteRoleInput, setInviteRoleInput] = useState('Staff');
  const [fsBusy, setFsBusy] = useState(false);

  const [inviteError, setInviteError] = useState('');

  const loadTeamInvites = async () => {
    if (!firebaseUser || !workspaceContext?.isAdmin) {
      setTeamInvites([]);
      return;
    }
    try {
      const list = await listWorkspaceInvites(firebaseUser, workspaceContext.isBootstrappedAdmin);
      setTeamInvites(list);
      setInviteError('');
    } catch (err) {
      const code = extractFirestoreErrorCode(err);
      const msg = formatFirestoreErrorMessage(err);
      console.error('[Rinse Settings] Failed to load team invites:', code, msg, err);
      if (code !== 'permission-denied') {
        setInviteError(`Could not load team invites: ${msg}`);
      }
    }
  };

  useEffect(() => {
    void loadTeamInvites();
  }, [firebaseUser?.uid, workspaceContext?.isAdmin]);

  // Company Branding Upload State
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [logoError, setLogoError] = useState('');
  const [logoDiag, setLogoDiag] = useState<LogoDiagnostics | null>(null);
  const [samplePreviewOpen, setSamplePreviewOpen] = useState(false);
  const sampleInvoiceRef = useRef<HTMLDivElement | null>(null);

  // Owner Role Permissions Editor
  const [managedRole, setManagedRole] = useState<Exclude<UserRole, 'Owner'>>('Counter Staff');

  // New User Form (Owner only)
  const [newUserId, setNewUserId] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserPass, setNewUserPass] = useState('');
  const [newUserRole, setNewUserRole] = useState<UserRole>('Counter Staff');
  const [passwordDrafts, setPasswordDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (state.settings.companyLogoDataUrl) {
      inspectLogoDataUrl(
        state.settings.companyLogoDataUrl,
        state.settings.companyLogoMimeType || ''
      ).then(setLogoDiag);
    } else {
      setLogoDiag(null);
    }
  }, [state.settings.companyLogoDataUrl, state.settings.companyLogoMimeType]);

  const handleLogoFile = async (file: File) => {
    setLogoError('');
    const lowerName = file.name.toLowerCase();
    const isAllowed =
      file.type === 'image/svg+xml' ||
      file.type === 'image/png' ||
      file.type === 'image/webp' ||
      lowerName.endsWith('.svg') ||
      lowerName.endsWith('.png') ||
      lowerName.endsWith('.webp');

    if (!isAllowed) {
      setLogoError(
        'Unsupported file type. Please upload an SVG, transparent PNG, or transparent WebP file (JPG files are not accepted).'
      );
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError(
        `File is too large (${(file.size / (1024 * 1024)).toFixed(2)} MB). Maximum allowed size is 2 MB.`
      );
      return;
    }

    const mime =
      file.type ||
      (lowerName.endsWith('.svg')
        ? 'image/svg+xml'
        : lowerName.endsWith('.webp')
        ? 'image/webp'
        : 'image/png');

    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = String(reader.result || '');
      if (!dataUrl.startsWith('data:image/')) {
        setLogoError('Could not read image file.');
        return;
      }
      const diag = await inspectLogoDataUrl(dataUrl, mime);
      setLogoDiag(diag);
      onUpdateSettings({
        companyLogoDataUrl: dataUrl,
        companyLogoMimeType: mime,
      });
      setStatusMessage('Company logo saved for offline preview, print, and PDF export.');
    };
    reader.onerror = () => {
      setLogoError('Failed to read selected logo file.');
    };
    reader.readAsDataURL(file);
  };

  const handleUseDefaultRinseLogo = () => {
    setLogoError('');
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = async () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth || 512;
      canvas.height = img.naturalHeight || 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setLogoError('Could not process default Rinse logo.');
        return;
      }
      ctx.drawImage(img, 0, 0);
      const dataUrl = canvas.toDataURL('image/png');
      const diag = await inspectLogoDataUrl(dataUrl, 'image/png');
      setLogoDiag(diag);
      onUpdateSettings({
        companyLogoDataUrl: dataUrl,
        companyLogoMimeType: 'image/png',
      });
      setStatusMessage('Rinse brand logo applied for offline A4 invoices, print, and PDF export.');
    };
    img.onerror = () => {
      setLogoError('Could not load default Rinse logo asset.');
    };
    img.src = rinseLogo;
  };

  const handleDownloadJsonBackup = async () => {
    setStatusMessage('Preparing full backup (including audit history)...');
    try {
      const backupPayload = onExportFullBackup ? await onExportFullBackup() : state;
      const blob = new Blob([JSON.stringify(backupPayload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rinse-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setStatusMessage(
        `Backup exported with ${backupPayload.blackBox.length} total audit event(s).`
      );
    } catch {
      setStatusMessage('Failed to export full backup JSON.');
    }
  };

  const handleUploadRestore = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as ErpState;
      if (!parsed.settings || !Array.isArray(parsed.accounts)) {
        setStatusMessage('Invalid backup file format.');
        return;
      }
      await onRestoreState(parsed);
      setStatusMessage('Backup verified and restored successfully.');
    } catch {
      setStatusMessage('Failed to parse backup JSON.');
    }
  };

  const canBackup = isOwner || state.rolePermissions[currentUserRole]?.actions.canManageBackups;
  const managedPerms = state.rolePermissions[managedRole];
  const logoSize = state.settings.companyLogoSize || 'Medium';
  const showBrandName = state.settings.showBrandNameWithLogo ?? true;
  const activeTheme: AppearanceTheme = state.settings.appearanceTheme || 'colorful';

  const sampleInvoice: Invoice = state.invoices[0] || {
    id: 'INV-SAMPLE-0001',
    orderId: 'ORD-SAMPLE-0001',
    customerId: 'CUS-0001',
    customerName: 'Hotel Royal Sample Account',
    customerPhone: '+880 1711-000111',
    customerAddress: 'Road 11, Banani, Dhaka',
    isCorporate: false,
    issuedAt: new Date().toISOString(),
    dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
    lines: [
      {
        productName: 'Executive Dress Shirt',
        serviceName: 'Wash + Steam Press',
        quantity: 6,
        unitPrice: 120,
        discount: 0,
        total: 720,
      },
      {
        productName: 'King Bedsheet (Cotton)',
        serviceName: 'Sanitized Wash',
        quantity: 4,
        unitPrice: 240,
        discount: 0,
        total: 960,
      },
    ],
    subtotal: 1680,
    discountTotal: 40,
    extraCharges: 0,
    grandTotal: 1640,
    paidAmount: 1000,
    dueAmount: 640,
    paymentTerms: 'Due on delivery',
    termsAndConditions: state.settings.invoiceTerms,
    reprintCount: 0,
  };

  return (
    <div className="space-y-3.5 sm:space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Settings, Branding, Appearance &amp; Access Control
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Company logo &amp; branding, UI appearance themes, Smart ID formats, staff accounts, and backups
          </p>
        </div>
      </div>

      {statusMessage && (
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-400/30 text-xs font-medium text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {statusMessage}
            </div>
          )}

          {/* Company Branding Section (inside Company Details) */}
      <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-slate-200/70 dark:border-white/12">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
              Company Branding (Invoice Logo)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Upload your vector SVG or transparent PNG/WebP logo for offline A4 invoices, printing, and PDF exports
            </p>
          </div>
          <button
            type="button"
            onClick={() => setSamplePreviewOpen(true)}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] text-xs font-semibold rounded-xl btn-primary active:scale-[0.97]"
          >
            <Eye className="w-3.5 h-3.5" />
            Preview A4 Invoice
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5 items-start">
          {/* Left 7 Cols: Upload Dropzone, Checkerboard/White Previews, Controls */}
          <div className="lg:col-span-7 space-y-4">
            <input
              ref={logoInputRef}
              type="file"
              accept=".svg,.png,.webp,image/svg+xml,image/png,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleLogoFile(file);
                e.target.value = '';
              }}
              className="hidden"
            />

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                const file = e.dataTransfer.files?.[0];
                if (file) handleLogoFile(file);
              }}
              onClick={() => logoInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-5 text-center cursor-pointer transition-colors ${
                dragOver
                  ? 'border-[#0071E3] dark:border-[#38BDF8] bg-sky-500/15'
                  : 'border-slate-300/60 dark:border-white/25 liquid-glass-subtle hover:border-[#0071E3] dark:hover:border-[#38BDF8]'
              }`}
            >
              <Upload className="w-6 h-6 text-[#0071E3] dark:text-[#38BDF8] mx-auto mb-2" />
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Drag and drop your logo here, or click to browse
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                Accepted: SVG (preferred), transparent PNG, transparent WebP · Max size 2 MB
              </p>
            </div>

            {logoError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-400/30 text-xs font-medium text-red-700 dark:text-red-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{logoError}</span>
              </div>
            )}

            {logoDiag && !logoDiag.isSvg && !logoDiag.hasTransparency && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/30 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  This logo has a solid background and may look like a box on the invoice. A transparent logo is recommended.
                </span>
              </div>
            )}

            {logoDiag && !logoDiag.isSvg && logoDiag.lowResolution && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-300 dark:border-amber-400/30 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Low-resolution logo detected ({logoDiag.width}×{logoDiag.height}px). Images narrower than 300 px may look blurry when printed.
                </span>
              </div>
            )}

            {/* Live Previews: White + Light-Grey Checkerboard (kept white for print paper fidelity) */}
            {state.settings.companyLogoDataUrl ? (
              <div className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                    <span className="block text-[11px] font-medium text-slate-500">
                      On White Invoice Paper
                    </span>
                    <div className="h-24 flex items-center justify-center rounded-lg border border-slate-100 bg-white p-2">
                      <img
                        src={state.settings.companyLogoDataUrl}
                        alt="Logo on white background"
                        style={{ maxHeight: `${getLogoMaxHeightPx(logoSize)}px` }}
                        className="object-contain max-w-full"
                      />
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                    <span className="block text-[11px] font-medium text-slate-500">
                      Transparency Check (Checkerboard)
                    </span>
                    <div className="h-24 flex items-center justify-center rounded-lg border border-slate-200 checkerboard-bg p-2">
                      <img
                        src={state.settings.companyLogoDataUrl}
                        alt="Logo transparency check"
                        style={{ maxHeight: `${getLogoMaxHeightPx(logoSize)}px` }}
                        className="object-contain max-w-full"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => logoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-xl btn-secondary"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Replace logo
                  </button>
                  <button
                    type="button"
                    onClick={handleUseDefaultRinseLogo}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-xl btn-secondary"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    Use Rinse App Logo
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestDelete({
                        itemType: 'Company Logo',
                        itemNameOrId: state.settings.companyName,
                        bodyText:
                          'The uploaded company logo will be removed from future A4 invoices and previews. Old invoices with saved snapshots are unchanged.',
                        confirmLabel: 'Remove Logo',
                        onConfirmDelete: onRemoveLogo,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-medium rounded-xl border border-red-300/40 dark:border-red-400/30 bg-red-500/10 text-red-600 dark:text-red-400 hover:bg-red-500/20"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove logo
                  </button>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl liquid-glass-subtle text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center justify-between gap-3">
                <span>
                  No invoice logo selected yet. Invoices display your business name cleanly, or apply the built-in Rinse logo.
                </span>
                <button
                  type="button"
                  onClick={handleUseDefaultRinseLogo}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold rounded-xl btn-secondary shrink-0"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#38BDF8]" />
                  Use Rinse App Logo
                </button>
              </div>
            )}

            {/* Logo Size & Brand Name Toggle */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200/70 dark:border-white/12">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-200 mb-1.5">
                  Logo Size on Invoice
                </label>
                <div className="inline-flex items-center gap-1 p-1 liquid-glass-subtle rounded-xl">
                  {(['Small', 'Medium', 'Large'] as LogoSizePreset[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onUpdateSettings({ companyLogoSize: sz })}
                      className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-lg transition-colors ${
                        logoSize === sz
                          ? 'liquid-glass text-[#0071E3] dark:text-[#38BDF8] font-semibold'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-end pb-1">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showBrandName}
                    onChange={(e) => onUpdateSettings({ showBrandNameWithLogo: e.target.checked })}
                    className="rounded border-slate-300 dark:border-white/25 text-[#0071E3]"
                  />
                  Show brand name next to logo
                </label>
              </div>
            </div>
          </div>

          {/* Right 5 Cols: Always-Visible Logo Preparation Instructions */}
          <div className="lg:col-span-5 rounded-2xl bg-blue-50/70 dark:bg-sky-500/10 border border-blue-200 dark:border-sky-400/25 p-5 space-y-3 text-xs text-slate-700 dark:text-slate-300">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">How to prepare your logo</h3>
            <ul className="space-y-2 leading-relaxed list-disc pl-4">
              <li>
                <strong>Best choice:</strong> an SVG file. It stays sharp at any size.
              </li>
              <li>
                <strong>Second best:</strong> a PNG with a transparent background, at least 600 px wide.
              </li>
              <li>Avoid JPG files or logos with a white box around them.</li>
              <li>Keep the logo wider than it is tall. Very tall logos will be scaled down.</li>
              <li>
                The logo appears in the top-left corner of every invoice, before your business name.
              </li>
              <li>
                After uploading, press <strong>&apos;Preview A4 Invoice&apos;</strong> to check how it looks.
              </li>
            </ul>
          </div>
        </div>
      </div>

      {/* Appearance & Color Theme Selector */}
      <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200/70 dark:border-white/12">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
              <Palette className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
              Appearance Theme
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Applies instantly across sidebar, dashboard KPIs, order badges, and tables (invoices remain clean white for print)
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {THEME_OPTIONS.map((t) => {
            const selected = activeTheme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  onUpdateSettings({ appearanceTheme: t.id });
                  setStatusMessage(`Appearance theme switched to "${t.label}".`);
                }}
                className={`text-left p-4 rounded-2xl border transition-[background-color,border-color,color,box-shadow] ${
                  selected
                    ? 'liquid-glass-elevated border-[#0071E3] dark:border-[#38BDF8] ring-2 ring-[#0071E3]/25 dark:ring-[#38BDF8]/25'
                    : 'liquid-glass-subtle hover:bg-white/35 dark:hover:bg-white/[0.07]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t.label}</span>
                  <div className="flex items-center gap-1">
                    {t.swatches.map((hex) => (
                      <span
                        key={hex}
                        className="w-3 h-3 rounded-sm inline-block border border-black/10 dark:border-white/20"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">{t.description}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Owner-Only: Role Permissions & Staff Accounts Management */}
      {isOwner && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5 items-start">
          {/* Role Permissions Matrix */}
          <div className="lg:col-span-7 liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200/70 dark:border-white/12">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
                  Role Permissions Manager (What Each Role Can See &amp; Do)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Owner retains full access. Black Box is permanently hidden from all other roles.
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 liquid-glass-subtle rounded-xl">
                {(['Manager', 'Counter Staff', 'Floor Operator'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setManagedRole(r)}
                    className={`px-3 py-1.5 min-h-[34px] text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                      managedRole === r
                        ? 'liquid-glass text-slate-900 dark:text-slate-100 font-semibold'
                        : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5">
              {/* Visible Sections */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Pages {managedRole} Can See
                </h3>
                <div className="space-y-1.5">
                  {SECTION_OPTIONS.map((sec) => {
                    const checked = managedPerms.visibleSections.includes(sec.id);
                    return (
                      <label
                        key={sec.id}
                        className="flex items-center justify-between p-2.5 rounded-xl liquid-glass-subtle cursor-pointer hover:bg-white/35 dark:hover:bg-white/[0.07] text-xs"
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200">{sec.label}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleRoleSection(managedRole, sec.id)}
                          className="rounded border-slate-300 dark:border-white/25 text-[#0071E3]"
                        />
                      </label>
                    );
                  })}
                  <div className="flex items-center justify-between p-2.5 rounded-xl liquid-glass-subtle text-xs text-slate-500 dark:text-slate-400">
                    <span className="inline-flex items-center gap-1.5 font-medium">
                      <Lock className="w-3.5 h-3.5" />
                      Black Box Audit Trail
                    </span>
                    <span className="text-[11px] font-semibold">Owner Exclusive</span>
                  </div>
                </div>
              </div>

              {/* Allowed Capabilities */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  Actions {managedRole} Can Do
                </h3>
                <div className="space-y-1.5">
                  {ACTION_OPTIONS.map((act) => {
                    const checked = managedPerms.actions[act.key];
                    return (
                      <label
                        key={act.key}
                        className="flex items-center justify-between p-2.5 rounded-xl liquid-glass-subtle cursor-pointer hover:bg-white/35 dark:hover:bg-white/[0.07] text-xs"
                      >
                        <span className="font-medium text-slate-800 dark:text-slate-200 pr-2">{act.label}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleRoleAction(managedRole, act.key)}
                          className="rounded border-slate-300 dark:border-white/25 text-[#0071E3]"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Login Accounts Manager */}
          <div className="lg:col-span-5 space-y-3.5 sm:space-y-4">
            <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Staff Login Credentials (ID, Password &amp; Role)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Each User ID signs into its assigned role only
                </p>
              </div>

              <div className="divide-y divide-slate-200/60 dark:divide-white/10">
                {state.users.map((u) => (
                  <div key={u.id} className="py-3 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-slate-900 dark:text-slate-100">
                          {u.displayName}{' '}
                          <span className="font-mono text-slate-500 dark:text-slate-400">({u.id})</span>
                        </p>
                        <p className="text-[11px] text-[#0071E3] dark:text-[#38BDF8] font-medium">{u.role}</p>
                      </div>
                      {u.id !== 'Ankonbabu' && u.id !== 'owner' && (
                        <button
                          type="button"
                          onClick={() => onUpdateUser(u.id, { active: !u.active })}
                          className={`px-2.5 py-1 rounded-lg font-medium ${
                            u.active
                              ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/30'
                              : 'liquid-glass-subtle text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {u.active ? 'Active' : 'Disabled'}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={passwordDrafts[u.id] ?? ''}
                        onChange={(e) =>
                          setPasswordDrafts((prev) => ({ ...prev, [u.id]: e.target.value }))
                        }
                        placeholder={`Current pass: ${u.password}`}
                        className="flex-1 px-2.5 py-1.5 min-h-[36px] text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const nextPass = (passwordDrafts[u.id] || '').trim();
                          if (!nextPass) return;
                          onUpdateUser(u.id, { password: nextPass });
                          setPasswordDrafts((prev) => ({ ...prev, [u.id]: '' }));
                          setStatusMessage(`Updated password for User ID "${u.id}".`);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg btn-secondary"
                      >
                        <KeyRound className="w-3 h-3" />
                        Update Pass
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const cleanId = newUserId.trim().toLowerCase();
                  if (!cleanId || !newUserPass.trim()) return;
                  if (cleanId === 'dev' || String(newUserRole).toLowerCase() === 'developer') {
                    setStatusMessage('Reserved User ID or role cannot be assigned.');
                    return;
                  }
                  if (state.users.some((u) => u.id.toLowerCase() === cleanId)) {
                    setStatusMessage(`User ID "${cleanId}" already exists.`);
                    return;
                  }
                  onCreateUser({
                    id: cleanId,
                    displayName: newUserName.trim() || cleanId,
                    password: newUserPass.trim(),
                    role: newUserRole,
                  });
                  setNewUserId('');
                  setNewUserName('');
                  setNewUserPass('');
                  setStatusMessage(`Created login "${cleanId}" for role ${newUserRole}.`);
                }}
                className="pt-4 border-t border-slate-200/70 dark:border-white/12 space-y-2.5"
              >
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">Create New Login Account</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    required
                    value={newUserId}
                    onChange={(e) => setNewUserId(e.target.value)}
                    placeholder="Login ID (e.g. rahim)"
                    className="px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                  />
                  <input
                    required
                    value={newUserPass}
                    onChange={(e) => setNewUserPass(e.target.value)}
                    placeholder="Password"
                    className="px-3 py-2 min-h-[38px] text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={newUserName}
                    onChange={(e) => setNewUserName(e.target.value)}
                    placeholder="Display Name"
                    className="px-3 py-2 min-h-[38px] text-xs rounded-xl border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                  />
                  <LiquidGlassSelect
                    value={newUserRole}
                    onChange={(e) => setNewUserRole(e.target.value as UserRole)}
                    className="px-3 py-2 min-h-[38px] text-xs rounded-xl text-slate-900 dark:text-slate-100"
                  >
                    <option value="Manager">Manager</option>
                    <option value="Counter Staff">Counter Staff</option>
                    <option value="Floor Operator">Floor Operator</option>
                    <option value="Owner">Owner</option>
                  </LiquidGlassSelect>
                </div>
                <button
                  type="submit"
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[42px] active:scale-[0.97] text-xs font-semibold rounded-xl btn-primary"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add User Account
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Company Details, ID Formats, Delivery Rules & Backups */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5 sm:gap-5 items-start">
        <div className="lg:col-span-7 space-y-3.5 sm:space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onUpdateSettings({
                companyName,
                companyAddress,
                companyPhone,
                currencyCode,
                currencySymbol,
                invoiceTerms,
              });
              setStatusMessage('Company profile and invoice preferences saved.');
            }}
            className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5"
          >
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Company &amp; Currency Profile</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Business Name</label>
                <input
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Phone Number</label>
                <input
                  value={companyPhone}
                  onChange={(e) => setCompanyPhone(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Business Address</label>
                <input
                  value={companyAddress}
                  onChange={(e) => setCompanyAddress(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Currency Preset</label>
                <LiquidGlassSelect
                  value={currencyCode}
                  onChange={(e) => {
                    const code = e.target.value;
                    setCurrencyCode(code);
                    if (code === 'BDT') setCurrencySymbol('Tk');
                    else if (code === 'USD') setCurrencySymbol('$');
                    else if (code === 'EUR') setCurrencySymbol('€');
                    else if (code === 'GBP') setCurrencySymbol('£');
                  }}
                  className="w-full min-h-[38px] px-3 py-2 text-xs rounded-xl text-slate-900 dark:text-slate-100"
                >
                  <option value="BDT">Bangladeshi Taka (BDT / Tk)</option>
                  <option value="USD">US Dollar (USD / $)</option>
                  <option value="EUR">Euro (EUR / €)</option>
                  <option value="GBP">British Pound (GBP / £)</option>
                </LiquidGlassSelect>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">Symbol</label>
                <input
                  value={currencySymbol}
                  onChange={(e) => setCurrencySymbol(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-2 text-xs font-mono rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  Default Invoice Terms &amp; Conditions
                </label>
                <textarea
                  rows={2}
                  value={invoiceTerms}
                  onChange={(e) => setInvoiceTerms(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-xl border text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button type="submit" className="min-h-[44px] sm:min-h-[38px] px-4 py-2 text-xs font-semibold rounded-xl btn-primary">
                Save Company Settings
              </button>
            </div>
          </form>

          {/* Smart ID Formats Configuration */}
          <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                <Hash className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
                ID Formats (Smart ID System)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Configure prefix, separator, optional year/month token, zero-padding, and starting numbers. New numbers automatically include this browser&apos;s device code{' '}
                <span className="font-mono font-semibold text-slate-700 dark:text-slate-200">
                  {getOrCreateDeviceCode()}
                </span>{' '}
                so devices never collide. Existing record IDs are unchanged.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse erp-table">
                <thead>
                  <tr className="border-b border-slate-200/70 dark:border-white/12">
                    <th className="py-2 pr-2 whitespace-nowrap">ID Type</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">Prefix</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">Sep</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">Date Token</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">Digits</th>
                    <th className="py-2 px-1.5 whitespace-nowrap">Next #</th>
                    <th className="py-2 pl-2 text-right whitespace-nowrap">Live Preview</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/60 dark:divide-white/10">
                  {(
                    [
                      'customer',
                      'retailOrder',
                      'corporateOrder',
                      'retailInvoice',
                      'corporateInvoice',
                    ] as IdFormatKey[]
                  ).map((k) => {
                    const rule = state.idFormats?.[k] || DEFAULT_ID_FORMATS[k];
                    const preview = formatSmartId(rule, rule.nextNumber);
                    return (
                      <tr key={k}>
                        <td className="py-2.5 pr-2 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                          {rule.label}
                        </td>
                        <td className="py-2.5 px-1.5">
                          <input
                            type="text"
                            maxLength={14}
                            value={rule.prefix}
                            onChange={(e) =>
                              onUpdateIdFormat(k, {
                                prefix: e.target.value.replace(/[^A-Za-z0-9\-_]/g, '').toUpperCase(),
                              })
                            }
                            className="w-20 min-h-[34px] px-2 py-1 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="py-2.5 px-1.5">
                          <LiquidGlassSelect
                            value={rule.separator}
                            onChange={(e) =>
                              onUpdateIdFormat(k, { separator: e.target.value as IdSeparator })
                            }
                            className="min-h-[34px] px-2 py-1 text-xs font-mono rounded-lg text-slate-900 dark:text-slate-100"
                          >
                            <option value="-">-</option>
                            <option value="/">/</option>
                            <option value="">None</option>
                          </LiquidGlassSelect>
                        </td>
                        <td className="py-2.5 px-1.5">
                          <LiquidGlassSelect
                            value={rule.dateToken}
                            onChange={(e) =>
                              onUpdateIdFormat(k, { dateToken: e.target.value as IdDateToken })
                            }
                            className="min-h-[34px] px-2 py-1 text-xs font-mono rounded-lg text-slate-900 dark:text-slate-100"
                          >
                            <option value="NONE">None</option>
                            <option value="YYYY">YYYY</option>
                            <option value="YYYY-MM">YYYY-MM</option>
                            <option value="YYMM">YYMM</option>
                          </LiquidGlassSelect>
                        </td>
                        <td className="py-2.5 px-1.5">
                          <input
                            type="number"
                            min={1}
                            max={8}
                            value={rule.padding}
                            onChange={(e) =>
                              onUpdateIdFormat(k, {
                                padding: Math.max(1, Math.min(8, Number(e.target.value) || 4)),
                              })
                            }
                            className="w-14 min-h-[34px] px-2 py-1 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="py-2.5 px-1.5">
                          <input
                            type="number"
                            min={1}
                            value={rule.nextNumber}
                            onChange={(e) =>
                              onUpdateIdFormat(k, {
                                nextNumber: Math.max(1, Number(e.target.value) || 1),
                              })
                            }
                            className="w-16 min-h-[34px] px-2 py-1 text-xs font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                          />
                        </td>
                        <td className="py-2.5 pl-2 text-right font-mono font-semibold text-[#0071E3] dark:text-[#38BDF8] whitespace-nowrap">
                          {preview}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Delivery Options Config */}
          <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3">
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Configurable Delivery Options (Retail)
            </h2>
            <div className="divide-y divide-slate-200/60 dark:divide-white/10 text-xs">
              {state.deliveryOptions.map((opt) => (
                <div key={opt.id} className="py-3 grid grid-cols-12 gap-2 items-center">
                  <span className="col-span-4 font-semibold text-slate-900 dark:text-slate-100">{opt.name}</span>
                  <div className="col-span-4 flex items-center gap-1.5">
                    <span className="text-slate-500 dark:text-slate-400">Target (h):</span>
                    <input
                      type="number"
                      min={1}
                      value={opt.targetHours}
                      onChange={(e) =>
                        onUpdateDeliveryOption(opt.id, { targetHours: Number(e.target.value) })
                      }
                      className="w-16 min-h-[34px] px-2 py-1 font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                    />
                  </div>
                  <div className="col-span-4 flex items-center justify-end gap-1.5">
                    <span className="text-slate-500 dark:text-slate-400">Multiplier:</span>
                    <input
                      type="number"
                      min={0.5}
                      step={0.1}
                      value={opt.multiplier}
                      onChange={(e) =>
                        onUpdateDeliveryOption(opt.id, { multiplier: Number(e.target.value) })
                      }
                      className="w-16 min-h-[34px] px-2 py-1 font-mono rounded-lg border text-slate-900 dark:text-slate-100"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right 5 Cols: Multi-User Cloud Sync, Backups & Shortcuts */}
        <div className="lg:col-span-5 space-y-3.5 sm:space-y-4">
          {(isOwner || canBackup) && (
            <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100 inline-flex items-center gap-2">
                    <Cloud className="w-4 h-4 text-[#0071E3] dark:text-[#38BDF8]" />
                    Firebase Cloud Sync &amp; Team Access
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Real-time Firebase Firestore sync shares one live database across all authorized staff devices with offline outbox protection.
                  </p>
                </div>
                <span className="text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-300 liquid-glass-subtle px-2 py-1 rounded-lg shrink-0">
                  Rev #{state.syncRevision ?? 1}
                </span>
              </div>

              {/* Firebase Firestore Live Multi-User Sync & Offline Outbox */}
              <div className="p-3.5 rounded-xl liquid-glass-subtle space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Cloud className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#38BDF8]" />
                    Firebase Firestore Live Sync &amp; Local Outbox
                  </span>
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                      cloudSyncUiState === 'synced'
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-400/30'
                        : cloudSyncUiState === 'saving'
                          ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-400/40'
                          : cloudSyncUiState === 'syncing' || cloudSyncUiState === 'pending'
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-400/30'
                            : cloudSyncUiState === 'failed'
                              ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-400/35'
                              : cloudSyncUiState === 'paused' || cloudSyncUiState === 'unauthorized'
                                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-400/30'
                                : 'liquid-glass-subtle text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {cloudSyncUiState === 'synced'
                      ? 'Synced'
                      : cloudSyncUiState === 'saving'
                        ? 'Saving...'
                        : cloudSyncUiState === 'syncing'
                          ? 'Syncing...'
                          : cloudSyncUiState === 'pending'
                            ? `Pending (${pendingSyncQueue.length})`
                            : cloudSyncUiState === 'failed'
                              ? 'Sync Failed'
                              : cloudSyncUiState === 'paused'
                                ? 'Sync Paused - Retry Soon'
                                : cloudSyncUiState === 'unauthorized'
                                  ? 'Needs Invite'
                                  : 'Local Only'}
                  </span>
                </div>

                {/* Lightweight Sync Diagnostics */}
                <div className="p-2.5 rounded-lg bg-slate-900/[0.04] dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/10 grid grid-cols-1 sm:grid-cols-3 gap-2 text-[10.5px]">
                  <div className="min-w-0">
                    <p className="text-slate-500 dark:text-slate-400 font-medium">Last Firestore Write</p>
                    <p className="font-mono text-slate-800 dark:text-slate-200 truncate">
                      {syncDiagnostics?.lastSuccessfulWriteAt
                        ? new Date(syncDiagnostics.lastSuccessfulWriteAt).toLocaleString()
                        : 'Not yet confirmed'}
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-slate-500 dark:text-slate-400 font-medium">Pending Unsynced</p>
                    <p
                      className={`font-mono font-semibold ${
                        pendingSyncQueue.length > 0
                          ? 'text-amber-700 dark:text-amber-300'
                          : 'text-emerald-700 dark:text-emerald-300'
                      }`}
                    >
                      {pendingSyncQueue.length} item(s)
                    </p>
                  </div>
                  <div className="min-w-0">
                    <p className="text-slate-500 dark:text-slate-400 font-medium">Last Sync Error</p>
                    <p
                      className={`font-mono truncate ${
                        syncDiagnostics?.lastErrorMessage
                          ? 'text-rose-700 dark:text-rose-300'
                          : 'text-slate-600 dark:text-slate-300'
                      }`}
                      title={
                        syncDiagnostics?.lastErrorMessage
                          ? `${syncDiagnostics.lastErrorCode ? `[${syncDiagnostics.lastErrorCode}] ` : ''}${syncDiagnostics.lastErrorMessage}`
                          : 'None'
                      }
                    >
                      {syncDiagnostics?.lastErrorMessage
                        ? `${syncDiagnostics.lastErrorCode ? `[${syncDiagnostics.lastErrorCode}] ` : ''}${syncDiagnostics.lastErrorMessage}`
                        : 'None'}
                    </p>
                  </div>
                </div>

                {firebaseUser ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                      <span className="truncate font-mono">{firebaseUser.email}</span>
                      {onGoogleSignOut && (
                        <button
                          type="button"
                          onClick={() => void onGoogleSignOut()}
                          className="text-red-600 dark:text-red-400 hover:underline shrink-0 font-medium"
                        >
                          Sign Out
                        </button>
                      )}
                    </div>
                    {firestoreStatusMessage && (
                      <p
                        className={`text-[11px] break-words ${
                          cloudSyncUiState === 'failed'
                            ? 'text-rose-700 dark:text-rose-300 font-medium'
                            : 'text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {firestoreStatusMessage}
                      </p>
                    )}
                    {cloudSyncUiState === 'paused' && syncNextRetryAt && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-400 font-mono">
                        Next automatic retry at {new Date(syncNextRetryAt).toLocaleTimeString()}
                      </p>
                    )}
                    {onForceFirestoreSync && firestoreStatus !== 'unauthorized' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={fsBusy || isSyncWriting}
                          onClick={async () => {
                            setFsBusy(true);
                            try {
                              await onForceFirestoreSync();
                            } finally {
                              setFsBusy(false);
                            }
                          }}
                          className={`inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-[11px] font-semibold rounded-lg disabled:opacity-50 ${
                            cloudSyncUiState === 'failed' ? 'btn-primary' : 'btn-secondary'
                          }`}
                        >
                          <RefreshCw className={`w-3 h-3 ${fsBusy || isSyncWriting ? 'animate-spin' : ''}`} />
                          {cloudSyncUiState === 'failed' ? 'Retry Sync' : 'Sync Now'}
                          {pendingSyncQueue.length > 0 ? ` (${pendingSyncQueue.length})` : ''}
                        </button>
                      </div>
                    )}

                    {pendingSyncQueue.length > 0 && (
                      <div className="p-2.5 rounded-lg liquid-glass-subtle space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-700 dark:text-slate-200">
                            Pending Browser Outbox ({pendingSyncQueue.length})
                          </span>
                          <span className="text-slate-500 dark:text-slate-400">Saved safely in browser</span>
                        </div>
                        <div className="max-h-32 overflow-y-auto divide-y divide-slate-200/70 dark:divide-white/10">
                          {pendingSyncQueue.slice(-6).reverse().map((op) => (
                            <div
                              key={op.id}
                              className="py-1 flex items-center justify-between gap-2 text-[10px]"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {op.actionLabel} ·{' '}
                                  <span className="font-mono text-slate-500 dark:text-slate-400">
                                    {op.targetDocIds.join(', ')}
                                  </span>
                                </p>
                                {op.lastError && (
                                  <p className="text-amber-700 dark:text-amber-400 truncate">{op.lastError}</p>
                                )}
                              </div>
                              <div className="text-right font-mono text-slate-500 dark:text-slate-400 shrink-0">
                                <span>{new Date(op.timestamp).toLocaleTimeString()}</span>
                                {op.retryCount > 0 && (
                                  <span className="ml-1.5 text-amber-700 dark:text-amber-400">r{op.retryCount}</span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {isOwner && workspaceContext?.isAdmin && (
                      <div className="pt-2 border-t border-slate-200/70 dark:border-white/12 space-y-2">
                        <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                          Cloud Team Access (Authorized Google Emails)
                        </p>
                        <div className="flex gap-1.5">
                          <input
                            type="email"
                            value={inviteEmailInput}
                            onChange={(e) => setInviteEmailInput(e.target.value)}
                            placeholder="staff@gmail.com"
                            className="flex-1 min-w-0 min-h-[36px] px-2.5 py-1.5 text-xs rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                          />
                          <input
                            type="text"
                            value={inviteRoleInput}
                            onChange={(e) => setInviteRoleInput(e.target.value)}
                            placeholder="Role"
                            className="w-20 min-h-[36px] px-2 py-1.5 text-xs rounded-lg border text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400"
                          />
                          <button
                            type="button"
                            disabled={fsBusy || !inviteEmailInput.trim()}
                            onClick={async () => {
                              if (!firebaseUser) return;
                              setFsBusy(true);
                              try {
                                setInviteError('');
                                await inviteTeamEmail({
                                  email: inviteEmailInput,
                                  roleNote: inviteRoleInput,
                                  invitedByUser: firebaseUser,
                                });
                                setInviteEmailInput('');
                                await loadTeamInvites();
                                setStatusMessage('Staff Google email authorized for live Firestore sync.');
                              } catch (err) {
                                const code = extractFirestoreErrorCode(err);
                                const msg = formatFirestoreErrorMessage(err);
                                console.error('[Rinse Settings] Failed to authorize invite:', code, msg, err);
                                setInviteError(`Failed to authorize invite${code ? ` (${code})` : ''}: ${msg}`);
                              } finally {
                                setFsBusy(false);
                              }
                            }}
                            className="min-h-[36px] px-2.5 py-1.5 text-[11px] font-semibold rounded-lg btn-primary shrink-0 disabled:opacity-50"
                          >
                            Authorize
                          </button>
                        </div>
                        {inviteError && (
                          <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium break-words">
                            {inviteError}
                          </p>
                        )}
                        {teamInvites.length > 0 && (
                          <div className="space-y-1">
                            {teamInvites.map((inv) => (
                              <div
                                key={inv.email}
                                className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded-lg liquid-glass-subtle"
                              >
                                <span className="truncate font-mono text-slate-700 dark:text-slate-200">
                                  {inv.email} ({inv.roleNote})
                                </span>
                                <button
                                  type="button"
                                  disabled={fsBusy}
                                  onClick={async () => {
                                    setFsBusy(true);
                                    try {
                                      setInviteError('');
                                      await revokeTeamInvite(inv.email);
                                      await loadTeamInvites();
                                      setStatusMessage(`Revoked cloud sync access for ${inv.email}.`);
                                    } catch (err) {
                                      const code = extractFirestoreErrorCode(err);
                                      const msg = formatFirestoreErrorMessage(err);
                                      console.error('[Rinse Settings] Failed to revoke invite:', code, msg, err);
                                      setInviteError(`Failed to revoke invite${code ? ` (${code})` : ''}: ${msg}`);
                                    } finally {
                                      setFsBusy(false);
                                    }
                                  }}
                                  className="text-red-600 dark:text-red-400 hover:underline shrink-0 disabled:opacity-50"
                                >
                                  Revoke
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                ) : (
                  onGoogleSignIn && (
                    <button
                      type="button"
                      onClick={() => void onGoogleSignIn()}
                      className="w-full min-h-[42px] py-2 px-3 text-xs font-semibold rounded-xl btn-primary inline-flex items-center justify-center gap-1.5"
                    >
                      <Cloud className="w-3.5 h-3.5" />
                      Connect Google Cloud Sync
                    </button>
                  )
                )}
              </div>

              {/* Team Web Access URL */}
              <div className="p-3 rounded-xl liquid-glass-subtle space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#0071E3] dark:text-[#38BDF8]" />
                    Team Multi-User URL
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(window.location.href.split('#')[0]);
                      setStatusMessage('Copied shared multi-user web app link.');
                    }}
                    className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 text-[11px] font-semibold rounded-lg btn-secondary"
                  >
                    <Copy className="w-3 h-3" />
                    Copy Link
                  </button>
                </div>
                <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                  {typeof window !== 'undefined' ? window.location.href.split('#')[0] : ''}
                </p>
              </div>
            </div>
          )}

          {canBackup && (
            <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Automatic &amp; Manual Backups
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Last backup:{' '}
                    {state.settings.lastBackupAt
                      ? new Date(state.settings.lastBackupAt).toLocaleString()
                      : 'Never'}
                  </p>
                </div>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={state.settings.autoBackupEnabled}
                    onChange={(e) => onUpdateSettings({ autoBackupEnabled: e.target.checked })}
                  />
                  Auto
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  onClick={async () => {
                    await onTriggerBackup();
                    setStatusMessage('Daily backup saved locally & backup timestamp queued for cloud sync.');
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl btn-primary"
                >
                  <HardDriveUpload className="w-3.5 h-3.5" />
                  Backup Now
                </button>
                <button
                  onClick={() => void handleDownloadJsonBackup()}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-xl btn-secondary"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export JSON
                </button>
                <label className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-2 text-xs font-medium rounded-xl btn-secondary cursor-pointer">
                  <Undo2 className="w-3.5 h-3.5" />
                  Restore JSON
                  <input type="file" accept=".json" onChange={handleUploadRestore} className="hidden" />
                </label>
              </div>

              {dailyBackups.length > 0 && (
                <div className="pt-2 border-t border-slate-200/70 dark:border-slate-700/60 space-y-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                    Saved Daily Snapshots (keeps latest 14 days on this device)
                  </p>
                  <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
                    {dailyBackups.map((b) => (
                      <div
                        key={b.dateKey}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/60 dark:border-slate-700/50 px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 dark:text-slate-100">
                            {b.dateKey}{' '}
                            <span className="font-normal text-slate-500 dark:text-slate-400">
                              ({b.source === 'auto' ? 'Auto' : 'Manual'} ·{' '}
                              {new Date(b.createdAt).toLocaleTimeString([], {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                              )
                            </span>
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 font-mono">
                            {b.recordCounts.orders} ord · {b.recordCounts.customers} cust ·{' '}
                            {b.recordCounts.invoices} inv · {Math.max(1, Math.round(b.byteSize / 1024))} KB
                          </div>
                        </div>
                        {onLoadDailyBackup && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                const snapshot = await onLoadDailyBackup(b.dateKey);
                                if (!snapshot) {
                                  setStatusMessage(`Could not load backup for ${b.dateKey}.`);
                                  return;
                                }
                                const blob = new Blob([JSON.stringify(snapshot, null, 2)], {
                                  type: 'application/json',
                                });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `rinse-daily-backup-${b.dateKey}.json`;
                                a.click();
                                URL.revokeObjectURL(url);
                                setStatusMessage(`Downloaded daily backup ${b.dateKey}.`);
                              }}
                              className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-lg btn-secondary"
                            >
                              <Download className="w-3 h-3" />
                              JSON
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                const snapshot = await onLoadDailyBackup(b.dateKey);
                                if (!snapshot) {
                                  setStatusMessage(`Could not load backup for ${b.dateKey}.`);
                                  return;
                                }
                                await onRestoreState(snapshot);
                                setStatusMessage(`Restored daily backup from ${b.dateKey}.`);
                              }}
                              className="inline-flex items-center gap-1 min-h-[30px] px-2.5 py-1 text-[11px] font-medium rounded-lg btn-secondary"
                            >
                              <Undo2 className="w-3 h-3" />
                              Restore
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {isOwner && (
            <DryRunPanel state={state} currentUserRole={currentUserRole} />
          )}

          <div className="liquid-glass rounded-2xl p-3.5 sm:p-5 text-xs space-y-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Keyboard Shortcuts</h2>
            <div className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>New Retail Order</span>
              <kbd className="font-mono liquid-glass-subtle text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded">
                Alt + N
              </kbd>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>Quick Command / Search</span>
              <kbd className="font-mono liquid-glass-subtle text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded">
                Ctrl + K
              </kbd>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-300">
              <span>Undo / Redo Catalogue Edit</span>
              <kbd className="font-mono liquid-glass-subtle text-slate-800 dark:text-slate-200 px-2 py-0.5 rounded">
                Ctrl+Z / Ctrl+Shift+Z
              </kbd>
            </div>
          </div>
        </div>
      </div>

      {/* Sample A4 Invoice Preview Modal */}
      {samplePreviewOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-start justify-center p-3 sm:p-6 bg-slate-900/45 dark:bg-black/60 md:backdrop-blur-xs overflow-y-auto"
          onClick={() => setSamplePreviewOpen(false)}
        >
          <div
            className="w-full max-w-4xl liquid-glass-elevated rounded-2xl overflow-hidden my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3 border-b border-slate-200/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Sample A4 Invoice Preview — Logo &amp; Branding Check
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportInvoiceToA4Pdf(sampleInvoice, state.settings, {
                      sourceElement: sampleInvoiceRef.current,
                    })
                  }
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg btn-secondary"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export PDF
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 text-xs font-semibold rounded-lg btn-primary"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print A4
                </button>
                <button
                  type="button"
                  onClick={() => setSamplePreviewOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-3 sm:p-6 max-h-[82vh] overflow-y-auto">
              <ScaledA4InvoicePreview
                ref={sampleInvoiceRef}
                invoice={sampleInvoice}
                settings={state.settings}
                isPreviewFrame
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
