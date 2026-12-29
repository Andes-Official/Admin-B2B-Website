import { useEffect, useState } from "react";
import { FiAlertTriangle, FiArrowLeft, FiArrowRight, FiCheckSquare, FiShield, FiTrash2, FiX } from "react-icons/fi";
import { validateAuditReason } from "../../utils/deletionReports";

/**
 * Reusable 2-step confirmation modal for destructive or high-impact admin actions.
 * Step 1: Displays bulleted consequences and requires explicit acknowledgment.
 * Step 2: Optional audit reason + optional typed confirmation keyword (e.g. "DELETE").
 */
export default function DestructiveConfirmModal({
  open,
  title = "Confirm Action",
  subtitle = "2-step verification required",
  targetLabel = "",
  consequences = [],
  confirmLabel = "Confirm & Proceed",
  confirmKeyword = "DELETE",
  requireReason = false,
  showReasonInput = false,
  defaultReason = "",
  reasonLabel = "Audit Reason",
  reasonPlaceholder = "Why are you performing this action?",
  tone = "danger", // "danger" | "warning"
  onConfirm,
  onClose,
}) {
  const [step, setStep] = useState(1);
  const [acknowledged, setAcknowledged] = useState(false);
  const [reason, setReason] = useState(defaultReason || "");
  const [typedKeyword, setTypedKeyword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setAcknowledged(false);
    setReason(defaultReason || "");
    setTypedKeyword("");
    setBusy(false);
    setError("");
  }, [open, defaultReason, title, targetLabel]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape" && !busy) onClose?.();
    };

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;

  const isWarning = tone === "warning";
  const keywordRequired = Boolean(String(confirmKeyword || "").trim());
  const normalizedKeyword = String(confirmKeyword || "").trim().toUpperCase();
  const keywordMatches = !keywordRequired || typedKeyword.trim().toUpperCase() === normalizedKeyword;
  const reasonCheck = requireReason ? validateAuditReason(reason) : { valid: true, error: "" };
  const reasonValid = reasonCheck.valid;
  const needsStep2 = keywordRequired || requireReason || showReasonInput;

  const handleFinalConfirm = async () => {
    if (!acknowledged) return;
    if (requireReason && !reasonCheck.valid) {
      setError(reasonCheck.error || "Please enter a clear audit reason.");
      return;
    }
    if (keywordRequired && !keywordMatches) {
      setError(`Type "${normalizedKeyword}" to confirm.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onConfirm?.(reason.trim());
      onClose?.();
    } catch (err) {
      setError(err?.message || "Action failed. Check your permissions and try again.");
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center p-4 backdrop-blur-sm"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={() => !busy && onClose?.()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="w-full max-w-md overflow-hidden rounded-2xl border"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={
            isWarning
              ? { borderColor: "var(--sem-amber-bd)", backgroundColor: "var(--sem-amber-bg)" }
              : { borderColor: "var(--sem-rose-bd)", backgroundColor: "var(--sem-rose-bg)" }
          }
        >
          <div className="flex items-start gap-2.5">
            <span
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border"
              style={
                isWarning
                  ? { backgroundColor: "var(--bg-surface)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                  : { backgroundColor: "var(--bg-surface)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
              }
            >
              {isWarning ? <FiShield size={16} /> : <FiAlertTriangle size={16} />}
            </span>
            <div>
              <h3 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>{title}</h3>
              <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                {subtitle} · Step {step} of {needsStep2 ? 2 : 1}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() => onClose?.()}
            aria-label="Close"
            className="rounded-lg p-1 transition-colors hover:bg-[var(--bg-hover)] disabled:opacity-40"
            style={{ color: "var(--text-muted)" }}
          >
            <FiX size={16} />
          </button>
        </div>

        <div className="space-y-4 p-5 text-xs">
          {targetLabel && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-bold text-slate-800">
              Target: <span className="font-mono text-slate-950">{targetLabel}</span>
            </div>
          )}

          {step === 1 ? (
            <>
              {consequences.length > 0 && (
                <div
                  className={`rounded-xl border p-3.5 ${
                    isWarning ? "border-amber-200 bg-amber-50/60 text-amber-950" : "border-red-200 bg-red-50/60 text-red-950"
                  }`}
                >
                  <div className="mb-1.5 text-[11px] font-extrabold uppercase tracking-wider">
                    What happens if you proceed:
                  </div>
                  <ul className="list-disc space-y-1 pl-4 text-[11.5px] leading-relaxed">
                    {consequences.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}

              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 bg-white p-3 font-semibold text-slate-800 hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-[#1390f1]"
                />
                <span>I understand these consequences and want to continue.</span>
              </label>

              {error && <p className="rounded-lg bg-red-50 px-3 py-2 font-semibold text-red-700">{error}</p>}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => onClose?.()}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600 hover:bg-slate-50"
                >
                  Cancel
                </button>
                {needsStep2 ? (
                  <button
                    type="button"
                    disabled={!acknowledged}
                    onClick={() => {
                      setError("");
                      setStep(2);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40 ${
                      isWarning ? "bg-amber-700 hover:bg-amber-800" : "bg-red-600 hover:bg-red-700"
                    }`}
                  >
                    Continue (1/2) <FiArrowRight size={13} />
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!acknowledged || busy}
                    onClick={handleFinalConfirm}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40 ${
                      isWarning ? "bg-amber-700 hover:bg-amber-800" : "bg-red-600 hover:bg-red-700"
                    }`}
                  >
                    <FiCheckSquare size={13} /> {busy ? "Working..." : confirmLabel}
                  </button>
                )}
              </div>
            </>
          ) : (
            <>
              {(requireReason || showReasonInput) && (
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    {reasonLabel} {requireReason ? "*" : "(optional)"}
                  </label>
                  <input
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={reasonPlaceholder}
                    disabled={busy}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-red-500"
                  />
                </div>
              )}

              {keywordRequired && (
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Type <span className="font-mono font-black text-red-700">{normalizedKeyword}</span> to permanently confirm
                  </label>
                  <input
                    autoFocus
                    value={typedKeyword}
                    onChange={(e) => setTypedKeyword(e.target.value)}
                    placeholder={normalizedKeyword}
                    disabled={busy}
                    className="w-full rounded-xl border border-red-200 bg-red-50/30 px-3 py-2 font-mono text-xs font-extrabold uppercase tracking-wider text-slate-900 outline-none focus:border-red-600"
                  />
                </div>
              )}

              {error && <p className="rounded-lg bg-red-50 px-3 py-2 font-semibold text-red-700">{error}</p>}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setError("");
                    setStep(1);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                >
                  <FiArrowLeft size={13} /> Back
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onClose?.()}
                    className="rounded-xl border border-slate-200 px-3.5 py-2 font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy || !reasonValid || !keywordMatches}
                    onClick={handleFinalConfirm}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 font-bold text-white disabled:cursor-not-allowed disabled:opacity-40 ${
                      isWarning ? "bg-amber-700 hover:bg-amber-800" : "bg-red-600 hover:bg-red-700"
                    }`}
                  >
                    {!isWarning && <FiTrash2 size={13} />}
                    {busy ? "Processing..." : `${confirmLabel} (2/2)`}
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
