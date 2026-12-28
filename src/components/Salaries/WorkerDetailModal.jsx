import { useState, useMemo } from "react";
import {
  FiX,
  FiCalendar,
  FiPlus,
  FiCreditCard,
  FiEdit2,
} from "react-icons/fi";
import {
  calculateMonthSummary,
  formatCurrency,
  getPeriodOptions,
} from "../../utils/salaryEngine";
import { SlidingTabs, StatusPill } from "../ui";

export default function WorkerDetailModal({
  isOpen,
  onClose,
  worker,
  selectedMonth = "2026-09",
  attendanceMap = new Map(),
  adjustments = [],
  payments = [],
  onOpenChangeSalary,
  onOpenAddAdjustment,
  onOpenRecordPayment,
  onToggleAttendance,
}) {
  const [activeTab, setActiveTab] = useState("daily"); // "daily" | "rates" | "payments"
  const [viewMonth, setViewMonth] = useState(selectedMonth);

  const workerAdjs = useMemo(
    () => adjustments.filter((a) => a.workerId === worker?.id && (!a.month || a.month === viewMonth)),
    [adjustments, worker, viewMonth]
  );

  const workerPayments = useMemo(
    () => payments.filter((p) => p.workerId === worker?.id && (!p.month || p.month === viewMonth)),
    [payments, worker, viewMonth]
  );

  const monthSummary = useMemo(() => {
    if (!worker) return null;
    return calculateMonthSummary(
      worker,
      viewMonth,
      attendanceMap,
      workerAdjs,
      workerPayments
    );
  }, [worker, viewMonth, attendanceMap, workerAdjs, workerPayments]);

  if (!isOpen || !worker || !monthSummary) return null;

  const monthOptions = getPeriodOptions(6);

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-3 backdrop-blur-[3px] sm:p-4"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="console-surface-sheen flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
          color: "var(--text-primary)",
        }}
      >
        {/* Header Profile Bar */}
        <div className="console-hero-aura shrink-0 border-b border-[var(--border-hairline)] px-5 py-4 sm:px-6 sm:py-5">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="flex items-center gap-3.5">
              <div
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border text-[18px] font-semibold"
                style={{
                  backgroundColor: "var(--accent-soft)",
                  color: "var(--accent-ink)",
                  borderColor: "var(--accent-border)",
                }}
              >
                {worker.name.charAt(0)}
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-display text-[19px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                    {worker.name}
                  </h2>
                  <StatusPill tone="blue" label={worker.role || "Worker"} size="xs" />
                  <StatusPill tone="amber" label="Weekly Off: Thursday" size="xs" />
                </div>
                <p className="tabular mt-1 text-[12px] text-[var(--text-muted)]">
                  Joined <strong className="text-[var(--text-secondary)]">{worker.joiningDate || "N/A"}</strong> · Monthly{" "}
                  <strong className="text-[var(--text-primary)]">{formatCurrency(monthSummary.currentMonthlySalary)}</strong>{" "}
                  ({formatCurrency(monthSummary.currentDailyWage)}/day)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 self-start sm:self-center">
              <button
                type="button"
                onClick={() => onOpenChangeSalary(worker)}
                className="console-btn-secondary h-8 px-2.5 text-[12px]"
              >
                <FiEdit2 size={12.5} /> Change Salary
              </button>
              <button
                type="button"
                onClick={() => onOpenAddAdjustment(worker.id)}
                className="console-btn-secondary h-8 px-2.5 text-[12px]"
              >
                <FiPlus size={13} /> Overtime / Extra
              </button>
              <button
                type="button"
                onClick={() => onOpenRecordPayment(worker.id)}
                className="console-btn-primary h-8 px-3 text-[12px]"
              >
                <FiCreditCard size={13} /> Pay
              </button>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="ml-0.5 inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
              >
                <FiX size={17} />
              </button>
            </div>
          </div>
        </div>

        {/* Sub-header: Tabs & Month Selector */}
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b px-5 py-2.5 sm:px-6"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <SlidingTabs
            layoutId="worker-detail-tabs"
            activeId={activeTab}
            onChange={setActiveTab}
            tabs={[
              { id: "daily", label: "Daily Breakdown" },
              { id: "rates", label: "Rate History", count: worker.salaryHistory?.length || 1 },
              { id: "payments", label: "Payments & Extras", count: workerPayments.length + workerAdjs.length },
            ]}
          />

          <div className="flex items-center gap-2">
            <label className="text-[11.5px] font-semibold text-[var(--text-muted)]">Period</label>
            <select
              value={viewMonth}
              onChange={(e) => setViewMonth(e.target.value)}
              className="console-input tabular h-8 w-auto py-0 px-2.5 text-[12px] font-medium"
            >
              {monthOptions.map((opt) => (
                <option key={opt.val} value={opt.val}>{opt.label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* Hairline Month Summary KPI Strip */}
        <div className="grid shrink-0 grid-cols-2 divide-x divide-y divide-[var(--border-hairline)] border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] sm:grid-cols-4 lg:grid-cols-7 lg:divide-y-0">
          <div className="px-3.5 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Worked</span>
            <span className="tabular mt-0.5 block font-display text-[17px] font-semibold text-[var(--text-primary)]">{monthSummary.daysWorked}</span>
            <span className="tabular text-[10.5px] text-[var(--text-muted)]">{monthSummary.thursdaysWorked} Thu worked</span>
          </div>

          <div className="px-3.5 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Weekly Offs</span>
            <span className="tabular mt-0.5 block font-display text-[17px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
              {monthSummary.weeklyOffs}
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">Thursdays</span>
          </div>

          <div className="px-3.5 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Absences</span>
            <span
              className="tabular mt-0.5 block font-display text-[17px] font-semibold"
              style={{ color: monthSummary.absences > 0 ? "var(--sem-rose-fg)" : "var(--text-subtle)" }}
            >
              {monthSummary.absences}
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">Unpaid</span>
          </div>

          <div className="px-3.5 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Regular</span>
            <span className="tabular mt-0.5 block font-display text-[16px] font-semibold text-[var(--text-primary)]">
              {formatCurrency(monthSummary.regularSalary)}
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">Attendance</span>
          </div>

          <div className="px-3.5 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--sem-violet-fg)" }}>
              Extras
            </span>
            <span className="tabular mt-0.5 block font-display text-[16px] font-semibold" style={{ color: "var(--sem-violet-fg)" }}>
              {formatCurrency(monthSummary.overtime + monthSummary.additionalPayments - monthSummary.deductions)}
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">Net adj.</span>
          </div>

          <div className="px-3.5 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--accent-ink)]">
              Accrued
            </span>
            <span className="tabular mt-0.5 block font-display text-[16px] font-semibold text-[var(--accent-ink)]">
              {formatCurrency(monthSummary.totalAccrued)}
            </span>
            <span className="text-[10.5px] text-[var(--text-muted)]">Total earned</span>
          </div>

          <div className="px-3.5 py-3">
            <span className="block text-[10px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
              Paid / Due
            </span>
            <div className="tabular mt-0.5 flex flex-wrap items-baseline gap-1 text-[13px] font-semibold">
              <span style={{ color: "var(--sem-emerald-fg)" }}>{formatCurrency(monthSummary.totalPaid)}</span>
              <span className="text-[var(--text-subtle)]">/</span>
              <span style={{ color: monthSummary.remainingAmount > 0 ? "var(--sem-rose-fg)" : "var(--text-muted)" }}>
                {formatCurrency(monthSummary.remainingAmount)}
              </span>
            </div>
            <span className="text-[10.5px] text-[var(--text-muted)]">
              {monthSummary.remainingAmount === 0 ? "Settled" : "Balance due"}
            </span>
          </div>
        </div>

        {/* Scrollable Content Body */}
        <div className="console-scroll flex-1 overflow-y-auto p-5 sm:p-6">
          {/* TAB 1: Daily Breakdown Table */}
          {activeTab === "daily" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                  Daily Attendance &amp; Accrual Ledger
                </h4>
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  Toggle Present ↔ Absent or Thursday Off ↔ Worked
                </span>
              </div>

              <div className="console-card overflow-hidden">
                <div className="console-table-wrap">
                  <table className="console-table text-[12px]">
                    <thead>
                      <tr>
                        <th>Date</th>
                        <th>Day</th>
                        <th>Attendance Status</th>
                        <th className="text-right">Monthly Rate</th>
                        <th className="text-right">Daily Wage</th>
                        <th className="text-right">Cost Added</th>
                        <th className="text-center">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {monthSummary.dailyBreakdown.map((day) => {
                        const isThu = day.isThursday;
                        return (
                          <tr key={day.date}>
                            <td className="tabular font-semibold text-[var(--text-primary)]">{day.date}</td>
                            <td>
                              <StatusPill
                                tone={isThu ? "amber" : "slate"}
                                label={day.dayOfWeek}
                                size="xs"
                              />
                            </td>
                            <td>
                              {day.status === "present" && <StatusPill tone="emerald" label="Present" size="xs" />}
                              {day.status === "thursday_worked" && <StatusPill tone="violet" label="Weekly Off Worked" size="xs" />}
                              {day.status === "thursday_off" && <StatusPill tone="amber" label="Thursday Weekly Off" size="xs" />}
                              {day.status === "absent" && <StatusPill tone="rose" label="Absent" size="xs" />}
                              {day.status === "half_day" && <StatusPill tone="amber" label="Half Day" size="xs" />}
                              {day.status === "not_joined" && (
                                <span className="text-[11.5px] text-[var(--text-subtle)]">Before Joining</span>
                              )}
                            </td>
                            <td className="tabular text-right text-[var(--text-secondary)]">
                              {day.status !== "not_joined" ? formatCurrency(day.monthlySalary) : "—"}
                            </td>
                            <td className="tabular text-right text-[var(--text-secondary)]">
                              {day.status !== "not_joined" ? formatCurrency(day.dailyWage) : "—"}
                            </td>
                            <td
                              className="tabular text-right font-semibold"
                              style={{ color: day.cost > 0 ? "var(--sem-emerald-fg)" : "var(--text-subtle)" }}
                            >
                              {formatCurrency(day.cost)}
                            </td>
                            <td className="text-center">
                              {day.status !== "not_joined" && (
                                isThu ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onToggleAttendance(
                                        worker.id,
                                        day.date,
                                        day.status === "thursday_worked" ? "thursday_off" : "thursday_worked"
                                      )
                                    }
                                    className="console-btn-secondary h-7 px-2 text-[11px]"
                                  >
                                    {day.status === "thursday_worked" ? "Set Off" : "Set Worked"}
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onToggleAttendance(
                                        worker.id,
                                        day.date,
                                        day.status === "present" ? "absent" : "present"
                                      )
                                    }
                                    className="console-btn-secondary h-7 px-2 text-[11px]"
                                  >
                                    {day.status === "present" ? "Mark Absent" : "Mark Present"}
                                  </button>
                                )
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: Salary Rates History */}
          {activeTab === "rates" && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                    Configured Salary History &amp; Effective Dates
                  </h4>
                  <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                    Historical calculations permanently respect the rate active during that timeframe.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenChangeSalary(worker)}
                  className="console-btn-primary h-8 px-3 text-[12px]"
                >
                  <FiPlus size={13} /> Add Salary Change
                </button>
              </div>

              <div className="console-card overflow-hidden">
                <div className="console-table-wrap">
                  <table className="console-table text-[12.5px]">
                    <thead>
                      <tr>
                        <th>Effective Date</th>
                        <th className="text-right">Monthly Salary</th>
                        <th className="text-right">Daily Wage (÷ 26)</th>
                        <th>Reason / Notes</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(worker.salaryHistory || []).map((h, idx) => (
                        <tr key={idx}>
                          <td className="tabular font-semibold text-[var(--text-primary)]">
                            <span className="inline-flex items-center gap-2">
                              <FiCalendar size={13} className="text-[var(--accent)]" />
                              {h.effectiveDate || worker.joiningDate || "Initial"}
                            </span>
                          </td>
                          <td className="tabular text-right font-semibold text-[var(--text-primary)]">
                            {formatCurrency(h.rate)}
                          </td>
                          <td className="tabular text-right font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                            {formatCurrency(Number(h.rate) / 26)}/day
                          </td>
                          <td className="text-[var(--text-muted)]">
                            {h.note || (idx === 0 ? "Baseline joining salary" : "Salary revision")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: Payments & Adjustments */}
          {activeTab === "payments" && (
            <div className="space-y-6">
              <div>
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <h4 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                    Overtime, Extra Work &amp; Deductions
                  </h4>
                  <button
                    type="button"
                    onClick={() => onOpenAddAdjustment(worker.id)}
                    className="console-btn-secondary h-7 px-2.5 text-[11.5px]"
                  >
                    <FiPlus size={12} /> Add Entry
                  </button>
                </div>

                {workerAdjs.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 p-6 text-center text-[12px] text-[var(--text-muted)]">
                    No overtime or extra payments recorded for {viewMonth}.
                  </div>
                ) : (
                  <div className="console-card overflow-hidden">
                    <div className="console-table-wrap">
                      <table className="console-table text-[12px]">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Type</th>
                            <th>Reason</th>
                            <th className="text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody>
                          {workerAdjs.map((adj) => (
                            <tr key={adj.id}>
                              <td className="tabular font-semibold text-[var(--text-primary)]">{adj.date}</td>
                              <td>
                                <StatusPill
                                  tone={adj.type === "overtime" ? "violet" : adj.type === "deduction" ? "rose" : "blue"}
                                  label={adj.type}
                                  size="xs"
                                />
                              </td>
                              <td className="text-[var(--text-secondary)]">{adj.reason}</td>
                              <td
                                className="tabular text-right font-semibold"
                                style={{ color: adj.type === "deduction" ? "var(--sem-rose-fg)" : "var(--sem-violet-fg)" }}
                              >
                                {adj.type === "deduction" ? "-" : "+"}
                                {formatCurrency(adj.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              <div>
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <h4 className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
                    Salary Payouts Made
                  </h4>
                  <button
                    type="button"
                    onClick={() => onOpenRecordPayment(worker.id)}
                    className="console-btn-primary h-7 px-2.5 text-[11.5px]"
                  >
                    <FiPlus size={12} /> Record Payment
                  </button>
                </div>

                {workerPayments.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 p-6 text-center text-[12px] text-[var(--text-muted)]">
                    No salary payouts recorded for {viewMonth}.
                  </div>
                ) : (
                  <div className="console-card overflow-hidden">
                    <div className="console-table-wrap">
                      <table className="console-table text-[12px]">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Mode</th>
                            <th>Reference / Notes</th>
                            <th className="text-right">Amount Paid</th>
                          </tr>
                        </thead>
                        <tbody>
                          {workerPayments.map((p) => (
                            <tr key={p.id}>
                              <td className="tabular font-semibold text-[var(--text-primary)]">{p.date}</td>
                              <td>
                                <StatusPill tone="emerald" label={p.paymentMode} size="xs" />
                              </td>
                              <td className="text-[var(--text-secondary)]">
                                {p.reference || p.notes || "Disbursement"}
                              </td>
                              <td className="tabular text-right font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                                {formatCurrency(p.amount)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-5 py-3.5 sm:px-6"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <div className="tabular text-[12px] text-[var(--text-muted)]">
            Total Accrued: <strong className="text-[var(--text-primary)]">{formatCurrency(monthSummary.totalAccrued)}</strong> · Balance Remaining:{" "}
            <strong style={{ color: monthSummary.remainingAmount > 0 ? "var(--sem-rose-fg)" : "var(--text-primary)" }}>
              {formatCurrency(monthSummary.remainingAmount)}
            </strong>
          </div>
          <button type="button" onClick={onClose} className="console-btn-secondary">
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
