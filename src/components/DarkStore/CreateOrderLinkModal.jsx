import { loadPricesDocs } from "../../utils/livePrices";
import { ADMIN_CACHE_KEYS, ADMIN_SESSION_KEYS, getOrFetchCached, peekCached } from "../../utils/adminDataCache";
import { getWarmCollection } from "../../utils/sharedFirestoreCollections";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import {
  FiAlertCircle,
  FiAward,
  FiCheckCircle,
  FiCreditCard,
  FiPackage,
  FiPlus,
  FiRotateCcw,
  FiSearch,
  FiTrash2,
  FiTruck,
  FiUser,
  FiX,
} from "react-icons/fi";
import { db, functions } from "../../firebase";
import { ALL_AREA_NAMES, resolveActivatedArea } from "../../utils/puneAreas";
import OrderLocationPinPicker from "../Shared/OrderLocationPinPicker";
import { bagDisplayCode, bagIsInCirculation, parseBagCode, WORKFLOW_LANES } from "../../utils/darkStore";
import {
  buildCompactServiceBreakdown,
  buildOrderServiceBreakdownFromLines,
  reconcileExclusiveWashLines,
  washBucketFromHint,
} from "../../utils/orderBagDetails";
import { isPlaceholderPhone } from "../../utils/phoneUtils";
import { logStaffActivity } from "../../utils/staffActivityLog";

const DRAFT_KEY = "andes_admin_create_order_draft_v2";

const CHANNEL_OPTIONS = [
  { id: "walk_in", label: "Walk-in" },
  { id: "whatsapp", label: "WhatsApp" },
  { id: "phone_call", label: "Call" },
  { id: "online_missed", label: "App / Website" },
];

const INITIAL_STAGES = [
  { id: "reached laundry facility", label: "At Store (Intake)" },
  { id: "pending", label: "Pending Pickup" },
  { id: "ready for delivery", label: "Ready for Delivery" },
];

const CHANNEL_META = {
  walk_in: {
    source: "walk_in",
    leadSource: "walk_in",
    orderSource: "walk_in",
    orderChannel: "Outlet",
    selectionSource: "outlet",
    isWalkIn: true,
    missedOnlineRecovery: false,
    defaultHasPickup: false,
    reasonLabel: "Walk-in order created in Admin Portal",
  },
  online_missed: {
    source: "user_app",
    leadSource: "user_app",
    orderSource: "app_website",
    orderChannel: "App / Website",
    selectionSource: "app",
    isWalkIn: false,
    missedOnlineRecovery: true,
    defaultHasPickup: true,
    reasonLabel: "App / Website order created in Admin Portal",
  },
  phone_call: {
    source: "call",
    leadSource: "call",
    orderSource: "call",
    orderChannel: "Call",
    selectionSource: "call",
    isWalkIn: false,
    missedOnlineRecovery: false,
    defaultHasPickup: true,
    reasonLabel: "Phone call order created in Admin Portal",
  },
  whatsapp: {
    source: "whatsapp",
    leadSource: "whatsapp",
    orderSource: "whatsapp",
    orderChannel: "WhatsApp",
    selectionSource: "whatsapp",
    isWalkIn: false,
    missedOnlineRecovery: false,
    defaultHasPickup: true,
    reasonLabel: "WhatsApp order created in Admin Portal",
  },
};

const CORE_SERVICES = [
  { name: "Wash & Fold", group: "wash_fold", rate: 59, isKg: true },
  { name: "Wash & Iron", group: "wash_iron", rate: 89, isKg: true },
  { name: "Dry Cleaning", group: "dry_clean", rate: 49, isKg: false },
  { name: "Only Iron", group: "iron", rate: 10, isKg: false },
  { name: "Shoes & Bags", group: "shoes", rate: 199, isKg: false },
];

const PAYMENT_METHODS = [
  { id: "cod", label: "Doorstep Payment" },
  { id: "online", label: "Online (App / Website)" },
  { id: "cash", label: "Cash" },
];

const DELIVERY_SLOTS = [
  "10:00 - 12:00",
  "12:00 - 14:00",
  "14:00 - 16:00",
  "16:00 - 18:00",
  "18:00 - 22:00",
  "custom",
];

const DEFAULT_LINES = [];

const tomorrowStr = () => {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

function groupOfService(name) {
  const lower = String(name || "").toLowerCase();
  if (lower.includes("dry")) return "dry_clean";
  if (lower.includes("shoe") || lower.includes("sneaker") || lower.includes("bag")) return "shoes";
  if (lower.includes("wash") && lower.includes("iron")) return "wash_iron";
  if (lower.includes("iron") || lower.includes("steam")) return "iron";
  if (lower.includes("wash") || lower.includes("fold") || lower.includes("laundry")) return "wash_fold";
  return "other";
}

function laneForService(name, fallbackGroup = "") {
  const g = fallbackGroup || groupOfService(name);
  if (g === "dry_clean") return "dry_clean";
  if (g === "shoes") return "shoes";
  if (g === "wash_iron") return "wash_iron";
  if (g === "iron") return "iron_only";
  return "wash_fold";
}

function readDraft() {
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const p = JSON.parse(raw);
    return p && typeof p === "object" ? p : null;
  } catch {
    return null;
  }
}

function writeDraft(data) {
  try {
    window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(data));
  } catch {
    // ignore storage quota
  }
}

function clearDraftStorage() {
  try {
    window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // ignore
  }
}

function makeBagEntry(bagObj, serviceName = "Wash & Fold", serviceCustom = false) {
  const id = String(bagObj?.id || bagObj?.bagId || "").trim();
  const code = bagDisplayCode(bagObj) || id;
  const lane = laneForService(serviceName);
  return {
    bagId: id,
    bagCode: code,
    service: serviceName || "Wash & Fold",
    lane,
    slotId: String(bagObj?.slot_id || "").trim(),
    clothCount: "",
    serviceCustom: Boolean(serviceCustom),
  };
}

function activeWashGroupInLines(list = [], excludeIdx = -1) {
  for (let i = 0; i < list.length; i += 1) {
    if (i === excludeIdx) continue;
    const g = String(list[i]?.group || "");
    if (g === "wash_fold" || g === "wash_iron") return g;
  }
  return "";
}

function nextAvailableLineTemplate(currentLines = [], serviceOptions = CORE_SERVICES) {
  const pool = Array.isArray(serviceOptions) && serviceOptions.length > 0 ? serviceOptions : CORE_SERVICES;
  const next =
    pool.find((s) => !currentLines.some((l) => l.group === s.group)) ||
    pool[0];
  return { ...next, kg: "", qty: 0 };
}

function syncBagsWithOrderLines(nextLines = [], prevBags = []) {
  const activeWash = activeWashGroupInLines(nextLines);
  const primaryLine = activeWash
    ? nextLines.find((l) => l.group === activeWash)
    : nextLines.find((l) => l?.group) || nextLines[0];
  if (!primaryLine) return prevBags;
  const targetLane = laneForService(primaryLine.name, primaryLine.group);
  const targetSvc = primaryLine.name || (targetLane === "wash_iron" ? "Wash & Iron" : "Wash & Fold");
  return prevBags.map((b) => {
    if (!b.serviceCustom) {
      return {
        ...b,
        service: targetSvc,
        lane: targetLane,
      };
    }
    return b;
  });
}

let customerLookupCache = { ts: 0, items: null, promise: null };

