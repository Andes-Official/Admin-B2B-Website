import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiActivity,
  FiAlertTriangle,
  FiChevronDown,
  FiChevronUp,
  FiClock,
  FiDownload,
  FiFilter,
  FiLayers,
  FiMenu,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiUser,
  FiX,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import { fetchUnifiedActivityFeed } from "../utils/staffActivityLog";
import { downloadCsvFile, downloadExcelFile } from "../utils/walletExport";

const PORTAL_META = {
  b2b: { label: "Admin Portal", pill: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  manager: { label: "Manager Dashboard", pill: "bg-indigo-50 text-indigo-800 border-indigo-200" },
  store_app: { label: "Store App", pill: "bg-amber-50 text-amber-800 border-amber-200" },
  admin_functions: { label: "System / Functions", pill: "bg-violet-50 text-violet-800 border-violet-200" },
  floor_bags: { label: "Floor & Bags", pill: "bg-cyan-50 text-cyan-800 border-cyan-200" },
  rider_app: { label: "Rider App", pill: "bg-sky-50 text-sky-800 border-sky-200" },
};

const CATEGORY_META = {
  orders: { label: "Orders & Status", badge: "bg-blue-50 text-blue-700 border-blue-200" },
  cancellations_deletions: { label: "Cancellations & Deletions", badge: "bg-red-50 text-red-700 border-red-200" },
  riders: { label: "Riders & Dispatch", badge: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  dark_store_bags: { label: "Dark Store & Bags", badge: "bg-teal-50 text-teal-800 border-teal-200" },
  staff_auth: { label: "Staff & Auth", badge: "bg-violet-50 text-violet-700 border-violet-200" },
  money_subs: { label: "Money / Wallets / Subs", badge: "bg-amber-50 text-amber-800 border-amber-200" },
  settings: { label: "Services & Settings", badge: "bg-slate-100 text-slate-700 border-slate-200" },
  security: { label: "Security Alerts", badge: "bg-rose-100 text-rose-800 border-rose-300" },
};

function fmtActionLabel(action) {
  return String(action || "activity")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function fmtIst(ms) {
  if (!ms) return "—";
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function todayIstStartMs() {
  const nowIst = new Date(Date.now() + 5.5 * 3600_000);
  const y = nowIst.getUTCFullYear();
  const m = nowIst.getUTCMonth();
  const d = nowIst.getUTCDate();
  return Date.UTC(y, m, d) - 5.5 * 3600_000;
}

const btn =
  "inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40";

function safePrettyJson(obj) {
  try {
    return JSON.stringify(obj, null, 2);
  } catch {
    return String(obj);
  }
}

export default function AdminActivityLog() {
  const { client, logout, hasAdminPermissions, permissions } = useHostelAuth();
  const navigate = useNavigate();

  const canExport = Boolean(permissions?.canExportData || hasAdminPermissions);
  const canReadStaffAudit =
    Boolean(hasAdminPermissions) ||
    client?.role === "admin" ||
    client?.role === "developer" ||
    Boolean(permissions?.canManageStaff);

  const [mobileOpen, setMobileOpen] = useState(false);
  const [entries, setEntries] = useState([]);
  const [sources, setSources] = useState({});
  const [loading, setLoading] = useState(true);
  const [includeFloorAndBags, setIncludeFloorAndBags] = useState(false);
  const [visibleCount, setVisibleCount] = useState(100);
  const [expandedId, setExpandedId] = useState(null);

  const [search, setSearch] = useState("");
  const [portalFilter, setPortalFilter] = useUrlState("portal", "all");
  const [categoryFilter, setCategoryFilter] = useUrlState("cat", "all");
  const [roleFilter, setRoleFilter] = useUrlState("role", "all");
  const [actorFilter, setActorFilter] = useUrlState("actor", "all");
  const [datePreset, setDatePreset] = useUrlState("range", "all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const loadFeed = useCallback(
    async (force = false) => {
      setLoading(true);
      try {
        const res = await fetchUnifiedActivityFeed({
          force,
          includeFloorAndBags,
          includeStaffAdminAudit: canReadStaffAudit,
        });
        setEntries(res.entries || []);
        setSources(res.sources || {});
      } catch (err) {
        console.warn("Could not load unified activity feed:", err);
      } finally {
        setLoading(false);
      }
    },
    [includeFloorAndBags, canReadStaffAudit],
  );

  useEffect(() => {
    loadFeed(false);
  }, [loadFeed]);

  const actors = useMemo(() => {
    const map = new Map();
    for (const e of entries) {
      const key = String(e.by || "").trim();
      if (!key) continue;
      if (!map.has(key)) {
        map.set(key, { key, label: e.byName && e.byName !== key ? `${e.byName} (${key})` : key });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [entries]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const todayStart = todayIstStartMs();
    let minMs = 0;
    let maxMs = Infinity;
    if (datePreset === "today") minMs = todayStart;
    else if (datePreset === "7d") minMs = todayStart - 6 * 86400_000;
    else if (datePreset === "30d") minMs = todayStart - 29 * 86400_000;
    else if (datePreset === "custom") {
      if (dateFrom) minMs = Date.parse(`${dateFrom}T00:00:00+05:30`) || 0;
      if (dateTo) maxMs = Date.parse(`${dateTo}T23:59:59+05:30`) || Infinity;
    }

    return entries.filter((e) => {
      if (portalFilter !== "all" && e.portal !== portalFilter) return false;
      if (categoryFilter !== "all" && e.category !== categoryFilter) return false;
      if (roleFilter !== "all") {
        const er = String(e.byRole || "").toLowerCase();
        if (roleFilter === "admin" && er !== "admin") return false;
        if (roleFilter === "developer" && er !== "developer") return false;
        if (roleFilter === "manager" && !er.includes("manager")) return false;
        if (roleFilter === "ops" && er !== "ops") return false;
        if (roleFilter === "finance" && er !== "finance") return false;
        if (roleFilter === "worker" && !er.includes("worker") && e.portal !== "floor_bags") return false;
      }
      if (actorFilter !== "all" && e.by !== actorFilter) return false;
      if (e.atMs && (e.atMs < minMs || e.atMs > maxMs)) return false;
      if (!q) return true;
      const metaText = e.metadata ? safePrettyJson(e.metadata).toLowerCase() : "";
      const hay = [
        e.by,
        e.byName,
        e.byRole,
        e.action,
        fmtActionLabel(e.action),
        e.details,
        e.portal,
        e.device,
        e.sourceCollection,
        metaText,
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [entries, search, portalFilter, categoryFilter, roleFilter, actorFilter, datePreset, dateFrom, dateTo]);

  const kpis = useMemo(() => {
    const todayStart = todayIstStartMs();
    let todayCount = 0;
    let adminDevCount = 0;
    let managerStoreCount = 0;
    let alertCount = 0;
    for (const e of entries) {
      if ((e.atMs || 0) >= todayStart) todayCount += 1;
      const r = String(e.byRole || "").toLowerCase();
      if (r === "admin" || r === "developer" || e.portal === "admin_functions") adminDevCount += 1;
      if (e.portal === "manager" || e.portal === "store_app") managerStoreCount += 1;
      if (e.category === "cancellations_deletions" || e.category === "security") alertCount += 1;
    }
    return { todayCount, adminDevCount, managerStoreCount, alertCount };
  }, [entries]);

  const shown = filtered.slice(0, visibleCount);
  const failedSources = Object.entries(sources).filter(([, ok]) => ok === false).map(([k]) => k);

  const exportRows = () => {
    const headers = ["Time (IST)", "Actor", "Name", "Role", "Portal", "Category", "Action", "Details", "Source", "Device"];
    const rows = filtered.map((e) => [
      fmtIst(e.atMs),
      e.by,
      e.byName,
      e.byRole,
      PORTAL_META[e.portal]?.label || e.portal,
      CATEGORY_META[e.category]?.label || e.category,
      fmtActionLabel(e.action),
      e.details,
      e.sourceCollection,
      e.device,
    ]);
    return { headers, rows };
  };

  const handleExportCsv = () => {
    const { headers, rows } = exportRows();
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsvFile(`andes_activity_log_${stamp}.csv`, [headers, ...rows]);
  };

  const handleExportXlsx = async () => {
    const { headers, rows } = exportRows();
    const stamp = new Date().toISOString().slice(0, 10);
    await downloadExcelFile(`andes_activity_log_${stamp}.xlsx`, [{ name: "Activity Log", rows: [headers, ...rows] }]);
  };

  const clearFilters = () => {
    setSearch("");
    setPortalFilter("all");
    setCategoryFilter("all");
    setRoleFilter("all");
    setActorFilter("all");
    setDatePreset("all");
    setDateFrom("");
    setDateTo("");
  };

  return (
    <div className="min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
      <AdminSidebar
        activeTab="activityLog"
        setActiveTab={(key) => navigate("/admin", { state: { initialTab: key } })}
        user={client}
        onLogout={logout}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className="min-w-0 pb-24 lg:pb-10 lg:pl-[218px]">
        <div className="mx-auto max-w-[1440px] space-y-4 px-4 py-4 sm:px-6 sm:py-6">
          {/* Header */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="mt-0.5 grid h-9 w-9 place-items-center rounded-xl border border-slate-200 bg-white text-[#112d25] lg:hidden"
                aria-label="Open menu"
              >
                <FiMenu size={18} />
              </button>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-extrabold tracking-tight text-[#112d25] sm:text-2xl">
                    Activity &amp; Audit Log
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#112d25] px-2.5 py-0.5 text-[11px] font-bold text-[#bceb90]">
                    <FiActivity size={11} /> {filtered.length} events
                  </span>
                </div>
                <p className="mt-0.5 text-xs font-medium text-slate-500">
                  Unified trail of admin, developer, manager, Store App, cancellation, deletion, and system actions.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setIncludeFloorAndBags((v) => !v)}
                className={`${btn} border ${
                  includeFloorAndBags
                    ? "border-[#112d25] bg-[#112d25] text-[#bceb90]"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <FiLayers size={13} />
                {includeFloorAndBags ? "Floor & Bags: ON" : "Include Floor & Bags"}
              </button>
              {canExport && (
                <>
                  <button
                    type="button"
                    disabled={!filtered.length}
                    onClick={handleExportCsv}
                    className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
                  >
                    <FiDownload size={13} /> CSV
                  </button>
                  <button
                    type="button"
                    disabled={!filtered.length}
                    onClick={handleExportXlsx}
                    className={`${btn} border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
                  >
                    <FiDownload size={13} /> Excel
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={loading}
                onClick={() => loadFeed(true)}
                className={`${btn} bg-[#112d25] text-[#bceb90] hover:bg-[#1a3e34]`}
              >
                <FiRefreshCw className={loading ? "animate-spin" : ""} size={13} /> Refresh
              </button>
            </div>
          </div>

          {failedSources.length > 0 && (
            <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
              <FiAlertTriangle size={15} className="shrink-0 text-amber-600" />
              <span>Some audit streams could not be loaded: {failedSources.join(", ")}. Showing available entries.</span>
            </div>
          )}

          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-4">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">Events Today (IST)</p>
              <p className="mt-1 text-2xl font-extrabold text-[#112d25]">{kpis.todayCount}</p>
              <p className="text-[11px] font-medium text-slate-500">{entries.length} total loaded</p>
            </div>
            <div className="rounded-2xl border border-emerald-200/80 bg-white p-4">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-700">Admin &amp; Dev Actions</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-900">{kpis.adminDevCount}</p>
              <p className="text-[11px] font-medium text-slate-500">Portal + Cloud Functions</p>
            </div>
            <div className="rounded-2xl border border-indigo-200/80 bg-white p-4">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-indigo-700">Manager &amp; Store App</p>
              <p className="mt-1 text-2xl font-extrabold text-indigo-900">{kpis.managerStoreCount}</p>
              <p className="text-[11px] font-medium text-slate-500">Ops web + Android Store</p>
            </div>
            <div className="rounded-2xl border border-red-200/80 bg-white p-4">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-red-700">Cancels / Deletes / Alerts</p>
              <p className="mt-1 text-2xl font-extrabold text-red-700">{kpis.alertCount}</p>
              <p className="text-[11px] font-medium text-slate-500">High-impact actions</p>
            </div>
          </div>

          {/* Filter Card */}
          <div className="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1">
                <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setVisibleCount(100);
                  }}
                  placeholder="Search email, name, order #, bag code, reason, action, or details..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50/50 py-2 pl-9 pr-3 text-xs font-medium text-slate-800 outline-none focus:border-[#112d25] focus:bg-white"
                />
              </div>
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
              >
                <option value="all">All Categories</option>
                {Object.entries(CATEGORY_META).map(([k, v]) => (
                  <option key={k} value={k}>{v.label}</option>
                ))}
              </select>
              <select
                value={roleFilter}
                onChange={(e) => setRoleFilter(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
              >
                <option value="all">All Roles</option>
                <option value="admin">Admin</option>
                <option value="developer">Developer</option>
                <option value="manager">Manager</option>
                <option value="ops">Ops</option>
                <option value="finance">Finance</option>
                <option value="worker">Floor Worker</option>
              </select>
              <select
                value={actorFilter}
                onChange={(e) => setActorFilter(e.target.value)}
                className="max-w-[210px] rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
              >
                <option value="all">All Actors ({actors.length})</option>
                {actors.map((a) => (
                  <option key={a.key} value={a.key}>{a.label}</option>
                ))}
              </select>
              <select
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
              >
                <option value="all">All Dates</option>
                <option value="today">Today</option>
                <option value="7d">Last 7 days</option>
                <option value="30d">Last 30 days</option>
                <option value="custom">Custom range</option>
              </select>
              {(search || portalFilter !== "all" || categoryFilter !== "all" || roleFilter !== "all" || actorFilter !== "all" || datePreset !== "all") && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className={`${btn} border border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100`}
                >
                  <FiX size={12} /> Clear
                </button>
              )}
            </div>

            {datePreset === "custom" && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1.5 font-bold text-slate-600">
                  From
                  <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs" />
                </label>
                <label className="flex items-center gap-1.5 font-bold text-slate-600">
                  To
                  <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="rounded-lg border border-slate-200 px-2 py-1 text-xs" />
                </label>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                <FiFilter size={11} /> Portal
              </span>
              {[
                ["all", "All Portals"],
                ["b2b", "Admin Portal"],
                ["manager", "Manager Dashboard"],
                ["store_app", "Store App"],
                ["admin_functions", "System / Functions"],
                ...(includeFloorAndBags ? [["floor_bags", "Floor & Bags"], ["rider_app", "Rider App"]] : []),
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setPortalFilter(key)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-bold transition ${
                    portalFilter === key
                      ? "border-[#112d25] bg-[#112d25] text-[#bceb90]"
                      : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Desktop Table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200/80 bg-white lg:block">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Time (IST)</th>
                    <th className="px-4 py-3">Actor &amp; Role</th>
                    <th className="px-4 py-3">Portal</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Details</th>
                    <th className="w-10 px-3 py-3 text-right" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {loading && entries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center font-medium text-slate-500">
                        Loading unified activity log...
                      </td>
                    </tr>
                  ) : shown.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-12 text-center font-medium text-slate-500">
                        No matching activity entries found.
                      </td>
                    </tr>
                  ) : (
                    shown.map((e) => {
                      const pMeta = PORTAL_META[e.portal] || { label: e.portal, pill: "bg-slate-100 text-slate-700 border-slate-200" };
                      const cMeta = CATEGORY_META[e.category] || CATEGORY_META.settings;
                      const isOpen = expandedId === e.id;
                      const hasMeta = e.metadata && Object.keys(e.metadata).length > 0;
                      return (
                        <Fragment key={e.id}>
                          <tr
                            onClick={() => setExpandedId(isOpen ? null : e.id)}
                            className={`cursor-pointer transition hover:bg-slate-50/80 ${isOpen ? "bg-slate-50" : ""}`}
                          >
                            <td className="whitespace-nowrap px-4 py-3 text-slate-500">
                              <span className="inline-flex items-center gap-1">
                                <FiClock size={11} /> {fmtIst(e.atMs)}
                              </span>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1.5 font-bold text-slate-900">
                                <FiUser size={11} className="text-slate-400" />
                                <span>{e.byName || e.by}</span>
                              </div>
                              <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500">
                                {e.byName && e.byName !== e.by && <span>{e.by}</span>}
                                {e.byRole && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-bold uppercase text-slate-700">
                                    {e.byRole}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">
                              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${pMeta.pill}`}>
                                {pMeta.label}
                              </span>
                            </td>
                            <td className="whitespace-nowrap px-4 py-3">
                              <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${cMeta.badge}`}>
                                {fmtActionLabel(e.action)}
                              </span>
                            </td>
                            <td className="max-w-[440px] px-4 py-3 text-slate-700">
                              <p className="line-clamp-2">{e.details}</p>
                            </td>
                            <td className="px-3 py-3 text-right text-slate-400">
                              {hasMeta || e.device ? (isOpen ? <FiChevronUp size={15} /> : <FiChevronDown size={15} />) : null}
                            </td>
                          </tr>
                          {isOpen && (
                            <tr className="bg-slate-50/90">
                              <td colSpan={6} className="px-5 py-3">
                                <div className="space-y-2 rounded-xl border border-slate-200 bg-white p-3 text-[11px]">
                                  <div className="flex flex-wrap items-center gap-3 text-slate-600">
                                    <span><b>Category:</b> {cMeta.label}</span>
                                    <span><b>Source:</b> {e.sourceCollection}</span>
                                    {e.device && <span><b>Device:</b> {e.device}</span>}
                                    <span><b>Event ID:</b> {e.id}</span>
                                  </div>
                                  <div className="text-slate-800"><b>Full Details:</b> {e.details}</div>
                                  {hasMeta && (
                                    <pre className="max-h-56 overflow-auto rounded-lg bg-slate-900 p-3 text-[10.5px] leading-relaxed text-slate-100">
                                      {safePrettyJson(e.metadata)}
                                    </pre>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile Card Feed */}
          <div className="space-y-2.5 lg:hidden">
            {loading && entries.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-xs font-medium text-slate-500">
                Loading activity log...
              </div>
            ) : shown.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white px-4 py-10 text-center text-xs font-medium text-slate-500">
                No matching activity entries.
              </div>
            ) : (
              shown.map((e) => {
                const pMeta = PORTAL_META[e.portal] || { label: e.portal, pill: "bg-slate-100 text-slate-700 border-slate-200" };
                const cMeta = CATEGORY_META[e.category] || CATEGORY_META.settings;
                const isOpen = expandedId === e.id;
                return (
                  <button
                    key={e.id}
                    type="button"
                    onClick={() => setExpandedId(isOpen ? null : e.id)}
                    className="block w-full rounded-2xl border border-slate-200/90 bg-white p-3.5 text-left transition active:scale-[0.99]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${cMeta.badge}`}>
                        {fmtActionLabel(e.action)}
                      </span>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${pMeta.pill}`}>
                        {pMeta.label}
                      </span>
                    </div>
                    <p className="mt-2 text-xs font-semibold leading-snug text-slate-800">{e.details}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[10.5px] text-slate-500">
                      <span className="inline-flex items-center gap-1 font-bold text-slate-700">
                        <FiShield size={10} /> {e.byName || e.by}
                        {e.byRole ? ` · ${e.byRole.toUpperCase()}` : ""}
                      </span>
                      <span>{fmtIst(e.atMs)}</span>
                    </div>
                    {isOpen && (
                      <div className="mt-2.5 space-y-1.5 border-t border-slate-100 pt-2 text-[10.5px] text-slate-600">
                        <div><b>Email / ID:</b> {e.by}</div>
                        <div><b>Source:</b> {e.sourceCollection}{e.device ? ` · ${e.device}` : ""}</div>
                        {e.metadata && (
                          <pre className="max-h-44 overflow-auto rounded-lg bg-slate-900 p-2.5 text-[10px] text-slate-100">
                            {safePrettyJson(e.metadata)}
                          </pre>
                        )}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>

          {filtered.length > shown.length && (
            <div className="flex justify-center pt-1">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + 100)}
                className={`${btn} border border-slate-300 bg-white px-5 text-slate-800 hover:bg-slate-50`}
              >
                Show more ({filtered.length - shown.length} remaining)
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
