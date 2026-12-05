import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error';

export interface ToastItem {
  id: string;
  message: string;
  variant?: ToastVariant;
  exiting?: boolean;
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="no-print fixed top-20 right-4 sm:right-8 z-[60] flex flex-col items-end gap-2 max-w-[calc(100vw-2rem)] sm:max-w-sm pointer-events-none"
    >
      {toasts.map((toast) => {
        const variant = toast.variant || 'success';
        const borderClass =
          variant === 'error'
            ? 'border-rose-400/60 dark:border-rose-400/40'
            : variant === 'warning'
            ? 'border-amber-400/60 dark:border-amber-400/40'
            : variant === 'info'
            ? 'border-sky-400/60 dark:border-sky-400/40'
            : 'border-emerald-400/60 dark:border-emerald-400/40';
        return (
          <div
            key={toast.id}
            role="status"
            data-exiting={toast.exiting ? 'true' : 'false'}
            className={`toast-stack-item pointer-events-auto w-full px-3.5 py-2.5 rounded-2xl liquid-glass-elevated border text-xs font-medium text-slate-800 dark:text-slate-100 flex items-center gap-2.5 ${borderClass}`}
          >
            {variant === 'error' ? (
              <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : variant === 'warning' ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : variant === 'info' ? (
              <Info className="w-4 h-4 text-[#0071E3] dark:text-sky-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <span className="flex-1 leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss notification"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-900/5 dark:hover:bg-[#1a2234] transition-colors shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
