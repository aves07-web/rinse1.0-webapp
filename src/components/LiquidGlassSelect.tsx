import React, {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';

export interface LiquidSelectOption {
  value: string;
  label: string;
  disabled?: boolean;
  group?: string;
}

export interface LiquidGlassSelectProps {
  value?: string | number;
  defaultValue?: string | number;
  onChange?: (e: React.ChangeEvent<HTMLSelectElement>) => void;
  disabled?: boolean;
  required?: boolean;
  id?: string;
  name?: string;
  className?: string;
  title?: string;
  'aria-label'?: string;
  placeholder?: string;
  searchable?: boolean;
  children?: React.ReactNode;
}

function extractText(node: React.ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractText).join('');
  if (isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractText(node.props.children);
  }
  return '';
}

function parseSelectChildren(children: React.ReactNode): LiquidSelectOption[] {
  const result: LiquidSelectOption[] = [];

  const visit = (nodes: React.ReactNode, groupLabel?: string) => {
    Children.forEach(nodes, (child) => {
      if (!isValidElement(child)) return;
      if (child.type === React.Fragment) {
        visit((child.props as { children?: React.ReactNode }).children, groupLabel);
        return;
      }
      if (child.type === 'optgroup') {
        const props = child.props as { label?: string; children?: React.ReactNode };
        visit(props.children, props.label);
        return;
      }
      if (child.type === 'option') {
        const props = child.props as {
          value?: string | number;
          disabled?: boolean;
          children?: React.ReactNode;
        };
        const label = extractText(props.children).trim();
        const val =
          props.value !== undefined && props.value !== null
            ? String(props.value)
            : label;
        result.push({
          value: val,
          label: label || val,
          disabled: Boolean(props.disabled),
          group: groupLabel,
        });
      }
    });
  };

  visit(children);
  return result;
}

function splitTriggerClasses(rawClass = ''): { wrapperClass: string; buttonClass: string } {
  const tokens = rawClass.split(/\s+/).filter(Boolean);
  const wrapperTokens: string[] = [];
  const buttonTokens: string[] = [];
  let hasExplicitWidth = false;

  for (const token of tokens) {
    if (
      token.startsWith('bg-') ||
      token.startsWith('dark:bg-') ||
      token.startsWith('border-') ||
      token.startsWith('dark:border-') ||
      token === 'border'
    ) {
      continue;
    }
    if (
      /^(?:sm:|md:|lg:|xl:)?(?:w-|min-w-|max-w-|flex-1|flex-none|shrink|grow)/.test(token)
    ) {
      if (/^(?:sm:|md:|lg:|xl:)?w-/.test(token)) hasExplicitWidth = true;
      wrapperTokens.push(token);
      continue;
    }
    buttonTokens.push(token);
  }

  if (!hasExplicitWidth) {
    wrapperTokens.unshift('w-full');
  }

  return {
    wrapperClass: wrapperTokens.join(' '),
    buttonClass: buttonTokens.join(' '),
  };
}

