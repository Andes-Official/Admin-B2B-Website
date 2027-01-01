import { Suspense, useEffect, useState } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { ADMIN_TAB_CONFIG, ADMIN_TAB_ROUTES } from "./config/adminTabs";
import { HostelAuthProvider, useHostelAuth } from "./context/HostelAuthContext";
import { ThemeProvider } from "./context/ThemeContext";
import { StoreProvider, useStore } from "./context/StoreContext";
import { ConsolePreferencesProvider } from "./context/ConsolePreferencesContext";
import { ConsoleNoticeProvider } from "./context/ConsoleNoticeContext";
import { ScreenLockProvider } from "./context/ScreenLockContext";
import AdminRoute from "./components/Auth/AdminRoute";
import ClientProtectedRoute from "./components/Auth/ClientProtectedRoute";
import Login from "./pages/Login";
import ConsoleNoticeHost from "./components/Shared/ConsoleNoticeHost";
import DeployUpdateBanner from "./components/Shared/DeployUpdateBanner";
import PreviewEnvBadge from "./components/Shared/PreviewEnvBadge";
import PwaStatusHost from "./components/Shared/PwaStatusHost";
import ScreenLockOverlay from "./components/Shared/ScreenLockOverlay";
import SectionErrorBoundary from "./components/Shared/SectionErrorBoundary";
import { CommandPalette, ConsoleSkeleton } from "./components/ui";
import { lazyWithRetry } from "./utils/lazyWithRetry";

// Code-split every admin & client page so initial load stays fast and switching tabs stays snappy.
const AdminDashboard = lazyWithRetry(() => import("./pages/AdminDashboard"));
const AdminChecklist = lazyWithRetry(() => import("./pages/AdminChecklist"));
const AdminStoresRegistry = lazyWithRetry(() => import("./pages/AdminStoresRegistry"));
const AdminRegularOrders = lazyWithRetry(() => import("./pages/AdminRegularOrders"));
const AdminOrderWorkbench = lazyWithRetry(() => import("./pages/AdminOrderWorkbench"));
const AdminB2BOrders = lazyWithRetry(() => import("./pages/AdminB2BOrders"));
const InvestorDashboard = lazyWithRetry(() => import("./pages/InvestorDashboard"));
const ClientDashboard = lazyWithRetry(() => import("./pages/ClientDashboard"));
const ClientCategoryOrders = lazyWithRetry(() => import("./pages/ClientCategoryOrders"));
const ClientOrderDetail = lazyWithRetry(() => import("./pages/ClientOrderDetail"));
const AdminSalaries = lazyWithRetry(() => import("./pages/AdminSalaries"));
const AdminServices = lazyWithRetry(() => import("./pages/AdminServices"));
const AdminCouponsOffers = lazyWithRetry(() => import("./pages/AdminCouponsOffers"));
const AdminSubscriptions = lazyWithRetry(() => import("./pages/AdminSubscriptions"));
const AdminAndesPass = lazyWithRetry(() => import("./pages/AdminAndesPass"));
const AdminWallets = lazyWithRetry(() => import("./pages/AdminWallets"));
const AdminDeletionReports = lazyWithRetry(() => import("./pages/AdminDeletionReports"));
const AdminActivityLog = lazyWithRetry(() => import("./pages/AdminActivityLog"));
const AdminStaffAccounts = lazyWithRetry(() => import("./pages/AdminStaffAccounts"));
const AdminStaffs = lazyWithRetry(() => import("./pages/AdminStaffs"));
const AdminDarkStore = lazyWithRetry(() => import("./pages/AdminDarkStore"));
const AdminLiveTracking = lazyWithRetry(() => import("./pages/AdminLiveTracking"));
const AdminServiceCoverage = lazyWithRetry(() => import("./pages/AdminServiceCoverage"));
const AdminBotRequests = lazyWithRetry(() => import("./pages/AdminBotRequests"));
const AdminRiders = lazyWithRetry(() => import("./pages/AdminRiders"));
const AdminAnalytics = lazyWithRetry(() => import("./pages/AdminAnalytics"));
const AdminWebsiteEnhancements = lazyWithRetry(() => import("./pages/AdminWebsiteEnhancements"));
const AdminTierTesting = lazyWithRetry(() => import("./pages/AdminTierTesting"));
const NotFound = lazyWithRetry(() => import("./pages/NotFound"));
const HostelOrderForm = lazyWithRetry(() => import("./pages/HostelOrderForm"));
const CodePrintPage = lazyWithRetry(() => import("./pages/CodePrintPage"));

