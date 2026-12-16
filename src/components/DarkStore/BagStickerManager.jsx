import { useEffect, useMemo, useState } from "react";
import {
  FiCheckCircle,
  FiEdit3,
  FiPlus,
  FiPrinter,
  FiRefreshCw,
  FiSearch,
  FiTrash2,
  FiX,
} from "react-icons/fi";
import {
  bagIsInCirculation,
  generateQrDataUrl,
  generateShortCode,
  isShortCode,
  laneMeta,
  printBagStickers,
  stageMeta,
} from "../../utils/darkStore";
import DestructiveConfirmModal from "../Shared/DestructiveConfirmModal";

const FILTERS = [
  { id: "all", label: "All Bags" },
  { id: "circulation", label: "In Circulation" },
  { id: "free", label: "Free / Unassigned" },
  { id: "legacy", label: "Legacy Only (No 4-Char)" },
  { id: "pending_paste", label: "Pending Paste" },
  { id: "migrated", label: "4-Char Active" },
];

export default function BagStickerManager({
  bags,
  onGenerateShortCode,
  onConfirmPasted,
  onReassignShortCode,
  onCreateNewBags,
  onDeleteBag,
  onUnassignBag,
  onInspectBag,
  canEdit = true,
  canEditOrders = true,
  canDelete = true,
}) {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [busyId, setBusyId] = useState("");

  // Editable Sticker Studio modal
  const [stickerModalBags, setStickerModalBags] = useState(null);
  const [stickerHeader, setStickerHeader] = useState("ANDES LAUNDRY");
  const [stickerFooter, setStickerFooter] = useState("");
  const [stickerCols, setStickerCols] = useState(3);
  const [showLegacyOnSticker, setShowLegacyOnSticker] = useState(true);
  const [previewQrUrl, setPreviewQrUrl] = useState("");

  // Add new bag modal
  const [addOpen, setAddOpen] = useState(false);
  const [newBagCount, setNewBagCount] = useState(1);
  const [customBagCode, setCustomBagCode] = useState("");
  const [confirmBagAction, setConfirmBagAction] = useState(null); // { kind: "delete" | "free" | "paste", bag, pendingShort }

  const existingCodesSet = useMemo(() => {
    const s = new Set();
    for (const b of bags || []) {
      s.add(String(b.id || "").toUpperCase());
      if (b.short_code) s.add(String(b.short_code).toUpperCase());
      if (b.pending_short_code) s.add(String(b.pending_short_code).toUpperCase());
    }
    return s;
  }, [bags]);

  const counts = useMemo(() => {
    let circulation = 0;
    let free = 0;
    let legacy = 0;
    let pending = 0;
    let migrated = 0;
    for (const b of bags || []) {
      if (bagIsInCirculation(b)) circulation += 1;
      else free += 1;
      const hasActiveShort = isShortCode(b.id) || Boolean(b.short_code && b.pasted_confirmed_at);
      const hasPending = Boolean(b.pending_short_code && !b.pasted_confirmed_at);
      if (hasActiveShort) migrated += 1;
      else if (hasPending) pending += 1;
      else legacy += 1;
    }
    return { all: (bags || []).length, circulation, free, legacy, pending_paste: pending, migrated };
  }, [bags]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (bags || []).filter((b) => {
      const inCirc = bagIsInCirculation(b);
      const hasActiveShort = isShortCode(b.id) || Boolean(b.short_code && b.pasted_confirmed_at);
      const hasPending = Boolean(b.pending_short_code && !b.pasted_confirmed_at);
      if (filter === "circulation" && !inCirc) return false;
      if (filter === "free" && inCirc) return false;
      if (filter === "legacy" && (hasActiveShort || hasPending)) return false;
      if (filter === "pending_paste" && !hasPending) return false;
      if (filter === "migrated" && !hasActiveShort) return false;
      if (!q) return true;
      return [b.id, b.short_code, b.pending_short_code, b.current_order_id, b.current_customer_name, b.slot_id]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [bags, filter, search]);

  useEffect(() => {
    let alive = true;
    const first = stickerModalBags?.[0];
    if (!first) {
      setPreviewQrUrl("");
      return undefined;
    }
    const code = first.pending_short_code || first.short_code || first.id;
    generateQrDataUrl(code, 220).then((url) => {
      if (alive) setPreviewQrUrl(url);
    });
    return () => {
      alive = false;
    };
  }, [stickerModalBags]);

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openStickerStudioFor = (list) => {
    const ready = list.filter((b) => b.pending_short_code || b.short_code || isShortCode(b.id));
    if (!ready.length) {
      window.alert("Generate a 4-char QR code on at least one selected bag first.");
      return;
    }
    setStickerModalBags(ready);
  };

  const handlePrintNow = async () => {
    if (!stickerModalBags?.length) return;
    try {
      await printBagStickers(
        stickerModalBags.map((b) => ({
          code: b.pending_short_code || b.short_code || b.id,
          legacyId: b.id,
          headerText: stickerHeader,
          customNote: stickerFooter,
        })),
        {
          columns: stickerCols,
          showLegacy: showLegacyOnSticker,
          headerText: stickerHeader,
          footerNote: stickerFooter,
        }
      );
    } catch (err) {
      window.alert(err?.message || "Could not open print sheet (check pop-up blocker).");
    }
  };

  const handleCreateBagsSubmit = async (e) => {
    e.preventDefault();
    setBusyId("__create");
    try {
      const codes = [];
      const tempSet = new Set(existingCodesSet);
      if (customBagCode.trim()) {
        const clean = customBagCode.trim().toUpperCase();
        if (tempSet.has(clean)) {
          window.alert(`Bag ID "${clean}" already exists.`);
          return;
        }
        codes.push(clean);
      } else {
        const n = Math.max(1, Math.min(50, Number(newBagCount) || 1));
        for (let i = 0; i < n; i += 1) {
          const c = generateShortCode(tempSet);
          tempSet.add(c);
          codes.push(c);
        }
      }
      const created = await onCreateNewBags(codes);
      setAddOpen(false);
      setCustomBagCode("");
      setNewBagCount(1);
      if (created?.length) setStickerModalBags(created);
    } finally {
      setBusyId("");
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Filter Pills */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFilter(f.id)}
            className={`rounded-2xl border p-3 text-left transition ${
              filter === f.id
                ? "border-[#112d25] bg-[#112d25] text-white shadow-sm"
                : "border-slate-200 bg-white text-slate-800 hover:border-slate-300"
            }`}
          >
            <div className="text-xl font-black">{counts[f.id]}</div>
            <div className={`text-[11px] font-bold ${filter === f.id ? "text-[#bceb90]" : "text-slate-500"}`}>
              {f.label}
            </div>
          </button>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
        <div className="relative min-w-[240px] flex-1">
          <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={14} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search bag ID, 4-char QR, order #, customer, or slot..."
            className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-xs font-semibold text-slate-800 outline-none focus:border-emerald-600 focus:bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => openStickerStudioFor((bags || []).filter((b) => selectedIds.has(b.id)))}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-indigo-700"
            >
              <FiPrinter size={13} /> Print Selected ({selectedIds.size})
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#112d25] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1a4337]"
            >
              <FiPlus size={14} /> Add New Bag(s)
            </button>
          )}
        </div>
      </div>

      {/* Bag Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-9 px-3 py-3">
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && filtered.every((b) => selectedIds.has(b.id))}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds(new Set(filtered.map((b) => b.id)));
                      else setSelectedIds(new Set());
                    }}
                  />
                </th>
                <th className="px-3 py-3">Bag ID &amp; 4-Char QR</th>
                <th className="px-3 py-3">Status &amp; Slot</th>
                <th className="px-3 py-3">Current Order / Lane</th>
                <th className="px-3 py-3 text-right">Actions (On-Demand QR)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                    No jute bags match this filter.
                  </td>
                </tr>
              )}
              {filtered.map((b) => {
                const inCirc = bagIsInCirculation(b);
                const activeShort = isShortCode(b.id)
                  ? b.id
                  : b.pasted_confirmed_at
                    ? b.short_code
                    : null;
                const pendingShort = !b.pasted_confirmed_at ? b.pending_short_code : null;
                const printableCode = pendingShort || activeShort;
                const busy = busyId === b.id;

                return (
                  <tr
                    key={b.id}
                    onClick={() => onInspectBag?.(b)}
                    className="cursor-pointer hover:bg-slate-50/70"
                  >
                    <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(b.id)}
                        onChange={() => toggleSelect(b.id)}
                      />
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-sm font-black text-slate-900">
                          {activeShort || b.id}
                        </span>
                        {activeShort && activeShort !== b.id && (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                            ACTIVE · Old: {b.id}
                          </span>
                        )}
                        {canEdit && pendingShort && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-black text-amber-900">
                            New QR: {pendingShort} (Not pasted yet)
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {inCirc ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                            In Circulation
                          </span>
                        ) : (
                          <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                            Free
                          </span>
                        )}
                        {b.slot_id && (
                          <span className="rounded-md bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] font-black text-[#bceb90]">
                            Slot {b.slot_id}
                          </span>
                        )}
                        {b.bag_stage && (
                          <span className="text-[11px] font-semibold text-slate-500">
                            {stageMeta(b.bag_stage).label}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {inCirc ? (
                        <div>
                          <div className="font-bold text-slate-800">
                            {b.current_customer_name || "Customer"}{" "}
                            <span className="font-mono font-normal text-slate-500">#{b.current_order_id}</span>
                          </div>
                          {b.service_lane && (
                            <span
                              className="mt-0.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold text-white"
                              style={{ backgroundColor: laneMeta(b.service_lane).color }}
                            >
                              {laneMeta(b.service_lane).label}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">Ready for next pickup</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-wrap items-center justify-end gap-1.5">
                        {onInspectBag && (
                          <button
                            type="button"
                            onClick={() => onInspectBag(b)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                            title="Inspect or override bag & linked order"
                          >
                            <FiEdit3 size={11} /> {canEditOrders ? "Edit" : "Inspect"}
                          </button>
                        )}
                        {canEdit && !activeShort && !pendingShort && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyId(b.id);
                              try {
                                const code = generateShortCode(existingCodesSet);
                                await onGenerateShortCode(b, code);
                              } finally {
                                setBusyId("");
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-[#112d25] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#1a4337] disabled:opacity-40"
                          >
                            <FiRefreshCw size={11} /> Generate 4-Char QR
                          </button>
                        )}

                        {printableCode && (
                          <button
                            type="button"
                            onClick={() => openStickerStudioFor([b])}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
                          >
                            <FiPrinter size={11} /> Edit &amp; Print QR
                          </button>
                        )}

                        {canEdit && pendingShort && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmBagAction({ kind: "paste", bag: b, pendingShort })}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-700"
                          >
                            <FiCheckCircle size={11} /> Pasted? Activate
                          </button>
                        )}

                        {canEdit && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              const suggested = generateShortCode(existingCodesSet);
                              const custom = window.prompt(`Reassign 4-char ID for bag "${b.id}":`, pendingShort || activeShort || suggested);
                              if (!custom) return;
                              const clean = custom.trim().toUpperCase();
                              if (!isShortCode(clean)) {
                                window.alert("Use 4 characters from 2-9 and A-Z (excluding 0, O, 1, I, L).");
                                return;
                              }
                              setBusyId(b.id);
                              try {
                                await onReassignShortCode(b, clean);
                              } finally {
                                setBusyId("");
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-100"
                            title="Reassign 4-char ID"
                          >
                            <FiEdit3 size={11} /> ID
                          </button>
                        )}

                        {canEditOrders && inCirc && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setConfirmBagAction({ kind: "free", bag: b })}
                            className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1.5 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                          >
                            Free
                          </button>
                        )}

                        {canDelete && (
                          <button
                            type="button"
                            disabled={busy || inCirc}
                            title={inCirc ? "Free bag before deleting" : "Delete bag (logged in Deletion Reports)"}
                            onClick={() => setConfirmBagAction({ kind: "delete", bag: b })}
                            className="inline-flex items-center rounded-lg border border-red-200 bg-red-50 px-2 py-1.5 text-[11px] font-bold text-red-700 hover:bg-red-100 disabled:opacity-35"
                          >
                            <FiTrash2 size={11} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Editable QR Sticker Studio Modal */}
      {stickerModalBags && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Editable QR Sticker Studio ({stickerModalBags.length} sticker{stickerModalBags.length === 1 ? "" : "s"})
                </h3>
                <p className="text-xs text-slate-500">Edit text &amp; grid layout before printing. Chunky Version-1 QR scans fast on low-end phones.</p>
              </div>
              <button type="button" onClick={() => setStickerModalBags(null)} className="text-slate-400 hover:text-slate-700">
                <FiX size={18} />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500">Top Label Text</label>
                  <input
                    value={stickerHeader}
                    onChange={(e) => setStickerHeader(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500">Custom Footer Note (optional)</label>
                  <input
                    value={stickerFooter}
                    onChange={(e) => setStickerFooter(e.target.value)}
                    placeholder="e.g. Pune Dark Store · B2C"
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase text-slate-500">Stickers per Row (A4 Print)</label>
                  <select
                    value={stickerCols}
                    onChange={(e) => setStickerCols(Number(e.target.value))}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
                  >
                    <option value={2}>2 per row (Large)</option>
                    <option value={3}>3 per row (Standard)</option>
                    <option value={4}>4 per row (Compact)</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={showLegacyOnSticker}
                    onChange={(e) => setShowLegacyOnSticker(e.target.checked)}
                  />
                  Show old bag ID underneath (helps during pasting)
                </label>
              </div>

              {/* Live Sticker Preview */}
              <div className="flex flex-col items-center justify-center rounded-2xl border-2 border-slate-900 bg-white p-4 text-center">
                {stickerHeader && (
                  <div className="text-[10px] font-extrabold uppercase tracking-widest text-slate-500">
                    {stickerHeader}
                  </div>
                )}
                {previewQrUrl ? (
                  <img src={previewQrUrl} alt="QR preview" className="my-2 h-36 w-36 object-contain" />
                ) : (
                  <div className="my-2 h-36 w-36 animate-pulse rounded-xl bg-slate-100" />
                )}
                <div className="font-mono text-2xl font-black tracking-widest text-slate-900">
                  {stickerModalBags[0].pending_short_code || stickerModalBags[0].short_code || stickerModalBags[0].id}
                </div>
                {showLegacyOnSticker &&
                  stickerModalBags[0].id !==
                    (stickerModalBags[0].pending_short_code || stickerModalBags[0].short_code || stickerModalBags[0].id) && (
                    <div className="text-[11px] font-bold text-slate-500">Old: {stickerModalBags[0].id}</div>
                  )}
                {stickerFooter && <div className="mt-0.5 text-[10px] text-slate-500">{stickerFooter}</div>}
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStickerModalBags(null)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handlePrintNow}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a4337]"
              >
                <FiPrinter size={14} /> Open Print Sheet
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add New Bag(s) Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <form onSubmit={handleCreateBagsSubmit} className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-2xl space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">Add New Jute Bag(s)</h3>
              <button type="button" onClick={() => setAddOpen(false)} className="text-slate-400 hover:text-slate-700"><FiX size={16} /></button>
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500">How many new 4-char bags?</label>
              <input
                type="number"
                min={1}
                max={50}
                value={newBagCount}
                onChange={(e) => setNewBagCount(e.target.value)}
                disabled={Boolean(customBagCode.trim())}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase text-slate-500">Or enter 1 specific Bag ID (optional)</label>
              <input
                value={customBagCode}
                onChange={(e) => setCustomBagCode(e.target.value.toUpperCase())}
                placeholder="e.g. 3DXY"
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono text-xs font-bold uppercase"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-600">
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyId === "__create"}
                className="rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a4337]"
              >
                {busyId === "__create" ? "Creating..." : "Create & Open Sticker Print"}
              </button>
            </div>
          </form>
        </div>
      )}

      <DestructiveConfirmModal
        open={Boolean(confirmBagAction)}
        tone={confirmBagAction?.kind === "delete" ? "danger" : "warning"}
        confirmKeyword={confirmBagAction?.kind === "delete" ? "DELETE" : ""}
        requireReason={confirmBagAction?.kind === "delete"}
        defaultReason={confirmBagAction?.kind === "delete" ? "Damaged / junk bag audit" : ""}
        title={
          confirmBagAction?.kind === "delete"
            ? "Delete Jute Bag?"
            : confirmBagAction?.kind === "free"
              ? "Force-Release Active Bag?"
              : "Activate Pasted 4-Char QR?"
        }
        targetLabel={confirmBagAction?.bag ? `${confirmBagAction.bag.id}${confirmBagAction.pendingShort ? ` -> ${confirmBagAction.pendingShort}` : ""}` : ""}
        consequences={
          confirmBagAction?.kind === "delete"
            ? [
                "Permanently deletes this jute bag record from Firestore (jute_bags).",
                "Clears its rack slot occupancy if assigned and logs the removal in Deletion Reports.",
              ]
            : confirmBagAction?.kind === "free"
              ? [
                  `Detaches bag ${confirmBagAction?.bag?.id} from order #${confirmBagAction?.bag?.current_order_id || ""}.`,
                  "Frees any occupied dark store slot and resets the bag to Unassigned.",
                ]
              : [
                  `Activates ${confirmBagAction?.pendingShort} as the primary QR code on bag ${confirmBagAction?.bag?.id}.`,
                  "Old bag ID remains readable in legacy_ids.",
                ]
        }
        confirmLabel={
          confirmBagAction?.kind === "delete"
            ? "Delete Bag"
            : confirmBagAction?.kind === "free"
              ? "Force-Free Bag"
              : "Activate QR"
        }
        onConfirm={async (reason) => {
          const act = confirmBagAction;
          if (!act?.bag) return;
          setBusyId(act.bag.id);
          try {
            if (act.kind === "delete") await onDeleteBag(act.bag, reason);
            else if (act.kind === "free") await onUnassignBag(act.bag);
            else if (act.kind === "paste") await onConfirmPasted(act.bag);
          } finally {
            setBusyId("");
          }
        }}
        onClose={() => setConfirmBagAction(null)}
      />
    </div>
  );
}
