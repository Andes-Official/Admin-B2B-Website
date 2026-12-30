import { useEffect, useMemo, useState } from "react";
import {
  arrayUnion,
  collection,
  doc,
  increment,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from "firebase/firestore";
import {
  FiAlertTriangle,
  FiCalendar,
  FiCheckCircle,
  FiMessageCircle,
  FiPhone,
  FiPhoneOff,
  FiRefreshCw,
  FiRotateCcw,
  FiSearch,
  FiStar,
  FiUserX,
  FiX,
} from "react-icons/fi";
import { db } from "../../firebase";
import { bagDisplayCode, bagIsInCirculation, effectiveOrderStatus } from "../../utils/darkStore";
import {
  classifyOrderDelay,
  compareDelayedOrders,
  formatShortIstDate,
  formatShortIstDateTime,
} from "../../utils/delayClassification";
import { formatActionableError } from "../../utils/errorGuidance";
import ErrorAlertCard from "../Shared/ErrorAlertCard";

const IN_FLIGHT_STATUSES = [
  "pending",
  "order placed",
  "placed",
  "order confirmed",
  "assigned",
  "pickup assigned",
  "rider assigned",
  "on the way",
  "pickup partner on the way",
  "order picked up",
  "picked up",
  "reached laundry facility",
  "processing",
  "in progress",
  "ready for delivery",
  "delivery partner on the way",
  "out for delivery",
  "rescheduled_return",
];

const HOLD_FILTERS = [
  { id: "all", label: "All" },
  { id: "rescheduled", label: "Rescheduled" },
  { id: "rewash", label: "Rewash" },
  { id: "not_at_location", label: "Not at Location" },
  { id: "no_contact", label: "No Contact" },
  { id: "rider_denied", label: "Rider Denied" },
];

const DELAY_CATEGORY_FILTERS = [
  { id: "all", label: "All Delays" },
  { id: "pickup_delay", label: "Pickup Delayed (P0)" },
  { id: "processing_delay", label: "Processing Delayed" },
  { id: "delivery_delay", label: "Delivery Delayed" },
  { id: "customer_delay", label: "Customer / Ext. Hold" },
];

const WA_TEMPLATES = [
  {
    key: "ready_delivery",
    title: "Ready for Delivery",
    body: (name, label) =>
      `Hi ${name}, your Andes Laundry order ${label} is ready for delivery. Please reply with a convenient time slot today or tomorrow so our rider can drop it off.`,
  },
  {
    key: "rider_tried",
    title: "Rider Tried Reaching You",
    body: (name, label) =>
      `Hi ${name}, our rider tried reaching you for Andes order ${label}. Please share when you are available at your address so we can reattempt delivery.`,
  },
  {
    key: "stored_finishing_rack",
    title: "Stored Safely on Rack",
    body: (name, label) =>
      `Hi ${name}, your Andes Laundry order ${label} is stored safely on our finishing rack. Let us know when to schedule your delivery.`,
  },
];

const toDate = (v) => {
  if (!v) return null;
  if (typeof v.toDate === "function") return v.toDate();
  if (v instanceof Date) return v;
  if (typeof v === "number") return new Date(v < 1e12 ? v * 1000 : v);
  if (typeof v === "string") {
    const p = new Date(v);
    return Number.isNaN(p.getTime()) ? null : p;
  }
  return null;
};

const fmtDateTime = (d) =>
  d
    ? d.toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      })
    : "";

const fmtDay = (d) =>
  d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "";

function isTerminal(raw) {
  const st = `${raw.zoneStatus || ""} ${raw.status || ""}`.toLowerCase();
  return st.includes("delivered") || st.includes("completed") || st.includes("cancel");
}

function holdLabel(reason) {
  switch (reason) {
    case "rescheduled":
      return "Rescheduled";
    case "rewash":
      return "Rewash";
    case "not_at_location":
      return "Not at Location";
    case "no_contact":
      return "No Contact";
    case "customer_denied":
      return "Customer Denied";
    case "rider_denied":
      return "Rider Denied";
    default:
      return "On Hold";
  }
}

function orderLabel(raw) {
  if (raw.globalOrderNumber && Number(raw.globalOrderNumber) > 0) {
    return `#${raw.globalOrderNumber}`;
  }
  const id = String(raw.id || "");
  return id.length > 6 ? `#${id.slice(0, 6)}` : `#${id}`;
}

