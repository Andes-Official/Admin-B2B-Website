import { useMemo, useState } from "react";
import {
  FiCalendar,
  FiCheckCircle,
  FiClock,
  FiEdit2,
  FiExternalLink,
  FiImage,
  FiPlus,
  FiTrash2,
  FiUser,
  FiX,
} from "react-icons/fi";
import EmptyState from "../Shared/EmptyState";
import { SlidingTabs, StatusPill } from "../ui";
import { formatTimeSlot } from "../../utils/formatUtils";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useUrlState } from "../../hooks/useUrlState";

const formatReportedBy = (val) => {
  if (!val) return "";
  if (typeof val === "string") return val;
  if (typeof val === "object") return val.name || val.email || val.uid || "Manager";
  return String(val);
};

const ISSUE_TYPES = [
  // Manager-entered types
  "Missing Clothes", "Damaged / Torn Clothes", "Wrong Clothes Delivered",
  "Late Delivery", "Poor Washing Quality", "Stains Not Removed", "Wrong Tag / Mixed",
  "Weight Mismatch", "Incorrect Billing", "Staff Behaviour", "Delay in Processing",
  // Admin & Other types
  "Missing Items", "Damage", "Quality Issue", "Stain Issue", "Return Pending", "Weight Dispute", "Bags Pending", "Other",
];

const SEVERITY_ORDER = { critical: 0, high: 1, pending: 2 };

function SeverityDot({ severity, resolved }) {
  const color = resolved
    ? "#10b981"
    : severity === "critical"
      ? "#f43f5e"
      : severity === "high"
        ? "#f59e0b"
        : "var(--accent)";
  return (
    <span
      className="inline-block h-[7px] w-[7px] shrink-0 rounded-full"
      style={{ backgroundColor: color }}
      aria-hidden="true"
    />
  );
}

function getTypeTone(issueType = "") {
  const t = String(issueType).toLowerCase();
  if (/missing|bags pending/.test(t)) return "rose";
  if (/damag|torn|late|delay/.test(t)) return "amber";
  if (/quality|stain|wash/.test(t)) return "violet";
  if (/wrong|return/.test(t)) return "blue";
  if (/billing|weight/.test(t)) return "rose";
  return "slate";
}

