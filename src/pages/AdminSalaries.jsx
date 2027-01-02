import { Suspense, useState, useMemo, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiAlertCircle,
  FiCalendar,
  FiCheckCircle,
  FiClock,
  FiCreditCard,
  FiDollarSign,
  FiEdit2,
  FiEye,
  FiFilter,
  FiPlus,
  FiSearch,
  FiTrendingUp,
  FiUserPlus,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { ConsoleSkeleton, MetricFormulaEye, RollingNumber, StatusPill } from "../components/ui";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useUrlState } from "../hooks/useUrlState";
import { useSalaryData } from "../hooks/useSalaryData";
import {
  calculateDashboardMetrics,
  formatCurrency,
  getPeriodKey,
  getPeriodOptions,
} from "../utils/salaryEngine";
import { lazyWithRetry } from "../utils/lazyWithRetry";

const AddEditWorkerModal = lazyWithRetry(() => import("../components/Salaries/SalaryModals").then((m) => ({ default: m.AddEditWorkerModal })));
const ChangeSalaryModal = lazyWithRetry(() => import("../components/Salaries/SalaryModals").then((m) => ({ default: m.ChangeSalaryModal })));
const AddAdjustmentModal = lazyWithRetry(() => import("../components/Salaries/SalaryModals").then((m) => ({ default: m.AddAdjustmentModal })));
const RecordPaymentModal = lazyWithRetry(() => import("../components/Salaries/SalaryModals").then((m) => ({ default: m.RecordPaymentModal })));
const AttendanceSheetModal = lazyWithRetry(() => import("../components/Salaries/AttendanceSheetModal"));
const WorkerDetailModal = lazyWithRetry(() => import("../components/Salaries/WorkerDetailModal"));

export function isZeroOrTestSalaryRow(summary) {
  if (!summary) return true;
  const monthly = Number(summary.currentMonthlySalary) || 0;
  const accrued = Number(summary.totalAccrued) || 0;
  const paid = Number(summary.totalPaid) || 0;
  const pending = Number(summary.remainingAmount) || 0;
  const name = String(summary.workerName || "").trim();
  const isZeroRow = monthly <= 0 && accrued <= 0 && paid <= 0 && pending <= 0;
  const isNamedTest = /\b(test|dummy|demo|sample)\b/i.test(name) && accrued <= 0 && paid <= 0;
  return isZeroRow || isNamedTest;
}

