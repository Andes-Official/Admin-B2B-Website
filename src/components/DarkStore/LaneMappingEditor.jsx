import { useMemo, useState } from "react";
import { FiCheck, FiSearch, FiSliders } from "react-icons/fi";
import { resolveLaneForItem, WORKFLOW_LANES } from "../../utils/darkStore";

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
        {WORKFLOW_LANES.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => setLaneFilter((cur) => (cur === l.id ? "all" : l.id))}
            className={`rounded-2xl border p-3.5 text-left transition ${
              laneFilter === l.id
                ? "border-[#1390f1] bg-[#1390f1] text-white shadow-md"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
            }`}
          >
            <div className="flex items-center justify-between">
              <span
                className="inline-block h-3 w-3 rounded-full"
                style={{ backgroundColor: l.color }}
              />
              <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-black ${laneFilter === l.id ? "bg-white/20 text-white" : "bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"}`}>
                {l.slaHours}h SLA
              </span>
            </div>
            <div className="mt-2 text-sm font-extrabold">{l.label}</div>
            <div className={`mt-0.5 text-[11px] font-medium ${laneFilter === l.id ? "text-white/85" : "text-[var(--text-muted)]"}`}>
              {countsByLane[l.id] || 0} catalog items · {l.packingNote}
            </div>
          </button>
        ))}
      </div>

      {/* Global Operational Switches */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm">
          <div>
            <div className="text-xs font-extrabold text-emerald-950">
              Full Delivery ONLY (All Bags Together)
            </div>
            <div className="mt-0.5 text-[11px] text-emerald-900">
              Orders move to Ready for Delivery only when ALL active linked bags (clothes, dry clean, and shoes/bags) are ready. Partial dispatch is disabled.
            </div>
          </div>
          <span className="shrink-0 rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[10px] font-black uppercase text-[var(--accent-ink)]">
            Enforced
          </span>
        </div>

        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <div className="text-xs font-extrabold text-slate-900">
              Premium 72h Dry Cleaning on Hold (Route to Normal Dry Clean)
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              Blazers, Sherwanis, Sarees and Lehengas process in the standard Dry Clean lane.
            </div>
          </div>
          <input
            type="checkbox"
            disabled={!canEdit || saving}
            checked={laneRules?.premiumDryCleanOnHold !== false}
            onChange={(e) => toggleFlag("premiumDryCleanOnHold", e.target.checked)}
            className="h-4 w-4 accent-emerald-700"
          />
        </label>
      </div>

      {/* Item-level Mapping Table */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FiSliders size={15} className="text-emerald-700" />
            <h3 className="text-sm font-extrabold text-slate-900">
              Service &amp; Garment -&gt; 5-Lane Routing ({shown.length} items)
            </h3>
            {saving && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                <FiCheck size={10} /> Saving...
              </span>
            )}
          </div>
          <div className="relative min-w-[220px]">
            <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={13} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search garment or service..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs font-semibold outline-none focus:border-emerald-600 focus:bg-white"
            />
          </div>
        </div>

        <div className="max-h-[480px] overflow-y-auto rounded-xl border border-slate-100">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-[10px] font-extrabold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Item / Service Name</th>
                <th className="px-3 py-2.5">Catalog Category</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5 text-right">Assigned Workflow Lane</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((it) => (
                <tr key={it.id} className="hover:bg-slate-50/70">
                  <td className="px-3 py-2 font-bold text-slate-900">{it.name}</td>
                  <td className="px-3 py-2 text-slate-500 capitalize">{it.category || "general"}</td>
                  <td className="px-3 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        it.status === "hidden"
                          ? "bg-amber-50 text-amber-700"
                          : "bg-emerald-50 text-emerald-700"
                      }`}
                    >
                      {it.status || "active"}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">
                    <select
                      disabled={!canEdit || saving}
                      value={it.resolvedLane}
                      onChange={(e) => updateItemLane(it.name, e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-bold text-slate-800 disabled:bg-slate-100"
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
