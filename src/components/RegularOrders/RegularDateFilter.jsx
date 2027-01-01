import { useState, useRef, useEffect, useMemo } from "react";
import { FiCalendar, FiChevronDown } from "react-icons/fi";
import { todayIstDay, addIstDays } from "../../utils/canonicalAnalytics";

const PRESETS = ["Today", "Yesterday", "Last 7 Days", "Monthly", "Last Month", "Quarterly", "Yearly", "Custom"];

function getIstMonthStart(todayStr) {
  return `${todayStr.slice(0, 7)}-01`;
}

function getPreviousFullMonthRange(todayStr) {
  const [y, m] = todayStr.slice(0, 7).split("-").map(Number);
  const prevEnd = new Date(Date.UTC(y, m - 1, 0, 12));
  const prevStart = new Date(Date.UTC(y, m - 2, 1, 12));
  return {
    from: prevStart.toISOString().slice(0, 10),
    to: prevEnd.toISOString().slice(0, 10),
  };
}

export default function RegularDateFilter({ dateFrom, dateTo, setDateFrom, setDateTo, onRangeChange, compact = false }) {
  const [customOpen, setCustomOpen] = useState(false);
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);

  const activePreset = useMemo(() => {
    if (customOpen) return "Custom";
    const today = todayIstDay();
    const yest = addIstDays(today, -1);
    const w7 = addIstDays(today, -6);
    const mStart = getIstMonthStart(today);
    const q90 = addIstDays(today, -89);
    const y365 = addIstDays(today, -364);
    if (dateFrom === today && dateTo === today) return "Today";
    if (dateFrom === yest && dateTo === yest) return "Yesterday";
    if (dateFrom === w7 && dateTo === today) return "Last 7 Days";
    const prevMonth = getPreviousFullMonthRange(today);
    if (dateFrom === mStart && dateTo === today) return "Monthly";
    if (dateFrom === prevMonth.from && dateTo === prevMonth.to) return "Last Month";
    if (dateFrom === q90 && dateTo === today) return "Quarterly";
    if (dateFrom === y365 && dateTo === today) return "Yearly";
    return "Custom";
  }, [dateFrom, dateTo, customOpen]);

  // Close dropdown on outside click (compact mode only)
  useEffect(() => {
    if (!compact || !isDropdownOpen) return;
    const handleClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setIsDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [compact, isDropdownOpen]);

  const applyRange = (from, to) => {
    if (typeof onRangeChange === "function") {
      onRangeChange(from, to);
    } else {
      setDateFrom(from);
      setDateTo(to);
    }
  };

  const handlePresetClick = (preset) => {
    setIsDropdownOpen(false);
    if (preset === "Custom") {
      setCustomOpen(true);
      return;
    }
    setCustomOpen(false);
    const today = todayIstDay();
    switch (preset) {
      case "Today":
        applyRange(today, today);
        break;
      case "Yesterday": {
        const y = addIstDays(today, -1);
        applyRange(y, y);
        break;
      }
      case "Last 7 Days":
        applyRange(addIstDays(today, -6), today);
        break;
      case "Monthly":
        applyRange(getIstMonthStart(today), today);
        break;
      case "Last Month": {
        const pm = getPreviousFullMonthRange(today);
        applyRange(pm.from, pm.to);
        break;
      }
      case "Quarterly":
        applyRange(addIstDays(today, -89), today);
        break;
      case "Yearly":
        applyRange(addIstDays(today, -364), today);
        break;
      default:
        break;
    }
  };

  /* ─── Custom Date Pickers (Shared) ─── */
  const customDateInputs = activePreset === "Custom" && (
    <div
      className="flex items-center gap-1.5 rounded-lg border px-2 py-1"
      style={{
        backgroundColor: "var(--bg-surface-2)",
        borderColor: "var(--border-hairline)",
      }}
    >
      <input
        type="date"
        value={dateFrom}
        onChange={(e) => setDateFrom(e.target.value)}
        className="tabular bg-transparent px-1 py-0.5 text-[11.5px] font-medium text-[var(--text-primary)] outline-none"
      />
      <span className="text-[11px] text-[var(--text-subtle)]">—</span>
      <input
        type="date"
        value={dateTo}
        onChange={(e) => setDateTo(e.target.value)}
        className="tabular bg-transparent px-1 py-0.5 text-[11.5px] font-medium text-[var(--text-primary)] outline-none"
      />
    </div>
  );

  /* ─── Compact Dropdown Mode ─── */
  if (compact) {
    return (
      <div className="relative flex flex-wrap items-center gap-2 console-font" ref={dropdownRef}>
        <button
          type="button"
          onClick={() => setIsDropdownOpen((prev) => !prev)}
          className="inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-[12px] font-medium transition-colors"
          style={{
            backgroundColor: "var(--bg-surface)",
            borderColor: isDropdownOpen ? "var(--border-strong)" : "var(--border-hairline)",
            color: "var(--text-primary)",
            boxShadow: "var(--surface-sheen)",
          }}
        >
          <FiCalendar size={13} style={{ color: "var(--accent)" }} />
          <span>{activePreset}</span>
          <FiChevronDown
            size={13}
            className={`transition-transform duration-150 ${isDropdownOpen ? "rotate-180" : ""}`}
            style={{ color: "var(--text-muted)" }}
          />
        </button>

        {isDropdownOpen && (
          <div
            className="absolute right-0 sm:left-0 sm:right-auto top-full z-50 mt-1.5 min-w-[164px] overflow-hidden rounded-xl border py-1"
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderColor: "var(--border-hairline)",
              boxShadow: "var(--shadow-lg)",
            }}
          >
            {PRESETS.map((preset) => {
              const active = activePreset === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => handlePresetClick(preset)}
                  className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[12.5px] transition-colors"
                  style={
                    active
                      ? {
                          backgroundColor: "var(--accent-soft)",
                          color: "var(--accent-ink)",
                          fontWeight: 600,
                        }
                      : {
                          color: "var(--text-secondary)",
                          fontWeight: 500,
                        }
                  }
                >
                  <span>{preset}</span>
                  {active && (
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ backgroundColor: "var(--accent)" }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {customDateInputs}
      </div>
    );
  }

  /* ─── Default Full-Width Mode ─── */
  return (
    <div className="console-card mb-5 flex flex-col items-stretch justify-between gap-3 p-3.5 sm:flex-row sm:items-center console-font">
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((preset) => {
          const active = activePreset === preset;
          return (
            <button
              key={preset}
              type="button"
              onClick={() => handlePresetClick(preset)}
              className="rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition-colors"
              style={
                active
                  ? {
                      backgroundColor: "var(--accent)",
                      borderColor: "transparent",
                      color: "#ffffff",
                      boxShadow: "var(--accent-glow)",
                    }
                  : {
                      backgroundColor: "var(--bg-surface-2)",
                      borderColor: "var(--border-hairline)",
                      color: "var(--text-secondary)",
                    }
              }
            >
              {preset}
            </button>
          );
        })}
      </div>

      {customDateInputs}
    </div>
  );
}