export function LiquidGlassSelect({
  value,
  defaultValue,
  onChange,
  disabled = false,
  required = false,
  id,
  name,
  className = '',
  title,
  'aria-label': ariaLabel,
  placeholder = 'Select...',
  searchable,
  children,
}: LiquidGlassSelectProps) {
  const options = useMemo(() => parseSelectChildren(children), [children]);
  const [internalVal, setInternalVal] = useState<string>(() => {
    if (value !== undefined) return String(value);
    if (defaultValue !== undefined) return String(defaultValue);
    return options[0]?.value ?? '';
  });

  const currentValue = value !== undefined ? String(value) : internalVal;
  const selectedOption = useMemo(
    () => options.find((o) => o.value === currentValue) || null,
    [options, currentValue]
  );

  const [open, setOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [menuPosition, setMenuPosition] = useState<{
    top: number;
    left: number;
    width: number;
    maxHeight: number;
    placement: 'bottom' | 'top';
  } | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const showSearch = searchable ?? options.length > 6;

  const filteredOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.group && opt.group.toLowerCase().includes(q))
    );
  }, [options, searchQuery]);

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn || typeof window === 'undefined') return;
    const rect = btn.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const spaceBelow = viewportH - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const placement: 'bottom' | 'top' =
      spaceBelow < 210 && spaceAbove > spaceBelow ? 'top' : 'bottom';
    const maxHeight = Math.max(150, Math.min(310, placement === 'bottom' ? spaceBelow : spaceAbove));
    const width = Math.max(rect.width, 196);
    const left = Math.max(12, Math.min(rect.left, viewportW - width - 12));
    const top = placement === 'bottom' ? rect.bottom + 6 : rect.top - 6;

    setMenuPosition({
      top,
      left,
      width: Math.min(width, viewportW - 24),
      maxHeight,
      placement,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
  }, [open, updatePosition, filteredOptions.length]);

  useEffect(() => {
    if (!open) return;
    const onResizeOrScroll = () => updatePosition();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) {
      setSearchQuery('');
      setHighlightedIdx(-1);
      return;
    }
    const idx = filteredOptions.findIndex((o) => o.value === currentValue && !o.disabled);
    setHighlightedIdx(idx >= 0 ? idx : filteredOptions.findIndex((o) => !o.disabled));
    if (showSearch) {
      window.setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [open, showSearch]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent | TouchEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const commitValue = useCallback(
    (nextVal: string) => {
      if (value === undefined) {
        setInternalVal(nextVal);
      }
      if (onChange) {
        const syntheticEvent = {
          target: { value: nextVal, name: name || '' },
          currentTarget: { value: nextVal, name: name || '' },
        } as unknown as React.ChangeEvent<HTMLSelectElement>;
        onChange(syntheticEvent);
      }
      setOpen(false);
      triggerRef.current?.focus();
    },
    [value, onChange, name]
  );

  const handleMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filteredOptions.length === 0) return;
      let next = highlightedIdx;
      for (let i = 0; i < filteredOptions.length; i += 1) {
        next = (next + 1) % filteredOptions.length;
        if (!filteredOptions[next]?.disabled) {
          setHighlightedIdx(next);
          break;
        }
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filteredOptions.length === 0) return;
      let next = highlightedIdx < 0 ? 0 : highlightedIdx;
      for (let i = 0; i < filteredOptions.length; i += 1) {
        next = (next - 1 + filteredOptions.length) % filteredOptions.length;
        if (!filteredOptions[next]?.disabled) {
          setHighlightedIdx(next);
          break;
        }
      }
    } else if (e.key === 'Enter') {
      if (open && highlightedIdx >= 0 && filteredOptions[highlightedIdx] && !filteredOptions[highlightedIdx].disabled) {
        e.preventDefault();
        commitValue(filteredOptions[highlightedIdx].value);
      }
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  const { wrapperClass, buttonClass } = splitTriggerClasses(className);
  const groupedSections = useMemo(() => {
    const groups: Array<{ label?: string; items: Array<{ opt: LiquidSelectOption; flatIdx: number }> }> = [];
    filteredOptions.forEach((opt, flatIdx) => {
      const last = groups[groups.length - 1];
      if (!last || last.label !== opt.group) {
        groups.push({ label: opt.group, items: [{ opt, flatIdx }] });
      } else {
        last.items.push({ opt, flatIdx });
      }
    });
    return groups;
  }, [filteredOptions]);

  return (
    <div className={`relative inline-flex min-w-0 ${wrapperClass}`}>
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={currentValue}
          onChange={() => {}}
          className="sr-only pointer-events-none"
        />
      )}

      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        title={title || selectedOption?.label || placeholder}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            if (!disabled) setOpen(true);
            return;
          }
          if (open) handleMenuKeyDown(e);
        }}
        className={`liquid-glass-subtle flex items-center justify-between gap-2 text-left text-slate-900 dark:text-slate-100 rounded-xl px-3 py-2 min-h-[38px] w-full min-w-0 hover:border-[#1677E8]/60 dark:hover:border-sky-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1677E8] dark:focus-visible:ring-sky-400 disabled:opacity-50 disabled:cursor-not-allowed ${
          open ? 'ring-2 ring-[#1677E8]/35 dark:ring-sky-400/35' : ''
        } ${buttonClass}`}
      >
        <span className={`truncate min-w-0 flex-1 ${!selectedOption ? 'text-slate-500 dark:text-slate-400' : ''}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 text-slate-500 dark:text-slate-300 transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            open ? 'rotate-180 text-[#1677E8] dark:text-sky-400' : ''
          }`}
        />
      </button>

      {open &&
        menuPosition &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            role="listbox"
            data-placement={menuPosition.placement}
            onKeyDown={handleMenuKeyDown}
            style={{
              position: 'fixed',
              left: `${menuPosition.left}px`,
              width: `${menuPosition.width}px`,
              top: menuPosition.placement === 'bottom' ? `${menuPosition.top}px` : undefined,
              bottom:
                menuPosition.placement === 'top'
                  ? `${window.innerHeight - menuPosition.top}px`
                  : undefined,
              zIndex: 130,
            }}
            className="no-print glass-dropdown-menu liquid-glass-popover rounded-2xl overflow-hidden"
          >
            {showSearch && (
              <div className="p-2 border-b border-white/25 dark:border-white/12 flex items-center gap-2">
                <Search className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                <input
                  ref={searchInputRef}
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setHighlightedIdx(0);
                  }}
                  placeholder="Filter options..."
                  className="bg-transparent flex-1 min-w-0 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none border-none shadow-none p-0"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="w-5 h-5 rounded-md flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                    aria-label="Clear filter"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            )}

            <div
              className="overflow-y-auto p-1.5 space-y-0.5"
              style={{ maxHeight: `${menuPosition.maxHeight}px` }}
            >
              {filteredOptions.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  No matching options
                </div>
              ) : (
                groupedSections.map((group, gIdx) => (
                  <div key={`${group.label || 'default'}-${gIdx}`} className="space-y-0.5">
                    {group.label && (
                      <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        {group.label}
                      </div>
                    )}
                    {group.items.map(({ opt, flatIdx }) => {
                      const isSelected = opt.value === currentValue;
                      const isHighlighted = flatIdx === highlightedIdx;
                      return (
                        <button
                          key={`${opt.value}-${flatIdx}`}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          disabled={opt.disabled}
                          onMouseEnter={() => setHighlightedIdx(flatIdx)}
                          onClick={() => {
                            if (!opt.disabled) commitValue(opt.value);
                          }}
                          className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 min-h-[36px] rounded-xl text-left text-xs transition-colors ${
                            opt.disabled
                              ? 'opacity-45 cursor-not-allowed text-slate-400'
                              : isSelected
                                ? 'bg-[#1677E8]/15 dark:bg-sky-500/20 text-[#0d62ca] dark:text-sky-300 font-semibold'
                                : isHighlighted
                                  ? 'bg-white/40 dark:bg-white/10 text-slate-900 dark:text-white'
                                  : 'text-slate-800 dark:text-slate-200 hover:bg-white/35 dark:hover:bg-white/10'
                          }`}
                        >
                          <span className="truncate leading-snug">{opt.label}</span>
                          {isSelected && (
                            <Check className="w-3.5 h-3.5 shrink-0 text-[#1677E8] dark:text-sky-300" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
