import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GripHorizontal, Maximize2, Minimize2, X } from 'lucide-react';
import { MobileSheetDragBar } from './MobileSheetDragBar';
import { useBottomSheetPull } from '../hooks/useBottomSheetPull';

interface ExpandableHistoryCardProps {
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  countBadge?: React.ReactNode;
  headerActions?: React.ReactNode;
  toolbar?: React.ReactNode;
  expandedToolbar?: React.ReactNode;
  children: React.ReactNode;
  renderExpanded?: () => React.ReactNode;
  footer?: React.ReactNode;
  maxHeightClass?: string;
  bodyClassName?: string;
  className?: string;
  expandLabel?: string;
  modalTitle?: string;
  modalSubtitle?: string;
  isExpanded?: boolean;
  onExpandedChange?: (open: boolean) => void;
}

export function ExpandableHistoryCard({
  title,
  subtitle,
  icon,
  countBadge,
  headerActions,
  toolbar,
  expandedToolbar,
  children,
  renderExpanded,
  footer,
  maxHeightClass = 'max-h-[360px]',
  bodyClassName = '',
  className = '',
  expandLabel = 'Expand view',
  modalTitle,
  modalSubtitle,
  isExpanded: controlledExpanded,
  onExpandedChange,
}: ExpandableHistoryCardProps) {
  const [internalExpanded, setInternalExpanded] = useState(false);
  const isExpanded = controlledExpanded !== undefined ? controlledExpanded : internalExpanded;

  const setExpanded = (open: boolean) => {
    if (controlledExpanded === undefined) {
      setInternalExpanded(open);
    }
    onExpandedChange?.(open);
  };

  // Desktop draggable offset inside centered modal
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  }>({ active: false, startX: 0, startY: 0, origX: 0, origY: 0 });

  useEffect(() => {
    if (!isExpanded) {
      setDragOffset({ x: 0, y: 0 });
      return;
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isExpanded]);

  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      if (!dragStateRef.current.active) return;
      const dx = e.clientX - dragStateRef.current.startX;
      const dy = e.clientY - dragStateRef.current.startY;
      setDragOffset({
        x: Math.max(-320, Math.min(320, dragStateRef.current.origX + dx)),
        y: Math.max(-180, Math.min(220, dragStateRef.current.origY + dy)),
      });
    };
    const handleUp = () => {
      dragStateRef.current.active = false;
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, []);

  const handleDesktopHeaderPointerDown = (e: React.PointerEvent) => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) return;
    if ((e.target as HTMLElement).closest('button, input, select, a')) return;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: dragOffset.x,
      origY: dragOffset.y,
    };
  };

  const { sheetStyle, dragHandlers } = useBottomSheetPull({
    isOpen: isExpanded,
    onDismiss: () => setExpanded(false),
  });

  const modalNode =
    isExpanded && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end md:items-center justify-center md:p-6 bg-slate-900/50 dark:bg-black/65 md:backdrop-blur-xs"
            onClick={() => setExpanded(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              style={{
                ...(typeof window !== 'undefined' && window.innerWidth < 768
                  ? sheetStyle
                  : {
                      transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
                    }),
              }}
              onClick={(e) => e.stopPropagation()}
              className="liquid-glass-elevated w-full md:w-[min(92vw,1100px)] max-h-[88vh] md:max-h-[84vh] rounded-t-[28px] md:rounded-[28px] flex flex-col overflow-hidden liquid-sheet-enter"
            >
              <MobileSheetDragBar
                dragHandlers={dragHandlers}
                onDismiss={() => setExpanded(false)}
              />

              {/* Modal Header (Draggable on Desktop) */}
              <div
                onPointerDown={handleDesktopHeaderPointerDown}
                onDoubleClick={() => setDragOffset({ x: 0, y: 0 })}
                className="px-4 sm:px-6 py-3 sm:py-3.5 border-b border-slate-200/70 dark:border-white/12 flex items-center justify-between gap-3 shrink-0 md:cursor-grab md:active:cursor-grabbing select-none"
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  {icon && (
                    <span className="shrink-0 text-[#0071E3] dark:text-[#38BDF8]">{icon}</span>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {modalTitle || title}
                      </h3>
                      {countBadge}
                    </div>
                    {(modalSubtitle || subtitle) && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {modalSubtitle || subtitle}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <span
                    className="hidden md:inline-flex items-center gap-1 text-[10px] text-slate-400 dark:text-slate-400 mr-1"
                    title="Drag header to reposition · Double-click to center"
                  >
                    <GripHorizontal className="w-3.5 h-3.5" />
                  </span>
                  {headerActions}
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium"
                    title="Minimize back to grid"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Minimize</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setExpanded(false)}
                    className="p-1.5 rounded-full text-slate-400 dark:text-slate-300 hover:text-slate-700 dark:hover:text-white hover:bg-white/25 dark:hover:bg-white/10"
                    aria-label="Close expanded window"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {(expandedToolbar || toolbar) && (
                <div className="px-4 sm:px-6 py-2.5 border-b border-slate-200/60 dark:border-white/10 shrink-0">
                  {expandedToolbar || toolbar}
                </div>
              )}

              <div className="glass-scroll-window flex-1 min-h-0 p-4 sm:p-5">
                {renderExpanded ? renderExpanded() : children}
              </div>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <section className={`liquid-glass rounded-[28px] overflow-hidden flex flex-col min-w-0 max-w-full ${className}`}>
        {/* Sticky Card Header inside card */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200/70 dark:border-white/12 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0 flex items-center gap-2">
            {icon && <span className="shrink-0 text-[#0071E3] dark:text-[#38BDF8]">{icon}</span>}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {title}
                </h2>
                {countBadge}
              </div>
              {subtitle && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                  {subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {headerActions}
            <button
              type="button"
              onClick={() => setExpanded(true)}
              className="btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium"
              title={expandLabel}
              aria-label={expandLabel}
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Expand</span>
            </button>
          </div>
        </div>

        {toolbar && (
          <div className="px-4 sm:px-5 py-2.5 border-b border-slate-200/60 dark:border-white/10 shrink-0">
            {toolbar}
          </div>
        )}

        {/* Compact Bounded Scroll Window */}
        <div className={`glass-scroll-window ${maxHeightClass} ${bodyClassName}`}>{children}</div>

        {footer && (
          <div className="px-4 sm:px-5 py-2 border-t border-slate-200/60 dark:border-white/10 shrink-0 flex items-center justify-between gap-2 text-[11px]">
            {footer}
          </div>
        )}
      </section>

      {modalNode}
    </>
  );
}

interface WindowPaginationFooterProps {
  shownCount: number;
  totalCount: number;
  step?: number;
  onShowMore: () => void;
  onShowAll?: () => void;
  itemLabel?: string;
}

export function WindowPaginationFooter({
  shownCount,
  totalCount,
  step = 25,
  onShowMore,
  onShowAll,
  itemLabel = 'records',
}: WindowPaginationFooterProps) {
  if (totalCount === 0) return null;
  const remaining = Math.max(0, totalCount - shownCount);

  return (
    <div className="w-full flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
      <span className="tabular-nums">
        Showing <strong className="text-slate-800 dark:text-slate-200">{shownCount}</strong> of{' '}
        <strong className="text-slate-800 dark:text-slate-200">{totalCount}</strong> {itemLabel}
      </span>
      {remaining > 0 && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onShowMore}
            className="btn-secondary px-2.5 py-1 text-[11px] font-medium"
          >
            Show +{Math.min(step, remaining)} More
          </button>
          {onShowAll && remaining > step && (
            <button
              type="button"
              onClick={onShowAll}
              className="px-2 py-1 text-[11px] font-medium text-[#0071E3] dark:text-[#38BDF8] hover:underline"
            >
              Show All ({totalCount})
            </button>
          )}
        </div>
      )}
    </div>
  );
}

