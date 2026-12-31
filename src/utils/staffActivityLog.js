import { collection, doc, getDocs, limit, orderBy, query, setDoc } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { auth, db, functions } from "../firebase";

const ACTIVITY_CACHE_KEY = "andes_staff_activity_cache_v1";
const UNIFIED_CACHE_KEY = "andes_unified_activity_cache_v1";

let actorContext = { role: "", name: "", email: "" };

export function setActivityActorContext({ role = "", name = "", email = "" } = {}) {
  actorContext = {
    role: String(role || "").trim(),
    name: String(name || "").trim(),
    email: String(email || "").trim(),
  };
}

function activityCol() {
  return collection(db, "b2b_admin_edits", "__staff_activity", "entries");
}

function shortDevice() {
  try {
    const ua = navigator.userAgent || "";
    const browser = /Edg\//.test(ua)
      ? "Edge"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Safari\//.test(ua)
            ? "Safari"
            : "Browser";
    const os = /Windows/.test(ua)
      ? "Windows"
      : /Mac OS/.test(ua)
        ? "macOS"
        : /Android/.test(ua)
          ? "Android"
          : /iPhone|iPad/.test(ua)
            ? "iOS"
            : /Linux/.test(ua)
              ? "Linux"
              : "Device";
    return `${browser} on ${os}`;
  } catch {
    return "Web";
  }
}

function toMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val?.toDate === "function") return val.toDate().getTime();
  if (typeof val === "object" && Number.isFinite(val.seconds)) return val.seconds * 1000;
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  return 0;
}

export const ACTION_LABELS = {
  store_receipt_confirmed: "Store receipt confirmed",
  order_deleted: "Order deleted",
  order_delete: "Order deleted",
  order_edited: "Order edited",
  order_created: "Order created",
  order_cancelled: "Order cancelled",
  walkin_created: "Walk-in created",
  walkin_edited: "Walk-in edited",
  walkin_deleted: "Walk-in deleted",
  bag_assigned: "Bag assigned",
  bag_released: "Bag released",
  bag_moved: "Bag moved",
  rack_assigned: "Rack assigned",
  create_staff: "Created staff login",
  update_staff: "Updated staff login",
  disable_staff: "Disabled staff login",
  enable_staff: "Re-enabled staff login",
  password_reset: "Reset password",
  password_changed_self: "Changed own password",
  password_change_blocked: "Blocked password change",
  screen_lock_developer_override: "Screen lock override",
  store_accepting_toggled: "Store acceptance toggled",
  daily_limit_toggled: "Daily order cap toggled",
  daily_limit_updated: "Daily order cap updated",
  wallet_clear: "Wallet cleared",
  wallet_deduct: "Wallet deducted",
  wallet_credit: "Wallet credited",
  issue_deleted: "Issue deleted",
  coupon_deleted: "Coupon deleted",
  manager_deleted: "Manager removed",
  b2b_entry_deleted: "B2B entry deleted",
  inventory_deleted: "Inventory deleted",
  jute_bag_deleted: "Jute bag deleted",
  rider_deleted: "Rider deleted",
  settings_updated: "Settings updated",
  deletion_report: "Deletion recorded",
};

export const BUCKET_LABELS = {
  b2b: "Admin Portal",
  manager: "Manager Dashboard",
  store_app: "Store App",
  rider_app: "Rider App",
  floor_bags: "Floor & Bags",
  admin_functions: "System / Server",
  system: "Customer App",
};

export const SOURCE_COLLECTION_LABELS = {
  cartdetails: "B2C Orders",
  b2b_orders: "B2B Orders",
  hostels_orders: "Hostel Orders",
  walkin_orders: "Walk-in Orders",
  __staff_activity: "Admin Activity",
  admin_settings_audit: "Settings Audit",
  __deletion_reports: "Deletion Reports",
  order_edit_logs: "Order Edits",
  staff_admin_audit: "Staff Access Audit",
  bag_assignment_history: "Bag History",
  worker_activity_logs: "Floor Logs",
};

