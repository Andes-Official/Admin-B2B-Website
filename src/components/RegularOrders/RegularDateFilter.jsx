import { useState, useRef, useEffect } from "react";
import { FiCalendar, FiChevronDown } from "react-icons/fi";
import { getTodayString, formatDateString, getMonthStartString } from "../../utils/dateUtils";

const PRESETS = ["Daily", "Weekly", "Monthly", "Quarterly", "Yearly", "Custom"];

export default function RegularDateFilter({ dateFrom, dateTo, setDateFrom, setDateTo, compact = false }) {
  const [activePreset, setActivePreset] = useState("Monthly");
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);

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

  const handlePresetClick = (preset) => {
    setActivePreset(preset);
    setIsDropdownOpen(false);

    let newFrom = dateFrom;
    let newTo = getTodayString();

    switch (preset) {
      case "Daily":
        newFrom = getTodayString();
        break;
      case "Weekly":
        newFrom = formatDateString(-7);
        break;
      case "Monthly":
        newFrom = getMonthStartString();
        break;
      case "Quarterly":
        newFrom = formatDateString(-90);
        break;
      case "Yearly":
        newFrom = formatDateString(-365);
        break;
      case "Custom":
        // Leave dates as is, user will pick
        return;
    }

    if (preset !== "Custom") {
      setDateFrom(newFrom);
      setDateTo(newTo);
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
