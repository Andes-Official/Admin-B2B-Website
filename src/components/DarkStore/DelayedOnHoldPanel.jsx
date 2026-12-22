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
  FiUserX,
  FiX,
} from "react-icons/fi";
import { db } from "../../firebase";
import { bagDisplayCode, bagIsInCirculation } from "../../utils/darkStore";
import { formatActionableError } from "../../utils/errorGuidance";
import ErrorAlertCard from "../Shared/ErrorAlertCard";

const HOLD_REASONS = new Set([
  "rescheduled",
  "rewash",
  "not_at_location",
  "no_contact",
  "customer_denied",
]);

const IN_FLIGHT_STATUSES = [
  "pending",
  "order placed",
  "placed",
  "order confirmed",
  "assigned",
  "pickup assigned",
  "rider assigned",
  "on the way",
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

const istDateKey = (dt) => {
  const d = dt instanceof Date ? dt : new Date(dt);
  if (Number.isNaN(d.getTime())) return "";
  return new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
};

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
        hour12: true,
      })
    : "";

const fmtDay = (d) =>
  d ? d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "";

function isTerminal(raw) {
  const st = `${raw.zoneStatus || ""} ${raw.status || ""}`.toLowerCase();
  return st.includes("delivered") || st.includes("completed") || st.includes("cancel");
}

function isOrderDelayed(raw) {
  if (isTerminal(raw)) return false;
  const placed = toDate(raw.orderTimestamp || raw.createdAt || raw.orderDate);
  if (raw.slaDeadline) {
    const dl = toDate(raw.slaDeadline);
    if (dl && Date.now() > dl.getTime()) return true;
  } else if (placed) {
    const slaHrs = raw.ultraFastDelivery ? 24 : 48;
    if (Date.now() > placed.getTime() + slaHrs * 3600e3) return true;
  }
  if (placed) {
    const todayKey = istDateKey(new Date());
    const placedKey = istDateKey(placed);
    if (placedKey && placedKey < todayKey) return true;
  }
  return false;
}

