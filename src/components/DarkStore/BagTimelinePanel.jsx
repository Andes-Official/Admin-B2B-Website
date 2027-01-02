import { useEffect, useMemo, useState } from "react";
import { collection, documentId, getDocs, limit, query, where } from "firebase/firestore";
import {
  FiCheckCircle,
  FiClock,
  FiLayers,
  FiMessageSquare,
  FiPackage,
  FiRefreshCw,
} from "react-icons/fi";
import { db } from "../../firebase";
import { bagDisplayCode, extractHistoryOrderId, formatHistoryOrderBadge, laneMeta, resolveBagHistoryOrderLabels, stageMeta, tsToMs } from "../../utils/darkStore";

const orderMetaCache = new Map();

function pickOrderMeta(data) {
  if (!data || typeof data !== "object") return null;
  const orderNumber = String(data.globalOrderNumber ?? data.orderNumber ?? data.order_number ?? "").trim();
  const customerName = String(data.userName ?? data.customerName ?? data.name ?? data.hostelName ?? "").trim();
  if (!orderNumber && !customerName) return null;
  return { orderNumber, customerName };
}

function fmtIstDateTime(val) {
  const ms = tsToMs(val);
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

const ACTION_LABELS = {
  manual_override: "Manual Override",
  bag_swapped: "Bag Swapped",
  bag_added_split: "Split Bag Added",
  bag_moved_order: "Moved to Order",
  conflict_marked: "Conflict Marked",
  conflict_cleared: "Conflict Cleared",
  conflict_resolved_reassigned: "Conflict Reassigned",
  marked_delivered_from_rack: "Marked Delivered",
  manual_unassign: "Unassigned / Freed",
  qr_pasted: "QR Pasted",
  qr_paste_undone: "QR Paste Undone",
  bag_code_replaced: "Old -> New QR",
  slot_override_rack_full: "Alternate Slot Override",
  slot_override_undone: "Slot Move Undone",
};

export default function BagTimelinePanel({
  bag,
  bags = [],
  orders = [],
  orderDoc = null,
  parsedContents = null,
  onSelectBag,
}) {
  const [historyRows, setHistoryRows] = useState([]);
  const [fetchedOrderMeta, setFetchedOrderMeta] = useState(() => new Map());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState(true);

  const bagId = bag?.id || "";

  useEffect(() => {
    if (!bagId) {
      setHistoryRows([]);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setError("");
    // NO composite index: single `.where("bag_id", "==", bagId).limit(100)` + client-side chronological sort
    getDocs(
      query(
        collection(db, "bag_assignment_history"),
        where("bag_id", "==", bagId),
        limit(100)
      )
    )
      .then((snap) => {
        if (!alive) return;
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .sort((a, b) => {
            const ta = tsToMs(a.timestamp || a.at);
            const tb = tsToMs(b.timestamp || b.at);
            return ta - tb;
          });
        setHistoryRows(rows);
      })
      .catch((err) => {
        if (alive) setError(err?.message || "Could not load bag history.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [bagId]);

  useEffect(() => {
    if (!historyRows.length) return undefined;
    let alive = true;
    const knownIds = new Set();
    if (orderDoc?.id) knownIds.add(String(orderDoc.id).trim());
    (orders || []).forEach((o) => { if (o?.id) knownIds.add(String(o.id).trim()); });
    const missing = [];
    const seen = new Set();
    historyRows.forEach((ev) => {
      const oid = extractHistoryOrderId(ev);
      if (!oid || seen.has(oid) || knownIds.has(oid) || orderMetaCache.has(oid)) return;
      seen.add(oid);
      if (missing.length < 40) missing.push(oid);
    });
    if (!missing.length) return undefined;
    const chunks = [];
    for (let i = 0; i < missing.length; i += 30) chunks.push(missing.slice(i, i + 30));
    Promise.all(
      chunks.map(async (chunk) => {
        const [cartSnap, hostelSnap] = await Promise.all([
          getDocs(query(collection(db, "cartdetails"), where(documentId(), "in", chunk))).catch(() => null),
          getDocs(query(collection(db, "hostels_orders"), where(documentId(), "in", chunk))).catch(() => null),
        ]);
        const found = new Map();
        hostelSnap?.docs?.forEach((h) => {
          const meta = pickOrderMeta(h.data());
          if (meta) found.set(h.id, meta);
        });
        cartSnap?.docs?.forEach((s) => {
          const meta = pickOrderMeta(s.data());
          if (meta) found.set(s.id, meta);
        });
        return chunk.map((oid) => {
          const meta = found.get(oid) || {};
          orderMetaCache.set(oid, meta);
          return [oid, meta];
        });
      })
    ).then((chunkPairs) => {
      if (!alive) return;
      const pairs = chunkPairs.flat();
      setFetchedOrderMeta((prev) => {
        const next = new Map(prev);
        pairs.forEach(([k, v]) => next.set(k, v));
        return next;
      });
    });
    return () => {
      alive = false;
    };
  }, [historyRows, orderDoc, orders]);

  const combinedOrderMeta = useMemo(() => {
    const m = new Map(orderMetaCache);
    fetchedOrderMeta.forEach((v, k) => m.set(k, v));
    (orders || []).forEach((o) => {
      if (!o?.id) return;
      const meta = pickOrderMeta(o);
      if (meta) m.set(String(o.id).trim(), meta);
    });
    if (orderDoc?.id) {
      const meta = pickOrderMeta(orderDoc);
      if (meta) m.set(String(orderDoc.id).trim(), meta);
    }
    return m;
  }, [fetchedOrderMeta, orders, orderDoc]);

  const eventOrderLabels = useMemo(
    () => resolveBagHistoryOrderLabels(historyRows, combinedOrderMeta),
    [historyRows, combinedOrderMeta]
  );

  const milestones = useMemo(() => {
    if (!bag) return [];
    const items = [
      {
        label: "Picked Up",
        ts: bag.picked_up_at || bag.assigned_at,
        by: bag.picked_up_by_rider_name || orderDoc?.pickupRiderName || orderDoc?.riderName || "",
      },
      {
        label: "At Store Intake",
        ts: bag.received_at_store_at || bag.intake_at || bag.at_store_at,
        by: bag.received_at_store_by || bag.intake_by || "",
      },
      {
        label: "Wash Started",
        ts: bag.wash_started_at,
        by: bag.wash_started_by || "",
      },
      {
        label: "Dry Completed",
        ts: bag.dry_completed_at,
        by: bag.dry_completed_by || "",
      },
      {
        label: "Finishing Started",
        ts: bag.finishing_started_at,
        by: bag.finishing_started_by || "",
      },
      {
        label: "Ready for Dispatch",
        ts: bag.ready_at,
        by: bag.ready_by || "",
      },
      {
        label: "Last Delivered",
        ts: bag.last_delivered_at,
        by: bag.last_delivered_by || "",
      },
    ];
    return items.filter((m) => m.ts || m.by);
  }, [bag, orderDoc]);

  const zoneTimeEntries = useMemo(() => {
    const zt = orderDoc?.zoneTimes;
    if (!zt || typeof zt !== "object") return [];
    return Object.entries(zt)
      .map(([zone, val]) => ({ zone, val, ms: tsToMs(val) }))
      .filter((x) => x.val)
      .sort((a, b) => a.ms - b.ms);
  }, [orderDoc?.zoneTimes]);

  const bagNotes = useMemo(
    () =>
      (Array.isArray(bag?.bag_notes) ? [...bag.bag_notes] : []).sort(
        (a, b) => Number(a?.createdAtMs || 0) - Number(b?.createdAtMs || 0)
      ),
    [bag?.bag_notes]
  );

  const siblingBags = useMemo(() => {
    const oid = String(bag?.current_order_id || orderDoc?.id || "").trim();
    if (!oid) return [];
    return (bags || []).filter(
      (b) => b && !b.retired_legacy_bag && b.id !== bag.id && String(b.current_order_id || "").trim() === oid
    );
  }, [bags, bag?.id, bag?.current_order_id, orderDoc?.id]);

  const coOccupantBags = useMemo(() => {
    const sid = String(bag?.slot_id || "").trim().toUpperCase();
    if (!sid || sid === "CR1" || sid === "CR2") return [];
    return (bags || []).filter(
      (b) =>
        b &&
        !b.retired_legacy_bag &&
        b.id !== bag.id &&
        String(b.slot_id || "").trim().toUpperCase() === sid
    );
  }, [bags, bag?.id, bag?.slot_id]);

  const rawClothCount = bag?.cloth_count ?? bag?.cloth_count_verified ?? bag?.verified_cloth_count;

  if (!bag) return null;

  return (
    <div className="rounded-xl border p-3.5 space-y-3" style={{ backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)" }}>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--text-primary)" }}>
            <FiClock size={12.5} style={{ color: "var(--text-muted)" }} /> Bag Timeline &amp; History
          </span>
          <span className="rounded-full border px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", color: "var(--text-secondary)" }}>
            {historyRows.length} event{historyRows.length === 1 ? "" : "s"}
          </span>
          {milestones.length > 0 && (
            <span className="rounded-full border px-2 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }}>
              {milestones.length} milestone{milestones.length === 1 ? "" : "s"}
            </span>
          )}
        </div>
        <span className="text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>{expanded ? "Hide" : "Show"}</span>
      </button>

      {expanded && (
        <div className="space-y-3">
          {/* Bag Contents, Service & Cloth Count Summary */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-[11px]">
            <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
              <div className="text-[9.5px] font-bold uppercase text-slate-400">Service / Lane</div>
              <div className="font-extrabold text-slate-800">
                {bag.current_service || laneMeta(bag.service_lane).label}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
              <div className="text-[9.5px] font-bold uppercase text-slate-400">Cloth Count</div>
              <div className="font-mono font-extrabold text-slate-900">
                {rawClothCount !== undefined && rawClothCount !== null && rawClothCount !== ""
                  ? `${rawClothCount} pcs`
                  : "—"}
                {parsedContents?.totalPieces > 0 ? ` (order ${parsedContents.totalPieces})` : ""}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
              <div className="text-[9.5px] font-bold uppercase text-slate-400">Pickup Rider</div>
              <div className="font-bold text-slate-800 truncate">
                {bag.picked_up_by_rider_name || parsedContents?.pickupRider || "—"}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
              <div className="text-[9.5px] font-bold uppercase text-slate-400">Rack / Stage</div>
              <div className="font-bold text-slate-800 truncate">
                {bag.slot_id || "Floor"} · {stageMeta(bag.bag_stage).label}
              </div>
            </div>
          </div>

          {bag.order_items_summary && (
            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-700">
              <span className="font-extrabold text-slate-900">Contents: </span>
              {bag.order_items_summary}
            </div>
          )}

          {/* Milestones */}
          {milestones.length > 0 && (
            <div className="rounded-xl border border-emerald-200 bg-white p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-emerald-900">
                <FiCheckCircle size={11} /> Stage Milestones
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {milestones.map((m) => (
                  <div key={m.label} className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50/60 px-2.5 py-1.5 text-[11px]">
                    <div className="min-w-0">
                      <div className="font-extrabold text-slate-900">{m.label}</div>
                      {m.by && <div className="truncate text-[10px] text-slate-600">By {m.by}</div>}
                    </div>
                    <span className="shrink-0 font-mono text-[10px] font-bold text-emerald-900">
                      {fmtIstDateTime(m.ts)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Order Zone Times */}
          {zoneTimeEntries.length > 0 && (
            <div className="rounded-xl border border-indigo-200 bg-white p-2.5 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-900">
                <FiLayers size={11} /> Order Zone Times
              </div>
              <div className="flex flex-wrap gap-1.5">
                {zoneTimeEntries.map(({ zone, val }) => (
                  <span
                    key={zone}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-100 bg-indigo-50/60 px-2 py-1 text-[10.5px]"
                  >
                    <strong className="capitalize text-indigo-950">{zone.replaceAll("_", " ")}</strong>
                    <span className="font-mono text-indigo-700">{fmtIstDateTime(val)}</span>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Sibling Bags & Co-Occupant Slot Bags */}
          {(siblingBags.length > 0 || coOccupantBags.length > 0) && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {siblingBags.length > 0 && (
                <div className="rounded-xl border border-slate-200 bg-white p-2.5">
                  <div className="mb-1.5 flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-600">
                    <FiPackage size={11} /> Sibling Bags ({siblingBags.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {siblingBags.map((sb) => (
                      <button
                        key={sb.id}
                        type="button"
                        onClick={() => onSelectBag?.(sb)}
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2 py-1 font-mono text-[10.5px] font-bold text-indigo-900 hover:bg-indigo-100"
                      >
                        {bagDisplayCode(sb)}
                        {sb.slot_id ? <span className="text-[9.5px] opacity-75">@{sb.slot_id}</span> : null}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {coOccupantBags.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-2.5">
                  <div className="mb-1.5 flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-amber-900">
                    <FiLayers size={11} /> Co-Occupant Bags on {bag.slot_id} ({coOccupantBags.length})
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {coOccupantBags.map((cb) => (
                      <button
                        key={cb.id}
                        type="button"
                        onClick={() => onSelectBag?.(cb)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-white px-2 py-1 font-mono text-[10.5px] font-bold text-amber-950 hover:bg-amber-100"
                      >
                        {bagDisplayCode(cb)}
                        {cb.current_order_id ? (
                          <span className="font-sans text-[9.5px] text-amber-700">#{cb.order_global_number || cb.current_order_id}</span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Bag Notes Chronology */}
          {bagNotes.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-1.5">
              <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-600">
                <FiMessageSquare size={11} /> Bag Notes Log ({bagNotes.length})
              </div>
              <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                {bagNotes.map((n, idx) => (
                  <div key={n?.id || idx} className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-2.5 py-1.5 text-[11px]">
                    <div className="min-w-0">
                      <span className="font-bold text-slate-800">{n?.authorName || "Staff"}</span>
                      {n?.authorRole && (
                        <span className="ml-1 rounded bg-slate-200 px-1 py-0.2 text-[9px] font-extrabold uppercase text-slate-600">
                          {n.authorRole}
                        </span>
                      )}
                      <span className="ml-1.5 text-slate-700">{n?.text}</span>
                    </div>
                    <span className="shrink-0 font-mono text-[9.5px] text-slate-400">
                      {fmtIstDateTime(n?.createdAtMs)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Full Chronological Assignment History */}
          <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-600">
                Full Chronological Audit Trail ({historyRows.length})
              </span>
              {loading && (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-400">
                  <FiRefreshCw size={10} className="animate-spin" /> Loading...
                </span>
              )}
            </div>
            {error && <p className="rounded bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">{error}</p>}
            {!loading && historyRows.length === 0 ? (
              <p className="py-3 text-center text-[11px] text-slate-400">
                No assignment history events recorded for this bag yet.
              </p>
            ) : (
              <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                {historyRows.map((ev, idx) => {
                  const key = ev.action || ev.event || "update";
                  const label = ACTION_LABELS[key] || String(key).replaceAll("_", " ");
                  const fromStage = ev.from_stage || ev.before?.bag_stage || "";
                  const toStage = ev.to_stage || ev.after?.bag_stage || "";
                  const prevSlot = ev.previous_slot_id ?? ev.before?.slot_id ?? "";
                  const nextSlot = ev.slot_id ?? ev.after?.slot_id ?? "";
                  const actor = ev.actor_name || ev.worker_name || ev.by || ev.actor_id || "System";
                  const orderBadge = eventOrderLabels[idx] || formatHistoryOrderBadge({
                    orderNumber: ev.order_number ?? ev.order_global_number,
                    customerName: ev.customer_name ?? ev.current_customer_name,
                    fallbackOrderId: extractHistoryOrderId(ev),
                  });
                  return (
                    <div key={ev.id} className="relative rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[9.5px] font-black uppercase text-[var(--accent-ink)]">
                            {label}
                          </span>
                          <span className="font-bold text-slate-800">{actor}</span>
                          {orderBadge && (
                            <span className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-extrabold text-blue-900">
                              {orderBadge}
                            </span>
                          )}
                        </div>
                        <span className="font-mono text-[10px] text-slate-500">
                          {fmtIstDateTime(ev.timestamp || ev.at)}
                        </span>
                      </div>
                      <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] text-slate-600">
                        {(fromStage || toStage) && (fromStage !== toStage || toStage) && (
                          <span>
                            Stage: <strong>{fromStage ? stageMeta(fromStage).label : "—"}</strong> &rarr;{" "}
                            <strong>{toStage ? stageMeta(toStage).label : "—"}</strong>
                          </span>
                        )}
                        {(prevSlot || nextSlot) && (
                          <span className="font-mono">
                            Slot: <strong>{prevSlot || "—"}</strong> &rarr; <strong>{nextSlot || "—"}</strong>
                          </span>
                        )}
                        {ev.reason && <span className="italic text-slate-500">{ev.reason}</span>}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
