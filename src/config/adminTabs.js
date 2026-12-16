import { FiAlertCircle, FiBriefcase, FiCreditCard, FiDollarSign, FiFileText, FiInbox, FiLayout, FiNavigation, FiPieChart, FiTag, FiUsers, FiPercent, FiRepeat } from "react-icons/fi";
import { MdOutlineAccountBalanceWallet, MdOutlineFileDownload } from "react-icons/md";
import { FaIndianRupeeSign, FaCalculator } from "react-icons/fa6";

// Centralized tab metadata keeps the sidebar, page title, and layout rules in sync.
export const ADMIN_TAB_CONFIG = {
  overview: {
    key: "overview",
    title: "Overview",
    navLabel: "Overview",
    navIcon: FiLayout,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "lg:grid-cols-4",
  },
  b2b: {
    key: "b2b",
    title: "B2B Orders",
    navLabel: "B2B Orders",
    navIcon: FiBriefcase,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: true,
    kpiColumnsClass: "lg:grid-cols-4",
  },
  regular: {
    key: "regular",
    title: "B2C Orders",
    navLabel: "B2C Orders",
    navIcon: FiInbox,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: true,
    kpiColumnsClass: "lg:grid-cols-2",
  },
  issues: {
    key: "issues",
    title: "Issue Tracker",
    navLabel: "Issues",
    navIcon: FiAlertCircle,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
    badgeKey: "issuesCount",
  },
  analytics: {
    key: "analytics",
    title: "Business Analytics",
    navLabel: "Analytics",
    navIcon: FiPieChart,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  expenses: {
    key: "expenses",
    title: "ANDES Expenses",
    navLabel: "Expenses",
    navIcon: FaIndianRupeeSign,
    showSidebar: false,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  salaries: {
    key: "salaries",
    title: "Salary Management",
    navLabel: "Salaries",
    navIcon: FiCreditCard,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  calculator: {
    key: "calculator",
    title: "Revenue Calculator",
    navLabel: "Calculator",
    navIcon: FaCalculator,
    showSidebar: false,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  dailyReport: {
    key: "dailyReport",
    title: "Daily Operations Report",
    navLabel: "Daily Report",
    navIcon: FiFileText,
    showSidebar: false,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  services: {
    key: "services",
    title: "Service Catalog",
    navLabel: "Services",
    navIcon: FiTag,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  coupons: {
    key: "coupons",
    title: "Coupons & Offers",
    navLabel: "Coupons & Offers",
    navIcon: FiPercent,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  subscriptions: {
    key: "subscriptions",
    title: "Subscriptions",
    navLabel: "Subscriptions",
    navIcon: FiRepeat,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  wallets: {
    key: "wallets",
    title: "Customer Wallets",
    navLabel: "Wallets",
    navIcon: MdOutlineAccountBalanceWallet,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  deletionReports: {
    key: "deletionReports",
    title: "Deletion Reports",
    navLabel: "Deletion Reports",
    navIcon: FiFileText,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  staff: {
    key: "staff",
    title: "Staff Accounts",
    navLabel: "Staff Accounts",
    navIcon: FiUsers,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  darkStore: {
    key: "darkStore",
    title: "Dark Store Ops",
    navLabel: "Dark Store",
    navIcon: FiLayout,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  liveTracking: {
    key: "liveTracking",
    title: "Rider Live Tracking",
    navLabel: "Live Tracking",
    navIcon: FiNavigation,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  dataExport: {
    key: "dataExport",
    title: "Data Export",
    navLabel: "Data Export",
    navIcon: MdOutlineFileDownload,
    showSidebar: false,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  kpis: {
    key: "kpis",
    title: "Advanced KPIs",
    navLabel: "Advanced KPIs",
    navIcon: FiPieChart,
    showSidebar: false,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  investors: {
    key: "investors",
    title: "Investor Relations",
    navLabel: "Investor Relations",
    navIcon: FiDollarSign,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  metaleads: {
    key: "metaleads",
    title: "Meta Ads Leads",
    navLabel: "Meta Leads",
    navIcon: FiUsers,
    showSidebar: false,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  botRequests: {
    key: "botRequests",
    title: "Bot Requests",
    navLabel: "Bot Requests",
    navIcon: FiUsers,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  riders: {
    key: "riders",
    title: "Riders",
    navLabel: "Riders",
    navIcon: FiUsers,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
};

export const ADMIN_SIDEBAR_TABS = Object.values(ADMIN_TAB_CONFIG).filter((tab) => tab.showSidebar);

// The menu, in the order and groups the admin sees it.
export const ADMIN_NAV_GROUPS = [
  { label: "Workspace", items: [["overview", "Overview"], ["analytics", "Analytics"], ["kpis", "Advanced KPIs"]] },
  { label: "Orders", items: [["b2b", "B2B Orders"], ["regular", "B2C Orders"]] },
  { label: "Operations", items: [["darkStore", "Dark Store"], ["liveTracking", "Live Tracking"], ["issues", "Issues"], ["botRequests", "Bot Requests"], ["riders", "Riders"], ["deletionReports", "Deletion Reports"], ["staff", "Staff Accounts"]] },
  { label: "Finance", items: [["salaries", "Salaries"], ["investors", "Investor Relations"]] },
  { label: "Commerce", items: [["services", "Services"], ["coupons", "Coupons & Offers"], ["subscriptions", "Subscriptions"], ["wallets", "Wallets"]] },
];

// Pages with their own address. Everything else is a tab inside /admin.
export const ADMIN_TAB_ROUTES = {
  b2b: "/admin/b2b-orders",
  regular: "/admin/regular-orders",
  salaries: "/admin/salaries",
  investors: "/admin/investors",
  services: "/admin/services",
  coupons: "/admin/coupons",
  subscriptions: "/admin/subscriptions",
  wallets: "/admin/wallets",
  deletionReports: "/admin/deletion-reports",
  staff: "/admin/staff",
  darkStore: "/admin/dark-store",
  liveTracking: "/admin/live-tracking",
  botRequests: "/admin/bot-requests",
  riders: "/admin/riders",
  analytics: "/admin/analytics",
};

export function getAdminTabConfig(tabKey) {
  return ADMIN_TAB_CONFIG[tabKey] || ADMIN_TAB_CONFIG.overview;
}

const ROLE_ALLOWED_TABS = {
  admin: null, // all tabs
  developer: new Set([
    "overview", "analytics", "kpis",
    "b2b", "regular",
    "darkStore", "liveTracking", "issues", "botRequests", "riders", "deletionReports", "staff",
    "salaries", "investors",
    "services", "coupons", "subscriptions", "wallets",
  ]),
  finance: new Set([
    "overview", "analytics", "kpis",
    "b2b", "regular",
    "deletionReports",
    "salaries", "investors",
    "subscriptions", "wallets",
  ]),
  ops: new Set([
    "overview",
    "b2b", "regular",
    "darkStore", "liveTracking", "issues", "botRequests", "riders", "deletionReports",
    "services", "coupons", "subscriptions",
  ]),
  manager: new Set([
    "overview",
    "b2b", "regular",
    "darkStore", "liveTracking", "issues", "botRequests", "riders", "deletionReports",
    "services", "coupons", "subscriptions",
  ]),
  admin_viewer: new Set([
    "overview", "analytics", "kpis",
    "b2b", "regular",
    "liveTracking", "issues", "riders", "deletionReports",
    "subscriptions",
  ]),
};

export const ALL_GRANULAR_TABS = ADMIN_NAV_GROUPS.flatMap((g) =>
  g.items.map(([key, label]) => ({ key, label, group: g.label }))
);

export const ROLE_DEFAULT_PERMISSIONS = {
  admin: {
    canDelete: true,
    canExportData: true,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: true,
  },
  developer: {
    canDelete: true,
    canExportData: true,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: true,
  },
  manager: {
    canDelete: false,
    canExportData: true,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: false,
  },
  ops: {
    canDelete: false,
    canExportData: false,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: false,
  },
  finance: {
    canDelete: false,
    canExportData: true,
    canEditDarkStore: false,
    canEditDarkStoreOrders: false,
    canManageWallets: false,
  },
  admin_viewer: {
    canDelete: false,
    canExportData: false,
    canEditDarkStore: false,
    canEditDarkStoreOrders: false,
    canManageWallets: false,
  },
  client: {
    canDelete: false,
    canExportData: false,
    canEditDarkStore: false,
    canEditDarkStoreOrders: false,
    canManageWallets: false,
  },
};

export function defaultPermissionsForRole(role) {
  const r = String(role || "ops").trim();
  return { ...(ROLE_DEFAULT_PERMISSIONS[r] || ROLE_DEFAULT_PERMISSIONS.client) };
}

const PROTECTED_STAFF_EMAILS = new Set(["ceo@andes.co.in", "andesnow1604@gmail.com"]);

export function isSuperAdminEmail(user) {
  const email = String(user?.email || "").trim().toLowerCase();
  return PROTECTED_STAFF_EMAILS.has(email);
}

export function isFullAccessStaff(user) {
  const role = String(user?.role || "").trim();
  return role === "admin" || role === "developer" || user?.adminPermissions === true;
}

export function defaultTabsForRole(role) {
  const r = String(role || "ops").trim();
  if (r === "admin" || r === "developer") return ALL_GRANULAR_TABS.map((t) => t.key);
  const set = ROLE_ALLOWED_TABS[r] || ROLE_ALLOWED_TABS.ops;
  return Array.from(set);
}

export function getEffectiveAllowedTabs(user) {
  if (!user) return [];
  const role = String(user.role || "").trim();
  let tabs;
  if (Array.isArray(user.allowedTabs) && user.allowedTabs.length > 0) {
    tabs = [...user.allowedTabs];
  } else if (isFullAccessStaff(user)) {
    tabs = ALL_GRANULAR_TABS.map((t) => t.key);
  } else {
    const set = ROLE_ALLOWED_TABS[role];
    tabs = set ? Array.from(set) : [];
  }
  if (isFullAccessStaff(user) && !user.storeAppConfigured && !tabs.includes("liveTracking")) {
    tabs.push("liveTracking");
  }
  if (isSuperAdminEmail(user) && !tabs.includes("staff")) {
    tabs.push("staff");
  }
  return tabs;
}

export function canAccessTab(user, tabKey) {
  if (!tabKey) return true;
  if (isSuperAdminEmail(user)) return true;
  return getEffectiveAllowedTabs(user).includes(tabKey);
}

export function getEffectivePermissions(user) {
  if (!user) return { ...ROLE_DEFAULT_PERMISSIONS.client };
  if (isSuperAdminEmail(user)) {
    return { ...ROLE_DEFAULT_PERMISSIONS.admin };
  }
  const role = String(user.role || "client").trim();
  const defaults = (isFullAccessStaff(user)
    ? ROLE_DEFAULT_PERMISSIONS.admin
    : defaultPermissionsForRole(role));
  const p = user.permissions && typeof user.permissions === "object" ? user.permissions : {};
  return {
    canDelete: typeof p.canDelete === "boolean" ? p.canDelete : defaults.canDelete,
    canExportData: typeof p.canExportData === "boolean" ? p.canExportData : defaults.canExportData,
    canEditDarkStore: typeof p.canEditDarkStore === "boolean" ? p.canEditDarkStore : defaults.canEditDarkStore,
    canEditDarkStoreOrders: typeof p.canEditDarkStoreOrders === "boolean"
      ? p.canEditDarkStoreOrders
      : defaults.canEditDarkStoreOrders,
    canManageWallets: typeof p.canManageWallets === "boolean" ? p.canManageWallets : defaults.canManageWallets,
  };
}

export function getFirstAllowedRouteForUser(user) {
  const allowed = getEffectiveAllowedTabs(user);
  for (const key of allowed) {
    if (ADMIN_TAB_ROUTES[key]) return { path: ADMIN_TAB_ROUTES[key], tabKey: key };
    if (key === "overview" || key === "kpis" || key === "issues") {
      return { path: "/admin", tabKey: key };
    }
  }
  return { path: "/admin", tabKey: "overview" };
}

export function getNavGroupsForUser(user) {
  if (isSuperAdminEmail(user)) {
    return ADMIN_NAV_GROUPS;
  }
  const allowed = new Set(getEffectiveAllowedTabs(user));
  return ADMIN_NAV_GROUPS
    .map((group) => ({
      ...group,
      items: group.items.filter(([key]) => allowed.has(key)),
    }))
    .filter((group) => group.items.length > 0);
}
