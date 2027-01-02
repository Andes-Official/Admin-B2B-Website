import { useEffect } from "react";
import { createPortal } from "react-dom";
import { FiCalendar, FiPackage, FiShoppingBag, FiX } from "react-icons/fi";
import { StatusPill } from "../ui";

const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString("en-IN")}`;
const fmtDate = (ms) =>
  ms
    ? new Date(ms).toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : "—";

/**
 * Shared slide-over drawer showing a single subscriber / pass holder's full economics:
 * purchase date, fee paid, plan quota, clothes/kg used, retail value consumed under plan,
 * extra out-of-plan normal spend, and their matched orders list.
 */
export default function SubscriberDetailDrawer({ member, onClose }) {
  useEffect(() => {
    if (!member) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [member, onClose]);

  if (!member || typeof document === "undefined") return null;

  const isEmp = member.product === "employee";
  const isPass = member.product === "pass";
  const orders = Array.isArray(member.matchedOrders) ? member.matchedOrders : [];

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Subscription details for ${member.name}`}
      className="fixed inset-0 z-[9400] flex justify-end backdrop-blur-[3px]"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={() => onClose?.()}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-xl flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-lg)] console-font"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate font-display text-[18px] font-bold text-[var(--text-primary)]">
                {member.name || "Unnamed member"}
              </h2>
              <StatusPill
                tone={isEmp ? "blue" : isPass ? "cyan" : member.isActive ? "emerald" : "slate"}
                label={isEmp ? "Employee Benefit" : isPass ? "Andes Pass" : member.isActive ? "Active Plan" : "Expired / Inactive"}
                size="xs"
              />
            </div>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              {[member.phone, member.email, member.uid ? `UID: ${member.uid}` : ""].filter(Boolean).join(" · ")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onClose?.()}
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
            aria-label="Close drawer"
          >
            <FiX size={18} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Purchase & Plan Validity Card */}
          <div className="console-bento space-y-2.5 p-4 text-[12.5px]">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
              <FiCalendar size={12.5} /> Plan Purchase &amp; Validity
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Plan</div>
                <div className="font-semibold text-[var(--text-primary)]">{member.planLabel || member.planId || "Subscription"}</div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Bought on</div>
                <div className="tabular font-semibold text-[var(--text-primary)]">{fmtDate(member.purchaseDateMs)}</div>
              </div>
              <div>
                <div className="text-[11px] text-[var(--text-muted)]">Valid till</div>
                <div className="tabular font-semibold text-[var(--text-primary)]">
                  {isEmp ? "Ongoing" : fmtDate(member.expiryMs)}
                </div>
              </div>
              <div className="col-span-2 sm:col-span-3">
                <div className="text-[11px] text-[var(--text-muted)]">Included Quota</div>
                <div className="font-medium text-[var(--text-secondary)]">{member.quotaSummary || "Standard plan"}</div>
              </div>
            </div>
          </div>

          {/* Spend vs Usage Economics Grid */}
          <div className="grid grid-cols-2 gap-3">
            <div className="console-bento p-3.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                Subscription Paid
              </div>
              <div className="tabular mt-1 font-display text-[22px] font-bold text-[var(--text-primary)]">
                {inr(member.subscriptionFeePaid)}
              </div>
              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                {isEmp ? "Internal staff perk" : "Recorded plan fee"}
              </div>
            </div>
            <div className="console-bento p-3.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--sem-violet-fg)" }}>
                Plan Value Consumed
              </div>
              <div className="tabular mt-1 font-display text-[22px] font-bold" style={{ color: "var(--sem-violet-fg)" }}>
                {inr(member.planCoveredRetailValue)}
              </div>
              <div className="tabular mt-0.5 text-[11px] text-[var(--text-muted)]">
                {member.subscriptionFeePaid > 0 ? `${member.utilizationPct}% of fee paid` : `${member.planOrdersCount} plan order(s)`}
              </div>
            </div>
            <div className="console-bento p-3.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--sem-emerald-fg)" }}>
                Extra Normal Spend
              </div>
              <div className="tabular mt-1 font-display text-[22px] font-bold" style={{ color: "var(--sem-emerald-fg)" }}>
                {inr(member.extraNormalSpend)}
              </div>
              <div className="tabular mt-0.5 text-[11px] text-[var(--text-muted)]">
                {member.extraNormalOrdersCount} paid / uncovered order(s)
              </div>
            </div>
            <div className="console-bento p-3.5">
              <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                Clothes &amp; Weight Used
              </div>
              <div className="tabular mt-1 font-display text-[22px] font-bold text-[var(--text-primary)]">
                {member.totalClothesUsed} pcs
              </div>
              <div className="tabular mt-0.5 text-[11px] text-[var(--text-muted)]">
                {member.totalKgUsed > 0 ? `${member.totalKgUsed} kg · ` : ""}{member.ordersCount} total order(s)
              </div>
            </div>
          </div>

          {/* Orders List */}
          <section className="console-bento overflow-hidden">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
              <h3 className="flex items-center gap-1.5 font-display text-[13.5px] font-bold text-[var(--text-primary)]">
                <FiShoppingBag size={13.5} /> Orders Since Plan Start ({orders.length})
              </h3>
            </div>
            {orders.length === 0 ? (
              <div className="p-6 text-center text-[12px] text-[var(--text-muted)]">
                <FiPackage size={20} className="mx-auto mb-1.5 text-[var(--text-subtle)]" />
                No non-cancelled orders matched since plan purchase.
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-hairline)]">
                {orders.map((o) => (
                  <div key={o.id || o.orderNumber} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-[12px]">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="tabular font-mono font-bold text-[var(--text-primary)]">{o.orderNumber}</span>
                        {o.isEmployeeBenefit ? (
                          <StatusPill tone="blue" label="Employee Benefit" size="xs" />
                        ) : o.isPlanOrder ? (
                          <StatusPill tone="violet" label="Plan Used" size="xs" />
                        ) : (
                          <StatusPill tone="slate" label="Normal Service" size="xs" />
                        )}
                      </div>
                      <div className="tabular mt-0.5 text-[11px] text-[var(--text-muted)]">
                        {fmtDate(o.atMs)} · {o.pieces} pcs{o.kg > 0 ? ` · ${o.kg} kg` : ""} · {String(o.status || "").replace(/_/g, " ")}
                      </div>
                    </div>
                    <div className="tabular text-right">
                      {o.coveredValue > 0 && (
                        <div className="text-[11.5px] font-semibold" style={{ color: "var(--sem-violet-fg)" }}>
                          Plan covered {inr(o.coveredValue)}
                        </div>
                      )}
                      <div className="font-semibold text-[var(--text-primary)]">
                        {o.extraSpend > 0 ? `Paid / Due ${inr(o.extraSpend)}` : "₹0 billed"}
                      </div>
                      {o.deliveryFee > 0 && (
                        <div className="text-[10.5px] text-[var(--text-muted)]">incl. {inr(o.deliveryFee)} delivery</div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </aside>
    </div>,
    document.body
  );
}
