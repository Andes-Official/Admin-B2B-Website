import { useMemo, useState } from "react";
import { FiChevronDown, FiChevronUp } from "react-icons/fi";
import { rangeFor, toDateStr, useOpsDashboard } from "../../hooks/useOpsDashboard";

const rs = (n) => (n === null || n === undefined || Number.isNaN(n) ? "—" : `₹${Math.round(n).toLocaleString("en-IN")}`);
const pct = (n) => (n === null || n === undefined || Number.isNaN(n) ? "—" : `${Math.round(n)}%`);
const MONTH = (d) => d.toLocaleDateString("en-IN", { month: "long", year: "numeric" });

function overduePct(money) {
  const total = (money.collected || 0) + (money.pending || 0) + (money.overdue || 0);
  return total > 0 ? ((money.overdue || 0) / total) * 100 : 0;
}

function deltaLabel(current, previous, unit = "pct") {
  if (
    current === null ||
    current === undefined ||
    previous === null ||
    previous === undefined ||
    Number.isNaN(current) ||
    Number.isNaN(previous)
  ) {
    return null;
  }
  const diff = current - previous;
  if (unit === "pp") {
    const rounded = Math.round(diff);
    return {
      text: `${rounded >= 0 ? "+" : ""}${rounded} pp`,
      tone: rounded === 0 ? "neutral" : rounded > 0 ? "up" : "down",
    };
  }
  if (previous === 0) return null;
  const rel = ((current - previous) / Math.abs(previous)) * 100;
  return {
    text: `${rel >= 0 ? "+" : ""}${rel.toFixed(1)}%`,
    tone: rel === 0 ? "neutral" : rel > 0 ? "up" : "down",
  };
}

function Kpi({ label, value, previous, delta, goodWhenLower = false, what, how }) {
  const [open, setOpen] = useState(false);
  const deltaColor = !delta || delta.tone === "neutral"
    ? "var(--text-muted)"
    : (delta.tone === "up") !== goodWhenLower
      ? "var(--sem-emerald-fg)"
      : "var(--sem-rose-fg)";

  return (
    <div className="flex flex-col justify-between p-5 transition-colors hover:bg-[var(--bg-surface-hover)]">
      <div>
        <div className="flex items-start justify-between gap-2">
          <p className="text-[12px] font-medium text-[var(--text-muted)]">{label}</p>
          {delta && (
            <span
              className="tabular shrink-0 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: "var(--bg-surface-2)",
                color: deltaColor,
              }}
            >
              {delta.text}
            </span>
          )}
        </div>
        <p className="tabular font-display mt-2.5 text-[clamp(26px,2.4vw,32px)] font-bold leading-none tracking-[-0.03em] text-[var(--text-primary)]">
          {value}
        </p>
        <p className="tabular mt-2 text-[12px] text-[var(--text-secondary)]">
          Previous month: <span className="font-semibold text-[var(--text-primary)]">{previous}</span>
        </p>
        <p className="mt-3 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">{what}</p>
      </div>

      <div className="mt-4 pt-3 border-t border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="inline-flex items-center gap-1 text-[12px] font-semibold transition-colors hover:opacity-80"
          style={{ color: "var(--accent-ink)" }}
        >
          <span>How to measure it</span>
          {open ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
        </button>
        {open && (
          <p className="mt-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3 text-[12px] leading-relaxed text-[var(--text-secondary)]">
            {how}
          </p>
        )}
      </div>
    </div>
  );
}

function Group({ title, count, children, colsClass = "md:grid-cols-2" }) {
  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
          {title}
        </h2>
        {count && <span className="tabular text-[11px] text-[var(--text-subtle)]">{count}</span>}
      </div>
      <div
        className={`grid grid-cols-1 divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen md:divide-y-0 md:divide-x ${colsClass}`}
      >
        {children}
      </div>
    </section>
  );
}

/** Last full month against the month before it. */
export function useKpiMonths() {
  return useMemo(() => {
    const now = new Date();
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const before = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    return { lastMonth, before, range: rangeFor("month", toDateStr(lastMonth)) };
  }, []);
}

