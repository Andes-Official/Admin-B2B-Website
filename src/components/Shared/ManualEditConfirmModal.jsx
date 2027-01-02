import { useEffect } from "react";
import { createPortal } from "react-dom";
import { FiAlertCircle, FiAlertTriangle, FiArrowRight, FiInfo, FiLoader, FiX } from "react-icons/fi";

const TONE_STYLE = {
  danger: {
    bg: "var(--sem-rose-bg)",
    bd: "var(--sem-rose-bd)",
    fg: "var(--sem-rose-fg)",
    Icon: FiAlertCircle,
  },
  warn: {
    bg: "var(--sem-amber-bg)",
    bd: "var(--sem-amber-bd)",
    fg: "var(--sem-amber-fg)",
    Icon: FiAlertTriangle,
  },
  info: {
    bg: "var(--bg-surface-2)",
    bd: "var(--border-hairline)",
    fg: "var(--text-secondary)",
    Icon: FiInfo,
  },
};

export default function ManualEditConfirmModal({
  open,
  impact,
  saving = false,
  confirmLabel = "Confirm Manual Override",
  cancelLabel = "Go back & edit",
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape" && !saving) onCancel?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, saving, onCancel]);

  if (!open || !impact || typeof document === "undefined") return null;

  const isDanger = impact.severity === "danger";
  const hdrTone = isDanger ? TONE_STYLE.danger : impact.severity === "warn" ? TONE_STYLE.warn : TONE_STYLE.info;
  const HeaderIcon = hdrTone.Icon;
  const diffs = Array.isArray(impact.diffs) ? impact.diffs : [];
  const consequences = Array.isArray(impact.consequences) ? impact.consequences : [];

  return createPortal(
    <div
      role="alertdialog"
      aria-modal="true"
      aria-label={impact.title || "Confirm Manual Override"}
      className="fixed inset-0 z-[9600] flex items-center justify-center p-4 backdrop-blur-[3px]"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={() => { if (!saving) onCancel?.(); }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-lg)] console-font"
      >
        <div
          className="flex items-start justify-between gap-3 border-b px-5 py-4"
          style={{ backgroundColor: hdrTone.bg, borderColor: hdrTone.bd }}
        >
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-xl p-2" style={{ backgroundColor: "rgba(255,255,255,0.18)", color: hdrTone.fg }}>
              <HeaderIcon size={18} />
            </div>
            <div>
              <h2 className="font-display text-[16px] font-bold" style={{ color: hdrTone.fg }}>
                {impact.title || "Confirm Manual Override"}
              </h2>
              <p className="mt-0.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                {impact.headline}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={() => onCancel?.()}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
            aria-label="Close warning"
          >
            <FiX size={16} />
          </button>
        </div>

        <div className="max-h-[60vh] space-y-4 overflow-y-auto px-5 py-4">
          {diffs.length > 0 && (
            <section className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
              <div className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                What you are changing
              </div>
              <div className="space-y-1.5">
                {diffs.map((d, i) => (
                  <div key={`${d.label}-${i}`} className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                    <span className="font-medium text-[var(--text-secondary)]">{d.label}</span>
                    <span className="tabular flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                      <span className="text-[var(--text-muted)] line-through">{d.from}</span>
                      <FiArrowRight size={11} className="text-[var(--text-subtle)]" />
                      <span>{d.to}</span>
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          {consequences.length > 0 && (
            <section className="space-y-2">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                Consequences of this override
              </div>
              {consequences.map((c, i) => {
                const style = TONE_STYLE[c.tone] || TONE_STYLE.info;
                const Icon = style.Icon;
                return (
                  <div
                    key={`${c.title}-${i}`}
                    className="flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-[12px]"
                    style={{ backgroundColor: style.bg, borderColor: style.bd }}
                  >
                    <Icon size={14} className="mt-0.5 shrink-0" style={{ color: style.fg }} />
                    <div className="min-w-0">
                      <div className="font-semibold" style={{ color: style.fg }}>{c.title}</div>
                      <div className="mt-0.5 leading-relaxed text-[var(--text-secondary)]">{c.detail}</div>
                    </div>
                  </div>
                );
              })}
            </section>
          )}
        </div>

        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-5 py-3.5">
          <button
            type="button"
            disabled={saving}
            onClick={() => onCancel?.()}
            className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2 text-[12.5px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => onConfirm?.()}
            className="inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[12.5px] font-bold text-white transition-opacity disabled:opacity-60"
            style={{ backgroundColor: isDanger ? "#dc2626" : "#d97706" }}
          >
            {saving && <FiLoader size={13} className="animate-spin" />}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
