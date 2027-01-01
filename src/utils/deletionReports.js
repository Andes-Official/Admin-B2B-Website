import { collection, doc, getDocs, limit, orderBy, query, setDoc } from "firebase/firestore";
import { auth, db } from "../firebase";
import { downloadCsvFile, downloadExcelFile, downloadPdfReport } from "./walletExport";
import { logStaffActivity } from "./staffActivityLog";

const LOCAL_KEY = "andes_deletion_reports_v1";
const SESSION_CACHE_KEY = "andes_deletion_reports_session_v1";
const MAX_LOCAL_REPORTS = 80;
const MAX_STORED_RECORDS_PER_DOC = 500;

export const DELETION_CATEGORIES = {
  wallet_clear: { label: "Wallet Clear", color: "bg-red-50 text-red-700 border-red-200" },
  wallet_deduct: { label: "Wallet Deduct", color: "bg-amber-50 text-amber-800 border-amber-200" },
  order_delete: { label: "B2C Orders", color: "bg-orange-50 text-orange-700 border-orange-200" },
  b2c_orders: { label: "B2C Orders", color: "bg-orange-50 text-orange-700 border-orange-200" },
  cartdetails: { label: "B2C Orders", color: "bg-orange-50 text-orange-700 border-orange-200" },
  b2b_orders: { label: "B2B Orders", color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  issue_delete: { label: "Issue Deleted", color: "bg-rose-50 text-rose-700 border-rose-200" },
  coupon_delete: { label: "Coupon Deleted", color: "bg-purple-50 text-purple-700 border-purple-200" },
  manager_delete: { label: "Manager Removed", color: "bg-slate-100 text-slate-700 border-slate-200" },
  b2b_entry_delete: { label: "B2B Entry Deleted", color: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  inventory_delete: { label: "Inventory Deleted", color: "bg-cyan-50 text-cyan-800 border-cyan-200" },
  jute_bag_delete: { label: "Jute Bag Deleted", color: "bg-teal-50 text-teal-800 border-teal-200" },
  manager_issue_delete: { label: "Ops Issue Deleted", color: "bg-pink-50 text-pink-700 border-pink-200" },
  rider_delete: { label: "Rider Deleted", color: "bg-red-50 text-red-700 border-red-200" },
};

const AUDIT_ACRONYMS = new Set(["b2c", "b2b", "sku", "upi", "qr", "id", "cod", "sla", "ops", "gst", "kyc"]);

function titleCaseWithAcronyms(raw) {
  return String(raw || "Deletion")
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((w) => {
      const lw = w.toLowerCase();
      if (AUDIT_ACRONYMS.has(lw)) return lw.toUpperCase();
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

export function getCategoryMeta(category) {
  return DELETION_CATEGORIES[category] || {
    label: titleCaseWithAcronyms(category),
    color: "bg-slate-100 text-slate-700 border-slate-200",
  };
}

/**
 * Validates that a destructive-action audit reason is meaningful English/explanation,
 * rejecting empty strings, keyboard mashing, and repeated character junk.
 */
const VALID_SHORT_AUDIT_REASONS = /^(?:customer|user)\s+(?:cancelled|canceled|requested|asked|no\s+longer\s+needed)|duplicate(?:\s+order)?|test(?:\s+order)?|wrong\s+(?:entry|order|address)|mistake|placed\s+by\s+mistake$/i;
const LOW_EFFORT_JUNK_REASONS = /\b(?:dummy|asdf|qwerty|xxx+|zzz+|idk|na|n\/a|none|no\s+needed)\b/i;

export function validateAuditReason(text) {
  const s = String(text || "").trim();
  if (LOW_EFFORT_JUNK_REASONS.test(s) && !/\b(?:customer|duplicate|requested|mistake)\b/i.test(s)) {
    return { valid: false, error: "Please enter a specific operational reason (avoid placeholders like 'dummy')." };
  }
  if (VALID_SHORT_AUDIT_REASONS.test(s)) {
    return { valid: true, error: "" };
  }
  if (s.length < 15) {
    return { valid: false, error: "Please enter a clear reason (at least 15 characters)." };
  }
  const uniqueNonSpace = new Set(s.toLowerCase().replace(/\s+/g, "")).size;
  if (uniqueNonSpace < 5) {
    return { valid: false, error: "Please enter a real explanation, not repeated characters." };
  }
  if (/(.)\1{3,}/i.test(s)) {
    return { valid: false, error: "Reason cannot contain 4 or more repeated identical characters." };
  }
  const words = s.split(/\s+/).filter((w) => /[a-zA-Z\u0900-\u097F]{2,}/.test(w));
  if (words.length < 3) {
    return { valid: false, error: "Please write at least 3 words explaining why this is being deleted." };
  }
  const alphaOnly = s.replace(/[^a-zA-Z]/g, "").toLowerCase();
  if (alphaOnly.length >= 8) {
    const vowels = (alphaOnly.match(/[aeiou]/g) || []).length;
    const ratio = vowels / alphaOnly.length;
    if (ratio < 0.15 || ratio > 0.85) {
      return { valid: false, error: "Please enter a readable reason (no random characters)." };
    }
    if (/[bcdfghjklmnpqrstvwxyz]{6,}/i.test(alphaOnly)) {
      return { valid: false, error: "Please enter a readable reason (no keyboard mashing)." };
    }
  }
  return { valid: true, error: "" };
}

export function fmtIstDateTime(ms) {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function fmtInr(n) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return "—";
  return `₹${(Math.round(Number(n) * 100) / 100).toLocaleString("en-IN")}`;
}

function sanitizeValue(val, depth = 0) {
  if (val === null || val === undefined) return "";
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  if (typeof val === "boolean") return val;
  if (typeof val === "string") return val.length > 400 ? `${val.slice(0, 400)}…` : val;
  if (val instanceof Date) return val.toISOString();
  if (typeof val?.toDate === "function") {
    try {
      return val.toDate().toISOString();
    } catch {
      return "";
    }
  }
  if (depth >= 2) return "";
  if (Array.isArray(val)) return val.slice(0, 20).map((v) => sanitizeValue(v, depth + 1));
  if (typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val).slice(0, 25)) {
      if (v !== undefined && typeof v !== "function") {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(val);
}

function sanitizeRecord(rec) {
  const out = {};
  for (const [k, v] of Object.entries(rec || {})) {
    if (v !== undefined && typeof v !== "function") {
      out[k] = sanitizeValue(v, 0);
    }
  }
  return out;
}

function readLocalReports() {
  try {
    const raw = window.localStorage.getItem(LOCAL_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLocalReports(list) {
  try {
    window.localStorage.setItem(LOCAL_KEY, JSON.stringify(list.slice(0, MAX_LOCAL_REPORTS)));
  } catch {
    // ignore quota errors
  }
}

function writeSessionReports(list) {
  try {
    window.sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify({ ts: Date.now(), list: list.slice(0, 120) }));
  } catch {
    // ignore quota errors
  }
}

function readSessionReports() {
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.list)) return null;
    return parsed.list;
  } catch {
    return null;
  }
}

function mergeReports(cloudList, localList) {
  const map = new Map();
  for (const r of [...localList, ...cloudList]) {
    if (!r || !r.id) continue;
    const existing = map.get(r.id);
    if (!existing || (r.synced && !existing.synced)) {
      map.set(r.id, r);
    }
  }
  return Array.from(map.values()).sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));
}

function reportsCollectionRef() {
  return collection(db, "b2b_admin_edits", "__deletion_reports", "entries");
}

/**
 * Records a deletion report to both localStorage (instant) and Firestore (cross-device audit history).
 */
export async function recordDeletionReport({
  category,
  actionLabel,
  reason = "",
  records = [],
  totalAmount = null,
  skippedCount = 0,
  failedCount = 0,
  app = "b2b_portal",
  deletedByOverride = null,
}) {
  const now = Date.now();
  const id = `del_${now}_${Math.random().toString(36).slice(2, 8)}`;
  const user = auth.currentUser;
  const deletedBy = deletedByOverride || {
    email: user?.email || "admin",
    name: user?.displayName || user?.email?.split("@")[0] || "Admin",
    uid: user?.uid || "",
  };

  const fullRecords = (Array.isArray(records) ? records : []).map(sanitizeRecord);
  const storedRecords = fullRecords.slice(0, MAX_STORED_RECORDS_PER_DOC);
  const truncatedRecordsCount = Math.max(0, fullRecords.length - storedRecords.length);

  const report = {
    id,
    createdAtMs: now,
    app,
    category: String(category || "deletion"),
    actionLabel: String(actionLabel || "Deleted records"),
    reason: String(reason || "").trim(),
    deletedBy,
    recordCount: fullRecords.length,
    totalAmount: totalAmount === null || totalAmount === undefined ? null : Math.round(Number(totalAmount) * 100) / 100,
    skippedCount: Number(skippedCount) || 0,
    failedCount: Number(failedCount) || 0,
    truncatedRecordsCount,
    records: storedRecords,
    synced: false,
  };

  // Save locally first so it is never lost
  const local = readLocalReports();
  const nextLocal = mergeReports([report], local);
  writeLocalReports(nextLocal);

  // Sync to Firestore (subcollection under b2b_admin_edits — allowed for admin & manager)
  try {
    const cloudDoc = { ...report, synced: true };
    await setDoc(doc(reportsCollectionRef(), id), cloudDoc);
    report.synced = true;
    const updatedLocal = mergeReports([{ ...report, synced: true }], readLocalReports());
    writeLocalReports(updatedLocal);
    const session = readSessionReports();
    if (session) writeSessionReports(mergeReports([{ ...report, synced: true }], session));
  } catch (err) {
    console.warn("Could not sync deletion report to cloud (saved locally):", err?.message || err);
  }

  const actionMap = {
    wallet_clear: "wallet_clear",
    wallet_deduct: "wallet_deduct",
    order_delete: "order_deleted",
    issue_delete: "issue_deleted",
    coupon_delete: "coupon_deleted",
    manager_delete: "manager_deleted",
    b2b_entry_delete: "b2b_entry_deleted",
    inventory_delete: "inventory_deleted",
    jute_bag_delete: "jute_bag_deleted",
    manager_issue_delete: "issue_deleted",
    rider_delete: "rider_deleted",
  };
  logStaffActivity({
    action: actionMap[category] || "deletion_report",
    category: "cancellations_deletions",
    portal: app === "manager_dashboard" ? "manager" : app === "store_app" ? "store_app" : "b2b",
    details: `${actionLabel}${reason ? ` · Reason: ${reason}` : ""}`,
    metadata: { reportId: id, recordCount: fullRecords.length, totalAmount: report.totalAmount, category },
  });

  // Return full (untruncated) records in-memory for immediate post-deletion viewing/exporting
  return { ...report, records: fullRecords };
}

/**
 * Fetches deletion reports (cached in sessionStorage unless force=true).
 */
export async function fetchDeletionReports({ force = false } = {}) {
  const local = readLocalReports();
  if (!force) {
    const cached = readSessionReports();
    if (cached) return mergeReports(cached, local);
  }

  try {
    const q = query(reportsCollectionRef(), orderBy("createdAtMs", "desc"), limit(100));
    const snap = await getDocs(q);
    const cloud = snap.docs.map((d) => ({ id: d.id, ...d.data(), synced: true }));
    const merged = mergeReports(cloud, local);
    writeSessionReports(merged);
    return merged;
  } catch (err) {
    console.warn("Could not load cloud deletion reports (using local cache):", err?.message || err);
    return local;
  }
}

/**
 * Normalizes a report's records into clean tabular columns for UI display & CSV/Excel/PDF export.
 */
export function buildReportTable(report) {
  const recs = Array.isArray(report?.records) ? report.records : [];
  const isWallet = report?.category === "wallet_clear" || report?.category === "wallet_deduct";

  if (isWallet) {
    const hasSources = recs.some((r) => r.ownMoney !== undefined || r.cashback !== undefined || r.schemes !== undefined);
    const headers = [
      "Customer Name",
      "Phone",
      "Email",
      "Wallet UID",
      "Previous Balance (₹)",
      "Amount Removed (₹)",
      "New Balance (₹)",
      ...(hasSources ? ["Own Money (₹)", "Order Cashback (₹)", "Schemes (₹)", "Referral (₹)", "Refunds (₹)", "Admin Credit (₹)"] : []),
      "Status",
      "Note / Error",
    ];
    const rows = recs.map((r) => [
      r.name || "Unnamed",
      r.mobile || "",
      r.email || "",
      r.uid || r.id || "",
      Number(r.previousBalance ?? r.balance ?? 0),
      Number(r.amountRemoved ?? r.amount ?? 0),
      Number(r.newBalance ?? 0),
      ...(hasSources
        ? [
          Number(r.ownMoney ?? 0),
          Number(r.cashback ?? 0),
          Number(r.schemes ?? 0),
          Number(r.referral ?? 0),
          Number(r.refund ?? 0),
          Number(r.adminCredit ?? 0),
        ]
        : []),
      r.status || "deleted",
      r.error || r.note || report?.reason || "",
    ]);
    return { headers, rows };
  }

  const headers = ["Record ID", "Title / Name", "Contact / Ref", "Collection / Type", "Amount (₹)", "Status", "Details"];
  const rows = recs.map((r) => [
    r.id || r.uid || r.code || "",
    r.title || r.name || r.customerName || r.client || r.code || "Record",
    r.mobile || r.phone || r.email || r.orderNumber || r.date || "",
    getCategoryMeta(r.collection || r.type || report?.category).label,
    r.amount !== undefined && r.amount !== null && r.amount !== "" ? Number(r.amount) : "",
    r.status || "deleted",
    r.details || r.description || r.note || r.reason || "",
  ]);
  return { headers, rows };
}

/**
 * Exports a single deletion report in CSV, Excel (.xlsx), or PDF.
 */
export async function exportSingleDeletionReport(report, format = "xlsx") {
  const { headers, rows } = buildReportTable(report);
  const stamp = new Date(report.createdAtMs || Date.now()).toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const safeCat = String(report.category || "deletion").replace(/[^a-z0-9_-]/gi, "_");
  const baseName = `andes_deletion_report_${safeCat}_${stamp}`;

  const metaRows = [
    ["Report ID", report.id],
    ["Action", report.actionLabel],
    ["Category", getCategoryMeta(report.category).label],
    ["Deleted At (IST)", fmtIstDateTime(report.createdAtMs)],
    ["Deleted By", `${report.deletedBy?.name || ""} (${report.deletedBy?.email || ""})`.trim()],
    ["Reason / Note", report.reason || "—"],
    ["Records Affected", report.recordCount ?? rows.length],
    ["Total Amount Removed (₹)", report.totalAmount !== null && report.totalAmount !== undefined ? Number(report.totalAmount) : "—"],
    ...(report.skippedCount ? [["Skipped", report.skippedCount]] : []),
    ...(report.failedCount ? [["Failed", report.failedCount]] : []),
  ];

  if (format === "csv") {
    downloadCsvFile(`${baseName}.csv`, [headers, ...rows]);
    return { format: "csv", parts: 1 };
  }

  if (format === "xlsx") {
    await downloadExcelFile(`${baseName}.xlsx`, [
      { name: "Deleted Records", rows: [headers, ...rows] },
      { name: "Report Summary", rows: [["Field", "Value"], ...metaRows] },
    ]);
    return { format: "xlsx", parts: 1 };
  }

  const summaryLines = [
    `Deleted: ${report.recordCount ?? rows.length} record${(report.recordCount ?? rows.length) === 1 ? "" : "s"}`,
    ...(report.totalAmount !== null && report.totalAmount !== undefined ? [`Total Removed: ${fmtInr(report.totalAmount)}`] : []),
    `By: ${report.deletedBy?.email || "Admin"}`,
    ...(report.reason ? [`Reason: ${report.reason}`] : []),
  ];

  return downloadPdfReport({
    baseName,
    title: `Andes Deletion Report — ${report.actionLabel}`,
    subtitle: `${fmtIstDateTime(report.createdAtMs)}  |  Report ID: ${report.id}`,
    summaryLines,
    head: headers,
    body: rows,
    splitPdf: rows.length > 250,
    maxRowsPerPdf: 250,
  });
}

/**
 * Exports a master index of multiple deletion reports (for auditing all deletions over time).
 */
export async function exportAllDeletionReports(reports, format = "xlsx") {
  const stamp = new Date().toISOString().slice(0, 10);
  const baseName = `andes_all_deletion_reports_${stamp}`;
  const headers = [
    "Report ID",
    "Date & Time (IST)",
    "App",
    "Category",
    "Action",
    "Records Deleted",
    "Total Amount (₹)",
    "Skipped",
    "Failed",
    "Deleted By",
    "Reason",
  ];
  const rows = (reports || []).map((r) => [
    r.id,
    fmtIstDateTime(r.createdAtMs),
    r.app === "manager_dashboard" ? "Manager Dashboard" : "Admin Portal",
    getCategoryMeta(r.category).label,
    r.actionLabel,
    Number(r.recordCount || 0),
    r.totalAmount !== null && r.totalAmount !== undefined ? Number(r.totalAmount) : "",
    Number(r.skippedCount || 0),
    Number(r.failedCount || 0),
    r.deletedBy?.email || r.deletedBy?.name || "",
    r.reason || "",
  ]);

  if (format === "csv") {
    downloadCsvFile(`${baseName}.csv`, [headers, ...rows]);
    return;
  }

  if (format === "xlsx") {
    const allRecordRows = [
      ["Report ID", "Deleted At (IST)", "Category", "Record ID", "Name / Title", "Contact / Ref", "Amount (₹)", "Status", "Reason"],
    ];
    for (const r of reports || []) {
      const dt = fmtIstDateTime(r.createdAtMs);
      const cat = getCategoryMeta(r.category).label;
      for (const rec of r.records || []) {
        allRecordRows.push([
          r.id,
          dt,
          cat,
          rec.uid || rec.id || rec.code || "",
          rec.name || rec.title || rec.customerName || rec.client || rec.code || "",
          rec.mobile || rec.phone || rec.email || rec.orderNumber || rec.date || "",
          rec.amountRemoved ?? rec.amount ?? "",
          rec.status || "deleted",
          rec.error || rec.note || r.reason || "",
        ]);
      }
    }
    await downloadExcelFile(`${baseName}.xlsx`, [
      { name: "Deletion Summary", rows: [headers, ...rows] },
      { name: "All Deleted Records", rows: allRecordRows },
    ]);
    return;
  }

  await downloadPdfReport({
    baseName,
    title: "Andes Deletion Reports Log",
    subtitle: `Generated ${fmtIstDateTime(Date.now())}  |  ${rows.length} reports`,
    summaryLines: [`Total Reports: ${rows.length}`],
    head: headers,
    body: rows,
    splitPdf: rows.length > 250,
    maxRowsPerPdf: 250,
  });
}
