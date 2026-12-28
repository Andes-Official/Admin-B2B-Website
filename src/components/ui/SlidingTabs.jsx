import { useRef } from "react";
import { motion } from "framer-motion";

const TAB_TRANSITION = {
  type: "spring",
  stiffness: 520,
  damping: 38,
  mass: 0.7,
};

export default function SlidingTabs({
  tabs = [],
  activeId,
  onChange,
  layoutId = "admin-tabs",
  className = "",
}) {
  const tabRefs = useRef([]);

  const handleKeyDown = (e, idx) => {
    if (!tabs.length) return;
    let nextIdx = null;
    if (e.key === "ArrowRight") nextIdx = (idx + 1) % tabs.length;
    else if (e.key === "ArrowLeft") nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === "Home") nextIdx = 0;
    else if (e.key === "End") nextIdx = tabs.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = tabs[nextIdx];
      tabRefs.current[nextIdx]?.focus();
      if (targetTab && targetTab.id !== activeId) {
        onChange?.(targetTab.id);
      }
    }
  };

  return (
    <div
      role="tablist"
      className={`inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-1 ${className}`}
    >
      {tabs.map((tab, idx) => {
        const isActive = tab.id === activeId;
        const Icon = tab.icon;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            type="button"
            role="tab"
            aria-selected={isActive}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange?.(tab.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`relative inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${
              isActive
                ? "text-[var(--text-primary)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            {isActive && (
              <motion.span
                layoutId={layoutId}
                transition={TAB_TRANSITION}
                className="absolute inset-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-xs)]"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {Icon && <Icon size={13.5} className="shrink-0" aria-hidden="true" />}
              <span>{tab.label}</span>
              {typeof tab.count === "number" && (
                <span
                  className={`tabular rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold leading-none ${
                    isActive
                      ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                      : "bg-[var(--bg-surface)] text-[var(--text-muted)]"
                  }`}
                >
                  {tab.count}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
