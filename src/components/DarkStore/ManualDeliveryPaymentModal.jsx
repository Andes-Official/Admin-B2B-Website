import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { FiAlertTriangle, FiCheckCircle, FiCreditCard, FiShield, FiX } from "react-icons/fi";
import {
  DELIVERY_PAYMENT_OUTCOMES,
  STILL_DUE_REASON_PRESETS,
  validateManualDeliveryPaymentChoice,
} from "../../utils/manualDeliveryPayment";

function ManualDeliveryPaymentForm({
  orderLabel = "",
  customerName = "",
  bagCode = "",
  dueState = null,
  submitting = false,
  onClose,
  onConfirm,
}) {
  const [outcome, setOutcome] = useState("");
  const [dueReason, setDueReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !submitting) onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [submitting, onClose]);

  const due = Math.round(Number(dueState?.due || 0));
  const total = Math.round(Number(dueState?.total || due));
  const paid = Math.round(Number(dueState?.paid || 0));

  const submit = (e) => {
    e?.preventDefault?.();
    const check = validateManualDeliveryPaymentChoice({ outcome, dueReason, note }, dueState);
    if (!check.ok) {
      setError(check.error);
      return;
    }
    setError("");
    onConfirm?.({ outcome, dueReason: dueReason.trim(), note: note.trim() });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[9950] flex items-center justify-center p-4 backdrop-blur-[3px]"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={() => !submitting && onClose?.()}
    >
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="console-bento w-full max-w-lg space-y-4 rounded-2xl p-5 shadow-[var(--shadow-lg)]"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 font-display text-[15.5px] font-bold text-[var(--text-primary)]">
              <FiAlertTriangle style={{ color: "var(--sem-amber-fg)" }} />
              Confirm payment before marking {orderLabel} Delivered
            </h3>
            <p className="mt-1 text-[12px] text-[var(--text-muted)]">
              Releasing bag {bagCode || "—"} marks {customerName || orderLabel} as delivered. Confirm how ₹{due.toLocaleString("en-IN")} was handled first.
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={() => onClose?.()}
            className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)]"
            aria-label="Close"
          >
            <FiX size={16} />
          </button>
        </div>

        <div
          className="tabular grid grid-cols-3 gap-2 rounded-xl border p-3 text-[12px]"
          style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)" }}
        >
          <div>
            <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">Bill Total</div>
            <div className="text-[14px] font-bold text-[var(--text-primary)]">₹{total.toLocaleString("en-IN")}</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase text-[var(--text-muted)]">Paid</div>
            <div className="text-[14px] font-bold text-[var(--text-primary)]">₹{paid.toLocaleString("en-IN")}</div>
          </div>
          <div>
            <div className="text-[10px] font-semibold uppercase" style={{ color: "var(--sem-amber-fg)" }}>Unpaid Due</div>
            <div className="text-[14.5px] font-extrabold" style={{ color: "var(--sem-amber-fg)" }}>₹{due.toLocaleString("en-IN")}</div>
          </div>
        </div>

        {dueState?.isSubOrPass && (
          <div
            className="rounded-xl border px-3 py-2 text-[11.5px]"
            style={{ backgroundColor: "var(--sem-violet-bg)", borderColor: "var(--sem-violet-bd)", color: "var(--text-primary)" }}
          >
            This order is linked to a <b>Subscription / Andes Pass</b>. Double-check whether ₹{due.toLocaleString("en-IN")} is for uncovered items, delivery fee, or plan coverage.
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {DELIVERY_PAYMENT_OUTCOMES.map((opt) => {
            const active = outcome === opt.id;
            const Icon = opt.id === "still_due" ? FiAlertTriangle : opt.id === "employee_benefit" ? FiShield : opt.id === "online" ? FiCheckCircle : FiCreditCard;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => { setOutcome(opt.id); setError(""); }}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-[12px] font-semibold transition-colors ${
                  active
                    ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                    : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Icon size={14} className="shrink-0" />
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        {outcome === "still_due" && (
          <div className="space-y-2">
            <label className="block text-[11.5px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
              Reason for delivering unpaid (required)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {STILL_DUE_REASON_PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => { setDueReason(p); setError(""); }}
                  className={`rounded-full border px-2.5 py-1 text-[11px] font-medium ${
                    dueReason === p
                      ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            <input
              type="text"
              className="console-input w-full text-[12.5px]"
              value={dueReason}
              onChange={(e) => { setDueReason(e.target.value); setError(""); }}
              placeholder="Write the exact reason (logged in Activity Log)"
            />
          </div>
        )}

        {outcome && outcome !== "still_due" && (
          <input
            type="text"
            className="console-input w-full text-[12.5px]"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Optional note (UPI ref / confirmation)"
          />
        )}

        {error && (
          <p className="rounded-lg border px-3 py-2 text-[12px] font-semibold" style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}>
            {error}
          </p>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button type="button" disabled={submitting} onClick={() => onClose?.()} className="console-btn-secondary">
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !outcome || (outcome === "still_due" && dueReason.trim().length < 3)}
            className="console-btn-primary disabled:opacity-50"
          >
            {submitting ? "Saving…" : "Confirm & Mark Delivered"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function ManualDeliveryPaymentModal(props) {
  if (!props.open || typeof document === "undefined") return null;
  return createPortal(
    <ManualDeliveryPaymentForm
      key={`${props.orderLabel || ""}-${props.bagCode || ""}`}
      {...props}
    />,
    document.body
  );
}
