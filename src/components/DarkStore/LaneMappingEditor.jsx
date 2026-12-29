import { useMemo, useState } from "react";
import { FiCheck, FiSearch, FiSliders } from "react-icons/fi";
import { resolveLaneForItem, WORKFLOW_LANES } from "../../utils/darkStore";
import { StatusPill } from "../ui";

export default function LaneMappingEditor({ prices, laneRules, onSaveLaneRules, canEdit = true }) {
  const [search, setSearch] = useState("");
  const [laneFilter, setLaneFilter] = useState("all");
  const [saving, setSaving] = useState(false);

  const items = useMemo(() => {
    const out = [];
    for (const p of prices || []) {
      const st = String(p.status || (p.isActive === false ? "hidden" : "active")).toLowerCase();
      if (st === "archived") continue;
      const baseName = String(p.serviceName || p.name || "").trim();
      if (!baseName) continue;
      const cat = p.category || "general";
      const baseSid = p.serviceId || p.id || "";
      out.push({
        id: p.id || baseName,
        name: baseName,
        category: cat,
        status: st,
        resolvedLane: resolveLaneForItem(baseName, cat, laneRules, baseSid),
      });
      if (Array.isArray(p.subServices)) {
        for (const sub of p.subServices) {
          if (!sub || typeof sub !== "object") continue;
          const subSt = String(sub.status || (sub.isActive === false ? "hidden" : "active")).toLowerCase();
          if (subSt === "archived") continue;
          const subName = String(sub.name || sub.serviceName || "").trim();
          if (!subName) continue;
          const isIron = baseName.toLowerCase() === "iron";
          const qualified = isIron ? `${baseName} – ${subName}` : `${baseName} (${subName})`;
          out.push({
            id: `${p.id || baseName}_${sub.serviceId || subName}`,
            name: qualified,
            category: cat,
            status: subSt,
            resolvedLane: resolveLaneForItem(qualified, cat, laneRules, sub.serviceId || ""),
          });
        }
      }
    }
    return out.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [prices, laneRules]);

  const countsByLane = useMemo(() => {
    const c = {};
    for (const l of WORKFLOW_LANES) c[l.id] = 0;
    for (const it of items) c[it.resolvedLane] = (c[it.resolvedLane] || 0) + 1;
    return c;
  }, [items]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (laneFilter !== "all" && it.resolvedLane !== laneFilter) return false;
      if (!q) return true;
      return `${it.name} ${it.category || ""}`.toLowerCase().includes(q);
    });
  }, [items, search, laneFilter]);

  const updateItemLane = async (itemName, newLane) => {
    setSaving(true);
    try {
      const key = String(itemName || "").trim().toLowerCase();
      const next = {
        ...laneRules,
        itemOverrides: {
          ...(laneRules?.itemOverrides || {}),
          [key]: newLane,
        },
      };
      await onSaveLaneRules(next);
    } finally {
      setSaving(false);
    }
  };

  const toggleFlag = async (field, val) => {
    setSaving(true);
    try {
      await onSaveLaneRules({ ...laneRules, [field]: val });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* 5 Lane Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {WORKFLOW_LANES.map((l) => {
          const active = laneFilter === l.id;
          return (
            <button
              key={l.id}
              type="button"
              onClick={() => setLaneFilter((cur) => (cur === l.id ? "all" : l.id))}
              className="console-card p-3.5 text-left transition-colors"
              style={
                active
                  ? {
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent)",
                    }
                  : undefined
              }
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: l.color }}
                />
                <span
                  className="tabular rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{
                    backgroundColor: active ? "var(--bg-surface)" : "var(--bg-surface-2)",
                    borderColor: active ? "var(--accent-border)" : "var(--border-hairline)",
                    color: active ? "var(--accent-ink)" : "var(--text-secondary)",
                  }}
                >
                  {l.slaHours}h SLA
                </span>
              </div>
              <div className="font-display mt-2.5 text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                {l.label}
              </div>
              <div className="mt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                {countsByLane[l.id] || 0} catalog items · {l.packingNote}
              </div>
            </button>
          );
        })}
      </div>

      {/* Global Operational Switches */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="console-card flex items-center justify-between gap-3 p-4">
          <div>
            <div className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Full Delivery Only (All Bags Together)
            </div>
            <div className="mt-0.5 text-[11.5px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
              Orders move to Ready for Delivery only when all active linked bags (clothes, dry clean, and shoes/bags) are ready. Partial dispatch is disabled.
            </div>
          </div>
          <StatusPill tone="emerald" label="Enforced" size="xs" />
        </div>

        <label className="console-card flex cursor-pointer items-center justify-between gap-3 p-4">
          <div>
            <div className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Premium 72h Dry Cleaning on Hold (Route to Normal Dry Clean)
            </div>
            <div className="mt-0.5 text-[11.5px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
              Blazers, Sherwanis, Sarees and Lehengas process in the standard Dry Clean lane.
            </div>
          </div>
          <input
            type="checkbox"
            disabled={!canEdit || saving}
            checked={laneRules?.premiumDryCleanOnHold !== false}
            onChange={(e) => toggleFlag("premiumDryCleanOnHold", e.target.checked)}
            className="h-4 w-4 shrink-0 accent-[var(--accent)]"
          />
        </label>
      </div>

      {/* Item-level Mapping Table */}
      <div className="console-card overflow-hidden">
        <div
          className="flex flex-wrap items-center justify-between gap-2.5 border-b px-4 py-3.5"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center gap-2">
            <FiSliders size={14} style={{ color: "var(--text-muted)" }} />
            <h3 className="font-display text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Service &amp; Garment -&gt; 5-Lane Routing ({shown.length} items)
            </h3>
            {saving && (
              <span
                className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold"
                style={{
                  backgroundColor: "var(--sem-emerald-bg)",
                  borderColor: "var(--sem-emerald-bd)",
                  color: "var(--sem-emerald-fg)",
                }}
              >
                <FiCheck size={10} /> Saving...
              </span>
            )}
          </div>
          <div className="relative min-w-[220px]">
            <FiSearch
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
              size={13}
              style={{ color: "var(--text-muted)" }}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search garment or service..."
              className="console-input py-1.5 pl-8 pr-3 text-[12px]"
            />
          </div>
        </div>

        <div className="max-h-[480px] overflow-auto console-scroll">
          <table className="console-table min-w-[620px]">
            <thead className="sticky top-0 z-10" style={{ backgroundColor: "var(--bg-surface-2)" }}>
              <tr>
                <th>Item / Service Name</th>
                <th>Catalog Category</th>
                <th>Status</th>
                <th className="!text-right">Assigned Workflow Lane</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((it) => (
                <tr key={it.id}>
                  <td className="font-semibold" style={{ color: "var(--text-primary)" }}>{it.name}</td>
                  <td className="capitalize" style={{ color: "var(--text-muted)" }}>{it.category || "general"}</td>
                  <td>
                    <StatusPill
                      tone={it.status === "hidden" ? "amber" : "emerald"}
                      label={it.status || "active"}
                      size="xs"
                    />
                  </td>
                  <td className="text-right">
                    <select
                      disabled={!canEdit || saving}
                      value={it.resolvedLane}
                      onChange={(e) => updateItemLane(it.name, e.target.value)}
                      className="console-input inline-block w-auto py-1 text-[12px] disabled:opacity-60"
                    >
                      {WORKFLOW_LANES.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label} ({l.slaHours}h)
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