async function loadCustomerSearchPool() {
  const now = Date.now();
  if (customerLookupCache.items && now - customerLookupCache.ts < 120000) {
    return customerLookupCache.items;
  }
  if (!customerLookupCache.promise) {
    customerLookupCache.promise = (async () => {
      try {
        const cachedSubs = peekCached(ADMIN_CACHE_KEYS.SUBSCRIBERS, {
          persistSession: true,
          sessionKey: ADMIN_SESSION_KEYS.SUBSCRIBERS,
        });
        const [usersSnap, subRes, ordersSnap] = await Promise.all([
          getDocs(query(collection(db, "users"), limit(400))).catch(() => null),
          cachedSubs
            ? Promise.resolve({ data: { subscribers: cachedSubs } })
            : httpsCallable(functions, "managerSubscribers")({ light: false }).catch(() => null),
          getDocs(query(collection(db, "cartdetails"), orderBy("createdAt", "desc"), limit(150))).catch(() => null),
        ]);

        const pool = new Map();
        const upsert = (key, data) => {
          if (!key) return;
          const prev = pool.get(key) || {};
          pool.set(key, {
            ...prev,
            ...data,
            hasActiveSub: Boolean(prev.hasActiveSub || data.hasActiveSub),
            subscriptionId: prev.subscriptionId || data.subscriptionId || "",
            subscriptionPlanId: prev.subscriptionPlanId || data.subscriptionPlanId || "",
            subscriptionPlanLabel: prev.subscriptionPlanLabel || data.subscriptionPlanLabel || "",
            subscriptionPlan: prev.subscriptionPlan || data.subscriptionPlan || null,
          });
        };

        (usersSnap?.docs || []).forEach((d) => {
          const u = d.data() || {};
          const plan = u.subscriptionPlan && typeof u.subscriptionPlan === "object" ? u.subscriptionPlan : null;
          const rawEmail = String(u.primaryEmail || u.email || "").trim();
          upsert(d.id, {
            uid: d.id,
            isRealUid: true,
            name: String(u.name || u.fullName || u.userName || u.displayName || "").trim(),
            phone: String(u.mobile || u.phone || u.phoneNumber || u.mobileNumber || "").trim(),
            email: rawEmail.toLowerCase().endsWith("@laundry.app") ? "" : rawEmail,
            address: String(u.defaultAddress || u.address || [u.room, u.society || u.hostel].filter(Boolean).join(", ") || "").trim(),
            hasActiveSub: Boolean(u.subscriptionActive),
            subscriptionId: String(u.subscriptionId || u.subscriptionPlanId || plan?.planId || plan?.id || "").trim(),
            subscriptionPlanId: String(u.subscriptionPlanId || plan?.planId || plan?.id || "").trim(),
            subscriptionPlanLabel: String(plan?.label || plan?.name || u.subscriptionPlanLabel || u.subscriptionPlanId || "").trim(),
            subscriptionPlan: plan,
          });
        });

        const subList = subRes?.data?.subscribers || [];
        subList.forEach((s) => {
          const uid = String(s.uid || s.userId || s.id || "").trim();
          if (!uid) return;
          const plan = s.subscriptionPlan && typeof s.subscriptionPlan === "object" ? s.subscriptionPlan : null;
          const rawAddr = Array.isArray(s.addresses) && s.addresses.length
            ? (typeof s.addresses[0] === "string" ? s.addresses[0] : s.addresses[0]?.address || "")
            : (s.defaultAddress || s.address || "");
          upsert(uid, {
            uid,
            isRealUid: true,
            name: String(s.name || s.userName || "").trim(),
            phone: String(s.mobile || s.phone || s.phoneNumber || "").trim(),
            email: String(s.email || s.primaryEmail || "").trim(),
            address: String(rawAddr || "").trim(),
            hasActiveSub: Boolean(s.subscriptionActive ?? s.active ?? true),
            subscriptionId: String(s.subscriptionId || s.subscriptionPlanId || s.planId || plan?.planId || "").trim(),
            subscriptionPlanId: String(s.subscriptionPlanId || s.planId || plan?.planId || "").trim(),
            subscriptionPlanLabel: String(s.planLabel || s.subscriptionPlanLabel || plan?.label || plan?.name || s.subscriptionPlanId || "").trim(),
            subscriptionPlan: plan || (s.subscriptionPlanId ? { planId: s.subscriptionPlanId, label: s.planLabel || s.subscriptionPlanId } : null),
          });
        });

        (ordersSnap?.docs || []).forEach((d) => {
          const o = d.data() || {};
          const uid = String(o.userId || "").trim();
          const name = String(o.userName || o.customerName || o.name || "").trim();
          const phone = String(o.userMobile || o.customerNumber || o.phoneNumber || "").trim();
          const addr = String(o.location?.address || o.location?.userEnteredAddress || o.address || "").trim();
          if (!name && !phone) return;
          const validPhone = phone && !isPlaceholderPhone(phone) ? phone : "";
          const key = uid || (validPhone ? `ord_${validPhone}` : `ord_${d.id}`);
          upsert(key, {
            uid: uid || key,
            isRealUid: Boolean(uid),
            name,
            phone,
            email: String(o.userEmail || o.email || "").trim(),
            address: addr,
            hasActiveSub: Boolean(o.subscriptionOrder || o.usesSubscription),
            subscriptionId: String(o.subscriptionId || o.subscriptionPlanId || "").trim(),
            subscriptionPlanId: String(o.subscriptionPlanId || "").trim(),
            subscriptionPlanLabel: String(o.subscriptionPlanLabel || o.subscriptionPlan?.label || "").trim(),
            subscriptionPlan: o.subscriptionPlan || null,
          });
        });

        const arr = [...pool.values()].sort((a, b) => Number(Boolean(b.hasActiveSub)) - Number(Boolean(a.hasActiveSub)));
        customerLookupCache.items = arr;
        customerLookupCache.ts = Date.now();
        return arr;
      } finally {
        customerLookupCache.promise = null;
      }
    })();
  }
  return customerLookupCache.promise;
}

