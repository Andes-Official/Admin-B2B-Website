const TONE_STYLES = {
  blue: {
    backgroundColor: "var(--accent-soft)",
    color: "var(--accent-ink)",
    borderColor: "var(--accent-border)",
    dot: "var(--accent)",
  },
  emerald: {
    backgroundColor: "var(--sem-emerald-bg)",
    color: "var(--sem-emerald-fg)",
    borderColor: "var(--sem-emerald-bd)",
    dot: "var(--sem-emerald-fg)",
  },
  amber: {
    backgroundColor: "var(--sem-amber-bg)",
    color: "var(--sem-amber-fg)",
    borderColor: "var(--sem-amber-bd)",
    dot: "var(--sem-amber-fg)",
  },
  rose: {
    backgroundColor: "var(--sem-rose-bg)",
    color: "var(--sem-rose-fg)",
    borderColor: "var(--sem-rose-bd)",
    dot: "var(--sem-rose-fg)",
  },
  violet: {
    backgroundColor: "var(--sem-violet-bg)",
    color: "var(--sem-violet-fg)",
    borderColor: "var(--sem-violet-bd)",
    dot: "var(--sem-violet-fg)",
  },
  slate: {
    backgroundColor: "var(--sem-slate-bg)",
    color: "var(--sem-slate-fg)",
    borderColor: "var(--sem-slate-bd)",
    dot: "var(--text-muted)",
  },
};

const KNOWN_ACRONYMS = new Set(["b2b", "b2c", "hq", "qr", "id", "cod", "upi", "gst", "api", "sla", "otp"]);

function formatStatusLabel(raw) {
  if (!raw && raw !== 0) return "Unknown";
  return String(raw)
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .map((word) => {
      const lower = word.toLowerCase();
      if (KNOWN_ACRONYMS.has(lower)) return lower.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
}

function inferTone(raw) {
  const s = String(raw || "").toLowerCase();
  if (/deliver|complet|active|paid|approv|resolv|online|ready|success|verified/.test(s)) return "emerald";
  if (/cancel|fail|reject|overdue|error|block|disable|disput|miss|urgent|critical/.test(s)) return "rose";
  if (/pend|wait|hold|pause|delay|warn|review|partial|expir|queue/.test(s)) return "amber";
  if (/process|pickup|transit|assign|dispatch|progress|dark_store|outlet/.test(s)) return "blue";
  if (/vip|pass|subscri|beta|dev|admin/.test(s)) return "violet";
  return "slate";
}

export default function StatusPill({ status, tone, label, size = "sm", className = "" }) {
  const resolvedTone = tone && TONE_STYLES[tone] ? tone : inferTone(status ?? label);
  const styles = TONE_STYLES[resolvedTone] || TONE_STYLES.slate;
  const displayLabel = label ?? formatStatusLabel(status);
  const sizeClass =
    size === "xs"
      ? "px-1.5 py-0.5 text-[10.5px] gap-1"
      : size === "md"
        ? "px-2.5 py-1 text-[12px] gap-1.5"
        : "px-2 py-0.5 text-[11px] gap-1.5";

  return (
    <span
      className={`inline-flex items-center whitespace-nowrap rounded-full border font-semibold leading-tight tracking-[-0.005em] ${sizeClass} ${className}`}
      style={{
        backgroundColor: styles.backgroundColor,
        color: styles.color,
        borderColor: styles.borderColor,
      }}
    >
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: styles.dot }}
        aria-hidden="true"
      />
      <span>{displayLabel}</span>
    </span>
  );
}
