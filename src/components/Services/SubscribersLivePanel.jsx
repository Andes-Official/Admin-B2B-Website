import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { FiCalendar, FiClock, FiDownload, FiRefreshCw, FiSearch, FiUsers, FiX } from "react-icons/fi";
import { db, functions } from "../../firebase";
import { useSearchHistory } from "../../hooks/useSearchHistory";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useUrlState } from "../../hooks/useUrlState";
import { downloadCsvFile, downloadExcelFile } from "../../utils/walletExport";
import { RollingNumber, StatusPill } from "../ui";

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
  if (gen === "employee") return { label: "Employee", tone: "slate" };
  if (gen === "dec2026") return { label: "Dec 2026", tone: "blue" };
  if (gen === "legacy_pass") return { label: "Previous Pass", tone: "violet" };
  return { label: "Previous Plan", tone: "amber" };
}

function daysLeftOf(expiryMs) {
  if (!expiryMs) return null;
  return Math.ceil((expiryMs - Date.now()) / 86400000);
}

function countdownLabel(s) {
  if (generationOf(s) === "employee" && s.active) {
    return { text: "Ongoing", color: "var(--accent-ink)" };
  }
  const dLeft = daysLeftOf(s.expiryMs);
  if (dLeft === null) return { text: s.active ? "No expiry set" : "Ended", color: "var(--text-subtle)" };
  if (dLeft > 0) {
    return {
      text: `${dLeft}d left`,
      color: dLeft <= 5 ? "var(--sem-amber-fg)" : "var(--sem-emerald-fg)",
    };
  }
  if (dLeft === 0) return { text: "Ends today", color: "var(--sem-amber-fg)" };
  return { text: `Ended ${Math.abs(dLeft)}d ago`, color: "var(--text-muted)" };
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
      {/* Hairline KPI Strip */}
      <div className="console-card grid grid-cols-2 divide-y divide-[var(--border-hairline)] overflow-hidden lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <div className="p-4">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Active Subscribers
          </div>
          <div className="mt-1 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--sem-emerald-fg)" }}>
            <RollingNumber value={stats.active} formatINR />
          </div>
          <div className="tabular text-[11.5px] text-[var(--text-subtle)]">
            {stats.total} total ({stats.expired} expired)
          </div>
        </div>
        <div className="p-4">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--sem-amber-fg)" }}>
            Active Previous Plans
          </div>
          <div className="mt-1 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--sem-amber-fg)" }}>
            <RollingNumber value={stats.activeLegacyCount} formatINR />
          </div>
          <div className="tabular text-[11.5px] text-[var(--text-muted)]">
            {stats.latestLegacyExpiryMs ? `Last ends ${fmtDate(stats.latestLegacyExpiryMs)}` : "None active"}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--accent-ink)" }}>
            Dec 2026 Plans
          </div>
          <div className="mt-1 font-display text-[24px] font-semibold tracking-tight" style={{ color: "var(--accent-ink)" }}>
            <RollingNumber value={stats.activeNewCount} formatINR />
          </div>
          <div className="tabular text-[11.5px] text-[var(--text-muted)]">
            {stats.dec2026Count} total on ₹499/₹999
          </div>
        </div>
        <div className="p-4">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            Plan Revenue
          </div>
          <div className="mt-1 font-display text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">
            <RollingNumber value={Math.round(stats.revenue)} prefix="₹" formatINR />
          </div>
          <div className="tabular text-[11.5px] text-[var(--text-subtle)]">
            {cachedAt ? `Updated ${fmtDate(cachedAt)}` : "Live data"}
          </div>
        </div>
      </div>

      {/* Grandfathered Migration Summary Strip */}
      {stats.activeLegacyCount > 0 && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-[12px]"
          style={{
            backgroundColor: "var(--sem-amber-bg)",
            borderColor: "var(--sem-amber-bd)",
            color: "var(--sem-amber-fg)",
          }}
        >
          <div className="flex items-start gap-2.5">
            <FiCalendar size={15} className="mt-0.5 shrink-0" />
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
            className="console-btn-secondary shrink-0 px-3 py-1.5 text-[11.5px]"
          >
            Sort: Expiring soonest
          </button>
        </div>
      )}

      {/* Customer Scope Toggle */}
      <div className="console-card flex flex-wrap items-center justify-between gap-2 p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            ["customers", `Real Customers Only (${stats.total})`],
            ["internal", `Staff / Dev / Test (${stats.internalTotal} · ${stats.internalActive} active)`],
            ["all", `All (${stats.allTotal})`],
          ].map(([k, lbl]) => {
            const active = scopeFilter === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setScopeFilter(k);
                  setPlanFilter("all");
                  if (k === "customers" && genFilter === "employee") setGenFilter("all");
                }}
                className={`rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"
                    : "border-transparent bg-[var(--bg-surface-2)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {lbl}
              </button>
            );
          })}
        </div>
        {scopeFilter === "customers" && stats.internalTotal > 0 && (
          <span className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">
            Excluded {stats.internalTotal} staff/dev/test account{stats.internalTotal === 1 ? "" : "s"} from customer totals
          </span>
        )}
      </div>

      {/* Generation Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {[
          ["all", `All (${scopedCounts.total})`],
          ["legacy", `Previous / Legacy Plans (${scopedCounts.legacy})`],
          ["dec2026", `Dec 2026 Plans (${scopedCounts.dec})`],
          ["employee", `Employee Benefit (${stats.employeeCount})`],
        ].map(([k, lbl]) => {
          const active = genFilter === k;
          return (
            <button
              key={k}
              type="button"
              onClick={() => {
                setGenFilter(k);
                if (k === "employee" && scopeFilter === "customers") setScopeFilter("all");
              }}
              className={`rounded-full border px-3 py-1 text-[12px] font-semibold transition-colors ${
                active
                  ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              }`}
            >
              {lbl}
            </button>
          );
        })}
      </div>

      {/* Plan breakdown pills */}
      {planBuckets.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setPlanFilter("all")}
            className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              planFilter === "all"
                ? "border-[var(--text-primary)] bg-[var(--text-primary)] text-[var(--bg-canvas)]"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
            }`}
          >
            All plan names
          </button>
          {planBuckets.map((b) => {
            const active = planFilter === b.label;
            return (
              <button
                key={b.label}
                type="button"
                onClick={() => setPlanFilter((cur) => (cur === b.label ? "all" : b.label))}
                className={`tabular rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]"
                }`}
              >
                {b.label}:{" "}
                <span style={{ color: active ? "#ffffff" : "var(--sem-emerald-fg)" }}>{b.active}</span>
                <span className="ml-0.5 opacity-60">/{b.total}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Search & Controls */}
      <div className="console-card flex flex-wrap items-center gap-2 p-3.5">
        <div ref={searchWrapRef} className="relative min-w-[220px] flex-1">
          <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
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
            className="console-input pl-9 pr-8 text-[12px]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch("")}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)] hover:text-[var(--text-primary)]"
            >
              <FiX size={13} />
            </button>
          )}
          {searchFocused && history.length > 0 && (
            <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                <span>Recent searches</span>
                <button type="button" onClick={clearHistory} className="hover:underline" style={{ color: "var(--sem-rose-fg)" }}>
                  Clear
                </button>
              </div>
              <div className="max-h-44 divide-y divide-[var(--border-hairline)] overflow-y-auto">
                {history
                  .filter((item) => !search.trim() || item.toLowerCase().includes(search.trim().toLowerCase()))
                  .map((item) => (
                    <div
                      key={item}
                      onClick={() => { setSearch(item); addHistory(item); setSearchFocused(false); }}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      <span className="inline-flex items-center gap-2 truncate">
                        <FiClock size={12} className="text-[var(--text-subtle)]" />
                        {item}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); removeHistory(item); }}
                        className="text-[var(--text-subtle)] hover:text-[var(--text-primary)]"
                      >
                        <FiX size={12} />
                      </button>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>

        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="console-input w-auto text-[12px]">
          <option value="all">All ({scopedCounts.total})</option>
          <option value="active">Active ({scopedCounts.active})</option>
          <option value="expired">Expired ({scopedCounts.expired})</option>
        </select>

        <select
          value={profileFilter}
          onChange={(e) => setProfileFilter(e.target.value)}
          className="console-input w-auto text-[12px]"
          style={
            profileFilter !== "all"
              ? { borderColor: "var(--sem-amber-bd)", backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }
              : undefined
          }
          aria-label="Filter by missing account details"
        >
          <option value="all">Account info: All</option>
          <option value="no_phone_no_email">No phone &amp; no email</option>
          <option value="no_name">No name</option>
          <option value="no_phone">No phone number</option>
          <option value="no_email">No email</option>
        </select>

        <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="console-input w-auto text-[12px]">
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
              className="console-btn-secondary px-3 py-2 text-[12px]"
            >
              <FiDownload size={13} /> CSV
            </button>
            <button
              type="button"
              onClick={() => downloadExcelFile(`andes_subscribers_${Date.now()}.xlsx`, [{ name: "Subscribers", rows: exportRows() }])}
              disabled={!filtered.length}
              className="console-btn-secondary px-3 py-2 text-[12px]"
            >
              <FiDownload size={13} /> Excel
            </button>
          </>
        )}
        <button type="button" onClick={load} disabled={loading} className="console-btn-primary px-3.5 py-2 text-[12px]">
          <FiRefreshCw size={13} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      {error && (
        <p
          className="rounded-xl border px-3.5 py-2.5 text-[12px] font-semibold"
          style={{
            backgroundColor: "var(--sem-rose-bg)",
            borderColor: "var(--sem-rose-bd)",
            color: "var(--sem-rose-fg)",
          }}
        >
          {error}
        </p>
      )}

      {loading && !subs ? (
        <div className="console-card p-10 text-center text-[13px] font-medium text-[var(--text-muted)]">
          Loading subscribers…
        </div>
      ) : filtered.length === 0 ? (
        <div className="console-card p-10 text-center text-[13px] text-[var(--text-muted)]">
          <FiUsers className="mx-auto mb-2 text-[var(--text-subtle)]" size={26} />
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
                <div key={s.uid} className="console-card space-y-2.5 p-4 text-[12px]">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">
                        {s.name || "(no name)"}
                      </p>
                      <p className="text-[11.5px] text-[var(--text-muted)]">
                        {s.phone || s.email || s.studentEmail || s.uid}
                      </p>
                    </div>
                    <StatusPill tone={s.active ? "emerald" : "slate"} label={s.active ? "Active" : "Expired"} size="xs" />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {isInternalRow(s) && <StatusPill tone="slate" label={internalTagOf(s)} size="xs" />}
                    <StatusPill tone={badge.tone} label={badge.label} size="xs" />
                    <span
                      className="tabular rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                      style={{
                        backgroundColor: "var(--sem-violet-bg)",
                        borderColor: "var(--sem-violet-bd)",
                        color: "var(--sem-violet-fg)",
                      }}
                    >
                      {planLabelOf(s)} · {inr(s.amount)}
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5">
                    <div>
                      <span className="block text-[9.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-subtle)]">Start</span>
                      <span className="tabular font-medium text-[var(--text-primary)]">{fmtDate(s.startMs)}</span>
                    </div>
                    <div>
                      <span className="block text-[9.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-subtle)]">End Date</span>
                      <span className="tabular font-semibold text-[var(--text-primary)]">{fmtDate(s.expiryMs)}</span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[9.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-subtle)]">Status</span>
                      <span className="tabular font-semibold" style={{ color: cd.color }}>{cd.text}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Desktop hairline table */}
          <div className="console-card hidden overflow-hidden md:block">
            <div className="console-table-wrap">
              <table className="console-table text-[12px]">
                <thead>
                  <tr>
                    <th>Subscriber</th>
                    <th>Phone</th>
                    <th>Plan &amp; Generation</th>
                    <th className="text-center">Status</th>
                    <th>Start Date</th>
                    <th>End Date</th>
                    <th className="text-right">Usage</th>
                    <th className="hidden xl:table-cell">Society / Address</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((s) => {
                    const gen = generationOf(s);
                    const badge = generationBadge(gen);
                    const cd = countdownLabel(s);
                    return (
                      <tr key={s.uid}>
                        <td>
                          <div className="font-semibold text-[var(--text-primary)]">
                            {s.name || <span className="font-normal text-[var(--text-subtle)]">(no name)</span>}
                          </div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">
                            {[s.email || s.studentEmail, s.uid].filter(Boolean).join(" · ")}
                          </div>
                        </td>
                        <td className="tabular whitespace-nowrap text-[var(--text-secondary)]">
                          {s.phone ? (
                            <a href={`tel:${s.phone}`} className="hover:text-[var(--accent)] hover:underline">
                              {s.phone}
                            </a>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isInternalRow(s) && <StatusPill tone="slate" label={internalTagOf(s)} size="xs" />}
                            <StatusPill tone={badge.tone} label={badge.label} size="xs" />
                            <span
                              className="inline-block rounded-md border px-2 py-0.5 text-[11px] font-semibold"
                              style={{
                                backgroundColor: "var(--sem-violet-bg)",
                                borderColor: "var(--sem-violet-bd)",
                                color: "var(--sem-violet-fg)",
                              }}
                            >
                              {planLabelOf(s)}
                            </span>
                          </div>
                          <div className="tabular mt-0.5 text-[11px] font-semibold text-[var(--text-secondary)]">
                            {inr(s.amount)}
                          </div>
                        </td>
                        <td className="text-center">
                          <StatusPill tone={s.active ? "emerald" : "slate"} label={s.active ? "Active" : "Expired"} size="xs" />
                        </td>
                        <td className="tabular whitespace-nowrap text-[var(--text-secondary)]">
                          {fmtDate(s.startMs)}
                        </td>
                        <td className="whitespace-nowrap">
                          <div className="tabular font-semibold text-[var(--text-primary)]">{fmtDate(s.expiryMs)}</div>
                          <div className="tabular text-[11px] font-medium" style={{ color: cd.color }}>{cd.text}</div>
                        </td>
                        <td className="tabular whitespace-nowrap text-right">
                          <div className="font-semibold text-[var(--text-primary)]">{s.ordersCount ?? 0} orders</div>
                          {Number(s.usedKg) > 0 && (
                            <div className="text-[10.5px] text-[var(--text-muted)]">{s.usedKg} kg used</div>
                          )}
                        </td>
                        <td
                          className="hidden max-w-[200px] truncate text-[var(--text-muted)] xl:table-cell"
                          title={[s.society, s.room, s.address].filter(Boolean).join(", ")}
                        >
                          {[s.society, s.room].filter(Boolean).join(" · ") || s.address || "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