export default function CreateOrderLinkModal({
  open = true,
  bags: passedBags = null,
  slots: passedSlots = null,
  user = null,
  initialBag = null,
  onClose,
  onSaved,
}) {
  const draft = useMemo(() => readDraft(), []);

  const [orderChannelType, setOrderChannelType] = useState(() => draft?.orderChannelType || "walk_in");
  const [initialOrderStatus, setInitialOrderStatus] = useState(() =>
    draft?.initialOrderStatus === "reached store" ? "reached laundry facility" : (draft?.initialOrderStatus || "reached laundry facility")
  );

  const [customerName, setCustomerName] = useState(() => draft?.customerName || "");
  const [customerPhone, setCustomerPhone] = useState(() => draft?.customerPhone || "");
  const [address, setAddress] = useState(() => draft?.address || "");
  const [areaZone, setAreaZone] = useState(() => draft?.areaZone || "");
  const [pinCoords, setPinCoords] = useState(null);
  const [showMapPin, setShowMapPin] = useState(false);
  const [hasAndesPass, setHasAndesPass] = useState(false);
  const [userId, setUserId] = useState(() => draft?.userId || "");

  const [subscriptionLinked, setSubscriptionLinked] = useState(() => Boolean(draft?.subscriptionLinked));
  const [subscriptionId, setSubscriptionId] = useState(() => draft?.subscriptionId || "");
  const [subscriptionPlanId, setSubscriptionPlanId] = useState(() => draft?.subscriptionPlanId || "");
  const [subscriptionPlanLabel, setSubscriptionPlanLabel] = useState(() => draft?.subscriptionPlanLabel || "");
  const [subscriptionPlan, setSubscriptionPlan] = useState(() => draft?.subscriptionPlan || null);
  const [passCovered, setPassCovered] = useState(() => Boolean(draft?.passCovered));

  const [custQuery, setCustQuery] = useState("");
  const [custPool, setCustPool] = useState([]);
  const [loadingCust, setLoadingCust] = useState(false);
  const [showCustList, setShowCustList] = useState(false);

  const [lines, setLines] = useState(() =>
    Array.isArray(draft?.lines) ? draft.lines : DEFAULT_LINES
  );
  const [customTotal, setCustomTotal] = useState(() => draft?.customTotal ?? "");

  const [deliverySelected, setDeliverySelected] = useState(true);
  const [dropDate, setDropDate] = useState(() => draft?.dropDate || tomorrowStr());
  const [dropSlot, setDropSlot] = useState(() =>
    DELIVERY_SLOTS.includes(draft?.dropSlot) ? draft.dropSlot : "18:00 - 22:00"
  );
  const [customExactTime, setCustomExactTime] = useState("16:30");
  const [autoCreateAccount, setAutoCreateAccount] = useState(true);
  const [walkInPhoneWarn, setWalkInPhoneWarn] = useState(false);
  const [assignedRiderId, setAssignedRiderId] = useState(() => draft?.assignedRiderId || "");
  const [riders, setRiders] = useState([]);

  const [paymentStatus, setPaymentStatus] = useState(() => draft?.paymentStatus || "pending");
  const [paymentMethod, setPaymentMethod] = useState(() =>
    PAYMENT_METHODS.some((m) => m.id === draft?.paymentMethod) ? draft.paymentMethod : "cod"
  );
  const [paymentNotes, setPaymentNotes] = useState(() => draft?.paymentNotes || "");

  const [rawBags, setRawBags] = useState(() => (Array.isArray(passedBags) ? passedBags : []));
  const [rawSlots, setRawSlots] = useState(() => (Array.isArray(passedSlots) ? passedSlots : []));
  const [loadingBags, setLoadingBags] = useState(!Array.isArray(passedBags));
  const [serviceOptions, setServiceOptions] = useState(CORE_SERVICES);

  const [selectedBags, setSelectedBags] = useState(() => {
    const saved = Array.isArray(draft?.selectedBags) ? draft.selectedBags : [];
    if (initialBag?.id && !saved.some((b) => b.bagId === initialBag.id)) {
      return [makeBagEntry(initialBag, draft?.lines?.[0]?.name || "Wash & Fold"), ...saved];
    }
    return saved;
  });
  const [bagScanInput, setBagScanInput] = useState("");
  const [bagPickerFilter, setBagPickerFilter] = useState("");
  const [bagFeedback, setBagFeedback] = useState(null);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    if (Array.isArray(passedBags)) {
      setRawBags(passedBags);
      setLoadingBags(false);
    }
    if (Array.isArray(passedSlots)) {
      setRawSlots(passedSlots);
    }
  }, [open, passedBags, passedSlots]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    // Load riders (reuse warm shared store or 3m cache)
    const warmRiders = getWarmCollection("riders");
    (warmRiders
      ? Promise.resolve(warmRiders)
      : getOrFetchCached(
          "col:riders",
          () => getDocs(query(collection(db, "riders"), limit(300))).then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))),
          { ttlMs: 3 * 60 * 1000 }
        )
    )
      .then((docs) => {
        if (!alive) return;
        const list = (docs || [])
          .filter((r) => !["ridermanager", "admin"].includes(String(r.role || "").toLowerCase()) && r.isActive !== false)
          .sort((a, b) => Number(Boolean(b.onDuty)) - Number(Boolean(a.onDuty)) || String(a.name || "").localeCompare(String(b.name || "")));
        setRiders(list);
      })
      .catch(() => {});

    // Load prices via shared 10m cache (live Firestore rates ALWAYS override fallback defaults!)
    loadPricesDocs()
      .then((docs) => {
        if (!alive) return;
        const byName = new Map(CORE_SERVICES.map((s) => [s.name.toLowerCase(), { ...s }]));
        (docs || []).forEach((p) => {
          const name = String(p.name || p.serviceName || p.id || "").trim();
          if (!name) return;
          const rate = Number(p.pricePerKg > 0 ? p.pricePerKg : p.price) || 0;
          const isKg = Number(p.pricePerKg) > 0 || String(p.unit || "").toLowerCase().includes("kg");
          const k = name.toLowerCase();
          if (byName.has(k)) {
            const cur = byName.get(k);
            byName.set(k, { ...cur, rate: rate > 0 ? rate : cur.rate, isKg });
          } else {
            byName.set(k, { name, group: groupOfService(name), rate, isKg });
          }
        });
        setServiceOptions([...byName.values()]);
      })
      .catch(() => {});

    // Load bags/slots when not supplied by parent (reuse warm shared stores or 3m cache)
    if (!Array.isArray(passedBags) || !Array.isArray(passedSlots)) {
      const warmBags = !Array.isArray(passedBags) ? getWarmCollection("jute_bags") : null;
      const warmSlots = !Array.isArray(passedSlots) ? getWarmCollection("dark_store_slots") : null;
      setLoadingBags(!(warmBags || Array.isArray(passedBags)) || !(warmSlots || Array.isArray(passedSlots)));
      Promise.all([
        !Array.isArray(passedBags)
          ? warmBags
            ? Promise.resolve(warmBags)
            : getOrFetchCached(
                "col:jute_bags",
                () => getDocs(collection(db, "jute_bags")).then((s) => s.docs.map((d) => ({ id: d.id, ...d.data() }))),
                { ttlMs: 3 * 60 * 1000 }
              ).catch(() => null)
          : Promise.resolve(null),
        !Array.isArray(passedSlots)
          ? warmSlots
            ? Promise.resolve(warmSlots)
            : getOrFetchCached(
                "col:dark_store_slots",
                () => getDocs(collection(db, "dark_store_slots")).then((s) => s.docs.map((d) => ({ slotId: d.id, ...d.data() }))),
                { ttlMs: 3 * 60 * 1000 }
              ).catch(() => null)
          : Promise.resolve(null),
      ])
        .then(([bList, sList]) => {
          if (!alive) return;
          if (bList) setRawBags(bList);
          if (sList) setRawSlots(sList);
        })
        .finally(() => {
          if (alive) setLoadingBags(false);
        });
    }

    return () => { alive = false; };
  }, [open]);

  useEffect(() => {
    if (!open || !initialBag?.id) return;
    setSelectedBags((prev) => {
      if (prev.some((b) => b.bagId === initialBag.id)) return prev;
      return [...prev, makeBagEntry(initialBag, lines[0]?.name || "Wash & Fold")];
    });
    setInitialOrderStatus("reached laundry facility");
  }, [open, initialBag?.id]);

  // Draft auto-save
  useEffect(() => {
    if (!open) return;
    writeDraft({
      orderChannelType,
      initialOrderStatus,
      customerName,
      customerPhone,
      address,
      userId,
      subscriptionLinked,
      subscriptionId,
      subscriptionPlanId,
      subscriptionPlanLabel,
      subscriptionPlan,
      passCovered,
      lines,
      customTotal,
      deliverySelected,
      dropDate,
      dropSlot,
      assignedRiderId,
      paymentStatus,
      paymentMethod,
      paymentNotes,
      selectedBags,
    });
  }, [
    open,
    orderChannelType,
    initialOrderStatus,
    customerName,
    customerPhone,
    address,
    userId,
    subscriptionLinked,
    subscriptionId,
    subscriptionPlanId,
    subscriptionPlanLabel,
    subscriptionPlan,
    passCovered,
    lines,
    customTotal,
    deliverySelected,
    dropDate,
    dropSlot,
    assignedRiderId,
    paymentStatus,
    paymentMethod,
    paymentNotes,
    selectedBags,
  ]);

  const ensureCustomerPoolLoaded = () => {
    if (custPool.length > 0 || loadingCust) return;
    setLoadingCust(true);
    loadCustomerSearchPool()
      .then((list) => setCustPool(list))
      .catch(() => {})
      .finally(() => setLoadingCust(false));
  };

  const filteredCustomers = useMemo(() => {
    const q = custQuery.trim().toLowerCase();
    const digits = q.replace(/\D/g, "");
    if (!q) return custPool.slice(0, 14);
    return custPool
      .filter((c) => {
        const hay = [c.name, c.phone, c.address, c.email, c.subscriptionId, c.subscriptionPlanId, c.subscriptionPlanLabel, c.uid]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        const phoneDigits = String(c.phone || "").replace(/\D/g, "");
        return hay.includes(q) || (digits.length >= 4 && phoneDigits.includes(digits));
      })
      .slice(0, 18);
  }, [custPool, custQuery]);

