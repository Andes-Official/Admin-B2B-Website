import { FiArrowRight, FiClock, FiMapPin } from "react-icons/fi";
import { useStore } from "../../context/StoreContext";

export default function StoreLaunchingState({ store, compact = false }) {
  const { activeStore, setActiveStoreId } = useStore();
  const resolved = store || activeStore;
  const title = resolved?.name || "Bhugaon · Retail Outlet";
  const launchDateLabel = "15 January 2027";

  return (
    <div
      className={`console-hero-aura flex w-full flex-col items-center justify-center px-6 text-center console-font ${
        compact ? "py-14" : "min-h-[60vh] py-20"
      }`}
    >
      <div className="max-w-lg">
        <span
          className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-[11.5px] font-semibold"
          style={{
            borderColor: "var(--sem-amber-bd)",
            backgroundColor: "var(--sem-amber-bg)",
            color: "var(--sem-amber-fg)",
          }}
        >
          <span
            className="inline-block h-[6px] w-[6px] rounded-full"
            style={{ backgroundColor: "#f59e0b" }}
            aria-hidden="true"
          />
          Under works · Launching 15 Jan 2027
        </span>

        <h2 className="font-display mt-5 text-[clamp(24px,3vw,32px)] font-bold leading-tight tracking-[-0.03em] text-[var(--text-primary)]">
          {title}
        </h2>

        <p className="mx-auto mt-3 max-w-md text-[13.5px] leading-relaxed text-[var(--text-secondary)]">
          This outlet is currently under works and launches on {launchDateLabel}. No live outlet data exists yet. Customer pickups and deliveries in the Bhugaon area are currently fulfilled by Kothrud Dark Store HQ.
        </p>

        <div className="mx-auto mt-6 grid max-w-sm grid-cols-2 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-left console-surface-sheen">
          <div className="border-r border-[var(--border-hairline)] px-4 py-3">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
              <FiClock size={12} />
              <span>Launch date</span>
            </div>
            <p className="tabular mt-1 text-[13px] font-semibold text-[var(--text-primary)]">
              15 Jan 2027
            </p>
          </div>
          <div className="px-4 py-3">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)]">
              <FiMapPin size={12} />
              <span>Served by</span>
            </div>
            <p className="mt-1 text-[13px] font-semibold text-[var(--text-primary)]">
              Kothrud HQ
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={() => setActiveStoreId("all")}
            className="console-btn-primary"
          >
            <span>Switch to All Stores</span>
            <FiArrowRight size={14} />
          </button>
          <button
            type="button"
            onClick={() => setActiveStoreId("kothrud-dark-store")}
            className="console-btn-secondary"
          >
            View Kothrud HQ
          </button>
        </div>
      </div>
    </div>
  );
}

export function StoreScopeGate({ children, compact = false }) {
  const { isActiveStoreComingSoon, activeStore } = useStore();
  if (isActiveStoreComingSoon) {
    return <StoreLaunchingState store={activeStore} compact={compact} />;
  }
  return children;
}
