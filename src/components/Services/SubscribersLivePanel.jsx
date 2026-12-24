import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { FiCalendar, FiClock, FiDownload, FiRefreshCw, FiSearch, FiUsers, FiX } from "react-icons/fi";
import { db, functions } from "../../firebase";
import { useSearchHistory } from "../../hooks/useSearchHistory";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useUrlState } from "../../hooks/useUrlState";
import { downloadCsvFile, downloadExcelFile } from "../../utils/walletExport";

const SUBS_CACHE_KEY = "andes_b2b_subscribers_cache_v3";
const SUBS_CACHE_TTL_MS = 5 * 60 * 1000;

const inr = (n) => `₹${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("en-IN")}`;
const fmtDate = (ms) => (ms
  ? new Date(ms).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })
  : "—");

function readSubsCache() {
  try {
    const raw = window.sessionStorage.getItem(SUBS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed?.subscribers)) return null;
    if (parsed.savedAt && Date.now() - parsed.savedAt > SUBS_CACHE_TTL_MS) {
      window.sessionStorage.removeItem(SUBS_CACHE_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeSubsCache(subscribers, serverStats = null) {
  try {
    window.sessionStorage.setItem(SUBS_CACHE_KEY, JSON.stringify({ subscribers, serverStats, savedAt: Date.now() }));
  } catch {
    // ignore quota errors
  }
}

function planLabelOf(s) {
  if (s.planLabel) return s.planLabel;
  if (s.planId) {
    const cleaned = String(s.planId)
      .replace(/^(plan_|soc_|stu_)/i, "")
      .replace(/_m[a-z0-9]{7,}$/i, "")
      .replace(/_/g, " ")
      .trim();
    if (cleaned) return cleaned.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  if (s.planKind === "piece" && s.planPieces && typeof s.planPieces === "object") {
    const total = Object.values(s.planPieces).reduce((sum, n) => sum + (Number(n) || 0), 0);
    if (total > 0) return `${total} pieces plan`;
  }
  if (s.planKind === "pieces" && s.planPieces) return `${s.planPieces} pieces plan`;
  if (s.planKg) return `${s.planKg} kg plan`;
  return "Plan";
}

function generationOf(s) {
  if (s.generation) return s.generation;
  const pid = String(s.planId || "").toLowerCase();
  if (pid === "soc_employee_benefit" || pid.startsWith("emp_")) return "employee";
  if (s.planKind === "perks") return "legacy_pass";
  if (pid === "plan_plus_sub_499" || pid === "plan_premium_sub_999") return "dec2026";
  return "legacy";
}

function isInternalRow(s) {
  if (!s) return false;
  if (typeof s.isInternal === "boolean") return s.isInternal;
  if (generationOf(s) === "employee") return true;
  if (/\[Dev Tier Test\]/i.test(String(s.note || ""))) return true;
  const email = String(s.email || "").trim().toLowerCase();
  if (email.endsWith("@andes.co.in") || email.startsWith("andesrider")) return true;
  const name = String(s.name || "").trim();
  if (/^(andes\s*test|testing|test\b|koii)$/i.test(name)) return true;
  return Number(s.amount) === 1;
}

function internalTagOf(s) {
  if (s?.internalTag) return s.internalTag;
  if (generationOf(s) === "employee") return "Employee Benefit";
  if (/\[Dev Tier Test\]/i.test(String(s?.note || ""))) return "Dev Sandbox";
  return "Internal / Test";
}

function generationBadge(gen) {
  if (gen === "employee") {
    return { label: "Employee", cls: "bg-[#0d0f13] text-[#e7d4aa] border-[#d6be8a]/50" };
  }
  if (gen === "dec2026") {
    return { label: "Dec 2026", cls: "bg-blue-50 text-blue-800 border-blue-200" };
  }
  if (gen === "legacy_pass") {
    return { label: "Previous Pass", cls: "bg-purple-50 text-purple-800 border-purple-200" };
  }
  return { label: "Previous Plan", cls: "bg-amber-50 text-amber-900 border-amber-300" };
}

function daysLeftOf(expiryMs) {
  if (!expiryMs) return null;
  return Math.ceil((expiryMs - Date.now()) / 86400000);
}

function countdownLabel(s) {
  if (generationOf(s) === "employee" && s.active) {
    return { text: "Ongoing", cls: "text-[#876b32]" };
  }
  const dLeft = daysLeftOf(s.expiryMs);
  if (dLeft === null) return { text: s.active ? "No expiry set" : "Ended", cls: "text-slate-400" };
  if (dLeft > 0) {
    return {
      text: `${dLeft}d left`,
      cls: dLeft <= 5 ? "text-amber-700 font-bold" : "text-emerald-700 font-semibold",
    };
  }
  if (dLeft === 0) return { text: "Ends today", cls: "text-amber-700 font-bold" };
  return { text: `Ended ${Math.abs(dLeft)}d ago`, cls: "text-slate-500" };
}

export default function SubscribersLivePanel() {
  const { permissions } = useHostelAuth();
  const canExportSubs = Boolean(permissions?.canExportData);
  const initial = useMemo(() => readSubsCache(), []);
  const [subs, setSubs] = useState(() => initial?.subscribers || null);
  const [serverStats, setServerStats] = useState(() => initial?.serverStats || null);
  const [cachedAt, setCachedAt] = useState(() => initial?.savedAt || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef(null);
  const { history, addHistory, removeHistory, clearHistory } = useSearchHistory("andes_b2b_subs_search_history_v1", search);

  const [scopeFilter, setScopeFilter] = useUrlState("subScope", "customers"); // customers | internal | all
  const [statusFilter, setStatusFilter] = useUrlState("subStatus", "all"); // all | active | expired
  const [genFilter, setGenFilter] = useUrlState("subGen", "all"); // all | legacy | dec2026 | employee
  const [planFilter, setPlanFilter] = useUrlState("subPlan", "all");
  const [profileFilter, setProfileFilter] = useUrlState("subProfile", "all");
  const [sortBy, setSortBy] = useUrlState("subSort", "expiry_asc");

  useEffect(() => {
    const onDown = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) setSearchFocused(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      let list = [];
      let sStats = null;
      try {
        const res = await httpsCallable(functions, "adminListLegacyAndCurrentSubscribers", { timeout: 60000 })({});
        list = res.data?.subscribers || [];
        sStats = res.data?.stats || null;
      } catch (newErr) {
        console.warn("adminListLegacyAndCurrentSubscribers fallback:", newErr?.message || newErr);
        try {
          const res = await httpsCallable(functions, "managerSubscribers", { timeout: 60000 })({ light: false });
          list = res.data?.subscribers || [];
        } catch (fnErr) {
          console.warn("managerSubscribers callable fallback:", fnErr?.message || fnErr);
          const snap = await getDocs(query(collection(db, "users"), where("subscriptionActive", "==", true)));
          list = snap.docs.map((d) => {
            const u = d.data() || {};
            const p = u.subscriptionPlan || {};
            const rawEmail = String(u.primaryEmail || u.email || "").trim();
            const email = rawEmail.toLowerCase().endsWith("@laundry.app") ? "" : rawEmail;
            const toMs = (t) => (t?.toMillis ? t.toMillis() : (typeof t === "number" ? t : null));
            const expiryMs = toMs(u.subscriptionExpiryDate || u.subscriptionExpiry || p.expiresAt || u.subscriptionExpiresAt);
            const planId = u.subscriptionPlanId || p.planId || p.id || "";
            return {
              uid: d.id,
              name: String(u.name || u.fullName || u.userName || u.displayName || "").trim(),
              phone: String(u.mobile || u.phone || u.phoneNumber || "").trim(),
              email,
              studentEmail: String(u.studentEmail || "").trim(),
              planId,
              planLabel: p.label || u.subscriptionPlanLabel || "",
              planKg: Number(p.kg || u.subscriptionPlanKg || 0),
              planPieces: p.pieces || null,
              planKind: p.kind || "kg",
              amount: Number(u.subscriptionAmount ?? p.price ?? 0),
              active: u.subscriptionActive === true && (!expiryMs || expiryMs > Date.now()),
              startMs: toMs(u.subscriptionStartDate || p.startedAt),
              expiryMs,
              ordersCount: Number(u.subscriptionOrdersCount || 0),
              usedKg: Number(u.subscriptionUsedKg || 0),
              society: u.society || "",
              room: u.room || "",
              address: u.address || "",
            };
          });
        }
      }
      setSubs(list);
      setServerStats(sStats);
      setCachedAt(Date.now());
      writeSubsCache(list, sStats);
    } catch (e) {
      setError(e.message || "Could not load subscribers.");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (subs === null) load();
  }, [subs, load]);

  const stats = useMemo(() => {
    const all = subs || [];
    const realSubs = all.filter((s) => !isInternalRow(s));
    const internalSubs = all.filter((s) => isInternalRow(s));
    const active = realSubs.filter((s) => s.active).length;
    const revenue = realSubs.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
    const orders = realSubs.reduce((sum, s) => sum + (Number(s.ordersCount) || 0), 0);
    const legacyAll = realSubs.filter((s) => {
      const g = generationOf(s);
      return g === "legacy" || g === "legacy_pass";
    });
    const activeLegacy = legacyAll.filter((s) => s.active);
    const decAll = realSubs.filter((s) => generationOf(s) === "dec2026");
    const empAll = all.filter((s) => generationOf(s) === "employee");
    const legacyExpiries = activeLegacy
      .map((s) => s.expiryMs)
      .filter((x) => typeof x === "number" && x > 0);
    const useServerStats = Boolean(serverStats && typeof serverStats.internalExcludedCount === "number");
    return {
      allTotal: all.length,
      internalTotal: useServerStats ? serverStats.internalExcludedCount : internalSubs.length,
      internalActive: useServerStats ? (serverStats.internalActiveCount ?? internalSubs.filter((s) => s.active).length) : internalSubs.filter((s) => s.active).length,
      total: realSubs.length,
      active,
      expired: realSubs.length - active,
      revenue,
      orders,
      legacyTotal: legacyAll.length,
      activeLegacyCount: useServerStats ? (serverStats.activeLegacyCount ?? activeLegacy.length) : activeLegacy.length,
      dec2026Count: decAll.length,
      activeNewCount: useServerStats ? (serverStats.activeNewCount ?? decAll.filter((s) => s.active).length) : decAll.filter((s) => s.active).length,
      employeeCount: empAll.length,
      earliestLegacyExpiryMs: useServerStats ? (serverStats.earliestLegacyExpiryMs ?? (legacyExpiries.length ? Math.min(...legacyExpiries) : null)) : (legacyExpiries.length ? Math.min(...legacyExpiries) : null),
      latestLegacyExpiryMs: useServerStats ? (serverStats.latestLegacyExpiryMs ?? (legacyExpiries.length ? Math.max(...legacyExpiries) : null)) : (legacyExpiries.length ? Math.max(...legacyExpiries) : null),
    };
  }, [subs, serverStats]);

  const scopedSubs = useMemo(() => {
    const all = subs || [];
    if (scopeFilter === "customers") return all.filter((s) => !isInternalRow(s));
    if (scopeFilter === "internal") return all.filter((s) => isInternalRow(s));
    return all;
  }, [subs, scopeFilter]);

  const scopedCounts = useMemo(() => {
    const active = scopedSubs.filter((s) => s.active).length;
    const legacy = scopedSubs.filter((s) => {
      const g = generationOf(s);
      return g === "legacy" || g === "legacy_pass";
    }).length;
    const dec = scopedSubs.filter((s) => generationOf(s) === "dec2026").length;
    return { total: scopedSubs.length, active, expired: scopedSubs.length - active, legacy, dec };
  }, [scopedSubs]);

  const planBuckets = useMemo(() => {
    const map = new Map();
    for (const s of scopedSubs) {
      const label = planLabelOf(s);
      const cur = map.get(label) || { label, total: 0, active: 0, revenue: 0 };
      cur.total += 1;
      if (s.active) cur.active += 1;
      cur.revenue += Number(s.amount) || 0;
      map.set(label, cur);
    }
    return [...map.values()].sort((a, b) => b.active - a.active || b.total - a.total);
  }, [scopedSubs]);

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const list = scopedSubs.filter((s) => {
      if (statusFilter === "active" && !s.active) return false;
      if (statusFilter === "expired" && s.active) return false;
      const g = generationOf(s);
      if (genFilter === "legacy" && g !== "legacy" && g !== "legacy_pass") return false;
      if (genFilter === "dec2026" && g !== "dec2026") return false;
      if (genFilter === "employee" && g !== "employee") return false;
      if (planFilter !== "all" && planLabelOf(s) !== planFilter) return false;
      if (profileFilter !== "all") {
        const gotPhone = String(s.phone || "").replace(/\D/g, "").length >= 7;
        const em = String(s.email || "").trim().toLowerCase();
        const gotEmail = Boolean(em && em.includes("@") && !em.endsWith("@laundry.app"));
        const nm = String(s.name || "").trim().toLowerCase();
        const gotName = Boolean(nm && nm !== "unnamed" && nm !== "unknown" && nm !== "andes customer" && nm !== "—");
        if (profileFilter === "no_phone_no_email" && (gotPhone || gotEmail)) return false;
        if (profileFilter === "no_name" && gotName) return false;
        if (profileFilter === "no_phone" && gotPhone) return false;
        if (profileFilter === "no_email" && gotEmail) return false;
      }
      if (!tokens.length) return true;
      const hay = [
        s.name, s.phone, String(s.phone || "").replace(/\D/g, ""),
        s.email, s.studentEmail, s.uid, planLabelOf(s), s.planId,
        s.society, s.room, s.area, s.address, s.note, s.internalTag,
      ].filter(Boolean).join("\0").toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case "expiry_asc":
          if (a.active !== b.active) return a.active ? -1 : 1;
          return (a.expiryMs || Number.MAX_SAFE_INTEGER) - (b.expiryMs || Number.MAX_SAFE_INTEGER);
        case "expiry_desc":
          return (b.expiryMs || 0) - (a.expiryMs || 0);
        case "orders_desc":
          return (Number(b.ordersCount) || 0) - (Number(a.ordersCount) || 0);
        case "amount_desc":
          return (Number(b.amount) || 0) - (Number(a.amount) || 0);
        case "name_asc":
          return String(a.name || "~").localeCompare(String(b.name || "~"));
        case "start_desc":
        default:
          return (b.startMs || 0) - (a.startMs || 0);
      }
    });
    return sorted;
  }, [scopedSubs, deferredSearch, statusFilter, genFilter, planFilter, profileFilter, sortBy]);

  const exportRows = () => {
    const head = [
      "Customer ID", "Account Type", "Name", "Phone", "Email", "Plan Generation", "Plan", "Status",
      "Amount (INR)", "Orders", "Used KG", "Start Date", "End Date", "Days Remaining", "Society / Room",
    ];
    const body = filtered.map((s) => {
      const gen = generationOf(s);
      const dLeft = daysLeftOf(s.expiryMs);
      return [
        s.uid || "",
        isInternalRow(s) ? internalTagOf(s) : "Customer",
        s.name || "",
        s.phone || "",
        s.email || s.studentEmail || "",
        generationBadge(gen).label,
        planLabelOf(s),
        s.active ? "Active" : "Expired",
        Number(s.amount) || 0,
        Number(s.ordersCount) || 0,
        Number(s.usedKg) || 0,
        fmtDate(s.startMs),
        fmtDate(s.expiryMs),
        dLeft === null ? "" : dLeft,
        [s.society, s.room, s.address].filter(Boolean).join(", "),
      ];
    });
    return [head, ...body];
  };

  return (
    <div className="space-y-4">
      {/* Live KPI cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Active Subscribers</div>
          <div className="mt-1 text-2xl font-black text-emerald-700">{stats.active.toLocaleString("en-IN")}</div>
          <div className="text-[11px] text-slate-400">{stats.total} total ({stats.expired} expired)</div>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800">Active Previous Plans</div>
          <div className="mt-1 text-2xl font-black text-amber-900">{stats.activeLegacyCount.toLocaleString("en-IN")}</div>
          <div className="text-[11px] text-amber-800/80">
            {stats.latestLegacyExpiryMs ? `Last ends ${fmtDate(stats.latestLegacyExpiryMs)}` : "None active"}
          </div>
        </div>
        <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-800">Dec 2026 Plans</div>
          <div className="mt-1 text-2xl font-black text-blue-900">{stats.activeNewCount.toLocaleString("en-IN")}</div>
          <div className="text-[11px] text-blue-800/80">{stats.dec2026Count} total on ₹499/₹999</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Plan Revenue</div>
          <div className="mt-1 text-2xl font-black text-slate-900">{inr(stats.revenue)}</div>
          <div className="text-[11px] text-slate-400">{cachedAt ? `Updated ${fmtDate(cachedAt)}` : "Live data"}</div>
        </div>
      </div>

      {/* Grandfathered Migration Summary Strip */}
      {stats.activeLegacyCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/80 bg-amber-50 px-4 py-3 text-xs text-amber-950">
          <div className="flex items-start gap-2.5">
            <FiCalendar size={15} className="mt-0.5 shrink-0 text-amber-700" />
            <p className="leading-relaxed">
              <b>{stats.activeLegacyCount}</b> active customer{stats.activeLegacyCount === 1 ? "" : "s"} are currently on <b>previous plans</b>.
              {stats.earliestLegacyExpiryMs && (
                <> Next ending: <b>{fmtDate(stats.earliestLegacyExpiryMs)}</b>.</>
              )}
              {stats.latestLegacyExpiryMs && (
                <> Final grandfathered plan ends: <b>{fmtDate(stats.latestLegacyExpiryMs)}</b>.</>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setScopeFilter("customers");
              setGenFilter("legacy");
              setStatusFilter("active");
              setSortBy("expiry_asc");
            }}
            className="shrink-0 rounded-xl bg-amber-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-950"
          >
            Sort: Expiring soonest
          </button>
        </div>
      )}

      {/* Customer Scope Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-sm">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            ["customers", `Real Customers Only (${stats.total})`],
            ["internal", `Staff / Dev / Test (${stats.internalTotal} · ${stats.internalActive} active)`],
            ["all", `All (${stats.allTotal})`],
          ].map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setScopeFilter(k);
                setPlanFilter("all");
                if (k === "customers" && genFilter === "employee") setGenFilter("all");
              }}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                scopeFilter === k
                  ? k === "internal"
                    ? "bg-slate-900 text-[#e7d4aa]"
                    : k === "customers"
                      ? "bg-emerald-700 text-white"
                      : "bg-slate-800 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        {scopeFilter === "customers" && stats.internalTotal > 0 && (
          <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
            Excluded {stats.internalTotal} staff/dev/test account{stats.internalTotal === 1 ? "" : "s"} from customer totals
          </span>
        )}
      </div>

      {/* Generation Filter Pills */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          ["all", `All (${scopedCounts.total})`],
          ["legacy", `Previous / Legacy Plans (${scopedCounts.legacy})`],
          ["dec2026", `Dec 2026 Plans (${scopedCounts.dec})`],
          ["employee", `Employee Benefit (${stats.employeeCount})`],
        ].map(([k, lbl]) => (
          <button
            key={k}
            type="button"
            onClick={() => {
              setGenFilter(k);
              if (k === "employee" && scopeFilter === "customers") setScopeFilter("all");
            }}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
              genFilter === k
                ? k === "legacy"
                  ? "border-amber-700 bg-amber-700 text-white"
                  : k === "employee"
                    ? "border-slate-900 bg-slate-900 text-[#e7d4aa]"
                    : "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* Plan breakdown pills */}
      {planBuckets.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPlanFilter("all")}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
              planFilter === "all" ? "border-slate-800 bg-slate-800 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            All plan names
          </button>
          {planBuckets.map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={() => setPlanFilter((cur) => (cur === b.label ? "all" : b.label))}
              className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                planFilter === b.label ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {b.label}: <span className={planFilter === b.label ? "text-white" : "text-emerald-700"}>{b.active}</span>
              <span className="ml-0.5 opacity-60">/{b.total}</span>
            </button>
          ))}
        </div>
      )}

      {/* Search & Controls */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div ref={searchWrapRef} className="relative min-w-[220px] flex-1">
          <FiSearch size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && search.trim()) { addHistory(search); setSearchFocused(false); }
              if (e.key === "Escape") setSearchFocused(false);
            }}
            placeholder="Search name, phone, email, plan, society, or UID…"
            className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-8 text-xs font-medium text-slate-800 outline-none focus:border-blue-500"
          />
          {search && (
            <button type="button" onClick={() => setSearch("")} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700">
              <FiX size={14} />
            </button>
          )}
          {searchFocused && history.length > 0 && (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              <div className="flex items-center justify-between border-b border-slate-100 px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                <span>Recent searches</span>
                <button type="button" onClick={clearHistory} className="text-red-500 hover:text-red-700">Clear</button>
              </div>
              <div className="max-h-44 overflow-y-auto divide-y divide-slate-50">
                {history
                  .filter((item) => !search.trim() || item.toLowerCase().includes(search.trim().toLowerCase()))
                  .map((item) => (
                    <div
                      key={item}
                      onClick={() => { setSearch(item); addHistory(item); setSearchFocused(false); }}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-xs text-slate-700 hover:bg-slate-50"
                    >
                      <span className="inline-flex items-center gap-2 truncate"><FiClock size={12} className="text-slate-400" />{item}</span>
                      <button type="button" onClick={(e) => { e.stopPropagation(); removeHistory(item); }} className="text-slate-400 hover:text-slate-700"><FiX size={12} /></button>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">
          <option value="all">All ({scopedCounts.total})</option>
          <option value="active">Active ({scopedCounts.active})</option>
          <option value="expired">Expired ({scopedCounts.expired})</option>
        </select>

        <select
          value={profileFilter}
          onChange={(e) => setProfileFilter(e.target.value)}
          className={`rounded-xl border px-3 py-2 text-xs font-bold ${
            profileFilter !== "all" ? "border-amber-400 bg-amber-50 text-amber-900" : "border-slate-200 bg-white text-slate-700"
          }`}
          aria-label="Filter by missing account details"
        >
          <option value="all">Account info: All</option>
          <option value="no_phone_no_email">No phone &amp; no email</option>
          <option value="no_name">No name</option>
          <option value="no_phone">No phone number</option>
          <option value="no_email">No email</option>
        </select>

        <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700">
          <option value="expiry_asc">Expiring soonest</option>
          <option value="expiry_desc">Expiring latest</option>
          <option value="start_desc">Newest started</option>
          <option value="orders_desc">Most orders</option>
          <option value="amount_desc">Plan amount: High → Low</option>
          <option value="name_asc">Name: A → Z</option>
        </select>

        {canExportSubs && (
          <>
            <button
              type="button"
              onClick={() => downloadCsvFile(`andes_subscribers_${Date.now()}.csv`, exportRows())}
              disabled={!filtered.length}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <FiDownload size={13} /> CSV
            </button>
            <button
              type="button"
              onClick={() => downloadExcelFile(`andes_subscribers_${Date.now()}.xlsx`, [{ name: "Subscribers", rows: exportRows() }])}
              disabled={!filtered.length}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              <FiDownload size={13} /> Excel
            </button>
          </>
        )}
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          <FiRefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && <p className="rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-700">{error}</p>}

      {loading && !subs ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm font-semibold text-slate-500">
          Loading subscribers…
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
          <FiUsers className="mx-auto mb-2 text-slate-300" size={28} />
          No subscribers match these filters.
        </div>
      ) : (
        <>
          {/* Mobile card list */}
          <div className="space-y-2.5 md:hidden">
            {filtered.map((s) => {
              const gen = generationOf(s);
              const badge = generationBadge(gen);
              const cd = countdownLabel(s);
              return (
                <div key={s.uid} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900">
                        {s.name || "(no name)"}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {s.phone || s.email || s.studentEmail || s.uid}
                      </p>
                    </div>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                      s.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"
                    }`}>
                      {s.active ? "Active" : "Expired"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {isInternalRow(s) && (
                      <span className="rounded-full border border-slate-800 bg-slate-900 px-2 py-0.5 text-[10px] font-bold text-[#e7d4aa]">
                        {internalTagOf(s)}
                      </span>
                    )}
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${badge.cls}`}>
                      {badge.label}
                    </span>
                    <span className="rounded-lg bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700">
                      {planLabelOf(s)} · {inr(s.amount)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5">
                    <div>
                      <span className="block text-[9.5px] font-bold uppercase text-slate-400">Start</span>
                      <span className="font-semibold text-slate-800">{fmtDate(s.startMs)}</span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] font-bold uppercase text-slate-400">End Date</span>
                      <span className="font-extrabold text-slate-900">{fmtDate(s.expiryMs)}</span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[9.5px] font-bold uppercase text-slate-400">Status</span>
                      <span className={cd.cls}>{cd.text}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop table */}
          <div className="hidden overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm md:block">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Subscriber</th>
                  <th className="px-4 py-3">Phone</th>
                  <th className="px-4 py-3">Plan &amp; Generation</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3">Start Date</th>
                  <th className="px-4 py-3">End Date</th>
                  <th className="px-4 py-3 text-right">Usage</th>
                  <th className="hidden px-4 py-3 xl:table-cell">Society / Address</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => {
                  const gen = generationOf(s);
                  const badge = generationBadge(gen);
                  const cd = countdownLabel(s);
                  return (
                    <tr key={s.uid} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{s.name || <span className="font-normal text-slate-400">(no name)</span>}</div>
                        <div className="text-[10px] text-slate-400">{[s.email || s.studentEmail, s.uid].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-700">
                        {s.phone ? <a href={`tel:${s.phone}`} className="hover:text-blue-600 hover:underline">{s.phone}</a> : "—"}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {isInternalRow(s) && (
                            <span className="inline-block rounded-full border border-slate-800 bg-slate-900 px-2 py-0.5 text-[9.5px] font-bold text-[#e7d4aa]">
                              {internalTagOf(s)}
                            </span>
                          )}
                          <span className={`inline-block rounded-full border px-2 py-0.5 text-[9.5px] font-bold ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="inline-block rounded-lg bg-indigo-50 px-2 py-0.5 font-bold text-indigo-700">
                            {planLabelOf(s)}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[11px] font-bold text-slate-700">{inr(s.amount)}</div>
                      </td>
                      <td className="px-4 py-3 text-center">
                        <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
                          s.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"
                        }`}>
                          {s.active ? "Active" : "Expired"}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                        {fmtDate(s.startMs)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="font-extrabold text-slate-900">{fmtDate(s.expiryMs)}</div>
                        <div className={`text-[10.5px] ${cd.cls}`}>{cd.text}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        <div className="font-bold text-slate-800">{s.ordersCount ?? 0} orders</div>
                        {Number(s.usedKg) > 0 && <div className="text-[10px] text-slate-500">{s.usedKg} kg used</div>}
                      </td>
                      <td className="hidden max-w-[200px] truncate px-4 py-3 text-slate-500 xl:table-cell" title={[s.society, s.room, s.address].filter(Boolean).join(", ")}>
                        {[s.society, s.room].filter(Boolean).join(" · ") || s.address || "—"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
