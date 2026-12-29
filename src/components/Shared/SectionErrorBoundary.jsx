import React, { Component } from 'react';
import { FiAlertTriangle, FiHome, FiRefreshCw } from 'react-icons/fi';

/**
 * SectionErrorBoundary — isolates errors within specific views, routes, or drawers
 * so an uncaught error never blank-screens the portal. Theme-safe for both light and dark modes.
 */
export default class SectionErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error(`[SectionErrorBoundary] Error in section "${this.props.section || 'view'}":`, error, errorInfo);
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, error: null });
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  handleGoHome = () => {
    this.setState({ hasError: false, error: null });
    if (typeof this.props.onGoHome === 'function') {
      this.props.onGoHome();
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.assign('/admin');
    }
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="console-font mx-auto my-4 max-w-xl rounded-2xl border p-6 text-center shadow-[var(--shadow-xs)]"
          style={{
            borderColor: 'var(--sem-rose-bd)',
            backgroundColor: 'var(--bg-surface)',
            color: 'var(--text-primary)',
          }}
        >
          <div
            className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-full"
            style={{
              backgroundColor: 'var(--sem-rose-bg)',
              color: 'var(--sem-rose-fg)',
            }}
          >
            <FiAlertTriangle size={20} aria-hidden="true" />
          </div>
          <h3 className="mb-1 text-[15px] font-bold text-[var(--text-primary)]">
            {this.props.title || 'This section could not be displayed'}
          </h3>
          <p className="mx-auto mb-4 max-w-md text-[12px] font-medium leading-relaxed text-[var(--text-secondary)]">
            {this.state.error?.message || 'An unexpected rendering error occurred. Your other sections and data are unaffected.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 py-2 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
            >
              <FiRefreshCw size={12} aria-hidden="true" />
              Try Again
            </button>
            <button
              type="button"
              onClick={this.handleGoHome}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3.5 py-2 text-[12px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
            >
              <FiHome size={12} aria-hidden="true" />
              Go to Overview
            </button>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3.5 py-2 text-[12px] font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              Reload Page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
