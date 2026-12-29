import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CalendarClock,
  ChevronRight,
  Cloud,
  CloudOff,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Scale,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Tag,
  TrendingUp,
  Users,
  Wallet,
  WalletCards,
  Wrench,
  X,
} from 'lucide-react';
import {
  auth,
  extractFirestoreErrorCode,
  formatFirestoreErrorMessage,
  isSessionQuotaExhausted,
  markSessionQuotaExhausted,
  resetSessionQuotaExhausted,
  signInWithGoogle,
  signOutFirebase,
} from './firebase';
import {
  computeBusinessStateHash,
  computeSectionHashes,
  ensureWorkspaceAccess,
  evaluateCloudWriteSafety,
  extractSectionFieldCountsFromState,
  fetchRinseStateFromCache,
  fetchRinseStateFromServer,
  extractNewAuditEvents,
  fetchAllAuditHistoryForBackup,
  FIRESTORE_MIGRATED_KEY,
  migrateLocalStorageToFirestoreIfNeeded,
  recordWriteTimeoutFailure,
  resetWriteTimeoutFailures,
  saveStateToFirestoreBatch,
  serializeStateSectionHashes,
  subscribeRinseState,
  unsubscribeActiveRinseStateListener,
  uploadPendingAuditEvents,
  type EmptiedSectionWarning,
  type IncompleteSectionInfo,
  type RinseSectionName,
  type SectionFieldCounts,
  type WorkspaceContext,
} from './services/firestoreSync';
import {
  createDailyBackupNow,
  getDailyBackupByDate,
  listDailyBackups,
  runDailyAutoBackupIfDue,
  type DailyBackupMetadata,
} from './services/dailyBackup';
import {
  canClearStuckPendingState,
  computeBoundedRestoreBackoffMs,
  createSingleListenerGuard,
  evaluatePostWritePendingStatus,
  planReconnectActions,
  reconcileIncomingSnapshot,
  shouldScheduleMergeUpload,
} from './services/syncCoordinator';
import {
  clearStealthDevSession,
  fetchMaintenanceControlOnce,
  getDefaultMaintenanceState,
  isMaintenanceEffectivelyActive,
  loadStealthDevSession,
} from './services/devApi';
import {
  clearConfirmedQueue,
  clearQueuedStateFromIndexedDB,
  cleanupLegacyLocalStorageState,
  type CloudSyncUiState,
  computeNextRetryDelayMs,
  dedupePendingAuditEvents,
  getCurrentOutboxGeneration,
  hasPendingOutboxInIndexedDB,
  hasQueuedOutboxInMemory,
  type IdRenameEntry,
  isQuotaExhaustedError,
  isWriteTimeoutError,
  loadAllRecoverableOutboxRecords,
  loadPendingQueue,
  loadSyncDiagnostics,
  markQueueStatus,
  mergeRemoteWithOfflineLocal,
  nextOutboxGeneration,
  type PendingSyncOperation,
  recordSuccessfulSyncWrite,
  recordSyncError,
  removeConfirmedAuditEvents,
  saveLocalAndQueueSync,
  saveQueuedStateToIndexedDB,
  type SyncDiagnostics,
  tryFlushQueuedStateSync,
  warmOutboxDb,
  withWriteTimeout,
} from './services/offlineSyncQueue';
import {
  AppSidebar,
  InventoryTabKey,
  SIDEBAR_COLLAPSED_STORAGE_KEY,
  SIDEBAR_ITEMS,
} from './components/AppSidebar';
import { ConfirmDeleteModal, DeleteConfirmationRequest } from './components/ConfirmDeleteModal';
import { DeveloperMaintenanceModal } from './components/DeveloperMaintenanceModal';
import { DockTabKey, FloatingBottomDock } from './components/FloatingBottomDock';
import { LoginView } from './components/LoginView';
import { MaintenanceScreen } from './components/MaintenanceScreen';
import { MenuBottomSheet, NavMenuItem } from './components/MenuBottomSheet';
import { NotificationCenter } from './components/NotificationCenter';
import { PrivilegedAccessModal } from './components/PrivilegedAccessModal';
import { QuickOrderFloatingWindow } from './components/QuickOrderFloatingWindow';
import { QuickPaymentModal } from './components/QuickPaymentModal';
import { QuickTaskModal } from './components/QuickTaskModal';
import { QuickAddMoneyAccountParams } from './components/SplitPaymentInput';
import { ScreenErrorBoundary } from './components/ScreenErrorBoundary';

const SCREEN_LOADERS = {
  accounting: () =>
    import('./components/AccountingView').then((m) => ({ default: memo(m.AccountingView) })),
  analytics: () =>
    import('./components/AnalyticsView').then((m) => ({ default: memo(m.AnalyticsView) })),
  blackbox: () =>
    import('./components/BlackBoxView').then((m) => ({ default: memo(m.BlackBoxView) })),
  catalogue: () =>
    import('./components/CatalogueView').then((m) => ({ default: memo(m.CatalogueView) })),
  corporate: () =>
    import('./components/CorporateView').then((m) => ({ default: memo(m.CorporateView) })),
  customers: () =>
    import('./components/CustomersView').then((m) => ({ default: memo(m.CustomersView) })),
  dashboard: () =>
    import('./components/DashboardView').then((m) => ({ default: memo(m.DashboardView) })),
  documents: () =>
    import('./components/DocumentsPrintView').then((m) => ({
      default: memo(m.DocumentsPrintView),
    })),
  employees: () =>
    import('./components/EmployeesExpensesView').then((m) => ({
      default: memo(m.EmployeesExpensesView),
    })),
  inventory: () =>
    import('./components/InventoryView').then((m) => ({ default: memo(m.InventoryView) })),
  'opening-balance': () =>
    import('./components/OpeningBalanceView').then((m) => ({
      default: memo(m.OpeningBalanceView),
    })),
  orders: () =>
    import('./components/OrdersView').then((m) => ({ default: memo(m.OrdersView) })),
  'qr-scanner': () =>
    import('./components/QrScannerModal').then((m) => ({ default: memo(m.QrScannerModal) })),
  reports: () =>
    import('./components/ReportsView').then((m) => ({ default: memo(m.ReportsView) })),
  settings: () =>
    import('./components/SettingsView').then((m) => ({ default: memo(m.SettingsView) })),
  tasks: () =>
    import('./components/TasksCalendarView').then((m) => ({ default: memo(m.TasksCalendarView) })),
};

type PreloadableScreenKey = keyof typeof SCREEN_LOADERS;
type LazyScreenMap = {
  [K in PreloadableScreenKey]: ReturnType<typeof createLazyScreen<K>>;
};

function createLazyScreen<K extends PreloadableScreenKey>(key: K) {
  return lazy(SCREEN_LOADERS[key] as () => Promise<{ default: Awaited<ReturnType<(typeof SCREEN_LOADERS)[K]>>['default'] }>);
}

const DEFAULT_LAZY_SCREENS: LazyScreenMap = {
  accounting: createLazyScreen('accounting'),
  analytics: createLazyScreen('analytics'),
  blackbox: createLazyScreen('blackbox'),
  catalogue: createLazyScreen('catalogue'),
  corporate: createLazyScreen('corporate'),
  customers: createLazyScreen('customers'),
  dashboard: createLazyScreen('dashboard'),
  documents: createLazyScreen('documents'),
  employees: createLazyScreen('employees'),
  inventory: createLazyScreen('inventory'),
  'opening-balance': createLazyScreen('opening-balance'),
  orders: createLazyScreen('orders'),
  'qr-scanner': createLazyScreen('qr-scanner'),
  reports: createLazyScreen('reports'),
  settings: createLazyScreen('settings'),
  tasks: createLazyScreen('tasks'),
};
import {
  applyColorScheme,
  ColorScheme,
  getInitialColorScheme,
  ThemeToggleSwitch,
} from './components/ThemeToggleSwitch';
import { ToastItem, ToastStack, ToastVariant } from './components/ToastStack';
import { MobileSheetDragBar } from './components/MobileSheetDragBar';
import { useBottomSheetPull } from './hooks/useBottomSheetPull';
import { useScrollMetrics } from './hooks/useScrollMetrics';
import { INITIAL_ERP_STATE } from './data/seedData';
import {
  Account,
  AccountType,
  AppSettings,
  BillingBasis,
  BillingCycle,
  BlackBoxEvent,
  ChemicalItem,
  CorporateCustomer,
  CorporateMovement,
  CorporateMovementType,
  CorporateRewashRecord,
  Customer,
  CustomerCategory,
  DeliveryOption,
  Employee,
  ErpState,
  ExpenseRecord,
  IdFormatKey,
  IdFormatRule,
  Invoice,
  InvoiceLineSnapshot,
  JournalEntry,
  JournalLine,
  MaintenanceControlState,
  MoneySourceChannel,
  NavSection,
  NotificationItem,
  OpeningBalanceDraft,
  Order,
  OrderException,
  OrderLine,
  OrderStage,
  PaymentSplit,
  PayrollRecord,
  Product,
  QuantityDiscountRule,
  RewashStatus,
  RoleActionPermissions,
  ScheduledTask,
  Service,
  StaffFineRecord,
  StealthDeveloperSession,
  StockMovement,
  Supplier,
  UserAccount,
  UserRole,
} from './types/erp';
import {
  allocateCorporatePaymentToInvoices,
  allocateCustomerDueCollection,
  applyJournalToAccounts,
  buildJournalEntry,
  buildOrderCancellationPlan,
  buildPayrollPosting,
  computeLineNetAmount,
  createBlackBoxEvent,
  dateInputToIso,
  derivePaymentModeLabel,
  findLinkedOrderOrInvoiceForJournal,
  generateNextMoneyAccountCode,
  inferMoneyChannel,
  isBilledCorporateMovement,
  isCancelledOrder,
  isDebitNormal,
  isMoneySourceAccount,
  normalizePaymentSplits,
  recalculateAccountBalancesFromJournals,
} from './utils/accounting';
import type { DueAllocationInput } from './utils/accounting';
import { getCorporateBrandColor, migrateErpState } from './utils/migration';
import {
  DEFAULT_ID_FORMATS,
  formatSequentialDeviceId,
  generateNextSmartId,
  getExistingIdsForType,
} from './utils/smartId';

import rinseLogo from './assets/images/rinse_logo_1795028808300.jpg';

const SESSION_USER_KEY = 'atelier_linen_user_id';

function safeSessionGet(key: string): string | null {
  try {
    if (typeof window === 'undefined') return null;
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem(key, value);
    }
  } catch {
    // ignore when storage is blocked in third-party iframe
  }
}

function safeSessionRemove(key: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // ignore when storage is blocked in third-party iframe
  }
}

function safeNotificationPermission(): NotificationPermission | 'unsupported' {
  try {
    if (typeof window !== 'undefined' && 'Notification' in window) {
      return Notification.permission;
    }
  } catch {
    // ignore restricted environment
  }
  return 'unsupported';
}

function isTransientOfflineFirestoreError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err || '');
  let inner = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string') {
      inner = parsed.error;
    }
  } catch {
    // not JSON-wrapped
  }
  const msg = `${raw} ${inner}`.toLowerCase();
  if (msg.includes('permission-denied') || msg.includes('missing or insufficient permissions')) {
    return false;
  }
  return (
    msg.includes('client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('network-request-failed') ||
    msg.includes('could not reach cloud firestore') ||
    msg.includes('failed to fetch') ||
    msg.includes('deadline-exceeded') ||
    msg.includes('write timeout') ||
    msg.includes('timed out') ||
    msg.includes('etimedout') ||
    msg.includes('econnreset')
  );
}

function isFirestoreQuotaError(err: unknown): boolean {
  return isQuotaExhaustedError(err);
}

export default function App() {
  const [retriedScreens, setRetriedScreens] = useState<Partial<LazyScreenMap>>({});

  const handleRetryScreen = useCallback((key: PreloadableScreenKey) => {
    setRetriedScreens((prev) => ({
      ...prev,
      [key]: createLazyScreen(key),
    }));
  }, []);

  // Preload all screens sequentially during browser idle time after startup.
  useEffect(() => {
    let cancelled = false;
    let idleId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const keys = Object.keys(SCREEN_LOADERS) as PreloadableScreenKey[];
    let idx = 0;

    const scheduleNext = () => {
      if (cancelled || idx >= keys.length) return;
      const win = window as Window & {
        requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      };
      if (typeof win.requestIdleCallback === 'function') {
        idleId = win.requestIdleCallback(preloadNext, { timeout: 2500 });
      } else {
        timerId = setTimeout(preloadNext, 250);
      }
    };

    const preloadNext = () => {
      if (cancelled || idx >= keys.length) return;
      const key = keys[idx++];
      void SCREEN_LOADERS[key]()
        .catch(() => {
          // Swallow background preload failures; ScreenErrorBoundary offers Retry if opened
        })
        .finally(() => {
          scheduleNext();
        });
    };

    timerId = setTimeout(scheduleNext, 1200);

    return () => {
      cancelled = true;
      const win = window as Window & {
        cancelIdleCallback?: (id: number) => void;
      };
      if (idleId !== null && typeof win.cancelIdleCallback === 'function') {
        win.cancelIdleCallback(idleId);
      }
      if (timerId !== null) {
        clearTimeout(timerId);
      }
    };
  }, []);

  const AccountingView = retriedScreens.accounting || DEFAULT_LAZY_SCREENS.accounting;
  const AnalyticsView = retriedScreens.analytics || DEFAULT_LAZY_SCREENS.analytics;
  const BlackBoxView = retriedScreens.blackbox || DEFAULT_LAZY_SCREENS.blackbox;
  const CatalogueView = retriedScreens.catalogue || DEFAULT_LAZY_SCREENS.catalogue;
  const CorporateView = retriedScreens.corporate || DEFAULT_LAZY_SCREENS.corporate;
  const CustomersView = retriedScreens.customers || DEFAULT_LAZY_SCREENS.customers;
  const DashboardView = retriedScreens.dashboard || DEFAULT_LAZY_SCREENS.dashboard;
  const DocumentsPrintView = retriedScreens.documents || DEFAULT_LAZY_SCREENS.documents;
  const EmployeesExpensesView = retriedScreens.employees || DEFAULT_LAZY_SCREENS.employees;
  const InventoryView = retriedScreens.inventory || DEFAULT_LAZY_SCREENS.inventory;
  const OpeningBalanceView = retriedScreens['opening-balance'] || DEFAULT_LAZY_SCREENS['opening-balance'];
  const OrdersView = retriedScreens.orders || DEFAULT_LAZY_SCREENS.orders;
  const QrScannerModal = retriedScreens['qr-scanner'] || DEFAULT_LAZY_SCREENS['qr-scanner'];
  const ReportsView = retriedScreens.reports || DEFAULT_LAZY_SCREENS.reports;
  const SettingsView = retriedScreens.settings || DEFAULT_LAZY_SCREENS.settings;
  const TasksCalendarView = retriedScreens.tasks || DEFAULT_LAZY_SCREENS.tasks;
  const [state, setState] = useState<ErpState>(() => INITIAL_ERP_STATE);
  const [pendingQueue, setPendingQueue] = useState<PendingSyncOperation[]>([]);
  const [loadedFromServer, setLoadedFromServer] = useState(true);
  const [currentUserId, setCurrentUserId] = useState<string | null>(() =>
    safeSessionGet(SESSION_USER_KEY)
  );
  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [accountingInitialTab, setAccountingInitialTab] = useState<
    'statements' | 'journals' | 'drawCashIn' | 'coa'
  >('statements');
  const [permissionError, setPermissionError] = useState<string>('');
  const [colorScheme, setColorScheme] = useState<ColorScheme>(() => getInitialColorScheme());
  const toggleColorScheme = useCallback(() => {
    setColorScheme((prev) => {
      const next: ColorScheme = prev === 'dark' ? 'light' : 'dark';
      applyColorScheme(next);
      return next;
    });
  }, []);

  useEffect(() => {
    applyColorScheme(colorScheme);
  }, [colorScheme]);

  const [menuSheetOpen, setMenuSheetOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
      if (typeof window !== 'undefined' && window.innerWidth >= 1024 && window.innerWidth < 1280) {
        return true;
      }
    } catch {
      // ignore storage errors
    }
    return false;
  });

  const handleToggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const [inventoryTab, setInventoryTab] = useState<InventoryTabKey>('stock');
  const [selectedOrderTargetId, setSelectedOrderTargetId] = useState<string | undefined>(undefined);
  const [selectedCorpTargetId, setSelectedCorpTargetId] = useState<string | undefined>(undefined);
  const [quickPaymentOpen, setQuickPaymentOpen] = useState(false);
  const [quickTaskOpen, setQuickTaskOpen] = useState(false);

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [quickSearchQuery, setQuickSearchQuery] = useState('');
  const [openOrderIntakeFlag, setOpenOrderIntakeFlag] = useState(false);
  const [docViewTarget, setDocViewTarget] = useState<{ mode: 'invoice' | 'token'; id?: string }>({
    mode: 'invoice',
  });
  const [qrScannerOpen, setQrScannerOpen] = useState(false);
  const [qrMinimized, setQrMinimized] = useState(false);
  const [qrHasLiveMatch, setQrHasLiveMatch] = useState(false);
  const [quickOrderOpen, setQuickOrderOpen] = useState(false);
  const [quickOrderMinimized, setQuickOrderMinimized] = useState(false);
  const [quickOrderDraftCount, setQuickOrderDraftCount] = useState(0);
  const [mobileQuickSheetOpen, setMobileQuickSheetOpen] = useState(false);
  const { isScrolled, showScrollTop, mobileNavCollapsed, restoreMobileNav, scrollToTop } =
    useScrollMetrics(40, 300);
  const dismissQuickSearch = useCallback(() => setQuickSearchOpen(false), []);
  const quickSearchPull = useBottomSheetPull({
    isOpen: quickSearchOpen,
    onDismiss: dismissQuickSearch,
  });
  const [qrScannerInitialCode, setQrScannerInitialCode] = useState('');
  const [pendingScanUrlCode, setPendingScanUrlCode] = useState<string>(() => {
    try {
      if (typeof window === 'undefined') return '';
      const sp = new URLSearchParams(window.location.search);
      const fromSearch = sp.get('scan') || sp.get('orderId') || '';
      if (fromSearch.trim()) return fromSearch.trim();
      const hash = window.location.hash || '';
      const match = hash.match(/scan=([^&]+)/i);
      return match?.[1] ? decodeURIComponent(match[1]).trim() : '';
    } catch {
      return '';
    }
  });
  const [browserPermission, setBrowserPermission] = useState<NotificationPermission | 'unsupported'>(
    () => safeNotificationPermission()
  );

  // Safe Undo / Redo stacks for non-posted edits (Catalogue & Tasks)
  const [undoStack, setUndoStack] = useState<ErpState[]>([]);
  const [redoStack, setRedoStack] = useState<ErpState[]>([]);

  // Centralized Delete Confirmation Modal & Top-Right Stacked Toasts
  const [deleteRequest, setDeleteRequest] = useState<DeleteConfirmationRequest | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, { exit?: number; remove?: number }>>(new Map());

  const dismissToast = useCallback((id: string) => {
    const existing = toastTimersRef.current.get(id);
    if (existing?.exit) window.clearTimeout(existing.exit);
    if (existing?.remove) window.clearTimeout(existing.remove);
    setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    const removeTimer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 220);
    toastTimersRef.current.set(id, { remove: removeTimer });
  }, []);

  const showToast = useCallback((msg: string, variant: ToastVariant = 'success') => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message: msg, variant, exiting: false }]);
    const exitTimer = window.setTimeout(() => {
      setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    }, 2760);
    const removeTimer = window.setTimeout(() => {
      toastTimersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3000);
    toastTimersRef.current.set(id, { exit: exitTimer, remove: removeTimer });
  }, []);

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((entry) => {
        if (entry.exit) window.clearTimeout(entry.exit);
        if (entry.remove) window.clearTimeout(entry.remove);
      });
      timers.clear();
    };
  }, []);

  const currentUser = useMemo(() => {
    if (!currentUserId) return null;
    return state.users.find((u) => u.id === currentUserId && u.active) || null;
  }, [currentUserId, state.users]);

  const currentUserRole: UserRole = currentUser?.role ?? 'Floor Operator';
  const activeUserName = currentUser ? `${currentUser.displayName} (${currentUser.id})` : 'Guest';

  useEffect(() => {
    if (!currentUser || !pendingScanUrlCode) return;
    setQrScannerInitialCode(pendingScanUrlCode);
    setQrMinimized(false);
    setQrScannerOpen(true);
    setPendingScanUrlCode('');
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('scan');
      url.searchParams.delete('orderId');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch {
      // ignore history update issues
    }
  }, [currentUser, pendingScanUrlCode]);

  const activePerms = useMemo(() => {
    const perms =
      state.rolePermissions?.[currentUserRole] ||
      INITIAL_ERP_STATE.rolePermissions[currentUserRole];
    return perms;
  }, [state.rolePermissions, currentUserRole]);

  const allowedSections = useMemo<NavSection[]>(() => {
    if (!currentUser) return [];
    if (currentUser.role === 'Owner') {
      return [
        'dashboard',
        'analytics',
        'tasks',
        'orders',
        'customers',
        'corporate',
        'catalogue',
        'inventory',
        'accounting',
        'opening-balance',
        'employees',
        'documents',
        'reports',
        'blackbox',
        'settings',
      ];
    }
    // Strictly hide Black Box from every non-Owner role
    return activePerms.visibleSections.filter((s) => s !== 'blackbox');
  }, [currentUser, activePerms]);

  useEffect(() => {
    if (currentUser && allowedSections.length > 0 && !allowedSections.includes(activeSection)) {
      setActiveSection(allowedSections[0]);
    }
  }, [currentUser, allowedSections, activeSection]);

  // Multi-user WebSocket real-time sync & presence state
  const clientIdRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const syncedRevisionRef = useRef<number>(1);
  const remoteSyncRevisionRef = useRef<number>(0);
  const isRemoteUpdateRef = useRef<boolean>(false);
  const isApplyingRemoteSnapshotRef = useRef<boolean>(false);
  const lastSnapshotFromCacheRef = useRef<boolean>(true);
  const hasLocalDirtyChangesRef = useRef<boolean>(false);
  const dirtyForFirestoreRef = useRef<boolean>(false);
  const hasLocalPendingChangesRef = useRef<boolean>(false);
  const pendingFollowupFlushRef = useRef<boolean>(false);
  const lastWriteReasonRef = useRef<string>('user-edit');
  const firestoreDocIdsRef = useRef<string[]>([]);
  const lastSyncedJsonRef = useRef<string>('');
  const lastSyncedDocsRef = useRef<Record<string, string>>({});
  const lastSyncedTotalChunksRef = useRef<Record<string, number>>({});
  const saveTimerRef = useRef<number | null>(null);
  const syncRetryTimerRef = useRef<number | null>(null);
  const syncBackoffAttemptRef = useRef<number>(0);
  const consecutiveWriteTimeoutsRef = useRef<number>(0);
  const isFlushingQueueRef = useRef<boolean>(false);
  const startupSyncStartedUidRef = useRef<string | null>(null);
  const hasIndexedDbOutboxRef = useRef<boolean>(false);
  const pendingRecoveredOutboxKeysRef = useRef<string[]>([]);
  const isDebouncePendingRef = useRef<boolean>(false);
  const lastLocalEditAtMsRef = useRef<number>(0);
  const localEditBaseRevisionRef = useRef<number>(0);
  const serverConfirmedOnceRef = useRef<boolean>(false);
  const allSectionsLoadedFromServerRef = useRef<boolean>(false);
  const serverConfirmedEmptyDatabaseRef = useRef<boolean>(false);
  const lastServerSectionCountsRef = useRef<SectionFieldCounts>({});
  const adminConfirmedEmptyKeysRef = useRef<Set<string>>(new Set());
  const listenerGuardRef = useRef(createSingleListenerGuard());
  const attachSnapshotListenerOnceRef = useRef<(() => void) | null>(null);
  const restoreUploadFailedRef = useRef<boolean>(false);
  const restoreForceAllRef = useRef<boolean>(false);
  const restoreRetryAttemptRef = useRef<number>(0);
  const restoreRetryTimerRef = useRef<number | null>(null);
  const pendingAuditEventsRef = useRef<BlackBoxEvent[]>([]);
  const [pendingAuditEvents, setPendingAuditEvents] = useState<BlackBoxEvent[]>([]);
  const updatePendingAuditEvents = useCallback((nextEvents: BlackBoxEvent[]) => {
    pendingAuditEventsRef.current = nextEvents;
    setPendingAuditEvents(nextEvents);
  }, []);
  const latestStateRef = useRef<ErpState>(state);
  latestStateRef.current = state;
  // Stealth Developer session (tab-scoped sessionStorage) & Firestore-synced Maintenance Control
  const [devSession, setDevSession] = useState<StealthDeveloperSession | null>(() =>
    loadStealthDevSession()
  );
  const [maintenanceControl, setMaintenanceControl] = useState<MaintenanceControlState>(() =>
    getDefaultMaintenanceState()
  );
  const [privAccessModalOpen, setPrivAccessModalOpen] = useState(false);
  const [devControlModalOpen, setDevControlModalOpen] = useState(false);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());
  const devSessionRef = useRef<StealthDeveloperSession | null>(devSession);
  devSessionRef.current = devSession;
  const maintenanceControlRef = useRef<MaintenanceControlState>(maintenanceControl);
  maintenanceControlRef.current = maintenanceControl;

  // Firebase Auth & Firestore real-time sync state
  const [firebaseAuthReady, setFirebaseAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [workspaceContext, setWorkspaceContext] = useState<WorkspaceContext | null>(null);
  const [firestoreStatus, setFirestoreStatus] = useState<
    'disconnected' | 'connecting' | 'synced' | 'unauthorized' | 'error'
  >('disconnected');
  const [firestoreStatusMessage, setFirestoreStatusMessage] = useState('');
  const [allSectionsLoadedFromServer, setAllSectionsLoadedFromServer] = useState(false);
  const [dailyBackups, setDailyBackups] = useState<DailyBackupMetadata[]>([]);
  const [emptiedSectionConfirm, setEmptiedSectionConfirm] = useState<{
    warnings: EmptiedSectionWarning[];
    pendingState: ErpState;
    reason: string;
    forceAll: boolean;
  } | null>(null);
  const [syncNextRetryAt, setSyncNextRetryAt] = useState<number | null>(null);
  const [isSyncWriting, setIsSyncWriting] = useState(false);
  const [hasLocalPendingChanges, setHasLocalPendingChanges] = useState(false);
  const [serverConfirmed, setServerConfirmed] = useState(false);
  const [isDebouncingLocal, setIsDebouncingLocal] = useState(false);
  const [syncDiagnostics, setSyncDiagnostics] = useState<SyncDiagnostics>(() =>
    loadSyncDiagnostics()
  );
  const [syncErrorDismissed, setSyncErrorDismissed] = useState(false);
  const [quotaExhausted, setQuotaExhausted] = useState<boolean>(() => isSessionQuotaExhausted());
  const sessionQuotaExhaustedRef = useRef<boolean>(isSessionQuotaExhausted());
  const QUOTA_EXHAUSTED_BANNER_MESSAGE = 'Offline / Quota Limit – Changes Saved Locally';
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const setLocalPending = useCallback((pending: boolean) => {
    if (hasLocalPendingChangesRef.current !== pending) {
      hasLocalPendingChangesRef.current = pending;
      setHasLocalPendingChanges(pending);
    }
  }, []);

  const tripQuotaExhausted = useCallback((source: string, err?: unknown) => {
    if (!sessionQuotaExhaustedRef.current) {
      console.warn(
        `[Rinse Sync] Firestore quota exhausted (${source}); stopping automatic retries for this session.`,
        err
      );
    }
    markSessionQuotaExhausted();
    sessionQuotaExhaustedRef.current = true;
    setQuotaExhausted(true);
    setSyncNextRetryAt(null);
    setSyncErrorDismissed(false);
    if (syncRetryTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(syncRetryTimerRef.current);
      syncRetryTimerRef.current = null;
    }
    if (restoreRetryTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(restoreRetryTimerRef.current);
      restoreRetryTimerRef.current = null;
    }
    setFirestoreStatus('error');
    setFirestoreStatusMessage(QUOTA_EXHAUSTED_BANNER_MESSAGE);
  }, []);

  const startFirestoreSyncRef = useRef<((opts?: { forceServer?: boolean }) => Promise<void>) | null>(null);
  const flushPendingSyncQueueRef = useRef<
    ((targetState?: ErpState, opts?: { manual?: boolean; forceAll?: boolean; reason?: string }) => Promise<void>) | null
  >(null);
  const scheduleExplicitPersistRef = useRef<((nextState: ErpState, delayMs?: number) => void) | null>(null);

  const firebaseUserRef = useRef<User | null>(firebaseUser);
  firebaseUserRef.current = firebaseUser;
  const workspaceContextRef = useRef<WorkspaceContext | null>(workspaceContext);
  workspaceContextRef.current = workspaceContext;
  const activeUserNameRef = useRef<string>(activeUserName);
  activeUserNameRef.current = activeUserName;
  const firestoreStatusRef = useRef(firestoreStatus);
  firestoreStatusRef.current = firestoreStatus;

  // Immediately clean up legacy bloated full-state localStorage keys and warm the IndexedDB outbox handle
  // so beforeunload/visibilitychange can flush synchronously.
  useEffect(() => {
    cleanupLegacyLocalStorageState();
    void warmOutboxDb();
    setLoadedFromServer(true);
  }, []);

  // One-shot maintenance check on startup (cached in memory + sessionStorage for 20 minutes).
  // No continuous onSnapshot listener or polling interval on system_control/maintenance.
  useEffect(() => {
    let cancelled = false;
    void fetchMaintenanceControlOnce().then(({ state: next, quotaExhausted: hitQuota }) => {
      if (cancelled) return;
      if (hitQuota) {
        tripQuotaExhausted('system_control/maintenance');
      }
      const nowActive = isMaintenanceEffectivelyActive(next);
      setMaintenanceControl(next);
      if (nowActive && !devSessionRef.current) {
        safeSessionRemove(SESSION_USER_KEY);
        setCurrentUserId(null);
        setMenuSheetOpen(false);
        setQuickOrderOpen(false);
        setQuickOrderMinimized(false);
        setQrScannerOpen(false);
        setQrMinimized(false);
        setQuickSearchOpen(false);
        setNotificationsOpen(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [tripQuotaExhausted]);

  // 1-second tick while maintenance is active so auto-expiry lifts client lockout at 00:00
  useEffect(() => {
    if (!maintenanceControl.isActive) return;
    const id = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [maintenanceControl.isActive]);

  // Listen for Firebase Auth session changes
  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setFirebaseAuthReady(true);
      if (!user) {
        listenerGuardRef.current.detach();
        unsubscribeActiveRinseStateListener();
        attachSnapshotListenerOnceRef.current = null;
        if (restoreRetryTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(restoreRetryTimerRef.current);
          restoreRetryTimerRef.current = null;
        }
        restoreUploadFailedRef.current = false;
        restoreForceAllRef.current = false;
        restoreRetryAttemptRef.current = 0;
        lastSnapshotFromCacheRef.current = true;
        isApplyingRemoteSnapshotRef.current = false;
        isFlushingQueueRef.current = false;
        pendingFollowupFlushRef.current = false;
        startupSyncStartedUidRef.current = null;
        serverConfirmedOnceRef.current = false;
        allSectionsLoadedFromServerRef.current = false;
        serverConfirmedEmptyDatabaseRef.current = false;
        lastServerSectionCountsRef.current = {};
        adminConfirmedEmptyKeysRef.current.clear();
        setAllSectionsLoadedFromServer(false);
        setEmptiedSectionConfirm(null);
        setServerConfirmed(false);
        setWorkspaceContext(null);
        setFirestoreStatus('disconnected');
        setFirestoreStatusMessage('');
        setIsSyncWriting(false);
      }
    });
    return () => unsubscribeAuth();
  }, []);

  // Load saved daily backup metadata on mount (local IndexedDB only; zero Firestore reads/writes)
  useEffect(() => {
    let cancelled = false;
    void listDailyBackups().then((list) => {
      if (!cancelled) setDailyBackups(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Trigger daily automatic local backup once all sections load from the server (and when tab returns on a new day).
  // Zero polling and zero Firestore writes — snapshots stay safely in IndexedDB scoped by database ID.
  useEffect(() => {
    if (!allSectionsLoadedFromServer) return;
    let cancelled = false;
    const maybeRunDailyBackup = async () => {
      try {
        const res = await runDailyAutoBackupIfDue({
          state: latestStateRef.current,
          allSectionsLoadedFromServer: allSectionsLoadedFromServerRef.current,
        });
        if (!cancelled && res.created) {
          const updated = await listDailyBackups();
          if (!cancelled) setDailyBackups(updated);
        }
      } catch (err) {
        console.warn('[Rinse Backup] Daily automatic backup failed (non-fatal):', err);
      }
    };
    void maybeRunDailyBackup();
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void maybeRunDailyBackup();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibility);
    }
    return () => {
      cancelled = true;
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibility);
      }
    };
  }, [allSectionsLoadedFromServer]);

  // Flush any pending 3500ms debounced or unsynced edits immediately to IndexedDB outbox on
  // visibilitychange (hidden), pagehide, and beforeunload so no final input is ever lost.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const flushPendingToOutboxNow = () => {
      const hasPending =
        saveTimerRef.current !== null ||
        isDebouncePendingRef.current ||
        hasLocalDirtyChangesRef.current ||
        dirtyForFirestoreRef.current ||
        hasLocalPendingChangesRef.current ||
        hasIndexedDbOutboxRef.current ||
        hasQueuedOutboxInMemory();
      if (!hasPending) return;

      hasIndexedDbOutboxRef.current = true;
      const gen = getCurrentOutboxGeneration() || nextOutboxGeneration();
      tryFlushQueuedStateSync({
        state: latestStateRef.current,
        savedAt: new Date().toISOString(),
        savedAtMs: Date.now(),
        generation: gen,
        baselineRevision: syncedRevisionRef.current,
        baselineBusinessJson: lastSyncedJsonRef.current,
        baselineSectionHashes: lastSyncedDocsRef.current,
        pendingOps: loadPendingQueue(),
      });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingToOutboxNow();
      }
    };

    const handlePageHide = () => {
      flushPendingToOutboxNow();
    };

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      const hasPending =
        saveTimerRef.current !== null ||
        isDebouncePendingRef.current ||
        hasLocalDirtyChangesRef.current ||
        dirtyForFirestoreRef.current ||
        hasLocalPendingChangesRef.current ||
        hasIndexedDbOutboxRef.current ||
        hasQueuedOutboxInMemory();
      if (!hasPending) return;
      flushPendingToOutboxNow();
      e.preventDefault();
      e.returnValue = '';
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  // On authenticated startup: migrate real localStorage records via writeBatch (never seed demo data), then attach onSnapshot
  useEffect(() => {
    if (!firebaseAuthReady || !firebaseUser) return;

    let cancelled = false;
    let retryTimer: number | null = null;
    let startupAttempt = 0;

    const scheduleRetry = (isQuota = false) => {
      if (isQuota || sessionQuotaExhaustedRef.current || isSessionQuotaExhausted()) {
        return;
      }
      if (cancelled || retryTimer !== null || typeof window === 'undefined') return;
      const delayMs = computeNextRetryDelayMs(startupAttempt, false);
      startupAttempt += 1;
      setSyncNextRetryAt(Date.now() + delayMs);
      retryTimer = window.setTimeout(() => {
        retryTimer = null;
        if (!cancelled && !sessionQuotaExhaustedRef.current && !isSessionQuotaExhausted()) {
          setSyncNextRetryAt(null);
          void startFirestoreSync();
        }
      }, delayMs);
    };

    const startFirestoreSync = async (opts?: { forceServer?: boolean }) => {
      if (cancelled) return;
      const forceServer = Boolean(opts?.forceServer);
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setFirestoreStatus('error');
        setFirestoreStatusMessage('Browser offline — working locally; will sync automatically when online.');
        return;
      }
      setFirestoreStatus('connecting');
      setFirestoreStatusMessage('Loading workspace...');
      try {
        const access = await ensureWorkspaceAccess(firebaseUser, { forceRefresh: forceServer });
        if (cancelled) return;

        if (!access.authorized) {
          if (access.quotaExhausted) {
            tripQuotaExhausted('ensureWorkspaceAccess');
            return;
          }
          setWorkspaceContext(null);
          setFirestoreStatus('unauthorized');
          setFirestoreStatusMessage(access.reason);
          return;
        }

        if (isSessionQuotaExhausted()) {
          tripQuotaExhausted('ensureWorkspaceAccess-soft-fallback');
        }

        startupAttempt = 0;
        if (!sessionQuotaExhaustedRef.current) {
          setSyncNextRetryAt(null);
        }
        workspaceContextRef.current = access.context;
        setWorkspaceContext(access.context);

        // 1. Check localStorage first: migrate real business records via writeBatch once, leaving backup untouched
        const migrationResult = await migrateLocalStorageToFirestoreIfNeeded({
          user: firebaseUser,
          workspace: access.context,
          originClientId: clientIdRef.current,
        });
        if (cancelled) return;

        if (migrationResult.migrated && migrationResult.state) {
          const hadEditsDuringMigration =
            dirtyForFirestoreRef.current ||
            hasLocalPendingChangesRef.current ||
            pendingFollowupFlushRef.current;
          lastSnapshotFromCacheRef.current = false;
          syncedRevisionRef.current = migrationResult.syncRevision ?? syncedRevisionRef.current;
          remoteSyncRevisionRef.current = migrationResult.syncRevision ?? remoteSyncRevisionRef.current;
          firestoreDocIdsRef.current = migrationResult.docIds ?? [];
          if (migrationResult.businessJson) {
            lastSyncedJsonRef.current = migrationResult.businessJson;
          }
          if (migrationResult.sectionHashes) {
            lastSyncedDocsRef.current = migrationResult.sectionHashes;
          }
          if (migrationResult.sectionTotalChunks) {
            lastSyncedTotalChunksRef.current = migrationResult.sectionTotalChunks;
          }
          setSyncDiagnostics(recordSuccessfulSyncWrite());
          setSyncErrorDismissed(false);
          if (!hadEditsDuringMigration && !hasIndexedDbOutboxRef.current && !hasQueuedOutboxInMemory()) {
            isApplyingRemoteSnapshotRef.current = true;
            try {
              isRemoteUpdateRef.current = true;
              hasLocalDirtyChangesRef.current = false;
              dirtyForFirestoreRef.current = false;
              setLocalPending(false);
              serverConfirmedOnceRef.current = true;
              setServerConfirmed(true);
              latestStateRef.current = migrationResult.state;
              setState(migrationResult.state);
              setPendingQueue(
                clearConfirmedQueue({
                  confirmedState: migrationResult.state,
                  confirmedRevision: syncedRevisionRef.current,
                  confirmedBusinessJson: lastSyncedJsonRef.current,
                  confirmedSectionHashes: lastSyncedDocsRef.current,
                })
              );
              void clearQueuedStateFromIndexedDB({ expectedGeneration: 0 });
            } finally {
              isApplyingRemoteSnapshotRef.current = false;
            }
          } else {
            pendingFollowupFlushRef.current = true;
            setLocalPending(true);
          }
          showToast('Local records migrated to Firestore cloud sync (local backup kept).');
        }

        // 1b. Immediately hydrate UI from IndexedDB cache AND run fast one-shot server fetch (4s timeout)
        // in parallel so dashboard never displays Tk 0.00 or hangs on the Listen/channel stream.
        const applyRemoteSnapshot = (
          remote: {
            state: ErpState;
            syncRevision: number;
            remoteUpdatedAtMs?: number;
            originClientId: string;
            docIds: string[];
            sectionHashes: Record<string, string>;
            sectionTotalChunks?: Record<string, number>;
            businessJson: string;
            fromCache?: boolean;
            hasPendingWrites?: boolean;
            isComplete?: boolean;
            loadedSections?: RinseSectionName[];
            missingSections?: RinseSectionName[];
            incompleteSections?: IncompleteSectionInfo[];
            sectionFieldCounts?: SectionFieldCounts;
          }
        ) => {
          if (cancelled) return;
          startupAttempt = 0;
          isApplyingRemoteSnapshotRef.current = true;
          try {
            const isFromCache = Boolean(remote.fromCache);
            const hasPendingWrites = Boolean(remote.hasPendingWrites);
            const isServerConfirmed = !isFromCache && !hasPendingWrites;
            const isComplete = remote.isComplete !== false;

            // HARD SAFETY GATE: Never accept a partial or truncated snapshot as the sync baseline
            // and never allow writes until ALL 12 non-audit sections have loaded completely from server.
            if (!isComplete) {
              const missingList = remote.missingSections || [];
              const incompleteList = (remote.incompleteSections || []).map(
                (i) => `${i.section} (${i.loadedChunks}/${i.expectedChunks})`
              );
              const detailParts: string[] = [];
              if (missingList.length > 0) detailParts.push(`missing: ${missingList.join(', ')}`);
              if (incompleteList.length > 0) detailParts.push(`incomplete: ${incompleteList.join(', ')}`);
              console.warn('[Rinse Sync] Blocked partial cloud snapshot:', detailParts.join('; '));
              if (isServerConfirmed) {
                allSectionsLoadedFromServerRef.current = false;
                setAllSectionsLoadedFromServer(false);
              }
              serverConfirmedOnceRef.current = false;
              setServerConfirmed(false);
              setFirestoreStatus('error');
              setFirestoreStatusMessage(
                `Partial cloud data received (${detailParts.join('; ') || 'incomplete sections'}) — sync paused until all sections load.`
              );
              return;
            }

            // Check EVERY source of pending local edits — never overwrite local state or clear outbox
            // while IndexedDB outbox, debounced writes, or in-flight writes exist.
            const hasAnyPendingLocal =
              hasIndexedDbOutboxRef.current ||
              hasQueuedOutboxInMemory() ||
              saveTimerRef.current !== null ||
              isDebouncePendingRef.current ||
              isFlushingQueueRef.current ||
              hasLocalDirtyChangesRef.current ||
              dirtyForFirestoreRef.current ||
              hasLocalPendingChangesRef.current ||
              pendingFollowupFlushRef.current ||
              restoreForceAllRef.current;

            const localBusinessJson = computeBusinessStateHash(latestStateRef.current);
            const decision = reconcileIncomingSnapshot({
              localState: latestStateRef.current,
              localBusinessJson,
              remoteState: remote.state,
              remoteBusinessJson: remote.businessJson,
              remoteSectionHashes: remote.sectionHashes,
              remoteSyncRevision: remote.syncRevision,
              remoteUpdatedAtMs: remote.remoteUpdatedAtMs,
              baselineSectionHashes: lastSyncedDocsRef.current,
              pendingOps: loadPendingQueue(),
              syncedRevision: syncedRevisionRef.current,
              localEditBaseRevision: localEditBaseRevisionRef.current,
              lastLocalEditAtMs: lastLocalEditAtMsRef.current,
              lastSyncedJson: lastSyncedJsonRef.current,
              fromCache: isFromCache,
              hasPendingWrites,
              isFlushingInFlight: isFlushingQueueRef.current,
              hasAnyPendingLocal,
            });

            if (decision.action === 'ignore-unconfirmed') {
              if (decision.hydrateInitialCache) {
                isRemoteUpdateRef.current = true;
                latestStateRef.current = remote.state;
                setState(remote.state);
                setLoadedFromServer(true);
              }
              serverConfirmedOnceRef.current = false;
              setServerConfirmed(false);
              if (firestoreStatusRef.current !== 'error') {
                setFirestoreStatus('connecting');
                setFirestoreStatusMessage(
                  hasPendingWrites || hasAnyPendingLocal
                    ? 'Pending sync... local changes protected'
                    : 'Loaded from local cache — pending server confirmation'
                );
              }
              return;
            }

            if (decision.action === 'defer-in-flight') {
              remoteSyncRevisionRef.current = Math.max(
                remoteSyncRevisionRef.current,
                remote.syncRevision
              );
              pendingFollowupFlushRef.current = true;
              serverConfirmedOnceRef.current = false;
              setServerConfirmed(false);
              return;
            }

            if (decision.action === 'ignore-stale') {
              console.warn('[Rinse Sync] Ignoring stale server snapshot:', {
                remoteRev: remote.syncRevision,
                localSyncedRev: syncedRevisionRef.current,
                localBaseRev: localEditBaseRevisionRef.current,
                remoteUpdatedAtMs: remote.remoteUpdatedAtMs,
                lastLocalEditAtMs: lastLocalEditAtMsRef.current,
              });
              return;
            }

            if (decision.action === 'merge-with-local') {
              // Incoming server data MUST be merged with unsaved local edits — never replace them!
              lastSnapshotFromCacheRef.current = false;
              allSectionsLoadedFromServerRef.current = true;
              serverConfirmedEmptyDatabaseRef.current = false;
              setAllSectionsLoadedFromServer(true);
              lastServerSectionCountsRef.current =
                remote.sectionFieldCounts || extractSectionFieldCountsFromState(remote.state);
              firestoreDocIdsRef.current = remote.docIds;
              lastSyncedJsonRef.current = remote.businessJson;
              lastSyncedDocsRef.current = remote.sectionHashes;
              lastSyncedTotalChunksRef.current = remote.sectionTotalChunks || {};
              remoteSyncRevisionRef.current = Math.max(
                remoteSyncRevisionRef.current,
                remote.syncRevision
              );
              syncedRevisionRef.current = Math.max(syncedRevisionRef.current, remote.syncRevision);
              localEditBaseRevisionRef.current = remote.syncRevision;

              if (decision.idRenames.length > 0) {
                showToastRef.current(
                  `Renumbered duplicate ID(s) so all records were kept: ${decision.idRenames
                    .slice(0, 3)
                    .map((r) => `${r.oldId} -> ${r.newId}`)
                    .join(', ')}${decision.idRenames.length > 3 ? ` (+${decision.idRenames.length - 3} more)` : ''}.`,
                  'warning'
                );
              }

              if (decision.mergedHash !== localBusinessJson) {
                isRemoteUpdateRef.current = true;
                latestStateRef.current = decision.mergedState;
                setState(decision.mergedState);
              }
              setLoadedFromServer(true);

              if (decision.alreadyMatchesRemote && pendingAuditEventsRef.current.length === 0) {
                serverConfirmedOnceRef.current = true;
                setServerConfirmed(true);
                if (
                  saveTimerRef.current === null &&
                  !isDebouncePendingRef.current &&
                  !isFlushingQueueRef.current &&
                  !pendingFollowupFlushRef.current
                ) {
                  const keysToClear = pendingRecoveredOutboxKeysRef.current;
                  void clearQueuedStateFromIndexedDB({
                    expectedGeneration: getCurrentOutboxGeneration(),
                    ...(keysToClear.length > 0 ? { recoveredKeysToClear: keysToClear } : {}),
                  }).then((cleared) => {
                    if (cleared) {
                      pendingRecoveredOutboxKeysRef.current = [];
                      hasIndexedDbOutboxRef.current = false;
                      hasLocalDirtyChangesRef.current = false;
                      dirtyForFirestoreRef.current = false;
                      setLocalPending(false);
                      setPendingQueue(
                        clearConfirmedQueue({
                          confirmedState: decision.mergedState,
                          confirmedRevision: syncedRevisionRef.current,
                          confirmedBusinessJson: remote.businessJson,
                          confirmedSectionHashes: remote.sectionHashes,
                        })
                      );
                      setFirestoreStatus('synced');
                      setFirestoreStatusMessage('All changes confirmed in Firestore');
                      setSyncErrorDismissed(false);
                    }
                  });
                }
              } else {
                hasIndexedDbOutboxRef.current = true;
                hasLocalDirtyChangesRef.current = true;
                dirtyForFirestoreRef.current = true;
                pendingFollowupFlushRef.current = true;
                setLocalPending(true);
                serverConfirmedOnceRef.current = false;
                setServerConfirmed(false);
                // Persist merged state & unconfirmed audit entries safely in IndexedDB outbox
                const mergeGen = nextOutboxGeneration();
                void saveQueuedStateToIndexedDB({
                  state: decision.mergedState,
                  savedAt: new Date().toISOString(),
                  savedAtMs: Date.now(),
                  generation: mergeGen,
                  baselineRevision: remote.syncRevision,
                  baselineBusinessJson: remote.businessJson,
                  baselineSectionHashes: remote.sectionHashes,
                  pendingOps: loadPendingQueue(),
                  pendingAuditEvents: pendingAuditEventsRef.current,
                });
                if (firestoreStatusRef.current !== 'error') {
                  setFirestoreStatus('connecting');
                  setFirestoreStatusMessage('Merged cloud updates with local edits — pending upload...');
                }
                // Requirement 7: schedule exactly ONE debounced upload when a merge leaves unsaved edits (no loops)
                if (
                  shouldScheduleMergeUpload({
                    alreadyMatchesRemote: decision.alreadyMatchesRemote,
                    hasPendingAuditEvents: pendingAuditEventsRef.current.length > 0,
                    hasActiveDebounceTimer: saveTimerRef.current !== null,
                    isFlushingInFlight: isFlushingQueueRef.current,
                    isQuotaExhausted:
                      sessionQuotaExhaustedRef.current || isSessionQuotaExhausted(),
                    isOnline: typeof navigator === 'undefined' || navigator.onLine !== false,
                    hasBackoffTimer: syncRetryTimerRef.current !== null,
                  })
                ) {
                  isDebouncePendingRef.current = true;
                  setIsDebouncingLocal(true);
                  scheduleExplicitPersistRef.current?.(decision.mergedState, 3500);
                }
              }
              return;
            }

            // Snapshot is confirmed from server (fromCache === false, hasPendingWrites === false),
            // strictly complete (all 12 non-audit sections present), no pending local edits/outbox exist,
            // and it is NOT older than local state.
            lastSnapshotFromCacheRef.current = false;
            allSectionsLoadedFromServerRef.current = true;
            serverConfirmedEmptyDatabaseRef.current = false;
            setAllSectionsLoadedFromServer(true);
            lastServerSectionCountsRef.current =
              remote.sectionFieldCounts || extractSectionFieldCountsFromState(remote.state);
            firestoreDocIdsRef.current = remote.docIds;
            lastSyncedJsonRef.current = remote.businessJson;
            lastSyncedDocsRef.current = remote.sectionHashes;
            lastSyncedTotalChunksRef.current = remote.sectionTotalChunks || {};
            remoteSyncRevisionRef.current = Math.max(
              remoteSyncRevisionRef.current,
              remote.syncRevision
            );
            syncedRevisionRef.current = Math.max(syncedRevisionRef.current, remote.syncRevision);

            if (decision.shouldReplaceState) {
              isRemoteUpdateRef.current = true;
              latestStateRef.current = remote.state;
              setState(remote.state);
            }
            setLoadedFromServer(true);
            serverConfirmedOnceRef.current = true;
            setServerConfirmed(true);
            setFirestoreStatus('synced');
            setFirestoreStatusMessage('All changes confirmed in Firestore');
            setSyncErrorDismissed(false);
          } finally {
            isApplyingRemoteSnapshotRef.current = false;
          }
        };

        const handleEmptyState = ({ fromCache }: { fromCache: boolean }) => {
          if (cancelled) return;
          isApplyingRemoteSnapshotRef.current = true;
          try {
            if (fromCache) {
              if (firestoreStatusRef.current !== 'synced' && firestoreStatusRef.current !== 'error') {
                setFirestoreStatus('connecting');
                setFirestoreStatusMessage('Waiting for Firestore server confirmation...');
              }
              return;
            }

            const hasAnyPendingLocal =
              hasIndexedDbOutboxRef.current ||
              hasQueuedOutboxInMemory() ||
              saveTimerRef.current !== null ||
              isDebouncePendingRef.current ||
              hasLocalDirtyChangesRef.current ||
              dirtyForFirestoreRef.current ||
              hasLocalPendingChangesRef.current ||
              restoreForceAllRef.current;

            if (hasAnyPendingLocal) {
              pendingFollowupFlushRef.current = true;
              setLocalPending(true);
              serverConfirmedOnceRef.current = false;
              setServerConfirmed(false);
              setFirestoreStatus('connecting');
              setFirestoreStatusMessage('Pending sync... local changes protected.');
              return;
            }

            lastSnapshotFromCacheRef.current = false;
            // Empty database: never upload an untouched default shell; only explicit restore/migration with real data
            serverConfirmedEmptyDatabaseRef.current = true;
            allSectionsLoadedFromServerRef.current = false;
            setAllSectionsLoadedFromServer(false);
            lastServerSectionCountsRef.current = {};
            const emptySeedSerialized = serializeStateSectionHashes(INITIAL_ERP_STATE);
            remoteSyncRevisionRef.current = 0;
            syncedRevisionRef.current = 0;
            lastSyncedJsonRef.current = emptySeedSerialized.businessJson;
            lastSyncedDocsRef.current = emptySeedSerialized.sectionHashes;
            lastSyncedTotalChunksRef.current = emptySeedSerialized.sectionTotalChunks;

            serverConfirmedOnceRef.current = true;
            setServerConfirmed(true);
            setFirestoreStatus('synced');
            setFirestoreStatusMessage('Connected · Ready for business records (empty shell protected)');
            setSyncErrorDismissed(false);
          } finally {
            isApplyingRemoteSnapshotRef.current = false;
          }
        };

        const attachSnapshotListenerOnce = () => {
          if (
            cancelled ||
            sessionQuotaExhaustedRef.current ||
            isSessionQuotaExhausted()
          ) {
            return;
          }
          listenerGuardRef.current.attach(firebaseUser.uid, () =>
            subscribeRinseState({
              user: firebaseUser,
              workspace: access.context,
              onSnapshotState: (remote) => applyRemoteSnapshot(remote),
              onEmpty: handleEmptyState,
              onError: (err) => {
                if (cancelled) return;
                const code = extractFirestoreErrorCode(err);
                const cleanMsg = formatFirestoreErrorMessage(err);
                console.error('[Rinse Sync] Listener error:', code, cleanMsg, err);
                setSyncDiagnostics(recordSyncError(cleanMsg, code));
                setSyncErrorDismissed(false);

                if (isFirestoreQuotaError(err)) {
                  listenerGuardRef.current.detach();
                  unsubscribeActiveRinseStateListener();
                  tripQuotaExhausted('subscribeRinseState', err);
                  return;
                }
                if (isTransientOfflineFirestoreError(err)) {
                  if (!lastSnapshotFromCacheRef.current) {
                    console.warn(
                      '[Rinse Sync] Listen/channel transient hiccup; cached state remains valid:',
                      code || cleanMsg
                    );
                    return;
                  }
                  setFirestoreStatus('error');
                  setFirestoreStatusMessage(
                    `Cloud sync offline${code ? ` (${code})` : ''} — saved locally; click Sync Now to reconnect.`
                  );
                  return;
                }
                setFirestoreStatus('error');
                setFirestoreStatusMessage(`Sync failed${code ? ` (${code})` : ''}: ${cleanMsg}`);
                showToastRef.current(`Cloud sync failed${code ? ` (${code})` : ''}: ${cleanMsg}`, 'error');
              },
            })
          );
        };
        attachSnapshotListenerOnceRef.current = attachSnapshotListenerOnce;

        // 1b. CACHE-FIRST READING (persistentLocalCache) + IndexedDB outbox restore:
        // Read workspace state from IndexedDB cache FIRST, then attach exactly ONE onSnapshot listener.
        const [cached, recoverableOutbox] = await Promise.all([
          fetchRinseStateFromCache({
            user: firebaseUser,
            workspace: access.context,
          }),
          loadAllRecoverableOutboxRecords(),
        ]);
        if (cancelled) return;

        // If there are unsynced edits in the IndexedDB outbox (own tab, legacy key, or orphaned closed tabs),
        // merge EVERY recovered record onto the current server state (never replace state blindly) and upload.
        if (recoverableOutbox.entries.length > 0) {
          pendingRecoveredOutboxKeysRef.current = Array.from(
            new Set([
              ...pendingRecoveredOutboxKeysRef.current,
              ...recoverableOutbox.recoverableKeys,
            ])
          );

          let serverSnapshot: {
            state: ErpState;
            syncRevision: number;
            docIds: string[];
            sectionHashes: Record<string, string>;
            sectionTotalChunks?: Record<string, number>;
            businessJson: string;
            isComplete?: boolean;
            sectionFieldCounts?: SectionFieldCounts;
          } | null = null;
          let serverConfirmedEmpty = false;

          if (!sessionQuotaExhaustedRef.current && !isSessionQuotaExhausted()) {
            try {
              const serverRes = await fetchRinseStateFromServer({
                user: firebaseUser,
                workspace: access.context,
                timeoutMs: 5_000,
              });
              if (cancelled) return;
              if (serverRes.status === 'data') {
                if (serverRes.snapshot.isComplete !== false) {
                  serverSnapshot = serverRes.snapshot;
                } else {
                  console.warn(
                    '[Rinse Sync] Outbox restore blocked: server returned partial sections',
                    serverRes.snapshot.missingSections,
                    serverRes.snapshot.incompleteSections
                  );
                }
              } else {
                serverConfirmedEmpty = true;
              }
            } catch (restoreFetchErr) {
              if (cancelled) return;
              if (isFirestoreQuotaError(restoreFetchErr)) {
                tripQuotaExhausted('outbox-restore-fetch', restoreFetchErr);
              } else {
                console.warn(
                  '[Rinse Sync] Could not fetch server state while restoring outbox; merging onto local cache and keeping outbox records:',
                  extractFirestoreErrorCode(restoreFetchErr),
                  restoreFetchErr
                );
              }
            }
          }

          const baseSnapshot = serverSnapshot || cached;
          let currentMerged = baseSnapshot ? baseSnapshot.state : INITIAL_ERP_STATE;
          let currentHashes = baseSnapshot
            ? baseSnapshot.sectionHashes
            : computeSectionHashes(INITIAL_ERP_STATE);
          const allRecoveredOps: PendingSyncOperation[] = [];
          const allRecoveredRenames: IdRenameEntry[] = [];
          const allRecoveredAuditEvents: BlackBoxEvent[] = [];
          let maxSavedAtMs = 0;
          let maxBaselineRev = baseSnapshot ? baseSnapshot.syncRevision : 0;

          for (const entry of recoverableOutbox.entries) {
            const rec = entry.record;
            if (!rec?.state) continue;
            const mergeResult = mergeRemoteWithOfflineLocal({
              remoteState: currentMerged,
              remoteSectionHashes: currentHashes,
              localState: rec.state,
              baselineSectionHashes: rec.baselineSectionHashes || {},
              pendingOps: rec.pendingOps || [],
            });
            currentMerged = mergeResult.mergedState;
            currentHashes = computeSectionHashes(currentMerged);
            if (mergeResult.idRenames.length > 0) {
              allRecoveredRenames.push(...mergeResult.idRenames);
            }
            if (Array.isArray(rec.pendingOps) && rec.pendingOps.length > 0) {
              allRecoveredOps.push(...rec.pendingOps);
            }
            if (Array.isArray(rec.pendingAuditEvents) && rec.pendingAuditEvents.length > 0) {
              allRecoveredAuditEvents.push(...rec.pendingAuditEvents);
            }
            if (typeof rec.savedAtMs === 'number' && rec.savedAtMs > maxSavedAtMs) {
              maxSavedAtMs = rec.savedAtMs;
            }
            if (typeof rec.baselineRevision === 'number' && rec.baselineRevision > maxBaselineRev) {
              maxBaselineRev = rec.baselineRevision;
            }
          }
          if (allRecoveredAuditEvents.length > 0) {
            updatePendingAuditEvents(
              dedupePendingAuditEvents(pendingAuditEventsRef.current, allRecoveredAuditEvents)
            );
          }
          if (allRecoveredRenames.length > 0) {
            showToast(
              `Renumbered duplicate offline ID(s) so all records were kept: ${allRecoveredRenames
                .slice(0, 3)
                .map((r) => `${r.oldId} -> ${r.newId}`)
                .join(', ')}${allRecoveredRenames.length > 3 ? ` (+${allRecoveredRenames.length - 3} more)` : ''}.`,
              'warning'
            );
          }

          const mergedHash = computeBusinessStateHash(currentMerged);
          const alreadyMatchesServer =
            pendingAuditEventsRef.current.length === 0 &&
            Boolean(
              (serverSnapshot && mergedHash === serverSnapshot.businessJson) ||
                (serverConfirmedEmpty && mergedHash === computeBusinessStateHash(INITIAL_ERP_STATE))
            );

          isApplyingRemoteSnapshotRef.current = true;
          try {
            if (serverSnapshot) {
              lastSnapshotFromCacheRef.current = false;
              allSectionsLoadedFromServerRef.current = true;
              serverConfirmedEmptyDatabaseRef.current = false;
              setAllSectionsLoadedFromServer(true);
              lastServerSectionCountsRef.current =
                serverSnapshot.sectionFieldCounts ||
                extractSectionFieldCountsFromState(serverSnapshot.state);
              firestoreDocIdsRef.current = serverSnapshot.docIds;
              lastSyncedJsonRef.current = serverSnapshot.businessJson;
              lastSyncedDocsRef.current = serverSnapshot.sectionHashes;
              lastSyncedTotalChunksRef.current = serverSnapshot.sectionTotalChunks || {};
              remoteSyncRevisionRef.current = Math.max(
                remoteSyncRevisionRef.current,
                serverSnapshot.syncRevision
              );
              syncedRevisionRef.current = serverSnapshot.syncRevision;
              localEditBaseRevisionRef.current = serverSnapshot.syncRevision;
            } else if (serverConfirmedEmpty) {
              lastSnapshotFromCacheRef.current = false;
              serverConfirmedEmptyDatabaseRef.current = true;
              allSectionsLoadedFromServerRef.current = false;
              setAllSectionsLoadedFromServer(false);
              lastServerSectionCountsRef.current = {};
              const emptySerialized = serializeStateSectionHashes(INITIAL_ERP_STATE);
              lastSyncedJsonRef.current = emptySerialized.businessJson;
              lastSyncedDocsRef.current = emptySerialized.sectionHashes;
              lastSyncedTotalChunksRef.current = emptySerialized.sectionTotalChunks;
              remoteSyncRevisionRef.current = 0;
              syncedRevisionRef.current = 0;
              localEditBaseRevisionRef.current = 0;
            } else if (cached) {
              firestoreDocIdsRef.current = cached.docIds;
              lastSyncedJsonRef.current = cached.businessJson;
              lastSyncedDocsRef.current = cached.sectionHashes;
              lastSyncedTotalChunksRef.current = cached.sectionTotalChunks || {};
              remoteSyncRevisionRef.current = Math.max(
                remoteSyncRevisionRef.current,
                cached.syncRevision
              );
              syncedRevisionRef.current = Math.max(syncedRevisionRef.current, cached.syncRevision);
              localEditBaseRevisionRef.current = Math.max(
                localEditBaseRevisionRef.current,
                maxBaselineRev
              );
            } else {
              const firstWithBase = recoverableOutbox.entries.find(
                (e) =>
                  e.record?.baselineBusinessJson ||
                  Object.keys(e.record?.baselineSectionHashes || {}).length > 0
              )?.record;
              if (firstWithBase?.baselineBusinessJson) {
                lastSyncedJsonRef.current = firstWithBase.baselineBusinessJson;
              }
              if (firstWithBase && Object.keys(firstWithBase.baselineSectionHashes || {}).length > 0) {
                lastSyncedDocsRef.current = firstWithBase.baselineSectionHashes;
                const derivedCounts: Record<string, number> = {};
                for (const docId of Object.keys(firstWithBase.baselineSectionHashes)) {
                  const sep = docId.indexOf('__');
                  const sec = sep >= 0 ? docId.slice(0, sep) : docId;
                  const idx = sep >= 0 ? Number(docId.slice(sep + 2)) : 0;
                  const count = Number.isFinite(idx) && idx >= 0 ? idx + 1 : 1;
                  derivedCounts[sec] = Math.max(derivedCounts[sec] || 0, count);
                }
                lastSyncedTotalChunksRef.current = derivedCounts;
              }
              syncedRevisionRef.current = Math.max(syncedRevisionRef.current, maxBaselineRev);
              localEditBaseRevisionRef.current = Math.max(
                localEditBaseRevisionRef.current,
                maxBaselineRev
              );
            }

            isRemoteUpdateRef.current = true;
            latestStateRef.current = currentMerged;
            setState(currentMerged);
            setLoadedFromServer(true);

            if (maxSavedAtMs > 0) {
              lastLocalEditAtMsRef.current = Math.max(lastLocalEditAtMsRef.current, maxSavedAtMs);
            }

            if (alreadyMatchesServer) {
              const keysToClear = pendingRecoveredOutboxKeysRef.current;
              const cleared = await clearQueuedStateFromIndexedDB({
                expectedGeneration: getCurrentOutboxGeneration(),
                ...(keysToClear.length > 0 ? { recoveredKeysToClear: keysToClear } : {}),
              });
              if (cleared) {
                pendingRecoveredOutboxKeysRef.current = [];
                hasIndexedDbOutboxRef.current = false;
                hasLocalDirtyChangesRef.current = false;
                dirtyForFirestoreRef.current = false;
                setLocalPending(false);
                serverConfirmedOnceRef.current = true;
                setServerConfirmed(true);
                setFirestoreStatus('synced');
                setFirestoreStatusMessage('All changes confirmed in Firestore');
              } else {
                hasIndexedDbOutboxRef.current = true;
                hasLocalDirtyChangesRef.current = true;
                dirtyForFirestoreRef.current = true;
                setLocalPending(true);
                serverConfirmedOnceRef.current = false;
                setServerConfirmed(false);
                setFirestoreStatus('connecting');
                setFirestoreStatusMessage('Pending sync... newer local edits protected');
              }
            } else {
              hasIndexedDbOutboxRef.current = true;
              hasLocalDirtyChangesRef.current = true;
              dirtyForFirestoreRef.current = true;
              setLocalPending(true);
              serverConfirmedOnceRef.current = false;
              setServerConfirmed(false);
              if (allRecoveredOps.length > 0) {
                const dedupedOps: PendingSyncOperation[] = [];
                const seenIds = new Set<string>();
                for (const op of allRecoveredOps) {
                  if (op?.id && !seenIds.has(op.id)) {
                    seenIds.add(op.id);
                    dedupedOps.push(op);
                  }
                }
                if (dedupedOps.length > 0) {
                  setPendingQueue(dedupedOps);
                }
              }
              if (sessionQuotaExhaustedRef.current || isSessionQuotaExhausted()) {
                setFirestoreStatus('error');
                setFirestoreStatusMessage(QUOTA_EXHAUSTED_BANNER_MESSAGE);
              } else {
                setFirestoreStatus('connecting');
                setFirestoreStatusMessage(
                  serverSnapshot || serverConfirmedEmpty
                    ? 'Merged local outbox with server — uploading...'
                    : 'Pending sync... unsynced local edits merged & kept safe'
                );
              }
            }
          } finally {
            isApplyingRemoteSnapshotRef.current = false;
          }

          const scheduleRestoreUploadRetry = () => {
            if (
              cancelled ||
              typeof window === 'undefined' ||
              restoreRetryTimerRef.current !== null ||
              sessionQuotaExhaustedRef.current ||
              isSessionQuotaExhausted() ||
              (typeof navigator !== 'undefined' && navigator.onLine === false)
            ) {
              return;
            }
            const delayMs = computeBoundedRestoreBackoffMs(restoreRetryAttemptRef.current);
            if (delayMs === null) {
              // Max bounded restore retries reached; stay safely queued in IndexedDB until online/manual retry
              return;
            }
            restoreRetryAttemptRef.current += 1;
            setSyncNextRetryAt(Date.now() + delayMs);
            restoreRetryTimerRef.current = window.setTimeout(() => {
              restoreRetryTimerRef.current = null;
              setSyncNextRetryAt(null);
              if (
                cancelled ||
                sessionQuotaExhaustedRef.current ||
                isSessionQuotaExhausted() ||
                (typeof navigator !== 'undefined' && navigator.onLine === false) ||
                !restoreUploadFailedRef.current
              ) {
                return;
              }
              void (async () => {
                if (!serverSnapshot && !serverConfirmedEmpty) {
                  await startFirestoreSync();
                  return;
                }
                await flushPendingSyncQueueRef.current?.(latestStateRef.current, {
                  reason: 'outbox-restore-retry',
                  forceAll: restoreForceAllRef.current,
                });
                if (
                  pendingRecoveredOutboxKeysRef.current.length === 0 &&
                  !dirtyForFirestoreRef.current
                ) {
                  restoreUploadFailedRef.current = false;
                  restoreForceAllRef.current = false;
                  restoreRetryAttemptRef.current = 0;
                } else {
                  scheduleRestoreUploadRetry();
                }
              })();
            }, delayMs);
          };

          if (alreadyMatchesServer) {
            restoreUploadFailedRef.current = false;
            restoreForceAllRef.current = false;
            restoreRetryAttemptRef.current = 0;
            if (restoreRetryTimerRef.current !== null && typeof window !== 'undefined') {
              window.clearTimeout(restoreRetryTimerRef.current);
              restoreRetryTimerRef.current = null;
            }
          } else if (
            (serverSnapshot || serverConfirmedEmpty) &&
            !sessionQuotaExhaustedRef.current &&
            !isSessionQuotaExhausted() &&
            (typeof navigator === 'undefined' || navigator.onLine !== false)
          ) {
            restoreForceAllRef.current = serverConfirmedEmpty;
            await flushPendingSyncQueueRef.current?.(currentMerged, {
              reason: 'outbox-restore-merge',
              forceAll: serverConfirmedEmpty,
            });
            if (
              pendingRecoveredOutboxKeysRef.current.length === 0 &&
              !dirtyForFirestoreRef.current
            ) {
              restoreUploadFailedRef.current = false;
              restoreForceAllRef.current = false;
              restoreRetryAttemptRef.current = 0;
            } else {
              restoreUploadFailedRef.current = true;
              scheduleRestoreUploadRetry();
            }
          } else if (!alreadyMatchesServer) {
            restoreUploadFailedRef.current = true;
            restoreForceAllRef.current = serverConfirmedEmpty;
            scheduleRestoreUploadRetry();
          }
          // Attach exactly ONE live onSnapshot listener after outbox restore completes
          attachSnapshotListenerOnce();
          return;
        }

        if (cached && !forceServer) {
          isApplyingRemoteSnapshotRef.current = true;
          try {
            // Cached data is NOT yet server-confirmed: keep serverConfirmed = false and show Pending sync
            lastSnapshotFromCacheRef.current = true;
            firestoreDocIdsRef.current = cached.docIds;
            lastSyncedJsonRef.current = cached.businessJson;
            lastSyncedDocsRef.current = cached.sectionHashes;
            lastSyncedTotalChunksRef.current = cached.sectionTotalChunks || {};
            remoteSyncRevisionRef.current = Math.max(remoteSyncRevisionRef.current, cached.syncRevision);
            syncedRevisionRef.current = Math.max(syncedRevisionRef.current, cached.syncRevision);
            if (
              !hasIndexedDbOutboxRef.current &&
              !hasQueuedOutboxInMemory() &&
              !hasLocalDirtyChangesRef.current &&
              !dirtyForFirestoreRef.current
            ) {
              isRemoteUpdateRef.current = true;
              latestStateRef.current = cached.state;
              setState(cached.state);
            }
            setLoadedFromServer(true);
            serverConfirmedOnceRef.current = false;
            setServerConfirmed(false);
            if (sessionQuotaExhaustedRef.current || isSessionQuotaExhausted()) {
              setFirestoreStatus('error');
              setFirestoreStatusMessage(QUOTA_EXHAUSTED_BANNER_MESSAGE);
            } else {
              setFirestoreStatus('connecting');
              setFirestoreStatusMessage('Loaded from local cache — click Sync Now to confirm with server');
              setSyncErrorDismissed(false);
            }
          } finally {
            isApplyingRemoteSnapshotRef.current = false;
          }
          // Attach exactly ONE live onSnapshot listener after showing cached data
          attachSnapshotListenerOnce();
          return;
        }

        // If quota is exhausted, stop here and stay on cached/offline data with zero server calls
        if (sessionQuotaExhaustedRef.current || isSessionQuotaExhausted()) {
          tripQuotaExhausted('startup-cache-empty-quota-exhausted');
          return;
        }

        // Cache is empty (or user explicitly requested a server refresh): perform ONE server fetch
        let serverFetchSucceeded = false;
        try {
          const res = await fetchRinseStateFromServer({
            user: firebaseUser,
            workspace: access.context,
            timeoutMs: 4_000,
          });
          if (cancelled) return;
          serverFetchSucceeded = true;
          if (res.status === 'data') {
            applyRemoteSnapshot(res.snapshot);
          } else {
            handleEmptyState({ fromCache: false });
          }
        } catch (fetchErr) {
          if (cancelled) return;
          const code = extractFirestoreErrorCode(fetchErr);
          const cleanMsg = formatFirestoreErrorMessage(fetchErr);
          if (isFirestoreQuotaError(fetchErr)) {
            tripQuotaExhausted('fetchRinseStateFromServer', fetchErr);
            return;
          }
          console.warn('[Rinse Sync] One-shot server fetch failed:', code, cleanMsg, fetchErr);
          setSyncDiagnostics(recordSyncError(cleanMsg, code));
          setFirestoreStatus('error');
          setFirestoreStatusMessage(
            isTransientOfflineFirestoreError(fetchErr)
              ? `Cloud sync timed out${code ? ` (${code})` : ''} — working in offline mode.`
              : `Sync failed${code ? ` (${code})` : ''}: ${cleanMsg}`
          );
        }

        // Attach exactly ONE live onSnapshot listener when initial server load succeeded & quota is healthy
        if (serverFetchSucceeded) {
          attachSnapshotListenerOnce();
        }
      } catch (err) {
        if (cancelled) return;
        const wrapped = err instanceof Error ? err : new Error(String(err));
        const code = extractFirestoreErrorCode(wrapped);
        const cleanMsg = formatFirestoreErrorMessage(wrapped);
        console.error('[Rinse Sync] Startup error:', code, cleanMsg, wrapped);
        setSyncDiagnostics(recordSyncError(cleanMsg, code));
        setSyncErrorDismissed(false);

        if (isFirestoreQuotaError(wrapped)) {
          tripQuotaExhausted('startup', wrapped);
          return;
        }
        if (isTransientOfflineFirestoreError(wrapped)) {
          setFirestoreStatus('error');
          setFirestoreStatusMessage(
            `Cloud sync offline${code ? ` (${code})` : ''} — saved locally; retrying automatically.`
          );
          scheduleRetry(false);
          return;
        }
        setFirestoreStatus('error');
        setFirestoreStatusMessage(`Sync failed${code ? ` (${code})` : ''}: ${cleanMsg}`);
        showToastRef.current(`Cloud sync failed${code ? ` (${code})` : ''}: ${cleanMsg}`, 'error');
      }
    };

    startFirestoreSyncRef.current = startFirestoreSync;

    const handleOnline = () => {
      if (cancelled || sessionQuotaExhaustedRef.current || isSessionQuotaExhausted()) {
        return;
      }
      startupAttempt = 0;
      syncBackoffAttemptRef.current = 0;
      restoreRetryAttemptRef.current = 0;
      setSyncNextRetryAt(null);
      if (retryTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (syncRetryTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(syncRetryTimerRef.current);
        syncRetryTimerRef.current = null;
      }
      if (restoreRetryTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(restoreRetryTimerRef.current);
        restoreRetryTimerRef.current = null;
      }

      const hasPendingEdits =
        hasIndexedDbOutboxRef.current ||
        hasQueuedOutboxInMemory() ||
        pendingRecoveredOutboxKeysRef.current.length > 0 ||
        saveTimerRef.current !== null ||
        isDebouncePendingRef.current ||
        hasLocalDirtyChangesRef.current ||
        dirtyForFirestoreRef.current ||
        hasLocalPendingChangesRef.current ||
        pendingFollowupFlushRef.current ||
        loadPendingQueue().length > 0;

      const plan = planReconnectActions({
        hasLastSyncedJson: Boolean(lastSyncedJsonRef.current),
        hasListenerAttached: listenerGuardRef.current.isAttached(),
        hasPendingEdits,
        hasFailedRestoreUpload: restoreUploadFailedRef.current,
        isQuotaExhausted: sessionQuotaExhaustedRef.current || isSessionQuotaExhausted(),
        isFlushing: isFlushingQueueRef.current,
      });

      if (plan.shouldStartStartupSync) {
        void startFirestoreSync();
        return;
      }

      if (plan.shouldAttachListener) {
        attachSnapshotListenerOnceRef.current?.();
      }

      if (plan.shouldRetryRestoreUpload || plan.shouldFlushPending) {
        if (saveTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        isDebouncePendingRef.current = false;
        setIsDebouncingLocal(false);
        hasLocalDirtyChangesRef.current = true;
        dirtyForFirestoreRef.current = true;
        const reason = plan.shouldRetryRestoreUpload ? 'online-restore-retry' : 'online-reconnect';
        const forceAll = plan.shouldRetryRestoreUpload ? restoreForceAllRef.current : false;
        void (async () => {
          await flushPendingSyncQueueRef.current?.(latestStateRef.current, { reason, forceAll });
          if (plan.shouldRetryRestoreUpload) {
            if (
              pendingRecoveredOutboxKeysRef.current.length === 0 &&
              !dirtyForFirestoreRef.current
            ) {
              restoreUploadFailedRef.current = false;
              restoreForceAllRef.current = false;
              restoreRetryAttemptRef.current = 0;
            } else if (
              !cancelled &&
              !sessionQuotaExhaustedRef.current &&
              !isSessionQuotaExhausted() &&
              (typeof navigator === 'undefined' || navigator.onLine !== false)
            ) {
              const delayMs = computeBoundedRestoreBackoffMs(restoreRetryAttemptRef.current);
              if (delayMs !== null && restoreRetryTimerRef.current === null && typeof window !== 'undefined') {
                restoreRetryAttemptRef.current += 1;
                setSyncNextRetryAt(Date.now() + delayMs);
                restoreRetryTimerRef.current = window.setTimeout(() => {
                  restoreRetryTimerRef.current = null;
                  setSyncNextRetryAt(null);
                  if (
                    !cancelled &&
                    !sessionQuotaExhaustedRef.current &&
                    !isSessionQuotaExhausted() &&
                    restoreUploadFailedRef.current
                  ) {
                    void flushPendingSyncQueueRef.current?.(latestStateRef.current, {
                      reason: 'outbox-restore-retry',
                      forceAll: restoreForceAllRef.current,
                    });
                  }
                }, delayMs);
              }
            }
          }
        })();
      }
    };

    const handleOffline = () => {
      if (restoreRetryTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(restoreRetryTimerRef.current);
        restoreRetryTimerRef.current = null;
      }
      if (!cancelled && !sessionQuotaExhaustedRef.current) {
        setFirestoreStatus('error');
        setFirestoreStatusMessage('Browser offline — changes saved locally until reconnected.');
        setPendingQueue(
          markQueueStatus('paused', { errorMessage: 'Browser offline — waiting for connection.' })
        );
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);
    }

    // Idempotent startup guard: avoid duplicate startup reads/writes on React StrictMode double-mounts or reconnects
    if (startupSyncStartedUidRef.current !== firebaseUser.uid || !lastSyncedJsonRef.current) {
      startupSyncStartedUidRef.current = firebaseUser.uid;
      void startFirestoreSync();
    }

    return () => {
      cancelled = true;
      startFirestoreSyncRef.current = null;
      attachSnapshotListenerOnceRef.current = null;
      if (retryTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(retryTimer);
      }
      if (restoreRetryTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(restoreRetryTimerRef.current);
        restoreRetryTimerRef.current = null;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
      }
      listenerGuardRef.current.detach();
      unsubscribeActiveRinseStateListener();
    };
  }, [firebaseAuthReady, firebaseUser?.uid, tripQuotaExhausted]);

  // Cleanup any pending debounced sync or backoff timers on unmount
  useEffect(() => {
    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (syncRetryTimerRef.current) {
        window.clearTimeout(syncRetryTimerRef.current);
        syncRetryTimerRef.current = null;
      }
    };
  }, []);

  const scheduleQueueBackoffRetry = useCallback((isQuota: boolean) => {
    if (
      typeof window === 'undefined' ||
      syncRetryTimerRef.current !== null ||
      isQuota ||
      sessionQuotaExhaustedRef.current ||
      isSessionQuotaExhausted() ||
      syncBackoffAttemptRef.current >= 1
    ) {
      return;
    }
    const delayMs = computeNextRetryDelayMs(syncBackoffAttemptRef.current, false);
    syncBackoffAttemptRef.current += 1;
    setSyncNextRetryAt(Date.now() + delayMs);
    syncRetryTimerRef.current = window.setTimeout(() => {
      syncRetryTimerRef.current = null;
      setSyncNextRetryAt(null);
      if (
        !sessionQuotaExhaustedRef.current &&
        !isSessionQuotaExhausted() &&
        flushPendingSyncQueueRef.current
      ) {
        void flushPendingSyncQueueRef.current(latestStateRef.current);
      }
    }, delayMs);
  }, []);

  // Resilient queue flusher strictly gated on real user changes & normalized hash diffs
  const flushPendingSyncQueue = useCallback(
    async (
      explicitState?: ErpState,
      opts?: { manual?: boolean; forceAll?: boolean; reason?: string }
    ) => {
      // Strictly never write while hydrating a remote Firestore snapshot
      if (isApplyingRemoteSnapshotRef.current) {
        return;
      }

      const manual = Boolean(opts?.manual);
      const forceAll = Boolean(opts?.forceAll || restoreForceAllRef.current);

      // If daily quota is exhausted for this session, skip automatic writes completely (no retry storm)
      if (!manual && (sessionQuotaExhaustedRef.current || isSessionQuotaExhausted())) {
        setFirestoreStatus('error');
        setFirestoreStatusMessage(QUOTA_EXHAUSTED_BANNER_MESSAGE);
        return;
      }

      // Always prefer latestStateRef.current so queued edits made while syncing are never overwritten by a stale snapshot
      const targetState = latestStateRef.current || explicitState;
      const writeReason = opts?.reason || (manual ? 'manual-sync' : lastWriteReasonRef.current || 'user-edit');

      // Gate all automatic saves behind hasLocalDirtyChangesRef — never write on mount, login, tab switch, or snapshot refresh
      if (!manual && !forceAll && !hasLocalDirtyChangesRef.current) {
        return;
      }

      const queuedOps = loadPendingQueue();
      const pendingAuditsSnapshot = pendingAuditEventsRef.current;
      const hasPendingAudits = pendingAuditsSnapshot.length > 0;
      const currentHash = computeBusinessStateHash(targetState);
      const hasHashDiff =
        forceAll ||
        (Boolean(lastSyncedJsonRef.current) && currentHash !== lastSyncedJsonRef.current) ||
        (hasLocalDirtyChangesRef.current && queuedOps.length > 0) ||
        hasPendingAudits;

      // If local data equals confirmed server data, no pending audit entries exist, and nothing is in flight, clear pending flags & outbox
      if (
        !forceAll &&
        !hasPendingAudits &&
        Boolean(lastSyncedJsonRef.current) &&
        currentHash === lastSyncedJsonRef.current
      ) {
        const canClear = canClearStuckPendingState({
          localBusinessJson: currentHash,
          lastSyncedJson: lastSyncedJsonRef.current,
          serverConfirmedOnce: serverConfirmedOnceRef.current,
          lastSnapshotFromCache: lastSnapshotFromCacheRef.current,
          isFlushingInFlight: isFlushingQueueRef.current,
          hasActiveDebounceTimer: saveTimerRef.current !== null,
          isDebouncePending: isDebouncePendingRef.current,
          pendingFollowupFlush: pendingFollowupFlushRef.current,
          hasPendingAuditEvents: hasPendingAudits,
        });
        if (!canClear && (hasIndexedDbOutboxRef.current || hasQueuedOutboxInMemory())) {
          if (manual) {
            showToast('Verifying pending local outbox with Firestore...');
          }
          return;
        }
        if (hasIndexedDbOutboxRef.current || hasQueuedOutboxInMemory() || pendingRecoveredOutboxKeysRef.current.length > 0) {
          const keysToClear = pendingRecoveredOutboxKeysRef.current;
          const cleared = await clearQueuedStateFromIndexedDB({
            expectedGeneration: getCurrentOutboxGeneration(),
            ...(keysToClear.length > 0 ? { recoveredKeysToClear: keysToClear } : {}),
          });
          if (!cleared) {
            hasIndexedDbOutboxRef.current = true;
            dirtyForFirestoreRef.current = true;
            setLocalPending(true);
            pendingFollowupFlushRef.current = true;
            return;
          }
          pendingRecoveredOutboxKeysRef.current = [];
          hasIndexedDbOutboxRef.current = false;
        }
        hasLocalDirtyChangesRef.current = false;
        dirtyForFirestoreRef.current = false;
        pendingFollowupFlushRef.current = false;
        isDebouncePendingRef.current = false;
        setIsDebouncingLocal(false);
        setLocalPending(false);
        setPendingQueue(
          clearConfirmedQueue({
            confirmedState: targetState,
            confirmedRevision: syncedRevisionRef.current,
            confirmedBusinessJson: lastSyncedJsonRef.current,
            confirmedSectionHashes: lastSyncedDocsRef.current,
          })
        );
        if (serverConfirmedOnceRef.current && !lastSnapshotFromCacheRef.current) {
          setServerConfirmed(true);
          setFirestoreStatus('synced');
          setFirestoreStatusMessage('All changes confirmed in Firestore');
          setSyncErrorDismissed(false);
        }
        if (manual) {
          showToast('Already up to date with Firestore (no changed data to write).');
        }
        return;
      }

      // Fast path: business state already matches server, ONLY device-only audit entries need uploading to rinse_audit
      if (
        !forceAll &&
        hasPendingAudits &&
        Boolean(lastSyncedJsonRef.current) &&
        currentHash === lastSyncedJsonRef.current &&
        !isFlushingQueueRef.current &&
        firebaseUserRef.current &&
        workspaceContextRef.current &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        if (saveTimerRef.current !== null && typeof window !== 'undefined') {
          window.clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
        }
        isFlushingQueueRef.current = true;
        isDebouncePendingRef.current = false;
        setIsDebouncingLocal(false);
        setIsSyncWriting(true);
        const auditWriteGen = getCurrentOutboxGeneration();
        try {
          const auditRes = await withWriteTimeout(
            uploadPendingAuditEvents({
              events: pendingAuditsSnapshot,
              user: firebaseUserRef.current,
              workspace: workspaceContextRef.current,
              reason: 'audit-only-upload',
            }),
            12_000
          );
          if (auditRes.quotaExhausted) {
            tripQuotaExhausted('uploadPendingAuditEvents-quota');
            return;
          }
          const remainingAudits = removeConfirmedAuditEvents(
            pendingAuditEventsRef.current,
            auditRes.confirmedAuditEventIds
          );
          updatePendingAuditEvents(remainingAudits);
          if (remainingAudits.length === 0 && getCurrentOutboxGeneration() <= auditWriteGen) {
            const keysToClear = pendingRecoveredOutboxKeysRef.current;
            const cleared = await clearQueuedStateFromIndexedDB({
              expectedGeneration: auditWriteGen,
              ...(keysToClear.length > 0 ? { recoveredKeysToClear: keysToClear } : {}),
            });
            if (cleared) {
              pendingRecoveredOutboxKeysRef.current = [];
              hasIndexedDbOutboxRef.current = false;
              hasLocalDirtyChangesRef.current = false;
              dirtyForFirestoreRef.current = false;
              setLocalPending(false);
              serverConfirmedOnceRef.current = true;
              setServerConfirmed(true);
              setFirestoreStatus('synced');
              setFirestoreStatusMessage('All changes & audit entries confirmed in Firestore');
            }
          }
          if (manual) {
            showToast(`Uploaded ${auditRes.writtenCount} audit entr${auditRes.writtenCount === 1 ? 'y' : 'ies'} to rinse_audit.`);
          }
        } catch (auditErr) {
          const wrapped = auditErr instanceof Error ? auditErr : new Error(String(auditErr));
          if (isQuotaExhaustedError(wrapped)) {
            tripQuotaExhausted('uploadPendingAuditEvents', wrapped);
          }
          // Keep unconfirmed audit entries safely in IndexedDB outbox
          void saveQueuedStateToIndexedDB({
            state: latestStateRef.current,
            savedAt: new Date().toISOString(),
            savedAtMs: Date.now(),
            generation: getCurrentOutboxGeneration(),
            baselineRevision: syncedRevisionRef.current,
            baselineBusinessJson: lastSyncedJsonRef.current,
            baselineSectionHashes: lastSyncedDocsRef.current,
            pendingOps: loadPendingQueue(),
            pendingAuditEvents: pendingAuditEventsRef.current,
          });
        } finally {
          isFlushingQueueRef.current = false;
          setIsSyncWriting(false);
        }
        return;
      }

      if (isFlushingQueueRef.current) {
        // Never drop edits made while a sync is in flight — queue a follow-up flush for the finally block
        if (hasLocalDirtyChangesRef.current && hasHashDiff) {
          pendingFollowupFlushRef.current = true;
          dirtyForFirestoreRef.current = true;
          setLocalPending(true);
        }
        if (manual) {
          showToast('Saving in progress — latest changes will commit right after.');
        }
        return;
      }

      if (manual && syncRetryTimerRef.current) {
        window.clearTimeout(syncRetryTimerRef.current);
        syncRetryTimerRef.current = null;
        setSyncNextRetryAt(null);
        syncBackoffAttemptRef.current = 0;
      }

      const activeFbUser = firebaseUserRef.current;
      const activeWs = workspaceContextRef.current;

      if (isMaintenanceEffectivelyActive(maintenanceControlRef.current) && !devSessionRef.current) {
        return;
      }

      if (!activeFbUser) return;

      if (!activeWs) {
        if (hasHashDiff || dirtyForFirestoreRef.current || hasLocalPendingChangesRef.current) {
          pendingFollowupFlushRef.current = true;
          dirtyForFirestoreRef.current = true;
          setLocalPending(true);
        }
        if (manual && startFirestoreSyncRef.current) {
          await startFirestoreSyncRef.current();
        }
        return;
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (hasHashDiff || dirtyForFirestoreRef.current) {
          dirtyForFirestoreRef.current = true;
          setLocalPending(true);
        }
        setFirestoreStatus('error');
        setFirestoreStatusMessage('Browser offline — changes saved locally; waiting to reconnect.');
        setPendingQueue(
          markQueueStatus('paused', { errorMessage: 'Browser offline — waiting for connection.' })
        );
        if (manual) {
          showToast('Offline: your changes are saved safely in the browser and will sync when online.');
        }
        return;
      }

      if (!hasHashDiff && firestoreDocIdsRef.current.length > 0) {
        if (
          lastSnapshotFromCacheRef.current ||
          !serverConfirmedOnceRef.current ||
          hasIndexedDbOutboxRef.current ||
          hasQueuedOutboxInMemory()
        ) {
          setFirestoreStatus('connecting');
          setFirestoreStatusMessage('Pending sync... waiting for server confirmation');
          return;
        }
        pendingFollowupFlushRef.current = false;
        dirtyForFirestoreRef.current = false;
        isDebouncePendingRef.current = false;
        setIsDebouncingLocal(false);
        setLocalPending(false);
        setFirestoreStatus('synced');
        setFirestoreStatusMessage('All changes confirmed in Firestore');
        setSyncErrorDismissed(false);
        if (manual) {
          showToast('Already up to date with Firestore (no pending changes).');
        }
        return;
      }

      const localBaseRev = syncedRevisionRef.current;
      const remoteRev = remoteSyncRevisionRef.current;
      const nextRev = localBaseRev + 1;

      if (!forceAll && (remoteRev > localBaseRev || remoteRev >= nextRev)) {
        pendingFollowupFlushRef.current = true;
        setLocalPending(true);
        if (manual && startFirestoreSyncRef.current) {
          await startFirestoreSyncRef.current();
        } else {
          setFirestoreStatus('connecting');
          setFirestoreStatusMessage('Reconciling newer cloud revision before saving local edits...');
        }
        return;
      }

      const safetyCheck = evaluateCloudWriteSafety({
        allSectionsLoadedFromServer: allSectionsLoadedFromServerRef.current,
        serverConfirmedEmptyDatabase: serverConfirmedEmptyDatabaseRef.current,
        allowFirstMigrationOrRestoreOnEmptyDb: forceAll,
        nextState: targetState,
        previousCounts:
          Object.keys(lastServerSectionCountsRef.current).length > 0
            ? lastServerSectionCountsRef.current
            : undefined,
        isAdmin: activeWs.isAdmin,
        adminConfirmedEmptySections:
          activeWs.isAdmin && adminConfirmedEmptyKeysRef.current.size > 0,
        confirmedEmptyKeys:
          activeWs.isAdmin && adminConfirmedEmptyKeysRef.current.size > 0
            ? adminConfirmedEmptyKeysRef.current
            : undefined,
      });

      if (!safetyCheck.allowed) {
        dirtyForFirestoreRef.current = true;
        setLocalPending(true);
        if (safetyCheck.reason === 'partial-load-blocked') {
          pendingFollowupFlushRef.current = true;
          setFirestoreStatus('connecting');
          setFirestoreStatusMessage(safetyCheck.message);
          if (manual) {
            showToast(safetyCheck.message, 'warning');
            if (startFirestoreSyncRef.current) {
              void startFirestoreSyncRef.current({ forceServer: true });
            }
          }
          return;
        }
        if (safetyCheck.reason === 'empty-state-blocked') {
          setFirestoreStatus('error');
          setFirestoreStatusMessage(safetyCheck.message);
          if (manual) {
            showToast(safetyCheck.message, 'warning');
          }
          return;
        }
        // would-empty-section
        setFirestoreStatus('error');
        setFirestoreStatusMessage(safetyCheck.message);
        if (activeWs.isAdmin && safetyCheck.emptiedSections?.length) {
          setEmptiedSectionConfirm({
            warnings: safetyCheck.emptiedSections,
            pendingState: targetState,
            reason: writeReason,
            forceAll,
          });
        } else {
          showToast(safetyCheck.message, 'error');
        }
        return;
      }

      if (saveTimerRef.current !== null && typeof window !== 'undefined') {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      isFlushingQueueRef.current = true;
      isDebouncePendingRef.current = false;
      setIsDebouncingLocal(false);
      setIsSyncWriting(true);
      setLocalPending(true);
      serverConfirmedOnceRef.current = false;
      setServerConfirmed(false);
      pendingFollowupFlushRef.current = false;
      const writeGeneration = getCurrentOutboxGeneration();
      setPendingQueue(markQueueStatus('syncing'));
      // Always show Syncing state while writing (never show Synced before server writeBatch/setDoc resolves)
      setFirestoreStatus('connecting');
      setFirestoreStatusMessage(
        manual ? 'Syncing queued changes to Firestore...' : 'Syncing changes to Firestore...'
      );

      let skipImmediateFollowup = false;
      try {
        const stampedState: ErpState = {
          ...targetState,
          syncRevision: nextRev,
          lastUpdatedAt: new Date().toISOString(),
          lastUpdatedBy: activeUserNameRef.current,
        };

        const confirmedKeysSnapshot =
          activeWs.isAdmin && adminConfirmedEmptyKeysRef.current.size > 0
            ? Array.from(adminConfirmedEmptyKeysRef.current)
            : undefined;

        const result = await withWriteTimeout(
          saveStateToFirestoreBatch({
            state: stampedState,
            user: activeFbUser,
            workspace: activeWs,
            syncRevision: nextRev,
            localBaseRevision: localBaseRev,
            remoteSyncRevision: remoteRev,
            originClientId: clientIdRef.current,
            knownDocIds: firestoreDocIdsRef.current,
            lastSyncedDocs:
              Object.keys(lastSyncedDocsRef.current).length > 0
                ? lastSyncedDocsRef.current
                : undefined,
            lastSyncedTotalChunks:
              Object.keys(lastSyncedTotalChunksRef.current).length > 0
                ? lastSyncedTotalChunksRef.current
                : undefined,
            lastSyncedJson: lastSyncedJsonRef.current,
            forceAll,
            blackBoxModified: false,
            pendingAuditEvents: pendingAuditsSnapshot,
            reason: writeReason,
            allSectionsLoadedFromServer: allSectionsLoadedFromServerRef.current,
            serverConfirmedEmptyDatabase: serverConfirmedEmptyDatabaseRef.current,
            previousSectionCounts:
              Object.keys(lastServerSectionCountsRef.current).length > 0
                ? lastServerSectionCountsRef.current
                : undefined,
            adminConfirmedEmptySections: Boolean(confirmedKeysSnapshot),
            confirmedEmptyKeys: confirmedKeysSnapshot,
          }),
          12_000
        );

        let effectiveResult = result;
        let effectiveConfirmedRev = nextRev;
        let effectiveTargetState = targetState;
        let confirmedAuditIdsThisFlush: string[] = result.confirmedAuditEventIds || [];

        if (result.abortedReason === 'quota-exhausted') {
          skipImmediateFollowup = true;
          tripQuotaExhausted('saveStateToFirestoreBatch-aborted');
          void saveQueuedStateToIndexedDB({
            state: latestStateRef.current,
            savedAt: new Date().toISOString(),
            savedAtMs: Date.now(),
            generation: getCurrentOutboxGeneration(),
            baselineRevision: localBaseRev,
            baselineBusinessJson: lastSyncedJsonRef.current,
            baselineSectionHashes: lastSyncedDocsRef.current,
            pendingOps: loadPendingQueue(),
            pendingAuditEvents: pendingAuditEventsRef.current,
          });
          return;
        }

        if (result.abortedReason === 'stale-revision') {
          skipImmediateFollowup = true;
          let currentLocalBaseRev = localBaseRev;
          let currentBaselineDocs = lastSyncedDocsRef.current;
          let lastStaleRev = result.remoteRevision ?? remoteRev;
          let confirmedFromMerge: {
            confirmedRev: number;
            docIds: string[];
            sectionHashes: Record<string, string>;
            sectionTotalChunks?: Record<string, number>;
            businessJson: string;
            writtenCount: number;
            mergedState: ErpState;
          } | null = null;
          const maxMergeAttempts = 2;

          for (let attempt = 0; attempt < maxMergeAttempts; attempt += 1) {
            setFirestoreStatus('connecting');
            setFirestoreStatusMessage(
              'Newer cloud revision detected — fetching and merging latest changes...'
            );
            setPendingQueue(
              markQueueStatus('syncing', {
                errorMessage: 'Fetching latest cloud state to merge...',
              })
            );

            const fetchRes = await fetchRinseStateFromServer({
              user: activeFbUser,
              workspace: activeWs,
              timeoutMs: 5_000,
            });

            if (fetchRes.status !== 'data') {
              dirtyForFirestoreRef.current = true;
              hasLocalDirtyChangesRef.current = true;
              setLocalPending(true);
              setFirestoreStatus('error');
              setFirestoreStatusMessage(
                'Newer cloud revision detected, but server state could not be fetched — changes kept locally.'
              );
              setPendingQueue(
                markQueueStatus('paused', {
                  errorMessage: 'Cloud revision conflict; server fetch returned no data.',
                })
              );
              return;
            }

            const latestRemote = fetchRes.snapshot;
            const localToMerge = latestStateRef.current;
            const opsToMerge = loadPendingQueue();
            const mergeOutcome = mergeRemoteWithOfflineLocal({
              remoteState: latestRemote.state,
              remoteSectionHashes: latestRemote.sectionHashes,
              localState: localToMerge,
              baselineSectionHashes: currentBaselineDocs,
              pendingOps: opsToMerge,
            });

            const mergedState = mergeOutcome.mergedState;
            const mergedHash = computeBusinessStateHash(mergedState);
            if (mergeOutcome.idRenames.length > 0) {
              showToast(
                `Renumbered duplicate ID(s) so all records survived: ${mergeOutcome.idRenames
                  .slice(0, 3)
                  .map((r) => `${r.oldId} -> ${r.newId}`)
                  .join(', ')}${mergeOutcome.idRenames.length > 3 ? ` (+${mergeOutcome.idRenames.length - 3} more)` : ''}.`,
                'warning'
              );
            }

            firestoreDocIdsRef.current = latestRemote.docIds;
            lastSyncedDocsRef.current = latestRemote.sectionHashes;
            lastSyncedTotalChunksRef.current = latestRemote.sectionTotalChunks || {};
            lastSyncedJsonRef.current = latestRemote.businessJson;
            remoteSyncRevisionRef.current = Math.max(
              remoteSyncRevisionRef.current,
              latestRemote.syncRevision
            );
            syncedRevisionRef.current = latestRemote.syncRevision;
            localEditBaseRevisionRef.current = latestRemote.syncRevision;
            currentLocalBaseRev = latestRemote.syncRevision;
            currentBaselineDocs = latestRemote.sectionHashes;

            if (computeBusinessStateHash(latestStateRef.current) !== mergedHash) {
              isApplyingRemoteSnapshotRef.current = true;
              try {
                isRemoteUpdateRef.current = true;
                latestStateRef.current = mergedState;
                setState(mergedState);
              } finally {
                isApplyingRemoteSnapshotRef.current = false;
              }
            }

            if (mergedHash === latestRemote.businessJson) {
              confirmedFromMerge = {
                confirmedRev: latestRemote.syncRevision,
                docIds: latestRemote.docIds,
                sectionHashes: latestRemote.sectionHashes,
                sectionTotalChunks: latestRemote.sectionTotalChunks,
                businessJson: latestRemote.businessJson,
                writtenCount: 0,
                mergedState,
              };
              break;
            }

            const mergedRev = latestRemote.syncRevision + 1;
            const stampedMerged: ErpState = {
              ...mergedState,
              syncRevision: mergedRev,
              lastUpdatedAt: new Date().toISOString(),
              lastUpdatedBy: activeUserNameRef.current,
            };

            const retryResult = await withWriteTimeout(
              saveStateToFirestoreBatch({
                state: stampedMerged,
                user: activeFbUser,
                workspace: activeWs,
                syncRevision: mergedRev,
                localBaseRevision: latestRemote.syncRevision,
                remoteSyncRevision: latestRemote.syncRevision,
                originClientId: clientIdRef.current,
                knownDocIds: latestRemote.docIds,
                lastSyncedDocs: latestRemote.sectionHashes,
                lastSyncedTotalChunks: latestRemote.sectionTotalChunks,
                lastSyncedJson: latestRemote.businessJson,
                forceAll: false,
                blackBoxModified: false,
                pendingAuditEvents: pendingAuditEventsRef.current,
                reason: 'stale-revision-merge',
                allSectionsLoadedFromServer: latestRemote.isComplete !== false,
                serverConfirmedEmptyDatabase: false,
                previousSectionCounts:
                  latestRemote.sectionFieldCounts ||
                  extractSectionFieldCountsFromState(latestRemote.state),
                adminConfirmedEmptySections: Boolean(confirmedKeysSnapshot),
                confirmedEmptyKeys: confirmedKeysSnapshot,
              }),
              12_000
            );

            if (retryResult.abortedReason === 'quota-exhausted') {
              tripQuotaExhausted('stale-revision-merge-aborted');
              void saveQueuedStateToIndexedDB({
                state: latestStateRef.current,
                savedAt: new Date().toISOString(),
                savedAtMs: Date.now(),
                generation: getCurrentOutboxGeneration(),
                baselineRevision: currentLocalBaseRev,
                baselineBusinessJson: latestRemote.businessJson,
                baselineSectionHashes: latestRemote.sectionHashes,
                pendingOps: opsToMerge,
                pendingAuditEvents: pendingAuditEventsRef.current,
              });
              return;
            }

            if (retryResult.abortedReason === 'stale-revision') {
              lastStaleRev = retryResult.remoteRevision ?? latestRemote.syncRevision;
              continue;
            }

            if (!retryResult.isServerConfirmedWrite) {
              dirtyForFirestoreRef.current = true;
              hasLocalDirtyChangesRef.current = true;
              setLocalPending(true);
              serverConfirmedOnceRef.current = false;
              setServerConfirmed(false);
              setFirestoreStatus('connecting');
              setFirestoreStatusMessage('Pending sync... waiting for merged write confirmation');
              return;
            }

            confirmedAuditIdsThisFlush = retryResult.confirmedAuditEventIds || [];
            confirmedFromMerge = {
              confirmedRev: mergedRev,
              docIds: retryResult.docIds,
              sectionHashes: retryResult.sectionHashes,
              sectionTotalChunks: retryResult.sectionTotalChunks,
              businessJson: retryResult.businessJson,
              writtenCount: retryResult.writtenCount,
              mergedState: stampedMerged,
            };
            break;
          }

          if (!confirmedFromMerge) {
            dirtyForFirestoreRef.current = true;
            hasLocalDirtyChangesRef.current = true;
            setLocalPending(true);
            setFirestoreStatus('error');
            setFirestoreStatusMessage(
              'Cloud revision changed repeatedly during merge — merged state saved locally; click Retry Sync.'
            );
            setPendingQueue(
              markQueueStatus('paused', {
                errorMessage: `Stale revision after ${maxMergeAttempts} merge attempts (remote rev ${lastStaleRev}).`,
              })
            );
            void saveQueuedStateToIndexedDB({
              state: latestStateRef.current,
              savedAt: new Date().toISOString(),
              savedAtMs: Date.now(),
              generation: getCurrentOutboxGeneration(),
              baselineRevision: currentLocalBaseRev,
              baselineBusinessJson: lastSyncedJsonRef.current,
              baselineSectionHashes: lastSyncedDocsRef.current,
              pendingOps: loadPendingQueue(),
              pendingAuditEvents: pendingAuditEventsRef.current,
            });
            return;
          }

          effectiveConfirmedRev = confirmedFromMerge.confirmedRev;
          effectiveResult = {
            ...result,
            docIds: confirmedFromMerge.docIds,
            sectionHashes: confirmedFromMerge.sectionHashes,
            sectionTotalChunks:
              confirmedFromMerge.sectionTotalChunks || result.sectionTotalChunks,
            businessJson: confirmedFromMerge.businessJson,
            writtenCount: confirmedFromMerge.writtenCount,
            isServerConfirmedWrite: true,
          };
          effectiveTargetState = confirmedFromMerge.mergedState;
        }

        if (
          effectiveResult.abortedReason === 'partial-load-blocked' ||
          effectiveResult.abortedReason === 'empty-state-blocked' ||
          effectiveResult.abortedReason === 'would-empty-section'
        ) {
          skipImmediateFollowup = true;
          dirtyForFirestoreRef.current = true;
          setLocalPending(true);
          serverConfirmedOnceRef.current = false;
          setServerConfirmed(false);
          if (effectiveResult.abortedReason === 'would-empty-section') {
            const warnings = effectiveResult.emptiedSections || [];
            const names = warnings.map((w) => `${w.label} (${w.previousCount} -> 0)`).join(', ');
            const msg = activeWs.isAdmin
              ? `Blocked overwriting non-empty cloud section(s): ${names}. Admin confirmation required.`
              : `Blocked overwriting non-empty cloud section(s): ${names}. Ask a verified Admin to confirm.`;
            setFirestoreStatus('error');
            setFirestoreStatusMessage(msg);
            if (activeWs.isAdmin && warnings.length > 0) {
              setEmptiedSectionConfirm({
                warnings,
                pendingState: effectiveTargetState,
                reason: writeReason,
                forceAll,
              });
            } else {
              showToast(msg, 'error');
            }
          } else {
            const msg =
              effectiveResult.abortedReason === 'empty-state-blocked'
                ? 'Refused to upload empty default data to cloud storage.'
                : 'Cloud sync paused until all sections finish loading from the server.';
            setFirestoreStatus(
              effectiveResult.abortedReason === 'empty-state-blocked' ? 'error' : 'connecting'
            );
            setFirestoreStatusMessage(msg);
          }
          return;
        }

        if (effectiveResult.abortedReason === 'not-synced-yet' && !forceAll) {
          skipImmediateFollowup = true;
          dirtyForFirestoreRef.current = true;
          setLocalPending(true);
          pendingFollowupFlushRef.current = true;
          setFirestoreStatus('connecting');
          setFirestoreStatusMessage('Waiting for initial Firestore snapshot before saving...');
          setPendingQueue(
            markQueueStatus('pending', { errorMessage: 'Waiting for initial cloud snapshot...' })
          );
          return;
        }

        // Only treat as truly server-confirmed when writeBatch/setDoc actually resolved on the server!
        if (!effectiveResult.isServerConfirmedWrite) {
          skipImmediateFollowup = true;
          serverConfirmedOnceRef.current = false;
          setServerConfirmed(false);
          setFirestoreStatus('connecting');
          setFirestoreStatusMessage('Pending sync... waiting for server write confirmation');
          return;
        }

        // Confirmed by resolved Firestore writeBatch/setDoc promise! Advance revision and baseline hashes.
        syncBackoffAttemptRef.current = 0;
        consecutiveWriteTimeoutsRef.current = 0;
        resetWriteTimeoutFailures();
        if (syncRetryTimerRef.current) {
          window.clearTimeout(syncRetryTimerRef.current);
          syncRetryTimerRef.current = null;
        }
        setSyncNextRetryAt(null);

        firestoreDocIdsRef.current = effectiveResult.docIds;
        lastSyncedDocsRef.current = effectiveResult.sectionHashes;
        if (effectiveResult.sectionTotalChunks) {
          lastSyncedTotalChunksRef.current = effectiveResult.sectionTotalChunks;
        }
        lastSyncedJsonRef.current = effectiveResult.businessJson;
        lastServerSectionCountsRef.current = extractSectionFieldCountsFromState(effectiveTargetState);
        allSectionsLoadedFromServerRef.current = true;
        serverConfirmedEmptyDatabaseRef.current = false;
        setAllSectionsLoadedFromServer(true);
        adminConfirmedEmptyKeysRef.current.clear();
        lastSnapshotFromCacheRef.current = false;
        syncedRevisionRef.current = effectiveConfirmedRev;
        remoteSyncRevisionRef.current = Math.max(remoteSyncRevisionRef.current, effectiveConfirmedRev);
        const nextDiag = recordSuccessfulSyncWrite();
        setSyncDiagnostics(nextDiag);
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(FIRESTORE_MIGRATED_KEY, 'true');
          } catch (storageErr) {
            console.warn('[Rinse Sync] Could not save FIRESTORE_MIGRATED_KEY (non-fatal):', storageErr);
          }
        }

        // Remove ONLY the audit entries confirmed by the server inside this transaction
        const remainingAuditsAfterFlush = removeConfirmedAuditEvents(
          pendingAuditEventsRef.current,
          confirmedAuditIdsThisFlush
        );
        updatePendingAuditEvents(remainingAuditsAfterFlush);

        // Critical guard: only clear outbox & show Synced if NO newer local edits OR unconfirmed audit entries remain
        const latestHashAfterWrite = computeBusinessStateHash(latestStateRef.current);
        const postWrite = evaluatePostWritePendingStatus({
          writeGeneration,
          currentGeneration: getCurrentOutboxGeneration(),
          confirmedBusinessJson: effectiveResult.businessJson,
          latestLocalBusinessJson: latestHashAfterWrite,
          hasActiveDebounceTimer: saveTimerRef.current !== null,
          isDebouncePending: isDebouncePendingRef.current,
          pendingFollowupFlush: pendingFollowupFlushRef.current || remainingAuditsAfterFlush.length > 0,
        });

        if (postWrite.hasNewerMidFlightEdits) {
          dirtyForFirestoreRef.current = true;
          hasLocalDirtyChangesRef.current = true;
          hasIndexedDbOutboxRef.current = true;
          setLocalPending(true);
          pendingFollowupFlushRef.current = postWrite.shouldScheduleFollowupFlush;
          serverConfirmedOnceRef.current =
            latestHashAfterWrite === effectiveResult.businessJson;
          setServerConfirmed(false);
          setFirestoreStatus('connecting');
          setFirestoreStatusMessage('Saving locally... newer changes queued for sync');
          if (manual) {
            showToast('Committed earlier batch — syncing newer edits next...');
          }
          return;
        }

        // Clear IndexedDB outbox (and any recovered keys merged into this confirmed write)
        // ONLY for this exact confirmed generation
        const keysToClear = pendingRecoveredOutboxKeysRef.current;
        const clearedOutbox = await clearQueuedStateFromIndexedDB({
          expectedGeneration: writeGeneration,
          ...(keysToClear.length > 0 ? { recoveredKeysToClear: keysToClear } : {}),
        });
        if (!clearedOutbox || getCurrentOutboxGeneration() > writeGeneration) {
          hasIndexedDbOutboxRef.current = true;
          dirtyForFirestoreRef.current = true;
          setLocalPending(true);
          pendingFollowupFlushRef.current = true;
          serverConfirmedOnceRef.current = false;
          setServerConfirmed(false);
          setFirestoreStatus('connecting');
          setFirestoreStatusMessage('Pending sync... newer local edit kept safe');
          return;
        }

        pendingRecoveredOutboxKeysRef.current = [];
        hasIndexedDbOutboxRef.current = false;
        restoreForceAllRef.current = false;
        restoreUploadFailedRef.current = false;
        restoreRetryAttemptRef.current = 0;
        hasLocalDirtyChangesRef.current = false;
        dirtyForFirestoreRef.current = false;
        isDebouncePendingRef.current = false;
        setIsDebouncingLocal(false);
        setLocalPending(false);
        pendingFollowupFlushRef.current = false;
        serverConfirmedOnceRef.current = true;
        setServerConfirmed(true);
        setSyncErrorDismissed(false);
        setPendingQueue(
          clearConfirmedQueue({
            confirmedState: effectiveTargetState,
            confirmedRevision: syncedRevisionRef.current,
            confirmedBusinessJson: effectiveResult.businessJson,
            confirmedSectionHashes: effectiveResult.sectionHashes,
          })
        );
        setFirestoreStatus('synced');
        setFirestoreStatusMessage('All changes confirmed in Firestore');
        if (manual) {
          showToast(
            `Synced ${effectiveResult.writtenCount} changed document(s) to Firestore.`
          );
        }
      } catch (err) {
        skipImmediateFollowup = true;
        syncedRevisionRef.current = localBaseRev;
        const wrapped = err instanceof Error ? err : new Error(String(err));
        const code = extractFirestoreErrorCode(wrapped);
        const cleanMsg = formatFirestoreErrorMessage(wrapped);
        const isQuota = isFirestoreQuotaError(wrapped);
        const isTimeout = isWriteTimeoutError(wrapped);
        const isTransient = isTransientOfflineFirestoreError(wrapped);

        console.error('[Rinse Sync] Write failed:', {
          code,
          message: cleanMsg,
          isQuota,
          isTimeout,
          consecutiveTimeouts: consecutiveWriteTimeoutsRef.current,
          pendingCount: loadPendingQueue().length,
          error: wrapped,
        });
        setSyncDiagnostics(recordSyncError(cleanMsg, code));
        setSyncErrorDismissed(false);
        dirtyForFirestoreRef.current = true;
        setLocalPending(true);

        if (isQuota) {
          // Stop automatic retry loops immediately on resource-exhausted quota errors
          // and keep all user changes safely persisted in IndexedDB outbox.
          tripQuotaExhausted('flushPendingSyncQueue', wrapped);
          const pausedQueue = markQueueStatus('paused', {
            incrementRetry: true,
            errorMessage: code ? `${code}: ${cleanMsg}` : cleanMsg,
          });
          setPendingQueue(pausedQueue);
          void saveQueuedStateToIndexedDB({
            state: latestStateRef.current,
            savedAt: new Date().toISOString(),
            savedAtMs: Date.now(),
            generation: getCurrentOutboxGeneration(),
            baselineRevision: localBaseRev,
            baselineBusinessJson: lastSyncedJsonRef.current,
            baselineSectionHashes: lastSyncedDocsRef.current,
            pendingOps: pausedQueue,
            pendingAuditEvents: pendingAuditEventsRef.current,
          });
          showToast(QUOTA_EXHAUSTED_BANNER_MESSAGE, 'warning');
        } else if (isTimeout) {
          consecutiveWriteTimeoutsRef.current += 1;
          const totalTimeouts = recordWriteTimeoutFailure();
          const pausedQueue = markQueueStatus('paused', {
            incrementRetry: true,
            errorMessage: code ? `${code}: ${cleanMsg}` : cleanMsg,
          });
          setPendingQueue(pausedQueue);
          void saveQueuedStateToIndexedDB({
            state: latestStateRef.current,
            savedAt: new Date().toISOString(),
            savedAtMs: Date.now(),
            generation: getCurrentOutboxGeneration(),
            baselineRevision: localBaseRev,
            baselineBusinessJson: lastSyncedJsonRef.current,
            baselineSectionHashes: lastSyncedDocsRef.current,
            pendingOps: pausedQueue,
            pendingAuditEvents: pendingAuditEventsRef.current,
          });
          if (
            consecutiveWriteTimeoutsRef.current >= 2 ||
            totalTimeouts >= 2 ||
            isSessionQuotaExhausted()
          ) {
            tripQuotaExhausted('flushPendingSyncQueue:deadline-exceeded', wrapped);
            showToast(
              'Firestore write timed out repeatedly (possible quota limit). Automatic retries stopped — your changes are saved safely in IndexedDB. Click Retry Sync when ready.',
              'warning'
            );
          } else {
            const timeoutMsg =
              'Sync timed out (deadline-exceeded) — saved locally in IndexedDB; attempting one retry.';
            setFirestoreStatus('error');
            setFirestoreStatusMessage(timeoutMsg);
            scheduleQueueBackoffRetry(false);
            showToast(timeoutMsg, 'warning');
          }
        } else if (isTransient) {
          const reasonMsg = `Sync failed (${code || 'unavailable'}): Firestore unreachable — saved locally; click Retry Sync if it does not recover.`;
          setFirestoreStatus('error');
          setFirestoreStatusMessage(reasonMsg);
          setPendingQueue(
            markQueueStatus('paused', {
              incrementRetry: true,
              errorMessage: code ? `${code}: ${cleanMsg}` : cleanMsg,
            })
          );
          scheduleQueueBackoffRetry(false);
          showToast(reasonMsg, 'warning');
        } else {
          const failMsg = `Sync failed${code ? ` (${code})` : ''}: ${cleanMsg} — data is kept locally; click Retry after resolving.`;
          setFirestoreStatus('error');
          setFirestoreStatusMessage(failMsg);
          setPendingQueue(
            markQueueStatus('paused', {
              incrementRetry: true,
              errorMessage: code ? `${code}: ${cleanMsg}` : cleanMsg,
            })
          );
          showToast(failMsg, 'error');
        }
      } finally {
        isFlushingQueueRef.current = false;
        setIsSyncWriting(false);
        if (
          !skipImmediateFollowup &&
          !sessionQuotaExhaustedRef.current &&
          !isSessionQuotaExhausted() &&
          pendingFollowupFlushRef.current &&
          workspaceContextRef.current &&
          firebaseUserRef.current &&
          !(isMaintenanceEffectivelyActive(maintenanceControlRef.current) && !devSessionRef.current) &&
          (typeof navigator === 'undefined' || navigator.onLine !== false) &&
          syncRetryTimerRef.current === null
        ) {
          pendingFollowupFlushRef.current = false;
          void flushPendingSyncQueueRef.current?.(latestStateRef.current);
        }
      }
    },
    [scheduleQueueBackoffRetry, setLocalPending, showToast, tripQuotaExhausted]
  );

  flushPendingSyncQueueRef.current = flushPendingSyncQueue;

  const scheduleExplicitPersist = useCallback(
    (nextState: ErpState, delayMs = 3500) => {
      // If quota is exhausted, browser is offline, or backoff timer is already active,
      // stay queued safely in IndexedDB until explicit Retry Sync / online reconnect.
      if (
        sessionQuotaExhaustedRef.current ||
        isSessionQuotaExhausted() ||
        (typeof navigator !== 'undefined' && navigator.onLine === false) ||
        syncRetryTimerRef.current !== null
      ) {
        if (firebaseUserRef.current) {
          setPendingQueue(
            markQueueStatus('paused', {
              errorMessage:
                sessionQuotaExhaustedRef.current || isSessionQuotaExhausted()
                  ? QUOTA_EXHAUSTED_BANNER_MESSAGE
                  : typeof navigator !== 'undefined' && navigator.onLine === false
                    ? 'Browser offline — waiting for connection.'
                    : 'Waiting for scheduled backoff retry.',
            })
          );
        }
        return;
      }

      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      if (delayMs <= 0) {
        saveTimerRef.current = null;
        void flushPendingSyncQueue(nextState);
        return;
      }
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        void flushPendingSyncQueue(latestStateRef.current);
      }, delayMs);
    },
    [flushPendingSyncQueue]
  );
  scheduleExplicitPersistRef.current = scheduleExplicitPersist;

  // Batch all state saves behind a 3.5s debounce (reducing Firestore write churn)
  // while immediately protecting pending edits in the dedicated IndexedDB outbox.
  const commitState = useCallback(
    (
      updater: (prev: ErpState) => ErpState,
      recordUndo = false,
      _opts?: { immediate?: boolean }
    ) => {
      // Never mark dirty or trigger saves while applying remote Firestore snapshots
      if (isApplyingRemoteSnapshotRef.current) {
        return;
      }
      const prev = latestStateRef.current;
      const next = updater(prev);
      if (next === prev) return;
      latestStateRef.current = next;
      if (recordUndo) {
        setUndoStack((u) => [prev, ...u.slice(0, 14)]);
        setRedoStack([]);
      }
      setState(next);

      const newlyAddedAudits = extractNewAuditEvents(prev.blackBox, next.blackBox);
      if (newlyAddedAudits.length > 0) {
        updatePendingAuditEvents(
          dedupePendingAuditEvents(pendingAuditEventsRef.current, newlyAddedAudits)
        );
      }

      const { queued, queue, targetDocIds } = saveLocalAndQueueSync({
        prevState: prev,
        nextState: next,
        baselineRevision: syncedRevisionRef.current,
        baselineBusinessJson: lastSyncedJsonRef.current,
        baselineSectionHashes: lastSyncedDocsRef.current,
      });

      if (queued || newlyAddedAudits.length > 0) {
        const changedSections = Array.from(
          new Set(targetDocIds.map((docId) => docId.split('__')[0]))
        );
        const editMs = Date.now();
        const gen = nextOutboxGeneration();
        lastWriteReasonRef.current =
          changedSections.length > 0
            ? `user-edit:${changedSections.join(',')}`
            : 'user-audit-event';
        lastLocalEditAtMsRef.current = editMs;
        localEditBaseRevisionRef.current = syncedRevisionRef.current;
        hasIndexedDbOutboxRef.current = true;
        hasLocalDirtyChangesRef.current = true;
        setPendingQueue(queue);
        dirtyForFirestoreRef.current = true;
        setLocalPending(true);
        serverConfirmedOnceRef.current = false;
        setServerConfirmed(false);
        // Safely persist dirty edits & unconfirmed audit entries to IndexedDB outbox immediately
        tryFlushQueuedStateSync({
          state: next,
          savedAt: new Date(editMs).toISOString(),
          savedAtMs: editMs,
          generation: gen,
          baselineRevision: syncedRevisionRef.current,
          baselineBusinessJson: lastSyncedJsonRef.current,
          baselineSectionHashes: lastSyncedDocsRef.current,
          pendingOps: queue,
          pendingAuditEvents: pendingAuditEventsRef.current,
        });
        if (sessionQuotaExhaustedRef.current || isSessionQuotaExhausted()) {
          setFirestoreStatus('error');
          setFirestoreStatusMessage(QUOTA_EXHAUSTED_BANNER_MESSAGE);
          return;
        }
        // If a save is already running, queue directly for immediate follow-up flush in its finally block
        // instead of starting a stale debounce timer that could leave "Pending" stuck.
        if (isFlushingQueueRef.current) {
          pendingFollowupFlushRef.current = true;
          isDebouncePendingRef.current = false;
          setIsDebouncingLocal(false);
          if (firebaseUserRef.current) {
            setFirestoreStatus('connecting');
            setFirestoreStatusMessage('Saving in progress — latest changes queued next...');
          }
          return;
        }
        isDebouncePendingRef.current = true;
        setIsDebouncingLocal(true);
        if (firebaseUserRef.current) {
          setFirestoreStatus('connecting');
          setFirestoreStatusMessage('Saving locally... (pending cloud sync)');
        }
        scheduleExplicitPersist(next, 3500);
      }
    },
    [scheduleExplicitPersist, setLocalPending, updatePendingAuditEvents]
  );

  // Automated Notification Rules Scanner (strictly local alerts so idle scans never mark Firestore dirty or increment Rev #)
  const runAutomatedRuleScan = useCallback(() => {
    setState((prev) => {
      const generated: NotificationItem[] = [];
      const nowMs = Date.now();

      const ruleEnabled = (type: ErpState['notificationRules'][number]['triggerType']) =>
        prev.notificationRules.find((r) => r.triggerType === type)?.enabled ?? false;

      if (ruleEnabled('LowChemicalStock')) {
        for (const chem of prev.chemicals) {
          if (chem.currentQty <= chem.lowStockThreshold) {
            const exists = prev.notifications.some(
              (n) => !n.read && n.linkedRecordId === chem.id && n.ruleId === 'rule-stock'
            );
            if (!exists) {
              generated.push({
                id: `NOTIF-${nowMs}-${chem.id}`,
                title: `Low Stock Alert: ${chem.name}`,
                message: `Current quantity is ${chem.currentQty} ${chem.unit} (threshold: ${chem.lowStockThreshold} ${chem.unit}).`,
                severity: 'warning',
                createdAt: new Date().toISOString(),
                read: false,
                ruleId: 'rule-stock',
                linkedSection: 'inventory',
                linkedRecordId: chem.id,
              });
            }
          }
        }
      }

      if (ruleEnabled('OrderDeliveryApproaching')) {
        const rule = prev.notificationRules.find((r) => r.triggerType === 'OrderDeliveryApproaching');
        const leadMs = (rule?.leadMinutes ?? 240) * 60000;
        for (const ord of prev.orders) {
          if (ord.stage === 'Delivered') continue;
          const dueMs = new Date(ord.expectedDeliveryAt).getTime();
          if (dueMs > nowMs && dueMs - nowMs <= leadMs) {
            const exists = prev.notifications.some(
              (n) => !n.read && n.linkedRecordId === ord.id && n.ruleId === 'rule-delivery'
            );
            if (!exists) {
              generated.push({
                id: `NOTIF-${nowMs}-${ord.id}`,
                title: `Delivery Approaching: ${ord.id}`,
                message: `${ord.customerName} (${ord.deliveryOptionName}) due at ${new Date(
                  ord.expectedDeliveryAt
                ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.`,
                severity: 'urgent',
                createdAt: new Date().toISOString(),
                read: false,
                ruleId: 'rule-delivery',
                linkedSection: 'orders',
                linkedRecordId: ord.id,
              });
            }
          }
        }
      }

      if (ruleEnabled('OrderOverdue')) {
        for (const ord of prev.orders) {
          if (ord.stage === 'Delivered') continue;
          if (new Date(ord.expectedDeliveryAt).getTime() < nowMs) {
            const exists = prev.notifications.some(
              (n) => !n.read && n.linkedRecordId === ord.id && n.ruleId === 'rule-overdue'
            );
            if (!exists) {
              generated.push({
                id: `NOTIF-${nowMs}-OVR-${ord.id}`,
                title: `Order Overdue: ${ord.id}`,
                message: `${ord.customerName} missed expected delivery time (${ord.stage}).`,
                severity: 'urgent',
                createdAt: new Date().toISOString(),
                read: false,
                ruleId: 'rule-overdue',
                linkedSection: 'orders',
                linkedRecordId: ord.id,
              });
            }
          }
        }
      }

      if (generated.length === 0) return prev;

      if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
        try {
          new Notification(generated[0].title, { body: generated[0].message });
        } catch {
          // ignore browser notification restrictions
        }
      }

      return {
        ...prev,
        notifications: [...generated, ...prev.notifications],
      };
    });
  }, []);

  // Periodic automated rule check every 5 minutes (logged-in only, local state only)
  useEffect(() => {
    if (!currentUser) return;
    const id = window.setInterval(() => {
      runAutomatedRuleScan();
    }, 300_000);
    return () => window.clearInterval(id);
  }, [currentUser, runAutomatedRuleScan]);

  // Global keyboard shortcuts (Ctrl+K, Alt+N, Ctrl+Z, Ctrl+Shift+Z)
  useEffect(() => {
    if (!currentUser) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickSearchOpen((v) => !v);
      } else if (e.altKey && e.key.toLowerCase() === 'n') {
        e.preventDefault();
        if (
          allowedSections.includes('orders') &&
          (currentUser.role === 'Owner' || activePerms.actions.canCreateOrders)
        ) {
          setOpenOrderIntakeFlag(true);
          setActiveSection('orders');
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (undoStack.length > 0) {
          e.preventDefault();
          const prevSnap = undoStack[0];
          setRedoStack((r) => [state, ...r]);
          setUndoStack((u) => u.slice(1));
          latestStateRef.current = prevSnap;
          setState(prevSnap);
          const { queued, queue } = saveLocalAndQueueSync({
            prevState: state,
            nextState: prevSnap,
            baselineRevision: syncedRevisionRef.current,
            baselineBusinessJson: lastSyncedJsonRef.current,
            baselineSectionHashes: lastSyncedDocsRef.current,
          });
          if (queued) {
            lastWriteReasonRef.current = 'user-undo';
            hasLocalDirtyChangesRef.current = true;
            setPendingQueue(queue);
            dirtyForFirestoreRef.current = true;
            setLocalPending(true);
            scheduleExplicitPersist(prevSnap, 2000);
          }
        }
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && e.shiftKey) {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        if (redoStack.length > 0) {
          e.preventDefault();
          const nextSnap = redoStack[0];
          setUndoStack((u) => [state, ...u]);
          setRedoStack((r) => r.slice(1));
          latestStateRef.current = nextSnap;
          setState(nextSnap);
          const { queued, queue } = saveLocalAndQueueSync({
            prevState: state,
            nextState: nextSnap,
            baselineRevision: syncedRevisionRef.current,
            baselineBusinessJson: lastSyncedJsonRef.current,
            baselineSectionHashes: lastSyncedDocsRef.current,
          });
          if (queued) {
            lastWriteReasonRef.current = 'user-redo';
            hasLocalDirtyChangesRef.current = true;
            setPendingQueue(queue);
            dirtyForFirestoreRef.current = true;
            setLocalPending(true);
            scheduleExplicitPersist(nextSnap, 2000);
          }
        }
      } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        if (devSessionRef.current) {
          setDevControlModalOpen(true);
        } else {
          setPrivAccessModalOpen(true);
        }
      } else if (e.key === 'Escape') {
        setQuickSearchOpen(false);
        setNotificationsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoStack, redoStack, state, currentUser, allowedSections, activePerms, scheduleExplicitPersist]);

  const requestBrowserPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    const perm = await Notification.requestPermission();
    setBrowserPermission(perm);
  };

  const requireAction = useCallback(
    (allowed: boolean, actionLabel: string) => {
      if (currentUser?.role === 'Owner' || allowed) return true;
      setPermissionError(
        `Action restricted: "${currentUser?.role || 'Current role'}" does not have permission to ${actionLabel}.`
      );
      window.setTimeout(() => setPermissionError(''), 4500);
      return false;
    },
    [currentUser]
  );

  // --- AUTHENTICATION & OWNER RBAC HANDLERS ---

  const handleLoginSuccess = (user: UserAccount) => {
    safeSessionSet(SESSION_USER_KEY, user.id);
    setCurrentUserId(user.id);
    setPermissionError('');
    const rolePerms =
      state.rolePermissions?.[user.role] || INITIAL_ERP_STATE.rolePermissions[user.role];
    const permittedSections =
      user.role === 'Owner'
        ? (['dashboard'] as NavSection[])
        : rolePerms.visibleSections.filter((s) => s !== 'blackbox');
    setActiveSection(permittedSections.includes('dashboard') ? 'dashboard' : permittedSections[0] || 'dashboard');
    // Log workstation sign-in locally without triggering an automatic Firestore write on login
    setState((prev) => {
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: `${user.displayName} (${user.id})`,
        role: user.role,
        action: 'USER_LOGIN',
        module: 'Auth',
        recordId: user.id,
        summary: `${user.displayName} signed in as ${user.role}`,
      });
      return { ...prev, blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleLogout = () => {
    if (currentUser) {
      setState((prev) => {
        const bb = createBlackBoxEvent(prev.blackBox, {
          user: activeUserName,
          role: currentUser.role,
          action: 'USER_LOGOUT',
          module: 'Auth',
          recordId: currentUser.id,
          summary: `${currentUser.displayName} signed out`,
        });
        return { ...prev, blackBox: [bb, ...prev.blackBox] };
      });
    }
    safeSessionRemove(SESSION_USER_KEY);
    setCurrentUserId(null);
    setMenuSheetOpen(false);
    setQuickOrderOpen(false);
    setQuickOrderMinimized(false);
    setQrScannerOpen(false);
    setQrMinimized(false);
    setQuickSearchOpen(false);
    setNotificationsOpen(false);
    setPermissionError('');
  };

  const handleCreateUser = (user: Omit<UserAccount, 'createdAt' | 'active'>) => {
    if (currentUser?.role !== 'Owner') return;
    const cleanId = user.id.trim().toLowerCase();
    if (cleanId === 'dev' || String(user.role).toLowerCase() === 'developer') return;
    commitState((prev) => {
      if (prev.users.some((u) => u.id.toLowerCase() === cleanId)) return prev;
      const newUser: UserAccount = {
        ...user,
        id: cleanId,
        active: true,
        createdAt: new Date().toISOString(),
      };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'USER_ACCOUNT_CREATED',
        module: 'Security',
        recordId: newUser.id,
        summary: `Owner created login "${newUser.id}" for role ${newUser.role}`,
      });
      return { ...prev, users: [...prev.users, newUser], blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleUpdateUser = (id: string, patch: Partial<UserAccount>) => {
    if (currentUser?.role !== 'Owner') return;
    if (id.trim().toLowerCase() === 'dev' || String(patch.role || '').toLowerCase() === 'developer') {
      return;
    }
    commitState((prev) => {
      const target = prev.users.find((u) => u.id === id);
      if (!target) return prev;
      const safePatch =
        id === 'Ankonbabu' || id === 'owner'
          ? { ...patch, active: true, role: 'Owner' as UserRole }
          : patch;
      const nextUsers = prev.users.map((u) => (u.id === id ? { ...u, ...safePatch } : u));
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'USER_ACCOUNT_UPDATED',
        module: 'Security',
        recordId: id,
        summary: `Owner updated account "${id}" (${Object.keys(safePatch).join(', ')})`,
      });
      return { ...prev, users: nextUsers, blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleSecretDevTrigger = useCallback(() => {
    if (devSessionRef.current) {
      setDevControlModalOpen(true);
    } else {
      setPrivAccessModalOpen(true);
    }
  }, []);

  const handleDevAuthenticated = useCallback(
    (session: StealthDeveloperSession) => {
      setDevSession(session);
      setPrivAccessModalOpen(false);
      setDevControlModalOpen(true);
      showToast('Stealth Developer session active.');
    },
    [showToast]
  );

  const handleLogoutDeveloper = useCallback(() => {
    clearStealthDevSession();
    setDevSession(null);
    setDevControlModalOpen(false);
    if (isMaintenanceEffectivelyActive(maintenanceControlRef.current)) {
      safeSessionRemove(SESSION_USER_KEY);
      setCurrentUserId(null);
    }
    showToast('Stealth Developer session ended.');
  }, [showToast]);

  const handleToggleRoleSection = (role: Exclude<UserRole, 'Owner'>, section: NavSection) => {
    if (currentUser?.role !== 'Owner' || section === 'blackbox') return;
    commitState((prev) => {
      const currentList = prev.rolePermissions[role].visibleSections.filter((s) => s !== 'blackbox');
      const exists = currentList.includes(section);
      const nextList = exists
        ? currentList.filter((s) => s !== section)
        : [...currentList, section];
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ROLE_VISIBILITY_UPDATED',
        module: 'Security',
        recordId: role,
        summary: `${exists ? 'Hidden' : 'Enabled'} "${section}" page for role ${role}`,
      });
      return {
        ...prev,
        rolePermissions: {
          ...prev.rolePermissions,
          [role]: { ...prev.rolePermissions[role], visibleSections: nextList },
        },
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handleToggleRoleAction = (
    role: Exclude<UserRole, 'Owner'>,
    action: keyof RoleActionPermissions
  ) => {
    if (currentUser?.role !== 'Owner') return;
    commitState((prev) => {
      const currentVal = prev.rolePermissions[role].actions[action];
      const nextVal = !currentVal;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ROLE_CAPABILITY_UPDATED',
        module: 'Security',
        recordId: `${role}:${action}`,
        summary: `${nextVal ? 'Granted' : 'Revoked'} ${action} for role ${role}`,
      });
      return {
        ...prev,
        rolePermissions: {
          ...prev.rolePermissions,
          [role]: {
            ...prev.rolePermissions[role],
            actions: { ...prev.rolePermissions[role].actions, [action]: nextVal },
          },
        },
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  // --- DOMAIN ACTION HANDLERS ---

  const handleAddProduct = (name: string, type: string) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'edit catalogue products')) return;
    commitState((prev) => {
      const prod: Product = { id: `prod-${Date.now()}`, name, type, active: true };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'PRODUCT_CREATED',
        module: 'Catalogue',
        recordId: prod.id,
        summary: `Added retail product ${name} (${type})`,
        afterValue: prod,
      });
      return { ...prev, products: [...prev.products, prod], blackBox: [bb, ...prev.blackBox] };
    }, true);
  };

  const handleUpdateProduct = (id: string, patch: Partial<Product>) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'edit catalogue products')) return;
    commitState((prev) => {
      const before = prev.products.find((p) => p.id === id);
      const nextProducts = prev.products.map((p) => (p.id === id ? { ...p, ...patch } : p));
      const after = nextProducts.find((p) => p.id === id);
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'PRODUCT_UPDATED',
        module: 'Catalogue',
        recordId: id,
        summary: `Edited retail product ${before?.name || id}`,
        beforeValue: before,
        afterValue: after,
      });
      return { ...prev, products: nextProducts, blackBox: [bb, ...prev.blackBox] };
    }, true);
  };

  const handleAddService = (name: string) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'edit catalogue services')) return;
    commitState((prev) => {
      const srv: Service = { id: `srv-${Date.now()}`, name, active: true };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'SERVICE_CREATED',
        module: 'Catalogue',
        recordId: srv.id,
        summary: `Added retail service ${name}`,
        afterValue: srv,
      });
      return { ...prev, services: [...prev.services, srv], blackBox: [bb, ...prev.blackBox] };
    }, true);
  };

  const handleUpdateService = (id: string, patch: Partial<Service>) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'edit catalogue services')) return;
    commitState((prev) => {
      const before = prev.services.find((s) => s.id === id);
      const nextServices = prev.services.map((s) => (s.id === id ? { ...s, ...patch } : s));
      const after = nextServices.find((s) => s.id === id);
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'SERVICE_UPDATED',
        module: 'Catalogue',
        recordId: id,
        summary: `Updated retail service ${before?.name || id}`,
        beforeValue: before,
        afterValue: after,
      });
      return { ...prev, services: nextServices, blackBox: [bb, ...prev.blackBox] };
    }, true);
  };

  const handleUpsertPrice = (productId: string, serviceId: string, price: number) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'modify pricing matrix')) return;
    commitState((prev) => {
      const existing = prev.prices.find(
        (p) => p.productId === productId && p.serviceId === serviceId
      );
      const prodName = prev.products.find((p) => p.id === productId)?.name || productId;
      const srvName = prev.services.find((s) => s.id === serviceId)?.name || serviceId;
      const nextPrices = existing
        ? prev.prices.map((p) => (p.id === existing.id ? { ...p, price } : p))
        : [...prev.prices, { id: `p-${Date.now()}`, productId, serviceId, price }];
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'RETAIL_PRICE_EDITED',
        module: 'Catalogue',
        recordId: `${productId}:${serviceId}`,
        summary: `Updated ${prodName} + ${srvName} price to ${prev.settings.currencySymbol} ${price}`,
        beforeValue: existing?.price ?? null,
        afterValue: price,
      });
      return { ...prev, prices: nextPrices, blackBox: [bb, ...prev.blackBox] };
    }, true);
  };

  const handleUpdateIdFormat = (key: IdFormatKey, patch: Partial<IdFormatRule>) => {
    if (
      !requireAction(
        currentUser?.role === 'Owner' || activePerms.actions.canPostAccounting,
        'configure ID formats'
      )
    ) {
      return;
    }
    commitState((prev) => {
      const currentRule = prev.idFormats?.[key] || DEFAULT_ID_FORMATS[key];
      const nextRule: IdFormatRule = { ...currentRule, ...patch };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ID_FORMAT_UPDATED',
        module: 'Settings',
        recordId: key,
        summary: `Updated ID format for ${nextRule.label} (${nextRule.prefix}${nextRule.separator}..., next #${nextRule.nextNumber})`,
        beforeValue: currentRule,
        afterValue: nextRule,
      });
      return {
        ...prev,
        idFormats: {
          ...DEFAULT_ID_FORMATS,
          ...(prev.idFormats || {}),
          [key]: nextRule,
        },
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handleRenameIssuedId = (
    kind: 'customer' | 'order' | 'invoice',
    oldId: string,
    newId: string
  ): boolean => {
    if (
      !requireAction(
        currentUser?.role === 'Owner' || activePerms.actions.canPostAccounting,
        'rename issued IDs'
      )
    ) {
      return false;
    }
    const cleanNew = newId.trim();
    if (!cleanNew || cleanNew === oldId) return false;
    commitState((prev) => {
      let nextCustomers = prev.customers;
      let nextOrders = prev.orders;
      let nextInvoices = prev.invoices;
      let nextCustomPrices = prev.customerCustomPrices;
      let nextMovements = prev.corporateMovements;
      let nextTasks = prev.tasks;
      let nextJournals = prev.journalEntries;

      if (kind === 'customer') {
        if (prev.customers.some((c) => c.id.toLowerCase() === cleanNew.toLowerCase())) return prev;
        nextCustomers = prev.customers.map((c) => (c.id === oldId ? { ...c, id: cleanNew } : c));
        nextOrders = prev.orders.map((o) =>
          o.customerId === oldId ? { ...o, customerId: cleanNew } : o
        );
        nextInvoices = prev.invoices.map((inv) =>
          inv.customerId === oldId ? { ...inv, customerId: cleanNew } : inv
        );
        nextCustomPrices = prev.customerCustomPrices.map((cp) =>
          cp.customerId === oldId ? { ...cp, customerId: cleanNew } : cp
        );
        nextJournals = prev.journalEntries.map((j) =>
          j.reference === oldId ? { ...j, reference: cleanNew } : j
        );
      } else if (kind === 'order') {
        if (prev.orders.some((o) => o.id.toLowerCase() === cleanNew.toLowerCase())) return prev;
        nextOrders = prev.orders.map((o) => (o.id === oldId ? { ...o, id: cleanNew } : o));
        nextInvoices = prev.invoices.map((inv) =>
          inv.orderId === oldId ? { ...inv, orderId: cleanNew } : inv
        );
        nextMovements = prev.corporateMovements.map((m) =>
          m.orderId === oldId ? { ...m, orderId: cleanNew } : m
        );
        nextTasks = prev.tasks.map((t) =>
          t.linkedRecordId === oldId
            ? { ...t, linkedRecordId: cleanNew, title: t.title.replace(oldId, cleanNew) }
            : t
        );
        nextJournals = prev.journalEntries.map((j) =>
          j.reference === oldId ? { ...j, reference: cleanNew } : j
        );
      } else if (kind === 'invoice') {
        if (prev.invoices.some((i) => i.id.toLowerCase() === cleanNew.toLowerCase())) return prev;
        nextInvoices = prev.invoices.map((inv) =>
          inv.id === oldId ? { ...inv, id: cleanNew } : inv
        );
        nextOrders = prev.orders.map((o) =>
          o.invoiceId === oldId ? { ...o, invoiceId: cleanNew } : o
        );
        nextMovements = prev.corporateMovements.map((m) =>
          m.invoiceId === oldId ? { ...m, invoiceId: cleanNew } : m
        );
        nextJournals = prev.journalEntries.map((j) =>
          j.reference === oldId ? { ...j, reference: cleanNew } : j
        );
      }

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ID_CHANGED',
        module: kind === 'customer' ? 'Customers' : kind === 'order' ? 'Orders' : 'Documents',
        recordId: cleanNew,
        summary: `Authorized ${kind} ID change from "${oldId}" to "${cleanNew}"`,
        beforeValue: { id: oldId },
        afterValue: { id: cleanNew },
      });

      return {
        ...prev,
        customers: nextCustomers,
        orders: nextOrders,
        invoices: nextInvoices,
        customerCustomPrices: nextCustomPrices,
        corporateMovements: nextMovements,
        tasks: nextTasks,
        journalEntries: nextJournals,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    return true;
  };

  const handleAddCustomer = (
    data: Omit<Customer, 'id' | 'registeredAt' | 'outstandingBalance' | 'advanceBalance'>,
    options?: { customId?: string; advanceCounterTo?: number }
  ) => {
    if (
      !requireAction(
        activePerms.actions.canCreateOrders || activePerms.actions.canCollectPayments,
        'create customers'
      )
    ) {
      return;
    }
    commitState((prev) => {
      const generated = generateNextSmartId(prev, 'customer');
      const existing = getExistingIdsForType(prev, 'customer');
      const requested = options?.customId?.trim();
      const id = requested && !existing.has(requested.toLowerCase()) ? requested : generated.id;

      const currentRule = prev.idFormats?.customer || DEFAULT_ID_FORMATS.customer;
      const nextCounter = Math.max(
        currentRule.nextNumber,
        id === generated.id ? generated.nextCounter : currentRule.nextNumber,
        options?.advanceCounterTo ?? 0
      );

      const newCust: Customer = {
        ...data,
        id,
        registeredAt: new Date().toISOString(),
        outstandingBalance: 0,
        advanceBalance: 0,
      };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CUSTOMER_CREATED',
        module: 'Customers',
        recordId: id,
        summary: `Created retail customer ${newCust.name} (${id})`,
        afterValue: newCust,
      });
      const shouldAdvanceIdFormat = Boolean(
        options?.advanceCounterTo && options.advanceCounterTo > currentRule.nextNumber
      );
      return {
        ...prev,
        ...(shouldAdvanceIdFormat
          ? {
              idFormats: {
                ...DEFAULT_ID_FORMATS,
                ...(prev.idFormats || {}),
                customer: { ...currentRule, nextNumber: nextCounter },
              },
            }
          : {}),
        customers: [newCust, ...prev.customers],
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handleAddCategory = (cat: Omit<CustomerCategory, 'id'>) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'add customer categories')) return;
    commitState((prev) => ({
      ...prev,
      categories: [...prev.categories, { ...cat, id: `cat-${Date.now()}` }],
    }));
  };

  const handleUpsertCustomerCustomPrice = (
    customerId: string,
    productId: string,
    serviceId: string,
    price: number
  ) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'set customer custom prices')) return;
    commitState((prev) => {
      const existing = prev.customerCustomPrices.find(
        (cp) => cp.customerId === customerId && cp.productId === productId && cp.serviceId === serviceId
      );
      const next = existing
        ? prev.customerCustomPrices.map((cp) => (cp.id === existing.id ? { ...cp, price } : cp))
        : [
            ...prev.customerCustomPrices,
            { id: `cp-${Date.now()}`, customerId, productId, serviceId, price },
          ];
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CUSTOMER_CUSTOM_PRICE',
        module: 'Customers',
        recordId: customerId,
        summary: `Set customer-specific rate ${prev.settings.currencySymbol} ${price} for ${customerId}`,
        beforeValue: existing?.price ?? null,
        afterValue: price,
      });
      return { ...prev, customerCustomPrices: next, blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleCollectDueOrAdvance = (params: {
    customerId: string;
    amount: number;
    mode: 'Due Collection' | 'Customer Advance';
    paymentAccountCode: string;
    paymentSplits?: Array<{ accountCode: string; amount: number }>;
    allocations?: DueAllocationInput[];
  }) => {
    if (!requireAction(activePerms.actions.canCollectPayments, 'collect customer payments')) return;
    let successMsg = '';
    let blockedMsg = '';
    commitState((prev) => {
      const cust = prev.customers.find((c) => c.id === params.customerId);
      if (!cust) {
        blockedMsg = 'Customer not found.';
        return prev;
      }
      const splits = normalizePaymentSplits({
        accounts: prev.accounts,
        paymentSplits: params.paymentSplits,
        fallbackAccountCode: params.paymentAccountCode,
        fallbackAmount: params.amount,
      });
      const totalCollected = Number(splits.reduce((s, x) => s + x.amount, 0).toFixed(2));
      if (totalCollected <= 0) {
        blockedMsg = 'Enter a payment amount greater than zero.';
        return prev;
      }

      const creditCode = params.mode === 'Due Collection' ? '1100' : '2100';
      const creditAcc = prev.accounts.find((a) => a.code === creditCode);
      if (!creditAcc) {
        blockedMsg = `Required account (${creditCode}) is missing from Chart of Accounts.`;
        return prev;
      }

      let nextOrders = prev.orders;
      let nextInvoices = prev.invoices;
      let postedAmount = totalCollected;
      let postedSplits = splits;
      let allocNote = '';

      if (params.mode === 'Due Collection') {
        const allocResult = allocateCustomerDueCollection({
          customerId: cust.id,
          customerOutstandingBalance: cust.outstandingBalance,
          amount: totalCollected,
          orders: prev.orders,
          invoices: prev.invoices,
          splits,
          allocations: params.allocations,
        });
        if (allocResult.appliedTotal <= 0) {
          blockedMsg =
            params.allocations && params.allocations.length > 0
              ? 'No unpaid non-cancelled orders or invoices matched the selected allocation.'
              : `${cust.name} has no unpaid non-cancelled orders or due balance to collect against.`;
          return prev;
        }
        postedAmount = allocResult.appliedTotal;
        postedSplits = normalizePaymentSplits({
          accounts: prev.accounts,
          paymentSplits: params.paymentSplits,
          fallbackAccountCode: params.paymentAccountCode,
          fallbackAmount: postedAmount,
          capTotal: postedAmount,
        });
        nextOrders = allocResult.orders;
        nextInvoices = allocResult.invoices;
        allocNote = allocResult.summaryText ? ` · Applied to ${allocResult.summaryText}` : '';
        if (allocResult.unallocatedAmount > 0.01) {
          blockedMsg = '';
        }
      }

      const splitNote = postedSplits.map((s) => `${s.accountName}: ${s.amount}`).join(', ');
      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date: new Date().toISOString(),
        reference: cust.id,
        description: `${params.mode} from ${cust.name} (${splitNote})${allocNote}`,
        category: params.mode === 'Due Collection' ? 'Collection' : 'Advance',
        createdBy: activeUserName,
        lines: [
          ...postedSplits.map((s) => ({
            accountCode: s.accountCode,
            accountName: s.accountName || s.accountCode,
            debit: s.amount,
            credit: 0,
          })),
          { accountCode: creditAcc.code, accountName: creditAcc.name, debit: 0, credit: postedAmount },
        ],
      });

      const nextAccounts = applyJournalToAccounts(prev.accounts, je);
      const nextCustomers = prev.customers.map((c) =>
        c.id === cust.id
          ? {
              ...c,
              outstandingBalance:
                params.mode === 'Due Collection'
                  ? Math.max(0, Number((c.outstandingBalance - postedAmount).toFixed(2)))
                  : c.outstandingBalance,
              advanceBalance:
                params.mode === 'Customer Advance'
                  ? Number((c.advanceBalance + postedAmount).toFixed(2))
                  : c.advanceBalance,
            }
          : c
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: params.mode === 'Due Collection' ? 'DUE_COLLECTED' : 'ADVANCE_RECEIVED',
        module: 'Customers',
        recordId: cust.id,
        summary: `${params.mode} ${prev.settings.currencySymbol} ${postedAmount} for ${cust.name} (${splitNote})${allocNote}`,
        afterValue: je,
      });

      successMsg =
        params.mode === 'Due Collection'
          ? `Collected ${prev.settings.currencySymbol} ${postedAmount} from ${cust.name}${allocNote}`
          : `Recorded advance ${prev.settings.currencySymbol} ${postedAmount} for ${cust.name}`;

      return {
        ...prev,
        accounts: nextAccounts,
        customers: nextCustomers,
        orders: nextOrders,
        invoices: nextInvoices,
        journalEntries: [je, ...prev.journalEntries],
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (successMsg) showToast(successMsg, 'success');
  };

  const handleCreateOrder = (params: {
    customOrderId?: string;
    advanceOrderCounterTo?: number;
    customInvoiceId?: string;
    advanceInvoiceCounterTo?: number;
    customerId: string;
    deliveryOptionId: string;
    physicallyReceived: boolean;
    lines: Array<{
      productId: string;
      serviceId: string;
      quantity: number;
      unitPrice: number;
      discount: number;
      saveAsCustomerPrice: boolean;
    }>;
    approvedZeroPriceLines?: Array<{ productName: string; serviceName: string; quantity: number }>;
    orderDiscount: number;
    additionalCharge: number;
    additionalChargeLabel: string;
    addAdditionalToOrder: boolean;
    notes: string;
    orderDate?: string;
    invoiceDate?: string;
    initialPaidAmount: number;
    paymentAccountCode: string;
    paymentSplits?: Array<{ accountCode: string; amount: number }>;
    advanceAmountToUse?: number;
  }) => {
    if (!requireAction(activePerms.actions.canCreateOrders, 'create retail orders')) return;
    commitState((prev) => {
      const cust = prev.customers.find((c) => c.id === params.customerId);
      const del = prev.deliveryOptions.find((d) => d.id === params.deliveryOptionId);
      if (!cust || !del) return prev;

      const genOrder = generateNextSmartId(prev, 'retailOrder');
      const existingOrd = getExistingIdsForType(prev, 'retailOrder');
      const reqOrderId = params.customOrderId?.trim();
      const orderId =
        reqOrderId && !existingOrd.has(reqOrderId.toLowerCase()) ? reqOrderId : genOrder.id;

      const genInv = generateNextSmartId(prev, 'retailInvoice');
      const existingInv = getExistingIdsForType(prev, 'retailInvoice');
      const reqInvId = params.customInvoiceId?.trim();
      const invoiceId =
        reqInvId && !existingInv.has(reqInvId.toLowerCase()) ? reqInvId : genInv.id;

      const ordRule = prev.idFormats?.retailOrder || DEFAULT_ID_FORMATS.retailOrder;
      const invRule = prev.idFormats?.retailInvoice || DEFAULT_ID_FORMATS.retailInvoice;
      const nextOrdCounter = Math.max(
        ordRule.nextNumber,
        orderId === genOrder.id ? genOrder.nextCounter : ordRule.nextNumber,
        params.advanceOrderCounterTo ?? 0
      );
      const nextInvCounter = Math.max(
        invRule.nextNumber,
        invoiceId === genInv.id ? genInv.nextCounter : invRule.nextNumber,
        params.advanceInvoiceCounterTo ?? 0
      );

      const createdAt = params.orderDate
        ? dateInputToIso(params.orderDate)
        : new Date().toISOString();
      const invoiceIssuedAt = params.invoiceDate
        ? dateInputToIso(params.invoiceDate, createdAt)
        : createdAt;
      const createdMs = new Date(createdAt).getTime();
      const expectedDeliveryAt = new Date(
        (Number.isNaN(createdMs) ? Date.now() : createdMs) + del.targetHours * 3600000
      ).toISOString();

      let nextCustomPrices = [...prev.customerCustomPrices];
      const orderLines = params.lines.map((l, idx) => {
        const prod = prev.products.find((p) => p.id === l.productId);
        const srv = prev.services.find((s) => s.id === l.serviceId);
        if (l.saveAsCustomerPrice) {
          const baseUnit = Number((l.unitPrice / Math.max(0.1, del.multiplier)).toFixed(2));
          const existingIdx = nextCustomPrices.findIndex(
            (cp) =>
              cp.customerId === cust.id &&
              cp.productId === l.productId &&
              cp.serviceId === l.serviceId
          );
          if (existingIdx >= 0) {
            nextCustomPrices[existingIdx] = { ...nextCustomPrices[existingIdx], price: baseUnit };
          } else {
            nextCustomPrices.push({
              id: `cp-${Date.now()}-${idx}`,
              customerId: cust.id,
              productId: l.productId,
              serviceId: l.serviceId,
              price: baseUnit,
            });
          }
        }
        const calc = computeLineNetAmount(l.quantity, l.unitPrice, l.discount);
        return {
          id: `ol-${Date.now()}-${idx}`,
          productId: l.productId,
          productName: prod?.name || 'Item',
          serviceId: l.serviceId,
          serviceName: srv?.name || 'Service',
          quantityOrdered: l.quantity,
          quantityReceived: params.physicallyReceived ? l.quantity : 0,
          quantityDelivered: 0,
          quantityRewash: 0,
          unitPrice: Math.max(0, Number(l.unitPrice) || 0),
          discount: calc.discount,
        };
      });

      const subtotal = Number(
        orderLines
          .reduce(
            (s, l) => s + computeLineNetAmount(l.quantityOrdered, l.unitPrice, l.discount).net,
            0
          )
          .toFixed(2)
      );
      const extra = params.addAdditionalToOrder ? Math.max(0, Number(params.additionalCharge) || 0) : 0;
      const clampedOrderDiscount = Number(
        Math.min(subtotal + extra, Math.max(0, Number(params.orderDiscount) || 0)).toFixed(2)
      );
      const totalAmount = Math.max(0, Number((subtotal - clampedOrderDiscount + extra).toFixed(2)));
      const advanceAvailable = Math.max(0, Number((cust.advanceBalance || 0).toFixed(2)));
      const advanceApplied = Number(
        Math.min(
          advanceAvailable,
          totalAmount,
          Math.max(0, Number(params.advanceAmountToUse || 0))
        ).toFixed(2)
      );
      const remainingAfterAdvance = Math.max(0, Number((totalAmount - advanceApplied).toFixed(2)));
      const normalizedSplits = normalizePaymentSplits({
        accounts: prev.accounts,
        paymentSplits: params.paymentSplits,
        fallbackAccountCode: params.paymentAccountCode,
        fallbackAmount: params.initialPaidAmount,
        capTotal: remainingAfterAdvance,
      });
      const cashPaidAmount = Number(
        normalizedSplits.reduce((s, sp) => s + sp.amount, 0).toFixed(2)
      );
      const paidAmount = Number((cashPaidAmount + advanceApplied).toFixed(2));
      const dueAmount = Number((totalAmount - paidAmount).toFixed(2));

      const stage: OrderStage = params.physicallyReceived ? 'Received' : 'Not yet received';
      const newOrder: Order = {
        id: orderId,
        customerId: cust.id,
        customerName: cust.name,
        createdAt,
        expectedDeliveryAt,
        deliveryOptionId: del.id,
        deliveryOptionName: del.name,
        stage,
        physicallyReceived: params.physicallyReceived,
        stageHistory: [
          { stage: 'New order', timestamp: createdAt, user: activeUserName },
          {
            stage,
            timestamp: createdAt,
            user: activeUserName,
            note: params.physicallyReceived
              ? 'Items verified at intake'
              : 'Awaiting physical arrival',
          },
        ],
        lines: orderLines,
        exceptions: [],
        orderDiscount: clampedOrderDiscount,
        additionalCharge: params.additionalCharge,
        additionalChargeLabel: params.additionalChargeLabel,
        addAdditionalToOrder: params.addAdditionalToOrder,
        totalAmount,
        paidAmount,
        advanceAppliedAmount: advanceApplied > 0 ? advanceApplied : undefined,
        paymentSplits: normalizedSplits.length > 0 ? normalizedSplits : undefined,
        notes: params.notes,
        invoiceId,
      };

      const newInvoice: Invoice = {
        id: invoiceId,
        orderId,
        customerId: cust.id,
        customerName: cust.name,
        customerPhone: cust.phone,
        customerAddress: cust.address,
        isCorporate: false,
        issuedAt: invoiceIssuedAt,
        dueDate: expectedDeliveryAt,
        lines: orderLines.map((l) => {
          const calc = computeLineNetAmount(l.quantityOrdered, l.unitPrice, l.discount);
          return {
            productName: l.productName,
            serviceName: l.serviceName,
            quantity: l.quantityOrdered,
            unitPrice: l.unitPrice,
            discount: calc.discount,
            total: calc.net,
          };
        }),
        subtotal,
        discountTotal: clampedOrderDiscount,
        extraCharges: extra,
        grandTotal: totalAmount,
        paidAmount,
        dueAmount,
        advanceAppliedAmount: advanceApplied > 0 ? advanceApplied : undefined,
        status: 'Active',
        paymentTerms: 'Due on Delivery',
        paymentMode: derivePaymentModeLabel(paidAmount, totalAmount, normalizedSplits),
        termsAndConditions: prev.settings.invoiceTerms,
        reprintCount: 0,
        updatedAt: new Date().toISOString(),
        logoSizeSnapshot: prev.settings.companyLogoSize || 'Medium',
        showBrandNameSnapshot: prev.settings.showBrandNameWithLogo ?? true,
        companyNameSnapshot: prev.settings.companyName,
        companyAddressSnapshot: prev.settings.companyAddress,
        companyPhoneSnapshot: prev.settings.companyPhone,
      };

      // Double-entry Journal Posting (supports customer advance use + multi-method split payments)
      const arAcc = prev.accounts.find((a) => a.code === '1100');
      const advAcc = prev.accounts.find((a) => a.code === '2100');
      const revAcc = prev.accounts.find((a) => a.code === '4010');
      const jeLines = [];
      for (const sp of normalizedSplits) {
        if (sp.amount > 0) {
          jeLines.push({
            accountCode: sp.accountCode,
            accountName: sp.accountName || sp.accountCode,
            debit: sp.amount,
            credit: 0,
          });
        }
      }
      if (advanceApplied > 0 && advAcc) {
        jeLines.push({
          accountCode: advAcc.code,
          accountName: advAcc.name,
          debit: advanceApplied,
          credit: 0,
        });
      }
      if (dueAmount > 0 && arAcc) {
        jeLines.push({ accountCode: arAcc.code, accountName: arAcc.name, debit: dueAmount, credit: 0 });
      }
      if (revAcc && totalAmount > 0) {
        jeLines.push({ accountCode: revAcc.code, accountName: revAcc.name, debit: 0, credit: totalAmount });
      }

      let nextAccounts = prev.accounts;
      let nextJournals = prev.journalEntries;
      if (jeLines.length >= 2) {
        const payParts: string[] = [];
        if (normalizedSplits.length > 0) {
          payParts.push(normalizedSplits.map((s) => `${s.accountName} ${s.amount}`).join(' + '));
        }
        if (advanceApplied > 0) {
          payParts.push(`Advance Used ${advanceApplied}`);
        }
        const splitDesc = payParts.length > 0 ? ` · Paid via ${payParts.join(' + ')}` : '';
        const je = buildJournalEntry({
          id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
          date: invoiceIssuedAt,
          reference: orderId,
          description: `Retail order ${orderId} (${cust.name})${splitDesc}`,
          category: 'Sales',
          createdBy: activeUserName,
          lines: jeLines,
        });
        nextAccounts = applyJournalToAccounts(prev.accounts, je);
        nextJournals = [je, ...prev.journalEntries];
      }

      const nextCustomers = prev.customers.map((c) =>
        c.id === cust.id
          ? {
              ...c,
              outstandingBalance: Number((c.outstandingBalance + dueAmount).toFixed(2)),
              advanceBalance: Math.max(0, Number((c.advanceBalance - advanceApplied).toFixed(2))),
            }
          : c
      );

      // Automatically create a synchronized Calendar Task for delivery deadline
      const deliveryTask: ScheduledTask = {
        id: formatSequentialDeviceId('TSK', 101 + prev.tasks.length),
        title: `Deliver ${orderId} (${cust.name} — ${del.name})`,
        description: orderLines.map((l) => `${l.quantityOrdered}x ${l.productName} (${l.serviceName})`).join(', '),
        category: 'Order Delivery',
        priority: del.targetHours <= 12 ? 'Urgent' : del.targetHours <= 24 ? 'High' : 'Normal',
        status: 'Pending',
        dueAt: expectedDeliveryAt,
        reminderMinutesBefore: del.targetHours <= 12 ? 60 : 120,
        linkedRecordId: orderId,
        assignee: activeUserName || 'Owner',
        autoGenerated: true,
      };

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ORDER_CREATED',
        module: 'Orders',
        recordId: orderId,
        summary: `Created order ${orderId} for ${cust.name} (${prev.settings.currencySymbol} ${totalAmount}, ${stage})`,
        afterValue: newOrder,
      });

      let nextBlackBox = [bb, ...prev.blackBox];
      if (params.approvedZeroPriceLines && params.approvedZeroPriceLines.length > 0) {
        const zpBb = createBlackBoxEvent(nextBlackBox, {
          user: activeUserName,
          role: currentUserRole,
          action: 'ZERO_PRICE_INVOICE_APPROVED',
          module: 'Orders',
          recordId: invoiceId,
          summary: `User confirmed zero-price invoice ${invoiceId} (${params.approvedZeroPriceLines.length} zero-price/zero-qty lines)`,
          afterValue: params.approvedZeroPriceLines,
        });
        nextBlackBox = [zpBb, ...nextBlackBox];
      }

      return {
        ...prev,
        idFormats: {
          ...DEFAULT_ID_FORMATS,
          ...(prev.idFormats || {}),
          retailOrder: { ...ordRule, nextNumber: nextOrdCounter },
          retailInvoice: { ...invRule, nextNumber: nextInvCounter },
        },
        customerCustomPrices: nextCustomPrices,
        orders: [newOrder, ...prev.orders],
        invoices: [newInvoice, ...prev.invoices],
        accounts: nextAccounts,
        journalEntries: nextJournals,
        customers: nextCustomers,
        tasks: [deliveryTask, ...prev.tasks],
        blackBox: nextBlackBox,
      };
    });
  };

  const handleAdvanceOrderStage = (orderId: string, nextStage: OrderStage, note?: string) => {
    commitState((prev) => {
      const target = prev.orders.find((o) => o.id === orderId);
      if (!target) return prev;
      const timestamp = new Date().toISOString();
      const nextOrders = prev.orders.map((o) => {
        if (o.id !== orderId) return o;
        const confirmedReceipt = nextStage === 'Received' ? true : o.physicallyReceived;
        const updatedLines =
          nextStage === 'Received'
            ? o.lines.map((l) => ({ ...l, quantityReceived: l.quantityOrdered }))
            : o.lines;
        return {
          ...o,
          stage: nextStage,
          physicallyReceived: confirmedReceipt,
          lines: updatedLines,
          stageHistory: [...o.stageHistory, { stage: nextStage, timestamp, user: activeUserName, note }],
        };
      });

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ORDER_STAGE_CHANGED',
        module: 'Orders',
        recordId: orderId,
        summary: `Order ${orderId} moved from ${target.stage} to ${nextStage}`,
        beforeValue: target.stage,
        afterValue: nextStage,
      });

      return { ...prev, orders: nextOrders, blackBox: [bb, ...prev.blackBox] };
    });
    showToast(`Order ${orderId} moved to ${nextStage}`);
  };

  const handlePartialDeliver = (orderId: string, deliveries: Record<string, number>) => {
    commitState((prev) => {
      const target = prev.orders.find((o) => o.id === orderId);
      if (!target) return prev;
      const timestamp = new Date().toISOString();
      const updatedLines = target.lines.map((line) => {
        const addQty = deliveries[line.id] || 0;
        const nextDelivered = Math.min(line.quantityReceived, line.quantityDelivered + addQty);
        return { ...line, quantityDelivered: nextDelivered };
      });
      const allDelivered = updatedLines.every((l) => l.quantityDelivered >= l.quantityReceived);
      const nextStage: OrderStage = allDelivered ? 'Delivered' : target.stage;

      const nextOrders = prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              lines: updatedLines,
              stage: nextStage,
              stageHistory: [
                ...o.stageHistory,
                {
                  stage: nextStage,
                  timestamp,
                  user: activeUserName,
                  note: allDelivered ? 'Full delivery completed' : 'Partial delivery recorded',
                },
              ],
            }
          : o
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: allDelivered ? 'ORDER_DELIVERED' : 'ORDER_PARTIAL_DELIVERY',
        module: 'Orders',
        recordId: orderId,
        summary: `${allDelivered ? 'Full' : 'Partial'} delivery logged for ${orderId}`,
        beforeValue: target.lines,
        afterValue: updatedLines,
      });

      return { ...prev, orders: nextOrders, blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleAddOrderException = (
    orderId: string,
    exc: Omit<OrderException, 'id' | 'date' | 'resolved'>
  ) => {
    commitState((prev) => {
      const newExc: OrderException = {
        ...exc,
        id: `EXC-${Date.now()}`,
        date: new Date().toISOString(),
        resolved: false,
      };
      const nextOrders = prev.orders.map((o) => {
        if (o.id !== orderId) return o;
        const updatedLines =
          exc.type === 'Rewash'
            ? o.lines.map((l) =>
                l.id === exc.lineId ? { ...l, quantityRewash: l.quantityRewash + exc.qty } : l
              )
            : o.lines;
        return { ...o, lines: updatedLines, exceptions: [...o.exceptions, newExc] };
      });

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: `ORDER_EXCEPTION_${exc.type.toUpperCase()}`,
        module: 'Orders',
        recordId: orderId,
        summary: `Logged ${exc.type} (${exc.qty}x ${exc.productName}) on ${orderId}: ${exc.reason}`,
        afterValue: newExc,
      });

      return { ...prev, orders: nextOrders, blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleResolveOrderException = (orderId: string, exceptionId: string) => {
    commitState((prev) => {
      const nextOrders = prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              exceptions: o.exceptions.map((e) =>
                e.id === exceptionId ? { ...e, resolved: true } : e
              ),
            }
          : o
      );
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ORDER_EXCEPTION_RESOLVED',
        module: 'Orders',
        recordId: orderId,
        summary: `Resolved exception ${exceptionId} on ${orderId}`,
      });
      return { ...prev, orders: nextOrders, blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleCollectOrderPayment = (
    orderId: string,
    amount: number,
    paymentAccountCode: string,
    paymentSplits?: Array<{ accountCode: string; amount: number }>
  ) => {
    if (!requireAction(activePerms.actions.canCollectPayments, 'collect order payments')) return;
    let blockedMsg = '';
    let successMsg = '';
    commitState((prev) => {
      const ord = prev.orders.find((o) => o.id === orderId);
      const arAcc = prev.accounts.find((a) => a.code === '1100');
      if (!ord || !arAcc) return prev;
      if (isCancelledOrder(ord)) {
        blockedMsg = `Cannot collect payment on cancelled order ${orderId}.`;
        return prev;
      }

      const remainingDue = Math.max(0, Number((ord.totalAmount - ord.paidAmount).toFixed(2)));
      const splits = normalizePaymentSplits({
        accounts: prev.accounts,
        paymentSplits,
        fallbackAccountCode: paymentAccountCode,
        fallbackAmount: amount,
        capTotal: remainingDue,
      });
      const applied = Number(splits.reduce((s, sp) => s + sp.amount, 0).toFixed(2));
      if (applied <= 0) return prev;

      const splitNote = splits.map((s) => `${s.accountName}: ${s.amount}`).join(', ');
      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date: new Date().toISOString(),
        reference: ord.id,
        description: `Payment collection for ${ord.id} (${ord.customerName}) · ${splitNote}`,
        category: 'Collection',
        createdBy: activeUserName,
        lines: [
          ...splits.map((sp) => ({
            accountCode: sp.accountCode,
            accountName: sp.accountName || sp.accountCode,
            debit: sp.amount,
            credit: 0,
          })),
          { accountCode: arAcc.code, accountName: arAcc.name, debit: 0, credit: applied },
        ],
      });

      const nextAccounts = applyJournalToAccounts(prev.accounts, je);
      const combinedSplits = [...(ord.paymentSplits || []), ...splits];
      const nextOrdPaid = Number((ord.paidAmount + applied).toFixed(2));
      const nextOrders = prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              paidAmount: nextOrdPaid,
              paymentSplits: combinedSplits,
            }
          : o
      );
      const nextInvoices = prev.invoices.map((inv) => {
        if (inv.orderId !== orderId) return inv;
        const invPaid = Number((inv.paidAmount + applied).toFixed(2));
        return {
          ...inv,
          paidAmount: invPaid,
          dueAmount: Math.max(0, Number((inv.dueAmount - applied).toFixed(2))),
          paymentMode: derivePaymentModeLabel(invPaid, inv.grandTotal, combinedSplits),
          updatedAt: new Date().toISOString(),
        };
      });
      const nextCustomers = prev.customers.map((c) =>
        c.id === ord.customerId
          ? {
              ...c,
              outstandingBalance: Math.max(0, Number((c.outstandingBalance - applied).toFixed(2))),
            }
          : c
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ORDER_PAYMENT_COLLECTED',
        module: 'Orders',
        recordId: orderId,
        summary: `Collected ${prev.settings.currencySymbol} ${applied} for ${orderId} (${splitNote})`,
        afterValue: je,
      });

      successMsg = `Collected ${prev.settings.currencySymbol} ${applied} for ${orderId}`;
      return {
        ...prev,
        accounts: nextAccounts,
        journalEntries: [je, ...prev.journalEntries],
        orders: nextOrders,
        invoices: nextInvoices,
        customers: nextCustomers,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (successMsg) showToast(successMsg, 'success');
  };

  const handleCancelOrder = (params: {
    orderId: string;
    cancelDate: string;
    reason: string;
    refundMode: 'refund' | 'advance';
    refundAccountCode?: string;
    refundSplits?: Array<{ accountCode: string; amount: number }>;
  }) => {
    if (!requireAction(activePerms.actions.canCreateOrders, 'cancel orders')) return;
    let blockedMsg = '';
    let successMsg = '';
    commitState((prev) => {
      const ord = prev.orders.find((o) => o.id === params.orderId);
      if (!ord) {
        blockedMsg = `Order ${params.orderId} not found.`;
        return prev;
      }
      const linkedInv = prev.invoices.find(
        (inv) => inv.id === ord.invoiceId || inv.orderId === ord.id
      );
      const cust = prev.customers.find((c) => c.id === ord.customerId);
      const plan = buildOrderCancellationPlan({
        order: ord,
        invoice: linkedInv,
        customer: cust,
        accounts: prev.accounts,
        journalEntries: prev.journalEntries,
        journalId: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        cancelDateIso: dateInputToIso(params.cancelDate),
        reason: params.reason,
        refundMode: params.refundMode,
        refundAccountCode: params.refundAccountCode,
        refundSplits: params.refundSplits,
        userName: activeUserName,
      });

      if (!plan.ok || !plan.updatedOrder) {
        blockedMsg = plan.error || `Could not cancel order ${params.orderId}.`;
        return prev;
      }

      const nextJournals = plan.reversingJournal
        ? [plan.reversingJournal, ...prev.journalEntries]
        : prev.journalEntries;
      const nextAccounts = plan.reversingJournal
        ? applyJournalToAccounts(prev.accounts, plan.reversingJournal)
        : prev.accounts;

      const nextOrders = prev.orders.map((o) =>
        o.id === params.orderId ? plan.updatedOrder! : o
      );
      const nextInvoices = plan.updatedInvoice
        ? prev.invoices.map((inv) =>
            inv.id === plan.updatedInvoice!.id ? plan.updatedInvoice! : inv
          )
        : prev.invoices;
      const nextCustomers = plan.updatedCustomer
        ? prev.customers.map((c) =>
            c.id === plan.updatedCustomer!.id ? plan.updatedCustomer! : c
          )
        : prev.customers;
      const nextTasks = prev.tasks.map((t) =>
        t.autoGenerated && t.linkedRecordId === params.orderId
          ? { ...t, status: 'Completed' as const, title: `[Cancelled] ${t.title}` }
          : t
      );

      const modeSummary =
        plan.cashPaid > 0
          ? params.refundMode === 'refund'
            ? `refunded ${prev.settings.currencySymbol} ${plan.refundAmount}`
            : `kept ${prev.settings.currencySymbol} ${plan.cashPaid} as customer advance`
          : plan.alreadyFullyReversed
            ? 'already reversed in ledger — no extra reversal or refund posted'
            : !plan.reversingJournal
              ? 'no posted ledger balance left to reverse'
              : 'unpaid order voided';

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ORDER_CANCELLED',
        module: 'Orders',
        recordId: params.orderId,
        summary: `Cancelled order ${params.orderId} (${ord.customerName}) · ${modeSummary} · ${params.reason || 'No reason specified'}`,
        beforeValue: ord,
        afterValue: plan.updatedOrder,
      });

      successMsg = `Order ${params.orderId} cancelled (${modeSummary})`;
      return {
        ...prev,
        orders: nextOrders,
        invoices: nextInvoices,
        customers: nextCustomers,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        tasks: nextTasks,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (successMsg) showToast(successMsg, 'success');
  };

  // --- CORPORATE HANDLERS ---

  const handleCreateCorporate = (params: {
    name: string;
    contactPerson: string;
    phone: string;
    address: string;
    billingBasis: BillingBasis;
    billingCycle: BillingCycle;
    cutoffDayOrTime: string;
    copyRetailCatalogueOnce: boolean;
  }) => {
    if (!requireAction(activePerms.actions.canManageCorporate, 'create corporate accounts')) return;
    commitState((prev) => {
      const id = `CORP-${2001 + prev.corporateCustomers.length}`;
      const products = params.copyRetailCatalogueOnce
        ? prev.products.filter((p) => p.active).map((p) => ({ ...p, id: `${id}-${p.id}` }))
        : [];
      const services = params.copyRetailCatalogueOnce
        ? prev.services.filter((s) => s.active).map((s) => ({ ...s, id: `${id}-${s.id}` }))
        : [];
      const prices = params.copyRetailCatalogueOnce
        ? prev.prices.map((pr, idx) => ({
            id: `${id}-pr-${idx}`,
            productId: `${id}-${pr.productId}`,
            serviceId: `${id}-${pr.serviceId}`,
            price: pr.price,
          }))
        : [];

      const newCorp: CorporateCustomer = {
        id,
        name: params.name,
        contactPerson: params.contactPerson,
        phone: params.phone,
        address: params.address,
        billingBasis: params.billingBasis,
        billingCycle: params.billingCycle,
        cutoffDayOrTime: params.cutoffDayOrTime,
        discountPct: 0,
        outstandingBalance: 0,
        advanceBalance: 0,
        registeredAt: new Date().toISOString(),
        notes: '',
        brandColor: getCorporateBrandColor(prev.corporateCustomers.length),
        products,
        services,
        prices,
      };

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORPORATE_ACCOUNT_CREATED',
        module: 'Corporate',
        recordId: id,
        summary: `Created corporate account ${params.name} (${params.billingBasis})`,
        afterValue: { id, billingBasis: params.billingBasis, copiedRetail: params.copyRetailCatalogueOnce },
      });

      return {
        ...prev,
        corporateCustomers: [...prev.corporateCustomers, newCorp],
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handleUpdateCorporateBillingBasis = (corpId: string, basis: BillingBasis) => {
    if (!requireAction(activePerms.actions.canManageCorporate, 'update corporate billing basis')) return;
    commitState((prev) => {
      const target = prev.corporateCustomers.find((c) => c.id === corpId);
      const nextCorps = prev.corporateCustomers.map((c) =>
        c.id === corpId ? { ...c, billingBasis: basis } : c
      );
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_BILLING_BASIS_CHANGED',
        module: 'Corporate',
        recordId: corpId,
        summary: `Changed ${target?.name} billing basis to ${basis}`,
        beforeValue: target?.billingBasis,
        afterValue: basis,
      });
      return { ...prev, corporateCustomers: nextCorps, blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleAddCorporateProduct = (corpId: string, name: string, type: string) => {
    if (
      !requireAction(
        activePerms.actions.canManageCorporate || activePerms.actions.canOverridePrices,
        'edit corporate catalogue'
      )
    ) {
      return;
    }
    commitState((prev) => ({
      ...prev,
      corporateCustomers: prev.corporateCustomers.map((c) =>
        c.id === corpId
          ? {
              ...c,
              products: [...c.products, { id: `${corpId}-p-${Date.now()}`, name, type, active: true }],
            }
          : c
      ),
    }));
  };

  const handleAddCorporateService = (corpId: string, name: string) => {
    if (
      !requireAction(
        activePerms.actions.canManageCorporate || activePerms.actions.canOverridePrices,
        'edit corporate catalogue'
      )
    ) {
      return;
    }
    commitState((prev) => ({
      ...prev,
      corporateCustomers: prev.corporateCustomers.map((c) =>
        c.id === corpId
          ? {
              ...c,
              services: [...c.services, { id: `${corpId}-s-${Date.now()}`, name, active: true }],
            }
          : c
      ),
    }));
  };

  const handleUpsertCorporatePrice = (
    corpId: string,
    productId: string,
    serviceId: string,
    price: number
  ) => {
    if (!requireAction(activePerms.actions.canOverridePrices || activePerms.actions.canManageCorporate, 'edit corporate pricing')) return;
    commitState((prev) => {
      const nextCorps = prev.corporateCustomers.map((c) => {
        if (c.id !== corpId) return c;
        const existing = c.prices.find((p) => p.productId === productId && p.serviceId === serviceId);
        const nextPrices = existing
          ? c.prices.map((p) => (p.id === existing.id ? { ...p, price } : p))
          : [...c.prices, { id: `cpr-${Date.now()}`, productId, serviceId, price }];
        return { ...c, prices: nextPrices };
      });
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_PRICE_UPDATED',
        module: 'Corporate',
        recordId: corpId,
        summary: `Updated private rate in ${corpId} to ${prev.settings.currencySymbol} ${price}`,
        afterValue: { productId, serviceId, price },
      });
      return { ...prev, corporateCustomers: nextCorps, blackBox: [bb, ...prev.blackBox] };
    });
  };

  const handleLogCorporateMovement = (params: {
    customOrderId?: string;
    advanceOrderCounterTo?: number;
    corporateId: string;
    event: CorporateMovementType;
    productId: string;
    serviceId: string;
    qty: number;
    reason: string;
    date?: string;
  }) => {
    commitState((prev) => {
      const corp = prev.corporateCustomers.find((c) => c.id === params.corporateId);
      if (!corp) return prev;
      const prod = corp.products.find((p) => p.id === params.productId);
      const srv = corp.services.find((s) => s.id === params.serviceId);
      if (!prod || !srv) return prev;

      const price =
        corp.prices.find((p) => p.productId === prod.id && p.serviceId === srv.id)?.price ?? 0;

      const isInbound = params.event === 'Received' || params.event === 'Adjustment';
      const isNeutral = params.event === 'Rewash';
      const qtyDelta = isNeutral ? 0 : isInbound ? params.qty : -params.qty;

      const priorPending = prev.corporateMovements
        .filter(
          (m) =>
            m.corporateId === corp.id &&
            m.productId === prod.id &&
            m.serviceId === srv.id
        )
        .reduce((s, m) => s + m.qtyDelta, 0);

      const genCorpOrd = generateNextSmartId(prev, 'corporateOrder');
      const existingCorpOrd = getExistingIdsForType(prev, 'corporateOrder');
      const reqOrderId = params.customOrderId?.trim();
      const orderId =
        reqOrderId && !existingCorpOrd.has(reqOrderId.toLowerCase()) ? reqOrderId : genCorpOrd.id;

      const corpOrdRule = prev.idFormats?.corporateOrder || DEFAULT_ID_FORMATS.corporateOrder;
      const nextCounter = Math.max(
        corpOrdRule.nextNumber,
        orderId === genCorpOrd.id ? genCorpOrd.nextCounter : corpOrdRule.nextNumber,
        params.advanceOrderCounterTo ?? 0
      );

      const movDate = params.date ? dateInputToIso(params.date) : new Date().toISOString();

      const newMov: CorporateMovement = {
        id: formatSequentialDeviceId('CMOV', 101 + prev.corporateMovements.length),
        orderId,
        corporateId: corp.id,
        date: movDate,
        event: params.event,
        productId: prod.id,
        productName: prod.name,
        serviceId: srv.id,
        serviceName: srv.name,
        qtyDelta,
        pendingAfter: Math.max(0, priorPending + qtyDelta),
        unitPriceSnapshot: price,
        billedQty: 0,
        reason: params.reason,
        user: activeUserName,
      };

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: `CORP_MOVEMENT_${params.event.toUpperCase()}`,
        module: 'Corporate',
        recordId: orderId,
        summary: `${corp.name} (${orderId}): ${params.event} ${params.qty} ${prod.name} (${srv.name}). Pending: ${newMov.pendingAfter}`,
        afterValue: newMov,
      });

      return {
        ...prev,
        idFormats: {
          ...DEFAULT_ID_FORMATS,
          ...(prev.idFormats || {}),
          corporateOrder: { ...corpOrdRule, nextNumber: nextCounter },
        },
        corporateMovements: [...prev.corporateMovements, newMov],
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handleGenerateCorporateInvoice = (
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
  ) => {
    if (!requireAction(activePerms.actions.canManageCorporate, 'generate corporate invoices')) return;
    commitState((prev) => {
      const corp = prev.corporateCustomers.find((c) => c.id === corpId);
      if (!corp) return prev;

      const eligibleMovements = prev.corporateMovements.filter((m) => {
        if (m.corporateId !== corpId || m.isOpening) return false;
        return corp.billingBasis === 'Delivered-wise'
          ? m.event === 'Delivered' && Math.abs(m.qtyDelta) > m.billedQty
          : m.event === 'Received' && m.qtyDelta > m.billedQty;
      });
      if (eligibleMovements.length === 0) return prev;

      const genCorpInv = generateNextSmartId(prev, 'corporateInvoice');
      const existingInv = getExistingIdsForType(prev, 'corporateInvoice');
      const reqInvId = options?.customInvoiceId?.trim();
      const invoiceId =
        reqInvId && !existingInv.has(reqInvId.toLowerCase()) ? reqInvId : genCorpInv.id;

      const corpInvRule = prev.idFormats?.corporateInvoice || DEFAULT_ID_FORMATS.corporateInvoice;
      const nextInvCounter = Math.max(
        corpInvRule.nextNumber,
        invoiceId === genCorpInv.id ? genCorpInv.nextCounter : corpInvRule.nextNumber,
        options?.advanceCounterTo ?? 0
      );

      const issuedAt = options?.issuedAt
        ? dateInputToIso(options.issuedAt)
        : new Date().toISOString();
      const issuedMs = new Date(issuedAt).getTime();
      const dueDate = options?.dueDate
        ? dateInputToIso(options.dueDate)
        : new Date((Number.isNaN(issuedMs) ? Date.now() : issuedMs) + 7 * 86400000).toISOString();

      const lines = eligibleMovements.map((m) => {
        const qty = Math.abs(m.qtyDelta) - m.billedQty;
        const rate =
          corp.prices.find((p) => p.productId === m.productId && p.serviceId === m.serviceId)
            ?.price ?? m.unitPriceSnapshot;
        const rawLineDisc = options?.lineDiscounts?.[m.id] ?? 0;
        const calc = computeLineNetAmount(qty, rate, rawLineDisc);
        return {
          productName: m.productName,
          serviceName: m.serviceName,
          quantity: qty,
          unitPrice: rate,
          discount: calc.discount,
          total: calc.net,
        };
      });

      const subtotal = Number(lines.reduce((s, l) => s + l.total, 0).toFixed(2));
      let discountTotal = 0;
      if (options?.customDiscountType === 'amount') {
        discountTotal = Number(
          Math.min(subtotal, Math.max(0, Number(options.customDiscountValue) || 0)).toFixed(2)
        );
      } else if (options?.customDiscountType === 'percent') {
        const pct = Math.min(100, Math.max(0, Number(options.customDiscountValue) || 0));
        discountTotal = Number(((subtotal * pct) / 100).toFixed(2));
      } else {
        discountTotal = Number(((subtotal * corp.discountPct) / 100).toFixed(2));
      }
      const grandTotal = Number(Math.max(0, subtotal - discountTotal).toFixed(2));

      const newInvoice: Invoice = {
        id: invoiceId,
        corporateId: corp.id,
        customerId: corp.id,
        customerName: corp.name,
        customerPhone: corp.phone,
        customerAddress: corp.address,
        isCorporate: true,
        billingBasis: corp.billingBasis,
        periodCovered: periodLabel,
        issuedAt,
        dueDate,
        lines,
        subtotal,
        discountTotal,
        extraCharges: 0,
        grandTotal,
        paidAmount: 0,
        dueAmount: grandTotal,
        paymentTerms: 'Net 7 Days',
        paymentMode: derivePaymentModeLabel(0, grandTotal),
        termsAndConditions: `Corporate ${corp.billingBasis} statement for ${periodLabel}.${
          discountTotal > 0
            ? ` Custom discount applied: ${prev.settings.currencySymbol} ${discountTotal.toFixed(2)}.`
            : ''
        }`,
        reprintCount: 0,
        updatedAt: new Date().toISOString(),
        logoSizeSnapshot: prev.settings.companyLogoSize || 'Medium',
        showBrandNameSnapshot: prev.settings.showBrandNameWithLogo ?? true,
        companyNameSnapshot: prev.settings.companyName,
        companyAddressSnapshot: prev.settings.companyAddress,
        companyPhoneSnapshot: prev.settings.companyPhone,
      };

      const eligibleIds = new Set(eligibleMovements.map((m) => m.id));
      const nextMovements = prev.corporateMovements.map((m) =>
        eligibleIds.has(m.id)
          ? { ...m, billedQty: Math.abs(m.qtyDelta), invoiceId }
          : m
      );

      const arAcc = prev.accounts.find((a) => a.code === '1110');
      const revAcc = prev.accounts.find((a) => a.code === '4020');
      let nextAccounts = prev.accounts;
      let nextJournals = prev.journalEntries;

      if (arAcc && revAcc && grandTotal > 0) {
        const je = buildJournalEntry({
          id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
          date: issuedAt,
          reference: invoiceId,
          description: `Corporate ${corp.billingBasis} invoice ${invoiceId} (${corp.name})`,
          category: 'Sales',
          createdBy: activeUserName,
          lines: [
            { accountCode: arAcc.code, accountName: arAcc.name, debit: grandTotal, credit: 0 },
            { accountCode: revAcc.code, accountName: revAcc.name, debit: 0, credit: grandTotal },
          ],
        });
        nextAccounts = applyJournalToAccounts(prev.accounts, je);
        nextJournals = [je, ...prev.journalEntries];
      }

      const nextCorps = prev.corporateCustomers.map((c) =>
        c.id === corpId
          ? { ...c, outstandingBalance: Number((c.outstandingBalance + grandTotal).toFixed(2)) }
          : c
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_INVOICE_GENERATED',
        module: 'Corporate',
        recordId: invoiceId,
        summary: `Generated ${corp.billingBasis} invoice ${invoiceId} for ${corp.name} (${prev.settings.currencySymbol} ${grandTotal})`,
        afterValue: newInvoice,
      });

      let nextBlackBox = [bb, ...prev.blackBox];
      if (options?.approvedZeroPriceLines && options.approvedZeroPriceLines.length > 0) {
        const zpBb = createBlackBoxEvent(nextBlackBox, {
          user: activeUserName,
          role: currentUserRole,
          action: 'ZERO_PRICE_INVOICE_APPROVED',
          module: 'Corporate',
          recordId: invoiceId,
          summary: `User confirmed zero-price corporate invoice ${invoiceId} (${options.approvedZeroPriceLines.length} zero-price/zero-qty lines)`,
          afterValue: options.approvedZeroPriceLines,
        });
        nextBlackBox = [zpBb, ...nextBlackBox];
      }

      return {
        ...prev,
        idFormats: {
          ...DEFAULT_ID_FORMATS,
          ...(prev.idFormats || {}),
          corporateInvoice: {
            ...corpInvRule,
            nextNumber: nextInvCounter,
          },
        },
        corporateMovements: nextMovements,
        invoices: [newInvoice, ...prev.invoices],
        accounts: nextAccounts,
        journalEntries: nextJournals,
        corporateCustomers: nextCorps,
        blackBox: nextBlackBox,
      };
    });
  };

  const handleCollectCorporatePayment = (
    corpId: string,
    amount: number,
    accountCode: string,
    paymentSplits?: Array<{ accountCode: string; amount: number }>,
    targetInvoiceId?: string
  ) => {
    if (!requireAction(activePerms.actions.canCollectPayments, 'collect corporate payments')) return;
    commitState((prev) => {
      const corp = prev.corporateCustomers.find((c) => c.id === corpId);
      const arAcc = prev.accounts.find((a) => a.code === '1110');
      if (!corp || !arAcc) return prev;

      const splits = normalizePaymentSplits({
        accounts: prev.accounts,
        paymentSplits,
        fallbackAccountCode: accountCode,
        fallbackAmount: amount,
      });
      const totalPaid = Number(splits.reduce((s, sp) => s + sp.amount, 0).toFixed(2));
      if (totalPaid <= 0) return prev;

      const cleanTargetInv = targetInvoiceId?.trim();
      const splitNote = splits.map((s) => `${s.accountName}: ${s.amount}`).join(', ');
      const targetSuffix = cleanTargetInv ? ` · Invoice ${cleanTargetInv}` : '';
      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date: new Date().toISOString(),
        reference: cleanTargetInv || corp.id,
        description: `Corporate payment received from ${corp.name}${targetSuffix} (${splitNote})`,
        category: 'Collection',
        createdBy: activeUserName,
        lines: [
          ...splits.map((sp) => ({
            accountCode: sp.accountCode,
            accountName: sp.accountName || sp.accountCode,
            debit: sp.amount,
            credit: 0,
          })),
          { accountCode: arAcc.code, accountName: arAcc.name, debit: 0, credit: totalPaid },
        ],
      });

      const nextAccounts = applyJournalToAccounts(prev.accounts, je);
      const nextCorps = prev.corporateCustomers.map((c) =>
        c.id === corpId
          ? { ...c, outstandingBalance: Math.max(0, Number((c.outstandingBalance - totalPaid).toFixed(2))) }
          : c
      );

      const nextInvoices = allocateCorporatePaymentToInvoices({
        invoices: prev.invoices,
        corpId,
        totalPaid,
        splits,
        targetInvoiceId: cleanTargetInv,
      });

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_PAYMENT_COLLECTED',
        module: 'Corporate',
        recordId: cleanTargetInv || corpId,
        summary: `Collected ${prev.settings.currencySymbol} ${totalPaid} from ${corp.name}${targetSuffix} (${splitNote})`,
        afterValue: je,
      });

      return {
        ...prev,
        accounts: nextAccounts,
        journalEntries: [je, ...prev.journalEntries],
        corporateCustomers: nextCorps,
        invoices: nextInvoices,
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  // --- INVENTORY & SUPPLIERS ---

  const handleAddChemical = (chem: Omit<ChemicalItem, 'id'>) => {
    if (!requireAction(activePerms.actions.canAdjustInventory, 'add chemical inventory items')) return;
    commitState((prev) => ({
      ...prev,
      chemicals: [...prev.chemicals, { ...chem, id: formatSequentialDeviceId('CHEM', 10 + prev.chemicals.length) }],
    }));
  };

  const handleRecordStockMovement = (params: {
    itemId: string;
    type: StockMovement['type'];
    qty: number;
    unitCost: number;
    reason: string;
    reference: string;
    paymentType?: 'Cash' | 'Bank' | 'Credit';
    paymentAccountCode?: string;
  }) => {
    if (!requireAction(activePerms.actions.canAdjustInventory, 'record chemical stock movements')) return;
    commitState((prev) => {
      const chem = prev.chemicals.find((c) => c.id === params.itemId);
      if (!chem) return prev;
      const isAdd = params.type === 'Received';
      const delta = isAdd ? params.qty : -params.qty;
      const nextQty = Math.max(0, Number((chem.currentQty + delta).toFixed(2)));
      const value = Number((params.qty * params.unitCost).toFixed(2));

      const mov: StockMovement = {
        id: formatSequentialDeviceId('SMOV', 10 + prev.stockMovements.length),
        itemId: chem.id,
        itemName: chem.name,
        date: new Date().toISOString(),
        type: params.type,
        qty: params.qty,
        unitCost: params.unitCost,
        reason: params.reason,
        reference: params.reference,
        paymentType: params.paymentType,
        paymentAccountCode: params.paymentAccountCode,
      };

      let nextAccounts = prev.accounts;
      let nextJournals = prev.journalEntries;
      let nextSuppliers = prev.suppliers;

      const invAcc = prev.accounts.find((a) => a.code === '1200');
      const chemExpAcc = prev.accounts.find((a) => a.code === '5010');
      const apAcc = prev.accounts.find((a) => a.code === '2010');

      if (params.type === 'Received' && invAcc && value > 0) {
        const isCredit =
          params.paymentAccountCode === 'CREDIT' ||
          (!params.paymentAccountCode && params.paymentType === 'Credit');
        const resolvedAccountCode =
          params.paymentAccountCode && params.paymentAccountCode !== 'CREDIT'
            ? params.paymentAccountCode
            : params.paymentType === 'Cash'
            ? '1010'
            : params.paymentType === 'Bank'
            ? '1020'
            : undefined;
        const creditAcc = isCredit
          ? apAcc
          : prev.accounts.find((a) => a.code === resolvedAccountCode) || apAcc;
        if (creditAcc) {
          const je = buildJournalEntry({
            id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
            date: mov.date,
            reference: mov.reference,
            description: `Chemical purchase: ${params.qty} ${chem.unit} ${chem.name} (${creditAcc.name})`,
            category: 'Purchase',
            createdBy: activeUserName,
            lines: [
              { accountCode: invAcc.code, accountName: invAcc.name, debit: value, credit: 0 },
              { accountCode: creditAcc.code, accountName: creditAcc.name, debit: 0, credit: value },
            ],
          });
          nextAccounts = applyJournalToAccounts(prev.accounts, je);
          nextJournals = [je, ...prev.journalEntries];
          if (creditAcc.code === '2010') {
            nextSuppliers = prev.suppliers.map((s) =>
              s.id === chem.supplierId
                ? { ...s, dueBalance: Number((s.dueBalance + value).toFixed(2)) }
                : s
            );
          }
        }
      } else if ((params.type === 'Consumed' || params.type === 'Issued' || params.type === 'Damaged') && invAcc && chemExpAcc && value > 0) {
        const je = buildJournalEntry({
          id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
          date: mov.date,
          reference: mov.reference,
          description: `Chemical ${params.type.toLowerCase()}: ${params.qty} ${chem.unit} ${chem.name}`,
          category: 'Expense',
          createdBy: activeUserName,
          lines: [
            { accountCode: chemExpAcc.code, accountName: chemExpAcc.name, debit: value, credit: 0 },
            { accountCode: invAcc.code, accountName: invAcc.name, debit: 0, credit: value },
          ],
        });
        nextAccounts = applyJournalToAccounts(prev.accounts, je);
        nextJournals = [je, ...prev.journalEntries];
      }

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: `STOCK_${params.type.toUpperCase()}`,
        module: 'Inventory',
        recordId: chem.id,
        summary: `${params.type} ${params.qty} ${chem.unit} of ${chem.name}. Remaining: ${nextQty}`,
        beforeValue: chem.currentQty,
        afterValue: nextQty,
      });

      return {
        ...prev,
        chemicals: prev.chemicals.map((c) => (c.id === chem.id ? { ...c, currentQty: nextQty } : c)),
        stockMovements: [...prev.stockMovements, mov],
        accounts: nextAccounts,
        journalEntries: nextJournals,
        suppliers: nextSuppliers,
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handleAddSupplier = (sup: Omit<Supplier, 'id' | 'dueBalance'>) => {
    if (!requireAction(activePerms.actions.canAdjustInventory, 'add suppliers')) return;
    commitState((prev) => ({
      ...prev,
      suppliers: [
        ...prev.suppliers,
        { ...sup, id: formatSequentialDeviceId('SUP', 10 + prev.suppliers.length), dueBalance: 0 },
      ],
    }));
  };

  const handlePaySupplier = (supplierId: string, amount: number, accountCode: string) => {
    if (!requireAction(activePerms.actions.canAdjustInventory || activePerms.actions.canPostAccounting, 'pay suppliers')) return;
    commitState((prev) => {
      const sup = prev.suppliers.find((s) => s.id === supplierId);
      const payAcc = prev.accounts.find((a) => a.code === accountCode);
      const apAcc = prev.accounts.find((a) => a.code === '2010');
      if (!sup || !payAcc || !apAcc) return prev;

      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date: new Date().toISOString(),
        reference: sup.id,
        description: `Supplier payment to ${sup.name}`,
        category: 'Supplier Payment',
        createdBy: activeUserName,
        lines: [
          { accountCode: apAcc.code, accountName: apAcc.name, debit: amount, credit: 0 },
          { accountCode: payAcc.code, accountName: payAcc.name, debit: 0, credit: amount },
        ],
      });

      const nextAccounts = applyJournalToAccounts(prev.accounts, je);
      const nextSuppliers = prev.suppliers.map((s) =>
        s.id === supplierId
          ? { ...s, dueBalance: Math.max(0, Number((s.dueBalance - amount).toFixed(2))) }
          : s
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'SUPPLIER_PAID',
        module: 'Inventory',
        recordId: sup.id,
        summary: `Paid ${prev.settings.currencySymbol} ${amount} to supplier ${sup.name}`,
        afterValue: je,
      });

      return {
        ...prev,
        accounts: nextAccounts,
        journalEntries: [je, ...prev.journalEntries],
        suppliers: nextSuppliers,
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  // --- ACCOUNTING HANDLERS ---

  const handlePostOwnerDraw = (
    amount: number,
    paymentAccountCode: string,
    note: string,
    date?: string
  ) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'post owner draw entries')) return;
    commitState((prev) => {
      const drawAcc = prev.accounts.find((a) => a.code === '3020');
      const payAcc = prev.accounts.find((a) => a.code === paymentAccountCode);
      if (!drawAcc || !payAcc) return prev;

      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date: date ? dateInputToIso(date) : new Date().toISOString(),
        reference: `DRAW-${Date.now().toString().slice(-4)}`,
        description: `Owner Draw: ${note}`,
        category: 'Owner Draw',
        createdBy: activeUserName,
        lines: [
          { accountCode: drawAcc.code, accountName: drawAcc.name, debit: amount, credit: 0 },
          { accountCode: payAcc.code, accountName: payAcc.name, debit: 0, credit: amount },
        ],
      });

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'OWNER_DRAW',
        module: 'Accounting',
        recordId: je.id,
        summary: `Posted Owner Draw ${prev.settings.currencySymbol} ${amount} from ${payAcc.name}`,
        afterValue: je,
      });

      return {
        ...prev,
        accounts: applyJournalToAccounts(prev.accounts, je),
        journalEntries: [je, ...prev.journalEntries],
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handlePostCashIn = (params: {
    inflowType: 'Owner Capital' | 'Loan Received' | 'Other Inflow';
    amount: number;
    toAccountCode: string;
    note: string;
    date?: string;
  }) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'post cash inflow entries')) return;
    commitState((prev) => {
      const toAcc = prev.accounts.find((a) => a.code === params.toAccountCode);
      const creditCode =
        params.inflowType === 'Owner Capital'
          ? '3010'
          : params.inflowType === 'Loan Received'
          ? '2200'
          : '3030';
      const creditAcc = prev.accounts.find((a) => a.code === creditCode);
      if (!toAcc || !creditAcc) return prev;

      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date: params.date ? dateInputToIso(params.date) : new Date().toISOString(),
        reference: `IN-${Date.now().toString().slice(-4)}`,
        description: `${params.inflowType}: ${params.note}`,
        category: params.inflowType === 'Loan Received' ? 'Loan' : 'Owner Capital',
        createdBy: activeUserName,
        lines: [
          { accountCode: toAcc.code, accountName: toAcc.name, debit: params.amount, credit: 0 },
          { accountCode: creditAcc.code, accountName: creditAcc.name, debit: 0, credit: params.amount },
        ],
      });

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CASH_IN_POSTED',
        module: 'Accounting',
        recordId: je.id,
        summary: `Posted ${params.inflowType} ${prev.settings.currencySymbol} ${params.amount} into ${toAcc.name}`,
        afterValue: je,
      });

      return {
        ...prev,
        accounts: applyJournalToAccounts(prev.accounts, je),
        journalEntries: [je, ...prev.journalEntries],
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handlePostTransfer = (
    fromCode: string,
    toCode: string,
    amount: number,
    note: string,
    date?: string
  ) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'post internal account transfers')) return;
    commitState((prev) => {
      const fromAcc = prev.accounts.find((a) => a.code === fromCode);
      const toAcc = prev.accounts.find((a) => a.code === toCode);
      if (!fromAcc || !toAcc) return prev;

      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date: date ? dateInputToIso(date) : new Date().toISOString(),
        reference: `XFER-${Date.now().toString().slice(-4)}`,
        description: note,
        category: 'Transfer',
        createdBy: activeUserName,
        lines: [
          { accountCode: toAcc.code, accountName: toAcc.name, debit: amount, credit: 0 },
          { accountCode: fromAcc.code, accountName: fromAcc.name, debit: 0, credit: amount },
        ],
      });

      return {
        ...prev,
        accounts: applyJournalToAccounts(prev.accounts, je),
        journalEntries: [je, ...prev.journalEntries],
      };
    });
  };

  const handlePostManualJournal = (params: {
    description: string;
    reference: string;
    category: JournalEntry['category'];
    debitCode: string;
    creditCode: string;
    amount: number;
    date?: string;
  }) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'post manual journals')) return;
    commitState((prev) => {
      const dr = prev.accounts.find((a) => a.code === params.debitCode);
      const cr = prev.accounts.find((a) => a.code === params.creditCode);
      if (!dr || !cr) return prev;

      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date: params.date ? dateInputToIso(params.date) : new Date().toISOString(),
        reference: params.reference,
        description: params.description,
        category: params.category,
        createdBy: activeUserName,
        lines: [
          { accountCode: dr.code, accountName: dr.name, debit: params.amount, credit: 0 },
          { accountCode: cr.code, accountName: cr.name, debit: 0, credit: params.amount },
        ],
      });

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'MANUAL_JOURNAL_POSTED',
        module: 'Accounting',
        recordId: je.id,
        summary: `Manual journal ${je.id}: Dr ${dr.name} / Cr ${cr.name} (${prev.settings.currencySymbol} ${params.amount})`,
        afterValue: je,
      });

      return {
        ...prev,
        accounts: applyJournalToAccounts(prev.accounts, je),
        journalEntries: [je, ...prev.journalEntries],
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handleReverseJournal = (entryId: string) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'reverse journal entries')) return;
    let blockedMsg = '';
    let successMsg = '';
    commitState((prev) => {
      const orig = prev.journalEntries.find((j) => j.id === entryId);
      if (!orig) {
        blockedMsg = `Journal entry ${entryId} not found.`;
        return prev;
      }
      if (orig.reversedByEntryId) {
        blockedMsg = `Journal entry ${entryId} is already reversed by ${orig.reversedByEntryId}.`;
        return prev;
      }
      const linked = findLinkedOrderOrInvoiceForJournal(
        orig,
        prev.orders,
        prev.invoices,
        prev.journalEntries
      );
      if (linked) {
        blockedMsg =
          linked.type === 'order'
            ? `Blocked: ${entryId} is linked to Order ${linked.id}. Use Cancel Order or Edit Order instead.`
            : `Blocked: ${entryId} is linked to Invoice ${linked.id}. Edit or void the invoice instead.`;
        return prev;
      }

      const revId = formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length);
      const reversal = buildJournalEntry({
        id: revId,
        date: new Date().toISOString(),
        reference: `REV-${orig.id}`,
        description: `Auditable reversal of ${orig.id}: ${orig.description}`,
        category: 'Reversal',
        createdBy: activeUserName,
        reversesEntryId: orig.id,
        lines: orig.lines.map((l) => ({
          accountCode: l.accountCode,
          accountName: l.accountName,
          debit: l.credit,
          credit: l.debit,
        })),
      });

      const nextJournals = [
        reversal,
        ...prev.journalEntries.map((j) => (j.id === orig.id ? { ...j, reversedByEntryId: revId } : j)),
      ];

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'JOURNAL_REVERSED',
        module: 'Accounting',
        recordId: orig.id,
        summary: `Reversed journal ${orig.id} via auditable entry ${revId}`,
        beforeValue: orig,
        afterValue: reversal,
      });

      successMsg = `Reversed journal ${orig.id} via ${revId}`;
      return {
        ...prev,
        accounts: applyJournalToAccounts(prev.accounts, reversal),
        journalEntries: nextJournals,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (successMsg) showToast(successMsg, 'success');
  };

  const handleAddAccount = (
    code: string,
    name: string,
    type: AccountType,
    channel?: MoneySourceChannel,
    walletOptions?: {
      walletType?: string;
      cashOutChargePercent?: number;
      cashOutChargeFlat?: number;
    }
  ) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'create ledger accounts')) return;
    commitState((prev) => {
      const cleanCode = code.trim();
      const cleanName = name.trim();
      if (!cleanCode || !cleanName || prev.accounts.some((a) => a.code === cleanCode)) return prev;
      const inferredChannel =
        type === 'Asset' && (cleanCode.startsWith('10') || channel)
          ? channel || inferMoneyChannel(cleanName)
          : undefined;
      const isWallet = inferredChannel === 'E-Wallet';
      const newAcc: Account = {
        code: cleanCode,
        name: cleanName,
        type,
        balance: 0,
        channel: inferredChannel,
        walletType: isWallet ? walletOptions?.walletType?.trim() || undefined : undefined,
        cashOutChargePercent: isWallet
          ? Math.max(0, Number(walletOptions?.cashOutChargePercent) || 0)
          : undefined,
        cashOutChargeFlat: isWallet
          ? Math.max(0, Number(walletOptions?.cashOutChargeFlat) || 0)
          : undefined,
        active: true,
      };
      const nextDraftCashBanks =
        prev.openingBalance.status !== 'finalized' && isMoneySourceAccount(newAcc)
          ? prev.openingBalance.cashAndBanks.some((c) => c.accountCode === cleanCode)
            ? prev.openingBalance.cashAndBanks
            : [
                ...prev.openingBalance.cashAndBanks,
                {
                  accountCode: cleanCode,
                  accountName: cleanName,
                  balance: 0,
                  channel: inferredChannel,
                  maintain: true,
                  walletType: newAcc.walletType,
                  cashOutChargePercent: newAcc.cashOutChargePercent,
                  cashOutChargeFlat: newAcc.cashOutChargeFlat,
                },
              ]
          : prev.openingBalance.cashAndBanks;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ACCOUNT_CREATED',
        module: 'Accounting',
        recordId: cleanCode,
        summary: `Added ledger account ${cleanCode} · ${cleanName} (${type})`,
        afterValue: newAcc,
      });
      return {
        ...prev,
        accounts: [...prev.accounts, newAcc],
        openingBalance: {
          ...prev.openingBalance,
          cashAndBanks: nextDraftCashBanks,
        },
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Added account ${name.trim()}.`);
  };

  const handleDeleteAccount = (accountCode: string) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'delete ledger accounts')) return;
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.accounts.find((a) => a.code === accountCode);
      if (!target) {
        blockedMsg = `Account ${accountCode} not found.`;
        return prev;
      }
      const hasJournals = prev.journalEntries.some((j) =>
        j.lines.some((l) => l.accountCode === accountCode)
      );
      if (hasJournals || Math.abs(target.balance) > 0.009) {
        blockedMsg = `Cannot delete account ${accountCode} because it has journal history or a non-zero balance.`;
        return prev;
      }
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ACCOUNT_DELETED',
        module: 'Accounting',
        recordId: accountCode,
        summary: `Deleted unused ledger account ${accountCode} · ${target.name}`,
        beforeValue: target,
      });
      didDelete = true;
      return {
        ...prev,
        accounts: prev.accounts.filter((a) => a.code !== accountCode),
        openingBalance: {
          ...prev.openingBalance,
          cashAndBanks: prev.openingBalance.cashAndBanks.filter(
            (cb) => cb.accountCode !== accountCode
          ),
        },
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast('Account removed.');
  };

  const handleDeactivateAccount = (accountCode: string) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'deactivate ledger accounts')) return;
    commitState((prev) => ({
      ...prev,
      accounts: prev.accounts.map((a) =>
        a.code === accountCode ? { ...a, active: false } : a
      ),
    }));
    showToast('Account marked inactive for new transactions.');
  };

  const handleQuickAddMoneyAccount = (params: QuickAddMoneyAccountParams): string | null => {
    const canAdd =
      activePerms.actions.canCollectPayments ||
      activePerms.actions.canPostAccounting ||
      activePerms.actions.canCreateOrders;
    if (!requireAction(canAdd, 'add payment methods')) return null;

    const cleanName = params.name.trim();
    if (!cleanName) return null;

    const newCode = generateNextMoneyAccountCode(state.accounts);
    const isWallet = params.channel === 'E-Wallet';
    const walletType = isWallet ? params.walletType?.trim() || undefined : undefined;
    const cashOutChargePercent = isWallet
      ? Math.max(0, Number(params.cashOutChargePercent) || 0)
      : undefined;
    const cashOutChargeFlat = isWallet
      ? Math.max(0, Number(params.cashOutChargeFlat) || 0)
      : undefined;

    commitState((prev) => {
      const code = prev.accounts.some((a) => a.code === newCode)
        ? generateNextMoneyAccountCode(prev.accounts)
        : newCode;
      const newAcc: Account = {
        code,
        name: cleanName,
        type: 'Asset',
        balance: 0,
        channel: params.channel,
        walletType,
        cashOutChargePercent,
        cashOutChargeFlat,
        active: true,
      };
      const nextDraftCashBanks =
        prev.openingBalance.status !== 'finalized'
          ? [
              ...prev.openingBalance.cashAndBanks,
              {
                accountCode: code,
                accountName: cleanName,
                balance: 0,
                channel: params.channel,
                maintain: true,
                walletType,
                cashOutChargePercent,
                cashOutChargeFlat,
              },
            ]
          : prev.openingBalance.cashAndBanks;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ACCOUNT_CREATED',
        module: 'Accounting',
        recordId: code,
        summary: `Quick-added custom payment method ${code} · ${cleanName} (${params.channel})`,
        afterValue: newAcc,
      });
      return {
        ...prev,
        accounts: [...prev.accounts, newAcc],
        openingBalance: {
          ...prev.openingBalance,
          cashAndBanks: nextDraftCashBanks,
        },
        blackBox: [bb, ...prev.blackBox],
      };
    });

    showToast(`Added payment method "${cleanName}".`);
    return newCode;
  };

  const handlePostSuddenMoneyAdjustment = (params: {
    accountCode: string;
    direction: 'Add' | 'Deduct';
    amount: number;
    offsetAccountCode: string;
    reason: string;
    date?: string;
  }) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'post sudden money adjustments')) return;
    const cleanReason = params.reason.trim();
    const amt = Number(params.amount);
    if (!cleanReason || Number.isNaN(amt) || amt <= 0) return;

    let toastText = '';
    commitState((prev) => {
      const moneyAcc = prev.accounts.find((a) => a.code === params.accountCode);
      const offsetAcc = prev.accounts.find((a) => a.code === params.offsetAccountCode);
      if (!moneyAcc || !offsetAcc || moneyAcc.code === offsetAcc.code) return prev;

      const beforeBal = moneyAcc.balance;
      const isAdd = params.direction === 'Add';
      const jeDate = params.date
        ? `${params.date}T12:00:00.000Z`
        : new Date().toISOString();

      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE-ADJ', 1001 + prev.journalEntries.length),
        date: jeDate,
        reference: isAdd ? 'SUDDEN-ADD' : 'SUDDEN-DEDUCT',
        description: `Sudden ${isAdd ? 'Add' : 'Deduct'} (${moneyAcc.name} ↔ ${offsetAcc.name}): ${cleanReason}`,
        category: 'Sudden Adjustment',
        createdBy: activeUserName,
        lines: isAdd
          ? [
              { accountCode: moneyAcc.code, accountName: moneyAcc.name, debit: amt, credit: 0 },
              { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: 0, credit: amt },
            ]
          : [
              { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: amt, credit: 0 },
              { accountCode: moneyAcc.code, accountName: moneyAcc.name, debit: 0, credit: amt },
            ],
      });

      const nextAccounts = applyJournalToAccounts(prev.accounts, je);
      const afterBal = nextAccounts.find((a) => a.code === moneyAcc.code)?.balance ?? beforeBal;

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: isAdd ? 'SUDDEN_MONEY_ADDED' : 'SUDDEN_MONEY_DEDUCTED',
        module: 'Accounting',
        recordId: je.id,
        summary: `Sudden ${isAdd ? '+' : '-'}${prev.settings.currencySymbol} ${amt} on ${moneyAcc.name} (${offsetAcc.name}): ${cleanReason}`,
        beforeValue: { accountCode: moneyAcc.code, balance: beforeBal },
        afterValue: { accountCode: moneyAcc.code, balance: afterBal, reason: cleanReason, journalId: je.id },
      });

      toastText = `Posted sudden ${isAdd ? 'addition' : 'deduction'} on ${moneyAcc.name}: ${prev.settings.currencySymbol} ${amt}`;
      return {
        ...prev,
        accounts: nextAccounts,
        journalEntries: [je, ...prev.journalEntries],
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (toastText) showToast(toastText);
  };

  // --- EMPLOYEES & EXPENSES ---

  const handleAddEmployee = (emp: Omit<Employee, 'id' | 'advanceBalance' | 'salaryDue' | 'active'>) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'add staff records')) return;
    commitState((prev) => ({
      ...prev,
      employees: [
        ...prev.employees,
        {
          ...emp,
          id: formatSequentialDeviceId('EMP', prev.employees.length + 1, 2),
          advanceBalance: 0,
          salaryDue: 0,
          active: true,
        },
      ],
    }));
  };

  const handlePostPayroll = (params: {
    employeeId: string;
    type: PayrollRecord['type'];
    grossAmount: number;
    deductionAmount: number;
    paymentAccountCode: string;
    note: string;
    date?: string;
  }) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'process payroll')) return;
    let blockedMsg = '';
    let successMsg = '';
    commitState((prev) => {
      const emp = prev.employees.find((e) => e.id === params.employeeId);
      if (!emp) {
        blockedMsg = 'Employee not found.';
        return prev;
      }

      const recDate = params.date ? dateInputToIso(params.date) : new Date().toISOString();
      const recId = formatSequentialDeviceId('PAY', 201 + prev.payrollRecords.length);
      const posting = buildPayrollPosting({
        accounts: prev.accounts,
        employee: emp,
        type: params.type,
        grossAmount: params.grossAmount,
        deductionAmount: params.deductionAmount,
        paymentAccountCode: params.paymentAccountCode,
        journalId: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        dateIso: recDate,
        reference: recId,
        createdBy: activeUserName,
        note: params.note,
      });

      if (!posting.ok) {
        blockedMsg = posting.error || 'Could not post payroll entry.';
        return prev;
      }

      const rec: PayrollRecord = {
        id: recId,
        employeeId: emp.id,
        employeeName: emp.name,
        date: recDate,
        type: params.type,
        grossAmount: params.grossAmount,
        deductionAmount: params.deductionAmount,
        netPaid: posting.netPaid,
        paymentAccountCode: params.paymentAccountCode,
        note: params.note,
      };

      const nextAccounts = posting.journalEntry
        ? applyJournalToAccounts(
            prev.accounts.some((a) => a.code === '1400')
              ? prev.accounts
              : [
                  ...prev.accounts,
                  {
                    code: '1400',
                    name: 'Staff Advances Receivable',
                    type: 'Asset' as AccountType,
                    balance: 0,
                    isSystem: true,
                  },
                ],
            posting.journalEntry
          )
        : prev.accounts;
      const nextJournals = posting.journalEntry
        ? [posting.journalEntry, ...prev.journalEntries]
        : prev.journalEntries;

      const nextEmployees = prev.employees.map((e) =>
        e.id === emp.id
          ? {
              ...e,
              advanceBalance: Math.max(
                0,
                Number((e.advanceBalance + posting.advanceDelta).toFixed(2))
              ),
            }
          : e
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'PAYROLL_POSTED',
        module: 'Employees',
        recordId: rec.id,
        summary:
          params.type === 'Advance'
            ? `Posted Staff Advance (Receivable 1400) ${prev.settings.currencySymbol} ${posting.netPaid} for ${emp.name}`
            : `Posted ${params.type} ${prev.settings.currencySymbol} ${posting.netPaid} for ${emp.name}${
                posting.advanceRecovered > 0 ? ` (Adv recovered ${posting.advanceRecovered})` : ''
              }`,
        afterValue: rec,
      });

      successMsg =
        params.type === 'Advance'
          ? `Recorded staff advance receivable ${prev.settings.currencySymbol} ${posting.netPaid} for ${emp.name}`
          : `Posted ${params.type} for ${emp.name}`;

      return {
        ...prev,
        employees: nextEmployees,
        payrollRecords: [rec, ...prev.payrollRecords],
        accounts: nextAccounts,
        journalEntries: nextJournals,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (successMsg) showToast(successMsg, 'success');
  };

  const handlePostExpense = (params: {
    category: string;
    amount: number;
    paymentAccountCode: string;
    description: string;
    reference: string;
    recurring: boolean;
    recurrenceCycle?: 'Weekly' | 'Monthly';
    date?: string;
  }) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'record operating expenses')) return;
    commitState((prev) => {
      const payAcc = prev.accounts.find((a) => a.code === params.paymentAccountCode);
      const expCode =
        params.category === 'Electricity' ||
        params.category === 'Water' ||
        params.category === 'Gas' ||
        params.category === 'Rent' ||
        params.category === 'Internet'
          ? '5030'
          : params.category === 'Maintenance' || params.category === 'Transport'
          ? '5040'
          : '5050';
      const expAcc = prev.accounts.find((a) => a.code === expCode);
      if (!payAcc || !expAcc) return prev;

      const date = params.date ? dateInputToIso(params.date) : new Date().toISOString();
      const baseMs = new Date(date).getTime();
      const nextDueDate = params.recurring
        ? new Date(
            (Number.isNaN(baseMs) ? Date.now() : baseMs) +
              (params.recurrenceCycle === 'Weekly' ? 7 : 30) * 86400000
          ).toISOString()
        : undefined;

      const expId = formatSequentialDeviceId('EXP', 401 + prev.expenses.length);
      const newExp = {
        id: expId,
        date,
        category: params.category,
        amount: params.amount,
        paymentAccountCode: params.paymentAccountCode,
        description: params.description,
        reference: params.reference,
        recurring: params.recurring,
        recurrenceCycle: params.recurrenceCycle,
        nextDueDate,
      };

      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        date,
        reference: expId,
        description: `Expense (${params.category}): ${params.description} [${params.reference}]`,
        category: 'Expense',
        createdBy: activeUserName,
        lines: [
          { accountCode: expAcc.code, accountName: expAcc.name, debit: params.amount, credit: 0 },
          { accountCode: payAcc.code, accountName: payAcc.name, debit: 0, credit: params.amount },
        ],
      });

      const nextTasks = [...prev.tasks];
      if (params.recurring && nextDueDate) {
        nextTasks.unshift({
          id: formatSequentialDeviceId('TSK', 101 + prev.tasks.length),
          title: `Recurring ${params.category} Expense Due`,
          description: params.description,
          category: 'Expense Due',
          priority: 'Normal',
          status: 'Pending',
          dueAt: nextDueDate,
          reminderMinutesBefore: 1440,
          linkedRecordId: expId,
          assignee: 'Owner',
          autoGenerated: true,
        });
      }

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'EXPENSE_POSTED',
        module: 'Expenses',
        recordId: expId,
        summary: `Posted ${params.category} expense ${prev.settings.currencySymbol} ${params.amount}`,
        afterValue: newExp,
      });

      return {
        ...prev,
        expenses: [newExp, ...prev.expenses],
        accounts: applyJournalToAccounts(prev.accounts, je),
        journalEntries: [je, ...prev.journalEntries],
        tasks: nextTasks,
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  // --- TASKS & NOTIFICATIONS ---

  const handleAddTask = (task: Omit<ScheduledTask, 'id'>) => {
    if (!requireAction(activePerms.actions.canManageTasks, 'schedule tasks')) return;
    commitState((prev) => {
      const created: ScheduledTask = { ...task, id: formatSequentialDeviceId('TSK', 101 + prev.tasks.length) };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'TASK_SCHEDULED',
        module: 'Tasks & Calendar',
        recordId: created.id,
        summary: `Scheduled task: ${created.title}`,
        afterValue: created,
      });
      return { ...prev, tasks: [created, ...prev.tasks], blackBox: [bb, ...prev.blackBox] };
    }, true);
  };

  const handleToggleTaskStatus = (taskId: string) => {
    if (!requireAction(activePerms.actions.canManageTasks, 'update task status')) return;
    const target = state.tasks.find((t) => t.id === taskId);
    const nextStatus = target?.status === 'Completed' ? 'Pending' : 'Completed';
    commitState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) =>
        t.id === taskId ? { ...t, status: t.status === 'Completed' ? 'Pending' : 'Completed' } : t
      ),
    }), true);
    if (target) {
      showToast(nextStatus === 'Completed' ? `Task completed: ${target.title}` : `Task reopened: ${target.title}`);
    }
  };

  const handleDeleteTask = (taskId: string) => {
    if (!requireAction(activePerms.actions.canManageTasks, 'delete tasks')) return;
    commitState((prev) => {
      const target = prev.tasks.find((t) => t.id === taskId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'TASK_DELETED',
        module: 'Tasks & Calendar',
        recordId: taskId,
        summary: `Deleted task "${target.title}"`,
        beforeValue: target,
      });
      return {
        ...prev,
        tasks: prev.tasks.filter((t) => t.id !== taskId),
        blackBox: [bb, ...prev.blackBox],
      };
    }, true);
    showToast('Task deleted');
  };

  const handleBulkDeleteTasks = (taskIds: string[]) => {
    if (!requireAction(activePerms.actions.canManageTasks, 'delete tasks')) return;
    if (taskIds.length === 0) return;
    const idSet = new Set(taskIds);
    commitState((prev) => {
      const removed = prev.tasks.filter((t) => idSet.has(t.id));
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'TASKS_BULK_DELETED',
        module: 'Tasks & Calendar',
        recordId: `${removed.length} tasks`,
        summary: `Bulk deleted ${removed.length} scheduled tasks`,
        beforeValue: removed.map((r) => r.id),
      });
      return {
        ...prev,
        tasks: prev.tasks.filter((t) => !idSet.has(t.id)),
        blackBox: [bb, ...prev.blackBox],
      };
    }, true);
    showToast(`Deleted ${taskIds.length} items`);
  };

  // --- DELETE & DEACTIVATE HANDLERS (ALL AUDITED IN BLACK BOX) ---

  const handleDeleteProduct = (id: string) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'delete retail products')) return;
    commitState((prev) => {
      const target = prev.products.find((p) => p.id === id);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'PRODUCT_DELETED',
        module: 'Catalogue',
        recordId: id,
        summary: `Deleted retail product ${target.name}`,
        beforeValue: target,
      });
      return {
        ...prev,
        products: prev.products.filter((p) => p.id !== id),
        prices: prev.prices.filter((pr) => pr.productId !== id),
        customerCustomPrices: prev.customerCustomPrices.filter((cp) => cp.productId !== id),
        blackBox: [bb, ...prev.blackBox],
      };
    }, true);
    showToast('Product deleted');
  };

  const handleDeleteService = (id: string) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'delete retail services')) return;
    commitState((prev) => {
      const target = prev.services.find((s) => s.id === id);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'SERVICE_DELETED',
        module: 'Catalogue',
        recordId: id,
        summary: `Deleted retail service ${target.name}`,
        beforeValue: target,
      });
      return {
        ...prev,
        services: prev.services.filter((s) => s.id !== id),
        prices: prev.prices.filter((pr) => pr.serviceId !== id),
        customerCustomPrices: prev.customerCustomPrices.filter((cp) => cp.serviceId !== id),
        blackBox: [bb, ...prev.blackBox],
      };
    }, true);
    showToast('Service deleted');
  };

  const handleDeletePrice = (productId: string, serviceId: string) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'clear pricing matrix entries')) return;
    commitState((prev) => {
      const existing = prev.prices.find(
        (p) => p.productId === productId && p.serviceId === serviceId
      );
      if (!existing) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'RETAIL_PRICE_DELETED',
        module: 'Catalogue',
        recordId: `${productId}:${serviceId}`,
        summary: `Cleared retail price (${prev.settings.currencySymbol} ${existing.price})`,
        beforeValue: existing,
      });
      return {
        ...prev,
        prices: prev.prices.filter((p) => p.id !== existing.id),
        blackBox: [bb, ...prev.blackBox],
      };
    }, true);
    showToast('Price entry cleared');
  };

  const handleDeleteCustomer = (customerId: string) => {
    if (
      !requireAction(
        activePerms.actions.canCreateOrders || activePerms.actions.canCollectPayments,
        'delete retail customers'
      )
    ) {
      return;
    }
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.customers.find((c) => c.id === customerId);
      if (!target) {
        blockedMsg = 'Customer not found.';
        return prev;
      }
      const hasLinked =
        prev.orders.some((o) => o.customerId === customerId) ||
        prev.invoices.some((i) => i.customerId === customerId) ||
        target.outstandingBalance > 0 ||
        target.advanceBalance > 0;
      if (hasLinked) {
        blockedMsg = `Cannot delete ${target.name} because they have linked orders, invoices, or balances.`;
        return prev;
      }

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CUSTOMER_DELETED',
        module: 'Customers',
        recordId: customerId,
        summary: `Deleted retail customer ${target.name} (${customerId})`,
        beforeValue: target,
      });
      didDelete = true;
      return {
        ...prev,
        customers: prev.customers.filter((c) => c.id !== customerId),
        customerCustomPrices: prev.customerCustomPrices.filter((cp) => cp.customerId !== customerId),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast('Customer deleted');
  };

  const handleDeactivateCustomer = (customerId: string) => {
    if (
      !requireAction(
        activePerms.actions.canCreateOrders || activePerms.actions.canCollectPayments,
        'deactivate retail customers'
      )
    ) {
      return;
    }
    commitState((prev) => {
      const target = prev.customers.find((c) => c.id === customerId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CUSTOMER_DEACTIVATED',
        module: 'Customers',
        recordId: customerId,
        summary: `Marked retail customer ${target.name} (${customerId}) as inactive`,
        beforeValue: target,
      });
      return {
        ...prev,
        customers: prev.customers.map((c) => (c.id === customerId ? { ...c, active: false } : c)),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Customer marked inactive');
  };

  const handleDeleteCategory = (catId: string) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'delete customer categories')) return;
    commitState((prev) => {
      const target = prev.categories.find((c) => c.id === catId);
      if (!target || prev.categories.length <= 1) return prev;
      const fallbackCatId = prev.categories.find((c) => c.id !== catId)?.id || 'cat-regular';
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CATEGORY_DELETED',
        module: 'Customers',
        recordId: catId,
        summary: `Deleted customer category ${target.name}`,
        beforeValue: target,
      });
      return {
        ...prev,
        categories: prev.categories.filter((c) => c.id !== catId),
        customers: prev.customers.map((cu) =>
          cu.categoryId === catId ? { ...cu, categoryId: fallbackCatId } : cu
        ),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Category deleted');
  };

  const handleDeleteCustomerCustomPrice = (priceId: string) => {
    if (!requireAction(activePerms.actions.canOverridePrices, 'remove customer custom prices')) return;
    commitState((prev) => {
      const target = prev.customerCustomPrices.find((p) => p.id === priceId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CUSTOMER_CUSTOM_PRICE_DELETED',
        module: 'Customers',
        recordId: target.customerId,
        summary: `Removed custom price (${prev.settings.currencySymbol} ${target.price}) for customer ${target.customerId}`,
        beforeValue: target,
      });
      return {
        ...prev,
        customerCustomPrices: prev.customerCustomPrices.filter((p) => p.id !== priceId),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Custom price removed');
  };

  const handleDeleteOrder = (orderId: string) => {
    if (!requireAction(activePerms.actions.canCreateOrders, 'delete retail orders')) return;
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const ord = prev.orders.find((o) => o.id === orderId);
      if (!ord) {
        blockedMsg = `Order ${orderId} not found.`;
        return prev;
      }
      if (ord.paidAmount > 0 || Boolean(ord.invoiceId) || ord.isOpening || isCancelledOrder(ord)) {
        blockedMsg = `Order ${orderId} is posted or invoiced and cannot be deleted. Use Cancel Order instead.`;
        return prev;
      }
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ORDER_DELETED',
        module: 'Orders',
        recordId: orderId,
        summary: `Deleted unposted retail order ${orderId} (${ord.customerName})`,
        beforeValue: ord,
      });
      didDelete = true;
      return {
        ...prev,
        orders: prev.orders.filter((o) => o.id !== orderId),
        tasks: prev.tasks.filter((t) => !(t.autoGenerated && t.linkedRecordId === orderId)),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast(`Order ${orderId} deleted`);
  };

  const handleDeleteCorporate = (corpId: string) => {
    if (!requireAction(activePerms.actions.canManageCorporate, 'delete corporate accounts')) return;
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.corporateCustomers.find((c) => c.id === corpId);
      if (!target) {
        blockedMsg = 'Corporate account not found.';
        return prev;
      }
      const hasLinked =
        prev.corporateMovements.some((m) => m.corporateId === corpId) ||
        prev.invoices.some((i) => i.corporateId === corpId) ||
        target.outstandingBalance > 0 ||
        target.advanceBalance > 0;
      if (hasLinked) {
        blockedMsg = `Cannot delete ${target.name} because it has linked movements, invoices, or balances.`;
        return prev;
      }
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORPORATE_DELETED',
        module: 'Corporate',
        recordId: corpId,
        summary: `Deleted corporate account ${target.name} (${corpId})`,
        beforeValue: target,
      });
      didDelete = true;
      return {
        ...prev,
        corporateCustomers: prev.corporateCustomers.filter((c) => c.id !== corpId),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast('Corporate account deleted');
  };

  const handleDeactivateCorporate = (corpId: string) => {
    if (!requireAction(activePerms.actions.canManageCorporate, 'deactivate corporate accounts')) return;
    commitState((prev) => {
      const target = prev.corporateCustomers.find((c) => c.id === corpId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORPORATE_DEACTIVATED',
        module: 'Corporate',
        recordId: corpId,
        summary: `Deactivated corporate account ${target.name} (${corpId})`,
        beforeValue: target,
      });
      return {
        ...prev,
        corporateCustomers: prev.corporateCustomers.map((c) =>
          c.id === corpId ? { ...c, active: false } : c
        ),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Corporate account deactivated');
  };

  const handleDeleteCorporateProduct = (corpId: string, productId: string) => {
    if (
      !requireAction(
        activePerms.actions.canManageCorporate || activePerms.actions.canOverridePrices,
        'delete corporate catalogue items'
      )
    ) {
      return;
    }
    commitState((prev) => {
      const corp = prev.corporateCustomers.find((c) => c.id === corpId);
      const prod = corp?.products.find((p) => p.id === productId);
      if (!corp || !prod) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_PRODUCT_DELETED',
        module: 'Corporate',
        recordId: corpId,
        summary: `Deleted product "${prod.name}" from ${corp.name} private catalogue`,
        beforeValue: prod,
      });
      return {
        ...prev,
        corporateCustomers: prev.corporateCustomers.map((c) =>
          c.id === corpId
            ? {
                ...c,
                products: c.products.filter((p) => p.id !== productId),
                prices: c.prices.filter((pr) => pr.productId !== productId),
              }
            : c
        ),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Corporate item deleted');
  };

  const handleDeleteCorporateService = (corpId: string, serviceId: string) => {
    if (
      !requireAction(
        activePerms.actions.canManageCorporate || activePerms.actions.canOverridePrices,
        'delete corporate services'
      )
    ) {
      return;
    }
    commitState((prev) => {
      const corp = prev.corporateCustomers.find((c) => c.id === corpId);
      const srv = corp?.services.find((s) => s.id === serviceId);
      if (!corp || !srv) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_SERVICE_DELETED',
        module: 'Corporate',
        recordId: corpId,
        summary: `Deleted service "${srv.name}" from ${corp.name} private catalogue`,
        beforeValue: srv,
      });
      return {
        ...prev,
        corporateCustomers: prev.corporateCustomers.map((c) =>
          c.id === corpId
            ? {
                ...c,
                services: c.services.filter((s) => s.id !== serviceId),
                prices: c.prices.filter((pr) => pr.serviceId !== serviceId),
              }
            : c
        ),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Corporate service deleted');
  };

  const handleDeleteCorporatePrice = (corpId: string, productId: string, serviceId: string) => {
    if (
      !requireAction(
        activePerms.actions.canManageCorporate || activePerms.actions.canOverridePrices,
        'clear corporate price entries'
      )
    ) {
      return;
    }
    commitState((prev) => {
      const corp = prev.corporateCustomers.find((c) => c.id === corpId);
      const existing = corp?.prices.find(
        (pr) => pr.productId === productId && pr.serviceId === serviceId
      );
      if (!corp || !existing) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_PRICE_DELETED',
        module: 'Corporate',
        recordId: corpId,
        summary: `Cleared custom rate in ${corp.name} (${prev.settings.currencySymbol} ${existing.price})`,
        beforeValue: existing,
      });
      return {
        ...prev,
        corporateCustomers: prev.corporateCustomers.map((c) =>
          c.id === corpId ? { ...c, prices: c.prices.filter((pr) => pr.id !== existing.id) } : c
        ),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Corporate price cleared');
  };

  const handleDeleteChemical = (chemId: string) => {
    if (!requireAction(activePerms.actions.canAdjustInventory, 'delete chemical items')) return;
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.chemicals.find((c) => c.id === chemId);
      if (!target) {
        blockedMsg = 'Chemical item not found.';
        return prev;
      }
      const hasMovements = prev.stockMovements.some((m) => m.itemId === chemId);
      if (hasMovements) {
        blockedMsg = `Cannot delete ${target.name} because it has stock movement history.`;
        return prev;
      }
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CHEMICAL_DELETED',
        module: 'Inventory',
        recordId: chemId,
        summary: `Deleted chemical item ${target.name}`,
        beforeValue: target,
      });
      didDelete = true;
      return {
        ...prev,
        chemicals: prev.chemicals.filter((c) => c.id !== chemId),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast('Chemical item deleted');
  };

  const handleDeactivateChemical = (chemId: string) => {
    if (!requireAction(activePerms.actions.canAdjustInventory, 'deactivate chemical items')) return;
    commitState((prev) => {
      const target = prev.chemicals.find((c) => c.id === chemId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CHEMICAL_DEACTIVATED',
        module: 'Inventory',
        recordId: chemId,
        summary: `Marked chemical ${target.name} inactive`,
        beforeValue: target,
      });
      return {
        ...prev,
        chemicals: prev.chemicals.map((c) => (c.id === chemId ? { ...c, active: false } : c)),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Chemical marked inactive');
  };

  const handleDeleteSupplier = (supplierId: string) => {
    if (!requireAction(activePerms.actions.canAdjustInventory, 'delete suppliers')) return;
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.suppliers.find((s) => s.id === supplierId);
      if (!target) {
        blockedMsg = 'Supplier not found.';
        return prev;
      }
      if (target.dueBalance > 0) {
        blockedMsg = `Cannot delete ${target.name} while due balance is greater than zero.`;
        return prev;
      }
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'SUPPLIER_DELETED',
        module: 'Inventory',
        recordId: supplierId,
        summary: `Deleted supplier ${target.name}`,
        beforeValue: target,
      });
      didDelete = true;
      return {
        ...prev,
        suppliers: prev.suppliers.filter((s) => s.id !== supplierId),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast('Supplier deleted');
  };

  const handleDeactivateSupplier = (supplierId: string) => {
    if (!requireAction(activePerms.actions.canAdjustInventory, 'deactivate suppliers')) return;
    commitState((prev) => {
      const target = prev.suppliers.find((s) => s.id === supplierId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'SUPPLIER_DEACTIVATED',
        module: 'Inventory',
        recordId: supplierId,
        summary: `Marked supplier ${target.name} inactive`,
        beforeValue: target,
      });
      return {
        ...prev,
        suppliers: prev.suppliers.map((s) => (s.id === supplierId ? { ...s, active: false } : s)),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Supplier marked inactive');
  };

  const handleDeleteEmployee = (empId: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'delete staff records')) return;
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.employees.find((e) => e.id === empId);
      if (!target) {
        blockedMsg = 'Employee record not found.';
        return prev;
      }
      const hasPayroll = prev.payrollRecords.some((r) => r.employeeId === empId);
      if (hasPayroll || target.advanceBalance > 0 || target.salaryDue > 0) {
        blockedMsg = `Cannot delete ${target.name} because they have payroll history or open balances.`;
        return prev;
      }
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'EMPLOYEE_DELETED',
        module: 'Employees',
        recordId: empId,
        summary: `Deleted employee record ${target.name}`,
        beforeValue: target,
      });
      didDelete = true;
      return {
        ...prev,
        employees: prev.employees.filter((e) => e.id !== empId),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast('Staff record deleted');
  };

  const handleDeactivateEmployee = (empId: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'deactivate staff records')) return;
    commitState((prev) => {
      const target = prev.employees.find((e) => e.id === empId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'EMPLOYEE_DEACTIVATED',
        module: 'Employees',
        recordId: empId,
        summary: `Marked employee ${target.name} inactive`,
        beforeValue: target,
      });
      return {
        ...prev,
        employees: prev.employees.map((e) => (e.id === empId ? { ...e, active: false } : e)),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Staff member marked inactive');
  };

  const handleDeleteExpenseCategory = (category: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'delete expense categories')) return;
    commitState((prev) => {
      if (prev.settings.expenseCategories.length <= 1) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'EXPENSE_CATEGORY_DELETED',
        module: 'Expenses',
        recordId: category,
        summary: `Removed expense category "${category}"`,
        beforeValue: category,
      });
      return {
        ...prev,
        settings: {
          ...prev.settings,
          expenseCategories: prev.settings.expenseCategories.filter((c) => c !== category),
        },
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Expense category deleted');
  };

  const handleRenameExpenseCategory = (oldCategory: string, newCategory: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'rename expense categories')) return;
    const cleanNew = newCategory.trim();
    if (!cleanNew || cleanNew === oldCategory) return;
    commitState((prev) => {
      const nextCategories = Array.from(
        new Set(prev.settings.expenseCategories.map((c) => (c === oldCategory ? cleanNew : c)))
      );
      const nextExpenses = prev.expenses.map((exp) =>
        exp.category === oldCategory ? { ...exp, category: cleanNew } : exp
      );
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'EXPENSE_CATEGORY_RENAMED',
        module: 'Expenses',
        recordId: cleanNew,
        summary: `Renamed expense category "${oldCategory}" to "${cleanNew}"`,
        beforeValue: oldCategory,
        afterValue: cleanNew,
      });
      return {
        ...prev,
        settings: { ...prev.settings, expenseCategories: nextCategories },
        expenses: nextExpenses,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Category renamed to "${cleanNew}"`);
  };

  const handleUpdateEmployee = (
    empId: string,
    patch: Partial<
      Pick<Employee, 'name' | 'role' | 'phone' | 'payType' | 'baseRate' | 'customPayTerms' | 'active' | 'salaryDue'>
    >
  ) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'customize staff profiles')) return;
    commitState((prev) => {
      const target = prev.employees.find((e) => e.id === empId);
      if (!target) return prev;
      const updatedEmp: Employee = {
        ...target,
        ...patch,
        name: patch.name !== undefined ? patch.name.trim() || target.name : target.name,
        role: patch.role !== undefined ? patch.role.trim() || target.role : target.role,
        phone: patch.phone !== undefined ? patch.phone.trim() : target.phone,
        baseRate:
          patch.baseRate !== undefined ? Math.max(0, Number(patch.baseRate) || 0) : target.baseRate,
        salaryDue:
          patch.salaryDue !== undefined ? Math.max(0, Number(patch.salaryDue) || 0) : target.salaryDue,
      };
      const nextEmployees = prev.employees.map((e) => (e.id === empId ? updatedEmp : e));
      const nextRoles =
        updatedEmp.role && !(prev.settings.staffRoles || []).includes(updatedEmp.role)
          ? [...(prev.settings.staffRoles || []), updatedEmp.role]
          : prev.settings.staffRoles;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'EMPLOYEE_UPDATED',
        module: 'Employees',
        recordId: empId,
        summary: `Updated staff profile ${updatedEmp.name} (${updatedEmp.role}, ${updatedEmp.payType} ${prev.settings.currencySymbol} ${updatedEmp.baseRate})`,
        beforeValue: target,
        afterValue: updatedEmp,
      });
      return {
        ...prev,
        employees: nextEmployees,
        settings: { ...prev.settings, staffRoles: nextRoles },
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Staff profile updated');
  };

  const handleAddStaffRole = (roleName: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'add staff roles')) return;
    const clean = roleName.trim();
    if (!clean) return;
    commitState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        staffRoles: Array.from(new Set([...(prev.settings.staffRoles || []), clean])),
      },
    }));
  };

  const handleRenameStaffRole = (oldRole: string, newRole: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'rename staff roles')) return;
    const cleanNew = newRole.trim();
    if (!cleanNew || cleanNew === oldRole) return;
    commitState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        staffRoles: Array.from(
          new Set((prev.settings.staffRoles || []).map((r) => (r === oldRole ? cleanNew : r)))
        ),
      },
      employees: prev.employees.map((e) => (e.role === oldRole ? { ...e, role: cleanNew } : e)),
    }));
    showToast(`Staff role renamed to "${cleanNew}"`);
  };

  const handleDeleteStaffRole = (roleName: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'remove staff roles')) return;
    commitState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        staffRoles: (prev.settings.staffRoles || []).filter((r) => r !== roleName),
      },
    }));
  };

  const handleApplyStaffFine = (params: {
    employeeId: string;
    amount: number;
    reason: string;
    date?: string;
  }) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'apply salary fines')) return;
    const amt = Number((Math.max(0, Number(params.amount) || 0)).toFixed(2));
    if (amt <= 0 || !params.reason.trim()) return;
    commitState((prev) => {
      const emp = prev.employees.find((e) => e.id === params.employeeId);
      if (!emp) return prev;
      const fine: StaffFineRecord = {
        id: formatSequentialDeviceId('FINE', 101 + (prev.staffFines?.length || 0), 0, Date.now().toString().slice(-3)),
        employeeId: emp.id,
        employeeName: emp.name,
        amount: amt,
        reason: params.reason.trim(),
        date: params.date ? dateInputToIso(params.date) : new Date().toISOString(),
        createdBy: activeUserName,
        status: 'Active',
      };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'STAFF_FINE_APPLIED',
        module: 'Employees',
        recordId: fine.id,
        summary: `Applied fine of ${prev.settings.currencySymbol} ${amt} to ${emp.name}: ${fine.reason}`,
        afterValue: fine,
      });
      return {
        ...prev,
        staffFines: [fine, ...(prev.staffFines || [])],
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Salary fine applied');
  };

  const handleToggleStaffFineStatus = (fineId: string, waivedReason?: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'update salary fines')) return;
    commitState((prev) => {
      const target = (prev.staffFines || []).find((f) => f.id === fineId);
      if (!target) return prev;
      const nextStatus: 'Active' | 'Waived' = target.status === 'Active' ? 'Waived' : 'Active';
      const nextFines = (prev.staffFines || []).map((f) =>
        f.id === fineId
          ? {
              ...f,
              status: nextStatus,
              waivedReason: nextStatus === 'Waived' ? waivedReason?.trim() || 'Waived by owner' : undefined,
              waivedAt: nextStatus === 'Waived' ? new Date().toISOString() : undefined,
            }
          : f
      );
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: nextStatus === 'Waived' ? 'STAFF_FINE_WAIVED' : 'STAFF_FINE_RESTORED',
        module: 'Employees',
        recordId: fineId,
        summary: `${nextStatus === 'Waived' ? 'Waived' : 'Restored'} fine ${fineId} (${target.employeeName})`,
      });
      return {
        ...prev,
        staffFines: nextFines,
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handleDeleteStaffFine = (fineId: string) => {
    if (!requireAction(activePerms.actions.canManagePayrollExpenses, 'delete salary fines')) return;
    commitState((prev) => {
      const target = (prev.staffFines || []).find((f) => f.id === fineId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'STAFF_FINE_DELETED',
        module: 'Employees',
        recordId: fineId,
        summary: `Deleted fine ${fineId} for ${target.employeeName}`,
        beforeValue: target,
      });
      return {
        ...prev,
        staffFines: (prev.staffFines || []).filter((f) => f.id !== fineId),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Fine record deleted');
  };

  const handleUpdateQuantityDiscountRules = (rules: QuantityDiscountRule[]) => {
    if (!requireAction(activePerms.actions.canCreateOrders, 'update quantity discount rules')) return;
    commitState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        quantityDiscountRules: rules,
      },
    }));
    showToast('Quantity discount rules saved');
  };

  // --- CORPORATE REWASH INVENTORY TRACKER (Non-billable & Strictly Isolated per Account) ---

  const handleAddCorporateRewash = (params: {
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
  }) => {
    if (!requireAction(activePerms.actions.canManageCorporate, 'log corporate rewash items')) return;
    const qty = Math.max(1, Math.round(Number(params.quantity) || 0));
    if (!params.itemName.trim() || !params.reason.trim()) return;
    commitState((prev) => {
      const corp = prev.corporateCustomers.find((c) => c.id === params.corporateId);
      if (!corp) return prev;
      const rec: CorporateRewashRecord = {
        id: formatSequentialDeviceId('CRW', 101 + (prev.corporateRewashRecords?.length || 0), 0, Date.now().toString().slice(-3)),
        corporateId: corp.id,
        itemName: params.itemName.trim(),
        category: params.category?.trim() || undefined,
        serviceName: params.serviceName?.trim() || undefined,
        quantity: qty,
        originalOrderRef: params.originalOrderRef?.trim() || undefined,
        originalInvoiceRef: params.originalInvoiceRef?.trim() || undefined,
        reason: params.reason.trim(),
        loggedDate: params.loggedDate ? dateInputToIso(params.loggedDate) : new Date().toISOString(),
        status: params.status || 'Pending',
        loggedBy: activeUserName,
        updatedAt: new Date().toISOString(),
      };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_REWASH_LOGGED',
        module: 'Corporate',
        recordId: rec.id,
        summary: `Logged non-billable rewash for ${corp.name}: ${qty}x ${rec.itemName} (${rec.status})`,
        afterValue: rec,
      });
      return {
        ...prev,
        corporateRewashRecords: [rec, ...(prev.corporateRewashRecords || [])],
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Corporate rewash item logged');
  };

  const handleUpdateCorporateRewash = (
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
  ) => {
    if (!requireAction(activePerms.actions.canManageCorporate, 'update corporate rewash items')) return;
    commitState((prev) => {
      const target = (prev.corporateRewashRecords || []).find((r) => r.id === rewashId);
      if (!target) return prev;
      const updatedRec: CorporateRewashRecord = {
        ...target,
        ...patch,
        quantity:
          patch.quantity !== undefined ? Math.max(1, Math.round(Number(patch.quantity) || 1)) : target.quantity,
        updatedAt: new Date().toISOString(),
      };
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_REWASH_UPDATED',
        module: 'Corporate',
        recordId: rewashId,
        summary: `Updated rewash ${rewashId} (${updatedRec.itemName} -> ${updatedRec.status})`,
        beforeValue: target,
        afterValue: updatedRec,
      });
      return {
        ...prev,
        corporateRewashRecords: (prev.corporateRewashRecords || []).map((r) =>
          r.id === rewashId ? updatedRec : r
        ),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Rewash record updated');
  };

  const handleDeleteCorporateRewash = (rewashId: string) => {
    if (!requireAction(activePerms.actions.canManageCorporate, 'delete corporate rewash items')) return;
    commitState((prev) => {
      const target = (prev.corporateRewashRecords || []).find((r) => r.id === rewashId);
      if (!target) return prev;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_REWASH_DELETED',
        module: 'Corporate',
        recordId: rewashId,
        summary: `Deleted corporate rewash record ${rewashId} (${target.itemName})`,
        beforeValue: target,
      });
      return {
        ...prev,
        corporateRewashRecords: (prev.corporateRewashRecords || []).filter((r) => r.id !== rewashId),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Rewash record removed');
  };

  const handleRemoveCompanyLogo = () => {
    commitState((prev) => {
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'COMPANY_LOGO_REMOVED',
        module: 'Settings',
        recordId: 'company-logo',
        summary: `Removed uploaded company logo from Branding settings`,
      });
      return {
        ...prev,
        settings: {
          ...prev.settings,
          companyLogoDataUrl: undefined,
          companyLogoMimeType: undefined,
        },
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Company logo removed');
  };

  const handleRecordPrint = (kind: 'Invoice' | 'Token', id: string) => {
    commitState((prev) => {
      const nextInvoices =
        kind === 'Invoice'
          ? prev.invoices.map((inv) =>
              inv.id === id ? { ...inv, reprintCount: inv.reprintCount + 1 } : inv
            )
          : prev.invoices;
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: `${kind.toUpperCase()}_PRINTED`,
        module: 'Documents',
        recordId: id,
        summary: `Printed ${kind} for ${id}`,
      });
      return { ...prev, invoices: nextInvoices, blackBox: [bb, ...prev.blackBox] };
    });
  };

  // --- OPENING BALANCE HANDLERS ---

  const handleSaveOpeningDraft = (draft: OpeningBalanceDraft) => {
    commitState((prev) => {
      let nextAccounts = [...prev.accounts];
      // Sync newly added Step 2 accounts into COA immediately so they are selectable app-wide
      for (const cb of draft.cashAndBanks) {
        const existingIdx = nextAccounts.findIndex((a) => a.code === cb.accountCode);
        const channel = cb.channel || inferMoneyChannel(cb.accountName);
        const isWallet = channel === 'E-Wallet';
        const isActive = cb.maintain !== false;
        const walletType = isWallet ? cb.walletType?.trim() || undefined : undefined;
        const cashOutChargePercent = isWallet
          ? Math.max(0, Number(cb.cashOutChargePercent) || 0)
          : undefined;
        const cashOutChargeFlat = isWallet
          ? Math.max(0, Number(cb.cashOutChargeFlat) || 0)
          : undefined;
        if (existingIdx >= 0) {
          nextAccounts[existingIdx] = {
            ...nextAccounts[existingIdx],
            name: cb.accountName,
            channel,
            active: isActive,
            walletType,
            cashOutChargePercent,
            cashOutChargeFlat,
          };
        } else {
          nextAccounts.push({
            code: cb.accountCode,
            name: cb.accountName,
            type: 'Asset',
            balance: 0,
            channel,
            active: isActive,
            walletType,
            cashOutChargePercent,
            cashOutChargeFlat,
          });
        }
      }

      // If user removed an unused zero-balance 10xx money account row in Step 2, keep COA in sync
      if (prev.openingBalance.status !== 'finalized') {
        const draftCodes = new Set(draft.cashAndBanks.map((cb) => cb.accountCode));
        nextAccounts = nextAccounts.filter((acc) => {
          if (!isMoneySourceAccount(acc)) return true;
          if (draftCodes.has(acc.code)) return true;
          const usedInJournal = prev.journalEntries.some((j) =>
            j.lines.some((l) => l.accountCode === acc.code)
          );
          if (usedInJournal || Math.abs(acc.balance) > 0.009) return true;
          return false;
        });
      }

      return {
        ...prev,
        accounts: nextAccounts,
        openingBalance: { ...draft, status: 'draft' },
      };
    });
  };

  const handleFinalizeOpeningBalance = (params: {
    draft: OpeningBalanceDraft;
    balanceWithOpeningEquity: boolean;
  }) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'finalize opening balances')) return;
    const { draft } = params;
    commitState((prev) => {
      if (prev.openingBalance.status === 'finalized') return prev;
      const asOfIso = `${draft.asOfDate}T08:00:00.000Z`;
      const journalId = formatSequentialDeviceId('JE-OPEN', 1001 + prev.journalEntries.length);

      // Sync Step 2 Cash / Bank / E-Wallet accounts with Chart of Accounts
      const draftCodes = new Set(draft.cashAndBanks.map((cb) => cb.accountCode));
      const nextAccounts: Account[] = prev.accounts.filter((acc) => {
        if (!isMoneySourceAccount(acc) || draftCodes.has(acc.code)) return true;
        const usedInJournal = prev.journalEntries.some((j) =>
          j.lines.some((l) => l.accountCode === acc.code)
        );
        return usedInJournal || Math.abs(acc.balance) > 0.009;
      });
      for (const cb of draft.cashAndBanks) {
        const channel = cb.channel || inferMoneyChannel(cb.accountName);
        const isWallet = channel === 'E-Wallet';
        const isActive = cb.maintain !== false;
        const walletType = isWallet ? cb.walletType?.trim() || undefined : undefined;
        const cashOutChargePercent = isWallet
          ? Math.max(0, Number(cb.cashOutChargePercent) || 0)
          : undefined;
        const cashOutChargeFlat = isWallet
          ? Math.max(0, Number(cb.cashOutChargeFlat) || 0)
          : undefined;
        const idx = nextAccounts.findIndex((a) => a.code === cb.accountCode);
        if (idx >= 0) {
          nextAccounts[idx] = {
            ...nextAccounts[idx],
            name: cb.accountName,
            channel,
            active: isActive,
            walletType,
            cashOutChargePercent,
            cashOutChargeFlat,
          };
        } else {
          nextAccounts.push({
            code: cb.accountCode,
            name: cb.accountName,
            type: 'Asset',
            balance: 0,
            channel,
            active: isActive,
            walletType,
            cashOutChargePercent,
            cashOutChargeFlat,
          });
        }
      }

      const lines: JournalLine[] = [];
      let totalDebit = 0;
      let totalCredit = 0;

      const pushLine = (code: string, fallbackName: string, debit: number, credit: number) => {
        if (debit <= 0 && credit <= 0) return;
        const acc = nextAccounts.find((a) => a.code === code);
        lines.push({
          accountCode: code,
          accountName: acc?.name || fallbackName,
          debit: Number(debit.toFixed(2)),
          credit: Number(credit.toFixed(2)),
        });
        totalDebit += debit;
        totalCredit += credit;
      };

      // Debit Assets
      for (const cb of draft.cashAndBanks) {
        if (cb.balance > 0) pushLine(cb.accountCode, cb.accountName, cb.balance, 0);
      }
      const retailArTotal = draft.retailDues.reduce((s, r) => s + r.amount, 0);
      if (retailArTotal > 0) pushLine('1100', 'Accounts Receivable - Retail', retailArTotal, 0);

      const corpArTotal = draft.corporateDues.reduce((s, c) => s + c.amount, 0);
      if (corpArTotal > 0) pushLine('1110', 'Accounts Receivable - Corporate', corpArTotal, 0);

      const stockVal = draft.chemicalStocks.reduce((s, ch) => s + ch.qty * ch.unitCost, 0);
      if (stockVal > 0) pushLine('1200', 'Chemical & Consumables Inventory', stockVal, 0);

      const otherAssetsVal = draft.otherAssets.reduce((s, oa) => s + oa.value, 0);
      if (otherAssetsVal > 0) pushLine('1300', 'Machinery, Equipment & Deposits', otherAssetsVal, 0);

      const staffAdvVal = draft.employeeBalances.reduce((s, e) => s + e.advanceGiven, 0);
      if (staffAdvVal > 0) pushLine('1400', 'Staff Advances Receivable', staffAdvVal, 0);

      // Credit Liabilities & Owner Capital
      const custAdvVal = draft.customerAdvances.reduce((s, c) => s + c.amount, 0);
      if (custAdvVal > 0) pushLine('2100', 'Customer Advances', 0, custAdvVal);

      const supDueVal = draft.supplierDues.reduce((s, sp) => s + sp.amount, 0);
      if (supDueVal > 0) pushLine('2010', 'Accounts Payable - Suppliers', 0, supDueVal);

      const loansVal = draft.loansAndLiabilities.reduce((s, l) => s + l.amount, 0);
      if (loansVal > 0) pushLine('2200', 'Business Loans Payable', 0, loansVal);

      const empSalDueVal = draft.employeeBalances.reduce((s, e) => s + e.salaryDue, 0);
      if (empSalDueVal > 0) pushLine('2300', 'Salaries & Wages Payable', 0, empSalDueVal);

      if (draft.ownerCapitalAmount > 0) {
        pushLine('3010', 'Owner Capital', 0, draft.ownerCapitalAmount);
      }

      // Balancing Entry -> Opening Balance Equity (3040)
      const diff = Number((totalDebit - totalCredit).toFixed(2));
      if (Math.abs(diff) >= 0.01) {
        if (diff > 0) {
          pushLine('3040', 'Opening Balance Equity', 0, diff);
        } else {
          pushLine('3040', 'Opening Balance Equity', Math.abs(diff), 0);
        }
      }

      let updatedAccounts = nextAccounts;
      let nextJournals = prev.journalEntries;
      if (lines.length >= 2) {
        const openingEntry: JournalEntry = {
          ...buildJournalEntry({
            id: journalId,
            date: asOfIso,
            reference: 'OPEN-BAL',
            description: `Opening Balances & Capital as of ${draft.asOfDate}`,
            category: 'Opening Balance',
            createdBy: activeUserName,
            lines,
          }),
          isOpening: true,
        };
        updatedAccounts = applyJournalToAccounts(nextAccounts, openingEntry);
        nextJournals = [openingEntry, ...prev.journalEntries];
      }

      // Apply Opening Customer Dues & Advances
      const nextCustomers = prev.customers.map((c) => {
        const due = draft.retailDues.find((d) => d.customerId === c.id)?.amount || 0;
        const adv = draft.customerAdvances.find((a) => a.customerId === c.id)?.amount || 0;
        return {
          ...c,
          outstandingBalance: Number((c.outstandingBalance + due).toFixed(2)),
          advanceBalance: Number((c.advanceBalance + adv).toFixed(2)),
        };
      });

      const nextCorps = prev.corporateCustomers.map((corp) => {
        const due = draft.corporateDues.find((d) => d.corporateId === corp.id)?.amount || 0;
        return {
          ...corp,
          outstandingBalance: Number((corp.outstandingBalance + due).toFixed(2)),
        };
      });

      // Corporate Pending Items -> Opening rows in Corporate Movement Log
      const openingCorpMovements: CorporateMovement[] = [];
      draft.corporatePendingItems.forEach((item, idx) => {
        const corp = prev.corporateCustomers.find((c) => c.id === item.corporateId);
        const prod = corp?.products.find((p) => p.id === item.productId);
        const srv = corp?.services.find((s) => s.id === item.serviceId);
        if (!corp || !prod || !srv) return;
        const rate =
          corp.prices.find((p) => p.productId === prod.id && p.serviceId === srv.id)?.price ?? 0;

        if (item.alreadyReceivedTotal > 0 || item.alreadyDeliveredTotal > 0 || item.pendingQty > 0) {
          const netPending = item.pendingQty;
          openingCorpMovements.push({
            id: formatSequentialDeviceId('CMOV-OPEN', Date.now(), 0, String(idx)),
            orderId: `OPEN-${idx + 1}`,
            corporateId: corp.id,
            date: asOfIso,
            event: 'Received',
            productId: prod.id,
            productName: prod.name,
            serviceId: srv.id,
            serviceName: srv.name,
            qtyDelta: netPending,
            pendingAfter: netPending,
            unitPriceSnapshot: rate,
            billedQty: netPending, // Tagged billed so earlier quantities are never re-billed
            reason: `Opening balance (Prior Recv: ${item.alreadyReceivedTotal}, Prior Deliv: ${item.alreadyDeliveredTotal}, Already Billed: ${prev.settings.currencySymbol} ${item.alreadyBilledAmount})`,
            user: activeUserName,
            isOpening: true,
          });
        }
      });

      const nextSuppliers = prev.suppliers.map((sup) => {
        const due = draft.supplierDues.find((d) => d.supplierId === sup.id)?.amount || 0;
        return {
          ...sup,
          dueBalance: Number((sup.dueBalance + due).toFixed(2)),
        };
      });

      const nextChemicals = prev.chemicals.map((ch) => {
        const entry = draft.chemicalStocks.find((s) => s.chemicalId === ch.id);
        return entry
          ? { ...ch, currentQty: entry.qty, purchaseCost: entry.unitCost }
          : ch;
      });

      const nextEmployees = prev.employees.map((e) => {
        const eb = draft.employeeBalances.find((x) => x.employeeId === e.id);
        return eb
          ? {
              ...e,
              salaryDue: Number((e.salaryDue + eb.salaryDue).toFixed(2)),
              advanceBalance: Number((e.advanceBalance + eb.advanceGiven).toFixed(2)),
            }
          : e;
      });

      // Optional pending retail orders tagged isOpening: true
      const openingOrders: Order[] = draft.pendingRetailOrders.map((po, idx) => {
        const cust = prev.customers.find((c) => c.id === po.customerId);
        return {
          id: po.id || formatSequentialDeviceId('OPEN-ORD', idx + 1),
          customerId: po.customerId,
          customerName: cust?.name || 'Retail Customer',
          createdAt: asOfIso,
          expectedDeliveryAt: asOfIso,
          deliveryOptionId: prev.deliveryOptions[0]?.id || 'del-reg',
          deliveryOptionName: prev.deliveryOptions[0]?.name || 'Regular',
          stage: po.stage,
          physicallyReceived: true,
          stageHistory: [
            { stage: po.stage, timestamp: asOfIso, user: activeUserName, note: 'Opening pending order' },
          ],
          lines: [
            {
              id: `open-ol-${idx}`,
              productId: prev.products[0]?.id || 'prod-shirt',
              productName: 'Opening Pending Items',
              serviceId: prev.services[0]?.id || 'srv-wash',
              serviceName: 'Laundry',
              quantityOrdered: po.pieceCount,
              quantityReceived: po.pieceCount,
              quantityDelivered: 0,
              quantityRewash: 0,
              unitPrice: po.pieceCount > 0 ? Number((po.estimatedValue / po.pieceCount).toFixed(2)) : 0,
              discount: 0,
            },
          ],
          exceptions: [],
          orderDiscount: 0,
          additionalCharge: 0,
          addAdditionalToOrder: false,
          totalAmount: po.estimatedValue,
          paidAmount: po.paidAmount,
          notes: 'Opening pending order (excluded from operational sales)',
          isOpening: true,
        };
      });

      // Sync ID continuation numbers into idFormats
      const baseFormats = prev.idFormats || DEFAULT_ID_FORMATS;
      const nextIdFormats = {
        ...baseFormats,
        customer: {
          ...baseFormats.customer,
          nextNumber: Math.max(baseFormats.customer.nextNumber, (draft.lastIds.customerLastNum || 0) + 1),
        },
        retailOrder: {
          ...baseFormats.retailOrder,
          nextNumber: Math.max(baseFormats.retailOrder.nextNumber, (draft.lastIds.retailOrderLastNum || 0) + 1),
        },
        corporateOrder: {
          ...baseFormats.corporateOrder,
          nextNumber: Math.max(baseFormats.corporateOrder.nextNumber, (draft.lastIds.corporateOrderLastNum || 0) + 1),
        },
        retailInvoice: {
          ...baseFormats.retailInvoice,
          nextNumber: Math.max(baseFormats.retailInvoice.nextNumber, (draft.lastIds.retailInvoiceLastNum || 0) + 1),
        },
        corporateInvoice: {
          ...baseFormats.corporateInvoice,
          nextNumber: Math.max(baseFormats.corporateInvoice.nextNumber, (draft.lastIds.corporateInvoiceLastNum || 0) + 1),
        },
      };

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'OPENING_BALANCE_FINALIZED',
        module: 'Opening Balance',
        recordId: journalId,
        summary: `Finalized & locked Opening Balance as of ${draft.asOfDate}`,
        afterValue: draft,
      });

      return {
        ...prev,
        idFormats: nextIdFormats,
        openingBalance: {
          ...draft,
          status: 'finalized',
          finalizedAt: new Date().toISOString(),
          finalizedJournalId: journalId,
        },
        accounts: updatedAccounts,
        journalEntries: nextJournals,
        customers: nextCustomers,
        corporateCustomers: nextCorps,
        corporateMovements: [...openingCorpMovements, ...prev.corporateMovements],
        suppliers: nextSuppliers,
        chemicals: nextChemicals,
        employees: nextEmployees,
        orders: [...openingOrders, ...prev.orders],
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  const handlePostOpeningAdjustment = (params: {
    date: string;
    debitCode: string;
    creditCode: string;
    amount: number;
    reason: string;
  }) => {
    if (!requireAction(activePerms.actions.canPostAccounting, 'post opening adjustments')) return;
    commitState((prev) => {
      const dr = prev.accounts.find((a) => a.code === params.debitCode);
      const cr = prev.accounts.find((a) => a.code === params.creditCode);
      if (!dr || !cr || params.amount <= 0) return prev;

      const je: JournalEntry = {
        ...buildJournalEntry({
          id: formatSequentialDeviceId('JE-ADJ', 1001 + prev.journalEntries.length),
          date: `${params.date}T12:00:00.000Z`,
          reference: 'OPEN-ADJ',
          description: `Opening Adjustment: ${params.reason}`,
          category: 'Opening Adjustment',
          createdBy: activeUserName,
          lines: [
            { accountCode: dr.code, accountName: dr.name, debit: params.amount, credit: 0 },
            { accountCode: cr.code, accountName: cr.name, debit: 0, credit: params.amount },
          ],
        }),
        isOpening: true,
      };

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'OPENING_ADJUSTMENT_POSTED',
        module: 'Opening Balance',
        recordId: je.id,
        summary: `Posted Opening Adjustment (${prev.settings.currencySymbol} ${params.amount}): ${params.reason}`,
        afterValue: je,
      });

      return {
        ...prev,
        accounts: applyJournalToAccounts(prev.accounts, je),
        journalEntries: [je, ...prev.journalEntries],
        blackBox: [bb, ...prev.blackBox],
      };
    });
  };

  // --- OWNER-ONLY CUSTOMIZATION, OVERRIDE DELETION & BALANCE ADJUSTMENT HANDLERS ---

  const recomputeCorporateMovementsPending = (movements: CorporateMovement[]): CorporateMovement[] => {
    const withIdx = movements.map((m, idx) => ({ m, idx }));
    const groups = new Map<string, typeof withIdx>();
    for (const item of withIdx) {
      const key = `${item.m.corporateId}|${item.m.productId}|${item.m.serviceId}`;
      const arr = groups.get(key) || [];
      arr.push(item);
      groups.set(key, arr);
    }
    const updatedMap = new Map<string, number>();
    for (const arr of groups.values()) {
      arr.sort((a, b) => {
        const ta = new Date(a.m.date).getTime();
        const tb = new Date(b.m.date).getTime();
        if (ta !== tb) return ta - tb;
        return a.idx - b.idx;
      });
      let running = 0;
      for (const item of arr) {
        running = Math.max(0, running + item.m.qtyDelta);
        updatedMap.set(item.m.id, running);
      }
    }
    return movements.map((m) =>
      updatedMap.has(m.id) ? { ...m, pendingAfter: updatedMap.get(m.id)! } : m
    );
  };

  const handleOwnerCustomizeOrder = (
    orderId: string,
    updated: {
      customerId: string;
      createdAt: string;
      expectedDeliveryAt: string;
      invoiceIssuedAt?: string;
      deliveryOptionId: string;
      stage: OrderStage;
      physicallyReceived: boolean;
      lines: OrderLine[];
      orderDiscount: number;
      additionalCharge: number;
      additionalChargeLabel?: string;
      addAdditionalToOrder: boolean;
      paidAmount: number;
      paymentSplits?: PaymentSplit[];
      notes: string;
    }
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize orders (Owner only)')) return;
    commitState((prev) => {
      const ord = prev.orders.find((o) => o.id === orderId);
      if (!ord) return prev;
      const newCust =
        prev.customers.find((c) => c.id === updated.customerId) ||
        prev.customers.find((c) => c.id === ord.customerId);
      if (!newCust) return prev;
      const del =
        prev.deliveryOptions.find((d) => d.id === updated.deliveryOptionId) ||
        prev.deliveryOptions[0];

      const cleanLines = updated.lines.map((l) => {
        const qty = Math.max(0, Number(l.quantityOrdered) || 0);
        const price = Math.max(0, Number(l.unitPrice) || 0);
        const calc = computeLineNetAmount(qty, price, l.discount);
        return {
          ...l,
          quantityOrdered: qty,
          quantityReceived: updated.physicallyReceived
            ? Math.max(0, Number(l.quantityReceived || qty) || 0)
            : 0,
          quantityDelivered: Math.max(0, Number(l.quantityDelivered) || 0),
          quantityRewash: Math.max(0, Number(l.quantityRewash) || 0),
          unitPrice: price,
          discount: calc.discount,
        };
      });

      const subtotal = Number(
        cleanLines
          .reduce(
            (s, l) => s + computeLineNetAmount(l.quantityOrdered, l.unitPrice, l.discount).net,
            0
          )
          .toFixed(2)
      );
      const additionalCharge = Math.max(0, Number(updated.additionalCharge) || 0);
      const extra = updated.addAdditionalToOrder ? additionalCharge : 0;
      const orderDiscount = Number(
        Math.min(subtotal + extra, Math.max(0, Number(updated.orderDiscount) || 0)).toFixed(2)
      );
      const totalAmount = Math.max(0, Number((subtotal - orderDiscount + extra).toFixed(2)));

      const fallbackAccCode =
        ord.paymentSplits?.[0]?.accountCode ||
        prev.accounts.find((a) => isMoneySourceAccount(a))?.code ||
        '1010';
      const normalizedSplits = normalizePaymentSplits({
        accounts: prev.accounts,
        paymentSplits:
          updated.paymentSplits && updated.paymentSplits.length > 0
            ? updated.paymentSplits
            : undefined,
        fallbackAccountCode: fallbackAccCode,
        fallbackAmount: Math.max(0, Number(updated.paidAmount) || 0),
        capTotal: totalAmount,
      });
      const paidAmount = Number(normalizedSplits.reduce((s, sp) => s + sp.amount, 0).toFixed(2));
      const dueAmount = Number((totalAmount - paidAmount).toFixed(2));

      const createdAtIso = updated.createdAt || ord.createdAt;
      const expectedDeliveryIso = updated.expectedDeliveryAt || ord.expectedDeliveryAt;
      const invoiceIssuedIso = updated.invoiceIssuedAt || createdAtIso;

      const stageHistory =
        ord.stage !== updated.stage
          ? [
              ...ord.stageHistory,
              {
                stage: updated.stage,
                timestamp: new Date().toISOString(),
                user: activeUserName,
                note: 'Stage customized by Owner',
              },
            ]
          : ord.stageHistory;

      const nextOrder: Order = {
        ...ord,
        customerId: newCust.id,
        customerName: newCust.name,
        createdAt: createdAtIso,
        expectedDeliveryAt: expectedDeliveryIso,
        deliveryOptionId: del?.id || ord.deliveryOptionId,
        deliveryOptionName: del?.name || ord.deliveryOptionName,
        stage: updated.stage,
        physicallyReceived: updated.physicallyReceived,
        stageHistory,
        lines: cleanLines,
        orderDiscount,
        additionalCharge,
        additionalChargeLabel: updated.additionalChargeLabel,
        addAdditionalToOrder: updated.addAdditionalToOrder,
        totalAmount,
        paidAmount,
        paymentSplits: normalizedSplits.length > 0 ? normalizedSplits : undefined,
        notes: updated.notes,
      };

      const oldDue = ord.isOpening
        ? 0
        : Math.max(0, Number((ord.totalAmount - ord.paidAmount).toFixed(2)));
      const newDue = ord.isOpening ? 0 : dueAmount;
      const nextCustomers = prev.customers.map((c) => {
        if (c.id === ord.customerId && c.id === newCust.id) {
          return {
            ...c,
            outstandingBalance: Math.max(
              0,
              Number((c.outstandingBalance - oldDue + newDue).toFixed(2))
            ),
          };
        }
        if (c.id === ord.customerId) {
          return {
            ...c,
            outstandingBalance: Math.max(0, Number((c.outstandingBalance - oldDue).toFixed(2))),
          };
        }
        if (c.id === newCust.id) {
          return {
            ...c,
            outstandingBalance: Math.max(0, Number((c.outstandingBalance + newDue).toFixed(2))),
          };
        }
        return c;
      });

      const nextInvoices = prev.invoices.map((inv) => {
        if (inv.id !== ord.invoiceId && inv.orderId !== orderId) return inv;
        return {
          ...inv,
          customerId: newCust.id,
          customerName: newCust.name,
          customerPhone: newCust.phone,
          customerAddress: newCust.address,
          issuedAt: invoiceIssuedIso,
          dueDate: expectedDeliveryIso,
          lines: cleanLines.map((l) => {
            const calc = computeLineNetAmount(l.quantityOrdered, l.unitPrice, l.discount);
            return {
              productName: l.productName,
              serviceName: l.serviceName,
              quantity: l.quantityOrdered,
              unitPrice: l.unitPrice,
              discount: calc.discount,
              total: calc.net,
            };
          }),
          subtotal,
          discountTotal: orderDiscount,
          extraCharges: extra,
          grandTotal: totalAmount,
          paidAmount,
          dueAmount,
          paymentMode: derivePaymentModeLabel(paidAmount, totalAmount, normalizedSplits),
          updatedAt: new Date().toISOString(),
        };
      });

      let nextJournals = prev.journalEntries;
      let nextAccounts = prev.accounts;
      if (!ord.isOpening) {
        const arAcc = prev.accounts.find((a) => a.code === '1100');
        const revAcc = prev.accounts.find((a) => a.code === '4010');
        const existingSales = prev.journalEntries.find(
          (j) =>
            j.category === 'Sales' &&
            (j.reference === orderId || (ord.invoiceId && j.reference === ord.invoiceId))
        );
        nextJournals = prev.journalEntries.filter(
          (j) =>
            !(
              (j.category === 'Sales' || j.category === 'Collection') &&
              (j.reference === orderId || (ord.invoiceId && j.reference === ord.invoiceId))
            )
        );
        const jeLines: JournalLine[] = [];
        for (const sp of normalizedSplits) {
          if (sp.amount > 0) {
            jeLines.push({
              accountCode: sp.accountCode,
              accountName: sp.accountName || sp.accountCode,
              debit: sp.amount,
              credit: 0,
            });
          }
        }
        if (dueAmount > 0 && arAcc) {
          jeLines.push({
            accountCode: arAcc.code,
            accountName: arAcc.name,
            debit: dueAmount,
            credit: 0,
          });
        }
        if (revAcc && totalAmount > 0) {
          jeLines.push({
            accountCode: revAcc.code,
            accountName: revAcc.name,
            debit: 0,
            credit: totalAmount,
          });
        }
        if (jeLines.length >= 2 && totalAmount > 0) {
          const splitDesc =
            normalizedSplits.length > 0
              ? ` · Paid via ${normalizedSplits.map((s) => `${s.accountName} ${s.amount}`).join(' + ')}`
              : '';
          const rebuiltJe = buildJournalEntry({
            id: existingSales?.id || formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
            date: invoiceIssuedIso,
            reference: orderId,
            description: `Retail order ${orderId} (${newCust.name})${splitDesc} [Customized]`,
            category: 'Sales',
            createdBy: activeUserName,
            lines: jeLines,
          });
          nextJournals = [rebuiltJe, ...nextJournals];
        }
        nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);
      }

      const nextTasks = prev.tasks.map((t) =>
        t.autoGenerated && t.linkedRecordId === orderId
          ? {
              ...t,
              title: `Deliver ${orderId} (${newCust.name} — ${del?.name || ord.deliveryOptionName})`,
              description: cleanLines
                .map((l) => `${l.quantityOrdered}x ${l.productName} (${l.serviceName})`)
                .join(', '),
              dueAt: expectedDeliveryIso,
              status: updated.stage === 'Delivered' ? ('Completed' as const) : t.status,
            }
          : t
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ORDER_CUSTOMIZED_BY_OWNER',
        module: 'Orders',
        recordId: orderId,
        summary: `Owner customized order ${orderId} (${newCust.name}: ${prev.settings.currencySymbol} ${totalAmount}, Paid ${paidAmount})`,
        beforeValue: ord,
        afterValue: nextOrder,
      });

      return {
        ...prev,
        orders: prev.orders.map((o) => (o.id === orderId ? nextOrder : o)),
        customers: nextCustomers,
        invoices: nextInvoices,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        tasks: nextTasks,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Order ${orderId} updated by Owner`);
  };

  const handleOwnerDeleteOrder = (orderId: string) => {
    if (!requireAction(currentUser?.role === 'Owner', 'force-delete orders (Owner only)')) return;
    commitState((prev) => {
      const ord = prev.orders.find((o) => o.id === orderId);
      if (!ord) return prev;

      const oldDue = ord.isOpening
        ? 0
        : Math.max(0, Number((ord.totalAmount - ord.paidAmount).toFixed(2)));
      const nextCustomers = prev.customers.map((c) =>
        c.id === ord.customerId
          ? { ...c, outstandingBalance: Math.max(0, Number((c.outstandingBalance - oldDue).toFixed(2))) }
          : c
      );
      const nextInvoices = prev.invoices.filter(
        (inv) => inv.id !== ord.invoiceId && inv.orderId !== orderId
      );
      const nextJournals = prev.journalEntries.filter(
        (j) => !(j.reference === orderId || (ord.invoiceId && j.reference === ord.invoiceId))
      );
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ORDER_DELETED_BY_OWNER',
        module: 'Orders',
        recordId: orderId,
        summary: `Owner permanently deleted order ${orderId} (${ord.customerName}) and cleaned linked invoice & journals`,
        beforeValue: ord,
      });

      return {
        ...prev,
        orders: prev.orders.filter((o) => o.id !== orderId),
        customers: nextCustomers,
        invoices: nextInvoices,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        tasks: prev.tasks.filter((t) => !(t.autoGenerated && t.linkedRecordId === orderId)),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Order ${orderId} & linked records deleted`);
  };

  const handleOwnerUpdateCustomer = (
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
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize retail customer & balances')) return;
    commitState((prev) => {
      const target = prev.customers.find((c) => c.id === customerId);
      if (!target) return prev;

      const newOut =
        patch.outstandingBalance !== undefined
          ? Math.max(0, Number(patch.outstandingBalance.toFixed(2)))
          : target.outstandingBalance;
      const newAdv =
        patch.advanceBalance !== undefined
          ? Math.max(0, Number(patch.advanceBalance.toFixed(2)))
          : target.advanceBalance;
      const outDelta = Number((newOut - target.outstandingBalance).toFixed(2));
      const advDelta = Number((newAdv - target.advanceBalance).toFixed(2));

      let nextJournals = prev.journalEntries;
      let nextAccounts = prev.accounts;
      const adjDate = patch.adjustmentDate
        ? dateInputToIso(patch.adjustmentDate)
        : new Date().toISOString();
      const offsetAcc =
        prev.accounts.find((a) => a.code === (patch.adjustmentOffsetCode || '3040')) ||
        prev.accounts.find((a) => a.code === '3040') ||
        prev.accounts.find((a) => a.code === '3010');

      if (Math.abs(outDelta) >= 0.01 && offsetAcc) {
        const arAcc = prev.accounts.find((a) => a.code === '1100');
        if (arAcc) {
          const abs = Math.abs(outDelta);
          const je = buildJournalEntry({
            id: formatSequentialDeviceId('JE-ADJ', 1001 + nextJournals.length),
            date: adjDate,
            reference: target.id,
            description: `Owner customer due adjustment (${patch.name}): ${patch.reason || 'Balance adjustment'}`,
            category: 'Sudden Adjustment',
            createdBy: activeUserName,
            lines:
              outDelta > 0
                ? [
                    { accountCode: arAcc.code, accountName: arAcc.name, debit: abs, credit: 0 },
                    { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: 0, credit: abs },
                  ]
                : [
                    { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: abs, credit: 0 },
                    { accountCode: arAcc.code, accountName: arAcc.name, debit: 0, credit: abs },
                  ],
          });
          nextJournals = [je, ...nextJournals];
        }
      }

      if (Math.abs(advDelta) >= 0.01 && offsetAcc) {
        const advAcc = prev.accounts.find((a) => a.code === '2100');
        if (advAcc) {
          const abs = Math.abs(advDelta);
          const je = buildJournalEntry({
            id: formatSequentialDeviceId('JE-ADJ', 1001 + nextJournals.length),
            date: adjDate,
            reference: target.id,
            description: `Owner customer advance adjustment (${patch.name}): ${patch.reason || 'Balance adjustment'}`,
            category: 'Sudden Adjustment',
            createdBy: activeUserName,
            lines:
              advDelta > 0
                ? [
                    { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: abs, credit: 0 },
                    { accountCode: advAcc.code, accountName: advAcc.name, debit: 0, credit: abs },
                  ]
                : [
                    { accountCode: advAcc.code, accountName: advAcc.name, debit: abs, credit: 0 },
                    { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: 0, credit: abs },
                  ],
          });
          nextJournals = [je, ...nextJournals];
        }
      }

      if (nextJournals !== prev.journalEntries) {
        nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);
      }

      const nextCustomers = prev.customers.map((c) =>
        c.id === customerId
          ? {
              ...c,
              name: patch.name.trim() || c.name,
              phone: patch.phone.trim(),
              altPhone: patch.altPhone?.trim() || undefined,
              address: patch.address.trim(),
              categoryId: patch.categoryId || c.categoryId,
              notes: patch.notes.trim(),
              outstandingBalance: newOut,
              advanceBalance: newAdv,
            }
          : c
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CUSTOMER_CUSTOMIZED_BY_OWNER',
        module: 'Customers',
        recordId: customerId,
        summary: `Owner updated customer ${patch.name} (${customerId})`,
        beforeValue: target,
        afterValue: { ...patch, newOut, newAdv },
      });

      return {
        ...prev,
        customers: nextCustomers,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Customer record & balance updated');
  };

  const handleOwnerUpdateCorporateProfile = (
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
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize corporate accounts & balances')) return;
    commitState((prev) => {
      const target = prev.corporateCustomers.find((c) => c.id === corpId);
      if (!target) return prev;

      const newOut =
        patch.outstandingBalance !== undefined
          ? Math.max(0, Number(patch.outstandingBalance.toFixed(2)))
          : target.outstandingBalance;
      const outDelta = Number((newOut - target.outstandingBalance).toFixed(2));

      let nextJournals = prev.journalEntries;
      let nextAccounts = prev.accounts;
      if (Math.abs(outDelta) >= 0.01) {
        const arAcc = prev.accounts.find((a) => a.code === '1110');
        const offsetAcc =
          prev.accounts.find((a) => a.code === (patch.adjustmentOffsetCode || '3040')) ||
          prev.accounts.find((a) => a.code === '3040') ||
          prev.accounts.find((a) => a.code === '3010');
        if (arAcc && offsetAcc) {
          const abs = Math.abs(outDelta);
          const je = buildJournalEntry({
            id: formatSequentialDeviceId('JE-ADJ', 1001 + nextJournals.length),
            date: patch.adjustmentDate
              ? dateInputToIso(patch.adjustmentDate)
              : new Date().toISOString(),
            reference: corpId,
            description: `Owner corporate due adjustment (${patch.name}): ${patch.reason || 'Balance adjustment'}`,
            category: 'Sudden Adjustment',
            createdBy: activeUserName,
            lines:
              outDelta > 0
                ? [
                    { accountCode: arAcc.code, accountName: arAcc.name, debit: abs, credit: 0 },
                    { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: 0, credit: abs },
                  ]
                : [
                    { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: abs, credit: 0 },
                    { accountCode: arAcc.code, accountName: arAcc.name, debit: 0, credit: abs },
                  ],
          });
          nextJournals = [je, ...nextJournals];
          nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);
        }
      }

      const nextCorps = prev.corporateCustomers.map((c) =>
        c.id === corpId
          ? {
              ...c,
              name: patch.name.trim() || c.name,
              contactPerson: patch.contactPerson.trim(),
              phone: patch.phone.trim(),
              address: patch.address.trim(),
              billingBasis: patch.billingBasis,
              billingCycle: patch.billingCycle,
              cutoffDayOrTime: patch.cutoffDayOrTime.trim(),
              discountPct: Math.max(0, Math.min(100, Number(patch.discountPct) || 0)),
              notes: patch.notes.trim(),
              outstandingBalance: newOut,
            }
          : c
      );

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORPORATE_CUSTOMIZED_BY_OWNER',
        module: 'Corporate',
        recordId: corpId,
        summary: `Owner updated corporate account ${patch.name} (${corpId})`,
        beforeValue: target,
        afterValue: { ...patch, newOut },
      });

      return {
        ...prev,
        corporateCustomers: nextCorps,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Corporate account customized');
  };

  const handleOwnerCustomizeCorporateMovement = (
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
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize corporate movements')) return;
    commitState((prev) => {
      const target = prev.corporateMovements.find((m) => m.id === movId);
      if (!target) return prev;
      const corp = prev.corporateCustomers.find((c) => c.id === target.corporateId);
      const prod = corp?.products.find((p) => p.id === updated.productId);
      const srv = corp?.services.find((s) => s.id === updated.serviceId);

      const qtyAbs = Math.max(0, Number(updated.qty) || 0);
      const isInbound = updated.event === 'Received' || updated.event === 'Adjustment';
      const isNeutral = updated.event === 'Rewash';
      const qtyDelta = isNeutral ? 0 : isInbound ? qtyAbs : -qtyAbs;

      const mapped = prev.corporateMovements.map((m) =>
        m.id === movId
          ? {
              ...m,
              date: updated.date,
              orderId: updated.orderId?.trim() || m.orderId,
              event: updated.event,
              productId: updated.productId,
              productName: prod?.name || m.productName,
              serviceId: updated.serviceId,
              serviceName: srv?.name || m.serviceName,
              qtyDelta,
              unitPriceSnapshot: Math.max(0, Number(updated.unitPriceSnapshot) || 0),
              billedQty: Math.min(m.billedQty, Math.abs(qtyDelta)),
              reason: updated.reason,
            }
          : m
      );
      const nextMovements = recomputeCorporateMovementsPending(mapped);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_MOVEMENT_CUSTOMIZED_BY_OWNER',
        module: 'Corporate',
        recordId: movId,
        summary: `Owner customized corporate movement ${movId} (${updated.event} ${qtyAbs})`,
        beforeValue: target,
      });

      return {
        ...prev,
        corporateMovements: nextMovements,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Corporate movement updated');
  };

  const handleOwnerDeleteCorporateMovement = (movId: string) => {
    if (!requireAction(currentUser?.role === 'Owner', 'delete corporate movements')) return;
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.corporateMovements.find((m) => m.id === movId);
      if (!target) {
        blockedMsg = `Corporate movement ${movId} not found.`;
        return prev;
      }
      if (isBilledCorporateMovement(target)) {
        blockedMsg = `Blocked: movement ${movId} is already billed${
          target.invoiceId ? ` on invoice ${target.invoiceId}` : ''
        } and cannot be deleted.`;
        return prev;
      }
      const nextMovements = recomputeCorporateMovementsPending(
        prev.corporateMovements.filter((m) => m.id !== movId)
      );
      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CORP_MOVEMENT_DELETED_BY_OWNER',
        module: 'Corporate',
        recordId: movId,
        summary: `Owner deleted corporate movement ${movId} (${target.event} ${Math.abs(target.qtyDelta)} ${target.productName})`,
        beforeValue: target,
      });
      didDelete = true;
      return {
        ...prev,
        corporateMovements: nextMovements,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast('Corporate movement deleted');
  };

  const handleOwnerCreateCustomInvoice = (params: {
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
  }) => {
    if (!requireAction(currentUser?.role === 'Owner', 'create custom invoices (Owner only)')) return;
    commitState((prev) => {
      const cust = params.isCorporate
        ? prev.corporateCustomers.find((c) => c.id === params.customerId)
        : prev.customers.find((c) => c.id === params.customerId);
      if (!cust) return prev;

      const idKey = params.isCorporate ? 'corporateInvoice' : 'retailInvoice';
      const genInv = generateNextSmartId(prev, idKey);
      const existingInv = getExistingIdsForType(prev, idKey);
      const reqId = params.customInvoiceId?.trim();
      const invoiceId = reqId && !existingInv.has(reqId.toLowerCase()) ? reqId : genInv.id;
      const invRule = prev.idFormats?.[idKey] || DEFAULT_ID_FORMATS[idKey];
      const nextInvCounter = Math.max(
        invRule.nextNumber,
        invoiceId === genInv.id ? genInv.nextCounter : invRule.nextNumber
      );

      const cleanLines = params.lines.map((l) => {
        const qty = Math.max(0, Number(l.quantity) || 0);
        const price = Math.max(0, Number(l.unitPrice) || 0);
        const calc = computeLineNetAmount(qty, price, l.discount);
        return {
          ...l,
          quantity: qty,
          unitPrice: price,
          discount: calc.discount,
          total: calc.net,
        };
      });
      const subtotal = Number(cleanLines.reduce((s, l) => s + l.total, 0).toFixed(2));
      const extraCharges = Math.max(0, Number(params.extraCharges) || 0);
      const discountTotal = Number(
        Math.min(subtotal + extraCharges, Math.max(0, Number(params.discountTotal) || 0)).toFixed(2)
      );
      const grandTotal = Math.max(0, Number((subtotal - discountTotal + extraCharges).toFixed(2)));
      const paidAmount = Math.min(grandTotal, Math.max(0, Number(params.paidAmount) || 0));
      const dueAmount = Number((grandTotal - paidAmount).toFixed(2));

      const issuedAt = dateInputToIso(params.issuedAt);
      const dueDate = dateInputToIso(params.dueDate, issuedAt);
      const selectedAccName = prev.accounts.find((a) => a.code === params.paymentAccountCode)?.name;

      const newInvoice: Invoice = {
        id: invoiceId,
        corporateId: params.isCorporate ? cust.id : undefined,
        customerId: cust.id,
        customerName: cust.name,
        customerPhone: cust.phone,
        customerAddress: cust.address,
        isCorporate: params.isCorporate,
        periodCovered: params.periodCovered,
        issuedAt,
        dueDate,
        lines: cleanLines,
        subtotal,
        discountTotal,
        extraCharges,
        grandTotal,
        paidAmount,
        dueAmount,
        paymentTerms: params.paymentTerms || (params.isCorporate ? 'Net 7 Days' : 'Due on Delivery'),
        paymentMode: derivePaymentModeLabel(
          paidAmount,
          grandTotal,
          paidAmount > 0 && selectedAccName
            ? [{ accountCode: params.paymentAccountCode || '1010', accountName: selectedAccName, amount: paidAmount }]
            : undefined
        ),
        termsAndConditions: params.termsAndConditions || prev.settings.invoiceTerms,
        reprintCount: 0,
        updatedAt: new Date().toISOString(),
        logoSizeSnapshot: prev.settings.companyLogoSize || 'Medium',
        showBrandNameSnapshot: prev.settings.showBrandNameWithLogo ?? true,
        companyNameSnapshot: prev.settings.companyName,
        companyAddressSnapshot: prev.settings.companyAddress,
        companyPhoneSnapshot: prev.settings.companyPhone,
      };

      let nextJournals = prev.journalEntries;
      let nextAccounts = prev.accounts;
      if (grandTotal > 0) {
        const payAcc =
          prev.accounts.find((a) => a.code === params.paymentAccountCode) ||
          prev.accounts.find((a) => isMoneySourceAccount(a));
        const arAcc = prev.accounts.find((a) => a.code === (params.isCorporate ? '1110' : '1100'));
        const revAcc = prev.accounts.find((a) => a.code === (params.isCorporate ? '4020' : '4010'));
        const jeLines: JournalLine[] = [];
        if (paidAmount > 0 && payAcc) {
          jeLines.push({
            accountCode: payAcc.code,
            accountName: payAcc.name,
            debit: paidAmount,
            credit: 0,
          });
        }
        if (dueAmount > 0 && arAcc) {
          jeLines.push({
            accountCode: arAcc.code,
            accountName: arAcc.name,
            debit: dueAmount,
            credit: 0,
          });
        }
        if (revAcc) {
          jeLines.push({
            accountCode: revAcc.code,
            accountName: revAcc.name,
            debit: 0,
            credit: grandTotal,
          });
        }
        if (jeLines.length >= 2) {
          const je = buildJournalEntry({
            id: formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
            date: issuedAt,
            reference: invoiceId,
            description: `Owner custom invoice ${invoiceId} (${cust.name})`,
            category: 'Sales',
            createdBy: activeUserName,
            lines: jeLines,
          });
          nextJournals = [je, ...nextJournals];
          nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);
        }
      }

      const nextCustomers = params.isCorporate
        ? prev.customers
        : prev.customers.map((c) =>
            c.id === cust.id
              ? { ...c, outstandingBalance: Number((c.outstandingBalance + dueAmount).toFixed(2)) }
              : c
          );
      const nextCorps = params.isCorporate
        ? prev.corporateCustomers.map((c) =>
            c.id === cust.id
              ? { ...c, outstandingBalance: Number((c.outstandingBalance + dueAmount).toFixed(2)) }
              : c
          )
        : prev.corporateCustomers;

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'CUSTOM_INVOICE_CREATED_BY_OWNER',
        module: 'Documents',
        recordId: invoiceId,
        summary: `Owner created custom invoice ${invoiceId} for ${cust.name} (${prev.settings.currencySymbol} ${grandTotal})`,
        afterValue: newInvoice,
      });

      return {
        ...prev,
        idFormats: {
          ...DEFAULT_ID_FORMATS,
          ...(prev.idFormats || {}),
          [idKey]: { ...invRule, nextNumber: nextInvCounter },
        },
        invoices: [newInvoice, ...prev.invoices],
        customers: nextCustomers,
        corporateCustomers: nextCorps,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Custom invoice created');
  };

  const handleOwnerCustomizeInvoice = (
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
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize invoices (Owner only)')) return;
    commitState((prev) => {
      const inv = prev.invoices.find((i) => i.id === invoiceId);
      if (!inv) return prev;

      const cleanLines = updated.lines.map((l) => {
        const qty = Math.max(0, Number(l.quantity) || 0);
        const price = Math.max(0, Number(l.unitPrice) || 0);
        const calc = computeLineNetAmount(qty, price, l.discount);
        return {
          ...l,
          quantity: qty,
          unitPrice: price,
          discount: calc.discount,
          total: calc.net,
        };
      });
      const subtotal = Number(cleanLines.reduce((s, l) => s + l.total, 0).toFixed(2));
      const extraCharges = Math.max(0, Number(updated.extraCharges) || 0);
      const discountTotal = Number(
        Math.min(subtotal + extraCharges, Math.max(0, Number(updated.discountTotal) || 0)).toFixed(2)
      );
      const grandTotal = Math.max(0, Number((subtotal - discountTotal + extraCharges).toFixed(2)));
      const paidAmount = Math.min(grandTotal, Math.max(0, Number(updated.paidAmount) || 0));
      const dueAmount = Number((grandTotal - paidAmount).toFixed(2));
      const dueDelta = Number((dueAmount - inv.dueAmount).toFixed(2));

      const issuedAtIso = updated.issuedAt || inv.issuedAt;
      const dueDateIso = updated.dueDate || inv.dueDate;
      const selectedAccName = prev.accounts.find((a) => a.code === updated.paymentAccountCode)?.name;

      const updatedInv: Invoice = {
        ...inv,
        issuedAt: issuedAtIso,
        dueDate: dueDateIso,
        customerName: updated.customerName.trim() || inv.customerName,
        customerPhone: updated.customerPhone.trim(),
        customerAddress: updated.customerAddress.trim(),
        periodCovered: updated.periodCovered,
        paymentTerms: updated.paymentTerms,
        paymentMode: derivePaymentModeLabel(
          paidAmount,
          grandTotal,
          paidAmount > 0 && selectedAccName
            ? [{ accountCode: updated.paymentAccountCode || '1010', accountName: selectedAccName, amount: paidAmount }]
            : undefined
        ),
        termsAndConditions: updated.termsAndConditions,
        lines: cleanLines,
        subtotal,
        discountTotal,
        extraCharges,
        grandTotal,
        paidAmount,
        dueAmount,
        updatedAt: new Date().toISOString(),
      };

      const nextCustomers = !inv.isCorporate
        ? prev.customers.map((c) =>
            c.id === inv.customerId
              ? { ...c, outstandingBalance: Math.max(0, Number((c.outstandingBalance + dueDelta).toFixed(2))) }
              : c
          )
        : prev.customers;
      const nextCorps = inv.isCorporate
        ? prev.corporateCustomers.map((c) =>
            c.id === (inv.corporateId || inv.customerId)
              ? { ...c, outstandingBalance: Math.max(0, Number((c.outstandingBalance + dueDelta).toFixed(2))) }
              : c
          )
        : prev.corporateCustomers;

      const nextOrders = inv.orderId
        ? prev.orders.map((o) =>
            o.id === inv.orderId
              ? {
                  ...o,
                  expectedDeliveryAt: dueDateIso,
                  orderDiscount: discountTotal,
                  additionalCharge: extraCharges,
                  addAdditionalToOrder: extraCharges > 0,
                  totalAmount: grandTotal,
                  paidAmount,
                }
              : o
          )
        : prev.orders;

      let nextJournals = prev.journalEntries;
      let nextAccounts = prev.accounts;
      if (!inv.isOpening) {
        const refSet = new Set([inv.id, ...(inv.orderId ? [inv.orderId] : [])]);
        const existingSales = prev.journalEntries.find(
          (j) => j.category === 'Sales' && refSet.has(j.reference)
        );
        nextJournals = prev.journalEntries.filter(
          (j) => !((j.category === 'Sales' || j.category === 'Collection') && refSet.has(j.reference))
        );

        if (grandTotal > 0) {
          const payAcc =
            prev.accounts.find((a) => a.code === updated.paymentAccountCode) ||
            prev.accounts.find((a) => isMoneySourceAccount(a));
          const arAcc = prev.accounts.find((a) => a.code === (inv.isCorporate ? '1110' : '1100'));
          const revAcc = prev.accounts.find((a) => a.code === (inv.isCorporate ? '4020' : '4010'));
          const jeLines: JournalLine[] = [];
          if (paidAmount > 0 && payAcc) {
            jeLines.push({
              accountCode: payAcc.code,
              accountName: payAcc.name,
              debit: paidAmount,
              credit: 0,
            });
          }
          if (dueAmount > 0 && arAcc) {
            jeLines.push({
              accountCode: arAcc.code,
              accountName: arAcc.name,
              debit: dueAmount,
              credit: 0,
            });
          }
          if (revAcc) {
            jeLines.push({
              accountCode: revAcc.code,
              accountName: revAcc.name,
              debit: 0,
              credit: grandTotal,
            });
          }
          if (jeLines.length >= 2) {
            const je = buildJournalEntry({
              id: existingSales?.id || formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
              date: issuedAtIso,
              reference: existingSales?.reference || inv.id,
              description: `${inv.isCorporate ? 'Corporate' : 'Retail'} invoice ${inv.id} (${updatedInv.customerName}) [Customized]`,
              category: 'Sales',
              createdBy: activeUserName,
              lines: jeLines,
            });
            nextJournals = [je, ...nextJournals];
          }
        }
        nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);
      }

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'INVOICE_CUSTOMIZED_BY_OWNER',
        module: 'Documents',
        recordId: invoiceId,
        summary: `Owner customized invoice ${invoiceId} (Date: ${issuedAtIso.slice(0, 10)}, Total: ${prev.settings.currencySymbol} ${grandTotal}, Paid: ${paidAmount})`,
        beforeValue: inv,
        afterValue: updatedInv,
      });

      return {
        ...prev,
        invoices: prev.invoices.map((i) => (i.id === invoiceId ? updatedInv : i)),
        orders: nextOrders,
        customers: nextCustomers,
        corporateCustomers: nextCorps,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Invoice ${invoiceId} customized`);
  };

  const handleOwnerDeleteInvoice = (invoiceId: string) => {
    if (!requireAction(currentUser?.role === 'Owner', 'delete invoices (Owner only)')) return;
    commitState((prev) => {
      const inv = prev.invoices.find((i) => i.id === invoiceId);
      if (!inv) return prev;

      const nextCustomers = !inv.isCorporate
        ? prev.customers.map((c) =>
            c.id === inv.customerId
              ? { ...c, outstandingBalance: Math.max(0, Number((c.outstandingBalance - inv.dueAmount).toFixed(2))) }
              : c
          )
        : prev.customers;
      const nextCorps = inv.isCorporate
        ? prev.corporateCustomers.map((c) =>
            c.id === (inv.corporateId || inv.customerId)
              ? { ...c, outstandingBalance: Math.max(0, Number((c.outstandingBalance - inv.dueAmount).toFixed(2))) }
              : c
          )
        : prev.corporateCustomers;

      const nextMovements = inv.isCorporate
        ? prev.corporateMovements.map((m) =>
            m.invoiceId === invoiceId ? { ...m, billedQty: 0, invoiceId: undefined } : m
          )
        : prev.corporateMovements;

      const nextOrders = inv.orderId
        ? prev.orders.map((o) =>
            o.id === inv.orderId ? { ...o, invoiceId: undefined, paidAmount: 0, paymentSplits: undefined } : o
          )
        : prev.orders;

      const refSet = new Set([invoiceId, ...(inv.orderId ? [inv.orderId] : [])]);
      const nextJournals = prev.journalEntries.filter(
        (j) => !((j.category === 'Sales' || j.category === 'Collection') && refSet.has(j.reference))
      );
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'INVOICE_DELETED_BY_OWNER',
        module: 'Documents',
        recordId: invoiceId,
        summary: `Owner deleted invoice ${invoiceId} (${inv.customerName}) and reversed its ledger impact`,
        beforeValue: inv,
      });

      return {
        ...prev,
        invoices: prev.invoices.filter((i) => i.id !== invoiceId),
        customers: nextCustomers,
        corporateCustomers: nextCorps,
        corporateMovements: nextMovements,
        orders: nextOrders,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Invoice ${invoiceId} deleted`);
  };

  const handleOwnerCustomizeJournal = (
    entryId: string,
    updated: {
      date: string;
      reference: string;
      description: string;
      category: JournalEntry['category'];
      lines: JournalLine[];
    }
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize journal entries (Owner only)')) return;
    const totalDebit = Number(updated.lines.reduce((s, l) => s + Number(l.debit || 0), 0).toFixed(2));
    const totalCredit = Number(updated.lines.reduce((s, l) => s + Number(l.credit || 0), 0).toFixed(2));
    if (updated.lines.length < 2 || Math.abs(totalDebit - totalCredit) > 0.01) {
      showToast(`Journal must balance (Debit ${totalDebit} != Credit ${totalCredit})`, 'warning');
      return;
    }
    let didUpdate = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.journalEntries.find((j) => j.id === entryId);
      if (!target) {
        blockedMsg = `Journal entry ${entryId} not found.`;
        return prev;
      }
      const linked = findLinkedOrderOrInvoiceForJournal(
        target,
        prev.orders,
        prev.invoices,
        prev.journalEntries
      );
      if (linked) {
        blockedMsg =
          linked.type === 'order'
            ? `Blocked: ${entryId} is linked to Order ${linked.id}. Edit or cancel the order instead.`
            : `Blocked: ${entryId} is linked to Invoice ${linked.id}. Edit or void the invoice instead.`;
        return prev;
      }
      const cleanLines = updated.lines.map((l) => {
        const acc = prev.accounts.find((a) => a.code === l.accountCode);
        return {
          accountCode: l.accountCode,
          accountName: acc?.name || l.accountName,
          debit: Number(Math.max(0, Number(l.debit) || 0).toFixed(2)),
          credit: Number(Math.max(0, Number(l.credit) || 0).toFixed(2)),
        };
      });
      const edited: JournalEntry = {
        ...target,
        date: updated.date,
        reference: updated.reference.trim(),
        description: updated.description.trim(),
        category: updated.category,
        lines: cleanLines,
      };
      const nextJournals = prev.journalEntries.map((j) => (j.id === entryId ? edited : j));
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'JOURNAL_CUSTOMIZED_BY_OWNER',
        module: 'Accounting',
        recordId: entryId,
        summary: `Owner customized journal ${entryId} (${edited.category} · ${edited.date.slice(0, 10)})`,
        beforeValue: target,
        afterValue: edited,
      });

      didUpdate = true;
      return {
        ...prev,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didUpdate) showToast(`Journal entry ${entryId} updated`);
  };

  const handleOwnerDeleteJournal = (entryId: string) => {
    if (!requireAction(currentUser?.role === 'Owner', 'delete journal entries (Owner only)')) return;
    let didDelete = false;
    let blockedMsg = '';
    commitState((prev) => {
      const target = prev.journalEntries.find((j) => j.id === entryId);
      if (!target) {
        blockedMsg = `Journal entry ${entryId} not found.`;
        return prev;
      }
      const linked = findLinkedOrderOrInvoiceForJournal(
        target,
        prev.orders,
        prev.invoices,
        prev.journalEntries
      );
      if (linked) {
        blockedMsg =
          linked.type === 'order'
            ? `Blocked: ${entryId} is linked to Order ${linked.id}. Cancel or edit the order instead.`
            : `Blocked: ${entryId} is linked to Invoice ${linked.id}. Edit or void the invoice instead.`;
        return prev;
      }
      const nextJournals = prev.journalEntries
        .filter((j) => j.id !== entryId)
        .map((j) => (j.reversedByEntryId === entryId ? { ...j, reversedByEntryId: undefined } : j));
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'JOURNAL_DELETED_BY_OWNER',
        module: 'Accounting',
        recordId: entryId,
        summary: `Owner deleted journal ${entryId}: ${target.description}`,
        beforeValue: target,
      });

      didDelete = true;
      return {
        ...prev,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didDelete) showToast(`Journal ${entryId} deleted`);
  };

  const handleOwnerAdjustAccountBalance = (params: {
    accountCode: string;
    targetBalance: number;
    offsetAccountCode: string;
    date: string;
    reason: string;
  }) => {
    if (!requireAction(currentUser?.role === 'Owner', 'adjust ledger account balances')) return;
    commitState((prev) => {
      const acc = prev.accounts.find((a) => a.code === params.accountCode);
      const offsetAcc = prev.accounts.find((a) => a.code === params.offsetAccountCode);
      if (!acc || !offsetAcc || acc.code === offsetAcc.code) return prev;
      const delta = Number((params.targetBalance - acc.balance).toFixed(2));
      if (Math.abs(delta) < 0.01) return prev;

      const abs = Math.abs(delta);
      const debitNormal = isDebitNormal(acc.type);
      const accGetsDebit = debitNormal ? delta > 0 : delta < 0;

      const je = buildJournalEntry({
        id: formatSequentialDeviceId('JE-ADJ', 1001 + prev.journalEntries.length),
        date: dateInputToIso(params.date),
        reference: `BAL-${acc.code}`,
        description: `Owner Balance Adjustment (${acc.name}): ${params.reason || 'Balance set'}`,
        category: 'Sudden Adjustment',
        createdBy: activeUserName,
        lines: accGetsDebit
          ? [
              { accountCode: acc.code, accountName: acc.name, debit: abs, credit: 0 },
              { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: 0, credit: abs },
            ]
          : [
              { accountCode: offsetAcc.code, accountName: offsetAcc.name, debit: abs, credit: 0 },
              { accountCode: acc.code, accountName: acc.name, debit: 0, credit: abs },
            ],
      });

      const nextJournals = [je, ...prev.journalEntries];
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'ACCOUNT_BALANCE_ADJUSTED_BY_OWNER',
        module: 'Accounting',
        recordId: acc.code,
        summary: `Owner set ${acc.code} (${acc.name}) balance to ${prev.settings.currencySymbol} ${params.targetBalance} (Δ ${delta >= 0 ? '+' : ''}${delta})`,
        beforeValue: { balance: acc.balance },
        afterValue: { balance: params.targetBalance, journalId: je.id },
      });

      return {
        ...prev,
        accounts: nextAccounts,
        journalEntries: nextJournals,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Account balance adjusted');
  };

  const handleOwnerUpdateAccount = (
    accountCode: string,
    patch: {
      name: string;
      channel?: MoneySourceChannel;
      walletType?: string;
      cashOutChargePercent?: number;
      cashOutChargeFlat?: number;
      active?: boolean;
    }
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize accounts (Owner only)')) return;
    commitState((prev) => {
      const target = prev.accounts.find((a) => a.code === accountCode);
      if (!target) return prev;
      const nextName = patch.name.trim() || target.name;
      const nextAccounts = prev.accounts.map((a) =>
        a.code === accountCode
          ? {
              ...a,
              name: nextName,
              channel: patch.channel !== undefined ? patch.channel : a.channel,
              walletType: patch.walletType !== undefined ? patch.walletType : a.walletType,
              cashOutChargePercent:
                patch.cashOutChargePercent !== undefined
                  ? Math.max(0, Number(patch.cashOutChargePercent) || 0)
                  : a.cashOutChargePercent,
              cashOutChargeFlat:
                patch.cashOutChargeFlat !== undefined
                  ? Math.max(0, Number(patch.cashOutChargeFlat) || 0)
                  : a.cashOutChargeFlat,
              active: patch.active !== undefined ? patch.active : a.active,
            }
          : a
      );
      const nextJournals = prev.journalEntries.map((j) => ({
        ...j,
        lines: j.lines.map((l) =>
          l.accountCode === accountCode ? { ...l, accountName: nextName } : l
        ),
      }));
      return {
        ...prev,
        accounts: nextAccounts,
        journalEntries: nextJournals,
      };
    });
    showToast(`Account ${accountCode} updated`);
  };

  const handleOwnerCustomizeExpense = (
    expId: string,
    updated: {
      date: string;
      category: string;
      amount: number;
      paymentAccountCode: string;
      description: string;
      reference: string;
      recurring: boolean;
      recurrenceCycle?: 'Weekly' | 'Monthly';
    }
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize expense entries (Owner only)')) return;
    commitState((prev) => {
      const oldExp = prev.expenses.find((e) => e.id === expId);
      if (!oldExp) return prev;
      const payAcc = prev.accounts.find((a) => a.code === updated.paymentAccountCode);
      const expCode =
        updated.category === 'Electricity' ||
        updated.category === 'Water' ||
        updated.category === 'Gas' ||
        updated.category === 'Rent' ||
        updated.category === 'Internet'
          ? '5030'
          : updated.category === 'Maintenance' || updated.category === 'Transport'
          ? '5040'
          : '5050';
      const expAcc = prev.accounts.find((a) => a.code === expCode);
      if (!payAcc || !expAcc) return prev;

      const dateIso = dateInputToIso(updated.date);
      const baseMs = new Date(dateIso).getTime();
      const nextDueDate = updated.recurring
        ? new Date(
            (Number.isNaN(baseMs) ? Date.now() : baseMs) +
              (updated.recurrenceCycle === 'Weekly' ? 7 : 30) * 86400000
          ).toISOString()
        : undefined;

      const amt = Math.max(0, Number(updated.amount) || 0);
      const nextExp: ExpenseRecord = {
        ...oldExp,
        date: dateIso,
        category: updated.category,
        amount: amt,
        paymentAccountCode: updated.paymentAccountCode,
        description: updated.description,
        reference: updated.reference,
        recurring: updated.recurring,
        recurrenceCycle: updated.recurrenceCycle,
        nextDueDate,
      };

      const matchJournal = (j: JournalEntry) =>
        j.reference === expId ||
        (j.category === 'Expense' &&
          j.date === oldExp.date &&
          j.description.includes(oldExp.description));

      const existingJe = prev.journalEntries.find(matchJournal);
      let nextJournals = prev.journalEntries.filter((j) => !matchJournal(j));
      if (amt > 0) {
        const rebuiltJe = buildJournalEntry({
          id: existingJe?.id || formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
          date: dateIso,
          reference: expId,
          description: `Expense (${updated.category}): ${updated.description} [${updated.reference}]`,
          category: 'Expense',
          createdBy: activeUserName,
          lines: [
            { accountCode: expAcc.code, accountName: expAcc.name, debit: amt, credit: 0 },
            { accountCode: payAcc.code, accountName: payAcc.name, debit: 0, credit: amt },
          ],
        });
        nextJournals = [rebuiltJe, ...nextJournals];
      }
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      let nextTasks = prev.tasks.filter((t) => !(t.autoGenerated && t.linkedRecordId === expId));
      if (updated.recurring && nextDueDate) {
        nextTasks = [
          {
            id: formatSequentialDeviceId('TSK', 101 + prev.tasks.length),
            title: `Recurring ${updated.category} Expense Due`,
            description: updated.description,
            category: 'Expense Due',
            priority: 'Normal',
            status: 'Pending',
            dueAt: nextDueDate,
            reminderMinutesBefore: 1440,
            linkedRecordId: expId,
            assignee: 'Owner',
            autoGenerated: true,
          },
          ...nextTasks,
        ];
      }

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'EXPENSE_CUSTOMIZED_BY_OWNER',
        module: 'Expenses',
        recordId: expId,
        summary: `Owner customized expense ${expId} (${updated.category}: ${prev.settings.currencySymbol} ${amt})`,
        beforeValue: oldExp,
        afterValue: nextExp,
      });

      return {
        ...prev,
        expenses: prev.expenses.map((e) => (e.id === expId ? nextExp : e)),
        journalEntries: nextJournals,
        accounts: nextAccounts,
        tasks: nextTasks,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Expense ${expId} updated`);
  };

  const handleOwnerDeleteExpense = (expId: string) => {
    if (!requireAction(currentUser?.role === 'Owner', 'delete expense entries (Owner only)')) return;
    commitState((prev) => {
      const oldExp = prev.expenses.find((e) => e.id === expId);
      if (!oldExp) return prev;
      const matchJournal = (j: JournalEntry) =>
        j.reference === expId ||
        (j.category === 'Expense' &&
          j.date === oldExp.date &&
          j.description.includes(oldExp.description));
      const nextJournals = prev.journalEntries.filter((j) => !matchJournal(j));
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'EXPENSE_DELETED_BY_OWNER',
        module: 'Expenses',
        recordId: expId,
        summary: `Owner deleted expense ${expId} (${oldExp.category} · ${prev.settings.currencySymbol} ${oldExp.amount})`,
        beforeValue: oldExp,
      });

      return {
        ...prev,
        expenses: prev.expenses.filter((e) => e.id !== expId),
        journalEntries: nextJournals,
        accounts: nextAccounts,
        tasks: prev.tasks.filter((t) => !(t.autoGenerated && t.linkedRecordId === expId)),
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Expense ${expId} deleted`);
  };

  const handleOwnerCustomizePayroll = (
    recId: string,
    updated: {
      date: string;
      type: PayrollRecord['type'];
      grossAmount: number;
      deductionAmount: number;
      paymentAccountCode: string;
      note: string;
    }
  ) => {
    if (!requireAction(currentUser?.role === 'Owner', 'customize payroll entries (Owner only)')) return;
    let didUpdate = false;
    let blockedMsg = '';
    commitState((prev) => {
      const oldRec = prev.payrollRecords.find((r) => r.id === recId);
      if (!oldRec) {
        blockedMsg = `Payroll record ${recId} not found.`;
        return prev;
      }
      const emp = prev.employees.find((e) => e.id === oldRec.employeeId);
      if (!emp) {
        blockedMsg = 'Employee not found for this payroll record.';
        return prev;
      }

      const gross = Math.max(0, Number(updated.grossAmount) || 0);
      const ded = Math.max(0, Number(updated.deductionAmount) || 0);
      const dateIso = dateInputToIso(updated.date);

      // Temporarily back out old record's advance effect before computing new posting
      const baseAdv =
        oldRec.type === 'Advance'
          ? Math.max(0, emp.advanceBalance - oldRec.netPaid)
          : Math.max(0, emp.advanceBalance + oldRec.deductionAmount);

      const existingJe = prev.journalEntries.find((j) => j.reference === recId);
      const posting = buildPayrollPosting({
        accounts: prev.accounts,
        employee: { ...emp, advanceBalance: baseAdv },
        type: updated.type,
        grossAmount: gross,
        deductionAmount: ded,
        paymentAccountCode: updated.paymentAccountCode,
        journalId: existingJe?.id || formatSequentialDeviceId('JE', 1001 + prev.journalEntries.length),
        dateIso,
        reference: recId,
        createdBy: activeUserName,
        note: updated.note,
      });

      if (!posting.ok) {
        blockedMsg = posting.error || `Could not update payroll ${recId}.`;
        return prev;
      }

      const nextRec: PayrollRecord = {
        ...oldRec,
        date: dateIso,
        type: updated.type,
        grossAmount: gross,
        deductionAmount: ded,
        netPaid: posting.netPaid,
        paymentAccountCode: updated.paymentAccountCode,
        note: updated.note,
      };

      const nextEmployees = prev.employees.map((e) =>
        e.id === emp.id
          ? { ...e, advanceBalance: Math.max(0, Number((baseAdv + posting.advanceDelta).toFixed(2))) }
          : e
      );

      let nextJournals = prev.journalEntries.filter((j) => j.reference !== recId);
      if (posting.journalEntry) {
        nextJournals = [posting.journalEntry, ...nextJournals];
      }
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'PAYROLL_CUSTOMIZED_BY_OWNER',
        module: 'Employees',
        recordId: recId,
        summary: `Owner customized payroll ${recId} (${oldRec.employeeName}: ${prev.settings.currencySymbol} ${posting.netPaid})`,
        beforeValue: oldRec,
        afterValue: nextRec,
      });

      didUpdate = true;
      return {
        ...prev,
        payrollRecords: prev.payrollRecords.map((r) => (r.id === recId ? nextRec : r)),
        employees: nextEmployees,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    if (blockedMsg) showToast(blockedMsg, 'warning');
    else if (didUpdate) showToast(`Payroll ${recId} updated`);
  };

  const handleOwnerDeletePayroll = (recId: string) => {
    if (!requireAction(currentUser?.role === 'Owner', 'delete payroll entries (Owner only)')) return;
    commitState((prev) => {
      const oldRec = prev.payrollRecords.find((r) => r.id === recId);
      if (!oldRec) return prev;
      const nextEmployees = prev.employees.map((e) => {
        if (e.id !== oldRec.employeeId) return e;
        const adv =
          oldRec.type === 'Advance'
            ? e.advanceBalance - oldRec.netPaid
            : e.advanceBalance + oldRec.deductionAmount;
        return { ...e, advanceBalance: Math.max(0, Number(adv.toFixed(2))) };
      });
      const nextJournals = prev.journalEntries.filter((j) => j.reference !== recId);
      const nextAccounts = recalculateAccountBalancesFromJournals(prev.accounts, nextJournals);

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'PAYROLL_DELETED_BY_OWNER',
        module: 'Employees',
        recordId: recId,
        summary: `Owner deleted payroll ${recId} (${oldRec.employeeName})`,
        beforeValue: oldRec,
      });

      return {
        ...prev,
        payrollRecords: prev.payrollRecords.filter((r) => r.id !== recId),
        employees: nextEmployees,
        journalEntries: nextJournals,
        accounts: nextAccounts,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast(`Payroll ${recId} deleted`);
  };

  const handleOwnerAdjustOpeningBalance = (params: {
    draft: OpeningBalanceDraft;
    balanceWithOpeningEquity: boolean;
  }) => {
    if (!requireAction(currentUser?.role === 'Owner', 're-edit Opening Balance (Owner only)')) return;
    const { draft } = params;
    commitState((prev) => {
      const prevDraft = prev.openingBalance;
      const wasFinalized = prevDraft.status === 'finalized';
      const asOfIso = `${draft.asOfDate}T08:00:00.000Z`;
      const journalId = prevDraft.finalizedJournalId || formatSequentialDeviceId('JE-OPEN', 1001 + prev.journalEntries.length);

      const draftCodes = new Set(draft.cashAndBanks.map((cb) => cb.accountCode));
      const nonOpeningJournals = prev.journalEntries.filter(
        (j) => j.id !== prevDraft.finalizedJournalId && j.category !== 'Opening Balance'
      );
      const nextAccounts: Account[] = prev.accounts.filter((acc) => {
        if (!isMoneySourceAccount(acc) || draftCodes.has(acc.code)) return true;
        const usedInNonOpening = nonOpeningJournals.some((j) =>
          j.lines.some((l) => l.accountCode === acc.code)
        );
        return usedInNonOpening;
      });
      for (const cb of draft.cashAndBanks) {
        const channel = cb.channel || inferMoneyChannel(cb.accountName);
        const isWallet = channel === 'E-Wallet';
        const isActive = cb.maintain !== false;
        const walletType = isWallet ? cb.walletType?.trim() || undefined : undefined;
        const cashOutChargePercent = isWallet
          ? Math.max(0, Number(cb.cashOutChargePercent) || 0)
          : undefined;
        const cashOutChargeFlat = isWallet
          ? Math.max(0, Number(cb.cashOutChargeFlat) || 0)
          : undefined;
        const idx = nextAccounts.findIndex((a) => a.code === cb.accountCode);
        if (idx >= 0) {
          nextAccounts[idx] = {
            ...nextAccounts[idx],
            name: cb.accountName,
            channel,
            active: isActive,
            walletType,
            cashOutChargePercent,
            cashOutChargeFlat,
          };
        } else {
          nextAccounts.push({
            code: cb.accountCode,
            name: cb.accountName,
            type: 'Asset',
            balance: 0,
            channel,
            active: isActive,
            walletType,
            cashOutChargePercent,
            cashOutChargeFlat,
          });
        }
      }

      const lines: JournalLine[] = [];
      let totalDebit = 0;
      let totalCredit = 0;
      const pushLine = (code: string, fallbackName: string, debit: number, credit: number) => {
        if (debit <= 0 && credit <= 0) return;
        const acc = nextAccounts.find((a) => a.code === code);
        lines.push({
          accountCode: code,
          accountName: acc?.name || fallbackName,
          debit: Number(debit.toFixed(2)),
          credit: Number(credit.toFixed(2)),
        });
        totalDebit += debit;
        totalCredit += credit;
      };

      for (const cb of draft.cashAndBanks) {
        if (cb.balance > 0) pushLine(cb.accountCode, cb.accountName, cb.balance, 0);
      }
      const retailArTotal = draft.retailDues.reduce((s, r) => s + r.amount, 0);
      if (retailArTotal > 0) pushLine('1100', 'Accounts Receivable - Retail', retailArTotal, 0);
      const corpArTotal = draft.corporateDues.reduce((s, c) => s + c.amount, 0);
      if (corpArTotal > 0) pushLine('1110', 'Accounts Receivable - Corporate', corpArTotal, 0);
      const stockVal = draft.chemicalStocks.reduce((s, ch) => s + ch.qty * ch.unitCost, 0);
      if (stockVal > 0) pushLine('1200', 'Chemical & Consumables Inventory', stockVal, 0);
      const otherAssetsVal = draft.otherAssets.reduce((s, oa) => s + oa.value, 0);
      if (otherAssetsVal > 0) pushLine('1300', 'Machinery, Equipment & Deposits', otherAssetsVal, 0);
      const staffAdvVal = draft.employeeBalances.reduce((s, e) => s + e.advanceGiven, 0);
      if (staffAdvVal > 0) pushLine('1400', 'Staff Advances Receivable', staffAdvVal, 0);

      const custAdvVal = draft.customerAdvances.reduce((s, c) => s + c.amount, 0);
      if (custAdvVal > 0) pushLine('2100', 'Customer Advances', 0, custAdvVal);
      const supDueVal = draft.supplierDues.reduce((s, sp) => s + sp.amount, 0);
      if (supDueVal > 0) pushLine('2010', 'Accounts Payable - Suppliers', 0, supDueVal);
      const loansVal = draft.loansAndLiabilities.reduce((s, l) => s + l.amount, 0);
      if (loansVal > 0) pushLine('2200', 'Business Loans Payable', 0, loansVal);
      const empSalDueVal = draft.employeeBalances.reduce((s, e) => s + e.salaryDue, 0);
      if (empSalDueVal > 0) pushLine('2300', 'Salaries & Wages Payable', 0, empSalDueVal);
      if (draft.ownerCapitalAmount > 0) {
        pushLine('3010', 'Owner Capital', 0, draft.ownerCapitalAmount);
      }

      const diff = Number((totalDebit - totalCredit).toFixed(2));
      if (Math.abs(diff) >= 0.01) {
        if (diff > 0) {
          pushLine('3040', 'Opening Balance Equity', 0, diff);
        } else {
          pushLine('3040', 'Opening Balance Equity', Math.abs(diff), 0);
        }
      }

      let nextJournals = nonOpeningJournals;
      if (lines.length >= 2) {
        const openingEntry: JournalEntry = {
          ...buildJournalEntry({
            id: journalId,
            date: asOfIso,
            reference: 'OPEN-BAL',
            description: `Opening Balances & Capital as of ${draft.asOfDate} (Owner Adjusted)`,
            category: 'Opening Balance',
            createdBy: activeUserName,
            lines,
          }),
          isOpening: true,
        };
        nextJournals = [...nonOpeningJournals, openingEntry];
      }

      const updatedAccounts = recalculateAccountBalancesFromJournals(nextAccounts, nextJournals);

      // Delta-adjust sub-ledger balances so operational activity is preserved
      const nextCustomers = prev.customers.map((c) => {
        const prevDue = wasFinalized
          ? prevDraft.retailDues.find((d) => d.customerId === c.id)?.amount || 0
          : 0;
        const newDue = draft.retailDues.find((d) => d.customerId === c.id)?.amount || 0;
        const prevAdv = wasFinalized
          ? prevDraft.customerAdvances.find((a) => a.customerId === c.id)?.amount || 0
          : 0;
        const newAdv = draft.customerAdvances.find((a) => a.customerId === c.id)?.amount || 0;
        return {
          ...c,
          outstandingBalance: Math.max(0, Number((c.outstandingBalance + (newDue - prevDue)).toFixed(2))),
          advanceBalance: Math.max(0, Number((c.advanceBalance + (newAdv - prevAdv)).toFixed(2))),
        };
      });

      const nextCorps = prev.corporateCustomers.map((corp) => {
        const prevDue = wasFinalized
          ? prevDraft.corporateDues.find((d) => d.corporateId === corp.id)?.amount || 0
          : 0;
        const newDue = draft.corporateDues.find((d) => d.corporateId === corp.id)?.amount || 0;
        return {
          ...corp,
          outstandingBalance: Math.max(
            0,
            Number((corp.outstandingBalance + (newDue - prevDue)).toFixed(2))
          ),
        };
      });

      const openingCorpMovements: CorporateMovement[] = [];
      draft.corporatePendingItems.forEach((item, idx) => {
        const corp = prev.corporateCustomers.find((c) => c.id === item.corporateId);
        const prod = corp?.products.find((p) => p.id === item.productId);
        const srv = corp?.services.find((s) => s.id === item.serviceId);
        if (!corp || !prod || !srv) return;
        const rate =
          corp.prices.find((p) => p.productId === prod.id && p.serviceId === srv.id)?.price ?? 0;
        if (item.alreadyReceivedTotal > 0 || item.alreadyDeliveredTotal > 0 || item.pendingQty > 0) {
          openingCorpMovements.push({
            id: formatSequentialDeviceId('CMOV-OPEN', Date.now(), 0, String(idx)),
            orderId: `OPEN-${idx + 1}`,
            corporateId: corp.id,
            date: asOfIso,
            event: 'Received',
            productId: prod.id,
            productName: prod.name,
            serviceId: srv.id,
            serviceName: srv.name,
            qtyDelta: item.pendingQty,
            pendingAfter: item.pendingQty,
            unitPriceSnapshot: rate,
            billedQty: item.pendingQty,
            reason: `Opening balance (Prior Recv: ${item.alreadyReceivedTotal}, Prior Deliv: ${item.alreadyDeliveredTotal}, Already Billed: ${prev.settings.currencySymbol} ${item.alreadyBilledAmount})`,
            user: activeUserName,
            isOpening: true,
          });
        }
      });
      const nextMovements = recomputeCorporateMovementsPending([
        ...openingCorpMovements,
        ...prev.corporateMovements.filter((m) => !m.isOpening),
      ]);

      const nextSuppliers = prev.suppliers.map((sup) => {
        const prevDue = wasFinalized
          ? prevDraft.supplierDues.find((d) => d.supplierId === sup.id)?.amount || 0
          : 0;
        const newDue = draft.supplierDues.find((d) => d.supplierId === sup.id)?.amount || 0;
        return {
          ...sup,
          dueBalance: Math.max(0, Number((sup.dueBalance + (newDue - prevDue)).toFixed(2))),
        };
      });

      const nextChemicals = prev.chemicals.map((ch) => {
        const prevEntry = wasFinalized
          ? prevDraft.chemicalStocks.find((s) => s.chemicalId === ch.id)
          : undefined;
        const newEntry = draft.chemicalStocks.find((s) => s.chemicalId === ch.id);
        if (!newEntry) return ch;
        const prevQty = prevEntry?.qty || 0;
        return {
          ...ch,
          currentQty: Math.max(0, Number((ch.currentQty + (newEntry.qty - prevQty)).toFixed(2))),
          purchaseCost: newEntry.unitCost,
        };
      });

      const nextEmployees = prev.employees.map((e) => {
        const prevEb = wasFinalized
          ? prevDraft.employeeBalances.find((x) => x.employeeId === e.id)
          : undefined;
        const newEb = draft.employeeBalances.find((x) => x.employeeId === e.id);
        const salDelta = (newEb?.salaryDue || 0) - (prevEb?.salaryDue || 0);
        const advDelta = (newEb?.advanceGiven || 0) - (prevEb?.advanceGiven || 0);
        return {
          ...e,
          salaryDue: Math.max(0, Number((e.salaryDue + salDelta).toFixed(2))),
          advanceBalance: Math.max(0, Number((e.advanceBalance + advDelta).toFixed(2))),
        };
      });

      const openingOrders: Order[] = draft.pendingRetailOrders.map((po, idx) => {
        const cust = prev.customers.find((c) => c.id === po.customerId);
        return {
          id: po.id || formatSequentialDeviceId('OPEN-ORD', idx + 1),
          customerId: po.customerId,
          customerName: cust?.name || 'Retail Customer',
          createdAt: asOfIso,
          expectedDeliveryAt: asOfIso,
          deliveryOptionId: prev.deliveryOptions[0]?.id || 'del-reg',
          deliveryOptionName: prev.deliveryOptions[0]?.name || 'Regular',
          stage: po.stage,
          physicallyReceived: true,
          stageHistory: [
            { stage: po.stage, timestamp: asOfIso, user: activeUserName, note: 'Opening pending order' },
          ],
          lines: [
            {
              id: `open-ol-${idx}`,
              productId: prev.products[0]?.id || 'prod-shirt',
              productName: 'Opening Pending Items',
              serviceId: prev.services[0]?.id || 'srv-wash',
              serviceName: 'Laundry',
              quantityOrdered: po.pieceCount,
              quantityReceived: po.pieceCount,
              quantityDelivered: 0,
              quantityRewash: 0,
              unitPrice: po.pieceCount > 0 ? Number((po.estimatedValue / po.pieceCount).toFixed(2)) : 0,
              discount: 0,
            },
          ],
          exceptions: [],
          orderDiscount: 0,
          additionalCharge: 0,
          addAdditionalToOrder: false,
          totalAmount: po.estimatedValue,
          paidAmount: po.paidAmount,
          notes: 'Opening pending order (excluded from operational sales)',
          isOpening: true,
        };
      });
      const nextOrders = [...openingOrders, ...prev.orders.filter((o) => !o.isOpening)];

      const baseFormats = prev.idFormats || DEFAULT_ID_FORMATS;
      const nextIdFormats = {
        ...baseFormats,
        customer: {
          ...baseFormats.customer,
          nextNumber: Math.max(baseFormats.customer.nextNumber, (draft.lastIds.customerLastNum || 0) + 1),
        },
        retailOrder: {
          ...baseFormats.retailOrder,
          nextNumber: Math.max(baseFormats.retailOrder.nextNumber, (draft.lastIds.retailOrderLastNum || 0) + 1),
        },
        corporateOrder: {
          ...baseFormats.corporateOrder,
          nextNumber: Math.max(baseFormats.corporateOrder.nextNumber, (draft.lastIds.corporateOrderLastNum || 0) + 1),
        },
        retailInvoice: {
          ...baseFormats.retailInvoice,
          nextNumber: Math.max(baseFormats.retailInvoice.nextNumber, (draft.lastIds.retailInvoiceLastNum || 0) + 1),
        },
        corporateInvoice: {
          ...baseFormats.corporateInvoice,
          nextNumber: Math.max(baseFormats.corporateInvoice.nextNumber, (draft.lastIds.corporateInvoiceLastNum || 0) + 1),
        },
      };

      const bb = createBlackBoxEvent(prev.blackBox, {
        user: activeUserName,
        role: currentUserRole,
        action: 'OPENING_BALANCE_ADJUSTED_BY_OWNER',
        module: 'Opening Balance',
        recordId: journalId,
        summary: `Owner adjusted Opening Balance as of ${draft.asOfDate}`,
        beforeValue: prevDraft,
        afterValue: draft,
      });

      return {
        ...prev,
        idFormats: nextIdFormats,
        openingBalance: {
          ...draft,
          status: 'finalized',
          finalizedAt: prevDraft.finalizedAt || new Date().toISOString(),
          finalizedJournalId: journalId,
        },
        accounts: updatedAccounts,
        journalEntries: nextJournals,
        customers: nextCustomers,
        corporateCustomers: nextCorps,
        corporateMovements: nextMovements,
        suppliers: nextSuppliers,
        chemicals: nextChemicals,
        employees: nextEmployees,
        orders: nextOrders,
        blackBox: [bb, ...prev.blackBox],
      };
    });
    showToast('Opening Balance updated by Owner');
  };

  // --- NAVIGATION & QUICK SEARCH ---

  const allNavItems: NavMenuItem[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, iconColor: 'text-sky-500 dark:text-sky-300', group: 'operations' },
    { id: 'orders', label: 'Retail Orders', icon: Package, iconColor: 'text-cyan-500 dark:text-cyan-300', group: 'operations' },
    { id: 'corporate', label: 'Corporate Accounts', icon: Building2, iconColor: 'text-violet-500 dark:text-violet-300', group: 'operations' },
    { id: 'customers', label: 'Customers', icon: Users, iconColor: 'text-emerald-500 dark:text-emerald-300', group: 'operations' },
    { id: 'catalogue', label: 'Products & Services', icon: Tag, iconColor: 'text-pink-500 dark:text-pink-300', group: 'operations' },
    { id: 'tasks', label: 'Tasks & Calendar', icon: CalendarClock, iconColor: 'text-amber-500 dark:text-amber-300', group: 'operations' },
    { id: 'documents', label: 'Invoices & Tokens', icon: Printer, iconColor: 'text-blue-500 dark:text-blue-300', group: 'operations' },
    { id: 'reports', label: 'Reports', icon: BarChart3, iconColor: 'text-purple-500 dark:text-purple-300', group: 'finance' },
    { id: 'analytics', label: 'Analytics & Charts', icon: TrendingUp, iconColor: 'text-indigo-500 dark:text-indigo-300', group: 'finance' },
    { id: 'accounting', label: 'Accounting & P&L', icon: BookOpen, iconColor: 'text-lime-600 dark:text-lime-300', group: 'finance' },
    { id: 'opening-balance', label: 'Opening Balance', icon: Scale, iconColor: 'text-orange-500 dark:text-orange-300', group: 'finance' },
    { id: 'inventory', label: 'Chemicals & Suppliers', icon: FlaskConical, iconColor: 'text-teal-500 dark:text-teal-300', group: 'finance' },
    { id: 'employees', label: 'Staff & Expenses', icon: WalletCards, iconColor: 'text-rose-500 dark:text-rose-300', group: 'finance' },
    { id: 'blackbox', label: 'Black Box', icon: ShieldCheck, iconColor: 'text-red-500 dark:text-red-300', group: 'system' },
    { id: 'settings', label: 'App Settings', icon: Settings, iconColor: 'text-slate-600 dark:text-slate-300', group: 'system' },
  ];

  // Strictly hide Black Box for ALL roles except Owner
  const navItems = allNavItems.filter(
    (item) =>
      allowedSections.includes(item.id) &&
      (item.id !== 'blackbox' || currentUser?.role === 'Owner')
  );

  const openOrRestoreQrScanner = useCallback((initialCode?: string) => {
    if (typeof initialCode === 'string') {
      setQrScannerInitialCode(initialCode);
    }
    setQrMinimized(false);
    setQrScannerOpen(true);
    setQuickOrderMinimized(true);
    setMenuSheetOpen(false);
  }, []);

  const openOrRestoreQuickOrder = useCallback(() => {
    setQuickOrderMinimized(false);
    setQuickOrderOpen(true);
    setQrMinimized(true);
    setMenuSheetOpen(false);
  }, []);

  const unreadNotifCount = state.notifications.filter((n) => !n.read).length;

  const searchResults = useMemo(() => {
    const q = quickSearchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{ label: string; sub: string; section: NavSection; recordId?: string }> = [];
    if (allowedSections.includes('orders')) {
      for (const o of state.orders) {
        if (
          o.id.toLowerCase().includes(q) ||
          (o.invoiceId || '').toLowerCase().includes(q) ||
          o.customerName.toLowerCase().includes(q)
        ) {
          results.push({
            label: `${o.id} — ${o.customerName}`,
            sub: `Order · ${o.stage}${o.invoiceId ? ` · ${o.invoiceId}` : ''}`,
            section: 'orders',
            recordId: o.id,
          });
        }
      }
    }
    if (allowedSections.includes('documents')) {
      for (const inv of state.invoices) {
        if (
          inv.id.toLowerCase().includes(q) ||
          (inv.orderId || '').toLowerCase().includes(q) ||
          inv.customerName.toLowerCase().includes(q)
        ) {
          results.push({
            label: `${inv.id} — ${inv.customerName}`,
            sub: `Invoice${inv.orderId ? ` · ${inv.orderId}` : ''}`,
            section: 'documents',
            recordId: inv.id,
          });
        }
      }
    }
    if (allowedSections.includes('customers')) {
      for (const c of state.customers) {
        if (c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q) || c.phone.includes(q)) {
          results.push({
            label: `${c.name} (${c.id})`,
            sub: `Customer · ${c.phone}`,
            section: 'customers',
            recordId: c.id,
          });
        }
      }
    }
    if (allowedSections.includes('corporate')) {
      for (const corp of state.corporateCustomers) {
        if (corp.name.toLowerCase().includes(q) || corp.id.toLowerCase().includes(q)) {
          results.push({
            label: `${corp.name} (${corp.id})`,
            sub: `Corporate · ${corp.billingBasis}`,
            section: 'corporate',
            recordId: corp.id,
          });
        }
      }
    }
    if (allowedSections.includes('tasks')) {
      for (const t of state.tasks) {
        if (t.title.toLowerCase().includes(q) || t.id.toLowerCase().includes(q)) {
          results.push({ label: t.title, sub: `Task · ${t.status}`, section: 'tasks', recordId: t.id });
        }
      }
    }
    return results.slice(0, 8);
  }, [
    quickSearchQuery,
    allowedSections,
    state.orders,
    state.invoices,
    state.customers,
    state.corporateCustomers,
    state.tasks,
  ]);

  const currentNavLabel = navItems.find((n) => n.id === activeSection)?.label || 'Dashboard';

  const handleGoogleSignIn = useCallback(async () => {
    await signInWithGoogle();
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    listenerGuardRef.current.detach();
    unsubscribeActiveRinseStateListener();
    await signOutFirebase();
    showToast('Disconnected Google Cloud Sync.');
  }, [showToast]);

  const handleForceFirestoreSync = useCallback(async () => {
    if (!firebaseUser) {
      showToast('Connect Google Cloud Sync first to upload local changes.');
      return;
    }
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }

    // Manual "Retry Sync" explicitly lifts the quota/timeout circuit breaker for one user-initiated attempt.
    // If quota is still exhausted or writes time out again, tripQuotaExhausted re-engages immediately.
    resetWriteTimeoutFailures();
    consecutiveWriteTimeoutsRef.current = 0;
    syncBackoffAttemptRef.current = 0;
    if (sessionQuotaExhaustedRef.current || isSessionQuotaExhausted()) {
      resetSessionQuotaExhausted();
      sessionQuotaExhaustedRef.current = false;
      setQuotaExhausted(false);
    }

    const activeWs = workspaceContextRef.current;
    const outboxHasItems =
      hasIndexedDbOutboxRef.current ||
      hasQueuedOutboxInMemory() ||
      (await hasPendingOutboxInIndexedDB());
    // Always run a fast one-shot server fetch (4s timeout) ONLY when genuinely clean & no outbox items exist,
    // and never overwrite local edits that arrive while the fetch is running.
    if (
      activeWs &&
      !outboxHasItems &&
      saveTimerRef.current === null &&
      !isDebouncePendingRef.current &&
      !hasLocalDirtyChangesRef.current &&
      !dirtyForFirestoreRef.current &&
      !hasLocalPendingChangesRef.current &&
      !pendingFollowupFlushRef.current &&
      !isFlushingQueueRef.current
    ) {
      setIsSyncWriting(true);
      setFirestoreStatus('connecting');
      setFirestoreStatusMessage('Refreshing latest records from Firestore...');
      try {
        const res = await fetchRinseStateFromServer({
          user: firebaseUser,
          workspace: activeWs,
          timeoutMs: 4_000,
        });
        // Re-check after await: if the user created/edited data during the fetch, keep it and flush instead of overwriting!
        if (
          hasIndexedDbOutboxRef.current ||
          hasQueuedOutboxInMemory() ||
          saveTimerRef.current !== null ||
          isDebouncePendingRef.current ||
          hasLocalDirtyChangesRef.current ||
          dirtyForFirestoreRef.current ||
          hasLocalPendingChangesRef.current ||
          pendingFollowupFlushRef.current
        ) {
          setIsSyncWriting(false);
          await flushPendingSyncQueue(latestStateRef.current, { manual: true, reason: 'manual-sync' });
          return;
        }
        if (res.status === 'data') {
          const remote = res.snapshot;
          if (remote.isComplete === false) {
            const missingList = remote.missingSections || [];
            const incompleteList = (remote.incompleteSections || []).map(
              (i) => `${i.section} (${i.loadedChunks}/${i.expectedChunks})`
            );
            const details = [
              ...(missingList.length > 0 ? [`missing: ${missingList.join(', ')}`] : []),
              ...(incompleteList.length > 0 ? [`incomplete: ${incompleteList.join(', ')}`] : []),
            ].join('; ');
            allSectionsLoadedFromServerRef.current = false;
            setAllSectionsLoadedFromServer(false);
            serverConfirmedOnceRef.current = false;
            setServerConfirmed(false);
            setFirestoreStatus('error');
            setFirestoreStatusMessage(
              `Partial cloud data received (${details || 'incomplete sections'}) — sync paused until all sections load.`
            );
            showToast('Partial cloud data received — sync stayed paused to protect your records.', 'warning');
            return;
          }
          const remoteUpdatedAtMs =
            typeof remote.remoteUpdatedAtMs === 'number' ? remote.remoteUpdatedAtMs : 0;
          const isStale =
            remote.syncRevision < syncedRevisionRef.current ||
            (lastLocalEditAtMsRef.current > 0 &&
              remoteUpdatedAtMs > 0 &&
              remoteUpdatedAtMs < lastLocalEditAtMsRef.current);
          if (isStale) {
            showToast('Ignored older server snapshot to protect your latest local records.', 'warning');
            return;
          }
          isApplyingRemoteSnapshotRef.current = true;
          try {
            lastSnapshotFromCacheRef.current = false;
            allSectionsLoadedFromServerRef.current = true;
            serverConfirmedEmptyDatabaseRef.current = false;
            setAllSectionsLoadedFromServer(true);
            lastServerSectionCountsRef.current =
              remote.sectionFieldCounts || extractSectionFieldCountsFromState(remote.state);
            firestoreDocIdsRef.current = remote.docIds;
            lastSyncedJsonRef.current = remote.businessJson;
            lastSyncedDocsRef.current = remote.sectionHashes;
            lastSyncedTotalChunksRef.current = remote.sectionTotalChunks || {};
            remoteSyncRevisionRef.current = Math.max(remoteSyncRevisionRef.current, remote.syncRevision);
            syncedRevisionRef.current = Math.max(syncedRevisionRef.current, remote.syncRevision);
            if (computeBusinessStateHash(latestStateRef.current) !== remote.businessJson) {
              isRemoteUpdateRef.current = true;
              latestStateRef.current = remote.state;
              setState(remote.state);
            }
            setLoadedFromServer(true);
            serverConfirmedOnceRef.current = true;
            setServerConfirmed(true);
            setFirestoreStatus('synced');
            setFirestoreStatusMessage('All changes confirmed in Firestore');
            setSyncErrorDismissed(false);
            showToast('Synced latest records from Firestore.');
          } finally {
            isApplyingRemoteSnapshotRef.current = false;
          }
        } else {
          lastSnapshotFromCacheRef.current = false;
          serverConfirmedEmptyDatabaseRef.current = true;
          allSectionsLoadedFromServerRef.current = false;
          setAllSectionsLoadedFromServer(false);
          lastServerSectionCountsRef.current = {};
          serverConfirmedOnceRef.current = true;
          setServerConfirmed(true);
          setFirestoreStatus('synced');
          setFirestoreStatusMessage('Connected · Ready for business records (empty shell protected)');
          setSyncErrorDismissed(false);
          showToast('Connected to Firestore (no remote records yet).');
        }
      } catch (err) {
        if (isFirestoreQuotaError(err)) {
          tripQuotaExhausted('handleForceFirestoreSync', err);
          showToast(QUOTA_EXHAUSTED_BANNER_MESSAGE, 'warning');
          return;
        }
        const code = extractFirestoreErrorCode(err);
        const cleanMsg = formatFirestoreErrorMessage(err);
        console.error('[Rinse Sync] Sync Now server fetch failed:', code, cleanMsg, err);
        setSyncDiagnostics(recordSyncError(cleanMsg, code));
        setSyncErrorDismissed(false);
        setFirestoreStatus('error');
        setFirestoreStatusMessage(
          `Sync failed${code ? ` (${code})` : ''}: ${cleanMsg}`
        );
        showToast(`Sync failed${code ? ` (${code})` : ''}: ${cleanMsg}`, 'error');
      } finally {
        setIsSyncWriting(false);
      }
      return;
    }

    await flushPendingSyncQueue(latestStateRef.current, { manual: true });
  }, [firebaseUser, flushPendingSyncQueue, showToast, tripQuotaExhausted]);

  const cloudSyncUiState = useMemo<CloudSyncUiState>(() => {
    if (firestoreStatus === 'unauthorized') return 'unauthorized';
    if (!firebaseUser) return pendingQueue.length > 0 || hasLocalPendingChanges ? 'pending' : 'offline_local';
    if (firestoreStatus === 'error') {
      return syncNextRetryAt !== null ? 'paused' : 'failed';
    }
    if (syncNextRetryAt !== null) return 'paused';
    if (isSyncWriting) return 'syncing';
    if (isDebouncingLocal) return 'saving';
    if (hasLocalPendingChanges || pendingQueue.length > 0 || hasIndexedDbOutboxRef.current) return 'pending';
    if (firestoreStatus === 'connecting') return 'pending';
    if (
      firestoreStatus === 'synced' &&
      serverConfirmed &&
      !dirtyForFirestoreRef.current &&
      !hasLocalDirtyChangesRef.current
    ) {
      return 'synced';
    }
    return 'pending';
  }, [
    firestoreStatus,
    firebaseUser,
    hasLocalPendingChanges,
    isDebouncingLocal,
    isSyncWriting,
    pendingQueue.length,
    serverConfirmed,
    syncNextRetryAt,
  ]);

  const activeTheme = state.settings.appearanceTheme || 'colorful';
  const activeSidebarMeta = useMemo(() => {
    const match = SIDEBAR_ITEMS.find((item) => {
      if (item.section !== activeSection) return false;
      if (item.section === 'inventory') {
        return inventoryTab === 'suppliers'
          ? item.inventoryTab === 'suppliers'
          : item.inventoryTab !== 'suppliers';
      }
      return true;
    });
    return {
      group: match?.group || 'WORKSPACE',
      label: match?.label || currentNavLabel,
    };
  }, [activeSection, inventoryTab, currentNavLabel]);

  const maintenanceLocked = isMaintenanceEffectivelyActive(maintenanceControl, nowTickMs);

  // 1. Global Maintenance Mode Gate (clients blocked while active; stealth Developer keeps full access)
  if (maintenanceLocked && !devSession) {
    return (
      <>
        <MaintenanceScreen
          maintenance={maintenanceControl}
          companyName={state.settings.companyName}
          onDevAuthenticated={handleDevAuthenticated}
        />
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // 2. Require staff login when no active user session exists (Stealth Developer keeps full Login + Control access)
  if (!currentUser) {
    return (
      <>
        <LoginView
          companyName={state.settings.companyName}
          companyTagline={state.settings.companyTagline}
          users={state.users}
          onLoginSuccess={handleLoginSuccess}
          onDevAuthenticated={handleDevAuthenticated}
          firebaseAuthReady={firebaseAuthReady}
          firebaseUser={firebaseUser}
          firestoreStatus={firestoreStatus}
          firestoreStatusMessage={firestoreStatusMessage}
          cloudSyncUiState={cloudSyncUiState}
          pendingSyncCount={pendingQueue.length}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleSignOut={handleGoogleSignOut}
        />
        {devSession && (
          <>
            <button
              type="button"
              onClick={() => setDevControlModalOpen(true)}
              className={`no-print fixed bottom-4 left-4 z-[65] inline-flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold shadow-lg border md:backdrop-blur-md transition-colors ${
                maintenanceLocked
                  ? 'bg-rose-600/95 text-white border-rose-400/50 hover:bg-rose-700'
                  : 'bg-slate-900/90 text-white border-white/15 hover:bg-slate-800'
              }`}
              title="Open Developer Maintenance Control (Ctrl+Shift+D)"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>{maintenanceLocked ? 'Dev · Maintenance ON' : 'Dev Controls'}</span>
            </button>
            <DeveloperMaintenanceModal
              open={devControlModalOpen}
              session={devSession}
              maintenance={maintenanceControl}
              onClose={() => setDevControlModalOpen(false)}
              onEndSession={handleLogoutDeveloper}
              onMaintenanceSaved={(next) => setMaintenanceControl(next)}
            />
          </>
        )}
        <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const canCreateOrders =
    allowedSections.includes('orders') &&
    (currentUser.role === 'Owner' || activePerms.actions.canCreateOrders);
  const canCollectPayments =
    currentUser.role === 'Owner' || activePerms.actions.canCollectPayments;
  const canManageTasks =
    currentUser.role === 'Owner' || activePerms.actions.canManageTasks;

  const activeDockKey: DockTabKey =
    quickOrderOpen && !quickOrderMinimized
      ? 'quick-order'
      : qrScannerOpen && !qrMinimized
        ? 'qr-scan'
        : menuSheetOpen
          ? 'menu'
          : activeSection === 'orders'
            ? 'orders'
            : activeSection === 'corporate'
              ? 'corporate'
              : 'menu';

  return (
    <div
      data-theme={activeTheme}
      className="min-h-screen flex bg-transparent text-slate-900 dark:text-slate-100 max-w-[100vw] overflow-x-clip relative"
    >
      {/* Collapsible Desktop Sidebar + Tablet/Mobile Drawer */}
      <AppSidebar
        companyName={state.settings.companyName || 'Rinse'}
        logoSrc={rinseLogo}
        activeSection={activeSection}
        activeInventoryTab={inventoryTab}
        allowedSections={allowedSections}
        isOwner={currentUser.role === 'Owner'}
        collapsed={sidebarCollapsed}
        mobileDrawerOpen={mobileSidebarOpen}
        currentUser={currentUser}
        onToggleCollapse={handleToggleSidebarCollapsed}
        onCloseMobileDrawer={() => setMobileSidebarOpen(false)}
        onSelectSection={(sec, opts) => {
          if (opts?.inventoryTab) {
            setInventoryTab(opts.inventoryTab);
          } else if (sec === 'inventory') {
            setInventoryTab('stock');
          }
          if (sec === 'accounting') {
            setAccountingInitialTab('statements');
          }
          setActiveSection(sec);
          setMenuSheetOpen(false);
        }}
        onLogout={handleLogout}
        onSecretLogoTrigger={handleSecretDevTrigger}
      />

      {/* Main Workspace Column */}
      <div className="flex-1 min-w-0 flex flex-col overflow-x-clip">
        {/* Global Top Bar — Pure Optical Glass with Mobile Scroll-Collapse */}
        <header
          className={`no-print sticky top-0 z-30 h-14 w-full max-w-full min-w-0 liquid-glass-elevated border-x-0 border-t-0 px-2.5 sm:px-6 flex items-center justify-between gap-1.5 sm:gap-3 lg:gap-4 transition-[transform,opacity,box-shadow] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isScrolled ? 'shadow-md border-b border-white/40 dark:border-white/20' : ''
          } ${
            mobileNavCollapsed && !mobileQuickSheetOpen
              ? 'max-md:-translate-y-full max-md:opacity-0 max-md:pointer-events-none'
              : 'translate-y-0 opacity-100'
          }`}
        >
          {/* Left: Mobile Drawer Trigger + Workspace Breadcrumb */}
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-xl liquid-glass-subtle text-slate-800 dark:text-slate-100 hover:border-[#1677E8]/60 shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 min-w-0 text-xs">
              <button
                type="button"
                onClick={() => {
                  if (allowedSections.includes('dashboard')) {
                    setActiveSection('dashboard');
                  }
                }}
                className="font-semibold text-slate-900 dark:text-slate-100 hover:text-[#1677E8] dark:hover:text-sky-300 transition-colors truncate max-w-[68px] min-[400px]:max-w-[92px] sm:max-w-[140px] lg:max-w-[120px] xl:max-w-[180px]"
              >
                {state.settings.companyName || 'Rinse'}
              </button>
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 hidden xl:inline" />
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 uppercase tracking-wide shrink-0 hidden xl:inline">
                {activeSidebarMeta.group}
              </span>
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 hidden sm:inline" />
              <span className="font-medium text-[#1677E8] dark:text-sky-300 truncate hidden sm:inline max-w-[110px] lg:max-w-[100px] xl:max-w-[180px]">
                {activeSidebarMeta.label}
              </span>
            </nav>
          </div>

          {/* Mobile (< 768px) 3D Crystal Capsule Search Pill with Scroll-Merge */}
          <button
            type="button"
            onClick={() => setQuickSearchOpen(true)}
            className={`md:hidden crystal-capsule flex-1 min-w-[36px] max-w-[164px] flex items-center justify-center min-[400px]:justify-start gap-1.5 px-2 min-[400px]:px-3 h-9 rounded-full liquid-glass-subtle text-xs text-slate-800 dark:text-slate-100 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              mobileNavCollapsed && !mobileQuickSheetOpen
                ? '-translate-x-8 translate-y-10 scale-x-[0.65] scale-y-[0.85] opacity-0 pointer-events-none'
                : 'translate-x-0 translate-y-0 scale-100 opacity-100'
            }`}
            aria-label="Search orders, clients, tasks"
          >
            <Search className="w-3.5 h-3.5 text-[#0A84FF] dark:text-sky-300 shrink-0" />
            <span className="hidden min-[400px]:inline truncate font-medium">Search...</span>
          </button>

          {/* Center: Global Search (Tablet & Desktop >= 768px) */}
          <button
            type="button"
            onClick={() => setQuickSearchOpen(true)}
            className="hidden md:flex flex-1 min-w-[120px] max-w-[288px] items-center justify-between gap-2 px-3 h-9 rounded-xl liquid-glass-subtle text-xs text-slate-600 dark:text-slate-300 hover:border-[#1677E8]/60 transition-colors"
          >
            <span className="inline-flex items-center gap-2 min-w-0 truncate">
              <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
              <span className="truncate">Search orders, clients, tasks...</span>
            </span>
            <kbd className="hidden lg:inline font-mono text-[10px] px-1.5 py-0.5 rounded-md liquid-glass-subtle text-slate-600 dark:text-slate-300 shrink-0">
              Ctrl K
            </kbd>
          </button>

          {/* Right: Quick Actions + Sync + Alerts + Theme + Switch Account */}
          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {/* Compact Desktop & Tablet Quick Actions (visible on lg+ where mobile dock is hidden) */}
            <div className="hidden lg:flex items-center gap-1.5 pr-1.5 mr-0.5 border-r border-white/25 dark:border-white/12">
              {canCreateOrders && (
                <button
                  type="button"
                  onClick={openOrRestoreQuickOrder}
                  className="inline-flex items-center gap-1 h-8 px-2.5 rounded-xl btn-primary text-xs font-medium whitespace-nowrap shrink-0"
                  title="New Order"
                  aria-label="New Order"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Order</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => openOrRestoreQrScanner()}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-xl liquid-glass-subtle text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-[#1677E8]/60 transition-colors whitespace-nowrap shrink-0"
                title="Scan Order QR"
                aria-label="Scan Order QR"
              >
                <QrCode className="w-3.5 h-3.5 text-[#1677E8] dark:text-sky-400" />
                <span className="hidden xl:inline">QR</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!requireAction(canCollectPayments, 'collect payments')) return;
                  setQuickPaymentOpen(true);
                }}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-xl liquid-glass-subtle text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-[#0D9B72]/60 transition-colors whitespace-nowrap shrink-0"
                title="Quick Payment Collection"
                aria-label="Quick Payment Collection"
              >
                <Wallet className="w-3.5 h-3.5 text-[#0D9B72] dark:text-emerald-400" />
                <span className="hidden xl:inline">Pay</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!requireAction(canManageTasks, 'schedule tasks')) return;
                  setQuickTaskOpen(true);
                }}
                className="inline-flex items-center gap-1 h-8 px-2.5 rounded-xl liquid-glass-subtle text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-[#E99A28]/60 transition-colors whitespace-nowrap shrink-0"
                title="Schedule New Task"
                aria-label="Schedule New Task"
              >
                <CalendarClock className="w-3.5 h-3.5 text-[#E99A28] dark:text-amber-400" />
                <span className="hidden xl:inline">Task</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                if (!firebaseUser) {
                  void handleGoogleSignIn().catch((err) => {
                    showToast(err instanceof Error ? err.message : 'Google sign-in canceled');
                  });
                } else if (allowedSections.includes('settings')) {
                  setActiveSection('settings');
                }
              }}
              title={
                firebaseUser
                  ? firestoreStatusMessage || `Cloud Sync (${cloudSyncUiState})`
                  : pendingQueue.length > 0
                    ? `${pendingQueue.length} change(s) saved locally in browser`
                    : 'Connect Google Cloud Sync'
              }
              className={`inline-flex items-center justify-center gap-1.5 h-9 px-2 sm:px-2.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                cloudSyncUiState === 'synced'
                  ? 'bg-emerald-500/12 border-emerald-400/35 text-emerald-700 dark:text-emerald-300'
                  : cloudSyncUiState === 'saving'
                    ? 'bg-amber-500/15 border-amber-400/40 text-amber-800 dark:text-amber-300'
                    : cloudSyncUiState === 'syncing' || cloudSyncUiState === 'pending'
                      ? 'bg-sky-500/12 border-sky-400/35 text-[#1677E8] dark:text-sky-300'
                      : cloudSyncUiState === 'failed'
                        ? 'bg-rose-500/15 border-rose-400/45 text-rose-700 dark:text-rose-300'
                        : cloudSyncUiState === 'paused' || cloudSyncUiState === 'unauthorized'
                          ? 'bg-amber-500/12 border-amber-400/35 text-amber-800 dark:text-amber-300'
                          : 'liquid-glass-subtle text-slate-600 dark:text-slate-300'
              }`}
            >
              {cloudSyncUiState === 'synced' ? (
                <Cloud className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : cloudSyncUiState === 'saving' ? (
                <RefreshCw className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 animate-spin" />
              ) : cloudSyncUiState === 'syncing' || cloudSyncUiState === 'pending' ? (
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#1677E8] dark:text-sky-400 ${
                    cloudSyncUiState === 'syncing' ? 'animate-spin' : ''
                  }`}
                />
              ) : cloudSyncUiState === 'failed' ? (
                <CloudOff className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
              ) : (
                <CloudOff className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
              )}
              <span className="hidden xl:inline">
                {cloudSyncUiState === 'synced'
                  ? 'Synced'
                  : cloudSyncUiState === 'saving'
                    ? 'Saving locally...'
                    : cloudSyncUiState === 'syncing'
                      ? 'Syncing...'
                      : cloudSyncUiState === 'pending'
                        ? pendingQueue.length > 0
                          ? `Pending sync (${pendingQueue.length})`
                          : 'Pending sync...'
                        : cloudSyncUiState === 'failed'
                          ? 'Sync Failed'
                          : cloudSyncUiState === 'paused'
                            ? pendingQueue.length > 0
                              ? `Paused (${pendingQueue.length})`
                              : 'Retry Soon'
                            : cloudSyncUiState === 'unauthorized'
                              ? 'Needs Invite'
                              : 'Cloud Off'}
              </span>
            </button>

            {firebaseUser &&
              cloudSyncUiState !== 'unauthorized' &&
              (pendingQueue.length > 0 ||
                cloudSyncUiState === 'pending' ||
                cloudSyncUiState === 'paused' ||
                cloudSyncUiState === 'failed') && (
                <button
                  type="button"
                  disabled={isSyncWriting}
                  onClick={() => void handleForceFirestoreSync()}
                  className="inline-flex items-center gap-1 h-9 px-2 sm:px-2.5 rounded-xl btn-primary text-xs font-semibold whitespace-nowrap shrink-0 disabled:opacity-60"
                  title="Sync pending local changes with Firestore now"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncWriting ? 'animate-spin' : ''}`} />
                  <span className="hidden md:inline">
                    {cloudSyncUiState === 'failed' ? 'Retry' : 'Sync Now'}
                  </span>
                </button>
              )}

            <button
              type="button"
              onClick={() => setNotificationsOpen(true)}
              aria-label="Notifications and Alerts"
              title="Notifications and Alerts"
              className="relative inline-flex items-center justify-center gap-1.5 h-9 min-w-[36px] px-2 sm:px-2.5 rounded-xl liquid-glass-subtle text-xs font-medium text-slate-800 dark:text-slate-200 hover:border-[#1677E8]/60 transition-colors whitespace-nowrap shrink-0"
            >
              <Bell className="w-4 h-4 text-[#1677E8] dark:text-sky-400" />
              <span className="hidden 2xl:inline">Alerts</span>
              {unreadNotifCount > 0 && (
                <span className="font-mono text-[10.5px] font-bold px-1.5 py-0.5 rounded-md bg-[#1677E8] text-white tabular-nums leading-none">
                  {unreadNotifCount}
                </span>
              )}
            </button>

            <ThemeToggleSwitch scheme={colorScheme} onToggle={toggleColorScheme} />

            <button
              type="button"
              onClick={handleLogout}
              className="hidden sm:inline-flex items-center gap-1.5 h-9 px-2.5 rounded-xl liquid-glass-subtle text-xs font-medium text-slate-800 dark:text-slate-200 hover:text-[#E5484D] dark:hover:text-rose-400 hover:border-rose-400/40 transition-colors whitespace-nowrap shrink-0"
              title="Switch Account / Sign Out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden 2xl:inline">Switch Account</span>
            </button>
          </div>
        </header>

        {/* Cloud Sync / Daily Quota Exhausted Banner (keeps cached data accessible offline) */}
        {(quotaExhausted ||
          (firebaseUser && (cloudSyncUiState === 'failed' || cloudSyncUiState === 'paused'))) &&
          !syncErrorDismissed && (
            <div className="no-print px-3 sm:px-6 pt-3 max-w-[1440px] w-full mx-auto">
              <div
                role="alert"
                className={`p-3 rounded-xl border text-xs font-medium flex flex-wrap items-center justify-between gap-3 ${
                  quotaExhausted
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/40 text-amber-950 dark:text-amber-200'
                    : cloudSyncUiState === 'failed'
                      ? 'bg-rose-50 dark:bg-rose-500/12 border-rose-200 dark:border-rose-500/35 text-rose-900 dark:text-rose-200'
                      : 'bg-amber-50 dark:bg-amber-500/12 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
                }`}
              >
                <span className="inline-flex items-start gap-2 min-w-0 flex-1">
                  <CloudOff className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="min-w-0 break-words">
                    {quotaExhausted ? (
                      <>
                        <strong className="font-semibold">
                          {QUOTA_EXHAUSTED_BANNER_MESSAGE}
                        </strong>
                        {pendingQueue.length > 0 && ` (${pendingQueue.length} queued change(s) safe in browser)`}
                      </>
                    ) : (
                      <>
                        <strong className="font-semibold">
                          {cloudSyncUiState === 'failed' ? 'Sync Failed:' : 'Sync Paused:'}
                        </strong>{' '}
                        {firestoreStatusMessage ||
                          syncDiagnostics.lastErrorMessage ||
                          'Changes could not be confirmed in Firestore.'}
                        {pendingQueue.length > 0 && ` (${pendingQueue.length} unsynced item(s) saved locally)`}
                      </>
                    )}
                  </span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isSyncWriting}
                    onClick={() => void handleForceFirestoreSync()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white dark:bg-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncWriting ? 'animate-spin' : ''}`} />
                    Retry Sync
                  </button>
                  <button
                    type="button"
                    onClick={() => setSyncErrorDismissed(true)}
                    className="opacity-70 hover:opacity-100"
                    aria-label="Dismiss sync banner"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          )}

        {/* Permission Restriction Banner */}
        {permissionError && (
          <div className="no-print px-3 sm:px-6 pt-3 max-w-[1440px] w-full mx-auto">
            <div
              role="alert"
              className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/12 border border-amber-200 dark:border-amber-500/30 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center justify-between gap-3"
            >
              <span className="inline-flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                {permissionError}
              </span>
              <button
                onClick={() => setPermissionError('')}
                className="text-amber-700 dark:text-amber-300 hover:opacity-80"
                aria-label="Dismiss alert"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Main Content Viewport */}
        <main className="relative z-[1] flex-1 px-3 sm:px-6 pt-4 sm:pt-5 pb-24 lg:pb-8 max-w-[1440px] w-full mx-auto min-w-0">
          <ScreenErrorBoundary
            resetKey={activeSection}
            screenLabel={activeSidebarMeta.label}
            onRetry={() => handleRetryScreen(activeSection as PreloadableScreenKey)}
          >
          <Suspense
            fallback={
              <div className="py-16 flex items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                Loading screen...
              </div>
            }
          >
          {activeSection === 'dashboard' && allowedSections.includes('dashboard') && (
            <DashboardView
              state={state}
              onNavigate={(sec) => {
                if (allowedSections.includes(sec as NavSection)) {
                  setActiveSection(sec as NavSection);
                } else {
                  requireAction(false, `view ${sec}`);
                }
              }}
              onOpenOrder={(orderId) => {
                if (!allowedSections.includes('orders')) {
                  requireAction(false, 'view retail orders');
                  return;
                }
                setSelectedOrderTargetId(orderId);
                setActiveSection('orders');
              }}
              onOpenCorporate={(corpId) => {
                if (!allowedSections.includes('corporate')) {
                  requireAction(false, 'view corporate accounts');
                  return;
                }
                setSelectedCorpTargetId(corpId);
                setActiveSection('corporate');
              }}
              onNewOrder={() => {
                if (!requireAction(canCreateOrders, 'create retail orders')) return;
                openOrRestoreQuickOrder();
              }}
              onOpenQrScan={() => openOrRestoreQrScanner()}
              onOpenQuickPayment={() => {
                if (!requireAction(canCollectPayments, 'collect payments')) return;
                setQuickPaymentOpen(true);
              }}
              onOpenNewTask={() => {
                if (!requireAction(canManageTasks, 'schedule tasks')) return;
                setQuickTaskOpen(true);
              }}
              onCompleteTask={handleToggleTaskStatus}
            />
          )}

        {activeSection === 'analytics' && allowedSections.includes('analytics') && (
          <AnalyticsView
            state={state}
            isDarkMode={colorScheme === 'dark'}
            canExportReports={
              currentUser.role === 'Owner' || activePerms.actions.canExportReports
            }
            onNavigate={(sec, opts) => {
              if (!allowedSections.includes(sec)) {
                requireAction(false, `open ${sec}`);
                return;
              }
              if (sec === 'accounting' && opts?.accountingTab) {
                setAccountingInitialTab(opts.accountingTab);
              }
              setActiveSection(sec);
            }}
          />
        )}

          {activeSection === 'tasks' && allowedSections.includes('tasks') && (
            <TasksCalendarView
              state={state}
              onAddTask={handleAddTask}
              onToggleTaskStatus={handleToggleTaskStatus}
              onDeleteTask={handleDeleteTask}
              onBulkDeleteTasks={handleBulkDeleteTasks}
              onRequestDelete={setDeleteRequest}
              onToggleRule={(ruleId) => {
                if (!requireAction(activePerms.actions.canManageTasks, 'change notification rules')) {
                  return;
                }
                commitState((prev) => ({
                  ...prev,
                  notificationRules: prev.notificationRules.map((r) =>
                    r.id === ruleId ? { ...r, enabled: !r.enabled } : r
                  ),
                }));
              }}
              onRunAutomatedScan={runAutomatedRuleScan}
              browserPermission={browserPermission}
              onRequestBrowserPermission={requestBrowserPermission}
            />
          )}

          {activeSection === 'orders' && allowedSections.includes('orders') && (
            <OrdersView
              state={state}
              isOwner={currentUser.role === 'Owner'}
              initialOpenCreate={openOrderIntakeFlag && canCreateOrders}
              initialSelectedOrderId={selectedOrderTargetId}
              onClearInitialSelectedOrder={() => setSelectedOrderTargetId(undefined)}
              canEditIssuedIds={
                currentUser.role === 'Owner' || activePerms.actions.canPostAccounting
              }
              onCreateOrder={(params) => {
                setOpenOrderIntakeFlag(false);
                handleCreateOrder(params);
              }}
              onRenameOrderId={(oldId, newId) => handleRenameIssuedId('order', oldId, newId)}
              onDeleteOrder={handleDeleteOrder}
              onCancelOrder={handleCancelOrder}
              onOwnerCustomizeOrder={handleOwnerCustomizeOrder}
              onGoToAccounting={() => {
                setAccountingInitialTab('statements');
                setActiveSection('accounting');
              }}
              onRequestDelete={setDeleteRequest}
              onAdvanceStage={handleAdvanceOrderStage}
              onPartialDeliver={handlePartialDeliver}
              onAddException={handleAddOrderException}
              onResolveException={handleResolveOrderException}
              onCollectOrderPayment={handleCollectOrderPayment}
              onUpdateQuantityDiscountRules={handleUpdateQuantityDiscountRules}
              onAddMoneyAccount={handleQuickAddMoneyAccount}
              onOpenQrScanner={() => openOrRestoreQrScanner('')}
              onOpenDocument={(mode, id) => {
                if (!allowedSections.includes('documents')) {
                  requireAction(false, 'view documents');
                  return;
                }
                setDocViewTarget({ mode, id });
                setActiveSection('documents');
              }}
            />
          )}

          {activeSection === 'customers' && allowedSections.includes('customers') && (
            <CustomersView
              state={state}
              isOwner={currentUser.role === 'Owner'}
              canEditIssuedIds={
                currentUser.role === 'Owner' || activePerms.actions.canPostAccounting
              }
              onAddCustomer={handleAddCustomer}
              onOwnerUpdateCustomer={handleOwnerUpdateCustomer}
              onRenameCustomerId={(oldId, newId) => handleRenameIssuedId('customer', oldId, newId)}
              onDeleteCustomer={handleDeleteCustomer}
              onDeactivateCustomer={handleDeactivateCustomer}
              onAddCategory={handleAddCategory}
              onDeleteCategory={handleDeleteCategory}
              onUpsertCustomPrice={handleUpsertCustomerCustomPrice}
              onDeleteCustomerCustomPrice={handleDeleteCustomerCustomPrice}
              onCollectDueOrAdvance={handleCollectDueOrAdvance}
              onAddMoneyAccount={handleQuickAddMoneyAccount}
              onRequestDelete={setDeleteRequest}
            />
          )}

          {activeSection === 'corporate' && allowedSections.includes('corporate') && (
            <CorporateView
              state={state}
              isOwner={currentUser.role === 'Owner'}
              initialSelectedCorpId={selectedCorpTargetId}
              onClearInitialSelectedCorp={() => setSelectedCorpTargetId(undefined)}
              onCreateCorporate={handleCreateCorporate}
              onUpdateCorporateBillingBasis={handleUpdateCorporateBillingBasis}
              onOwnerUpdateCorporateProfile={handleOwnerUpdateCorporateProfile}
              onAddCorporateProduct={handleAddCorporateProduct}
              onAddCorporateService={handleAddCorporateService}
              onUpsertCorporatePrice={handleUpsertCorporatePrice}
              onLogCorporateMovement={handleLogCorporateMovement}
              onOwnerCustomizeCorporateMovement={handleOwnerCustomizeCorporateMovement}
              onOwnerDeleteCorporateMovement={handleOwnerDeleteCorporateMovement}
              onGenerateCorporateInvoice={handleGenerateCorporateInvoice}
              onOwnerCustomizeInvoice={handleOwnerCustomizeInvoice}
              onOwnerDeleteInvoice={handleOwnerDeleteInvoice}
              onCollectCorporatePayment={handleCollectCorporatePayment}
              onAddCorporateRewash={handleAddCorporateRewash}
              onUpdateCorporateRewash={handleUpdateCorporateRewash}
              onDeleteCorporateRewash={handleDeleteCorporateRewash}
              onOpenInvoice={(invId) => {
                if (!allowedSections.includes('documents')) {
                  requireAction(false, 'view documents');
                  return;
                }
                setDocViewTarget({ mode: 'invoice', id: invId });
                setActiveSection('documents');
              }}
              onDeleteCorporate={handleDeleteCorporate}
              onDeactivateCorporate={handleDeactivateCorporate}
              onDeleteCorporateProduct={handleDeleteCorporateProduct}
              onDeleteCorporateService={handleDeleteCorporateService}
              onDeleteCorporatePrice={handleDeleteCorporatePrice}
              onGoToAccounting={() => {
                setAccountingInitialTab('statements');
                setActiveSection('accounting');
              }}
              onAddMoneyAccount={handleQuickAddMoneyAccount}
              onRequestDelete={setDeleteRequest}
            />
          )}

          {activeSection === 'catalogue' && allowedSections.includes('catalogue') && (
            <CatalogueView
              state={state}
              onAddProduct={handleAddProduct}
              onUpdateProduct={handleUpdateProduct}
              onDeleteProduct={handleDeleteProduct}
              onAddService={handleAddService}
              onUpdateService={handleUpdateService}
              onDeleteService={handleDeleteService}
              onUpsertPrice={handleUpsertPrice}
              onDeletePrice={handleDeletePrice}
              onRequestDelete={setDeleteRequest}
            />
          )}

          {activeSection === 'inventory' && allowedSections.includes('inventory') && (
            <InventoryView
              state={state}
              initialSubTab={inventoryTab}
              onSubTabChange={setInventoryTab}
              onAddChemical={handleAddChemical}
              onDeleteChemical={handleDeleteChemical}
              onDeactivateChemical={handleDeactivateChemical}
              onRecordStockMovement={handleRecordStockMovement}
              onAddSupplier={handleAddSupplier}
              onDeleteSupplier={handleDeleteSupplier}
              onDeactivateSupplier={handleDeactivateSupplier}
              onPaySupplier={handlePaySupplier}
              onGoToAccounting={() => {
                setAccountingInitialTab('statements');
                setActiveSection('accounting');
              }}
              onRequestDelete={setDeleteRequest}
            />
          )}

          {activeSection === 'accounting' && allowedSections.includes('accounting') && (
            <AccountingView
              state={state}
              isOwner={currentUser.role === 'Owner'}
              initialSubTab={accountingInitialTab}
              onPostOwnerDraw={handlePostOwnerDraw}
              onPostCashIn={handlePostCashIn}
              onPostTransfer={handlePostTransfer}
              onPostManualJournal={handlePostManualJournal}
              onPostSuddenAdjustment={handlePostSuddenMoneyAdjustment}
              onOwnerCustomizeJournal={handleOwnerCustomizeJournal}
              onOwnerDeleteJournal={handleOwnerDeleteJournal}
              onOwnerAdjustAccountBalance={handleOwnerAdjustAccountBalance}
              onOwnerUpdateAccount={handleOwnerUpdateAccount}
              onReverseJournal={handleReverseJournal}
              onAddAccount={handleAddAccount}
              onDeleteAccount={handleDeleteAccount}
              onDeactivateAccount={handleDeactivateAccount}
              onRequestDelete={setDeleteRequest}
            />
          )}

          {activeSection === 'opening-balance' && allowedSections.includes('opening-balance') && (
            <OpeningBalanceView
              state={state}
              isOwner={currentUser.role === 'Owner'}
              canPostAccounting={
                currentUser.role === 'Owner' || activePerms.actions.canPostAccounting
              }
              onSaveDraft={handleSaveOpeningDraft}
              onFinalize={handleFinalizeOpeningBalance}
              onOwnerAdjustFinalized={handleOwnerAdjustOpeningBalance}
              onPostAdjustment={handlePostOpeningAdjustment}
              onOwnerCustomizeJournal={handleOwnerCustomizeJournal}
              onOwnerDeleteJournal={handleOwnerDeleteJournal}
              onInlineAddCustomer={(data) => {
                const next = generateNextSmartId(state, 'customer');
                handleAddCustomer(
                  {
                    name: data.name,
                    phone: data.phone,
                    address: '',
                    categoryId: data.categoryId,
                    notes: 'Added via Opening Balance',
                  },
                  { customId: next.id }
                );
                return {
                  id: next.id,
                  name: data.name,
                  phone: data.phone,
                  address: '',
                  categoryId: data.categoryId,
                  registeredAt: new Date().toISOString(),
                  notes: '',
                  outstandingBalance: 0,
                  advanceBalance: 0,
                };
              }}
              onInlineAddCorporate={(data) => {
                handleCreateCorporate({
                  name: data.name,
                  contactPerson: data.contactPerson,
                  phone: data.phone,
                  address: '',
                  billingBasis: data.billingBasis,
                  billingCycle: data.billingCycle,
                  cutoffDayOrTime: 'Sunday 18:00',
                  copyRetailCatalogueOnce: true,
                });
              }}
              onInlineAddSupplier={(data) => {
                handleAddSupplier({
                  name: data.name,
                  phone: data.phone,
                  address: '',
                  suppliedProducts: data.suppliedProducts,
                });
              }}
              onRequestDelete={setDeleteRequest}
            />
          )}

          {activeSection === 'employees' && allowedSections.includes('employees') && (
            <EmployeesExpensesView
              state={state}
              isOwner={currentUser.role === 'Owner'}
              onAddEmployee={handleAddEmployee}
              onUpdateEmployee={handleUpdateEmployee}
              onDeleteEmployee={handleDeleteEmployee}
              onDeactivateEmployee={handleDeactivateEmployee}
              onAddStaffRole={handleAddStaffRole}
              onRenameStaffRole={handleRenameStaffRole}
              onDeleteStaffRole={handleDeleteStaffRole}
              onApplyStaffFine={handleApplyStaffFine}
              onToggleStaffFineStatus={handleToggleStaffFineStatus}
              onDeleteStaffFine={handleDeleteStaffFine}
              onPostPayroll={handlePostPayroll}
              onOwnerCustomizePayroll={handleOwnerCustomizePayroll}
              onOwnerDeletePayroll={handleOwnerDeletePayroll}
              onPostExpense={handlePostExpense}
              onOwnerCustomizeExpense={handleOwnerCustomizeExpense}
              onOwnerDeleteExpense={handleOwnerDeleteExpense}
              onAddExpenseCategory={(cat) => {
                if (
                  !requireAction(
                    activePerms.actions.canManagePayrollExpenses,
                    'add expense categories'
                  )
                ) {
                  return;
                }
                commitState((prev) => ({
                  ...prev,
                  settings: {
                    ...prev.settings,
                    expenseCategories: Array.from(new Set([...prev.settings.expenseCategories, cat])),
                  },
                }));
              }}
              onRenameExpenseCategory={handleRenameExpenseCategory}
              onDeleteExpenseCategory={handleDeleteExpenseCategory}
              onGoToAccounting={() => {
                setAccountingInitialTab('statements');
                setActiveSection('accounting');
              }}
              onRequestDelete={setDeleteRequest}
            />
          )}

          {activeSection === 'documents' && allowedSections.includes('documents') && (
            <DocumentsPrintView
              state={state}
              isOwner={currentUser.role === 'Owner'}
              initialMode={docViewTarget.mode}
              initialId={docViewTarget.id}
              canEditIssuedIds={
                currentUser.role === 'Owner' || activePerms.actions.canPostAccounting
              }
              onRecordPrint={handleRecordPrint}
              onOpenQrScanner={() => openOrRestoreQrScanner('')}
              onRenameInvoiceId={(oldId, newId) => handleRenameIssuedId('invoice', oldId, newId)}
              onOwnerCreateCustomInvoice={handleOwnerCreateCustomInvoice}
              onOwnerCustomizeInvoice={handleOwnerCustomizeInvoice}
              onOwnerDeleteInvoice={handleOwnerDeleteInvoice}
              onRequestDelete={setDeleteRequest}
              onGoToAccounting={() => {
                setAccountingInitialTab('statements');
                setActiveSection('accounting');
              }}
            />
          )}

          {activeSection === 'reports' && allowedSections.includes('reports') && (
            <ReportsView
              state={state}
              isOwner={currentUser.role === 'Owner'}
              canAccessBlackBox={currentUser.role === 'Owner'}
              canExportReports={
                currentUser.role === 'Owner' || activePerms.actions.canExportReports
              }
              onNavigate={(sec, opts) => {
                if (!allowedSections.includes(sec)) {
                  requireAction(false, `open ${sec}`);
                  return;
                }
                if (sec === 'accounting') {
                  setAccountingInitialTab(opts?.accountingTab || 'statements');
                }
                setActiveSection(sec);
              }}
              onShowToast={showToast}
            />
          )}

          {/* Strictly Owner-Only Black Box Render Enforcement */}
          {activeSection === 'blackbox' && currentUser.role === 'Owner' && (
            <BlackBoxView
              state={state}
              firebaseUser={firebaseUser}
              workspaceContext={workspaceContext}
              pendingAuditEvents={pendingAuditEvents}
            />
          )}

          {activeSection === 'settings' && allowedSections.includes('settings') && (
            <SettingsView
              state={state}
              currentUserRole={currentUserRole}
              onUpdateSettings={(patch: Partial<AppSettings>) =>
                commitState((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }))
              }
              onRemoveLogo={handleRemoveCompanyLogo}
              onUpdateIdFormat={handleUpdateIdFormat}
              onUpdateDeliveryOption={(id: string, patch: Partial<DeliveryOption>) =>
                commitState((prev) => ({
                  ...prev,
                  deliveryOptions: prev.deliveryOptions.map((d) =>
                    d.id === id ? { ...d, ...patch } : d
                  ),
                }))
              }
              onTriggerBackup={async () => {
                if (!requireAction(activePerms.actions.canManageBackups, 'trigger system backups')) {
                  return;
                }
                await createDailyBackupNow({
                  state: latestStateRef.current,
                  source: 'manual',
                });
                const updatedList = await listDailyBackups();
                setDailyBackups(updatedList);
                const nowIso = new Date().toISOString();
                commitState((prev) => ({
                  ...prev,
                  settings: { ...prev.settings, lastBackupAt: nowIso },
                }));
              }}
              dailyBackups={dailyBackups}
              onLoadDailyBackup={async (dateKey: string) => {
                const entry = await getDailyBackupByDate(dateKey);
                return entry ? entry.state : null;
              }}
              onExportFullBackup={async () => {
                if (!requireAction(activePerms.actions.canManageBackups, 'export system backups')) {
                  return latestStateRef.current;
                }
                // Read-only: gathers all rinse_audit + legacy rinse_state/blackbox* + local events without rewriting old audit docs
                const allAuditHistory = await fetchAllAuditHistoryForBackup({
                  user: firebaseUserRef.current,
                  workspace: workspaceContextRef.current,
                  localEvents: dedupePendingAuditEvents(
                    pendingAuditEventsRef.current,
                    latestStateRef.current.blackBox
                  ),
                });
                return {
                  ...latestStateRef.current,
                  blackBox: allAuditHistory,
                };
              }}
              onRestoreState={async (restored: ErpState) => {
                if (!requireAction(activePerms.actions.canManageBackups, 'restore system backups')) {
                  return;
                }
                const migrated = migrateErpState(restored);
                const prevSnap = latestStateRef.current;
                // Keep historical audit docs untouched — never rewrite old blackbox* docs or re-upload backup history as new audit entries
                const restoredBusinessState: ErpState = {
                  ...migrated,
                  blackBox: prevSnap.blackBox,
                };
                latestStateRef.current = restoredBusinessState;
                lastWriteReasonRef.current = 'user-backup-restore';
                restoreForceAllRef.current = true;
                hasLocalDirtyChangesRef.current = true;
                dirtyForFirestoreRef.current = true;
                setLocalPending(true);
                setState(restoredBusinessState);
                const { queue } = saveLocalAndQueueSync({
                  prevState: prevSnap,
                  nextState: restoredBusinessState,
                  baselineRevision: syncedRevisionRef.current,
                  baselineBusinessJson: lastSyncedJsonRef.current,
                  baselineSectionHashes: lastSyncedDocsRef.current,
                });
                setPendingQueue(queue);
                tryFlushQueuedStateSync({
                  state: restoredBusinessState,
                  savedAt: new Date().toISOString(),
                  savedAtMs: Date.now(),
                  generation: nextOutboxGeneration(),
                  baselineRevision: syncedRevisionRef.current,
                  baselineBusinessJson: lastSyncedJsonRef.current,
                  baselineSectionHashes: lastSyncedDocsRef.current,
                  pendingOps: queue,
                  pendingAuditEvents: pendingAuditEventsRef.current,
                });
                if (firebaseUserRef.current) {
                  setFirestoreStatus('connecting');
                  setFirestoreStatusMessage('Restored backup locally · Syncing to Firestore...');
                }
                scheduleExplicitPersist(restoredBusinessState, 0);
              }}
              onCreateUser={handleCreateUser}
              onUpdateUser={handleUpdateUser}
              onToggleRoleSection={handleToggleRoleSection}
              onToggleRoleAction={handleToggleRoleAction}
              onRequestDelete={setDeleteRequest}
              firebaseUser={firebaseUser}
              workspaceContext={workspaceContext}
              firestoreStatus={firestoreStatus}
              firestoreStatusMessage={firestoreStatusMessage}
              cloudSyncUiState={cloudSyncUiState}
              pendingSyncQueue={pendingQueue}
              syncNextRetryAt={syncNextRetryAt}
              syncDiagnostics={syncDiagnostics}
              isSyncWriting={isSyncWriting}
              onGoogleSignIn={handleGoogleSignIn}
              onGoogleSignOut={handleGoogleSignOut}
              onForceFirestoreSync={handleForceFirestoreSync}
            />
          )}
          </Suspense>
          </ScreenErrorBoundary>
      </main>

      {/* Notification Center Slide-Over */}
      <NotificationCenter
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        notifications={state.notifications}
        rules={state.notificationRules}
        onMarkRead={(id) =>
          setState((prev) => ({
            ...prev,
            notifications: prev.notifications.map((n) => (n.id === id ? { ...n, read: true } : n)),
          }))
        }
        onMarkAllRead={() =>
          setState((prev) => ({
            ...prev,
            notifications: prev.notifications.map((n) => ({ ...n, read: true })),
          }))
        }
        onNavigate={(sec, linkedRecordId) => {
          if (!allowedSections.includes(sec as NavSection)) {
            requireAction(false, `view ${sec}`);
            return;
          }
          if (sec === 'orders' && linkedRecordId) {
            setSelectedOrderTargetId(linkedRecordId);
          } else if (sec === 'corporate' && linkedRecordId) {
            setSelectedCorpTargetId(linkedRecordId);
          } else if (sec === 'accounting') {
            setAccountingInitialTab('statements');
          }
          setActiveSection(sec as NavSection);
        }}
        onToggleRule={(ruleId) => {
          if (!requireAction(activePerms.actions.canManageTasks, 'toggle notification rules')) {
            return;
          }
          commitState((prev) => ({
            ...prev,
            notificationRules: prev.notificationRules.map((r) =>
              r.id === ruleId ? { ...r, enabled: !r.enabled } : r
            ),
          }));
        }}
        onRunScan={runAutomatedRuleScan}
        browserPermission={browserPermission}
        onRequestBrowserPermission={requestBrowserPermission}
      />

      {/* Quick Global Search Modal (Ctrl+K — Pull-to-dismiss bottom sheet on mobile, centered modal on desktop) */}
      {quickSearchOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex items-end md:items-start justify-center pt-0 md:pt-20 px-0 md:px-4 bg-slate-950/35 dark:bg-black/60 md:backdrop-blur-xs"
          onClick={() => setQuickSearchOpen(false)}
        >
          <div
            style={quickSearchPull.sheetStyle}
            className="w-full md:max-w-lg liquid-glass-elevated rounded-t-[28px] rounded-b-none md:rounded-[28px] overflow-hidden max-md:max-h-[86dvh] max-md:pb-[calc(14px+env(safe-area-inset-bottom,0px))] max-md:animate-[sheetSlideUp_260ms_cubic-bezier(0.34,1.45,0.64,1)_both]"
            onClick={(e) => e.stopPropagation()}
          >
            <MobileSheetDragBar
              dragHandlers={quickSearchPull.dragHandlers}
              onDismiss={() => setQuickSearchOpen(false)}
            />
            <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-200/70 dark:border-white/12">
              <Search className="w-4 h-4 text-[#0A84FF] dark:text-sky-300 shrink-0" />
              <input
                autoFocus
                value={quickSearchQuery}
                onChange={(e) => setQuickSearchQuery(e.target.value)}
                placeholder="Jump to order ID, customer, corporate client, or task..."
                className="flex-1 text-sm bg-transparent text-slate-950 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-300 focus:outline-none border-none shadow-none p-0"
              />
              <button
                onClick={() => setQuickSearchOpen(false)}
                className="min-h-[36px] px-2.5 rounded-full text-xs text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
              >
                Esc
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-200/60 dark:divide-white/10">
              {searchResults.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-300">
                  {quickSearchQuery
                    ? 'No matching records found.'
                    : 'Type to search across accessible orders, customers, and tasks.'}
                </div>
              ) : (
                searchResults.map((res, idx) => (
                  <button
                    key={idx}
                    onClick={() => {
                      if (res.section === 'orders' && res.recordId) {
                        setSelectedOrderTargetId(res.recordId);
                      } else if (res.section === 'corporate' && res.recordId) {
                        setSelectedCorpTargetId(res.recordId);
                      } else if (res.section === 'accounting') {
                        setAccountingInitialTab('statements');
                      }
                      setActiveSection(res.section);
                      setQuickSearchOpen(false);
                      setQuickSearchQuery('');
                    }}
                    className="w-full min-h-[44px] text-left px-4 py-3 hover:bg-white/70 dark:hover:bg-[#1a2234] flex items-center justify-between text-xs"
                  >
                    <span className="font-medium text-slate-950 dark:text-white">{res.label}</span>
                    <span className="text-slate-600 dark:text-slate-300">{res.sub}</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* First-Launch Opening Balance Prompt (when DB has empty balances) */}
      {loadedFromServer &&
        allowedSections.includes('opening-balance') &&
        state.openingBalance?.status === 'not_started' &&
        !state.openingBalancePromptDismissed &&
        state.orders.length === 0 &&
        state.journalEntries.length === 0 &&
        activeSection !== 'opening-balance' && (
          <div className="no-print fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/35 dark:bg-black/60 md:backdrop-blur-xs">
            <div className="w-full max-w-md liquid-glass-elevated rounded-2xl p-4 sm:p-6 space-y-3.5">
              <div className="flex items-center gap-2.5">
                <Scale className="w-5 h-5 text-[#0071E3] dark:text-sky-400" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Start With Opening Balances?
                </h3>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                If your laundry business is already running, enter your existing cash, bank, customer dues, corporate pending linen, and capital in the Opening Balance wizard.
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() =>
                    commitState((prev) => ({ ...prev, openingBalancePromptDismissed: true }))
                  }
                  className="min-h-[44px] px-4 py-2 text-xs font-medium rounded-xl btn-secondary"
                >
                  Skip for now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    commitState((prev) => ({ ...prev, openingBalancePromptDismissed: true }));
                    setActiveSection('opening-balance');
                  }}
                  className="min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl btn-primary"
                >
                  Open Opening Balance
                </button>
              </div>
            </div>
          </div>
        )}

      {/* Centralized Delete Confirmation Popup */}
      <ConfirmDeleteModal
        request={deleteRequest}
        onCancel={() => setDeleteRequest(null)}
      />

      {/* Admin-only confirmation when a save would replace non-empty cloud section(s) with empty data */}
      {emptiedSectionConfirm && workspaceContext?.isAdmin && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/60 backdrop-blur-sm p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="emptied-section-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-amber-300/70 dark:border-amber-500/40 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-4">
            <div className="space-y-1">
              <h2
                id="emptied-section-title"
                className="text-base font-bold text-slate-900 dark:text-slate-100"
              >
                Confirm Replacing Non-Empty Cloud Data
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                This sync was blocked because one or more non-empty cloud sections would be
                replaced with empty lists:
              </p>
            </div>
            <ul className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-700/40 p-3 space-y-1 text-xs text-amber-900 dark:text-amber-200">
              {emptiedSectionConfirm.warnings.map((w) => (
                <li key={w.key} className="flex items-center justify-between gap-2 font-medium">
                  <span>{w.label}</span>
                  <span className="font-mono">
                    {w.previousCount} &rarr; 0
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Only confirm if you intentionally deleted every record in these section(s). Otherwise,
              cancel and refresh from the server to protect your cloud data.
            </p>
            <div className="flex flex-wrap justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setEmptiedSectionConfirm(null);
                  if (startFirestoreSyncRef.current) {
                    void startFirestoreSyncRef.current({ forceServer: true });
                  }
                }}
                className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl btn-secondary"
              >
                Cancel &amp; Keep Cloud Data
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = emptiedSectionConfirm;
                  for (const w of pending.warnings) {
                    adminConfirmedEmptyKeysRef.current.add(w.key);
                  }
                  setEmptiedSectionConfirm(null);
                  void flushPendingSyncQueue(pending.pendingState, {
                    manual: true,
                    forceAll: pending.forceAll,
                    reason: `${pending.reason}:admin-confirmed-empty`,
                  });
                }}
                className="min-h-[40px] px-3.5 py-2 text-xs font-semibold rounded-xl bg-amber-600 hover:bg-amber-700 text-white"
              >
                Confirm Empty Overwrite
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Order Creation Floating Liquid Glass Sheet */}
      {canCreateOrders && (
        <QuickOrderFloatingWindow
          open={quickOrderOpen}
          minimized={quickOrderMinimized}
          state={state}
          onMinimize={() => setQuickOrderMinimized(true)}
          onClose={() => {
            setQuickOrderOpen(false);
            setQuickOrderMinimized(false);
          }}
          onCreateOrder={(payload) => {
            handleCreateOrder(payload);
            if (allowedSections.includes('orders')) {
              setActiveSection('orders');
            }
          }}
          onAddMoneyAccount={handleQuickAddMoneyAccount}
          onDraftCountChange={setQuickOrderDraftCount}
          onNotify={showToast}
        />
      )}

      {/* Live Camera QR Scanner & Order Status Floating Window */}
      {qrScannerOpen && (
        <ScreenErrorBoundary
          resetKey="qr-scanner"
          screenLabel="QR Scanner"
          onRetry={() => handleRetryScreen('qr-scanner')}
        >
          <Suspense fallback={null}>
            <QrScannerModal
              open={qrScannerOpen}
              minimized={qrMinimized}
              initialCode={qrScannerInitialCode}
              state={state}
              canUpdateStage={
                currentUser?.role === 'Owner' || activePerms.actions.canCreateOrders
              }
              onMinimize={() => setQrMinimized(true)}
              onClose={() => {
                setQrScannerOpen(false);
                setQrMinimized(false);
                setQrScannerInitialCode('');
                setQrHasLiveMatch(false);
              }}
              onLookupMatchChange={setQrHasLiveMatch}
              onAdvanceStage={handleAdvanceOrderStage}
              onOpenDocument={(mode, id) => {
                if (!allowedSections.includes('documents')) {
                  requireAction(false, 'view documents');
                  return;
                }
                setQrMinimized(true);
                setDocViewTarget({ mode, id });
                setActiveSection('documents');
              }}
            />
          </Suspense>
        </ScreenErrorBoundary>
      )}

      {/* Slide-Up Liquid Glass Workspace Menu & Reports Bottom Sheet */}
      <MenuBottomSheet
        open={menuSheetOpen}
        activeSection={activeSection}
        currentUser={currentUser}
        companyName={state.settings.companyName || 'Rinse'}
        items={navItems}
        onClose={() => setMenuSheetOpen(false)}
        onSelectSection={(sec) => {
          if (sec === 'accounting') {
            setAccountingInitialTab('statements');
          }
          setActiveSection(sec);
          setQuickOrderMinimized(true);
          setQrMinimized(true);
        }}
        onOpenSearch={() => setQuickSearchOpen(true)}
        onLogout={handleLogout}
      />

      {/* Detached 5-Button Floating Liquid Glass Bottom Dock + Mobile Scroll-Collapse Orb */}
      <FloatingBottomDock
        activeTab={activeDockKey}
        activeOrderCount={state.orders.filter((o) => o.stage !== 'Delivered').length}
        canAccessOrders={allowedSections.includes('orders')}
        canAccessCorporate={allowedSections.includes('corporate')}
        canCreateOrders={canCreateOrders}
        quickOrderOpen={quickOrderOpen}
        quickOrderMinimized={quickOrderMinimized}
        quickOrderDraftCount={quickOrderDraftCount}
        qrOpen={qrScannerOpen}
        qrMinimized={qrMinimized}
        qrHasLiveMatch={qrHasLiveMatch}
        showScrollTop={showScrollTop}
        mobileCollapsed={mobileNavCollapsed}
        quickSheetOpen={mobileQuickSheetOpen}
        searchQuery={quickSearchQuery}
        searchResults={searchResults}
        onQuickSheetOpenChange={setMobileQuickSheetOpen}
        onRestoreFromCollapse={restoreMobileNav}
        onSearchQueryChange={setQuickSearchQuery}
        onSelectSearchResult={(res) => {
          const sec = res.section as NavSection;
          if (sec === 'orders' && res.recordId) {
            setSelectedOrderTargetId(res.recordId);
          } else if (sec === 'corporate' && res.recordId) {
            setSelectedCorpTargetId(res.recordId);
          } else if (sec === 'accounting') {
            setAccountingInitialTab('statements');
          }
          setActiveSection(sec);
          setQuickSearchQuery('');
          restoreMobileNav();
        }}
        onSelectOrders={() => {
          if (!allowedSections.includes('orders')) {
            requireAction(false, 'view retail orders');
            return;
          }
          setActiveSection('orders');
          setMenuSheetOpen(false);
          setQuickOrderMinimized(true);
          setQrMinimized(true);
        }}
        onSelectCorporate={() => {
          if (!allowedSections.includes('corporate')) {
            requireAction(false, 'view corporate accounts');
            return;
          }
          setActiveSection('corporate');
          setMenuSheetOpen(false);
          setQuickOrderMinimized(true);
          setQrMinimized(true);
        }}
        onOpenQuickOrder={() => {
          if (!requireAction(canCreateOrders, 'create retail orders')) return;
          openOrRestoreQuickOrder();
        }}
        onOpenQrScan={() => openOrRestoreQrScanner()}
        onToggleMenuSheet={() => setMenuSheetOpen((v) => !v)}
        onScrollToTop={scrollToTop}
      />

      {/* Quick Payment & Quick Task Modals */}
      <QuickPaymentModal
        open={quickPaymentOpen}
        state={state}
        onClose={() => setQuickPaymentOpen(false)}
        onCollectOrderPayment={handleCollectOrderPayment}
        onCollectCustomerPayment={handleCollectDueOrAdvance}
        onCollectCorporatePayment={handleCollectCorporatePayment}
        onAddMoneyAccount={handleQuickAddMoneyAccount}
        onNotify={showToast}
      />

      <QuickTaskModal
        open={quickTaskOpen}
        state={state}
        onClose={() => setQuickTaskOpen(false)}
        onAddTask={handleAddTask}
      />

      {/* Stealth Developer Access Modal (Ctrl+Shift+D or 5 rapid logo clicks) */}
      <PrivilegedAccessModal
        open={privAccessModalOpen}
        onClose={() => setPrivAccessModalOpen(false)}
        onAuthenticated={handleDevAuthenticated}
      />

      {devSession && (
        <>
          <button
            type="button"
            onClick={() => setDevControlModalOpen(true)}
            className={`no-print fixed max-md:right-4 max-md:bottom-[calc(86px+env(safe-area-inset-bottom,0px))] md:bottom-20 lg:bottom-4 md:left-4 z-40 inline-flex items-center gap-2 min-h-[38px] px-3 py-2 rounded-xl text-xs font-semibold shadow-lg border md:backdrop-blur-md transition-colors whitespace-nowrap ${
              maintenanceLocked
                ? 'bg-rose-600/95 text-white border-rose-400/50 hover:bg-rose-700'
                : 'bg-slate-900/90 text-white border-white/15 hover:bg-slate-800'
            }`}
            title="Open Developer Maintenance Control (Ctrl+Shift+D)"
          >
            <Wrench className="w-3.5 h-3.5 shrink-0" />
            <span>{maintenanceLocked ? 'Dev · Maintenance ON' : 'Dev Controls'}</span>
          </button>
          <DeveloperMaintenanceModal
            open={devControlModalOpen}
            session={devSession}
            maintenance={maintenanceControl}
            onClose={() => setDevControlModalOpen(false)}
            onEndSession={handleLogoutDeveloper}
            onMaintenanceSaved={(next) => setMaintenanceControl(next)}
          />
        </>
      )}

      {/* Non-Blocking Top-Right Stacked Toast Notifications */}
      <ToastStack toasts={toasts} onDismiss={dismissToast} />
      </div>
    </div>
  );
}
