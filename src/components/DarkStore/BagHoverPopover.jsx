import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { FiAlertTriangle, FiClock, FiMapPin, FiPackage, FiPhone, FiUser } from "react-icons/fi";
import { bagDisplayCode, laneMeta, stageMeta } from "../../utils/darkStore";
import {
  classifyOrderDelay,
  evaluateStaleRackBag,
  formatShortIstDate,
  formatShortIstDateTime,
} from "../../utils/delayClassification";

let cachedIsTouchOnly = null;
function isTouchOnlyDevice() {
  if (cachedIsTouchOnly !== null) return cachedIsTouchOnly;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  cachedIsTouchOnly = window.matchMedia("(pointer: coarse)").matches;
  return cachedIsTouchOnly;
}

const CARD_WIDTH = 310;
const CARD_HEIGHT_EST = 290;

function computePopoverCoords(x, y) {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const left = Math.max(10, Math.min(x + 14, vw - CARD_WIDTH - 12));
  const top = y + 14 + CARD_HEIGHT_EST > vh ? Math.max(10, y - CARD_HEIGHT_EST - 12) : Math.max(10, y + 14);
  return { left, top };
}

export default function BagHoverPopover({ data }) {
  const elRef = useRef(null);
  const hasBag = Boolean(data?.bag && !isTouchOnlyDevice());

  // Imperatively track pointer position via GPU-composited translate3d — zero parent React re-renders on mousemove!
  useEffect(() => {
    if (!hasBag) return undefined;
    const onMove = (e) => {
      const el = elRef.current;
      if (!el) return;
      const { left, top } = computePopoverCoords(e.clientX, e.clientY);
      el.style.transform = `translate3d(${left}px, ${top}px, 0)`;
    };
    window.addEventListener("mousemove", onMove, { passive: true });
    return () => window.removeEventListener("mousemove", onMove);
  }, [hasBag]);

  if (!hasBag) return null;
  const { bag, order = null, siblingBags = [], x = 0, y = 0 } = data;

  const code = bagDisplayCode(bag);
  const slot = bag.slot_id || bag.slotId || "—";
  const stage = stageMeta(bag.bag_stage);
  const lane = laneMeta(bag.service_lane);
  const stale = evaluateStaleRackBag(bag, order);
  const delay = order ? classifyOrderDelay(order, { bags: [bag, ...siblingBags] }) : null;
  const isCancelledBag =
    bag?.order_cancelled === true ||
    order?.deleted === true ||
    /cancel/i.test(String(order?.status || order?.zoneStatus || ""));

  const orderNum =
    bag.order_global_number ||
    order?.globalOrderNumber ||
    bag.order_number ||
    (bag.current_order_id ? String(bag.current_order_id).slice(-6).toUpperCase() : "");
  const customerName = bag.current_customer_name || order?.userName || order?.customerName || "Unassigned Bag";
  const customerPhone = bag.current_customer_phone || order?.userMobile || order?.customerNumber || order?.phoneNumber || "";
  const area = bag.area_zone || order?.area || "";
  const riderName = order?.deliveryRiderName || order?.pickupRiderName || order?.riderName || "";
  const pcs = bag.cloth_count ?? bag.verified_cloth_count ?? bag.order_total_pieces ?? null;
  const kg = bag.weight_kg ?? bag.order_total_kg ?? null;
  const bd = bag.service_breakdown || null;
  const bdParts = [];
  if (bd && typeof bd === "object") {
    if (bd.wash_and_iron?.qty || bd.wash_and_iron?.kg) bdParts.push(`W&I ${bd.wash_and_iron.qty || 0}p${bd.wash_and_iron.kg ? `/${bd.wash_and_iron.kg}kg` : ""}`);
    if (bd.wash_and_fold?.qty || bd.wash_and_fold?.kg) bdParts.push(`W&F ${bd.wash_and_fold.qty || 0}p${bd.wash_and_fold.kg ? `/${bd.wash_and_fold.kg}kg` : ""}`);
    if (bd.only_iron?.qty || bd.iron_only?.qty) bdParts.push(`Iron ${bd.only_iron?.qty || bd.iron_only?.qty || 0}p`);
    if (bd.dry_clean?.qty) bdParts.push(`DC ${bd.dry_clean.qty}p`);
    if (bd.other?.qty) bdParts.push(`Other ${bd.other.qty}p`);
  }

  const { left, top } = computePopoverCoords(x, y);

  const others = siblingBags.filter((sb) => sb && sb.id !== bag.id);

  return createPortal(
    <div
      ref={elRef}
      style={{
        position: "fixed",
        left: 0,
        top: 0,
        transform: `translate3d(${left}px, ${top}px, 0)`,
        willChange: "transform",
        width: CARD_WIDTH,
        zIndex: 9999,
        pointerEvents: "none",
      }}
      className={`rounded-xl bg-[#181a20] p-3 text-[11.5px] leading-snug text-[#e3e6ed] shadow-2xl border ${
        isCancelledBag ? "border-[rgba(229,115,125,0.45)]" : stale.isStale ? "border-[rgba(226,178,98,0.45)]" : bag.conflict_flag ? "border-[rgba(180,156,242,0.45)]" : "border-[rgba(255,255,255,0.1)]"
      }`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-sm font-black text-[#60b8ff]">#{code}</span>
          <span className="rounded bg-[#18181b] border border-white/10 px-1.5 py-0.5 font-mono text-[10px] font-extrabold text-zinc-100">
            {slot}
          </span>
          {stage?.label && (
            <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-zinc-200">
              {stage.label}
            </span>
          )}
        </div>
        {stale.dwellLabel && (
          <span
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-extrabold ${
              stale.isStale ? "bg-amber-600 text-white" : "bg-white/10 text-slate-200"
            }`}
          >
            <FiClock size={10} /> {stale.dwellLabel}
          </span>
        )}
      </div>

      {isCancelledBag && (
        <div className="mb-1.5 flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-600 px-2 py-1.5 text-[11px] font-black text-white">
          <FiAlertTriangle size={13} /> CANCELLED · DO NOT PROCESS
        </div>
      )}

      {stale.isStale && (
        <div className="mb-1.5 flex items-center gap-1.5 rounded-lg border border-amber-400/50 bg-amber-600/25 px-2 py-1 text-[10.5px] font-bold text-amber-100">
          <FiAlertTriangle size={11} /> {stale.warningText}
        </div>
      )}

      {bag.conflict_flag && (
        <div className="mb-1.5 flex items-center gap-1.5 rounded-lg border border-fuchsia-400 bg-fuchsia-700/30 px-2 py-1 text-[10.5px] font-bold text-fuchsia-100">
          <FiAlertTriangle size={11} /> Conflict: {bag.conflict_reason || "Flagged"}
        </div>
      )}

      <div className="border-t border-white/15 pt-1.5 space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 font-extrabold text-white">
            <FiUser size={11} className="text-[#60b8ff]" /> {customerName}
          </span>
          {orderNum && <span className="font-mono text-[10.5px] font-extrabold text-zinc-300">#{orderNum}</span>}
        </div>
        {(customerPhone || area) && (
          <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-zinc-400">
            {customerPhone && (
              <span className="inline-flex items-center gap-1">
                <FiPhone size={10} /> {customerPhone}
              </span>
            )}
            {area && (
              <span className="inline-flex items-center gap-1">
                <FiMapPin size={10} /> {area}
              </span>
            )}
          </div>
        )}
      </div>

      <div className="mt-1.5 border-t border-white/15 pt-1.5 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 font-bold text-[#60b8ff]">
            <FiPackage size={11} /> {bag.current_service || lane?.label || "Unassigned"}
          </span>
          {(pcs != null || kg != null) && (
            <span className="text-[10.5px] text-zinc-100">
              · {pcs != null ? `${pcs} pcs` : ""}
              {pcs != null && kg ? " / " : ""}
              {kg ? `${kg} kg` : ""}
            </span>
          )}
        </div>
        {bdParts.length > 0 && <div className="text-[10px] text-zinc-300">{bdParts.join(" · ")}</div>}
        {bag.order_items_summary && (
          <div className="max-h-9 overflow-hidden text-[10px] text-zinc-300">{bag.order_items_summary}</div>
        )}
      </div>

      {order && (
        <div className="mt-1.5 border-t border-white/15 pt-1.5 space-y-1 text-[10.5px]">
          <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-zinc-400">
            <span>
              Booked: <strong className="text-white">{formatShortIstDateTime(delay?.bookedMs)}</strong>
            </span>
            <span>
              Pickup: <strong className="text-white">{formatShortIstDate(delay?.pickupDay)}</strong>
            </span>
            <span>
              Drop: <strong className="text-white">{formatShortIstDate(delay?.dropDay)}</strong>
            </span>
          </div>
          {delay && (delay.isOperationalDelay || delay.isCustomerHold) && (
            <span
              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-extrabold text-white ${
                delay.isCustomerHold ? "bg-indigo-600" : delay.category === "pickup_delay" ? "bg-rose-600" : "bg-amber-600"
              }`}
            >
              {delay.delayText}
            </span>
          )}
          {riderName && (
            <div className="text-slate-300">
              Rider: <strong className="text-white">{riderName}</strong>
            </div>
          )}
        </div>
      )}

      {others.length > 0 && (
        <div className="mt-1.5 border-t border-white/15 pt-1 text-[10px] text-[#60b8ff]">
          Multi-bag ({others.length + 1} total):{" "}
          {others.map((sb) => `${bagDisplayCode(sb)}${sb.slot_id ? ` @ ${sb.slot_id}` : ""}`).join(", ")}
        </div>
      )}
    </div>,
    document.body
  );
}
