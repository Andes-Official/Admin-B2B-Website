import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  Download,
  Eye,
  FileText,
  HardDrive,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminTopBar from "../components/Layout/AdminTopBar";
import DeletionReportModal from "../components/Shared/DeletionReportModal";
import { ConsoleSkeleton, RollingNumber, StatusPill } from "../components/ui";
import { isStrictAdminUser } from "../config/adminTabs";
import { useHostelAuth } from "../context/HostelAuthContext";
import { db } from "../firebase";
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
import { logStaffActivity } from "../utils/staffActivityLog";

function dedupeReports(list = []) {
  const seenIds = new Set();
  const seenFingerprints = new Map();
  const out = [];
  const sorted = [...list].sort((a, b) => (Number(b.createdAtMs) || 0) - (Number(a.createdAtMs) || 0));

  for (const r of sorted) {
    if (!r) continue;
    if (r.id && seenIds.has(r.id)) continue;
    if (r.id) seenIds.add(r.id);

    const targetId = r.targetId || r.docId || r.records?.[0]?.id || r.records?.[0]?.uid || "";
    const minBucket = Math.floor((Number(r.createdAtMs) || 0) / 60000);
    const fingerprint = targetId
      ? `${r.category || ""}|${r.actionLabel || ""}|${targetId}|${minBucket}`
      : r.id;

    if (seenFingerprints.has(fingerprint)) {
      const keeper = seenFingerprints.get(fingerprint);
      keeper.duplicateCount = (keeper.duplicateCount || 1) + 1;
      continue;
    }
    const entry = { ...r, duplicateCount: 1 };
    seenFingerprints.set(fingerprint, entry);
    out.push(entry);
  }
  return out;
}

function getRestoreTarget(report) {
  if (!report || report.restoredAt) return null;
  const payload = report.restorePayload;
  if (!payload || typeof payload !== "object") return null;
  const collectionName = String(
    report.targetCollection || report.restoreCollection || report.collection || ""
  ).trim();
  const docId = String(
    report.targetId || report.restoreDocId || report.docId || payload.id || report.records?.[0]?.id || report.records?.[0]?.uid || ""
  ).trim();
  if (!collectionName || !docId) return null;
  return { collectionName, docId, payload };
}

