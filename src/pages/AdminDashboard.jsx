import { Component, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useHostelOrders } from "../context/HostelAuthContext";
import { useStore } from "../context/StoreContext";
import { useUrlState } from "../hooks/useUrlState";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import AdminOverviewTab from "../components/Overview/AdminOverviewTab";
import ConsoleSkeleton from "../components/ui/ConsoleSkeleton";
import OrderAcceptanceToggle from "../components/Shared/OrderAcceptanceToggle";
import { FiFileText } from "react-icons/fi";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import { ADMIN_TAB_ROUTES, getAdminTabConfig } from "../config/adminTabs";
import { getMonthStartString, getTodayString, useAdminDashboardData } from "../hooks/useAdminDashboardData";
import { useKpiMonths } from "../utils/kpiMonths";
import { lazyWithRetry } from "../utils/lazyWithRetry";
import { readOverviewSnapshot, writeOverviewSnapshot } from "../utils/overviewSnapshotCache";
import { scheduleIdleRoutePrefetch } from "../utils/routePrefetch";

const AdminDashboardKpis = lazyWithRetry(() => import("../components/Overview/AdminDashboardKpis"));
const AdminPageActions = lazyWithRetry(() => import("../components/Shared/AdminPageActions"));
const DestructiveConfirmModal = lazyWithRetry(() => import("../components/Shared/DestructiveConfirmModal"));

const AdvancedKpis = lazyWithRetry(() => import("../components/Overview/AdvancedKpis"));
const OpsRevenueDashboard = lazyWithRetry(() => import("../components/Overview/OpsRevenueDashboard"));
const CustomerAcquisitionDashboard = lazyWithRetry(() => import("../components/Overview/CustomerAcquisitionDashboard"));
const AdminIssuesTab = lazyWithRetry(() => import("../components/Issues/AdminIssuesTab"));
const InvoiceGeneratorModal = lazyWithRetry(() => import("../components/Shared/InvoiceGeneratorModal"));
const AdminAddOrderModal = lazyWithRetry(() => import("../components/Shared/AdminAddOrderModal"));

// Keeps one broken tab from taking down the whole dashboard, and shows the error.
class TabErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, errorInfo) {
    console.error(`Admin tab "${this.props.tab}" failed to render:`, error, errorInfo);
  }

  componentDidUpdate(prevProps) {
    if (prevProps.tab !== this.props.tab && this.state.error) this.setState({ error: null });
  }

  render() {
    if (this.state.error) {
      return (
        <div
          className="mx-4 my-4 rounded-xl border px-4 py-3 text-sm lg:mx-8"
          style={{
            borderColor: "var(--sem-rose-bd)",
            backgroundColor: "var(--sem-rose-bg)",
            color: "var(--sem-rose-fg)",
          }}
        >
          <p className="font-semibold">This section failed to load.</p>
          <pre className="mt-2 whitespace-pre-wrap text-xs opacity-90">{String(this.state.error)}</pre>
        </div>
      );
    }
    return this.props.children;
  }
}

const MONTH_NAME = (d) => d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const longDate = () => new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const PAGE_HEADINGS = {
  overview: { title: "Business overview", subtitle: () => `${longDate()} · Live operations & revenue` },
  analytics: { title: "Analytics", subtitle: () => `Detailed reports · ${longDate()}` },
  kpis: {
    title: "Advanced KPIs",
    subtitle: ({ kpiMonths }) => `${MONTH_NAME(kpiMonths.lastMonth)} compared with ${MONTH_NAME(kpiMonths.before)} · Monthly review`,
  },
  issues: { title: "Issues", subtitle: "Resolve the highest-priority open issues first." },
};

