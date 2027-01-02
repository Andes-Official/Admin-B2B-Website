import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { arrayUnion,
  addDoc,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertTriangle,
  FiCheck,
  FiCheckCircle,
  FiCopy,
  FiDollarSign,
  FiEdit3,
  FiLoader,
  FiMapPin,
  FiPackage,
  FiPlus,
  FiRefreshCw,
  FiRepeat,
  FiSave,
  FiSearch,
  FiTrash2,
  FiTruck,
  FiUser,
  FiX,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { lazyWithRetry } from "../utils/lazyWithRetry";
const OrderLocationPinPicker = lazyWithRetry(() => import("../components/Shared/OrderLocationPinPicker"));
import RiderAssignModal, { computeRiderOpenOrderCounts, fullAddressForOrder } from "../components/Shared/RiderAssignModal";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import { RollingNumber, StatusPill } from "../components/ui";
import ManualEditConfirmModal from "../components/Shared/ManualEditConfirmModal";
import { analyzeOrderManualEditConsequences } from "../utils/manualEditConsequences";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useStoreConfig } from "../hooks/useStoreConfig";
import { useSharedDarkStoreSlots, useSharedJuteBags, useSharedRiders } from "../utils/sharedFirestoreCollections";
import { loadPricesDocs } from "../utils/livePrices";
import { db, functions } from "../firebase";
import { CANCELLATION_REASONS } from "../constants/cancellationReasons";
import { ALL_AREA_NAMES, extractOrderCoordinates, resolveActivatedArea } from "../utils/puneAreas";
import { BAG_STAGES, bagDisplayCode, bagIsInCirculation, canonicalServiceDisplay, parseBagCode, stripBagAliasesFromOrderDoc, WORKFLOW_LANES } from "../utils/darkStore";
import {
  buildCompactServiceBreakdown,
  buildOrderServiceBreakdownFromLines,
  classifyServiceBucket,
  reconcileExclusiveWashLines,
  washBucketFromHint,
} from "../utils/orderBagDetails";
import { formatIst24h, formatSlot24h } from "../utils/timeFormat";
import { logStaffActivity } from "../utils/staffActivityLog";
import { cleanFirestoreData } from "../utils/cleanFirestoreData";
import { resolveB2cDeliveryFee } from "../utils/orderPricing";
import {
  canCancelOrDeleteOrder,
  fmtInrPlain,
  getOrderPartialMeta,
  isTerminalOrderStatus as isTerminalOrderObj,
  previewEditedTotalDue,
} from "../utils/partialDelivery";
import OrderEditHistory from "../components/Shared/OrderEditHistory";

// Hard safety sets mirroring Firestore rules (never write these directly to cartdetails).
const ASSIGNMENT_KEYS = new Set([
  "riderId", "pickupRiderId", "deliveryRiderId", "assigned", "assignedAt", "assignedBy",
  "assignmentMethod", "assignmentQueuedLeg", "assignmentQueueReason", "needsManualAssignment",
  "autoAssignLocked", "routeDate", "unassigned", "unassignedAt", "unassignedBy",
]);

const SERVER_ONLY_KEYS = new Set([
  "paidAmount", "paymentVerifiedByServer", "reconciledByWebhook", "couponMismatch", "paymentShortfall",
  "promoMismatch", "promoMismatchDetails", "serverPromotionDiscount", "walletRefundNeedsReview",
  "legacyUserId", "globalOrderNumber", "campaign", "pickupOtp", "deliveryOtp", "pickupOtpVerified",
  "deliveryOtpVerified", "pickupOtpVerifiedAt", "deliveryOtpVerifiedAt", "pickupOtpVerifiedBy",
  "deliveryOtpVerifiedBy", "pickupOtpAttempts", "deliveryOtpAttempts", "pickupOtpGeneratedAt",
  "deliveryOtpGeneratedAt", "pickupOtpResentAt", "deliveryOtpResentAt", "pickupOtpResendCount",
  "pickupOtpLastFailedAt", "deliveryOtpLastFailedAt", "pickupOtpFallbackUsed", "deliveryOtpFallbackUsed",
  "pickupOtpWhatsAppSentAt", "deliveryOtpWhatsAppSentAt", "otpVerified", "subscriptionCover",
]);

const FORBIDDEN_NAMES = new Set([
  "unknown", "unknown order", "unknown customer", "unnamed", "unnamed customer", "andes customer",
  "website customer", "regular customer", "customer", "walk-in", "walk in", "walk-in customer",
  "walkin", "user", "guest", "n/a", "na", "none", "null", "undefined",
]);

