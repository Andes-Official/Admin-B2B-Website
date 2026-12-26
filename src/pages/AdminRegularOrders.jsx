import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FiCheck, FiEdit3, FiMenu, FiInbox, FiPlus } from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import AdminRegularTab from "../components/AdminRegularTab";
import CreateOrderLinkModal from "../components/DarkStore/CreateOrderLinkModal";
import { useHostelOrders } from "../context/HostelAuthContext";
import { useAdminDashboardData } from "../hooks/useAdminDashboardData";
import LoadingSpinner from "../components/Shared/LoadingSpinner";
import DashboardSkeleton from "../components/Shared/DashboardSkeleton";

import SectionErrorBoundary from "../components/Shared/SectionErrorBoundary";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";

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
    <div className="flex min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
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

      <main
        className={`flex min-h-screen flex-1 flex-col transition-all duration-300 ${
          isSidebarCollapsed ? "lg:ml-[80px]" : "lg:ml-[218px]"
        } ml-0`}
      >
        {/* Clean page-level top bar — no global date picker, no expenses/calculator shortcuts */}
        <AdminPageHeader
          title="B2C Orders"
          subtitle="Track consumer orders and delivery exceptions."
          onMenuClick={() => setIsMobileMenuOpen(true)}
          actions={!isViewer ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => navigate("/admin/order-editor")}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-extrabold text-slate-800 shadow-sm hover:bg-slate-50"
              >
                <FiEdit3 size={13} /> Order Editor
              </button>
              <button
                type="button"
                onClick={() => setCreateOrderOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#112d25] px-4 py-2 text-xs font-extrabold text-[#bceb90] shadow-sm hover:bg-[#193d33]"
              >
                <FiPlus size={14} /> Create Order
              </button>
            </div>
          ) : null}
        />

        {orderToast && (
          <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-900 lg:mx-10">
            <FiCheck size={14} className="text-emerald-700" />
            <span>{orderToast}</span>
          </div>
        )}

        <div className="px-4 pb-10 pt-6 lg:px-10">
          {!isDataLoaded ? (
            <DashboardSkeleton />
          ) : (
            <SectionErrorBoundary section="regular-orders" title="B2C Orders could not be displayed">
              <AdminRegularTab
                orders={baseOrders}
                baseOrders={baseOrders}
                registeredUserIds={registeredUserIds}
                onAddOrder={!isViewer ? () => setCreateOrderOpen(true) : undefined}
                onEditOrder={!isViewer ? handleEditOrder : undefined}
                onDeleteOrder={!isViewer && permissions?.canDelete ? handleDeleteData : undefined}
              />
            </SectionErrorBoundary>
          )}
        </div>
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
        <CreateOrderLinkModal
          open={createOrderOpen}
          user={client}
          onClose={() => setCreateOrderOpen(false)}
          onSaved={(msg) => {
            setOrderToast(msg);
            window.setTimeout(() => setOrderToast((cur) => (cur === msg ? "" : cur)), 5000);
          }}
        />
      )}
    </div>
  );
}
