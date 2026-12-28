import { useState } from "react";
import {
  FiAlertCircle,
  FiAlertTriangle,
  FiCheck,
  FiCheckCircle,
  FiChevronDown,
  FiChevronUp,
  FiCopy,
  FiInfo,
  FiX,
} from "react-icons/fi";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";

const SEVERITY_META = {
  error: {
    Icon: FiAlertCircle,
    dot: "#f43f5e",
    iconColor: "#fb7185",
    codeBg: "rgba(244, 63, 94, 0.14)",
    codeColor: "#fb7185",
    border: "rgba(244, 63, 94, 0.35)",
  },
  warn: {
    Icon: FiAlertTriangle,
    dot: "#f59e0b",
    iconColor: "#fbbf24",
    codeBg: "rgba(245, 158, 11, 0.14)",
    codeColor: "#fbbf24",
    border: "rgba(245, 158, 11, 0.35)",
  },
  success: {
    Icon: FiCheckCircle,
    dot: "#10b981",
    iconColor: "#34d399",
    codeBg: "rgba(16, 185, 129, 0.14)",
    codeColor: "#34d399",
    border: "rgba(16, 185, 129, 0.30)",
  },
  info: {
    Icon: FiInfo,
    dot: "#1390f1",
    iconColor: "#38a4f8",
    codeBg: "rgba(19, 144, 241, 0.14)",
    codeColor: "#38a4f8",
    border: "rgba(19, 144, 241, 0.32)",
  },
};

function NoticeCard({ notice, onDismiss }) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const meta = SEVERITY_META[notice.severity] || SEVERITY_META.info;
  const Icon = meta.Icon;
  const hasDevDetails = Boolean(
    notice.diagnosticsJson ||
      notice.rawCode ||
      notice.rawMessage ||
      notice.stack ||
      notice.action
  );

  const handleCopy = async () => {
    const text =
      notice.diagnosticsJson ||
      JSON.stringify(
        {
          code: notice.code,
          title: notice.title,
          message: notice.message,
          rawCode: notice.rawCode,
          rawMessage: notice.rawMessage,
          route: notice.route,
          action: notice.action,
          actorRole: notice.actorRole,
          timestamp: notice.timestamp,
          stack: notice.stack,
        },
        null,
        2
      );
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in non-HTTPS contexts
    }
  };

  return (
    <div
      role={notice.severity === "error" ? "alert" : "status"}
      className="pointer-events-auto w-full rounded-2xl border bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[0_18px_48px_rgba(0,0,0,0.28)] dark:bg-[#121214] dark:shadow-[0_22px_56px_rgba(0,0,0,0.72)] console-font"
      style={{ borderColor: meta.border }}
    >
      <div className="flex items-start gap-2.5 p-3.5">
        <span className="mt-0.5 shrink-0" style={{ color: meta.iconColor }}>
          <Icon size={16} />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12.5px] font-semibold leading-snug text-[var(--text-primary)]">
              {notice.title}
            </span>
            {notice.code && (
              <span
                className="rounded px-1.5 py-[1px] font-mono text-[10px] font-semibold tracking-[0.02em]"
                style={{ backgroundColor: meta.codeBg, color: meta.codeColor }}
              >
                {notice.code}
              </span>
            )}
          </div>

          {notice.message && (
            <p className="mt-1 text-[12px] leading-relaxed text-[var(--text-secondary)]">
              {notice.message}
            </p>
          )}

          {notice.hint && (
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              {notice.hint}
            </p>
          )}

          {(notice.cta || hasDevDetails) && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              {notice.cta && typeof notice.cta.onClick === "function" && (
                <button
                  type="button"
                  onClick={() => {
                    notice.cta.onClick();
                    onDismiss(notice.id);
                  }}
                  className="inline-flex h-7 items-center rounded-lg bg-[#1390f1] px-2.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-[#0e7cd4]"
                >
                  {notice.cta.label}
                </button>
              )}

              {hasDevDetails && (
                <button
                  type="button"
                  onClick={() => setExpanded((v) => !v)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  {expanded ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />}
                  Developer details
                </button>
              )}
            </div>
          )}

          {expanded && hasDevDetails && (
            <div className="mt-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5 text-[10.5px] dark:bg-[#09090b]">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-mono font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                  Diagnostics
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                >
                  {copied ? <FiCheck size={11} /> : <FiCopy size={11} />}
                  {copied ? "Copied" : "Copy JSON"}
                </button>
              </div>
              <dl className="grid grid-cols-[72px_1fr] gap-x-2 gap-y-1 font-mono text-[10px]">
                <dt className="text-[var(--text-subtle)]">Code</dt>
                <dd className="break-all text-[var(--text-primary)]">
                  {notice.code || "-"}
                  {notice.rawCode ? ` (${notice.rawCode})` : ""}
                </dd>
                <dt className="text-[var(--text-subtle)]">Route</dt>
                <dd className="break-all text-[var(--text-secondary)]">
                  {notice.route || "-"}
                </dd>
                <dt className="text-[var(--text-subtle)]">Action</dt>
                <dd className="break-all text-[var(--text-secondary)]">
                  {notice.action || "-"}
                </dd>
                <dt className="text-[var(--text-subtle)]">Actor</dt>
                <dd className="break-all text-[var(--text-secondary)]">
                  {notice.actorRole || "unknown"}
                  {notice.actorEmail ? ` · ${notice.actorEmail}` : ""}
                </dd>
                <dt className="text-[var(--text-subtle)]">Time</dt>
                <dd className="break-all text-[var(--text-secondary)]">
                  {notice.timestamp}
                </dd>
                {notice.rawMessage && (
                  <>
                    <dt className="text-[var(--text-subtle)]">Raw</dt>
                    <dd className="break-words text-[var(--text-primary)]">
                      {notice.rawMessage}
                    </dd>
                  </>
                )}
              </dl>
              {notice.stack && (
                <pre className="mt-2 max-h-28 overflow-auto rounded-lg border border-[var(--border-hairline)] bg-black/5 p-2 font-mono text-[9.5px] leading-relaxed text-[var(--text-muted)] dark:bg-black/60">
                  {notice.stack}
                </pre>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => onDismiss(notice.id)}
          aria-label="Dismiss notification"
          className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
        >
          <FiX size={13} />
        </button>
      </div>
    </div>
  );
}

export default function ConsoleNoticeHost() {
  const { notices, dismiss } = useConsoleNotice();
  if (!notices.length) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed right-3 top-14 z-[190] flex w-[calc(100%-24px)] max-w-[392px] flex-col gap-2 sm:right-4"
    >
      {notices.map((notice) => (
        <NoticeCard key={notice.id} notice={notice} onDismiss={dismiss} />
      ))}
    </div>
  );
}
