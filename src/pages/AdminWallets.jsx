import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import CustomerAvatar from "../components/Shared/CustomerAvatar";
import { httpsCallable } from "firebase/functions";
import { EmailAuthProvider, reauthenticateWithCredential } from "firebase/auth";
import {
  FiAlertCircle,
  FiAlertTriangle,
  FiArrowDown,
  FiArrowUp,
  FiCheck,
  FiCheckCircle,
  FiClock,
  FiCopy,
  FiCreditCard,
  FiDownload,
  FiEye,
  FiEyeOff,
  FiFilter,
  FiGift,
  FiLayers,
  FiMinus,
  FiPercent,
  FiPieChart,
  FiPlus,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiShield,
  FiSliders,
  FiTag,
  FiTrash2,
  FiX,
} from "react-icons/fi";
import { auth, functions } from "../firebase";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import EChartCard from "../components/ui/EChartCard";
import { DangerZoneModal, MetricFormulaEye, RollingNumber, SlideOverDrawer, SlidingTabs, StatusPill } from "../components/ui";
import { isStrictAdminUser } from "../config/adminTabs";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useSearchHistory } from "../hooks/useSearchHistory";
import { downloadCsvFile, downloadExcelFile, downloadPdfReport } from "../utils/walletExport";
import { recordDeletionReport } from "../utils/deletionReports";
import { logStaffActivity } from "../utils/staffActivityLog";
import ManualEditConfirmModal from "../components/Shared/ManualEditConfirmModal";
import { analyzeWalletAdjustConsequences } from "../utils/manualEditConsequences";
import DeletionReportModal from "../components/Shared/DeletionReportModal";

// Customer wallets: look up, filter, sort, analyze money sources (own money vs cashback vs schemes/coupons),
// detect multi-name/shared accounts, require 3-step confirmation before removing money,
// inspect every customer detail and transaction, and export custom CSV/Excel/PDF reports.

const call = (name, data) => httpsCallable(functions, name, { timeout: 300000 })(data).then((r) => r.data);

const CACHE_KEY = "andes_b2b_wallets_cache_v2";
const historyCache = new Map(); // uid -> adminWalletHistory response (0 extra reads on reopen)

const inr = (n) => `₹${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("en-IN")}`;
const fmtDate = (ms) => (ms
  ? new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  })
  : "—");
const fmtShortDate = (ms) => (ms
  ? new Date(ms).toLocaleDateString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
  : "—");
const isoDate = (ms) => (ms ? new Date(ms + 330 * 60000).toISOString().replace("T", " ").slice(0, 19) : "");

const isZohoTx = (t) => (
  String(t.merchantTransactionId || "").toUpperCase().startsWith("ZOHO")
  || String(t.description || "").toLowerCase().includes("zoho")
);

function isTestOrInternalWallet(w) {
  if (!w) return false;
  const hay = `${w.name || ""} ${w.email || ""} ${w.mobile || ""}`.toLowerCase();
  if (/\b(test|testing|tester|dummy|sandbox|demo|internal|qa|playwright)\b/.test(hay)) return true;
  if (/\+test@/i.test(w.email || "")) return true;
  if (w.isTest === true || w.isInternal === true || w.isStaff === true || w.isRider === true) return true;
  const role = String(w.role || "").toLowerCase();
  if (["admin", "developer", "rider", "manager", "staff"].includes(role)) return true;
  const bal = Number(w.balance) || 0;
  const own = Number(w.breakdown?.ownMoney) || 0;
  if (bal >= 50000 && own === 0) return true;
  return false;
}

function howLabel(t) {
  switch (t.source) {
    case "topup": return isZohoTx(t) ? "Zoho top-up" : "PhonePe top-up";
    case "spend": return "Paid for an order";
    case "refund": return "Refund";
    case "cashback": {
      const m = String(t.description || "").match(/(\d+(?:\.\d+)?)\s*%/);
      return m ? `${m[1]}% Cashback` : "Order Cashback";
    }
    case "topup_bonus": return "Top-Up Cashback";
    case "referral": return "Referral / Coupon";
    case "campaign": return "Scheme / Society offer";
    case "bonus": return "Promotional credit";
    case "adjustment": return "Adjustment";
    case "admin_credit": return "Added by admin";
    case "admin_debit": return "Removed by admin";
    case "admin_clear": return "Cleared by admin";
    default: return t.source || t.description || "—";
  }
}

const sourceGroupOf = (t) => {
  const src = String(t.source || "").toLowerCase();
  const desc = String(t.description || "").toLowerCase();
  if (src === "topup") return "topup";
  if (src === "spend") return "spend";
  if (src === "refund" || desc.includes("refund")) return "refund";
  if (src === "cashback" || src === "topup_bonus" || desc.includes("cashback")) return "cashback";
  if (src === "referral" || desc.includes("referral") || desc.includes("coupon")) return "referral";
  if (src === "campaign" || src === "bonus" || /scheme|offer|promo|society|welcome|bonus|first.?order/.test(desc)) return "scheme";
  if (["admin_credit", "admin_debit", "admin_clear", "adjustment"].includes(src)) return "admin";
  return "other";
};