function isValidCustomerName(raw) {
  const s = String(raw || "").trim();
  if (s.length < 2) return false;
  if (/^[0-9\s\-_.,/#+()]+$/.test(s)) return false;
  return !FORBIDDEN_NAMES.has(s.toLowerCase());
}

const CANONICAL_STATUSES = [
  "pending",
  "confirmed",
  "pickup partner on the way",
  "order picked up",
  "reached laundry facility",
  "processing",
  "washing",
  "drying",
  "ironing",
  "ready for delivery",
  "delivery partner on the way",
  "out for delivery",
  "delivered",
  "cancelled",
];

const PAYMENT_STATUSES = [
  { id: "pending", label: "Pending / Unpaid" },
  { id: "partial", label: "Partial Paid" },
  { id: "completed", label: "Paid (Completed)" },
  { id: "failed", label: "Failed" },
];

const PAYMENT_METHODS = [
  { id: "Doorstep Payment", label: "Doorstep Payment" },
  { id: "UPI", label: "UPI" },
  { id: "Online", label: "Online" },
  { id: "PhonePe", label: "PhonePe" },
  { id: "Wallet", label: "Wallet" },
];

const SLOT_OPTIONS = [
  "08:00 - 10:00",
  "10:00 - 12:00",
  "12:00 - 14:00",
  "14:00 - 16:00",
  "16:00 - 18:00",
  "18:00 - 20:00",
  "18:00 - 22:00",
  "20:00 - 22:00",
];

const CORE_QUICK_SERVICES = [
  { name: "Wash & Fold", group: "wash_fold", isKg: true, fallbackRate: 59 },
  { name: "Wash & Iron", group: "wash_iron", isKg: true, fallbackRate: 89 },
  { name: "Dry Cleaning", group: "dry_clean", isKg: false, fallbackRate: 49 },
  { name: "Only Iron", group: "iron", isKg: false, fallbackRate: 10 },
  { name: "Shoes & Bags", group: "shoes", isKg: false, fallbackRate: 199 },
];

const toNum = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : 0;
};
const round1 = (v) => Math.round(toNum(v) * 10) / 10;
const round0 = (v) => Math.round(toNum(v));

function groupFromName(raw) {
  const s = String(raw || "").toLowerCase().replace(/_/g, " ");
  if (s.includes("wash") && s.includes("iron")) return "wash_iron";
  if (s.includes("wash") && (s.includes("fold") || s.includes("dry"))) return "wash_fold";
  if (s.includes("shoe") || s.includes("sneaker") || s.includes("bag") || s.includes("loafer") || s.includes("sandal")) return "shoes";
  if (s.includes("dry")) return "dry_clean";
  if (s.includes("iron") || s.includes("steam") || s.includes("press")) return "iron";
  return "other";
}

function laneFromGroup(group) {
  if (group === "wash_iron") return "wash_iron";
  if (group === "wash_fold") return "wash_fold";
  if (group === "dry_clean") return "dry_clean";
  if (group === "shoes") return "shoes";
  if (group === "iron") return "iron_only";
  return "wash_fold";
}

function dateInputStr(raw) {
  if (!raw) return "";
  if (typeof raw === "string") {
    const s = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
    const p = Date.parse(s);
    if (!Number.isNaN(p)) {
      return new Date(p + 5.5 * 3600e3).toISOString().slice(0, 10);
    }
    return "";
  }
  if (typeof raw?.toDate === "function") {
    try {
      return new Date(raw.toDate().getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
    } catch {
      return "";
    }
  }
  if (typeof raw?.seconds === "number") {
    return new Date(raw.seconds * 1000 + 5.5 * 3600e3).toISOString().slice(0, 10);
  }
  return "";
}

function normalizePriceKey(s) {
  return String(s || "").toLowerCase().replace(/_(regular|instant|premium|express|deal)$/i, "").replace(/\s+/g, " ").trim();
}

function buildCatalogList(docs) {
  const list = [];
  const byKey = {};
  docs.forEach((d) => {
    const data = d.data() || {};
    const status = String(data.status || "").toLowerCase();
    if (data.isActive === false || status === "hidden" || status === "archived") return;
    const name = String(data.serviceName || data.name || "").trim();
    if (!name) return;
    const rateKg = toNum(data.rateByKg ?? data.pricePerKg ?? 0);
    const ratePc = toNum(data.rateByPiece ?? data.rateByPair ?? data.pricePerPiece ?? data.price ?? 0);
    const isKg = rateKg > 0 && (groupFromName(name) === "wash_fold" || groupFromName(name) === "wash_iron" || ratePc === 0);
    const entry = {
      id: d.id,
      name,
      category: data.category || "",
      group: groupFromName(`${data.category || ""} ${name}`),
      isKg,
      rateKg,
      ratePc,
      rate: isKg ? rateKg : ratePc,
    };
    list.push(entry);
    byKey[normalizePriceKey(name)] = entry;
    if (Array.isArray(data.subServices)) {
      data.subServices.forEach((sub, idx) => {
        if (!sub || typeof sub !== "object") return;
        const subStatus = String(sub.status || "").toLowerCase();
        if (sub.isActive === false || subStatus === "hidden" || subStatus === "archived") return;
        const subName = String(sub.serviceName || sub.name || "").trim();
        if (!subName) return;
        const sKg = toNum(sub.rateByKg ?? sub.pricePerKg ?? 0);
        const sPc = toNum(sub.rateByPiece ?? sub.rateByPair ?? sub.price ?? 0);
        const sIsKg = sKg > 0 && (groupFromName(subName) === "wash_fold" || groupFromName(subName) === "wash_iron" || sPc === 0);
        const sEntry = {
          id: `${d.id}_sub_${idx}`,
          name: `${name} (${subName})`,
          shortName: subName,
          category: data.category || "",
          group: groupFromName(`${data.category || ""} ${name} ${subName}`),
          isKg: sIsKg,
          rateKg: sKg,
          ratePc: sPc,
          rate: sIsKg ? sKg : sPc,
        };
        list.push(sEntry);
        byKey[normalizePriceKey(subName)] = sEntry;
        byKey[normalizePriceKey(sEntry.name)] = sEntry;
      });
    }
  });
  return { list: list.sort((a, b) => a.name.localeCompare(b.name)), byKey };
}

function lookupCatalogRate(name, isKg, byKey) {
  const k = normalizePriceKey(name);
  const direct = byKey[k];
  if (direct) return isKg ? (direct.rateKg || direct.rate || 0) : (direct.ratePc || direct.rate || 0);
  if (k.includes("wash") && k.includes("iron")) {
    const m = byKey["wash & iron"] || byKey["wash and iron"];
    return m ? (m.rateKg || m.rate || 89) : 89;
  }
  if (k.includes("wash") && k.includes("fold")) {
    const m = byKey["wash & fold"] || byKey["wash and fold"];
    return m ? (m.rateKg || m.rate || 59) : 59;
  }
  if (k.includes("dry")) {
    const m = byKey["dry cleaning"] || byKey["dry clean"];
    return m ? (m.ratePc || m.rate || 49) : 49;
  }
  if (k.includes("shoe")) return 199;
  if (k.includes("iron")) return 10;
  return 0;
}

function extractLinesFromOrder(order, ver, catalogByKey) {
  const out = [];
  if (Array.isArray(ver?.lines) && ver.lines.length > 0) {
    ver.lines.forEach((l, i) => {
      const name = String(l.name || l.label || l.service || "").trim();
      if (!name) return;
      const g = l.group || groupFromName(name);
      const isKg = g === "wash_fold" || g === "wash_iron";
      const rate = toNum(l.rate || l.unitRate) || lookupCatalogRate(name, isKg, catalogByKey);
      out.push({
        uid: `ver_${i}_${Date.now()}`,
        name,
        group: g,
        isKg,
        kg: toNum(l.kg ?? l.weight),
        qty: Math.round(toNum(l.qty ?? l.quantity ?? l.pieces ?? (isKg ? 0 : 1))),
        rate,
      });
    });
    return out;
  }
  if (Array.isArray(order?.serviceBreakdown) && order.serviceBreakdown.length > 0) {
    order.serviceBreakdown.forEach((l, i) => {
      const name = String(l.name || l.serviceType || "").trim();
      if (!name) return;
      const g = groupFromName(name);
      const isKg = g === "wash_fold" || g === "wash_iron";
      const kg = toNum(l.weight ?? l.kg);
      const qty = Math.round(toNum(l.quantity ?? l.pieces ?? l.qty ?? (isKg ? 0 : 1)));
      const inferred = isKg && kg > 0 && toNum(l.amount) > 0 ? round0(toNum(l.amount) / kg) : (!isKg && qty > 0 && toNum(l.amount) > 0 ? round0(toNum(l.amount) / qty) : 0);
      const rate = toNum(l.rate || l.unitRate) || inferred || lookupCatalogRate(name, isKg, catalogByKey);
      out.push({
        uid: `sb_${i}_${Date.now()}`,
        name,
        group: g,
        isKg,
        kg,
        qty,
        rate,
      });
    });
    return out;
  }
  const seenKeys = new Set();
  const pushItem = (nameRaw, qtyVal, kgVal, rateVal) => {
    const clean = String(nameRaw || "").replace(/_(regular|instant|premium|deal)$/i, "").replace(/_/g, " ").trim();
    if (!clean) return;
    const lk = clean.toLowerCase();
    if (seenKeys.has(lk)) return;
    seenKeys.add(lk);
    const g = groupFromName(clean);
    const isKg = g === "wash_fold" || g === "wash_iron";
    const rate = toNum(rateVal) || lookupCatalogRate(clean, isKg, catalogByKey);
    out.push({
      uid: `raw_${out.length}_${Date.now()}`,
      name: clean,
      group: g,
      isKg,
      kg: toNum(kgVal),
      qty: Math.round(toNum(qtyVal || (isKg ? 0 : 1))),
      rate,
    });
  };
  if (order?.perKgDetails && typeof order.perKgDetails === "object") {
    Object.entries(order.perKgDetails).forEach(([k, v]) => {
      pushItem(k, v?.count ?? v?.qty ?? v?.quantity ?? 0, v?.weight ?? v?.kg ?? order.clothesWeightKg ?? order.weight ?? 0, v?.rate);
    });
  }
  if (Array.isArray(order?.services)) {
    order.services.forEach((s) => {
      if (typeof s === "string") pushItem(s, 1, 0, 0);
      else if (s && typeof s === "object") {
        pushItem(s.serviceName || s.service || s.name, s.quantity ?? s.pieces ?? s.qty ?? 1, s.weight ?? s.kg ?? 0, s.rate ?? s.unitRate ?? 0);
      }
    });
  } else if (order?.services && typeof order.services === "object") {
    Object.entries(order.services).forEach(([k, v]) => {
      const q = typeof v === "number" ? v : toNum(v?.quantity ?? v?.qty ?? 1);
      pushItem(k, q, 0, typeof v === "object" ? v?.rate : 0);
    });
  }
  if (Array.isArray(order?.extraServices)) {
    order.extraServices.forEach((s) => {
      if (s && typeof s === "object") {
        pushItem(s.name || s.service || s.serviceName, s.quantity ?? s.qty ?? 1, s.weightKg ?? s.weight ?? 0, s.rate ?? s.unitRate ?? 0);
      }
    });
  }
  if (out.length === 0 && (order?.service || toNum(order?.clothesWeightKg ?? order?.weight) > 0)) {
    const nm = order?.service || "Wash & Fold";
    pushItem(nm, toNum(order?.clothesCount ?? order?.items ?? 0), toNum(order?.clothesWeightKg ?? order?.weight ?? 0), order?.ratePerKg);
  }
  return out;
}

let _pricesCatalogCache = { ts: 0, value: null, inflight: null };
async function fetchPricesCatalogCached(fetchFn) {
  const now = Date.now();
  if (_pricesCatalogCache.value && now - _pricesCatalogCache.ts < 5 * 60 * 1000) {
    return _pricesCatalogCache.value;
  }
  if (_pricesCatalogCache.inflight) return _pricesCatalogCache.inflight;
  _pricesCatalogCache.inflight = fetchFn()
    .then((val) => {
      _pricesCatalogCache = { ts: Date.now(), value: val, inflight: null };
      return val;
    })
    .catch((err) => {
      _pricesCatalogCache.inflight = null;
      throw err;
    });
  return _pricesCatalogCache.inflight;
}

function sanitizeCartPatch(obj) {
  const clean = {};
  Object.entries(obj).forEach(([k, v]) => {
    if (ASSIGNMENT_KEYS.has(k) || SERVER_ONLY_KEYS.has(k)) return;
    if (v !== undefined) clean[k] = v;
  });
  return clean;
}

export default function AdminOrderWorkbench() {
  const { orderId: urlOrderId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { client, logout, isViewer, permissions } = useHostelAuth();
  const isReadOnly = Boolean(isViewer || !permissions?.canEditDarkStoreOrders);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);

  // Lookup state
  const [lookupText, setLookupText] = useState(() => searchParams.get("q") || "");
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [lookupResults, setLookupResults] = useState([]);
  const [recentOrders, setRecentOrders] = useState([]);
  const [showRecent, setShowRecent] = useState(true);

  // Active order & live references
  const [activeOrderRef, setActiveOrderRef] = useState(() =>
    urlOrderId ? { id: urlOrderId, col: "cartdetails" } : null
  );
  const [orderDoc, setOrderDoc] = useState(null);
  const [verDoc, setVerDoc] = useState(null);
  const [linkedBagDocs, setLinkedBagDocs] = useState([]);
  const [allJuteBags, setAllJuteBags] = useState([]);
  const [freeBags, setFreeBags] = useState([]);
  const [slots, setSlots] = useState([]);
  const [riders, setRiders] = useState([]);
  const [dailyCap, setDailyCap] = useState(30);
  const [deliveryPolicy, setDeliveryPolicy] = useState(null);
  const [catalog, setCatalog] = useState({ list: [], byKey: {} });
  const [loadingOrder, setLoadingOrder] = useState(false);

  // Editable form state
  const initializedKeyRef = useRef("");
  const [dirty, setDirty] = useState(false);
  const [orderForm, setOrderForm] = useState(null);
  const [serviceLines, setServiceLines] = useState([]);
  const [bagEdits, setBagEdits] = useState([]);
  const [paymentForm, setPaymentForm] = useState(null);
  const [showPinPicker, setShowPinPicker] = useState(false);

  // Catalog add picker
  const [catalogQuery, setCatalogQuery] = useState("");
  const [customSvcName, setCustomSvcName] = useState("");
  const [customSvcIsKg, setCustomSvcIsKg] = useState(false);
  const [customSvcRate, setCustomSvcRate] = useState("");

  // Attach free bag form
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachCodeInput, setAttachCodeInput] = useState("");
  const [attachSelectedBagId, setAttachSelectedBagId] = useState("");
  const [attachLane, setAttachLane] = useState("wash_fold");
  const [attachWeightKg, setAttachWeightKg] = useState("");
  const [attachPieces, setAttachPieces] = useState("");
  const [attachSlotId, setAttachSlotId] = useState("");
  const [attachNote, setAttachNote] = useState("");
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachErr, setAttachErr] = useState("");

  // Rider modal / unassign
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [unassignBusy, setUnassignBusy] = useState(false);

  // Save state & feedback
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState("");
  const [toast, setToast] = useState("");
  const [copiedId, setCopiedId] = useState(false);

  const showToast = (msg) => {
    setToast(msg);
    window.setTimeout(() => setToast((c) => (c === msg ? "" : c)), 4500);
  };

  const { items: sharedRidersList } = useSharedRiders();
  const { config: sharedStoreCfg } = useStoreConfig();
  const { items: sharedSlotsList } = useSharedDarkStoreSlots();
  const { items: sharedBagsList } = useSharedJuteBags();

  useEffect(() => { setRiders(sharedRidersList || []); }, [sharedRidersList]);
  useEffect(() => {
    const data = sharedStoreCfg || {};
    const cap = Number(data.riderDailyOrderCap);
    setDailyCap(Number.isFinite(cap) && cap > 0 ? Math.round(cap) : 30);
    if (data.delivery_fee_policy && typeof data.delivery_fee_policy === "object") {
      setDeliveryPolicy(data.delivery_fee_policy);
    }
  }, [sharedStoreCfg]);
  useEffect(() => { setSlots(sharedSlotsList || []); }, [sharedSlotsList]);
  useEffect(() => {
    const all = sharedBagsList || [];
    setAllJuteBags(all);
    const free = all.filter((b) => !b.retired_legacy_bag && !bagIsInCirculation(b));
    setFreeBags(free.sort((a, b) => bagDisplayCode(a).localeCompare(bagDisplayCode(b))));
  }, [sharedBagsList]);

  // Load static reference collections (shared prices cache + recent orders)
  useEffect(() => {
    loadPricesDocs()
      .then((docs) => setCatalog(buildCatalogList(docs.map((d) => ({ data: () => d, id: d.id })))))
      .catch((e) => console.error("prices load:", e));

    const u5 = onSnapshot(
      query(collection(db, "cartdetails"), orderBy("createdAt", "desc"), limit(15)),
      (snap) => setRecentOrders(snap.docs.map((d) => ({ id: d.id, _collection: "cartdetails", ...d.data() }))),
      () => {}
    );
    return () => { u5(); };
  }, []);

  const buildBagEditRows = useCallback((ord, matches, byKey = null) => {
    const seenKeys = new Set();
    const rows = (matches || []).map((b) => {
      for (const k of [b.id, b.short_code, b.pending_short_code]) {
        const norm = String(k || "").trim().toUpperCase();
        if (norm) seenKeys.add(norm);
      }
      return {
        id: b.id,
        code: bagDisplayCode(b) || b.id,
        status: b.status || "at_store",
        service_lane: b.service_lane || "wash_fold",
        current_service: b.current_service || canonicalServiceDisplay(b.service_lane || "wash_fold"),
        split_note: b.split_note || b.bag_contents_note || "",
        weight_kg: b.weight_kg !== undefined && b.weight_kg !== null && b.weight_kg !== "" ? String(b.weight_kg) : (b.weightKg != null ? String(b.weightKg) : ""),
        cloth_count: b.cloth_count !== undefined && b.cloth_count !== null && b.cloth_count !== "" ? String(b.cloth_count) : (b.verified_cloth_count != null ? String(b.verified_cloth_count) : ""),
        slot_id: String(b.slot_id || "").trim(),
        orig_slot_id: String(b.slot_id || "").trim(),
        bag_stage: String(b.bag_stage || "at_store_intake"),
        conflict_flag: Boolean(b.conflict_flag),
        is_orphan: false,
      };
    });
    const addOrphan = (rawId, svcHint = "") => {
      const bid = String(rawId || "").trim();
      if (!bid || seenKeys.has(bid.toUpperCase())) return;
      seenKeys.add(bid.toUpperCase());
      const liveDoc = byKey ? byKey.get(bid.toUpperCase()) : null;
      rows.push({
        id: bid,
        code: liveDoc ? (bagDisplayCode(liveDoc) || bid) : bid,
        status: liveDoc?.status || "unassigned",
        service_lane: liveDoc?.service_lane || "wash_fold",
        current_service: String(svcHint || liveDoc?.current_service || ""),
        split_note: "",
        weight_kg: "",
        cloth_count: "",
        slot_id: "",
        orig_slot_id: "",
        bag_stage: "",
        conflict_flag: Boolean(liveDoc?.conflict_flag),
        is_orphan: true,
      });
    };
    if (Array.isArray(ord?.bags)) {
      ord.bags.forEach((e) => addOrphan(e?.bagId || e?.bag_id || e?.id, e?.service || ""));
    }
    if (Array.isArray(ord?.juteBagIds)) {
      ord.juteBagIds.forEach((id) => addOrphan(id, ""));
    }
    return rows;
  }, []);

  // Derive linked bags for the active order from the single jute_bags listener (no duplicate listener)
  useEffect(() => {
    const targetId = String(activeOrderRef?.id || "").trim();
    if (!targetId) {
      setLinkedBagDocs([]);
      return;
    }
    const byKey = new Map();
    for (const d of allJuteBags) {
      for (const k of [d.id, d.short_code, d.pending_short_code]) {
        const norm = String(k || "").trim().toUpperCase();
        if (norm) byKey.set(norm, d);
      }
    }
    const matches = allJuteBags.filter((b) => String(b.current_order_id || "").trim() === targetId);
    setLinkedBagDocs(matches);
    if (orderDoc && initializedKeyRef.current === `${orderForm?.collection || activeOrderRef.col || "cartdetails"}:${targetId}` && !dirty) {
      setBagEdits(buildBagEditRows(orderDoc, matches, byKey));
    }
  }, [allJuteBags, activeOrderRef?.id, activeOrderRef?.col, orderDoc, orderForm?.collection, dirty, buildBagEditRows]);

  // Sync URL param into activeOrderRef
  useEffect(() => {
    if (urlOrderId && urlOrderId !== activeOrderRef?.id) {
      setActiveOrderRef({ id: urlOrderId, col: "cartdetails" });
    }
  }, [urlOrderId]);

  const hydrateFormsFromDocs = useCallback((ord, ver, bags, colName, allBagsByKey = null) => {
    if (!ord) return;
    const coords = extractOrderCoordinates(ord, null);
    const fullAddr = fullAddressForOrder(ord);
    const area = resolveActivatedArea({
      areaKey: ord.areaKey || "",
      text: `${ord.area || ""} ${fullAddr}`,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
      allowStoreHqFallback: false,
    }) || ord.area || "";

    const rawStatus = String(ord.status || "pending").trim().toLowerCase();
    const isCancelled = rawStatus.includes("cancel");

    setOrderForm({
      collection: colName,
      customerName: String(ord.userName || ord.customerName || ord.name || "").trim(),
      customerPhone: String(ord.userMobile || ord.phone || ord.customerPhone || "").trim(),
      status: CANONICAL_STATUSES.includes(rawStatus) ? rawStatus : (isCancelled ? "cancelled" : rawStatus || "pending"),
      cancelReasonCode: String(ord.cancellationReasonCode || "").trim(),
      cancelNote: String(ord.cancellationNote || "").trim(),
      area,
      address: fullAddr,
      lat: coords?.lat ?? null,
      lng: coords?.lng ?? null,
      pickupDate: dateInputStr(ord.pickupDate || ord.scheduledPickupDate || ord.date),
      pickupSlot: formatSlot24h(ord.pickupSlot || ord.pickupTimeSlot || (typeof ord.pickupTime === "string" && ord.pickupTime.includes(":") ? ord.pickupTime : "")),
      dropDate: dateInputStr(ord.dropDate || ord.deliveryDate || ord.scheduledDropDate),
      dropSlot: formatSlot24h(ord.dropSlot || ord.dropTimeSlot || (typeof ord.dropTime === "string" && ord.dropTime.includes(":") ? ord.dropTime : "")),
      darkStoreNote: String(ord.dark_store_note || "").trim(),
      customerNote: String(ord.customerNote || ord.instructions || ord.note || ord.notes || "").trim(),
      isSubscriptionOrder: Boolean(ord.isSubscriptionOrder || ord.subscriptionCovered || ord.usedSubscription),
      subscriptionKgUsed: String(ord.subscriptionKgUsed ?? ""),
      andesPassApplied: Boolean(ord.andesPassApplied),
      isTestOrder: Boolean(ord.isTestOrder || ord.isTest || ord.testOrder || ord.isDemo),
    });

    setServiceLines(extractLinesFromOrder(ord, ver, catalog.byKey));

    setBagEdits(buildBagEditRows(ord, bags, allBagsByKey));

    const totalRaw = toNum(ord.totalCost ?? ord.totalAmount ?? ord.finalAmount ?? ord.amount ?? ver?.payment?.amount ?? 0);
    const walletRaw = toNum(ord.walletAmountUsed ?? ord.breakdown?.fees?.walletAmountUsed ?? ver?.payment?.walletUsed ?? 0);
    const ordMeta = getOrderPartialMeta(ord, { liveBags: bags, verification: ver });
    const rawPayStatus = String(ord.paymentStatus || ver?.payment?.status || "").toLowerCase().trim();
    const isPaidBool = !ordMeta.hasExplicitSplitDue && (ordMeta.isFullyPaid || rawPayStatus === "paid" || rawPayStatus === "completed" || ord.paymentDoneOnDelivery === true || ord.isPaid === true);
    const explicitNonZeroPaid = ordMeta.amountPaid > 0
      ? ordMeta.amountPaid
      : (ord.paidAmount !== undefined && ord.paidAmount !== null && ord.paidAmount !== "" && toNum(ord.paidAmount) > 0
        ? toNum(ord.paidAmount)
        : (ord.manualPaidAmount !== undefined && ord.manualPaidAmount !== null && ord.manualPaidAmount !== "" && toNum(ord.manualPaidAmount) > 0
          ? toNum(ord.manualPaidAmount)
          : (ver?.payment?.paidAmount !== undefined && ver?.payment?.paidAmount !== null && ver?.payment?.paidAmount !== "" && toNum(ver.payment.paidAmount) > 0
            ? toNum(ver.payment.paidAmount)
            : null)));
    const alreadyPaid = explicitNonZeroPaid !== null
      ? explicitNonZeroPaid
      : (isPaidBool ? Math.max(0, round0(totalRaw - walletRaw)) : 0);

    setPaymentForm({
      status: ordMeta.hasExplicitSplitDue && ordMeta.amountDue > 0
        ? "partial"
        : (isPaidBool ? "completed" : (rawPayStatus === "partial" ? "partial" : (rawPayStatus === "failed" ? "failed" : "pending"))),
      method: String(ord.paymentMethodOnDelivery || ord.paymentMethod || ver?.payment?.method || "Doorstep Payment").trim() || "Doorstep Payment",
      deliveryFee: String(ord.deliveryFee ?? ord.deliveryCharge ?? ord.breakdown?.fees?.chargesSubtotal ?? 0),
      deliveryFeeManualOverride: Boolean(ord.deliveryFeeManuallyOverridden),
      convenienceFee: String(ord.convenienceFee ?? ord.breakdown?.fees?.convenienceFee ?? 0),
      discount: String(toNum(ord.couponDiscount ?? ord.breakdown?.couponDiscount ?? 0) + toNum(ord.promotionDiscount ?? ord.promoDiscount ?? ord.breakdown?.promotionDiscount ?? 0)),
      walletUsed: String(walletRaw),
      alreadyPaid: String(alreadyPaid),
      manualTotalOverride: Boolean(ord.manualAmountOverride),
      manualTotal: String(round0(totalRaw)),
      paymentId: String(ord.paymentId || ord.transactionId || ver?.payment?.paymentId || "").trim(),
      notes: String(ord.paymentNotes || ver?.payment?.notes || "").trim(),
    });
    setDirty(false);
    setSaveErr("");
  }, [catalog.byKey, buildBagEditRows]);

  // Subscribe to loaded order, verification doc, and linked jute_bags
  useEffect(() => {
    const targetId = String(activeOrderRef?.id || "").trim();
    if (!targetId) {
      setOrderDoc(null);
      setVerDoc(null);
      setLinkedBagDocs([]);
      return undefined;
    }
    setLoadingOrder(true);
    let currentOrder = null;
    let currentVer = null;
    let currentBags = [];
    let currentAllBagsByKey = null;
    let resolvedCol = activeOrderRef.col || "cartdetails";
    let unsubOrder = () => {};
    let unsubVer = () => {};
    let alive = true;

    const maybeHydrate = () => {
      if (!alive || !currentOrder) return;
      const key = `${resolvedCol}:${targetId}`;
      if (initializedKeyRef.current !== key) {
        initializedKeyRef.current = key;
        hydrateFormsFromDocs(currentOrder, currentVer, currentBags, resolvedCol, currentAllBagsByKey);
      }
    };

    const startListeners = (colName) => {
      resolvedCol = colName;
      unsubOrder = onSnapshot(
        doc(db, colName, targetId),
        (snap) => {
          if (!alive) return;
          currentOrder = snap.exists() ? { id: snap.id, _collection: colName, ...snap.data() } : null;
          setOrderDoc(currentOrder);
          setLoadingOrder(false);
          if (initializedKeyRef.current === `${resolvedCol}:${targetId}` && !dirty && currentOrder) {
            setBagEdits(buildBagEditRows(currentOrder, currentBags, currentAllBagsByKey));
          }
          maybeHydrate();
        },
        () => setLoadingOrder(false)
      );
      unsubVer = onSnapshot(
        doc(db, "managerVerifications", targetId),
        (snap) => {
          if (!alive) return;
          currentVer = snap.exists() ? { id: snap.id, ...snap.data() } : null;
          setVerDoc(currentVer);
          if (currentOrder && initializedKeyRef.current === `${resolvedCol}:${targetId}` && !dirty) {
            setServiceLines(extractLinesFromOrder(currentOrder, currentVer, catalog.byKey));
          }
        },
        () => {}
      );
    };

    (async () => {
      const candidates = [activeOrderRef.col || "cartdetails", "cartdetails", "hostels_orders"];
      const seen = new Set();
      for (const c of candidates) {
        if (!c || seen.has(c)) continue;
        seen.add(c);
        const snap = await getDoc(doc(db, c, targetId)).catch(() => null);
        if (snap?.exists()) {
          if (!alive) return;
          startListeners(c);
          return;
        }
      }
      if (alive) {
        setOrderDoc(null);
        setLoadingOrder(false);
        setLookupError(`Order "${targetId}" was not found.`);
      }
    })();

    return () => {
      alive = false;
      unsubOrder();
      unsubVer();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeOrderRef?.id, activeOrderRef?.col]);

  const openOrder = useCallback((ord) => {
    const id = String(ord?.id || "").trim();
    const col = ord?._collection || "cartdetails";
    if (!id) return;
    initializedKeyRef.current = "";
    setLookupResults([]);
    setLookupError("");
    setShowRecent(false);
    setActiveOrderRef({ id, col });
    navigate(`/admin/order-editor/${encodeURIComponent(id)}`, { replace: false });
  }, [navigate]);

  const handleLookup = async (e) => {
    e?.preventDefault?.();
    const raw = String(lookupText || "").trim();
    if (!raw) return;
    setLookupBusy(true);
    setLookupError("");
    setLookupResults([]);
    try {
      const stripped = raw.replace(/^#+/, "").trim();
      const digits = stripped.replace(/\D/g, "");
      const upperCode = parseBagCode(stripped).toUpperCase();
      const foundMap = new Map();
      const addDocMatch = (snap, col) => {
        if (!snap?.exists?.()) return;
        foundMap.set(`${col}:${snap.id}`, { id: snap.id, _collection: col, ...snap.data() });
      };
      const addSnapMatches = (snap, col) => {
        snap?.docs?.forEach((d) => foundMap.set(`${col}:${d.id}`, { id: d.id, _collection: col, ...d.data() }));
      };

      const tasks = [
        getDoc(doc(db, "cartdetails", stripped)).then((s) => addDocMatch(s, "cartdetails")).catch(() => {}),
        getDoc(doc(db, "hostels_orders", stripped)).then((s) => addDocMatch(s, "hostels_orders")).catch(() => {}),
      ];

      if (digits && digits.length <= 8) {
        const n = Number(digits);
        tasks.push(
          getDocs(query(collection(db, "cartdetails"), where("globalOrderNumber", "==", n), limit(10))).then((s) => addSnapMatches(s, "cartdetails")).catch(() => {}),
          getDocs(query(collection(db, "cartdetails"), where("globalOrderNumber", "==", digits), limit(10))).then((s) => addSnapMatches(s, "cartdetails")).catch(() => {}),
          getDocs(query(collection(db, "hostels_orders"), where("globalOrderNumber", "==", n), limit(10))).then((s) => addSnapMatches(s, "hostels_orders")).catch(() => {})
        );
      }

      if (digits.length >= 10) {
        const last10 = digits.slice(-10);
        const variants = [last10, `+91${last10}`, `91${last10}`];
        tasks.push(
          getDocs(query(collection(db, "cartdetails"), where("userMobile", "in", variants), limit(20))).then((s) => addSnapMatches(s, "cartdetails")).catch(() => {}),
          getDocs(query(collection(db, "cartdetails"), where("phone", "in", variants), limit(20))).then((s) => addSnapMatches(s, "cartdetails")).catch(() => {})
        );
      }

      if (upperCode && upperCode.length >= 3 && upperCode.length <= 8) {
        tasks.push(
          getDocs(query(collection(db, "cartdetails"), where("juteBagIds", "array-contains", upperCode), limit(10))).then((s) => addSnapMatches(s, "cartdetails")).catch(() => {}),
          (async () => {
            const byShort = await getDocs(query(collection(db, "jute_bags"), where("short_code", "==", upperCode), limit(5))).catch(() => null);
            const byId = await getDoc(doc(db, "jute_bags", upperCode)).catch(() => null);
            const bagRows = [...(byShort?.docs?.map((d) => ({ id: d.id, ...d.data() })) || [])];
            if (byId?.exists?.()) bagRows.push({ id: byId.id, ...byId.data() });
            for (const b of bagRows) {
              const oid = String(b.current_order_id || "").trim();
              if (!oid) continue;
              const col = b.current_collection || "cartdetails";
              const os = await getDoc(doc(db, col, oid)).catch(() => null);
              if (os?.exists?.()) addDocMatch(os, col);
              else {
                const os2 = await getDoc(doc(db, "cartdetails", oid)).catch(() => null);
                addDocMatch(os2, "cartdetails");
              }
            }
          })()
        );
      }

      await Promise.all(tasks);
      const list = Array.from(foundMap.values());
      if (list.length === 0) {
        setLookupError(`No order found for "${raw}". Try order #, doc ID, 10-digit phone, or 4-char bag code.`);
      } else if (list.length === 1) {
        openOrder(list[0]);
      } else {
        setLookupResults(list);
      }
    } catch (err) {
      setLookupError(err?.message || "Order lookup failed.");
    } finally {
      setLookupBusy(false);
    }
  };

  // Live billing math
  const billSummary = useMemo(() => {
    let kgSubtotal = 0;
    let pieceSubtotal = 0;
    let totalServiceKg = 0;
    let totalServicePcs = 0;
    serviceLines.forEach((l) => {
      const kg = Math.max(0, toNum(l.kg));
      const qty = Math.max(0, Math.round(toNum(l.qty)));
      const rate = Math.max(0, toNum(l.rate));
      totalServicePcs += qty;
      if (l.isKg) {
        totalServiceKg += kg;
        kgSubtotal += Math.round(kg * rate);
      } else {
        pieceSubtotal += Math.round(qty * rate);
      }
    });
    const itemSubtotal = kgSubtotal + pieceSubtotal;
    const autoDel = resolveB2cDeliveryFee(orderDoc || {}, itemSubtotal, deliveryPolicy);
    const deliveryFee = paymentForm?.deliveryFeeManualOverride
      ? Math.max(0, round0(paymentForm?.deliveryFee || 0))
      : autoDel.deliveryFee;
    const convenienceFee = Math.max(0, round0(paymentForm?.convenienceFee || 0));
    const discount = Math.max(0, round0(paymentForm?.discount || 0));
    const computedTotal = Math.max(0, itemSubtotal + deliveryFee + convenienceFee - discount);
    const totalBill = paymentForm?.manualTotalOverride ? Math.max(0, round0(paymentForm?.manualTotal || 0)) : computedTotal;
    const walletUsed = Math.max(0, round0(paymentForm?.walletUsed || 0));
    const alreadyPaid = Math.max(0, round0(paymentForm?.alreadyPaid || 0));
    const remainingDue = round0(totalBill - walletUsed - alreadyPaid);
    return {
      kgSubtotal,
      pieceSubtotal,
      totalServiceKg: round1(totalServiceKg),
      totalServicePcs,
      deliveryFee,
      deliveryFeeReason: autoDel.reason,
      convenienceFee,
      discount,
      computedTotal,
      totalBill,
      walletUsed,
      alreadyPaid,
      remainingDue,
    };
  }, [serviceLines, paymentForm, orderDoc, deliveryPolicy]);

  const partialMeta = useMemo(
    () => getOrderPartialMeta(orderDoc, { liveBags: linkedBagDocs, verification: verDoc }),
    [orderDoc, linkedBagDocs, verDoc],
  );
  const cancelGuard = useMemo(() => canCancelOrDeleteOrder(orderDoc), [orderDoc]);
  const editPreview = useMemo(
    () => previewEditedTotalDue(orderDoc, billSummary.totalBill, verDoc),
    [orderDoc, billSummary.totalBill, verDoc],
  );

  const bagTotals = useMemo(() => {
    let kg = 0;
    let pcs = 0;
    bagEdits.forEach((b) => {
      kg += Math.max(0, toNum(b.weight_kg));
      pcs += Math.max(0, Math.round(toNum(b.cloth_count)));
    });
    return { kg: round1(kg), pcs, count: bagEdits.length };
  }, [bagEdits]);

  const slotOccupancyMap = useMemo(() => {
    const m = new Map();
    slots.forEach((s) => {
      const ids = Array.isArray(s.bagIds) ? s.bagIds.filter(Boolean) : [];
      m.set(s.slotId, ids.length);
    });
    return m;
  }, [slots]);

  const sortedSlotIds = useMemo(() => {
    const ids = slots.map((s) => s.slotId).filter(Boolean);
    if (!ids.includes("CR1")) ids.push("CR1");
    if (!ids.includes("CR2")) ids.push("CR2");
    return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
  }, [slots]);

  const riderLoads = useMemo(() => computeRiderOpenOrderCounts(recentOrders), [recentOrders]);

  const filteredCatalog = useMemo(() => {
    const q = catalogQuery.trim().toLowerCase();
    if (!q) return catalog.list.slice(0, 25);
    return catalog.list.filter((c) => `${c.name} ${c.category}`.toLowerCase().includes(q)).slice(0, 30);
  }, [catalog.list, catalogQuery]);

  // Service editing actions
  const markDirty = () => setDirty(true);

  const addServiceLine = (item) => {
    const g = item.group || groupFromName(item.name);
    const isKg = Boolean(item.isKg);
    const rate = toNum(item.rate ?? item.fallbackRate) || lookupCatalogRate(item.name, isKg, catalog.byKey);
    // Allow both Wash & Fold and Wash & Iron (and any other services) side-by-side.
    const dupIdx = serviceLines.findIndex((l) => String(l.name || "").trim().toLowerCase() === String(item.name || "").trim().toLowerCase());
    if (dupIdx >= 0) {
      setServiceLines((prev) => prev.map((l, i) => (i === dupIdx ? { ...l, qty: Math.round(toNum(l.qty)) + 1 } : l)));
      markDirty();
      return;
    }
    setServiceLines((prev) => [
      ...prev,
      {
        uid: `new_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: item.name,
        group: g,
        isKg,
        kg: isKg ? 1 : 0,
        qty: isKg ? 0 : 1,
        rate,
      },
    ]);
    markDirty();
  };

  const switchWashLine = (idx) => {
    setServiceLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const toIron = l.group === "wash_fold";
        const nextName = toIron ? "Wash & Iron" : "Wash & Fold";
        const nextGroup = toIron ? "wash_iron" : "wash_fold";
        const nextRate = lookupCatalogRate(nextName, true, catalog.byKey) || (toIron ? 89 : 59);
        return { ...l, name: nextName, group: nextGroup, isKg: true, rate: nextRate };
      })
    );
    markDirty();
  };

  const syncBagsToServices = () => {
    if (bagEdits.length === 0) return;
    const byLane = {};
    bagEdits.forEach((b) => {
      const lane = b.service_lane || "wash_fold";
      if (!byLane[lane]) byLane[lane] = { kg: 0, pcs: 0 };
      byLane[lane].kg += Math.max(0, toNum(b.weight_kg));
      byLane[lane].pcs += Math.max(0, Math.round(toNum(b.cloth_count)));
    });
    setServiceLines((prev) => {
      const next = [...prev];
      Object.entries(byLane).forEach(([lane, totals]) => {
        const idx = next.findIndex((l) => laneFromGroup(l.group) === lane);
        if (idx >= 0) {
          next[idx] = {
            ...next[idx],
            ...(totals.kg > 0 ? { kg: round1(totals.kg) } : {}),
            ...(totals.pcs > 0 ? { qty: totals.pcs } : {}),
          };
        } else {
          const nm = canonicalServiceDisplay(lane);
          const isKg = lane === "wash_fold" || lane === "wash_iron";
          next.push({
            uid: `sync_${lane}_${Date.now()}`,
            name: nm,
            group: groupFromName(nm),
            isKg,
            kg: round1(totals.kg),
            qty: totals.pcs,
            rate: lookupCatalogRate(nm, isKg, catalog.byKey),
          });
        }
      });
      return next;
    });
    markDirty();
    showToast("Synced bag weights & piece counts into service lines.");
  };

  const syncServicesToSingleBag = () => {
    if (bagEdits.length !== 1) return;
    setBagEdits((prev) =>
      prev.map((b, i) =>
        i === 0
          ? {
              ...b,
              weight_kg: billSummary.totalServiceKg > 0 ? String(billSummary.totalServiceKg) : b.weight_kg,
              cloth_count: billSummary.totalServicePcs > 0 ? String(billSummary.totalServicePcs) : b.cloth_count,
            }
          : b
      )
    );
    markDirty();
    showToast("Copied service weight & piece totals to the bag.");
  };

  const handleAttachFreeBag = async () => {
    if (!orderDoc || isReadOnly || attachBusy) return;
    setAttachErr("");
    const code = parseBagCode(attachCodeInput).toUpperCase();
    let targetBag = null;
    if (attachSelectedBagId) {
      targetBag = freeBags.find((b) => b.id === attachSelectedBagId) || null;
    } else if (code) {
      const snapShort = freeBags.find((b) => bagDisplayCode(b).toUpperCase() === code || b.id.toUpperCase() === code);
      if (snapShort) targetBag = snapShort;
      else {
        const direct = await getDoc(doc(db, "jute_bags", code)).catch(() => null);
        if (direct?.exists()) {
          const d = { id: direct.id, ...direct.data() };
          if (bagIsInCirculation(d) && d.current_order_id !== orderDoc.id) {
            setAttachErr(`Bag ${code} is already active on Order #${d.order_global_number || d.current_order_id}.`);
            return;
          }
          targetBag = d;
        }
      }
    }
    if (!targetBag) {
      setAttachErr("Select a free bag or enter a valid 4-character free bag code.");
      return;
    }
    if (bagEdits.some((b) => b.id === targetBag.id)) {
      setAttachErr(`Bag ${bagDisplayCode(targetBag)} is already attached to this order.`);
      return;
    }
    const cleanSlot = attachSlotId.trim().toUpperCase();
    if (cleanSlot && cleanSlot !== "CR1" && cleanSlot !== "CR2") {
      const occ = slotOccupancyMap.get(cleanSlot) || 0;
      if (occ >= 3) {
        setAttachErr(`Slot ${cleanSlot} is full (3/3 bags). Choose another slot.`);
        return;
      }
      if (occ > 0 && !window.confirm(`Slot ${cleanSlot} already holds ${occ}/3 bag(s). Share this slot?`)) {
        return;
      }
    }

    setAttachBusy(true);
    try {
      const col = orderForm?.collection || "cartdetails";
      const wt = String(attachWeightKg).trim() !== "" ? Math.max(0, round1(attachWeightKg)) : null;
      const pcs = String(attachPieces).trim() !== "" ? Math.max(0, Math.round(toNum(attachPieces))) : null;
      const svcLabel = canonicalServiceDisplay(attachLane);
      const batch = writeBatch(db);
      const bagCode = bagDisplayCode(targetBag) || targetBag.id;

      batch.set(
        doc(db, "jute_bags", targetBag.id),
        cleanFirestoreData({
          status: "at_store",
          bag_stage: "at_store_intake",
          service_lane: attachLane,
          current_service: svcLabel,
          current_order_id: orderDoc.id,
          current_collection: col,
          current_customer_name: orderForm?.customerName || orderDoc.userName || "",
          order_global_number: orderDoc.globalOrderNumber || null,
          slot_id: cleanSlot || null,
          split_note: attachNote.trim(),
          area_zone: orderForm?.area || orderDoc.area || "",
          ...(wt !== null ? { weight_kg: wt } : {}),
          ...(pcs !== null ? { cloth_count: pcs, cloth_count_verified: pcs, verified_cloth_count: pcs } : {}),
          awaiting_crate_return: false,
          assigned_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        }),
        { merge: true }
      );

      if (cleanSlot) {
        const sl = slots.find((s) => s.slotId === cleanSlot);
        const nextIds = Array.from(new Set([...(sl?.bagIds || []), targetBag.id]));
        batch.set(doc(db, "dark_store_slots", cleanSlot), { slotId: cleanSlot, bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() }, { merge: true });
      }

      const nextBags = Array.isArray(orderDoc.bags) ? [...orderDoc.bags] : [];
      if (!nextBags.some((x) => (x?.bagId || x?.bag_id) === targetBag.id)) {
        nextBags.push({
          bagId: targetBag.id,
          bagCode,
          service: svcLabel,
          lane: attachLane,
          ...(wt !== null ? { weightKg: wt } : {}),
          ...(pcs !== null ? { clothCount: pcs } : {}),
          ...(attachNote.trim() ? { splitNote: attachNote.trim() } : {}),
        });
      }
      const nextJuteIds = Array.from(new Set([...(Array.isArray(orderDoc.juteBagIds) ? orderDoc.juteBagIds : []), targetBag.id]));
      batch.set(doc(db, col, orderDoc.id), { bags: nextBags, juteBagIds: nextJuteIds, bagFlow: "per-order-v2", updatedAt: serverTimestamp() }, { merge: true });
      await batch.commit();

      await addDoc(collection(db, "bag_assignment_history"), {
        event: "bag_attached_workbench",
        action: "bag_attached_workbench",
        bag_id: targetBag.id,
        bag_code: bagCode,
        order_id: orderDoc.id,
        ...(orderDoc.globalOrderNumber ? { order_number: String(orderDoc.globalOrderNumber) } : {}),
        ...(orderDoc.userName || orderDoc.customerName ? { customer_name: String(orderDoc.userName || orderDoc.customerName) } : {}),
        service: svcLabel,
        slot_id: cleanSlot || null,
        weight_kg: wt,
        cloth_count: pcs,
        actor_name: client?.name || client?.email || "Admin",
        by: client?.email || "admin",
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});

      logStaffActivity({
        action: "order_workbench_bag_attached",
        details: `Attached bag ${bagCode} (${svcLabel}${wt != null ? `, ${wt} kg` : ""}${pcs != null ? `, ${pcs} pcs` : ""}) to Order #${orderDoc.globalOrderNumber || orderDoc.id}`,
        metadata: { orderId: orderDoc.id, bagId: targetBag.id, bagCode, slot: cleanSlot },
      });

      setBagEdits((prev) => [
        ...prev,
        {
          id: targetBag.id,
          code: bagCode,
          status: "at_store",
          service_lane: attachLane,
          current_service: svcLabel,
          split_note: attachNote.trim(),
          weight_kg: wt !== null ? String(wt) : "",
          cloth_count: pcs !== null ? String(pcs) : "",
          slot_id: cleanSlot,
          orig_slot_id: cleanSlot,
          bag_stage: "at_store_intake",
          conflict_flag: false,
        },
      ]);
      setAttachOpen(false);
      setAttachCodeInput("");
      setAttachSelectedBagId("");
      setAttachWeightKg("");
      setAttachPieces("");
      setAttachSlotId("");
      setAttachNote("");
      showToast(`Attached bag ${bagCode} to Order #${orderDoc.globalOrderNumber || orderDoc.id}.`);
    } catch (err) {
      setAttachErr(err?.message || "Failed to attach bag.");
    } finally {
      setAttachBusy(false);
    }
  };

  const handleReleaseBag = async (bagRow) => {
    if (!orderDoc || isReadOnly) return;
    if (!window.confirm(`${bagRow.is_orphan ? "Remove stale bag reference" : "Release bag"} ${bagRow.code} from Order #${orderDoc.globalOrderNumber || orderDoc.id}?`)) return;
    try {
      const col = orderForm?.collection || "cartdetails";
      const batch = writeBatch(db);
      const bagSnap = await getDoc(doc(db, "jute_bags", bagRow.id)).catch(() => null);
      const liveBag = bagSnap?.exists() ? bagSnap.data() || {} : null;
      const bagBelongsHere = liveBag && (!liveBag.current_order_id || String(liveBag.current_order_id).trim() === orderDoc.id);
      if (bagBelongsHere && !bagRow.is_orphan) {
        batch.set(
          doc(db, "jute_bags", bagRow.id),
          {
            status: "unassigned",
            bag_stage: null,
            service_lane: null,
            is_store_pickup: false,
            delivery_rack_override: null,
            priority_pinned: false,
            priority_pin_note: "",
            assigned_worker_id: null,
            assigned_worker_name: null,
            conflict_status: null,
            bag_notes: [],
            latest_bag_note: null,
            slot_id: null,
            current_order_id: null,
            current_collection: null,
            current_customer_name: null,
            current_service: null,
            order_global_number: null,
            cloth_count: null,
            cloth_count_verified: null,
            verified_cloth_count: null,
            weight_kg: null,
            order_total_kg: null,
            order_total_pieces: null,
            service_breakdown: null,
            split_note: "",
            conflict_flag: false,
            conflict_reason: null,
            conflict_slot_id: null,
            conflict_order_id: null,
            awaiting_crate_return: true,
            updated_at: serverTimestamp(),
          },
          { merge: true }
        );
      }
      if (bagRow.orig_slot_id) {
        const sl = slots.find((s) => s.slotId === bagRow.orig_slot_id);
        if (sl) {
          const nextIds = (sl.bagIds || []).filter((x) => x !== bagRow.id);
          batch.set(doc(db, "dark_store_slots", bagRow.orig_slot_id), { bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() }, { merge: true });
        }
      }
      const { patch: stripPatch } = stripBagAliasesFromOrderDoc(orderDoc, [bagRow.id, bagRow.code]);
      batch.set(doc(db, col, orderDoc.id), { ...stripPatch, updatedAt: serverTimestamp() }, { merge: true });
      await batch.commit();

      await addDoc(collection(db, "bag_assignment_history"), {
        event: "bag_released_workbench",
        action: "bag_released_workbench",
        bag_id: bagRow.id,
        bag_code: bagRow.code,
        previous_order_id: orderDoc.id,
        ...(orderDoc.globalOrderNumber ? { order_number: String(orderDoc.globalOrderNumber) } : {}),
        ...(orderDoc.userName || orderDoc.customerName ? { customer_name: String(orderDoc.userName || orderDoc.customerName) } : {}),
        previous_slot_id: bagRow.orig_slot_id || null,
        actor_name: client?.name || client?.email || "Admin",
        by: client?.email || "admin",
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});

      logStaffActivity({
        action: "order_workbench_bag_released",
        details: `Released bag ${bagRow.code} from Order #${orderDoc.globalOrderNumber || orderDoc.id}`,
        metadata: { orderId: orderDoc.id, bagId: bagRow.id },
      });

      setBagEdits((prev) => prev.filter((b) => b.id !== bagRow.id));
      showToast(`Released bag ${bagRow.code}.`);
    } catch (err) {
      setSaveErr(err?.message || "Could not release bag.");
    }
  };

  const handleUnassignRider = async () => {
    if (!orderDoc || isReadOnly || unassignBusy) return;
    const reason = window.prompt("Reason for unassigning rider (optional):", "Unassigned from Order Editor");
    if (reason === null) return;
    setUnassignBusy(true);
    try {
      await httpsCallable(functions, "adminUnassignOrder")({
        orderId: orderDoc.id,
        collection: orderForm?.collection || "cartdetails",
        reason: reason.trim() || "Unassigned by admin",
      });
      logStaffActivity({
        action: "rider_unassigned",
        details: `Unassigned rider from Order #${orderDoc.globalOrderNumber || orderDoc.id}`,
        metadata: { orderId: orderDoc.id, reason },
      });
      showToast("Rider unassigned.");
    } catch (err) {
      setSaveErr(String(err?.message || "Could not unassign rider.").replace(/^.*?:\s(?=[A-Z])/, ""));
    } finally {
      setUnassignBusy(false);
    }
  };

  const [pendingSaveImpact, setPendingSaveImpact] = useState(null);

  const handleSaveAll = () => {
    if (!orderDoc || !orderForm || !paymentForm || isReadOnly || saving) return;
    setSaveErr("");
    if (!isValidCustomerName(orderForm.customerName)) {
      setSaveErr("Enter a valid customer name (at least 2 letters, not a placeholder like Unknown/Unnamed).");
      return;
    }
    const impact = analyzeOrderManualEditConsequences({
      beforeOrder: orderDoc,
      draft: {
        status: orderForm.status,
        totalCost: billSummary.totalBill,
        manualAmountOverride: Boolean(paymentForm.manualTotalOverride),
        deliveryFee: billSummary.deliveryFee,
        deliveryFeeManuallyOverridden: Boolean(paymentForm.deliveryFeeManualOverride),
        paymentStatus: paymentForm.status,
        paymentMethod: paymentForm.method,
        paymentId: paymentForm.paymentId,
        weight: billSummary.totalServiceKg,
        items: billSummary.totalServicePcs,
        itemsChanged: true,
        area: orderForm.area,
        address: orderForm.address,
        pickupDate: orderForm.pickupDate,
        dropDate: orderForm.dropDate,
      },
      context: "order",
    });
    if (impact.hasChanges) {
      setPendingSaveImpact(impact);
      return;
    }
    executeSaveAll();
  };

  const executeSaveAll = async () => {
    if (!orderDoc || !orderForm || !paymentForm || isReadOnly || saving) return;
    setSaveErr("");

    if (!isValidCustomerName(orderForm.customerName)) {
      setSaveErr("Enter a valid customer name (at least 2 letters, not a placeholder like Unknown/Unnamed).");
      return;
    }

    const prevCancelled = String(orderDoc.status || "").toLowerCase().includes("cancel");
    const nextStatusLower = String(orderForm.status || "").trim().toLowerCase();
    const nextCancelled = nextStatusLower === "cancelled" || nextStatusLower === "canceled";
    const nextDelivered = nextStatusLower === "delivered" || nextStatusLower === "completed";
    const prevClosed = prevCancelled || isTerminalOrderObj(orderDoc);
    const hasPartialTrips = Array.isArray(orderDoc.partialDeliveries) && orderDoc.partialDeliveries.length > 0;
    const shouldReleaseBags = nextCancelled || nextDelivered;
    const isReopeningOrder = prevClosed && !shouldReleaseBags;
    const isReadyForDelivery = nextStatusLower === "ready for delivery";
    if (nextCancelled && !prevCancelled && !cancelGuard.allowed) {
      setSaveErr(cancelGuard.reason);
      return;
    }
    if (nextCancelled && !prevCancelled && (!orderForm.cancelReasonCode || (orderForm.cancelReasonCode === "other" && !orderForm.cancelNote.trim()))) {
      setSaveErr("Select a cancellation reason (and add a description when choosing Other).");
      return;
    }

    // Check slot capacity limits for changed bag slots
    for (const b of bagEdits) {
      const nextSlot = String(b.slot_id || "").trim().toUpperCase();
      if (nextSlot && nextSlot !== b.orig_slot_id && nextSlot !== "CR1" && nextSlot !== "CR2") {
        const occ = slotOccupancyMap.get(nextSlot) || 0;
        if (occ >= 3) {
          setSaveErr(`Rack slot ${nextSlot} is already full (3/3 bags). Move bag ${b.code} to another slot.`);
          return;
        }
      }
    }

    setSaving(true);
    try {
      const col = orderForm.collection || "cartdetails";
      const actorEmail = client?.email || "admin";
      const reconciledLines = serviceLines.map((l) => ({
        name: String(l.name || "").trim() || canonicalServiceDisplay(laneFromGroup(l.group)),
        label: String(l.name || "").trim(),
        group: l.group || groupFromName(l.name),
        isKg: Boolean(l.isKg),
        kg: Math.max(0, round1(l.kg)),
        qty: Math.max(0, Math.round(toNum(l.qty))),
        rate: Math.max(0, toNum(l.rate)),
      }));

      const activeWashSet = new Set();
      reconciledLines.forEach((l) => {
        const wb = washBucketFromHint(l.group || l.name);
        if (wb) activeWashSet.add(wb);
      });
      const singleWashBucket = activeWashSet.size === 1 ? [...activeWashSet][0] : "";
      const opposingWashBucket = singleWashBucket === "wash_and_iron" ? "wash_and_fold" : singleWashBucket === "wash_and_fold" ? "wash_and_iron" : "";
      const singleWashLabel = singleWashBucket === "wash_and_iron" ? "Wash & Iron" : singleWashBucket === "wash_and_fold" ? "Wash & Fold" : "";

      const compactBreakdown = buildCompactServiceBreakdown(
        buildOrderServiceBreakdownFromLines(reconciledLines, {
          totalPieces: billSummary.totalServicePcs,
          weightKg: billSummary.totalServiceKg,
          preferredWashBucket: singleWashBucket || null,
        }),
        singleWashBucket || null
      );

      const serviceBreakdownArr = reconciledLines.map((l) => {
        const amount = l.isKg ? Math.round(l.kg * l.rate) : Math.round(l.qty * l.rate);
        return {
          name: l.name,
          quantity: l.qty,
          weight: l.kg,
          ...(l.isKg ? { rate: l.rate } : { unitRate: l.rate }),
          amount,
        };
      });

      const perKgDetails = {};
      const perKgItems = [];
      const perPieceItems = [];
      reconciledLines.forEach((l) => {
        const amount = l.isKg ? Math.round(l.kg * l.rate) : Math.round(l.qty * l.rate);
        if (l.isKg) {
          perKgDetails[l.name] = { rate: l.rate, weight: l.kg, count: l.qty, subtotal: amount, amount };
          perKgItems.push({ name: l.name, rate: l.rate, weight: l.kg, subtotal: amount });
        } else {
          perPieceItems.push({ name: l.name, rate: l.rate, quantity: l.qty, subtotal: amount });
        }
      });

      const cleanedExtraServices = (Array.isArray(orderDoc.extraServices) ? orderDoc.extraServices : []).filter(
        (e) => !opposingWashBucket || washBucketFromHint(e?.name || e?.service || e?.serviceName || "") !== opposingWashBucket
      );
      let nextAcceptedCats;
      if (Array.isArray(orderDoc.riderAcceptedCategories) && orderDoc.riderAcceptedCategories.length > 0) {
        const seenCats = new Set();
        nextAcceptedCats = [];
        orderDoc.riderAcceptedCategories.forEach((c) => {
          const rawC = String(c || "").trim();
          if (!rawC) return;
          const wb = washBucketFromHint(rawC);
          const val = opposingWashBucket && wb === opposingWashBucket ? singleWashLabel : rawC;
          if (val && !seenCats.has(val.toLowerCase())) {
            seenCats.add(val.toLowerCase());
            nextAcceptedCats.push(val);
          }
        });
        reconciledLines.forEach((l) => {
          const catLbl = l.group === "wash_fold" ? "Wash & Fold" : l.group === "wash_iron" ? "Wash & Iron" : l.group === "iron" ? "Iron Only" : l.group === "dry_clean" ? "Dry Clean" : l.group === "shoes" ? "Shoes & Bags" : l.name;
          if (catLbl && !seenCats.has(catLbl.toLowerCase())) {
            seenCats.add(catLbl.toLowerCase());
            nextAcceptedCats.push(catLbl);
          }
        });
      }

      const orderBagsArr = bagEdits.map((b) => {
        const wt = String(b.weight_kg).trim() !== "" ? Math.max(0, round1(b.weight_kg)) : null;
        const pcs = String(b.cloth_count).trim() !== "" ? Math.max(0, Math.round(toNum(b.cloth_count))) : null;
        return {
          bagId: b.id,
          bagCode: b.code,
          service: canonicalServiceDisplay(b.service_lane),
          lane: b.service_lane,
          ...(wt !== null ? { weightKg: wt } : {}),
          ...(pcs !== null ? { clothCount: pcs } : {}),
          ...(b.split_note.trim() ? { splitNote: b.split_note.trim() } : {}),
        };
      });

      const isPaidNow = paymentForm.status === "completed";
      const resolvedAlreadyPaid = isPaidNow && billSummary.totalBill === 0 ? 0 : billSummary.alreadyPaid;
      const resolvedRemainingDue = isPaidNow ? 0 : round0(billSummary.totalBill - billSummary.walletUsed - resolvedAlreadyPaid);
      const isTestNow = Boolean(orderForm.isTestOrder);
      const rawPrevPayStatus = String(orderDoc.paymentStatus || verDoc?.payment?.status || "").toLowerCase();
      const wasPaidPrev = ["paid", "completed", "success", "captured"].includes(rawPrevPayStatus) || orderDoc.paymentDoneOnDelivery === true || orderDoc.isPaid === true;
      const hasPriorPaidTs = Boolean(orderDoc.paidAt || orderDoc.paymentRecordedAt || orderDoc.deliveredAt || verDoc?.payment?.paidAt);
      const stampPaidAtNow = isPaidNow && (!wasPaidPrev || !hasPriorPaidTs);
      const editId = `edt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const actorName = client?.name || actorEmail.split("@")[0] || "Admin";
      const actorRole = client?.role || "admin";
      const prevTotalCost = toNum(orderDoc.totalCost ?? orderDoc.totalAmount ?? orderDoc.amount);
      const prevDelFee = toNum(orderDoc.deliveryFee ?? orderDoc.deliveryCharge);
      const prevWt = toNum(orderDoc.clothesWeightKg ?? orderDoc.weight);
      const prevPcs = Math.round(toNum(orderDoc.clothesCount ?? orderDoc.items));
      const diffChanges = [];
      if (String(orderDoc.status || "").toLowerCase() !== String(orderForm.status || "").toLowerCase()) {
        diffChanges.push({ field: "status", label: "Status", from: orderDoc.status || "", to: orderForm.status });
      }
      if (Math.abs(prevTotalCost - billSummary.totalBill) >= 0.01) {
        diffChanges.push({ field: "totalCost", label: "Total Cost", from: prevTotalCost, to: billSummary.totalBill });
      }
      if (Math.abs(prevDelFee - billSummary.deliveryFee) >= 0.01) {
        diffChanges.push({ field: "deliveryFee", label: "Delivery Fee", from: prevDelFee, to: billSummary.deliveryFee });
      }
      if (Math.abs(prevWt - billSummary.totalServiceKg) >= 0.01) {
        diffChanges.push({ field: "clothesWeightKg", label: "Weight (kg)", from: prevWt, to: billSummary.totalServiceKg });
      }
      if (prevPcs !== billSummary.totalServicePcs) {
        diffChanges.push({ field: "clothesCount", label: "Clothes Count", from: prevPcs, to: billSummary.totalServicePcs });
      }
      const primaryServiceName = reconciledLines[0]?.name || orderDoc.service || "Wash & Fold";
      const rawOrderPatch = {
        userName: orderForm.customerName.trim(),
        customerName: orderForm.customerName.trim(),
        userMobile: orderForm.customerPhone.trim(),
        phone: orderForm.customerPhone.trim(),
        status: orderForm.status,
        area: orderForm.area,
        areaKey: orderForm.area,
        address: orderForm.address.trim(),
        location: {
          ...(orderDoc.location && typeof orderDoc.location === "object" ? orderDoc.location : {}),
          address: orderForm.address.trim(),
          userEnteredAddress: orderForm.address.trim(),
          area: orderForm.area,
          ...(orderForm.lat != null && orderForm.lng != null ? { latitude: orderForm.lat, longitude: orderForm.lng } : {}),
        },
        ...(orderForm.pickupDate ? { pickupDate: orderForm.pickupDate } : {}),
        ...(orderForm.pickupSlot ? { pickupSlot: formatSlot24h(orderForm.pickupSlot), pickupTime: formatSlot24h(orderForm.pickupSlot) } : {}),
        ...(orderForm.dropDate ? { dropDate: orderForm.dropDate } : {}),
        ...(orderForm.dropSlot ? { dropSlot: formatSlot24h(orderForm.dropSlot), dropTime: formatSlot24h(orderForm.dropSlot) } : {}),
        dark_store_note: orderForm.darkStoreNote.trim(),
        customerNote: orderForm.customerNote.trim(),
        isSubscriptionOrder: Boolean(orderForm.isSubscriptionOrder),
        subscriptionCovered: Boolean(orderForm.isSubscriptionOrder),
        ...(String(orderForm.subscriptionKgUsed).trim() !== "" ? { subscriptionKgUsed: Math.max(0, round1(orderForm.subscriptionKgUsed)) } : {}),
        andesPassApplied: Boolean(orderForm.andesPassApplied),
        isTestOrder: isTestNow,
        isTest: isTestNow,
        testOrder: isTestNow,
        testOrderMarkedAt: isTestNow ? (orderDoc.testOrderMarkedAt || serverTimestamp()) : deleteField(),
        testOrderMarkedBy: isTestNow ? (orderDoc.testOrderMarkedBy || actorEmail) : deleteField(),
        ...(!isTestNow ? { testOrderReason: deleteField() } : {}),
        ...(nextCancelled && !prevCancelled
          ? {
              cancellationReasonCode: orderForm.cancelReasonCode,
              cancellationReason: orderForm.cancelNote.trim() || CANCELLATION_REASONS[orderForm.cancelReasonCode] || "Cancelled",
              cancellationNote: orderForm.cancelNote.trim() || null,
              cancelledBy: "admin",
              zoneStatus: "cancelled",
            }
          : {}),
        // Services & counts
        service: primaryServiceName,
        services: reconciledLines.map((l) => ({
          service: l.name,
          serviceName: l.name,
          name: l.name,
          quantity: l.qty,
          pieces: l.qty,
          weight: l.isKg ? l.kg : 0,
          price: l.rate,
          rate: l.rate,
          totalCost: l.isKg ? Math.round(l.kg * l.rate) : Math.round(l.qty * l.rate),
          totalPrice: l.isKg ? Math.round(l.kg * l.rate) : Math.round(l.qty * l.rate),
          amount: l.isKg ? Math.round(l.kg * l.rate) : Math.round(l.qty * l.rate),
          unit: l.isKg ? "kg" : "piece",
        })),
        extraServices: [],
        perKgDetails,
        serviceBreakdown: serviceBreakdownArr,
        service_breakdown: compactBreakdown,
        ...(nextAcceptedCats ? { riderAcceptedCategories: nextAcceptedCats } : {}),
        weight: billSummary.totalServiceKg,
        clothesWeightKg: billSummary.totalServiceKg,
        internalWeightKg: billSummary.totalServiceKg,
        riderRecordedWeightKg: billSummary.totalServiceKg,
        items: billSummary.totalServicePcs,
        clothesCount: billSummary.totalServicePcs,
        clothes: billSummary.totalServicePcs,
        totalPieces: billSummary.totalServicePcs,
        // Billing & Payment (NOTE: NEVER write serverOnlyOrderFields like paidAmount/subscriptionCover!)
        amount: billSummary.totalBill,
        totalCost: billSummary.totalBill,
        totalAmount: billSummary.totalBill,
        finalAmount: billSummary.totalBill,
        payableAmount: billSummary.totalBill,
        calculatedAmount: billSummary.totalBill,
        originalTotalCost: billSummary.totalBill,
        deliveryFee: billSummary.deliveryFee,
        deliveryCharge: billSummary.deliveryFee,
        freeDeliveryApplied: billSummary.deliveryFee <= 0,
        deliveryFeeManuallyOverridden: Boolean(paymentForm.deliveryFeeManualOverride),
        manualAmountOverride: Boolean(paymentForm.manualTotalOverride),
        convenienceFee: billSummary.convenienceFee,
        couponDiscount: billSummary.discount,
        walletAmountUsed: billSummary.walletUsed,
        amountPaid: resolvedAlreadyPaid,
        manualPaidAmount: resolvedAlreadyPaid,
        amountDue: isPaidNow ? 0 : Math.max(0, resolvedRemainingDue),
        remainingDueAmount: resolvedRemainingDue,
        ...(stampPaidAtNow ? { paidAt: serverTimestamp() } : {}),
        ...(orderDoc.partialBill && typeof orderDoc.partialBill === "object" ? {
          partialBill: {
            ...orderDoc.partialBill,
            total: billSummary.totalBill,
            laterAmount: isPaidNow ? 0 : Math.max(0, resolvedRemainingDue),
            ...(isPaidNow ? { laterPaidAt: serverTimestamp() } : {}),
          },
        } : {}),
        paymentStatus: paymentForm.status,
        paymentMethod: paymentForm.method,
        paymentMethodOnDelivery: paymentForm.method,
        paymentDoneOnDelivery: isPaidNow,
        isPaid: isPaidNow,
        paymentId: paymentForm.paymentId.trim(),
        paymentNotes: paymentForm.notes.trim(),
        paymentUpdatedAt: serverTimestamp(),
        paymentUpdatedBy: actorEmail,
        breakdown: {
          ...(orderDoc.breakdown && typeof orderDoc.breakdown === "object" ? orderDoc.breakdown : {}),
          perKg: { items: perKgItems, weight: billSummary.totalServiceKg, subtotal: billSummary.kgSubtotal },
          perPiece: { items: perPieceItems, subtotal: billSummary.pieceSubtotal },
          fees: {
            convenienceFee: billSummary.convenienceFee,
            chargesSubtotal: billSummary.deliveryFee,
            walletAmountUsed: billSummary.walletUsed,
            couponDiscount: billSummary.discount,
          },
          couponDiscount: billSummary.discount,
          total: billSummary.totalBill,
          totalCost: billSummary.totalBill,
        },
        bags: shouldReleaseBags ? [] : orderBagsArr,
        juteBagIds: shouldReleaseBags ? [] : bagEdits.map((b) => b.id),
        ...(isReadyForDelivery
          ? {
              readyOnRack: true,
              deliveryReady: true,
              readyBagIds: bagEdits.map((b) => b.id),
              deliveryJuteBagIds: bagEdits.map((b) => b.id),
            }
          : {}),
        ...(shouldReleaseBags
          ? {
              readyOnRack: false,
              deliveryReady: false,
              readyBagIds: [],
              deliveryJuteBagIds: [],
              ...(nextDelivered ? {
                pendingJuteBagIds: [],
                partialDeliveryReady: false,
                juteBagsDelivered: true,
                ...(bagEdits.length > 0 ? { deliveredJuteBagIds: arrayUnion(...bagEdits.map((b) => b.id)) } : {}),
              } : {}),
            }
          : {}),
        ...(isReopeningOrder && !hasPartialTrips
          ? {
              deliveredJuteBagIds: [],
              juteBagsDelivered: false,
            }
          : {}),
        updatedAt: serverTimestamp(),
        updatedBy: actorEmail,
        lastEditedBy: actorEmail,
        lastEditedByName: actorName,
        lastEditedByUid: client?.uid || "",
        lastEditedByRole: actorRole,
        lastEditedVia: "admin_portal",
        lastEditReason: paymentForm.notes.trim() || "Saved via Admin Order Editor",
        lastEditId: editId,
      };

      const safeOrderPatch = (col === "cartdetails" || col === "hostels_orders") ? sanitizeCartPatch(rawOrderPatch) : rawOrderPatch;
      const batch = writeBatch(db);
      batch.set(doc(db, col, orderDoc.id), cleanFirestoreData(safeOrderPatch), { merge: true });

      // Update every linked jute_bag + dark_store_slots diffs
      const slotChanges = new Map();
      // Fresh slot reads for every slot touched by this save (prevents race overwrites & enforces 3/3 cap)
      const touchedSlotIds = new Set();
      bagEdits.forEach((b) => {
        if (b.is_orphan) return;
        const ps = String(b.orig_slot_id || "").trim().toUpperCase();
        const ns = shouldReleaseBags ? "" : String(b.slot_id || "").trim().toUpperCase();
        if (ps) touchedSlotIds.add(ps);
        if (ns) touchedSlotIds.add(ns);
      });
      const freshSlotIds = new Map();
      if (touchedSlotIds.size > 0) {
        const sSnaps = await Promise.all(
          Array.from(touchedSlotIds).map((sid) => getDoc(doc(db, "dark_store_slots", sid)).catch(() => null))
        );
        sSnaps.forEach((snap, idx) => {
          const sid = Array.from(touchedSlotIds)[idx];
          freshSlotIds.set(sid, new Set(snap?.exists() && Array.isArray(snap.data()?.bagIds) ? snap.data().bagIds : []));
        });
      }

      bagEdits.forEach((b) => {
        if (b.is_orphan) return;
        const wt = String(b.weight_kg).trim() !== "" ? Math.max(0, round1(b.weight_kg)) : null;
        const pcs = String(b.cloth_count).trim() !== "" ? Math.max(0, Math.round(toNum(b.cloth_count))) : null;
        const nextSlot = shouldReleaseBags ? "" : String(b.slot_id || "").trim().toUpperCase();
        const prevSlot = String(b.orig_slot_id || "").trim().toUpperCase();
        if (shouldReleaseBags) {
          batch.set(
            doc(db, "jute_bags", b.id),
            cleanFirestoreData({
              status: "unassigned",
              bag_stage: null,
              slot_id: null,
              slot_placed_at: null,
              current_order_id: null,
              current_collection: null,
              current_customer_name: null,
              current_customer_phone: null,
              current_service: null,
              service_lane: null,
              is_store_pickup: false,
              priority_pinned: false,
              priority_pin_note: "",
              assigned_worker_id: null,
              assigned_worker_name: null,
              delivery_rack_override: null,
              conflict_flag: false,
              conflict_status: null,
              conflict_order_id: null,
              conflict_reason: null,
              bag_notes: [],
              latest_bag_note: null,
              awaiting_crate_return: true,
              updated_at: serverTimestamp(),
              updatedAt: serverTimestamp(),
              updated_by: actorEmail,
            }),
            { merge: true }
          );
        } else {
          batch.set(
            doc(db, "jute_bags", b.id),
            cleanFirestoreData({
              service_lane: b.service_lane,
              current_service: canonicalServiceDisplay(b.service_lane),
              split_note: b.split_note.trim(),
              bag_stage: isReadyForDelivery ? "ready_for_dispatch" : b.bag_stage,
              slot_id: nextSlot || null,
              weight_kg: wt,
              cloth_count: pcs,
              cloth_count_verified: pcs,
              verified_cloth_count: pcs,
              order_total_kg: billSummary.totalServiceKg,
              order_total_pieces: billSummary.totalServicePcs,
              service_breakdown: compactBreakdown,
              current_customer_name: orderForm.customerName.trim(),
              area_zone: orderForm.area,
              updated_at: serverTimestamp(),
              updated_by: actorEmail,
            }),
            { merge: true }
          );
        }
        if (nextSlot !== prevSlot) {
          if (prevSlot) {
            if (!slotChanges.has(prevSlot)) slotChanges.set(prevSlot, new Set(freshSlotIds.get(prevSlot) || []));
            slotChanges.get(prevSlot).delete(b.id);
          }
          if (nextSlot) {
            if (!slotChanges.has(nextSlot)) slotChanges.set(nextSlot, new Set(freshSlotIds.get(nextSlot) || []));
            slotChanges.get(nextSlot).add(b.id);
          }
        }
      });

      slotChanges.forEach((idSet, slotId) => {
        const arr = Array.from(idSet);
        batch.set(
          doc(db, "dark_store_slots", slotId),
          {
            slotId,
            bagIds: arr,
            usedUnits: arr.length,
            ...(slotId === "CR1" || slotId === "CR2" ? { isCrate: true, capacity: 25 } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });

      // Mirror into managerVerifications
      const prevHist = Array.isArray(verDoc?.history) ? verDoc.history : [];
      const fallbackIstToday = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
      const preservedVerPaidAt = verDoc?.payment?.paidAt || (orderDoc.paidAt && typeof orderDoc.paidAt?.toDate === "function" ? orderDoc.paidAt.toDate().toISOString() : (typeof orderDoc.paidAt === "string" ? orderDoc.paidAt : undefined));
      batch.set(
        doc(db, "managerVerifications", orderDoc.id),
        cleanFirestoreData({
          source: col === "hostels_orders" ? "b2b" : "b2c",
          orderId: orderDoc.id,
          pickupDate: orderForm.pickupDate || verDoc?.pickupDate || fallbackIstToday,
          customer: orderForm.customerName.trim(),
          isTestOrder: isTestNow,
          lines: reconciledLines,
          kg: billSummary.totalServiceKg,
          clothes: billSummary.totalServicePcs,
          service_breakdown: compactBreakdown,
          payment: {
            status: paymentForm.status,
            method: paymentForm.method,
            amount: billSummary.totalBill,
            paidAmount: resolvedAlreadyPaid,
            walletUsed: billSummary.walletUsed,
            remainingDue: resolvedRemainingDue,
            paymentId: paymentForm.paymentId.trim(),
            notes: paymentForm.notes.trim(),
            ...(stampPaidAtNow ? { paidAt: new Date().toISOString() } : (preservedVerPaidAt ? { paidAt: preservedVerPaidAt } : {})),
            updatedAt: new Date().toISOString(),
            updatedBy: actorEmail,
          },
          history: [
            ...prevHist,
            {
              at: new Date().toISOString(),
              by: actorEmail,
              portal: "admin_portal",
              editId,
              action: "workbench_edit",
              reason: `Edited via Admin Order Editor (₹${billSummary.totalBill}, Paid ₹${resolvedAlreadyPaid}, Due ₹${resolvedRemainingDue}, ${bagEdits.length} bag(s))${isTestNow ? " · Test Order" : ""}`,
              changes: diffChanges,
            },
          ],
          updatedAt: serverTimestamp(),
          updatedBy: actorEmail,
        }),
        { merge: true }
      );

      await batch.commit();

      if (bagEdits.length > 0) {
        addDoc(collection(db, "bag_assignment_history"), {
          event: "workbench_bags_updated",
          action: "workbench_bags_updated",
          order_id: orderDoc.id,
          ...(orderDoc.globalOrderNumber ? { order_number: String(orderDoc.globalOrderNumber) } : {}),
          ...(orderDoc.userName || orderDoc.customerName ? { customer_name: String(orderDoc.userName || orderDoc.customerName) } : {}),
          bag_ids: bagEdits.map((b) => b.id),
          total_kg: billSummary.totalServiceKg,
          total_pcs: billSummary.totalServicePcs,
          actor_name: client?.name || actorEmail,
          by: actorEmail,
          portal: "b2b",
          timestamp: serverTimestamp(),
        }).catch(() => {});
      }

      logStaffActivity({
        action: "order_workbench_saved",
        details: `Saved full order #${orderDoc.globalOrderNumber || orderDoc.id} (${orderForm.customerName.trim()}): ₹${billSummary.totalBill}, Paid ₹${billSummary.alreadyPaid}, Due ₹${billSummary.remainingDue}, ${reconciledLines.length} svc(s), ${bagEdits.length} bag(s)`,
        metadata: {
          orderId: orderDoc.id,
          collection: col,
          editId,
          changes: diffChanges,
          totalBill: billSummary.totalBill,
          alreadyPaid: billSummary.alreadyPaid,
          remainingDue: billSummary.remainingDue,
          bagCount: bagEdits.length,
        },
      });

      setBagEdits((prev) => prev.map((b) => ({ ...b, orig_slot_id: String(b.slot_id || "").trim().toUpperCase() })));
      setDirty(false);
      showToast(`Saved all changes for Order #${orderDoc.globalOrderNumber || orderDoc.id}.`);
    } catch (err) {
      console.error("AdminOrderWorkbench save error:", err);
      setSaveErr(err?.message || "Failed to save changes. Check permissions and try again.");
    } finally {
      setSaving(false);
    }
  };

  const isOrderCancelled = String(orderDoc?.status || orderForm?.status || "").toLowerCase().includes("cancel");
  const pickupRiderName = orderDoc?.pickupRiderName || orderDoc?.riderName || "";
  const deliveryRiderName = orderDoc?.deliveryRiderName || (orderDoc?.deliveryRiderId ? orderDoc?.riderName : "") || "";

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="orderEditor"
        user={client}
        onLogout={logout}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-24 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Order Editor"
          subtitle="Look up any order number to edit services, bags, weights, details, and payment reconciliation in one place."
          onMenuClick={() => setIsMobileMenuOpen(true)}
        />

        <StoreScopeGate>
        <div className="mx-auto w-full max-w-[1380px] space-y-5 px-4 pb-28 pt-4 lg:px-6 lg:pt-5">
          {/* Lookup Bar */}
          <div className="console-card p-4">
            <form onSubmit={handleLookup} className="flex flex-col gap-2 sm:flex-row">
              <div className="relative flex-1">
                <FiSearch
                  className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2"
                  size={15}
                  style={{ color: "var(--text-muted)" }}
                />
                <input
                  value={lookupText}
                  onChange={(e) => setLookupText(e.target.value)}
                  placeholder="Enter order # (e.g. 3574), doc ID, 10-digit phone, or 4-char bag code..."
                  className="console-input py-2.5 pl-10 pr-4 text-[13px]"
                />
              </div>
              <button
                type="submit"
                disabled={lookupBusy}
                className="console-btn-primary h-[42px] px-5 text-[13px]"
              >
                {lookupBusy ? <FiLoader className="animate-spin" size={14} /> : <FiSearch size={14} />}
                Open Order
              </button>
              <button
                type="button"
                onClick={() => setShowRecent((v) => !v)}
                className="console-btn-secondary h-[42px] px-4 text-[12px]"
              >
                {showRecent ? "Hide Recent" : "Recent Orders"}
              </button>
            </form>
            {lookupError && (
              <p
                className="mt-2.5 rounded-lg border px-3 py-2 text-[12px] font-semibold"
                style={{
                  backgroundColor: "var(--sem-rose-bg)",
                  borderColor: "var(--sem-rose-bd)",
                  color: "var(--sem-rose-fg)",
                }}
              >
                {lookupError}
              </p>
            )}

            {lookupResults.length > 1 && (
              <div
                className="mt-3 divide-y overflow-hidden rounded-xl border"
                style={{
                  borderColor: "var(--border-hairline)",
                  backgroundColor: "var(--bg-surface-2)",
                }}
              >
                {lookupResults.map((ord) => (
                  <button
                    key={`${ord._collection}:${ord.id}`}
                    type="button"
                    onClick={() => openOrder(ord)}
                    className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left text-[12px] transition-colors hover:bg-[var(--bg-surface)]"
                    style={{ borderColor: "var(--border-hairline)" }}
                  >
                    <div>
                      <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                        #{ord.globalOrderNumber || ord.id.slice(-6)}
                      </span>
                      <span className="ml-2 font-medium" style={{ color: "var(--text-secondary)" }}>
                        {ord.userName || ord.customerName || "Customer"}
                      </span>
                      <span className="tabular ml-2" style={{ color: "var(--text-muted)" }}>
                        {ord.userMobile || ord.phone || ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusPill status={ord.status || "pending"} size="xs" />
                      <span className="tabular font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                        ₹{round0(ord.totalCost ?? ord.amount ?? 0).toLocaleString("en-IN")}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {showRecent && recentOrders.length > 0 && (
              <div className="mt-3">
                <p
                  className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.06em]"
                  style={{ color: "var(--text-muted)" }}
                >
                  Recent Orders
                </p>
                <div className="flex gap-2 overflow-x-auto pb-1 console-scroll">
                  {recentOrders.map((ord) => {
                    const active = orderDoc?.id === ord.id;
                    return (
                      <button
                        key={ord.id}
                        type="button"
                        onClick={() => openOrder(ord)}
                        className="shrink-0 rounded-lg border px-3 py-1.5 text-left text-[12px] transition-colors"
                        style={
                          active
                            ? {
                                backgroundColor: "var(--accent)",
                                borderColor: "transparent",
                                color: "#ffffff",
                                boxShadow: "var(--accent-glow)",
                              }
                            : {
                                backgroundColor: "var(--bg-surface-2)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--text-primary)",
                              }
                        }
                      >
                        <div className="tabular font-semibold">#{ord.globalOrderNumber || ord.id.slice(-5)}</div>
                        <div
                          className="max-w-[120px] truncate text-[10.5px]"
                          style={{ color: active ? "rgba(255,255,255,0.85)" : "var(--text-muted)" }}
                        >
                          {ord.userName || ord.customerName || "Customer"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {toast && (
            <div
              className="flex items-center gap-2 rounded-xl border px-4 py-2.5 text-[12.5px] font-semibold"
              style={{
                backgroundColor: "var(--sem-emerald-bg)",
                borderColor: "var(--sem-emerald-bd)",
                color: "var(--sem-emerald-fg)",
              }}
            >
              <FiCheckCircle size={15} className="shrink-0" /> {toast}
            </div>
          )}

          {loadingOrder && (
            <div
              className="console-card flex items-center justify-center gap-2 py-16 text-[13px] font-semibold"
              style={{ color: "var(--text-muted)" }}
            >
              <FiLoader className="animate-spin" size={16} style={{ color: "var(--accent)" }} /> Loading order details...
            </div>
          )}

          {!loadingOrder && !orderDoc && (
            <div
              className="rounded-xl border border-dashed px-6 py-14 text-center"
              style={{
                borderColor: "var(--border-strong)",
                backgroundColor: "var(--bg-surface)",
              }}
            >
              <FiEdit3 size={26} className="mx-auto mb-2.5" style={{ color: "var(--text-muted)" }} />
              <p className="font-display text-[15px] font-semibold" style={{ color: "var(--text-primary)" }}>
                Enter an order number above to start editing
              </p>
              <p className="mx-auto mt-1 max-w-md text-[12.5px]" style={{ color: "var(--text-muted)" }}>
                Edit services, bag contents, weight (kg) &amp; pieces per bag, customer/address/slot/rider, and full billing &amp; payment reconciliation together.
              </p>
            </div>
          )}

          {!loadingOrder && orderDoc && orderForm && paymentForm && (
            <>
              {/* Cancelled Order Solid Red STOP Banner */}
              {isOrderCancelled && (
                <div className="rounded-xl border-2 border-red-700 bg-red-600 px-5 py-4 text-white shadow-sm">
                  <div className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-wide">
                    <FiAlertTriangle size={17} /> STOP: This order is CANCELLED
                  </div>
                  <p className="mt-1 text-[12px] font-medium text-red-50">
                    {bagEdits.length > 0
                      ? `${bagEdits.length} jute bag(s) are still attached to this cancelled order. Release them below before putting clothes into processing.`
                      : "Do not process or dispatch this order."}
                  </p>
                </div>
              )}

              {/* Header summary strip */}
              <div className="console-card flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="tabular rounded-lg px-2.5 py-1 text-[13.5px] font-bold text-white"
                    style={{ backgroundColor: "var(--accent)", boxShadow: "var(--accent-glow)" }}
                  >
                    #{orderDoc.globalOrderNumber || orderDoc.id.slice(-6)}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(orderDoc.id);
                      setCopiedId(true);
                      setTimeout(() => setCopiedId(false), 1500);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition-colors hover:bg-[var(--bg-hover)]"
                    style={{
                      backgroundColor: "var(--bg-surface-2)",
                      borderColor: "var(--border-hairline)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    {copiedId ? <FiCheck size={12} style={{ color: "var(--sem-emerald-fg)" }} /> : <FiCopy size={12} />}
                    {orderDoc.id}
                  </button>
                  <span
                    className="rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.04em]"
                    style={{
                      backgroundColor: "var(--bg-surface-2)",
                      borderColor: "var(--border-hairline)",
                      color: "var(--text-muted)",
                    }}
                  >
                    {orderForm.collection}
                  </span>
                  <StatusPill status={orderForm.status} size="xs" />
                  {orderForm.isTestOrder && <StatusPill tone="amber" label="Test Order" size="xs" />}
                  <span className="tabular text-[12px]" style={{ color: "var(--text-muted)" }}>
                    Placed: {formatIst24h(orderDoc.createdAt || orderDoc.orderTimestamp)}
                  </span>
                  {dirty && <StatusPill tone="amber" label="Unsaved Changes" size="xs" />}
                </div>
                <button
                  type="button"
                  onClick={() => hydrateFormsFromDocs(orderDoc, verDoc, linkedBagDocs, orderForm.collection)}
                  className="console-btn-secondary h-8 text-[12px]"
                >
                  <FiRefreshCw size={12} /> Reload Live DB
                </button>
              </div>

              {/* 2-Column Desktop Editor Layout */}
              <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_356px]">
              <div className="min-w-0 space-y-5">

              {/* Section 1: Order, Customer, Address, Schedule & Rider */}
              <section className="console-card space-y-4 p-4 sm:p-5">
                <div className="flex items-center gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                  <FiUser style={{ color: "var(--accent)" }} size={15} />
                  <h2 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                    1. Order &amp; Customer Details
                  </h2>
                </div>

                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Customer Name *</label>
                    <input
                      disabled={isReadOnly}
                      value={orderForm.customerName}
                      onChange={(e) => { setOrderForm({ ...orderForm, customerName: e.target.value }); markDirty(); }}
                      className="console-input"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Phone</label>
                    <input
                      disabled={isReadOnly}
                      value={orderForm.customerPhone}
                      onChange={(e) => { setOrderForm({ ...orderForm, customerPhone: e.target.value }); markDirty(); }}
                      className="console-input tabular"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Order Status</label>
                    <select
                      disabled={isReadOnly}
                      value={orderForm.status}
                      onChange={(e) => { setOrderForm({ ...orderForm, status: e.target.value }); markDirty(); }}
                      className="console-input"
                    >
                      {CANONICAL_STATUSES.map((st) => {
                        const blockCancelOpt = st === "cancelled" && !cancelGuard.allowed && orderForm.status !== "cancelled";
                        return (
                          <option key={st} value={st} disabled={blockCancelOpt}>
                            {blockCancelOpt ? `${st} (blocked: part delivered)` : st}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {orderForm.status === "cancelled" && !String(orderDoc.status || "").toLowerCase().includes("cancel") && (
                    <>
                      <div>
                        <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--sem-rose-fg)" }}>Cancel Reason *</label>
                        <select
                          value={orderForm.cancelReasonCode}
                          onChange={(e) => { setOrderForm({ ...orderForm, cancelReasonCode: e.target.value }); markDirty(); }}
                          className="console-input text-[12px]"
                          style={{ borderColor: "var(--sem-rose-bd)" }}
                        >
                          <option value="">Pick reason...</option>
                          {Object.entries(CANCELLATION_REASONS).map(([k, v]) => (
                            <option key={k} value={k}>{v}</option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--sem-rose-fg)" }}>Cancel Note</label>
                        <input
                          value={orderForm.cancelNote}
                          onChange={(e) => { setOrderForm({ ...orderForm, cancelNote: e.target.value }); markDirty(); }}
                          placeholder="Reason note (required for Other)"
                          className="console-input text-[12px]"
                          style={{ borderColor: "var(--sem-rose-bd)" }}
                        />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Area (19 Canonical Zones)</label>
                    <select
                      disabled={isReadOnly}
                      value={orderForm.area}
                      onChange={(e) => { setOrderForm({ ...orderForm, area: e.target.value }); markDirty(); }}
                      className="console-input"
                    >
                      <option value="">Select area...</option>
                      {ALL_AREA_NAMES.map((a) => (
                        <option key={a} value={a}>{a}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <label className="text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Full Address</label>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() => setShowPinPicker((v) => !v)}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold hover:underline"
                          style={{ color: "var(--accent-ink)" }}
                        >
                          <FiMapPin size={11} /> {showPinPicker ? "Hide Map Pin" : "Edit Map Pin"}
                          {orderForm.lat != null && orderForm.lng != null ? ` (${orderForm.lat.toFixed(4)}, ${orderForm.lng.toFixed(4)})` : ""}
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={2}
                      disabled={isReadOnly}
                      value={orderForm.address}
                      onChange={(e) => { setOrderForm({ ...orderForm, address: e.target.value }); markDirty(); }}
                      className="console-input text-[12.5px]"
                    />
                  </div>

                  {showPinPicker && (
                    <div
                      className="sm:col-span-2 lg:col-span-3 rounded-xl border p-3"
                      style={{
                        backgroundColor: "var(--bg-surface-2)",
                        borderColor: "var(--border-hairline)",
                      }}
                    >
                      <Suspense fallback={<div className="h-[260px] console-skeleton rounded-lg" />}>
                        <OrderLocationPinPicker
                          latitude={orderForm.lat}
                          longitude={orderForm.lng}
                          addressText={orderForm.address}
                          onChange={({ latitude, longitude, area }) => {
                            setOrderForm((prev) => ({
                              ...prev,
                              lat: latitude,
                              lng: longitude,
                              ...(area ? { area } : {}),
                            }));
                            markDirty();
                          }}
                        />
                      </Suspense>
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Pickup Date</label>
                    <input
                      type="date"
                      disabled={isReadOnly}
                      value={orderForm.pickupDate}
                      onChange={(e) => { setOrderForm({ ...orderForm, pickupDate: e.target.value }); markDirty(); }}
                      className="console-input tabular text-[12px]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Pickup Slot (24h)</label>
                    <input
                      list="admin-wb-slots"
                      disabled={isReadOnly}
                      value={orderForm.pickupSlot}
                      onChange={(e) => { setOrderForm({ ...orderForm, pickupSlot: e.target.value }); markDirty(); }}
                      placeholder="18:00 - 22:00"
                      className="console-input tabular text-[12px]"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Drop Date</label>
                      <input
                        type="date"
                        disabled={isReadOnly}
                        value={orderForm.dropDate}
                        onChange={(e) => { setOrderForm({ ...orderForm, dropDate: e.target.value }); markDirty(); }}
                        className="console-input tabular px-2 text-[12px]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Drop Slot (24h)</label>
                      <input
                        list="admin-wb-slots"
                        disabled={isReadOnly}
                        value={orderForm.dropSlot}
                        onChange={(e) => { setOrderForm({ ...orderForm, dropSlot: e.target.value }); markDirty(); }}
                        placeholder="18:00 - 22:00"
                        className="console-input tabular px-2 text-[12px]"
                      />
                    </div>
                  </div>
                  <datalist id="admin-wb-slots">
                    {SLOT_OPTIONS.map((s) => <option key={s} value={s} />)}
                  </datalist>

                  <div>
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Store / Ops Note</label>
                    <input
                      disabled={isReadOnly}
                      value={orderForm.darkStoreNote}
                      onChange={(e) => { setOrderForm({ ...orderForm, darkStoreNote: e.target.value }); markDirty(); }}
                      placeholder="Internal note for store floor"
                      className="console-input text-[12px]"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Customer Note / Instructions</label>
                    <input
                      disabled={isReadOnly}
                      value={orderForm.customerNote}
                      onChange={(e) => { setOrderForm({ ...orderForm, customerNote: e.target.value }); markDirty(); }}
                      placeholder="Customer instructions"
                      className="console-input text-[12px]"
                    />
                  </div>
                </div>

                {/* Subscription / Andes Pass & Rider Assignment row */}
                <div
                  className="flex flex-wrap items-center justify-between gap-4 rounded-xl border px-4 py-3 text-[12px]"
                  style={{
                    backgroundColor: "var(--bg-surface-2)",
                    borderColor: "var(--border-hairline)",
                  }}
                >
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 font-semibold" style={{ color: "var(--text-primary)" }}>
                      <input
                        type="checkbox"
                        disabled={isReadOnly}
                        checked={orderForm.isSubscriptionOrder}
                        onChange={(e) => { setOrderForm({ ...orderForm, isSubscriptionOrder: e.target.checked }); markDirty(); }}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      Subscription Order
                    </label>
                    {orderForm.isSubscriptionOrder && (
                      <label className="inline-flex items-center gap-1.5 font-medium" style={{ color: "var(--text-secondary)" }}>
                        Sub kg:
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          disabled={isReadOnly}
                          value={orderForm.subscriptionKgUsed}
                          onChange={(e) => { setOrderForm({ ...orderForm, subscriptionKgUsed: e.target.value }); markDirty(); }}
                          className="console-input tabular w-16 py-1 px-2 text-[12px]"
                        />
                      </label>
                    )}
                    <label className="inline-flex items-center gap-2 font-semibold" style={{ color: "var(--text-primary)" }}>
                      <input
                        type="checkbox"
                        disabled={isReadOnly}
                        checked={orderForm.andesPassApplied}
                        onChange={(e) => { setOrderForm({ ...orderForm, andesPassApplied: e.target.checked }); markDirty(); }}
                        className="h-4 w-4 accent-[var(--accent)]"
                      />
                      Andes Pass Applied
                    </label>
                    <label className="inline-flex items-center gap-2 font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
                      <input
                        type="checkbox"
                        disabled={isReadOnly}
                        checked={Boolean(orderForm.isTestOrder)}
                        onChange={(e) => { setOrderForm({ ...orderForm, isTestOrder: e.target.checked }); markDirty(); }}
                        className="h-4 w-4 accent-amber-500"
                      />
                      This order was a test order (exclude from revenue &amp; reports)
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {orderDoc.isWalkIn || String(orderDoc.source || orderDoc.orderSource || "").toLowerCase() === "walk_in" || String(orderDoc.id || "").startsWith("walkin_") ? (
                      <StatusPill tone="blue" label="Walk-in · Store Only (No Rider)" size="xs" />
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1.5 font-medium" style={{ color: "var(--text-secondary)" }}>
                          <FiTruck size={13} style={{ color: "var(--text-muted)" }} />
                          Pickup: <b style={{ color: "var(--text-primary)" }}>{pickupRiderName || "Unassigned"}</b> · Delivery: <b style={{ color: "var(--text-primary)" }}>{deliveryRiderName || "Unassigned"}</b>
                        </span>
                        {!isReadOnly && (() => {
                          const stNorm = String(orderDoc.status || "").toLowerCase().trim();
                          const partReadyOk = Boolean(partialMeta.isPartReady || partialMeta.isRestReady || orderDoc.partialDeliveryReady === true);
                          const blockedNotReady = !partReadyOk && (["reached laundry facility", "reached store", "processing", "washing", "drying", "ironing", "folding"].includes(stNorm) || orderDoc.readyOnRack === false);
                          return (
                            <>
                              {(partialMeta.restAssignBanner || partialMeta.partReadyLabel) && (
                                <span
                                  className="rounded-full border px-2.5 py-0.5 text-[11px] font-semibold"
                                  style={{
                                    backgroundColor: partialMeta.amountDue > 0 ? "var(--sem-amber-bg)" : "var(--accent-soft)",
                                    borderColor: partialMeta.amountDue > 0 ? "var(--sem-amber-bd)" : "var(--accent-border)",
                                    color: partialMeta.amountDue > 0 ? "var(--sem-amber-fg)" : "var(--accent-ink)",
                                  }}
                                >
                                  {partialMeta.restAssignBanner || partialMeta.partReadyLabel}
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={blockedNotReady}
                                title={blockedNotReady ? "Bags must be Ready on Rack before assigning a delivery rider" : undefined}
                                onClick={() => setAssignModalOpen(true)}
                                className="console-btn-primary px-3 py-1.5 text-[11.5px]"
                              >
                                {orderDoc.riderId || orderDoc.deliveryRiderId ? "Reassign Rider" : "Assign Rider"}
                              </button>
                              {(orderDoc.riderId || orderDoc.pickupRiderId || orderDoc.deliveryRiderId) && (
                                <button
                                  type="button"
                                  disabled={unassignBusy}
                                  onClick={handleUnassignRider}
                                  className="console-btn-secondary px-2.5 py-1.5 text-[11.5px]"
                                  style={{
                                    borderColor: "var(--sem-rose-bd)",
                                    color: "var(--sem-rose-fg)",
                                  }}
                                >
                                  Unassign
                                </button>
                              )}
                            </>
                          );
                        })()}
                      </>
                    )}
                  </div>
                </div>
              </section>

              {/* Section 2: Services Editor */}
              <section className="console-card space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                  <div className="flex flex-wrap items-center gap-2">
                    <FiRepeat style={{ color: "var(--accent)" }} size={15} />
                    <h2 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                      2. Services Editor
                    </h2>
                    <StatusPill
                      tone="slate"
                      label={`${serviceLines.length} line(s) · ${billSummary.totalServiceKg} kg · ${billSummary.totalServicePcs} pcs`}
                      size="xs"
                    />
                  </div>
                </div>

                {/* Quick-Add 5 Core Services */}
                {!isReadOnly && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--text-muted)" }}>
                      Quick add:
                    </span>
                    {CORE_QUICK_SERVICES.map((svc) => {
                      const liveRate = lookupCatalogRate(svc.name, svc.isKg, catalog.byKey) || svc.fallbackRate;
                      return (
                        <button
                          key={svc.name}
                          type="button"
                          onClick={() => addServiceLine({ ...svc, rate: liveRate })}
                          className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                        >
                          <FiPlus size={11} style={{ color: "var(--accent)" }} /> {svc.name}
                          <span className="tabular" style={{ color: "var(--text-muted)" }}>
                            ₹{liveRate}{svc.isKg ? "/kg" : "/pc"}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Service Lines Table */}
                <div className="console-table-wrap">
                  <table className="console-table min-w-[640px]">
                    <thead>
                      <tr>
                        <th>Service</th>
                        <th>Type</th>
                        <th>Weight (kg)</th>
                        <th>Pieces (pcs)</th>
                        <th>Rate (₹)</th>
                        <th className="!text-right">Subtotal</th>
                        {!isReadOnly && <th className="!text-right">Actions</th>}
                      </tr>
                    </thead>
                    <tbody>
                      {serviceLines.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-6 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
                            No services yet. Add a core service above or search the live catalog below.
                          </td>
                        </tr>
                      ) : serviceLines.map((line, idx) => {
                        const sub = line.isKg
                          ? Math.round(Math.max(0, toNum(line.kg)) * Math.max(0, toNum(line.rate)))
                          : Math.round(Math.max(0, Math.round(toNum(line.qty))) * Math.max(0, toNum(line.rate)));
                        const isWash = line.group === "wash_fold" || line.group === "wash_iron";
                        return (
                          <tr key={line.uid}>
                            <td>
                              <div className="flex min-w-[210px] items-center gap-1.5">
                                <input
                                  disabled={isReadOnly}
                                  value={line.name}
                                  onChange={(e) => {
                                    const nm = e.target.value;
                                    setServiceLines((prev) => prev.map((x, i) => (i === idx ? { ...x, name: nm, group: groupFromName(nm) } : x)));
                                    markDirty();
                                  }}
                                  className="console-input min-w-[125px] py-1.5 text-[12px]"
                                />
                                {!isReadOnly && (
                                  <select
                                    aria-label="Change service"
                                    value=""
                                    onChange={(e) => {
                                      const nm = e.target.value;
                                      if (!nm) return;
                                      const preset = CORE_QUICK_SERVICES.find((s) => s.name === nm);
                                      const catHit = catalog.list.find((c) => c.name === nm);
                                      const picked = preset || catHit;
                                      if (!picked) return;
                                      const nextIsKg = Boolean(picked.isKg);
                                      const nextRate = toNum(picked.rate ?? picked.fallbackRate) || lookupCatalogRate(picked.name, nextIsKg, catalog.byKey);
                                      setServiceLines((prev) => prev.map((x, i) => (i === idx ? { ...x, name: picked.name, group: picked.group || groupFromName(picked.name), isKg: nextIsKg, rate: nextRate, kg: nextIsKg ? (toNum(x.kg) > 0 ? x.kg : 1) : 0 } : x)));
                                      markDirty();
                                    }}
                                    className="w-[74px] rounded-lg border px-1.5 py-1.5 text-[10.5px] font-semibold"
                                    style={{
                                      backgroundColor: "var(--accent-soft)",
                                      borderColor: "var(--accent-border)",
                                      color: "var(--accent-ink)",
                                    }}
                                  >
                                    <option value="">Change</option>
                                    {CORE_QUICK_SERVICES.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                                    {catalog.list.filter((c) => !CORE_QUICK_SERVICES.some((s) => s.name.toLowerCase() === c.name.toLowerCase())).slice(0, 60).map((c) => (
                                      <option key={c.id || c.name} value={c.name}>{c.name} (₹{c.rate})</option>
                                    ))}
                                  </select>
                                )}
                              </div>
                            </td>
                            <td>
                              <select
                                disabled={isReadOnly}
                                value={line.isKg ? "kg" : "pc"}
                                onChange={(e) => {
                                  const nextIsKg = e.target.value === "kg";
                                  setServiceLines((prev) => prev.map((x, i) => (i === idx ? { ...x, isKg: nextIsKg } : x)));
                                  markDirty();
                                }}
                                className="console-input w-auto py-1.5 text-[11.5px]"
                              >
                                <option value="kg">Per kg</option>
                                <option value="pc">Per pc</option>
                              </select>
                            </td>
                            <td>
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                disabled={isReadOnly}
                                value={line.kg}
                                onChange={(e) => {
                                  setServiceLines((prev) => prev.map((x, i) => (i === idx ? { ...x, kg: e.target.value } : x)));
                                  markDirty();
                                }}
                                className="console-input tabular w-20 py-1.5 text-[12px]"
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                disabled={isReadOnly}
                                value={line.qty}
                                onChange={(e) => {
                                  setServiceLines((prev) => prev.map((x, i) => (i === idx ? { ...x, qty: e.target.value } : x)));
                                  markDirty();
                                }}
                                className="console-input tabular w-20 py-1.5 text-[12px]"
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                min="0"
                                disabled={isReadOnly}
                                value={line.rate}
                                onChange={(e) => {
                                  setServiceLines((prev) => prev.map((x, i) => (i === idx ? { ...x, rate: e.target.value } : x)));
                                  markDirty();
                                }}
                                className="console-input tabular w-20 py-1.5 text-[12px]"
                              />
                            </td>
                            <td className="tabular text-right font-semibold" style={{ color: "var(--text-primary)" }}>
                              ₹{sub.toLocaleString("en-IN")}
                            </td>
                            {!isReadOnly && (
                              <td className="whitespace-nowrap text-right">
                                {isWash && (
                                  <button
                                    type="button"
                                    onClick={() => switchWashLine(idx)}
                                    title="Switch Wash & Fold / Wash & Iron"
                                    className="mr-1 rounded-lg border px-2 py-1 text-[10.5px] font-semibold"
                                    style={{
                                      backgroundColor: "var(--accent-soft)",
                                      borderColor: "var(--accent-border)",
                                      color: "var(--accent-ink)",
                                    }}
                                  >
                                    {line.group === "wash_fold" ? "→ Iron" : "→ Fold"}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setServiceLines((prev) => prev.filter((_, i) => i !== idx));
                                    markDirty();
                                  }}
                                  className="rounded-lg p-1.5 transition-colors hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)]"
                                  style={{ color: "var(--text-muted)" }}
                                >
                                  <FiTrash2 size={13} />
                                </button>
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Live Catalog Search & Custom Add */}
                {!isReadOnly && (
                  <div
                    className="grid gap-3 rounded-xl border p-3 md:grid-cols-2"
                    style={{
                      backgroundColor: "var(--bg-surface-2)",
                      borderColor: "var(--border-hairline)",
                    }}
                  >
                    <div>
                      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--text-muted)" }}>
                        Add from Live Price Catalog
                      </label>
                      <input
                        value={catalogQuery}
                        onChange={(e) => setCatalogQuery(e.target.value)}
                        placeholder="Search blazer, saree, blanket, sneaker..."
                        className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]"
                      />
                      {catalogQuery.trim().length > 0 && (
                        <div
                          className="mt-1.5 max-h-40 divide-y overflow-y-auto rounded-lg border console-scroll"
                          style={{
                            backgroundColor: "var(--bg-surface)",
                            borderColor: "var(--border-hairline)",
                          }}
                        >
                          {filteredCatalog.length === 0 ? (
                            <p className="p-2 text-[11px]" style={{ color: "var(--text-muted)" }}>No catalog match.</p>
                          ) : filteredCatalog.map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => { addServiceLine(item); setCatalogQuery(""); }}
                              className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[12px] transition-colors hover:bg-[var(--bg-surface-hover)]"
                              style={{ borderColor: "var(--border-hairline)" }}
                            >
                              <span className="font-medium" style={{ color: "var(--text-primary)" }}>{item.name}</span>
                              <span className="tabular font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                                ₹{item.rate}{item.isKg ? "/kg" : "/pc"}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div>
                      <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--text-muted)" }}>
                        Add Custom Service
                      </label>
                      <div className="flex flex-wrap gap-1.5">
                        <input
                          value={customSvcName}
                          onChange={(e) => setCustomSvcName(e.target.value)}
                          placeholder="Service name"
                          className="console-input min-w-[120px] flex-1 bg-[var(--bg-surface)] py-1.5 text-[12px]"
                        />
                        <select
                          value={customSvcIsKg ? "kg" : "pc"}
                          onChange={(e) => setCustomSvcIsKg(e.target.value === "kg")}
                          className="console-input w-auto bg-[var(--bg-surface)] py-1.5 text-[12px]"
                        >
                          <option value="pc">Per pc</option>
                          <option value="kg">Per kg</option>
                        </select>
                        <input
                          type="number"
                          min="0"
                          value={customSvcRate}
                          onChange={(e) => setCustomSvcRate(e.target.value)}
                          placeholder="₹ rate"
                          className="console-input tabular w-20 bg-[var(--bg-surface)] py-1.5 text-[12px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!customSvcName.trim()) return;
                            addServiceLine({ name: customSvcName.trim(), isKg: customSvcIsKg, rate: toNum(customSvcRate) });
                            setCustomSvcName("");
                            setCustomSvcRate("");
                          }}
                          className="console-btn-primary py-1.5 px-3 text-[12px]"
                        >
                          Add
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </section>

              {/* Section 3: Jute Bags & Per-Bag Service / Pieces / Weight (kg) */}
              <section className="console-card space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                  <div className="flex flex-wrap items-center gap-2">
                    <FiPackage style={{ color: "var(--accent)" }} size={15} />
                    <h2 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                      3. Jute Bags, Contents &amp; Weight (kg)
                    </h2>
                    <StatusPill
                      tone="slate"
                      label={`${bagTotals.count} bag(s) · ${bagTotals.kg} kg · ${bagTotals.pcs} pcs`}
                      size="xs"
                    />
                  </div>
                  {!isReadOnly && (
                    <div className="flex flex-wrap gap-1.5">
                      {bagEdits.length > 0 && (
                        <button
                          type="button"
                          onClick={syncBagsToServices}
                          className="console-btn-secondary px-2.5 py-1.5 text-[11px]"
                          style={{
                            backgroundColor: "var(--accent-soft)",
                            borderColor: "var(--accent-border)",
                            color: "var(--accent-ink)",
                          }}
                        >
                          Sync Bags → Services
                        </button>
                      )}
                      {bagEdits.length === 1 && (
                        <button
                          type="button"
                          onClick={syncServicesToSingleBag}
                          className="console-btn-secondary px-2.5 py-1.5 text-[11px]"
                        >
                          Copy Services → Bag
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => { setAttachOpen((v) => !v); setAttachErr(""); }}
                        className="console-btn-primary px-3 py-1.5 text-[11px]"
                      >
                        <FiPlus size={12} /> Attach Free Bag
                      </button>
                    </div>
                  )}
                </div>

                {/* Comparison bar */}
                {bagEdits.length > 0 && (bagTotals.kg !== billSummary.totalServiceKg || bagTotals.pcs !== billSummary.totalServicePcs) && (
                  <div
                    className="rounded-lg border px-3.5 py-2 text-[12px]"
                    style={{
                      backgroundColor: "var(--sem-amber-bg)",
                      borderColor: "var(--sem-amber-bd)",
                      color: "var(--sem-amber-fg)",
                    }}
                  >
                    Bag totals (<b>{bagTotals.kg} kg · {bagTotals.pcs} pcs</b>) differ from service lines (<b>{billSummary.totalServiceKg} kg · {billSummary.totalServicePcs} pcs</b>). Use <b>Sync Bags → Services</b> if bags are authoritative.
                  </div>
                )}

                {attachOpen && (
                  <div
                    className="space-y-3 rounded-xl border p-4"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent-border)",
                    }}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                        Attach Free Bag to Order
                      </span>
                      <button
                        type="button"
                        onClick={() => setAttachOpen(false)}
                        style={{ color: "var(--text-muted)" }}
                      >
                        <FiX size={15} />
                      </button>
                    </div>
                    <div className="grid gap-2 text-[12px] sm:grid-cols-3 lg:grid-cols-6">
                      <input
                        value={attachCodeInput}
                        onChange={(e) => { setAttachCodeInput(e.target.value); setAttachSelectedBagId(""); }}
                        placeholder="4-char code (e.g. K7M2)"
                        className="console-input bg-[var(--bg-surface)] py-1.5 font-mono uppercase"
                      />
                      <select
                        value={attachSelectedBagId}
                        onChange={(e) => { setAttachSelectedBagId(e.target.value); setAttachCodeInput(""); }}
                        className="console-input bg-[var(--bg-surface)] py-1.5"
                      >
                        <option value="">Or pick free bag ({freeBags.length})</option>
                        {freeBags.slice(0, 150).map((b) => (
                          <option key={b.id} value={b.id}>{bagDisplayCode(b)}{b.slot_id ? ` · ${b.slot_id}` : ""}</option>
                        ))}
                      </select>
                      <select
                        value={attachLane}
                        onChange={(e) => setAttachLane(e.target.value)}
                        className="console-input bg-[var(--bg-surface)] py-1.5"
                      >
                        {WORKFLOW_LANES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                      </select>
                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        value={attachWeightKg}
                        onChange={(e) => setAttachWeightKg(e.target.value)}
                        placeholder="Weight (kg)"
                        className="console-input tabular bg-[var(--bg-surface)] py-1.5"
                      />
                      <input
                        type="number"
                        min="0"
                        value={attachPieces}
                        onChange={(e) => setAttachPieces(e.target.value)}
                        placeholder="Pieces (pcs)"
                        className="console-input tabular bg-[var(--bg-surface)] py-1.5"
                      />
                      <select
                        value={attachSlotId}
                        onChange={(e) => setAttachSlotId(e.target.value)}
                        className="console-input bg-[var(--bg-surface)] py-1.5"
                      >
                        <option value="">No slot</option>
                        {sortedSlotIds.map((sid) => (
                          <option key={sid} value={sid}>{sid} ({slotOccupancyMap.get(sid) || 0}{sid === "CR1" || sid === "CR2" ? "/25" : "/3"})</option>
                        ))}
                      </select>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        value={attachNote}
                        onChange={(e) => setAttachNote(e.target.value)}
                        placeholder="What's inside this bag? (e.g. Dry Clean · 2 Blazers)"
                        className="console-input min-w-[200px] flex-1 bg-[var(--bg-surface)] py-1.5 text-[12px]"
                      />
                      <button
                        type="button"
                        disabled={attachBusy}
                        onClick={handleAttachFreeBag}
                        className="console-btn-primary px-4 py-1.5 text-[12px]"
                      >
                        {attachBusy ? "Attaching..." : "Attach Bag"}
                      </button>
                    </div>
                    {attachErr && (
                      <p className="text-[12px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>{attachErr}</p>
                    )}
                  </div>
                )}

                {bagEdits.length === 0 ? (
                  <p className="py-5 text-center text-[12px]" style={{ color: "var(--text-muted)" }}>
                    No jute bags attached to this order yet.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {bagEdits.map((b, idx) => (
                      <div
                        key={b.id}
                        className="rounded-xl border p-3.5"
                        style={{
                          backgroundColor: "var(--bg-surface-2)",
                          borderColor: "var(--border-hairline)",
                        }}
                      >
                        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span
                              className="rounded-md px-2.5 py-0.5 font-mono text-[12px] font-bold text-white"
                              style={{ backgroundColor: "var(--accent)" }}
                            >
                              {b.code}
                            </span>
                            {b.is_orphan && <StatusPill tone="amber" label="Detached / Stale" size="xs" />}
                            {b.conflict_flag && <StatusPill tone="rose" label="Conflict" size="xs" />}
                          </div>
                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() => handleReleaseBag(b)}
                              className="console-btn-secondary px-2.5 py-1 text-[11px]"
                              style={{
                                borderColor: "var(--sem-rose-bd)",
                                color: "var(--sem-rose-fg)",
                              }}
                            >
                              <FiTrash2 size={11} /> Release Bag
                            </button>
                          )}
                        </div>
                        <div className="grid gap-2.5 text-[12px] sm:grid-cols-2 lg:grid-cols-6">
                          <div>
                            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Service / Lane</label>
                            <select
                              disabled={isReadOnly}
                              value={b.service_lane}
                              onChange={(e) => {
                                const lane = e.target.value;
                                setBagEdits((prev) => prev.map((x, i) => (i === idx ? { ...x, service_lane: lane, current_service: canonicalServiceDisplay(lane) } : x)));
                                markDirty();
                              }}
                              className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]"
                            >
                              {WORKFLOW_LANES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Weight (kg)</label>
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              disabled={isReadOnly}
                              value={b.weight_kg}
                              onChange={(e) => {
                                setBagEdits((prev) => prev.map((x, i) => (i === idx ? { ...x, weight_kg: e.target.value } : x)));
                                markDirty();
                              }}
                              placeholder="0.0"
                              className="console-input tabular bg-[var(--bg-surface)] py-1.5 text-[12px]"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Pieces (pcs)</label>
                            <input
                              type="number"
                              min="0"
                              disabled={isReadOnly}
                              value={b.cloth_count}
                              onChange={(e) => {
                                setBagEdits((prev) => prev.map((x, i) => (i === idx ? { ...x, cloth_count: e.target.value } : x)));
                                markDirty();
                              }}
                              placeholder="0"
                              className="console-input tabular bg-[var(--bg-surface)] py-1.5 text-[12px]"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Rack Slot</label>
                            <select
                              disabled={isReadOnly}
                              value={b.slot_id}
                              onChange={(e) => {
                                const sid = e.target.value;
                                if (sid && sid !== b.orig_slot_id && sid !== "CR1" && sid !== "CR2") {
                                  const occ = slotOccupancyMap.get(sid) || 0;
                                  if (occ > 0 && !window.confirm(`Slot ${sid} already has ${occ}/3 bag(s). Share this slot?`)) return;
                                }
                                setBagEdits((prev) => prev.map((x, i) => (i === idx ? { ...x, slot_id: sid } : x)));
                                markDirty();
                              }}
                              className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]"
                            >
                              <option value="">No slot</option>
                              {sortedSlotIds.map((sid) => (
                                <option key={sid} value={sid}>{sid} ({slotOccupancyMap.get(sid) || 0}{sid === "CR1" || sid === "CR2" ? "/25" : "/3"})</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Bag Stage</label>
                            <select
                              disabled={isReadOnly}
                              value={b.bag_stage}
                              onChange={(e) => {
                                setBagEdits((prev) => prev.map((x, i) => (i === idx ? { ...x, bag_stage: e.target.value } : x)));
                                markDirty();
                              }}
                              className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]"
                            >
                              {BAG_STAGES.map((st) => <option key={st.id} value={st.id}>{st.label}</option>)}
                            </select>
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Contents / Label</label>
                            <input
                              disabled={isReadOnly}
                              value={b.split_note}
                              onChange={(e) => {
                                setBagEdits((prev) => prev.map((x, i) => (i === idx ? { ...x, split_note: e.target.value } : x)));
                                markDirty();
                              }}
                              placeholder="e.g. 2 blazers"
                              className="console-input bg-[var(--bg-surface)] py-1.5 text-[12px]"
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Section 4: Payment Editor */}
              {(partialMeta.hadPartialDeliveries || partialMeta.trips.length > 0) && (
                <section className="console-card space-y-3 p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2.5" style={{ borderColor: "var(--border-hairline)" }}>
                    <div className="flex items-center gap-2">
                      <FiTruck style={{ color: "var(--accent)" }} size={15} />
                      <h2 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                        Delivery Trips ({partialMeta.trips.length})
                      </h2>
                    </div>
                    <span className="tabular text-[11.5px] font-semibold" style={{ color: partialMeta.amountDue > 0 ? "var(--sem-amber-fg)" : "var(--sem-emerald-fg)" }}>
                      {partialMeta.moneySplitLabel || `Delivered ${partialMeta.deliveredCount} · Pending ${partialMeta.pendingCount}`}
                    </span>
                  </div>
                  {partialMeta.trips.length > 0 && (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-[12px]">
                        <thead>
                          <tr className="border-b" style={{ borderColor: "var(--border-hairline)", color: "var(--text-muted)" }}>
                            <th className="py-1.5 pr-3">Time (IST)</th>
                            <th className="py-1.5 pr-3">Rider</th>
                            <th className="py-1.5 pr-3">Bags</th>
                            <th className="py-1.5 pr-3">Handed To / Reason</th>
                            <th className="py-1.5 text-right">Paid / Left</th>
                          </tr>
                        </thead>
                        <tbody>
                          {partialMeta.trips.map((t) => {
                            const rObj = riders.find((r) => r.id === t.riderId);
                            return (
                              <tr key={t.index} className="border-b" style={{ borderColor: "var(--border-hairline)" }}>
                                <td className="tabular py-2 pr-3 whitespace-nowrap">{t.atMs ? formatIst24h(t.atMs) : "—"}</td>
                                <td className="py-2 pr-3">{rObj?.name || t.riderId || "—"}</td>
                                <td className="py-2 pr-3 font-mono">{t.bags.map((b) => (b.service ? `${b.bagId} (${b.service})` : b.bagId)).join(", ") || "—"}</td>
                                <td className="py-2 pr-3" style={{ color: "var(--text-secondary)" }}>{[t.handedTo, t.reasonText, t.note].filter(Boolean).join(" · ") || "—"}</td>
                                <td className="tabular py-2 text-right font-semibold whitespace-nowrap">
                                  Paid ₹{fmtInrPlain(t.amountPaid)}{t.amountLeft > 0 ? ` · Left ₹${fmtInrPlain(t.amountLeft)}` : ""}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {partialMeta.pendingBagIds.length > 0 && (
                    <p className="text-[11.5px]" style={{ color: "var(--text-secondary)" }}>
                      <b style={{ color: "var(--text-primary)" }}>Pending bags:</b>{" "}
                      <span className="font-mono">{partialMeta.pendingBagIds.join(", ")}</span>
                    </p>
                  )}
                </section>
              )}

              <section className="console-card space-y-4 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3" style={{ borderColor: "var(--border-hairline)" }}>
                  <div className="flex items-center gap-2">
                    <FiDollarSign style={{ color: "var(--accent)" }} size={15} />
                    <h2 className="font-display text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                      4. Payment Editor
                    </h2>
                  </div>
                  {!isReadOnly && billSummary.remainingDue > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentForm((prev) => ({
                          ...prev,
                          alreadyPaid: String(Math.max(0, billSummary.totalBill - billSummary.walletUsed)),
                          status: "completed",
                        }));
                        markDirty();
                      }}
                      className="rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition-colors"
                      style={{
                        backgroundColor: "var(--sem-emerald-bg)",
                        borderColor: "var(--sem-emerald-bd)",
                        color: "var(--sem-emerald-fg)",
                      }}
                    >
                      {billSummary.alreadyPaid > 0 ? `Mark remaining ₹${fmtInrPlain(billSummary.remainingDue)} paid` : "Mark Full Balance Paid"}
                    </button>
                  )}
                </div>
                {editPreview.hasPartialPayment && (
                  <div
                    className="rounded-lg border px-3 py-2 text-[11.5px] font-semibold"
                    style={{
                      backgroundColor: editPreview.needsRefund ? "var(--sem-rose-bg)" : "var(--sem-amber-bg)",
                      borderColor: editPreview.needsRefund ? "var(--sem-rose-bd)" : "var(--sem-amber-bd)",
                      color: editPreview.needsRefund ? "var(--sem-rose-fg)" : "var(--sem-amber-fg)",
                    }}
                  >
                    {editPreview.needsRefund
                      ? `₹${fmtInrPlain(editPreview.alreadyPaid)} was already paid. New total ₹${fmtInrPlain(editPreview.newTotal)} is lower: refund ₹${fmtInrPlain(editPreview.overpaidBy)} required.`
                      : `₹${fmtInrPlain(editPreview.alreadyPaid)} was already paid on an earlier delivery trip. Updated balance due will be ₹${fmtInrPlain(editPreview.newDue)}.`}
                  </div>
                )}

                <div className="grid gap-3 text-[12px] sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Payment Status</label>
                    <select
                      disabled={isReadOnly}
                      value={paymentForm.status}
                      onChange={(e) => { setPaymentForm({ ...paymentForm, status: e.target.value }); markDirty(); }}
                      className="console-input"
                    >
                      {PAYMENT_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Payment Method</label>
                    <select
                      disabled={isReadOnly}
                      value={paymentForm.method}
                      onChange={(e) => { setPaymentForm({ ...paymentForm, method: e.target.value }); markDirty(); }}
                      className="console-input"
                    >
                      {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                      <span>Delivery Fee (₹) {paymentForm.deliveryFeeManualOverride ? "(Manual)" : "(Auto)"}</span>
                      <input
                        type="checkbox"
                        disabled={isReadOnly}
                        checked={Boolean(paymentForm.deliveryFeeManualOverride)}
                        onChange={(e) => {
                          setPaymentForm({
                            ...paymentForm,
                            deliveryFeeManualOverride: e.target.checked,
                            deliveryFee: String(billSummary.deliveryFee),
                          });
                          markDirty();
                        }}
                        title="Toggle manual delivery fee override"
                        className="accent-[var(--accent)]"
                      />
                    </label>
                    <input
                      type="number"
                      min="0"
                      disabled={isReadOnly || !paymentForm.deliveryFeeManualOverride}
                      value={paymentForm.deliveryFeeManualOverride ? paymentForm.deliveryFee : billSummary.deliveryFee}
                      onChange={(e) => { setPaymentForm({ ...paymentForm, deliveryFee: e.target.value }); markDirty(); }}
                      className="console-input tabular"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Convenience Fee (₹)</label>
                    <input type="number" min="0" disabled={isReadOnly} value={paymentForm.convenienceFee} onChange={(e) => { setPaymentForm({ ...paymentForm, convenienceFee: e.target.value }); markDirty(); }} className="console-input tabular" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Discount / Coupon / Cover (₹)</label>
                    <input type="number" min="0" disabled={isReadOnly} value={paymentForm.discount} onChange={(e) => { setPaymentForm({ ...paymentForm, discount: e.target.value }); markDirty(); }} className="console-input tabular" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Wallet Used (₹)</label>
                    <input type="number" min="0" disabled={isReadOnly} value={paymentForm.walletUsed} onChange={(e) => { setPaymentForm({ ...paymentForm, walletUsed: e.target.value }); markDirty(); }} className="console-input tabular" />
                  </div>
                  <div>
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Already Paid Cash/Online (₹)</label>
                    <input type="number" min="0" disabled={isReadOnly} value={paymentForm.alreadyPaid} onChange={(e) => { setPaymentForm({ ...paymentForm, alreadyPaid: e.target.value }); markDirty(); }} className="console-input tabular" />
                  </div>
                  <div>
                    <label className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                      <span>Manual Total Override</span>
                      <input
                        type="checkbox"
                        disabled={isReadOnly}
                        checked={paymentForm.manualTotalOverride}
                        onChange={(e) => {
                          const nextOn = e.target.checked;
                          const nextManual = String(billSummary.computedTotal);
                          setPaymentForm({
                            ...paymentForm,
                            manualTotalOverride: nextOn,
                            manualTotal: nextManual,
                            ...(nextOn && paymentForm.status === "completed"
                              ? { alreadyPaid: String(Math.max(0, round0(nextManual || 0))) }
                              : {}),
                          });
                          markDirty();
                        }}
                        className="accent-[var(--accent)]"
                      />
                    </label>
                    <input
                      type="number"
                      min="0"
                      disabled={isReadOnly || !paymentForm.manualTotalOverride}
                      value={paymentForm.manualTotalOverride ? paymentForm.manualTotal : billSummary.computedTotal}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setPaymentForm({
                          ...paymentForm,
                          manualTotal: nextVal,
                          ...(paymentForm.status === "completed"
                            ? { alreadyPaid: String(Math.max(0, round0(nextVal || 0))) }
                            : {}),
                        });
                        markDirty();
                      }}
                      className="console-input tabular"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Payment Ref / Transaction ID</label>
                    <input disabled={isReadOnly} value={paymentForm.paymentId} onChange={(e) => { setPaymentForm({ ...paymentForm, paymentId: e.target.value }); markDirty(); }} placeholder="UPI / PhonePe / Cash receipt reference" className="console-input font-mono text-[12px]" />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>Payment Notes</label>
                    <input disabled={isReadOnly} value={paymentForm.notes} onChange={(e) => { setPaymentForm({ ...paymentForm, notes: e.target.value }); markDirty(); }} placeholder="Optional reconciliation note" className="console-input text-[12px]" />
                  </div>
                </div>
              </section>
              </div>

              {/* Right Sticky Reconciliation Column (2-column desktop editor layout) */}
              <aside className="space-y-4 xl:sticky xl:top-16 xl:self-start">
                <div className="console-card overflow-hidden">
                  <div
                    className="console-hero-aura border-b px-5 py-4"
                    style={{ borderColor: "var(--border-hairline)" }}
                  >
                    <span className="text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                      Total Order Bill{paymentForm.manualTotalOverride ? " (Override)" : ""}
                    </span>
                    <div
                      className="font-display mt-1 text-[28px] font-bold leading-none tracking-[-0.03em]"
                      style={{ color: "var(--text-primary)" }}
                    >
                      <RollingNumber value={billSummary.totalBill} prefix="₹" formatINR decimals={0} />
                    </div>
                  </div>

                  <div className="space-y-2.5 p-5 text-[12.5px]">
                    <div className="flex justify-between" style={{ color: "var(--text-secondary)" }}>
                      <span>Per-Kg ({billSummary.totalServiceKg} kg)</span>
                      <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                        ₹{billSummary.kgSubtotal.toLocaleString("en-IN")}
                      </span>
                    </div>
                    <div className="flex justify-between" style={{ color: "var(--text-secondary)" }}>
                      <span>Per-Piece ({billSummary.totalServicePcs} pcs)</span>
                      <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                        ₹{billSummary.pieceSubtotal.toLocaleString("en-IN")}
                      </span>
                    </div>
                    <div className="flex justify-between" style={{ color: "var(--text-secondary)" }}>
                      <span>Delivery + Convenience</span>
                      <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                        + ₹{(billSummary.deliveryFee + billSummary.convenienceFee).toLocaleString("en-IN")}
                      </span>
                    </div>
                    <div className="flex justify-between" style={{ color: "var(--text-secondary)" }}>
                      <span>Discounts / Coupon</span>
                      <span className="tabular font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                        - ₹{billSummary.discount.toLocaleString("en-IN")}
                      </span>
                    </div>

                    <div className="border-t pt-2.5 space-y-2" style={{ borderColor: "var(--border-hairline)" }}>
                      <div className="flex justify-between" style={{ color: "var(--text-secondary)" }}>
                        <span>Less Wallet Used</span>
                        <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                          - ₹{billSummary.walletUsed.toLocaleString("en-IN")}
                        </span>
                      </div>
                      <div className="flex justify-between" style={{ color: "var(--text-secondary)" }}>
                        <span>Less Already Paid</span>
                        <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                          - ₹{billSummary.alreadyPaid.toLocaleString("en-IN")}
                        </span>
                      </div>
                    </div>

                    <div
                      className="mt-3 rounded-xl border px-4 py-3.5"
                      style={
                        billSummary.remainingDue > 0
                          ? {
                              backgroundColor: "var(--sem-amber-bg)",
                              borderColor: "var(--sem-amber-bd)",
                              color: "var(--sem-amber-fg)",
                            }
                          : billSummary.remainingDue < 0
                            ? {
                                backgroundColor: "var(--sem-violet-bg)",
                                borderColor: "var(--sem-violet-bd)",
                                color: "var(--sem-violet-fg)",
                              }
                            : {
                                backgroundColor: "var(--sem-emerald-bg)",
                                borderColor: "var(--sem-emerald-bd)",
                                color: "var(--sem-emerald-fg)",
                              }
                      }
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10.5px] font-semibold uppercase tracking-[0.05em]">
                          {billSummary.remainingDue > 0
                            ? "Remaining to Pay"
                            : billSummary.remainingDue < 0
                              ? "Overpaid / Refund"
                              : "Fully Paid"}
                        </span>
                        <span className="font-display tabular text-[22px] font-bold">
                          ₹{Math.abs(billSummary.remainingDue).toLocaleString("en-IN")}
                        </span>
                      </div>
                      <p className="mt-1 text-[11.5px] opacity-85">
                        {billSummary.remainingDue === 0
                          ? "Settled (₹0 remaining)."
                          : billSummary.remainingDue > 0
                            ? `Collect ₹${billSummary.remainingDue.toLocaleString("en-IN")} via ${paymentForm.method}.`
                            : `Customer overpaid by ₹${Math.abs(billSummary.remainingDue).toLocaleString("en-IN")}.`}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Quick Snapshot */}
                <div className="console-card p-4 space-y-2.5 text-[12px]">
                  <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                    Order Snapshot
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: "var(--text-secondary)" }}>Payment Status</span>
                    <StatusPill status={paymentForm.status} size="xs" />
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: "var(--text-secondary)" }}>Method</span>
                    <span className="font-semibold" style={{ color: "var(--text-primary)" }}>{paymentForm.method}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: "var(--text-secondary)" }}>Services Total</span>
                    <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                      {billSummary.totalServiceKg} kg · {billSummary.totalServicePcs} pcs
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span style={{ color: "var(--text-secondary)" }}>Bags Total</span>
                    <span className="tabular font-semibold" style={{ color: "var(--text-primary)" }}>
                      {bagTotals.count} bag(s) · {bagTotals.kg} kg · {bagTotals.pcs} pcs
                    </span>
                  </div>
                </div>
                {orderDoc?.id && <OrderEditHistory orderId={orderDoc.id} />}
              </aside>
              </div>
            </>
          )}
        </div>
        </StoreScopeGate>

        {/* Sticky Bottom Save Bar */}
        {orderDoc && orderForm && !isReadOnly && (
          <div
            className="fixed bottom-0 left-0 right-0 z-40 border-t px-4 py-3 backdrop-blur-md lg:left-[var(--admin-rail-w,212px)] lg:px-6"
            style={{
              backgroundColor: "var(--bg-topbar)",
              borderColor: "var(--border-hairline)",
              boxShadow: "var(--surface-sheen)",
            }}
          >
            <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-3">
              <div className="text-[12.5px]">
                {saveErr ? (
                  <span className="font-semibold" style={{ color: "var(--sem-rose-fg)" }}>{saveErr}</span>
                ) : (
                  <span className="tabular font-medium" style={{ color: "var(--text-secondary)" }}>
                    Bill: <b style={{ color: "var(--text-primary)" }}>₹{billSummary.totalBill.toLocaleString("en-IN")}</b> · Paid:{" "}
                    <b style={{ color: "var(--sem-emerald-fg)" }}>₹{(billSummary.walletUsed + billSummary.alreadyPaid).toLocaleString("en-IN")}</b> ·{" "}
                    {billSummary.remainingDue >= 0 ? "Remaining" : "Refund"}:{" "}
                    <b style={{ color: billSummary.remainingDue > 0 ? "var(--sem-amber-fg)" : "var(--sem-emerald-fg)" }}>
                      ₹{Math.abs(billSummary.remainingDue).toLocaleString("en-IN")}
                    </b>
                    {dirty ? (
                      <span
                        className="ml-2 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase"
                        style={{
                          backgroundColor: "var(--sem-amber-bg)",
                          color: "var(--sem-amber-fg)",
                        }}
                      >
                        Unsaved
                      </span>
                    ) : null}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {dirty && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => hydrateFormsFromDocs(orderDoc, verDoc, linkedBagDocs, orderForm.collection)}
                    className="console-btn-secondary py-2 px-4 text-[12px]"
                  >
                    Discard
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSaveAll}
                  className="console-btn-primary py-2 px-5 text-[12.5px]"
                >
                  {saving ? <FiLoader className="animate-spin" size={14} /> : <FiSave size={14} />}
                  {saving ? "Saving..." : "Save All Changes"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <RiderAssignModal
        open={assignModalOpen}
        order={orderDoc}
        riders={riders}
        riderLoads={riderLoads}
        dailyCap={dailyCap}
        onAssigned={({ rider }) => showToast(`Assigned to ${rider?.name || "rider"}.`)}
        onClose={() => setAssignModalOpen(false)}
      />

      <ManualEditConfirmModal
        open={Boolean(pendingSaveImpact)}
        impact={pendingSaveImpact}
        saving={saving}
        onCancel={() => setPendingSaveImpact(null)}
        onConfirm={() => {
          setPendingSaveImpact(null);
          executeSaveAll();
        }}
      />
    </div>
  );
}
