import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected application error',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('Rinse UI ErrorBoundary caught error:', error, info.componentStack);
  }

  handleResetAndReload = () => {
    try {
      window.sessionStorage.clear();
    } catch {
      // ignore blocked storage
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-4 text-[#0F172A] dark:text-[#F8FAFC]">
          <div className="w-full max-w-md rounded-3xl liquid-glass-elevated p-5 space-y-4">
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">Rinse encountered a display error</h1>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              The interface hit an unexpected error instead of loading cleanly. Reloading or resetting the workstation session usually resolves this immediately.
            </p>
            <div className="p-3 rounded-xl bg-red-500/12 border border-red-500/30 text-xs font-mono text-red-700 dark:text-rose-300 break-words">
              {this.state.message}
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="btn-primary px-4 py-2 text-xs font-semibold rounded-xl"
              >
                Reload Page
              </button>
              <button
                type="button"
                onClick={this.handleResetAndReload}
                className="btn-secondary px-4 py-2 text-xs font-medium rounded-xl"
              >
                Reset Session &amp; Reload
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
