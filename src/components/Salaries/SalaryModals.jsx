import { useState, useEffect } from "react";
import { FiX, FiUser, FiPlus, FiCreditCard } from "react-icons/fi";
import { FaIndianRupeeSign } from "react-icons/fa6";
import { getDailyWage, getPeriodKey, getPeriodOptions } from "../../utils/salaryEngine";

const ROLES = [
  "Manager",
  "Ironing",
  "Pickup & Delivery",
  "Tagging",
  "Processing",
  "Washing",
  "Dry Cleaning",
  "Helper",
  "Driver",
];

function ModalShell({ icon: Icon, iconTone = "blue", title, subtitle, onClose, children }) {
  const toneMap = {
    blue: { bg: "var(--accent-soft)", fg: "var(--accent-ink)", bd: "var(--accent-border)" },
    emerald: { bg: "var(--sem-emerald-bg)", fg: "var(--sem-emerald-fg)", bd: "var(--sem-emerald-bd)" },
    violet: { bg: "var(--sem-violet-bg)", fg: "var(--sem-violet-fg)", bd: "var(--sem-violet-bd)" },
  };
  const t = toneMap[iconTone] || toneMap.blue;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 backdrop-blur-[3px]"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="console-surface-sheen w-full max-w-md overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
          color: "var(--text-primary)",
        }}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border"
              style={{ backgroundColor: t.bg, color: t.fg, borderColor: t.bd }}
            >
              <Icon size={16} />
            </div>
            <div className="min-w-0">
              <h3 className="truncate font-display text-[15px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                {title}
              </h3>
              {subtitle && (
                <p className="truncate text-[12px] text-[var(--text-muted)]">{subtitle}</p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-transparent text-[var(--text-muted)] transition-colors hover:border-[var(--border-hairline)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <FiX size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const fieldLabelCls =
  "mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]";

/* ─── 1. Add / Edit Worker Modal ─── */
export function AddEditWorkerModal({ isOpen, onClose, onSave, worker }) {
  const [name, setName] = useState("");
  const [role, setRole] = useState("Ironing");
  const [customRole, setCustomRole] = useState("");
  const [monthlySalary, setMonthlySalary] = useState("");
  const [joiningDate, setJoiningDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [phone, setPhone] = useState("");
  const [status, setStatus] = useState("active");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (worker) {
      setName(worker.name || "");
      if (ROLES.includes(worker.role)) {
        setRole(worker.role);
        setCustomRole("");
      } else {
        setRole("Other");
        setCustomRole(worker.role || "");
      }
      setMonthlySalary(worker.currentMonthlySalary ? String(worker.currentMonthlySalary) : "");
      setJoiningDate(worker.joiningDate || new Date().toISOString().slice(0, 10));
      setPhone(worker.phone || "");
      setStatus(worker.status || "active");
    } else {
      setName("");
      setRole("Ironing");
      setCustomRole("");
      setMonthlySalary("");
      setJoiningDate(new Date().toISOString().slice(0, 10));
      setPhone("");
      setStatus("active");
    }
    setError("");
  }, [worker, isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Worker name is required");
      return;
    }
    const salaryNum = Number(monthlySalary);
    if (!salaryNum || salaryNum <= 0) {
      setError("Please enter a valid monthly salary (e.g. ₹25,000)");
      return;
    }

    try {
      setSubmitting(true);
      await onSave({
        id: worker?.id,
        name: name.trim(),
        role: role === "Other" ? customRole.trim() || "Staff" : role,
        currentMonthlySalary: salaryNum,
        joiningDate,
        phone: phone.trim(),
        status,
        salaryHistory: worker?.salaryHistory,
      });
      onClose();
    } catch (err) {
      setError(err.message || "Failed to save worker");
    } finally {
      setSubmitting(false);
    }
  };

  const calculatedDaily = monthlySalary ? (Number(monthlySalary) / 26).toFixed(2) : "0.00";

  return (
    <ModalShell
      icon={FiUser}
      iconTone="blue"
      title={worker ? "Edit Worker" : "Add New Worker"}
      subtitle="Configure worker details and salary baseline"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {error && (
          <div
            className="rounded-lg border px-3 py-2.5 text-[12px] font-medium"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {error}
          </div>
        )}

        <div>
          <label className={fieldLabelCls}>Worker Name *</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Ramesh Kumar"
            className="console-input"
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={fieldLabelCls}>Role / Department *</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="console-input"
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
              <option value="Other">Other / Custom</option>
            </select>
          </div>

          <div>
            <label className={fieldLabelCls}>Joining Date *</label>
            <input
              type="date"
              required
              value={joiningDate}
              onChange={(e) => setJoiningDate(e.target.value)}
              className="console-input tabular"
            />
          </div>
        </div>

        {role === "Other" && (
          <div>
            <label className={fieldLabelCls}>Custom Role Name</label>
            <input
              type="text"
              value={customRole}
              onChange={(e) => setCustomRole(e.target.value)}
              placeholder="Enter job role"
              className="console-input"
            />
          </div>
        )}

        <div>
          <label className={fieldLabelCls}>Monthly Salary (₹) *</label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-[var(--text-muted)]">
              ₹
            </span>
            <input
              type="number"
              required
              min="1000"
              step="100"
              value={monthlySalary}
              onChange={(e) => setMonthlySalary(e.target.value)}
              placeholder="e.g. 25000"
              className="console-input tabular pl-7 font-semibold"
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11.5px] text-[var(--text-muted)]">
            <span>Standard Daily Wage (÷ 26):</span>
            <span className="tabular font-semibold text-[var(--accent-ink)]">₹{calculatedDaily} / day</span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={fieldLabelCls}>Phone Number (Optional)</label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit number"
              className="console-input tabular"
            />
          </div>

          <div>
            <label className={fieldLabelCls}>Status</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="console-input"
            >
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
        </div>

        <div
          className="rounded-lg border px-3 py-2.5 text-[11.5px] leading-relaxed"
          style={{
            backgroundColor: "var(--sem-amber-bg)",
            borderColor: "var(--sem-amber-bd)",
            color: "var(--sem-amber-fg)",
          }}
        >
          <span className="font-semibold">Note:</span> Weekly Off is fixed on <strong>Thursday</strong> for all workers. Daily wages accumulate automatically on working days.
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
          <button type="button" onClick={onClose} className="console-btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={submitting} className="console-btn-primary">
            {submitting ? "Saving..." : worker ? "Update Worker" : "Add Worker"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ─── 2. Change Salary Rate Modal (with Effective Date) ─── */
export function ChangeSalaryModal({ isOpen, onClose, onSave, worker }) {
  const [newSalary, setNewSalary] = useState("");
  const [effectiveDate, setEffectiveDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (worker) {
      setNewSalary(worker.currentMonthlySalary ? String(worker.currentMonthlySalary) : "");
      setEffectiveDate(new Date().toISOString().slice(0, 10));
      setNote("");
    }
    setError("");
  }, [worker, isOpen]);

  if (!isOpen || !worker) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    const salaryNum = Number(newSalary);
    if (!salaryNum || salaryNum <= 0) {
      setError("Please enter a valid monthly salary");
      return;
    }
    if (!effectiveDate) {
      setError("Effective date is required");
      return;
    }

    try {
      setSubmitting(true);
      await onSave(worker.id, salaryNum, effectiveDate, note.trim());
      onClose();
    } catch (err) {
      setError(err.message || "Failed to update salary");
    } finally {
      setSubmitting(false);
    }
  };

  const oldDaily = (Number(worker.currentMonthlySalary || 0) / 26).toFixed(2);
  const newDaily = newSalary ? (Number(newSalary) / 26).toFixed(2) : "0.00";

  return (
    <ModalShell
      icon={FaIndianRupeeSign}
      iconTone="emerald"
      title="Change Salary Rate"
      subtitle={`${worker.name} · ${worker.role}`}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {error && (
          <div
            className="rounded-lg border px-3 py-2.5 text-[12px] font-medium"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {error}
          </div>
        )}

        <div
          className="flex items-center justify-between rounded-lg border px-3.5 py-2.5 text-[12px]"
          style={{
            backgroundColor: "var(--bg-surface-2)",
            borderColor: "var(--border-hairline)",
          }}
        >
          <div>
            <span className="block text-[11px] text-[var(--text-muted)]">Current Salary</span>
            <span className="tabular text-[14px] font-semibold text-[var(--text-primary)]">
              ₹{Number(worker.currentMonthlySalary || 0).toLocaleString("en-IN")}
            </span>
          </div>
          <div className="text-right">
            <span className="block text-[11px] text-[var(--text-muted)]">Current Daily</span>
            <span className="tabular font-semibold text-[var(--text-secondary)]">₹{oldDaily}</span>
          </div>
        </div>

        <div>
          <label className={fieldLabelCls}>New Monthly Salary (₹) *</label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-[var(--text-muted)]">
              ₹
            </span>
            <input
              type="number"
              required
              min="1000"
              step="100"
              value={newSalary}
              onChange={(e) => setNewSalary(e.target.value)}
              placeholder="e.g. 27000"
              className="console-input tabular pl-7 font-semibold"
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11.5px] text-[var(--text-muted)]">
            <span>New Daily Wage (÷ 26):</span>
            <span className="tabular font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
              ₹{newDaily} / day
            </span>
          </div>
        </div>

        <div>
          <label className={fieldLabelCls}>Effective Date *</label>
          <input
            type="date"
            required
            value={effectiveDate}
            onChange={(e) => setEffectiveDate(e.target.value)}
            className="console-input tabular"
          />
          <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">
            All dates prior to {effectiveDate} retain their previous salary calculations.
          </p>
        </div>

        <div>
          <label className={fieldLabelCls}>Reason / Notes (Optional)</label>
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Performance appraisal / role expansion"
            className="console-input"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
          <button type="button" onClick={onClose} className="console-btn-secondary">
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="console-btn-primary"
            style={{ backgroundColor: "#059669" }}
          >
            {submitting ? "Applying..." : "Apply Salary Change"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ─── 3. Add Overtime / Extra Work / Deduction Modal ─── */
export function AddAdjustmentModal({ isOpen, onClose, onSave, workers, defaultWorkerId = "" }) {
  const [workerId, setWorkerId] = useState(defaultWorkerId);
  const [type, setType] = useState("overtime");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setWorkerId(defaultWorkerId || workers[0]?.id || "");
    setType("overtime");
    setAmount("");
    setDate(new Date().toISOString().slice(0, 10));
    setReason("");
    setNotes("");
    setError("");
  }, [isOpen, defaultWorkerId, workers]);

  if (!isOpen) return null;

  const selectedWorker = workers.find((w) => w.id === workerId);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!workerId) {
      setError("Please select a worker");
      return;
    }
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      setError("Please enter a valid amount");
      return;
    }

    try {
      setSubmitting(true);
      await onSave({
        workerId,
        workerName: selectedWorker?.name || "",
        type,
        amount: amt,
        date,
        reason: reason.trim(),
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err.message || "Failed to add entry");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      icon={FiPlus}
      iconTone="violet"
      title="Add Adjustment"
      subtitle="Record overtime, extra payments, or deductions"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {error && (
          <div
            className="rounded-lg border px-3 py-2.5 text-[12px] font-medium"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {error}
          </div>
        )}

        <div>
          <label className={fieldLabelCls}>Worker *</label>
          <select
            value={workerId}
            onChange={(e) => setWorkerId(e.target.value)}
            className="console-input"
          >
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.role})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={fieldLabelCls}>Type *</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className="console-input"
            >
              <option value="overtime">Overtime (+)</option>
              <option value="additional_payment">Extra Work (+)</option>
              <option value="deduction">Deduction (-)</option>
            </select>
          </div>

          <div>
            <label className={fieldLabelCls}>Date *</label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="console-input tabular"
            />
          </div>
        </div>

        <div>
          <label className={fieldLabelCls}>Amount (₹) *</label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-[var(--text-muted)]">
              ₹
            </span>
            <input
              type="number"
              required
              min="1"
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 500"
              className="console-input tabular pl-7 font-semibold"
            />
          </div>
        </div>

        <div>
          <label className={fieldLabelCls}>Reason *</label>
          <input
            type="text"
            required
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Thursday overtime (3 hours) / Sunday urgent shift"
            className="console-input"
          />
        </div>

        <div>
          <label className={fieldLabelCls}>Notes (Optional)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Internal operational notes"
            className="console-input"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
          <button type="button" onClick={onClose} className="console-btn-secondary">
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="console-btn-primary"
            style={{ backgroundColor: "#7c3aed" }}
          >
            {submitting ? "Saving..." : "Add Entry"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ─── 4. Record Payment Modal ─── */
export function RecordPaymentModal({ isOpen, onClose, onSave, workers, defaultWorkerId = "", selectedMonth = "" }) {
  const [workerId, setWorkerId] = useState(defaultWorkerId);
  const [month, setMonth] = useState(selectedMonth || getPeriodKey(new Date().toISOString().slice(0, 10)));
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [paymentMode, setPaymentMode] = useState("UPI");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setWorkerId(defaultWorkerId || workers[0]?.id || "");
    setMonth(selectedMonth || getPeriodKey(new Date().toISOString().slice(0, 10)));
    setAmount("");
    setDate(new Date().toISOString().slice(0, 10));
    setPaymentMode("UPI");
    setReference("");
    setNotes("");
    setError("");
  }, [isOpen, defaultWorkerId, selectedMonth, workers]);

  if (!isOpen) return null;

  const selectedWorker = workers.find((w) => w.id === workerId);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!workerId) {
      setError("Please select a worker");
      return;
    }
    const amt = Number(amount);
    if (!amt || amt <= 0) {
      setError("Please enter a valid amount");
      return;
    }

    try {
      setSubmitting(true);
      await onSave({
        workerId,
        workerName: selectedWorker?.name || "",
        month,
        amount: amt,
        date,
        paymentMode,
        reference: reference.trim(),
        notes: notes.trim(),
      });
      onClose();
    } catch (err) {
      setError(err.message || "Failed to record payment");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ModalShell
      icon={FiCreditCard}
      iconTone="blue"
      title="Record Salary Payment"
      subtitle="Track salary disbursement to worker"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="space-y-4 p-5">
        {error && (
          <div
            className="rounded-lg border px-3 py-2.5 text-[12px] font-medium"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {error}
          </div>
        )}

        <div>
          <label className={fieldLabelCls}>Worker *</label>
          <select
            value={workerId}
            onChange={(e) => setWorkerId(e.target.value)}
            className="console-input"
          >
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name} ({w.role})
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={fieldLabelCls}>Salary Month *</label>
            <select
              required
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="console-input tabular"
            >
              {getPeriodOptions(12).map((opt) => (
                <option key={opt.key || opt.value || opt} value={opt.key || opt.value || opt}>
                  {opt.label || opt.key || opt}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className={fieldLabelCls}>Payment Date *</label>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="console-input tabular"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={fieldLabelCls}>Amount (₹) *</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] font-semibold text-[var(--text-muted)]">
                ₹
              </span>
              <input
                type="number"
                required
                min="1"
                step="1"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="e.g. 15000"
                className="console-input tabular pl-7 font-semibold"
              />
            </div>
          </div>

          <div>
            <label className={fieldLabelCls}>Payment Mode *</label>
            <select
              value={paymentMode}
              onChange={(e) => setPaymentMode(e.target.value)}
              className="console-input"
            >
              <option value="UPI">UPI / GPay</option>
              <option value="Bank Transfer">Bank Transfer (NEFT/IMPS)</option>
              <option value="Cash">Cash</option>
              <option value="Cheque">Cheque</option>
            </select>
          </div>
        </div>

        <div>
          <label className={fieldLabelCls}>Reference / Transaction ID</label>
          <input
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. UPI Ref: 3291829102"
            className="console-input"
          />
        </div>

        <div>
          <label className={fieldLabelCls}>Notes (Optional)</label>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="e.g. Advance paid on 1st of month"
            className="console-input"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border-hairline)] pt-3.5">
          <button type="button" onClick={onClose} className="console-btn-secondary">
            Cancel
          </button>
          <button type="submit" disabled={submitting} className="console-btn-primary">
            {submitting ? "Saving..." : "Record Payment"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
