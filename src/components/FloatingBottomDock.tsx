import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Building2,
  ChevronRight,
  LayoutGrid,
  Menu,
  Package,
  Plus,
  QrCode,
  Search,
  X,
} from 'lucide-react';

export type DockTabKey = 'orders' | 'corporate' | 'quick-order' | 'qr-scan' | 'menu';

export interface DockSearchResultItem {
  label: string;
  sub: string;
  section: string;
  recordId?: string;
}

interface FloatingBottomDockProps {
  activeTab: DockTabKey;
  canAccessOrders: boolean;
  canAccessCorporate: boolean;
  canCreateOrders: boolean;
  quickOrderOpen: boolean;
  quickOrderMinimized: boolean;
  quickOrderDraftCount: number;
  qrOpen: boolean;
  qrMinimized: boolean;
  qrHasLiveMatch: boolean;
  showScrollTop: boolean;
  mobileCollapsed: boolean;
  quickSheetOpen: boolean;
  searchQuery: string;
  searchResults: DockSearchResultItem[];
  onQuickSheetOpenChange: (open: boolean) => void;
  onRestoreFromCollapse: () => void;
  onSearchQueryChange: (q: string) => void;
  onSelectSearchResult: (item: DockSearchResultItem) => void;
  onSelectOrders: () => void;
  onSelectCorporate: () => void;
  onOpenQuickOrder: () => void;
  onOpenQrScan: () => void;
  onToggleMenuSheet: () => void;
  onScrollToTop: () => void;
}

