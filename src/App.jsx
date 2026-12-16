import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { HostelAuthProvider } from "./context/HostelAuthContext";
import AdminRoute from "./components/Auth/AdminRoute";
import ClientProtectedRoute from "./components/Auth/ClientProtectedRoute";
import Login from "./pages/Login";

// Code-split every admin & client page so initial load stays fast and switching tabs stays snappy.
const AdminDashboard = lazy(() => import("./pages/AdminDashboard"));
const AdminRegularOrders = lazy(() => import("./pages/AdminRegularOrders"));
const AdminB2BOrders = lazy(() => import("./pages/AdminB2BOrders"));
const InvestorDashboard = lazy(() => import("./pages/InvestorDashboard"));
const ClientDashboard = lazy(() => import("./pages/ClientDashboard"));
const ClientCategoryOrders = lazy(() => import("./pages/ClientCategoryOrders"));
const ClientOrderDetail = lazy(() => import("./pages/ClientOrderDetail"));
const AdminSalaries = lazy(() => import("./pages/AdminSalaries"));
const AdminServices = lazy(() => import("./pages/AdminServices"));
const AdminCouponsOffers = lazy(() => import("./pages/AdminCouponsOffers"));
const AdminSubscriptions = lazy(() => import("./pages/AdminSubscriptions"));
const AdminWallets = lazy(() => import("./pages/AdminWallets"));
const AdminDeletionReports = lazy(() => import("./pages/AdminDeletionReports"));
const AdminStaffAccounts = lazy(() => import("./pages/AdminStaffAccounts"));
const AdminDarkStore = lazy(() => import("./pages/AdminDarkStore"));
const AdminBotRequests = lazy(() => import("./pages/AdminBotRequests"));
const AdminRiders = lazy(() => import("./pages/AdminRiders"));
const AdminAnalytics = lazy(() => import("./pages/AdminAnalytics"));
const NotFound = lazy(() => import("./pages/NotFound"));
const HostelOrderForm = lazy(() => import("./pages/HostelOrderForm"));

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

            {/* Admin */}
            <Route path="/admin" element={<AdminRoute tabKey="overview"><AdminDashboard /></AdminRoute>} />
            <Route path="/admin/b2b-orders" element={<AdminRoute tabKey="b2b"><AdminB2BOrders /></AdminRoute>} />
            <Route path="/admin/regular-orders" element={<AdminRoute tabKey="regular"><AdminRegularOrders /></AdminRoute>} />
            <Route path="/admin/expenses" element={<Navigate to="/admin" replace />} />
            <Route path="/admin/salaries" element={<AdminRoute tabKey="salaries"><AdminSalaries /></AdminRoute>} />
            <Route path="/admin/investors" element={<AdminRoute tabKey="investors"><InvestorDashboard /></AdminRoute>} />
            <Route path="/admin/calculator" element={<Navigate to="/admin" replace />} />
            <Route path="/admin/meta-leads" element={<Navigate to="/admin" replace />} />
            <Route path="/admin/daily-report" element={<Navigate to="/admin" replace />} />
            <Route path="/admin/services" element={<AdminRoute tabKey="services"><AdminServices /></AdminRoute>} />
            <Route path="/admin/subscriptions" element={<AdminRoute tabKey="subscriptions"><AdminSubscriptions /></AdminRoute>} />
            <Route path="/admin/coupons" element={<AdminRoute tabKey="coupons"><AdminCouponsOffers /></AdminRoute>} />
            <Route path="/admin/wallets" element={<AdminRoute tabKey="wallets"><AdminWallets /></AdminRoute>} />
            <Route path="/admin/deletion-reports" element={<AdminRoute tabKey="deletionReports"><AdminDeletionReports /></AdminRoute>} />
            <Route path="/admin/staff" element={<AdminRoute tabKey="staff"><AdminStaffAccounts /></AdminRoute>} />
            <Route path="/admin/dark-store" element={<AdminRoute tabKey="darkStore"><AdminDarkStore /></AdminRoute>} />
            <Route path="/admin/bot-requests" element={<AdminRoute tabKey="botRequests"><AdminBotRequests /></AdminRoute>} />
            <Route path="/admin/riders" element={<AdminRoute tabKey="riders"><AdminRiders /></AdminRoute>} />
            <Route path="/admin/analytics" element={<AdminRoute tabKey="analytics"><AdminAnalytics /></AdminRoute>} />
            <Route path="/admin/analytics/:report" element={<AdminRoute tabKey="analytics"><AdminAnalytics /></AdminRoute>} />
            <Route path="/admin/data-export" element={<Navigate to="/admin" replace />} />

            {/* Client Portal */}
            <Route path="/client/dashboard" element={<ClientProtectedRoute><ClientDashboard /></ClientProtectedRoute>} />
            <Route path="/client/category/:categoryKey" element={<ClientProtectedRoute><ClientCategoryOrders /></ClientProtectedRoute>} />
            <Route path="/client/order/:orderId" element={<ClientProtectedRoute><ClientOrderDetail /></ClientProtectedRoute>} />

            {/* Fallback */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </HostelAuthProvider>
    </BrowserRouter>
  );
}
