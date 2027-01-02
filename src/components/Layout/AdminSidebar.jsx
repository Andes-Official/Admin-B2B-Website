import { memo, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiArrowUpRight,
  FiBarChart2,
  FiCheckSquare,
  FiChevronLeft,
  FiChevronRight,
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
import AndesLogo from "../Shared/AndesLogo";
import { lazyWithRetry } from "../../utils/lazyWithRetry";
import { prefetchAdminRoute } from "../../utils/routePrefetch";

const AdminSettingsModal = lazyWithRetry(() => import("../Shared/AdminSettingsModal"));

const RAIL_STORAGE_KEY = "andes_admin_rail_collapsed";

// Keep sidebar scroll position steady across page navigations so clicking a tab never jumps the menu.
let savedSidebarScrollTop = 0;

function readInitialCollapsed() {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(RAIL_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function AdminSidebar({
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
  const [railCollapsed, setRailCollapsed] = useState(readInitialCollapsed);
  const [showBottomFade, setShowBottomFade] = useState(false);
  const { activeStoreId, getManagerPortalUrl } = useStore();

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-rail", railCollapsed ? "collapsed" : "expanded");
    }
    try {
      window.localStorage.setItem(RAIL_STORAGE_KEY, railCollapsed ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [railCollapsed]);

  const syncFade = () => {
    const el = navRef.current;
    if (!el) return;
    setShowBottomFade(el.scrollHeight - el.scrollTop - el.clientHeight > 6);
  };

  useLayoutEffect(() => {
    const el = navRef.current;
    if (el && savedSidebarScrollTop > 0) {
      el.scrollTop = savedSidebarScrollTop;
    }
    syncFade();
  }, [activeTab, railCollapsed]);

  useEffect(() => {
    window.addEventListener("resize", syncFade);
    return () => window.removeEventListener("resize", syncFade);
  }, []);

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
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-[2px] lg:hidden"
          onClick={() => setIsMobileOpen?.(false)}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed left-0 top-0 z-50 flex h-[100dvh] lg:h-screen flex-col border-r border-[var(--border-sidebar)] bg-[var(--bg-sidebar)] pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] lg:pt-0 lg:pb-0 text-[var(--text-sidebar)] transition-[width,transform] duration-200 ease-out console-font w-[212px] ${
          railCollapsed ? "lg:w-[56px]" : "lg:w-[212px]"
        } ${isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
        aria-label="Admin navigation"
      >
        {/* Brand + Collapse Control */}
        <div
          className={`flex shrink-0 items-center border-b border-[var(--border-sidebar)] ${
            railCollapsed
              ? "h-12 justify-between px-3 lg:h-auto lg:flex-col lg:justify-center lg:gap-2 lg:px-0 lg:py-2.5"
              : "h-12 justify-between px-3"
          }`}
        >
          <button
            type="button"
            onClick={() => open("overview")}
            title="Andes Admin Console"
            className={`flex min-w-0 items-center gap-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] rounded-md ${
              railCollapsed ? "lg:h-8 lg:w-8 lg:justify-center lg:gap-0" : ""
            }`}
          >
            <AndesLogo size={railCollapsed ? 24 : 22} />
            <span className={`flex min-w-0 flex-col ${railCollapsed ? "lg:hidden" : ""}`}>
              <span className="font-display text-[15px] font-bold leading-none tracking-[-0.03em] text-[var(--text-sidebar-active)]">
                Andes
              </span>
              <span className="mt-[2px] text-[9.5px] font-medium tracking-[0.03em] text-[var(--text-sidebar-muted)]">
                Admin
              </span>
            </span>
          </button>

          <button
            type="button"
            onClick={() => setRailCollapsed((v) => !v)}
            aria-label={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={railCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className={`hidden shrink-0 items-center justify-center rounded-md text-[var(--text-sidebar-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-sidebar-active)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] lg:inline-flex ${
              railCollapsed
                ? "h-7 w-7 border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                : "h-6 w-6"
            }`}
          >
            {railCollapsed ? <FiChevronRight size={13} /> : <FiChevronLeft size={14} />}
          </button>
        </div>

        {/* Navigation Groups with bottom scroll fade */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <nav
            ref={navRef}
            onScroll={(e) => {
              savedSidebarScrollTop = e.currentTarget.scrollTop;
              syncFade();
            }}
            className={`console-sidebar-scroll flex-1 min-h-0 overflow-y-auto pb-16 pt-1.5 ${
              railCollapsed ? "lg:px-1.5 px-2" : "px-2"
            }`}
          >
            {navGroups.map((group, gi) => (
              <div key={group.label} className={gi === 0 ? "mb-1" : "mt-2 mb-1"}>
                <p
                  className={`px-2 pb-1 pt-2 text-[9.5px] font-semibold uppercase tracking-[0.09em] text-[var(--text-sidebar-muted)] ${
                    railCollapsed ? "lg:hidden" : ""
                  }`}
                >
                  {group.label}
                </p>
                {railCollapsed && gi > 0 && (
                  <div className="mx-2 my-1.5 hidden h-px bg-[var(--border-sidebar)] lg:block" aria-hidden="true" />
                )}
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
                        onMouseEnter={() => prefetchAdminRoute(key)}
                        onFocus={() => prefetchAdminRoute(key)}
                        title={label}
                        aria-label={label}
                        aria-current={active ? "page" : undefined}
                        className={`group relative flex w-full items-center rounded-md text-left text-[12.5px] font-medium transition-colors ${
                          railCollapsed
                            ? "lg:h-8 lg:justify-center lg:px-0 px-2 py-[6px] justify-between gap-2"
                            : "justify-between gap-2 px-2 py-[6px]"
                        } ${
                          active
                            ? "text-[var(--text-sidebar-active)] font-semibold"
                            : "text-[var(--text-sidebar)] opacity-85 hover:opacity-100 hover:bg-[var(--bg-hover)]"
                        }`}
                      >
                        {active && (
                          <span
                            className="absolute inset-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-sidebar-elevated)] shadow-[var(--shadow-xs)] transition-all duration-150 dark:border-white/[0.08] dark:bg-[var(--bg-surface-2)] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]"
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className={`relative z-10 flex min-w-0 items-center ${
                            railCollapsed ? "lg:justify-center gap-2" : "gap-2"
                          }`}
                        >
                          {Icon && (
                            <Icon
                              size={14}
                              className={`shrink-0 transition-colors ${
                                active
                                  ? "text-[var(--accent)]"
                                  : "text-[var(--text-sidebar-muted)] group-hover:text-[var(--text-sidebar-active)]"
                              }`}
                              aria-hidden="true"
                            />
                          )}
                          <span className={`truncate ${railCollapsed ? "lg:hidden" : ""}`}>{label}</span>
                        </span>
                        {badgeCount > 0 && (
                          <span
                            className={`tabular relative z-10 rounded-full bg-[var(--sem-rose-bg)] px-1.5 py-[1px] text-[10px] font-semibold leading-none text-[var(--sem-rose-fg)] ${
                              railCollapsed ? "lg:absolute lg:right-0.5 lg:top-0.5 lg:h-2 lg:w-2 lg:overflow-hidden lg:p-0 lg:text-[0px] lg:bg-rose-500" : ""
                            }`}
                          >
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
            <div className={`mt-2.5 border-t border-[var(--border-sidebar)] pt-2 ${railCollapsed ? "lg:hidden" : ""}`}>
              <p className="px-2 pb-1 text-[9.5px] font-semibold uppercase tracking-[0.09em] text-[var(--text-sidebar-muted)]">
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
                      className="group flex w-full items-center justify-between gap-2 rounded-md px-2 py-[5px] text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                      <span className="truncate">{link.label}</span>
                      <FiArrowUpRight
                        size={12}
                        className="shrink-0 text-[var(--text-subtle)] transition-transform group-hover:translate-x-[1px] group-hover:-translate-y-[1px] group-hover:text-[var(--accent)]"
                        aria-hidden="true"
                      />
                    </a>
                  );
                })}
              </div>
            </div>
          </nav>

          {/* Soft bottom gradient fade so nav headings never clip harshly behind the footer */}
          <div
            aria-hidden="true"
            className={`console-rail-fade pointer-events-none absolute inset-x-0 bottom-0 h-8 transition-opacity duration-150 ${
              showBottomFade ? "opacity-100" : "opacity-0"
            }`}
          />
        </div>

        {/* Footer */}
        <div
          className={`shrink-0 border-t border-[var(--border-sidebar)] py-2 ${
            railCollapsed ? "lg:px-1.5 px-2" : "px-2"
          }`}
        >
          {user?.email && (
            <div
              className={`mb-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 dark:bg-white/[0.03] ${
                railCollapsed ? "lg:hidden" : ""
              }`}
            >
              <p className="truncate text-[11px] font-medium text-[var(--text-primary)]" title={user.email}>
                {user.email}
              </p>
              {user?.role && (
                <span className="mt-1 inline-flex items-center rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-[1px] text-[9px] font-semibold uppercase tracking-[0.06em] text-[var(--accent-ink)]">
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
              title="Settings"
              aria-label="Settings"
              className={`flex w-full items-center rounded-md text-left text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] ${
                railCollapsed ? "lg:h-8 lg:justify-center lg:px-0 gap-2 px-2 py-[6px]" : "gap-2 px-2 py-[6px]"
              }`}
            >
              <FiSettings size={14} className="shrink-0 text-[var(--text-sidebar-muted)]" />
              <span className={railCollapsed ? "lg:hidden" : ""}>Settings</span>
            </button>
            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className={`flex w-full items-center rounded-md text-left text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)] ${
                railCollapsed ? "lg:h-8 lg:justify-center lg:px-0 gap-2 px-2 py-[6px]" : "gap-2 px-2 py-[6px]"
              }`}
            >
              <FiLogOut size={14} className="shrink-0 text-[var(--text-sidebar-muted)]" />
              <span className={railCollapsed ? "lg:hidden" : ""}>Sign out</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile-only bottom navigation bar (hidden on desktop lg+) */}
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
                className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10.5px] font-medium transition active:scale-95 ${
                  active
                    ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon size={16} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setIsMobileOpen?.((v) => !v)}
            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[10.5px] font-medium transition active:scale-95 ${
              isMobileOpen
                ? "bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            }`}
          >
            <FiMenu size={16} />
            <span className="truncate">More</span>
          </button>
        </div>
      </nav>

      {showSettingsModal && (
        <Suspense fallback={null}>
          <AdminSettingsModal open={showSettingsModal} onClose={() => setShowSettingsModal(false)} />
        </Suspense>
      )}
    </>
  );
}

export default memo(AdminSidebar);