function attemptCountOf(raw) {
  const explicit = Number(raw.contactAttemptCount || 0) || 0;
  const logsLen = Array.isArray(raw.contactAttemptLogs)
    ? raw.contactAttemptLogs.length
    : 0;
  return Math.max(explicit, logsLen);
}

function waDigits(phone) {
  const d = String(phone || "").replace(/\D/g, "");
  if (!d) return "";
  return d.length === 10 ? `91${d}` : d;
}

export default function DelayedOnHoldPanel({
  bags = [],
  staffUser = null,
  canEdit = false,
  onToast,
}) {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("delayed"); // delayed | denied
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [holdFilter, setHoldFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [busyId, setBusyId] = useState("");
  const [confirmModal, setConfirmModal] = useState(null);
  const [contactModal, setContactModal] = useState(null);
  const [contactTemplate, setContactTemplate] = useState("ready_delivery");
  const [contactText, setContactText] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  const actorName =
    staffUser?.name ||
    staffUser?.displayName ||
    staffUser?.email?.split("@")[0] ||
    "Admin";

  useEffect(() => {
    setLoading(true);
    setError(null);
    const qOrders = query(
      collection(db, "cartdetails"),
      where("status", "in", IN_FLIGHT_STATUSES),
    );
    const unsub = onSnapshot(
      qOrders,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .filter((r) => !isTerminal(r));
        setOrders(list);
        setLoading(false);
      },
      (err) => {
        setError(err);
        setLoading(false);
      },
    );
    return () => unsub();
  }, [reloadTick]);

  const bagsByOrder = useMemo(() => {
    const map = {};
    for (const b of bags) {
      if (!bagIsInCirculation(b)) continue;
      const oid = String(b.current_order_id || "").trim();
      if (!oid) continue;
      if (!map[oid]) map[oid] = [];
      map[oid].push(b);
    }
    return map;
  }, [bags]);

  const enrichedOrders = useMemo(() => {
    return orders.map((o) => {
      const linked = bagsByOrder[o.id] || [];
      const delayInfo = classifyOrderDelay(o, { bags: linked });
      return { ...o, _delay: delayInfo, _linked: linked };
    });
  }, [orders, bagsByOrder]);

  const stats = useMemo(() => {
    let pickupDelay = 0;
    let processingDelay = 0;
    let deliveryDelay = 0;
    let customerHold = 0;
    let stuckLegacy = 0;
    for (const o of enrichedOrders) {
      const cat = o._delay.category;
      if (o._delay.isStuckLegacy) stuckLegacy += 1;
      if (cat === "pickup_delay") pickupDelay += 1;
      else if (cat === "processing_delay") processingDelay += 1;
      else if (cat === "delivery_delay") deliveryDelay += 1;
      else if (cat === "customer_delay" || cat === "customer_hold") customerHold += 1;
    }
    return {
      pickupDelay,
      processingDelay,
      deliveryDelay,
      customerHold,
      stuckLegacy,
      opsDelayed: pickupDelay + processingDelay + deliveryDelay,
    };
  }, [enrichedOrders]);

  const delayedOrders = useMemo(
    () =>
      enrichedOrders
        .filter((o) => o._delay.isOperationalDelay || o._delay.isCustomerHold)
        .sort(compareDelayedOrders),
    [enrichedOrders],
  );
  const deniedOrders = useMemo(
    () =>
      enrichedOrders
        .filter((o) => o._delay.isCustomerHold)
        .sort(compareDelayedOrders),
    [enrichedOrders],
  );

  const visibleList = useMemo(() => {
    const base = tab === "delayed" ? delayedOrders : deniedOrders;
    const q = search.trim().toLowerCase();
    return base.filter((o) => {
      const linked = o._linked || [];
      const d = o._delay;
      if (tab === "delayed" && categoryFilter !== "all") {
        if (categoryFilter === "customer_delay" || categoryFilter === "customer_hold") {
          if (d.category !== "customer_delay" && d.category !== "customer_hold") return false;
        } else if (d.category !== categoryFilter) {
          return false;
        }
      }
      if (tab === "denied" && holdFilter !== "all") {
        const r = String(d.subReason || d.holdReason || o.holdReason || "").toLowerCase();
        if (holdFilter === "rescheduled") {
          if (r !== "rescheduled" && r !== "customer_denied") return false;
        } else if (r !== holdFilter) {
          return false;
        }
      }
      if (!q) return true;
      const bagText = linked.map((b) => `${bagDisplayCode(b)} ${b.slot_id || ""}`).join(" ");
      const hay = `${orderLabel(o)} ${o.id} ${o.userName || ""} ${o.userMobile || o.phone || ""} ${o.area || ""} ${o.deliveryRiderName || o.pickupRiderName || o.riderName || ""} ${d.delayText} ${bagText}`.toLowerCase();
      return hay.includes(q);
    });
  }, [tab, delayedOrders, deniedOrders, categoryFilter, holdFilter, search]);

  const togglePrioritize = async (order) => {
    const oid = String(order.id || "").trim();
    if (!oid || busyId || !canEdit) return;
    const nextPinned = !Boolean(order.priorityPinned || order.isPriority);
    const label = orderLabel(order);
    setBusyId(oid);
    try {
      await setDoc(
        doc(db, "cartdetails", oid),
        {
          priorityPinned: nextPinned,
          isPriority: nextPinned,
          priorityReason: nextPinned ? order._delay?.delayText || "Manager escalated" : "",
          priorityTier: nextPinned ? 0 : 3,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      for (const b of order._linked || []) {
        await setDoc(
          doc(db, "jute_bags", b.id),
          {
            priority_pinned: nextPinned,
            priority_pin_note: nextPinned ? order._delay?.delayText || "Manager escalated" : "",
            updated_at: serverTimestamp(),
          },
          { merge: true },
        );
      }
      onToast?.(nextPinned ? `Prioritized ${label} to P0` : `Removed priority pin from ${label}`);
    } catch (err) {
      setError(err);
      onToast?.(formatActionableError(err, `Prioritize ${label}`));
    } finally {
      setBusyId("");
    }
  };

  const applyDisposition = async (order, action) => {
    const oid = String(order.id || "").trim();
    if (!oid || busyId || !canEdit) return;
    const linked = order._linked || bagsByOrder[oid] || [];
    const label = orderLabel(order);
    setBusyId(oid);
    setConfirmModal(null);
    try {
      const now = serverTimestamp();
      if (action === "rescheduled") {
        const tomorrowIst = new Date(Date.now() + 5.5 * 3600e3 + 86400e3)
          .toISOString()
          .slice(0, 10);
        await setDoc(
          doc(db, "cartdetails", oid),
          {
            holdReason: "rescheduled",
            deliveryDenied: true,
            zoneStatus: "rescheduled_return",
            dropDate: tomorrowIst,
            updatedAt: now,
          },
          { merge: true },
        );
        for (const b of linked) {
          await setDoc(
            doc(db, "jute_bags", b.id),
            { bag_stage: "rescheduled_return", updated_at: now },
            { merge: true },
          );
        }
      } else if (action === "rewash") {
        await setDoc(
          doc(db, "cartdetails", oid),
          {
            isRewash: true,
            rewash: true,
            holdReason: "rewash",
            zoneStatus: "reached laundry facility",
            status: "reached laundry facility",
            updatedAt: now,
          },
          { merge: true },
        );
        for (const b of linked) {
          await setDoc(
            doc(db, "jute_bags", b.id),
            { bag_stage: "at_store_intake", updated_at: now },
            { merge: true },
          );
        }
      } else if (action === "not_at_location") {
        const nextCheck = Timestamp.fromDate(new Date(Date.now() + 7 * 86400e3));
        await setDoc(
          doc(db, "cartdetails", oid),
          {
            holdReason: "not_at_location",
            deliveryDenied: true,
            nextWeeklyCheckAt: nextCheck,
            updatedAt: now,
          },
          { merge: true },
        );
      } else if (action === "rider_denied") {
        await setDoc(
          doc(db, "cartdetails", oid),
          {
            holdReason: "rider_denied",
            deliveryDenied: true,
            contactAttemptCount: increment(1),
            lastContactAttemptAt: now,
            contactAttemptLogs: arrayUnion({
              channel: "ops",
              template: "rider_denied",
              note: "Marked Rider Denied from Admin Dark Store",
              at: Timestamp.now(),
              by: actorName,
            }),
            updatedAt: now,
          },
          { merge: true },
        );
      } else {
        await setDoc(
          doc(db, "cartdetails", oid),
          {
            holdReason: "no_contact",
            deliveryDenied: true,
            contactAttemptCount: increment(1),
            lastContactAttemptAt: now,
            contactAttemptLogs: arrayUnion({
              channel: "call",
              template: "no_contact",
              note: "Marked No Contact from Admin Dark Store",
              at: Timestamp.now(),
              by: actorName,
            }),
            updatedAt: now,
          },
          { merge: true },
        );
      }
      onToast?.(`Updated ${label} · ${holdLabel(action)}`);
    } catch (err) {
      setError(err);
      onToast?.(formatActionableError(err, `Update ${label}`));
    } finally {
      setBusyId("");
    }
  };

  const openContact = (order) => {
    const first = String(order.userName || "there").trim().split(" ")[0] || "there";
    const label = orderLabel(order);
    setContactTemplate("ready_delivery");
    setContactText(WA_TEMPLATES[0].body(first, label));
    setContactModal(order);
  };

  const logContactAttempt = async (order, channel, note, openWa = false) => {
    const oid = String(order.id || "").trim();
    if (!oid || !canEdit) return;
    const label = orderLabel(order);
    const phone = order.userMobile || order.phone || order.mobile || "";
    try {
      await setDoc(
        doc(db, "cartdetails", oid),
        {
          contactAttemptCount: increment(1),
          lastContactAttemptAt: serverTimestamp(),
          contactAttemptLogs: arrayUnion({
            channel,
            template: contactTemplate,
            note: String(note || "").trim(),
            at: Timestamp.now(),
            by: actorName,
          }),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      onToast?.(`Logged ${channel} attempt for ${label}`);
      if (openWa) {
        const digits = waDigits(phone);
        if (digits) {
          window.open(
            `https://wa.me/${digits}?text=${encodeURIComponent(note)}`,
            "_blank",
            "noopener,noreferrer",
          );
        }
      }
      setContactModal(null);
    } catch (err) {
      setError(err);
      onToast?.(formatActionableError(err, `Log attempt for ${label}`));
    }
  };

  return (
    <div className="space-y-4">
      {/* Categorized Delay Breakdown KPI Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
        <button
          type="button"
          onClick={() => { setTab("delayed"); setCategoryFilter("pickup_delay"); }}
          className="console-card p-3.5 text-left transition-colors"
          style={tab === "delayed" && categoryFilter === "pickup_delay" ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)" } : undefined}
        >
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--sem-rose-fg)" }}>Pickup Delayed (P0)</div>
          <div className="tabular font-display mt-1 text-[22px] font-bold leading-none" style={{ color: "var(--text-primary)" }}>{stats.pickupDelay}</div>
          <div className="mt-1 text-[10.5px]" style={{ color: "var(--text-muted)" }}>Always sorted on top</div>
        </button>
        <button
          type="button"
          onClick={() => { setTab("delayed"); setCategoryFilter("processing_delay"); }}
          className="console-card p-3.5 text-left transition-colors"
          style={tab === "delayed" && categoryFilter === "processing_delay" ? { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)" } : undefined}
        >
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--sem-amber-fg)" }}>Processing Delayed</div>
          <div className="tabular font-display mt-1 text-[22px] font-bold leading-none" style={{ color: "var(--text-primary)" }}>{stats.processingDelay}</div>
          <div className="mt-1 text-[10.5px]" style={{ color: "var(--text-muted)" }}>Store / machine SLA</div>
        </button>
        <button
          type="button"
          onClick={() => { setTab("delayed"); setCategoryFilter("delivery_delay"); }}
          className="console-card p-3.5 text-left transition-colors"
          style={tab === "delayed" && categoryFilter === "delivery_delay" ? { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)" } : undefined}
        >
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--sem-amber-fg)" }}>Delivery Delayed</div>
          <div className="tabular font-display mt-1 text-[22px] font-bold leading-none" style={{ color: "var(--text-primary)" }}>{stats.deliveryDelay}</div>
          <div className="mt-1 text-[10.5px]" style={{ color: "var(--text-muted)" }}>Ready / dispatch late</div>
        </button>
        <button
          type="button"
          onClick={() => { setTab("delayed"); setCategoryFilter("customer_delay"); }}
          className="console-card p-3.5 text-left transition-colors"
          style={tab === "delayed" && (categoryFilter === "customer_delay" || categoryFilter === "customer_hold") ? { backgroundColor: "var(--sem-violet-bg)", borderColor: "var(--sem-violet-bd)" } : undefined}
        >
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--sem-violet-fg)" }}>Customer / Ext. Hold</div>
          <div className="tabular font-display mt-1 text-[22px] font-bold leading-none" style={{ color: "var(--text-primary)" }}>{stats.customerHold}</div>
          <div className="mt-1 text-[10.5px]" style={{ color: "var(--text-muted)" }}>Resched / Denied / Hold</div>
        </button>
        <button
          type="button"
          onClick={() => { setTab("delayed"); setCategoryFilter("all"); }}
          className="console-card col-span-2 p-3.5 text-left transition-colors sm:col-span-1"
          style={tab === "delayed" && categoryFilter === "all" ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)" } : undefined}
        >
          <div className="text-[10px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--accent-ink)" }}>Ops Delayed Total</div>
          <div className="tabular font-display mt-1 text-[22px] font-bold leading-none" style={{ color: "var(--text-primary)" }}>{stats.opsDelayed}</div>
          <div className="mt-1 text-[10.5px]" style={{ color: "var(--text-muted)" }}>Excludes customer holds</div>
        </button>
      </div>

      <div className="console-card flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="console-seg-group flex-wrap">
          <button
            type="button"
            onClick={() => setTab("delayed")}
            className={`console-seg-btn inline-flex items-center gap-1.5 ${tab === "delayed" ? "is-active" : ""}`}
          >
            <FiAlertTriangle size={12.5} /> All Delayed &amp; Holds ({delayedOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("denied")}
            className={`console-seg-btn inline-flex items-center gap-1.5 ${tab === "denied" ? "is-active" : ""}`}
          >
            <FiUserX size={12.5} /> Customer / Rider Holds ({deniedOrders.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-none">
            <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" size={13.5} style={{ color: "var(--text-muted)" }} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Order #, name, phone, bag, rack..."
              className="console-input py-1.5 pl-8 pr-3 text-xs sm:w-56"
            />
          </div>
          <button
            type="button"
            onClick={() => setReloadTick((n) => n + 1)}
            className="console-btn-secondary px-3 py-1.5 text-xs"
          >
            <FiRefreshCw size={12.5} /> Refresh
          </button>
        </div>
      </div>

      {tab === "delayed" && (
        <div className="flex flex-wrap gap-1.5">
          {DELAY_CATEGORY_FILTERS.map((f) => {
            const active = categoryFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setCategoryFilter(f.id)}
                className="console-btn-secondary rounded-full px-3 py-1 text-[11.5px]"
                style={active ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent-ink)" } : undefined}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      )}

      {tab === "denied" && (
        <div className="flex flex-wrap gap-1.5">
          {HOLD_FILTERS.map((f) => {
            const active = holdFilter === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => setHoldFilter(f.id)}
                className="console-btn-secondary rounded-full px-3 py-1 text-[11.5px]"
                style={active ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent-ink)" } : undefined}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      )}

      {error && (
        <ErrorAlertCard
          error={error}
          context="Delayed & On Hold"
          onRetry={() => setReloadTick((n) => n + 1)}
          onDismiss={() => setError(null)}
        />
      )}

      {loading ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs font-semibold text-slate-500">
          Loading delayed &amp; on-hold orders...
        </div>
      ) : visibleList.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">
          <FiCheckCircle className="mx-auto mb-2 text-emerald-600" size={22} />
          <div className="text-sm font-bold">
            No orders match this delay filter right now.
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleList.map((o) => {
            const linked = o._linked || [];
            const d = o._delay;
            const reason = String(d.subReason || d.holdReason || o.holdReason || "").toLowerCase();
            const label = orderLabel(o);
            const phone = o.userMobile || o.phone || o.mobile || "";
            const bagCodes = linked.map((b) => bagDisplayCode(b)).filter(Boolean);
            const racks = linked
              .map((b) => String(b.slot_id || "").trim())
              .filter(Boolean);
            const attempts = attemptCountOf(o);
            const lastContact = toDate(o.lastContactAttemptAt);
            const nextCheck = toDate(o.nextWeeklyCheckAt);
            const readyWeekly =
              attempts >= 3 &&
              (reason === "no_contact" || reason === "not_at_location");
            const isPinned = Boolean(o.priorityPinned || o.isPriority);

            const badgeCls =
              d.category === "pickup_delay"
                ? "border-rose-300 bg-rose-700 text-white"
                : d.category === "processing_delay"
                  ? "border-amber-300 bg-amber-600 text-white"
                  : d.category === "delivery_delay"
                    ? "border-orange-300 bg-orange-600 text-white"
                    : "border-indigo-300 bg-indigo-100 text-indigo-900";

            const cardBorder =
              d.category === "pickup_delay"
                ? "border-rose-300"
                : d.isCustomerHold
                  ? "border-indigo-200"
                  : "border-amber-300";

            return (
              <div
                key={o.id}
                className={`flex flex-col gap-2.5 rounded-2xl border bg-white p-4 ${cardBorder}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-base font-black text-slate-900">
                      Order {label}
                    </span>
                    {isPinned && (
                      <span className="inline-flex items-center gap-0.5 rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-black text-white">
                        <FiStar size={10} /> P0
                      </span>
                    )}
                  </div>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold ${badgeCls}`}
                  >
                    {d.delayText}
                  </span>
                </div>

                {/* Upfront Booked | Pickup | Drop Dates Bar */}
                <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50 px-2.5 py-1.5 text-[10px]">
                  <div>
                    <span className="block text-[9px] font-black uppercase text-slate-400">Booked</span>
                    <span className="font-bold text-slate-800">{formatShortIstDateTime(d.bookedMs)}</span>
                  </div>
                  <div>
                    <span className="block text-[9px] font-black uppercase text-slate-400">Pickup</span>
                    <span className={`font-bold ${d.category === "pickup_delay" ? "text-rose-700" : "text-slate-800"}`}>
                      {formatShortIstDate(d.pickupDay)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[9px] font-black uppercase text-slate-400">Drop</span>
                    <span className={`font-bold ${d.category === "delivery_delay" ? "text-orange-700" : "text-slate-800"}`}>
                      {formatShortIstDate(d.dropDay)}
                    </span>
                  </div>
                </div>

                {readyWeekly && (
                  <div className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-900">
                    3+ attempts · Ready for 7-day check
                  </div>
                )}

                <div className="text-xs font-semibold text-slate-600">
                  {[o.userName || "Customer", phone, o.area].filter(Boolean).join(" · ")}
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px] font-bold text-slate-700">
                  <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                    Stage: {effectiveOrderStatus(o) || "Pending"}
                  </span>
                  <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                    Rider: {o.deliveryRiderName || o.pickupRiderName || o.riderName || "Unassigned"}
                  </span>
                  <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                    Bags: {bagCodes.length ? bagCodes.join(", ") : "None"}
                  </span>
                  <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                    Rack: {racks.length ? racks.join(", ") : "Not Assigned"}
                  </span>
                  <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                    Attempts: {attempts}
                  </span>
                  {lastContact && (
                    <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                      Last Contact: {fmtDateTime(lastContact)}
                    </span>
                  )}
                  {nextCheck && (
                    <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                      Next Check: {fmtDay(nextCheck)}
                    </span>
                  )}
                </div>

                <div className="mt-1 flex flex-wrap gap-1.5">
                  {phone && (
                    <a
                      href={`tel:${phone}`}
                      className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                    >
                      <FiPhone size={12} /> Call
                    </a>
                  )}
                  {canEdit && (
                    <>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() => togglePrioritize(o)}
                        className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-extrabold ${
                          isPinned
                            ? "border-rose-600 bg-rose-600 text-white"
                            : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                        }`}
                      >
                        <FiStar size={12} /> {isPinned ? "Pinned P0" : "Prioritize"}
                      </button>
                      <button
                        type="button"
                        onClick={() => openContact(o)}
                        className="inline-flex items-center gap-1 rounded-xl border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                      >
                        <FiMessageCircle size={12} /> WhatsApp / Log
                      </button>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() =>
                          setConfirmModal({
                            order: o,
                            action: "rescheduled",
                            title: `Reschedule ${label} to Tomorrow?`,
                            body: "Sets delivery date to tomorrow, marks order rescheduled, and moves linked bags to rescheduled_return.",
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <FiCalendar size={12} /> Reschedule
                      </button>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() =>
                          setConfirmModal({
                            order: o,
                            action: "rewash",
                            title: `Send ${label} for Rewash?`,
                            body: "Flags order as Rewash and moves linked bags back to at_store_intake.",
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <FiRotateCcw size={12} /> Rewash
                      </button>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() =>
                          setConfirmModal({
                            order: o,
                            action: "rider_denied",
                            title: `Mark ${label} Rider Denied?`,
                            body: "Categorizes this as a Rider Denied hold and logs an ops note.",
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-[11px] font-bold text-indigo-800 hover:bg-indigo-100"
                      >
                        <FiUserX size={12} /> Rider Denied
                      </button>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() =>
                          setConfirmModal({
                            order: o,
                            action: "not_at_location",
                            title: `Mark ${label} Not at Location?`,
                            body: "Keeps bags on finishing rack and schedules a 7-day weekly check.",
                          })
                        }
                        className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-[11px] font-bold ${
                          readyWeekly
                            ? "border-amber-400 bg-amber-50 text-amber-900"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <FiUserX size={12} /> Not at Location
                      </button>
                      <button
                        type="button"
                        disabled={busyId === o.id}
                        onClick={() =>
                          setConfirmModal({
                            order: o,
                            action: "no_contact",
                            title: `Mark ${label} No Contact?`,
                            body: "Marks order unreachable and increments the contact attempt counter.",
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                      >
                        <FiPhoneOff size={12} /> No Contact
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {confirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }}>
          <div role="dialog" aria-modal="true" aria-label={confirmModal.title} className="w-full max-w-md rounded-2xl border p-5" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}>
            <h3 className="font-display text-[15px] font-semibold" style={{ color: "var(--text-primary)" }}>
              {confirmModal.title}
            </h3>
            <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              {confirmModal.body}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="console-btn-secondary px-3.5 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  applyDisposition(confirmModal.order, confirmModal.action)
                }
                className="console-btn-primary px-3.5 py-2 text-xs"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {contactModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm" style={{ backgroundColor: "var(--bg-overlay)" }}>
          <div role="dialog" aria-modal="true" aria-label="Contact Customer" className="w-full max-w-lg rounded-2xl border p-5" style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-slate-900">
                Contact {orderLabel(contactModal)} (Attempts: {attemptCountOf(contactModal)})
              </h3>
              <button
                type="button"
                onClick={() => setContactModal(null)}
                className="rounded-lg p-1 text-slate-500 hover:bg-slate-100"
              >
                <FiX size={18} />
              </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {WA_TEMPLATES.map((t) => {
                const first =
                  String(contactModal.userName || "there").trim().split(" ")[0] ||
                  "there";
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => {
                      setContactTemplate(t.key);
                      setContactText(t.body(first, orderLabel(contactModal)));
                    }}
                    className={`rounded-full border px-3 py-1 text-[11px] font-bold ${
                      contactTemplate === t.key
                        ? "border-emerald-700 bg-emerald-700 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {t.title}
                  </button>
                );
              })}
            </div>
            <textarea
              rows={4}
              value={contactText}
              onChange={(e) => setContactText(e.target.value)}
              className="mt-3 w-full rounded-xl border border-slate-200 p-2.5 text-xs text-slate-800"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              {(contactModal.userMobile ||
                contactModal.phone ||
                contactModal.mobile) && (
                <button
                  type="button"
                  onClick={() =>
                    logContactAttempt(contactModal, "whatsapp", contactText, true)
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <FiMessageCircle size={13} /> Send WhatsApp &amp; Log
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  logContactAttempt(contactModal, "call", contactText, false)
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <FiPhone size={13} /> Log Call Attempt
              </button>
              <button
                type="button"
                onClick={() =>
                  logContactAttempt(
                    contactModal,
                    "no_answer",
                    contactText || "No answer",
                    false,
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                <FiPhoneOff size={13} /> Log No Answer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