export function FloatingBottomDock({
  activeTab,
  canAccessOrders,
  canAccessCorporate,
  canCreateOrders,
  quickOrderOpen,
  quickOrderMinimized,
  quickOrderDraftCount,
  qrOpen,
  qrMinimized,
  qrHasLiveMatch,
  showScrollTop,
  mobileCollapsed,
  quickSheetOpen,
  searchQuery,
  searchResults,
  onQuickSheetOpenChange,
  onRestoreFromCollapse,
  onSearchQueryChange,
  onSelectSearchResult,
  onSelectOrders,
  onSelectCorporate,
  onOpenQuickOrder,
  onOpenQrScan,
  onToggleMenuSheet,
  onScrollToTop,
}: FloatingBottomDockProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const btnRefs = useRef<Map<DockTabKey, HTMLButtonElement>>(new Map());
  const [pillStyle, setPillStyle] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measurePill = useCallback(() => {
    const activeBtn = btnRefs.current.get(activeTab);
    if (!activeBtn) return;
    setPillStyle({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
  }, [activeTab]);

  useLayoutEffect(() => {
    measurePill();
  }, [measurePill, mobileCollapsed]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measurePill());
    ro.observe(track);
    return () => ro.disconnect();
  }, [measurePill]);

  useEffect(() => {
    if (!quickSheetOpen) return;
    const timer = window.setTimeout(() => searchInputRef.current?.focus(), 60);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onQuickSheetOpenChange(false);
        onRestoreFromCollapse();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [quickSheetOpen, onQuickSheetOpenChange, onRestoreFromCollapse]);

  const showQuickOrderChip = canCreateOrders && quickOrderOpen && quickOrderMinimized;
  const showQrChip = qrOpen && qrMinimized;
  const hasUtilityRow = showQuickOrderChip || showQrChip || showScrollTop;
  const hasActiveBadge =
    (canCreateOrders && quickOrderDraftCount > 0) || (qrOpen && qrHasLiveMatch);

  const handleDismissAndRestore = () => {
    onQuickSheetOpenChange(false);
    onRestoreFromCollapse();
  };

  return (
    <>
      {/* Minimized Floating Chips & Scroll-to-Top Tray */}
      {hasUtilityRow && (
        <div
          aria-label="Minimized Windows"
          className={`no-print fixed left-4 right-4 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-[540px] lg:left-auto lg:right-5 lg:translate-x-0 lg:w-auto lg:bottom-5 z-40 flex items-center justify-end gap-2 max-md:flex-wrap pointer-events-none transition-[bottom] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            mobileCollapsed
              ? 'max-md:left-[116px] max-md:bottom-[calc(16px+env(safe-area-inset-bottom,0px))] md:bottom-[calc(88px+env(safe-area-inset-bottom,0px))]'
              : 'bottom-[calc(88px+env(safe-area-inset-bottom,0px))]'
          }`}
        >
          {showQuickOrderChip && (
            <button
              type="button"
              onClick={onOpenQuickOrder}
              className="floating-dock-chip pointer-events-auto inline-flex items-center gap-2 min-h-[44px] max-md:max-w-[155px] px-3.5 py-2 rounded-full liquid-glass-elevated text-slate-900 dark:text-slate-100 text-xs font-semibold active:scale-[0.96] whitespace-nowrap"
              title="Expand Draft Order"
            >
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full shrink-0 ${
                  quickOrderDraftCount > 0 ? 'bg-[#1677E8] dark:bg-sky-400' : 'bg-emerald-500'
                }`}
              />
              <Plus className="w-3.5 h-3.5 text-[#1677E8] dark:text-sky-400 shrink-0" />
              <span className="truncate">
                {quickOrderDraftCount > 0
                  ? `Draft · ${quickOrderDraftCount} ${quickOrderDraftCount === 1 ? 'item' : 'items'}`
                  : 'New Draft'}
              </span>
            </button>
          )}

          {showQrChip && (
            <button
              type="button"
              onClick={onOpenQrScan}
              className="floating-dock-chip pointer-events-auto inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 rounded-full liquid-glass-elevated text-slate-900 dark:text-slate-100 text-xs font-semibold active:scale-[0.96] whitespace-nowrap shrink-0"
              title="Expand Live QR Scanner"
            >
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full shrink-0 ${
                  qrHasLiveMatch ? 'bg-emerald-500' : 'bg-sky-400'
                }`}
              />
              <QrCode className="w-3.5 h-3.5 text-[#1677E8] dark:text-sky-400 shrink-0" />
              <span>QR Scan</span>
            </button>
          )}

          {showScrollTop && (
            <button
              type="button"
              onClick={onScrollToTop}
              aria-label="Scroll to top"
              title="Back to top"
              className="floating-dock-chip pointer-events-auto inline-flex items-center justify-center w-11 h-11 rounded-full liquid-glass-elevated text-slate-700 dark:text-slate-200 hover:text-[#1677E8] dark:hover:text-sky-400 active:scale-[0.96] transition-colors"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Standard 5-Button Floating Liquid Glass Bottom Dock (Always visible 768px-1023px; collapses below 768px on scroll down) */}
      <nav
        aria-label="Primary Bottom Navigation"
        className={`no-print lg:hidden fixed left-4 right-4 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-[540px] bottom-[calc(16px+env(safe-area-inset-bottom,0px))] md:bottom-[calc(14px+env(safe-area-inset-bottom,0px))] z-40 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          mobileCollapsed || quickSheetOpen
            ? 'max-md:translate-y-24 max-md:opacity-0 max-md:pointer-events-none'
            : 'translate-y-0 opacity-100'
        }`}
      >
        <div
          ref={trackRef}
          className="liquid-glass-dock relative grid grid-cols-5 items-center gap-1 p-1.5 rounded-[24px]"
        >
          {/* Sliding Liquid Glass Pill Indicator */}
          {pillStyle.ready && pillStyle.width > 0 && activeTab !== 'quick-order' && (
            <span
              aria-hidden="true"
              className="sliding-tab-indicator pointer-events-none absolute top-1.5 bottom-1.5 rounded-[18px] bg-white/55 dark:bg-white/14 border border-white/60 dark:border-white/25 shadow-[0_4px_16px_rgba(15,23,42,0.10)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.45)]"
              style={{
                width: `${pillStyle.width}px`,
                transform: `translate3d(${pillStyle.left}px, 0, 0)`,
              }}
            />
          )}

          {/* 1. Orders */}
          <button
            ref={(el) => {
              if (el) btnRefs.current.set('orders', el);
              else btnRefs.current.delete('orders');
            }}
            type="button"
            disabled={!canAccessOrders}
            onClick={onSelectOrders}
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[50px] py-1.5 px-1 rounded-[18px] transition-all duration-150 active:scale-[0.96] disabled:opacity-40 ${
              activeTab === 'orders'
                ? 'text-[#1677E8] dark:text-sky-300'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <Package className="w-[19px] h-[19px]" />
            <span className="text-[10.5px] font-semibold tracking-tight leading-none">
              Orders
            </span>
          </button>

          {/* 2. Corporate */}
          <button
            ref={(el) => {
              if (el) btnRefs.current.set('corporate', el);
              else btnRefs.current.delete('corporate');
            }}
            type="button"
            disabled={!canAccessCorporate}
            onClick={onSelectCorporate}
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[50px] py-1.5 px-1 rounded-[18px] transition-all duration-150 active:scale-[0.96] disabled:opacity-40 ${
              activeTab === 'corporate'
                ? 'text-[#1677E8] dark:text-sky-300'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <Building2 className="w-[19px] h-[19px]" />
            <span className="text-[10.5px] font-semibold tracking-tight leading-none">
              Corporate
            </span>
          </button>

          {/* 3. Center Focal + Order */}
          <button
            ref={(el) => {
              if (el) btnRefs.current.set('quick-order', el);
              else btnRefs.current.delete('quick-order');
            }}
            type="button"
            disabled={!canCreateOrders}
            onClick={onOpenQuickOrder}
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[52px] py-1 px-1 rounded-[18px] transition-all duration-200 active:scale-[0.95] disabled:opacity-40 ${
              activeTab === 'quick-order'
                ? 'bg-gradient-to-b from-[#0A84FF] to-[#0066CC] text-white shadow-[0_8px_22px_rgba(22,119,232,0.48)] ring-2 ring-sky-300/60 dark:ring-sky-400/50 -translate-y-0.5'
                : 'bg-gradient-to-b from-[#0A84FF] to-[#1677E8] text-white shadow-[0_6px_18px_rgba(22,119,232,0.34)] border border-white/35 hover:brightness-105'
            }`}
          >
            <Plus className="w-5 h-5 stroke-[2.4]" />
            <span className="text-[10.5px] font-bold tracking-tight leading-none">
              + Order
            </span>
          </button>

          {/* 4. QR Scan */}
          <button
            ref={(el) => {
              if (el) btnRefs.current.set('qr-scan', el);
              else btnRefs.current.delete('qr-scan');
            }}
            type="button"
            onClick={onOpenQrScan}
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[50px] py-1.5 px-1 rounded-[18px] transition-all duration-150 active:scale-[0.96] ${
              activeTab === 'qr-scan'
                ? 'text-[#1677E8] dark:text-sky-300'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <QrCode className="w-[19px] h-[19px]" />
            <span className="text-[10.5px] font-semibold tracking-tight leading-none">
              QR Scan
            </span>
          </button>

          {/* 5. Menu / Reports */}
          <button
            ref={(el) => {
              if (el) btnRefs.current.set('menu', el);
              else btnRefs.current.delete('menu');
            }}
            type="button"
            onClick={onToggleMenuSheet}
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[50px] py-1.5 px-1 rounded-[18px] transition-all duration-150 active:scale-[0.96] ${
              activeTab === 'menu'
                ? 'text-[#1677E8] dark:text-sky-300'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <LayoutGrid className="w-[19px] h-[19px]" />
            <span className="text-[10.5px] font-semibold tracking-tight leading-none">
              Menu
            </span>
          </button>
        </div>
      </nav>

      {/* Mobile-Only (< 768px) Collapsed Bottom-Left Liquid Glass Floating Orb */}
      {!quickSheetOpen && (
        <button
          type="button"
          onClick={() => onQuickSheetOpenChange(true)}
          aria-label="Open quick search and navigation actions"
          aria-expanded={quickSheetOpen}
          className={`no-print md:hidden fixed left-4 bottom-[calc(16px+env(safe-area-inset-bottom,0px))] z-40 h-12 px-3.5 rounded-full liquid-glass-dock inline-flex items-center gap-2 text-slate-900 dark:text-white transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.95] whitespace-nowrap ${
            mobileCollapsed
              ? 'scale-100 opacity-100 pointer-events-auto'
              : 'scale-75 opacity-0 pointer-events-none'
          }`}
        >
          <Search className="w-4 h-4 text-[#1677E8] dark:text-sky-300 shrink-0" />
          <span className="w-px h-3.5 bg-slate-900/15 dark:bg-white/20" aria-hidden="true" />
          <Menu className="w-4 h-4 shrink-0" />
          {hasActiveBadge && (
            <span
              className="ml-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#1677E8] text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums"
              title={
                quickOrderDraftCount > 0
                  ? `${quickOrderDraftCount} draft items`
                  : 'Live QR match active'
              }
            >
              {quickOrderDraftCount > 0 ? quickOrderDraftCount : 'QR'}
            </span>
          )}
        </button>
      )}

      {/* Expanded Bottom-Left Stacked Liquid Glass Quick-Action Sheet (< 768px) */}
      {quickSheetOpen && (
        <div
          className="no-print md:hidden fixed inset-0 z-50"
          role="dialog"
          aria-modal="true"
          aria-label="Quick Search and Navigation"
        >
          {/* Tap outside closes quick sheet and restores standard bars */}
          <div
            className="fixed inset-0 bg-slate-950/28 dark:bg-black/55 backdrop-blur-[3px]"
            onClick={handleDismissAndRestore}
          />

          <div
            onClick={(e) => e.stopPropagation()}
            className="liquid-orb-sheet-enter liquid-glass-popover fixed left-4 right-4 max-w-[368px] bottom-[calc(16px+env(safe-area-inset-bottom,0px))] z-10 rounded-[26px] p-3.5 space-y-3"
          >
            {/* Header + Restore */}
            <div className="flex items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Quick Search &amp; Nav
              </span>
              <button
                type="button"
                onClick={handleDismissAndRestore}
                className="inline-flex items-center gap-1 min-h-[30px] px-2.5 rounded-full liquid-glass-subtle text-[11px] font-semibold text-slate-700 dark:text-slate-200 active:scale-[0.96]"
                aria-label="Restore navigation bars"
              >
                <X className="w-3.5 h-3.5" />
                <span>Restore Bars</span>
              </button>
            </div>

            {/* Live Instant Search Input inside Bottom-Left Sheet */}
            <div className="liquid-glass-subtle rounded-2xl px-3 py-2 flex items-center gap-2">
              <Search className="w-4 h-4 text-[#1677E8] dark:text-sky-300 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                placeholder="Search orders, clients, corporate, tasks..."
                className="bg-transparent flex-1 min-w-0 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none border-none shadow-none p-0"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchQueryChange('')}
                  className="w-6 h-6 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Inline Live Matching Search Results */}
            {searchQuery.trim().length > 0 && (
              <div className="max-h-44 overflow-y-auto rounded-2xl liquid-glass-subtle divide-y divide-white/20 dark:divide-white/10">
                {searchResults.length === 0 ? (
                  <p className="px-3 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
                    No matching records found.
                  </p>
                ) : (
                  searchResults.map((res, idx) => (
                    <button
                      key={`${res.section}-${res.recordId || idx}`}
                      type="button"
                      onClick={() => {
                        onSelectSearchResult(res);
                        onQuickSheetOpenChange(false);
                      }}
                      className="w-full min-h-[42px] px-3 py-2 flex items-center justify-between gap-2 text-left text-xs hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 dark:text-white truncate">
                          {res.label}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {res.sub}
                        </p>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </button>
                  ))
                )}
              </div>
            )}

            {/* 5 Quick Navigation Actions Stacked for Thumb Reach */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!canAccessOrders}
                onClick={() => {
                  onSelectOrders();
                  onQuickSheetOpenChange(false);
                }}
                className={`min-h-[44px] px-3 py-2 rounded-2xl flex items-center gap-2.5 text-xs font-semibold transition-all active:scale-[0.96] disabled:opacity-40 ${
                  activeTab === 'orders'
                    ? 'bg-[#1677E8]/18 dark:bg-sky-500/22 text-[#1677E8] dark:text-sky-300 border border-[#1677E8]/40'
                    : 'liquid-glass-subtle text-slate-800 dark:text-slate-100'
                }`}
              >
                <Package className="w-4 h-4 shrink-0" />
                <span>Orders</span>
              </button>

              <button
                type="button"
                disabled={!canAccessCorporate}
                onClick={() => {
                  onSelectCorporate();
                  onQuickSheetOpenChange(false);
                }}
                className={`min-h-[44px] px-3 py-2 rounded-2xl flex items-center gap-2.5 text-xs font-semibold transition-all active:scale-[0.96] disabled:opacity-40 ${
                  activeTab === 'corporate'
                    ? 'bg-[#1677E8]/18 dark:bg-sky-500/22 text-[#1677E8] dark:text-sky-300 border border-[#1677E8]/40'
                    : 'liquid-glass-subtle text-slate-800 dark:text-slate-100'
                }`}
              >
                <Building2 className="w-4 h-4 shrink-0" />
                <span>Corporate</span>
              </button>

              <button
                type="button"
                disabled={!canCreateOrders}
                onClick={() => {
                  onOpenQuickOrder();
                  onQuickSheetOpenChange(false);
                }}
                className="min-h-[44px] px-3 py-2 rounded-2xl btn-primary flex items-center justify-between gap-2 text-xs font-bold disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-2">
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>+ Order</span>
                </span>
                {quickOrderDraftCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-white/25 text-[10px] font-bold tabular-nums">
                    {quickOrderDraftCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  onOpenQrScan();
                  onQuickSheetOpenChange(false);
                }}
                className={`min-h-[44px] px-3 py-2 rounded-2xl flex items-center gap-2.5 text-xs font-semibold transition-all active:scale-[0.96] ${
                  activeTab === 'qr-scan'
                    ? 'bg-[#1677E8]/18 dark:bg-sky-500/22 text-[#1677E8] dark:text-sky-300 border border-[#1677E8]/40'
                    : 'liquid-glass-subtle text-slate-800 dark:text-slate-100'
                }`}
              >
                <QrCode className="w-4 h-4 shrink-0" />
                <span>QR Scan</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onQuickSheetOpenChange(false);
                  onToggleMenuSheet();
                }}
                className={`col-span-2 min-h-[44px] px-3 py-2 rounded-2xl flex items-center justify-between text-xs font-semibold transition-all active:scale-[0.97] ${
                  activeTab === 'menu'
                    ? 'bg-[#1677E8]/18 dark:bg-sky-500/22 text-[#1677E8] dark:text-sky-300 border border-[#1677E8]/40'
                    : 'liquid-glass-subtle text-slate-800 dark:text-slate-100'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <LayoutGrid className="w-4 h-4 shrink-0 text-[#1677E8] dark:text-sky-300" />
                  <span>Menu, Reports &amp; All Modules</span>
                </span>
                <ChevronRight className="w-4 h-4 text-slate-400" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
