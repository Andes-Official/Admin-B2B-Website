import { FiActivity, FiAlertCircle, FiBriefcase, FiCheckSquare, FiCreditCard, FiDollarSign, FiEdit3, FiFileText, FiGitBranch, FiGlobe, FiInbox, FiLayout, FiMapPin, FiNavigation, FiPieChart, FiSliders, FiStar, FiTag, FiUsers, FiPercent, FiRepeat } from "react-icons/fi";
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
  checklist: {
    key: "checklist",
    title: "Daily Operations Checklist",
    navLabel: "Checklist",
    navIcon: FiCheckSquare,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
    adminOrDeveloperOnly: true,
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
  orderEditor: {
    key: "orderEditor",
    title: "Order Editor",
    navLabel: "Order Editor",
    navIcon: FiEdit3,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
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
  systemFlow: {
    key: "systemFlow",
    title: "System Flow & GoLink",
    navLabel: "System Flow & GoLink",
    navIcon: FiGitBranch,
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
  andesPass: {
    key: "andesPass",
    title: "Andes Pass",
    navLabel: "Andes Pass",
    navIcon: FiStar,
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
  activityLog: {
    key: "activityLog",
    title: "Activity & Audit Log",
    navLabel: "Activity Log",
    navIcon: FiActivity,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  staffs: {
    key: "staffs",
    title: "Staff & Employee Benefits",
    navLabel: "Staff",
    navIcon: FiUsers,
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
  stores: {
    key: "stores",
    title: "Stores Registry",
    navLabel: "Stores Registry",
    navIcon: FiMapPin,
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
    title: "Live Map (Riders & Workers)",
    navLabel: "Live Map",
    navIcon: FiNavigation,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  serviceCoverage: {
    key: "serviceCoverage",
    title: "Service Coverage (India / Pune)",
    navLabel: "Service Coverage",
    navIcon: FiGlobe,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
    adminOnly: true,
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
  websiteEnhancements: {
    key: "websiteEnhancements",
    title: "Website & App Themes",
    navLabel: "Themes & Festive",
    navIcon: FiStar,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
  },
  devTierTesting: {
    key: "devTierTesting",
    title: "Subscription Tier Testing",
    navLabel: "Tier Testing",
    navIcon: FiSliders,
    showSidebar: true,
    showHeaderActions: false,
    showKpis: false,
    kpiColumnsClass: "",
    developerAdminOnly: true,
  },
};

export const ADMIN_SIDEBAR_TABS = Object.values(ADMIN_TAB_CONFIG).filter((tab) => tab.showSidebar);

// Deep-links into the Manager Operations Portal (rendered with active store query).
export const MANAGER_DEEP_LINKS = [
  { key: "floorRacks", label: "Floor & Racks", tab: "floor" },
  { key: "opsIssues", label: "Ops Issues", tab: "issues" },
  { key: "dispatchBoard", label: "Dispatch Board", tab: "dispatch" },
];

// The menu, organized into 7 clean Admin Console groups with zero missing pages.
export const ADMIN_NAV_GROUPS = [
  {
    label: "Executive",
    items: [
      ["overview", "Overview"],
      ["checklist", "Checklist"],
      ["analytics", "Analytics"],
      ["systemFlow", "System Flow & GoLink"],
    ],
  },
  {
    label: "Orders",
    items: [
      ["regular", "B2C Orders"],
      ["b2b", "B2B Orders"],
      ["orderEditor", "Order Editor"],
      ["issues", "Issues"],
    ],
  },
  {
    label: "Operations",
    items: [
      ["stores", "Stores Registry"],
      ["darkStore", "Dark Store"],
      ["liveTracking", "Live Map"],
      ["riders", "Riders"],
      ["serviceCoverage", "Service Coverage"],
      ["botRequests", "Bot Requests"],
    ],
  },
  {
    label: "Commerce",
    items: [
      ["services", "Services"],
      ["subscriptions", "Subscriptions"],
      ["andesPass", "Andes Pass"],
      ["coupons", "Coupons & Offers"],
      ["wallets", "Wallets"],
    ],
  },
  {
    label: "People",
    items: [
      ["staff", "Staff Accounts"],
      ["staffs", "Staff"],
      ["salaries", "Salaries"],
    ],
  },
  {
    label: "Governance",
    items: [
      ["activityLog", "Activity Log"],
      ["deletionReports", "Deletion Reports"],
      ["investors", "Investor Relations"],
    ],
  },
  {
    label: "Website & Dev",
    items: [
      ["websiteEnhancements", "Themes & Festive"],
      ["devTierTesting", "Tier Testing"],
    ],
  },
];

// Pages with their own address. Everything else is a tab inside /admin.
export const ADMIN_TAB_ROUTES = {
  checklist: "/admin/checklist",
  stores: "/admin/stores",
  b2b: "/admin/b2b-orders",
  regular: "/admin/regular-orders",
  orderEditor: "/admin/order-editor",
  salaries: "/admin/salaries",
  investors: "/admin/investors",
  services: "/admin/services",
  coupons: "/admin/coupons",
  subscriptions: "/admin/subscriptions",
  andesPass: "/admin/andes-pass",
  wallets: "/admin/wallets",
  deletionReports: "/admin/deletion-reports",
  activityLog: "/admin/activity-log",
  staffs: "/admin/staffs",
  staff: "/admin/staff",
  darkStore: "/admin/dark-store",
  liveTracking: "/admin/live-tracking",
  serviceCoverage: "/admin/service-coverage",
  botRequests: "/admin/bot-requests",
  riders: "/admin/riders",
  analytics: "/admin/analytics",
  systemFlow: "/admin/system-flow",
  websiteEnhancements: "/admin/website-enhancements",
  devTierTesting: "/admin/tier-testing",
};

export function getAdminTabConfig(tabKey) {
  return ADMIN_TAB_CONFIG[tabKey] || ADMIN_TAB_CONFIG.overview;
}

const ROLE_ALLOWED_TABS = {
  admin: null, // all tabs
  dashboardAdmin: null, // all tabs
  developer: new Set([
    "overview", "checklist", "analytics", "systemFlow", "kpis",
    "stores", "b2b", "regular", "orderEditor",
    "darkStore", "liveTracking", "issues", "botRequests", "riders", "deletionReports", "activityLog", "staffs", "staff",
    "salaries", "investors",
    "services", "coupons", "subscriptions", "andesPass", "wallets",
    "websiteEnhancements",
  ]),
  finance: new Set([
    "overview", "analytics", "systemFlow", "kpis", "stores",
    "b2b", "regular", "orderEditor",
    "deletionReports", "staffs",
    "salaries", "investors",
    "subscriptions", "andesPass", "wallets",
  ]),
  ops: new Set([
    "overview", "systemFlow", "stores",
    "b2b", "regular", "orderEditor",
    "darkStore", "liveTracking", "issues", "botRequests", "riders", "deletionReports", "staffs",
    "services", "coupons", "subscriptions", "andesPass",
  ]),
  manager: new Set([
    "overview", "systemFlow", "stores",
    "b2b", "regular", "orderEditor",
    "darkStore", "liveTracking", "issues", "botRequests", "riders", "deletionReports", "staffs",
    "services", "coupons", "subscriptions", "andesPass",
  ]),
  admin_viewer: new Set([
    "overview", "analytics", "systemFlow", "kpis", "stores",
    "b2b", "regular", "orderEditor",
    "liveTracking", "issues", "riders", "deletionReports",
    "subscriptions", "andesPass",
  ]),
};

export const ALL_GRANULAR_TABS = ADMIN_NAV_GROUPS.flatMap((g) =>
  g.items
    .filter(([key]) => !ADMIN_TAB_CONFIG[key]?.developerAdminOnly && !ADMIN_TAB_CONFIG[key]?.adminOrDeveloperOnly)
    .map(([key, label]) => ({ key, label, group: g.label }))
);

export const STAFF_PERMISSION_GROUPS = [
  {
    group: "Dark Store & Floor",
    items: [
      { key: "canEditDarkStore", label: "Edit Dark Store Settings & Lanes" },
      { key: "canEditFloorLayout", label: "Edit Ground Floor Racks & Slots" },
      { key: "canManageBagQrs", label: "Create, Print & Paste Bag QRs" },
      { key: "canEditDarkStoreOrders", label: "Swap / Split / Override Bags & Orders" },
      { key: "canManageQueuePolicy", label: "Control Worker Cutoff & Customer Quiet Mode" },
      { key: "canGlobalAutoAssign", label: "Run Global Auto-Assign Across Stores" },
      { key: "canMassReassign", label: "Mass Reassign Orders & Riders" },
    ],
  },
  {
    group: "Workers, Riders & Staff",
    items: [
      { key: "canEditWorkerPolicies", label: "Edit Floor Workers, Roles & Breaks" },
      { key: "canResetWorkerPins", label: "Reset Worker 4-Digit PINs" },
      { key: "canManageRiders", label: "Manage Delivery Riders & Permissions" },
      { key: "canViewRiderPasswords", label: "View Rider Passwords (Admin Only)" },
      { key: "canManageStaff", label: "Manage Staff Accounts" },
    ],
  },
  {
    group: "Finance, Exports & Destructive",
    items: [
      { key: "canManageWallets", label: "Manage Customer Wallets" },
      { key: "canExportData", label: "Export CSV / Excel / PDF" },
      { key: "canDelete", label: "Delete Records (Logged)" },
    ],
  },
  {
    group: "Security & Developer",
    items: [
      { key: "canEditSecuritySettings", label: "Edit Security & Password Settings (Admin Only)" },
      { key: "canEditApiKeys", label: "Edit Maps & API Keys (Developer Only)" },
    ],
  },
];

export const ALL_PERMISSION_KEYS = STAFF_PERMISSION_GROUPS.flatMap((g) => g.items.map((it) => it.key));
export const ALL_GRANULAR_PERMISSIONS = [...ALL_PERMISSION_KEYS];

const MANAGER_DENIED_PERMISSIONS = new Set([
  "canDelete",
  "canResetWorkerPins",
  "canGlobalAutoAssign",
  "canMassReassign",
  "canViewRiderPasswords",
  "canEditSecuritySettings",
  "canEditApiKeys",
  "canManageWallets",
  "canManageStaff",
]);

export const ROLE_DEFAULT_PERMISSIONS = {
  admin: {
    canDelete: true,
    canExportData: true,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: true,
    canEditFloorLayout: true,
    canManageBagQrs: true,
    canEditWorkerPolicies: true,
    canResetWorkerPins: true,
    canManageQueuePolicy: true,
    canManageRiders: true,
    canManageStaff: true,
    canGlobalAutoAssign: true,
    canMassReassign: true,
    canViewRiderPasswords: true,
    canEditSecuritySettings: true,
    canEditApiKeys: false,
  },
  dashboardAdmin: {
    canDelete: true,
    canExportData: true,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: true,
    canEditFloorLayout: true,
    canManageBagQrs: true,
    canEditWorkerPolicies: true,
    canResetWorkerPins: true,
    canManageQueuePolicy: true,
    canManageRiders: true,
    canManageStaff: true,
    canGlobalAutoAssign: true,
    canMassReassign: true,
    canViewRiderPasswords: true,
    canEditSecuritySettings: true,
    canEditApiKeys: false,
  },
  developer: {
    canDelete: true,
    canExportData: true,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: true,
    canEditFloorLayout: true,
    canManageBagQrs: true,
    canEditWorkerPolicies: true,
    canResetWorkerPins: true,
    canManageQueuePolicy: true,
    canManageRiders: true,
    canManageStaff: true,
    canGlobalAutoAssign: true,
    canMassReassign: true,
    canViewRiderPasswords: true,
    canEditSecuritySettings: true,
    canEditApiKeys: true,
  },
  manager: {
    canDelete: false,
    canExportData: true,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: false,
    canEditFloorLayout: true,
    canManageBagQrs: true,
    canEditWorkerPolicies: true,
    canResetWorkerPins: false,
    canManageQueuePolicy: false,
    canManageRiders: true,
    canManageStaff: false,
    canGlobalAutoAssign: false,
    canMassReassign: false,
    canViewRiderPasswords: false,
    canEditSecuritySettings: false,
    canEditApiKeys: false,
  },
  ops: {
    canDelete: false,
    canExportData: false,
    canEditDarkStore: true,
    canEditDarkStoreOrders: true,
    canManageWallets: false,
    canEditFloorLayout: false,
    canManageBagQrs: true,
    canEditWorkerPolicies: false,
    canResetWorkerPins: true,
    canManageQueuePolicy: false,
    canManageRiders: false,
    canManageStaff: false,
    canGlobalAutoAssign: false,
    canMassReassign: false,
    canViewRiderPasswords: false,
    canEditSecuritySettings: false,
    canEditApiKeys: false,
  },
  finance: {
    canDelete: false,
    canExportData: true,
    canEditDarkStore: false,
    canEditDarkStoreOrders: false,
    canManageWallets: false,
    canEditFloorLayout: false,
    canManageBagQrs: false,
    canEditWorkerPolicies: false,
    canResetWorkerPins: false,
    canManageQueuePolicy: false,
    canManageRiders: false,
    canManageStaff: false,
    canGlobalAutoAssign: false,
    canMassReassign: false,
    canViewRiderPasswords: false,
    canEditSecuritySettings: false,
    canEditApiKeys: false,
  },
  admin_viewer: {
    canDelete: false,
    canExportData: false,
    canEditDarkStore: false,
    canEditDarkStoreOrders: false,
    canManageWallets: false,
    canEditFloorLayout: false,
    canManageBagQrs: false,
    canEditWorkerPolicies: false,
    canResetWorkerPins: false,
    canManageQueuePolicy: false,
    canManageRiders: false,
    canManageStaff: false,
    canGlobalAutoAssign: false,
    canMassReassign: false,
    canViewRiderPasswords: false,
    canEditSecuritySettings: false,
    canEditApiKeys: false,
  },
  client: {
    canDelete: false,
    canExportData: false,
    canEditDarkStore: false,
    canEditDarkStoreOrders: false,
    canManageWallets: false,
    canEditFloorLayout: false,
    canManageBagQrs: false,
    canEditWorkerPolicies: false,
    canResetWorkerPins: false,
    canManageQueuePolicy: false,
    canManageRiders: false,
    canManageStaff: false,
    canGlobalAutoAssign: false,
    canMassReassign: false,
    canViewRiderPasswords: false,
    canEditSecuritySettings: false,
    canEditApiKeys: false,
  },
};

export function normalizePermissionsObject(role, rawPerms, adminPermissions = false) {
  const r = String(role || "client").trim();
  const isFull = r === "admin" || r === "dashboardAdmin" || r === "developer" || adminPermissions === true;
  const base = { ...(ROLE_DEFAULT_PERMISSIONS[isFull ? (r === "developer" ? "developer" : "admin") : r] || ROLE_DEFAULT_PERMISSIONS.client) };
  const p = rawPerms && typeof rawPerms === "object" ? rawPerms : {};
  const dsBase = typeof p.canEditDarkStore === "boolean" ? p.canEditDarkStore : base.canEditDarkStore;
  const out = {};
  for (const key of ALL_PERMISSION_KEYS) {
    if (typeof p[key] === "boolean") {
      out[key] = p[key];
    } else if (["canEditFloorLayout", "canManageBagQrs", "canEditWorkerPolicies", "canResetWorkerPins"].includes(key) && typeof p.canEditDarkStore === "boolean") {
      out[key] = dsBase && base[key];
    } else {
      out[key] = Boolean(base[key]);
    }
  }
  // Hard-enforce manager restrictions so stale permission blobs never grant elevated powers.
  if (r === "manager" && adminPermissions !== true) {
    for (const deniedKey of MANAGER_DENIED_PERMISSIONS) {
      out[deniedKey] = false;
    }
  }
  // API key editing is strictly developer-only.
  out.canEditApiKeys = r === "developer";
  // Admin-only elevated permissions stay off for non-admin/non-developer roles unless explicitly granted by adminPermissions.
  if (!isFull) {
    out.canViewRiderPasswords = false;
    out.canEditSecuritySettings = false;
  }
  return out;
}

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
  return role === "admin" || role === "dashboardAdmin" || role === "developer" || user?.adminPermissions === true;
}

export function defaultTabsForRole(role) {
  const r = String(role || "ops").trim();
  if (r === "admin" || r === "dashboardAdmin" || r === "developer") return ALL_GRANULAR_TABS.map((t) => t.key);
  const set = ROLE_ALLOWED_TABS[r] || ROLE_ALLOWED_TABS.ops;
  return Array.from(set);
}

export function isDeveloperWithAdminAccess(user) {
  if (!user || user.disabled === true) return false;
  return String(user.role || "").trim() === "developer" && Boolean(user.adminPermissions);
}

export function isAdminOrDeveloperUser(user) {
  if (!user || user.disabled === true) return false;
  const role = String(user.role || "").trim();
  return isSuperAdminEmail(user) || role === "admin" || role === "dashboardAdmin" || role === "developer";
}

export function getEffectiveAllowedTabs(user) {
  if (!user) return [];
  const role = String(user.role || "").trim();
  const devAdmin = isDeveloperWithAdminAccess(user);
  const adminOrDev = isAdminOrDeveloperUser(user);
  let tabs;
  if (Array.isArray(user.allowedTabs) && user.allowedTabs.length > 0) {
    tabs = [...user.allowedTabs];
  } else if (isFullAccessStaff(user)) {
    tabs = ALL_GRANULAR_TABS.map((t) => t.key);
  } else {
    const set = ROLE_ALLOWED_TABS[role];
    tabs = set ? Array.from(set) : [];
  }
  tabs = tabs.filter((key) => {
    if (ADMIN_TAB_CONFIG[key]?.developerAdminOnly && !devAdmin) return false;
    if (ADMIN_TAB_CONFIG[key]?.adminOrDeveloperOnly && !adminOrDev) return false;
    return true;
  });
  if ((tabs.includes("darkStore") || tabs.includes("riders")) && !tabs.includes("liveTracking")) {
    tabs.push("liveTracking");
  }
  if (isFullAccessStaff(user) && !user.storeAppConfigured && !tabs.includes("liveTracking")) {
    tabs.push("liveTracking");
  }
  if (isSuperAdminEmail(user) && !tabs.includes("staff")) {
    tabs.push("staff");
  }
  // Saved allowedTabs lists predate the Staffs page. Developers and every
  // other role that is supposed to have it still get the tab.
  if ((isSuperAdminEmail(user) || roleGetsStaffsTab(role)) && !tabs.includes("staffs")) {
    tabs.push("staffs");
  }
  if ((isSuperAdminEmail(user) || isFullAccessStaff(user) || tabs.includes("darkStore") || tabs.includes("riders")) && !tabs.includes("stores")) {
    tabs.push("stores");
  }
  if ((isSuperAdminEmail(user) || isFullAccessStaff(user)) && !tabs.includes("activityLog")) {
    tabs.push("activityLog");
  }
  if ((isSuperAdminEmail(user) || isFullAccessStaff(user) || tabs.includes("subscriptions")) && !tabs.includes("andesPass")) {
    tabs.push("andesPass");
  }
  if ((isSuperAdminEmail(user) || isFullAccessStaff(user) || tabs.includes("regular") || tabs.includes("darkStore")) && !tabs.includes("orderEditor")) {
    tabs.push("orderEditor");
  }
  if ((isSuperAdminEmail(user) || isFullAccessStaff(user)) && !tabs.includes("websiteEnhancements")) {
    tabs.push("websiteEnhancements");
  }
  if ((isSuperAdminEmail(user) || isFullAccessStaff(user) || tabs.includes("analytics")) && !tabs.includes("systemFlow")) {
    tabs.push("systemFlow");
  }
  if (adminOrDev && !tabs.includes("checklist")) {
    tabs.push("checklist");
  }
  if (devAdmin && !tabs.includes("devTierTesting")) {
    tabs.push("devTierTesting");
  }
  return tabs;
}

function roleGetsStaffsTab(role) {
  if (role === "admin" || role === "dashboardAdmin" || role === "developer") return true;
  const set = ROLE_ALLOWED_TABS[role];
  return Boolean(set && set.has("staffs"));
}

export function isStrictAdminUser(user) {
  if (!user) return false;
  const role = String(user.role || "").trim();
  return isSuperAdminEmail(user) || role === "admin" || role === "dashboardAdmin" || user.adminPermissions === true;
}

export function canAccessTab(user, tabKey) {
  if (!tabKey) return true;
  if (ADMIN_TAB_CONFIG[tabKey]?.developerAdminOnly) {
    return isDeveloperWithAdminAccess(user);
  }
  if (ADMIN_TAB_CONFIG[tabKey]?.adminOrDeveloperOnly) {
    return isAdminOrDeveloperUser(user);
  }
  if (ADMIN_TAB_CONFIG[tabKey]?.adminOnly) {
    return isStrictAdminUser(user);
  }
  if (isSuperAdminEmail(user)) return true;
  return getEffectiveAllowedTabs(user).includes(tabKey);
}

export function getEffectivePermissions(user) {
  if (!user) return { ...ROLE_DEFAULT_PERMISSIONS.client };
  if (isSuperAdminEmail(user)) {
    return {
      ...ROLE_DEFAULT_PERMISSIONS.admin,
      canEditApiKeys: String(user.role || "").trim() === "developer",
    };
  }
  return normalizePermissionsObject(
    user.role || "client",
    user.permissions,
    isFullAccessStaff(user)
  );
}

export function hasPermission(user, permKey) {
  return Boolean(getEffectivePermissions(user)?.[permKey]);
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
  const devAdmin = isDeveloperWithAdminAccess(user);
  const adminOrDev = isAdminOrDeveloperUser(user);
  if (isSuperAdminEmail(user)) {
    return ADMIN_NAV_GROUPS
      .map((group) => ({
        ...group,
        items: group.items.filter(([key]) =>
          ADMIN_TAB_CONFIG[key]?.developerAdminOnly
            ? devAdmin
            : ADMIN_TAB_CONFIG[key]?.adminOrDeveloperOnly
              ? adminOrDev
              : true
        ),
      }))
      .filter((group) => group.items.length > 0);
  }
  const allowed = new Set(getEffectiveAllowedTabs(user));
  const strictAdmin = isStrictAdminUser(user);
  return ADMIN_NAV_GROUPS
    .map((group) => ({
      ...group,
      items: group.items.filter(([key]) =>
        ADMIN_TAB_CONFIG[key]?.developerAdminOnly
          ? devAdmin
          : ADMIN_TAB_CONFIG[key]?.adminOrDeveloperOnly
            ? adminOrDev
            : ADMIN_TAB_CONFIG[key]?.adminOnly
              ? strictAdmin
              : allowed.has(key)
      ),
    }))
    .filter((group) => group.items.length > 0);
}
