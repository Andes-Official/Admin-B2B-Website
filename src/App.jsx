import { Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { HostelAuthProvider } from "./context/HostelAuthContext";
import AdminRoute from "./components/Auth/AdminRoute";
import ClientProtectedRoute from "./components/Auth/ClientProtectedRoute";
import Login from "./pages/Login";
import DeployUpdateBanner from "./components/Shared/DeployUpdateBanner";
import PreviewEnvBadge from "./components/Shared/PreviewEnvBadge";
import { lazyWithRetry } from "./utils/lazyWithRetry";

// Code-split every admin & client page so initial load stays fast and switching tabs stays snappy.
const AdminDashboard = lazyWithRetry(() => import("./pages/AdminDashboard"));
const AdminChecklist = lazyWithRetry(() => import("./pages/AdminChecklist"));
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
  return (
    <div className="flex min-h-screen bg-[#f3f6f2]">
      <div className="hidden lg:block fixed left-0 top-0 h-screen w-[218px] bg-[#112d25]" />
      <div className="flex flex-1 items-center justify-center lg:pl-[218px] text-xs font-bold text-slate-500">
        Loading workspace...
      </div>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <HostelAuthProvider>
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
            <Route path="/admin/b2b-orders" element={<AdminRoute tabKey="b2b"><AdminB2BOrders /></AdminRoute>} />
            <Route path="/admin/regular-orders" element={<AdminRoute tabKey="regular"><AdminRegularOrders /></AdminRoute>} />
            <Route path="/admin/order-editor" element={<AdminRoute tabKey="orderEditor"><AdminOrderWorkbench /></AdminRoute>} />
            <Route path="/admin/order-editor/:orderId" element={<AdminRoute tabKey="orderEditor"><AdminOrderWorkbench /></AdminRoute>} />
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
        <DeployUpdateBanner />
        <PreviewEnvBadge />
      </HostelAuthProvider>
    </BrowserRouter>
  );
}
