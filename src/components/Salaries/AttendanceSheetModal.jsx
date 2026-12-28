import { useState, useMemo } from "react";
import { FiX, FiCalendar, FiChevronLeft, FiChevronRight, FiCheckCircle, FiClock } from "react-icons/fi";
import { isThursday, getDayOfWeekName, resolveAttendanceStatus, calculateDailyCost, formatCurrency } from "../../utils/salaryEngine";
import { StatusPill } from "../ui";

export default function AttendanceSheetModal({
  isOpen,
  onClose,
  workers = [],
  attendanceMap = new Map(),
  onSaveAttendance,
}) {
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [submitting, setSubmitting] = useState(false);
  const [successToast, setSuccessToast] = useState("");

  const isThu = useMemo(() => isThursday(selectedDate), [selectedDate]);
  const dayName = useMemo(() => getDayOfWeekName(selectedDate), [selectedDate]);

  if (!isOpen) return null;

  const handlePrevDay = () => {
    const d = new Date(selectedDate);
    d.setDate(d.getDate() - 1);
    setSelectedDate(d.toISOString().slice(0, 10));
  };

  const handleNextDay = () => {
    const d = new Date(selectedDate);
    d.setDate(d.getDate() + 1);
    setSelectedDate(d.toISOString().slice(0, 10));
  };

  const handleStatusChange = async (workerId, newStatus) => {
    try {
      await onSaveAttendance(workerId, selectedDate, newStatus);
      setSuccessToast(`Saved status for ${selectedDate}`);
      setTimeout(() => setSuccessToast(""), 2000);
    } catch (err) {
      console.error("Failed to update attendance:", err);
    }
  };

  const handleMarkAllDefault = async () => {
    setSubmitting(true);
    try {
      const records = workers.map((w) => ({
        workerId: w.id,
        date: selectedDate,
        status: isThu ? "thursday_off" : "present",
      }));
      for (const r of records) {
        await onSaveAttendance(r.workerId, r.date, r.status);
      }
      setSuccessToast(`Reset all workers to default for ${selectedDate}`);
      setTimeout(() => setSuccessToast(""), 2500);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 backdrop-blur-[3px]"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="console-surface-sheen flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
          color: "var(--text-primary)",
        }}
      >
        {/* Header */}
        <div
          className="flex shrink-0 items-center justify-between border-b px-5 py-4"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <div className="flex items-center gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
              style={{
                backgroundColor: "var(--accent-soft)",
                color: "var(--accent-ink)",
                borderColor: "var(--accent-border)",
              }}
            >
              <FiCalendar size={17} />
            </div>
            <div>
              <h3 className="font-display text-[15px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                Daily Attendance Sheet
              </h3>
              <p className="text-[12px] text-[var(--text-muted)]">
                Mark exceptions for absent workers or Thursday worked shifts
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close attendance sheet"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <FiX size={17} />
          </button>
        </div>

        {/* Date Selector & Banner */}
        <div
          className="flex shrink-0 flex-col items-center justify-between gap-3 border-b px-5 py-3 sm:flex-row"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface)",
          }}
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handlePrevDay}
              className="console-btn-secondary h-8 w-8 p-0"
              title="Previous Day"
            >
              <FiChevronLeft size={15} />
            </button>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="console-input tabular h-8 w-auto py-0 px-2.5 text-[12.5px] font-semibold"
            />
            <button
              type="button"
              onClick={handleNextDay}
              className="console-btn-secondary h-8 w-8 p-0"
              title="Next Day"
            >
              <FiChevronRight size={15} />
            </button>
            <span className="ml-1 text-[12px] font-semibold text-[var(--text-muted)]">
              ({dayName})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isThu ? (
              <StatusPill tone="amber" label="Thursday: Weekly Off" size="xs" />
            ) : (
              <StatusPill tone="emerald" label="Normal Working Day" size="xs" />
            )}

            <button
              type="button"
              onClick={handleMarkAllDefault}
              disabled={submitting}
              className="console-btn-secondary h-7 px-2.5 text-[11.5px]"
            >
              {isThu ? "Reset All Weekly Off" : "Reset All Present"}
            </button>
          </div>
        </div>

        {successToast && (
          <div
            className="flex shrink-0 items-center justify-between border-b px-5 py-2 text-[12px] font-semibold"
            style={{
              backgroundColor: "var(--sem-emerald-bg)",
              borderColor: "var(--sem-emerald-bd)",
              color: "var(--sem-emerald-fg)",
            }}
          >
            <span className="inline-flex items-center gap-1.5">
              <FiCheckCircle size={13} /> {successToast}
            </span>
          </div>
        )}

        {/* Worker Attendance List */}
        <div className="console-scroll flex-1 divide-y divide-[var(--border-hairline)] overflow-y-auto px-2 py-1">
          {workers.filter((w) => w.status !== "inactive").map((worker) => {
            const attRecord = attendanceMap.get(`${worker.id}_${selectedDate}`);
            const status = resolveAttendanceStatus(worker, selectedDate, attRecord);
            const dailyCostInfo = calculateDailyCost(worker, selectedDate, attRecord);

            return (
              <div
                key={worker.id}
                className="flex flex-col justify-between gap-3 rounded-xl px-3.5 py-3 transition-colors hover:bg-[var(--bg-surface-hover)] sm:flex-row sm:items-center"
              >
                <div className="flex items-center gap-3">
                  <div
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border text-[12px] font-semibold"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      color: "var(--accent-ink)",
                      borderColor: "var(--accent-border)",
                    }}
                  >
                    {worker.name.charAt(0)}
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-[var(--text-primary)]">{worker.name}</span>
                      <StatusPill tone="slate" label={worker.role || "Worker"} size="xs" />
                    </div>
                    <div className="tabular mt-0.5 flex items-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                      <span>Daily Wage: <strong className="text-[var(--text-secondary)]">{formatCurrency(dailyCostInfo.dailyWage)}</strong></span>
                      <span>·</span>
                      <span>
                        Today:{" "}
                        <strong style={{ color: dailyCostInfo.cost > 0 ? "var(--sem-emerald-fg)" : "var(--text-muted)" }}>
                          {formatCurrency(dailyCostInfo.cost)}
                        </strong>
                      </span>
                    </div>
                  </div>
                </div>

                {/* Status Toggles */}
                <div className="flex items-center gap-1.5 self-end sm:self-center">
                  {isThu ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(worker.id, "thursday_off")}
                        className="rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition-all"
                        style={
                          status === "thursday_off"
                            ? {
                                backgroundColor: "var(--sem-amber-bg)",
                                borderColor: "var(--sem-amber-bd)",
                                color: "var(--sem-amber-fg)",
                              }
                            : {
                                backgroundColor: "var(--bg-surface-2)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--text-secondary)",
                              }
                        }
                      >
                        Weekly Off (₹0)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(worker.id, "thursday_worked")}
                        className="rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition-all"
                        style={
                          status === "thursday_worked"
                            ? {
                                backgroundColor: "var(--sem-violet-bg)",
                                borderColor: "var(--sem-violet-bd)",
                                color: "var(--sem-violet-fg)",
                              }
                            : {
                                backgroundColor: "var(--bg-surface-2)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--text-secondary)",
                              }
                        }
                      >
                        Worked (+Wage)
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(worker.id, "present")}
                        className="rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition-all"
                        style={
                          status === "present"
                            ? {
                                backgroundColor: "var(--sem-emerald-bg)",
                                borderColor: "var(--sem-emerald-bd)",
                                color: "var(--sem-emerald-fg)",
                              }
                            : {
                                backgroundColor: "var(--bg-surface-2)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--text-secondary)",
                              }
                        }
                      >
                        Present
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(worker.id, "half_day")}
                        className="rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition-all"
                        style={
                          status === "half_day"
                            ? {
                                backgroundColor: "var(--sem-amber-bg)",
                                borderColor: "var(--sem-amber-bd)",
                                color: "var(--sem-amber-fg)",
                              }
                            : {
                                backgroundColor: "var(--bg-surface-2)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--text-secondary)",
                              }
                        }
                      >
                        Half Day (½)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleStatusChange(worker.id, "absent")}
                        className="rounded-lg border px-2.5 py-1.5 text-[11.5px] font-semibold transition-all"
                        style={
                          status === "absent"
                            ? {
                                backgroundColor: "var(--sem-rose-bg)",
                                borderColor: "var(--sem-rose-bd)",
                                color: "var(--sem-rose-fg)",
                              }
                            : {
                                backgroundColor: "var(--bg-surface-2)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--text-secondary)",
                              }
                        }
                      >
                        Absent (₹0)
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div
          className="flex shrink-0 items-center justify-between border-t px-5 py-3.5"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <p className="inline-flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
            <FiClock size={12} />
            <span>
              Workers are <strong className="text-[var(--text-primary)]">Present by default</strong> on normal days and{" "}
              <strong className="text-[var(--text-primary)]">Weekly Off</strong> on Thursdays.
            </span>
          </p>
          <button type="button" onClick={onClose} className="console-btn-primary">
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
