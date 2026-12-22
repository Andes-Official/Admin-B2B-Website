import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { collection, getDocs, query, where } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { FiClock, FiDownload, FiRefreshCw, FiSearch, FiUsers, FiX } from "react-icons/fi";
import { db, functions } from "../../firebase";
import { useSearchHistory } from "../../hooks/useSearchHistory";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useUrlState } from "../../hooks/useUrlState";
import { downloadCsvFile, downloadExcelFile } from "../../utils/walletExport";

const SUBS_CACHE_KEY = "andes_b2b_subscribers_cache_v1";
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

function writeSubsCache(subscribers) {
  try {
    window.sessionStorage.setItem(SUBS_CACHE_KEY, JSON.stringify({ subscribers, savedAt: Date.now() }));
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

function daysLeftOf(expiryMs) {
  if (!expiryMs) return null;
  return Math.ceil((expiryMs - Date.now()) / 86400000);
}

export default function SubscribersLivePanel() {
  const { permissions } = useHostelAuth();
  const canExportSubs = Boolean(permissions?.canExportData);
  const initial = useMemo(() => readSubsCache(), []);
  const [subs, setSubs] = useState(() => initial?.subscribers || null);
  const [cachedAt, setCachedAt] = useState(() => initial?.savedAt || null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search);
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef(null);
  const { history, addHistory, removeHistory, clearHistory } = useSearchHistory("andes_b2b_subs_search_history_v1", search);

  const [statusFilter, setStatusFilter] = useUrlState("subStatus", "active"); // all | active | expired
  const [planFilter, setPlanFilter] = useUrlState("subPlan", "all");
  const [profileFilter, setProfileFilter] = useUrlState("subProfile", "all"); // all | no_phone_no_email | no_name | no_phone | no_email
  const [sortBy, setSortBy] = useUrlState("subSort", "start_desc");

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
      try {
        const res = await httpsCallable(functions, "managerSubscribers", { timeout: 60000 })({ light: false });
        list = res.data?.subscribers || [];
      } catch (fnErr) {
        // Fallback: read active subscribers directly from Firestore `users` if callable is unavailable
        console.warn("managerSubscribers callable fallback:", fnErr?.message || fnErr);
        const snap = await getDocs(query(collection(db, "users"), where("subscriptionActive", "==", true)));
        list = snap.docs.map((d) => {
          const u = d.data() || {};
          const p = u.subscriptionPlan || {};
          const rawEmail = String(u.primaryEmail || u.email || "").trim();
          const email = rawEmail.toLowerCase().endsWith("@laundry.app") ? "" : rawEmail;
          const toMs = (t) => (t?.toMillis ? t.toMillis() : (typeof t === "number" ? t : null));
          const expiryMs = toMs(u.subscriptionExpiry || p.expiresAt || u.subscriptionExpiresAt);
          return {
            uid: d.id,
            name: String(u.name || u.fullName || u.userName || u.displayName || "").trim(),
            phone: String(u.mobile || u.phone || u.phoneNumber || "").trim(),
            email,
            studentEmail: String(u.studentEmail || "").trim(),
            planId: p.id || u.subscriptionPlanId || "",
            planLabel: p.label || u.subscriptionPlanLabel || "",
            planKg: Number(p.kg || u.subscriptionKg || 0),
            planPieces: Number(p.pieces || 0),
            planKind: p.kind || "kg",
            amount: Number(p.price || u.subscriptionAmount || 0),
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
      setSubs(list);
      setCachedAt(Date.now());
      writeSubsCache(list);
    } catch (e) {
      setError(e.message || "Could not load subscribers.");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    if (subs === null) load();
  }, [subs, load]);

  const planBuckets = useMemo(() => {
    const map = new Map();
    for (const s of subs || []) {
      const label = planLabelOf(s);
      const cur = map.get(label) || { label, total: 0, active: 0, revenue: 0 };
      cur.total += 1;
      if (s.active) cur.active += 1;
      cur.revenue += Number(s.amount) || 0;
      map.set(label, cur);
    }
    return [...map.values()].sort((a, b) => b.active - a.active || b.total - a.total);
  }, [subs]);

  const filtered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    const tokens = q ? q.split(/\s+/).filter(Boolean) : [];
    const list = (subs || []).filter((s) => {
      if (statusFilter === "active" && !s.active) return false;
      if (statusFilter === "expired" && s.active) return false;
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
        s.society, s.room, s.area, s.address, s.note,
      ].filter(Boolean).join("\0").toLowerCase();
      return tokens.every((t) => hay.includes(t));
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case "expiry_asc":
          return (a.expiryMs || Number.MAX_SAFE_INTEGER) - (b.expiryMs || Number.MAX_SAFE_INTEGER);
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
  }, [subs, deferredSearch, statusFilter, planFilter, profileFilter, sortBy]);

  const stats = useMemo(() => {
    const all = subs || [];
    const active = all.filter((s) => s.active).length;
    const revenue = all.reduce((sum, s) => sum + (Number(s.amount) || 0), 0);
    const orders = all.reduce((sum, s) => sum + (Number(s.ordersCount) || 0), 0);
    return { total: all.length, active, expired: all.length - active, revenue, orders };
  }, [subs]);

  const exportRows = () => {
    const head = ["Customer ID", "Name", "Phone", "Email", "Plan", "Status", "Amount (INR)", "Orders", "Used KG", "Started", "Expires", "Society / Room"];
    const body = filtered.map((s) => [
      s.uid || "",
      s.name || "",
      s.phone || "",
      s.email || s.studentEmail || "",
      planLabelOf(s),
      s.active ? "Active" : "Expired",
      Number(s.amount) || 0,
      Number(s.ordersCount) || 0,
      Number(s.usedKg) || 0,
      fmtDate(s.startMs),
      fmtDate(s.expiryMs),
      [s.society, s.room, s.address].filter(Boolean).join(", "),
    ]);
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
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Subscription Revenue</div>
          <div className="mt-1 text-2xl font-black text-slate-900">{inr(stats.revenue)}</div>
          <div className="text-[11px] text-slate-400">Plan amounts paid</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Orders on Plans</div>
          <div className="mt-1 text-2xl font-black text-indigo-700">{stats.orders.toLocaleString("en-IN")}</div>
          <div className="text-[11px] text-slate-400">Placed under subscriptions</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Distinct Plans</div>
          <div className="mt-1 text-2xl font-black text-slate-900">{planBuckets.length}</div>
          <div className="text-[11px] text-slate-400">{cachedAt ? `Updated ${fmtDate(cachedAt)}` : "Live data"}</div>
        </div>
      </div>

      {/* Plan breakdown pills */}
      {planBuckets.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPlanFilter("all")}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
              planFilter === "all" ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            }`}
          >
            All plans ({stats.total})
          </button>
          {planBuckets.map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={() => setPlanFilter((cur) => (cur === b.label ? "all" : b.label))}
              className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
                planFilter === b.label ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {b.label}: <span className={planFilter === b.label ? "text-white" : "text-emerald-700"}>{b.active} active</span>
              <span className="ml-1 opacity-70">/ {b.total}</span>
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
            placeholder="Search subscriber by name, phone, email, plan, society, or UID…"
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
                <span>Recent searches (this device)</span>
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
          <option value="all">All ({stats.total})</option>
          <option value="active">Active ({stats.active})</option>
          <option value="expired">Expired ({stats.expired})</option>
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
          <option value="start_desc">Newest started</option>
          <option value="expiry_asc">Expiring soonest</option>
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

      {/* Subscribers Table */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        {loading && !subs ? (
          <div className="p-10 text-center text-sm font-semibold text-slate-500">Loading subscribers…</div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <FiUsers className="mx-auto mb-2 text-slate-300" size={28} />
            No subscribers match these filters.
          </div>
        ) : (
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Subscriber</th>
                <th className="px-4 py-3">Phone</th>
                <th className="px-4 py-3">Plan</th>
                <th className="px-4 py-3 text-center">Status</th>
                <th className="px-4 py-3 text-right">Usage</th>
                <th className="px-4 py-3">Validity</th>
                <th className="hidden px-4 py-3 xl:table-cell">Society / Address</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((s) => {
                const dLeft = daysLeftOf(s.expiryMs);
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
                      <span className="inline-block rounded-lg bg-indigo-50 px-2 py-0.5 font-bold text-indigo-700">{planLabelOf(s)}</span>
                      <div className="mt-0.5 text-[11px] font-bold text-slate-700">{inr(s.amount)}</div>
                      {s.note && (
                        <div className="mt-0.5 max-w-[200px] truncate text-[10px] text-slate-400" title={s.note}>
                          {s.note}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className={`inline-block rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase ${
                        s.active ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"
                      }`}>
                        {s.active ? "Active" : "Expired"}
                      </span>
                      {s.active && dLeft !== null && dLeft <= 5 && dLeft >= 0 && (
                        <div className="mt-0.5 text-[10px] font-bold text-amber-700">{dLeft}d left</div>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-right">
                      <div className="font-bold text-slate-800">{s.ordersCount ?? 0} orders</div>
                      {Number(s.usedKg) > 0 && <div className="text-[10px] text-slate-500">{s.usedKg} kg used</div>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                      <div>Start: <b>{fmtDate(s.startMs)}</b></div>
                      <div className="text-[11px] text-slate-500">End: {fmtDate(s.expiryMs)}</div>
                    </td>
                    <td className="hidden max-w-[220px] truncate px-4 py-3 text-slate-500 xl:table-cell" title={[s.society, s.room, s.address].filter(Boolean).join(", ")}>
                      {[s.society, s.room].filter(Boolean).join(" · ") || s.address || "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
