import { useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiKey, FiLogOut, FiSettings } from "react-icons/fi";
import { ADMIN_TAB_ROUTES, getNavGroupsForUser } from "../../config/adminTabs";
import ChangePasswordModal from "../Shared/ChangePasswordModal";
import AdminSettingsModal from "../Shared/AdminSettingsModal";

// Keep sidebar scroll position steady across page navigations so clicking a tab never jumps the menu.
let savedSidebarScrollTop = 0;

export default function AdminSidebar({ activeTab, setActiveTab, user, onLogout, isMobileOpen, setIsMobileOpen }) {
  const navigate = useNavigate();
  const navRef = useRef(null);
  const [showPwModal, setShowPwModal] = useState(false);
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
          {getNavGroupsForUser(user).map((group) => (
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
            onClick={() => {
              setIsMobileOpen?.(false);
              setShowPwModal(true);
            }}
            className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] font-medium text-[#e4eee9] hover:bg-[#285143] hover:text-white"
          >
            <FiKey size={15} /> Change password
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
      <AdminSettingsModal open={showSettingsModal} onClose={() => setShowSettingsModal(false)} />
      <ChangePasswordModal open={showPwModal} onClose={() => setShowPwModal(false)} />
    </>
  );
}
