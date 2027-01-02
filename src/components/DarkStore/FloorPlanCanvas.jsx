import { useEffect, useMemo, useRef, useState } from "react";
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
  purposeStyle,
  RACK_PURPOSES,
  stageMeta,
} from "../../utils/darkStore";
import { normalizeAreaKey } from "../../utils/puneAreas";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { useTheme } from "../../context/ThemeContext";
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
  const { isDark } = useTheme();
  const pStyle = (id) => ({ ...purposeMeta(id), ...purposeStyle(id, isDark) });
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
  const bagsByIdMap = useMemo(() => {
    const m = new Map();
    for (const b of bags || []) {
      if (b?.id) m.set(b.id, b);
    }
    return m;
  }, [bags]);
  const archivedBagsToRelocate = useMemo(() => {
    const out = [];
    const seen = new Set();
    for (const s of slots || []) {
      if (!s.archivedLegacy) continue;
      for (const bid of s.bagIds || []) {
        const b = bagsByIdMap.get(bid);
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

  const isCoarsePointerRef = useRef(null);
  const bindBagHover = (b) => {
    if (!b) return {};
    const onEnter = (e) => {
      if (isCoarsePointerRef.current === null && typeof window !== "undefined") {
        isCoarsePointerRef.current = Boolean(window.matchMedia?.("(pointer: coarse)").matches);
      }
      if (isCoarsePointerRef.current) return;
      const oid = String(b?.current_order_id || "").trim();
      const order = oid ? ordersByIdMap.get(oid) || null : null;
      const siblingBags = oid ? bagsByOrderIdMap.get(oid) || [b] : [b];
      setBagHover({ bag: b, order, siblingBags, x: e.clientX, y: e.clientY });
    };
    return {
      onMouseEnter: onEnter,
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
          className="rounded-xl border p-3.5"
          style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
              <FiAlertTriangle size={14} />
              {conflictBags.length} Conflicted Bag{conflictBags.length === 1 ? "" : "s"} Need Resolution
            </div>
            <span className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
              Missing physically on rack or mismatched with an order. Inspect to clear, mark delivered, or reassign.
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {conflictBags.map((cb) => (
              <div
                key={cb.id}
                className="flex flex-wrap items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs"
                style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--sem-rose-bd)" }}
              >
                <span className="font-mono font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
                  {bagDisplayCode(cb)}
                </span>
                {(cb.conflict_slot_id || cb.slot_id) && (
                  <span
                    className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                    style={{ backgroundColor: "var(--sem-rose-bg)", color: "var(--sem-rose-fg)" }}
                  >
                    {cb.conflict_slot_id || cb.slot_id}
                  </span>
                )}
                {(cb.conflict_order_number || cb.conflict_order_id || cb.current_order_id) && (
                  <span className="text-[10.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                    #{cb.conflict_order_number || cb.conflict_order_id || cb.current_order_id}
                  </span>
                )}
                {cb.conflict_customer_name && (
                  <span className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>· {cb.conflict_customer_name}</span>
                )}
                {onInspectBag && (
                  <button
                    type="button"
                    onClick={() => onInspectBag(cb)}
                    className="console-btn-danger ml-1 px-2 py-0.5 text-[10.5px]"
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
        <div
          className="rounded-xl border p-3.5"
          style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)" }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
              <FiAlertTriangle size={14} />
              {archivedBagsToRelocate.length} bag{archivedBagsToRelocate.length === 1 ? "" : "s"} still linked to archived old racks
            </div>
            <span className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
              Move them onto active Racks A–J so floor workers and riders can scan them cleanly.
            </span>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {archivedBagsToRelocate.map((item) => (
              <div
                key={`${item.slotId}-${item.bagId}`}
                className="flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--sem-amber-bd)" }}
              >
                <span className="font-mono font-semibold" style={{ color: "var(--text-primary)" }}>{bagDisplayCode(item.bag)}</span>
                <span
                  className="rounded px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{ backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }}
                >
                  Old Rack {item.slotId}
                </span>
                {onInspectBag && (
                  <button
                    type="button"
                    onClick={() => onInspectBag(item.bag)}
                    className="console-btn-primary px-2.5 py-1 text-[10.5px]"
                  >
                    Move to New Rack
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : archivedCount > 0 ? (
        <div
          className="flex items-center justify-between rounded-xl border px-3.5 py-2 text-[11px] font-medium"
          style={{
            backgroundColor: "var(--bg-surface-2)",
            borderColor: "var(--border-hairline)",
            color: "var(--text-muted)",
          }}
        >
          <span>{archivedCount} legacy AB racks archived · empty (0 active orders)</span>
          <span
            className="rounded border px-2 py-0.5 font-semibold"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              color: "var(--text-secondary)",
            }}
          >
            Archive intact
          </span>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* LEFT: Visual Ground Floor B2C Map matching physical diagram */}
      <div className="xl:col-span-5">
        <div className="console-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                {layout?.floorLabel || `Ground Floor · B2C Section (${racks.length} Rack Units · ${activeSlots.length} Racks)`}
              </h2>
              <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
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
                    className="console-btn-secondary px-2.5 py-1.5 text-[11px]"
                    title="Reset/sync 10-rack B2C blueprint (A–J, Door, no Desk)"
                  >
                    <FiRefreshCw size={12} /> 10-Rack A–J Blueprint
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setAddingRack((v) => !v)}
                  className="console-btn-primary px-3 py-1.5 text-xs"
                >
                  <FiPlus size={13} /> Add Rack
                </button>
              </div>
            )}
          </div>

          {addingRack && canEditLayout && (
            <form
              onSubmit={handleAddRack}
              className="mb-3 space-y-2 rounded-xl border p-3"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-strong)",
              }}
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold" style={{ color: "var(--text-primary)" }}>
                  New Rack (15 sections: 1–4 + U, columns 1–3)
                </span>
                <button type="button" onClick={() => setAddingRack(false)} style={{ color: "var(--text-muted)" }}><FiX size={14} /></button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  value={newRackForm.code}
                  onChange={(e) => setNewRackForm((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                  placeholder="Letter (G)"
                  className="console-input py-1.5 text-xs font-semibold uppercase"
                  required
                />
                <input
                  value={newRackForm.name}
                  onChange={(e) => setNewRackForm((p) => ({ ...p, name: e.target.value }))}
                  placeholder="Rack name"
                  className="console-input col-span-2 py-1.5 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={newRackForm.purpose}
                  onChange={(e) => setNewRackForm((p) => ({ ...p, purpose: e.target.value }))}
                  className="console-input py-1.5 text-xs"
                >
                  {RACK_PURPOSES.map((p) => (
                    <option key={p.id} value={p.id}>{p.label}</option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={saving}
                  className="console-btn-primary py-1.5 text-xs disabled:opacity-50"
                >
                  {saving ? "Creating..." : "Create Rack (15 sections)"}
                </button>
              </div>
            </form>
          )}

          {/* Floor Canvas */}
          <div
            className="relative w-full overflow-hidden rounded-xl border"
            style={{
              aspectRatio: "3 / 4",
              minHeight: 480,
              backgroundColor: "var(--bg-canvas)",
              borderColor: "var(--border-strong)",
            }}
          >
            {/* Subtle floor dot grid */}
            <div
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage: "radial-gradient(circle, var(--border-strong) 1px, transparent 1px)",
                backgroundSize: "20px 20px",
              }}
            />

            {/* Static floor landmarks from diagram */}
            {landmarks.map((lm) => {
              const isEntrance = lm.kind === "entrance";
              const isMachine = lm.kind === "machine";
              const isDesk = lm.kind === "desk";
              const isDoor = lm.kind === "door";
              const isLShape = lm.shape === "l_top_right";
              const lmStyle = isEntrance
                ? {
                    backgroundColor: "var(--sem-emerald-bg)",
                    borderColor: "var(--sem-emerald-bd)",
                    color: "var(--sem-emerald-fg)",
                  }
                : isDoor
                  ? {
                      backgroundColor: "var(--sem-amber-bg)",
                      borderColor: "var(--sem-amber-bd)",
                      color: "var(--sem-amber-fg)",
                      borderStyle: "dashed",
                    }
                  : isMachine
                    ? {
                        backgroundColor: "var(--accent-soft)",
                        borderColor: "var(--accent-border)",
                        color: "var(--accent-ink)",
                      }
                    : isDesk
                      ? {
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-strong)",
                          color: "var(--text-secondary)",
                        }
                      : {
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        };
              return (
                <div
                  key={lm.id}
                  style={{
                    left: `${lm.x}%`,
                    top: `${lm.y}%`,
                    width: `${lm.w}%`,
                    height: `${lm.h}%`,
                    ...lmStyle,
                    ...(isLShape
                      ? { clipPath: "polygon(0 0, 100% 0, 100% 100%, 66% 100%, 66% 45%, 0 45%)" }
                      : {}),
                  }}
                  className={`absolute flex flex-col ${isLShape ? "items-end justify-start pt-2 pr-2" : "items-center justify-center"} rounded-lg border px-1.5 text-center select-none`}
                >
                  <span className="text-[10px] font-semibold leading-tight tracking-tight">
                    {lm.label}
                  </span>
                </div>
              );
            })}

            {/* Clickable Racks & Crates */}
            {racks.map((r) => {
              const st = rackStats[r.code] || { used: 0, cap: 30, blockedSlots: 0 };
              const pm = pStyle(r.purpose);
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
                    backgroundColor: r.excluded
                      ? "var(--sem-rose-bg)"
                      : st.conflictCount > 0
                        ? "var(--sem-violet-bg)"
                        : pm.bg,
                    borderColor: isSelected
                      ? "var(--accent)"
                      : r.excluded
                        ? "var(--sem-rose-bd)"
                        : st.conflictCount > 0
                          ? "var(--sem-violet-bd)"
                          : pm.border,
                    boxShadow: isSelected ? "0 0 0 2px var(--accent-soft)" : undefined,
                  }}
                  className={`absolute flex flex-col items-center justify-center rounded-lg border ${isSelected ? "border-2 z-20" : isCrate ? "border-dashed z-10" : "z-10"} px-1 transition-all`}
                >
                  <div className="flex items-center gap-1">
                    <span
                      className={`${isCrate ? "text-[11px]" : "text-sm"} font-bold leading-none`}
                      style={{
                        color: r.excluded
                          ? "var(--sem-rose-fg)"
                          : st.conflictCount > 0
                            ? "var(--sem-violet-fg)"
                            : pm.color,
                      }}
                    >
                      {isCrate ? (r.code === "CR2" ? "Crate 2" : r.code === "CR1" ? "Crate 1" : r.name) : r.code}
                    </span>
                    {r.excluded && (
                      <span
                        className="rounded px-1 py-0.5 text-[8px] font-bold uppercase"
                        style={{ backgroundColor: "var(--sem-rose-fg)", color: "var(--bg-canvas)" }}
                      >
                        OFF
                      </span>
                    )}
                    {!r.excluded && st.conflictCount > 0 && (
                      <span
                        className="rounded px-1 py-0.5 text-[8px] font-bold uppercase"
                        style={{ backgroundColor: "var(--sem-violet-fg)", color: "var(--bg-canvas)" }}
                      >
                        {st.conflictCount} CF
                      </span>
                    )}
                  </div>
                  <span className="tabular mt-0.5 text-[9px] font-semibold leading-none" style={{ color: "var(--text-secondary)" }}>
                    {isCrate ? `${r.code} · ${st.used}/${st.cap}` : `${st.used}/${st.cap} bags`}
                  </span>
                  <div
                    className="mt-1 h-1 w-4/5 overflow-hidden rounded-full"
                    style={{ backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.08)" }}
                  >
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${pct}%`,
                        backgroundColor: r.excluded || pct >= 85 ? "var(--sem-rose-fg)" : pm.color,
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
              const pm = pStyle(r.purpose);
              const isAct = activeRack?.code === r.code;
              return (
                <button
                  key={r.code}
                  type="button"
                  title={`${r.name || r.label || `Rack ${r.code}`} · ${pm.label}`}
                  onClick={() => {
                    setSelectedRackCode(r.code);
                    setSelectedSlotId(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 text-[11px] font-semibold transition-colors"
                  style={
                    isAct
                      ? {
                          backgroundColor: "var(--accent-soft)",
                          borderColor: "var(--accent)",
                          color: "var(--accent-ink)",
                        }
                      : {
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                          color: "var(--text-secondary)",
                        }
                  }
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: r.excluded ? "var(--sem-rose-fg)" : pm.color }} />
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
          <div className="console-card p-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
              <div>
                <div className="flex items-center gap-2.5">
                  <span
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border text-sm font-bold"
                    style={{
                      backgroundColor: activeRack.excluded ? "var(--sem-rose-bg)" : pStyle(activeRack.purpose).bg,
                      borderColor: activeRack.excluded ? "var(--sem-rose-bd)" : pStyle(activeRack.purpose).border,
                      color: activeRack.excluded ? "var(--sem-rose-fg)" : pStyle(activeRack.purpose).color,
                    }}
                  >
                    {activeRack.code}
                  </span>
                  <div>
                    <h3 className="font-display text-[15px] font-semibold" style={{ color: "var(--text-primary)" }}>
                      {activeRack.name || activeRack.label || `Rack ${activeRack.code}`}
                    </h3>
                    <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                      Main: <strong style={{ color: "var(--text-secondary)" }}>{purposeMeta(activeRack.purpose).label}</strong> · Top (U):{" "}
                      <strong style={{ color: "var(--text-secondary)" }}>{purposeMeta(activeRack.upperPurpose || activeRack.purpose).label}</strong>
                    </p>
                    {Array.isArray(activeRack.areas) && activeRack.areas.length > 0 && (
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <span className="text-[10px] font-semibold uppercase" style={{ color: "var(--text-muted)" }}>Rack Areas:</span>
                        {activeRack.areas.map((a) => (
                          <span
                            key={a}
                            className="rounded border px-1.5 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: "var(--bg-surface-2)",
                              borderColor: "var(--border-hairline)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {a}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {activeRack.excluded && (
                  <p
                    className="mt-2 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor: "var(--sem-rose-bg)",
                      borderColor: "var(--sem-rose-bd)",
                      color: "var(--sem-rose-fg)",
                    }}
                  >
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
                    className="console-btn-secondary px-3 py-1.5 text-xs"
                  >
                    <FiMapPin size={13} /> Rack Areas ({Array.isArray(activeRack.areas) ? activeRack.areas.length : 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingRack((v) => !v)}
                    className="console-btn-secondary px-3 py-1.5 text-xs"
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
                    className="console-btn-secondary px-3 py-1.5 text-xs"
                    style={
                      activeRack.excluded
                        ? {
                            backgroundColor: "var(--sem-emerald-bg)",
                            borderColor: "var(--sem-emerald-bd)",
                            color: "var(--sem-emerald-fg)",
                          }
                        : {
                            backgroundColor: "var(--sem-rose-bg)",
                            borderColor: "var(--sem-rose-bd)",
                            color: "var(--sem-rose-fg)",
                          }
                    }
                  >
                    <FiSlash size={13} /> {activeRack.excluded ? "Re-enable Rack" : "Exclude Rack"}
                  </button>
                </div>
              )}
            </div>

            {/* Inline Rack Editor */}
            {editingRack && canEditLayout && (
              <div
                className="mt-3 space-y-3 rounded-xl border p-3"
                style={{
                  backgroundColor: "var(--bg-surface-2)",
                  borderColor: "var(--border-hairline)",
                }}
              >
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <div>
                    <label className="block text-[10px] font-semibold uppercase" style={{ color: "var(--text-muted)" }}>Rack Code / Alphabet</label>
                    <input
                      key={`code-${activeRack.code}`}
                      defaultValue={activeRack.code}
                      onBlur={(e) => handleRenameRackCode(activeRack.code, e.target.value)}
                      className="console-input mt-1 py-1.5 text-xs font-semibold uppercase"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-semibold uppercase" style={{ color: "var(--text-muted)" }}>Rack Name</label>
                    <input
                      key={`name-${activeRack.code}`}
                      defaultValue={activeRack.name || activeRack.label || `Rack ${activeRack.code}`}
                      onBlur={(e) => {
                        const v = e.target.value.trim();
                        if (v && v !== (activeRack.name || activeRack.label)) {
                          handleRackFieldChange(activeRack.code, { name: v, label: v });
                        }
                      }}
                      className="console-input mt-1 py-1.5 text-xs"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="block text-[10px] font-semibold uppercase" style={{ color: "var(--text-muted)" }}>Default Purpose (Shelves 1–4)</label>
                    <select
                      value={activeRack.purpose}
                      onChange={(e) => handleRackFieldChange(activeRack.code, { purpose: e.target.value, syncShelfPurposes: true })}
                      className="console-input mt-1 py-1.5 text-xs"
                    >
                      {RACK_PURPOSES.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase" style={{ color: "var(--text-muted)" }}>Upper Shelf (U) Purpose</label>
                    <select
                      value={activeRack.upperPurpose || activeRack.purpose}
                      onChange={(e) => handleRackFieldChange(activeRack.code, { upperPurpose: e.target.value, syncUpperPurpose: true })}
                      className="console-input mt-1 py-1.5 text-xs"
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
                    <div
                      className="rounded-xl border px-3.5 py-2.5 text-xs font-medium"
                      style={{
                        backgroundColor: "var(--bg-surface-2)",
                        borderColor: "var(--border-hairline)",
                        color: "var(--text-secondary)",
                      }}
                    >
                      Free / Unassigned bags go in <span className="font-mono font-semibold" style={{ color: "var(--text-primary)" }}>Crate 1 (CR1)</span> or{" "}
                      <span className="font-mono font-semibold" style={{ color: "var(--text-primary)" }}>Crate 2 (CR2)</span>, not Racks A–J.
                    </div>
                    <div
                      className="rounded-xl border border-dashed p-3"
                      style={{
                        backgroundColor: "var(--bg-surface)",
                        borderColor: "var(--border-strong)",
                      }}
                    >
                      <div className="flex items-center justify-between border-b pb-2" style={{ borderColor: "var(--border-hairline)" }}>
                        <span className="font-mono text-xs font-semibold" style={{ color: "var(--text-primary)" }}>
                          {activeRack.name || `Crate (${activeRack.code})`}
                        </span>
                        <span
                          className="tabular rounded px-2 py-0.5 text-[11px] font-semibold"
                          style={{
                            backgroundColor: "var(--bg-surface-2)",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {crateBags.length}/{crateSlot.capacity ?? 25} empty bags
                        </span>
                      </div>
                      {crateBags.length === 0 ? (
                        <p className="py-4 text-center text-xs" style={{ color: "var(--text-muted)" }}>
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
                              className="console-btn-secondary px-2.5 py-1 font-mono text-xs font-semibold"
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
                const sp = pStyle(shelfPurpose);
                const shelfAreas = rowSlots[0]?.areas || [];
                const allShelfExcluded = rowSlots.every((s) => s.excluded);

                return (
                  <div
                    key={shelf}
                    className="rounded-xl border p-2.5"
                    style={
                      allShelfExcluded
                        ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)" }
                        : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)" }
                    }
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="rounded-md border px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            backgroundColor: "var(--bg-surface)",
                            borderColor: "var(--border-strong)",
                            color: "var(--text-primary)",
                          }}
                        >
                          {shelf === "U" ? "TOP (U)" : `Shelf ${shelf}`}
                        </span>
                        <span
                          className="rounded-md border px-2 py-0.5 text-[10.5px] font-semibold"
                          style={{
                            backgroundColor: sp.bg,
                            borderColor: sp.border,
                            color: sp.color,
                          }}
                        >
                          {sp.label.split(" (")[0]}
                        </span>
                        {shelfAreas.length > 0 && (
                          <span
                            className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: "var(--bg-surface)",
                              borderColor: "var(--border-hairline)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            <FiMapPin size={10} /> {shelfAreas.join(", ")}
                          </span>
                        )}
                      </div>

                      {canEditLayout && editingRack && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            value={shelfPurpose}
                            onChange={(e) => handleUpdateShelfOverride(activeRack.code, shelf, { purpose: e.target.value })}
                            className="console-input w-auto py-1 text-[11px]"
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
                            className="console-btn-secondary px-2 py-1 text-[11px]"
                          >
                            Shelf Areas ({shelfAreas.length > 0 ? shelfAreas.length : (activeRack.areas?.length || 0)})
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleShelfExclude(activeRack.code, shelf)}
                            className="console-btn-secondary px-2 py-1 text-[11px]"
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
                        const tileStyle = isSelected
                          ? {
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent)",
                              color: "var(--text-primary)",
                            }
                          : hasConflict
                            ? {
                                backgroundColor: "var(--sem-violet-bg)",
                                borderColor: "var(--sem-violet-bd)",
                                color: "var(--sem-violet-fg)",
                              }
                            : isBlocked || isMaxed
                              ? {
                                  backgroundColor: "var(--sem-rose-bg)",
                                  borderColor: "var(--sem-rose-bd)",
                                  color: "var(--sem-rose-fg)",
                                }
                              : slotBags.length >= cap
                                ? {
                                    backgroundColor: "var(--sem-amber-bg)",
                                    borderColor: "var(--sem-amber-bd)",
                                    color: "var(--text-primary)",
                                  }
                                : {
                                    backgroundColor: "var(--bg-surface)",
                                    borderColor: "var(--border-hairline)",
                                    color: "var(--text-primary)",
                                  };
                        return (
                          <button
                            key={slot.slotId}
                            type="button"
                            onClick={() => setSelectedSlotId(slot.slotId)}
                            style={tileStyle}
                            className={`flex flex-col items-start rounded-lg border ${hasConflict || isSelected ? "border-2" : ""} p-2.5 text-left transition-colors`}
                          >
                            <div className="flex w-full items-center justify-between gap-1">
                              <span className="font-mono text-xs font-semibold">{slot.slotId}</span>
                              {hasConflict ? (
                                <span
                                  className="rounded px-1.5 py-0.5 text-[9px] font-bold uppercase"
                                  style={{ backgroundColor: "var(--sem-violet-fg)", color: "var(--bg-canvas)" }}
                                >
                                  Conflict · {slotBags.length}/{cap}
                                </span>
                              ) : isBlocked ? (
                                <span
                                  className="rounded px-1.5 py-0.5 text-[9px] font-bold"
                                  style={{ backgroundColor: "var(--sem-rose-fg)", color: "var(--bg-canvas)" }}
                                >
                                  OFF
                                </span>
                              ) : isMaxed ? (
                                <span className="tabular text-[10px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
                                  {slotBags.length}/3 · Full
                                </span>
                              ) : isShared ? (
                                <span className="tabular text-[10px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
                                  {slotBags.length}/{cap} · Shared
                                </span>
                              ) : (
                                <span className="tabular text-[10px] font-medium" style={{ color: isSelected ? "var(--accent-ink)" : "var(--text-muted)" }}>
                                  {slotBags.length}/{cap}
                                </span>
                              )}
                            </div>
                            <div className="mt-1.5 flex flex-wrap gap-1">
                              {slotBags.length === 0 ? (
                                <span className="text-[10px]" style={{ color: "var(--text-muted)" }}>
                                  {isBlocked ? slot.excludeReason || "Excluded" : "Empty"}
                                </span>
                              ) : (
                                slotBags.map((b) => {
                                  const oid = String(b?.current_order_id || "").trim();
                                  const linkedOrd = oid ? ordersByIdMap.get(oid) || null : null;
                                  const staleInfo = evaluateStaleRackBag(b, linkedOrd);
                                  const chipStyle = b.conflict_flag
                                    ? {
                                        backgroundColor: "var(--sem-violet-bg)",
                                        borderColor: "var(--sem-violet-bd)",
                                        color: "var(--sem-violet-fg)",
                                      }
                                    : staleInfo.isStale
                                      ? {
                                          backgroundColor: "var(--sem-amber-bg)",
                                          borderColor: "var(--sem-amber-bd)",
                                          color: "var(--sem-amber-fg)",
                                        }
                                      : b.priority_pinned
                                        ? {
                                            backgroundColor: "var(--sem-rose-bg)",
                                            borderColor: "var(--sem-rose-bd)",
                                            color: "var(--sem-rose-fg)",
                                          }
                                        : {
                                            backgroundColor: "var(--bg-elevated)",
                                            borderColor: "var(--border-strong)",
                                            color: "var(--text-primary)",
                                          };
                                  return (
                                    <span
                                      key={b.id}
                                      {...bindBagHover(b)}
                                      style={chipStyle}
                                      className="inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                                    >
                                      {b.conflict_flag && <FiAlertTriangle size={9} />}
                                      {!b.conflict_flag && b.priority_pinned && <FiStar size={9} />}
                                      {bagDisplayCode(b)}
                                      {staleInfo.isStale && (
                                        <span className="ml-0.5 text-[8.5px] font-bold opacity-85">24h+</span>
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
          <div className="console-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
              <div>
                <h4 className="font-display flex items-center gap-2 text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                  <FiLayers size={14} style={{ color: "var(--text-muted)" }} />
                  Rack <span className="font-mono">{selectedSlot.slotId}</span>
                  <span
                    className="tabular rounded-md border px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: "var(--bg-surface-2)",
                      borderColor: "var(--border-hairline)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    {selectedSlotBags.length}/{selectedSlot.capacity ?? 1} bags
                  </span>
                </h4>
                <p className="text-[11.5px]" style={{ color: "var(--text-muted)" }}>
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
                      className="console-btn-secondary px-3 py-1.5 text-xs"
                      style={
                        selectedSlot.excluded
                          ? {
                              backgroundColor: "var(--sem-emerald-bg)",
                              borderColor: "var(--sem-emerald-bd)",
                              color: "var(--sem-emerald-fg)",
                            }
                          : {
                              backgroundColor: "var(--sem-rose-bg)",
                              borderColor: "var(--sem-rose-bd)",
                              color: "var(--sem-rose-fg)",
                            }
                      }
                    >
                      <FiSlash size={12} /> {selectedSlot.excluded ? "Re-enable Rack" : "Exclude Rack"}
                    </button>
                    <select
                      value={selectedSlot.purpose}
                      onChange={(e) => onUpdateSlot(selectedSlot.slotId, { purpose: e.target.value })}
                      className="console-input w-auto py-1.5 text-xs"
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
                      className="console-btn-secondary px-3 py-1.5 text-xs"
                    >
                      <FiMapPin size={12} /> Rack Areas ({selectedSlot.areas?.length || 0})
                    </button>
                  </>
                )}
              </div>
            </div>

            {selectedSlotBags.length === 0 ? (
              <p className="py-5 text-center text-xs" style={{ color: "var(--text-muted)" }}>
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
                      style={
                        b.conflict_flag
                          ? { backgroundColor: "var(--sem-violet-bg)", borderColor: "var(--sem-violet-bd)" }
                          : staleInfo.isStale
                            ? { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)" }
                            : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)" }
                      }
                      className="flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-xl border p-3 transition-colors"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-sm font-semibold" style={{ color: "var(--text-primary)" }}>{bagDisplayCode(b)}</span>
                          {staleInfo.isStale && (
                            <span
                              className="rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase"
                              style={{
                                backgroundColor: "var(--sem-amber-bg)",
                                borderColor: "var(--sem-amber-bd)",
                                color: "var(--sem-amber-fg)",
                              }}
                            >
                              24h+ ({staleInfo.dwellLabel})
                            </span>
                          )}
                          {b.conflict_flag && (
                            <span
                              className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase"
                              style={{
                                backgroundColor: "var(--sem-violet-bg)",
                                borderColor: "var(--sem-violet-bd)",
                                color: "var(--sem-violet-fg)",
                              }}
                            >
                              <FiAlertTriangle size={10} /> Conflict
                            </span>
                          )}
                          <span
                            className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: "var(--bg-surface)",
                              borderColor: "var(--border-hairline)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: lm.color }} />
                            {lm.label}
                          </span>
                          <span
                            className="rounded-md border px-2 py-0.5 text-[10px] font-medium"
                            style={{
                              backgroundColor: "var(--bg-surface)",
                              borderColor: "var(--border-hairline)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {sm.label}
                          </span>
                          {b.priority_pinned && (
                            <span
                              className="rounded-md border px-2 py-0.5 text-[10px] font-semibold"
                              style={{
                                backgroundColor: "var(--sem-rose-bg)",
                                borderColor: "var(--sem-rose-bd)",
                                color: "var(--sem-rose-fg)",
                              }}
                            >
                              Pinned {b.priority_pin_note ? `· ${b.priority_pin_note}` : ""}
                            </span>
                          )}
                          {b.assigned_worker_name && (
                            <span
                              className="rounded-md border px-2 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: "var(--accent-soft)",
                                borderColor: "var(--accent-border)",
                                color: "var(--accent-ink)",
                              }}
                            >
                              {b.assigned_worker_name}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs" style={{ color: "var(--text-secondary)" }}>
                          <strong style={{ color: "var(--text-primary)" }}>{b.current_customer_name || "Customer"}</strong>
                          {b.current_order_id ? (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onInspectBag?.(b);
                              }}
                              className="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-semibold"
                              style={{
                                backgroundColor: "var(--bg-surface)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--text-primary)",
                              }}
                              title="Click for order contents & linked bags"
                            >
                              {b.order_number ? `Order #${b.order_number}` : "Order"}
                              {(orderBagCounts.get(String(b.current_order_id).trim()) || 0) > 1 && (
                                <span
                                  className="rounded px-1 text-[9px] font-semibold"
                                  style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent-ink)" }}
                                >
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
                          <p className="mt-1 text-[11px] font-semibold" style={{ color: "var(--sem-violet-fg)" }}>
                            Conflict: {b.conflict_reason}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        {onInspectBag && (
                          <button
                            type="button"
                            onClick={() => onInspectBag(b)}
                            className="console-btn-secondary px-2.5 py-1.5 text-xs"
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
                                className="console-btn-secondary px-2.5 py-1.5 text-xs"
                                style={{
                                  backgroundColor: "var(--sem-emerald-bg)",
                                  borderColor: "var(--sem-emerald-bd)",
                                  color: "var(--sem-emerald-fg)",
                                }}
                              >
                                <FiCheck size={12} /> Mark Delivered
                              </button>
                            )}
                            {b.conflict_flag
                              ? onClearBagConflict && (
                                  <button
                                    type="button"
                                    onClick={() => onClearBagConflict(b)}
                                    className="console-btn-secondary px-2.5 py-1.5 text-xs"
                                    style={{
                                      borderColor: "var(--sem-violet-bd)",
                                      backgroundColor: "var(--sem-violet-bg)",
                                      color: "var(--sem-violet-fg)",
                                    }}
                                  >
                                    Clear Conflict
                                  </button>
                                )
                              : onMarkBagConflict && (
                                  <button
                                    type="button"
                                    onClick={() => onMarkBagConflict(b)}
                                    className="console-btn-secondary px-2.5 py-1.5 text-xs"
                                    style={{
                                      borderColor: "var(--sem-violet-bd)",
                                      backgroundColor: "var(--sem-violet-bg)",
                                      color: "var(--sem-violet-fg)",
                                    }}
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
                              className="console-btn-secondary px-2.5 py-1.5 text-xs"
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
                              className="console-btn-secondary px-2.5 py-1.5 text-xs"
                              style={
                                b.priority_pinned
                                  ? {
                                      backgroundColor: "var(--sem-rose-bg)",
                                      borderColor: "var(--sem-rose-bd)",
                                      color: "var(--sem-rose-fg)",
                                    }
                                  : {
                                      backgroundColor: "var(--sem-amber-bg)",
                                      borderColor: "var(--sem-amber-bd)",
                                      color: "var(--sem-amber-fg)",
                                    }
                              }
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
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !saving && setMoveBagModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Move Bag"
            className="w-full max-w-sm rounded-2xl border p-5"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              boxShadow: "var(--shadow-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-[14.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Move Bag <span className="font-mono">{bagDisplayCode(moveBagModal)}</span>
            </h3>
            <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>Enter or choose destination rack (e.g. A12, D23, F11)</p>
            <input
              disabled={saving}
              value={moveTargetSlot}
              onChange={(e) => setMoveTargetSlot(e.target.value.toUpperCase())}
              placeholder="e.g. A12"
              className="console-input mt-3 py-2 font-mono text-sm font-semibold uppercase disabled:opacity-60"
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setMoveBagModal(null)}
                className="console-btn-secondary px-3.5 py-2 text-xs disabled:opacity-50"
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
                className="console-btn-primary px-4 py-2 text-xs disabled:opacity-50"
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
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => !saving && setPinNoteModal(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pin Priority"
            className="w-full max-w-sm rounded-2xl border p-5"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              boxShadow: "var(--shadow-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-[14.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Pin Priority · <span className="font-mono">{bagDisplayCode(pinNoteModal)}</span>
            </h3>
            <p className="mt-1 text-xs" style={{ color: "var(--text-muted)" }}>
              Jumps straight to the top of the worker&apos;s Android queue.
            </p>
            <input
              disabled={saving}
              value={pinNoteText}
              onChange={(e) => setPinNoteText(e.target.value)}
              placeholder="e.g. 8 sarees — iron first"
              className="console-input mt-3 py-2 text-xs disabled:opacity-60"
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => setPinNoteModal(null)}
                className="console-btn-secondary px-3.5 py-2 text-xs disabled:opacity-50"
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
                className="console-btn-danger px-4 py-2 text-xs disabled:opacity-50"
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
