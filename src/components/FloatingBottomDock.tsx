import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Building2, LayoutGrid, Package, Plus, QrCode } from 'lucide-react';

export type DockTabKey = 'orders' | 'corporate' | 'quick-order' | 'qr-scan' | 'menu';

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
  onSelectOrders,
  onSelectCorporate,
  onOpenQuickOrder,
  onOpenQrScan,
  onToggleMenuSheet,
  onScrollToTop,
}: FloatingBottomDockProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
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
  }, [measurePill]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measurePill());
    ro.observe(track);
    return () => ro.disconnect();
  }, [measurePill]);

  const showQuickOrderChip = canCreateOrders && quickOrderOpen && quickOrderMinimized;
  const showQrChip = qrOpen && qrMinimized;
  const hasUtilityRow = showQuickOrderChip || showQrChip || showScrollTop;

  return (
    <>
      {/* Minimized Floating Chips & Scroll-to-Top Tray */}
      {hasUtilityRow && (
        <div
          aria-label="Minimized Windows"
          className="no-print fixed left-3.5 right-3.5 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-[540px] lg:left-auto lg:right-5 lg:translate-x-0 lg:w-auto bottom-[calc(88px+env(safe-area-inset-bottom,0px))] lg:bottom-5 z-40 flex items-center justify-end gap-2 pointer-events-none"
        >
          {showQuickOrderChip && (
            <button
              type="button"
              onClick={onOpenQuickOrder}
              className="floating-dock-chip pointer-events-auto inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 rounded-full liquid-glass-elevated text-slate-900 dark:text-slate-100 text-xs font-semibold active:scale-[0.97] whitespace-nowrap"
              title="Expand Draft Order"
            >
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full ${
                  quickOrderDraftCount > 0 ? 'bg-[#0071E3] animate-pulse' : 'bg-emerald-500'
                }`}
              />
              <Plus className="w-3.5 h-3.5 text-[#0071E3] dark:text-sky-400" />
              <span>
                {quickOrderDraftCount > 0
                  ? `Draft Order · ${quickOrderDraftCount} ${quickOrderDraftCount === 1 ? 'item' : 'items'}`
                  : 'New Order Draft'}
              </span>
            </button>
          )}

          {showQrChip && (
            <button
              type="button"
              onClick={onOpenQrScan}
              className="floating-dock-chip pointer-events-auto inline-flex items-center gap-2 min-h-[44px] px-3.5 py-2 rounded-full liquid-glass-elevated text-slate-900 dark:text-slate-100 text-xs font-semibold active:scale-[0.97] whitespace-nowrap"
              title="Expand Live QR Scanner"
            >
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full ${
                  qrHasLiveMatch ? 'bg-emerald-500' : 'bg-sky-400 animate-pulse'
                }`}
              />
              <QrCode className="w-3.5 h-3.5 text-[#0071E3] dark:text-sky-400" />
              <span>QR Scanner</span>
            </button>
          )}

          {showScrollTop && (
            <button
              type="button"
              onClick={onScrollToTop}
              aria-label="Scroll to top"
              title="Back to top"
              className="floating-dock-chip pointer-events-auto inline-flex items-center justify-center w-11 h-11 rounded-full liquid-glass-elevated text-slate-700 dark:text-slate-200 hover:text-[#0071E3] dark:hover:text-sky-400 active:scale-[0.96] transition-colors"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Compact Mobile & Tablet Floating Bottom Dock (Desktop uses collapsible left sidebar) */}
      <nav
        aria-label="Primary Bottom Navigation"
        className="no-print lg:hidden fixed left-3.5 right-3.5 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-[540px] bottom-[calc(14px+env(safe-area-inset-bottom,0px))] z-40"
      >
        <div
          ref={trackRef}
          className="liquid-glass-dock relative grid grid-cols-5 items-center gap-1 p-1.5 rounded-[24px]"
        >
          {/* Sliding Liquid Glass Pill Indicator */}
          {pillStyle.ready && pillStyle.width > 0 && activeTab !== 'quick-order' && (
            <span
              aria-hidden="true"
              className="sliding-tab-indicator pointer-events-none absolute top-1.5 bottom-1.5 rounded-[18px] bg-white/85 dark:bg-white/14 border border-white/80 dark:border-white/20 shadow-[0_4px_16px_rgba(15,23,42,0.10)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.45)]"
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
                ? 'text-[#0071E3] dark:text-sky-300'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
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
                ? 'text-[#0071E3] dark:text-sky-300'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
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
                ? 'bg-gradient-to-b from-[#0A84FF] to-[#0066CC] text-white shadow-[0_8px_22px_rgba(0,113,227,0.48)] ring-2 ring-sky-300/60 dark:ring-sky-400/50 -translate-y-0.5'
                : 'bg-gradient-to-b from-[#0A84FF] to-[#0071E3] text-white shadow-[0_6px_18px_rgba(0,113,227,0.34)] border border-white/35 hover:brightness-105'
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
                ? 'text-[#0071E3] dark:text-sky-300'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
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
                ? 'text-[#0071E3] dark:text-sky-300'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <LayoutGrid className="w-[19px] h-[19px]" />
            <span className="text-[10.5px] font-semibold tracking-tight leading-none">
              Menu
            </span>
          </button>
        </div>
      </nav>
    </>
  );
}
