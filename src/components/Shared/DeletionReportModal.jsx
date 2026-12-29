import { useEffect, useMemo, useState } from "react";
import {
  FiCheckCircle,
  FiCloud,
  FiDownload,
  FiFileText,
  FiHardDrive,
  FiSearch,
  FiShield,
  FiX,
} from "react-icons/fi";
import {
  buildReportTable,
  exportSingleDeletionReport,
  fmtInr,
  fmtIstDateTime,
  getCategoryMeta,
} from "../../utils/deletionReports";

const btn =
  "inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40";

export default function DeletionReportModal({ report, onClose, onOpenAllReports, titleOverride }) {
  const [search, setSearch] = useState("");
  const [exporting, setExporting] = useState("");
  const [notice, setNotice] = useState("");

  const { headers, rows } = useMemo(() => buildReportTable(report), [report]);
  const catMeta = getCategoryMeta(report?.category);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => row.some((cell) => String(cell ?? "").toLowerCase().includes(q)));
  }, [rows, search]);

  useEffect(() => {
    if (!report) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [report, onClose]);

  if (!report) return null;

  const handleExport = async (format) => {
    setExporting(format);
    setNotice("");
    try {
      const res = await exportSingleDeletionReport(report, format);
      if (format === "pdf" && res?.parts > 1) {
        setNotice(`Downloaded ${res.parts} PDF parts${res.zipped ? " (zipped)" : ""}.`);
      } else {
        setNotice(`Downloaded ${format.toUpperCase()} deletion report.`);
      }
    } catch (err) {
      setNotice(err?.message || "Export failed.");
    }
    setExporting("");
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 backdrop-blur-sm"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={titleOverride || report.actionLabel || "Deletion Audit Report"}
        className="console-font flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
        style={{ boxShadow: "var(--shadow-lg)" }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-6 py-4 text-[var(--text-primary)]">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-ink)]">
                <FiShield size={11} /> Deletion Audit Report
              </span>
              <span className="rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                {catMeta.label}
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--sem-emerald-bd)] bg-[var(--sem-emerald-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--sem-emerald-fg)]">
                {report.synced ? <><FiCloud size={11} /> Saved to Cloud + Local</> : <><FiHardDrive size={11} /> Saved Locally</>}
              </span>
            </div>
            <h2 className="mt-1.5 text-lg font-extrabold tracking-tight text-[var(--text-primary)]">
              {titleOverride || report.actionLabel}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {fmtIstDateTime(report.createdAtMs)} · By {report.deletedBy?.email || report.deletedBy?.name || "Admin"} · ID:{" "}
              <span className="font-mono">{report.id}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1.5 text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            aria-label="Close deletion report"
          >
            <FiX size={20} />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 gap-3 border-b border-slate-100 bg-slate-50/80 px-6 py-3.5 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Records Deleted</div>
            <div className="mt-0.5 text-lg font-black text-slate-900">
              {Number(report.recordCount ?? rows.length).toLocaleString("en-IN")}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Total Amount</div>
            <div className="mt-0.5 text-lg font-black text-red-600">
              {report.totalAmount !== null && report.totalAmount !== undefined ? fmtInr(report.totalAmount) : "—"}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Skipped / Failed</div>
            <div className="mt-0.5 text-lg font-black text-slate-800">
              {Number(report.skippedCount || 0)} <span className="text-xs font-semibold text-slate-400">/</span>{" "}
              <span className={report.failedCount ? "text-red-600" : "text-slate-800"}>{Number(report.failedCount || 0)}</span>
            </div>
          </div>
          <div className="rounded-xl border border-slate-200/80 bg-white px-3.5 py-2.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Reason / Note</div>
            <div className="mt-0.5 truncate text-xs font-semibold text-slate-700" title={report.reason || "—"}>
              {report.reason || "No reason noted"}
            </div>
          </div>
        </div>

        {/* Toolbar: Search + Export buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-100 px-6 py-3">
          <div className="relative min-w-[200px] flex-1 max-w-sm">
            <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search deleted records…"
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs font-medium text-slate-800 outline-none focus:border-emerald-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={Boolean(exporting)}
              onClick={() => handleExport("csv")}
              className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50`}
            >
              <FiDownload size={13} /> {exporting === "csv" ? "Exporting…" : "CSV"}
            </button>
            <button
              type="button"
              disabled={Boolean(exporting)}
              onClick={() => handleExport("xlsx")}
              className={`${btn} border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100`}
            >
              <FiDownload size={13} /> {exporting === "xlsx" ? "Exporting…" : "Excel (.xlsx)"}
            </button>
            <button
              type="button"
              disabled={Boolean(exporting)}
              onClick={() => handleExport("pdf")}
              className={`${btn} bg-slate-900 text-white hover:bg-slate-800`}
            >
              <FiFileText size={13} /> {exporting === "pdf" ? "Generating…" : "PDF Report"}
            </button>
          </div>
        </div>

        {notice && (
          <div className="flex items-center gap-2 border-b border-emerald-100 bg-emerald-50 px-6 py-2 text-xs font-semibold text-emerald-800">
            <FiCheckCircle size={14} /> {notice}
          </div>
        )}

        {/* Table of Deleted Records */}
        <div className="flex-1 overflow-auto px-6 py-4">
          {filteredRows.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
              {rows.length === 0 ? "No individual record rows attached to this report." : "No deleted records match your search."}
            </div>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200/80">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">#</th>
                    {headers.map((h) => (
                      <th key={h} className="whitespace-nowrap px-3 py-2.5">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.slice(0, 300).map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/70">
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-400">{idx + 1}</td>
                      {row.map((cell, ci) => {
                        const header = headers[ci] || "";
                        const isStatus = header.toLowerCase() === "status";
                        const isMoney = header.includes("₹");
                        const str = cell === null || cell === undefined || cell === "" ? "—" : String(cell);
                        return (
                          <td key={ci} className={`max-w-[240px] truncate px-3 py-2 ${isMoney ? "font-bold tabular-nums text-slate-900" : "text-slate-700"}`} title={str}>
                            {isStatus ? (
                              <span
                                className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                  str.toLowerCase() === "failed"
                                    ? "bg-red-100 text-red-700"
                                    : str.toLowerCase() === "skipped"
                                      ? "bg-slate-100 text-slate-600"
                                      : "bg-emerald-50 text-emerald-700"
                                }`}
                              >
                                {str}
                              </span>
                            ) : isMoney && typeof cell === "number" ? (
                              fmtInr(cell)
                            ) : (
                              str
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {filteredRows.length > 300 && (
                <div className="border-t border-slate-100 bg-slate-50 px-4 py-2 text-center text-[11px] text-slate-500">
                  Showing first 300 of {filteredRows.length.toLocaleString("en-IN")} deleted records. Download CSV, Excel, or PDF for the complete list.
                </div>
              )}
            </div>
          )}
          {report.truncatedRecordsCount > 0 && (
            <p className="mt-2 text-[11px] text-amber-700">
              Note: Cloud history stores up to 500 detailed rows per report ({report.truncatedRecordsCount} extra rows were trimmed in cloud storage). Export right away for full large batches.
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-6 py-3">
          <span className="text-[11px] text-slate-500">
            Stored in <b>Deletion Reports</b> so you can revisit and export anytime.
          </span>
          <div className="flex items-center gap-2">
            {onOpenAllReports && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenAllReports();
                }}
                className={`${btn} border border-slate-200 bg-white text-slate-700 hover:bg-slate-100`}
              >
                View All Deletion Reports
              </button>
            )}
            <button type="button" onClick={onClose} className={`${btn} bg-emerald-700 text-white hover:bg-emerald-800`}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
