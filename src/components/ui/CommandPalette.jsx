import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight, Building2, CornerDownLeft, Eye, EyeOff, Lock, Moon, Search, Sun } from "lucide-react";
import {
  ADMIN_TAB_CONFIG,
  ADMIN_TAB_ROUTES,
  getNavGroupsForUser,
  MANAGER_DEEP_LINKS,
} from "../../config/adminTabs";
import { getManagerPortalUrl } from "../../context/StoreContext";
import { useTheme } from "../../context/ThemeContext";
import { useConsolePreferences } from "../../context/ConsolePreferencesContext";
import { useScreenLock } from "../../context/ScreenLockContext";
import { getShortcutLabels } from "../../utils/platformShortcuts";

const PALETTE_EASE = [0.22, 0.8, 0.2, 1];

export default function CommandPalette({
  open,
  onClose,
  user,
  stores = [],
  activeStoreId = "all",
  onSelectStore,
}) {
  const navigate = useNavigate();
  const { isDark, toggleTheme } = useTheme();
  const { showMetricFormulas, toggleMetricFormulas } = useConsolePreferences();
  const { isEnabled: isLockEnabled, lockNow } = useScreenLock();
  const shortcuts = getShortcutLabels();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    setQuery("");
    setActiveIndex(0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      window.clearTimeout(t);
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  const items = useMemo(() => {
    const out = [];

    // 1. Navigation items scoped to current user permissions
    const groups = getNavGroupsForUser(user);
    groups.forEach((group) => {
      group.items.forEach(([key, label]) => {
        const cfg = ADMIN_TAB_CONFIG[key];
        const route = ADMIN_TAB_ROUTES[key] || (key === "overview" ? "/admin" : `/admin?tab=${key}`);
        out.push({
          id: `nav:${key}`,
          section: "Navigate",
          label,
          meta: group.label,
          keywords: `${label} ${group.label} ${cfg?.title || ""} ${key}`.toLowerCase(),
          icon: cfg?.navIcon,
          onSelect: () => {
            onClose?.();
            if (ADMIN_TAB_ROUTES[key]) {
              navigate(ADMIN_TAB_ROUTES[key]);
            } else if (key === "overview") {
              navigate("/admin");
            } else {
              navigate("/admin", { state: { initialTab: key } });
            }
          },
          route,
        });
      });
    });

    // 1b. Monthly KPIs quick jump (hidden from sidebar, preserved at /admin?tab=kpis)
    if (groups.some((g) => g.items.some(([k]) => k === "analytics" || k === "overview"))) {
      out.push({
        id: "nav:kpis",
        section: "Navigate",
        label: "Monthly KPIs",
        meta: "Executive",
        keywords: "monthly kpis advanced kpis metrics mom comparison".toLowerCase(),
        icon: ADMIN_TAB_CONFIG.kpis?.navIcon,
        onSelect: () => {
          onClose?.();
          navigate("/admin?tab=kpis", { state: { initialTab: "kpis" } });
        },
        route: "/admin?tab=kpis",
      });
    }

    // 2. Store switcher options
    const storeList = [
      { id: "all", name: "All Stores", shortName: "All Stores" },
      ...stores,
    ];
    storeList.forEach((store) => {
      const isCurrent = activeStoreId === store.id;
      const isComingSoon = Boolean(store.isComingSoon || store.status === "coming_soon");
      out.push({
        id: `store:${store.id}`,
        section: "Switch Store",
        label: store.name || store.shortName || store.id,
        meta: isComingSoon
          ? "Launching 15 Jan"
          : isCurrent
            ? "Active"
            : store.type === "dark_store"
              ? "Dark Store"
              : store.id === "all"
                ? "Combined"
                : "Outlet",
        keywords: `store switch ${store.id} ${store.name || ""} ${store.shortName || ""}`.toLowerCase(),
        icon: Building2,
        onSelect: () => {
          onSelectStore?.(store.id);
          onClose?.();
        },
      });
    });

    // 3. Manager portal deep links
    MANAGER_DEEP_LINKS.forEach((link) => {
      const url = getManagerPortalUrl({ tab: link.tab, storeId: activeStoreId });
      out.push({
        id: `mgr:${link.key}`,
        section: "Manager Portal",
        label: link.label,
        meta: "Opens Manager ↗",
        keywords: `manager floor ${link.label} ${link.tab}`.toLowerCase(),
        external: true,
        onSelect: () => {
          window.open(url, "_blank", "noopener,noreferrer");
          onClose?.();
        },
      });
    });

    // 4. Theme, Formula Eyes & Screen Lock actions
    out.push({
      id: "action:theme",
      section: "Preferences",
      label: isDark ? "Switch to Light Mode" : "Switch to Dark Mode",
      meta: isDark ? "Pitch Black → Crisp Light" : "Crisp Light → Pitch Black",
      keywords: "theme dark light mode appearance toggle".toLowerCase(),
      icon: isDark ? Sun : Moon,
      onSelect: () => {
        toggleTheme();
        onClose?.();
      },
    });

    out.push({
      id: "action:formulas",
      section: "Preferences",
      label: showMetricFormulas ? "Hide Calculation Formula Eyes" : "Show Calculation Formula Eyes",
      meta: "This browser session",
      keywords: "formula calculation eye tooltip explain metrics toggle".toLowerCase(),
      icon: showMetricFormulas ? EyeOff : Eye,
      onSelect: () => {
        toggleMetricFormulas();
        onClose?.();
      },
    });

    if (isLockEnabled) {
      out.push({
        id: "action:lock",
        section: "Preferences",
        label: "Lock Screen Now",
        meta: shortcuts.lockText,
        keywords: "lock screen pin security inactivity".toLowerCase(),
        icon: Lock,
        onSelect: () => {
          onClose?.();
          lockNow("manual");
        },
      });
    }

    return out;
  }, [user, stores, activeStoreId, isDark, toggleTheme, showMetricFormulas, toggleMetricFormulas, isLockEnabled, lockNow, shortcuts.lockText, navigate, onClose, onSelectStore]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    const tokens = q.split(/\s+/).filter(Boolean);
    return items.filter((item) => tokens.every((tk) => item.keywords.includes(tk)));
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector(`[data-cmd-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const handleKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose?.();
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      return;
    }
    if (e.key === "Enter" && filtered[activeIndex]) {
      e.preventDefault();
      filtered[activeIndex].onSelect();
    }
  };

  // Group filtered items preserving display order
  const sections = useMemo(() => {
    const map = new Map();
    filtered.forEach((item, flatIdx) => {
      if (!map.has(item.section)) map.set(item.section, []);
      map.get(item.section).push({ ...item, flatIdx });
    });
    return Array.from(map.entries());
  }, [filtered]);

  return (
    <AnimatePresence>
      {open && (
        <div
          className="fixed inset-0 z-[110] flex items-start justify-center px-4 pt-[12vh]"
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          onKeyDown={handleKeyDown}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14, ease: PALETTE_EASE }}
            onClick={() => onClose?.()}
            className="fixed inset-0 bg-[var(--bg-overlay)] backdrop-blur-[3px]"
            aria-hidden="true"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -6 }}
            transition={{ duration: 0.16, ease: PALETTE_EASE }}
            onClick={(e) => e.stopPropagation()}
            className="relative z-10 w-full max-w-[580px] overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
          >
            {/* Search row */}
            <div className="flex items-center gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
              <Search size={16} className="shrink-0 text-[var(--text-muted)]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Jump to page, switch store, open Manager portal, or toggle theme…"
                className="w-full bg-transparent text-[13.5px] font-medium text-[var(--text-primary)] placeholder:text-[var(--text-subtle)] focus:outline-none"
              />
              <kbd className="hidden shrink-0 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-muted)] sm:inline">
                ESC
              </kbd>
            </div>

            {/* Results */}
            <div ref={listRef} className="console-scroll max-h-[380px] overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <div className="py-10 text-center text-[12.5px] font-medium text-[var(--text-muted)]">
                  No matching commands for “{query}”
                </div>
              ) : (
                sections.map(([sectionName, sectionItems]) => (
                  <div key={sectionName} className="mb-1.5 last:mb-0">
                    <p className="px-2.5 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--text-subtle)]">
                      {sectionName}
                    </p>
                    {sectionItems.map((item) => {
                      const isActive = item.flatIdx === activeIndex;
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          data-cmd-idx={item.flatIdx}
                          onMouseEnter={() => setActiveIndex(item.flatIdx)}
                          onClick={item.onSelect}
                          className={`flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left transition-colors ${
                            isActive
                              ? "bg-[var(--accent-soft)] text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)]"
                          }`}
                        >
                          <span className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
                                isActive
                                  ? "border-[var(--accent-border)] bg-[var(--bg-surface)] text-[var(--accent-ink)]"
                                  : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-muted)]"
                              }`}
                            >
                              {item.external ? (
                                <ArrowUpRight size={14} />
                              ) : Icon ? (
                                <Icon size={14} />
                              ) : (
                                <CornerDownLeft size={13} />
                              )}
                            </span>
                            <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                              {item.label}
                            </span>
                          </span>
                          <span className="shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                            {item.meta}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>

            {/* Footer */}
            <div className="flex items-center justify-between border-t border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/60 px-4 py-2 text-[11px] font-medium text-[var(--text-muted)]">
              <div className="flex items-center gap-3">
                <span>
                  <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 font-mono text-[10px]">↑↓</kbd> Navigate
                </span>
                <span>
                  <kbd className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1 font-mono text-[10px]">↵</kbd> Open
                </span>
              </div>
              <span className="hidden sm:inline">Andes Command</span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