const _PLACEHOLDER_CUSTOMER_NAMES = new Set([
  "unknown", "unknown order", "unknown customer",
  "unnamed", "unnamed customer", "andes customer",
  "website customer", "regular customer", "customer",
  "walk-in", "walk in", "walk-in customer", "walkin",
  "user", "guest", "n/a", "na", "none", "null", "undefined",
]);
const validateCustomerName = (raw) => {
  const trimmed = String(raw ?? "").trim();
  if (trimmed.length < 2) return "Please enter a valid customer name (at least 2 characters).";
  if (/^[0-9\s\-_.,/#+()]+$/.test(trimmed)) return "Customer name cannot be only numbers or symbols.";
  if (_PLACEHOLDER_CUSTOMER_NAMES.has(trimmed.toLowerCase())) return "Please enter the customer's actual name, not a placeholder.";
  return null;
};

  const applyCustomer = (c) => {
    setCustomerName(!validateCustomerName(c.name) ? String(c.name).trim() : "");
    if (c.phone) setCustomerPhone(c.phone);
    if (c.address) setAddress(c.address);
    setUserId(c.isRealUid ? c.uid : "");
    if (c.hasActiveSub || c.subscriptionId || c.subscriptionPlanId) {
      setSubscriptionLinked(true);
      setSubscriptionId(c.subscriptionId || c.subscriptionPlanId || "");
      setSubscriptionPlanId(c.subscriptionPlanId || c.subscriptionId || "");
      setSubscriptionPlanLabel(c.subscriptionPlanLabel || c.subscriptionPlanId || "Active Subscription");
      setSubscriptionPlan(c.subscriptionPlan || null);
      setPassCovered(Boolean(c.hasActiveSub));
      if (c.hasActiveSub && customTotal === "") setCustomTotal("0");
    }
    setShowCustList(false);
    setCustQuery("");
  };

  const handleClearDraft = () => {
    clearDraftStorage();
    setOrderChannelType("walk_in");
    setInitialOrderStatus("reached store");
    setCustomerName("");
    setCustomerPhone("");
    setAddress("");
    setUserId("");
    setSubscriptionLinked(false);
    setSubscriptionId("");
    setSubscriptionPlanId("");
    setSubscriptionPlanLabel("");
    setSubscriptionPlan(null);
    setPassCovered(false);
    setLines(DEFAULT_LINES);
    setCustomTotal("");
    setDeliverySelected(true);
    setDropDate(tomorrowStr());
    setDropSlot(DELIVERY_SLOTS[0]);
    setAssignedRiderId("");
    setPaymentStatus("paid");
    setPaymentMethod("upi");
    setPaymentNotes("");
    setSelectedBags(initialBag?.id ? [makeBagEntry(initialBag, "Wash & Fold")] : []);
    setError("");
    setBagFeedback(null);
  };

  const freeBags = useMemo(() => {
    const picked = new Set(selectedBags.map((b) => b.bagId));
    return (rawBags || [])
      .filter((b) => !bagIsInCirculation(b) && !b.retired_legacy_bag && !picked.has(b.id))
      .sort((a, b) => bagDisplayCode(a).localeCompare(bagDisplayCode(b)));
  }, [rawBags, selectedBags]);

  const filteredFreeBags = useMemo(() => {
    const q = bagPickerFilter.trim().toLowerCase();
    if (!q) return freeBags;
    return freeBags.filter((b) => {
      const code = bagDisplayCode(b).toLowerCase();
      return code.includes(q) || String(b.id || "").toLowerCase().includes(q);
    });
  }, [freeBags, bagPickerFilter]);

  const availableSlots = useMemo(() => {
    return (rawSlots || [])
      .filter((s) => !s.excluded)
      .sort((a, b) => {
        const ua = Array.isArray(a.bagIds) ? a.bagIds.length : Number(a.usedUnits || 0);
        const ub = Array.isArray(b.bagIds) ? b.bagIds.length : Number(b.usedUnits || 0);
        if ((ua === 0) !== (ub === 0)) return ua === 0 ? -1 : 1;
        return String(a.slotId || "").localeCompare(String(b.slotId || ""));
      });
  }, [rawSlots]);

  const attachBag = (bagObj) => {
    if (!bagObj?.id) return;
    if (selectedBags.some((b) => b.bagId === bagObj.id)) {
      setBagFeedback({ tone: "info", text: `Bag ${bagDisplayCode(bagObj)} already attached.` });
      return;
    }
    const washLine = lines.find((l) => l.group === "wash_fold" || l.group === "wash_iron");
    const defaultSvc = String(washLine?.name || lines[0]?.name || "Wash & Fold").trim();
    setSelectedBags((prev) => [...prev, makeBagEntry(bagObj, defaultSvc, false)]);
    if (initialOrderStatus === "pending") setInitialOrderStatus("reached store");
    setBagScanInput("");
    setBagFeedback({ tone: "ok", text: `Attached Bag ${bagDisplayCode(bagObj)}.` });
  };

  const handleBagScanKeyDown = (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    e.stopPropagation();
    const rawVal = String(e.currentTarget.value || bagScanInput || "").trim();
    if (!rawVal) return;
    const parsed = parseBagCode(rawVal).replace(/\s+/g, "").toUpperCase();
    const match = (rawBags || []).find((b) =>
      [b.id, b.short_code, b.pending_short_code, ...(Array.isArray(b.legacy_ids) ? b.legacy_ids : [])]
        .filter(Boolean)
        .some((x) => String(x).replace(/\s+/g, "").toUpperCase() === parsed)
    );
    if (!match) {
      setBagFeedback({ tone: "err", text: `No jute bag matching "${parsed || rawVal}".` });
      return;
    }
    if (bagIsInCirculation(match)) {
      setBagFeedback({
        tone: "err",
        text: `Bag ${bagDisplayCode(match)} is in use (${match.current_customer_name || match.current_order_id}).`,
      });
      return;
    }
    attachBag(match);
  };

  const updateLine = (idx, field, val) => {
    setLines((prev) => {
      const next = prev.map((l, i) => {
        if (i !== idx) return l;
        const opt = field === "name" ? serviceOptions.find((o) => o.name.toLowerCase() === String(val).toLowerCase()) : null;
        const updated = { ...l, [field]: val };
        if (opt) {
          updated.group = opt.group;
          updated.rate = opt.rate;
        }
        return updated;
      });
      setSelectedBags((prevBags) => syncBagsWithOrderLines(next, prevBags));
      return next;
    });
  };

  const calculatedSubtotal = useMemo(() => {
    return Math.round(
      lines.reduce((sum, l) => {
        const kg = Number(l.kg) || 0;
        const qty = Number(l.qty) || 0;
        const rate = Number(l.rate) || 0;
        const isKg = l.group === "wash_fold" || l.group === "wash_iron";
        if (isKg) return sum + kg * (rate || 79);
        return sum + qty * rate;
      }, 0)
    );
  }, [lines]);

  const finalAmount = customTotal !== "" && !isNaN(Number(customTotal)) ? Number(customTotal) : calculatedSubtotal;
  const totalKg = Math.round(lines.reduce((s, l) => s + (Number(l.kg) || 0), 0) * 100) / 100;
  const totalClothes = lines.reduce((s, l) => s + (Number(l.qty) || 0), 0);

  const selectedRider = useMemo(() => riders.find((r) => r.id === assignedRiderId) || null, [riders, assignedRiderId]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");

    const trimmedName = customerName.trim();
    const nameErr = validateCustomerName(trimmedName);
    if (nameErr) {
      setError(nameErr);
      return;
    }

    const cleanPhone = customerPhone.replace(/\D/g, "");
    if (cleanPhone.length > 0 && cleanPhone.length < 10) {
      setError("Phone number should be 10+ digits (or leave it blank for walk-ins without phone).");
      return;
    }

    if (assignedRiderId && !address.trim()) {
      setError("Address is required when assigning a Delivery Rider.");
      return;
    }

    const hasPieces = lines.some((l) => Number(l.kg) > 0 || Number(l.qty) > 0)
      || selectedBags.some((b) => Number(b.clothCount) > 0);
    if (!hasPieces) {
      setError("Enter clothes count or weight for the order.");
      return;
    }

    if (orderChannelType === "walk_in" && !cleanPhone && !walkInPhoneWarn) {
      setWalkInPhoneWarn(true);
      setError("Ask the walk-in customer for their 10-digit mobile number so we can create or link their Andes account — or click Create again to save without phone.");
      return;
    }

    setSaving(true);
    try {
      const ch = CHANNEL_META[orderChannelType] || CHANNEL_META.walk_in;
      let resolvedUid = userId.trim();
      if (ch.isWalkIn && autoCreateAccount && !resolvedUid && cleanPhone.length >= 10) {
        try {
          const ensured = await httpsCallable(functions, "staffEnsureCustomerAccount")({
            name: trimmedName,
            phone: cleanPhone,
            address: address.trim(),
            area: areaZone || "",
            latitude: Number.isFinite(Number(pinCoords?.latitude)) ? Number(pinCoords.latitude) : null,
            longitude: Number.isFinite(Number(pinCoords?.longitude)) ? Number(pinCoords.longitude) : null,
          });
          if (ensured?.data?.uid) resolvedUid = String(ensured.data.uid);
        } catch (accErr) {
          console.warn("Walk-in account auto-create skipped:", accErr?.message || accErr);
        }
      }
      const orderId = ch.isWalkIn
        ? `walkin_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        : `manual_${ch.source}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
      const orderNum = Math.floor(100000 + Math.random() * 900000);
      const nowIso = new Date().toISOString();
      const actorEmail = user?.email || "admin";

      const resolvedStatus = initialOrderStatus === "reached store" ? "reached laundry facility" : (initialOrderStatus || (selectedBags.length > 0 || ch.isWalkIn ? "reached laundry facility" : "pending"));
      const rawCleanLines = lines.map((l) => {
        const isKgLine = l.group === "wash_fold" || l.group === "wash_iron" || Boolean(l.isKg);
        const parsedQty = Number(l.qty);
        return {
          name: l.name || "Service",
          group: l.group || "other",
          kg: Math.round((Number(l.kg) || 0) * 100) / 100,
          qty: Number.isFinite(parsedQty) && parsedQty >= 0 ? Math.round(parsedQty) : (isKgLine ? 0 : 1),
          rate: Number(l.rate) || 0,
        };
      });
      // Allow Wash & Fold and Wash & Iron together on the same order.
      const cleanLines = rawCleanLines;

      const perKgDetails = {};
      const serviceItems = cleanLines.map((l) => {
        if (l.group === "wash_fold" || l.group === "wash_iron") {
          perKgDetails[l.name] = { weight: l.kg, count: l.qty };
        }
        return {
          service: l.name,
          serviceName: l.name,
          name: l.name,
          quantity: l.qty,
          pieces: l.qty,
          weight: l.kg,
          price: l.rate,
        };
      });

      const activeWashSet = new Set();
      cleanLines.forEach((l) => {
        const wb = washBucketFromHint(l.group || l.name);
        if (wb) activeWashSet.add(wb);
      });
      const singleWashBucket = activeWashSet.size === 1 ? [...activeWashSet][0] : "";
      const activeWashLine = cleanLines.find((l) => l.group === "wash_fold" || l.group === "wash_iron");
      const primaryService = activeWashLine?.name || cleanLines[0]?.name || "Wash & Fold";
      const primaryLane = laneForService(primaryService, activeWashLine?.group || cleanLines[0]?.group);
      const compactBreakdown = buildCompactServiceBreakdown(
        buildOrderServiceBreakdownFromLines(
          cleanLines.map((l) => ({ ...l, label: l.name })),
          {
            fallbackBucket:
              primaryLane === "dry_clean"
                ? "dry_clean"
                : primaryLane === "iron_only"
                  ? "only_iron"
                  : primaryLane === "wash_iron"
                    ? "wash_and_iron"
                    : "wash_and_fold",
            totalPieces: totalClothes,
            weightKg: totalKg,
            preferredWash: singleWashBucket,
          }
        )
      );
      const syncedSubmitBags = syncBagsWithOrderLines(cleanLines, selectedBags);
      const linkedBagEntries = syncedSubmitBags.map((sb) => {
        const parsedCount = sb.clothCount !== "" && sb.clothCount !== null && sb.clothCount !== undefined
          ? Math.max(0, Math.round(Number(sb.clothCount) || 0))
          : (syncedSubmitBags.length === 1 && totalClothes > 0 ? totalClothes : null);
        const bagLane = String(sb.lane || primaryLane).trim();
        const bagSvc = String(sb.service || primaryService).trim();
        const normSlot = String(sb.slotId || "").trim().toUpperCase();
        return {
          bagId: sb.bagId,
          bag_id: sb.bagId,
          bagCode: sb.bagCode || sb.bagId,
          service: bagSvc,
          lane: bagLane,
          slotId: normSlot || null,
          prevSlotId: String(sb.prevSlotId || "").trim().toUpperCase() || null,
          clothCount: parsedCount,
          linkedAt: nowIso,
        };
      });

      const isSubLinked = Boolean(subscriptionLinked || subscriptionId.trim() || subscriptionPlanId.trim());
      const resolvedSubId = subscriptionId.trim() || subscriptionPlanId.trim();
      const resolvedPlanId = subscriptionPlanId.trim() || subscriptionId.trim();
      const resolvedPlanLabel = subscriptionPlanLabel.trim() || resolvedPlanId;
      const defaultAddr = address.trim() || (ch.isWalkIn ? "Store Walk-in" : "");
      const isPaid = paymentStatus === "paid";

      const cartPayload = {
        id: orderId,
        globalOrderNumber: orderNum,
        ...(resolvedUid ? { userId: resolvedUid } : {}),
        userName: trimmedName,
        customerName: trimmedName,
        name: trimmedName,
        userMobile: cleanPhone,
        customerNumber: cleanPhone,
        phoneNumber: cleanPhone,
        noPhoneRecorded: !cleanPhone,
        location: {
          address: defaultAddr,
          userEnteredAddress: defaultAddr,
          selectionSource: pinCoords?.selectionSource || ch.selectionSource,
          ...(pinCoords?.latitude ? { latitude: pinCoords.latitude, longitude: pinCoords.longitude, isManual: true } : {}),
        },
        address: defaultAddr,
        ...(areaZone ? { area: areaZone, areaKey: areaZone, areaZone } : {}),
        ...(paymentNotes.trim() ? { notes: paymentNotes.trim(), specialInstructions: paymentNotes.trim(), paymentNotes: paymentNotes.trim() } : {}),
        ...(hasAndesPass ? { passApplied: true, andesPassApplied: true } : {}),
        leadSource: ch.leadSource,
        orderSource: ch.orderSource,
        orderChannel: ch.orderChannel,
        source: ch.source,
        channel: ch.source,
        isInstant: false,
        services: serviceItems,
        service: primaryService,
        perKgDetails,
        service_breakdown: compactBreakdown,
        clothesCount: totalClothes,
        clothes: totalClothes,
        totalPieces: totalClothes,
        clothesWeightKg: totalKg,
        internalWeightKg: totalKg,
        riderRecordedWeightKg: totalKg,
        weight: totalKg,
        totalCost: finalAmount,
        totalAmount: finalAmount,
        amount: finalAmount,
        finalAmount: finalAmount,
        originalTotalCost: finalAmount,
        breakdownReady: true,
        servicesConfirmed: true,
        pickupDate: today,
        scheduledPickupDate: today,
        orderDate: today,
        createdAt: serverTimestamp(),
        orderTimestamp: Date.now(),
        updatedAt: serverTimestamp(),
        paymentStatus: isPaid ? "completed" : "pending",
        paymentMethod,
        paymentMethodOnDelivery: paymentMethod,
        paymentDoneOnDelivery: isPaid,
        hasPickup: resolvedStatus === "pending" && ch.defaultHasPickup,
        isWalkIn: ch.isWalkIn,
        missedOnlineRecovery: ch.missedOnlineRecovery,
        deliverySelected: Boolean(deliverySelected),
        status: resolvedStatus,
        createdManuallyAt: nowIso,
        createdManuallyBy: actorEmail,
        ...(isSubLinked ? {
          subscriptionOrder: true,
          usesSubscription: true,
          isSubscriptionOrder: true,
          ...(resolvedSubId ? { subscriptionId: resolvedSubId } : {}),
          ...(resolvedPlanId ? { subscriptionPlanId: resolvedPlanId } : {}),
          ...(resolvedPlanLabel ? { subscriptionPlanLabel: resolvedPlanLabel } : {}),
          ...(subscriptionPlan ? { subscriptionPlan } : {}),
          passCovered: Boolean(passCovered),
        } : {}),
        ...(linkedBagEntries.length > 0 ? {
          juteBagIds: linkedBagEntries.map((b) => b.bagId),
          bags: linkedBagEntries,
          bagFlow: "per-order-v2",
        } : {}),
        ...(deliverySelected ? {
          dropDate,
          dropDay: dropDate,
          dropSlot: dropSlot === "custom" ? (customExactTime || "16:30") : dropSlot,
          deliveryTime: dropSlot === "custom" ? (customExactTime || "16:30") : dropSlot,
          ...(ch.isWalkIn ? { walkInRequestedTime: dropSlot === "custom" ? (customExactTime || "16:30") : dropSlot } : {}),
        } : {}),
        riderId: null,
        riderName: null,
        pickupRiderId: null,
        deliveryRiderId: null,
        needsManualAssignment: false,
      };

      // Pre-read chosen slots + any prior slots (incl. CR1/CR2) for safe capacity checks & detachment
      const bagSnaps = await Promise.all(
        linkedBagEntries.map((lb) => getDoc(doc(db, "jute_bags", lb.bagId)).catch(() => null))
      );
      const prevSlotByBag = {};
      bagSnaps.forEach((bs, idx) => {
        const sid = String(bs?.exists() ? bs.data()?.slot_id || "" : "").trim().toUpperCase();
        if (sid) prevSlotByBag[linkedBagEntries[idx].bagId] = sid;
      });
      const allSlotsToRead = [
        ...new Set([
          ...linkedBagEntries.map((b) => b.slotId).filter(Boolean),
          ...Object.values(prevSlotByBag),
        ]),
      ];
      const slotMap = {};
      if (allSlotsToRead.length > 0) {
        const sSnaps = await Promise.all(allSlotsToRead.map((sid) => getDoc(doc(db, "dark_store_slots", sid)).catch(() => null)));
        sSnaps.forEach((s) => { if (s?.exists()) slotMap[s.id] = s.data() || {}; });
      }
      // Enforce 3/3 non-crate slot cap across existing + newly added bags
      const projectedAddedBySlot = {};
      for (const lb of linkedBagEntries) {
        if (!lb.slotId || lb.slotId === "CR1" || lb.slotId === "CR2") continue;
        if (!projectedAddedBySlot[lb.slotId]) projectedAddedBySlot[lb.slotId] = new Set();
        projectedAddedBySlot[lb.slotId].add(lb.bagId);
      }
      for (const [sid, addedSet] of Object.entries(projectedAddedBySlot)) {
        const existing = Array.isArray(slotMap[sid]?.bagIds) ? slotMap[sid].bagIds : [];
        const merged = new Set([...existing, ...addedSet]);
        if (merged.size > 3) {
          setError(`Slot ${sid} would exceed capacity (${merged.size}/3 bags). Pick another slot.`);
          setSaving(false);
          return;
        }
      }

      const batch = writeBatch(db);
      batch.set(doc(db, "cartdetails", orderId), cartPayload);

      const bagStageOnLink = resolvedStatus === "ready for delivery" ? "ready_for_dispatch" : "at_store_intake";
      const isSingleBag = linkedBagEntries.length === 1;
      const slotAdded = {};
      const slotRemoved = {};
      linkedBagEntries.forEach((lb) => {
        const prevSlot = prevSlotByBag[lb.bagId] || "";
        if (prevSlot && prevSlot !== lb.slotId) {
          if (!slotRemoved[prevSlot]) slotRemoved[prevSlot] = [];
          slotRemoved[prevSlot].push(lb.bagId);
        }
        batch.set(
          doc(db, "jute_bags", lb.bagId),
          {
            status: "at_store",
            bag_stage: bagStageOnLink,
            assigned_at: serverTimestamp(),
            assigned_by: actorEmail,
            current_order_id: orderId,
            current_collection: "cartdetails",
            order_global_number: orderNum,
            current_customer_name: trimmedName,
            current_customer_phone: cleanPhone || null,
            area_zone: defaultAddr || "",
            current_service: lb.service,
            service_lane: lb.lane,
            slot_id: lb.slotId || null,
            is_store_pickup: Boolean(ch.isWalkIn && !deliverySelected),
            cloth_count: lb.clothCount,
            cloth_count_verified: lb.clothCount,
            verified_cloth_count: lb.clothCount,
            order_total_pieces: totalClothes,
            order_total_kg: totalKg,
            ...(isSingleBag ? { weight_kg: totalKg } : {}),
            service_breakdown: compactBreakdown,
            order_source: ch.source,
            subscription_order: isSubLinked,
            awaiting_crate_return: false,
            conflict_flag: false,
            conflict_status: null,
            conflict_order_id: null,
            conflict_reason: null,
            priority_pinned: false,
            priority_pin_note: "",
            assigned_worker_id: null,
            assigned_worker_name: null,
            delivery_rack_override: null,
            bag_notes: [],
            latest_bag_note: null,
            updated_at: serverTimestamp(),
            updated_by: actorEmail,
          },
          { merge: true }
        );
        if (lb.slotId) {
          if (!slotAdded[lb.slotId]) slotAdded[lb.slotId] = [];
          slotAdded[lb.slotId].push(lb.bagId);
        }
      });

      const allDirtySlots = new Set([...Object.keys(slotRemoved), ...Object.keys(slotAdded)]);
      allDirtySlots.forEach((sid) => {
        const curIds = Array.isArray(slotMap[sid]?.bagIds) ? slotMap[sid].bagIds : [];
        const remSet = new Set(slotRemoved[sid] || []);
        const nextIds = [...new Set([...curIds.filter((id) => !remSet.has(id)), ...(slotAdded[sid] || [])])];
        batch.set(
          doc(db, "dark_store_slots", sid),
          {
            slotId: sid,
            bagIds: nextIds,
            usedUnits: nextIds.length,
            ...(sid === "CR1" || sid === "CR2" ? { isCrate: true, capacity: 25 } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      });

      await batch.commit();

      if (!ch.isWalkIn && deliverySelected && selectedRider?.id) {
        const leg = resolvedStatus === "ready for delivery" ? "delivery" : "pickup";
        await httpsCallable(functions, "adminAssignOrder")({
          orderId,
          riderId: selectedRider.id,
          leg,
          collection: "cartdetails",
          reason: "Assigned during manual order creation",
        }).catch((err) => console.warn("post-create rider assign failed:", err));
      }

      // Write managerVerifications so Manager Dashboard sees verified record immediately
      setDoc(
        doc(db, "managerVerifications", orderId),
        {
          source: "b2c",
          orderId,
          pickupDate: today,
          customer: trimmedName,
          status: "verified",
          lines: cleanLines,
          kg: totalKg,
          clothes: totalClothes,
          service_breakdown: compactBreakdown,
          leadSource: ch.leadSource,
          orderChannel: ch.orderChannel,
          isWalkIn: ch.isWalkIn,
          ...(isSubLinked ? { subscriptionOrder: true, subscriptionId: resolvedSubId, subscriptionPlanId: resolvedPlanId } : {}),
          verifiedAt: serverTimestamp(),
          verifiedBy: actorEmail,
          payment: {
            status: paymentStatus,
            method: paymentMethod,
            amount: finalAmount,
            notes: paymentNotes.trim() || ch.reasonLabel,
            updatedAt: nowIso,
            updatedBy: actorEmail,
          },
          history: [{
            action: "create",
            at: nowIso,
            by: actorEmail,
            reason: `${ch.reasonLabel}${linkedBagEntries.length ? ` · Linked bags: ${linkedBagEntries.map((b) => b.bagCode).join(", ")}` : ""}`,
          }],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: actorEmail,
        },
        { merge: true }
      ).catch(() => {});

      // Audit logs
      if (linkedBagEntries.length > 0) {
        Promise.all(
          linkedBagEntries.map((lb) =>
            addDoc(collection(db, "bag_assignment_history"), {
              event: "create_and_link_order",
              action: "create_and_link_order",
              bag_id: lb.bagId,
              bag_code: lb.bagCode,
              order_id: orderId,
              order_number: String(orderNum),
              customer_name: trimmedName,
              slot_id: lb.slotId || null,
              service_lane: lb.lane,
              service: lb.service,
              cloth_count: lb.clothCount,
              order_channel: ch.source,
              by: actorEmail,
              actor_id: actorEmail,
              portal: "b2b",
              at: serverTimestamp(),
              timestamp: serverTimestamp(),
            }).catch(() => {})
          )
        ).catch(() => {});
      }

      logStaffActivity({
        action: "create_manual_order",
        portal: "b2b",
        role: user?.role || "",
        emailOverride: actorEmail,
        nameOverride: user?.name || "",
        uidOverride: user?.uid || "",
        details: `Created ${ch.orderChannel} Order #${orderNum} (${trimmedName})${isSubLinked ? ` [Sub: ${resolvedSubId || resolvedPlanId}]` : ""}${linkedBagEntries.length ? ` · Linked bags: ${linkedBagEntries.map((b) => b.bagCode).join(", ")}` : ""}`,
      });

      clearDraftStorage();
      const summary = `Created ${ch.orderChannel} Order #${orderNum} (${trimmedName})${linkedBagEntries.length ? ` · Linked ${linkedBagEntries.map((b) => b.bagCode).join(", ")}` : ""}`;
      onSaved?.(summary, { id: orderId, globalOrderNumber: orderNum, linkedBags: linkedBagEntries });
      onClose?.();
    } catch (err) {
      setError(err?.message || "Could not create order.");
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-sm"
      onMouseDown={(e) => e.stopPropagation()}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Create and Link Order"
        onSubmit={handleSubmit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target?.tagName === "INPUT") {
            e.preventDefault();
          }
        }}
        className="max-h-[92vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border p-5 console-scroll"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-2.5 text-[var(--accent-ink)]">
              <FiPackage size={18} />
            </span>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                {selectedBags.length > 0
                  ? `Create & Link ${selectedBags.length} Bag${selectedBags.length > 1 ? "s" : ""}`
                  : "Create Order"}
              </h2>
              <p className="text-xs text-slate-500">
                Walk-in, Missed Online, Phone Call, or WhatsApp — creates order &amp; links bags to Store Floor in one step.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {(customerName || customerPhone || address || paymentNotes || selectedBags.length > 0 || subscriptionLinked) && (
              <button
                type="button"
                onClick={handleClearDraft}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-bold text-slate-600 hover:bg-slate-100"
              >
                <FiRotateCcw size={11} /> Clear
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            >
              <FiX size={18} />
            </button>
          </div>
        </div>

        {/* Order Source & Stage */}
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
          <div>
            <span className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-600 mb-1.5">
              Order Source *
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CHANNEL_OPTIONS.map((opt) => {
                const active = orderChannelType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setOrderChannelType(opt.id);
                      setWalkInPhoneWarn(false);
                      if (opt.id === "walk_in") {
                        setInitialOrderStatus("reached laundry facility");
                        setAssignedRiderId("");
                      } else if (selectedBags.length === 0) setInitialOrderStatus("pending");
                    }}
                    className="console-btn-secondary rounded-xl p-2 text-left justify-start"
                    style={active ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent-ink)" } : undefined}
                  >
                    <div className="text-xs font-semibold">{opt.label}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <span className="block text-[11px] font-extrabold uppercase tracking-wider text-slate-600 mb-1.5">
              Initial Order Stage
            </span>
            <div className="grid grid-cols-3 gap-2">
              {INITIAL_STAGES.map((st) => {
                const active = initialOrderStatus === st.id;
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => setInitialOrderStatus(st.id)}
                    className="console-btn-secondary rounded-lg px-2.5 py-1.5 text-xs justify-center"
                    style={active ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent-ink)" } : undefined}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Customer & Subscription Search */}
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
              <FiUser size={13} /> Customer &amp; Subscription Backlink
            </h3>
            <span className="text-[11px] font-semibold text-slate-400">
              {orderChannelType === "walk_in" ? "Ask for full name + 10-digit phone" : "Phone optional"}
            </span>
          </div>

          {orderChannelType === "walk_in" && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/80 p-2.5 text-[11.5px] text-blue-950 space-y-1.5">
              <p className="font-bold">
                Ask the walk-in customer for their full name and 10-digit mobile number — we will link or create their Andes account automatically.
              </p>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-semibold">
                <input
                  type="checkbox"
                  checked={autoCreateAccount}
                  onChange={(e) => setAutoCreateAccount(e.target.checked)}
                />
                Auto-create Andes customer account (if phone not registered)
              </label>
            </div>
          )}

          {/* Search box */}
          <div className="relative">
            <FiSearch size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-emerald-700" />
            <input
              value={custQuery}
              onFocus={() => {
                ensureCustomerPoolLoaded();
                setShowCustList(true);
              }}
              onChange={(e) => {
                ensureCustomerPoolLoaded();
                setCustQuery(e.target.value);
                setShowCustList(true);
              }}
              placeholder="Search existing customer or subscriber (Name, Phone, Address, Sub ID)..."
              className="w-full rounded-xl border border-emerald-200 bg-slate-50 py-2 pl-8 pr-16 text-xs font-semibold text-slate-900 outline-none focus:border-emerald-600 focus:bg-white"
            />
            {showCustList && (
              <button
                type="button"
                onClick={() => setShowCustList(false)}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md bg-slate-200 px-2 py-0.5 text-[10px] font-bold text-slate-700"
              >
                Close
              </button>
            )}
          </div>

          {showCustList && (
            <div className="max-h-48 overflow-y-auto rounded-xl border border-emerald-200 bg-white shadow-lg divide-y divide-slate-100">
              {loadingCust ? (
                <div className="p-3 text-xs text-slate-500">Loading customers &amp; subscriptions...</div>
              ) : filteredCustomers.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">No saved match. Fill fields below directly.</div>
              ) : (
                filteredCustomers.map((c, i) => (
                  <button
                    key={`${c.uid}_${i}`}
                    type="button"
                    onClick={() => applyCustomer(c)}
                    className="flex w-full items-start justify-between gap-2 px-3 py-2 text-left hover:bg-emerald-50/70"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900">
                        {c.name || "Unnamed"}{" "}
                        <span className="font-semibold text-slate-500">{c.phone || "(No phone)"}</span>
                      </div>
                      {c.address && <div className="truncate text-[11px] text-slate-500">{c.address}</div>}
                    </div>
                    {c.hasActiveSub && (
                      <span className="shrink-0 rounded-md border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10px] font-extrabold text-indigo-800">
                        SUB · {c.subscriptionPlanLabel || c.subscriptionPlanId || "ACTIVE"}
                      </span>
                    )}
                  </button>
                ))
              )}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">Customer Name *</label>
              <input
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder="e.g. Rahul Sharma"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold outline-none focus:border-emerald-600"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 mb-1">
                Phone Number <span className="font-normal text-slate-400">(Optional)</span>
              </label>
              <input
                type="tel"
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
                placeholder="Leave blank if known by name/address"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold outline-none focus:border-emerald-600"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-600 mb-1">
              Address / Landmark
            </label>
            <input
              value={address}
              onChange={(e) => {
                setAddress(e.target.value);
                const det = resolveActivatedArea({ text: e.target.value, allowStoreHqFallback: false });
                if (det && !areaZone) setAreaZone(det);
              }}
              placeholder="e.g. Flat 302, Blue Ridge Society, Hinjawadi"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold outline-none focus:border-emerald-600"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select
                value={areaZone}
                onChange={(e) => setAreaZone(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700"
              >
                <option value="">Auto-detect / Select Area</option>
                {ALL_AREA_NAMES.map((a) => <option key={a} value={a}>{a}</option>)}
              </select>
              <button
                type="button"
                onClick={() => setShowMapPin((v) => !v)}
                className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100"
              >
                {pinCoords?.latitude ? `Pin set (${pinCoords.latitude.toFixed(4)}, ${pinCoords.longitude.toFixed(4)})` : showMapPin ? "Hide Map Pin" : "Pick Map Pin"}
              </button>
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                <input type="checkbox" checked={hasAndesPass} onChange={(e) => setHasAndesPass(e.target.checked)} />
                Andes Pass
              </label>
            </div>
            {showMapPin && (
              <div className="mt-2">
                <OrderLocationPinPicker
                  latitude={pinCoords?.latitude ?? null}
                  longitude={pinCoords?.longitude ?? null}
                  addressText={address}
                  onChange={(pt) => {
                    setPinCoords(pt);
                    if (pt?.area) setAreaZone(pt.area);
                  }}
                />
              </div>
            )}
          </div>

          {/* Subscription Backlink Box */}
          <div className={`rounded-xl border p-3 ${subscriptionLinked ? "border-indigo-300 bg-indigo-50/70" : "border-slate-200 bg-slate-50"}`}>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-indigo-950">
                <FiAward size={14} className="text-indigo-700" /> Backlink Customer Subscription
              </div>
              <button
                type="button"
                onClick={() => {
                  const next = !subscriptionLinked;
                  setSubscriptionLinked(next);
                  if (next && customTotal === "") setCustomTotal("0");
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold ${
                  subscriptionLinked
                    ? "bg-indigo-700 text-white"
                    : "border border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-50"
                }`}
              >
                {subscriptionLinked ? "Linked ON" : "+ Link Sub"}
              </button>
            </div>
            {subscriptionLinked && (
              <div className="mt-2.5 space-y-2">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label className="block text-[10px] font-bold text-indigo-900 mb-1">Subscription / Plan ID</label>
                    <input
                      value={subscriptionId}
                      onChange={(e) => {
                        setSubscriptionId(e.target.value);
                        if (!subscriptionPlanId) setSubscriptionPlanId(e.target.value);
                      }}
                      placeholder="e.g. plan_andes_pass_20kg"
                      className="w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-bold text-indigo-900 mb-1">Plan Label</label>
                    <input
                      value={subscriptionPlanLabel}
                      onChange={(e) => setSubscriptionPlanLabel(e.target.value)}
                      placeholder="e.g. Andes Pass 20 KG"
                      className="w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                    />
                  </div>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] font-bold text-indigo-950">
                  <input
                    type="checkbox"
                    checked={passCovered}
                    onChange={(e) => {
                      setPassCovered(e.target.checked);
                      if (e.target.checked && customTotal === "") setCustomTotal("0");
                    }}
                  />
                  Covered under active subscription (₹0 pass billing unless custom amount entered)
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Link Jute Bag(s) Now */}
        <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-emerald-950">
              <FiPackage size={13} /> Link Jute Bag(s) Now
            </h3>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10.5px] font-extrabold text-emerald-900">
              {loadingBags ? "Loading..." : `${freeBags.length} Free Bags`}
            </span>
          </div>

          <div className="relative">
            <FiSearch size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-emerald-700" />
            <input
              value={bagScanInput}
              onChange={(e) => {
                setBagScanInput(e.target.value);
                setBagPickerFilter(e.target.value);
                setBagFeedback(null);
              }}
              onKeyDown={handleBagScanKeyDown}
              placeholder="Scan bag QR or type code (e.g. XQN2) + Enter..."
              className="w-full rounded-xl border-2 border-emerald-200 bg-white py-2 pl-8 pr-24 font-mono text-xs font-bold text-slate-900 outline-none focus:border-emerald-600"
            />
            <span className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md bg-emerald-100 px-1.5 py-0.5 text-[9.5px] font-extrabold text-emerald-900">
              Scanner Ready
            </span>
          </div>

          {bagFeedback && (
            <div
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold ${
                bagFeedback.tone === "err"
                  ? "border-rose-200 bg-rose-50 text-rose-800"
                  : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              {bagFeedback.text}
            </div>
          )}

          <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-slate-200 bg-white p-2">
            {filteredFreeBags.length === 0 ? (
              <span className="text-[11px] text-slate-500">{loadingBags ? "Loading free bags..." : "No matching free bags."}</span>
            ) : (
              filteredFreeBags.slice(0, 30).map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => attachBag(b)}
                  className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 font-mono text-xs font-extrabold text-[var(--accent-ink)] hover:opacity-85"
                >
                  + {bagDisplayCode(b)}
                </button>
              ))
            )}
          </div>

          {selectedBags.map((sb, idx) => (
            <div key={sb.bagId} className="space-y-2 rounded-xl border-2 border-emerald-300 bg-white p-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 font-mono text-xs font-black text-[var(--accent-ink)]">
                    {sb.bagCode}
                  </span>
                  <span className="text-xs font-bold text-slate-700">Linked Bag #{idx + 1}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBags((prev) => prev.filter((x) => x.bagId !== sb.bagId))}
                  className="rounded-md bg-slate-100 p-1 text-slate-500 hover:bg-rose-50 hover:text-rose-700"
                >
                  <FiX size={13} />
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Bag Service</label>
                  <input
                    value={sb.service}
                    onChange={(e) => {
                      const val = e.target.value;
                      const inferredLane = laneForService(val);
                      setSelectedBags((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, service: val, lane: inferredLane, serviceCustom: true } : x))
                      );
                    }}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Workflow Lane</label>
                  <select
                    value={sb.lane}
                    onChange={(e) => {
                      const nextLane = e.target.value;
                      const laneObj = WORKFLOW_LANES.find((l) => l.id === nextLane);
                      const isWashLane = nextLane === "wash_fold" || nextLane === "wash_iron";
                      const opt = serviceOptions.find((o) => o.group === nextLane);
                      setSelectedBags((prev) =>
                        prev.map((x, i) => {
                          if (i === idx) {
                            return {
                              ...x,
                              lane: nextLane,
                              service: laneObj?.label || x.service,
                              serviceCustom: true,
                            };
                          }
                          const otherWb = washBucketFromHint(x.lane || x.service);
                          const nextWb = washBucketFromHint(nextLane);
                          if (isWashLane && otherWb && nextWb && otherWb !== nextWb) {
                            return {
                              ...x,
                              lane: nextLane,
                              service: laneObj?.label || x.service,
                            };
                          }
                          return x;
                        })
                      );
                      if (isWashLane) {
                        setLines((prevLines) =>
                          prevLines.map((l) =>
                            l.group === "wash_fold" || l.group === "wash_iron"
                              ? {
                                  ...l,
                                  group: nextLane,
                                  name: opt?.name || laneObj?.label || l.name,
                                  rate: opt?.rate ?? l.rate,
                                }
                              : l
                          )
                        );
                      }
                    }}
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold"
                  >
                    {WORKFLOW_LANES.map((ln) => (
                      <option key={ln.id} value={ln.id}>{ln.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Rack (Optional)</label>
                  <select
                    value={sb.slotId}
                    onChange={(e) =>
                      setSelectedBags((prev) => prev.map((x, i) => (i === idx ? { ...x, slotId: e.target.value } : x)))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold"
                  >
                    <option value="">Store Intake (No rack yet)</option>
                    {availableSlots.map((sl) => {
                      const used = Array.isArray(sl.bagIds) ? sl.bagIds.length : Number(sl.usedUnits || 0);
                      return (
                        <option key={sl.slotId} value={sl.slotId}>
                          {sl.slotId} ({used}/{sl.capacity ?? 1} used)
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Clothes in This Bag (Optional)</label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 12 pcs"
                    value={sb.clothCount}
                    onChange={(e) =>
                      setSelectedBags((prev) => prev.map((x, i) => (i === idx ? { ...x, clothCount: e.target.value } : x)))
                    }
                    className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        {/* Services & Bill */}
        <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">Services &amp; Quantities</h3>
            <span className="text-xs font-black text-emerald-800">
              {totalKg > 0 ? `${totalKg} kg · ` : ""}{totalClothes} pcs · ₹{finalAmount}
            </span>
          </div>

          {lines.map((l, i) => {
            const otherWash = activeWashGroupInLines(lines, i);
            const blockedWash = otherWash === "wash_fold" ? "wash_iron" : otherWash === "wash_iron" ? "wash_fold" : "";
            return (
            <div key={i} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
              <div className="flex items-center gap-2">
                <select
                  value={l.name}
                  onChange={(e) => updateLine(i, "name", e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold"
                >
                  {serviceOptions.map((opt, idx) => (
                    <option key={idx} value={opt.name} disabled={Boolean(blockedWash && opt.group === blockedWash)}>
                      {opt.name} — ₹{opt.rate}{opt.isKg ? "/kg" : "/pc"}
                    </option>
                  ))}
                </select>
                {lines.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextLines = lines.filter((_, idx) => idx !== i);
                      setLines(nextLines);
                      setSelectedBags((prevBags) => syncBagsWithOrderLines(nextLines, prevBags));
                    }}
                    className="rounded-lg bg-rose-50 p-1.5 text-rose-700 hover:bg-rose-100"
                  >
                    <FiTrash2 size={13} />
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Weight (kg)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    placeholder="e.g. 3.5"
                    value={l.kg}
                    onChange={(e) => updateLine(i, "kg", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500 mb-0.5">Clothes Count (pcs) *</label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 10"
                    value={l.qty}
                    onChange={(e) => updateLine(i, "qty", e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold"
                  />
                </div>
              </div>
            </div>
            );
          })}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                const nextTemplate = nextAvailableLineTemplate(lines, serviceOptions);
                const nextLines = [...lines, nextTemplate];
                setLines(nextLines);
                setSelectedBags((prevBags) => syncBagsWithOrderLines(nextLines, prevBags));
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-100"
            >
              <FiPlus size={12} /> Add service
            </button>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-600">Custom Total (₹):</span>
              <input
                type="number"
                min="0"
                placeholder={`Auto: ₹${calculatedSubtotal}`}
                value={customTotal}
                onChange={(e) => setCustomTotal(e.target.value)}
                className="w-32 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold"
              />
            </div>
          </div>
        </div>

        {/* Delivery & Payment */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
              <FiTruck size={13} /> Delivery &amp; Rider
            </h3>
            <div className="space-y-2 pt-1">
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={dropDate}
                  onChange={(e) => setDropDate(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold"
                />
                <select
                  value={dropSlot}
                  onChange={(e) => setDropSlot(e.target.value)}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold"
                >
                  {DELIVERY_SLOTS.map((s) => (
                    <option key={s} value={s}>{s === "custom" ? "Custom exact time" : s}</option>
                  ))}
                </select>
              </div>
              {dropSlot === "custom" && (
                <input
                  type="time"
                  value={customExactTime}
                  onChange={(e) => setCustomExactTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold"
                />
              )}
              {orderChannelType === "walk_in" ? (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-2 text-[11px] font-bold text-blue-900">
                  Walk-in orders cannot be assigned to a rider. Only managers are notified when ready or when collection/delivery time approaches.
                </div>
              ) : (
                <select
                  value={assignedRiderId}
                  onChange={(e) => setAssignedRiderId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-xs font-semibold"
                >
                  <option value="">Assign delivery rider later</option>
                  {riders.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} {r.onDuty ? "(On Duty)" : "(Off Duty)"}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-white p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
              <FiCreditCard size={13} /> Payment
            </h3>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setPaymentStatus("paid")}
                className={`inline-flex items-center justify-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-bold ${
                  paymentStatus === "paid" ? "border-emerald-700 bg-emerald-700 text-white" : "border-slate-200 text-slate-700"
                }`}
              >
                <FiCheckCircle size={12} /> Paid
              </button>
              <button
                type="button"
                onClick={() => setPaymentStatus("unpaid")}
                className={`rounded-lg border px-2 py-1.5 text-xs font-bold ${
                  paymentStatus === "unpaid" ? "border-rose-700 bg-rose-700 text-white" : "border-slate-200 text-slate-700"
                }`}
              >
                Unpaid
              </button>
            </div>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold"
            >
              {PAYMENT_METHODS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <input
              value={paymentNotes}
              onChange={(e) => setPaymentNotes(e.target.value)}
              placeholder="Payment notes (optional, e.g. GPay ref)"
              className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold"
            />
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-800">
            <FiAlertCircle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-[#1390f1] px-5 py-2.5 text-xs font-extrabold text-white hover:bg-[#0d7ad1] disabled:opacity-60"
          >
            <FiCheckCircle size={14} />
            {saving
              ? "Saving Order..."
              : selectedBags.length > 0
                ? `Create & Link ${selectedBags.length} Bag${selectedBags.length > 1 ? "s" : ""} (₹${finalAmount})`
                : `Create Order (₹${finalAmount})`}
          </button>
        </div>
      </form>
    </div>
  );
}
