import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { FiLock } from "react-icons/fi";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { getFirstAllowedRouteForUser } from "../../config/adminTabs";
import LoadingSpinner from "../Shared/LoadingSpinner";

export default function AdminRoute({ children, tabKey }) {
    const { client, isAdmin, authResolved, canAccessTab, logout } = useHostelAuth();
    const navigate = useNavigate();
    const location = useLocation();

    // Wait for auth to resolve before deciding access — prevents stale cached
    // sessionStorage rendering protected routes for revoked/disabled staff.
    if (!authResolved) return <LoadingSpinner fullscreen message="Authenticating..." />;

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
            <div className="flex min-h-screen items-center justify-center bg-[#f3f6f2] p-6" style={{ fontFamily: "DM Sans, sans-serif" }}>
                <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-6 text-center shadow-sm">
                    <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-amber-50 text-amber-700">
                        <FiLock size={22} />
                    </div>
                    <h2 className="text-lg font-extrabold text-slate-900">Access Restricted</h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                        Your account ({client.email}, role: <b>{client.role}</b>) does not have permission to view this section.
                    </p>
                    <div className="mt-5 flex justify-center gap-2">
                        <button
                            type="button"
                            onClick={() => navigate(first.path, { replace: true, state: { initialTab: first.tabKey } })}
                            className="rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a4337]"
                        >
                            Go to Allowed Workspace
                        </button>
                        <button
                            type="button"
                            onClick={logout}
                            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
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