function RouteFallback() {
  const isOverview =
    typeof window !== "undefined" && /^\/admin\/?$/.test(window.location.pathname);
  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      <div className="hidden lg:block fixed left-0 top-0 h-screen w-[var(--admin-rail-w,212px)] border-r border-[var(--border-sidebar)] bg-[var(--bg-sidebar)]" />
      <div className="flex-1 lg:pl-[var(--admin-rail-w,212px)]">
        <ConsoleSkeleton variant={isOverview ? "overview" : "page"} rows={6} />
      </div>
    </div>
  );
}

function GlobalCommandPalette() {
  const { client, isAdmin } = useHostelAuth();
  const { stores, activeStoreId, setActiveStoreId } = useStore();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const isEditableTarget = (el) => {
      if (!el || typeof el.tagName !== "string") return false;
      const tag = el.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return true;
      return Boolean(el.isContentEditable);
    };

    const onKeyDown = (e) => {
      if (!isAdmin || !client) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((prev) => !prev);
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditableTarget(e.target)) {
        e.preventDefault();
        setOpen(true);
      }
    };

    const onOpenEvent = () => {
      if (isAdmin && client) setOpen(true);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("andes:open-command-palette", onOpenEvent);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("andes:open-command-palette", onOpenEvent);
    };
  }, [isAdmin, client]);

  if (!isAdmin || !client) return null;

  return (
    <CommandPalette
      open={open}
      onClose={() => setOpen(false)}
      user={client}
      stores={stores}
      activeStoreId={activeStoreId}
      onSelectStore={setActiveStoreId}
    />
  );
}

export function resolveAdminPageTitle(pathname = "", search = "") {
  const params = new URLSearchParams(search || "");
  const tabParam = params.get("tab");
  let pageTitle = "";

  const routeEntries = Object.entries(ADMIN_TAB_ROUTES).sort((a, b) => b[1].length - a[1].length);
  const routeMatch = routeEntries.find(([, route]) => pathname === route || pathname.startsWith(`${route}/`));
  if (routeMatch) {
    const cfg = ADMIN_TAB_CONFIG[routeMatch[0]];
    pageTitle = cfg?.navLabel || cfg?.title || "";
  } else if (pathname === "/admin") {
    const cfg = tabParam ? ADMIN_TAB_CONFIG[tabParam] : null;
    pageTitle = cfg?.navLabel || cfg?.title || "Overview";
  } else if (pathname === "/login") {
    pageTitle = "Sign In";
  } else if (pathname.startsWith("/client")) {
    pageTitle = "Client Portal";
  }
  return pageTitle;
}

function RouteTitleSync() {
  const { pathname, search } = useLocation();
  useEffect(() => {
    const isPreview = typeof window !== "undefined" && /^preview\./i.test(window.location.hostname || "");
    const prefix = isPreview ? "[PREVIEW] " : "";
    const pageTitle = resolveAdminPageTitle(pathname, search);
    document.title = pageTitle ? `${prefix}${pageTitle} · Andes Admin` : `${prefix}Andes Admin`;
  }, [pathname, search]);
  return null;
}

