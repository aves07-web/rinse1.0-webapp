import { Moon, Sun } from 'lucide-react';

export type ColorScheme = 'light' | 'dark';

export const COLOR_SCHEME_STORAGE_KEY = 'rinse_color_scheme';

export function getInitialColorScheme(): ColorScheme {
  try {
    if (
      typeof document !== 'undefined' &&
      (document.documentElement.classList.contains('dark') ||
        document.documentElement.getAttribute('data-theme') === 'dark')
    ) {
      return 'dark';
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      const saved = window.localStorage.getItem(COLOR_SCHEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    }
  } catch {
    // ignore storage access issues
  }
  return 'light';
}

export function applyColorScheme(scheme: ColorScheme): void {
  try {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', scheme === 'dark');
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(COLOR_SCHEME_STORAGE_KEY, scheme);
    }
  } catch {
    // ignore storage access issues
  }
}

interface ThemeToggleSwitchProps {
  scheme: ColorScheme;
  onToggle: () => void;
}

export function ThemeToggleSwitch({ scheme, onToggle }: ThemeToggleSwitchProps) {
  const isDark = scheme === 'dark';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      onClick={onToggle}
      className="relative inline-flex items-center justify-between h-11 min-w-[44px] sm:w-[70px] px-1.5 rounded-full liquid-glass-subtle border border-slate-200/80 dark:border-white/15 active:scale-[0.97] transition-[transform,background-color,border-color,color,box-shadow] duration-200 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0071E3]"
    >
      {/* Mobile single icon, Desktop dual Sun/Moon track */}
      <span className="sm:hidden flex items-center justify-center w-8 h-8 rounded-full text-amber-500 dark:text-sky-300">
        {isDark ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
      </span>

      <span className="hidden sm:flex items-center justify-between w-full relative px-0.5">
        {/* Sliding glass thumb */}
        <span
          aria-hidden="true"
          className={`absolute top-1/2 -translate-y-1/2 left-0 w-7 h-7 rounded-full shadow-sm transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isDark
              ? 'translate-x-[28px] bg-slate-800/95 border border-white/20 shadow-[0_2px_10px_rgba(56,189,248,0.28)]'
              : 'translate-x-0 bg-white border border-amber-200/80 shadow-[0_2px_10px_rgba(245,158,11,0.25)]'
          }`}
        />
        <span
          className={`relative z-10 w-7 h-7 flex items-center justify-center transition-colors duration-200 ${
            !isDark ? 'text-amber-500' : 'text-slate-400 dark:text-slate-400'
          }`}
        >
          <Sun className="w-3.5 h-3.5" />
        </span>
        <span
          className={`relative z-10 w-7 h-7 flex items-center justify-center transition-colors duration-200 ${
            isDark ? 'text-sky-300' : 'text-slate-400'
          }`}
        >
          <Moon className="w-3.5 h-3.5" />
        </span>
      </span>
    </button>
  );
}
