import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  FiArrowUpRight,
  FiBarChart2,
  FiCheckSquare,
  FiGrid,
  FiLogOut,
  FiMapPin,
  FiMenu,
  FiSettings,
} from "react-icons/fi";
import {
  ADMIN_TAB_CONFIG,
  ADMIN_TAB_ROUTES,
  getNavGroupsForUser,
  MANAGER_DEEP_LINKS,
} from "../../config/adminTabs";
import { useStore } from "../../context/StoreContext";
import AdminSettingsModal from "../Shared/AdminSettingsModal";

// Keep sidebar scroll position steady across page navigations so clicking a tab never jumps the menu.
let savedSidebarScrollTop = 0;

const ACTIVE_PILL_TRANSITION = {
  type: "spring",
  stiffness: 520,
  damping: 40,
  mass: 0.7,
};

export default function AdminSidebar({
  activeTab,
  setActiveTab,
  issuesCount = 0,
  user,
  onLogout,
  isMobileOpen,
  setIsMobileOpen,
}) {
  const navigate = useNavigate();
  const navRef = useRef(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const { activeStoreId, getManagerPortalUrl } = useStore();

  useLayoutEffect(() => {
    if (navRef.current && savedSidebarScrollTop > 0) {
      navRef.current.scrollTop = savedSidebarScrollTop;
    }
  }, [activeTab]);

  const navGroups = useMemo(() => getNavGroupsForUser(user), [user]);
  const allowedKeys = useMemo(() => {
    const s = new Set();
    navGroups.forEach((g) => g.items.forEach(([k]) => s.add(k)));
    return s;
  }, [navGroups]);

  const mobileBottomTabs = useMemo(() => {
    const candidates = [
      { key: "overview", label: "Overview", icon: FiGrid },
      { key: "checklist", label: "Checklist", icon: FiCheckSquare },
      { key: "analytics", label: "Analytics", icon: FiBarChart2 },
      { key: "stores", label: "Stores", icon: FiMapPin },
    ];
    return candidates.filter((c) => allowedKeys.has(c.key)).slice(0, 4);
  }, [allowedKeys]);

  const open = (key) => {
    if (navRef.current) savedSidebarScrollTop = navRef.current.scrollTop;
    setIsMobileOpen?.(false);
    const route = ADMIN_TAB_ROUTES[key];
    if (route) {
      navigate(route);
      return;
    }
    if (typeof setActiveTab === "function") {
      setActiveTab(key);
      return;
    }
    navigate("/admin", { state: { initialTab: key } });
  };

  return (
    <>
      {isMobileOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[3px] lg:hidden"
          onClick={() => setIsMobileOpen?.(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed left-0 top-0 z-50 flex h-screen w-[218px] flex-col border-r border-[var(--border-sidebar)] bg-[var(--bg-sidebar)] text-[var(--text-sidebar)] transition-transform duration-200 console-font ${
          isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        }`}
        aria-label="Admin navigation"
      >
        {/* Brand */}
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-sidebar)] px-4">
          <button
            type="button"
            onClick={() => open("overview")}
            className="flex min-w-0 items-center gap-2.5 text-left focus:outline-none"
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] bg-[var(--accent)] shadow-[0_2px_10px_rgba(19,144,241,0.35)]">
              <img src="/andes-logo.png" alt="" className="h-[19px] w-[19px] object-contain brightness-0 invert" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="font-display text-[17px] font-bold leading-none tracking-[-0.03em] text-white">
                andes
              </span>
              <span className="mt-0.5 text-[10px] font-medium tracking-[0.04em] text-slate-400">
                Admin Console
              </span>
            </span>
          </button>
        </div>

        {/* Navigation Groups */}
        <nav
          ref={navRef}
          onScroll={(e) => {
            savedSidebarScrollTop = e.currentTarget.scrollTop;
          }}
          className="console-sidebar-scroll flex-1 overflow-y-auto px-2.5 pb-4 pt-2"
        >
          {navGroups.map((group) => (
            <div key={group.label} className="mb-1.5">
              <p className="px-2.5 pb-1 pt-3.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-sidebar-muted)]">
                {group.label}
              </p>
              <div className="space-y-0.5">
                {group.items.map(([key, label]) => {
                  const active = activeTab === key;
                  const cfg = ADMIN_TAB_CONFIG[key];
                  const Icon = cfg?.navIcon;
                  const badgeCount = cfg?.badgeKey === "issuesCount" && issuesCount > 0 ? issuesCount : 0;

                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => open(key)}
                      aria-current={active ? "page" : undefined}
                      className={`group relative flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-[7px] text-left text-[12.5px] font-medium transition-colors ${
                        active
                          ? "text-white"
                          : "text-slate-300/90 hover:bg-white/[0.05] hover:text-white"
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="admin-sidebar-active-pill"
                          transition={ACTIVE_PILL_TRANSITION}
                          className="absolute inset-0 rounded-lg bg-[var(--accent)]/[0.18] ring-1 ring-inset ring-[var(--accent)]/[0.38]"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10 flex min-w-0 items-center gap-2">
                        {Icon && (
                          <Icon
                            size={14}
                            className={`shrink-0 transition-colors ${
                              active ? "text-[#38bdf8]" : "text-slate-400 group-hover:text-slate-200"
                            }`}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{label}</span>
                      </span>
                      {badgeCount > 0 && (
                        <span className="tabular relative z-10 rounded-full bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-rose-300">
                          {badgeCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          {/* Compact Manager Portal Deep Links */}
          <div className="mt-3 border-t border-[var(--border-sidebar)] pt-3">
            <p className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-sidebar-muted)]">
              Manager Portal
            </p>
            <div className="space-y-0.5">
              {MANAGER_DEEP_LINKS.map((link) => {
                const href = getManagerPortalUrl({ tab: link.tab, storeId: activeStoreId });
                return (
                  <a
                    key={link.key}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-[6px] text-[12px] font-medium text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100"
                  >
                    <span className="truncate">{link.label}</span>
                    <FiArrowUpRight
                      size={12.5}
                      className="shrink-0 text-slate-500 transition-transform group-hover:translate-x-[1px] group-hover:-translate-y-[1px] group-hover:text-[#38bdf8]"
                      aria-hidden="true"
                    />
                  </a>
                );
              })}
            </div>
          </div>
        </nav>

        {/* Footer */}
        <div className="shrink-0 border-t border-[var(--border-sidebar)] px-2.5 py-3">
          {user?.email && (
            <div className="mb-2 rounded-lg bg-white/[0.04] px-2.5 py-2">
              <p className="truncate text-[11px] font-medium text-slate-300" title={user.email}>
                {user.email}
              </p>
              {user?.role && (
                <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-[var(--accent)]/30 bg-[var(--accent)]/15 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-[0.06em] text-[#7dd3fc]">
                  {user.role}
                  {user.role === "developer" && user.adminPermissions ? " + admin" : ""}
                </span>
              )}
            </div>
          )}
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setIsMobileOpen?.(false);
                setShowSettingsModal(true);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-[7px] text-left text-[12.5px] font-medium text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <FiSettings size={14} className="text-slate-400" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-[7px] text-left text-[12.5px] font-medium text-slate-300 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
            >
              <FiLogOut size={14} className="text-slate-400" />
              <span>Sign out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile-only bottom navigation bar (390px near-native, hidden on desktop lg+) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-[var(--border-hairline)] bg-[var(--bg-topbar)] backdrop-blur-md lg:hidden console-font"
        style={{
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        <div className="mx-auto flex max-w-lg items-stretch justify-around px-1.5 py-1.5">
          {mobileBottomTabs.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => open(item.key)}
                className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10.5px] font-semibold transition active:scale-95 ${
                  active
                    ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon size={17} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setIsMobileOpen?.((v) => !v)}
            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10.5px] font-semibold transition active:scale-95 ${
              isMobileOpen
                ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FiMenu size={17} />
            <span className="truncate">More</span>
          </button>
        </div>
      </nav>

      <AdminSettingsModal open={showSettingsModal} onClose={() => setShowSettingsModal(false)} />
    </>
  );
}