export default function AdvancedKpis({ orders }) {
  const { lastMonth, before, range } = useKpiMonths();
  const m = useOpsDashboard(orders, range, 31);
  const { prev } = m;
  const clientShare = (x) => (x.b2b.clients[0] ? x.b2b.clients[0].share : null);

  const curOverduePct = overduePct(m.money);
  const prevOverduePct = overduePct(prev.money);
  const curClientShare = clientShare(m);
  const prevClientShare = clientShare(prev);

  const comparisonRows = [
    {
      label: "Revenue per kg",
      group: "Profit & cash",
      current: rs(m.overall.perKg),
      previous: rs(prev.overall.perKg),
      delta: deltaLabel(m.overall.perKg, prev.overall.perKg, "pct"),
      goodWhenLower: false,
    },
    {
      label: "Overdue payment share",
      group: "Profit & cash",
      current: pct(curOverduePct),
      previous: pct(prevOverduePct),
      delta: deltaLabel(curOverduePct, prevOverduePct, "pp"),
      goodWhenLower: true,
    },
    {
      label: "Largest client share",
      group: "Customers",
      current: pct(curClientShare),
      previous: pct(prevClientShare),
      delta: deltaLabel(curClientShare, prevClientShare, "pp"),
      goodWhenLower: true,
    },
    {
      label: "Average B2C order value",
      group: "Customers",
      current: rs(m.b2c.aov),
      previous: rs(prev.b2c.aov),
      delta: deltaLabel(m.b2c.aov, prev.b2c.aov, "pct"),
      goodWhenLower: false,
    },
    {
      label: "Overdue deliveries now",
      group: "Delivery & quality",
      current: String(m.delayedDeliveries ?? 0),
      previous: "—",
      delta: null,
      goodWhenLower: true,
    },
  ];

  return (
    <div className="console-font space-y-6 px-4 pb-10 pt-3 lg:px-6">
      {/* Hairline monthly comparison ledger */}
      <section className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] console-surface-sheen">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] px-4 py-3 sm:px-5">
          <div>
            <h2 className="font-display text-[14.5px] font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
              Monthly KPI scorecard
            </h2>
            <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
              {MONTH(lastMonth)} vs {MONTH(before)}
            </p>
          </div>
          <span
            className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
            style={{
              borderColor: "var(--border-hairline)",
              backgroundColor: "var(--bg-surface-2)",
              color: "var(--text-secondary)",
            }}
          >
            5 core indicators
          </span>
        </div>
        <div className="console-table-wrap">
          <table className="console-table">
            <thead>
              <tr>
                <th>Metric</th>
                <th>Category</th>
                <th className="!text-right">{MONTH(lastMonth)}</th>
                <th className="!text-right">{MONTH(before)}</th>
                <th className="!text-right">Change</th>
              </tr>
            </thead>
            <tbody>
              {comparisonRows.map((row) => {
                const changeColor = !row.delta || row.delta.tone === "neutral"
                  ? "var(--text-muted)"
                  : (row.delta.tone === "up") !== row.goodWhenLower
                    ? "var(--sem-emerald-fg)"
                    : "var(--sem-rose-fg)";
                return (
                  <tr key={row.label}>
                    <td className="font-medium text-[var(--text-primary)]">{row.label}</td>
                    <td className="text-[12px] text-[var(--text-muted)]">{row.group}</td>
                    <td className="tabular text-right font-semibold text-[var(--text-primary)]">{row.current}</td>
                    <td className="tabular text-right text-[var(--text-secondary)]">{row.previous}</td>
                    <td className="tabular text-right font-semibold" style={{ color: changeColor }}>
                      {row.delta ? row.delta.text : "Live"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <Group title="Profit and cash" count="2 metrics">
        <Kpi
          label="Revenue per kg"
          value={rs(m.overall.perKg)}
          previous={rs(prev.overall.perKg)}
          delta={deltaLabel(m.overall.perKg, prev.overall.perKg, "pct")}
          what="Average revenue earned for each kg processed."
          how="Total revenue (B2B + B2C) divided by total kg processed in the month."
        />
        <Kpi
          label="Overdue payment share"
          value={pct(curOverduePct)}
          previous={pct(prevOverduePct)}
          delta={deltaLabel(curOverduePct, prevOverduePct, "pp")}
          goodWhenLower
          what="A rising share means more cash is tied up in unpaid bills."
          how="B2C payments unpaid 7+ days after delivery, as a share of all B2C order value in the month."
        />
      </Group>

      <Group title="Customers" count="2 metrics">
        <Kpi
          label="Largest client share"
          value={pct(curClientShare)}
          previous={pct(prevClientShare)}
          delta={deltaLabel(curClientShare, prevClientShare, "pp")}
          goodWhenLower
          what="Shows how much B2B revenue depends on one client."
          how="Revenue from the biggest B2B client divided by total B2B revenue in the month."
        />
        <Kpi
          label="Average B2C order value"
          value={rs(m.b2c.aov)}
          previous={rs(prev.b2c.aov)}
          delta={deltaLabel(m.b2c.aov, prev.b2c.aov, "pct")}
          what="How much a typical consumer order is worth."
          how="B2C revenue divided by the number of B2C orders in the month."
        />
      </Group>

      <Group title="Delivery and quality" count="1 live metric" colsClass="md:grid-cols-1">
        <Kpi
          label="Overdue deliveries now"
          value={m.delayedDeliveries}
          previous="—"
          goodWhenLower
          what="Consumer orders picked up 3+ days ago and still not delivered."
          how="Counted today across all B2C orders. It is a live number, so there is no earlier month to compare."
        />
      </Group>
    </div>
  );
}