export default function AdminIssuesTab({ orders, onAddIssue, onEditIssue, onDeleteIssue }) {
  const { isViewer } = useHostelAuth();
  const [activeSection, setActiveSection] = useUrlState("section", "all"); // "manager" | "customer" | "all"
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({
    id: null,
    date: "",
    issueType: "Missing Clothes",
    description: "",
    linkedHostel: "",
    assignedTo: "",
    severity: "pending",
    resolveStatus: "Unresolved",
    solution: "",
    originalService: "",
    source: "manager_issues",
    scope: "b2b",
  });
  const [statusFilter, setStatusFilter] = useUrlState("status", "All"); // All, Pending, Critical, Resolved
  const [managerScopeFilter, setManagerScopeFilter] = useState("All"); // All, b2b, b2c

  const isResolved = (i) =>
    i.resolveStatus === "Resolved" || i.status === "Resolved" || i.status === "resolved";

  const allIssues = useMemo(
    () => orders.filter((o) => o.category === "ISSUES" || o.type === "issue"),
    [orders]
  );

  const managerIssuesAll = useMemo(
    () => allIssues.filter((i) => i.source === "manager_issues"),
    [allIssues]
  );
  const customerIssuesAll = useMemo(
    () => allIssues.filter((i) => i.source !== "manager_issues"),
    [allIssues]
  );

  // Active list based on selected top section
  const sectionBaseIssues = useMemo(() => {
    if (activeSection === "manager") return managerIssuesAll;
    if (activeSection === "customer") return customerIssuesAll;
    return allIssues;
  }, [activeSection, managerIssuesAll, customerIssuesAll, allIssues]);

  // Filtered issues for display
  const issues = useMemo(() => {
    let list = sectionBaseIssues;

    if (statusFilter === "Pending") {
      list = list.filter((i) => !isResolved(i));
    } else if (statusFilter === "Critical") {
      list = list.filter(
        (i) => (i.severity === "critical" || i.severity === "high") && !isResolved(i)
      );
    } else if (statusFilter === "Resolved") {
      list = list.filter(isResolved);
    }

    if (activeSection === "manager" && managerScopeFilter !== "All") {
      list = list.filter((i) => i.scope === managerScopeFilter);
    }

    return [...list].sort((a, b) => {
      const aSev = SEVERITY_ORDER[a.severity] ?? 99;
      const bSev = SEVERITY_ORDER[b.severity] ?? 99;
      if (aSev !== bSev) return aSev - bSev;
      const dateA = new Date(a.date || a.createdAtRaw || 0);
      const dateB = new Date(b.date || b.createdAtRaw || 0);
      return dateB - dateA;
    });
  }, [sectionBaseIssues, statusFilter, managerScopeFilter, activeSection]);

  // KPI calculations
  const managerKpis = useMemo(
    () => ({
      total: managerIssuesAll.length,
      pending: managerIssuesAll.filter((i) => !isResolved(i)).length,
      critical: managerIssuesAll.filter(
        (i) => (i.severity === "critical" || i.severity === "high") && !isResolved(i)
      ).length,
      resolved: managerIssuesAll.filter(isResolved).length,
      b2b: managerIssuesAll.filter((i) => i.scope === "b2b").length,
      b2c: managerIssuesAll.filter((i) => i.scope === "b2c").length,
    }),
    [managerIssuesAll]
  );

  const customerKpis = useMemo(
    () => ({
      total: customerIssuesAll.length,
      pending: customerIssuesAll.filter((i) => !isResolved(i)).length,
      critical: customerIssuesAll.filter(
        (i) => (i.severity === "critical" || i.severity === "high") && !isResolved(i)
      ).length,
      resolved: customerIssuesAll.filter(isResolved).length,
    }),
    [customerIssuesAll]
  );

  const allKpis = useMemo(
    () => ({
      total: allIssues.length,
      pending: allIssues.filter((i) => !isResolved(i)).length,
      critical: allIssues.filter(
        (i) => (i.severity === "critical" || i.severity === "high") && !isResolved(i)
      ).length,
      resolved: allIssues.filter(isResolved).length,
    }),
    [allIssues]
  );

  const activeKpis =
    activeSection === "manager"
      ? managerKpis
      : activeSection === "customer"
        ? customerKpis
        : allKpis;

  const sectionTabs = useMemo(
    () => [
      { id: "manager", label: "Manager", count: managerIssuesAll.length },
      { id: "customer", label: "Customer", count: customerIssuesAll.length },
      { id: "all", label: "All Issues", count: allIssues.length },
    ],
    [managerIssuesAll.length, customerIssuesAll.length, allIssues.length]
  );

  const openEditModal = (issue) => {
    setForm({
      id: issue.id,
      date: issue.date || "",
      issueType: issue.issueType || "Missing Clothes",
      description: issue.service || issue.description || issue.title || "",
      linkedHostel: issue.linkedEntity || issue.linkedHostel || "",
      assignedTo:
        typeof issue.reportedBy === "string"
          ? issue.reportedBy
          : issue.reportedBy?.name || "Manager",
      severity: issue.severity || "pending",
      resolveStatus: issue.resolveStatus || "Unresolved",
      solution: issue.solution || "",
      originalService: issue.service || "",
      source: issue.source || (activeSection === "manager" ? "manager_issues" : "admin"),
      scope: issue.scope || "b2b",
    });
    setShowModal(true);
  };

  const handleQuickToggleResolve = (issue) => {
    if (!onEditIssue || isViewer) return;
    const currentlyResolved = isResolved(issue);
    const nextResolveStatus = currentlyResolved ? "Unresolved" : "Resolved";
    onEditIssue({
      ...issue,
      resolveStatus: nextResolveStatus,
      status: nextResolveStatus === "Resolved" ? "Resolved" : "Pending",
    });
  };

  const handleSubmit = () => {
    const descriptionValue = (form.description || form.originalService || "").trim();
    if (!descriptionValue && !form.id) return;
    const issueData = {
      property: form.linkedHostel || "Issues",
      category: "ISSUES",
      type: "issue",
      date:
        form.date ||
        new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().split("T")[0],
      amount: 0,
      service: descriptionValue,
      description: descriptionValue,
      title: `${form.issueType} - ${form.linkedHostel || "Issue"}`,
      issueType: form.issueType,
      severity: form.severity,
      resolveStatus: form.resolveStatus,
      status: form.resolveStatus === "Resolved" ? "Resolved" : "Pending",
      reportedBy: form.assignedTo || "Manager",
      solution: form.solution,
      linkedEntity: form.linkedHostel,
      linkedHostel: form.linkedHostel,
      scope: form.scope,
      source: form.source || (activeSection === "manager" ? "manager_issues" : "admin"),
    };

    if (form.id) {
      issueData.id = form.id;
      onEditIssue(issueData);
    } else {
      issueData.id = `issue-manager-${Date.now()}`;
      onAddIssue(issueData);
    }

    setShowModal(false);
    setForm({
      id: null,
      date: "",
      issueType: "Missing Clothes",
      description: "",
      linkedHostel: "",
      assignedTo: "",
      severity: "pending",
      resolveStatus: "Unresolved",
      solution: "",
      originalService: "",
      source: "manager_issues",
      scope: "b2b",
    });
  };

  return (
    <div className="console-font space-y-4">
      {/* ── Hairline 4-Column Summary Strip ── */}
      <section
        aria-label="Issues summary"
        className="grid grid-cols-2 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen lg:grid-cols-4"
      >
        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "Pending" ? "All" : "Pending")}
          className={`flex flex-col justify-between border-b border-r border-[var(--border-hairline)] p-4 text-left transition-colors lg:border-b-0 ${
            statusFilter === "Pending"
              ? "bg-[var(--sem-amber-bg)]/70"
              : "hover:bg-[var(--bg-surface-hover)]"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-muted)]">Open</span>
            <span className="h-[6px] w-[6px] rounded-full bg-amber-500" aria-hidden="true" />
          </div>
          <p className="tabular font-display mt-2.5 text-[clamp(24px,2.4vw,30px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
            {activeKpis.pending}
          </p>
          <p className="mt-1.5 text-[11.5px] text-[var(--text-secondary)]">Awaiting resolution</p>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "Critical" ? "All" : "Critical")}
          className={`flex flex-col justify-between border-b border-[var(--border-hairline)] p-4 text-left transition-colors lg:border-b-0 lg:border-r ${
            statusFilter === "Critical"
              ? "bg-[var(--sem-rose-bg)]/70"
              : "hover:bg-[var(--bg-surface-hover)]"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-muted)]">High / Critical</span>
            <span className="h-[6px] w-[6px] rounded-full bg-rose-500" aria-hidden="true" />
          </div>
          <p
            className="tabular font-display mt-2.5 text-[clamp(24px,2.4vw,30px)] font-bold leading-none tracking-[-0.03em]"
            style={{ color: activeKpis.critical > 0 ? "var(--sem-rose-fg)" : "var(--text-primary)" }}
          >
            {activeKpis.critical}
          </p>
          <p className="mt-1.5 text-[11.5px] text-[var(--text-secondary)]">Priority open queue</p>
        </button>

        <div className="flex flex-col justify-between border-r border-[var(--border-hairline)] p-4 text-left">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-muted)]">Manager vs Customer</span>
            <span className="h-[6px] w-[6px] rounded-full bg-[var(--accent)]" aria-hidden="true" />
          </div>
          <div className="mt-2.5 flex items-baseline gap-2.5">
            <button
              type="button"
              onClick={() => {
                setActiveSection("manager");
                setStatusFilter("All");
              }}
              className={`tabular font-display text-[clamp(24px,2.4vw,30px)] font-bold leading-none tracking-[-0.03em] transition-opacity hover:opacity-80 ${
                activeSection === "manager" ? "text-[var(--accent-ink)]" : "text-[var(--text-primary)]"
              }`}
              title="View manager logged issues"
            >
              {managerKpis.total}
            </button>
            <span className="text-[14px] text-[var(--text-subtle)]">/</span>
            <button
              type="button"
              onClick={() => {
                setActiveSection("customer");
                setStatusFilter("All");
              }}
              className={`tabular font-display text-[clamp(24px,2.4vw,30px)] font-bold leading-none tracking-[-0.03em] transition-opacity hover:opacity-80 ${
                activeSection === "customer" ? "text-[var(--accent-ink)]" : "text-[var(--text-primary)]"
              }`}
              title="View customer & hostel complaints"
            >
              {customerKpis.total}
            </button>
          </div>
          <p className="tabular mt-1.5 text-[11.5px] text-[var(--text-secondary)]">
            {activeSection === "manager"
              ? `B2B ${managerKpis.b2b} · B2C ${managerKpis.b2c}`
              : `${managerKpis.total} manager · ${customerKpis.total} customer`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setStatusFilter(statusFilter === "Resolved" ? "All" : "Resolved")}
          className={`flex flex-col justify-between p-4 text-left transition-colors ${
            statusFilter === "Resolved"
              ? "bg-[var(--sem-emerald-bg)]/70"
              : "hover:bg-[var(--bg-surface-hover)]"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-[var(--text-muted)]">Resolved</span>
            <span className="h-[6px] w-[6px] rounded-full bg-emerald-500" aria-hidden="true" />
          </div>
          <p className="tabular font-display mt-2.5 text-[clamp(24px,2.4vw,30px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
            {activeKpis.resolved}
          </p>
          <p className="mt-1.5 text-[11.5px] text-[var(--text-secondary)]">Closed tickets</p>
        </button>
      </section>

      {/* ── Hairline Section / Status / Scope Filter Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <SlidingTabs
            tabs={sectionTabs}
            activeId={activeSection}
            onChange={(next) => {
              setActiveSection(next);
              setStatusFilter("All");
            }}
            layoutId="issues-section-tabs"
          />

          <select
            aria-label="Filter status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="console-input !w-auto !py-1.5 !text-[12px]"
          >
            <option value="All">All statuses ({sectionBaseIssues.length})</option>
            <option value="Pending">Open / Pending</option>
            <option value="Critical">Critical &amp; High</option>
            <option value="Resolved">Resolved</option>
          </select>

          {activeSection === "manager" && (
            <select
              aria-label="Filter scope"
              value={managerScopeFilter}
              onChange={(e) => setManagerScopeFilter(e.target.value)}
              className="console-input !w-auto !py-1.5 !text-[12px]"
            >
              <option value="All">All scopes ({managerIssuesAll.length})</option>
              <option value="b2b">B2B clients ({managerKpis.b2b})</option>
              <option value="b2c">B2C retail ({managerKpis.b2c})</option>
            </select>
          )}

          {(statusFilter !== "All" || managerScopeFilter !== "All") && (
            <button
              type="button"
              onClick={() => {
                setStatusFilter("All");
                setManagerScopeFilter("All");
              }}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[12px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
              style={{ color: "var(--accent-ink)" }}
            >
              <FiX size={13} /> Clear
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {activeSection === "manager" && (
            <span
              className="hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium sm:inline-flex"
              style={{
                borderColor: "var(--sem-emerald-bd)",
                backgroundColor: "var(--sem-emerald-bg)",
                color: "var(--sem-emerald-fg)",
              }}
            >
              <span className="h-[6px] w-[6px] rounded-full bg-emerald-500 animate-pulse" aria-hidden="true" />
              Live sync
            </span>
          )}
          {onAddIssue && !isViewer && (
            <button
              type="button"
              onClick={() => {
                setForm({
                  id: null,
                  date: "",
                  issueType: "Missing Clothes",
                  description: "",
                  linkedHostel: "",
                  assignedTo: "",
                  severity: "pending",
                  resolveStatus: "Unresolved",
                  solution: "",
                  originalService: "",
                  source: activeSection === "manager" ? "manager_issues" : "admin",
                  scope: "b2b",
                });
                setShowModal(true);
              }}
              className="console-btn-primary"
            >
              <FiPlus size={14} />
              <span>Log Issue</span>
            </button>
          )}
        </div>
      </div>

      {/* ── Issue Stream (Hairline Table-Like Rows) ── */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen">
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-2.5 sm:px-5">
          <span className="text-[11.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
            {activeSection === "manager"
              ? "Manager Operational Issues"
              : activeSection === "customer"
                ? "Customer & Hostel Complaints"
                : "All Issues"}
          </span>
          <span className="tabular text-[11.5px] text-[var(--text-subtle)]">
            {issues.length} shown
          </span>
        </div>

        {issues.length === 0 ? (
          <div className="py-14">
            <EmptyState
              icon={FiCheckCircle}
              title={
                statusFilter === "Critical"
                  ? ((activeKpis?.pending || 0) > 0
                      ? `No critical or high issues (${activeKpis.pending} other open)`
                      : "No critical or high issues")
                  : statusFilter === "Resolved"
                    ? "No resolved issues yet"
                    : statusFilter === "Pending"
                      ? "All clear — zero pending issues"
                      : activeSection === "manager"
                        ? "No manager operational issues logged"
                        : activeSection === "customer"
                          ? "No customer complaints recorded"
                          : "All clear — zero outstanding issues"
              }
              message={
                activeSection === "manager"
                  ? "When operations managers report issues from the Andes Manager Dashboard, they automatically sync here in real time."
                  : activeSection === "customer"
                    ? "No complaints received from students or customer apps for this filter."
                    : "There are no issues matching the current status filter."
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-[var(--border-hairline)]">
            {issues.map((issue) => {
              const resolved = isResolved(issue);
              const isManager = issue.source === "manager_issues";
              const stripeColor = !resolved && issue.severity === "critical"
                ? "inset 2px 0 0 #f43f5e"
                : !resolved && issue.severity === "high"
                  ? "inset 2px 0 0 #f59e0b"
                  : "none";

              return (
                <article
                  key={issue.id}
                  style={{ boxShadow: stripeColor }}
                  className="px-4 py-4 transition-colors hover:bg-[var(--bg-surface-hover)] sm:px-5"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 flex-1 space-y-2">
                      {/* Header badges row */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        <SeverityDot severity={issue.severity} resolved={resolved} />
                        <StatusPill
                          label={issue.issueType || "Operations Issue"}
                          tone={getTypeTone(issue.issueType)}
                          size="xs"
                        />
                        {issue.severity === "critical" && !resolved && (
                          <StatusPill label="Critical" tone="rose" size="xs" />
                        )}
                        {issue.severity === "high" && !resolved && (
                          <StatusPill label="High" tone="amber" size="xs" />
                        )}
                        {isManager && (
                          <StatusPill label="Manager" tone="violet" size="xs" />
                        )}
                        {issue.scope === "b2b" && (
                          <StatusPill label="B2B" tone="blue" size="xs" />
                        )}
                        {issue.scope === "b2c" && (
                          <StatusPill label="B2C" tone="slate" size="xs" />
                        )}
                        {issue.linkedEntity && (
                          <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)]">
                            {issue.linkedEntity}
                          </span>
                        )}
                        {issue.room && (
                          <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                            Room {issue.room}
                          </span>
                        )}
                      </div>

                      {/* Description */}
                      <p className="text-[13.5px] font-medium leading-relaxed text-[var(--text-primary)]">
                        {issue.service || issue.description || issue.title || "No description provided."}
                      </p>

                      {/* Proof Photos */}
                      {issue.photoUrls?.length > 0 && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)]">
                            <FiImage size={12} /> Proof:
                          </span>
                          {issue.photoUrls.map((url, i) => (
                            <a
                              key={i}
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group relative inline-flex overflow-hidden rounded-lg border border-[var(--border-hairline)] transition-colors hover:border-[var(--accent)]"
                              title="Open full photo in new tab"
                            >
                              <img
                                src={url}
                                alt={`proof-${i + 1}`}
                                loading="lazy"
                                decoding="async"
                                className="h-11 w-11 object-cover transition-transform group-hover:scale-105"
                              />
                              <span className="absolute inset-0 flex items-center justify-center bg-black/35 text-white opacity-0 transition-opacity group-hover:opacity-100">
                                <FiExternalLink size={12} />
                              </span>
                            </a>
                          ))}
                        </div>
                      )}

                      {/* Resolution Notes */}
                      {issue.solution && (
                        <div
                          className="rounded-lg border px-3 py-2 text-[12px]"
                          style={{
                            borderColor: "var(--sem-emerald-bd)",
                            backgroundColor: "var(--sem-emerald-bg)",
                            color: "var(--sem-emerald-fg)",
                          }}
                        >
                          <span className="mr-1.5 text-[10.5px] font-semibold uppercase tracking-[0.04em] opacity-85">
                            Resolution:
                          </span>
                          <span className="text-[var(--text-primary)]">{issue.solution}</span>
                        </div>
                      )}

                      {/* Metadata Line */}
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-[var(--text-muted)]">
                        {issue.date && (
                          <span className="tabular inline-flex items-center gap-1">
                            <FiCalendar size={11.5} />
                            {issue.date}
                          </span>
                        )}
                        {issue.reportedBy && (
                          <span className="inline-flex items-center gap-1">
                            <FiUser size={11.5} />
                            <span>
                              Reported by{" "}
                              <strong className="font-medium text-[var(--text-secondary)]">
                                {formatReportedBy(issue.reportedBy)}
                              </strong>
                            </span>
                          </span>
                        )}
                        {issue.customerName &&
                          formatReportedBy(issue.customerName) !== formatReportedBy(issue.reportedBy) && (
                            <span>
                              Customer:{" "}
                              <strong className="font-medium text-[var(--text-secondary)]">
                                {formatReportedBy(issue.customerName)}
                              </strong>
                            </span>
                          )}
                        {issue.pickupDate && (
                          <span className="tabular inline-flex items-center gap-1">
                            <FiClock size={11.5} /> Pickup {formatTimeSlot(issue.pickupDate)}
                          </span>
                        )}
                        {issue.deliveryDate && (
                          <span className="tabular inline-flex items-center gap-1">
                            <FiClock size={11.5} /> Delivery {formatTimeSlot(issue.deliveryDate)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Right Status + Actions Column */}
                    <div className="flex shrink-0 items-center justify-between gap-2.5 border-t border-[var(--border-hairline)] pt-2.5 sm:flex-col sm:items-end sm:border-t-0 sm:pt-0">
                      <StatusPill
                        label={issue.resolveStatus || (resolved ? "Resolved" : "Unresolved")}
                        tone={
                          resolved
                            ? "emerald"
                            : issue.resolveStatus === "Checking"
                              ? "amber"
                              : "rose"
                        }
                        size="xs"
                      />

                      {!isViewer && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleQuickToggleResolve(issue)}
                            className={
                              resolved
                                ? "console-btn-secondary !px-2.5 !py-1 !text-[11.5px]"
                                : "console-btn-primary !px-2.5 !py-1 !text-[11.5px]"
                            }
                            title={resolved ? "Re-open issue" : "Mark as resolved"}
                          >
                            {resolved ? "Re-open" : "Resolve"}
                          </button>

                          {onEditIssue && (
                            <button
                              type="button"
                              onClick={() => openEditModal(issue)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                              title="Edit issue"
                              aria-label="Edit issue"
                            >
                              <FiEdit2 size={13} />
                            </button>
                          )}

                          {onDeleteIssue && (
                            <button
                              type="button"
                              onClick={() => onDeleteIssue(issue)}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-muted)] transition-colors hover:border-[var(--sem-rose-bd)] hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)]"
                              title="Delete issue"
                              aria-label="Delete issue"
                            >
                              <FiTrash2 size={13} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Tokenized Add / Edit / Resolve Modal ── */}
      {showModal && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={form.id ? "Modify Issue Record" : "Log Operational Issue"}
        >
          <div
            className="absolute inset-0 backdrop-blur-[3px]"
            style={{ backgroundColor: "var(--bg-overlay)" }}
            onClick={() => setShowModal(false)}
          />
          <div
            className="relative flex h-full w-full flex-col overflow-hidden border sm:h-auto sm:max-h-[calc(100vh-3rem)] sm:max-w-lg sm:rounded-2xl"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              boxShadow: "var(--shadow-lg)",
            }}
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4 sm:px-6">
              <div>
                <h2 className="font-display text-[17px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                  {form.id ? "Modify issue record" : "Log operational issue"}
                </h2>
                <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                  Andes operations &amp; quality control
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                aria-label="Close modal"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
              >
                <FiX size={16} />
              </button>
            </div>

            <div className="console-scroll flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                    Scope
                  </label>
                  <select
                    value={form.scope}
                    onChange={(e) => setForm({ ...form, scope: e.target.value })}
                    className="console-input"
                  >
                    <option value="b2b">B2B Client / Hostel</option>
                    <option value="b2c">B2C Retail Customer</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                    Category
                  </label>
                  <select
                    value={form.issueType}
                    onChange={(e) => setForm({ ...form, issueType: e.target.value })}
                    className="console-input"
                  >
                    {ISSUE_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                    Date
                  </label>
                  <input
                    type="date"
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value })}
                    className="console-input"
                  />
                </div>
                <div>
                  <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                    Severity
                  </label>
                  <select
                    value={form.severity}
                    onChange={(e) => setForm({ ...form, severity: e.target.value })}
                    className="console-input"
                  >
                    <option value="pending">Standard</option>
                    <option value="high">High Priority</option>
                    <option value="critical">Critical</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                  {form.scope === "b2b" ? "Linked Client / Hostel" : "Customer Name or Order ID"}
                </label>
                <input
                  type="text"
                  value={form.linkedHostel}
                  onChange={(e) => setForm({ ...form, linkedHostel: e.target.value })}
                  className="console-input"
                  placeholder={form.scope === "b2b" ? "e.g., Hostel 99, Tribe..." : "e.g., John Doe / #ORD-1234"}
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                  Reported By
                </label>
                <input
                  type="text"
                  value={form.assignedTo}
                  onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}
                  className="console-input"
                  placeholder="Manager or Admin Name"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                  Issue Description
                </label>
                <textarea
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  rows={4}
                  className="console-input resize-none"
                  placeholder="Explain the issue clearly (e.g. 2 chef coats missing from batch #2, or white shirt had grease stains)..."
                />
              </div>

              {form.id && (
                <div className="space-y-4 border-t border-[var(--border-hairline)] pt-4">
                  <div>
                    <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                      Resolution Status
                    </label>
                    <select
                      value={form.resolveStatus}
                      onChange={(e) => setForm({ ...form, resolveStatus: e.target.value })}
                      className="console-input"
                    >
                      <option value="Unresolved">Unresolved</option>
                      <option value="Checking">Under Investigation</option>
                      <option value="Resolved">Resolved</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[11.5px] font-semibold text-[var(--text-secondary)]">
                      Resolution Notes
                    </label>
                    <textarea
                      value={form.solution}
                      onChange={(e) => setForm({ ...form, solution: e.target.value })}
                      rows={2}
                      className="console-input resize-none"
                      placeholder="What was done to resolve this issue?"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center justify-end gap-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-3.5 sm:px-6">
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="console-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!form.description.trim() && !form.id}
                className="console-btn-primary"
              >
                {form.id ? "Save Changes" : "Submit Issue"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
