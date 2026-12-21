import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiBox, FiGrid, FiLogOut, FiMenu, FiPackage, FiSettings, FiTruck } from "react-icons/fi";
import { ADMIN_TAB_ROUTES, getNavGroupsForUser } from "../../config/adminTabs";
import AdminSettingsModal from "../Shared/AdminSettingsModal";

// Keep sidebar scroll position steady across page navigations so clicking a tab never jumps the menu.
let savedSidebarScrollTop = 0;

export default function AdminSidebar({ activeTab, setActiveTab, user, onLogout, isMobileOpen, setIsMobileOpen }) {
  const navigate = useNavigate();
  const navRef = useRef(null);
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  useLayoutEffect(() => {
    if (navRef.current && savedSidebarScrollTop > 0) {
      navRef.current.scrollTop = savedSidebarScrollTop;
    }
  }, []);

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
      { key: "regular", label: "Orders", icon: FiPackage },
      { key: "darkstore", label: "Store", icon: FiBox },
      { key: "riders", label: "Riders", icon: FiTruck },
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
    // From any dedicated sub-page (/admin/dark-store, /admin/staff, etc.), route cleanly back to /admin with the chosen tab.
    navigate("/admin", { state: { initialTab: key } });
  };

  return (
    <>
      {isMobileOpen && (
        <div className="fixed inset-0 z-50 bg-[#10292188] backdrop-blur-sm lg:hidden" onClick={() => setIsMobileOpen?.(false)} />
      )}

      <aside
        className={`fixed left-0 top-0 z-50 flex h-screen w-[218px] flex-col bg-[#112d25] text-[#e4eee9] transition-transform duration-300
          ${isMobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"}`}
        style={{ fontFamily: "DM Sans, sans-serif" }}
      >
        <div className="flex items-center gap-2.5 px-5 pb-4 pt-6">
          <span className="grid h-[33px] w-[33px] place-items-center rounded-[9px] bg-[#bceb90]">
            <img src="/andes-logo.png" alt="" className="h-[22px] w-[22px] object-contain" />
          </span>
          <span className="text-[28px] font-extrabold leading-none tracking-[-1.5px] text-white">andes</span>
        </div>

        <nav
          ref={navRef}
          onScroll={(e) => {
            savedSidebarScrollTop = e.currentTarget.scrollTop;
          }}
          className="andes-sidebar-scroll flex-1 overflow-y-auto px-3 pb-4"
        >
          {navGroups.map((group) => (
            <div key={group.label} className="mb-2">
              <p className="px-2.5 pb-1.5 pt-4 text-[10px] font-bold uppercase tracking-[0.14em] text-[#9dbab0]">{group.label}</p>
              {group.items.map(([key, label]) => {
                const active = activeTab === key;
                const launch = key === "analytics";
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => open(key)}
                    aria-current={active ? "page" : undefined}
                    className={`my-0.5 flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[14px] font-medium transition-colors ${
                      active
                        ? "bg-[#285143] text-white"
                        : launch
                          ? "border border-[#568577] text-[#d6f9b7] hover:bg-[#285143] hover:text-white"
                          : "text-[#e4eee9] hover:bg-[#285143] hover:text-white"
                    }`}
                  >
                    <span>{label}</span>
                    {launch && <span aria-hidden="true">↗</span>}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 px-3 py-3">
          {user?.email && (
            <div className="px-2.5 pb-1.5">
              <p className="truncate text-[11px] text-[#9dbab0]">{user.email}</p>
              {user?.role && (
                <span className="mt-0.5 inline-block rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[#bceb90]">
                  {user.role}{user.role === "developer" && user.adminPermissions ? " + admin" : ""}
                </span>
              )}
            </div>
          )}
          <button
            type="button"
            onClick={() => {
              setIsMobileOpen?.(false);
              setShowSettingsModal(true);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#e4eee9] hover:bg-[#285143] hover:text-white"
          >
            <FiSettings size={15} /> Settings
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#e4eee9] hover:bg-[#285143] hover:text-white"
          >
            <FiLogOut size={15} /> Sign out
          </button>
        </div>
      </aside>

      {/* Mobile-only native bottom navigation bar (hidden on desktop lg+) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-slate-200/90 bg-white/95 shadow-[0_-6px_24px_rgba(17,45,37,0.08)] backdrop-blur-md lg:hidden"
        style={{
          fontFamily: "DM Sans, sans-serif",
          paddingBottom: "env(safe-area-inset-bottom, 0px)",
        }}
      >
        <div className="mx-auto flex max-w-lg items-stretch justify-around px-1 py-1.5">
          {mobileBottomTabs.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => open(item.key)}
                className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10.5px] font-extrabold transition active:scale-95 ${
                  active ? "bg-[#112d25] text-[#bceb90]" : "text-slate-500 hover:text-slate-900"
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
            className={`flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1.5 text-[10.5px] font-extrabold transition active:scale-95 ${
              isMobileOpen ? "bg-[#112d25] text-[#bceb90]" : "text-slate-500 hover:text-slate-900"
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
