import { FiMenu, FiMoon, FiSearch, FiSun } from "react-icons/fi";
import { useTheme } from "../../context/ThemeContext";
import { useStore } from "../../context/StoreContext";
import { openCommandPalette } from "./AdminTopBar";

// Shared Executive Command Console header across all Admin pages:
// sticky frosted utility bar (Store Switcher, Cmd+K, Light/Dark, page actions)
// plus a compact, high-contrast title block.
export default function AdminPageHeader({ title, subtitle, actions, onMenuClick, hideStoreSwitcher = false }) {
  const { isDark, toggleTheme } = useTheme();
  const { storeOptions, activeStoreId, setActiveStoreId } = useStore();

  return (
    <header className="w-full">
      <div
        className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-2.5 backdrop-blur-md lg:px-8"
        style={{
          backgroundColor: "color-mix(in srgb, var(--bg-surface) 90%, transparent)",
          borderColor: "var(--border-hairline)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {onMenuClick && (
            <button
              type="button"
              onClick={onMenuClick}
              aria-label="Open menu"
              className="console-btn-secondary inline-flex h-9 w-9 shrink-0 items-center justify-center p-0 lg:hidden"
            >
              <FiMenu size={17} />
            </button>
          )}
          <span className="truncate text-[13px] font-semibold tracking-tight" style={{ color: "var(--text-primary)" }}>
            Andes Admin
          </span>
          {!hideStoreSwitcher && Array.isArray(storeOptions) && storeOptions.length > 0 && (
            <div
              className="hidden items-center gap-0.5 rounded-lg border p-0.5 sm:flex"
              style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-surface-2)" }}
              role="tablist"
              aria-label="Store filter"
            >
              {storeOptions.map((opt) => {
                const active = activeStoreId === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveStoreId(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors whitespace-nowrap ${
                      active ? "bg-[var(--accent)] text-white" : "hover:bg-[var(--bg-surface)]"
                    }`}
                    style={active ? undefined : { color: "var(--text-secondary)" }}
                  >
                    {opt.shortLabel || opt.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={openCommandPalette}
            className="console-btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-[12px] font-medium"
            aria-label="Search or jump to page"
          >
            <FiSearch size={13} />
            <span className="hidden sm:inline">Search</span>
            <kbd
              className="hidden rounded border px-1 py-0.5 font-mono text-[10px] sm:inline"
              style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}
            >
              ⌘K
            </kbd>
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            className="console-btn-secondary inline-flex h-8 w-8 items-center justify-center p-0"
          >
            {isDark ? <FiSun size={14} /> : <FiMoon size={14} />}
          </button>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </div>
      </div>

      {!hideStoreSwitcher && Array.isArray(storeOptions) && storeOptions.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto px-4 pt-3 sm:hidden" role="tablist" aria-label="Store filter mobile">
          {storeOptions.map((opt) => {
            const active = activeStoreId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveStoreId(opt.id)}
                className={`shrink-0 rounded-lg border px-2.5 py-1.5 text-[12px] font-medium ${
                  active ? "border-transparent bg-[var(--accent)] text-white" : ""
                }`}
                style={
                  active
                    ? undefined
                    : { borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-surface)", color: "var(--text-secondary)" }
                }
              >
                {opt.shortLabel || opt.label}
              </button>
            );
          })}
        </div>
      )}

      <div className="px-4 pt-4 pb-2 lg:px-8 lg:pt-6">
        <h1 className="text-[clamp(22px,3vw,30px)] font-semibold leading-tight tracking-[-0.025em]" style={{ color: "var(--text-primary)" }}>
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-[13px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {subtitle}
          </p>
        )}
      </div>
    </header>
  );
}