export default function AdminDeletionReports() {
  const { client, logout, permissions, hasAdminPermissions } = useHostelAuth();
  const canExport = Boolean(permissions?.canExportData);
  const canRestore = Boolean(isStrictAdminUser(client) || hasAdminPermissions);
  const navigate = useNavigate();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useUrlState("cat", "all");
  const [appFilter, setAppFilter] = useUrlState("app", "all");
  const [selectedReport, setSelectedReport] = useState(null);
  const [exporting, setExporting] = useState("");
  const [restoringId, setRestoringId] = useState("");
  const [toast, setToast] = useState(null);

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4000);
  }, []);

  const load = useCallback(
    async (force = false) => {
      setLoading(true);
      try {
        const list = await fetchDeletionReports({ force });
        setReports(list);
      } catch (err) {
        showToast("error", err?.message || "Could not load deletion reports.");
      }
      setLoading(false);
    },
    [showToast]
  );

  useEffect(() => {
    load(false);
  }, [load]);

  const dedupedReports = useMemo(() => dedupeReports(reports), [reports]);
  const collapsedDupes = Math.max(0, reports.length - dedupedReports.length);

  const onSidebar = (key) => {
    if (key === "deletionReports") return;
    navigate("/admin", { state: { initialTab: key } });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return dedupedReports.filter((r) => {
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
        ...(r.records || [])
          .slice(0, 50)
          .map((rec) => `${rec.name || ""} ${rec.mobile || ""} ${rec.phone || ""} ${rec.uid || ""} ${rec.id || ""} ${rec.title || ""} ${rec.code || ""}`),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [dedupedReports, search, categoryFilter, appFilter]);

  const stats = useMemo(() => {
    let totalRecords = 0;
    let totalAmount = 0;
    let walletReports = 0;
    let briefReasons = 0;
    for (const r of filtered) {
      totalRecords += Number(r.recordCount || 0);
      if (r.totalAmount !== null && r.totalAmount !== undefined && Number.isFinite(Number(r.totalAmount))) {
        totalAmount += Number(r.totalAmount);
      }
      if (r.category === "wallet_clear" || r.category === "wallet_deduct") walletReports += 1;
      if (String(r.reason || "").trim().length < 15) briefReasons += 1;
    }
    return {
      count: filtered.length,
      totalRecords,
      totalAmount,
      walletReports,
      briefReasons,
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

  const handleRestore = async (e, report) => {
    e.stopPropagation();
    if (!canRestore || restoringId) return;
    const target = getRestoreTarget(report);
    if (!target) return;
    if (!window.confirm(`Restore ${target.collectionName}/${target.docId} from this deletion report?`)) return;

    setRestoringId(report.id);
    try {
      await setDoc(doc(db, target.collectionName, target.docId), target.payload, { merge: true });
      const actorEmail = client?.email || "admin";
      await setDoc(
        doc(db, "b2b_admin_edits", "__deletion_reports", "entries", report.id),
        {
          restoredAt: serverTimestamp(),
          restoredAtMs: Date.now(),
          restoredBy: actorEmail,
        },
        { merge: true }
      );
      await logStaffActivity({
        action: "deletion_report_restored",
        portal: "b2b",
        category: "cancellations_deletions",
        role: client?.role || "admin",
        details: `Restored ${target.collectionName}/${target.docId} from deletion report ${report.id}`,
        metadata: { reportId: report.id, collection: target.collectionName, docId: target.docId },
      });
      setReports((prev) =>
        prev.map((item) =>
          item.id === report.id ? { ...item, restoredAt: Date.now(), restoredBy: actorEmail } : item
        )
      );
      showToast("success", `Restored ${target.collectionName}/${target.docId}.`);
    } catch (err) {
      showToast("error", err?.message || "Could not restore snapshot.");
    } finally {
      setRestoringId("");
    }
  };

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font">
      {toast && (
        <div
          className="fixed bottom-6 right-6 z-[60] flex items-center gap-3 rounded-xl border px-4 py-3 text-[13px] font-semibold shadow-[var(--shadow-lg)]"
          style={{
            backgroundColor: toast.type === "error" ? "var(--sem-rose-bg)" : "var(--bg-surface)",
            borderColor: toast.type === "error" ? "var(--sem-rose-bd)" : "var(--border-hairline)",
            color: toast.type === "error" ? "var(--sem-rose-fg)" : "var(--text-primary)",
          }}
        >
          <CheckCircle2 size={16} className={toast.type === "error" ? "" : "text-emerald-500"} />
          <span>{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Dismiss toast">
            <X size={14} />
          </button>
        </div>
      )}

      <AdminSidebar
        activeTab="deletionReports"
        setActiveTab={onSidebar}
        issuesCount={0}
        user={client}
        onLogout={logout}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />

      <main className="ml-0 flex min-w-0 flex-1 flex-col lg:ml-[var(--admin-rail-w,212px)]">
        <AdminTopBar
          title="Deletion Reports"
          hideDateFilter
          onMenuClick={() => setMobileOpen(true)}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {canExport && (
                <>
                  <button
                    type="button"
                    disabled={!filtered.length || Boolean(exporting)}
                    onClick={() => handleBulkExport("csv")}
                    className="console-btn-secondary py-1.5 px-3 text-[12px]"
                  >
                    <Download size={13} /> CSV
                  </button>
                  <button
                    type="button"
                    disabled={!filtered.length || Boolean(exporting)}
                    onClick={() => handleBulkExport("xlsx")}
                    className="console-btn-secondary py-1.5 px-3 text-[12px]"
                  >
                    <Download size={13} /> Excel
                  </button>
                  <button
                    type="button"
                    disabled={!filtered.length || Boolean(exporting)}
                    onClick={() => handleBulkExport("pdf")}
                    className="console-btn-secondary py-1.5 px-3 text-[12px]"
                  >
                    <FileText size={13} /> PDF
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={loading}
                onClick={() => load(true)}
                className="console-btn-primary py-1.5 px-3 text-[12px]"
              >
                <RefreshCw className={loading ? "animate-spin" : ""} size={13} /> Refresh
              </button>
            </div>
          }
        />

        <div className="space-y-4 p-4 sm:p-6 lg:p-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[12.5px] font-medium text-[var(--text-muted)]">
              Permanent audit trail of cleared wallets, deducted balances, and deleted records. Duplicate entries are automatically collapsed.
            </p>
            {collapsedDupes > 0 && (
              <StatusPill tone="slate" label={`${collapsedDupes} duplicate${collapsedDupes === 1 ? "" : "s"} collapsed`} size="xs" />
            )}
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="console-card p-5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Saved Reports</div>
              <div className="mt-1.5 font-display text-[26px] font-bold leading-none text-[var(--text-primary)]">
                <RollingNumber value={stats.count} />
              </div>
              <div className="mt-1 text-[11.5px] text-[var(--text-muted)]">{stats.walletReports} wallet actions</div>
            </div>
            <div className="console-card p-5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Records Deleted</div>
              <div className="mt-1.5 font-display text-[26px] font-bold leading-none text-[var(--text-primary)]">
                <RollingNumber value={stats.totalRecords} />
              </div>
              <div className="mt-1 text-[11.5px] text-[var(--text-muted)]">
                {stats.briefReasons > 0 ? `${stats.briefReasons} with brief/legacy reason` : "All reasons ≥ 15 chars"}
              </div>
            </div>
            <div className="console-card p-5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Total ₹ Impacted</div>
              <div className="mt-1.5 font-display text-[26px] font-bold leading-none text-rose-600 dark:text-rose-400">
                <RollingNumber value={stats.totalAmount} prefix="₹" formatINR />
              </div>
              <div className="mt-1 text-[11.5px] text-[var(--text-muted)]">Across cleared &amp; deducted records</div>
            </div>
            <div className="console-card p-5">
              <div className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Latest Deletion</div>
              <div className="tabular mt-1.5 text-[14px] font-bold text-[var(--text-primary)]">
                {stats.latestMs ? fmtIstDateTime(stats.latestMs) : "None yet"}
              </div>
              <div className="mt-1 text-[11.5px] text-[var(--text-muted)]">Synced to cloud + local browser</div>
            </div>
          </div>

          {/* Filter Bar */}
          <div className="console-card flex flex-wrap items-center gap-3 p-4">
            <div className="relative min-w-[220px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={14} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by customer name, phone, UID, order ID, reason, or admin…"
                className="console-input pl-9"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="console-input w-auto py-2 px-3 text-[12px]"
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
              className="console-input w-auto py-2 px-3 text-[12px]"
              aria-label="Filter by source app"
            >
              <option value="all">All apps</option>
              <option value="b2b_portal">B2B Portal</option>
              <option value="manager_dashboard">Manager Dashboard</option>
            </select>
          </div>

          {/* Reports List */}
          {loading && reports.length === 0 ? (
            <ConsoleSkeleton variant="table" rows={6} />
          ) : filtered.length === 0 ? (
            <div className="console-card border-dashed p-12 text-center">
              <Trash2 className="mx-auto text-[var(--text-subtle)]" size={28} />
              <p className="mt-3 text-[14px] font-bold text-[var(--text-primary)]">No deletion reports found</p>
              <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                Whenever wallets are cleared/deducted or records are deleted in B2B Portal or Manager Dashboard, a complete report is saved here.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((report) => {
                const cat = getCategoryMeta(report.category);
                const reasonText = String(report.reason || "").trim();
                const isReasonValid = reasonText.length >= 15;
                const restoreTarget = getRestoreTarget(report);
                const previewNames = (report.records || [])
                  .slice(0, 4)
                  .map((r) => r.name || r.title || r.customerName || r.client || r.code || r.id)
                  .filter(Boolean);
                const extraCount = Math.max(0, Number(report.recordCount || 0) - previewNames.length);

                return (
                  <article
                    key={report.id}
                    onClick={() => setSelectedReport(report)}
                    className="console-card console-card-interactive cursor-pointer p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusPill tone="rose" label={cat.label} size="xs" />
                          <StatusPill
                            tone="slate"
                            label={report.app === "manager_dashboard" ? "Manager Dashboard" : "B2B Portal"}
                            size="xs"
                          />
                          <span className="tabular inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                            <Clock size={11} /> {fmtIstDateTime(report.createdAtMs)}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                            {report.synced ? <><Cloud size={11} /> Cloud</> : <><HardDrive size={11} /> Local</>}
                          </span>
                          {report.duplicateCount > 1 && (
                            <StatusPill tone="slate" label={`${report.duplicateCount - 1} dup collapsed`} size="xs" />
                          )}
                          {report.restoredAt && (
                            <StatusPill tone="emerald" label={`Restored${report.restoredBy ? ` by ${report.restoredBy}` : ""}`} size="xs" />
                          )}
                        </div>

                        <h3 className="mt-1.5 text-[14px] font-bold text-[var(--text-primary)]">
                          {report.actionLabel}
                        </h3>

                        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-[var(--text-secondary)]">
                          <span>
                            By <strong className="text-[var(--text-primary)]">{report.deletedBy?.email || report.deletedBy?.name || "Admin"}</strong>
                          </span>
                          {reasonText ? (
                            <span className="inline-flex flex-wrap items-center gap-1.5">
                              <span className="italic text-[var(--text-primary)]">"{reasonText}"</span>
                              {isReasonValid ? (
                                <span className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-emerald-600 dark:text-emerald-400">
                                  <CheckCircle2 size={11} /> Audit OK
                                </span>
                              ) : (
                                <span
                                  className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold text-amber-600 dark:text-amber-400"
                                  title="Legacy or brief reason (< 15 chars)"
                                >
                                  <AlertTriangle size={11} /> Vague reason (&lt;15 chars)
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                              <AlertTriangle size={11} /> Missing audit reason
                            </span>
                          )}
                        </div>

                        {previewNames.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            {previewNames.map((n, i) => (
                              <span
                                key={i}
                                className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                              >
                                {n}
                              </span>
                            ))}
                            {extraCount > 0 && (
                              <span className="tabular text-[11px] font-semibold text-[var(--text-muted)]">
                                +{extraCount} more
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-col items-end gap-2">
                        <div className="flex items-center gap-3 text-right">
                          <div>
                            <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Records</div>
                            <div className="tabular text-[14px] font-bold text-[var(--text-primary)]">
                              {Number(report.recordCount || 0).toLocaleString("en-IN")}
                            </div>
                          </div>
                          {report.totalAmount !== null && report.totalAmount !== undefined && (
                            <div className="border-l border-[var(--border-hairline)] pl-3">
                              <div className="text-[10px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Amount</div>
                              <div className="tabular text-[14px] font-bold text-rose-600 dark:text-rose-400">
                                {fmtInr(report.totalAmount)}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          {canRestore && restoreTarget && (
                            <button
                              type="button"
                              disabled={restoringId === report.id}
                              onClick={(e) => handleRestore(e, report)}
                              className="console-btn-primary py-1 px-2.5 text-[11px]"
                            >
                              <RotateCcw size={11} /> {restoringId === report.id ? "Restoring…" : "Restore"}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={(e) => { e.stopPropagation(); setSelectedReport(report); }}
                            className="console-btn-secondary py-1 px-2.5 text-[11px]"
                          >
                            <Eye size={12} /> Inspect
                          </button>
                          {canExport && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => handleQuickExport(e, report, "xlsx")}
                                className="console-btn-secondary py-1 px-2.5 text-[11px]"
                              >
                                <Download size={11} /> Excel
                              </button>
                              <button
                                type="button"
                                onClick={(e) => handleQuickExport(e, report, "pdf")}
                                className="console-btn-secondary py-1 px-2.5 text-[11px]"
                              >
                                <FileText size={11} /> PDF
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>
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
