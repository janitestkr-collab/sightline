import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ResetIcon, ShieldIcon } from './Icons';

export interface AppErrorBoundaryProps {
  children: ReactNode;
  onReset?: () => void;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/**
 * Matte root React ErrorBoundary protecting <App /> from uncaught render/lifecycle faults.
 * Offers 1-click Reset View recovery or full page reload with zero bright white flash.
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    const raw = typeof error?.message === 'string' ? error.message.trim() : '';
    return {
      hasError: true,
      errorMessage: raw ? raw.slice(0, 220) : 'An unexpected display error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (typeof console !== 'undefined' && typeof console.error === 'function') {
      console.error('[Sightline ErrorBoundary]', error, info.componentStack);
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
    this.props.onReset?.();
  };

  private handleReload = () => {
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="app-error-boundary"
        data-testid="app-error-boundary"
        role="alert"
        aria-live="assertive"
      >
        <div className="app-error-card">
          <div className="app-error-header">
            <span className="accent-icon-dark" aria-hidden="true">
              <ShieldIcon size={22} />
            </span>
            <h1 className="app-error-title">Sightline Display Recovery</h1>
          </div>
          <p className="app-error-body">
            The spatial stage encountered an unexpected interface fault and paused safely without
            consuming live session credits.
          </p>
          <p className="app-error-detail">{this.state.errorMessage}</p>
          <div className="app-error-actions">
            <button
              type="button"
              className="btn-primary-pill"
              onClick={this.handleReset}
            >
              <ResetIcon size={16} />
              <span>Reset View</span>
            </button>
            <button
              type="button"
              className="btn-outline-pill"
              onClick={this.handleReload}
            >
              <span>Reload Studio</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
