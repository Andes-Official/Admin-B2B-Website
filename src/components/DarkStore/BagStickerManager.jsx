import { useEffect, useMemo, useRef, useState } from "react";
import {
  FiCheckCircle,
  FiEdit3,
  FiMoreVertical,
  FiPlus,
  FiPrinter,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiSliders,
  FiTrash2,
  FiX,
  FiZap,
} from "react-icons/fi";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { auth } from "../../firebase";
import {
  bagIsInCirculation,
  computeQrLabelMetrics,
  DEFAULT_QR_PRINT_DIMS,
  generateQrDataUrl,
  generateShortCode,
  isShortCode,
  laneMeta,
  parseBagCode,
  printBagStickers,
  stageMeta,
} from "../../utils/darkStore";
import {
  loadProfileQrPrintDims,
  QR_PRINT_PRESETS,
  readCachedQrPrintDims,
  saveProfileQrPrintDims,
  subscribeQrPrintDimsEvent,
} from "../../utils/qrPrintSettings";
import DestructiveConfirmModal from "../Shared/DestructiveConfirmModal";
import { formatOrderRef } from "../../utils/staffActivityLog";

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
  onUndoConfirmPasted,
  onReassignShortCode,
  onReplaceOldWithNew,
  onCreateNewBags,
  onDeleteBag,
  onUnassignBag,
  onInspectBag,
  canEdit = true,
  canEditOrders = true,
  canDelete = true,
}) {
  const { notify } = useConsoleNotice();
  const { client } = useHostelAuth();
  const profileUid = client?.uid || auth.currentUser?.uid || null;

  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [scanAutoPaste, setScanAutoPaste] = useState(true);
  const [scannedBagId, setScannedBagId] = useState("");
  const [scanNotice, setScanNotice] = useState("");
  const [undoToast, setUndoToast] = useState(null); // { bag, code, atMs }
  const [recentBagTimes, setRecentBagTimes] = useState(() => new Map());
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [busyId, setBusyId] = useState("");
  const searchInputRef = useRef(null);
  const undoTimerRef = useRef(null);

  // Per-profile default QR print dimensions (defaults to 60x60mm, 1mm margin)
  const [printDims, setPrintDims] = useState(() => readCachedQrPrintDims(profileUid));
  const [showDimSettings, setShowDimSettings] = useState(false);
  const [draftW, setDraftW] = useState(() => readCachedQrPrintDims(profileUid).widthMm);
  const [draftH, setDraftH] = useState(() => readCachedQrPrintDims(profileUid).heightMm);
  const [draftM, setDraftM] = useState(() => readCachedQrPrintDims(profileUid).marginMm);
  const [savingDims, setSavingDims] = useState(false);
  const [dimsSavedMsg, setDimsSavedMsg] = useState("");
  const [dimsErr, setDimsErr] = useState("");

  // Thermal QR Print modal
  const [stickerModalBags, setStickerModalBags] = useState(null);
  const [previewQrUrl, setPreviewQrUrl] = useState("");

  // Add new bag modal
  const [addOpen, setAddOpen] = useState(false);
  const [newBagCount, setNewBagCount] = useState(1);
  const [customBagCode, setCustomBagCode] = useState("");
  const [confirmBagAction, setConfirmBagAction] = useState(null); // { kind: "delete" | "free" | "paste", bag, pendingShort }
  const [replacingOldBag, setReplacingOldBag] = useState(null);
  const [replaceNewCode, setReplaceNewCode] = useState("");
  const [openRowMenuId, setOpenRowMenuId] = useState("");

  useEffect(() => {
    if (!openRowMenuId) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setOpenRowMenuId("");
    };
    const onClick = () => setOpenRowMenuId("");
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", onClick);
    };
  }, [openRowMenuId]);

  const existingCodesSet = useMemo(() => {
    const s = new Set();
    for (const b of bags || []) {
      s.add(String(b.id || "").toUpperCase());
      if (b.short_code) s.add(String(b.short_code).toUpperCase());
      if (b.pending_short_code) s.add(String(b.pending_short_code).toUpperCase());
    }
    return s;
  }, [bags]);

  const orderBagCounts = useMemo(() => {
    const m = new Map();
    for (const b of bags || []) {
      const oid = String(b?.current_order_id || "").trim();
      if (!oid || !bagIsInCirculation(b)) continue;
      if (!m.has(oid)) m.set(oid, []);
      m.get(oid).push(b);
    }
    return m;
  }, [bags]);

  const counts = useMemo(() => {
    let circulation = 0;
    let free = 0;
    let legacy = 0;
    let pending = 0;
    let migrated = 0;
    for (const b of bags || []) {
      if (b.retired_legacy_bag) continue;
      if (bagIsInCirculation(b)) circulation += 1;
      else free += 1;
      const hasPending = Boolean(b.pending_short_code && !b.pasted_confirmed_at);
      const hasActiveShort = !hasPending && (isShortCode(b.id) || Boolean(b.short_code && b.pasted_confirmed_at));
      if (hasPending) pending += 1;
      else if (hasActiveShort) migrated += 1;
      else legacy += 1;
    }
    return { all: (bags || []).length, circulation, free, legacy, pending_paste: pending, migrated };
  }, [bags]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qCompact = parseBagCode(search).replace(/\s+/g, "").toLowerCase();
    const list = (bags || []).filter((b) => {
      const inCirc = bagIsInCirculation(b);
      const hasPending = Boolean(b.pending_short_code && !b.pasted_confirmed_at);
      const hasActiveShort = !hasPending && (isShortCode(b.id) || Boolean(b.short_code && b.pasted_confirmed_at));
      if (!q && filter === "all" && b.retired_legacy_bag) { /* still searchable, shown softly */ }
      if (filter !== "all" && b.retired_legacy_bag) return false;
      if (filter === "circulation" && !inCirc) return false;
      if (filter === "free" && inCirc) return false;
      if (filter === "legacy" && (hasActiveShort || hasPending)) return false;
      if (filter === "pending_paste" && !hasPending) return false;
      if (filter === "migrated" && !hasActiveShort) return false;
      if (!q) return true;
      return [
        b.id,
        b.short_code,
        b.pending_short_code,
        b.current_order_id,
        b.current_customer_name,
        b.slot_id,
        b.replaced_bag_id,
        b.replaced_by_bag_id,
        ...(Array.isArray(b.legacy_ids) ? b.legacy_ids : []),
      ].some((v) => {
        const rawVal = String(v || "").toLowerCase();
        if (rawVal.includes(q)) return true;
        if (!qCompact) return false;
        return rawVal.replace(/\s+/g, "").includes(qCompact);
      });
    });
    const toMs = (ts) => {
      if (!ts) return 0;
      if (typeof ts?.toMillis === "function") return ts.toMillis();
      if (typeof ts?.seconds === "number") return ts.seconds * 1000;
      const p = Date.parse(ts);
      return Number.isNaN(p) ? 0 : p;
    };
    return [...list].sort((a, b) => {
      const ra = recentBagTimes.get(a.id) || toMs(a.pasted_confirmed_at) || toMs(a.created_at) || 0;
      const rb = recentBagTimes.get(b.id) || toMs(b.pasted_confirmed_at) || toMs(b.created_at) || 0;
      if (ra !== rb) return rb - ra;
      return String(a.id).localeCompare(String(b.id), undefined, { numeric: true, sensitivity: "base" });
    });
  }, [bags, filter, search, recentBagTimes]);

  const scannedBag = useMemo(
    () => (scannedBagId ? (bags || []).find((b) => b.id === scannedBagId) || null : null),
    [bags, scannedBagId]
  );

  const pinBagRecent = (bagId) => {
    if (!bagId) return;
    setRecentBagTimes((prev) => {
      const next = new Map(prev);
      next.set(bagId, Date.now());
      return next;
    });
  };

  const triggerUndoToast = (bag, code) => {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoToast({ bag, code, atMs: Date.now() });
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast(null);
    }, 3500);
  };

  const focusScannerInput = (selectText = true) => {
    window.setTimeout(() => {
      const el = searchInputRef.current;
      if (!el) return;
      el.focus();
      if (selectText && el.value) el.select();
    }, 25);
  };

  useEffect(() => {
    if (!addOpen && !stickerModalBags && !confirmBagAction && !showDimSettings) {
      focusScannerInput(false);
    }
  }, [addOpen, stickerModalBags, confirmBagAction, showDimSettings]);

  useEffect(() => {
    let alive = true;
    const cached = readCachedQrPrintDims(profileUid);
    setPrintDims(cached);
    setDraftW(cached.widthMm);
    setDraftH(cached.heightMm);
    setDraftM(cached.marginMm);

    loadProfileQrPrintDims(profileUid).then((loaded) => {
      if (!alive) return;
      setPrintDims(loaded);
      setDraftW(loaded.widthMm);
      setDraftH(loaded.heightMm);
      setDraftM(loaded.marginMm);
    });

    const unsub = subscribeQrPrintDimsEvent(profileUid, (nextDims) => {
      setPrintDims(nextDims);
      setDraftW(nextDims.widthMm);
      setDraftH(nextDims.heightMm);
      setDraftM(nextDims.marginMm);
    });

    return () => {
      alive = false;
      unsub();
    };
  }, [profileUid]);

  useEffect(() => {
    let alive = true;
    const first = stickerModalBags?.[0];
    if (!first) {
      setPreviewQrUrl("");
      return undefined;
    }
    const code = first.pending_short_code || first.short_code || first.id;
    generateQrDataUrl(code, 360).then((url) => {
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
      notify.warn("Generate a 4-char QR code on at least one selected bag first.", {
        code: "ANDES-UI-500",
        title: "No printable QR codes selected",
      });
      return;
    }
    setStickerModalBags(ready);
  };

  const handleSaveDefaultDims = async (nextRaw) => {
    setDimsErr("");
    setDimsSavedMsg("");
    setSavingDims(true);
    try {
      const saved = await saveProfileQrPrintDims(
        nextRaw || { widthMm: draftW, heightMm: draftH, marginMm: draftM },
        profileUid
      );
      setPrintDims(saved);
      setDraftW(saved.widthMm);
      setDraftH(saved.heightMm);
      setDraftM(saved.marginMm);
      setDimsSavedMsg(`Saved ${saved.widthMm} × ${saved.heightMm} mm for your profile.`);
    } catch (err) {
      setDimsErr(err?.message || "Could not save print dimensions.");
    } finally {
      setSavingDims(false);
    }
  };

  const handlePrintNow = async () => {
    if (!stickerModalBags?.length) return;
    try {
      await printBagStickers(
        stickerModalBags.map((b) => ({
          code: b.pending_short_code || b.short_code || b.id,
        })),
        printDims
      );
    } catch (err) {
      notify.error(err, {
        code: "ANDES-UI-500",
        title: "Could not open print sheet",
        message: err?.message || "Check your pop-up blocker and try again.",
        action: "printBagStickers",
      });
    }
  };

  const handleScanOrSearchSubmit = async (e) => {
    e?.preventDefault?.();
    const raw = search.trim();
    if (!raw) {
      setScannedBagId("");
      setScanNotice("");
      return;
    }
    const code = parseBagCode(raw).replace(/\s+/g, "").toUpperCase();
    const match = (bags || []).find((b) => {
      const ids = [b.id, b.short_code, b.pending_short_code, ...(Array.isArray(b.legacy_ids) ? b.legacy_ids : [])]
        .filter(Boolean)
        .map((x) => String(x).replace(/\s+/g, "").toUpperCase());
      return ids.includes(code);
    }) || filtered[0];

    if (!match) {
      setScannedBagId("");
      setScanNotice(`No bag matched "${raw}". Scanner is ready for next scan.`);
      focusScannerInput(true);
      return;
    }

    setScannedBagId(match.id);
    setScanNotice("");
    const pendingShort = !match.pasted_confirmed_at ? match.pending_short_code : null;
    if (scanAutoPaste && canEdit && pendingShort) {
      setBusyId(match.id);
      try {
        await onConfirmPasted(match, { silent: true });
        pinBagRecent(match.id);
        triggerUndoToast(match, pendingShort);
        setScanNotice(`Auto-pasted ${pendingShort} on ${match.id}`);
        setSearch("");
      } finally {
        setBusyId("");
        focusScannerInput(false);
      }
      return;
    }
    focusScannerInput(true);
  };

  const handleQuickCreateAndPrintOne = async () => {
    if (!canEdit) return;
    setBusyId("__quick1");
    try {
      const code = generateShortCode(existingCodesSet);
      const created = await onCreateNewBags([code]);
      if (created?.length) {
        created.forEach((c) => pinBagRecent(c.id));
        try {
          await printBagStickers(
            created.map((b) => ({ code: b.pending_short_code || b.short_code || b.id })),
            printDims
          );
          setScanNotice(`Created ${code} & opened ${printDims.widthMm}×${printDims.heightMm} mm print sheet`);
        } catch {
          setStickerModalBags(created);
        }
      }
    } finally {
      setBusyId("");
      focusScannerInput(false);
    }
  };

  const handleCreateBagsSubmit = async (e, printDirect = true) => {
    e?.preventDefault?.();
    setBusyId("__create");
    try {
      const codes = [];
      const tempSet = new Set(existingCodesSet);
      if (customBagCode.trim()) {
        const clean = customBagCode.trim().toUpperCase();
        if (tempSet.has(clean)) {
          notify.warn(`Bag ID "${clean}" already exists.`, {
            code: "ANDES-FS-409",
            title: "Duplicate bag ID",
          });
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
      if (created?.length) {
        created.forEach((c) => pinBagRecent(c.id));
        if (printDirect) {
          try {
            await printBagStickers(
              created.map((b) => ({ code: b.pending_short_code || b.short_code || b.id })),
              printDims
            );
          } catch {
            setStickerModalBags(created);
          }
        } else {
          setStickerModalBags(created);
        }
      }
    } finally {
      setBusyId("");
      focusScannerInput(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* KPI Filter Pills */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        {FILTERS.map((f) => {
          const active = filter === f.id;
          return (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className="console-card p-3 text-left transition-colors"
              style={
                active
                  ? {
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent)",
                    }
                  : undefined
              }
            >
              <div className="tabular font-display text-[20px] font-bold leading-none" style={{ color: active ? "var(--accent-ink)" : "var(--text-primary)" }}>
                {counts[f.id]}
              </div>
              <div className="mt-1 text-[11px] font-medium" style={{ color: active ? "var(--text-primary)" : "var(--text-muted)" }}>
                {f.label}
              </div>
            </button>
          );
        })}
      </div>

      {/* Toolbar */}
      <div className="console-card flex flex-wrap items-center justify-between gap-2.5 p-3.5">
        <form onSubmit={handleScanOrSearchSubmit} className="flex min-w-[260px] flex-1 items-center gap-2">
          <div className="relative flex-1">
            <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" size={14} style={{ color: "var(--text-muted)" }} />
            <input
              ref={searchInputRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setSearch("");
                  setScannedBagId("");
                  setScanNotice("");
                }
              }}
              placeholder="Scanner Ready — scan QR or type Bag ID, order #, customer, slot & press Enter..."
              className="console-input py-2 pl-9 pr-16 text-xs font-medium"
            />
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setScannedBagId("");
                  focusScannerInput(false);
                }}
                className="console-btn-secondary absolute right-2 top-1/2 -translate-y-1/2 px-1.5 py-0.5 text-[10px]"
              >
                Clear
              </button>
            )}
          </div>
          {canEdit && (
            <label
              className="hidden sm:inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-2 text-[11px] font-medium"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              <input
                type="checkbox"
                checked={scanAutoPaste}
                className="accent-[var(--accent)]"
                onChange={(e) => {
                  setScanAutoPaste(e.target.checked);
                  focusScannerInput(false);
                }}
              />
              Scan = Auto-Paste
            </label>
          )}
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setDimsSavedMsg("");
              setDimsErr("");
              setShowDimSettings((v) => !v);
            }}
            className="console-btn-secondary px-3 py-2 text-xs"
            style={
              showDimSettings
                ? {
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent)",
                    color: "var(--accent-ink)",
                  }
                : undefined
            }
          >
            <FiSliders size={13} /> {printDims.widthMm}×{printDims.heightMm} mm
          </button>
          {selectedIds.size > 0 && (
            <button
              type="button"
              onClick={() => openStickerStudioFor((bags || []).filter((b) => selectedIds.has(b.id)))}
              className="console-btn-secondary px-3.5 py-2 text-xs"
              style={{
                backgroundColor: "var(--accent-soft)",
                borderColor: "var(--accent-border)",
                color: "var(--accent-ink)",
              }}
            >
              <FiPrinter size={13} /> Print Selected ({selectedIds.size})
            </button>
          )}
          {canEdit && (
            <>
              <button
                type="button"
                disabled={busyId === "__quick1"}
                onClick={handleQuickCreateAndPrintOne}
                className="console-btn-secondary px-3.5 py-2 text-xs disabled:opacity-50"
                title="1-click create one new 4-char bag and open print sheet immediately"
              >
                <FiZap size={13} /> {busyId === "__quick1" ? "Printing..." : "+ Create & Print 1 QR"}
              </button>
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="console-btn-primary px-3.5 py-2 text-xs"
              >
                <FiPlus size={14} /> Batch Bags
              </button>
            </>
          )}
        </div>
      </div>

      {scanNotice && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900">
          <span>{scanNotice}</span>
          <button type="button" onClick={() => setScanNotice("")} className="text-emerald-700 hover:text-emerald-950">
            <FiX size={14} />
          </button>
        </div>
      )}

      {/* Scanned Bag Quick Action Strip */}
      {scannedBag && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#1390f1]/40 bg-[#09090b] px-4 py-3 text-white shadow-md">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="rounded-lg bg-[#1390f1] px-2.5 py-1 font-mono text-sm font-black text-white">
              {scannedBag.short_code || scannedBag.pending_short_code || scannedBag.id}
            </span>
            <div>
              <div className="font-extrabold">
                {bagIsInCirculation(scannedBag)
                  ? `${scannedBag.current_customer_name || "Customer"} · Order ${formatOrderRef(scannedBag.current_order_id, scannedBag.current_order_number || scannedBag.order_global_number) || `#${String(scannedBag.current_order_id).slice(-6).toUpperCase()}`}`
                  : "Free / Unassigned Bag — Keep in Crate 1 (CR1) or Crate 2 (CR2)"}
              </div>
              <div className="text-[11px] text-slate-300">
                {scannedBag.slot_id
                  ? `Slot ${scannedBag.slot_id}`
                  : bagIsInCirculation(scannedBag)
                    ? "No slot"
                    : "Crate 1 (CR1) / Crate 2 (CR2)"}{" "}
                ·{" "}
                {scannedBag.pasted_confirmed_at ? "Pasted & Active" : scannedBag.pending_short_code ? `Pending Paste (${scannedBag.pending_short_code})` : "Legacy QR"}
                {scannedBag.bag_stage ? ` · ${stageMeta(scannedBag.bag_stage).label}` : ""}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onInspectBag && (
              <button
                type="button"
                onClick={() => onInspectBag(scannedBag)}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1390f1] px-3 py-1.5 text-xs font-black text-white hover:bg-[#0d7ad1]"
              >
                <FiEdit3 size={12} /> Inspect / Edit
              </button>
            )}
            {(scannedBag.pending_short_code || scannedBag.short_code || isShortCode(scannedBag.id)) && (
              <button
                type="button"
                onClick={() => openStickerStudioFor([scannedBag])}
                className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-3 py-1.5 text-xs font-bold text-white hover:bg-white/25"
              >
                <FiPrinter size={12} /> Print QR
              </button>
            )}
            {canEdit && (( !scannedBag.retired_legacy_bag && onReplaceOldWithNew ) || (scannedBag.pasted_confirmed_at && onUndoConfirmPasted)) && (
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenRowMenuId((cur) => (cur === "__strip" ? "" : "__strip"));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-bold text-white hover:bg-white/20"
                >
                  <FiMoreVertical size={13} /> More
                </button>
                {openRowMenuId === "__strip" && (
                  <div className="absolute right-0 top-full z-50 mt-1.5 w-48 rounded-xl border border-slate-200 bg-white p-1.5 text-slate-800 shadow-xl">
                    {!scannedBag.retired_legacy_bag && onReplaceOldWithNew && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenRowMenuId("");
                          setReplacingOldBag(scannedBag);
                          setReplaceNewCode("");
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-bold text-amber-900 hover:bg-amber-50"
                      >
                        <FiRefreshCw size={12} /> Link New QR Code
                      </button>
                    )}
                    {scannedBag.pasted_confirmed_at && onUndoConfirmPasted && (
                      <button
                        type="button"
                        onClick={() => {
                          setOpenRowMenuId("");
                          setConfirmBagAction({ kind: "undo_paste", bag: scannedBag });
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-bold text-amber-800 hover:bg-amber-50"
                      >
                        <FiRotateCcw size={12} /> Undo Paste
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setScannedBagId("");
                setSearch("");
                focusScannerInput(false);
              }}
              className="rounded-lg p-1 text-slate-400 hover:text-white"
            >
              <FiX size={15} />
            </button>
          </div>
        </div>
      )}

      {replacingOldBag && onReplaceOldWithNew && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!replaceNewCode.trim()) return;
            setBusyId("__replace");
            try {
              const targetId = await onReplaceOldWithNew(replacingOldBag, replaceNewCode);
              if (targetId) {
                pinBagRecent(targetId);
                setScannedBagId(targetId);
                setScanNotice(`Linked ${replacingOldBag.id} -> ${parseBagCode(replaceNewCode).toUpperCase()}`);
                setReplacingOldBag(null);
                setReplaceNewCode("");
              }
            } finally {
              setBusyId("");
            }
          }}
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs shadow-sm"
        >
          <span className="font-extrabold text-amber-950">
            Replacing Old Bag <span className="font-mono underline">{replacingOldBag.id}</span> &rarr; Scan or type New 4-Char QR:
          </span>
          <input
            autoFocus
            value={replaceNewCode}
            onChange={(e) => setReplaceNewCode(e.target.value.toUpperCase())}
            placeholder="Scan or type new code (e.g. K7M2)..."
            className="min-w-[210px] flex-1 rounded-xl border border-amber-300 bg-white px-3 py-1.5 font-mono text-xs font-black uppercase text-slate-900 outline-none focus:border-amber-600"
          />
          <button
            type="submit"
            disabled={busyId === "__replace" || !replaceNewCode.trim()}
            className="rounded-xl bg-[#1390f1] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-40"
          >
            {busyId === "__replace" ? "Linking..." : "Link & Replace"}
          </button>
          <button
            type="button"
            onClick={() => {
              setReplacingOldBag(null);
              setReplaceNewCode("");
            }}
            className="rounded-xl border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Inline Default Print Dimensions Card (per-profile) */}
      {showDimSettings && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-900">
                Default Print Dimensions (Saved to Your Profile)
              </h4>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Starts at 60 × 60 mm (1 mm margin). Any change you save stays set for {client?.email || auth.currentUser?.email || "your account"} whenever you log back in.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QR_PRINT_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setDraftW(p.widthMm);
                    setDraftH(p.heightMm);
                    setDraftM(p.marginMm);
                    setDimsSavedMsg("");
                  }}
                  className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:border-slate-300"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="w-28">
              <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Width (mm)</label>
              <input
                type="number"
                step="0.5"
                min={15}
                max={210}
                value={draftW}
                onChange={(e) => {
                  setDraftW(e.target.value);
                  setDimsSavedMsg("");
                }}
                className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600"
              />
            </div>
            <div className="w-28">
              <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Height (mm)</label>
              <input
                type="number"
                step="0.5"
                min={15}
                max={297}
                value={draftH}
                onChange={(e) => {
                  setDraftH(e.target.value);
                  setDimsSavedMsg("");
                }}
                className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600"
              />
            </div>
            <div className="w-28">
              <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Margin (mm)</label>
              <input
                type="number"
                step="0.5"
                min={0}
                max={10}
                value={draftM}
                onChange={(e) => {
                  setDraftM(e.target.value);
                  setDimsSavedMsg("");
                }}
                className="w-full rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-900 outline-none focus:border-emerald-600"
              />
            </div>
            <button
              type="button"
              disabled={savingDims}
              onClick={() => handleSaveDefaultDims(DEFAULT_QR_PRINT_DIMS)}
              className="inline-flex items-center gap-1 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
            >
              <FiRotateCcw size={12} /> Reset 60×60 mm
            </button>
            <button
              type="button"
              disabled={savingDims}
              onClick={() => handleSaveDefaultDims()}
              className="rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-50"
            >
              {savingDims ? "Saving..." : "Save as My Default"}
            </button>
          </div>
          {dimsSavedMsg && (
            <p className="mt-2.5 flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
              <FiCheckCircle size={13} /> {dimsSavedMsg}
            </p>
          )}
          {dimsErr && <p className="mt-2 text-xs font-semibold text-red-600">{dimsErr}</p>}
        </div>
      )}

      {/* Bag Table */}
      <div className="console-card overflow-hidden">
        <div className="overflow-x-auto pb-16 console-scroll">
          <table className="console-table min-w-[760px]">
            <thead>
              <tr>
                <th className="w-9">
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && filtered.every((b) => selectedIds.has(b.id))}
                    onChange={(e) => {
                      if (e.target.checked) setSelectedIds(new Set(filtered.map((b) => b.id)));
                      else setSelectedIds(new Set());
                    }}
                  />
                </th>
                <th>Bag ID &amp; 4-Char QR</th>
                <th>Status &amp; Slot</th>
                <th>Current Order / Lane</th>
                <th className="!text-right">Actions (On-Demand QR)</th>
              </tr>
            </thead>
            <tbody>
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
                        {b.replaced_bag_id && (
                          <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-800">
                            Old: {b.replaced_bag_id}
                          </span>
                        )}
                        {b.retired_legacy_bag && b.replaced_by_bag_id && (
                          <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-slate-700">
                            Replaced &rarr; {b.replaced_by_bag_id}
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
                          <span className="rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-black text-[var(--accent-ink)]">
                            Slot {b.slot_id}
                          </span>
                        )}
                        {b.bag_stage && (
                          <span className="text-[11px] font-semibold text-slate-500">
                            {stageMeta(b.bag_stage).label}
                          </span>
                        )}
                        {b.assigned_worker_name && (
                          <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold text-blue-800">
                            {b.assigned_worker_name}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {inCirc ? (
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5 font-bold text-slate-800">
                            <span>{b.current_customer_name || "Customer"}</span>
                            {b.current_order_id && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onInspectBag?.(b);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10.5px] font-extrabold text-emerald-800 hover:bg-emerald-100"
                                title={`Order ${b.current_order_id} · Click to view order contents & all linked bags`}
                              >
                                {formatOrderRef(b.current_order_id, b.current_order_number || b.order_global_number) || `#${String(b.current_order_id).slice(-6).toUpperCase()}`}
                                {(orderBagCounts.get(String(b.current_order_id).trim())?.length || 0) > 1 && (
                                  <span className="rounded bg-indigo-600 px-1 text-[9px] font-black text-white">
                                    {orderBagCounts.get(String(b.current_order_id).trim()).length} bags
                                  </span>
                                )}
                              </button>
                            )}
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
                      <div className="relative flex items-center justify-end gap-1.5">
                        {onInspectBag && (
                          <button
                            type="button"
                            onClick={() => onInspectBag(b)}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                            title="Inspect or override bag & linked order"
                          >
                            <FiEdit3 size={11} /> {canEditOrders ? "Inspect" : "View"}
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
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1390f1] px-2 py-1 text-[11px] font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-40"
                          >
                            <FiRefreshCw size={11} /> 4-Char QR
                          </button>
                        )}

                        {printableCode && (
                          <button
                            type="button"
                            onClick={() => openStickerStudioFor([b])}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
                          >
                            <FiPrinter size={11} /> Print
                          </button>
                        )}

                        {canEdit && pendingShort && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyId(b.id);
                              try {
                                await onConfirmPasted(b, { silent: true });
                                pinBagRecent(b.id);
                                triggerUndoToast(b, pendingShort);
                              } finally {
                                setBusyId("");
                                focusScannerInput(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
                          >
                            <FiCheckCircle size={11} /> Mark Pasted
                          </button>
                        )}

                        {(canEdit || canEditOrders || canDelete) && (
                          <>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenRowMenuId((cur) => (cur === b.id ? "" : b.id));
                              }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-100"
                              title="More bag actions"
                            >
                              <FiMoreVertical size={13} />
                            </button>

                            {openRowMenuId === b.id && (
                              <div className="absolute right-0 top-full z-50 mt-1 w-48 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl">
                                {canEdit && b.pasted_confirmed_at && onUndoConfirmPasted && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId("");
                                      setConfirmBagAction({ kind: "undo_paste", bag: b });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-bold text-amber-800 hover:bg-amber-50"
                                  >
                                    <FiRotateCcw size={12} /> Undo Paste
                                  </button>
                                )}
                                {canEdit && !b.retired_legacy_bag && onReplaceOldWithNew && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId("");
                                      setReplacingOldBag(b);
                                      setReplaceNewCode("");
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-bold text-amber-900 hover:bg-amber-50"
                                  >
                                    <FiRefreshCw size={12} /> Replace Old Bag
                                  </button>
                                )}
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      setOpenRowMenuId("");
                                      const suggested = generateShortCode(existingCodesSet);
                                      const custom = window.prompt(`Reassign 4-char ID for bag "${b.id}":`, pendingShort || activeShort || suggested);
                                      if (!custom) return;
                                      const clean = custom.trim().toUpperCase();
                                      if (!isShortCode(clean)) {
                                        notify.warn("Use 4 characters from 2-9 and A-Z (excluding 0, O, 1, I, L).", {
                                          code: "ANDES-FS-400",
                                          title: "Invalid 4-char bag code",
                                        });
                                        return;
                                      }
                                      setBusyId(b.id);
                                      try {
                                        await onReassignShortCode(b, clean);
                                      } finally {
                                        setBusyId("");
                                      }
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                                  >
                                    <FiEdit3 size={12} /> Reassign 4-Char ID
                                  </button>
                                )}
                                {canEditOrders && inCirc && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setOpenRowMenuId("");
                                      setConfirmBagAction({ kind: "free", bag: b });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-bold text-amber-800 hover:bg-amber-50"
                                  >
                                    <FiX size={12} /> Force Free Bag
                                  </button>
                                )}
                                {canDelete && (
                                  <button
                                    type="button"
                                    disabled={inCirc}
                                    onClick={() => {
                                      setOpenRowMenuId("");
                                      setConfirmBagAction({ kind: "delete", bag: b });
                                    }}
                                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-bold text-red-700 hover:bg-red-50 disabled:opacity-40"
                                  >
                                    <FiTrash2 size={12} /> Delete Bag
                                  </button>
                                )}
                              </div>
                            )}
                          </>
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

      {/* Thermal QR Print Modal */}
      {stickerModalBags && (() => {
        const previewCode = stickerModalBags[0].pending_short_code || stickerModalBags[0].short_code || stickerModalBags[0].id;
        const metrics = computeQrLabelMetrics(printDims, previewCode);
        const scale = Math.min(170 / metrics.widthMm, 170 / metrics.heightMm);
        const boxW = Math.round(metrics.widthMm * scale);
        const boxH = Math.round(metrics.heightMm * scale);
        const padPx = Math.max(1, Math.round(metrics.marginMm * scale));
        const qrPx = Math.max(24, Math.round(metrics.qrMm * scale));
        const codePx = Math.max(10, Math.round(metrics.fontPt * 0.3528 * scale));
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }}>
            <div role="dialog" aria-modal="true" aria-label="Thermal QR Print Preview" className="w-full max-w-md rounded-2xl border p-5" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}>
              <div className="flex items-start justify-between gap-3 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                <div>
                  <h3 className="font-display text-[15px] font-semibold" style={{ color: "var(--text-primary)" }}>
                    {printDims.widthMm} × {printDims.heightMm} mm Thermal QR Print ({stickerModalBags.length} label{stickerModalBags.length === 1 ? "" : "s"})
                  </h3>
                  <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                    Borderless {printDims.widthMm} × {printDims.heightMm} mm label ({printDims.marginMm} mm margin), QR code and bag code only.
                  </p>
                </div>
                <button type="button" onClick={() => setStickerModalBags(null)} style={{ color: "var(--text-muted)" }}>
                  <FiX size={18} />
                </button>
              </div>

              <div className="mt-4 flex flex-col items-center justify-center rounded-xl p-5" style={{ backgroundColor: "var(--bg-surface-2)" }}>
                {/* Live Borderless Label Preview */}
                <div
                  data-preserve-theme="true"
                  className="flex flex-col items-center justify-center overflow-hidden bg-white text-center shadow-sm"
                  style={{ width: boxW, height: boxH, padding: padPx, gap: Math.max(1, Math.round(metrics.gapMm * scale)) }}
                >
                  {previewQrUrl ? (
                    <img
                      src={previewQrUrl}
                      alt="QR preview"
                      style={{ width: qrPx, height: qrPx, objectFit: "contain", display: "block", imageRendering: "pixelated" }}
                    />
                  ) : (
                    <div className="animate-pulse bg-slate-100" style={{ width: qrPx, height: qrPx }} />
                  )}
                  <div
                    className="max-w-full overflow-hidden text-ellipsis whitespace-nowrap font-mono font-black uppercase leading-none tracking-[0.12em] text-black"
                    style={{ fontSize: codePx }}
                  >
                    {previewCode}
                  </div>
                </div>
                {stickerModalBags.length > 1 && (
                  <div className="mt-2.5 max-w-full break-words text-center text-[11px] font-medium text-slate-600">
                    Labels: {stickerModalBags.map((b) => b.pending_short_code || b.short_code || b.id).join(", ")}
                  </div>
                )}
              </div>

              <div className="mt-5 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setStickerModalBags(null);
                    setShowDimSettings(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <FiSliders size={13} /> Edit Default Size
                </button>
                <div className="flex gap-2">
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
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1]"
                  >
                    <FiPrinter size={14} /> Print {printDims.widthMm}×{printDims.heightMm} mm
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Add New Bag(s) Modal */}
      {addOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }}>
          <form role="dialog" aria-modal="true" aria-label="Add New Jute Bags" onSubmit={handleCreateBagsSubmit} className="w-full max-w-sm rounded-2xl border p-5 space-y-3" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}>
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
              <button type="button" onClick={() => setAddOpen(false)} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-bold text-slate-600">
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === "__create"}
                onClick={(e) => handleCreateBagsSubmit(e, false)}
                className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Preview First
              </button>
              <button
                type="submit"
                disabled={busyId === "__create"}
                className="inline-flex items-center gap-1 rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1]"
              >
                <FiPrinter size={13} /> {busyId === "__create" ? "Creating..." : "Create & Print Now"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 3.5-Second Scan-to-Paste Undo Toast */}
      {undoToast && (
        <div className="fixed bottom-16 right-5 z-50 flex items-center gap-3 rounded-2xl border border-white/15 bg-[#09090b] px-4 py-3 text-xs font-bold text-white shadow-2xl">
          <FiCheckCircle size={16} className="text-emerald-400" />
          <span>
            Pasted <span className="font-mono text-[#60b8ff]">{undoToast.code}</span> (top of list)
          </span>
          {onUndoConfirmPasted && (
            <button
              type="button"
              onClick={async () => {
                const target = undoToast.bag;
                setUndoToast(null);
                await onUndoConfirmPasted(target);
                focusScannerInput(false);
              }}
              className="rounded-lg bg-amber-400 px-2.5 py-1 text-[11px] font-black text-slate-950 hover:bg-amber-300"
            >
              Undo
            </button>
          )}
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
              : confirmBagAction?.kind === "undo_paste"
                ? "Undo Pasted 4-Char QR?"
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
              : confirmBagAction?.kind === "undo_paste"
                ? [
                    `Reverts bag ${confirmBagAction?.bag?.id} back to Pending Paste (${confirmBagAction?.bag?.short_code || ""}).`,
                    "Only undo if the new QR sticker was NOT actually pasted onto this bag.",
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
              : confirmBagAction?.kind === "undo_paste"
                ? "Confirm Undo Paste"
                : "Activate QR"
        }
        onConfirm={async (reason) => {
          const act = confirmBagAction;
          if (!act?.bag) return;
          setBusyId(act.bag.id);
          try {
            if (act.kind === "delete") await onDeleteBag(act.bag, reason);
            else if (act.kind === "free") await onUnassignBag(act.bag);
            else if (act.kind === "undo_paste") await onUndoConfirmPasted(act.bag);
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
