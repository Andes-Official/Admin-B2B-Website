import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { FiLock } from "react-icons/fi";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { getFirstAllowedRouteForUser } from "../../config/adminTabs";
import AdminSidebar from "../Layout/AdminSidebar";
import ConsoleSkeleton from "../ui/ConsoleSkeleton";

function ConsoleHydrationShell({ tabKey, client, logout }) {
  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      <AdminSidebar
        activeTab={tabKey}
        user={client}
        onLogout={logout}
        isMobileOpen={false}
        setIsMobileOpen={() => {}}
      />
      <main className="ml-0 flex min-h-screen flex-1 flex-col lg:ml-[var(--admin-rail-w,212px)]">
        <div className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-topbar)] px-4 backdrop-blur-md lg:px-7">
          <div className="console-skeleton h-4 w-36" />
          <div className="flex items-center gap-2">
            <div className="console-skeleton h-8 w-36 rounded-lg" />
            <div className="console-skeleton h-8 w-8 rounded-lg" />
          </div>
        </div>
        <ConsoleSkeleton variant={tabKey === "overview" ? "overview" : "page"} rows={6} />
      </main>
    </div>
  );
}

export default function AdminRoute({ children, tabKey }) {
  const { client, isAdmin, authResolved, canAccessTab, logout } = useHostelAuth();
  const navigate = useNavigate();
  const location = useLocation();

  // Never flash a fullscreen "Authenticating..." spinner when a cached admin
  // session already exists — render the real console shell with layout-matched
  // skeletons while Firebase Auth silently verifies validity & revocation state.
  if (!authResolved) {
    if (client && isAdmin && client.disabled !== true) {
      return <ConsoleHydrationShell tabKey={tabKey} client={client} logout={logout} />;
    }
    return (
      <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
        <ConsoleSkeleton variant="page" rows={5} className="mx-auto max-w-6xl pt-12" />
      </div>
    );
  }

  if (!client) return <Navigate to="/login" replace state={{ from: location }} />;
  if (!isAdmin) return <Navigate to="/client/dashboard" replace />;

  if (tabKey && !canAccessTab(tabKey)) {
    const first = getFirstAllowedRouteForUser(client);
    // If user hit /admin root without 'overview' permission, seamlessly route to their first allowed tab/page.
    if (tabKey === "overview" && first.path !== "/admin") {
      return <Navigate to={first.path} replace />;
    }
    // If their allowed tab lives on /admin (e.g. analytics, kpis, issues), let AdminDashboard handle showing it.
    if (tabKey === "overview" && first.path === "/admin" && canAccessTab(first.tabKey)) {
      return children;
    }
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)] console-font">
        <div className="console-card max-w-md p-6 text-center shadow-[var(--shadow-sm)]">
          <div
            className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl border"
            style={{
              backgroundColor: "var(--sem-amber-bg)",
              borderColor: "var(--sem-amber-bd)",
              color: "var(--sem-amber-fg)",
            }}
          >
            <FiLock size={20} />
          </div>
          <h2 className="font-display text-[17px] font-bold text-[var(--text-primary)]">Access Restricted</h2>
          <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
            Your account ({client.email}, role: <b className="text-[var(--text-primary)]">{client.role}</b>) does not have permission to view this section.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => navigate(first.path, { replace: true, state: { initialTab: first.tabKey } })}
              className="console-btn-primary"
            >
              Go to Allowed Workspace
            </button>
            <button
              type="button"
              onClick={logout}
              className="console-btn-secondary"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  return children;
}