export const DEVICE_VIA_LABELS = {
  admin_portal: "Admin Portal",
  manager_dashboard: "Manager Dashboard",
  manager_site: "Manager Dashboard",
  store_app: "Store App",
  rider_app: "Rider App",
  user_app: "Customer App",
  website: "Website",
  server: "System",
  billing_fix: "Billing Sync",
  bot_api: "WhatsApp / Bot",
};

export function formatActivityAction(raw) {
  if (!raw) return "Activity";
  const key = String(raw).trim().toLowerCase();
  if (ACTION_LABELS[key]) return ACTION_LABELS[key];
  const cleaned = String(raw).replace(/_/g, " ").replace(/\s+/g, " ").trim();
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export function formatBucketLabel(raw) {
  if (!raw) return "Admin Portal";
  const key = String(raw).trim().toLowerCase();
  if (BUCKET_LABELS[key]) return BUCKET_LABELS[key];
  return String(raw)
    .replace(/\bb2b\b/gi, "Admin")
    .replace(/\bbucket\b/gi, "")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function formatSourceCollection(raw) {
  if (!raw) return "";
  const key = String(raw).trim().toLowerCase();
  return SOURCE_COLLECTION_LABELS[key] || formatActivityAction(raw);
}

export function formatDeviceVia(raw) {
  if (!raw) return "";
  const key = String(raw).trim().toLowerCase();
  return DEVICE_VIA_LABELS[key] || String(raw).replace(/_/g, " ");
}

export function formatOrderRef(raw, globalOrderNumber = null) {
  const gNum = globalOrderNumber !== null && globalOrderNumber !== undefined ? String(globalOrderNumber).trim().replace(/^#/, "") : "";
  if (gNum && gNum !== "0" && gNum.toLowerCase() !== "null" && gNum.toLowerCase() !== "none") {
    return `#${gNum}`;
  }
  const s = String(raw || "").trim().replace(/^#/, "");
  if (!s || s === "0" || s.toLowerCase() === "null" || s.toLowerCase() === "none" || s.toLowerCase() === "undefined") {
    return "";
  }
  if (/^walkin_/i.test(s)) {
    return `Walk-in ${s.replace(/^walkin_/i, "").slice(-6).toUpperCase()}`;
  }
  if (/^bot_/i.test(s)) {
    return `Bot ${s.replace(/^bot_/i, "").slice(-6).toUpperCase()}`;
  }
  if (/^\d{3,8}$/.test(s)) return `#${s}`;
  if (s.length > 16) return `Order ${s.slice(-6).toUpperCase()}`;
  return `#${s}`;
}

export function inferActivityCategory(action = "", sourceCollection = "") {
  const a = String(action || "").toLowerCase();
  if (a.includes("security_alert") || a.includes("pin_attempt") || a.includes("password_change_blocked") || a.includes("screen_lock")) return "security";
  if (
    a.includes("cancel") ||
    a.includes("delete") ||
    a.includes("removed") ||
    a.includes("clear") ||
    a.includes("deletion_report")
  ) {
    return "cancellations_deletions";
  }
  if (a.includes("login") || a.includes("logout") || a.includes("staff") || a.includes("password")) {
    return "staff_auth";
  }
  if (
    a.includes("wallet") ||
    a.includes("sub") ||
    a.includes("coupon") ||
    a.includes("salary") ||
    a.includes("payment") ||
    a.includes("benefit") ||
    a.includes("payroll")
  ) {
    return "money_subs";
  }
  if (a.includes("rider") || a.includes("auto_assign") || a.includes("reassign")) {
    return "riders";
  }
  if (
    a.includes("dark_store") ||
    a.includes("bag") ||
    a.includes("slot") ||
    a.includes("rack") ||
    a.includes("conflict") ||
    a.includes("worker") ||
    a.includes("shift") ||
    a.includes("queue_policy") ||
    sourceCollection === "bag_assignment_history" ||
    sourceCollection === "worker_activity_logs"
  ) {
    return "dark_store_bags";
  }
  if (a.includes("order") || a.includes("receipt") || a.includes("b2b_entry") || a.includes("issue")) {
    return "orders";
  }
  return "settings";
}

function summarizeStaffAuditDoc(e) {
  if (e.details) return String(e.details);
  if (e.action === "create_staff") {
    return `Created ${e.targetName || e.targetEmail} (${e.targetEmail}) as ${e.role || "staff"}${e.adminPermissions ? " + Admin permissions" : ""}${e.portals?.length ? ` · Portals: ${e.portals.join(", ")}` : ""}`;
  }
  if (e.action === "password_reset") {
    return `Reset password & signed out all sessions for ${e.targetName || e.targetEmail || e.targetUid}`;
  }
  if (e.action === "password_changed_self") {
    return `${e.targetName || e.targetEmail || e.by || e.targetUid} changed their password & signed out all sessions`;
  }
  if (e.action === "password_change_blocked") {
    const why = e.blockReason === "admin_daily_limit"
      ? "daily 2-admin reset limit reached"
      : "24h post-password-change cooldown active";
    return `Blocked password change for ${e.targetName || e.targetEmail || e.targetUid || "account"} (${why})`;
  }
  if (e.action === "disable_staff") {
    return `Disabled login for ${e.targetName || e.targetEmail || e.targetUid}`;
  }
  if (e.action === "enable_staff") {
    return `Re-enabled login for ${e.targetName || e.targetEmail || e.targetUid}`;
  }
  if (e.action === "update_staff") {
    const parts = [];
    if (e.previousRole && e.role && e.previousRole !== e.role) parts.push(`Role: ${e.previousRole} → ${e.role}`);
    else if (e.role) parts.push(`Role: ${e.role}`);
    if (e.adminPermissions === true) parts.push("Granted Admin permissions");
    if (e.adminPermissions === false) parts.push("Removed Admin permissions");
    if (e.portals?.length) parts.push(`Portals: ${e.portals.join(", ")}`);
    return `Updated ${e.targetName || e.targetEmail || e.targetUid}${parts.length ? ` (${parts.join(" · ")})` : ""}`;
  }
  return formatActivityAction(e.action || "staff_event");
}

function summarizeBagHistory(d) {
  const act = d.event || d.action || "bag_event";
  const bag = d.bag_code || d.bag_id || "bag";
  const parts = [`${formatActivityAction(act)} · Bag ${bag}`];
  const ordLabelRef = formatOrderRef(d.order_id, d.order_number || d.order_global_number || d.globalOrderNumber);
  const cust = d.customer_name || d.current_customer_name || "";
  if (ordLabelRef || cust) {
    const ordLabel = [
      ordLabelRef ? `Order ${ordLabelRef}` : "",
      cust ? `(${cust})` : "",
    ].filter(Boolean).join(" ");
    parts.push(ordLabel);
  }
  if (d.previous_slot_id && d.slot_id) parts.push(`${d.previous_slot_id} → ${d.slot_id}`);
  else if (d.slot_id) parts.push(`Slot ${d.slot_id}`);
  if (d.reason) parts.push(`Reason: ${d.reason}`);
  return parts.join(" · ");
}

export const ACTIVITY_FETCH_LIMITS = {
  quick: {
    staffActivity: 50,
    settingsAudit: 25,
    deletionReports: 20,
    orderEditLogs: 40,
    staffAdminAudit: 30,
    bagHistory: 30,
    workerLogs: 30,
  },
  full: {
    staffActivity: 500,
    settingsAudit: 200,
    deletionReports: 150,
    orderEditLogs: 250,
    staffAdminAudit: 200,
    bagHistory: 200,
    workerLogs: 200,
  },
};

export function getActivityFetchLimits(mode = "full") {
  return mode === "quick" ? ACTIVITY_FETCH_LIMITS.quick : ACTIVITY_FETCH_LIMITS.full;
}

function clearActivityCaches() {
  try {
    window.sessionStorage.removeItem(ACTIVITY_CACHE_KEY);
    for (const suffix of ["", "_core", "_full", "_core_quick", "_core_full", "_full_quick", "_full_full"]) {
      window.sessionStorage.removeItem(`${UNIFIED_CACHE_KEY}${suffix}`);
    }
  } catch {
    // ignore
  }
}

/**
 * Logs a staff/developer/admin activity event to Firestore.
 * Uses b2b_admin_edits/__staff_activity/entries (zero Cloud Function invocations).
 */
export async function logStaffActivity({
  action,
  portal = "b2b",
  category = "",
  details = "",
  role = "",
  emailOverride = "",
  nameOverride = "",
  uidOverride = "",
  metadata = null,
}) {
  try {
    const u = auth.currentUser;
    const email = emailOverride || u?.email || actorContext.email || "";
    const uid = uidOverride || u?.uid || "";
    if (!email && !uid) return;
    const now = Date.now();
    const id = `act_${now}_${Math.random().toString(36).slice(2, 8)}`;
    const resolvedRole = String(role || actorContext.role || "").trim();
    const entry = {
      id,
      action: String(action || "activity"),
      category: String(category || inferActivityCategory(action)),
      portal: String(portal || "b2b"),
      by: email || uid,
      byUid: uid,
      byName: nameOverride || actorContext.name || u?.displayName || email.split("@")[0] || "",
      byRole: resolvedRole,
      details: String(details || "").slice(0, 300),
      device: shortDevice(),
      atMs: now,
      ...(metadata ? { metadata } : {}),
    };
    await setDoc(doc(activityCol(), id), entry);
    clearActivityCaches();
  } catch (err) {
    console.warn("logStaffActivity skipped:", err?.message || err);
  }
}

/**
 * Reads the latest staff/developer activity entries (cached in sessionStorage unless force=true).
 */
export async function fetchStaffActivityLog({ force = false, max = 500 } = {}) {
  if (!force) {
    try {
      const raw = window.sessionStorage.getItem(ACTIVITY_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.entries)) return parsed.entries;
      }
    } catch {
      // ignore
    }
  }
  try {
    const snap = await getDocs(query(activityCol(), orderBy("atMs", "desc"), limit(max)));
    const entries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    try {
      window.sessionStorage.setItem(ACTIVITY_CACHE_KEY, JSON.stringify({ ts: Date.now(), entries }));
    } catch {
      // ignore
    }
    return entries;
  } catch (err) {
    console.warn("fetchStaffActivityLog warning:", err?.message || err);
    return [];
  }
}

/**
 * Aggregates every audit stream across Admin Portal, Manager Dashboard, Store App,
 * Cloud Functions, Deletion Reports, and (optionally) Floor Workers & Bag History.
 */
export async function fetchUnifiedActivityFeed({
  force = false,
  includeFloorAndBags = false,
  includeStaffAdminAudit = true,
  mode = "full",
} = {}) {
  const resolvedMode = mode === "quick" ? "quick" : "full";
  const limits = getActivityFetchLimits(resolvedMode);
  const scopePrefix = `${UNIFIED_CACHE_KEY}_${includeFloorAndBags ? "full" : "core"}`;
  const cacheKey = `${scopePrefix}_${resolvedMode}`;
  if (!force) {
    try {
      const fullRaw = window.sessionStorage.getItem(`${scopePrefix}_full`);
      if (fullRaw) {
        const parsedFull = JSON.parse(fullRaw);
        if (Array.isArray(parsedFull?.entries) && Date.now() - (parsedFull.ts || 0) < 60_000) {
          return { ...parsedFull, mode: "full", hasMoreHistory: false };
        }
      }
      if (resolvedMode === "quick") {
        const quickRaw = window.sessionStorage.getItem(`${scopePrefix}_quick`);
        if (quickRaw) {
          const parsedQuick = JSON.parse(quickRaw);
          if (Array.isArray(parsedQuick?.entries) && Date.now() - (parsedQuick.ts || 0) < 60_000) {
            return { ...parsedQuick, mode: "quick", hasMoreHistory: true };
          }
        }
      }
    } catch {
      // ignore
    }
  }

  const tasks = [
    getDocs(query(activityCol(), orderBy("atMs", "desc"), limit(limits.staffActivity)))
      .then((snap) => ({ ok: true, docs: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }))
      .catch((e) => ({ ok: false, error: e?.message || String(e), docs: [] })),
    getDocs(query(collection(db, "admin_settings_audit"), orderBy("at", "desc"), limit(limits.settingsAudit)))
      .then((snap) => ({ ok: true, docs: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }))
      .catch((e) => ({ ok: false, error: e?.message || String(e), docs: [] })),
    getDocs(query(collection(db, "b2b_admin_edits", "__deletion_reports", "entries"), orderBy("createdAtMs", "desc"), limit(limits.deletionReports)))
      .then((snap) => ({ ok: true, docs: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }))
      .catch((e) => ({ ok: false, error: e?.message || String(e), docs: [] })),
    getDocs(query(collection(db, "order_edit_logs"), orderBy("atMs", "desc"), limit(limits.orderEditLogs)))
      .then((snap) => ({ ok: true, docs: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }))
      .catch((e) => ({ ok: false, error: e?.message || String(e), docs: [] })),
    includeStaffAdminAudit
      ? httpsCallable(functions, "adminListStaffAudit", { timeout: 30000 })({ limit: limits.staffAdminAudit })
          .then((r) => ({ ok: true, docs: Array.isArray(r?.data?.entries) ? r.data.entries : (Array.isArray(r?.data) ? r.data : []) }))
          .catch((e) => ({ ok: false, error: e?.message || String(e), docs: [] }))
      : Promise.resolve({ ok: true, docs: [] }),
  ];

  if (includeFloorAndBags) {
    tasks.push(
      getDocs(query(collection(db, "bag_assignment_history"), orderBy("timestamp", "desc"), limit(limits.bagHistory)))
        .then((snap) => ({ ok: true, docs: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }))
        .catch((e) => ({ ok: false, error: e?.message || String(e), docs: [] })),
      getDocs(query(collection(db, "worker_activity_logs"), orderBy("timestampMs", "desc"), limit(limits.workerLogs)))
        .catch(() => getDocs(query(collection(db, "worker_activity_logs"), orderBy("timestamp", "desc"), limit(limits.workerLogs))))
        .then((snap) => ({ ok: true, docs: snap.docs.map((d) => ({ id: d.id, ...d.data() })) }))
        .catch((e) => ({ ok: false, error: e?.message || String(e), docs: [] })),
    );
  }

  const [staffActRes, settingsAuditRes, delReportsRes, orderEditLogsRes, staffAdminRes, bagHistRes, workerLogsRes] = await Promise.all(tasks);

  const seenReportIds = new Set();
  const seenEditIds = new Set();
  const seenOrdEventIds = new Set();
  const entries = [];

  for (const d of staffActRes.docs) {
    if (d.metadata?.reportId) seenReportIds.add(String(d.metadata.reportId));
    if (d.metadata?.editId) seenEditIds.add(String(d.metadata.editId));
    if (String(d.id || "").startsWith("ord_")) seenOrdEventIds.add(String(d.id).slice(4));
    const atMs = toMs(d.atMs || d.at || d.createdAtMs || d.createdAt);
    entries.push({
      id: `act:${d.id}`,
      atMs,
      action: String(d.action || "activity"),
      category: d.category || inferActivityCategory(d.action, "__staff_activity"),
      portal: String(d.portal || "b2b"),
      by: String(d.by || d.byEmail || d.byUid || "Unknown"),
      byName: String(d.byName || ""),
      byRole: String(d.byRole || d.role || ""),
      details: String(d.details || summarizeStaffAuditDoc(d)),
      device: String(d.device || ""),
      metadata: d.metadata || null,
      sourceCollection: "__staff_activity",
    });
  }

  for (const d of settingsAuditRes.docs) {
    const atMs = toMs(d.at || d.atMs || d.createdAt);
    const composedAction = d.kind ? `${d.kind}_${d.action || "updated"}` : String(d.action || d.type || "settings_updated");
    const details = d.details || d.summary || `${composedAction.replace(/_/g, " ")}${d.target || d.docId ? ` · ${d.target || d.docId}` : ""}`;
    entries.push({
      id: `set:${d.id}`,
      atMs,
      action: composedAction,
      category: inferActivityCategory(composedAction, "admin_settings_audit"),
      portal: "admin_functions",
      by: String(d.byEmail || d.by || d.byUid || "System"),
      byName: String(d.byName || ""),
      byRole: String(d.byRole || "admin"),
      details: String(details).slice(0, 320),
      device: "Cloud Function / Admin",
      metadata: {
        kind: d.kind || null,
        before: d.before ?? null,
        after: d.after ?? null,
        target: d.target || d.docId || null,
        collection: d.collection || null,
      },
      sourceCollection: "admin_settings_audit",
    });
  }

  for (const d of staffAdminRes.docs) {
    const atMs = toMs(d.atMs || d.at || d.timestamp || d.createdAt);
    entries.push({
      id: `saa:${d.id || `${atMs}_${Math.random().toString(36).slice(2, 6)}`}`,
      atMs,
      action: String(d.action || "staff_update"),
      category: inferActivityCategory(d.action || "staff", "staff_admin_audit"),
      portal: "admin_functions",
      by: String(d.by || d.actorEmail || d.actorUid || "Admin"),
      byName: String(d.byName || d.actorName || ""),
      byRole: String(d.byRole || "admin"),
      details: summarizeStaffAuditDoc(d),
      device: "Staff Admin Function",
      metadata: {
        targetEmail: d.targetEmail || null,
        targetUid: d.targetUid || null,
        targetRole: d.targetRole || null,
        role: d.role || null,
        previousRole: d.previousRole || null,
        portals: d.portals || null,
        blockReason: d.blockReason || null,
        cooldownUntilMs: d.cooldownUntilMs || null,
        nextSlotAtMs: d.nextSlotAtMs || null,
        usedAdminTargets24h: d.usedAdminTargets24h ?? null,
      },
      sourceCollection: "staff_admin_audit",
    });
  }

  for (const d of orderEditLogsRes?.docs || []) {
    const eid = String(d.eventId || d.id || "");
    if (d.editId && seenEditIds.has(String(d.editId))) continue;
    if (eid && seenOrdEventIds.has(eid)) continue;
    const atMs = toMs(d.atMs || d.at);
    const via = String(d.via || "server").toLowerCase();
    const portalMap = {
      admin_portal: "b2b",
      manager_dashboard: "manager",
      manager_site: "manager",
      store_app: "store_app",
      rider_app: "rider_app",
      user_app: "system",
      website: "system",
      server: "admin_functions",
      billing_fix: "admin_functions",
      bot_api: "admin_functions",
    };
    const changeList = Array.isArray(d.changes) ? d.changes : [];
    entries.push({
      id: `oel:${d.id}`,
      atMs,
      action: String(d.action || "order_edited"),
      category: "orders",
      portal: portalMap[via] || "admin_functions",
      by: String(d.by || "system"),
      byName: String(d.byName || ""),
      byRole: String(d.byRole || "system"),
      details: String(d.summary || `${formatOrderRef(d.orderId, d.globalOrderNumber) || "Order"} edited`).slice(0, 320),
      device: via,
      changes: changeList,
      metadata: {
        orderId: d.orderId || null,
        globalOrderNumber: d.globalOrderNumber || null,
        collection: d.collection || null,
        via,
        reason: d.reason || null,
        editId: d.editId || null,
        changes: changeList,
      },
      sourceCollection: "order_edit_logs",
    });
  }

  for (const d of delReportsRes.docs) {
    if (seenReportIds.has(String(d.id))) continue;
    const atMs = toMs(d.createdAtMs || d.createdAt);
    const appMap = {
      manager_dashboard: "manager",
      store_app: "store_app",
      b2b_portal: "b2b",
    };
    entries.push({
      id: `del:${d.id}`,
      atMs,
      action: d.category === "order_delete" ? "order_deleted" : String(d.category || "deletion_report"),
      category: "cancellations_deletions",
      portal: appMap[d.app] || "b2b",
      by: String(d.deletedBy?.email || d.deletedBy?.name || "Admin"),
      byName: String(d.deletedBy?.name || ""),
      byRole: String(d.app === "manager_dashboard" ? "manager" : d.app === "store_app" ? "manager" : "admin"),
      details: `${d.actionLabel || "Deleted record"}${d.reason ? ` · Reason: ${d.reason}` : ""}`,
      device: d.app === "store_app" ? "Store App (Android)" : "Web Portal",
      metadata: {
        reportId: d.id,
        recordCount: d.recordCount ?? 0,
        totalAmount: d.totalAmount ?? null,
        records: Array.isArray(d.records) ? d.records.slice(0, 10) : [],
      },
      sourceCollection: "__deletion_reports",
    });
  }

  if (includeFloorAndBags) {
    for (const d of bagHistRes?.docs || []) {
      const atMs = toMs(d.timestamp || d.at || d.atMs);
      const actorApp = String(d.actor_app || d.portal || "store_app");
      entries.push({
        id: `bag:${d.id}`,
        atMs,
        action: String(d.event || d.action || "bag_event"),
        category: inferActivityCategory(d.event || d.action || "bag", "bag_assignment_history"),
        portal: actorApp.includes("manager")
          ? "manager"
          : actorApp.includes("admin")
            ? "b2b"
            : actorApp.includes("rider")
              ? "rider_app"
              : "floor_bags",
        by: String(d.by || d.worker_name || d.actor_id || "Store"),
        byName: String(d.worker_name || ""),
        byRole: d.worker_id ? "worker" : "store",
        details: summarizeBagHistory(d),
        device: actorApp,
        metadata: d,
        sourceCollection: "bag_assignment_history",
      });
    }
    for (const d of workerLogsRes?.docs || []) {
      const atMs = toMs(d.timestampMs || d.timestamp || d.at || d.atMs);
      entries.push({
        id: `wrk:${d.id}`,
        atMs,
        action: String(d.action || "worker_event"),
        category: "dark_store_bags",
        portal: "floor_bags",
        by: String(d.workerName || d.actor || d.workerId || "Worker"),
        byName: String(d.workerName || ""),
        byRole: "worker",
        details: `${formatActivityAction(d.action || "event")} · ${d.workerName || d.workerId || ""}${d.note ? ` · ${d.note}` : ""}`,
        device: "Store App (Floor)",
        metadata: d,
        sourceCollection: "worker_activity_logs",
      });
    }
  }

  entries.sort((a, b) => (b.atMs || 0) - (a.atMs || 0));

  const payload = {
    ts: Date.now(),
    mode: resolvedMode,
    hasMoreHistory: resolvedMode === "quick",
    entries,
    sources: {
      staffActivity: staffActRes.ok,
      settingsAudit: settingsAuditRes.ok,
      deletionReports: delReportsRes.ok,
      orderEditLogs: orderEditLogsRes?.ok ?? false,
      staffAdminAudit: includeStaffAdminAudit ? staffAdminRes.ok : null,
      bagHistory: includeFloorAndBags ? bagHistRes?.ok : null,
      workerLogs: includeFloorAndBags ? workerLogsRes?.ok : null,
    },
  };
  try {
    window.sessionStorage.setItem(cacheKey, JSON.stringify({ ...payload, entries: entries.slice(0, 600) }));
  } catch {
    // ignore quota
  }
  return payload;
}
