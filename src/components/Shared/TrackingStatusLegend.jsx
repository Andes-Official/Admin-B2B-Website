import { useState } from "react";
import { FiHelpCircle, FiX } from "react-icons/fi";

const STORAGE_KEY = "andes_admin_tracking_legend_dismissed_v1";

const ITEMS = [
  {
    badge: "IN TRANSIT",
    cls: "bg-blue-100 text-blue-800 border-blue-200",
    desc: "Turns ON automatically when a rider has an active leg (pickup or delivery on the way). Switches back OFF once delivered/reached store.",
  },
  {
    badge: "ON DUTY · LIVE",
    cls: "bg-emerald-100 text-emerald-800 border-emerald-200",
    desc: "Rider is checked in with a fresh GPS ping within the last 12 minutes (2m transit / 5m standby / 15m parked).",
  },
  {
    badge: "STANDBY",
    cls: "bg-amber-100 text-amber-800 border-amber-200",
    desc: "On duty, but no recent ping (phone idle, GPS off, or battery saver killed background tracking).",
  },
  {
    badge: "OFFLINE",
    cls: "bg-slate-200 text-slate-700 border-slate-300",
    desc: "Checked out or signed off for the day. Last known position is shown faintly.",
  },
  {
    badge: "STORE WORKER",
    cls: "bg-teal-100 text-teal-800 border-teal-200",
    desc: "Dark store floor worker logged into a shift (check-in, break & 15-min GPS pings).",
  },
];

export default function TrackingStatusLegend({ compact = false }) {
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
          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
        >
          <FiHelpCircle size={12} /> Show status guide
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-3 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5 font-extrabold text-[var(--text-primary)]">
          <FiHelpCircle size={13} className="text-emerald-700" />
          <span>Status Guide</span>
          <span className="font-medium text-slate-500">
            · What each live map &amp; rider badge means
          </span>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          className="rounded-lg p-1 text-slate-500 hover:bg-white hover:text-slate-800"
          title="Dismiss guide"
        >
          <FiX size={14} />
        </button>
      </div>
      <div
        className={`mt-2 grid gap-2 ${
          compact ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-5" : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
        }`}
      >
        {ITEMS.map((it) => (
          <div key={it.badge} className="rounded-xl border border-white/80 bg-white p-2 shadow-xs">
            <span className={`inline-block rounded-full border px-2 py-0.5 text-[9.5px] font-black uppercase ${it.cls}`}>
              {it.badge}
            </span>
            <p className="mt-1 text-[10.5px] leading-snug text-slate-600">{it.desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
