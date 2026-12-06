import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SlidingTabOption<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  count?: number;
}

interface SlidingTabsProps<T extends string> {
  options: Array<SlidingTabOption<T>>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
  ariaLabel?: string;
}

export function SlidingTabs<T extends string>({
  options,
  value,
  onChange,
  className = '',
  ariaLabel = 'Tabs',
}: SlidingTabsProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const [indicator, setIndicator] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    ready: boolean;
  }>({
    left: 0,
    top: 4,
    width: 0,
    height: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const activeBtn = btnRefs.current.get(value);
    const container = containerRef.current;
    if (!activeBtn || !container) return;
    setIndicator({
      left: activeBtn.offsetLeft,
      top: activeBtn.offsetTop,
      width: activeBtn.offsetWidth,
      height: activeBtn.offsetHeight,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      className={`relative inline-flex flex-wrap items-center gap-1 p-1 rounded-[10px] bg-[#F1F5F9] dark:bg-white/[0.04] border border-[#E5EAF0] dark:border-white/12 max-w-full ${className}`}
    >
      {indicator.ready && indicator.width > 0 && (
        <span
          aria-hidden="true"
          className="sliding-tab-indicator pointer-events-none absolute top-0 left-0 rounded-[8px] bg-white dark:bg-[#1a2234] border border-[#E5EAF0] dark:border-white/15 shadow-[0_1px_2px_rgba(23,32,51,0.06)]"
          style={{
            width: `${indicator.width}px`,
            height: `${indicator.height}px`,
            transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
          }}
        />
      )}
      {options.map((opt) => {
        const isActive = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              if (el) btnRefs.current.set(opt.id, el);
              else btnRefs.current.delete(opt.id);
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 inline-flex items-center gap-1.5 min-h-[32px] px-2.5 py-1 text-xs font-medium rounded-[8px] transition-colors duration-150 whitespace-nowrap shrink-0 active:scale-[0.98] ${
              isActive
                ? 'text-[#172033] dark:text-white'
                : 'text-[#718096] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                ({opt.count})
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
