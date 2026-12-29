import { useMemo, useState } from "react";
import { FiCalendar, FiEye, FiEyeOff, FiHelpCircle, FiMenu, FiMoon, FiSearch, FiSun } from "react-icons/fi";
import { useTheme } from "../../context/ThemeContext";
import { useStore } from "../../context/StoreContext";
import { useConsolePreferences } from "../../context/ConsolePreferencesContext";
import ExportCSV from "../Shared/ExportCSV";
import AdminLogicGuideDrawer from "../Shared/AdminLogicGuideDrawer";
import { getShortcutLabels } from "../../utils/platformShortcuts";

function getDateStr(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function openCommandPalette() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("andes:open-command-palette"));
  }
}

export default function AdminTopBar({
  title,
  dateFrom,
  setDateFrom,
  dateTo,
  setDateTo,
  orders,
  onMenuClick,
  hideDateFilter,
  hideStoreSwitcher = false,
  onOpenCommandPalette,
}) {
  const [guideOpen, setGuideOpen] = useState(false);
  const { isDark, toggleTheme } = useTheme();
  const { storeOptions, activeStoreId, setActiveStoreId } = useStore();
  const { showMetricFormulas, toggleMetricFormulas } = useConsolePreferences();
  const shortcuts = getShortcutLabels();

  const optionLabel = (opt) => opt.shortLabel || opt.shortName || opt.label || opt.name || opt.id;

  const activePreset = useMemo(() => {
    if (!dateFrom || !dateTo) return null;
    const now = new Date();
    const todayStr = getDateStr(now);
    const monthStart = getDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(now.getDate() - 6);
    const sevenDaysStr = getDateStr(sevenDaysAgo);

    if (dateFrom === todayStr && dateTo === todayStr) return "today";
    if (dateFrom === sevenDaysStr && dateTo === todayStr) return "7days";
    if (dateFrom === monthStart && dateTo === todayStr) return "month";
    return null;
  }, [dateFrom, dateTo]);

  const applyPreset = (preset) => {
    if (!setDateFrom || !setDateTo) return;
    const now = new Date();
    const todayStr = getDateStr(now);
    if (preset === "today") {
      setDateFrom(todayStr);
      setDateTo(todayStr);
    } else if (preset === "7days") {
      const ago = new Date(now);
      ago.setDate(now.getDate() - 6);
      setDateFrom(getDateStr(ago));
      setDateTo(todayStr);
    } else if (preset === "month") {
      setDateFrom(getDateStr(new Date(now.getFullYear(), now.getMonth(), 1)));
      setDateTo(todayStr);
    }
  };

  const presets = [
    { key: "today", label: "Today" },
    { key: "7days", label: "7D" },
    { key: "month", label: "Month" },
  ];

  const handleOpenCmd = () => {
    if (typeof onOpenCommandPalette === "function") onOpenCommandPalette();
    else openCommandPalette();
  };

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-hairline)] bg-[var(--bg-topbar)] pt-[env(safe-area-inset-top,0px)] backdrop-blur-md console-font">
      <div className="flex h-12 items-center justify-between gap-2 px-4 lg:px-6">
      {/* Left: Mobile menu + Breadcrumb Title */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onMenuClick}
          aria-label="Open mobile navigation menu"
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] lg:hidden"
        >
          <FiMenu size={16} />
        </button>
        <div className="flex min-w-0 items-center gap-1.5 text-[12.5px]">
          <span className="hidden font-medium text-[var(--text-muted)] sm:inline">Andes</span>
          <span className="hidden text-[var(--text-subtle)] sm:inline">/</span>
          <h1 className="truncate font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
            {title}
          </h1>
        </div>

        {/* Store Switcher Segmented Pill */}
        {!hideStoreSwitcher && storeOptions.length > 0 && (
          <div
            className="ml-2 hidden items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 xl:inline-flex"
            role="group"
            aria-label="Filter active store"
          >
            {storeOptions.slice(0, 4).map((opt) => {
              const active = activeStoreId === opt.id;
              const soon = Boolean(opt.isComingSoon || opt.status === "coming_soon");
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setActiveStoreId(opt.id)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-[3px] text-[11.5px] font-medium transition-colors ${
                    active
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)] dark:bg-[var(--bg-elevated)] dark:ring-[var(--border-strong)]"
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

      {/* Right controls */}
      <div className="flex shrink-0 items-center gap-1.5">
        {!hideStoreSwitcher && storeOptions.length > 0 && (
          <select
            aria-label="Select active store"
            value={activeStoreId}
            onChange={(e) => setActiveStoreId(e.target.value)}
            className="hidden h-8 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--text-primary)] outline-none focus:border-[var(--accent)] sm:block xl:hidden"
          >
            {storeOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {optionLabel(opt)}
                {opt.isComingSoon || opt.status === "coming_soon" ? " (15 Jan)" : ""}
              </option>
            ))}
          </select>
        )}

        {!hideDateFilter && setDateFrom && setDateTo && (
          <>
            <div className="hidden items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 md:flex">
              {presets.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPreset(key)}
                  className={`rounded-md px-2 py-[3px] text-[11px] font-medium transition-colors ${
                    activePreset === key
                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="hidden h-8 items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 sm:flex">
              <FiCalendar size={12.5} className="shrink-0 text-[var(--text-muted)]" />
              <input
                type="date"
                aria-label="Filter from date"
                value={dateFrom || ""}
                onChange={(e) => setDateFrom(e.target.value)}
                className="tabular w-[104px] border-none bg-transparent text-[11.5px] font-medium text-[var(--text-primary)] outline-none"
              />
              <span className="text-[11px] text-[var(--text-subtle)]">/</span>
              <input
                type="date"
                aria-label="Filter to date"
                value={dateTo || ""}
                onChange={(e) => setDateTo(e.target.value)}
                className="tabular w-[104px] border-none bg-transparent text-[11.5px] font-medium text-[var(--text-primary)] outline-none"
              />
            </div>
          </>
        )}

        {/* Search Trigger */}
        <button
          type="button"
          onClick={handleOpenCmd}
          aria-label="Open command palette"
          title={`Search (${shortcuts.searchText})`}
          className="inline-flex h-8 items-center gap-2 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--text-muted)] shadow-[var(--shadow-xs)] transition-all hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <FiSearch size={13} className="shrink-0" />
          <span className="hidden md:inline">Search</span>
          <span className="hidden items-center gap-0.5 md:inline-flex">
            {shortcuts.searchKeys.map((key) => (
              <kbd
                key={key}
                className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1 font-mono text-[10px] font-semibold leading-none text-[var(--text-muted)]"
              >
                {key}
              </kbd>
            ))}
          </span>
        </button>

        {/* Formula Eye Toggle */}
        <button
          type="button"
          onClick={toggleMetricFormulas}
          aria-pressed={showMetricFormulas}
          aria-label={showMetricFormulas ? "Hide metric formulas" : "Show metric formulas"}
          title={showMetricFormulas ? "Hide metric formulas (this session)" : "Show metric formulas (this session)"}
          className={`hidden h-8 w-8 items-center justify-center rounded-lg border transition-colors sm:inline-flex ${
            showMetricFormulas
              ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
              : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          }`}
        >
          {showMetricFormulas ? <FiEye size={13.5} /> : <FiEyeOff size={13.5} />}
        </button>

        {/* Logic & Algorithms Guide */}
        <button
          type="button"
          onClick={() => setGuideOpen(true)}
          aria-label="Open logic and algorithms guide"
          title="Logic & Algorithms Guide"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <FiHelpCircle size={13.5} />
        </button>

        {/* Light / Dark Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
          title={isDark ? "Light mode" : "Dark mode"}
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          {isDark ? <FiSun size={13.5} /> : <FiMoon size={13.5} />}
        </button>

        {Array.isArray(orders) && (
          <div className="hidden sm:block">
            <ExportCSV
              orders={orders}
              className="!h-8 !rounded-lg !bg-[var(--accent)] !px-2.5 !py-0 !text-white hover:!bg-[var(--accent-hover)] transition-colors"
            />
          </div>
        )}
      </div>
      </div>
      <AdminLogicGuideDrawer open={guideOpen} onClose={() => setGuideOpen(false)} />
    </header>
  );
}