function RouteErrorBoundary({ children }) {
  const location = useLocation();
  return (
    <SectionErrorBoundary
      section="portal-route"
      title="This page ran into a problem"
      resetKey={`${location.pathname}${location.search}`}
    >
      {children}
    </SectionErrorBoundary>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <BrowserRouter>
        <RouteTitleSync />
        <HostelAuthProvider>
          <ConsoleNoticeProvider>
            <ConsolePreferencesProvider>
              <ScreenLockProvider>
                <StoreProvider>
                  <RouteErrorBoundary>
                    <Suspense fallback={<RouteFallback />}>
              <Routes>
                {/* Public */}
                <Route path="/" element={<Navigate to="/login" replace />} />
                <Route path="/login" element={<Login />} />
                <Route path="/hostel-order" element={<HostelOrderForm />} />
                <Route path="/code" element={<CodePrintPage />} />

                {/* Admin */}
                <Route path="/admin" element={<AdminRoute tabKey="overview"><AdminDashboard /></AdminRoute>} />
                <Route path="/admin/checklist" element={<AdminRoute tabKey="checklist"><AdminChecklist /></AdminRoute>} />
                <Route path="/admin/stores" element={<AdminRoute tabKey="stores"><AdminStoresRegistry /></AdminRoute>} />
                <Route path="/admin/b2b-orders" element={<AdminRoute tabKey="b2b"><AdminB2BOrders /></AdminRoute>} />
                <Route path="/admin/regular-orders" element={<AdminRoute tabKey="regular"><AdminRegularOrders /></AdminRoute>} />
                <Route path="/admin/order-editor" element={<AdminRoute tabKey="orderEditor"><AdminOrderWorkbench /></AdminRoute>} />
                <Route path="/admin/order-editor/:orderId" element={<AdminRoute tabKey="orderEditor"><AdminOrderWorkbench /></AdminRoute>} />
                <Route path="/admin/issues" element={<AdminRoute tabKey="issues"><Navigate to="/admin?tab=issues" replace /></AdminRoute>} />
                <Route path="/admin/expenses" element={<Navigate to="/admin" replace />} />
                <Route path="/admin/salaries" element={<AdminRoute tabKey="salaries"><AdminSalaries /></AdminRoute>} />
                <Route path="/admin/investors" element={<AdminRoute tabKey="investors"><InvestorDashboard /></AdminRoute>} />
                <Route path="/admin/calculator" element={<Navigate to="/admin" replace />} />
                <Route path="/admin/meta-leads" element={<Navigate to="/admin" replace />} />
                <Route path="/admin/daily-report" element={<Navigate to="/admin" replace />} />
                <Route path="/admin/services" element={<AdminRoute tabKey="services"><AdminServices /></AdminRoute>} />
                <Route path="/admin/subscriptions" element={<AdminRoute tabKey="subscriptions"><AdminSubscriptions /></AdminRoute>} />
                <Route path="/admin/subscriptions/manual" element={<AdminRoute tabKey="subscriptions"><AdminSubscriptions defaultSection="manual" /></AdminRoute>} />
                <Route path="/admin/andes-pass" element={<AdminRoute tabKey="andesPass"><AdminAndesPass /></AdminRoute>} />
                <Route path="/admin/coupons" element={<AdminRoute tabKey="coupons"><AdminCouponsOffers /></AdminRoute>} />
                <Route path="/admin/wallets" element={<AdminRoute tabKey="wallets"><AdminWallets /></AdminRoute>} />
                <Route path="/admin/deletion-reports" element={<AdminRoute tabKey="deletionReports"><AdminDeletionReports /></AdminRoute>} />
                <Route path="/admin/activity-log" element={<AdminRoute tabKey="activityLog"><AdminActivityLog /></AdminRoute>} />
                <Route path="/admin/staffs" element={<AdminRoute tabKey="staffs"><AdminStaffs /></AdminRoute>} />
                <Route path="/admin/staff" element={<AdminRoute tabKey="staff"><AdminStaffAccounts /></AdminRoute>} />
                <Route path="/admin/dark-store" element={<AdminRoute tabKey="darkStore"><AdminDarkStore /></AdminRoute>} />
                <Route path="/admin/live-tracking" element={<AdminRoute tabKey="liveTracking"><AdminLiveTracking /></AdminRoute>} />
                <Route path="/admin/service-coverage" element={<AdminRoute tabKey="serviceCoverage"><AdminServiceCoverage /></AdminRoute>} />
                <Route path="/admin/bot-requests" element={<AdminRoute tabKey="botRequests"><AdminBotRequests /></AdminRoute>} />
                <Route path="/admin/riders" element={<AdminRoute tabKey="riders"><AdminRiders /></AdminRoute>} />
                <Route path="/admin/analytics" element={<AdminRoute tabKey="analytics"><AdminAnalytics /></AdminRoute>} />
                <Route path="/admin/analytics/:report" element={<AdminRoute tabKey="analytics"><AdminAnalytics /></AdminRoute>} />
                <Route path="/admin/website-enhancements" element={<AdminRoute tabKey="websiteEnhancements"><AdminWebsiteEnhancements /></AdminRoute>} />
                <Route path="/admin/tier-testing" element={<AdminRoute tabKey="devTierTesting"><AdminTierTesting /></AdminRoute>} />
                <Route path="/admin/data-export" element={<Navigate to="/admin" replace />} />

                {/* Client Portal */}
                <Route path="/client/dashboard" element={<ClientProtectedRoute><ClientDashboard /></ClientProtectedRoute>} />
                <Route path="/client/category/:categoryKey" element={<ClientProtectedRoute><ClientCategoryOrders /></ClientProtectedRoute>} />
                <Route path="/client/order/:orderId" element={<ClientProtectedRoute><ClientOrderDetail /></ClientProtectedRoute>} />

                {/* Fallback */}
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
                  </RouteErrorBoundary>
                <SectionErrorBoundary section="command-palette" title="Search overlay could not load">
                  <GlobalCommandPalette />
                </SectionErrorBoundary>
                <SectionErrorBoundary section="screen-lock" title="Screen lock overlay could not load">
                  <ScreenLockOverlay />
                </SectionErrorBoundary>
                <ConsoleNoticeHost />
                <SectionErrorBoundary section="pwa-status" title="App status could not load">
                  <PwaStatusHost />
                </SectionErrorBoundary>
                <DeployUpdateBanner />
                <PreviewEnvBadge />
                </StoreProvider>
              </ScreenLockProvider>
            </ConsolePreferencesProvider>
          </ConsoleNoticeProvider>
        </HostelAuthProvider>
      </BrowserRouter>
    </ThemeProvider>
  );
}
