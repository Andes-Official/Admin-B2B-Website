import { useState } from "react";
import { FiHelpCircle, FiX } from "react-icons/fi";

const STORAGE_KEY = "andes_admin_tracking_legend_dismissed_v1";

function buildItems({ onDutyMin = 5, transitMin = 2, parkedMin = 15 } = {}) {
  return [
    {
      badge: "IN TRANSIT",
      style: {
        backgroundColor: "var(--accent-soft)",
        color: "var(--accent-ink)",
        borderColor: "var(--accent-border)",
      },
      desc: "Turns ON automatically when a rider has an active leg (pickup or delivery on the way). Switches back OFF once delivered/reached store.",
    },
    {
      badge: "ON DUTY · LIVE",
      style: {
        backgroundColor: "var(--sem-emerald-bg)",
        color: "var(--sem-emerald-fg)",
        borderColor: "var(--sem-emerald-bd)",
      },
      desc: `Rider is checked in with a fresh GPS ping (${transitMin}m transit / ${onDutyMin}m standby / ${parkedMin}m parked).`,
    },
    {
      badge: "STANDBY",
      style: {
        backgroundColor: "var(--sem-amber-bg)",
        color: "var(--sem-amber-fg)",
        borderColor: "var(--sem-amber-bd)",
      },
      desc: "On duty, but no recent ping (phone idle, GPS off, or battery saver killed background tracking).",
    },
    {
      badge: "OFFLINE",
      style: {
        backgroundColor: "var(--sem-slate-bg)",
        color: "var(--sem-slate-fg)",
        borderColor: "var(--sem-slate-bd)",
      },
      desc: "Checked out or signed off for the day. Last known position is shown faintly.",
    },
    {
      badge: "STORE WORKER",
      style: {
        backgroundColor: "var(--sem-violet-bg)",
        color: "var(--sem-violet-fg)",
        borderColor: "var(--sem-violet-bd)",
      },
      desc: "Dark store floor worker logged into a shift (check-in, break & 15-min GPS pings).",
    },
  ];
}

export default function TrackingStatusLegend({ compact = false, onDutyMin = 5, transitMin = 2, parkedMin = 15 }) {
  const ITEMS = buildItems({ onDutyMin, transitMin, parkedMin });
  const [dismissed, setDismissed] = useState(() => {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });

  const handleDismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(STORAGE_KEY, "1");
    } catch {
      // ignore
    }
  };

  const handleRestore = () => {
    setDismissed(false);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  };

  if (dismissed) {
    return (
      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleRestore}
          className="console-btn-secondary h-7 px-2.5 py-1 text-[11px] font-semibold"
        >
          <FiHelpCircle size={12} /> Show status guide
        </button>
      </div>
    );
  }

  return (
    <div
      className="rounded-2xl border p-3 text-xs"
      style={{
        backgroundColor: "var(--bg-surface)",
        borderColor: "var(--border-hairline)",
      }}
    >
      <div className="flex items-start justify-between gap-2">
        <div
          className="flex flex-wrap items-center gap-1.5 font-semibold"
          style={{ color: "var(--text-primary)" }}
        >
          <FiHelpCircle size={13} style={{ color: "var(--accent-ink)" }} />
          <span>Status Guide</span>
          <span className="font-normal" style={{ color: "var(--text-muted)" }}>
            · What each live map &amp; rider badge means
          </span>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          className="rounded-lg p-1 transition-colors hover:bg-[var(--bg-hover)]"
          style={{ color: "var(--text-muted)" }}
          title="Dismiss guide"
        >
          <FiX size={14} />
        </button>
      </div>
      <div
        className={`mt-2.5 grid gap-2 ${
          compact ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-5" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
        }`}
      >
        {ITEMS.map((it) => (
          <div
            key={it.badge}
            className="rounded-xl border p-2.5"
            style={{
              backgroundColor: "var(--bg-surface-2)",
              borderColor: "var(--border-hairline)",
            }}
          >
            <span
              className="inline-block rounded-full border px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.04em]"
              style={it.style}
            >
              {it.badge}
            </span>
            <p className="mt-1.5 text-[10.5px] leading-snug" style={{ color: "var(--text-secondary)" }}>
              {it.desc}
            </p>
          </div>
        ))}
      </div>
    </div>
  );
}
