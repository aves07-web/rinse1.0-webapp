import { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ScreenErrorBoundaryProps {
  resetKey: string;
  screenLabel?: string;
  onRetry?: () => void;
  children: ReactNode;
}

interface ScreenErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ScreenErrorBoundary extends Component<
  ScreenErrorBoundaryProps,
  ScreenErrorBoundaryState
> {
  state: ScreenErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): ScreenErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unable to load this screen.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[Rinse] Screen failed to load:', error, info?.componentStack);
  }

  componentDidUpdate(prevProps: ScreenErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  private handleRetry = (): void => {
    this.props.onRetry?.();
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="my-6 max-w-lg mx-auto rounded-2xl liquid-glass border border-rose-300/60 dark:border-rose-500/35 p-5 sm:p-6 text-center space-y-3"
      >
        <div className="mx-auto w-10 h-10 rounded-full bg-rose-500/12 text-rose-600 dark:text-rose-400 flex items-center justify-center">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div className="space-y-1">
          <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100">
            Could not load {this.props.screenLabel || 'this screen'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Your other screens and any unsaved edits are still safe. Check your connection and try
            loading this screen again.
          </p>
        </div>
        <button
          type="button"
          onClick={this.handleRetry}
          className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 rounded-xl btn-primary text-xs font-semibold"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Retry
        </button>
      </div>
    );
  }
}
