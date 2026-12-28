import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Building2,
  CalendarClock,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Printer,
  Scale,
  Settings,
  ShieldCheck,
  Tag,
  TrendingUp,
  Truck,
  Users,
  WalletCards,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { NavSection, UserAccount } from '../types/erp';

export const SIDEBAR_COLLAPSED_STORAGE_KEY = 'rinse_sidebar_collapsed';

export type InventoryTabKey = 'stock' | 'suppliers' | 'movements';

export interface SidebarNavItem {
  key: string;
  section: NavSection;
  inventoryTab?: InventoryTabKey;
  label: string;
  icon: LucideIcon;
  group: 'WORKSPACE' | 'MANAGEMENT' | 'FINANCE' | 'SYSTEM';
}

export const SIDEBAR_ITEMS: SidebarNavItem[] = [
  // WORKSPACE
  { key: 'dashboard', section: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, group: 'WORKSPACE' },
  { key: 'orders', section: 'orders', label: 'Orders', icon: Package, group: 'WORKSPACE' },
  { key: 'customers', section: 'customers', label: 'Customers', icon: Users, group: 'WORKSPACE' },
  { key: 'corporate', section: 'corporate', label: 'Corporate Accounts', icon: Building2, group: 'WORKSPACE' },
  { key: 'tasks', section: 'tasks', label: 'Tasks & Calendar', icon: CalendarClock, group: 'WORKSPACE' },
  // MANAGEMENT
  { key: 'catalogue', section: 'catalogue', label: 'Products & Services', icon: Tag, group: 'MANAGEMENT' },
  { key: 'inventory-stock', section: 'inventory', inventoryTab: 'stock', label: 'Chemicals & Inventory', icon: FlaskConical, group: 'MANAGEMENT' },
  { key: 'inventory-suppliers', section: 'inventory', inventoryTab: 'suppliers', label: 'Suppliers', icon: Truck, group: 'MANAGEMENT' },
  { key: 'documents', section: 'documents', label: 'Invoices & Tokens', icon: Printer, group: 'MANAGEMENT' },
  // FINANCE
  { key: 'accounting', section: 'accounting', label: 'Accounting & P&L', icon: BookOpen, group: 'FINANCE' },
  { key: 'opening-balance', section: 'opening-balance', label: 'Opening Balance', icon: Scale, group: 'FINANCE' },
  { key: 'reports', section: 'reports', label: 'Reports', icon: BarChart3, group: 'FINANCE' },
  { key: 'analytics', section: 'analytics', label: 'Analytics & Charts', icon: TrendingUp, group: 'FINANCE' },
  { key: 'employees', section: 'employees', label: 'Staff & Expenses', icon: WalletCards, group: 'FINANCE' },
  // SYSTEM
  { key: 'blackbox', section: 'blackbox', label: 'Black Box', icon: ShieldCheck, group: 'SYSTEM' },
  { key: 'settings', section: 'settings', label: 'App Settings', icon: Settings, group: 'SYSTEM' },
];

const GROUP_ORDER: SidebarNavItem['group'][] = ['WORKSPACE', 'MANAGEMENT', 'FINANCE', 'SYSTEM'];

interface AppSidebarProps {
  companyName: string;
  logoSrc: string;
  activeSection: NavSection;
  activeInventoryTab: InventoryTabKey;
  allowedSections: NavSection[];
  isOwner: boolean;
  collapsed: boolean;
  mobileDrawerOpen: boolean;
  currentUser: UserAccount;
  onToggleCollapse: () => void;
  onCloseMobileDrawer: () => void;
  onSelectSection: (section: NavSection, options?: { inventoryTab?: InventoryTabKey }) => void;
  onLogout: () => void;
  onSecretLogoTrigger?: () => void;
}

