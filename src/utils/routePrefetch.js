// Shared route importer factories so App.jsx lazy routes and AdminSidebar hover prefetch
// hit the exact same Vite dynamic import chunks.
export const ADMIN_ROUTE_IMPORTERS = {
  overview: () => import("../pages/AdminDashboard"),
  checklist: () => import("../pages/AdminChecklist"),
  stores: () => import("../pages/AdminStoresRegistry"),
  b2b: () => import("../pages/AdminB2BOrders"),
  regular: () => import("../pages/AdminRegularOrders"),
  orderEditor: () => import("../pages/AdminOrderWorkbench"),
  salaries: () => import("../pages/AdminSalaries"),
  investors: () => import("../pages/InvestorDashboard"),
  services: () => import("../pages/AdminServices"),
  coupons: () => import("../pages/AdminCouponsOffers"),
  subscriptions: () => import("../pages/AdminSubscriptions"),
  andesPass: () => import("../pages/AdminAndesPass"),
  wallets: () => import("../pages/AdminWallets"),
  deletionReports: () => import("../pages/AdminDeletionReports"),
  activityLog: () => import("../pages/AdminActivityLog"),
  staffs: () => import("../pages/AdminStaffs"),
  staff: () => import("../pages/AdminStaffAccounts"),
  darkStore: () => import("../pages/AdminDarkStore"),
  liveTracking: () => import("../pages/AdminLiveTracking"),
  serviceCoverage: () => import("../pages/AdminServiceCoverage"),
  botRequests: () => import("../pages/AdminBotRequests"),
  riders: () => import("../pages/AdminRiders"),
  analytics: () => import("../pages/AdminAnalytics"),
  websiteEnhancements: () => import("../pages/AdminWebsiteEnhancements"),
  devTierTesting: () => import("../pages/AdminTierTesting"),
  issues: () => import("../pages/AdminDashboard"),
  kpis: () => import("../pages/AdminDashboard"),
};

const prefetchedKeys = new Set();

export function prefetchAdminRoute(tabKey) {
  if (!tabKey || prefetchedKeys.has(tabKey)) return;
  const loader = ADMIN_ROUTE_IMPORTERS[tabKey];
  if (!loader) return;
  if (typeof navigator !== "undefined" && navigator.connection?.saveData) return;
  prefetchedKeys.add(tabKey);
  try {
    Promise.resolve(loader()).catch(() => {
      prefetchedKeys.delete(tabKey);
    });
  } catch {
    prefetchedKeys.delete(tabKey);
  }
}