function extractHoldReason(raw, bags) {
  const candidate = String(
    raw.holdReason || raw.deliveryHoldReason || raw.deliveryFailureReason || "",
  )
    .trim()
    .toLowerCase();
  if (HOLD_REASONS.has(candidate)) return candidate;
  if (raw.isRewash === true || raw.rewash === true) return "rewash";
  if (String(raw.zoneStatus || "").trim().toLowerCase() === "rescheduled_return") {
    return "rescheduled";
  }
  if (raw.deliveryDenied === true || raw.customerDenied === true) {
    return "customer_denied";
  }
  for (const b of bags) {
    if (String(b.bag_stage || "").trim().toLowerCase() === "rescheduled_return") {
      return "rescheduled";
    }
  }
  return "";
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

function overdueLabel(raw) {
  const dl = toDate(raw.slaDeadline);
  if (dl && Date.now() > dl.getTime()) {
    const hrs = Math.floor((Date.now() - dl.getTime()) / 3600e3);
    const mins = Math.floor(((Date.now() - dl.getTime()) % 3600e3) / 60e3);
    return `Overdue by ${hrs}h ${mins}m`;
  }
  const placed = toDate(raw.orderTimestamp || raw.createdAt || raw.orderDate);
  if (placed) {
    const days = Math.floor((Date.now() - placed.getTime()) / 86400e3);
    if (days >= 1) return `From ${days}d ago`;
  }
  return "Delayed";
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
  const [tab, setTab] = useState("delayed");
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

  const delayedOrders = useMemo(
    () => orders.filter((o) => isOrderDelayed(o)),
    [orders],
  );
  const deniedOrders = useMemo(
    () => orders.filter((o) => extractHoldReason(o, bagsByOrder[o.id] || []).length > 0),
    [orders, bagsByOrder],
  );

  const visibleList = useMemo(() => {
    const base = tab === "delayed" ? delayedOrders : deniedOrders;
    const q = search.trim().toLowerCase();
    return base.filter((o) => {
      const linked = bagsByOrder[o.id] || [];
      if (tab === "denied" && holdFilter !== "all") {
        const r = extractHoldReason(o, linked);
        if (holdFilter === "rescheduled") {
          if (r !== "rescheduled" && r !== "customer_denied") return false;
        } else if (r !== holdFilter) {
          return false;
        }
      }
      if (!q) return true;
      const bagText = linked.map((b) => `${bagDisplayCode(b)} ${b.slot_id || ""}`).join(" ");
      const hay = `${orderLabel(o)} ${o.id} ${o.userName || ""} ${o.userMobile || o.phone || ""} ${o.area || ""} ${o.deliveryRiderName || o.riderName || ""} ${bagText}`.toLowerCase();
      return hay.includes(q);
    });
  }, [tab, delayedOrders, deniedOrders, bagsByOrder, holdFilter, search]);

  const applyDisposition = async (order, action) => {
    const oid = String(order.id || "").trim();
    if (!oid || busyId || !canEdit) return;
    const linked = bagsByOrder[oid] || [];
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
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab("delayed")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              tab === "delayed"
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            }`}
          >
            <FiAlertTriangle size={13} /> Delayed Orders ({delayedOrders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("denied")}
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
              tab === "denied"
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            }`}
          >
            <FiUserX size={13} /> Ready · Customer Denied ({deniedOrders.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 sm:flex-none">
            <FiSearch className="absolute left-3 top-2.5 text-slate-400" size={14} />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Order #, name, phone, bag, rack..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-xs font-medium text-slate-800 placeholder:text-slate-400 sm:w-56"
            />
          </div>
          <button
            type="button"
            onClick={() => setReloadTick((n) => n + 1)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
          >
            <FiRefreshCw size={13} /> Refresh
          </button>
        </div>
      </div>

      {tab === "denied" && (
        <div className="flex flex-wrap gap-1.5">
          {HOLD_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setHoldFilter(f.id)}
              className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                holdFilter === f.id
                  ? "border-sky-700 bg-sky-700 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {f.label}
            </button>
          ))}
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
          Loading delayed & on-hold orders...
        </div>
      ) : visibleList.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-slate-500">
          <FiCheckCircle className="mx-auto mb-2 text-sky-600" size={22} />
          <div className="text-sm font-bold">
            {tab === "delayed"
              ? "No delayed orders right now."
              : "No orders match this hold filter."}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleList.map((o) => {
            const linked = bagsByOrder[o.id] || [];
            const reason = extractHoldReason(o, linked);
            const label = orderLabel(o);
            const phone = o.userMobile || o.phone || o.mobile || "";
            const bagCodes = linked.map((b) => bagDisplayCode(b)).filter(Boolean);
            const racks = linked
              .map((b) => String(b.slot_id || "").trim())
              .filter(Boolean);
            const placed = toDate(o.orderTimestamp || o.createdAt || o.orderDate);
            const attempts = attemptCountOf(o);
            const lastContact = toDate(o.lastContactAttemptAt);
            const nextCheck = toDate(o.nextWeeklyCheckAt);
            const readyWeekly =
              attempts >= 3 &&
              (reason === "no_contact" || reason === "not_at_location");

            return (
              <div
                key={o.id}
                className={`flex flex-col gap-2.5 rounded-2xl border bg-white p-4 ${
                  tab === "denied" ? "border-amber-300" : "border-red-300"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-base font-black text-slate-900">
                    Order {label}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${
                      tab === "denied"
                        ? "border-amber-300 bg-amber-50 text-amber-800"
                        : "border-red-300 bg-red-50 text-red-800"
                    }`}
                  >
                    {tab === "denied" ? holdLabel(reason) : overdueLabel(o)}
                  </span>
                </div>

                {readyWeekly && (
                  <div className="rounded-lg border border-amber-400 bg-amber-50 px-2.5 py-1 text-[11px] font-extrabold text-amber-900">
                    3+ attempts · Ready for 7-day check
                  </div>
                )}

                <div className="text-xs font-semibold text-slate-600">
                  {[o.userName || "Customer", phone, o.area, fmtDateTime(placed)]
                    .filter(Boolean)
                    .join(" · ")}
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px] font-bold text-slate-700">
                  <span className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1">
                    Stage: {o.zoneStatus || o.status || "Pending"}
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl">
            <h3 className="text-base font-extrabold text-slate-900">
              {confirmModal.title}
            </h3>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              {confirmModal.body}
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmModal(null)}
                className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() =>
                  applyDisposition(confirmModal.order, confirmModal.action)
                }
                className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-bold text-white hover:bg-slate-800"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {contactModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl">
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
                        ? "border-sky-700 bg-sky-700 text-white"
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
                  <FiMessageCircle size={13} /> Send WhatsApp & Log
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
