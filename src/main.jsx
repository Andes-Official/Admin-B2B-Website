import React, { StrictMode, Component } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import { isChunkLoadError, triggerSafeReload } from './utils/lazyWithRetry.js'
import { initPwa } from './utils/pwa.js'
import { prefetchRouteForCurrentPath } from './utils/routePrefetch.js'

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  triggerSafeReload();
});

initPwa();
prefetchRouteForCurrentPath();

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("Application Error Boundary caught error:", error, errorInfo);
    if (isChunkLoadError(error)) {
      triggerSafeReload();
    }
  }

  render() {
    if (this.state.hasError) {
      const updating = isChunkLoadError(this.state.error);
      if (updating) {
        return (
          <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg-canvas, #f5f5f7)", padding: "20px", fontFamily: "system-ui, sans-serif" }}>
            <div style={{ maxWidth: "460px", width: "100%", background: "var(--bg-surface, #ffffff)", padding: "32px", borderRadius: "16px", boxShadow: "var(--shadow-sm, 0 10px 25px rgba(0,0,0,0.06))", border: "1px solid var(--border-hairline, rgba(9,9,11,0.08))", textAlign: "center" }}>
              <h2 style={{ margin: "0 0 8px 0", color: "var(--text-primary, #09090b)", fontSize: "20px", fontWeight: "700" }}>Updating to latest version...</h2>
              <p style={{ margin: "0 0 20px 0", color: "var(--text-secondary, #52525b)", fontSize: "13.5px", lineHeight: 1.5 }}>
                A new version of the Andes Admin Portal just went live. Your login session is safe.
              </p>
              <button
                onClick={() => window.location.reload()}
                style={{ padding: "10px 22px", background: "var(--accent, #2589f5)", color: "#ffffff", border: "none", borderRadius: "10px", fontSize: "13px", fontWeight: "600", cursor: "pointer" }}
              >
                Refresh Now
              </button>
            </div>
          </div>
        );
      }
      return (
        <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg-canvas, #f5f5f7)", padding: "20px", fontFamily: "system-ui, sans-serif" }}>
          <div style={{ maxWidth: "550px", width: "100%", background: "var(--bg-surface, #ffffff)", padding: "32px", borderRadius: "16px", boxShadow: "var(--shadow-sm, 0 10px 25px rgba(0,0,0,0.05))", border: "1px solid var(--border-hairline, rgba(9,9,11,0.08))" }}>
            <h2 style={{ margin: "0 0 8px 0", color: "var(--sem-rose-fg, #e11d48)", fontSize: "20px", fontWeight: "700" }}>Application Error</h2>
            <p style={{ margin: "0 0 16px 0", color: "var(--text-secondary, #52525b)", fontSize: "14px" }}>
              Something caused a rendering failure. Details below:
            </p>
            <pre style={{ background: "var(--bg-surface-2, #f0f0f3)", border: "1px solid var(--border-hairline, rgba(9,9,11,0.08))", padding: "14px", borderRadius: "10px", color: "var(--text-primary, #09090b)", fontSize: "12px", overflowX: "auto", whiteSpace: "pre-wrap" }}>
              {this.state.error?.toString()}
            </pre>
            <div style={{ marginTop: "20px", display: "flex", gap: "10px", flexWrap: "wrap" }}>
              <button
                onClick={() => {
                  this.setState({ hasError: false, error: null });
                  window.location.reload();
                }}
                style={{ padding: "10px 20px", background: "var(--accent, #2589f5)", color: "#ffffff", border: "none", borderRadius: "10px", fontSize: "13px", fontWeight: "600", cursor: "pointer" }}
              >
                Reload Application
              </button>
              <button
                onClick={() => {
                  sessionStorage.clear();
                  window.location.href = "/login";
                }}
                style={{ padding: "10px 20px", background: "var(--bg-surface-2, #f0f0f3)", color: "var(--text-primary, #09090b)", border: "1px solid var(--border-strong, rgba(9,9,11,0.16))", borderRadius: "10px", fontSize: "13px", fontWeight: "600", cursor: "pointer" }}
              >
                Reset Session & Go to Login
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
