import { ADMIN_TAB_ROUTES } from "../config/adminTabs";
import { readLastPortalTarget } from "./overviewSnapshotCache";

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
  systemFlow: () => import("../pages/AdminSystemFlow"),
  websiteEnhancements: () => import("../pages/AdminWebsiteEnhancements"),
  devTierTesting: () => import("../pages/AdminTierTesting"),
  issues: () => import("../pages/AdminDashboard"),
  kpis: () => import("../pages/AdminDashboard"),
};

const prefetchedKeys = new Set();
let idlePrefetchScheduled = false;

function isSaveDataEnabled() {
  return typeof navigator !== "undefined" && Boolean(navigator.connection?.saveData);
}

export function prefetchAdminRoute(tabKey) {
  if (!tabKey || prefetchedKeys.has(tabKey)) return;
  const loader = ADMIN_ROUTE_IMPORTERS[tabKey];
  if (!loader) return;
  if (isSaveDataEnabled()) return;
  prefetchedKeys.add(tabKey);
  try {
    Promise.resolve(loader()).catch(() => {
      prefetchedKeys.delete(tabKey);
    });
  } catch {
    prefetchedKeys.delete(tabKey);
  }
}

export function prefetchRouteForCurrentPath() {
  if (typeof window === "undefined" || isSaveDataEnabled()) return;
  const pathname = window.location.pathname || "/";
  if (/^\/admin\/?$/.test(pathname)) {
    prefetchAdminRoute("overview");
    import("../data/b2cVerifiedLedger").catch(() => {});
    return;
  }
  const routeEntries = Object.entries(ADMIN_TAB_ROUTES).sort((a, b) => b[1].length - a[1].length);
  const match = routeEntries.find(([, route]) => pathname === route || pathname.startsWith(`${route}/`));
  if (match) {
    prefetchAdminRoute(match[0]);
    return;
  }
  if (pathname === "/" || pathname.startsWith("/login")) {
    let hasCachedSession = false;
    try {
      hasCachedSession = Boolean(sessionStorage.getItem("hostelClient"));
    } catch {
      hasCachedSession = false;
    }
    const target = readLastPortalTarget();
    if (hasCachedSession || target) {
      prefetchAdminRoute(target && ADMIN_ROUTE_IMPORTERS[target] ? target : "overview");
    }
  }
}

export function scheduleIdleRoutePrefetch(currentTabKey = "overview") {
  if (typeof window === "undefined" || idlePrefetchScheduled || isSaveDataEnabled()) return;
  idlePrefetchScheduled = true;
  const queue = ["checklist", "regular", "darkStore", "analytics"].filter((k) => k !== currentTabKey);
  const runNext = () => {
    if (!queue.length) return;
    const nextKey = queue.shift();
    prefetchAdminRoute(nextKey);
    if (queue.length) {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(runNext, { timeout: 3000 });
      } else {
        window.setTimeout(runNext, 1200);
      }
    }
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(runNext, { timeout: 2500 });
  } else {
    window.setTimeout(runNext, 1500);
  }
}
