import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiCheckCircle,
  FiClock,
  FiCloud,
  FiDownload,
  FiEye,
  FiFileText,
  FiHardDrive,
  FiMenu,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiTrash2,
  FiX,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import DeletionReportModal from "../components/Shared/DeletionReportModal";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import {
  DELETION_CATEGORIES,
  exportAllDeletionReports,
  exportSingleDeletionReport,
  fetchDeletionReports,
  fmtInr,
  fmtIstDateTime,
  getCategoryMeta,
} from "../utils/deletionReports";

const btn =
  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40";

export default function AdminDeletionReports() {
  const { client, logout, permissions } = useHostelAuth();
  const canExport = Boolean(permissions?.canExportData);
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useUrlState("cat", "all");
  const [appFilter, setAppFilter] = useUrlState("app", "all");
  const [selectedReport, setSelectedReport] = useState(null);
  const [exporting, setExporting] = useState("");
  const [toast, setToast] = useState(null);

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const list = await fetchDeletionReports({ force });
      setReports(list);
    } catch (err) {
      showToast("error", err?.message || "Could not load deletion reports.");
    }
    setLoading(false);
  }, [showToast]);

  useEffect(() => {
    load(false);
  }, [load]);

  const onSidebar = (key) => {
    if (key === "deletionReports") return;
    navigate("/admin", { state: { initialTab: key } });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reports.filter((r) => {
      if (categoryFilter !== "all" && r.category !== categoryFilter) return false;
      if (appFilter !== "all" && (r.app || "b2b_portal") !== appFilter) return false;
      if (!q) return true;
      const hay = [
        r.id,
        r.actionLabel,
        r.reason,
        r.category,
        r.deletedBy?.email,
        r.deletedBy?.name,
        ...(r.records || []).slice(0, 50).map((rec) => `${rec.name || ""} ${rec.mobile || ""} ${rec.phone || ""} ${rec.uid || ""} ${rec.id || ""} ${rec.title || ""} ${rec.code || ""}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [reports, search, categoryFilter, appFilter]);

  const stats = useMemo(() => {
    let totalRecords = 0;
    let totalAmount = 0;
    let walletReports = 0;
    for (const r of filtered) {
      totalRecords += Number(r.recordCount || 0);
      if (r.totalAmount !== null && r.totalAmount !== undefined && Number.isFinite(Number(r.totalAmount))) {
        totalAmount += Number(r.totalAmount);
      }
      if (r.category === "wallet_clear" || r.category === "wallet_deduct") walletReports += 1;
    }
    return {
      count: filtered.length,
      totalRecords,
      totalAmount,
      walletReports,
      latestMs: filtered[0]?.createdAtMs || null,
    };
  }, [filtered]);

  const handleBulkExport = async (format) => {
    if (!filtered.length) return;
    setExporting(format);
    try {
      await exportAllDeletionReports(filtered, format);
      showToast("success", `Exported ${filtered.length} deletion reports as ${format.toUpperCase()}.`);
    } catch (err) {
      showToast("error", err?.message || "Export failed.");
    }
    setExporting("");
  };

  const handleQuickExport = async (e, report, format) => {
    e.stopPropagation();
    try {
      await exportSingleDeletionReport(report, format);
      showToast("success", `Downloaded ${format.toUpperCase()} for "${report.actionLabel}".`);
    } catch (err) {
      showToast("error", err?.message || "Export failed.");
    }
  };

  return (
    <div className="flex min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
      {toast && (
        <div
          className={`fixed bottom-6 right-6 z-[60] flex items-center gap-3 rounded-2xl px-5 py-3.5 text-sm font-semibold shadow-2xl ${
            toast.type === "error" ? "bg-red-600 text-white" : "bg-slate-900 text-white"
          }`}
        >
          <FiCheckCircle size={18} className={toast.type === "error" ? "text-white" : "text-emerald-400"} />
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} className="ml-2 text-white/70 hover:text-white">
            <FiX size={16} />
          </button>
        </div>
      )}

      <AdminSidebar
        activeTab="deletionReports"
        setActiveTab={onSidebar}
        issuesCount={0}
        user={client}
        onLogout={logout}
        isCollapsed={collapsed}
        setIsCollapsed={setCollapsed}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className={`flex min-w-0 flex-1 flex-col transition-all duration-300 ${collapsed ? "lg:ml-[80px]" : "lg:ml-[218px]"}`}>
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-6 py-4 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-xl p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation menu"
            >
              <FiMenu size={22} />
            </button>
            <span className="rounded-xl bg-red-50 p-2 text-red-600">
              <FiShield size={20} />
            </span>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Deletion Reports</h1>
              <p className="mt-0.5 text-xs text-slate-500">
                Permanent audit trail of cleared wallets, deducted balances, and deleted records across B2B Portal &amp; Manager Dashboard.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <>
                <button
                  type="button"
                  disabled={!filtered.length || Boolean(exporting)}
                  onClick={() => handleBulkExport("csv")}
                  className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
                >
                  <FiDownload size={13} /> CSV
                </button>
                <button
                  type="button"
                  disabled={!filtered.length || Boolean(exporting)}
                  onClick={() => handleBulkExport("xlsx")}
                  className={`${btn} border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
                >
                  <FiDownload size={13} /> Excel
                </button>
                <button
                  type="button"
                  disabled={!filtered.length || Boolean(exporting)}
                  onClick={() => handleBulkExport("pdf")}
                  className={`${btn} border border-slate-200 bg-slate-900 text-white hover:bg-slate-800`}
                >
                  <FiFileText size={13} /> PDF
                </button>
              </>
            )}
            <button
              type="button"
              disabled={loading}
              onClick={() => load(true)}
              className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}
            >
              <FiRefreshCw className={loading ? "animate-spin" : ""} size={13} /> Refresh
            </button>
          </div>
        </header>

        <div className="mx-auto w-full max-w-7xl space-y-5 p-6">
          {/* KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Saved Reports</div>
              <div className="mt-1 text-2xl font-black text-slate-900">{stats.count.toLocaleString("en-IN")}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">{stats.walletReports} wallet actions</div>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Records Deleted</div>
              <div className="mt-1 text-2xl font-black text-slate-900">{stats.totalRecords.toLocaleString("en-IN")}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">Total rows archived for reference</div>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Total ₹ Impacted</div>
              <div className="mt-1 text-2xl font-black text-red-600">{fmtInr(stats.totalAmount)}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">Across cleared &amp; deducted records</div>
            </div>
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Latest Deletion</div>
              <div className="mt-1 text-sm font-extrabold text-slate-900">{stats.latestMs ? fmtIstDateTime(stats.latestMs) : "None yet"}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">Synced to cloud + local browser</div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-4">
            <div className="relative min-w-[220px] flex-1">
              <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by customer name, phone, UID, order ID, reason, or admin…"
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs font-medium text-slate-800 outline-none focus:border-emerald-600"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-600"
              aria-label="Filter by deletion category"
            >
              <option value="all">All categories</option>
              {Object.entries(DELETION_CATEGORIES).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>

            <select
              value={appFilter}
              onChange={(e) => setAppFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-600"
              aria-label="Filter by source app"
            >
              <option value="all">All apps</option>
              <option value="b2b_portal">B2B Portal</option>
              <option value="manager_dashboard">Manager Dashboard</option>
            </select>
          </div>

          {/* Reports List */}
          {loading && reports.length === 0 ? (
            <div className="rounded-2xl border border-slate-200/80 bg-white p-12 text-center text-xs font-semibold text-slate-500">
              Loading deletion reports…
            </div>
          ) : filtered.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
              <FiTrash2 className="mx-auto text-slate-300" size={32} />
              <p className="mt-3 text-sm font-bold text-slate-700">No deletion reports found</p>
              <p className="mt-1 text-xs text-slate-500">
                Whenever wallets are cleared/deducted or records are deleted in B2B Portal or Manager Dashboard, a complete report is automatically saved here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((report) => {
                const cat = getCategoryMeta(report.category);
                const previewNames = (report.records || [])
                  .slice(0, 4)
                  .map((r) => r.name || r.title || r.customerName || r.client || r.code || r.id)
                  .filter(Boolean);
                const extraCount = Math.max(0, Number(report.recordCount || 0) - previewNames.length);

                return (
                  <div
                    key={report.id}
                    onClick={() => setSelectedReport(report)}
                    className="group cursor-pointer rounded-2xl border border-slate-200/80 bg-white p-4 transition hover:border-emerald-300 hover:shadow-md"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${cat.color}`}>
                            {cat.label}
                          </span>
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
                            {report.app === "manager_dashboard" ? "Manager Dashboard" : "B2B Portal"}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                            <FiClock size={11} /> {fmtIstDateTime(report.createdAtMs)}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700">
                            {report.synced ? <><FiCloud size={11} /> Cloud</> : <><FiHardDrive size={11} /> Local</>}
                          </span>
                        </div>

                        <h3 className="mt-1.5 text-sm font-extrabold text-slate-900 group-hover:text-emerald-800">
                          {report.actionLabel}
                        </h3>

                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                          <span>
                            By <b className="text-slate-800">{report.deletedBy?.email || report.deletedBy?.name || "Admin"}</b>
                          </span>
                          {report.reason && (
                            <span className="truncate max-w-md text-slate-500">
                              Reason: <span className="italic text-slate-700">"{report.reason}"</span>
                            </span>
                          )}
                        </div>

                        {previewNames.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {previewNames.map((n, i) => (
                              <span key={i} className="rounded-lg bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-700 ring-1 ring-slate-200/70">
                                {n}
                              </span>
                            ))}
                            {extraCount > 0 && (
                              <span className="text-[11px] font-bold text-slate-400">+{extraCount} more</span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-2">
                        <div className="flex items-center gap-3 text-right">
                          <div>
                            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Records</div>
                            <div className="text-sm font-black text-slate-900">{Number(report.recordCount || 0).toLocaleString("en-IN")}</div>
                          </div>
                          {report.totalAmount !== null && report.totalAmount !== undefined && (
                            <div className="border-l border-slate-200 pl-3">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Amount</div>
                              <div className="text-sm font-black text-red-600">{fmtInr(report.totalAmount)}</div>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setSelectedReport(report); }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                          >
                            <FiEye size={12} /> Inspect
                          </button>
                          {canExport && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => handleQuickExport(e, report, "xlsx")}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                              >
                                <FiDownload size={12} /> Excel
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleQuickExport(e, report, "pdf")}
                                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-slate-800"
                              >
                                <FiFileText size={12} /> PDF
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {selectedReport && (
        <DeletionReportModal
          report={selectedReport}
          onClose={() => setSelectedReport(null)}
        />
      )}
    </div>
  );
}