export default function AdminDashboard() {
  const navigate = useNavigate();
  const location = useLocation();
  const { client, orders: baseOrders, logout, isDataLoaded, isIssuesLoaded, isViewer, canAccessTab, permissions, hasAdminPermissions } = useHostelOrders();
  const { activeStoreId } = useStore();
  const isAndesAdmin = Boolean(hasAdminPermissions || client?.role === "admin");
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [showAddOrder, setShowAddOrder] = useState(false);
  const [urlTab, setUrlTab] = useUrlState("tab", "overview");
  const activeTab = useMemo(() => {
    const requested = location.state?.initialTab || location.state?.tab || urlTab || "overview";
    if (canAccessTab(requested)) return requested;
    return ["overview", "issues", "kpis", "analytics"].find((t) => canAccessTab(t)) || "overview";
  }, [location.state?.initialTab, location.state?.tab, urlTab, canAccessTab]);
  const [dateFrom, setDateFrom] = useUrlState("from", () => getMonthStartString());
  const [dateTo, setDateTo] = useUrlState("to", () => getTodayString());
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [saveMessage, setSaveMessage] = useState(null);
  const [overviewSubView, setOverviewSubView] = useUrlState("view", "acquisition");
  const kpiMonths = useKpiMonths();

  useEffect(() => {
    const targetTab = location.state?.initialTab || location.state?.tab;
    if (!targetTab || !canAccessTab(targetTab)) return;
    if (ADMIN_TAB_ROUTES[targetTab]) {
      navigate(ADMIN_TAB_ROUTES[targetTab], { replace: true });
      return;
    }
    setUrlTab(targetTab);
  }, [location.state?.initialTab, location.state?.tab, canAccessTab, navigate, setUrlTab]);

  useEffect(() => {
    if (urlTab && !canAccessTab(urlTab)) {
      const fallback = ["overview", "issues", "kpis", "analytics"].find((t) => canAccessTab(t)) || "overview";
      if (fallback !== urlTab) setUrlTab(fallback);
    }
  }, [urlTab, canAccessTab, setUrlTab, client]);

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
    handleAddIssue,
    handleAddOrder,
    handleDeleteData,
    pendingDelete,
    confirmPendingDelete,
    cancelPendingDelete,
    handleEditIssue,
    handleEditOrder,
    loading,
    orders,
    screenStats,
    searchStats,
    stats,
    totalUsers,
  } = useAdminDashboardData({
    activeTab,
    baseOrders,
    dateFrom,
    dateTo,
  });

  const activeTabConfig = getAdminTabConfig(activeTab);
  const isCurrentFilterShowingDate = useCallback((targetDate) => {
    if (!targetDate) return true;
    if (dateFrom && targetDate < dateFrom) return false;
    if (dateTo && targetDate > dateTo) return false;
    return true;
  }, [dateFrom, dateTo]);

  const handleTabChange = useCallback((tab) => {
    window.scrollTo({ top: 0, behavior: "smooth" });
    setIsMobileMenuOpen(false);
    if (ADMIN_TAB_ROUTES[tab]) {
      navigate(ADMIN_TAB_ROUTES[tab]);
      return;
    }
    setUrlTab(tab);
  }, [navigate, setUrlTab]);

  // From the Overview links: open a tab, optionally on one analytics report.
  const goTo = useCallback((tab, sub) => {
    if (tab === "regular" && sub === "overdue") {
      navigate("/admin/regular-orders?filter=overdue");
      return;
    }
    if (sub) setOverviewSubView(sub);
    handleTabChange(tab);
  }, [handleTabChange, navigate]);

  useEffect(() => {
    if (!saveMessage) return undefined;
    const timeoutId = window.setTimeout(() => setSaveMessage(null), 4500);
    return () => window.clearTimeout(timeoutId);
  }, [saveMessage]);

  const overviewPeriodKey = `${dateFrom || ""}|${dateTo || ""}`;
  const cachedOverviewEntry = useMemo(
    () =>
      activeTab === "overview" && client?.uid
        ? readOverviewSnapshot({
            uid: client.uid,
            storeId: activeStoreId || "all",
            periodKey: overviewPeriodKey,
          })
        : null,
    [activeTab, client?.uid, activeStoreId, overviewPeriodKey]
  );
  const showOverviewFromCache =
    activeTab === "overview" && !isDataLoaded && Boolean(cachedOverviewEntry?.data);

  const handleOverviewSnapshotReady = useCallback(
    (snapshotData) => {
      if (!isDataLoaded || !client?.uid || !snapshotData) return;
      const meta = snapshotData?.meta;
      const actualPeriodKey = meta?.isAllTime
        ? "all"
        : meta?.start && meta?.end
          ? `${meta.start}|${meta.end}`
          : overviewPeriodKey;
      writeOverviewSnapshot({
        uid: client.uid,
        storeId: activeStoreId || "all",
        periodKey: actualPeriodKey,
        data: snapshotData,
        openIssuesCount: stats.openIssuesCount,
      });
    },
    [isDataLoaded, client?.uid, activeStoreId, overviewPeriodKey, stats.openIssuesCount]
  );

  useEffect(() => {
    if (isDataLoaded || Boolean(cachedOverviewEntry?.data)) {
      scheduleIdleRoutePrefetch(activeTab);
    }
  }, [isDataLoaded, cachedOverviewEntry?.data, activeTab]);

  // A single registry keeps tab rendering in one place instead of scattering conditionals.
  const activeTabPanel = useMemo(() => {
    const panels = {
      overview: (
        <StoreScopeGate>
          <AdminOverviewTab
            orders={baseOrders}
            dateFrom={dateFrom}
            setDateFrom={setDateFrom}
            dateTo={dateTo}
            setDateTo={setDateTo}
            onGo={goTo}
            cachedSnapshot={showOverviewFromCache ? cachedOverviewEntry?.data || null : null}
            isLiveSynced={isDataLoaded}
            onSnapshotReady={handleOverviewSnapshotReady}
          />
        </StoreScopeGate>
      ),
      analytics: (
        <div className="space-y-5 px-4 pb-10 pt-4 lg:px-8">
          <div className="flex gap-6 border-b" style={{ borderColor: "var(--border-hairline)" }}>
            {[["acquisition", "Customer acquisition & orders"], ["ops", "Operations & revenue breakdown"]].map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setOverviewSubView(key)}
                className={`-mb-px border-b-2 pb-3 text-[13px] font-medium transition-colors ${
                  overviewSubView === key
                    ? "border-[var(--accent)] text-[var(--accent)]"
                    : "border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {overviewSubView === "acquisition" ? (
            <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
              <CustomerAcquisitionDashboard orders={baseOrders} />
            </Suspense>
          ) : (
            <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
              <OpsRevenueDashboard orders={baseOrders} />
            </Suspense>
          )}
        </div>
      ),
      kpis: (
        <Suspense fallback={<div className="px-4 py-4 lg:px-8"><ConsoleSkeleton variant="page" rows={4} /></div>}>
          <AdvancedKpis orders={baseOrders} />
        </Suspense>
      ),
      regular: null, // Handled by dedicated /admin/regular-orders route
      issues: (
        <StoreScopeGate>
          <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
            <AdminIssuesTab
              orders={baseOrders}
              onAddIssue={!isViewer ? handleAddIssue : undefined}
              onEditIssue={!isViewer ? handleEditIssue : undefined}
              onDeleteIssue={!isViewer && permissions.canDelete ? handleDeleteData : undefined}
            />
          </Suspense>
        </StoreScopeGate>
      ),
      expenses: null, // Handled by dedicated /admin/expenses route
    };

    return panels[activeTab] || null;
  }, [
    activeTab,
    baseOrders,
    dateFrom,
    dateTo,
    handleAddIssue,
    handleDeleteData,
    handleEditIssue,
    goTo,
    overviewSubView,
    setDateFrom,
    setDateTo,
    isViewer,
    permissions.canDelete,
    showOverviewFromCache,
    cachedOverviewEntry?.data,
    isDataLoaded,
    handleOverviewSnapshotReady,
  ]);

  return (

    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab={activeTab}
        setActiveTab={handleTabChange}
        issuesCount={isIssuesLoaded && isDataLoaded ? stats.openIssuesCount : (cachedOverviewEntry?.openIssuesCount || 0)}
        user={client}
        onLogout={logout}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={setIsSidebarCollapsed}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      <main className="flex flex-1 flex-col min-h-screen min-w-0 pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title={PAGE_HEADINGS[activeTab]?.title || activeTabConfig.title}
          subtitle={typeof PAGE_HEADINGS[activeTab]?.subtitle === "function" ? PAGE_HEADINGS[activeTab].subtitle({ kpiMonths }) : PAGE_HEADINGS[activeTab]?.subtitle}
          compact={activeTab === "overview"}
          onMenuClick={() => setIsMobileMenuOpen(true)}
          actions={activeTab === "overview" && !isViewer ? (
            <>
              {isAndesAdmin && <OrderAcceptanceToggle />}
              <button
                type="button"
                onClick={() => setShowInvoiceModal(true)}
                className="console-btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-[12px] font-medium whitespace-nowrap"
              >
                <FiFileText size={13} />
                <span className="hidden sm:inline">Invoice</span>
              </button>
            </>
          ) : null}
        />

        <div className={activeTab === "issues" ? "px-4 pb-10 pt-4 lg:px-8" : ""}>
          {saveMessage && (
            <div className="mx-4 mb-4 mt-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm font-medium text-amber-700 dark:text-amber-300 lg:mx-8">
              {saveMessage}
            </div>
          )}

          {/* Show instant cached Overview snapshot while live Firebase sync runs in background */}
          {!showOverviewFromCache && (loading || !(activeTab === "issues" ? (isIssuesLoaded && isDataLoaded) : isDataLoaded)) ? (
            activeTab === "overview" ? (
              <ConsoleSkeleton variant="overview" />
            ) : (
              <div className="px-4 py-4 lg:px-8"><ConsoleSkeleton variant="page" /></div>
            )
          ) : (
            <>
              {activeTabConfig.showHeaderActions && !isViewer && (
                <Suspense fallback={null}>
                  <AdminPageActions
                    activeTab={activeTab}
                    onGenerateInvoice={() => setShowInvoiceModal(true)}
                    onLogOrder={() => setShowAddOrder(true)}
                  />
                </Suspense>
              )}

              {activeTabConfig.showKpis && (
                <Suspense fallback={null}>
                  <AdminDashboardKpis
                    activeTab={activeTab}
                    columnsClass={activeTabConfig.kpiColumnsClass}
                    onTabChange={handleTabChange}
                    stats={stats}
                  />
                </Suspense>
              )}

              <div className="animate-fade-in"><TabErrorBoundary tab={activeTab}>{activeTabPanel}</TabErrorBoundary></div>
            </>
          )}
        </div>
      </main>

      {showInvoiceModal && (
        <Suspense fallback={null}>
          <InvoiceGeneratorModal
            isOpen={showInvoiceModal}
            onClose={() => setShowInvoiceModal(false)}
            orders={baseOrders}
          />
        </Suspense>
      )}

      {showAddOrder && (
        <Suspense fallback={null}>
          <AdminAddOrderModal
            isOpen={showAddOrder}
            onClose={() => setShowAddOrder(false)}
            onSuccess={({ orderDate, propertyName }) => {
              const isVisibleInCurrentFilter = isCurrentFilterShowingDate(orderDate);
              setSaveMessage(
                isVisibleInCurrentFilter
                  ? `Order saved for ${propertyName} on ${orderDate}.`
                  : `Order saved for ${propertyName} on ${orderDate}. It may be hidden by the current date filter.`
              );
            }}
          />
        </Suspense>
      )}

      {pendingDelete && (
        <Suspense fallback={null}>
          <DestructiveConfirmModal
            open={Boolean(pendingDelete)}
            tone="danger"
            requireReason
            confirmKeyword="DELETE"
            title="Permanently Delete Record?"
            subtitle="Archived to Deletion Reports"
            targetLabel={pendingDelete?.label || ""}
            consequences={pendingDelete?.consequences || []}
            confirmLabel="Permanently Delete"
            onConfirm={async (reason) => {
              await confirmPendingDelete(reason);
              setSaveMessage(`Deleted ${pendingDelete?.label || "record"} and archived to Deletion Reports.`);
            }}
            onClose={cancelPendingDelete}
          />
        </Suspense>
      )}

    </div>
  );
}
