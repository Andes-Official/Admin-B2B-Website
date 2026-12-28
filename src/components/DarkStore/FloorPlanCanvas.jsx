import { useEffect, useMemo, useState } from "react";
import {
  FiAlertTriangle,
  FiCheck,
  FiEdit2,
  FiLayers,
  FiMapPin,
  FiMove,
  FiPlus,
  FiRefreshCw,
  FiSlash,
  FiStar,
  FiX,
} from "react-icons/fi";
import {
  bagDisplayCode,
  bagIsInCirculation,
  laneMeta,
  purposeMeta,
  RACK_PURPOSES,
  stageMeta,
} from "../../utils/darkStore";
import { normalizeAreaKey } from "../../utils/puneAreas";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import AreaPickerPopover from "./AreaPickerPopover";
import BagHoverPopover from "./BagHoverPopover";
import { evaluateStaleRackBag } from "../../utils/delayClassification";

const SHELF_ORDER = ["U", "1", "2", "3", "4"];
const isCrateRack = (r) =>
  Boolean(r && (r.kind === "crate" || r.purpose === "unassigned_crate" || r.code === "CR1" || r.code === "CR2"));
const DEFAULT_CRATES = [
  {
    id: "CR1",
    code: "CR1",
    name: "Crate 1 · Unassigned Bags",
    kind: "crate",
    purpose: "unassigned_crate",
    upperPurpose: "unassigned_crate",
    x: 27,
    y: 81.5,
    w: 12.5,
    h: 10,
    shelves: ["1"],
    sections: [1],
    defaultCapacity: 25,
    excluded: false,
  },
  {
    id: "CR2",
    code: "CR2",
    name: "Crate 2 · Unassigned Bags",
    kind: "crate",
    purpose: "unassigned_crate",
    upperPurpose: "unassigned_crate",
    x: 40.5,
    y: 81.5,
    w: 12.5,
    h: 10,
    shelves: ["1"],
    sections: [1],
    defaultCapacity: 25,
    excluded: false,
  },
];

