import { useEffect, useState } from "react";
import { AlertTriangle, Eye, EyeOff, Lock, X } from "lucide-react";
import { useAnimatedMount } from "../../hooks/useAnimatedMount";

export default function DangerZoneModal({
  open,
  onClose,
  title = "Confirm critical action",
  warning = "This action is logged to the audit trail and may be irreversible.",
  confirmPhrase = "CONFIRM",
  requireReason = true,
  minReasonLength = 15,
  requirePassword = true,
  confirmLabel = "Confirm",
  onConfirm,
  busy = false,
  error = "",
}) {
  const [phrase, setPhrase] = useState("");
  const [reason, setReason] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    setPhrase("");
    setReason("");
    setPassword("");
    setShowPassword(false);

    const onKeyDown = (e) => {
      if (e.key === "Escape" && !busy) onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, busy, onClose]);

  const expectedPhrase = String(confirmPhrase || "").trim();
  const phraseMatch = !expectedPhrase || phrase.trim() === expectedPhrase;
  const reasonTrimmed = reason.trim();
  const reasonOk = !requireReason || reasonTrimmed.length >= minReasonLength;
  const passwordOk = !requirePassword || password.length > 0;
  const canSubmit = phraseMatch && reasonOk && passwordOk && !busy;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canSubmit) return;
    await onConfirm?.({ reason: reasonTrimmed, password });
  };

  const { mounted, visible } = useAnimatedMount(open, 200);

  if (!mounted) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] flex items-center justify-center p-4 ${visible ? "" : "pointer-events-none"}`}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="danger-zone-title"
    >
      <div
        onClick={() => !busy && onClose?.()}
        className="fixed inset-0 bg-[var(--bg-overlay)] backdrop-blur-[3px]"
        style={{
          opacity: visible ? 1 : 0,
          transition: "opacity 160ms cubic-bezier(0.22, 0.8, 0.2, 1)",
        }}
        aria-hidden="true"
      />
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
        style={{
          opacity: visible ? 1 : 0,
          transform: visible ? "scale(1) translate3d(0, 0, 0)" : "scale(0.96) translate3d(0, 8px, 0)",
          transition: "opacity 180ms cubic-bezier(0.22, 0.8, 0.2, 1), transform 180ms cubic-bezier(0.22, 0.8, 0.2, 1)",
          willChange: "opacity, transform",
        }}
      >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <AlertTriangle size={17} />
                </span>
                <div>
                  <h3 id="danger-zone-title" className="font-display text-[15px] font-bold text-[var(--text-primary)]">
                    {title}
                  </h3>
                  <p className="text-[11.5px] font-medium text-[var(--text-muted)]">
                    Verification required
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => onClose?.()}
                aria-label="Close modal"
                className="rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)] disabled:opacity-40"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 p-5 text-[12.5px]">
              <div
                className="rounded-xl border px-3.5 py-2.5 text-[12px] font-medium leading-relaxed"
                style={{
                  backgroundColor: "var(--sem-rose-bg)",
                  borderColor: "var(--sem-rose-bd)",
                  color: "var(--sem-rose-fg)",
                }}
              >
                {warning}
              </div>

              {expectedPhrase && (
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    Type <code className="rounded bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[11.5px] font-bold text-[var(--text-primary)]">{expectedPhrase}</code> to confirm
                  </label>
                  <input
                    type="text"
                    value={phrase}
                    onChange={(e) => setPhrase(e.target.value)}
                    placeholder={expectedPhrase}
                    autoComplete="off"
                    className="console-input font-mono"
                    required
                  />
                </div>
              )}

              {requireReason && (
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                      Audit Reason
                    </label>
                    <span
                      className={`tabular text-[11px] font-semibold ${
                        reasonOk ? "text-emerald-600 dark:text-emerald-400" : "text-[var(--text-subtle)]"
                      }`}
                    >
                      {reasonTrimmed.length}/{minReasonLength} chars
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={`Explain why (at least ${minReasonLength} characters)…`}
                    className="console-input resize-none"
                    required
                  />
                </div>
              )}

              {requirePassword && (
                <div>
                  <label className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                    <Lock size={11} /> Admin Password
                  </label>
                  <div className="relative">
                    <input
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      autoComplete="current-password"
                      className="console-input pr-9"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div
                  className="rounded-xl border px-3 py-2 text-[12px] font-semibold"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onClose?.()}
                  className="console-btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="console-btn-danger"
                >
                  {busy ? "Processing…" : confirmLabel}
                </button>
              </div>
            </form>
      </div>
    </div>
  );
}