function computeTxBreakdown(transactions) {
  let ownMoney = 0;
  let cashback = 0;
  let schemes = 0;
  let referral = 0;
  let refund = 0;
  let adminCredit = 0;
  let otherCredit = 0;
  let spent = 0;
  for (const t of transactions || []) {
    if (t.reversed) continue;
    const amt = Math.abs(Number(t.amount) || 0);
    if (!(amt > 0)) continue;
    if (String(t.type || "").toLowerCase() === "debit") {
      spent += amt;
      continue;
    }
    const g = sourceGroupOf(t);
    if (g === "topup") ownMoney += amt;
    else if (g === "cashback") cashback += amt;
    else if (g === "scheme") schemes += amt;
    else if (g === "referral") referral += amt;
    else if (g === "refund") refund += amt;
    else if (g === "admin") adminCredit += amt;
    else otherCredit += amt;
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  return {
    ownMoney: r2(ownMoney),
    cashback: r2(cashback),
    schemes: r2(schemes),
    referral: r2(referral),
    refund: r2(refund),
    adminCredit: r2(adminCredit),
    otherCredit: r2(otherCredit),
    spent: r2(spent),
  };
}

const detailOf = (t) => [
  t.description,
  t.orderId && `Order ${t.orderId}`,
  t.merchantTransactionId && `${isZohoTx(t) ? "Zoho" : "PhonePe"} ${t.merchantTransactionId}`,
  t.byAdmin && `By ${t.byAdmin}`,
  t.reversed && "Taken back",
].filter(Boolean).join(" · ");

/* ---------------- Fast Filtering & Sorting (0 DB calls) ---------------- */

function enrichWalletSearch(w) {
  const blob = [
    w.name,
    ...(w.altNames || []),
    w.mobile,
    String(w.mobile || "").replace(/\D/g, ""),
    w.email,
    w.studentEmail,
    w.uid,
    w.subscriptionLabel,
    w.isSharedAccount ? "shared rider multi" : "",
  ].filter(Boolean).join("\0").toLowerCase();
  return { ...w, _searchBlob: blob };
}

function parseAmountQuery(raw) {
  const a = String(raw || "").trim().toLowerCase().replace(/[₹,\s]/g, "");
  if (!a) return null;
  let m;
  if ((m = a.match(/^(>=|<=|>|<)(\d+(?:\.\d+)?)$/))) {
    const n = Number(m[2]);
    return { ">": (b) => b > n, "<": (b) => b < n, ">=": (b) => b >= n, "<=": (b) => b <= n }[m[1]];
  }
  if ((m = a.match(/^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/))) {
    const lo = Math.min(Number(m[1]), Number(m[2]));
    const hi = Math.max(Number(m[1]), Number(m[2]));
    return (b) => b >= lo && b <= hi;
  }
  if (/^\d+(?:\.\d+)?$/.test(a)) {
    const n = Number(a);
    return (b) => b === n;
  }
  return null;
}

function hasRealPhone(val) {
  return String(val || "").replace(/\D/g, "").length >= 7;
}

function hasRealEmail(val) {
  const s = String(val || "").trim().toLowerCase();
  return Boolean(s && s.includes("@") && !s.endsWith("@laundry.app"));
}

function hasRealName(val) {
  const s = String(val || "").trim().toLowerCase();
  return Boolean(s && s !== "unnamed" && s !== "unknown" && s !== "andes customer" && s !== "—");
}

function applyWalletFilters(list, {
  search = "",
  balanceFilter = "all",
  sourceFilter = "all",
  profileFilter = "all",
  minBalance = "",
  maxBalance = "",
  sortBy = "balance_desc",
}) {
  if (!list || !list.length) return [];
  const q = search.trim().toLowerCase();
  const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
  const amountTest = parseAmountQuery(q);
  const minVal = minBalance !== "" && !Number.isNaN(Number(minBalance)) ? Number(minBalance) : null;
  const maxVal = maxBalance !== "" && !Number.isNaN(Number(maxBalance)) ? Number(maxBalance) : null;
  const lo = minVal !== null && maxVal !== null ? Math.min(minVal, maxVal) : minVal;
  const hi = minVal !== null && maxVal !== null ? Math.max(minVal, maxVal) : maxVal;

  const matched = list.filter((w) => {
    const bal = Number(w.balance) || 0;
    const held = Number(w.held) || 0;
    const bd = w.breakdown;

    if (balanceFilter === "money" && !(bal > 0)) return false;
    if (balanceFilter === "zero" && bal > 0) return false;
    if (balanceFilter === "held" && !(held > 0)) return false;
    if (balanceFilter === "plan" && !w.subscriptionActive) return false;
    if (balanceFilter === "named" && !hasRealName(w.name)) return false;
    if (balanceFilter === "unnamed" && hasRealName(w.name)) return false;
    if (balanceFilter === "multiname" && !(w.isSharedAccount || (w.altNames && w.altNames.length > 0))) return false;

    if (profileFilter !== "all") {
      const gotPhone = hasRealPhone(w.mobile);
      const gotEmail = hasRealEmail(w.email);
      const gotName = hasRealName(w.name);
      if (profileFilter === "no_phone_no_email" && (gotPhone || gotEmail)) return false;
      if (profileFilter === "no_name" && gotName) return false;
      if (profileFilter === "no_phone" && gotPhone) return false;
      if (profileFilter === "no_email" && gotEmail) return false;
    }

    if (sourceFilter !== "all") {
      if (!bd) return false;
      if (sourceFilter === "own" && !(bd.ownMoney > 0)) return false;
      if (sourceFilter === "free_only" && !((bd.ownMoney || 0) === 0 && bal > 0)) return false;
      if (sourceFilter === "cashback" && !(bd.cashback > 0)) return false;
      if (sourceFilter === "schemes" && !(bd.schemes > 0)) return false;
      if (sourceFilter === "referral" && !(bd.referral > 0)) return false;
      if (sourceFilter === "refund" && !(bd.refund > 0)) return false;
      if (sourceFilter === "admin" && !(bd.adminCredit > 0)) return false;
      if (sourceFilter === "mismatch" && !bd.hasLedgerMismatch) return false;
      if (sourceFilter === "neg_bug" && !bd.hasNegativeAmountBug) return false;
    }

    if (lo !== null && bal < lo) return false;
    if (hi !== null && bal > hi) return false;

    if (!tokens.length) return true;
    if (amountTest && amountTest(bal)) return true;
    const hay = w._searchBlob || `${w.name || ""}\0${w.mobile || ""}\0${w.email || ""}\0${w.uid || ""}`.toLowerCase();
    return tokens.every((t) => hay.includes(t));
  });

  const sorted = [...matched];
  sorted.sort((a, b) => {
    const balA = Number(a.balance) || 0;
    const balB = Number(b.balance) || 0;
    const nameA = (a.name || "").trim().toLowerCase();
    const nameB = (b.name || "").trim().toLowerCase();
    switch (sortBy) {
      case "balance_desc":
        return (balB - balA) || (nameA || "~").localeCompare(nameB || "~") || a.uid.localeCompare(b.uid);
      case "balance_asc":
        return (balA - balB) || (nameA || "~").localeCompare(nameB || "~") || a.uid.localeCompare(b.uid);
      case "own_desc":
        return ((b.breakdown?.ownMoney || 0) - (a.breakdown?.ownMoney || 0)) || (balB - balA);
      case "cashback_desc":
        return ((b.breakdown?.cashback || 0) - (a.breakdown?.cashback || 0)) || (balB - balA);
      case "schemes_desc":
        return (((b.breakdown?.schemes || 0) + (b.breakdown?.referral || 0)) - ((a.breakdown?.schemes || 0) + (a.breakdown?.referral || 0))) || (balB - balA);
      case "name_asc":
        return (nameA || "~").localeCompare(nameB || "~") || (balB - balA) || a.uid.localeCompare(b.uid);
      case "name_desc":
        return (nameB || "").localeCompare(nameA || "") || (balB - balA) || a.uid.localeCompare(b.uid);
      case "updated_desc":
        return ((b.updatedAtMs || 0) - (a.updatedAtMs || 0)) || (balB - balA) || a.uid.localeCompare(b.uid);
      case "created_desc":
        return ((b.createdAtMs || 0) - (a.createdAtMs || 0)) || (balB - balA) || a.uid.localeCompare(b.uid);
      default:
        return balB - balA;
    }
  });
  return sorted;
}

/* ---------------- CSV ---------------- */

const cell = (v) => {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function downloadCsv(filename, rows) {
  const text = String.fromCharCode(0xfeff) + rows.map((r) => r.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

const stamp = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 16).replace(/[^0-9]/g, "");

const LEDGER_HEAD = [
  "Customer ID",
  "Name",
  "Mobile",
  "Email",
  "Current balance (INR)",
  "Held (INR)",
  "Date (IST)",
  "Credit/Debit",
  "Amount (INR)",
  "How it was added",
  "Source code",
  "Details",
  "Order ID",
  "Payment / Ref ID",
  "By admin",
  "Taken back",
];

function ledgerRows(w, transactions, includeEmpty = true) {
  const head = [w.uid, w.name || "", w.mobile || "", w.email || "", Number(w.balance) || 0, Number(w.held) || 0];
  if (!transactions.length) {
    return includeEmpty ? [[...head, "", "", "", "", "", "", "", "", "", ""]] : [];
  }
  return transactions.map((t) => [
    ...head,
    isoDate(t.timestampMs),
    t.type,
    t.type === "debit" ? -t.amount : t.amount,
    howLabel(t),
    t.source || "",
    t.description || "",
    t.orderId || "",
    t.merchantTransactionId || "",
    t.byAdmin || "",
    t.reversed ? "yes" : "",
  ]);
}

const WALLET_TIER_BUCKETS = [
  { id: "t1", label: "₹0.01–99", min: 0.01, max: 100 },
  { id: "t2", label: "₹100–299", min: 100, max: 300 },
  { id: "t3", label: "₹300–499", min: 300, max: 500 },
  { id: "t4", label: "₹500–999", min: 500, max: 1000 },
  { id: "t5", label: "₹1k–2.5k", min: 1000, max: 2500 },
  { id: "t6", label: "₹2.5k+", min: 2500, max: null },
];

function WalletIntelligenceDeck({
  wallets,
  stats,
  sourcesLoaded,
  analyzingSources,
  onAnalyzeSources,
  onSelectTier,
  onSelectSource,
  onSelectWallet,
}) {
  const [open, setOpen] = useState(true);
  const [rightMode, setRightMode] = useState("top"); // "top" | "health"

  const [isDark, setIsDark] = useState(() => (
    typeof document !== "undefined" &&
    (document.documentElement.classList.contains("dark") ||
      document.documentElement.getAttribute("data-theme") === "dark")
  ));
  useEffect(() => {
    if (typeof document === "undefined" || typeof MutationObserver === "undefined") return undefined;
    const sync = () => {
      setIsDark(
        document.documentElement.classList.contains("dark") ||
          document.documentElement.getAttribute("data-theme") === "dark",
      );
    };
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme"] });
    return () => obs.disconnect();
  }, []);

  const tierStats = useMemo(() => {
    const out = WALLET_TIER_BUCKETS.map((b) => ({ ...b, count: 0, total: 0 }));
    for (const w of wallets || []) {
      const bal = Number(w.balance) || 0;
      if (bal <= 0) continue;
      const bucket = out.find((b) => bal >= b.min && (b.max === null || bal < b.max));
      if (bucket) {
        bucket.count += 1;
        bucket.total += bal;
      }
    }
    return out;
  }, [wallets]);

  const tierChartOption = useMemo(() => {
    if (!tierStats.some((t) => t.count > 0)) return null;
    return {
      grid: { left: 10, right: 14, top: 34, bottom: 26, containLabel: true },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const t = tierStats[idx];
          if (!t) return "";
          return `<b>${t.label}</b><br/>${t.count.toLocaleString("en-IN")} wallets<br/>Liability: <b>${inr(t.total)}</b><br/><span style="opacity:0.7;font-size:10.5px;">Click bar to filter range</span>`;
        },
      },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 8 },
      xAxis: { type: "category", data: tierStats.map((t) => t.label) },
      yAxis: [
        { type: "value", minInterval: 1, splitNumber: 3 },
        {
          type: "value",
          splitNumber: 3,
          axisLabel: { formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`) },
          splitLine: { show: false },
        },
      ],
      series: [
        {
          name: "Wallets",
          type: "bar",
          barMaxWidth: 26,
          data: tierStats.map((t) => t.count),
          itemStyle: { color: isDark ? "#2ea0ff" : "#1390f1", borderRadius: [5, 5, 0, 0] },
        },
        {
          name: "Liability ₹",
          type: "line",
          yAxisIndex: 1,
          smooth: 0.35,
          symbolSize: 6,
          data: tierStats.map((t) => Math.round(t.total)),
          lineStyle: { width: 2.2, color: isDark ? "#34d399" : "#10b981" },
          itemStyle: { color: isDark ? "#34d399" : "#10b981" },
        },
      ],
    };
  }, [tierStats, isDark]);

  const sourceChartOption = useMemo(() => {
    const surface = isDark ? "#121214" : "#ffffff";
    if (sourcesLoaded) {
      const slices = [
        { name: "Own Money", value: Math.round(stats.ownMoney), filterKey: "own", color: isDark ? "#34d399" : "#10b981" },
        { name: "Order Cashback", value: Math.round(stats.cashback), filterKey: "cashback", color: isDark ? "#fbbf24" : "#f59e0b" },
        { name: "Schemes", value: Math.round(stats.schemes), filterKey: "schemes", color: isDark ? "#a78bfa" : "#7c3aed" },
        { name: "Referrals", value: Math.round(stats.referral), filterKey: "referral", color: isDark ? "#38bdf8" : "#0ea5e9" },
        { name: "Refunds", value: Math.round(stats.refund), filterKey: "refund", color: isDark ? "#2ea0ff" : "#1390f1" },
        { name: "Admin", value: Math.round(stats.adminCredit), filterKey: "admin", color: isDark ? "#94a3b8" : "#64748b" },
      ].filter((s) => s.value > 0);
      if (!slices.length) return null;
      return {
        tooltip: {
          trigger: "item",
          formatter: (p) => `<b>${p.name}</b><br/>${inr(p.value)} (${p.percent}%)<br/><span style="opacity:0.7;font-size:10.5px;">Click to filter</span>`,
        },
        legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 10.5 } },
        series: [
          {
            name: "Money Source",
            type: "pie",
            roseType: "area",
            radius: ["24%", "68%"],
            center: ["50%", "42%"],
            itemStyle: { borderRadius: 5, borderColor: surface, borderWidth: 2 },
            label: { show: false },
            data: slices.map((s) => ({ value: s.value, name: s.name, filterKey: s.filterKey, itemStyle: { color: s.color } })),
          },
        ],
      };
    }

    const emptyCount = Math.max(0, stats.count - stats.withMoney);
    const heldCount = (wallets || []).filter((w) => Number(w.held) > 0).length;
    const freeActive = Math.max(0, stats.withMoney - heldCount);
    return {
      tooltip: {
        trigger: "item",
        formatter: (p) => `<b>${p.name}</b>: ${p.value.toLocaleString("en-IN")} wallets (${p.percent}%)`,
      },
      legend: { bottom: 0, itemWidth: 8, itemHeight: 8, textStyle: { fontSize: 10.5 } },
      series: [
        {
          name: "Wallet Status",
          type: "pie",
          radius: ["48%", "74%"],
          center: ["50%", "42%"],
          itemStyle: { borderColor: surface, borderWidth: 2 },
          label: { show: false },
          data: [
            { name: "Funded (Spendable)", value: freeActive, itemStyle: { color: isDark ? "#34d399" : "#10b981" } },
            { name: "With Held Balance", value: heldCount, itemStyle: { color: isDark ? "#fbbf24" : "#f59e0b" } },
            { name: "Empty (₹0)", value: emptyCount, itemStyle: { color: isDark ? "#27272a" : "#e4e4e7" } },
          ].filter((s) => s.value > 0),
        },
      ],
    };
  }, [sourcesLoaded, stats, wallets, isDark]);

  const topFunded = useMemo(
    () =>
      [...(wallets || [])]
        .filter((w) => Number(w.balance) > 0)
        .sort((a, b) => (Number(b.balance) || 0) - (Number(a.balance) || 0))
        .slice(0, 10),
    [wallets]
  );

  const healthMetrics = useMemo(() => {
    const list = wallets || [];
    let named = 0;
    let phone = 0;
    let email = 0;
    let plan = 0;
    let shared = 0;
    let mismatch = 0;
    for (const w of list) {
      if (hasRealName(w.name)) named += 1;
      if (hasRealPhone(w.mobile)) phone += 1;
      if (hasRealEmail(w.email)) email += 1;
      if (w.subscriptionActive) plan += 1;
      if (w.isSharedAccount || w.altNames?.length > 0) shared += 1;
      if (w.breakdown?.hasLedgerMismatch) mismatch += 1;
    }
    return [
      { label: "Named", val: named, color: isDark ? "#2ea0ff" : "#1390f1" },
      { label: "Real Phone", val: phone, color: isDark ? "#34d399" : "#10b981" },
      { label: "Real Email", val: email, color: isDark ? "#38bdf8" : "#0ea5e9" },
      { label: "Active Plan", val: plan, color: isDark ? "#a78bfa" : "#7c3aed" },
      { label: "Multi-Name", val: shared, color: isDark ? "#fbbf24" : "#f59e0b" },
      { label: "Mismatch", val: mismatch, color: isDark ? "#fb7185" : "#e11d48" },
    ];
  }, [wallets, isDark]);

  const rightChartOption = useMemo(() => {
    if (rightMode === "health") {
      return {
        grid: { left: 10, right: 20, top: 10, bottom: 16, containLabel: true },
        tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
        xAxis: { type: "value", minInterval: 1 },
        yAxis: { type: "category", data: [...healthMetrics].reverse().map((m) => m.label) },
        series: [
          {
            name: "Wallets",
            type: "bar",
            barMaxWidth: 16,
            data: [...healthMetrics].reverse().map((m) => ({ value: m.val, itemStyle: { color: m.color, borderRadius: [0, 4, 4, 0] } })),
          },
        ],
      };
    }
    if (!topFunded.length) return null;
    const rev = [...topFunded].reverse();
    return {
      grid: { left: 8, right: 26, top: 10, bottom: 16, containLabel: true },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (params) => {
          const idx = params?.[0]?.dataIndex ?? 0;
          const w = rev[idx];
          if (!w) return "";
          return `<b>${w.name || "(no name)"}</b><br/>Balance: <b>${inr(w.balance)}</b><br/><span style="opacity:0.7;font-size:10.5px;">Click bar to open ledger</span>`;
        },
      },
      xAxis: { type: "value", axisLabel: { formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`) } },
      yAxis: {
        type: "category",
        data: rev.map((w) => {
          const nm = w.name || w.uid.slice(0, 6);
          return nm.length > 14 ? `${nm.slice(0, 13)}…` : nm;
        }),
      },
      series: [
        {
          name: "Balance",
          type: "bar",
          barMaxWidth: 14,
          data: rev.map((w) => ({ value: Number(w.balance) || 0, uid: w.uid })),
          itemStyle: {
            borderRadius: [0, 4, 4, 0],
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 1,
              y2: 0,
              colorStops: [
                { offset: 0, color: isDark ? "#2563eb" : "#38bdf8" },
                { offset: 1, color: isDark ? "#38bdf8" : "#1390f1" },
              ],
            },
          },
        },
      ],
    };
  }, [rightMode, healthMetrics, topFunded, isDark]);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <FiPieChart size={14} className="text-[var(--accent)]" />
          <h3 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
            Wallet Intelligence Visuals
          </h3>
          <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
            0 extra reads
          </span>
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="console-btn-secondary !px-2.5 !py-1 !text-[11px]"
        >
          {open ? "Hide charts" : "Show charts"}
        </button>
      </div>

      {open && (
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-4">
            <EChartCard
              title="Balance tier distribution"
              subtitle="Click any bar to filter by balance range"
              option={tierChartOption}
              height={235}
              empty={!tierChartOption}
              emptyText="No funded wallets to bucket."
              onChartClick={(p) => {
                const tier = tierStats[p?.dataIndex];
                if (tier) onSelectTier(tier);
              }}
            />
          </div>

          <div className="min-w-0 lg:col-span-4">
            <EChartCard
              title={sourcesLoaded ? "Money source composition" : "Wallet status split"}
              subtitle={sourcesLoaded ? "Click a slice to filter by source" : "Funded vs held vs empty wallets"}
              actions={
                !sourcesLoaded && stats.withMoney > 0 ? (
                  <button
                    type="button"
                    disabled={analyzingSources}
                    onClick={onAnalyzeSources}
                    className="console-btn-secondary !px-2 !py-1 !text-[10.5px]"
                  >
                    {analyzingSources ? "Analyzing…" : "Analyze"}
                  </button>
                ) : null
              }
              option={sourceChartOption}
              height={235}
              empty={!sourceChartOption}
              emptyText="No wallet data yet."
              onChartClick={(p) => {
                const key = p?.data?.filterKey;
                if (key) onSelectSource(key);
              }}
            />
          </div>

          <div className="min-w-0 lg:col-span-4">
            <EChartCard
              title={rightMode === "top" ? "Top 10 funded wallets" : "Account health matrix"}
              subtitle={rightMode === "top" ? "Click a bar to open wallet ledger" : "Profile completeness & anomaly flags"}
              actions={
                <div className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5">
                  {[
                    { id: "top", label: "Top 10" },
                    { id: "health", label: "Health" },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setRightMode(tab.id)}
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                        rightMode === tab.id
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              }
              option={rightChartOption}
              height={235}
              empty={!rightChartOption}
              emptyText="No funded wallets to rank."
              onChartClick={(p) => {
                if (rightMode !== "top") return;
                const uid = p?.data?.uid;
                if (uid) {
                  const hit = (wallets || []).find((w) => w.uid === uid);
                  if (hit) onSelectWallet(hit);
                }
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- small UI pieces ---------------- */

function Modal({ title, subtitle, onClose, children, wide, locked }) {
  useEffect(() => {
    if (locked) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [locked, onClose]);

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto p-4 backdrop-blur-[3px]"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onMouseDown={(e) => { if (!locked && e.target === e.currentTarget) onClose(); }}
    >
      <div
        className={`my-6 w-full ${wide ? "max-w-4xl" : "max-w-lg"} space-y-4 rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-[var(--text-primary)] shadow-[var(--shadow-lg)]`}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-[15.5px] font-bold tracking-tight text-[var(--text-primary)]">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">{subtitle}</p>}
          </div>
          {!locked && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
            >
              <FiX size={18} />
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

function StepPill({ step }) {
  return (
    <div className="flex items-center gap-1.5 text-[11px] font-semibold">
      {[1, 2, 3].map((n) => (
        <span
          key={n}
          className="flex-1 rounded-full border py-1 text-center"
          style={
            n < step
              ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
              : n === step
                ? { backgroundColor: "#e11d48", borderColor: "transparent", color: "#ffffff" }
                : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-subtle)" }
          }
        >
          Step {n}/3
        </span>
      ))}
    </div>
  );
}

const labelCls = "mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]";

/**
 * Add or deduct wallet money.
 * - Credit (Add money): single confirmation.
 * - Debit (Deduct / remove money): mandatory 3-step confirmation.
 */
function AdjustModal({ wallet, mode, onClose, onDone }) {
  const credit = mode === "credit";
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [step, setStep] = useState(1);
  const [ackChecked, setAckChecked] = useState(false);
  const [typedTarget, setTypedTarget] = useState("");
  const [typedAmount, setTypedAmount] = useState("");
  const [typedPhrase, setTypedPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const value = Number(amount);
  const expectedTarget = (wallet.name || "").trim() || wallet.uid;
  const targetLabel = (wallet.name || "").trim() ? "customer's exact name" : "exact Wallet ID";

  const execute = async () => {
    setBusy(true);
    setError("");
    try {
      const r = await call("adminWalletAdjust", { uid: wallet.uid, type: mode, amount: value, note });
      if (credit) {
        logStaffActivity({
          action: "wallet_credit",
          details: `Credited ${inr(value)} to ${wallet.name || wallet.uid}${note ? ` · ${note}` : ""}`,
          metadata: { uid: wallet.uid, amount: value, mode, newBalance: Number(r.balance) || 0, note },
        });
      }
      let savedReport = null;
      if (!credit) {
        const b = wallet.breakdown || {};
        savedReport = await recordDeletionReport({
          category: "wallet_deduct",
          actionLabel: `Deducted ${inr(value)} from ${wallet.name || wallet.uid}`,
          reason: note || "Admin wallet deduction",
          totalAmount: value,
          records: [
            {
              uid: wallet.uid,
              name: wallet.name || "Unnamed",
              mobile: wallet.mobile || "",
              email: wallet.email || "",
              previousBalance: Number(wallet.balance) || 0,
              amountRemoved: value,
              newBalance: Number(r.balance) || 0,
              ...(wallet.breakdown
                ? {
                  ownMoney: Number(b.ownMoney) || 0,
                  cashback: Number(b.cashback) || 0,
                  schemes: Number(b.schemes) || 0,
                  referral: Number(b.referral) || 0,
                  refund: Number(b.refund) || 0,
                  adminCredit: Number(b.adminCredit) || 0,
                }
                : {}),
              status: "deducted",
              note: note || "",
            },
          ],
        });
      }
      onDone(`${credit ? "Added" : "Removed"} ${inr(value)}. New balance ${inr(r.balance)}.`, wallet.uid, r.balance, savedReport);
    } catch (err) {
      setError(err.message || "Could not save.");
      setBusy(false);
    }
  };

  const [pendingCreditImpact, setPendingCreditImpact] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (credit) {
      if (!(value > 0)) return setError("Enter an amount above 0.");
      setPendingCreditImpact(
        analyzeWalletAdjustConsequences({
          customerName: wallet.name || wallet.mobile || wallet.uid,
          mode: "credit",
          amount: value,
          currentBalance: wallet.balance,
          note,
        })
      );
      return undefined;
    }

    if (step === 1) {
      if (!(value > 0)) return setError("Enter an amount above 0.");
      if (value > wallet.balance) return setError(`The wallet only has ${inr(wallet.balance)}.`);
      if (!ackChecked) return setError("Check the acknowledgment box to continue.");
      setStep(2);
      return undefined;
    }
    if (step === 2) {
      if (typedTarget.trim().toLowerCase() !== expectedTarget.toLowerCase()) {
        return setError(`Retyped value does not match "${expectedTarget}".`);
      }
      if (Number(typedAmount) !== value) {
        return setError(`Retyped amount must match ${value}.`);
      }
      setStep(3);
      return undefined;
    }
    if (step === 3) {
      if (typedPhrase.trim() !== "DELETE MONEY") {
        return setError('Type "DELETE MONEY" exactly to confirm.');
      }
      return execute();
    }
    return undefined;
  };

  return (
    <Modal
      title={`${credit ? "Add money to" : "Deduct money from"} ${wallet.name || "wallet"}`}
      subtitle={`Current balance ${inr(wallet.balance)}${wallet.mobile ? ` · ${wallet.mobile}` : ""} · UID: ${wallet.uid}`}
      onClose={onClose}
      locked={busy}
    >
      <form onSubmit={handleSubmit} className="space-y-3">
        {!credit && <StepPill step={step} />}

        {(credit || step === 1) && (
          <>
            {!credit && (
              <div
                className="rounded-xl border p-3 text-[12px]"
                style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
              >
                <div className="flex items-center gap-1.5 font-semibold"><FiShield size={14} /> 3-Step Safety Check</div>
                <p className="mt-1 opacity-90">Removing money from a customer wallet requires 3 confirmations so it cannot happen by mistake.</p>
              </div>
            )}
            <div>
              <label className={labelCls}>Amount (₹)</label>
              <input className="console-input tabular" type="number" min="1" step="0.01" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} disabled={busy} />
            </div>
            <div>
              <label className={labelCls}>Reason (shown in customer history)</label>
              <input
                className="console-input"
                maxLength={200}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder={credit ? "Goodwill credit" : "Correction / adjustment"}
                disabled={busy}
              />
            </div>
            {!credit && (
              <label
                className="flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-[12px]"
                style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
              >
                <input type="checkbox" className="mt-0.5" checked={ackChecked} onChange={(e) => setAckChecked(e.target.checked)} />
                <span>I understand this will permanently remove <b>{value > 0 ? inr(value) : "this amount"}</b> from <b>{expectedTarget}</b>.</span>
              </label>
            )}
          </>
        )}

        {!credit && step === 2 && (
          <div className="space-y-3">
            <p className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3 text-[12px] text-[var(--text-secondary)]">
              Confirm identity before removing <b className="text-[var(--text-primary)]">{inr(value)}</b> from <b className="text-[var(--text-primary)]">{expectedTarget}</b> (UID: <span className="font-mono">{wallet.uid}</span>).
            </p>
            <div>
              <label className={labelCls}>
                Retype {targetLabel}: <span className="font-mono text-[var(--text-primary)]">{expectedTarget}</span>
              </label>
              <input className="console-input" autoFocus value={typedTarget} onChange={(e) => setTypedTarget(e.target.value)} placeholder={expectedTarget} />
            </div>
            <div>
              <label className={labelCls}>
                Retype exact amount (₹): <span className="font-mono text-[var(--text-primary)]">{value}</span>
              </label>
              <input className="console-input tabular" type="number" step="0.01" value={typedAmount} onChange={(e) => setTypedAmount(e.target.value)} placeholder={String(value)} />
            </div>
          </div>
        )}

        {!credit && step === 3 && (
          <div className="space-y-3">
            <div
              className="rounded-xl border p-3 text-[12px]"
              style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
            >
              <div className="font-bold">Final confirmation (Step 3 of 3)</div>
              <p className="mt-1">
                Deducting <b>{inr(value)}</b> from <b>{expectedTarget}</b> ({wallet.mobile || wallet.uid}).
                Remaining balance will be <b>{inr(Math.max(0, wallet.balance - value))}</b>.
              </p>
              <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[11.5px] opacity-90">
                {analyzeWalletAdjustConsequences({
                  customerName: wallet.name || wallet.mobile || wallet.uid,
                  mode: "debit",
                  amount: value,
                  currentBalance: wallet.balance,
                  note,
                }).consequences.map((c, i) => (
                  <li key={i}><b>{c.title}:</b> {c.detail}</li>
                ))}
              </ul>
            </div>
            <div>
              <label className={labelCls}>
                Type <span className="font-mono" style={{ color: "var(--sem-rose-fg)" }}>DELETE MONEY</span> to execute
              </label>
              <input className="console-input font-mono" autoFocus value={typedPhrase} onChange={(e) => setTypedPhrase(e.target.value)} placeholder="DELETE MONEY" disabled={busy} />
            </div>
          </div>
        )}

        {error && (
          <p
            className="rounded-xl border p-3 text-[12px] font-semibold"
            style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
          >
            {error}
          </p>
        )}

        <div className="flex items-center gap-2 pt-1">
          {!credit && step > 1 && (
            <button type="button" disabled={busy} onClick={() => { setStep((s) => s - 1); setError(""); }} className="console-btn-secondary">
              Back
            </button>
          )}
          <button
            type="submit"
            disabled={busy}
            className={`flex-1 py-2.5 ${credit ? "console-btn-primary" : "console-btn-danger"}`}
          >
            {busy
              ? "Saving…"
              : credit
                ? "Add money"
                : step === 1
                  ? "Continue (1/3)"
                  : step === 2
                    ? "Verify & Continue (2/3)"
                    : `Confirm & Deduct ${inr(value)} (3/3)`}
          </button>
        </div>
      </form>
      <ManualEditConfirmModal
        open={Boolean(pendingCreditImpact)}
        impact={pendingCreditImpact}
        saving={busy}
        confirmLabel={`Confirm & Add ${inr(value)}`}
        onCancel={() => setPendingCreditImpact(null)}
        onConfirm={() => {
          setPendingCreditImpact(null);
          execute();
        }}
      />
    </Modal>
  );
}

/**
 * Clears the given wallets (balance -> ₹0), 100 per call, 3-step confirmation.
 */
function ClearModal({ targets, label, onClose, onDone }) {
  const withMoney = targets.filter((w) => w.balance > 0);
  const total = Math.round(withMoney.reduce((s, w) => s + w.balance, 0) * 100) / 100;
  const roundedTotal = Math.round(total);
  const isSingle = withMoney.length === 1;
  const singleWallet = isSingle ? withMoney[0] : null;
  const expectedSingleIdentity = singleWallet ? ((singleWallet.name || "").trim() || singleWallet.uid) : "";

  const [step, setStep] = useState(1);
  const [note, setNote] = useState("");
  const [ackChecked, setAckChecked] = useState(false);
  const [typedIdentity, setTypedIdentity] = useState("");
  const [typedCheck2, setTypedCheck2] = useState("");
  const [typedFinal, setTypedFinal] = useState("");

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [result, setResult] = useState(null);

  const run = async () => {
    setBusy(true);
    setError("");
    const out = { cleared: [], skipped: [], failed: [] };
    const byUid = new Map(withMoney.map((w) => [w.uid, w]));
    try {
      for (let i = 0; i < withMoney.length; i += 100) {
        const chunk = withMoney.slice(i, i + 100).map((w) => w.uid);
        const r = await call("adminWalletClear", { uids: chunk, note });
        out.cleared.push(...r.cleared);
        out.skipped.push(...r.skipped);
        out.failed.push(...r.failed);
        setProgress(Math.min(i + 100, withMoney.length));
      }
    } catch (err) {
      setError(`${err.message || "Stopped."} Some wallets may already be cleared. Reload to verify.`);
    }

    const reportRecords = [];
    for (const c of out.cleared) {
      const w = byUid.get(c.uid) || {};
      const b = w.breakdown || {};
      reportRecords.push({
        uid: c.uid,
        name: w.name || "Unnamed",
        mobile: w.mobile || "",
        email: w.email || "",
        previousBalance: Number(w.balance ?? c.amount ?? 0),
        amountRemoved: Number(c.amount ?? w.balance ?? 0),
        newBalance: 0,
        ...(w.breakdown
          ? {
            ownMoney: Number(b.ownMoney) || 0,
            cashback: Number(b.cashback) || 0,
            schemes: Number(b.schemes) || 0,
            referral: Number(b.referral) || 0,
            refund: Number(b.refund) || 0,
            adminCredit: Number(b.adminCredit) || 0,
          }
          : {}),
        status: "cleared",
        note: note || "",
      });
    }
    for (const s of out.skipped) {
      const uid = typeof s === "string" ? s : s?.uid;
      const w = byUid.get(uid) || {};
      reportRecords.push({
        uid: uid || "",
        name: w.name || "Unnamed",
        mobile: w.mobile || "",
        email: w.email || "",
        previousBalance: Number(w.balance) || 0,
        amountRemoved: 0,
        newBalance: Number(w.balance) || 0,
        status: "skipped",
        note: "Already ₹0",
      });
    }
    for (const f of out.failed) {
      const w = byUid.get(f?.uid) || {};
      reportRecords.push({
        uid: f?.uid || "",
        name: w.name || "Unnamed",
        mobile: w.mobile || "",
        email: w.email || "",
        previousBalance: Number(w.balance) || 0,
        amountRemoved: 0,
        newBalance: Number(w.balance) || 0,
        status: "failed",
        error: f?.error || "Failed to clear",
      });
    }

    const sumCleared = Math.round(out.cleared.reduce((s, c) => s + (Number(c.amount) || 0), 0) * 100) / 100;
    let savedReport = null;
    if (reportRecords.length > 0) {
      savedReport = await recordDeletionReport({
        category: "wallet_clear",
        actionLabel: `Cleared ${out.cleared.length} wallet${out.cleared.length === 1 ? "" : "s"} (${label})`,
        reason: note || "Wallet cleared by admin",
        totalAmount: sumCleared,
        skippedCount: out.skipped.length,
        failedCount: out.failed.length,
        records: reportRecords,
      });
    }

    setResult(out);
    setBusy(false);
    onDone(out, savedReport);
  };

  const nextStep = () => {
    setError("");
    if (step === 1) {
      if (withMoney.length === 0) return setError("None of these wallets has money.");
      if (!ackChecked) return setError("Check the acknowledgment box first.");
      setStep(2);
      return;
    }
    if (step === 2) {
      if (isSingle) {
        if (typedIdentity.trim().toLowerCase() !== expectedSingleIdentity.toLowerCase()) {
          return setError(`Retype "${expectedSingleIdentity}" exactly.`);
        }
        if (typedCheck2.trim() !== singleWallet.uid) {
          return setError(`Retype the Wallet ID "${singleWallet.uid}" exactly.`);
        }
      } else {
        if (Number(typedIdentity.trim()) !== withMoney.length) {
          return setError(`Retype the exact wallet count: ${withMoney.length}`);
        }
        if (Math.round(Number(typedCheck2.trim())) !== roundedTotal) {
          return setError(`Retype the rounded total amount: ${roundedTotal}`);
        }
      }
      setStep(3);
      return;
    }
    if (step === 3) {
      if (typedFinal.trim() !== "CLEAR WALLETS") {
        return setError('Type "CLEAR WALLETS" exactly to confirm.');
      }
      run();
    }
  };

  if (result) {
    const sum = result.cleared.reduce((s, c) => s + c.amount, 0);
    return (
      <Modal title="Clear complete" onClose={onClose}>
        <p className="text-[13px] text-[var(--text-secondary)]">
          Cleared <b className="text-[var(--text-primary)]">{result.cleared.length}</b> wallet{result.cleared.length === 1 ? "" : "s"}, <b className="tabular text-[var(--text-primary)]">{inr(sum)}</b> in total.
        </p>
        {result.skipped.length > 0 && <p className="text-[12px] text-[var(--text-muted)]">{result.skipped.length} already had ₹0.</p>}
        {result.failed.length > 0 && (
          <p
            className="rounded-xl border p-3 text-[12px]"
            style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
          >
            {result.failed.length} could not be cleared: {result.failed.slice(0, 3).map((f) => f.error).join("; ")}
          </p>
        )}
        {error && (
          <p
            className="rounded-xl border p-3 text-[12px]"
            style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
          >
            {error}
          </p>
        )}
        <button type="button" onClick={onClose} className="console-btn-primary w-full py-2.5">Close</button>
      </Modal>
    );
  }

  return (
    <Modal title={`Clear ${label}`} subtitle="3-step confirmation required before deleting wallet balances" onClose={onClose} locked={busy}>
      <div className="space-y-3 text-[12.5px]">
        <StepPill step={step} />

        {step === 1 && (
          <>
            <p
              className="rounded-xl border p-3 text-[12px]"
              style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
            >
              This sets <b>{withMoney.length}</b> wallet{withMoney.length === 1 ? "" : "s"} to ₹0 and permanently removes <b>{inr(total)}</b> from customers.
              Each wallet gets a &quot;Cleared by admin&quot; ledger entry and cannot be undone automatically.
            </p>
            <div>
              <label className={labelCls}>Reason (shown in customer history)</label>
              <input className="console-input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Wallet cleared by Andes support" disabled={busy} />
            </div>
            <label
              className="flex cursor-pointer items-start gap-2 rounded-xl border p-2.5 text-[12px]"
              style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
            >
              <input type="checkbox" className="mt-0.5" checked={ackChecked} onChange={(e) => setAckChecked(e.target.checked)} />
              <span>I have double-checked and understand <b>{inr(total)}</b> will be cleared from <b>{withMoney.length}</b> wallet{withMoney.length === 1 ? "" : "s"}.</span>
            </label>
          </>
        )}

        {step === 2 && (
          <div className="space-y-3">
            {isSingle ? (
              <>
                <p className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3 text-[12px] text-[var(--text-secondary)]">
                  Re-enter both the customer&apos;s name and Wallet ID to prove you selected the right account.
                </p>
                <div>
                  <label className={labelCls}>
                    Retype {(singleWallet.name || "").trim() ? "customer name" : "Wallet ID"}: <span className="font-mono text-[var(--text-primary)]">{expectedSingleIdentity}</span>
                  </label>
                  <input className="console-input" autoFocus value={typedIdentity} onChange={(e) => setTypedIdentity(e.target.value)} placeholder={expectedSingleIdentity} />
                </div>
                <div>
                  <label className={labelCls}>
                    Retype Wallet ID: <span className="font-mono text-[var(--text-primary)]">{singleWallet.uid}</span>
                  </label>
                  <input className="console-input font-mono" value={typedCheck2} onChange={(e) => setTypedCheck2(e.target.value)} placeholder={singleWallet.uid} />
                </div>
              </>
            ) : (
              <>
                <p className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3 text-[12px] text-[var(--text-secondary)]">
                  Bulk clear check: retype both the exact number of wallets and the rounded total rupee amount being erased.
                </p>
                <div>
                  <label className={labelCls}>
                    Retype wallet count: <span className="font-mono text-[var(--text-primary)]">{withMoney.length}</span>
                  </label>
                  <input className="console-input tabular" autoFocus type="number" value={typedIdentity} onChange={(e) => setTypedIdentity(e.target.value)} placeholder={String(withMoney.length)} />
                </div>
                <div>
                  <label className={labelCls}>
                    Retype rounded total ₹ amount: <span className="font-mono text-[var(--text-primary)]">{roundedTotal}</span>
                  </label>
                  <input className="console-input tabular" type="number" value={typedCheck2} onChange={(e) => setTypedCheck2(e.target.value)} placeholder={String(roundedTotal)} />
                </div>
              </>
            )}
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3">
            <div
              className="rounded-xl border p-3 text-[12px]"
              style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
            >
              <div className="font-bold">FINAL WARNING (Step 3 of 3)</div>
              <p className="mt-1">
                You are about to wipe <b>{inr(total)}</b> across <b>{withMoney.length}</b> wallet{withMoney.length === 1 ? "" : "s"}.
                {isSingle && <> Account: <b>{expectedSingleIdentity}</b> (<span className="font-mono">{singleWallet.uid}</span>).</>}
              </p>
            </div>
            <div>
              <label className={labelCls}>
                Type <span className="font-mono" style={{ color: "var(--sem-rose-fg)" }}>CLEAR WALLETS</span> to permanently clear
              </label>
              <input className="console-input font-mono" autoFocus value={typedFinal} onChange={(e) => setTypedFinal(e.target.value)} placeholder="CLEAR WALLETS" disabled={busy} />
            </div>
            {busy && <p className="tabular text-[12px] text-[var(--text-muted)]">Clearing… {progress} of {withMoney.length}</p>}
          </div>
        )}

        {error && (
          <p
            className="rounded-xl border p-3 text-[12px] font-semibold"
            style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
          >
            {error}
          </p>
        )}

        <div className="flex items-center gap-2 pt-1">
          {step > 1 && (
            <button type="button" disabled={busy} onClick={() => { setStep((s) => s - 1); setError(""); }} className="console-btn-secondary">
              Back
            </button>
          )}
          <button
            type="button"
            disabled={busy || withMoney.length === 0}
            onClick={nextStep}
            className="console-btn-danger flex-1 py-2.5"
          >
            <FiTrash2 size={13} />
            {busy
              ? "Clearing…"
              : step === 1
                ? "Continue (1/3)"
                : step === 2
                  ? "Verify & Continue (2/3)"
                  : `Permanently Clear ${withMoney.length} Wallet${withMoney.length === 1 ? "" : "s"} (3/3)`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function HistoryModal({ wallet, onClose, onAdjust, onClear, toast, canManageWallets = true, canExportData = true, canDelete = true }) {
  const [data, setData] = useState(() => historyCache.get(wallet.uid) || null);
  const [error, setError] = useState("");
  const [txSearch, setTxSearch] = useState("");
  const [txType, setTxType] = useState("all");
  const [txSource, setTxSource] = useState("all");
  const [histTab, setHistTab] = useState("ledger");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    const cached = historyCache.get(wallet.uid);
    if (cached && Number(cached.wallet?.balance) === Number(wallet.balance)) {
      Promise.resolve().then(() => {
        if (live) setData(cached);
      });
      return () => { live = false; };
    }
    Promise.resolve().then(() => {
      if (!live) return;
      setData(null);
      setError("");
    });
    call("adminWalletHistory", { uid: wallet.uid })
      .then((r) => {
        if (!live) return;
        historyCache.set(wallet.uid, r);
        setData(r);
      })
      .catch((e) => live && setError(e.message || "Could not load."));
    return () => { live = false; };
  }, [wallet.uid, wallet.balance]);

  const current = data?.wallet ? { ...wallet, ...data.wallet } : wallet;
  const transactions = data?.transactions || [];
  const ledgerAudit = data?.ledgerAudit || null;
  const customerOrders = data?.customerOrders || [];
  const paymentRecords = data?.paymentRecords || [];

  const breakdown = useMemo(() => computeTxBreakdown(transactions), [transactions]);

  const filteredTx = useMemo(() => {
    const q = txSearch.trim().toLowerCase();
    return transactions.filter((t) => {
      if (txType !== "all" && t.type !== txType) return false;
      if (txSource !== "all" && sourceGroupOf(t) !== txSource) return false;
      if (!q) return true;
      return [
        howLabel(t),
        t.source,
        t.description,
        t.orderId,
        t.merchantTransactionId,
        t.byAdmin,
        String(t.amount),
      ].some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [transactions, txSearch, txType, txSource]);

  const txTotals = useMemo(() => {
    let credited = 0;
    let debited = 0;
    for (const t of filteredTx) {
      const amt = Math.abs(Number(t.amount) || 0);
      if (t.type === "credit") credited += amt;
      else debited += amt;
    }
    return { credited, debited, count: filteredTx.length };
  }, [filteredTx]);

  const copyUid = () => {
    navigator.clipboard?.writeText(current.uid).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const exportOne = (onlyFiltered = false) => {
    const rowsToExport = onlyFiltered ? filteredTx : transactions;
    const slug = (current.name || current.uid).replace(/[^a-zA-Z0-9]+/g, "_");
    downloadCsv(`wallet_${slug}_${stamp()}.csv`, [LEDGER_HEAD, ...ledgerRows(current, rowsToExport)]);
    toast("success", `Downloaded ${rowsToExport.length} transaction${rowsToExport.length === 1 ? "" : "s"} for ${current.name || current.uid}.`);
  };

  const cashflowOption = useMemo(() => {
    if (!transactions || transactions.length < 2) return null;
    const chron = [...transactions]
      .reverse()
      .filter((t) => !t.reversed)
      .sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0));
    if (chron.length < 2) return null;
    let cumCredit = 0;
    let cumDebit = 0;
    const labels = [];
    const creditsSeries = [];
    const debitsSeries = [];
    for (const t of chron) {
      const amt = Math.abs(Number(t.amount) || 0);
      if (String(t.type || "").toLowerCase() === "debit") cumDebit += amt;
      else cumCredit += amt;
      labels.push(t.timestampMs ? fmtShortDate(t.timestampMs) : "•");
      creditsSeries.push(Math.round(cumCredit * 100) / 100);
      debitsSeries.push(Math.round(cumDebit * 100) / 100);
    }
    return {
      grid: { left: 10, right: 16, top: 18, bottom: 26, containLabel: true },
      tooltip: { trigger: "axis", valueFormatter: (v) => inr(v) },
      legend: { bottom: 0, itemWidth: 10, itemHeight: 8 },
      xAxis: { type: "category", data: labels, boundaryGap: false },
      yAxis: { type: "value", axisLabel: { formatter: (v) => (v >= 1000 ? `₹${Math.round(v / 1000)}k` : `₹${v}`) } },
      series: [
        {
          name: "Cumulative Credits",
          type: "line",
          smooth: 0.3,
          showSymbol: chron.length <= 12,
          data: creditsSeries,
          lineStyle: { width: 2.1, color: "#10b981" },
          itemStyle: { color: "#10b981" },
          areaStyle: { color: "rgba(16,185,129,0.12)" },
        },
        {
          name: "Cumulative Debits",
          type: "line",
          smooth: 0.3,
          showSymbol: chron.length <= 12,
          data: debitsSeries,
          lineStyle: { width: 2.1, color: "#f43f5e" },
          itemStyle: { color: "#f43f5e" },
          areaStyle: { color: "rgba(244,63,94,0.10)" },
        },
      ],
    };
  }, [transactions]);

  const hasTxFilter = txSearch.trim() !== "" || txType !== "all" || txSource !== "all";
  const spendable = current.spendable !== undefined
    ? Number(current.spendable)
    : Math.max(0, (Number(current.balance) || 0) - (Number(current.held) || 0));

  const orderCustomers = current.orderCustomers || [];
  const distinctNames = current.distinctNames || [];
  const showMultiNameAlert = current.hasMultipleNames || distinctNames.length > 1 || orderCustomers.length > 1 || current.isSharedAccount;

  return (
    <SlideOverDrawer
      open
      onClose={onClose}
      widthClass="max-w-4xl"
      title={current.name || "Customer wallet"}
      subtitle={current.subscriptionActive ? `Active plan: ${current.subscriptionLabel || "Subscription"}` : "Full customer wallet details, money sources & transaction ledger"}
    >
      <div className="space-y-4">
        {/* Multi-name / Shared UID alert */}
        {showMultiNameAlert && (
          <div
            className="rounded-xl border p-3 text-[12px]"
            style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
          >
            <div className="flex items-center gap-1.5 font-semibold">
              <FiAlertTriangle size={14} />
              <span>
                {current.isSharedAccount || orderCustomers.length > 1
                  ? `Multiple names / Shared account detected (${distinctNames.length || orderCustomers.length} names)`
                  : "Account has multiple names"}
              </span>
            </div>
            <p className="mt-1 text-[11.5px] leading-relaxed opacity-90">
              Profile name is <b>{current.name || "(none)"}</b>{current.email ? ` (${current.email})` : ""}.
              {orderCustomers.length > 0 && (
                <>
                  {" "}Orders linked to this wallet were placed under:{" "}
                  <b>
                    {orderCustomers.slice(0, 6).map((c) => `${c.name || "(unnamed)"}${c.phone ? ` (${c.phone})` : ""} ×${c.count}`).join(", ")}
                  </b>
                  {orderCustomers.length > 6 ? ` +${orderCustomers.length - 6} more` : ""}.
                </>
              )}
              {!orderCustomers.length && current.altNames?.length > 0 && (
                <> Other profile/Auth names: <b>{current.altNames.join(", ")}</b>.</>
              )}
            </p>
          </div>
        )}

        {/* Customer details card */}
        <div className="grid grid-cols-2 gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5 text-[12px] sm:grid-cols-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <CustomerAvatar userId={current.uid || ""} phone={current.mobile || ""} name={current.name || ""} size={40} />
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">Name</div>
              <div className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                {current.name || <span className="font-normal text-[var(--text-subtle)]">(no name)</span>}
              </div>
            </div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">Mobile</div>
            <div className="tabular mt-0.5 font-semibold text-[var(--text-primary)]">{current.mobile || "—"}</div>
          </div>
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">Email</div>
            <div className="mt-0.5 truncate font-medium text-[var(--text-secondary)]" title={current.email || ""}>{current.email || "—"}</div>
            {current.studentEmail && (
              <div className="mt-0.5 truncate text-[10.5px] font-semibold" style={{ color: "var(--accent-ink)" }} title={current.studentEmail}>
                Student: {current.studentEmail}
              </div>
            )}
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">Balance</div>
            <div
              className="tabular mt-0.5 font-display text-[20px] font-bold"
              style={{ color: current.balance > 0 ? "var(--sem-emerald-fg)" : "var(--text-muted)" }}
            >
              {inr(current.balance)}
            </div>
            {Number(current.held) > 0 && (
              <div className="tabular text-[10.5px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
                Held {inr(current.held)} · Free {inr(spendable)}
              </div>
            )}
          </div>

          <div className="col-span-2 flex min-w-0 items-center gap-1.5 border-t border-[var(--border-hairline)] pt-2.5">
            <div className="min-w-0">
              <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">Customer ID</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-secondary)]">{current.uid}</div>
            </div>
            <button type="button" onClick={copyUid} className="console-btn-secondary ml-1 shrink-0 px-2 py-1 text-[10.5px]" title="Copy Customer ID">
              {copied ? <><FiCheck size={11} style={{ color: "var(--sem-emerald-fg)" }} /> Copied</> : <><FiCopy size={11} /> Copy</>}
            </button>
          </div>
          <div className="border-t border-[var(--border-hairline)] pt-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">Wallet Created</div>
            <div className="tabular mt-0.5 text-[var(--text-secondary)]">{fmtDate(current.createdAtMs)}</div>
          </div>
          <div className="border-t border-[var(--border-hairline)] pt-2.5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-subtle)]">Last Updated</div>
            <div className="tabular mt-0.5 text-[var(--text-secondary)]">{fmtDate(current.updatedAtMs)}</div>
          </div>
        </div>

            {/* Money Source Breakdown Strip */}
        {data && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            {[
              { label: "Own Money", val: breakdown.ownMoney, color: "var(--sem-emerald-fg)", formula: "Σ non-reversed credit entries where source = topup (PhonePe/Zoho)" },
              { label: "Order Cashback", val: breakdown.cashback, color: "var(--sem-amber-fg)", formula: "Σ non-reversed credit entries where source = cashback" },
              { label: "Schemes / Offers", val: breakdown.schemes, color: "var(--sem-violet-fg)", formula: "Σ non-reversed credits tagged campaign/bonus/promo/society" },
              { label: "Referrals", val: breakdown.referral, color: "var(--accent-ink)", formula: "Σ non-reversed credit entries tagged referral or coupon" },
              { label: "Refunds", val: breakdown.refund, color: "var(--sem-emerald-fg)", formula: "Σ non-reversed credit entries where source = refund" },
              { label: "Admin Credits", val: breakdown.adminCredit, color: "var(--text-primary)", formula: "Σ non-reversed credit entries tagged admin_credit or adjustment" },
            ].map((item) => (
              <div key={item.label} className="console-card p-2.5">
                <div className="flex items-center justify-between gap-1">
                  <div className="truncate text-[9.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">{item.label}</div>
                  <MetricFormulaEye
                    title={item.label}
                    formula={item.formula}
                    calculation={`${inr(item.val)} credited`}
                    source="Derived from wallet ledger; reversed entries (reversed = true) omitted."
                  />
                </div>
                <div className="tabular mt-0.5 text-[14px] font-bold" style={{ color: item.color }}>{inr(item.val)}</div>
              </div>
            ))}
            </div>
            {cashflowOption && (
              <EChartCard
                title="Balance & cashflow timeline"
                subtitle="Cumulative non-reversed credits vs debits across this wallet's ledger"
                option={cashflowOption}
                height={185}
              />
            )}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2">
          {canManageWallets && (
            <>
              <button type="button" onClick={() => onAdjust(current, "credit")} className="console-btn-primary">
                <FiPlus size={13} /> Add money
              </button>
              <button
                type="button"
                disabled={!(current.balance > 0)}
                onClick={() => onAdjust(current, "debit")}
                className="console-btn-secondary"
                style={{ borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
              >
                <FiMinus size={13} /> Take money (3-step)
              </button>
            </>
          )}
          {canManageWallets && canDelete && (
            <button
              type="button"
              disabled={!(current.balance > 0)}
              onClick={() => onClear([current], `${current.name || "this"} wallet`)}
              className="console-btn-secondary"
              style={{ borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
            >
              <FiTrash2 size={13} /> Clear wallet (3-step)
            </button>
          )}
          {canExportData && (
            <div className="ml-auto flex flex-wrap gap-2">
              {hasTxFilter && data && (
                <button type="button" onClick={() => exportOne(true)} className="console-btn-secondary">
                  <FiDownload size={13} /> Export filtered ({filteredTx.length})
                </button>
              )}
              <button type="button" disabled={!data} onClick={() => exportOne(false)} className="console-btn-secondary">
                <FiDownload size={13} /> Download CSV
              </button>
            </div>
          )}
        </div>

        {error && (
          <p
            className="rounded-xl border p-3 text-[12.5px] font-semibold"
            style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
          >
            {error}
          </p>
        )}
        {!data && !error && <p className="py-6 text-center text-[13px] text-[var(--text-muted)]">Loading transaction history…</p>}

        {data && (
          <div className="space-y-3">
            {/* Ledger Integrity / Fraud Audit Banner */}
            {ledgerAudit && (ledgerAudit.hasLedgerMismatch || ledgerAudit.hasNegativeAmountBug) && (
              <div
                className="rounded-xl border p-3 text-[12px]"
                style={
                  ledgerAudit.hasLedgerMismatch
                    ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
                    : { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <FiAlertTriangle size={14} />
                    {ledgerAudit.hasLedgerMismatch
                      ? `Ledger Mismatch Detected (${ledgerAudit.unloggedDelta > 0 ? `+${inr(ledgerAudit.unloggedDelta)} unlogged credits` : `${inr(ledgerAudit.unloggedDelta)} unlogged debits`})`
                      : `Normalized legacy debits (${ledgerAudit.negativeAmountBugCount})`}
                  </div>
                  <div className="flex flex-wrap gap-2 font-mono text-[11px]">
                    <span>Balance: <b>{inr(ledgerAudit.actualBalance)}</b></span>
                    <span>Ledger Net: <b>{inr(ledgerAudit.ledgerNet)}</b></span>
                    {ledgerAudit.firstOrderBonusCredited && <StatusPill tone="slate" label="1st Order Bonus Flag" size="xs" />}
                  </div>
                </div>
                <p className="mt-1 text-[11.5px] opacity-90">
                  {ledgerAudit.hasLedgerMismatch
                    ? "Actual wallet balance does not match logged wallet transactions (typically from pre-Cloud-Function credits/bonuses or direct balance writes). Check the All Orders and Gateway Payments tabs below for the full trail."
                    : "An older clearance script saved a negative debit amount; totals and display have been normalized automatically."}
                </p>
              </div>
            )}

            <SlidingTabs
              tabs={[
                { id: "ledger", label: "Wallet Ledger", count: transactions.length },
                { id: "orders", label: "All Customer Orders", count: customerOrders.length },
                { id: "payments", label: "Gateway Payments", count: paymentRecords.length },
              ]}
              activeId={histTab}
              onChange={setHistTab}
              layoutId="wallet-history-tabs"
            />

            {histTab === "ledger" && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5 text-[12px]">
                  <div className="tabular flex flex-wrap items-center gap-3">
                    <span className="font-semibold text-[var(--text-primary)]">{txTotals.count} {txTotals.count === 1 ? "entry" : "entries"}</span>
                    <span className="font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>Credited: +{inr(txTotals.credited)}</span>
                    <span className="font-semibold" style={{ color: "var(--sem-rose-fg)" }}>Debited: −{inr(txTotals.debited)}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <FiSearch className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={13} />
                      <input
                        className="console-input w-44 bg-[var(--bg-surface)] py-1.5 pl-8 text-[12px]"
                        placeholder="Search transactions…"
                        value={txSearch}
                        onChange={(e) => setTxSearch(e.target.value)}
                      />
                    </div>
                    <select className="console-input w-auto bg-[var(--bg-surface)] py-1.5 text-[12px]" value={txType} onChange={(e) => setTxType(e.target.value)}>
                      <option value="all">All types</option>
                      <option value="credit">Credits (+)</option>
                      <option value="debit">Debits (−)</option>
                    </select>
                    <select className="console-input w-auto bg-[var(--bg-surface)] py-1.5 text-[12px]" value={txSource} onChange={(e) => setTxSource(e.target.value)}>
                      <option value="all">All sources</option>
                      <option value="topup">Own Money (Top-ups)</option>
                      <option value="cashback">Order Cashback</option>
                      <option value="scheme">Schemes / Offers</option>
                      <option value="referral">Referrals / Coupons</option>
                      <option value="refund">Refunds</option>
                      <option value="spend">Order spend</option>
                      <option value="admin">Admin actions</option>
                    </select>
                  </div>
                </div>

                <div className="console-scroll max-h-[42vh] overflow-auto rounded-xl border border-[var(--border-hairline)]">
                  <table className="console-table text-[12px]">
                    <thead className="sticky top-0 bg-[var(--bg-surface-2)]">
                      <tr>
                        <th>Date</th>
                        <th>How</th>
                        <th className="text-right">Amount</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredTx.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-8 text-center text-[var(--text-muted)]">
                            {transactions.length === 0 ? "No transactions yet." : "No transactions match these filters."}
                          </td>
                        </tr>
                      )}
                      {filteredTx.map((t) => (
                        <tr key={t.id}>
                          <td className="tabular whitespace-nowrap text-[var(--text-muted)]">{fmtDate(t.timestampMs)}</td>
                          <td className="font-semibold text-[var(--text-primary)]">{howLabel(t)}</td>
                          <td
                            className="tabular whitespace-nowrap text-right font-mono font-bold"
                            style={{ color: t.type === "credit" ? "var(--sem-emerald-fg)" : "var(--sem-rose-fg)" }}
                          >
                            {t.type === "credit" ? "+" : "−"}{inr(Math.abs(Number(t.amount) || 0))}
                          </td>
                          <td className="text-[var(--text-secondary)]">
                            <span>{detailOf(t) || "—"}</span>
                            {t.hadNegativeAmountBug && (
                              <span
                                className="ml-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{ backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }}
                                title="Legacy script stored a negative debit amount; normalized here"
                              >
                                Legacy −ve raw ({t.rawAmount})
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {data.truncated && (
                    <p
                      className="border-t p-2.5 text-center text-[11px]"
                      style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
                    >
                      Showing the latest 1,000 entries.
                    </p>
                  )}
                </div>
              </>
            )}

            {histTab === "orders" && (
              <div className="console-scroll max-h-[45vh] overflow-auto rounded-xl border border-[var(--border-hairline)]">
                <table className="console-table text-[12px]">
                  <thead className="sticky top-0 bg-[var(--bg-surface-2)]">
                    <tr>
                      <th>Date</th>
                      <th>Order</th>
                      <th>Status</th>
                      <th className="text-right">Total</th>
                      <th className="text-right">Wallet Used</th>
                      <th>Payment / Name</th>
                    </tr>
                  </thead>
                  <tbody>
                    {customerOrders.length === 0 ? (
                      <tr><td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">No orders found for this customer UID.</td></tr>
                    ) : customerOrders.map((o) => (
                      <tr key={o.id}>
                        <td className="tabular whitespace-nowrap text-[var(--text-muted)]">{fmtDate(o.createdAtMs)}</td>
                        <td className="whitespace-nowrap font-mono font-bold text-[var(--text-primary)]">
                          {o.orderNumber ? `#${o.orderNumber}` : o.id.slice(0, 8)}
                        </td>
                        <td><StatusPill status={o.status || "—"} size="xs" /></td>
                        <td className="tabular whitespace-nowrap text-right font-mono font-bold text-[var(--text-primary)]">{inr(o.totalCost)}</td>
                        <td className="tabular whitespace-nowrap text-right font-mono font-bold" style={{ color: "var(--sem-amber-fg)" }}>
                          {o.walletUsed > 0 ? inr(o.walletUsed) : "—"}
                        </td>
                        <td className="text-[var(--text-secondary)]">{[o.paymentMethod, o.customerName, o.userMobile].filter(Boolean).join(" · ") || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {histTab === "payments" && (
              <div className="console-scroll max-h-[45vh] overflow-auto rounded-xl border border-[var(--border-hairline)]">
                <table className="console-table text-[12px]">
                  <thead className="sticky top-0 bg-[var(--bg-surface-2)]">
                    <tr>
                      <th>Date</th>
                      <th>Gateway</th>
                      <th>Purpose</th>
                      <th className="text-right">Amount</th>
                      <th>State</th>
                      <th>Txn ID</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paymentRecords.length === 0 ? (
                      <tr><td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">No gateway payment records found for this UID.</td></tr>
                    ) : paymentRecords.map((p) => (
                      <tr key={p.id}>
                        <td className="tabular whitespace-nowrap text-[var(--text-muted)]">{fmtDate(p.createdAtMs)}</td>
                        <td className="font-semibold text-[var(--text-primary)]">{p.gateway}</td>
                        <td className="text-[var(--text-secondary)]">{p.purpose || "—"}</td>
                        <td className="tabular whitespace-nowrap text-right font-mono font-bold text-[var(--text-primary)]">{inr(p.amount)}</td>
                        <td>
                          <StatusPill
                            tone={/complet|paid|success/i.test(p.state) ? "emerald" : /fail|cancel/i.test(p.state) ? "rose" : "amber"}
                            label={p.state || "—"}
                            size="xs"
                          />
                        </td>
                        <td className="font-mono text-[11px] text-[var(--text-muted)]">{p.merchantTransactionId}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </SlideOverDrawer>
  );
}

/** Custom Export Report Popup */
function ExportModal({
  allWallets,
  filteredWallets,
  selectedWallets,
  currentSort,
  hasSourceData,
  analyzingSources,
  onAnalyzeSources,
  onClose,
  toast,
}) {
  const [scope, setScope] = useState(selectedWallets.length > 0 ? "selected" : "filtered");
  const [customBalanceFilter, setCustomBalanceFilter] = useState("money");
  const [customSourceFilter, setCustomSourceFilter] = useState("all");
  const [customProfileFilter, setCustomProfileFilter] = useState("all");
  const [customMin, setCustomMin] = useState("");
  const [customMax, setCustomMax] = useState("");
  const [customSearch, setCustomSearch] = useState("");
  const [exportSort, setExportSort] = useState(currentSort || "balance_desc");
  const [reportType, setReportType] = useState("balances");
  const [fileFormat, setFileFormat] = useState("csv");
  const [splitPdf, setSplitPdf] = useState(true);
  const [rowsPerPdf, setRowsPerPdf] = useState(200);
  const [txTypeFilter, setTxTypeFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [includeEmptyInTx, setIncludeEmptyInTx] = useState(true);

  const [cols, setCols] = useState({
    ownMoney: true,
    cashback: true,
    schemes: true,
    referral: true,
    refund: true,
    adminCredit: true,
    spent: true,
    heldSpendable: true,
    planStudent: false,
  });

  const [busy, setBusy] = useState(false);
  const [statusText, setStatusText] = useState("");
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState("");
  const cancelRef = useRef(false);

  const toggleCol = (k) => setCols((c) => ({ ...c, [k]: !c[k] }));
  const wantsSourceCols = cols.ownMoney || cols.cashback || cols.schemes || cols.referral || cols.refund || cols.adminCredit || cols.spent;

  const targetWallets = useMemo(() => {
    let base = [];
    if (scope === "selected") base = selectedWallets;
    else if (scope === "filtered") base = filteredWallets;
    else if (scope === "all") base = allWallets;
    else {
      return applyWalletFilters(allWallets, {
        search: customSearch,
        balanceFilter: customBalanceFilter,
        sourceFilter: hasSourceData ? customSourceFilter : "all",
        profileFilter: customProfileFilter,
        minBalance: customMin,
        maxBalance: customMax,
        sortBy: exportSort,
      });
    }
    return applyWalletFilters(base, { sortBy: exportSort });
  }, [scope, selectedWallets, filteredWallets, allWallets, customSearch, customBalanceFilter, customSourceFilter, customProfileFilter, hasSourceData, customMin, customMax, exportSort]);

  const totalBalance = useMemo(() => targetWallets.reduce((s, w) => s + (Number(w.balance) || 0), 0), [targetWallets]);
  const estimatedCalls = reportType === "balances" ? 0 : Math.ceil(targetWallets.length / 25);
  const isHeavyPdf = fileFormat === "pdf" && (
    (reportType === "balances" && targetWallets.length > 150)
    || (reportType === "transactions" && targetWallets.length > 25)
  );

  const buildDynamicBalanceTable = (list) => {
    const head = ["Customer ID", "Name", "Mobile", "Email", "Balance (INR)"];
    if (cols.heldSpendable) head.push("Held (INR)", "Spendable (INR)");
    if (cols.ownMoney) head.push("Own Money (INR)");
    if (cols.cashback) head.push("Order Cashback (INR)");
    if (cols.schemes) head.push("Schemes / Offers (INR)");
    if (cols.referral) head.push("Referrals / Coupons (INR)");
    if (cols.refund) head.push("Order Refunds (INR)");
    if (cols.adminCredit) head.push("Admin Credits (INR)");
    if (cols.spent) head.push("Total Debited (INR)");
    if (cols.planStudent) head.push("Student Email", "Active Plan", "Other Names");
    head.push("Updated (IST)");

    const body = list.map((w) => {
      const row = [w.uid, w.name || "", w.mobile || "", w.email || "", Number(w.balance) || 0];
      const sp = w.spendable !== undefined ? Number(w.spendable) : Math.max(0, (Number(w.balance) || 0) - (Number(w.held) || 0));
      if (cols.heldSpendable) row.push(Number(w.held) || 0, sp);
      if (cols.ownMoney) row.push(w.breakdown ? w.breakdown.ownMoney : "");
      if (cols.cashback) row.push(w.breakdown ? w.breakdown.cashback : "");
      if (cols.schemes) row.push(w.breakdown ? w.breakdown.schemes : "");
      if (cols.referral) row.push(w.breakdown ? w.breakdown.referral : "");
      if (cols.refund) row.push(w.breakdown ? w.breakdown.refund : "");
      if (cols.adminCredit) row.push(w.breakdown ? w.breakdown.adminCredit : "");
      if (cols.spent) row.push(w.breakdown ? w.breakdown.spent : "");
      if (cols.planStudent) row.push(w.studentEmail || "", w.subscriptionActive ? (w.subscriptionLabel || "Active") : "", (w.altNames || []).join(" | "));
      row.push(isoDate(w.updatedAtMs));
      return row;
    });
    return { head, body };
  };

  const runExport = async () => {
    if (!targetWallets.length) return;
    setError("");
    const scopeTag = scope === "custom" ? `custom_${customBalanceFilter}` : scope;
    const baseName = `andes_wallets_${reportType}_${scopeTag}_${stamp()}`;
    const generatedAt = fmtDate(Date.now());

    if (reportType === "balances") {
      const { head, body } = buildDynamicBalanceTable(targetWallets);
      if (fileFormat === "csv") {
        downloadCsvFile(`${baseName}.csv`, [head, ...body]);
        toast("success", `Exported ${targetWallets.length} wallets as CSV.`);
        onClose();
        return;
      }
      if (fileFormat === "xlsx") {
        setBusy(true);
        setStatusText("Building Excel workbook…");
        try {
          const summaryRows = [
            ["Andes Customer Wallets Report"],
            ["Generated (IST)", generatedAt],
            ["Matching Wallets", targetWallets.length],
            ["Total Wallet Balance (INR)", Math.round(totalBalance * 100) / 100],
          ];
          await downloadExcelFile(`${baseName}.xlsx`, [
            { name: "Summary", rows: summaryRows },
            { name: "Wallet Balances", rows: [head, ...body] },
          ]);
          toast("success", `Exported ${targetWallets.length} wallets as Excel (.xlsx).`);
          setBusy(false);
          onClose();
        } catch (e) {
          setError(e.message || "Excel export failed.");
          setBusy(false);
        }
        return;
      }
      setBusy(true);
      setStatusText("Generating PDF…");
      try {
        const res = await downloadPdfReport({
          baseName,
          title: "Andes Customer Wallets — Balance & Source Report",
          subtitle: `Generated ${generatedAt} IST · Scope: ${scopeTag}`,
          summaryLines: [
            `Wallets: ${targetWallets.length.toLocaleString("en-IN")}`,
            `Total Balance: Rs. ${Math.round(totalBalance).toLocaleString("en-IN")}`,
          ],
          head,
          body,
          splitPdf,
          maxRowsPerPdf: rowsPerPdf,
          onPartProgress: (part, total) => setStatusText(`Building PDF part ${part} of ${total}…`),
        });
        toast("success", res.parts > 1
          ? `Exported ${targetWallets.length} wallets across ${res.parts} PDF files${res.zipped ? " (bundled in .zip)" : ""}.`
          : `Exported ${targetWallets.length} wallets as PDF.`);
        setBusy(false);
        onClose();
      } catch (e) {
        setError(e.message || "PDF export failed.");
        setBusy(false);
      }
      return;
    }

    setBusy(true);
    cancelRef.current = false;
    setStatusText("Fetching customer transactions…");
    setProgress({ done: 0, total: targetWallets.length });

    const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00+05:30`).getTime() : null;
    const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999+05:30`).getTime() : null;

    const txBody = [];
    const byUid = new Map(targetWallets.map((w) => [w.uid, w]));
    let txCount = 0;

    try {
      for (let i = 0; i < targetWallets.length; i += 25) {
        if (cancelRef.current) {
          setBusy(false);
          toast("error", "Export cancelled.");
          return;
        }
        const slice = targetWallets.slice(i, i + 25);
        const r = await call("adminWalletExport", { uids: slice.map((w) => w.uid) });
        r.wallets.forEach((x) => {
          const w = byUid.get(x.uid);
          if (!w) return;
          const txs = (x.transactions || []).filter((t) => {
            if (txTypeFilter !== "all" && t.type !== txTypeFilter) return false;
            if (fromMs !== null && (!t.timestampMs || t.timestampMs < fromMs)) return false;
            if (toMs !== null && (!t.timestampMs || t.timestampMs > toMs)) return false;
            return true;
          });
          txCount += txs.length;
          txBody.push(...ledgerRows(w, txs, includeEmptyInTx));
        });
        setProgress({ done: Math.min(i + 25, targetWallets.length), total: targetWallets.length });
      }

      if (fileFormat === "csv") {
        downloadCsvFile(`${baseName}.csv`, [LEDGER_HEAD, ...txBody]);
        toast("success", `Exported ${targetWallets.length} wallets (${txCount} transactions) as CSV.`);
      } else if (fileFormat === "xlsx") {
        setStatusText("Building multi-sheet Excel audit workbook…");
        const balTable = buildDynamicBalanceTable(targetWallets);
        await downloadExcelFile(`${baseName}.xlsx`, [
          { name: "Wallet Summary", rows: [balTable.head, ...balTable.body] },
          { name: "All Transactions", rows: [LEDGER_HEAD, ...txBody] },
        ]);
        toast("success", `Exported ${targetWallets.length} wallets (${txCount} transactions) as Excel (.xlsx).`);
      } else {
        setStatusText("Generating audit PDF…");
        const pdfTxHead = ["Customer", "Mobile", "Balance", "Date (IST)", "Type", "Amount", "Source", "Details / Ref"];
        const pdfTxBody = txBody.map((r) => [
          `${r[1] || r[0]}`,
          r[2] || "—",
          `Rs. ${r[4]}`,
          r[6] || "—",
          r[7] || "—",
          r[8] !== "" ? `Rs. ${r[8]}` : "—",
          r[9] || "—",
          [r[11], r[12] ? `Ord:${r[12]}` : "", r[13] ? `Ref:${r[13]}` : ""].filter(Boolean).join(" | ") || "—",
        ]);
        const res = await downloadPdfReport({
          baseName,
          title: "Andes Wallet Audit Report — Full Transactions (Credits & Debits)",
          subtitle: `Generated ${generatedAt} IST · ${targetWallets.length} wallets · ${txCount} transactions`,
          summaryLines: [
            `Wallets: ${targetWallets.length.toLocaleString("en-IN")}`,
            `Transactions: ${txCount.toLocaleString("en-IN")}`,
            `Total Balance: Rs. ${Math.round(totalBalance).toLocaleString("en-IN")}`,
          ],
          head: pdfTxHead,
          body: pdfTxBody,
          splitPdf,
          maxRowsPerPdf: Math.max(rowsPerPdf, 150),
          onPartProgress: (part, total) => setStatusText(`Building audit PDF part ${part} of ${total}…`),
        });
        toast("success", res.parts > 1
          ? `Exported ${txCount} transactions across ${res.parts} PDF files${res.zipped ? " (bundled in .zip)" : ""}.`
          : `Exported ${txCount} transactions as PDF.`);
      }
      setBusy(false);
      onClose();
    } catch (e) {
      setError(e.message || "Export failed mid-way.");
      setBusy(false);
    }
  };

  return (
    <Modal title="Export Wallet Audit Report" subtitle="Choose scope, money-source columns, format (CSV, Excel, or PDF), and full transaction history." onClose={onClose} locked={busy} wide>
      <div className="space-y-4 text-[12px]">
        <div>
          <div className={labelCls}>1. Which wallets to include</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { id: "filtered", label: "Current view", sub: `${filteredWallets.length} wallets`, disabled: filteredWallets.length === 0 },
              { id: "selected", label: "Selected wallets", sub: `${selectedWallets.length} selected`, disabled: selectedWallets.length === 0 },
              { id: "all", label: "All loaded", sub: `${allWallets.length} wallets`, disabled: allWallets.length === 0 },
              { id: "custom", label: "Custom filter", sub: "Set criteria below", disabled: false },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={opt.disabled || busy}
                onClick={() => setScope(opt.id)}
                className={`rounded-xl border p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  scope === opt.id
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                }`}
              >
                <div className="font-semibold">{opt.label}</div>
                <div className="mt-0.5 text-[11px] opacity-80">{opt.sub}</div>
              </button>
            ))}
          </div>
        </div>

        {scope === "custom" && (
          <div
            className="grid grid-cols-1 gap-2.5 rounded-xl border p-3 sm:grid-cols-2 lg:grid-cols-5"
            style={{ backgroundColor: "var(--accent-soft)", borderColor: "var(--accent-border)" }}
          >
            <div>
              <label className={labelCls}>Balance filter</label>
              <select className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]" value={customBalanceFilter} onChange={(e) => setCustomBalanceFilter(e.target.value)} disabled={busy}>
                <option value="money">Exclude ₹0 (With money)</option>
                <option value="all">Include all</option>
                <option value="zero">Only ₹0 (Empty)</option>
                <option value="held">Has held balance</option>
                <option value="plan">Has active plan</option>
                <option value="multiname">Multi-name / Shared</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Money source</label>
              <select className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]" value={customSourceFilter} onChange={(e) => setCustomSourceFilter(e.target.value)} disabled={busy || !hasSourceData}>
                <option value="all">{hasSourceData ? "All sources" : "Run Analyze Sources first"}</option>
                <option value="own">Own Money (Top-ups)</option>
                <option value="free_only">Only Free / Promo (₹0 own)</option>
                <option value="cashback">Order Cashback</option>
                <option value="schemes">Schemes / Offers</option>
                <option value="referral">Referrals / Coupons</option>
                <option value="refund">Refunds</option>
                <option value="admin">Admin Credits</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Account info</label>
              <select className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]" value={customProfileFilter} onChange={(e) => setCustomProfileFilter(e.target.value)} disabled={busy}>
                <option value="all">All accounts</option>
                <option value="no_phone_no_email">No phone &amp; no email</option>
                <option value="no_name">No name</option>
                <option value="no_phone">No phone</option>
                <option value="no_email">No email</option>
              </select>
            </div>
            <div>
              <label className={labelCls}>Min balance (₹)</label>
              <input className="console-input tabular bg-[var(--bg-surface)] py-1.5 text-[12px]" type="number" min="0" placeholder="Any" value={customMin} onChange={(e) => setCustomMin(e.target.value)} disabled={busy} />
            </div>
            <div>
              <label className={labelCls}>Max balance (₹)</label>
              <input className="console-input tabular bg-[var(--bg-surface)] py-1.5 text-[12px]" type="number" min="0" placeholder="Any" value={customMax} onChange={(e) => setCustomMax(e.target.value)} disabled={busy} />
            </div>
            <div>
              <label className={labelCls}>Search keyword</label>
              <input className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]" placeholder="Name, phone…" value={customSearch} onChange={(e) => setCustomSearch(e.target.value)} disabled={busy} />
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div>
            <label className={labelCls}>2. Report content</label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => setReportType("balances")}
                className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                  reportType === "balances"
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)]"
                }`}
              >
                <div className="font-semibold">Balances</div>
                <div className="text-[10px]" style={{ color: "var(--sem-emerald-fg)" }}>0 extra DB calls</div>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setReportType("transactions")}
                className={`rounded-xl border px-2.5 py-2 text-left transition-colors ${
                  reportType === "transactions"
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)]"
                }`}
              >
                <div className="font-semibold">Full Audit</div>
                <div className="text-[10px] text-[var(--text-muted)]">Every credit/debit</div>
              </button>
            </div>
          </div>

          <div>
            <label className={labelCls}>3. File format</label>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: "csv", label: "CSV", sub: "Fastest" },
                { id: "xlsx", label: "Excel", sub: ".xlsx" },
                { id: "pdf", label: "PDF", sub: "Print/Audit" },
              ].map((f) => (
                <button
                  key={f.id}
                  type="button"
                  disabled={busy}
                  onClick={() => setFileFormat(f.id)}
                  className={`rounded-xl border px-2 py-2 text-center transition-colors ${
                    fileFormat === f.id
                      ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)]"
                  }`}
                >
                  <div className="font-semibold">{f.label}</div>
                  <div className="text-[10px] opacity-75">{f.sub}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className={labelCls}>4. Sort order</label>
            <select className="console-input text-[12px]" value={exportSort} onChange={(e) => setExportSort(e.target.value)} disabled={busy}>
              <option value="balance_desc">Balance: High → Low</option>
              <option value="balance_asc">Balance: Low → High</option>
              {hasSourceData && <option value="own_desc">Own money: High → Low</option>}
              {hasSourceData && <option value="cashback_desc">Order Cashback: High → Low</option>}
              {hasSourceData && <option value="schemes_desc">Schemes/Coupons: High → Low</option>}
              <option value="name_asc">Name: A → Z</option>
              <option value="name_desc">Name: Z → A</option>
              <option value="updated_desc">Recently updated</option>
            </select>
          </div>
        </div>

        <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Include money-source columns in summary
            </span>
            {!hasSourceData && wantsSourceCols && (
              <button type="button" disabled={analyzingSources || busy} onClick={onAnalyzeSources} className="console-btn-primary px-2.5 py-1 text-[11px]">
                {analyzingSources ? "Analyzing…" : "Analyze Money Sources Now"}
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              ["ownMoney", "Own Money (Top-ups)"],
              ["cashback", "Order Cashback"],
              ["schemes", "Schemes / Offers"],
              ["referral", "Referrals / Coupons"],
              ["refund", "Order Refunds"],
              ["adminCredit", "Admin Credits"],
              ["spent", "Total Debited"],
              ["heldSpendable", "Held & Spendable"],
              ["planStudent", "Plan & Student Email"],
            ].map(([k, label]) => (
              <label
                key={k}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  cols[k]
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                }`}
              >
                <input type="checkbox" checked={cols[k]} onChange={() => toggleCol(k)} disabled={busy} />
                {label}
              </label>
            ))}
          </div>
        </div>

        {fileFormat === "pdf" && (
          <div
            className="space-y-2 rounded-xl border p-3"
            style={
              isHeavyPdf
                ? { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }
            }
          >
            {isHeavyPdf && (
              <div className="flex items-start gap-2 text-[12px]">
                <FiAlertTriangle className="mt-0.5 shrink-0" size={15} />
                <div>
                  <b>Large PDF warning:</b> Generating a single huge PDF for {targetWallets.length.toLocaleString("en-IN")} wallets{reportType === "transactions" ? " with all transactions" : ""} can be heavy on your browser CPU &amp; memory.
                  We recommend <b>Excel (.xlsx) / CSV</b> for huge audits, OR keeping <b>Split into multiple PDFs</b> turned on below (auto-zipped if more than 3 parts).
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] font-semibold">
                <input type="checkbox" checked={splitPdf} onChange={(e) => setSplitPdf(e.target.checked)} disabled={busy} />
                Split large PDFs into multiple smaller files
              </label>
              {splitPdf && (
                <div className="inline-flex items-center gap-1.5 text-[12px]">
                  <span className="opacity-80">Rows per PDF:</span>
                  <select className="console-input w-auto bg-[var(--bg-surface)] py-1 text-[12px]" value={rowsPerPdf} onChange={(e) => setRowsPerPdf(Number(e.target.value))} disabled={busy}>
                    <option value={100}>100 rows</option>
                    <option value={200}>200 rows</option>
                    <option value={500}>500 rows</option>
                  </select>
                </div>
              )}
            </div>
          </div>
        )}

        {reportType === "transactions" && (
          <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Transaction filters (optional)
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <div>
                <label className={labelCls}>Entry type</label>
                <select className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]" value={txTypeFilter} onChange={(e) => setTxTypeFilter(e.target.value)} disabled={busy}>
                  <option value="all">All (Credits &amp; Debits)</option>
                  <option value="credit">Credits only (+)</option>
                  <option value="debit">Debits only (−)</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>From date (IST)</label>
                <input className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]" type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} disabled={busy} />
              </div>
              <div>
                <label className={labelCls}>To date (IST)</label>
                <input className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]" type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} disabled={busy} />
              </div>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <input type="checkbox" checked={includeEmptyInTx} onChange={(e) => setIncludeEmptyInTx(e.target.checked)} disabled={busy} />
              Include wallets that have 0 matching transactions
            </label>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-elevated)] px-4 py-3">
          <div className="flex flex-wrap items-center gap-5">
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Matching wallets</div>
              <div className="tabular font-display text-[17px] font-bold text-[var(--text-primary)]">{targetWallets.length.toLocaleString("en-IN")}</div>
            </div>
            <div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Total balance</div>
              <div className="tabular font-display text-[17px] font-bold" style={{ color: "var(--sem-emerald-fg)" }}>{inr(totalBalance)}</div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Server calls</div>
            <div className="text-[12px] font-semibold text-[var(--text-secondary)]">
              {estimatedCalls === 0 ? "0 calls (instant)" : `${estimatedCalls} batch call${estimatedCalls === 1 ? "" : "s"}`}
            </div>
          </div>
        </div>

        {busy && (
          <div className="space-y-1.5">
            <div className="tabular flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
              <span>{statusText}{progress.total > 0 ? ` (${progress.done}/${progress.total})` : ""}</span>
              {progress.total > 0 && <span className="font-semibold">{Math.round((progress.done / progress.total) * 100)}%</span>}
            </div>
            {progress.total > 0 && (
              <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                <div className="h-full bg-[var(--accent)] transition-all duration-200" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
              </div>
            )}
          </div>
        )}

        {error && (
          <p
            className="rounded-xl border p-3 text-[12px] font-semibold"
            style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
          >
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          {busy ? (
            <button type="button" onClick={() => { cancelRef.current = true; }} className="console-btn-danger">
              Cancel export
            </button>
          ) : (
            <button type="button" onClick={onClose} className="console-btn-secondary">
              Close
            </button>
          )}
          <button type="button" disabled={busy || targetWallets.length === 0} onClick={runExport} className="console-btn-primary px-5 py-2.5">
            <FiDownload size={13} /> {busy ? "Exporting…" : `Download ${fileFormat.toUpperCase()} (${targetWallets.length})`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ---------------- page ---------------- */

const PAGE = 100;
const WALLET_CACHE_TTL_MS = 5 * 60 * 1000;

function readCachedWallets() {
  try {
    const raw = window.sessionStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.wallets)) return null;
    if (parsed.savedAt && Date.now() - parsed.savedAt > WALLET_CACHE_TTL_MS) {
      window.sessionStorage.removeItem(CACHE_KEY);
      return null;
    }
    return {
      wallets: parsed.wallets.map(enrichWalletSearch),
      savedAt: parsed.savedAt || Date.now(),
      sourcesLoaded: !!parsed.sourcesLoaded,
    };
  } catch {
    return null;
  }
}

function saveCachedWallets(wallets, sourcesLoaded = false) {
  try {
    const slim = wallets.map(({ _searchBlob, ...rest }) => rest);
    window.sessionStorage.setItem(CACHE_KEY, JSON.stringify({ wallets: slim, savedAt: Date.now(), sourcesLoaded }));
  } catch {
    // ignore storage quota limits
  }
}

export function maskEmail(email) {
  const raw = String(email || "").trim();
  if (!raw || !raw.includes("@")) return raw ? "•••" : "";
  const [local, domain] = raw.split("@");
  if (!local || !domain) return "•••";
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

export function maskPhone(phone) {
  const raw = String(phone || "").trim();
  if (!raw) return "—";
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  const last4 = digits.slice(-4);
  if (raw.startsWith("+91") || (digits.length === 12 && digits.startsWith("91"))) {
    return `+91 •••• ••${last4}`;
  }
  return `•••• ••${last4}`;
}

export default function AdminWallets() {
  const navigate = useNavigate();
  const { client, logout, isViewer, permissions, canAccessTab, hasAdminPermissions } = useHostelAuth();
  const canViewWallets = canAccessTab("wallets");
  const isStrictAdmin = Boolean(isStrictAdminUser(client) || hasAdminPermissions);
  const canManageWallets = !isViewer && Boolean(permissions?.canManageWallets);
  const canExportWallets = Boolean(permissions?.canExportData);
  const canDeleteWallets = canManageWallets && Boolean(permissions?.canDelete);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [revealedPii, setRevealedPii] = useState(() => new Set());
  const [dangerZoneClear, setDangerZoneClear] = useState(null);
  const [dangerBusy, setDangerBusy] = useState(false);
  const [dangerError, setDangerError] = useState("");

  const initialCache = useMemo(() => readCachedWallets(), []);
  const [wallets, setWallets] = useState(() => initialCache?.wallets || null);
  const [cachedAt, setCachedAt] = useState(() => initialCache?.savedAt || null);
  const [sourcesLoaded, setSourcesLoaded] = useState(() => initialCache?.sourcesLoaded || false);

  const [loading, setLoading] = useState(false);
  const [loadedCount, setLoadedCount] = useState(0);
  const [analyzingSources, setAnalyzingSources] = useState(false);
  const [sourceProgress, setSourceProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef(null);
  const { history: searchHistory, addHistory, removeHistory, clearHistory } = useSearchHistory("andes_b2b_wallet_search_history_v1", search);

  const [balanceFilter, setBalanceFilter] = useState("money");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [profileFilter, setProfileFilter] = useState("all");
  const [excludeTestWallets, setExcludeTestWallets] = useState(true);
  const [sortBy, setSortBy] = useState("balance_desc");
  const [minBalance, setMinBalance] = useState("");
  const [maxBalance, setMaxBalance] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);

  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState(() => new Set());

  const [viewing, setViewing] = useState(null);
  const [adjusting, setAdjusting] = useState(null);
  const [clearing, setClearing] = useState(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [deletionReport, setDeletionReport] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => {
    const onResize = () => {
      const mobile = window.innerWidth < 1024;
      setCollapsed(mobile);
      if (!mobile) setMobileOpen(false);
    };
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const onDocDown = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) setSearchFocused(false);
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  const onSidebar = useCallback((tab) => {
    setMobileOpen(false);
    const routes = {
      services: "/admin/services",
      b2b: "/admin/b2b-orders",
      regular: "/admin/regular-orders",
      investors: "/admin/investors",
      expenses: "/admin/expenses",
      salaries: "/admin/salaries",
      calculator: "/admin/calculator",
      dailyReport: "/admin/daily-report",
      metaleads: "/admin/meta-leads",
      coupons: "/admin/coupons",
      dataExport: "/admin/data-export",
    };
    if (tab === "wallets") return;
    if (routes[tab]) { navigate(routes[tab]); return; }
    navigate("/admin", { state: { initialTab: tab } });
  }, [navigate]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError("");
    setLoadedCount(0);
    historyCache.clear();
    try {
      const all = [];
      let after = null;
      do {
        const r = await call("adminListWallets", { pageSize: 1000, after });
        all.push(...r.wallets.map(enrichWalletSearch));
        setLoadedCount(all.length);
        after = r.next;
      } while (after);
      setWallets(all);
      setSourcesLoaded(false);
      setSourceFilter("all");
      setCachedAt(Date.now());
      saveCachedWallets(all, false);
      setSelected(new Set());
      setShown(PAGE);
    } catch (e) {
      setError(e.message || "Could not load wallets.");
    }
    setLoading(false);
  }, []);

  const analyzeMoneySources = useCallback(async () => {
    if (!wallets || analyzingSources) return;
    const targets = wallets.filter((w) => Number(w.balance) > 0);
    if (!targets.length) {
      showToast("error", "No wallets with money to analyze.");
      return;
    }
    setAnalyzingSources(true);
    setSourceProgress({ done: 0, total: targets.length });
    try {
      const map = new Map();
      for (let i = 0; i < targets.length; i += 100) {
        const chunk = targets.slice(i, i + 100).map((w) => w.uid);
        const r = await call("adminWalletSourceBreakdown", { uids: chunk });
        (r.breakdowns || []).forEach((b) => map.set(b.uid, b));
        setSourceProgress({ done: Math.min(i + 100, targets.length), total: targets.length });
      }
      setWallets((cur) => {
        if (!cur) return cur;
        const next = cur.map((w) => (map.has(w.uid) ? { ...w, breakdown: map.get(w.uid) } : w));
        saveCachedWallets(next, true);
        return next;
      });
      setSourcesLoaded(true);
      showToast("success", `Analyzed money sources for ${targets.length} active wallets.`);
    } catch (e) {
      showToast("error", e.message || "Could not analyze money sources.");
    }
    setAnalyzingSources(false);
  }, [wallets, analyzingSources, showToast]);

  const maxLoadedBalance = useMemo(
    () => Math.max(...(wallets || []).map((w) => Number(w.balance) || 0), 1),
    [wallets]
  );

  const { visibleWalletPool, excludedTestSummary } = useMemo(() => {
    const all = wallets || [];
    const excluded = all.filter(isTestOrInternalWallet);
    const pool = excludeTestWallets ? all.filter((w) => !isTestOrInternalWallet(w)) : all;
    const exclBal = excluded.reduce((s, w) => s + Math.max(0, Number(w.balance) || 0), 0);
    return {
      visibleWalletPool: pool,
      excludedTestSummary: { count: excluded.length, balance: exclBal },
    };
  }, [wallets, excludeTestWallets]);

  const filtered = useMemo(
    () => applyWalletFilters(visibleWalletPool, { search: deferredSearch, balanceFilter, sourceFilter, profileFilter, minBalance, maxBalance, sortBy }),
    [visibleWalletPool, deferredSearch, balanceFilter, sourceFilter, profileFilter, minBalance, maxBalance, sortBy]
  );

  const stats = useMemo(() => {
    const list = visibleWalletPool;
    let withMoney = 0;
    let total = 0;
    let totalHeld = 0;
    let ownMoney = 0;
    let cashback = 0;
    let schemes = 0;
    let referral = 0;
    let refund = 0;
    let adminCredit = 0;
    for (const w of list) {
      const b = Number(w.balance) || 0;
      const h = Number(w.held) || 0;
      if (b > 0) {
        withMoney += 1;
        total += b;
      }
      if (h > 0) totalHeld += h;
      if (w.breakdown) {
        ownMoney += Number(w.breakdown.ownMoney) || 0;
        cashback += Number(w.breakdown.cashback) || 0;
        schemes += Number(w.breakdown.schemes) || 0;
        referral += Number(w.breakdown.referral) || 0;
        refund += Number(w.breakdown.refund) || 0;
        adminCredit += Number(w.breakdown.adminCredit) || 0;
      }
    }
    return { count: list.length, withMoney, total, totalHeld, ownMoney, cashback, schemes, referral, refund, adminCredit };
  }, [visibleWalletPool]);

  const filteredTotal = useMemo(
    () => filtered.reduce((s, w) => s + (Number(w.balance) || 0), 0),
    [filtered]
  );

  const hasActiveFilters = search.trim() !== "" || balanceFilter !== "all" || sourceFilter !== "all" || profileFilter !== "all" || minBalance !== "" || maxBalance !== "";

  const resetFilters = () => {
    setSearch("");
    setBalanceFilter("all");
    setSourceFilter("all");
    setProfileFilter("all");
    setMinBalance("");
    setMaxBalance("");
    setSortBy("balance_desc");
    setShown(PAGE);
  };

  const patchBalance = (uid, balance) => {
    const now = Date.now();
    historyCache.delete(uid);
    setWallets((cur) => {
      if (!cur) return cur;
      const next = cur.map((w) => (
        w.uid === uid
          ? { ...w, balance, spendable: Math.max(0, balance - (Number(w.held) || 0)), updatedAtMs: now }
          : w
      ));
      saveCachedWallets(next, sourcesLoaded);
      return next;
    });
  };
  const onAdjusted = (message, uid, balance, savedReport) => {
    patchBalance(uid, balance);
    setAdjusting(null);
    showToast("success", message);
    if (savedReport) setDeletionReport(savedReport);
  };
  const onCleared = (out, savedReport) => {
    const done = new Set(out.cleared.map((c) => c.uid));
    done.forEach((uid) => historyCache.delete(uid));
    const now = Date.now();
    setWallets((cur) => {
      if (!cur) return cur;
      const next = cur.map((w) => (
        done.has(w.uid) ? { ...w, balance: 0, spendable: 0, updatedAtMs: now } : w
      ));
      saveCachedWallets(next, sourcesLoaded);
      return next;
    });
    setSelected(new Set());
    if (out.cleared.length) showToast("success", `Cleared ${out.cleared.length} wallet${out.cleared.length === 1 ? "" : "s"}.`);
    if (savedReport) {
      setClearing(null);
      setDeletionReport(savedReport);
    }
  };

  const toggle = (uid) => setSelected((cur) => {
    const n = new Set(cur);
    if (n.has(uid)) n.delete(uid);
    else n.add(uid);
    return n;
  });

  const shownRows = filtered.slice(0, shown);
  const allShownSelected = shownRows.length > 0 && shownRows.every((w) => selected.has(w.uid));
  const allFilteredSelected = filtered.length > 0 && filtered.every((w) => selected.has(w.uid));
  const selectedWallets = useMemo(
    () => (wallets || []).filter((w) => selected.has(w.uid)),
    [wallets, selected]
  );

  const toggleSortBalance = () => {
    setSortBy((cur) => (cur === "balance_desc" ? "balance_asc" : "balance_desc"));
    setShown(PAGE);
  };

  const toggleSortName = () => {
    setSortBy((cur) => (cur === "name_asc" ? "name_desc" : "name_asc"));
    setShown(PAGE);
  };

  const noAccess = !canViewWallets;

  const toggleRevealPii = (uid) => {
    if (!isStrictAdmin) return;
    setRevealedPii((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const executeProtectedBulkClear = async ({ reason, password }) => {
    if (!isStrictAdmin || !dangerZoneClear) return;
    const currentUser = auth.currentUser;
    if (!currentUser || !currentUser.email) {
      setDangerError("Signed-in admin email is unavailable for re-authentication.");
      return;
    }
    const withMoney = (dangerZoneClear.targets || []).filter((w) => Number(w.balance) > 0);
    if (!withMoney.length) {
      setDangerError("No wallets with positive balance to clear.");
      return;
    }
    setDangerBusy(true);
    setDangerError("");
    try {
      const cred = EmailAuthProvider.credential(currentUser.email, password);
      await reauthenticateWithCredential(currentUser, cred);
    } catch {
      setDangerBusy(false);
      setDangerError("Admin password verification failed. Please re-enter your exact login password.");
      return;
    }

    const out = { cleared: [], skipped: [], failed: [] };
    const byUid = new Map(withMoney.map((w) => [w.uid, w]));
    try {
      for (let i = 0; i < withMoney.length; i += 100) {
        const chunk = withMoney.slice(i, i + 100).map((w) => w.uid);
        const r = await call("adminWalletClear", { uids: chunk, note: reason });
        out.cleared.push(...(r.cleared || []));
        out.skipped.push(...(r.skipped || []));
        out.failed.push(...(r.failed || []));
      }
      const reportRecords = [];
      for (const c of out.cleared) {
        const w = byUid.get(c.uid) || {};
        reportRecords.push({
          uid: c.uid,
          name: w.name || "Unnamed",
          mobile: w.mobile || "",
          email: w.email || "",
          previousBalance: Number(w.balance ?? c.amount ?? 0),
          amountRemoved: Number(c.amount ?? w.balance ?? 0),
          newBalance: 0,
          status: "cleared",
          note: reason,
        });
      }
      const sumCleared = Math.round(out.cleared.reduce((s, c) => s + (Number(c.amount) || 0), 0) * 100) / 100;
      const savedReport = reportRecords.length
        ? await recordDeletionReport({
            category: "wallet_clear",
            actionLabel: `Cleared ${out.cleared.length} wallet${out.cleared.length === 1 ? "" : "s"} (${dangerZoneClear.label})`,
            reason,
            totalAmount: sumCleared,
            skippedCount: out.skipped.length,
            failedCount: out.failed.length,
            records: reportRecords,
          })
        : null;
      await logStaffActivity({
        action: "wallet_bulk_clear_reauthenticated",
        portal: "b2b",
        category: "cancellations_deletions",
        role: client?.role || "admin",
        details: `Re-authenticated bulk wallet clear: ${out.cleared.length} cleared (${inr(sumCleared)}) · Reason: ${reason}`,
        metadata: { count: out.cleared.length, totalAmount: sumCleared, label: dangerZoneClear.label },
      });
      setDangerZoneClear(null);
      onCleared(out, savedReport);
    } catch (err) {
      setDangerError(err?.message || "Bulk wallet clear stopped unexpectedly. Reload to verify balances.");
    } finally {
      setDangerBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      {toast && (
        <div
          className="fixed bottom-6 right-6 z-[110] flex items-center gap-3 rounded-xl border px-4 py-3 text-[12.5px] font-semibold shadow-[var(--shadow-lg)]"
          style={
            toast.type === "error"
              ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
              : { backgroundColor: "var(--bg-surface)", borderColor: "var(--border-strong)", color: "var(--text-primary)" }
          }
        >
          {toast.type === "error" ? <FiAlertCircle size={16} /> : <FiCheckCircle size={16} style={{ color: "var(--sem-emerald-fg)" }} />}
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} className="ml-1 opacity-70 hover:opacity-100"><FiX size={14} /></button>
        </div>
      )}

      <AdminSidebar
        activeTab="wallets"
        setActiveTab={onSidebar}
        issuesCount={0}
        user={client}
        onLogout={logout}
        isCollapsed={collapsed}
        setIsCollapsed={setCollapsed}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Customer Wallets"
          subtitle={
            cachedAt
              ? `Loaded ${fmtDate(cachedAt)} · instant local session cache active`
              : "Inspect wallet liabilities, money sources, multi-name alerts, ledger history, and custom audit exports."
          }
          hideStoreSwitcher
          onMenuClick={() => setMobileOpen(true)}
          actions={
            <>
              {!noAccess && wallets && (
                <button
                  type="button"
                  disabled={analyzingSources}
                  onClick={analyzeMoneySources}
                  className="console-btn-secondary h-8 px-2.5 text-[11.5px] whitespace-nowrap"
                  style={
                    sourcesLoaded
                      ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                      : { backgroundColor: "var(--sem-violet-bg)", borderColor: "var(--sem-violet-bd)", color: "var(--sem-violet-fg)" }
                  }
                  title="Analyze own money vs order cashback vs schemes/offers across all active wallets"
                >
                  <FiPieChart size={13} className={analyzingSources ? "animate-spin" : ""} />
                  <span className="hidden md:inline">
                    {analyzingSources
                      ? `${sourceProgress.done}/${sourceProgress.total}…`
                      : sourcesLoaded
                        ? "Refresh Sources"
                        : `Analyze Sources (${stats.withMoney})`}
                  </span>
                </button>
              )}
              {wallets && canExportWallets && (
                <button
                  type="button"
                  onClick={() => setExportOpen(true)}
                  className="console-btn-secondary h-8 px-2.5 text-[11.5px] whitespace-nowrap"
                >
                  <FiDownload size={13} />
                  <span className="hidden sm:inline">Export{selected.size > 0 ? ` (${selected.size})` : ""}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate("/admin/deletion-reports")}
                className="console-btn-secondary h-8 px-2.5 text-[11.5px] whitespace-nowrap"
                style={{ borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
                title="View saved deletion audit reports"
              >
                <FiShield size={13} />
                <span className="hidden lg:inline">Reports</span>
              </button>
              <button
                type="button"
                disabled={loading || noAccess}
                onClick={loadAll}
                className="console-btn-primary h-8 px-3 text-[11.5px] whitespace-nowrap"
              >
                <FiRefreshCw size={13} className={loading ? "animate-spin" : ""} />
                <span>{wallets ? "Reload" : "Load"}</span>
              </button>
            </>
          }
        />

        {/* Sculpted Bento Wallet Liability & Source-Breakdown Band */}
        {!noAccess && wallets && (
          <section className="space-y-3.5 px-4 pt-4 lg:px-6 lg:pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={excludeTestWallets}
                  onChange={(e) => setExcludeTestWallets(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
                />
                <span>Exclude test / internal wallets</span>
                <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
                  Read-only filter
                </span>
              </label>
              {excludedTestSummary.count > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                  <span className="tabular">
                    {excludeTestWallets ? "Excluding" : "Including"}{" "}
                    <strong className="text-[var(--text-primary)]">{excludedTestSummary.count}</strong>{" "}
                    test/internal wallet{excludedTestSummary.count === 1 ? "" : "s"} ({inr(excludedTestSummary.balance)})
                  </span>
                  <button
                    type="button"
                    onClick={() => setExcludeTestWallets((v) => !v)}
                    className="font-semibold hover:underline"
                    style={{ color: "var(--accent-ink)" }}
                  >
                    {excludeTestWallets ? "View excluded" : "Hide excluded"}
                  </button>
                </div>
              )}
            </div>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
              <div className="console-bento console-hero-aura flex flex-col justify-between p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Total Wallets</span>
                    <MetricFormulaEye
                      title="Total Wallets"
                      formula="Count of loaded customer wallet documents"
                      calculation={`${stats.count.toLocaleString("en-IN")} total (${stats.withMoney.toLocaleString("en-IN")} active > ₹0, ${(stats.count - stats.withMoney).toLocaleString("en-IN")} empty ₹0)`}
                      source="Loaded in 1,000-wallet pages via adminListWallets and cached in session."
                    />
                  </div>
                  <span
                    className="console-medallion"
                    style={{
                      backgroundColor: "var(--sem-slate-bg)",
                      borderColor: "var(--sem-slate-bd)",
                      color: "var(--sem-slate-fg)",
                    }}
                  >
                    <FiLayers size={13.5} />
                  </span>
                </div>
                <div className="mt-2 font-display text-[26px] font-semibold tracking-tight text-[var(--text-primary)]">
                  <RollingNumber value={stats.count} formatINR />
                </div>
                <div className="tabular text-[11.5px] text-[var(--text-subtle)]">
                  {(stats.count - stats.withMoney).toLocaleString("en-IN")} empty (₹0)
                </div>
              </div>

              <div className="console-bento console-hero-aura flex flex-col justify-between p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">With Money (&gt; ₹0)</span>
                    <MetricFormulaEye
                      title="Active Funded Wallets"
                      formula="Count of wallets with active balance > ₹0"
                      calculation={`${stats.withMoney.toLocaleString("en-IN")} ÷ ${stats.count.toLocaleString("en-IN")} = ${stats.count ? Math.round((stats.withMoney / stats.count) * 100) : 0}% funded`}
                    />
                  </div>
                  <span
                    className="console-medallion"
                    style={{
                      backgroundColor: "var(--sem-emerald-bg)",
                      borderColor: "var(--sem-emerald-bd)",
                      color: "var(--sem-emerald-fg)",
                    }}
                  >
                    <FiCheckCircle size={13.5} />
                  </span>
                </div>
                <div className="mt-2 font-display text-[26px] font-semibold tracking-tight" style={{ color: "var(--sem-emerald-fg)" }}>
                  <RollingNumber value={stats.withMoney} formatINR />
                </div>
                <div className="tabular text-[11.5px] text-[var(--text-subtle)]">
                  {stats.count ? `${Math.round((stats.withMoney / stats.count) * 100)}% of all wallets` : "—"}
                </div>
              </div>

              <div className="console-bento console-hero-aura flex flex-col justify-between p-4 sm:p-5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Total Wallet Liability</span>
                    <MetricFormulaEye
                      title="Total Wallet Liability"
                      formula="Σ active wallet balance (₹) where balance > 0"
                      calculation={`${inr(stats.total)} total (${inr(stats.totalHeld)} held · ${inr(Math.max(0, stats.total - stats.totalHeld))} spendable)`}
                      source="Derived from current customer wallet balances; reversed ledger entries are omitted in source breakdowns."
                    />
                  </div>
                  <span
                    className="console-medallion"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent-border)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <FiCreditCard size={13.5} />
                  </span>
                </div>
                <div className="mt-2 font-display text-[26px] font-semibold tracking-tight text-[var(--text-primary)]">
                  <RollingNumber value={Math.round(stats.total)} prefix="₹" formatINR />
                </div>
                {stats.totalHeld > 0 ? (
                  <div className="tabular text-[11.5px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
                    Includes {inr(stats.totalHeld)} held
                  </div>
                ) : (
                  <div className="text-[11.5px] text-[var(--text-subtle)]">Spendable customer balance</div>
                )}
              </div>
            </div>

            {sourcesLoaded && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {[
                  {
                    key: "own",
                    label: "Own Money (Top-ups)",
                    val: stats.ownMoney,
                    color: "var(--sem-emerald-fg)",
                    icon: FiCreditCard,
                    formula: "Σ non-reversed ledger credits where source = topup",
                    source: "Includes PhonePe & Zoho wallet top-ups. Reversed entries omitted.",
                  },
                  {
                    key: "cashback",
                    label: "Order Cashback",
                    val: stats.cashback,
                    color: "var(--sem-amber-fg)",
                    icon: FiPercent,
                    formula: "Σ non-reversed ledger credits tagged cashback",
                    source: "Earned order cashback credits from active orders. Reversed entries omitted.",
                  },
                  {
                    key: "schemes",
                    label: "Schemes / Offers",
                    val: stats.schemes,
                    color: "var(--sem-violet-fg)",
                    icon: FiGift,
                    formula: "Σ non-reversed ledger credits tagged campaign, bonus, promo or society offer",
                    source: "Promotional/scheme credits only. Reversed entries omitted.",
                  },
                  {
                    key: "referral",
                    label: "Referrals / Coupons",
                    val: stats.referral,
                    color: "var(--accent-ink)",
                    icon: FiTag,
                    formula: "Σ non-reversed ledger credits tagged referral or coupon",
                    source: "Derived from wallet ledger credit entries. Reversed entries omitted.",
                  },
                  {
                    key: "refund",
                    label: "Order Refunds",
                    val: stats.refund,
                    color: "var(--sem-emerald-fg)",
                    icon: FiRotateCcw,
                    formula: "Σ non-reversed ledger credits where source = refund",
                    source: "Order cancellation/adjustment refunds credited to wallet. Reversed entries omitted.",
                  },
                  {
                    key: "admin",
                    label: "Admin Adjustments",
                    val: stats.adminCredit,
                    color: "var(--text-primary)",
                    icon: FiSliders,
                    formula: "Σ non-reversed ledger credits tagged admin_credit or adjustment",
                    source: "Manual admin goodwill credits & adjustments. Reversed entries omitted.",
                  },
                ].map((tile) => {
                  const active = sourceFilter === tile.key;
                  const Icon = tile.icon;
                  return (
                    <div
                      key={tile.key}
                      role="button"
                      tabIndex={0}
                      onClick={() => { setSourceFilter((cur) => (cur === tile.key ? "all" : tile.key)); setShown(PAGE); }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          setSourceFilter((cur) => (cur === tile.key ? "all" : tile.key));
                          setShown(PAGE);
                        }
                      }}
                      className={`console-card cursor-pointer px-4 py-3 text-left transition-colors ${
                        active ? "ring-1 ring-inset ring-[var(--accent-border)]" : "hover:border-[var(--border-strong)]"
                      }`}
                      style={active ? { backgroundColor: "var(--accent-soft)" } : undefined}
                      title="Click to filter by this money source"
                    >
                      <div className="flex items-start justify-between gap-1.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Icon size={12} className="shrink-0" style={{ color: tile.color }} />
                          <span className="truncate text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">{tile.label}</span>
                        </div>
                        <MetricFormulaEye
                          title={tile.label}
                          formula={tile.formula}
                          calculation={`${inr(tile.val)} across analyzed active wallets`}
                          source={tile.source}
                          note="Note: gross credits by source before order spend debits."
                        />
                      </div>
                      <div className="tabular mt-1.5 text-[16px] font-bold" style={{ color: tile.color }}>{inr(tile.val)}</div>
                    </div>
                  );
                })}
              </div>
            )}

            <WalletIntelligenceDeck
              wallets={wallets}
              stats={stats}
              sourcesLoaded={sourcesLoaded}
              analyzingSources={analyzingSources}
              onAnalyzeSources={analyzeMoneySources}
              onSelectTier={(tier) => {
                const nextMin = String(tier.min);
                const nextMax = tier.max !== null ? String(Math.round((tier.max - 0.01) * 100) / 100) : "";
                if (minBalance === nextMin && maxBalance === nextMax) {
                  setMinBalance("");
                  setMaxBalance("");
                } else {
                  setBalanceFilter("money");
                  setMinBalance(nextMin);
                  setMaxBalance(nextMax);
                  setShowAdvanced(true);
                }
                setShown(PAGE);
              }}
              onSelectSource={(key) => {
                setSourceFilter((cur) => (cur === key ? "all" : key));
                setShown(PAGE);
              }}
              onSelectWallet={(w) => setViewing(w)}
            />
          </section>
        )}

        <div className="space-y-4 px-4 py-5 lg:px-6">
          {noAccess && (
            <p
              className="rounded-xl border p-4 text-[13px] font-medium"
              style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
            >
              You do not have access to view Customer Wallets.
            </p>
          )}
          {error && (
            <p
              className="rounded-xl border p-4 text-[13px] font-semibold"
              style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
            >
              {error}
            </p>
          )}

          {!wallets && !noAccess && (
            <div className="console-card p-10 text-center">
              <p className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
                {loading ? `Loading wallets… ${loadedCount.toLocaleString("en-IN")}` : "Wallets are not loaded yet"}
              </p>
              <p className="mx-auto mt-1.5 max-w-md text-[12.5px] text-[var(--text-muted)]">
                Loads in fast 1,000-wallet pages and caches locally for your session so switching tabs, filtering, sorting, and exporting balances use zero extra database calls.
              </p>
              {!loading && (
                <button type="button" onClick={loadAll} className="console-btn-primary mt-4 px-5 py-2.5">
                  <FiRefreshCw size={14} /> Load wallets
                </button>
              )}
            </div>
          )}

          {!noAccess && wallets && (
            <>
              {/* Filter, Sort & Action Toolbar */}
              <div className="console-card space-y-3 p-4">
                  <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-hairline)] pb-3">
                    {[
                      { id: "all", label: "All" },
                      { id: "money", label: "With Money" },
                      { id: "zero", label: "Empty ₹0" },
                      { id: "held", label: "Held" },
                      { id: "plan", label: "Active Plan" },
                      { id: "multiname", label: "Shared" },
                    ].map((seg) => (
                      <button
                        key={seg.id}
                        type="button"
                        onClick={() => { setBalanceFilter(seg.id); setShown(PAGE); }}
                        className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                          balanceFilter === seg.id
                            ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {seg.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                  <div ref={searchWrapRef} className="relative min-w-[230px] flex-1">
                    <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={14} />
                    <input
                      className="console-input pl-9 pr-8 text-[12px]"
                      placeholder="Search name, mobile, email, ID or amount (250, >100, 100-500)"
                      value={search}
                      onFocus={() => setSearchFocused(true)}
                      onChange={(e) => { setSearch(e.target.value); setShown(PAGE); }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && search.trim()) { addHistory(search); setSearchFocused(false); }
                        if (e.key === "Escape") setSearchFocused(false);
                      }}
                    />
                    {search && (
                      <button type="button" onClick={() => setSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)] hover:text-[var(--text-primary)]">
                        <FiX size={13} />
                      </button>
                    )}
                    {searchFocused && searchHistory.length > 0 && (
                      <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]">
                        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                          <span>Recent searches (this device)</span>
                          <button type="button" onClick={clearHistory} className="hover:underline" style={{ color: "var(--sem-rose-fg)" }}>Clear</button>
                        </div>
                        <div className="max-h-48 divide-y divide-[var(--border-hairline)] overflow-y-auto">
                          {searchHistory
                            .filter((item) => !search.trim() || item.toLowerCase().includes(search.trim().toLowerCase()))
                            .map((item) => (
                              <div
                                key={item}
                                onClick={() => { setSearch(item); addHistory(item); setSearchFocused(false); setShown(PAGE); }}
                                className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                              >
                                <span className="inline-flex items-center gap-2 truncate"><FiClock size={12} className="shrink-0 text-[var(--text-subtle)]" />{item}</span>
                                <button type="button" onClick={(e) => { e.stopPropagation(); removeHistory(item); }} className="text-[var(--text-subtle)] hover:text-[var(--text-primary)]"><FiX size={12} /></button>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => { setBalanceFilter((cur) => (cur === "money" ? "all" : "money")); setShown(PAGE); }}
                    className="console-btn-secondary px-3 py-2 text-[12px]"
                    style={
                      balanceFilter === "money"
                        ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                        : undefined
                    }
                  >
                    <FiFilter size={13} />
                    Hide ₹0: {balanceFilter === "money" ? "Yes" : "No"}
                  </button>

                  <select className="console-input w-auto text-[12px]" value={balanceFilter} onChange={(e) => { setBalanceFilter(e.target.value); setShown(PAGE); }} aria-label="Filter wallets">
                    <option value="all">All wallets</option>
                    <option value="money">With money (&gt; ₹0)</option>
                    <option value="zero">Only ₹0 (Empty)</option>
                    <option value="held">Has held balance</option>
                    <option value="plan">Has active plan</option>
                    <option value="multiname">Multi-name / Shared</option>
                    <option value="named">Has name</option>
                    <option value="unnamed">Missing name</option>
                  </select>

                  <select
                    className="console-input w-auto text-[12px]"
                    style={
                      profileFilter !== "all"
                        ? { borderColor: "var(--sem-amber-bd)", backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }
                        : undefined
                    }
                    value={profileFilter}
                    onChange={(e) => { setProfileFilter(e.target.value); setShown(PAGE); }}
                    aria-label="Filter by missing account details"
                  >
                    <option value="all">Account info: All</option>
                    <option value="no_phone_no_email">No phone &amp; no email</option>
                    <option value="no_name">No name</option>
                    <option value="no_phone">No phone number</option>
                    <option value="no_email">No email</option>
                  </select>

                  <select
                    className="console-input w-auto text-[12px]"
                    value={sourceFilter}
                    onChange={(e) => {
                      if (!sourcesLoaded && e.target.value !== "all") analyzeMoneySources();
                      setSourceFilter(e.target.value);
                      setShown(PAGE);
                    }}
                    aria-label="Filter by money source"
                  >
                    <option value="all">All money sources</option>
                    <option value="own">Own Money (Top-ups)</option>
                    <option value="free_only">Only Free / Promo (₹0 own)</option>
                    <option value="cashback">Order Cashback</option>
                    <option value="schemes">Schemes / Offers</option>
                    <option value="referral">Referrals / Coupons</option>
                    <option value="refund">Order Refunds</option>
                    <option value="admin">Admin Credits</option>
                    <option value="mismatch">Ledger mismatch / Unlogged credits</option>
                    <option value="neg_bug">Normalized legacy debits</option>
                  </select>

                  <select className="console-input w-auto text-[12px]" value={sortBy} onChange={(e) => { setSortBy(e.target.value); setShown(PAGE); }} aria-label="Sort wallets">
                    <option value="balance_desc">Balance: High → Low</option>
                    <option value="balance_asc">Balance: Low → High</option>
                    {sourcesLoaded && <option value="own_desc">Own money: High → Low</option>}
                    {sourcesLoaded && <option value="cashback_desc">Order Cashback: High → Low</option>}
                    {sourcesLoaded && <option value="schemes_desc">Schemes/Coupons: High → Low</option>}
                    <option value="name_asc">Name: A → Z</option>
                    <option value="name_desc">Name: Z → A</option>
                    <option value="updated_desc">Recently updated</option>
                    <option value="created_desc">Newest wallet</option>
                  </select>

                  <button
                    type="button"
                    onClick={() => setShowAdvanced((v) => !v)}
                    className="console-btn-secondary px-3 py-2 text-[12px]"
                    style={
                      showAdvanced || minBalance !== "" || maxBalance !== ""
                        ? { borderColor: "var(--accent-border)", backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }
                        : undefined
                    }
                  >
                    <FiSliders size={13} /> Range
                  </button>

                  {hasActiveFilters && (
                    <button type="button" onClick={resetFilters} className="console-btn-secondary px-3 py-2 text-[12px] text-[var(--text-muted)]">
                      <FiRotateCcw size={13} /> Reset
                    </button>
                  )}
                </div>

                {showAdvanced && (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5 text-[12px]">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Balance range</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="Min ₹"
                      value={minBalance}
                      onChange={(e) => { setMinBalance(e.target.value); setShown(PAGE); }}
                      className="console-input tabular w-28 bg-[var(--bg-surface)] py-1.5 text-[12px]"
                    />
                    <span className="text-[var(--text-subtle)]">to</span>
                    <input
                      type="number"
                      min="0"
                      placeholder="Max ₹"
                      value={maxBalance}
                      onChange={(e) => { setMaxBalance(e.target.value); setShown(PAGE); }}
                      className="console-input tabular w-28 bg-[var(--bg-surface)] py-1.5 text-[12px]"
                    />
                    {(minBalance !== "" || maxBalance !== "") && (
                      <button type="button" onClick={() => { setMinBalance(""); setMaxBalance(""); setShown(PAGE); }} className="text-[11.5px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                        Clear range
                      </button>
                    )}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3 text-[12px]">
                  <div className="tabular flex flex-wrap items-center gap-3">
                    <span className="text-[var(--text-secondary)]">
                      Showing <b className="text-[var(--text-primary)]">{filtered.length.toLocaleString("en-IN")}</b> of {stats.count.toLocaleString("en-IN")} wallets
                      {" · "}
                      Filtered total <b style={{ color: "var(--sem-emerald-fg)" }}>{inr(filteredTotal)}</b>
                    </span>
                    {filtered.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setSelected(allFilteredSelected ? new Set() : new Set(filtered.map((w) => w.uid)))}
                        className="font-semibold text-[var(--accent)] hover:underline"
                      >
                        {allFilteredSelected ? "Clear selection" : `Select all ${filtered.length.toLocaleString("en-IN")} filtered`}
                      </button>
                    )}
                    {selected.size > 0 && !allFilteredSelected && (
                      <button type="button" onClick={() => setSelected(new Set())} className="font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                        Clear selection ({selected.size})
                      </button>
                    )}
                  </div>

                  {canExportWallets && (
                    <button
                      type="button"
                      onClick={() => setExportOpen(true)}
                      className="console-btn-secondary px-3 py-1.5 text-[12px]"
                      style={{ borderColor: "var(--accent-border)", backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                    >
                      <FiDownload size={13} /> Export Report
                    </button>
                  )}
                </div>
              </div>

              {/* Wallets Ledger Table */}
              <div className="console-card overflow-hidden">
                <div className="console-table-wrap">
                  <table className="console-table text-[12px]">
                    <thead>
                      <tr>
                        <th className="w-10">
                          <input
                            type="checkbox"
                            aria-label="Select all shown"
                            checked={allShownSelected}
                            onChange={(e) => setSelected((cur) => {
                              const n = new Set(cur);
                              shownRows.forEach((w) => (e.target.checked ? n.add(w.uid) : n.delete(w.uid)));
                              return n;
                            })}
                          />
                        </th>
                        <th>
                          <button type="button" onClick={toggleSortName} className="inline-flex items-center gap-1 uppercase hover:text-[var(--text-primary)]">
                            Customer
                            {sortBy === "name_asc" && <FiArrowUp size={11} />}
                            {sortBy === "name_desc" && <FiArrowDown size={11} />}
                          </button>
                        </th>
                        <th>Mobile</th>
                        <th className="text-right">
                          <button type="button" onClick={toggleSortBalance} className="ml-auto inline-flex items-center gap-1 uppercase hover:text-[var(--text-primary)]">
                            Balance
                            {sortBy === "balance_desc" && <FiArrowDown size={11} />}
                            {sortBy === "balance_asc" && <FiArrowUp size={11} />}
                          </button>
                        </th>
                        <th className="hidden md:table-cell">Updated</th>
                        <th className="text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-10 text-center text-[var(--text-muted)]">
                            {sourceFilter !== "all" && !sourcesLoaded
                              ? 'Click "Analyze Sources" above to filter by Own Money / Cashback / Schemes.'
                              : "No wallets match these filters."}
                          </td>
                        </tr>
                      )}
                      {shownRows.map((w) => {
                        const hasHeld = Number(w.held) > 0;
                        const bd = w.breakdown;
                        return (
                          <tr key={w.uid} onClick={() => setViewing(w)} className="cursor-pointer">
                            <td onClick={(e) => e.stopPropagation()}>
                              <input type="checkbox" checked={selected.has(w.uid)} onChange={() => toggle(w.uid)} aria-label={`Select ${w.name || w.uid}`} />
                            </td>
                            <td>
                              <div className="flex items-start gap-2.5">
                                <CustomerAvatar userId={w.uid || ""} phone={w.mobile || ""} name={w.name || ""} photoUrl={w.photoUrl || ""} size={30} disableLookup />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="font-semibold text-[var(--text-primary)]">
                                      {w.name || <span className="font-normal text-[var(--text-subtle)]">(no name)</span>}
                                    </span>
                                    {w.isSharedAccount && <StatusPill tone="amber" label="Shared / Rider" size="xs" />}
                                    {w.altNames?.length > 0 && (
                                      <span
                                        className="rounded-full border px-1.5 py-0.5 text-[10px] font-semibold"
                                        style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
                                        title={`Also known as: ${w.altNames.join(", ")}`}
                                      >
                                        +{w.altNames.length} name{w.altNames.length === 1 ? "" : "s"}
                                      </span>
                                    )}
                                    {w.subscriptionActive && <StatusPill tone="violet" label={w.subscriptionLabel || "Plan"} size="xs" />}
                                    {w.studentEmail && <StatusPill tone="blue" label="Student" size="xs" />}
                                  </div>
                                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] text-[var(--text-muted)]">
                                    <span>
                                      {[
                                        w.email ? (isStrictAdmin && revealedPii.has(w.uid) ? w.email : maskEmail(w.email)) : "",
                                        w.uid,
                                      ].filter(Boolean).join(" · ")}
                                    </span>
                                    {isStrictAdmin && (w.email || w.mobile) && (
                                      <button
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); toggleRevealPii(w.uid); }}
                                        aria-label={revealedPii.has(w.uid) ? "Mask contact info" : "Reveal contact info"}
                                        title={revealedPii.has(w.uid) ? "Hide contact info" : "Reveal contact info (Admin)"}
                                        className="inline-flex items-center rounded px-1 py-0.5 text-[var(--text-subtle)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
                                      >
                                        {revealedPii.has(w.uid) ? <FiEyeOff size={10} /> : <FiEye size={10} />}
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="tabular whitespace-nowrap text-[var(--text-secondary)]">
                              {w.mobile ? (isStrictAdmin && revealedPii.has(w.uid) ? w.mobile : maskPhone(w.mobile)) : "—"}
                            </td>
                            <td className="whitespace-nowrap text-right">
                              <div
                                className="tabular font-mono font-bold"
                                style={{ color: w.balance > 0 ? "var(--sem-emerald-fg)" : "var(--text-subtle)" }}
                              >
                                {inr(w.balance)}
                              </div>
                              {w.balance > 0 && (
                                <div className="ml-auto mt-1 flex h-1.5 w-24 overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                                  {bd ? (
                                    (() => {
                                      const own = Math.max(0, Number(bd.ownMoney) || 0);
                                      const promo = Math.max(0, (Number(bd.cashback) || 0) + (Number(bd.schemes) || 0) + (Number(bd.referral) || 0));
                                      const other = Math.max(0, (Number(bd.refund) || 0) + (Number(bd.adminCredit) || 0) + (Number(bd.otherCredit) || 0));
                                      const sum = own + promo + other;
                                      if (sum <= 0) {
                                        return <div style={{ width: "100%", backgroundColor: "#10b981", opacity: 0.45 }} />;
                                      }
                                      return (
                                        <>
                                          {own > 0 && <div style={{ width: `${(own / sum) * 100}%`, backgroundColor: "#10b981" }} />}
                                          {promo > 0 && <div style={{ width: `${(promo / sum) * 100}%`, backgroundColor: "#a78bfa" }} />}
                                          {other > 0 && <div style={{ width: `${(other / sum) * 100}%`, backgroundColor: "#2ea0ff" }} />}
                                        </>
                                      );
                                    })()
                                  ) : (
                                    <div
                                      style={{
                                        width: `${Math.max(4, Math.min(100, (Number(w.balance) / maxLoadedBalance) * 100))}%`,
                                        backgroundColor: "#10b981",
                                      }}
                                    />
                                  )}
                                </div>
                              )}
                              {hasHeld && (
                                <div className="tabular text-[10.5px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
                                  Held {inr(w.held)}
                                </div>
                              )}
                              {bd && (
                                <div className="mt-0.5 flex flex-wrap justify-end gap-1 text-[9.5px] font-semibold">
                                  {bd.ownMoney > 0 && (
                                    <span className="tabular rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--sem-emerald-bg)", color: "var(--sem-emerald-fg)" }}>
                                      Own {inr(bd.ownMoney)}
                                    </span>
                                  )}
                                  {bd.cashback > 0 && (
                                    <span className="tabular rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }}>
                                      CB {inr(bd.cashback)}
                                    </span>
                                  )}
                                  {(bd.schemes + bd.referral) > 0 && (
                                    <span className="tabular rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--sem-violet-bg)", color: "var(--sem-violet-fg)" }}>
                                      Offer {inr(bd.schemes + bd.referral)}
                                    </span>
                                  )}
                                  {bd.refund > 0 && (
                                    <span className="tabular rounded px-1.5 py-0.5" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}>
                                      Ref {inr(bd.refund)}
                                    </span>
                                  )}
                                  {bd.hasLedgerMismatch && (
                                    <span
                                      className="tabular rounded px-1.5 py-0.5"
                                      style={{ backgroundColor: "var(--sem-rose-bg)", color: "var(--sem-rose-fg)" }}
                                      title={`Balance (${inr(w.balance)}) differs from logged ledger net (${inr(bd.ledgerNet)}) by ${inr(bd.unloggedDelta)}`}
                                    >
                                      Mismatch {bd.unloggedDelta > 0 ? `+${inr(bd.unloggedDelta)}` : inr(bd.unloggedDelta)}
                                    </span>
                                  )}
                                  {bd.hasNegativeAmountBug && (
                                    <span
                                      className="rounded px-1.5 py-0.5"
                                      style={{ backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }}
                                      title="Contains normalized legacy debit entry"
                                    >
                                      Legacy −ve bug
                                    </span>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="tabular hidden whitespace-nowrap text-[var(--text-muted)] md:table-cell">{fmtShortDate(w.updatedAtMs)}</td>
                            <td className="whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                              <div className="inline-flex items-center gap-1">
                                <button type="button" onClick={() => setViewing(w)} className="rounded-lg px-2 py-1 text-[11.5px] font-semibold text-[var(--text-secondary)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]">
                                  Details
                                </button>
                                {canManageWallets && (
                                  <>
                                    <button type="button" onClick={() => setAdjusting({ wallet: w, mode: "credit" })} className="rounded-lg px-2 py-1 text-[11.5px] font-semibold hover:bg-[var(--sem-emerald-bg)]" style={{ color: "var(--sem-emerald-fg)" }}>
                                      Add
                                    </button>
                                    <button type="button" disabled={!(w.balance > 0)} onClick={() => setAdjusting({ wallet: w, mode: "debit" })} className="rounded-lg px-2 py-1 text-[11.5px] font-semibold hover:bg-[var(--sem-amber-bg)] disabled:opacity-30" style={{ color: "var(--sem-amber-fg)" }}>
                                      Deduct
                                    </button>
                                  </>
                                )}
                                {canDeleteWallets && (
                                  <button type="button" disabled={!(w.balance > 0)} onClick={() => setClearing({ targets: [w], label: `${w.name || "this"} wallet` })} className="rounded-lg px-2 py-1 text-[11.5px] font-semibold hover:bg-[var(--sem-rose-bg)] disabled:opacity-30" style={{ color: "var(--sem-rose-fg)" }}>
                                    Clear
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {filtered.length > shown && (
                  <div className="flex items-center justify-center gap-3 border-t border-[var(--border-hairline)] p-3">
                    <button type="button" onClick={() => setShown((n) => n + PAGE)} className="console-btn-secondary text-[12px] text-[var(--accent)]">
                      Show more ({(filtered.length - shown).toLocaleString("en-IN")} left)
                    </button>
                    {filtered.length - shown > PAGE && (
                      <button type="button" onClick={() => setShown(filtered.length)} className="console-btn-secondary text-[12px] text-[var(--text-muted)]">
                        Show all ({filtered.length.toLocaleString("en-IN")})
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Protected Danger Zone — strict Admins only */}
              {isStrictAdmin && canDeleteWallets && (
                <section
                  className="console-card p-4"
                  style={{ borderColor: "var(--sem-rose-bd)" }}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
                        <FiShield size={14} /> Protected Danger Zone (Admin Only)
                      </h3>
                      <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                        Bulk wallet clearing requires typed confirmation, a ≥15-character audit reason, and Firebase Admin password re-authentication.
                      </p>
                    </div>
                  <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={selectedWallets.filter((w) => Number(w.balance) > 0).length === 0}
                        onClick={() => {
                          setDangerError("");
                          setDangerZoneClear({
                            targets: selectedWallets.filter((w) => Number(w.balance) > 0),
                            label: "selected wallets",
                          });
                        }}
                        className="console-btn-secondary"
                        style={{ borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
                      >
                        <FiTrash2 size={13} /> Clear selected ({selectedWallets.filter((w) => Number(w.balance) > 0).length})
                      </button>
                      <button
                        type="button"
                        disabled={stats.withMoney === 0}
                        onClick={() => {
                          setDangerError("");
                          setDangerZoneClear({
                            targets: (wallets || []).filter((w) => Number(w.balance) > 0),
                            label: "ALL wallets",
                          });
                        }}
                        className="console-btn-danger"
                      >
                        <FiTrash2 size={13} /> Clear ALL ({stats.withMoney})
                      </button>
                    </div>
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </main>

      <DangerZoneModal
        open={Boolean(dangerZoneClear)}
        onClose={() => !dangerBusy && setDangerZoneClear(null)}
        title={`Bulk Clear ${dangerZoneClear?.targets?.length || 0} Wallets`}
        warning={`You are about to permanently zero out ${dangerZoneClear?.targets?.length || 0} customer wallet${(dangerZoneClear?.targets?.length || 0) === 1 ? "" : "s"} (${dangerZoneClear?.label || ""}). This action is logged to Deletion Reports and Activity Log.`}
        confirmPhrase={`CLEAR ${dangerZoneClear?.targets?.length || 0} WALLETS`}
        requireReason
        minReasonLength={15}
        requirePassword
        confirmLabel={`Clear ${dangerZoneClear?.targets?.length || 0} Wallets`}
        busy={dangerBusy}
        error={dangerError}
        onConfirm={executeProtectedBulkClear}
      />

      {viewing && (
        <HistoryModal
          wallet={viewing}
          toast={showToast}
          canManageWallets={canManageWallets}
          canExportData={canExportWallets}
          canDelete={canDeleteWallets}
          onClose={() => setViewing(null)}
          onAdjust={(w, mode) => setAdjusting({ wallet: w, mode })}
          onClear={(targets, label) => setClearing({ targets, label })}
        />
      )}
      {adjusting && (
        <AdjustModal
          wallet={adjusting.wallet}
          mode={adjusting.mode}
          onClose={() => setAdjusting(null)}
          onDone={(message, uid, balance, savedReport) => {
            onAdjusted(message, uid, balance, savedReport);
            setViewing((v) => (v && v.uid === uid ? { ...v, balance, spendable: Math.max(0, balance - (Number(v.held) || 0)), updatedAtMs: Date.now() } : v));
          }}
        />
      )}
      {clearing && (
        <ClearModal
          targets={clearing.targets}
          label={clearing.label}
          onClose={() => setClearing(null)}
          onDone={(out, savedReport) => {
            onCleared(out, savedReport);
            setViewing((v) => (v && out.cleared.some((c) => c.uid === v.uid) ? { ...v, balance: 0, spendable: 0, updatedAtMs: Date.now() } : v));
          }}
        />
      )}
      {deletionReport && (
        <DeletionReportModal
          report={deletionReport}
          onClose={() => setDeletionReport(null)}
          onOpenAllReports={() => navigate("/admin/deletion-reports")}
        />
      )}
      {exportOpen && wallets && (
        <ExportModal
          allWallets={wallets}
          filteredWallets={filtered}
          selectedWallets={selectedWallets}
          currentSort={sortBy}
          hasSourceData={sourcesLoaded}
          analyzingSources={analyzingSources}
          onAnalyzeSources={analyzeMoneySources}
          onClose={() => setExportOpen(false)}
          toast={showToast}
        />
      )}
    </div>
  );
}