export default function FloorPlanCanvas({
  layout,
  slots,
  bags,
  orders = [],
  canEditLayout,
  canEditOrders = true,
  selectedRackCode: controlledRackCode,
  onSelectRack,
  onSaveLayout,
  onApplyBlueprint,
  onUpdateSlot,
  onMoveBag,
  onTogglePinBag,
  onInspectBag,
  onMarkOrderDelivered,
  onMarkBagConflict,
  onClearBagConflict,
}) {
  const { notify } = useConsoleNotice();
  const racks = useMemo(() => {
    const base = layout?.racks || [];
    const codes = new Set(base.map((r) => r.code));
    const missingCrates = DEFAULT_CRATES.filter((c) => !codes.has(c.code));
    return [...base, ...missingCrates];
  }, [layout?.racks]);
  const landmarks = layout?.landmarks || [];
  const deliveryAreas = layout?.deliveryAreas || [];
  const activeSlots = useMemo(() => (slots || []).filter((s) => !s.archivedLegacy), [slots]);
  const archivedSlotSet = useMemo(
    () => new Set((slots || []).filter((s) => s.archivedLegacy).map((s) => s.slotId)),
    [slots]
  );
  const archivedCount = archivedSlotSet.size;
  const archivedBagsToRelocate = useMemo(() => {
    const out = [];
    const seen = new Set();
    for (const s of slots || []) {
      if (!s.archivedLegacy) continue;
      for (const bid of s.bagIds || []) {
        const b = (bags || []).find((x) => x.id === bid);
        seen.add(bid);
        out.push({
          bagId: bid,
          slotId: s.slotId,
          bag: b || { id: bid, slot_id: s.slotId },
        });
      }
    }
    for (const b of bags || []) {
      const sid = b.slot_id || b.slotId;
      if (sid && archivedSlotSet.has(sid) && !seen.has(b.id)) {
        out.push({ bagId: b.id, slotId: sid, bag: b });
      }
    }
    return out;
  }, [slots, bags, archivedSlotSet]);
  const [areaPickerState, setAreaPickerState] = useState(null);
  const [bagHover, setBagHover] = useState(null);

  const ordersByIdMap = useMemo(() => {
    const m = new Map();
    for (const o of orders || []) {
      if (o?.id) m.set(String(o.id).trim(), o);
    }
    return m;
  }, [orders]);

  const bagsByOrderIdMap = useMemo(() => {
    const m = new Map();
    for (const b of bags || []) {
      if (!bagIsInCirculation(b)) continue;
      const oid = String(b?.current_order_id || "").trim();
      if (!oid) continue;
      if (!m.has(oid)) m.set(oid, []);
      m.get(oid).push(b);
    }
    return m;
  }, [bags]);

  const bindBagHover = (b) => {
    if (!b) return {};
    const updateHover = (e) => {
      if (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches) return;
      const oid = String(b?.current_order_id || "").trim();
      const order = oid ? ordersByIdMap.get(oid) || null : null;
      const siblingBags = oid ? bagsByOrderIdMap.get(oid) || [b] : [b];
      setBagHover({ bag: b, order, siblingBags, x: e.clientX, y: e.clientY });
    };
    return {
      onMouseEnter: updateHover,
      onMouseMove: updateHover,
      onMouseLeave: () => setBagHover(null),
    };
  };

  const orderBagCounts = useMemo(() => {
    const m = new Map();
    for (const b of bags || []) {
      const oid = String(b?.current_order_id || "").trim();
      if (oid) m.set(oid, (m.get(oid) || 0) + 1);
    }
    return m;
  }, [bags]);

  const [localRackCode, setLocalRackCode] = useState(racks[0]?.code || "A");
  const selectedRackCode = controlledRackCode || localRackCode;
  const setSelectedRackCode = (val) => {
    const next = typeof val === "function" ? val(selectedRackCode) : val;
    setLocalRackCode(next);
    if (onSelectRack) onSelectRack(next);
  };
  const [selectedSlotId, setSelectedSlotId] = useState(null);
  const [editingRack, setEditingRack] = useState(false);
  const [addingRack, setAddingRack] = useState(false);
  const [newRackForm, setNewRackForm] = useState({
    code: "G",
    name: "Rack G · Overflow",
    purpose: "overflow",
    upperPurpose: "overflow",
    defaultCapacity: 1,
  });
  const [moveBagModal, setMoveBagModal] = useState(null);
  const [moveTargetSlot, setMoveTargetSlot] = useState("");
  const [pinNoteModal, setPinNoteModal] = useState(null);
  const [pinNoteText, setPinNoteText] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!moveBagModal && !pinNoteModal) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape" && !saving) {
        setMoveBagModal(null);
        setPinNoteModal(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [moveBagModal, pinNoteModal, saving]);

  const slotsByRack = useMemo(() => {
    const map = new Map();
    for (const s of activeSlots) {
      if (!map.has(s.rackCode)) map.set(s.rackCode, []);
      map.get(s.rackCode).push(s);
    }
    return map;
  }, [activeSlots]);

  const bagsBySlot = useMemo(() => {
    const map = new Map();
    for (const b of bags || []) {
      if (b?.retired_legacy_bag) continue;
      const slot = String(b.slot_id || b.slotId || "").trim();
      if (!slot) continue;
      const isCrate = slot === "CR1" || slot === "CR2";
      // Regular racks (A–J) only show active in-circulation bags or conflicted bags.
      if (!isCrate && !bagIsInCirculation(b) && !b?.conflict_flag) continue;
      if (!map.has(slot)) map.set(slot, []);
      map.get(slot).push(b);
    }
    return map;
  }, [bags]);

  const conflictBags = useMemo(
    () => (bags || []).filter((b) => !b?.retired_legacy_bag && Boolean(b?.conflict_flag)),
    [bags]
  );

  const activeRack = useMemo(
    () => racks.find((r) => r.code === selectedRackCode) || racks[0] || null,
    [racks, selectedRackCode]
  );

  const rackStats = useMemo(() => {
    const out = {};
    for (const r of racks) {
      if (isCrateRack(r)) {
        const cs = activeSlots.find((s) => s.slotId === r.code);
        const slotBags = bagsBySlot.get(r.code) || [];
        const used = slotBags.length;
        const conflictCount = slotBags.filter((b) => b?.conflict_flag).length;
        const cap = cs?.excluded ? 0 : Number(cs?.capacity ?? r.defaultCapacity ?? 25);
        out[r.code] = { used, cap, slotCount: 1, blockedSlots: cs?.excluded ? 1 : 0, conflictCount };
        continue;
      }
      const rSlots = slotsByRack.get(r.code) || [];
      let used = 0;
      let cap = 0;
      let blockedSlots = 0;
      let conflictCount = 0;
      for (const s of rSlots) {
        const slotBags = bagsBySlot.get(s.slotId) || [];
        used += slotBags.length;
        conflictCount += slotBags.filter((b) => b?.conflict_flag).length;
        if (s.excluded) blockedSlots += 1;
        else cap += Number(s.capacity ?? r.defaultCapacity ?? 1);
      }
      out[r.code] = { used, cap, slotCount: rSlots.length, blockedSlots, conflictCount };
    }
    return out;
  }, [racks, activeSlots, slotsByRack, bagsBySlot]);

  const selectedSlot = useMemo(
    () => activeSlots.find((s) => s.slotId === selectedSlotId) || null,
    [activeSlots, selectedSlotId]
  );

  const selectedSlotBags = selectedSlot ? bagsBySlot.get(selectedSlot.slotId) || [] : [];

  const handleRackFieldChange = async (rackCode, patch) => {
    if (!canEditLayout) return;
    setSaving(true);
    try {
      const updatedRacks = racks.map((r) => (r.code === rackCode ? { ...r, ...patch } : r));
      await onSaveLayout({ ...layout, racks: updatedRacks }, rackCode, patch);
    } finally {
      setSaving(false);
    }
  };

  const handleRenameRackCode = async (oldCode, rawNewCode) => {
    const nextCode = String(rawNewCode || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
    if (!nextCode || nextCode === oldCode) return;
    if (racks.some((r) => r.code === nextCode)) {
      notify.warn(`Rack "${nextCode}" already exists.`, {
        code: "ANDES-FS-409",
        title: "Duplicate rack code",
      });
      return;
    }
    setSaving(true);
    try {
      const updatedRacks = racks.map((r) =>
        r.code === oldCode
          ? {
              ...r,
              id: nextCode,
              code: nextCode,
              name: (r.name || r.label || `Rack ${oldCode}`).replace(`Rack ${oldCode}`, `Rack ${nextCode}`),
              label: (r.label || r.name || `Rack ${oldCode}`).replace(`Rack ${oldCode}`, `Rack ${nextCode}`),
            }
          : r
      );
      await onSaveLayout({ ...layout, racks: updatedRacks }, oldCode, { renameTo: nextCode });
      setSelectedRackCode(nextCode);
      setSelectedSlotId(null);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleShelfExclude = async (rackCode, shelf) => {
    const shelfSlots = (slotsByRack.get(rackCode) || []).filter((s) => s.shelf === shelf);
    const allExcluded = shelfSlots.length > 0 && shelfSlots.every((s) => s.excluded);
    let reason = "";
    if (!allExcluded) {
      const promptRes = window.prompt(`Temporary exclusion note for Shelf ${rackCode}${shelf} (optional):`, "In use for other storage");
      if (promptRes === null) return;
      reason = promptRes;
    }
    setSaving(true);
    try {
      await Promise.all(
        shelfSlots.map((s) =>
          onUpdateSlot(s.slotId, { excluded: !allExcluded, excludeReason: !allExcluded ? reason : "" })
        )
      );
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateShelfOverride = async (rackCode, shelf, patch) => {
    if (!canEditLayout) return;
    const shelfSlots = (slotsByRack.get(rackCode) || []).filter((s) => s.shelf === shelf);
    setSaving(true);
    try {
      const updatedRacks = racks.map((r) => {
        if (r.code !== rackCode) return r;
        const ov = { ...(r.shelfOverrides || {}) };
        ov[shelf] = { ...(ov[shelf] || {}), ...patch };
        return { ...r, shelfOverrides: ov };
      });
      await onSaveLayout({ ...layout, racks: updatedRacks });
      await Promise.all(
        shelfSlots.map((s) => {
          const slotPatch = {};
          if (patch.purpose !== undefined) slotPatch.purpose = patch.purpose;
          if (patch.areas !== undefined) slotPatch.areas = patch.areas;
          if (patch.label !== undefined) slotPatch.label = patch.label;
          return onUpdateSlot(s.slotId, slotPatch);
        })
      );
    } finally {
      setSaving(false);
    }
  };

  const handleAddRack = async (e) => {
    e.preventDefault();
    const code = String(newRackForm.code || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
    if (!code) return;
    if (racks.some((r) => r.code === code)) {
      notify.warn(`Rack "${code}" already exists.`, {
        code: "ANDES-FS-409",
        title: "Duplicate rack code",
      });
      return;
    }
    const newRack = {
      id: code,
      code,
      name: newRackForm.name.trim() || `Rack ${code}`,
      purpose: newRackForm.purpose,
      upperPurpose: newRackForm.upperPurpose || newRackForm.purpose,
      shelves: ["1", "2", "3", "4", "U"],
      sections: [1, 2, 3],
      defaultCapacity: Number(newRackForm.defaultCapacity) || 1,
      excluded: false,
      excludeReason: "",
      x: 28,
      y: 22 + ((racks.length - 6) * 14) % 48,
      w: 20,
      h: 10,
      wall: "center",
      order: racks.length + 1,
      areaTags: [],
      shelfOverrides: {},
    };
    setSaving(true);
    try {
      await onSaveLayout({ ...layout, racks: [...racks, newRack] }, code, { createdRack: newRack });
      setSelectedRackCode(code);
      setAddingRack(false);
      setNewRackForm({ code: String.fromCharCode(code.charCodeAt(0) + 1), name: "", purpose: "overflow", upperPurpose: "overflow", defaultCapacity: 1 });
    } finally {
      setSaving(false);
    }
  };

  const areaClaimMap = useMemo(() => {
    const map = new Map();
    if (!areaPickerState) return map;
    for (const r of racks) {
      if (areaPickerState.mode === "rack" && r.code === areaPickerState.rackCode) continue;
      for (const a of r.areas || []) {
        const k = normalizeAreaKey(a);
        if (k && !map.has(k)) map.set(k, `Rack ${r.code}`);
      }
      for (const [sh, ov] of Object.entries(r.shelfOverrides || {})) {
        if (areaPickerState.mode === "shelf" && r.code === areaPickerState.rackCode && sh === areaPickerState.shelf) continue;
        for (const a of ov?.areas || []) {
          const k = normalizeAreaKey(a);
          if (k && !map.has(k)) map.set(k, `Rack ${r.code} Shelf ${sh}`);
        }
      }
    }
    return map;
  }, [racks, areaPickerState]);

  return (
    <div className="space-y-4">
      {conflictBags.length > 0 && (
        <div
          className="rounded-2xl border-2 p-3.5 shadow-sm"
          style={{ backgroundColor: "#fdf4ff", borderColor: "#e879f9" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold" style={{ color: "#a21caf" }}>
              <FiAlertTriangle size={15} />
              {conflictBags.length} Conflicted Bag{conflictBags.length === 1 ? "" : "s"} Need Resolution
            </div>
            <span className="text-[11px] font-semibold" style={{ color: "#86198f" }}>
              Missing physically on rack or mismatched with an order. Inspect to clear, mark delivered, or reassign.
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {conflictBags.map((cb) => (
              <div
                key={cb.id}
                className="flex flex-wrap items-center gap-1.5 rounded-xl border bg-white px-2.5 py-1.5 text-xs"
                style={{ borderColor: "#e879f9" }}
              >
                <span className="font-mono font-black" style={{ color: "#a21caf" }}>
                  {bagDisplayCode(cb)}
                </span>
                {(cb.conflict_slot_id || cb.slot_id) && (
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[10px] font-bold"
                    style={{ backgroundColor: "#fdf4ff", color: "#a21caf" }}
                  >
                    {cb.conflict_slot_id || cb.slot_id}
                  </span>
                )}
                {(cb.conflict_order_number || cb.conflict_order_id || cb.current_order_id) && (
                  <span className="text-[10.5px] font-bold text-slate-700">
                    #{cb.conflict_order_number || cb.conflict_order_id || cb.current_order_id}
                  </span>
                )}
                {cb.conflict_customer_name && (
                  <span className="text-[10.5px] text-slate-500">· {cb.conflict_customer_name}</span>
                )}
                {onInspectBag && (
                  <button
                    type="button"
                    onClick={() => onInspectBag(cb)}
                    className="ml-1 rounded-lg px-2 py-0.5 text-[10px] font-extrabold text-white"
                    style={{ backgroundColor: "#a21caf" }}
                  >
                    Inspect
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {archivedBagsToRelocate.length > 0 ? (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-3.5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-amber-950">
              <FiAlertTriangle size={15} className="text-amber-700" />
              {archivedBagsToRelocate.length} bag{archivedBagsToRelocate.length === 1 ? "" : "s"} still linked to archived old racks
            </div>
            <span className="text-[11px] font-semibold text-amber-800">
              Move them onto active Racks A–J so floor workers and riders can scan them cleanly.
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {archivedBagsToRelocate.map((item) => (
              <div
                key={`${item.slotId}-${item.bagId}`}
                className="flex items-center gap-2 rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <span className="font-mono font-black text-slate-900">{bagDisplayCode(item.bag)}</span>
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                  Old Rack {item.slotId}
                </span>
                {onInspectBag && (
                  <button
                    type="button"
                    onClick={() => onInspectBag(item.bag)}
                    className="rounded-lg bg-[#1390f1] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-[#0d7ad1]"
                  >
                    Move to New Rack
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : archivedCount > 0 ? (
        <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white/80 px-3.5 py-2 text-[11px] font-semibold text-slate-500">
          <span>{archivedCount} legacy AB racks archived · empty (0 active orders)</span>
          <span className="rounded bg-slate-100 px-2 py-0.5 font-bold text-slate-600">Archive intact</span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* LEFT: Visual Ground Floor B2C Map matching physical diagram */}
      <div className="xl:col-span-5">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                {layout?.floorLabel || `Ground Floor · B2C Section (${racks.length} Rack Units · ${activeSlots.length} Racks)`}
              </h2>
              <p className="text-xs text-slate-500">
                Click any rack to inspect shelves (1–4 + U) and live bags
              </p>
            </div>
            {canEditLayout && (
              <div className="flex flex-wrap items-center gap-1.5">
                {onApplyBlueprint && (
                  <button
                    type="button"
                    onClick={onApplyBlueprint}
                    disabled={saving}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    title="Reset/sync 10-rack B2C blueprint (A–J, Door, no Desk)"
                  >
                    <FiRefreshCw size={12} /> 10-Rack A–J Blueprint
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAddingRack((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1390f1] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#0d7ad1]"
                >
                  <FiPlus size={13} /> Add Rack
                </button>
              </div>
            )}
          </div>

          {addingRack && canEditLayout && (
            <form onSubmit={handleAddRack} className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-emerald-900">New Rack (15 sections: 1–4 + U, columns 1–3)</span>
                <button type="button" onClick={() => setAddingRack(false)} className="text-slate-400 hover:text-slate-700"><FiX size={14} /></button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  value={newRackForm.code}
                  onChange={(e) => setNewRackForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                  placeholder="Letter (G)"
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold"
                  required
                />
                <input
                  value={newRackForm.name}
                  onChange={(e) => setNewRackForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Rack name"
                  className="col-span-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newRackForm.purpose}
                  onChange={(e) => setNewRackForm((p) => ({ ...p, purpose: e.target.value }))}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs"
                >
                  {RACK_PURPOSES.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {saving ? "Creating..." : "Create Rack (15 sections)"}
                </button>
              </div>
            </form>
          )}

          {/* Floor Canvas */}
          <div
            className="relative w-full overflow-hidden rounded-2xl border-2 border-slate-800 bg-slate-50"
            style={{ aspectRatio: "3 / 4", minHeight: 480 }}
          >
            {/* Subtle floor grid */}
            <div
              className="pointer-events-none absolute inset-0 opacity-40"
              style={{
                backgroundImage:
                  "linear-gradient(to right, #cbd5e1 1px, transparent 1px), linear-gradient(to bottom, #cbd5e1 1px, transparent 1px)",
                backgroundSize: "24px 24px",
              }}
            />

            {/* Static floor landmarks from diagram */}
            {landmarks.map((lm) => {
              const isEntrance = lm.kind === "entrance";
              const isMachine = lm.kind === "machine";
              const isDesk = lm.kind === "desk";
              const isDoor = lm.kind === "door";
              const isLShape = lm.shape === "l_top_right";
              return (
                <div
                  key={lm.id}
                  style={{
                    left: `${lm.x}%`,
                    top: `${lm.y}%`,
                    width: `${lm.w}%`,
                    height: `${lm.h}%`,
                    ...(isLShape
                      ? { clipPath: "polygon(0 0, 100% 0, 100% 100%, 66% 100%, 66% 45%, 0 45%)" }
                      : {}),
                  }}
                  className={`absolute flex flex-col ${isLShape ? "items-end justify-start pt-2 pr-2" : "items-center justify-center"} rounded-xl border px-1.5 text-center select-none ${
                    isEntrance
                      ? "border-emerald-600 bg-emerald-700 text-white shadow-sm"
                      : isDoor
                        ? "border-dashed border-2 border-amber-500 bg-amber-50/95 text-amber-900"
                        : isMachine
                          ? "border-sky-300 bg-sky-50/95 text-sky-900"
                          : isDesk
                            ? "border-slate-300 bg-slate-200/90 text-slate-800"
                            : "border-indigo-200 bg-indigo-50/90 text-indigo-900"
                  }`}
                >
                  <span className="text-[10px] font-extrabold leading-tight tracking-tight">
                    {isDoor ? "🚪 " : ""}{lm.label}
                  </span>
                </div>
              );
            })}

            {/* Clickable Racks & Crates */}
            {racks.map((r) => {
              const st = rackStats[r.code] || { used: 0, cap: 30, blockedSlots: 0 };
              const pm = purposeMeta(r.purpose);
              const isSelected = activeRack?.code === r.code;
              const isCrate = isCrateRack(r);
              const pct = st.cap > 0 ? Math.min(100, Math.round((st.used / st.cap) * 100)) : 0;
              return (
                <button
                  key={r.code}
                  type="button"
                  title={`${r.name || r.label || `Rack ${r.code}`} · ${pm.label}`}
                  onClick={() => {
                    setSelectedRackCode(r.code);
                    setSelectedSlotId(isCrate ? r.code : null);
                    setEditingRack(false);
                  }}
                  style={{
                    left: `${r.x}%`,
                    top: `${r.y}%`,
                    width: `${r.w}%`,
                    height: `${r.h}%`,
                    backgroundColor: r.excluded ? "#fef2f2" : st.conflictCount > 0 ? "#fdf4ff" : pm.bg,
                    borderColor: isSelected
                      ? "#1390f1"
                      : r.excluded
                        ? "#ef4444"
                        : st.conflictCount > 0
                          ? "#c026d3"
                          : pm.border,
                  }}
                  className={`absolute flex flex-col items-center justify-center rounded-xl border-2 ${isCrate ? "border-dashed" : ""} px-1 transition-all ${
                    isSelected ? "z-20 ring-4 ring-[#1390f1]/45 shadow-lg scale-[1.03]" : "z-10 hover:shadow-md"
                  }`}
                >
                  <div className="flex items-center gap-1">
                    <span
                      className={`${isCrate ? "text-[11px]" : "text-sm"} font-black leading-none`}
                      style={{ color: r.excluded ? "#b91c1c" : st.conflictCount > 0 ? "#a21caf" : pm.color }}
                    >
                      {isCrate ? (r.code === "CR2" ? "Crate 2" : r.code === "CR1" ? "Crate 1" : r.name) : r.code}
                    </span>
                    {r.excluded && (
                      <span className="rounded bg-red-600 px-1 py-0.5 text-[8px] font-black uppercase text-white">
                        OFF
                      </span>
                    )}
                    {!r.excluded && st.conflictCount > 0 && (
                      <span
                        className="rounded px-1 py-0.5 text-[8px] font-black uppercase text-white"
                        style={{ backgroundColor: "#a21caf" }}
                      >
                        {st.conflictCount} CF
                      </span>
                    )}
                  </div>
                  <span className="mt-0.5 text-[9px] font-bold text-slate-700 leading-none">
                    {isCrate ? `${r.code} · ${st.used}/${st.cap}` : `${st.used}/${st.cap} bags`}
                  </span>
                  <div className="mt-1 h-1 w-4/5 overflow-hidden rounded-full bg-white/80">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: r.excluded ? "#ef4444" : pct >= 85 ? "#dc2626" : pm.color,
                      }}
                    />
                  </div>
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="mt-3 flex flex-wrap gap-1.5">
            {racks.map((r) => {
              const pm = purposeMeta(r.purpose);
              return (
                <button
                  key={r.code}
                  type="button"
                  title={`${r.name || r.label || `Rack ${r.code}`} · ${pm.label}`}
                  onClick={() => {
                    setSelectedRackCode(r.code);
                    setSelectedSlotId(null);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-bold transition ${
                    activeRack?.code === r.code
                      ? "border-[#1390f1] bg-[#1390f1] text-white"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: r.excluded ? "#ef4444" : pm.color }} />
                  {r.code}: {pm.label.split(" (")[0]}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* RIGHT: Selected Rack Shelf Matrix (U, 4, 3, 2, 1 x Sections 1, 2, 3) + Slot Inspector */}
      <div className="space-y-4 xl:col-span-7">
        {activeRack && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className="inline-flex h-8 w-8 items-center justify-center rounded-xl text-sm font-black text-white"
                    style={{ backgroundColor: activeRack.excluded ? "#dc2626" : purposeMeta(activeRack.purpose).color }}
                  >
                    {activeRack.code}
                  </span>
                  <div>
                    <h3 className="text-base font-extrabold text-slate-900">{activeRack.name || activeRack.label || `Rack ${activeRack.code}`}</h3>
                    <p className="text-xs text-slate-500">
                      Main: <strong>{purposeMeta(activeRack.purpose).label}</strong> · Top (U):{" "}
                      <strong>{purposeMeta(activeRack.upperPurpose || activeRack.purpose).label}</strong>
                    </p>
                    {Array.isArray(activeRack.areas) && activeRack.areas.length > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-bold uppercase text-emerald-800">Rack Areas:</span>
                        {activeRack.areas.map((a) => (
                          <span key={a} className="rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                            {a}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {activeRack.excluded && (
                  <p className="mt-2 inline-flex items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1 text-xs font-bold text-red-700">
                    <FiSlash size={12} /> Temporarily excluded from placement
                    {activeRack.excludeReason ? ` · ${activeRack.excludeReason}` : ""}
                  </p>
                )}
              </div>

              {canEditLayout && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setAreaPickerState({
                        mode: "rack",
                        rackCode: activeRack.code,
                        title: `Assign Areas · Rack ${activeRack.code}`,
                        subtitle: "Applies to shelves 1–4 of this rack (unless a shelf has its own override).",
                        initialAreas: Array.isArray(activeRack.areas) ? activeRack.areas : [],
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    <FiMapPin size={13} /> Rack Areas ({Array.isArray(activeRack.areas) ? activeRack.areas.length : 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingRack((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <FiEdit2 size={13} /> {editingRack ? "Done Editing" : "Edit Rack / Shelves"}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !activeRack.excluded;
                      let reason = "";
                      if (next) {
                        const promptRes = window.prompt(`Temporary exclusion note for Rack ${activeRack.code}:`, "Temporarily in use for other storage");
                        if (promptRes === null) return;
                        reason = promptRes;
                      }
                      handleRackFieldChange(activeRack.code, { excluded: next, excludeReason: reason });
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold ${
                      activeRack.excluded
                        ? "bg-emerald-600 text-white hover:bg-emerald-700"
                        : "border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                    }`}
                  >
                    <FiSlash size={13} /> {activeRack.excluded ? "Re-enable Rack" : "Exclude Rack"}
                  </button>
                </div>
              )}
            </div>

            {/* Inline Rack Editor */}
            {editingRack && canEditLayout && (
              <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500">Rack Code / Alphabet</label>
                    <input
                      key={`code-${activeRack.code}`}
                      defaultValue={activeRack.code}
                      onBlur={(e) => handleRenameRackCode(activeRack.code, e.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-black uppercase"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold uppercase text-slate-500">Rack Name</label>
                    <input
                      key={`name-${activeRack.code}`}
                      defaultValue={activeRack.name || activeRack.label || `Rack ${activeRack.code}`}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && v !== (activeRack.name || activeRack.label)) {
                          handleRackFieldChange(activeRack.code, { name: v, label: v });
                        }
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500">Default Purpose (Shelves 1–4)</label>
                    <select
                      value={activeRack.purpose}
                      onChange={(e) => handleRackFieldChange(activeRack.code, { purpose: e.target.value, syncShelfPurposes: true })}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    >
                      {RACK_PURPOSES.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold uppercase text-slate-500">Upper Shelf (U) Purpose</label>
                    <select
                      value={activeRack.upperPurpose || activeRack.purpose}
                      onChange={(e) => handleRackFieldChange(activeRack.code, { upperPurpose: e.target.value, syncUpperPurpose: true })}
                      className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    >
                      {RACK_PURPOSES.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}

            {/* 5 Shelves (U, 4, 3, 2, 1) x 3 Sections (or Single Crate Bin View) */}
            {isCrateRack(activeRack) ? (
              (() => {
                const crateSlot = activeSlots.find((s) => s.slotId === activeRack.code) || {
                  slotId: activeRack.code,
                  rackCode: activeRack.code,
                  kind: "crate",
                  purpose: "unassigned_crate",
                  capacity: activeRack.defaultCapacity || 25,
                };
                const crateBags = bagsBySlot.get(activeRack.code) || [];
                return (
                  <div className="mt-4 space-y-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-slate-700">
                      Free / Unassigned bags go in <span className="font-mono text-slate-900">Crate 1 (CR1)</span> or{" "}
                      <span className="font-mono text-slate-900">Crate 2 (CR2)</span> — not Racks A–J.
                    </div>
                    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-3">
                      <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                        <span className="font-mono text-xs font-black text-slate-900">
                          {activeRack.name || `Crate (${activeRack.code})`}
                        </span>
                        <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">
                          {crateBags.length}/{crateSlot.capacity ?? 25} empty bags
                        </span>
                      </div>
                      {crateBags.length === 0 ? (
                        <p className="py-4 text-center text-xs text-slate-400">
                          No unassigned bags placed in {activeRack.code} yet.
                        </p>
                      ) : (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                          {crateBags.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => onInspectBag && onInspectBag(b)}
                              {...bindBagHover(b)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-black text-slate-800 hover:border-slate-400"
                            >
                              {bagDisplayCode(b)}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()
            ) : (
              <div className="mt-4 space-y-2">
                {SHELF_ORDER.map((shelf) => {
                const rowSlots = [1, 2, 3].map((sec) => {
                  const sid = `${activeRack.code}${shelf}${sec}`;
                  return (
                    (slotsByRack.get(activeRack.code) || []).find((s) => s.slotId === sid) || {
                      slotId: sid,
                      rackCode: activeRack.code,
                      shelf,
                      section: sec,
                      purpose: shelf === "U" ? activeRack.upperPurpose || activeRack.purpose : activeRack.purpose,
                      capacity: activeRack.defaultCapacity || 1,
                      usedUnits: 0,
                      bagIds: [],
                      areas: [],
                      excluded: false,
                    }
                  );
                });
                const shelfPurpose = rowSlots[0]?.purpose || activeRack.purpose;
                const shelfAreas = rowSlots[0]?.areas || [];
                const allShelfExcluded = rowSlots.every((s) => s.excluded);

                return (
                  <div
                    key={shelf}
                    className={`rounded-xl border p-2.5 ${
                      allShelfExcluded ? "border-red-200 bg-red-50/40" : "border-slate-200 bg-slate-50/60"
                    }`}
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-black text-white">
                          {shelf === "U" ? "TOP (U)" : `Shelf ${shelf}`}
                        </span>
                        <span
                          className="rounded-md px-2 py-0.5 text-[11px] font-bold"
                          style={{
                            backgroundColor: purposeMeta(shelfPurpose).bg,
                            color: purposeMeta(shelfPurpose).color,
                          }}
                        >
                          {purposeMeta(shelfPurpose).label.split(" (")[0]}
                        </span>
                        {shelfAreas.length > 0 && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                            <FiMapPin size={10} /> {shelfAreas.join(", ")}
                          </span>
                        )}
                      </div>

                      {canEditLayout && editingRack && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            value={shelfPurpose}
                            onChange={(e) => handleUpdateShelfOverride(activeRack.code, shelf, { purpose: e.target.value })}
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold"
                          >
                            {RACK_PURPOSES.map((p) => (
                              <option key={p.id} value={p.id}>{p.label.split(" (")[0]}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              const effectiveShelfAreas =
                                shelfAreas.length > 0
                                  ? shelfAreas
                                  : Array.isArray(activeRack.areas)
                                    ? activeRack.areas
                                    : [];
                              setAreaPickerState({
                                mode: "shelf",
                                rackCode: activeRack.code,
                                shelf,
                                title: `Assign Areas · Rack ${activeRack.code} ${shelf === "U" ? "Top (U)" : `Shelf ${shelf}`}`,
                                subtitle: `Overrides inherited rack areas for racks ${activeRack.code}${shelf}1–${activeRack.code}${shelf}3.`,
                                initialAreas: effectiveShelfAreas,
                              });
                            }}
                            className="rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                          >
                            Shelf Areas ({shelfAreas.length > 0 ? shelfAreas.length : (activeRack.areas?.length || 0)})
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleShelfExclude(activeRack.code, shelf)}
                            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-bold text-slate-600 hover:bg-red-50 hover:text-red-700"
                          >
                            {allShelfExcluded ? "Unblock Shelf" : "Exclude Shelf"}
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2">
                      {rowSlots.map((slot) => {
                        const slotBags = bagsBySlot.get(slot.slotId) || [];
                        const cap = Number(slot.capacity ?? 1);
                        const isBlocked = activeRack.excluded || slot.excluded;
                        const isSelected = selectedSlotId === slot.slotId;
                        const isMaxed = !isBlocked && slotBags.length >= 3;
                        const isShared = !isBlocked && slotBags.length > cap && !isMaxed;
                        const hasConflict = slotBags.some((b) => Boolean(b?.conflict_flag));
                        return (
                          <button
                            key={slot.slotId}
                            type="button"
                            onClick={() => setSelectedSlotId(slot.slotId)}
                            className={`flex flex-col items-start rounded-xl border p-2.5 text-left transition ${
                              isSelected
                                ? "border-[#1390f1] bg-[#1390f1] text-white shadow-md"
                                : hasConflict
                                  ? "border-2 border-fuchsia-500 bg-fuchsia-50 text-fuchsia-950"
                                  : isBlocked
                                    ? "border-red-200 bg-red-50 text-red-800"
                                    : isMaxed
                                      ? "border-rose-300 bg-rose-50 text-slate-900"
                                      : slotBags.length >= cap
                                        ? "border-amber-300 bg-amber-50 text-slate-900"
                                        : slotBags.length > 0
                                          ? "border-emerald-200 bg-white text-slate-900 hover:border-emerald-400"
                                          : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-1">
                              <span className="font-mono text-xs font-black">{slot.slotId}</span>
                              {hasConflict ? (
                                <span
                                  className="rounded px-1.5 py-0.5 text-[9px] font-black uppercase text-white"
                                  style={{ backgroundColor: "#a21caf" }}
                                >
                                  Conflict · {slotBags.length}/{cap}
                                </span>
                              ) : isBlocked ? (
                                <span className="rounded bg-red-600 px-1.5 py-0.5 text-[9px] font-black text-white">OFF</span>
                              ) : isMaxed ? (
                                <span className={`text-[10px] font-black ${isSelected ? "text-rose-200" : "text-rose-700"}`}>
                                  {slotBags.length}/3 · Full
                                </span>
                              ) : isShared ? (
                                <span className={`text-[10px] font-black ${isSelected ? "text-amber-300" : "text-amber-700"}`}>
                                  {slotBags.length}/{cap} · Shared
                                </span>
                              ) : (
                                <span className={`text-[10px] font-bold ${isSelected ? "text-white/90" : "text-[var(--text-muted)]"}`}>
                                  {slotBags.length}/{cap}
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {slotBags.length === 0 ? (
                                <span className={`text-[10px] ${isSelected ? "text-slate-300" : "text-slate-400"}`}>
                                  {isBlocked ? slot.excludeReason || "Excluded" : "Empty"}
                                </span>
                              ) : (
                                slotBags.map((b) => {
                                  const oid = String(b?.current_order_id || "").trim();
                                  const linkedOrd = oid ? ordersByIdMap.get(oid) || null : null;
                                  const staleInfo = evaluateStaleRackBag(b, linkedOrd);
                                  return (
                                    <span
                                      key={b.id}
                                      {...bindBagHover(b)}
                                      className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 font-mono text-[10px] font-extrabold ${
                                        b.conflict_flag
                                          ? "bg-fuchsia-700 text-white"
                                          : staleInfo.isStale
                                            ? "bg-amber-600 text-white"
                                            : b.priority_pinned
                                              ? "bg-rose-600 text-white"
                                              : isSelected
                                                ? "bg-white/20 text-white"
                                                : "bg-slate-900 text-white"
                                      }`}
                                    >
                                      {b.conflict_flag && <FiAlertTriangle size={9} />}
                                      {!b.conflict_flag && b.priority_pinned && <FiStar size={9} />}
                                      {bagDisplayCode(b)}
                                      {staleInfo.isStale && (
                                        <span className="ml-0.5 rounded bg-amber-950/70 px-1 text-[8px] font-black text-amber-100">
                                          24h+
                                        </span>
                                      )}
                                    </span>
                                  );
                                })
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
              </div>
            )}
          </div>
        )}

        {/* Selected Slot Detail Panel */}
        {selectedSlot && (
          <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h4 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                  <FiLayers size={15} className="text-emerald-700" />
                  Rack <span className="font-mono">{selectedSlot.slotId}</span>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600">
                    {selectedSlotBags.length}/{selectedSlot.capacity ?? 1} bags
                  </span>
                </h4>
                <p className="text-xs text-slate-500">
                  {purposeMeta(selectedSlot.purpose).label}
                  {selectedSlot.areas?.length ? ` · Areas: ${selectedSlot.areas.join(", ")}` : ""}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {canEditLayout && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const next = !selectedSlot.excluded;
                        let reason = "";
                        if (next) {
                          const promptRes = window.prompt(`Reason to temporarily exclude rack ${selectedSlot.slotId}:`, "Temporarily used for other storage");
                          if (promptRes === null) return;
                          reason = promptRes;
                        }
                        onUpdateSlot(selectedSlot.slotId, { excluded: next, excludeReason: reason });
                      }}
                      className={`inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-bold ${
                        selectedSlot.excluded
                          ? "bg-emerald-600 text-white"
                          : "border border-red-200 bg-red-50 text-red-700"
                      }`}
                    >
                      <FiSlash size={12} /> {selectedSlot.excluded ? "Re-enable Rack" : "Exclude Rack"}
                    </button>
                    <select
                      value={selectedSlot.purpose}
                      onChange={(e) => onUpdateSlot(selectedSlot.slotId, { purpose: e.target.value })}
                      className="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700"
                    >
                      {RACK_PURPOSES.map((p) => (
                        <option key={p.id} value={p.id}>{p.label.split(" (")[0]}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        setAreaPickerState({
                          mode: "slot",
                          rackCode: selectedSlot.rackCode,
                          shelf: selectedSlot.shelf,
                          slotId: selectedSlot.slotId,
                          title: `Assign Areas · Rack ${selectedSlot.slotId}`,
                          subtitle: "Pins specific delivery/intake areas to this exact rack section.",
                          initialAreas: Array.isArray(selectedSlot.areas) ? selectedSlot.areas : [],
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                    >
                      <FiMapPin size={12} /> Rack Areas ({selectedSlot.areas?.length || 0})
                    </button>
                  </>
                )}
              </div>
            </div>

            {selectedSlotBags.length === 0 ? (
              <p className="py-5 text-center text-xs font-medium text-slate-400">
                No bags currently in rack {selectedSlot.slotId}.
              </p>
            ) : (
              <div className="mt-3 space-y-2">
                {selectedSlotBags.map((b) => {
                  const lm = laneMeta(b.service_lane);
                  const sm = stageMeta(b.bag_stage);
                  const oid = String(b?.current_order_id || "").trim();
                  const linkedOrd = oid ? ordersByIdMap.get(oid) || null : null;
                  const staleInfo = evaluateStaleRackBag(b, linkedOrd);
                  return (
                    <div
                      key={b.id}
                      onClick={() => onInspectBag?.(b)}
                      {...bindBagHover(b)}
                      style={b.conflict_flag ? { backgroundColor: "#fdf4ff", borderColor: "#e879f9" } : undefined}
                      className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl border p-3 ${
                        b.conflict_flag
                          ? "border-2"
                          : staleInfo.isStale
                            ? "border-amber-400 bg-amber-50/70 hover:border-amber-500"
                            : "border-slate-200 bg-slate-50 hover:border-emerald-300"
                      }`}
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-black text-slate-900">{bagDisplayCode(b)}</span>
                          {staleInfo.isStale && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-black uppercase text-white">
                              24h+ ({staleInfo.dwellLabel})
                            </span>
                          )}
                          {b.conflict_flag && (
                            <span
                              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-black uppercase text-white"
                              style={{ backgroundColor: "#a21caf" }}
                            >
                              <FiAlertTriangle size={10} /> CONFLICT
                            </span>
                          )}
                          <span
                            className="rounded-md px-2 py-0.5 text-[10px] font-bold text-white"
                            style={{ backgroundColor: lm.color }}
                          >
                            {lm.label}
                          </span>
                          <span
                            className="rounded-md bg-white px-2 py-0.5 text-[10px] font-bold border border-slate-200"
                            style={{ color: sm.color }}
                          >
                            {sm.label}
                          </span>
                          {b.priority_pinned && (
                            <span className="rounded-md bg-rose-600 px-2 py-0.5 text-[10px] font-black text-white">
                              PINNED {b.priority_pin_note ? `· ${b.priority_pin_note}` : ""}
                            </span>
                          )}
                          {b.assigned_worker_name && (
                            <span className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-800">
                              {b.assigned_worker_name}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-600">
                          <strong>{b.current_customer_name || "Customer"}</strong>
                          {b.current_order_id ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectBag?.(b);
                              }}
                              className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10.5px] font-extrabold text-emerald-800 hover:bg-emerald-100"
                              title="Click for order contents & linked bags"
                            >
                              {b.order_number ? `Order #${b.order_number}` : "Order"}
                              {(orderBagCounts.get(String(b.current_order_id).trim()) || 0) > 1 && (
                                <span className="rounded bg-indigo-600 px-1 text-[9px] font-black text-white">
                                  {orderBagCounts.get(String(b.current_order_id).trim())} bags
                                </span>
                              )}
                            </button>
                          ) : (
                            <span className="font-mono">—</span>
                          )}
                          {b.current_service ? `· ${b.current_service}` : ""}
                        </p>
                        {b.conflict_flag && b.conflict_reason && (
                          <p className="mt-1 text-[11px] font-bold" style={{ color: "#a21caf" }}>
                            Conflict: {b.conflict_reason}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {onInspectBag && (
                          <button
                            type="button"
                            onClick={() => onInspectBag(b)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                          >
                            <FiEdit2 size={12} /> {canEditOrders ? "Edit" : "Inspect"}
                          </button>
                        )}
                        {canEditOrders && (
                          <>
                            {onMarkOrderDelivered && (b.current_order_id || b.conflict_order_id) && (
                              <button
                                type="button"
                                onClick={() => onMarkOrderDelivered(b)}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
                              >
                                <FiCheck size={12} /> Mark Delivered
                              </button>
                            )}
                            {b.conflict_flag
                              ? onClearBagConflict && (
                                  <button
                                    type="button"
                                    onClick={() => onClearBagConflict(b)}
                                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold"
                                    style={{ borderColor: "#e879f9", backgroundColor: "#fdf4ff", color: "#a21caf" }}
                                  >
                                    Clear Conflict
                                  </button>
                                )
                              : onMarkBagConflict && (
                                  <button
                                    type="button"
                                    onClick={() => onMarkBagConflict(b)}
                                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-bold"
                                    style={{ borderColor: "#e879f9", backgroundColor: "#fdf4ff", color: "#a21caf" }}
                                  >
                                    <FiAlertTriangle size={12} /> Conflict
                                  </button>
                                )}
                            <button
                              type="button"
                              onClick={() => {
                                setMoveBagModal(b);
                                setMoveTargetSlot(selectedSlot.slotId);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
                            >
                              <FiMove size={12} /> Move
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if (b.priority_pinned) {
                                  onTogglePinBag(b, false, "");
                                } else {
                                  setPinNoteModal(b);
                                  setPinNoteText(b.priority_pin_note || "");
                                }
                              }}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold ${
                                b.priority_pinned
                                  ? "bg-rose-100 text-rose-700 hover:bg-rose-200"
                                  : "bg-amber-500 text-white hover:bg-amber-600"
                              }`}
                            >
                              <FiStar size={12} /> {b.priority_pinned ? "Unpin" : "Pin Priority"}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Move Bag Modal */}
      {moveBagModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          onClick={() => !saving && setMoveBagModal(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-extrabold text-slate-900">
              Move Bag <span className="font-mono">{bagDisplayCode(moveBagModal)}</span>
            </h3>
            <p className="mt-1 text-xs text-slate-500">Enter or choose destination rack (e.g. A12, D23, F11)</p>
            <input
              disabled={saving}
              value={moveTargetSlot}
              onChange={(e) => setMoveTargetSlot(e.target.value.toUpperCase())}
              placeholder="e.g. A12"
              className="mt-3 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-sm font-black uppercase disabled:bg-slate-100"
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setMoveBagModal(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving || !moveTargetSlot.trim()}
                onClick={async () => {
                  if (!moveTargetSlot.trim() || saving) return;
                  setSaving(true);
                  try {
                    await onMoveBag(moveBagModal, moveTargetSlot.trim());
                    setMoveBagModal(null);
                  } finally {
                    setSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-50"
              >
                <FiCheck size={13} /> {saving ? "Moving..." : "Move Bag"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pin Priority Modal */}
      {pinNoteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm"
          onClick={() => !saving && setPinNoteModal(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-sm font-extrabold text-slate-900">
              Pin Priority · <span className="font-mono">{bagDisplayCode(pinNoteModal)}</span>
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Jumps straight to the top of the worker&apos;s Android queue.
            </p>
            <input
              disabled={saving}
              value={pinNoteText}
              onChange={(e) => setPinNoteText(e.target.value)}
              placeholder="e.g. 8 sarees — iron first"
              className="mt-3 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold disabled:bg-slate-100"
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setPinNoteModal(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (saving) return;
                  setSaving(true);
                  try {
                    await onTogglePinBag(pinNoteModal, true, pinNoteText.trim());
                    setPinNoteModal(null);
                  } finally {
                    setSaving(false);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-rose-600 px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
              >
                <FiStar size={13} /> {saving ? "Pinning..." : "Pin to Top"}
              </button>
            </div>
          </div>
        </div>
      )}

      <AreaPickerPopover
        open={Boolean(areaPickerState)}
        title={areaPickerState?.title || "Assign Areas"}
        subtitle={areaPickerState?.subtitle}
        initialAreas={areaPickerState?.initialAreas || []}
        claimedByOther={areaClaimMap}
        showApplyAllShelvesOption={areaPickerState?.mode === "rack"}
        onSave={async (nextAreas, { applyAllShelves }) => {
          if (!areaPickerState) return;
          if (areaPickerState.mode === "rack") {
            await handleRackFieldChange(areaPickerState.rackCode, {
              areas: nextAreas,
              syncRackAreas: true,
              forceOverrideAllShelves: applyAllShelves,
            });
          } else if (areaPickerState.mode === "shelf") {
            await handleUpdateShelfOverride(areaPickerState.rackCode, areaPickerState.shelf, {
              areas: nextAreas,
            });
          } else if (areaPickerState.mode === "slot" && areaPickerState.slotId) {
            await onUpdateSlot(areaPickerState.slotId, { areas: nextAreas });
          }
        }}
        onClose={() => setAreaPickerState(null)}
      />

      <BagHoverPopover data={bagHover} />
    </div>
    </div>
  );
}
