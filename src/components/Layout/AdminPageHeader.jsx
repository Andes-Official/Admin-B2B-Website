import { memo } from "react";
import { FiEye, FiEyeOff, FiLock, FiMenu, FiMoon, FiSearch, FiSun } from "react-icons/fi";
import { useTheme } from "../../context/ThemeContext";
import { useStore } from "../../context/StoreContext";
import { useConsolePreferences } from "../../context/ConsolePreferencesContext";
import { useScreenLock } from "../../context/ScreenLockContext";
import { getShortcutLabels } from "../../utils/platformShortcuts";

const openCommandPalette = () => {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("andes:open-command-palette"));
  }
};

// Shared architectural hairline top bar across Admin pages.
// Pass `compact` on Overview so the hero revenue band starts right above the fold.
function AdminPageHeader({
  title,
  subtitle,
  actions,
  onMenuClick,
  hideStoreSwitcher = false,
  compact = false,
}) {
  const { isDark, toggleTheme } = useTheme();
  const { storeOptions, activeStoreId, setActiveStoreId } = useStore();
  const { showMetricFormulas, toggleMetricFormulas } = useConsolePreferences();
  const { isEnabled: isLockEnabled, lockNow } = useScreenLock();
  const shortcuts = getShortcutLabels();

  const optionLabel = (opt) => opt.shortLabel || opt.shortName || opt.label || opt.name || opt.id;

  return (
    <header className="w-full console-font">
      <div
        className="sticky top-0 z-30 flex h-12 items-center justify-between gap-2 border-b px-4 backdrop-blur-md lg:px-6"
        style={{
          backgroundColor: "var(--bg-topbar)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--surface-sheen)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {onMenuClick && (
            <button
              type="button"
              onClick={onMenuClick}
              aria-label="Open menu"
              className="console-btn-secondary inline-flex h-8 w-8 shrink-0 items-center justify-center p-0 lg:hidden"
            >
              <FiMenu size={16} />
            </button>
          )}
          <div className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
            <span className="hidden font-medium text-[var(--text-muted)] sm:inline">Andes</span>
            <span className="hidden text-[var(--text-subtle)] sm:inline">/</span>
            <span className="truncate font-semibold tracking-tight text-[var(--text-primary)]">
              {title || "Admin"}
            </span>
          </div>

          {!hideStoreSwitcher && Array.isArray(storeOptions) && storeOptions.length > 0 && (
            <div
              className="ml-2 hidden items-center gap-0.5 rounded-lg border p-0.5 sm:flex"
              style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-surface-2)" }}
              role="tablist"
              aria-label="Store filter"
            >
              {storeOptions.map((opt) => {
                const active = activeStoreId === opt.id;
                const soon = Boolean(opt.isComingSoon || opt.status === "coming_soon");
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveStoreId(opt.id)}
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-[3.5px] text-[11.5px] font-medium transition-all whitespace-nowrap ${
                      active
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)] dark:bg-[var(--bg-elevated)] dark:ring-white/10"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <span>{optionLabel(opt)}</span>
                    {soon && (
                      <span
                        className="rounded px-1 py-[1px] text-[9.5px] font-semibold uppercase tracking-[0.03em]"
                        style={{
                          backgroundColor: "var(--sem-amber-bg)",
                          color: "var(--sem-amber-fg)",
                        }}
                      >
                        15 Jan
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={openCommandPalette}
            className="inline-flex h-8 items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-muted)] shadow-[var(--shadow-xs)] transition-all hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            aria-label="Search or jump to page"
            title={`Search (${shortcuts.searchText})`}
          >
            <FiSearch size={13} className="shrink-0" />
            <span className="hidden md:inline">Search</span>
            <span className="hidden items-center gap-0.5 md:inline-flex">
              {shortcuts.searchKeys.map((key) => (
                <kbd
                  key={key}
                  className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border px-1 font-mono text-[10px] font-semibold leading-none"
                  style={{
                    borderColor: "var(--border-hairline)",
                    backgroundColor: "var(--bg-surface-2)",
                    color: "var(--text-muted)",
                  }}
                >
                  {key}
                </kbd>
              ))}
            </span>
          </button>

          <button
            type="button"
            onClick={toggleMetricFormulas}
            aria-label={showMetricFormulas ? "Hide calculation formulas for this session" : "Show calculation formulas for this session"}
            title={showMetricFormulas ? "Hide formula eyes (this session)" : "Show formula eyes (this session)"}
            aria-pressed={showMetricFormulas}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
              showMetricFormulas
                ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            }`}
          >
            {showMetricFormulas ? <FiEye size={13.5} /> : <FiEyeOff size={13.5} />}
          </button>

          {isLockEnabled && (
            <button
              type="button"
              onClick={() => lockNow("manual")}
              aria-label="Lock screen now"
              title={`Lock screen (${shortcuts.lockText})`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <FiLock size={13.5} />
            </button>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            title={isDark ? "Light mode" : "Dark mode"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            {isDark ? <FiSun size={13.5} /> : <FiMoon size={13.5} />}
          </button>

          {actions && <div className="flex items-center gap-1.5">{actions}</div>}
        </div>
      </div>

      {!hideStoreSwitcher && Array.isArray(storeOptions) && storeOptions.length > 0 && (
        <div
          className="flex gap-1.5 overflow-x-auto border-b border-[var(--border-hairline)] px-4 py-2 sm:hidden"
          role="tablist"
          aria-label="Store filter mobile"
        >
          {storeOptions.map((opt) => {
            const active = activeStoreId === opt.id;
            const soon = Boolean(opt.isComingSoon || opt.status === "coming_soon");
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveStoreId(opt.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11.5px] font-medium ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                }`}
              >
                <span>{optionLabel(opt)}</span>
                {soon && (
                  <span
                    className="rounded px-1 text-[9px] font-semibold uppercase"
                    style={
                      active
                        ? { backgroundColor: "rgba(255,255,255,0.2)", color: "#ffffff" }
                        : { backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }
                    }
                  >
                    15 Jan
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {!compact && (
        <div className="px-4 pt-4 pb-2 lg:px-6 lg:pt-5">
          <h1
            className="font-display text-[clamp(20px,2.4vw,26px)] font-semibold leading-tight tracking-[-0.025em]"
            style={{ color: "var(--text-primary)" }}
          >
            {title}
          </h1>
          {subtitle && (
            <p className="mt-1 text-[12.5px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              {subtitle}
            </p>
          )}
        </div>
      )}
    </header>
  );
}

export default memo(AdminPageHeader);
