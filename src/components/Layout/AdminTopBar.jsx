import { useEffect, useState } from "react";
import { FiCalendar, FiMenu, FiMoon, FiSearch, FiSun } from "react-icons/fi";
import { useTheme } from "../../context/ThemeContext";
import { useStore } from "../../context/StoreContext";
import ExportCSV from "../Shared/ExportCSV";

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
  const [activePreset, setActivePreset] = useState(null);
  const { isDark, toggleTheme } = useTheme();
  const { storeOptions, activeStoreId, setActiveStoreId } = useStore();

  useEffect(() => {
    if (!dateFrom || !dateTo) {
      setActivePreset(null);
      return;
    }
    const now = new Date();
    const todayStr = getDateStr(now);
    const monthStart = getDateStr(new Date(now.getFullYear(), now.getMonth(), 1));
    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(now.getDate() - 6);
    const sevenDaysStr = getDateStr(sevenDaysAgo);

    if (dateFrom === todayStr && dateTo === todayStr) setActivePreset("today");
    else if (dateFrom === sevenDaysStr && dateTo === todayStr) setActivePreset("7days");
    else if (dateFrom === monthStart && dateTo === todayStr) setActivePreset("month");
    else setActivePreset(null);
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
    <header className="sticky top-0 z-40 flex h-16 items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-topbar)] px-3 backdrop-blur-md sm:px-5 lg:px-7 console-font">
      {/* Left: Mobile menu + Title */}
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onMenuClick}
          aria-label="Open mobile navigation menu"
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] lg:hidden"
        >
          <FiMenu size={18} />
        </button>
        <h1 className="truncate font-display text-[15px] font-bold tracking-[-0.015em] text-[var(--text-primary)] sm:text-[16.5px]">
          {title}
        </h1>
      </div>

      {/* Center: Global Store Switcher Segmented Pill (desktop xl/lg) */}
      {!hideStoreSwitcher && storeOptions.length > 0 && (
        <div
          className="hidden items-center gap-0.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-1 xl:inline-flex"
          role="group"
          aria-label="Filter active store"
        >
          {storeOptions.slice(0, 4).map((opt) => {
            const active = activeStoreId === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setActiveStoreId(opt.id)}
                className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                  active
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {opt.shortName || opt.name}
              </button>
            );
          })}
        </div>
      )}

      {/* Right controls */}
      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        {/* Compact Store Select on smaller screens */}
        {!hideStoreSwitcher && storeOptions.length > 0 && (
          <select
            aria-label="Select active store"
            value={activeStoreId}
            onChange={(e) => setActiveStoreId(e.target.value)}
            className="hidden h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-semibold text-[var(--text-primary)] outline-none focus:border-[var(--accent)] sm:block xl:hidden"
          >
            {storeOptions.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.shortName || opt.name}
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
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                    activePreset === key
                      ? "bg-[var(--bg-surface)] text-[var(--accent-ink)] shadow-[var(--shadow-xs)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="hidden items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 sm:flex">
              <FiCalendar size={13} className="shrink-0 text-[var(--text-muted)]" />
              <input
                type="date"
                aria-label="Filter from date"
                value={dateFrom || ""}
                onChange={(e) => setDateFrom(e.target.value)}
                className="tabular w-[108px] border-none bg-transparent text-[11.5px] font-medium text-[var(--text-primary)] outline-none"
              />
              <span className="text-[11px] text-[var(--text-subtle)]">—</span>
              <input
                type="date"
                aria-label="Filter to date"
                value={dateTo || ""}
                onChange={(e) => setDateTo(e.target.value)}
                className="tabular w-[108px] border-none bg-transparent text-[11.5px] font-medium text-[var(--text-primary)] outline-none"
              />
            </div>
          </>
        )}

        {/* Cmd+K Search Trigger */}
        <button
          type="button"
          onClick={handleOpenCmd}
          aria-label="Open command palette"
          className="inline-flex h-9 items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 text-[12px] font-medium text-[var(--text-muted)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <FiSearch size={14} />
          <span className="hidden md:inline">Search</span>
          <kbd className="hidden rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-muted)] md:inline">
            ⌘K
          </kbd>
        </button>

        {/* Light / Dark Toggle */}
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
          title={isDark ? "Light Mode" : "Obsidian Dark Mode"}
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          {isDark ? <FiSun size={15} /> : <FiMoon size={15} />}
        </button>

        {/* Export Orders CSV (when orders prop passed) */}
        {Array.isArray(orders) && (
          <div className="hidden sm:block">
            <ExportCSV
              orders={orders}
              className="!rounded-lg !bg-[var(--accent)] !p-2 !text-white hover:!bg-[var(--accent-hover)] transition-colors"
            />
          </div>
        )}
      </div>
    </header>
  );
}
