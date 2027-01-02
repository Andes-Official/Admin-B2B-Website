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
import AdminPageHeader from "../components/Layout/AdminPageHeader";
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
  validateAuditReason,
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
  const firstRec = Array.isArray(report.records) ? report.records[0] : null;
  const payload = report.restorePayload || firstRec?.restorePayload;
  if (!payload || typeof payload !== "object") return null;
  const collectionName = String(
    report.targetCollection || report.restoreCollection || report.collection || firstRec?.collection || ""
  ).trim();
  const docId = String(
    report.targetId || report.restoreDocId || report.docId || payload.id || firstRec?.id || firstRec?.uid || ""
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
      if (categoryFilter !== "all") {
        if (categoryFilter === "b2c_orders") {
          if (r.category !== "b2c_orders" && r.category !== "cartdetails") return false;
        } else if (r.category !== categoryFilter) {
          return false;
        }
      }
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
      if (!validateAuditReason(r.reason).valid) briefReasons += 1;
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
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      {toast && (
        <div
          className="fixed bottom-6 right-6 z-[60] flex items-center gap-3 rounded-xl border px-4 py-3 text-[13px] font-semibold"
          style={{
            backgroundColor: toast.type === "error" ? "var(--sem-rose-bg)" : "var(--bg-surface)",
            borderColor: toast.type === "error" ? "var(--sem-rose-bd)" : "var(--border-hairline)",
            color: toast.type === "error" ? "var(--sem-rose-fg)" : "var(--text-primary)",
            boxShadow: "var(--shadow-lg)",
          }}
        >
          <CheckCircle2
            size={16}
            style={{ color: toast.type === "error" ? "var(--sem-rose-fg)" : "var(--sem-emerald-fg)" }}
          />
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

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Deletion Reports"
          subtitle="Permanent audit trail of cleared wallets, deducted balances, and deleted records. Duplicate entries are automatically collapsed."
          hideStoreSwitcher
          onMenuClick={() => setMobileOpen(true)}
          actions={
            <div className="flex items-center gap-1.5">
              {canExport && (
                <>
                  <button
                    type="button"
                    disabled={!filtered.length || Boolean(exporting)}
                    onClick={() => handleBulkExport("csv")}
                    className="console-btn-secondary hidden h-8 px-2.5 text-[12px] sm:inline-flex"
                  >
                    <Download size={12.5} /> CSV
                  </button>
                  <button
                    type="button"
                    disabled={!filtered.length || Boolean(exporting)}
                    onClick={() => handleBulkExport("xlsx")}
                    className="console-btn-secondary hidden h-8 px-2.5 text-[12px] sm:inline-flex"
                  >
                    <Download size={12.5} /> Excel
                  </button>
                  <button
                    type="button"
                    disabled={!filtered.length || Boolean(exporting)}
                    onClick={() => handleBulkExport("pdf")}
                    className="console-btn-secondary hidden h-8 px-2.5 text-[12px] md:inline-flex"
                  >
                    <FileText size={12.5} /> PDF
                  </button>
                </>
              )}
              <button
                type="button"
                disabled={loading}
                onClick={() => load(true)}
                className="console-btn-primary h-8 whitespace-nowrap px-3 text-[12px]"
              >
                <RefreshCw className={loading ? "animate-spin" : ""} size={12.5} />
                <span className="hidden sm:inline">Refresh</span>
              </button>
            </div>
          }
        />

        {/* Hairline KPI Band */}
        <section className="console-band console-hero-aura hairline-t">
          <div className="grid grid-cols-1 divide-y divide-[var(--border-hairline)] sm:grid-cols-2 sm:divide-x lg:grid-cols-4 lg:divide-y-0">
            <div className="px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Saved Reports</p>
              <p className="mt-1.5 font-display text-[28px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={stats.count} loading={loading} skeletonWidth="3ch" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">{loading ? <span className="console-skeleton inline-block h-3 w-20 rounded" /> : `${stats.walletReports} wallet actions`}</p>
            </div>
            <div className="px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Records Deleted</p>
              <p className="mt-1.5 font-display text-[28px] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={stats.totalRecords} loading={loading} skeletonWidth="3ch" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                {loading ? <span className="console-skeleton inline-block h-3 w-24 rounded" /> : (stats.briefReasons > 0 ? `${stats.briefReasons} with invalid / junk reason` : "All reasons pass audit")}
              </p>
            </div>
            <div className="px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Total ₹ Impacted</p>
              <p
                className="mt-1.5 font-display text-[28px] font-semibold leading-none tracking-[-0.03em]"
                style={{ color: "var(--sem-rose-fg)" }}
              >
                <RollingNumber value={stats.totalAmount} prefix="₹" formatINR loading={loading} skeletonWidth="5ch" />
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Across cleared &amp; deducted records</p>
            </div>
            <div className="px-4 py-4 lg:px-6 lg:py-5">
              <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">Latest Deletion</p>
              <p className="tabular mt-2 font-display text-[15px] font-semibold leading-snug text-[var(--text-primary)]">
                {stats.latestMs ? fmtIstDateTime(stats.latestMs) : "None yet"}
              </p>
              <p className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">Synced to cloud + local browser</p>
            </div>
          </div>
        </section>

        {/* Filter Bar */}
        <section className="console-band px-4 py-3 lg:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="relative min-w-[220px] flex-1 sm:max-w-md">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={13.5} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search by customer name, phone, UID, order ID, reason, or admin…"
                  className="console-input py-1.5 pl-8 text-[12.5px]"
                />
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="console-input w-auto py-1.5 px-2.5 text-[12px]"
                aria-label="Filter by deletion category"
              >
                <option value="all">All categories</option>
                {Object.entries(DELETION_CATEGORIES)
                  .filter(([k], idx, arr) => {
                    const label = DELETION_CATEGORIES[k].label;
                    return arr.findIndex(([, v]) => v.label === label) === idx;
                  })
                  .map(([k, v]) => (
                    <option key={k} value={k}>{v.label}</option>
                  ))}
              </select>

              <select
                value={appFilter}
                onChange={(e) => setAppFilter(e.target.value)}
                className="console-input w-auto py-1.5 px-2.5 text-[12px]"
                aria-label="Filter by source app"
              >
                <option value="all">All apps</option>
                <option value="b2b_portal">Admin Portal</option>
                <option value="manager_dashboard">Manager Dashboard</option>
              </select>
            </div>

            {collapsedDupes > 0 && (
              <StatusPill tone="slate" label={`${collapsedDupes} duplicate${collapsedDupes === 1 ? "" : "s"} collapsed`} size="xs" />
            )}
          </div>
        </section>

        {/* Hairline Reports List */}
        <div className="flex-1 px-4 py-4 lg:px-6 lg:py-5">
          {loading && reports.length === 0 ? (
            <ConsoleSkeleton variant="table" rows={6} />
          ) : filtered.length === 0 ? (
            <div className="console-card border-dashed p-12 text-center">
              <Trash2 className="mx-auto text-[var(--text-subtle)]" size={28} />
              <p className="mt-3 text-[14px] font-semibold text-[var(--text-primary)]">No deletion reports found</p>
              <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                Whenever wallets are cleared/deducted or records are deleted in Admin Portal or Manager Dashboard, a complete report is saved here.
              </p>
            </div>
          ) : (
            <div className="console-card overflow-hidden">
              <div className="divide-y divide-[var(--border-hairline)]">
                {filtered.map((report) => {
                  const cat = getCategoryMeta(report.category);
                  const reasonText = String(report.reason || "").trim();
                  const reasonCheck = validateAuditReason(reasonText);
                  const isReasonValid = reasonCheck.valid;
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
                      className="cursor-pointer px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface-hover)] sm:px-5"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <StatusPill tone="rose" label={cat.label} size="xs" />
                            <StatusPill
                              tone="slate"
                              label={report.app === "manager_dashboard" ? "Manager Dashboard" : "Admin Portal"}
                              size="xs"
                            />
                            <span className="tabular inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                              <Clock size={11} /> {fmtIstDateTime(report.createdAtMs)}
                            </span>
                            <span
                              className="inline-flex items-center gap-1 text-[11px] font-semibold"
                              style={{ color: "var(--sem-emerald-fg)" }}
                            >
                              {report.synced ? <><Cloud size={11} /> Cloud</> : <><HardDrive size={11} /> Local</>}
                            </span>
                            {report.duplicateCount > 1 && (
                              <StatusPill tone="slate" label={`${report.duplicateCount - 1} dup collapsed`} size="xs" />
                            )}
                            {report.restoredAt && (
                              <StatusPill tone="emerald" label={`Restored${report.restoredBy ? ` by ${report.restoredBy}` : ""}`} size="xs" />
                            )}
                          </div>

                          <h3 className="mt-1.5 text-[14px] font-semibold text-[var(--text-primary)]">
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
                                  <span
                                    className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold"
                                    style={{ color: "var(--sem-emerald-fg)" }}
                                  >
                                    <CheckCircle2 size={11} /> Audit OK
                                  </span>
                                ) : (
                                  <span
                                    className="inline-flex items-center gap-0.5 text-[10.5px] font-semibold"
                                    style={{ color: "var(--sem-amber-fg)" }}
                                    title={reasonCheck.error || "Invalid or non-descriptive audit reason"}
                                  >
                                    <AlertTriangle size={11} /> Invalid / junk reason
                                  </span>
                                )}
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center gap-1 text-[11px] font-semibold"
                                style={{ color: "var(--sem-amber-fg)" }}
                              >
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
                              <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Records</div>
                              <div className="tabular text-[14px] font-semibold text-[var(--text-primary)]">
                                {Number(report.recordCount || 0).toLocaleString("en-IN")}
                              </div>
                            </div>
                            {report.totalAmount !== null && report.totalAmount !== undefined && (
                              <div className="border-l border-[var(--border-hairline)] pl-3">
                                <div className="text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Amount</div>
                                <div
                                  className="tabular text-[14px] font-semibold"
                                  style={{ color: "var(--sem-rose-fg)" }}
                                >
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
                                className="console-btn-primary h-7 px-2.5 text-[11px]"
                              >
                                <RotateCcw size={11} /> {restoringId === report.id ? "Restoring…" : "Restore"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); setSelectedReport(report); }}
                              className="console-btn-secondary h-7 px-2.5 text-[11px]"
                            >
                              <Eye size={12} /> Inspect
                            </button>
                            {canExport && (
                              <>
                                <button
                                  type="button"
                                  onClick={(e) => handleQuickExport(e, report, "xlsx")}
                                  className="console-btn-secondary h-7 px-2.5 text-[11px]"
                                >
                                  <Download size={11} /> Excel
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => handleQuickExport(e, report, "pdf")}
                                  className="console-btn-secondary h-7 px-2.5 text-[11px]"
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
