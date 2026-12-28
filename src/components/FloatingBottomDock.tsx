import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { useBottomSheetPull } from '../hooks/useBottomSheetPull';
import { MobileSheetDragBar } from './MobileSheetDragBar';

export type DockTabKey = 'orders' | 'corporate' | 'quick-order' | 'qr-scan' | 'menu';

export interface DockSearchResultItem {
  label: string;
  sub: string;
  section: string;
  recordId?: string;
}

interface FloatingBottomDockProps {
  activeTab: DockTabKey;
  activeOrderCount?: number;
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
  activeOrderCount = 0,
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
  const hasLivePulse =
    (canCreateOrders && quickOrderDraftCount > 0) || (qrOpen && qrHasLiveMatch);

  const handleDismissAndRestore = useCallback(() => {
    onQuickSheetOpenChange(false);
    onRestoreFromCollapse();
  }, [onQuickSheetOpenChange, onRestoreFromCollapse]);

  const quickSheetPull = useBottomSheetPull({
    isOpen: quickSheetOpen,
    onDismiss: handleDismissAndRestore,
  });

  return (
    <>
      {/* Minimized Floating Chips & Scroll-to-Top Tray */}
      {hasUtilityRow && (
        <div
          aria-label="Minimized Windows"
          className={`no-print fixed left-4 right-4 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-[540px] lg:left-auto lg:right-5 lg:translate-x-0 lg:w-auto lg:bottom-5 z-40 flex items-center justify-end gap-2 max-md:flex-wrap pointer-events-none transition-[bottom] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            mobileCollapsed
              ? 'max-md:left-[132px] max-md:bottom-[calc(18px+env(safe-area-inset-bottom,0px))] md:bottom-[calc(88px+env(safe-area-inset-bottom,0px))]'
              : 'bottom-[calc(88px+env(safe-area-inset-bottom,0px))]'
          }`}
        >
          {showQuickOrderChip && (
            <button
              type="button"
              onClick={onOpenQuickOrder}
              className="floating-dock-chip crystal-capsule pointer-events-auto inline-flex items-center gap-2 min-h-[42px] max-md:max-w-[150px] px-3.5 py-2 rounded-full liquid-glass-elevated text-slate-900 dark:text-white text-xs font-semibold whitespace-nowrap"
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
              className="floating-dock-chip crystal-capsule pointer-events-auto inline-flex items-center gap-2 min-h-[42px] px-3.5 py-2 rounded-full liquid-glass-elevated text-slate-900 dark:text-white text-xs font-semibold whitespace-nowrap shrink-0"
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
              className="floating-dock-chip crystal-capsule pointer-events-auto inline-flex items-center justify-center w-11 h-11 rounded-full liquid-glass-elevated text-slate-800 dark:text-white hover:text-[#1677E8] dark:hover:text-sky-300 transition-colors"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Standard 5-Button Floating Crystal Capsule Bottom Dock (Always visible 768px-1023px; liquid-merges below 768px on scroll down) */}
      <nav
        aria-label="Primary Bottom Navigation"
        className={`no-print lg:hidden fixed left-4 right-4 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-[540px] bottom-[calc(16px+env(safe-area-inset-bottom,0px))] md:bottom-[calc(14px+env(safe-area-inset-bottom,0px))] z-40 origin-bottom-left transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          mobileCollapsed || quickSheetOpen
            ? 'max-md:-translate-x-6 max-md:translate-y-12 max-md:scale-x-[0.58] max-md:scale-y-[0.82] max-md:opacity-0 max-md:pointer-events-none'
            : 'translate-x-0 translate-y-0 scale-100 opacity-100'
        }`}
      >
        <div
          ref={trackRef}
          className="liquid-glass-dock crystal-capsule relative grid grid-cols-5 items-center gap-1 p-1.5 rounded-full"
        >
          {/* Sliding 3D Crystal Pill Indicator */}
          {pillStyle.ready && pillStyle.width > 0 && activeTab !== 'quick-order' && (
            <span
              aria-hidden="true"
              className="sliding-tab-indicator pointer-events-none absolute top-1.5 bottom-1.5 rounded-full bg-white/60 dark:bg-white/16 border border-white/65 dark:border-white/30 shadow-[inset_0_1px_1px_rgba(255,255,255,0.7),0_4px_16px_rgba(15,23,42,0.12)] dark:shadow-[inset_0_1px_1px_rgba(255,255,255,0.45),0_6px_20px_rgba(0,0,0,0.45)]"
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
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[50px] py-1.5 px-1 rounded-full transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.95] disabled:opacity-40 ${
              activeTab === 'orders'
                ? 'text-[#0A84FF] dark:text-sky-300'
                : 'text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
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
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[50px] py-1.5 px-1 rounded-full transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.95] disabled:opacity-40 ${
              activeTab === 'corporate'
                ? 'text-[#0A84FF] dark:text-sky-300'
                : 'text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <Building2 className="w-[19px] h-[19px]" />
            <span className="text-[10.5px] font-semibold tracking-tight leading-none">
              Corporate
            </span>
          </button>

          {/* 3. Center Focal + Order Crystal Capsule */}
          <button
            ref={(el) => {
              if (el) btnRefs.current.set('quick-order', el);
              else btnRefs.current.delete('quick-order');
            }}
            type="button"
            disabled={!canCreateOrders}
            onClick={onOpenQuickOrder}
            className={`crystal-capsule relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[52px] py-1 px-1 rounded-full transition-[transform,background-color,border-color,color] duration-200 active:scale-[0.94] disabled:opacity-40 ${
              activeTab === 'quick-order'
                ? 'bg-gradient-to-b from-[#0A84FF] to-[#0066CC] text-white shadow-[0_8px_24px_rgba(22,119,232,0.52),inset_0_1.5px_1px_rgba(255,255,255,0.65)] ring-2 ring-sky-300/65 dark:ring-sky-400/55 -translate-y-0.5 border border-white/50'
                : 'bg-gradient-to-b from-[#0A84FF] to-[#1677E8] text-white shadow-[0_6px_18px_rgba(22,119,232,0.38),inset_0_1.5px_1px_rgba(255,255,255,0.6)] border border-white/45 hover:brightness-105'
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
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[50px] py-1.5 px-1 rounded-full transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.95] ${
              activeTab === 'qr-scan'
                ? 'text-[#0A84FF] dark:text-sky-300'
                : 'text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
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
            className={`relative z-10 flex flex-col items-center justify-center gap-0.5 min-h-[50px] py-1.5 px-1 rounded-full transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.95] ${
              activeTab === 'menu'
                ? 'text-[#0A84FF] dark:text-sky-300'
                : 'text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <LayoutGrid className="w-[19px] h-[19px]" />
            <span className="text-[10.5px] font-semibold tracking-tight leading-none">
              Menu
            </span>
          </button>
        </div>
      </nav>

      {/* Mobile-Only (< 768px) Collapsed Bottom-Left 3D Bevel Crystal Orb */}
      {!quickSheetOpen && (
        <button
          type="button"
          onClick={() => onQuickSheetOpenChange(true)}
          aria-label="Open quick search and navigation actions"
          aria-expanded={quickSheetOpen}
          className={`no-print md:hidden crystal-capsule fixed left-4 bottom-[calc(18px+env(safe-area-inset-bottom,0px))] z-50 h-12 px-3.5 rounded-full liquid-glass-dock inline-flex items-center gap-2 text-slate-950 dark:text-white transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.34,1.45,0.64,1)] whitespace-nowrap ${
            mobileCollapsed
              ? 'crystal-orb-pop scale-100 opacity-100 pointer-events-auto'
              : 'scale-75 opacity-0 pointer-events-none'
          }`}
        >
          <Search className="w-4 h-4 text-[#0A84FF] dark:text-sky-300 shrink-0" />
          <span className="w-px h-3.5 bg-slate-900/20 dark:bg-white/25" aria-hidden="true" />
          <Menu className="w-4 h-4 shrink-0" />
          {(activeOrderCount > 0 || hasLivePulse) && (
            <span
              className="ml-0.5 min-w-[20px] h-[20px] px-1.5 rounded-full bg-gradient-to-b from-[#0A84FF] to-[#0066CC] text-white border border-white/45 shadow-[0_2px_8px_rgba(22,119,232,0.45)] text-[10px] font-bold inline-flex items-center justify-center tabular-nums"
              title={
                activeOrderCount > 0
                  ? `${activeOrderCount} active orders`
                  : quickOrderDraftCount > 0
                    ? `${quickOrderDraftCount} draft items`
                    : 'Live QR match active'
              }
            >
              {activeOrderCount > 0
                ? activeOrderCount
                : quickOrderDraftCount > 0
                  ? quickOrderDraftCount
                  : 'QR'}
            </span>
          )}
        </button>
      )}

      {/* Expanded Bottom-Left Fanning Liquid Capsule Quick-Action Menu (< 768px) */}
      {quickSheetOpen && (
        <div
          className="no-print md:hidden fixed inset-0 z-50"
          role="dialog"
          aria-modal="true"
          aria-label="Quick Search and Navigation"
        >
          {/* Tap outside closes quick sheet and restores standard bars */}
          <div
            className="fixed inset-0 bg-slate-950/32 dark:bg-black/58 md:backdrop-blur-[4px]"
            onClick={handleDismissAndRestore}
          />

          <div
            onClick={(e) => e.stopPropagation()}
            style={quickSheetPull.sheetStyle}
            className="liquid-orb-sheet-enter liquid-glass-elevated fixed left-4 right-4 max-w-[380px] bottom-[calc(18px+env(safe-area-inset-bottom,0px))] z-10 rounded-[28px] px-3.5 pb-3.5 pt-0.5 space-y-2.5"
          >
            <MobileSheetDragBar
              dragHandlers={quickSheetPull.dragHandlers}
              onDismiss={handleDismissAndRestore}
            />

            {/* Header + Restore */}
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200">
                  Quick Search &amp; Nav
                </span>
                {activeOrderCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full bg-[#0A84FF]/18 text-[#0A84FF] dark:text-sky-300 border border-[#0A84FF]/35 text-[10px] font-bold tabular-nums">
                    {activeOrderCount} active
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={handleDismissAndRestore}
                className="crystal-capsule inline-flex items-center gap-1 min-h-[32px] px-3 rounded-full liquid-glass-subtle text-[11px] font-semibold text-slate-800 dark:text-white"
                aria-label="Restore navigation bars"
              >
                <X className="w-3.5 h-3.5" />
                <span>Restore Bars</span>
              </button>
            </div>

            {/* Live Instant Search Crystal Capsule (0ms stagger) */}
            <div
              style={{ '--fan-index': 0 } as React.CSSProperties}
              className="crystal-capsule crystal-capsule-fan liquid-glass-subtle rounded-full px-3.5 py-2 flex items-center gap-2"
            >
              <Search className="w-4 h-4 text-[#0A84FF] dark:text-sky-300 shrink-0" />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                placeholder="Search orders, clients, corporate, tasks..."
                className="bg-transparent flex-1 min-w-0 text-xs text-slate-950 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-300 focus:outline-none border-none shadow-none p-0"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchQueryChange('')}
                  className="w-6 h-6 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Inline Live Matching Search Results */}
            {searchQuery.trim().length > 0 && (
              <div className="max-h-44 overflow-y-auto rounded-[22px] liquid-glass-subtle divide-y divide-white/25 dark:divide-white/12">
                {searchResults.length === 0 ? (
                  <p className="px-3 py-3 text-center text-xs text-slate-600 dark:text-slate-300">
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
                      className="w-full min-h-[42px] px-3.5 py-2 flex items-center justify-between gap-2 text-left text-xs hover:bg-white/30 dark:hover:bg-white/10 transition-colors"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-950 dark:text-white truncate">
                          {res.label}
                        </p>
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 truncate">
                          {res.sub}
                        </p>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 shrink-0" />
                    </button>
                  ))
                )}
              </div>
            )}

            {/* 5 Fanning Liquid Crystal Capsule Actions with 30ms Staggered Spring Delays */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!canAccessOrders}
                onClick={() => {
                  onSelectOrders();
                  onQuickSheetOpenChange(false);
                }}
                style={{ '--fan-index': 1 } as React.CSSProperties}
                className={`crystal-capsule crystal-capsule-fan min-h-[44px] px-3.5 py-2 rounded-full flex items-center gap-2 text-xs font-semibold disabled:opacity-40 ${
                  activeTab === 'orders'
                    ? 'bg-[#0A84FF]/22 dark:bg-sky-500/25 text-[#0A84FF] dark:text-sky-200 border border-[#0A84FF]/45'
                    : 'liquid-glass-subtle text-slate-900 dark:text-white'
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
                style={{ '--fan-index': 2 } as React.CSSProperties}
                className={`crystal-capsule crystal-capsule-fan min-h-[44px] px-3.5 py-2 rounded-full flex items-center gap-2 text-xs font-semibold disabled:opacity-40 ${
                  activeTab === 'corporate'
                    ? 'bg-[#0A84FF]/22 dark:bg-sky-500/25 text-[#0A84FF] dark:text-sky-200 border border-[#0A84FF]/45'
                    : 'liquid-glass-subtle text-slate-900 dark:text-white'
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
                style={{ '--fan-index': 3 } as React.CSSProperties}
                className="crystal-capsule crystal-capsule-fan min-h-[44px] px-3.5 py-2 rounded-full btn-primary flex items-center justify-between gap-2 text-xs font-bold disabled:opacity-40"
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
                style={{ '--fan-index': 4 } as React.CSSProperties}
                className={`crystal-capsule crystal-capsule-fan min-h-[44px] px-3.5 py-2 rounded-full flex items-center gap-2 text-xs font-semibold ${
                  activeTab === 'qr-scan'
                    ? 'bg-[#0A84FF]/22 dark:bg-sky-500/25 text-[#0A84FF] dark:text-sky-200 border border-[#0A84FF]/45'
                    : 'liquid-glass-subtle text-slate-900 dark:text-white'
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
                style={{ '--fan-index': 5 } as React.CSSProperties}
                className={`crystal-capsule crystal-capsule-fan col-span-2 min-h-[44px] px-4 py-2 rounded-full flex items-center justify-between text-xs font-semibold ${
                  activeTab === 'menu'
                    ? 'bg-[#0A84FF]/22 dark:bg-sky-500/25 text-[#0A84FF] dark:text-sky-200 border border-[#0A84FF]/45'
                    : 'liquid-glass-subtle text-slate-900 dark:text-white'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <LayoutGrid className="w-4 h-4 shrink-0 text-[#0A84FF] dark:text-sky-300" />
                  <span>Menu, Reports &amp; All Modules</span>
                </span>
                <ChevronRight className="w-4 h-4 text-slate-500 dark:text-slate-300" />
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

