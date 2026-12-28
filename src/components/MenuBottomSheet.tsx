import { useEffect } from 'react';
import { LogOut, Search, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { NavSection, UserAccount } from '../types/erp';
import { useBottomSheetPull } from '../hooks/useBottomSheetPull';
import { MobileSheetDragBar } from './MobileSheetDragBar';

export interface NavMenuItem {
  id: NavSection;
  label: string;
  icon: LucideIcon;
  iconColor: string;
  group: 'operations' | 'finance' | 'system';
}

interface MenuBottomSheetProps {
  open: boolean;
  activeSection: NavSection;
  currentUser: UserAccount;
  companyName: string;
  items: NavMenuItem[];
  onClose: () => void;
  onSelectSection: (section: NavSection) => void;
  onOpenSearch: () => void;
  onLogout: () => void;
}

const GROUP_META: Array<{ key: NavMenuItem['group']; title: string }> = [
  { key: 'operations', title: 'Operations & Workspace' },
  { key: 'finance', title: 'Reports, Finance & Team' },
  { key: 'system', title: 'System & Security' },
];

export function MenuBottomSheet({
  open,
  activeSection,
  currentUser,
  companyName,
  items,
  onClose,
  onSelectSection,
  onOpenSearch,
  onLogout,
}: MenuBottomSheetProps) {
  const pull = useBottomSheetPull({ isOpen: open, onDismiss: onClose });

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace Menu and Reports"
    >
      {/* Dimmed Glass Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/35 dark:bg-black/60 md:backdrop-blur-[3px] transition-opacity"
        onClick={onClose}
      />

      {/* Slide-Up Crystal Bottom Sheet with Mobile Pull-to-Dismiss */}
      <div
        onClick={(e) => e.stopPropagation()}
        style={pull.sheetStyle}
        className="liquid-sheet-enter liquid-glass-dock relative z-10 w-full sm:max-w-[540px] max-h-[85vh] overflow-y-auto rounded-t-[28px] sm:rounded-[28px] pb-[calc(18px+env(safe-area-inset-bottom,0px))]"
      >
        <MobileSheetDragBar dragHandlers={pull.dragHandlers} onDismiss={onClose} />

        {/* Sheet Header */}
        <div className="px-5 pt-2 sm:pt-4 pb-3.5 border-b border-slate-200/60 dark:border-white/12 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-bold tracking-tight text-slate-900 dark:text-slate-100 truncate">
              {companyName || 'Rinse'} · Workspace Menu
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {currentUser.displayName} · {currentUser.role}{' '}
              <span className="font-mono text-[11px] opacity-80">({currentUser.id})</span>
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenSearch();
              }}
              className="inline-flex items-center justify-center w-11 h-11 rounded-2xl liquid-glass-subtle text-slate-700 dark:text-slate-200 hover:text-[#0071E3] dark:hover:text-sky-300 active:scale-[0.96] transition-[transform,background-color,border-color,color]"
              aria-label="Search orders, clients, tasks"
              title="Search (Ctrl+K)"
            >
              <Search className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center justify-center w-11 h-11 rounded-2xl liquid-glass-subtle text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white active:scale-[0.96] transition-[transform,background-color,border-color,color]"
              aria-label="Close menu"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Categorized Navigation Grid */}
        <div className="p-4 sm:p-5 space-y-5">
          {GROUP_META.map((group) => {
            const groupItems = items.filter((item) => item.group === group.key);
            if (groupItems.length === 0) return null;
            return (
              <section key={group.key} className="space-y-2.5">
                <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {group.title}
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {groupItems.map((item) => {
                    const Icon = item.icon;
                    const isActive = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onSelectSection(item.id);
                          onClose();
                        }}
                        className={`flex items-center gap-2.5 min-h-[48px] px-3.5 py-2.5 rounded-2xl text-left text-xs font-semibold transition-[transform,background-color,border-color,color,box-shadow] duration-150 active:scale-[0.97] border ${
                          isActive
                            ? 'bg-[#0071E3] text-white border-[#0071E3] shadow-[0_8px_20px_rgba(0,113,227,0.30)]'
                            : 'liquid-glass-subtle text-slate-800 dark:text-slate-100 hover:border-[#0071E3]/50 dark:hover:border-sky-400/40'
                        }`}
                      >
                        <span
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'liquid-glass-subtle'
                          }`}
                        >
                          <Icon className={`w-4 h-4 ${isActive ? 'text-white' : item.iconColor}`} />
                        </span>
                        <span className="leading-tight line-clamp-2">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            );
          })}

          {/* Account Switch / Sign Out Action */}
          <div className="pt-2 border-t border-slate-200/60 dark:border-white/12 flex items-center justify-between gap-3">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Tap any module to open immediately
            </span>
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-2xl bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-500/25 text-xs font-semibold active:scale-[0.97] transition-[transform,background-color,border-color,color,box-shadow]"
            >
              <LogOut className="w-3.5 h-3.5" />
              Switch Account
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
