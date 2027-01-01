import React, { Component } from 'react';
import { FiAlertTriangle, FiCheck, FiChevronDown, FiChevronUp, FiCopy, FiHome, FiRefreshCw } from 'react-icons/fi';
import { inferErrorCode } from '../../utils/consoleErrors';
import { classifyError } from '../../utils/errorGuidance';

/**
 * SectionErrorBoundary — isolates errors within specific views, routes, or drawers
 * so an uncaught error never blank-screens the portal. Theme-safe for both light and dark modes.
 */
export default class SectionErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null, showDetails: false, copied: false };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error, showDetails: false, copied: false };
  }

  componentDidCatch(error, errorInfo) {
    console.error(`[SectionErrorBoundary] Error in section "${this.props.section || 'view'}":`, error, errorInfo);
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false, error: null, showDetails: false, copied: false });
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, showDetails: false, copied: false });
  };

  handleGoHome = () => {
    this.setState({ hasError: false, error: null, showDetails: false, copied: false });
    if (typeof this.props.onGoHome === 'function') {
      this.props.onGoHome();
      return;
    }
    if (typeof window !== 'undefined') {
      window.location.assign('/admin');
    }
  };

  handleCopyDetails = async (code, raw) => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          {
            code,
            section: this.props.section || 'view',
            raw,
            stack: String(this.state.error?.stack || '').slice(0, 1200) || undefined,
            timestamp: new Date().toISOString(),
          },
          null,
          2,
        ),
      );
      this.setState({ copied: true });
      window.setTimeout(() => this.setState({ copied: false }), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  render() {
    if (this.state.hasError) {
      const label = this.props.section || 'This section';
      const errorCode = inferErrorCode(this.state.error);
      const info = classifyError(this.state.error, label);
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
          <div className="mb-1 flex flex-wrap items-center justify-center gap-2">
            <h3 className="text-[15px] font-bold text-[var(--text-primary)]">
              {this.props.title || info.title || 'This section could not be displayed'}
            </h3>
            <span
              className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
              style={{
                backgroundColor: 'var(--sem-rose-bg)',
                color: 'var(--sem-rose-fg)',
              }}
            >
              {errorCode}
            </span>
          </div>
          <p className="mx-auto mb-4 max-w-md text-[12px] font-medium leading-relaxed text-[var(--text-secondary)]">
            {info.explanation || 'An unexpected rendering error occurred. Your other sections and data are unaffected.'}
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
            <button
              type="button"
              onClick={() => this.setState((s) => ({ showDetails: !s.showDetails }))}
              className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-2 text-[11.5px] font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              Technical details {this.state.showDetails ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />}
            </button>
          </div>
          {this.state.showDetails && (
            <div className="mx-auto mt-3 max-w-md rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3 text-left">
              <div className="mb-1.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => this.handleCopyDetails(errorCode, info.raw || String(this.state.error || ''))}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-primary)]"
                >
                  {this.state.copied ? <FiCheck size={10} /> : <FiCopy size={10} />}
                  {this.state.copied ? 'Copied' : 'Copy JSON'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-[10.5px] text-[var(--text-secondary)]">
                {info.raw || String(this.state.error || '')}
              </pre>
            </div>
          )}
        </div>
      );
    }

    return this.props.children;
  }
}