export function AppSidebar({
  companyName,
  logoSrc,
  activeSection,
  activeInventoryTab,
  allowedSections,
  isOwner,
  collapsed,
  mobileDrawerOpen,
  currentUser,
  onToggleCollapse,
  onCloseMobileDrawer,
  onSelectSection,
  onLogout,
  onSecretLogoTrigger,
}: AppSidebarProps) {
  const logoTapTimestampsRef = useRef<number[]>([]);
  const [collapsedTooltip, setCollapsedTooltip] = useState<{
    label: string;
    top: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    if (!collapsed) setCollapsedTooltip(null);
  }, [collapsed]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseMobileDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileDrawerOpen, onCloseMobileDrawer]);

  const visibleItems = SIDEBAR_ITEMS.filter(
    (item) =>
      allowedSections.includes(item.section) &&
      (item.section !== 'blackbox' || isOwner)
  );

  const isItemActive = (item: SidebarNavItem) => {
    if (item.section !== activeSection) return false;
    if (item.section === 'inventory' && item.inventoryTab) {
      if (item.inventoryTab === 'suppliers') return activeInventoryTab === 'suppliers';
      return activeInventoryTab !== 'suppliers';
    }
    return true;
  };

  const renderNavBody = (isCollapsedView: boolean, isMobileDrawer: boolean) => (
    <div className="flex flex-col h-full">
      {/* Sidebar Brand Header */}
      <div
        className={`flex items-center h-14 border-b border-white/25 dark:border-white/12 shrink-0 ${
          isCollapsedView ? 'justify-center px-2' : 'justify-between px-3.5'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            if (allowedSections.includes('dashboard')) {
              onSelectSection('dashboard');
            }
            if (isMobileDrawer) onCloseMobileDrawer();
          }}
          className={`flex items-center gap-2.5 min-w-0 text-left rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1677E8] ${
            isCollapsedView ? 'justify-center' : ''
          }`}
          title={companyName || 'Rinse'}
        >
          <div
            onClick={(e) => {
              if (!onSecretLogoTrigger) return;
              const now = Date.now();
              const recent = logoTapTimestampsRef.current.filter((t) => now - t < 2200);
              recent.push(now);
              logoTapTimestampsRef.current = recent;
              if (recent.length >= 5) {
                e.stopPropagation();
                logoTapTimestampsRef.current = [];
                onSecretLogoTrigger();
              }
            }}
            className="w-8 h-8 rounded-xl bg-white/85 dark:bg-white/12 p-0.5 shrink-0 overflow-hidden border border-white/50 dark:border-white/20 shadow-2xs select-none"
          >
            <img
              src={logoSrc}
              alt="Rinse logo"
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
          {!isCollapsedView && (
            <div className="min-w-0">
              <span className="block text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                {companyName || 'Rinse'}
              </span>
              <span className="block text-[11px] text-slate-600 dark:text-slate-400 truncate leading-tight">
                {currentUser.role}
              </span>
            </div>
          )}
        </button>

        {isMobileDrawer ? (
          <button
            type="button"
            onClick={onCloseMobileDrawer}
            aria-label="Close navigation menu"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        ) : (
          !isCollapsedView && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white hover:bg-white/30 dark:hover:bg-white/10 transition-colors shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          )
        )}
      </div>

      {/* Expand button when collapsed */}
      {!isMobileDrawer && isCollapsedView && (
        <div className="flex justify-center py-2 border-b border-white/25 dark:border-white/12">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 hover:text-[#1677E8] dark:text-slate-300 dark:hover:text-sky-300 hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Navigation Groups */}
      <nav
        aria-label="Workspace Navigation"
        className={`flex-1 overflow-y-auto py-3 space-y-4 ${
          isCollapsedView ? 'px-2' : 'px-2.5'
        }`}
      >
        {GROUP_ORDER.map((group) => {
          const items = visibleItems.filter((i) => i.group === group);
          if (items.length === 0) return null;
          return (
            <div key={group} className="space-y-1">
              {!isCollapsedView ? (
                <p className="px-2.5 pb-1 text-[10.5px] font-semibold tracking-wider text-[#718096] dark:text-slate-400 uppercase select-none">
                  {group}
                </p>
              ) : (
                <div className="mx-2 my-1 border-t border-[#E5EAF0] dark:border-white/10 first:hidden" />
              )}

              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = isItemActive(item);
                  return (
                    <li key={item.key} className="relative group">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSection(item.section, {
                            inventoryTab: item.inventoryTab,
                          });
                          if (isMobileDrawer) onCloseMobileDrawer();
                        }}
                        onMouseEnter={(e) => {
                          if (!isCollapsedView) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          setCollapsedTooltip({
                            label: item.label,
                            top: rect.top + rect.height / 2,
                            left: rect.right + 10,
                          });
                        }}
                        onMouseLeave={() => {
                          if (isCollapsedView) setCollapsedTooltip(null);
                        }}
                        onFocus={(e) => {
                          if (!isCollapsedView) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          setCollapsedTooltip({
                            label: item.label,
                            top: rect.top + rect.height / 2,
                            left: rect.right + 10,
                          });
                        }}
                        onBlur={() => {
                          if (isCollapsedView) setCollapsedTooltip(null);
                        }}
                        title={isCollapsedView ? item.label : undefined}
                        aria-label={isCollapsedView ? item.label : undefined}
                        aria-current={active ? 'page' : undefined}
                        className={`w-full flex items-center rounded-xl text-[13px] font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1677E8] ${
                          isCollapsedView
                            ? 'justify-center h-9 px-0'
                            : 'gap-2.5 h-9 px-2.5 text-left'
                        } ${
                          active
                            ? 'bg-[#1677E8]/14 dark:bg-sky-500/18 text-[#1677E8] dark:text-sky-300 font-semibold border border-[#1677E8]/25 dark:border-sky-400/25 shadow-2xs'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-white/35 dark:hover:bg-white/8 hover:text-slate-950 dark:hover:text-white'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            active
                              ? 'text-[#1677E8] dark:text-sky-300'
                              : 'text-slate-500 dark:text-slate-400 group-hover:text-slate-900 dark:group-hover:text-slate-200'
                          }`}
                        />
                        {!isCollapsedView && (
                          <span className="truncate leading-none">{item.label}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      {/* Bottom User & Switch Account Footer */}
      <div
        className={`border-t border-white/25 dark:border-white/12 p-2.5 shrink-0 ${
          isCollapsedView ? 'flex justify-center' : ''
        }`}
      >
        {isCollapsedView ? (
          <button
            type="button"
            onClick={onLogout}
            title={`Switch Account (${currentUser.displayName})`}
            aria-label="Switch Account"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-[#E5484D] dark:hover:text-rose-400 hover:bg-rose-500/12 transition-colors"
          >
            <LogOut className="w-4 h-4" />
          </button>
        ) : (
          <div className="flex items-center justify-between gap-2 px-1.5 py-1 rounded-xl">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {currentUser.displayName}
              </p>
              <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
                {currentUser.id} · {currentUser.role}
              </p>
            </div>
            <button
              type="button"
              onClick={onLogout}
              title="Switch Account / Sign Out"
              className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-[#E5484D] dark:hover:text-rose-400 hover:bg-rose-500/12 transition-colors shrink-0 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Switch
            </button>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Collapsible Left Sidebar */}
      <aside
        className={`no-print hidden lg:flex flex-col shrink-0 sticky top-0 h-screen liquid-glass-elevated border-y-0 border-l-0 transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] z-30 ${
          collapsed ? 'w-[64px]' : 'w-[244px]'
        }`}
      >
        {renderNavBody(collapsed, false)}
      </aside>

      {/* Non-clipped floating tooltip for collapsed sidebar */}
      {collapsed && collapsedTooltip && (
        <div
          role="tooltip"
          style={{ top: collapsedTooltip.top, left: collapsedTooltip.left }}
          className="no-print hidden lg:block pointer-events-none fixed -translate-y-1/2 z-50 px-2.5 py-1.5 rounded-xl liquid-glass-popover text-slate-900 dark:text-white text-xs font-semibold whitespace-nowrap"
        >
          {collapsedTooltip.label}
        </div>
      )}

      {/* Tablet / Mobile Slide-Over Navigation Drawer */}
      {mobileDrawerOpen && (
        <div
          className="no-print lg:hidden fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-label="Workspace Navigation Drawer"
        >
          <div
            className="fixed inset-0 bg-slate-950/30 dark:bg-black/60 md:backdrop-blur-[3px]"
            onClick={onCloseMobileDrawer}
          />
          <aside className="relative z-10 w-[268px] max-w-[85vw] h-full liquid-glass-popover border-y-0 border-l-0 shadow-2xl">
            {renderNavBody(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}