export default function AdminSalaries() {
  const navigate = useNavigate();
  const { client, logout, isViewer } = useHostelAuth();
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  const handleSidebarTabChange = useCallback(
    (tab) => {
      setIsMobileMenuOpen(false);
      if (tab === "salaries") return;
      if (tab === "b2b") { navigate("/admin/b2b-orders"); return; }
      if (tab === "regular") { navigate("/admin/regular-orders"); return; }
      if (tab === "investors") { navigate("/admin/investors"); return; }
      if (tab === "expenses") { navigate("/admin/expenses"); return; }
      if (tab === "calculator") { navigate("/admin/calculator"); return; }
      if (tab === "metaleads") { navigate("/admin/meta-leads"); return; }
      if (tab === "dailyReport") { navigate("/admin/daily-report"); return; }
      if (tab === "services") { navigate("/admin/services"); return; }
      if (tab === "wallets") { navigate("/admin/wallets"); return; }
      if (tab === "dataExport") { navigate("/admin/data-export"); return; }
      navigate("/admin", { state: { initialTab: tab } });
    },
    [navigate]
  );

  const {
    workers,
    attendanceMap,
    adjustments,
    payments,
    loading: salaryLoading,
    saveWorker,
    changeSalaryRate,
    markAttendance,
    addAdjustment,
    recordPayment,
    seedInitialData,
  } = useSalaryData();

  const [selectedMonth, setSelectedMonth] = useUrlState("month", () => {
    const istToday = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    return getPeriodKey(istToday);
  });

  useEffect(() => {
    if (!isViewer) seedInitialData();
  }, [seedInitialData, isViewer]);

  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("All");
  const [paymentFilter, setPaymentFilter] = useState("All");
  const [hideZeroRows, setHideZeroRows] = useState(true);

  const [showAddWorkerModal, setShowAddWorkerModal] = useState(false);
  const [editingWorker, setEditingWorker] = useState(null);
  const [showChangeSalaryModal, setShowChangeSalaryModal] = useState(false);
  const [selectedWorkerForSalary, setSelectedWorkerForSalary] = useState(null);
  const [showAttendanceModal, setShowAttendanceModal] = useState(false);
  const [showAdjustmentModal, setShowAdjustmentModal] = useState(false);
  const [defaultWorkerForAdj, setDefaultWorkerForAdj] = useState("");
  const [showPaymentModal, setShowPaymentModal] = useState(false);
  const [defaultWorkerForPay, setDefaultWorkerForPay] = useState("");
  const [detailWorker, setDetailWorker] = useState(null);
  const [showDetailModal, setShowDetailModal] = useState(false);

  const monthOptions = useMemo(() => getPeriodOptions(8), []);

  const metrics = useMemo(
    () => calculateDashboardMetrics(workers, selectedMonth, attendanceMap, adjustments, payments),
    [workers, selectedMonth, attendanceMap, adjustments, payments]
  );

  const totalMonthlyPayable = useMemo(
    () => metrics.workerSummaries.reduce((sum, w) => sum + (Number(w.currentMonthlySalary) || 0), 0),
    [metrics.workerSummaries]
  );
  const totalRegularAccrued = useMemo(
    () => metrics.workerSummaries.reduce((sum, w) => sum + (Number(w.regularSalary) || 0), 0),
    [metrics.workerSummaries]
  );
  const avgDailyWage = useMemo(
    () => (metrics.totalWorkers > 0 ? totalMonthlyPayable / 26 / metrics.totalWorkers : 0),
    [totalMonthlyPayable, metrics.totalWorkers]
  );

  const uniqueRoles = useMemo(() => {
    const roles = new Set(workers.map((w) => w.role).filter(Boolean));
    return ["All", ...Array.from(roles)];
  }, [workers]);

  const hiddenZeroCount = useMemo(
    () => metrics.workerSummaries.filter((w) => isZeroOrTestSalaryRow(w)).length,
    [metrics.workerSummaries]
  );

  const filteredSummaries = useMemo(
    () =>
      metrics.workerSummaries.filter((w) => {
        if (hideZeroRows && isZeroOrTestSalaryRow(w)) return false;

        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          const matchesName = w.workerName.toLowerCase().includes(q);
          const matchesRole = (w.role || "").toLowerCase().includes(q);
          if (!matchesName && !matchesRole) return false;
        }

        if (roleFilter !== "All" && w.role !== roleFilter) return false;

        if (paymentFilter === "Paid") {
          if (w.remainingAmount > 0 || w.totalAccrued === 0) return false;
        } else if (paymentFilter === "Pending") {
          if (w.remainingAmount === 0) return false;
        } else if (paymentFilter === "Partially Paid") {
          if (w.totalPaid === 0 || w.remainingAmount === 0) return false;
        }

        return true;
      }),
    [metrics.workerSummaries, hideZeroRows, searchQuery, roleFilter, paymentFilter]
  );

  const handleOpenDetail = (workerSummary) => {
    const fullWorker = workers.find((w) => w.id === workerSummary.workerId);
    if (fullWorker) {
      setDetailWorker(fullWorker);
      setShowDetailModal(true);
    }
  };

  const handleOpenChangeSalary = (worker) => {
    setSelectedWorkerForSalary(worker);
    setShowChangeSalaryModal(true);
  };

  const handleOpenAdjustment = (workerId = "") => {
    setDefaultWorkerForAdj(workerId);
    setShowAdjustmentModal(true);
  };

  const handleOpenPayment = (workerId = "") => {
    setDefaultWorkerForPay(workerId);
    setShowPaymentModal(true);
  };

  const activePeriodLabel = monthOptions.find((o) => o.val === selectedMonth)?.label || "Selected Period";

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="salaries"
        setActiveTab={handleSidebarTabChange}
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Salaries"
          subtitle={`Daily-wage payroll ledger (÷ 26, Thursday weekly off) for ${activePeriodLabel}. Separate from Staff Accounts & Staff.`}
          hideStoreSwitcher
          onMenuClick={() => setIsMobileMenuOpen(true)}
          actions={
            <div className="flex items-center gap-1.5">
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                aria-label="Select payroll month"
                className="console-input h-8 w-auto py-0 px-2.5 text-[12px]"
              >
                {monthOptions.map((opt) => (
                  <option key={opt.val} value={opt.val}>{opt.label}</option>
                ))}
              </select>
              {!isViewer && (
                <>
                  <button
                    type="button"
                    onClick={() => handleOpenPayment()}
                    className="console-btn-primary h-8 whitespace-nowrap px-3 text-[12px]"
                  >
                    <FiCreditCard size={13} />
                    <span className="hidden sm:inline">Record Payment</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => { setEditingWorker(null); setShowAddWorkerModal(true); }}
                    className="console-btn-secondary h-8 whitespace-nowrap px-2.5 text-[12px]"
                  >
                    <FiUserPlus size={13} />
                    <span className="hidden md:inline">Add Worker</span>
                  </button>
                </>
              )}
            </div>
          }
        />

        {/* Sculpted Bento Payroll KPI Band */}
        <section className="px-4 pt-4 lg:px-6 lg:pt-5">
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <div className="console-bento console-hero-aura flex flex-col justify-between p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <p className="truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Total Monthly Payable
                  </p>
                  <MetricFormulaEye
                    title="Total Monthly Payable"
                    formula="Σ Current Monthly Salary across active workers"
                    calculation={`${formatCurrency(totalMonthlyPayable)} across ${metrics.totalWorkers} active workers (avg ${formatCurrency(avgDailyWage)}/day)`}
                    source="Contracted monthly base before attendance, Thursday rules, OT, or deductions."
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
                  <FiDollarSign size={14} />
                </span>
              </div>
              <p className="mt-3 font-display text-[clamp(24px,2.4vw,30px)] font-semibold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
                <RollingNumber value={totalMonthlyPayable} prefix="₹" formatINR />
              </p>
              <p className="tabular mt-2 text-[12px] text-[var(--text-muted)]">
                {metrics.totalWorkers} workers tracked
                {hiddenZeroCount > 0 ? ` · ${hiddenZeroCount} ₹0/test hidden` : ""}
              </p>
            </div>

            <div className="console-bento console-hero-aura flex flex-col justify-between p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <p className="truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Accrued / Earned
                  </p>
                  <MetricFormulaEye
                    title="Accrued / Earned"
                    formula="Regular Wages + Overtime + Additional − Deductions"
                    calculation={`${formatCurrency(totalRegularAccrued)} + ${formatCurrency(metrics.totalOvertime)} OT + ${formatCurrency(metrics.totalAdditionalPayments)} extra − ${formatCurrency(metrics.totalDeductions)} ded = ${formatCurrency(metrics.currentMonthAccrued)}`}
                    source="Daily Wage = Monthly Salary ÷ 26. Thursday is weekly off (₹0 unless worked)."
                  />
                </div>
                <span
                  className="console-medallion"
                  style={{
                    backgroundColor: "var(--sem-violet-bg)",
                    borderColor: "var(--sem-violet-bd)",
                    color: "var(--sem-violet-fg)",
                  }}
                >
                  <FiTrendingUp size={14} />
                </span>
              </div>
              <p className="mt-3 font-display text-[clamp(24px,2.4vw,30px)] font-semibold leading-none tracking-[-0.03em] text-[var(--accent-ink)]">
                <RollingNumber value={metrics.currentMonthAccrued} prefix="₹" formatINR />
              </p>
              <p className="tabular mt-2 text-[12px] text-[var(--text-muted)]">
                {metrics.isCurrentPeriod
                  ? `Earned through today · ${formatCurrency(metrics.todaySalaryExpense)} today`
                  : "Full closed cycle"}
              </p>
            </div>

            <div className="console-bento console-hero-aura flex flex-col justify-between p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <p className="truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Total Paid / Advances
                  </p>
                  <MetricFormulaEye
                    title="Total Paid & Advances"
                    formula="Σ recorded salary payments & advances for selected month"
                    calculation={`${formatCurrency(metrics.totalPaid)} disbursed in ${activePeriodLabel}`}
                    source="Includes advance payouts and partial/full settlements tagged to this payroll period."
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
                  <FiCheckCircle size={14} />
                </span>
              </div>
              <p
                className="mt-3 font-display text-[clamp(24px,2.4vw,30px)] font-semibold leading-none tracking-[-0.03em]"
                style={{ color: "var(--sem-emerald-fg)" }}
              >
                <RollingNumber value={metrics.totalPaid} prefix="₹" formatINR />
              </p>
              <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                Disbursed in {activePeriodLabel}
              </p>
            </div>

            <div className="console-bento console-hero-aura flex flex-col justify-between p-4 sm:p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <p className="truncate text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Remaining Balance
                  </p>
                  <MetricFormulaEye
                    title="Remaining Balance"
                    formula="Σ max(0, Worker Accrued − Worker Paid / Advances)"
                    calculation={`${formatCurrency(metrics.currentMonthAccrued)} accrued − ${formatCurrency(metrics.totalPaid)} paid → ${formatCurrency(metrics.totalRemaining)} pending`}
                    note="Floored at ₹0 per worker so an advance paid to one worker does not mask another worker's due balance."
                  />
                </div>
                <span
                  className="console-medallion"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <FiAlertCircle size={14} />
                </span>
              </div>
              <p
                className="mt-3 font-display text-[clamp(24px,2.4vw,30px)] font-semibold leading-none tracking-[-0.03em]"
                style={{ color: "var(--sem-rose-fg)" }}
              >
                <RollingNumber value={metrics.totalRemaining} prefix="₹" formatINR />
              </p>
              <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                Net unpaid payroll balance
              </p>
            </div>
          </div>
        </section>

        {/* Action & Filter Bar */}
        <section className="mx-4 mt-4 console-card px-4 py-3 lg:mx-6">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex flex-1 flex-wrap items-center gap-2">
              <div className="relative min-w-[200px] flex-1 sm:max-w-[260px]">
                <FiSearch
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]"
                  size={13.5}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search worker or role…"
                  className="console-input py-1.5 pl-8 text-[12.5px]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                <FiFilter size={12.5} className="hidden text-[var(--text-subtle)] sm:block" />
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className="console-input w-auto py-1.5 px-2.5 text-[12px]"
                >
                  {uniqueRoles.map((r) => (
                    <option key={r} value={r}>{r === "All" ? "All Roles" : r}</option>
                  ))}
                </select>
              </div>

              <select
                value={paymentFilter}
                onChange={(e) => setPaymentFilter(e.target.value)}
                className="console-input w-auto py-1.5 px-2.5 text-[12px]"
              >
                <option value="All">All Payment Status</option>
                <option value="Pending">Pending Payment</option>
                <option value="Partially Paid">Partially Paid</option>
                <option value="Paid">Fully Settled</option>
              </select>

              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)]">
                <input
                  type="checkbox"
                  checked={hideZeroRows}
                  onChange={(e) => setHideZeroRows(e.target.checked)}
                  className="rounded accent-[var(--accent)]"
                />
                <span>Hide ₹0 / Test Rows</span>
                {hiddenZeroCount > 0 && (
                  <span className="tabular rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-[1px] text-[10.5px] font-semibold text-[var(--text-muted)]">
                    {hiddenZeroCount}
                  </span>
                )}
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {!isViewer && (
                <>
                  <button
                    type="button"
                    onClick={() => setShowAttendanceModal(true)}
                    className="console-btn-secondary py-1.5 px-2.5 text-[12px]"
                  >
                    <FiCalendar size={12.5} />
                    <span>Attendance</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenAdjustment()}
                    className="console-btn-secondary py-1.5 px-2.5 text-[12px]"
                  >
                    <FiPlus size={12.5} />
                    <span>Overtime</span>
                  </button>
                </>
              )}
              <span className="tabular text-[12px] font-medium text-[var(--text-muted)]">
                Showing <strong className="text-[var(--text-primary)]">{filteredSummaries.length}</strong> /{" "}
                <strong className="text-[var(--text-primary)]">{metrics.totalWorkers}</strong>
              </span>
            </div>
          </div>
        </section>

        {/* Worker Payroll Table */}
        <div className="flex-1 px-4 py-4 lg:px-6 lg:py-5">
          {salaryLoading && workers.length === 0 ? (
            <ConsoleSkeleton variant="table" rows={6} />
          ) : (
            <div className="console-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-2.5">
                <span className="text-[11.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  Worker Ledger
                </span>
                <span className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                  <FiClock size={12} />
                  Weekly off: Thursday
                </span>
              </div>
              <div className="console-table-wrap">
                <table className="console-table">
                  <thead>
                    <tr>
                      <th>Worker</th>
                      <th>Role</th>
                      <th className="text-right">Monthly</th>
                      <th className="text-right">
                        <span className="inline-flex items-center justify-end gap-1">
                          Daily (÷26)
                          <MetricFormulaEye
                            title="Daily Wage Rate"
                            formula="Daily Wage = Monthly Salary ÷ 26 Working Days"
                            calculation={`Avg active rate: ${formatCurrency(avgDailyWage)}/day across ${metrics.totalWorkers} workers`}
                            source="Thursday weekly-off rule: ₹0 by default unless marked Thursday Worked. Half-day = Daily Wage ÷ 2."
                            note="Historical dates strictly use the salary rate effective on that date."
                          />
                        </span>
                      </th>
                      <th className="text-center">Worked</th>
                      <th className="text-right">Today</th>
                      <th className="text-right">Accrued</th>
                      <th className="text-right">Overtime</th>
                      <th className="text-right">Paid</th>
                      <th className="text-right">Pending</th>
                      <th className="text-center">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredSummaries.length === 0 ? (
                      <tr>
                        <td colSpan="11" className="py-12 text-center text-[var(--text-muted)]">
                          No workers found matching your current filters.
                          {hideZeroRows && hiddenZeroCount > 0 && (
                            <button
                              type="button"
                              onClick={() => setHideZeroRows(false)}
                              className="ml-2 font-semibold text-[var(--accent)] hover:underline"
                            >
                              Show {hiddenZeroCount} hidden row{hiddenZeroCount === 1 ? "" : "s"}
                            </button>
                          )}
                        </td>
                      </tr>
                    ) : (
                      filteredSummaries.map((summary) => {
                        const fullWorker = workers.find((w) => w.id === summary.workerId);
                        return (
                          <tr
                            key={summary.workerId}
                            onClick={() => handleOpenDetail(summary)}
                            className="cursor-pointer"
                          >
                            <td>
                              <div className="flex items-center gap-2.5">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[12px] font-semibold text-[var(--text-primary)]">
                                  {summary.workerName.charAt(0)}
                                </div>
                                <div className="min-w-0">
                                  <span className="block truncate font-semibold text-[var(--text-primary)]">
                                    {summary.workerName}
                                  </span>
                                  <span className="tabular block text-[11px] text-[var(--text-muted)]">
                                    Joined {summary.joiningDate || "N/A"}
                                  </span>
                                </div>
                              </div>
                            </td>
                            <td>
                              <StatusPill tone="slate" label={summary.role || "Worker"} size="xs" />
                            </td>
                            <td className="tabular text-right font-medium text-[var(--text-primary)]">
                              {formatCurrency(summary.currentMonthlySalary)}
                            </td>
                            <td className="tabular text-right text-[var(--text-secondary)]">
                              {formatCurrency(summary.currentDailyWage)}
                            </td>
                            <td className="tabular text-center">
                              <span className="font-semibold text-[var(--text-primary)]">{summary.daysWorked}</span>
                              {summary.thursdaysWorked > 0 && (
                                <span
                                  className="block text-[10.5px] font-semibold"
                                  style={{ color: "var(--sem-violet-fg)" }}
                                >
                                  +{summary.thursdaysWorked} Thu
                                </span>
                              )}
                            </td>
                            <td className="tabular text-right">
                              <span
                                className="font-semibold"
                                style={{
                                  color: summary.todayCost > 0 ? "var(--sem-emerald-fg)" : "var(--text-subtle)",
                                }}
                              >
                                {formatCurrency(summary.todayCost)}
                              </span>
                              <span className="block text-[10.5px] text-[var(--text-muted)]">
                                {summary.todayStatus === "closed" && "Closed"}
                                {summary.todayStatus === "present" && "Present"}
                                {summary.todayStatus === "thursday_worked" && "Thu Worked"}
                                {summary.todayStatus === "thursday_off" && "Weekly Off"}
                                {summary.todayStatus === "absent" && "Absent"}
                                {summary.todayStatus === "half_day" && "Half Day"}
                              </span>
                            </td>
                            <td className="tabular text-right font-semibold text-[var(--accent-ink)]">
                              {formatCurrency(summary.totalAccrued)}
                            </td>
                            <td
                              className="tabular text-right font-semibold"
                              style={{ color: "var(--sem-violet-fg)" }}
                            >
                              {summary.overtime + summary.additionalPayments > 0
                                ? formatCurrency(summary.overtime + summary.additionalPayments)
                                : "—"}
                            </td>
                            <td
                              className="tabular text-right font-semibold"
                              style={{ color: "var(--sem-emerald-fg)" }}
                            >
                              {summary.totalPaid > 0 ? formatCurrency(summary.totalPaid) : "—"}
                            </td>
                            <td
                              className="tabular text-right font-semibold"
                              style={{
                                color: summary.remainingAmount > 0 ? "var(--sem-rose-fg)" : "var(--text-muted)",
                              }}
                            >
                              {summary.remainingAmount > 0 ? formatCurrency(summary.remainingAmount) : "₹0"}
                            </td>
                            <td className="text-center" onClick={(e) => e.stopPropagation()}>
                              <div className="flex items-center justify-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenDetail(summary)}
                                  className="rounded-lg border border-transparent p-1.5 text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--accent)]"
                                  title="View detailed salary ledger"
                                >
                                  <FiEye size={13.5} />
                                </button>
                                {!isViewer && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenPayment(summary.workerId)}
                                      className="rounded-lg border border-transparent p-1.5 text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--sem-emerald-fg)]"
                                      title="Record salary payment"
                                    >
                                      <FiCreditCard size={13.5} />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (fullWorker) {
                                          setEditingWorker(fullWorker);
                                          setShowAddWorkerModal(true);
                                        }
                                      }}
                                      className="rounded-lg border border-transparent p-1.5 text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
                                      title="Edit worker configuration"
                                    >
                                      <FiEdit2 size={13.5} />
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </main>

      {showAddWorkerModal && (
        <Suspense fallback={null}>
          <AddEditWorkerModal
            isOpen={showAddWorkerModal}
            onClose={() => { setShowAddWorkerModal(false); setEditingWorker(null); }}
            onSave={saveWorker}
            worker={editingWorker}
          />
        </Suspense>
      )}
      {showChangeSalaryModal && (
        <Suspense fallback={null}>
          <ChangeSalaryModal
            isOpen={showChangeSalaryModal}
            onClose={() => { setShowChangeSalaryModal(false); setSelectedWorkerForSalary(null); }}
            onSave={changeSalaryRate}
            worker={selectedWorkerForSalary}
          />
        </Suspense>
      )}
      {showAttendanceModal && (
        <Suspense fallback={null}>
          <AttendanceSheetModal
            isOpen={showAttendanceModal}
            onClose={() => setShowAttendanceModal(false)}
            workers={workers}
            attendanceMap={attendanceMap}
            onSaveAttendance={markAttendance}
          />
        </Suspense>
      )}
      {showAdjustmentModal && (
        <Suspense fallback={null}>
          <AddAdjustmentModal
            isOpen={showAdjustmentModal}
            onClose={() => { setShowAdjustmentModal(false); setDefaultWorkerForAdj(""); }}
            onSave={addAdjustment}
            workers={workers}
            defaultWorkerId={defaultWorkerForAdj}
          />
        </Suspense>
      )}
      {showPaymentModal && (
        <Suspense fallback={null}>
          <RecordPaymentModal
            isOpen={showPaymentModal}
            onClose={() => { setShowPaymentModal(false); setDefaultWorkerForPay(""); }}
            onSave={recordPayment}
            workers={workers}
            defaultWorkerId={defaultWorkerForPay}
            selectedMonth={selectedMonth}
          />
        </Suspense>
      )}
      {showDetailModal && (
        <Suspense fallback={null}>
          <WorkerDetailModal
            isOpen={showDetailModal}
            onClose={() => { setShowDetailModal(false); setDetailWorker(null); }}
            worker={detailWorker}
            selectedMonth={selectedMonth}
            attendanceMap={attendanceMap}
            adjustments={adjustments}
            payments={payments}
            onOpenChangeSalary={handleOpenChangeSalary}
            onOpenAddAdjustment={handleOpenAdjustment}
            onOpenRecordPayment={handleOpenPayment}
            onToggleAttendance={markAttendance}
          />
        </Suspense>
      )}
    </div>
  );
}
