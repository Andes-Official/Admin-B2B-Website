import { Suspense, useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiCheck, FiEdit3, FiPlus } from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import AdminRegularTab from "../components/AdminRegularTab";
import { lazyWithRetry } from "../utils/lazyWithRetry";

const CreateOrderLinkModal = lazyWithRetry(() => import("../components/DarkStore/CreateOrderLinkModal"));
import { useHostelOrders } from "../context/HostelAuthContext";
import { useAdminDashboardData } from "../hooks/useAdminDashboardData";
import LoadingSpinner from "../components/Shared/LoadingSpinner";
import DashboardSkeleton from "../components/Shared/DashboardSkeleton";
import SectionErrorBoundary from "../components/Shared/SectionErrorBoundary";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";

export default function AdminRegularOrders() {
  const navigate = useNavigate();
  const { client, orders: baseOrders, logout, isDataLoaded, isViewer, permissions } = useHostelOrders();
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [createOrderOpen, setCreateOrderOpen] = useState(false);
  const [orderToast, setOrderToast] = useState("");

  useEffect(() => {
    const handleResize = () => {
      const isMobile = window.innerWidth < 1024;
      setIsSidebarCollapsed(isMobile);
      if (!isMobile) setIsMobileMenuOpen(false);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const {
    handleAddOrder,
    handleDeleteData,
    pendingDelete,
    confirmPendingDelete,
    cancelPendingDelete,
    handleEditOrder,
    loading,
    totalUsers,
    registeredUserIds,
  } = useAdminDashboardData({
    activeTab: "regular",
    baseOrders,
    dateFrom: null,
    dateTo: null,
  });

  const handleSidebarTabChange = useCallback((tab) => {
    setIsMobileMenuOpen(false);
    if (tab === "regular") return;
    if (tab === "b2b") { navigate("/admin/b2b-orders"); return; }
    if (tab === "investors") { navigate("/admin/investors"); return; }
    if (tab === "expenses") { navigate("/admin/expenses"); return; }
    if (tab === "salaries") { navigate("/admin/salaries"); return; }
    if (tab === "calculator") { navigate("/admin/calculator"); return; }
    if (tab === "dailyReport") { navigate("/admin/daily-report"); return; }
    if (tab === "services") { navigate("/admin/services"); return; }
    if (tab === "wallets") { navigate("/admin/wallets"); return; }
    if (tab === "dataExport") { navigate("/admin/data-export"); return; }
    if (tab === "metaleads") { navigate("/admin/meta-leads"); return; }
    if (tab === "coupons") { navigate("/admin/coupons"); return; }
    navigate("/admin", { state: { initialTab: tab } });
  }, [navigate]);

  if (loading) return <LoadingSpinner fullscreen />;

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="regular"
        setActiveTab={handleSidebarTabChange}
        user={client}
        onLogout={logout}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={setIsSidebarCollapsed}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="B2C Orders"
          subtitle="Track consumer orders and delivery exceptions."
          onMenuClick={() => setIsMobileMenuOpen(true)}
          actions={!isViewer ? (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => navigate("/admin/order-editor")}
                className="console-btn-secondary h-8 whitespace-nowrap px-2.5 sm:px-3"
              >
                <FiEdit3 size={13} />
                <span className="hidden sm:inline">Order Editor</span>
              </button>
              <button
                type="button"
                onClick={() => setCreateOrderOpen(true)}
                className="console-btn-primary h-8 whitespace-nowrap px-2.5 sm:px-3"
              >
                <FiPlus size={14} />
                <span className="hidden sm:inline">Create Order</span>
              </button>
            </div>
          ) : null}
        />

        <StoreScopeGate>
          {orderToast && (
            <div
              className="mx-4 mt-3 flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[12.5px] font-semibold lg:mx-6"
              style={{
                borderColor: "var(--sem-emerald-bd)",
                backgroundColor: "var(--sem-emerald-bg)",
                color: "var(--sem-emerald-fg)",
              }}
            >
              <FiCheck size={14} className="shrink-0" />
              <span>{orderToast}</span>
            </div>
          )}

          <div className="px-4 pb-10 pt-4 lg:px-6 lg:pt-5">
            {!isDataLoaded ? (
              <DashboardSkeleton />
            ) : (
              <SectionErrorBoundary section="regular-orders" title="B2C Orders could not be displayed">
                <AdminRegularTab
                  orders={baseOrders}
                  baseOrders={baseOrders}
                  registeredUserIds={registeredUserIds}
                  totalRegisteredUsers={totalUsers > 0 ? totalUsers : null}
                  onAddOrder={!isViewer ? () => setCreateOrderOpen(true) : undefined}
                  onEditOrder={!isViewer ? handleEditOrder : undefined}
                  onDeleteOrder={!isViewer && permissions?.canDelete ? handleDeleteData : undefined}
                />
              </SectionErrorBoundary>
            )}
          </div>
        </StoreScopeGate>
      </main>

      <DestructiveConfirmModal
        open={Boolean(pendingDelete)}
        tone="danger"
        requireReason
        confirmKeyword="DELETE"
        title="Permanently Delete Order?"
        subtitle="Archived to Deletion Reports"
        targetLabel={pendingDelete?.label || ""}
        consequences={pendingDelete?.consequences || []}
        confirmLabel="Permanently Delete Order"
        onConfirm={confirmPendingDelete}
        onClose={cancelPendingDelete}
      />

      {createOrderOpen && (
        <Suspense fallback={null}>
          <CreateOrderLinkModal
            open={createOrderOpen}
            user={client}
            onClose={() => setCreateOrderOpen(false)}
            onSaved={(msg) => {
              setOrderToast(msg);
              window.setTimeout(() => setOrderToast((cur) => (cur === msg ? "" : cur)), 5000);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
