import { useEffect } from "react";
import { FiClock, FiDollarSign, FiHelpCircle, FiLayers, FiShield, FiX } from "react-icons/fi";
import SectionErrorBoundary from "./SectionErrorBoundary";

const GUIDE_SECTIONS = [
  {
    id: "priorities",
    icon: FiClock,
    title: "Delay & Priority Tiers",
    items: [
      {
        badge: "P0",
        tone: "rose",
        label: "Critical",
        detail: "Pickup delayed 48h+ (2+ days), delivery delayed 2+ days, or any stuck order (3+ days / 72h+). Always shown first.",
      },
      {
        badge: "P1",
        tone: "amber",
        label: "High",
        detail: "Pickup delayed 24 to 48h (1 day), in-store processing delayed 1 to 2 days (24 to 72h), or delivery delayed under 2 days.",
      },
      {
        badge: "P2",
        tone: "blue",
        label: "Early warning",
        detail: "Pickup or processing just past SLA (under 24h overdue). Resolve these before they escalate to P1 or P0.",
      },
      {
        badge: "HOLD",
        tone: "neutral",
        label: "Customer delayed",
        detail: "Customer rescheduled, unavailable, unreachable, denied delivery, rider issue, or rewash. Kept separate from ops delays.",
      },
      {
        badge: "WALK-IN",
        tone: "teal",
        label: "Store walk-ins",
        detail: "Counter drop-offs and self-pickups. Isolated in the Walk-Ins tab so they never distort rider overdue queues.",
      },
    ],
  },
  {
    id: "revenue",
    icon: FiDollarSign,
    title: "Revenue & Unpaid Due",
    items: [
      {
        label: "Net Revenue",
        detail: "B2C Retail + B2B Batches = Net Revenue. Matches Manager Dashboard and Investor Relations using identical formulas.",
      },
      {
        label: "B2C Eligibility",
        detail: "Counts Ready for Delivery, Out for Delivery, and Delivered orders only. Excludes cancelled, rewash, test, and subscription-only covers.",
      },
      {
        label: "Unpaid Due & Split Payments",
        detail: "Weighed non-zero B2C orders awaiting payment completion. Part-delivered orders split collections across trip days via partialDeliveries[] and stay Part Paid with live remaining amountDue until settled.",
      },
      {
        label: "Part-Ready Dispatch & Trip Guards",
        detail: "Orders with any finished active bag expose part-ready delivery assignment and rest-of-part-delivery balance banners. Orders with a completed part delivery cannot be cancelled or deleted until refund rules are agreed.",
      },
      {
        label: "Test & Internal Wallets",
        detail: "Hidden from totals by default via a read-only filter toggle; zero wallets are cleared or modified.",
      },
    ],
  },
  {
    id: "products",
    icon: FiLayers,
    title: "Subscriptions vs Andes Pass",
    items: [
      {
        label: "Separate Products",
        detail: "Monthly laundry Subscriptions (kg/piece plans) and Andes Pass (VIP perks pass) are tracked, priced, and reported independently.",
      },
      {
        label: "Employee Benefit",
        detail: "Verified unlimited ₹0 benefit orders are checked server-side on creation and marked paid automatically without exposing a code box on the website.",
      },
    ],
  },
  {
    id: "security",
    icon: FiShield,
    title: "Screen Lock & Password Safety",
    items: [
      {
        label: "4-Digit PIN Lock",
        detail: "Stored per browser session in Settings and auto-locks on idle. Developers can override any admin screen lock if needed.",
      },
      {
        label: "Password Changes",
        detail: "Updating a password immediately signs out all active sessions for that account across portals and shows a warning before and after.",
      },
    ],
  },
];

const BADGE_STYLES = {
  rose: { backgroundColor: "var(--sem-rose-bg)", color: "var(--sem-rose-fg)", borderColor: "var(--sem-rose-bd)" },
  amber: { backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)", borderColor: "var(--sem-amber-bd, rgba(245,158,11,0.35))" },
  blue: { backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)", borderColor: "var(--accent-border)" },
  teal: { backgroundColor: "rgba(20,184,166,0.12)", color: "#0d9488", borderColor: "rgba(20,184,166,0.3)" },
  neutral: { backgroundColor: "var(--bg-surface-2)", color: "var(--text-secondary)", borderColor: "var(--border-hairline)" },
};

function GuideBody({ onClose }) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <span
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border"
            style={{
              backgroundColor: "var(--accent-soft)",
              borderColor: "var(--accent-border)",
              color: "var(--accent-ink)",
            }}
          >
            <FiHelpCircle size={16} aria-hidden="true" />
          </span>
          <div>
            <h2 className="text-[14.5px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
              Logic &amp; Algorithms Guide
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Priority tiers, revenue formulas, and portal rules
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close logic guide"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <FiX size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="console-scroll flex-1 space-y-5 overflow-y-auto px-5 py-4">
        {GUIDE_SECTIONS.map((section) => {
          const Icon = section.icon;
          return (
            <section
              key={section.id}
              className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-4"
            >
              <div className="mb-3 flex items-center gap-2">
                <Icon size={14} className="text-[var(--accent)]" aria-hidden="true" />
                <h3 className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                  {section.title}
                </h3>
              </div>
              <div className="space-y-2.5">
                {section.items.map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {item.badge && (
                        <span
                          className="inline-flex items-center rounded border px-1.5 py-[1px] text-[10px] font-bold uppercase tracking-[0.04em]"
                          style={BADGE_STYLES[item.tone || "neutral"]}
                        >
                          {item.badge}
                        </span>
                      )}
                      <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                        {item.label}
                      </span>
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

export default function AdminLogicGuideDrawer({ open, onClose }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="console-font fixed inset-0 z-[9900] flex justify-end bg-[var(--bg-overlay)] backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Logic and algorithms guide"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div className="h-full w-full max-w-[440px] border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg,0_24px_60px_rgba(0,0,0,0.45))]">
        <SectionErrorBoundary
          section="admin-logic-guide"
          title="Logic Guide could not load"
          onGoHome={onClose}
        >
          <GuideBody onClose={onClose} />
        </SectionErrorBoundary>
      </div>
    </div>
  );
}
