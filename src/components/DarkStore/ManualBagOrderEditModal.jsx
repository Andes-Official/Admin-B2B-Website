import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import CustomerAvatar from "../Shared/CustomerAvatar";
import { addDoc, arrayRemove, arrayUnion, collection, doc, getDoc, getDocFromServer, getDocs, limit, orderBy, query, serverTimestamp, updateDoc, where, writeBatch } from "firebase/firestore";
import {
  FiAlertTriangle,
  FiCheckCircle,
  FiChevronDown,
  FiChevronUp,
  FiEdit3,
  FiGitBranch,
  FiLayers,
  FiLock,
  FiMapPin,
  FiMessageSquare,
  FiMove,
  FiPackage,
  FiPhone,
  FiPlus,
  FiRefreshCw,
  FiRepeat,
  FiSave,
  FiSearch,
  FiSend,
  FiTruck,
  FiUser,
  FiX,
} from "react-icons/fi";
import { db } from "../../firebase";
import BagTimelinePanel from "./BagTimelinePanel";
import ManualEditConfirmModal from "../Shared/ManualEditConfirmModal";
import { analyzeBagOverrideConsequences } from "../../utils/manualEditConsequences";
import { BAG_STAGES, bagDisplayCode, bagIsInCirculation, canonicalServiceDisplay, effectiveOrderStatus, evaluateOrderFullDelivery, expandBagAliasSet, isShortCode, isTerminalOrderStatus, parseBagCode, recommendBagPlacement, stripBagAliasesFromOrderDoc, WORKFLOW_LANES } from "../../utils/darkStore";
import {
  buildBagSyncFieldsFromOrder,
  buildOrderLookupFormPatch,
  deriveBagStageAndStatusFromOrder,
  detectOrderBagBillMismatch,
  migrateWashBreakdownBucket,
  parseOrderContents,
  reconcileExclusiveWashBreakdown,
  resolveOrderLinkedBags,
  SERVICE_BUCKETS,
  washBucketFromHint,
} from "../../utils/orderBagDetails";
import { logStaffActivity } from "../../utils/staffActivityLog";

const BAG_STATUSES = [
  { id: "unassigned", label: "Unassigned (Free)" },
  { id: "assigned", label: "Assigned (Pickup / Active)" },
  { id: "at_store", label: "At Store" },
  { id: "out_for_delivery", label: "Out for Delivery" },
];

const ORDER_STATUSES = [
  "order placed",
  "picked up",
  "reached laundry facility",
  "washing",
  "drying",
  "ironing",
  "ready for delivery",
  "out for delivery",
  "delivered",
  "cancelled",
];

const ZONE_STATUSES = [
  { id: "", label: "No Zone Override" },
  { id: "pickup", label: "Pickup" },
  { id: "intake", label: "At Store Intake" },
  { id: "washing", label: "Washing" },
  { id: "drying", label: "Drying" },
  { id: "ironing_folding", label: "Ironing & Folding" },
  { id: "ready_for_delivery", label: "Ready for Delivery" },
  { id: "out_for_delivery", label: "Out for Delivery" },
  { id: "delivered", label: "Delivered" },
];

const SPLIT_SERVICE_PRESETS = [
  "Wash & Fold",
  "Wash & Iron",
  "Dry Clean",
  "Iron Only",
  "Shoes & Bags",
];

function bagMatchesCode(bagObj, compactUpperCode) {
  if (!bagObj || !compactUpperCode) return false;
  return [
    bagObj.id,
    bagObj.short_code,
    bagObj.pending_short_code,
    ...(Array.isArray(bagObj.legacy_ids) ? bagObj.legacy_ids : []),
  ]
    .filter(Boolean)
    .some((x) => String(x).replace(/\s+/g, "").toUpperCase() === compactUpperCode);
}

function upsertOrderBagEntry(existingBags, entryToUpsert) {
  const list = Array.isArray(existingBags) ? existingBags : [];
  const targetId = String(entryToUpsert?.bagId || "").trim().toUpperCase();
  let replaced = false;
  const next = list.map((item) => {
    const itemId = String(item?.bagId || item?.bag_id || "").trim().toUpperCase();
    if (itemId && itemId === targetId) {
      replaced = true;
      return { ...item, ...entryToUpsert };
    }
    return item;
  });
  if (!replaced) next.push(entryToUpsert);
  return next;
}

export default function ManualBagOrderEditModal({
  bag,
  bags = [],
  orders = [],
  slots = [],
  racks = [],
  workers = [],
  todayShifts = [],
  user,
  canEdit = false,
  onBagsPatched,
  onSelectBag,
  onClose,
  onSaved,
  onCreateOrderForBag,
  onMarkOrderDelivered,
  onMarkBagConflict,
  onClearBagConflict,
}) {
  const navigate = useNavigate();
  const activeBag = useMemo(
    () => (bag?.id ? (bags || []).find((b) => b.id === bag.id) || bag : bag),
    [bag, bags]
  );

  const buildFormFromBag = (b) => {
    const rawCount = b?.cloth_count ?? b?.cloth_count_verified ?? b?.verified_cloth_count;
    const rawWeight = b?.weight_kg ?? b?.weightKg ?? b?.bag_weight_kg;
    return {
      status: b?.status || "unassigned",
      bag_stage: b?.bag_stage || "",
      service_lane: b?.service_lane || WORKFLOW_LANES[0].id,
      slot_id: b?.slot_id || "",
      assigned_worker_id: b?.assigned_worker_id || "",
      assigned_worker_name: b?.assigned_worker_name || "",
      cloth_count: rawCount !== undefined && rawCount !== null && rawCount !== "" ? String(rawCount) : "",
      weight_kg: rawWeight !== undefined && rawWeight !== null && rawWeight !== "" ? String(rawWeight) : "",
      current_order_id: b?.current_order_id || "",
      current_customer_name: b?.current_customer_name || "",
      current_service: b?.current_service || "",
      priority_pinned: Boolean(b?.priority_pinned),
      priority_pin_note: b?.priority_pin_note || "",
      orderStatus: "",
      orderZoneStatus: "",
      orderNote: "",
      reason: "",
    };
  };

  const [form, setForm] = useState(() => buildFormFromBag(activeBag));
  const formDirtyRef = useRef(false);
  const laneTouchedRef = useRef(false);
  const stageTouchedRef = useRef(false);
  const startedOnBackdropRef = useRef(false);
  const targetBagInputRef = useRef(null);
  const [bagNotes, setBagNotes] = useState(() => (Array.isArray(activeBag?.bag_notes) ? activeBag.bag_notes : []));
  const [noteInput, setNoteInput] = useState("");
  const [sendingNote, setSendingNote] = useState(false);
  const [orderDoc, setOrderDoc] = useState(null);
  const [verDoc, setVerDoc] = useState(null);
  const [orderCollection, setOrderCollection] = useState("cartdetails");
  const [orderDetailsOpen, setOrderDetailsOpen] = useState(true);
  const [orderLoading, setOrderLoading] = useState(Boolean(activeBag?.current_order_id));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Swap / Add Split Bag / Move to Another Order & lookup state
  const [bagOpMode, setBagOpMode] = useState(""); // "" | "swap" | "split" | "move_order"
  const [targetBagSearch, setTargetBagSearch] = useState("");
  const [selectedFreeBagId, setSelectedFreeBagId] = useState("");
  const [freeBagTypeFilter, setFreeBagTypeFilter] = useState("all"); // "all" | "short" | "legacy"
  const [scanOpFeedback, setScanOpFeedback] = useState(null); // { type: "ok"|"warn"|"info", text }
  const [splitSuccessInfo, setSplitSuccessInfo] = useState(null); // { id, code, bagObj }
  const [splitService, setSplitService] = useState("Wash & Fold");
  const [splitLane, setSplitLane] = useState("wash_fold");
  const [splitSlotId, setSplitSlotId] = useState("");
  const [splitClothCount, setSplitClothCount] = useState("");
  const [splitWeightKg, setSplitWeightKg] = useState("");
  const [splitNote, setSplitNote] = useState("Split load · Bag 2");
  const [targetOrderInput, setTargetOrderInput] = useState("");
  const [targetOrderHits, setTargetOrderHits] = useState([]);
  const [targetOrderOpen, setTargetOrderOpen] = useState(false);
  const [foundTargetOrder, setFoundTargetOrder] = useState(null);
  const [lookupOrderBusy, setLookupOrderBusy] = useState(false);
  const [linkedOrderLookup, setLinkedOrderLookup] = useState(null);
  const [linkedOrderHits, setLinkedOrderHits] = useState([]);
  const [linkedOrderOpen, setLinkedOrderOpen] = useState(false);
  const [linkedLookupBusy, setLinkedLookupBusy] = useState(false);
  const recentOrdersCacheRef = useRef({ at: 0, list: [] });

  const savedOrderId = String(activeBag?.current_order_id || "").trim();
  const displayOrderId = String(orderDoc?.id || savedOrderId || "").trim();

  useEffect(() => {
    if (!activeBag) return;
    formDirtyRef.current = false;
    laneTouchedRef.current = false;
    stageTouchedRef.current = false;
    setForm(buildFormFromBag(activeBag));
    setBagNotes(Array.isArray(activeBag.bag_notes) ? activeBag.bag_notes : []);
    setNoteInput("");
    setError("");
    setBagOpMode("");
    setTargetBagSearch("");
    setSelectedFreeBagId("");
    setFreeBagTypeFilter("all");
    setScanOpFeedback(null);
    setSplitSuccessInfo(null);
    setSplitClothCount("");
    setSplitWeightKg("");
    setSplitSlotId("");
    setTargetOrderInput("");
    setFoundTargetOrder(null);
    setLinkedOrderLookup(null);
    setSplitService(activeBag.current_service || "Wash & Fold");
    setSplitLane(activeBag.service_lane || "wash_fold");
  }, [activeBag?.id]);

  // Verify live server truth for the opened bag in case IndexedDB cache lagged
  useEffect(() => {
    if (!activeBag?.id) return undefined;
    let alive = true;
    (async () => {
      let snap = null;
      try {
        snap = await getDocFromServer(doc(db, "jute_bags", activeBag.id));
      } catch {
        snap = await getDoc(doc(db, "jute_bags", activeBag.id)).catch(() => null);
      }
      if (!alive || !snap?.exists()) return;
      const srv = { id: snap.id, ...snap.data() };
      const differs =
        (srv.status || "unassigned") !== (activeBag.status || "unassigned") ||
        String(srv.current_order_id || "") !== String(activeBag.current_order_id || "") ||
        String(srv.bag_stage || "") !== String(activeBag.bag_stage || "") ||
        String(srv.slot_id || "") !== String(activeBag.slot_id || "") ||
        String(srv.service_lane || "") !== String(activeBag.service_lane || "") ||
        Boolean(srv.conflict_flag) !== Boolean(activeBag.conflict_flag) ||
        Boolean(srv.awaiting_crate_return) !== Boolean(activeBag.awaiting_crate_return);
      if (differs) {
        onBagsPatched?.([{ id: snap.id, patch: srv }]);
        if (!formDirtyRef.current) {
          setForm((prev) => ({
            ...buildFormFromBag(srv),
            orderStatus: prev.orderStatus,
            orderZoneStatus: prev.orderZoneStatus,
            orderNote: prev.orderNote,
          }));
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [activeBag?.id]);

  useEffect(() => {
    if (
      activeBag &&
      activeBag.status === "unassigned" &&
      Boolean(activeBag.awaiting_crate_return) &&
      !String(activeBag.current_order_id || "").trim()
    ) {
      formDirtyRef.current = false;
      setForm(buildFormFromBag(activeBag));
      setOrderDoc(null);
      setVerDoc(null);
      setBagOpMode("");
    }
  }, [activeBag?.id, activeBag?.status, activeBag?.awaiting_crate_return, activeBag?.current_order_id]);

  useEffect(() => {
    if (Array.isArray(activeBag?.bag_notes)) {
      setBagNotes(activeBag.bag_notes);
    }
  }, [activeBag?.bag_notes]);

  useEffect(() => {
    if (bagOpMode !== "swap" && bagOpMode !== "split") return undefined;
    const t = window.setTimeout(() => targetBagInputRef.current?.focus(), 40);
    return () => window.clearTimeout(t);
  }, [bagOpMode]);

  useEffect(() => {
    let live = true;
    if (!savedOrderId) {
      setOrderDoc(null);
      setVerDoc(null);
      setOrderLoading(false);
      return undefined;
    }
    setOrderLoading(true);
    const cols = Array.from(
      new Set([activeBag?.current_collection || "cartdetails", "cartdetails", "hostels_orders"].filter(Boolean))
    );
    (async () => {
      try {
        let foundSnap = null;
        let foundCol = "cartdetails";
        const verPromise = getDocFromServer(doc(db, "managerVerifications", savedOrderId))
          .catch(() => getDoc(doc(db, "managerVerifications", savedOrderId)).catch(() => null));
        for (const colName of cols) {
          let snap = null;
          try {
            snap = await getDocFromServer(doc(db, colName, savedOrderId));
          } catch {
            snap = await getDoc(doc(db, colName, savedOrderId)).catch(() => null);
          }
          if (snap?.exists()) {
            foundSnap = snap;
            foundCol = colName;
            break;
          }
        }
        const verSnap = await verPromise;
        if (!live) return;
        setVerDoc(verSnap?.exists() ? { id: verSnap.id, ...verSnap.data() } : null);
        if (foundSnap) {
          const data = foundSnap.data() || {};
          setOrderCollection(foundCol);
          setOrderDoc({ id: foundSnap.id, _collection: foundCol, ...data });
          setForm((prev) => ({
            ...prev,
            orderStatus: data.status || "",
            orderZoneStatus: data.zoneStatus || "",
            orderNote: data.dark_store_note || "",
          }));
        } else {
          setOrderDoc(null);
        }
      } catch {
        if (live) setOrderDoc(null);
      } finally {
        if (live) setOrderLoading(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [savedOrderId, activeBag?.current_collection]);

  const parsedContents = useMemo(() => parseOrderContents(orderDoc, verDoc), [orderDoc, verDoc]);
  const linkedBags = useMemo(
    () => resolveOrderLinkedBags(displayOrderId, orderDoc, bags),
    [displayOrderId, orderDoc, bags]
  );
  const bagBillMismatch = useMemo(
    () =>
      detectOrderBagBillMismatch(orderDoc, linkedBags, {
        bagId: activeBag?.id,
        bagCode: activeBag ? bagDisplayCode(activeBag) : "",
        status: form.status,
        bag_stage: form.bag_stage,
        service_lane: form.service_lane,
        current_service: form.current_service,
        slot_id: form.slot_id,
        cloth_count: form.cloth_count,
        orderStatus: form.orderStatus,
        orderZoneStatus: form.orderZoneStatus,
      }),
    [
      orderDoc,
      linkedBags,
      activeBag?.id,
      form.status,
      form.bag_stage,
      form.service_lane,
      form.current_service,
      form.slot_id,
      form.cloth_count,
      form.orderStatus,
      form.orderZoneStatus,
    ]
  );

  const sortedSlots = useMemo(
    () =>
      [...slots]
        .filter((s) => !s?.archivedLegacy)
        .sort((a, b) => String(a.slotId || "").localeCompare(String(b.slotId || ""), undefined, { numeric: true })),
    [slots]
  );

  const previewBagForPlacement = useMemo(() => {
    if (!activeBag) return null;
    const targetOrderId = displayOrderId || form.current_order_id.trim();
    const derivedArea = orderDoc
      ? parsedContents.areaText || parsedContents.addressText || activeBag.area_zone || ""
      : activeBag.area_zone || "";
    return {
      ...activeBag,
      current_order_id: targetOrderId,
      area_zone: derivedArea,
    };
  }, [activeBag, displayOrderId, form.current_order_id, orderDoc, parsedContents.areaText, parsedContents.addressText]);

  const placementRec = useMemo(
    () =>
      recommendBagPlacement({
        bag: previewBagForPlacement,
        order: orderDoc,
        slots: sortedSlots,
        racks,
        stageOverride: form.bag_stage,
        laneOverride: form.service_lane,
        statusOverride: form.status,
      }),
    [previewBagForPlacement, orderDoc, sortedSlots, racks, form.bag_stage, form.service_lane, form.status]
  );

  const { onFloorWorkers, offShiftWorkers } = useMemo(() => {
    const workingIds = new Set(
      (todayShifts || [])
        .filter((s) => String(s?.status || "").trim() === "working")
        .map((s) => String(s?.workerId || s?.id || "").trim())
        .filter(Boolean)
    );
    const eligible = (workers || []).filter((w) => {
      if (!w || String(w.status || "active").toLowerCase() === "inactive") return false;
      const role = String(w.store_role || w.role || "").toLowerCase();
      return role !== "manager";
    });
    const onFloor = [];
    const offShift = [];
    for (const w of eligible) {
      if (workingIds.has(w.id)) onFloor.push(w);
      else offShift.push(w);
    }
    onFloor.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    offShift.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    return { onFloorWorkers: onFloor, offShiftWorkers: offShift };
  }, [workers, todayShifts]);

  const statusChoices = useMemo(() => {
    const setVals = new Set(ORDER_STATUSES);
    if (orderDoc?.status) setVals.add(orderDoc.status);
    if (form.orderStatus) setVals.add(form.orderStatus);
    return Array.from(setVals);
  }, [orderDoc, form.orderStatus]);

  const zoneStatusChoices = useMemo(() => {
    const list = [...ZONE_STATUSES];
    const raw = String(orderDoc?.zoneStatus || form.orderZoneStatus || "").trim();
    if (raw && !list.some((z) => z.id === raw)) {
      list.push({ id: raw, label: raw });
    }
    return list;
  }, [orderDoc?.zoneStatus, form.orderZoneStatus]);

  const liveSlotCounts = useMemo(() => {
    const counts = new Map();
    for (const b of bags || []) {
      if (b?.retired_legacy_bag) continue;
      const slot = String(b.slot_id || b.slotId || "").trim();
      if (!slot) continue;
      const isCrate = slot === "CR1" || slot === "CR2";
      if (!isCrate && !bagIsInCirculation(b) && !b?.conflict_flag) continue;
      counts.set(slot, (counts.get(slot) || 0) + 1);
    }
    return counts;
  }, [bags]);

  const allFreeBags = useMemo(() => {
    const list = (bags || []).filter(
      (b) => !b.retired_legacy_bag && b.id !== activeBag?.id && !bagIsInCirculation(b)
    );
    const tierRank = (b) => {
      if (isShortCode(b.id) || (b.short_code && b.pasted_confirmed_at)) return 0;
      if (b.pending_short_code) return 1;
      return 2;
    };
    return [...list].sort((a, b) => {
      const ra = tierRank(a);
      const rb = tierRank(b);
      if (ra !== rb) return ra - rb;
      return String(bagDisplayCode(a)).localeCompare(String(bagDisplayCode(b)), undefined, {
        numeric: true,
        sensitivity: "base",
      });
    });
  }, [bags, activeBag?.id]);

  const filteredFreeBags = useMemo(() => {
    const q = targetBagSearch.trim().toLowerCase();
    const qCompact = parseBagCode(targetBagSearch).replace(/\s+/g, "").toLowerCase();
    return allFreeBags.filter((b) => {
      const isShort = isShortCode(b.id) || Boolean(b.short_code && b.pasted_confirmed_at) || Boolean(b.pending_short_code);
      if (freeBagTypeFilter === "short" && !isShort) return false;
      if (freeBagTypeFilter === "legacy" && isShort) return false;
      if (!q && !qCompact) return true;
      return [
        b.id,
        b.short_code,
        b.pending_short_code,
        bagDisplayCode(b),
        b.slot_id,
        ...(Array.isArray(b.legacy_ids) ? b.legacy_ids : []),
      ]
        .filter(Boolean)
        .some((v) => {
          const s = String(v).toLowerCase();
          if (q && s.includes(q)) return true;
          if (qCompact && s.replace(/\s+/g, "").includes(qCompact)) return true;
          return false;
        });
    });
  }, [allFreeBags, freeBagTypeFilter, targetBagSearch]);

  const conflictingBagMatch = useMemo(() => {
    const raw = parseBagCode(targetBagSearch).replace(/\s+/g, "").toUpperCase();
    if (!raw) return null;
    const found = (bags || []).find((b) => bagMatchesCode(b, raw));
    if (found && found.id !== activeBag?.id && (bagIsInCirculation(found) || found.retired_legacy_bag)) {
      return found;
    }
    return null;
  }, [bags, activeBag?.id, targetBagSearch]);

  const inferLaneFromSvc = (svc) => {
    const s = String(svc || "").toLowerCase();
    if (s.includes("shoe") || s.includes("footwear") || s.includes("bag") || s.includes("trolley")) return "shoes";
    if (s.includes("dry")) return "dry_clean";
    if (s.includes("iron") && !s.includes("wash")) return "iron_only";
    if (s.includes("wash") && s.includes("iron")) return "wash_iron";
    return "wash_fold";
  };

  const set = (patch) => {
    formDirtyRef.current = true;
    setForm((f) => ({ ...f, ...patch }));
  };

  const fetchFreshOrderDoc = async (oidOrNumber, hintCol) => {
    const clean = String(oidOrNumber || "").trim().replace(/^#/, "");
    if (!clean) return null;
    const cols = Array.from(new Set([hintCol, orderCollection, "cartdetails", "hostels_orders"].filter(Boolean)));
    const loadVer = async (oid) => {
      try {
        const vs = await getDocFromServer(doc(db, "managerVerifications", oid));
        return vs.exists() ? { id: vs.id, ...vs.data() } : null;
      } catch {
        const vs = await getDoc(doc(db, "managerVerifications", oid)).catch(() => null);
        return vs?.exists() ? { id: vs.id, ...vs.data() } : null;
      }
    };
    for (const colName of cols) {
      let snap = null;
      try {
        snap = await getDocFromServer(doc(db, colName, clean));
      } catch {
        snap = await getDoc(doc(db, colName, clean)).catch(() => null);
      }
      if (snap?.exists()) {
        const vd = await loadVer(snap.id);
        return { col: colName, data: { id: snap.id, _collection: colName, ...snap.data() }, verDoc: vd };
      }
    }
    const numMatch = clean.match(/^(?:(?:andes|ord)[\s_-]*)?(\d+)$/i);
    if (numMatch) {
      const digits = numMatch[1];
      const num = Number(digits);
      for (const colName of cols) {
        for (const val of [num, digits]) {
          try {
            const qSnap = await getDocs(query(collection(db, colName), where("globalOrderNumber", "==", val), limit(1)));
            if (!qSnap.empty) {
              const d = qSnap.docs[0];
              const vd = await loadVer(d.id);
              return { col: colName, data: { id: d.id, _collection: colName, ...d.data() }, verDoc: vd };
            }
          } catch {
            // ignore query mismatch across collections
          }
        }
      }
    }
    return null;
  };

  const orderSearchHaystack = (o) => {
    const parts = [
      o?.globalOrderNumber,
      o?.id,
      o?.userName,
      o?.customerName,
      o?.name,
      o?.userMobile,
      o?.phoneNumber,
      o?.customerNumber,
      o?.address,
      o?.location?.address,
      o?.location?.userEnteredAddress,
      o?.area,
      o?.areaKey,
      o?.hostel,
      o?.status,
      o?.service,
      ...(Array.isArray(o?.juteBagIds) ? o.juteBagIds : []),
    ];
    if (o?.services && typeof o.services === "object" && !Array.isArray(o.services)) {
      parts.push(...Object.keys(o.services));
    } else if (Array.isArray(o?.services)) {
      o.services.forEach((s) => parts.push(typeof s === "string" ? s : (s?.serviceName || s?.name || s?.service || "")));
    }
    return parts.filter(Boolean).join(" ").toLowerCase();
  };

  const getRecentOrdersCached = async () => {
    const now = Date.now();
    if (recentOrdersCacheRef.current.list.length > 0 && now - recentOrdersCacheRef.current.at < 90000) {
      return recentOrdersCacheRef.current.list;
    }
    const fetchCol = async (colName, maxDocs) => {
      try {
        const s = await getDocs(query(collection(db, colName), orderBy("createdAt", "desc"), limit(maxDocs)));
        return s.docs.map((d) => ({ id: d.id, _collection: colName, ...d.data() }));
      } catch {
        try {
          const s = await getDocs(query(collection(db, colName), limit(maxDocs)));
          return s.docs.map((d) => ({ id: d.id, _collection: colName, ...d.data() }));
        } catch {
          return [];
        }
      }
    };
    const [b2c, hostel] = await Promise.all([fetchCol("cartdetails", 300), fetchCol("hostels_orders", 100)]);
    const merged = [...b2c, ...hostel];
    recentOrdersCacheRef.current = { at: now, list: merged };
    return merged;
  };

  const searchMultiFieldOrders = async (rawQ) => {
    const cleaned = String(rawQ || "").trim().replace(/^#/, "");
    const tokens = cleaned.toLowerCase().split(/\s+/).map((t) => t.replace(/^#/, "")).filter(Boolean);
    const digits = cleaned.replace(/\D/g, "");
    const byId = new Map();
    const isClosed = (o) => {
      const st = String(o?.status || "").toLowerCase().trim();
      return st.includes("cancel") || st === "delivered" || st === "completed" || st === "archived";
    };
    const addHit = (o, colFallback = "cartdetails") => {
      if (!o?.id || byId.has(o.id)) return;
      byId.set(o.id, { ...o, _collection: o._collection || o.collection || colFallback });
    };
    // 1. Instant local loaded orders prop
    (orders || []).forEach((o) => {
      if (!tokens.length || tokens.every((t) => orderSearchHaystack(o).includes(t))) {
        addHit(o, o._collection || o.collection || "cartdetails");
      }
    });
    if (tokens.length > 0) {
      // 2. Bag code match from loaded bags prop
      const compact = cleaned.toUpperCase().replace(/\s+/g, "");
      const matchingBagOrderIds = (bags || [])
        .filter((b) => bagMatchesCode(b, compact) && (b.current_order_id || b.currentOrderId))
        .map((b) => ({ id: String(b.current_order_id || b.currentOrderId).trim(), col: b.current_collection || "cartdetails" }));
      for (const hit of matchingBagOrderIds.slice(0, 5)) {
        const fresh = await fetchFreshOrderDoc(hit.id, hit.col);
        if (fresh?.data) addHit(fresh.data, fresh.col);
      }
      // 3. Cached recent 300 cartdetails + 100 hostels_orders for partial name/phone/area/service search
      const cached = await getRecentOrdersCached();
      cached.forEach((o) => {
        if (tokens.every((t) => orderSearchHaystack(o).includes(t))) addHit(o, o._collection || "cartdetails");
      });
      // 4. Exact Firestore queries for Order #, 10-digit phone, or doc ID
      if (/^\d{1,7}$/.test(cleaned) || cleaned.length >= 12) {
        const loaded = await fetchFreshOrderDoc(cleaned, activeBag?.current_collection);
        if (loaded?.data) addHit(loaded.data, loaded.col);
      }
      if (digits.length >= 10 && digits.length <= 13) {
        const ten = digits.slice(-10);
        const variants = [...new Set([ten, `+91${ten}`, `91${ten}`, cleaned])].slice(0, 4);
        const snaps = await Promise.all([
          getDocs(query(collection(db, "cartdetails"), where("userMobile", "in", variants), limit(15))).catch(() => null),
          getDocs(query(collection(db, "cartdetails"), where("phoneNumber", "in", variants), limit(15))).catch(() => null),
        ]);
        snaps.forEach((s) => s?.docs?.forEach((d) => addHit({ id: d.id, _collection: "cartdetails", ...d.data() })));
      }
    }
    return [...byId.values()]
      .sort((a, b) => {
        const ac = isClosed(a) ? 1 : 0;
        const bc = isClosed(b) ? 1 : 0;
        if (ac !== bc) return ac - bc;
        return Number(b.orderTimestamp || 0) - Number(a.orderTimestamp || 0);
      })
      .slice(0, 20);
  };

  const applyLinkedOrderSelection = async (ord) => {
    setLinkedOrderOpen(false);
    setLinkedLookupBusy(true);
    setError("");
    try {
      const loaded = await fetchFreshOrderDoc(ord.id, ord._collection || activeBag?.current_collection);
      const d = loaded?.data || { ...ord, _collection: ord._collection || "cartdetails" };
      const vd = loaded?.verDoc || null;
      const col = loaded?.col || ord._collection || "cartdetails";
      setOrderCollection(col);
      setOrderDoc(d);
      setVerDoc(vd);
      setOrderDetailsOpen(true);
      setLinkedOrderLookup(d);
      const { formPatch } = buildOrderLookupFormPatch(d, vd, {
        activeBag,
        collectionName: col,
        currentSlotId: form.slot_id,
      });
      laneTouchedRef.current = false;
      stageTouchedRef.current = false;
      set(formPatch);
    } catch (e) {
      setError(e?.message || "Order lookup failed.");
    } finally {
      setLinkedLookupBusy(false);
    }
  };

  const handleLookupLinkedOrder = async () => {
    const clean = form.current_order_id.trim();
    setLinkedLookupBusy(true);
    setLinkedOrderOpen(true);
    setError("");
    try {
      const hits = await searchMultiFieldOrders(clean);
      setLinkedOrderHits(hits);
      if (hits.length === 1 && clean) {
        await applyLinkedOrderSelection(hits[0]);
        return;
      }
      if (hits.length === 0 && clean) {
        setLinkedOrderLookup(null);
        setError(`No order matched "${clean}". Try name, phone, area, bag code, or #order.`);
      }
    } catch (e) {
      setError(e?.message || "Order lookup failed.");
    } finally {
      setLinkedLookupBusy(false);
    }
  };

  const handleLookupTargetOrder = async () => {
    const clean = targetOrderInput.trim();
    setLookupOrderBusy(true);
    setTargetOrderOpen(true);
    setError("");
    setFoundTargetOrder(null);
    try {
      const hits = await searchMultiFieldOrders(clean);
      setTargetOrderHits(hits);
      if (hits.length === 1 && clean) {
        setFoundTargetOrder(hits[0]);
        setTargetOrderOpen(false);
        return;
      }
      if (hits.length === 0 && clean) {
        setError(`No order matched "${clean}". Try name, phone, area, bag code, or #order.`);
      }
    } catch (e) {
      setError(e?.message || "Order lookup failed.");
    } finally {
      setLookupOrderBusy(false);
    }
  };

  useEffect(() => {
    if (!activeBag || !targetOrderOpen) return undefined;
    const t = window.setTimeout(async () => {
      const hits = await searchMultiFieldOrders(targetOrderInput);
      setTargetOrderHits(hits);
    }, 220);
    return () => window.clearTimeout(t);
  }, [activeBag, targetOrderInput, targetOrderOpen]);

  useEffect(() => {
    if (!activeBag || !linkedOrderOpen) return undefined;
    const t = window.setTimeout(async () => {
      const hits = await searchMultiFieldOrders(form.current_order_id);
      setLinkedOrderHits(hits);
    }, 220);
    return () => window.clearTimeout(t);
  }, [activeBag, form.current_order_id, linkedOrderOpen]);

  if (!activeBag) return null;

  const resolveFreeBagObject = () => {
    if (selectedFreeBagId) {
      const b = (bags || []).find((x) => x.id === selectedFreeBagId);
      if (b && !b.retired_legacy_bag && b.id !== activeBag.id && !bagIsInCirculation(b)) return b;
    }
    const raw = parseBagCode(targetBagSearch).replace(/\s+/g, "").toUpperCase();
    if (raw) {
      const b = (bags || []).find((x) => x.id !== activeBag.id && bagMatchesCode(x, raw));
      if (b && !b.retired_legacy_bag && !bagIsInCirculation(b)) return b;
    }
    return null;
  };

  const resolvedCandidateBag = resolveFreeBagObject();

  const handleTargetBagScanEnter = (inputEl) => {
    const raw = targetBagSearch.trim();
    if (!raw) return;
    const code = parseBagCode(raw).replace(/\s+/g, "").toUpperCase();
    const exact = (bags || []).find((b) => bagMatchesCode(b, code));
    if (exact) {
      if (exact.id === activeBag.id) {
        setSelectedFreeBagId("");
        setScanOpFeedback({ type: "info", text: `${bagDisplayCode(exact)} is already open right now.` });
        return;
      }
      if (exact.retired_legacy_bag) {
        setSelectedFreeBagId("");
        setScanOpFeedback({
          type: "warn",
          text: `${bagDisplayCode(exact)} is a retired legacy code${exact.replaced_by_bag_id ? ` (replaced by ${exact.replaced_by_bag_id})` : ""}.`,
        });
        inputEl?.select?.();
        return;
      }
      if (bagIsInCirculation(exact)) {
        setSelectedFreeBagId("");
        setScanOpFeedback({
          type: "warn",
          text: `${bagDisplayCode(exact)} is already assigned to Order #${exact.current_order_id}.`,
        });
        inputEl?.select?.();
        return;
      }
      setSelectedFreeBagId(exact.id);
      setError("");
      setScanOpFeedback({ type: "ok", text: `Ready: ${bagDisplayCode(exact)} (Free) selected.` });
      return;
    }
    if (filteredFreeBags.length === 1) {
      const only = filteredFreeBags[0];
      setSelectedFreeBagId(only.id);
      setError("");
      setScanOpFeedback({ type: "ok", text: `Ready: ${bagDisplayCode(only)} (Free) selected.` });
      return;
    }
    setSelectedFreeBagId("");
    setScanOpFeedback({
      type: "warn",
      text: `No Free bag matched "${raw}". Scan another code or pick below.`,
    });
    inputEl?.select?.();
  };

  const handleExecuteSwapBag = async () => {
    if (!canEdit || !savedOrderId) return;
    const newBag = resolveFreeBagObject();
    if (!newBag) {
      setError(conflictingBagMatch
        ? `Bag ${bagDisplayCode(conflictingBagMatch)} is already active on Order #${conflictingBagMatch.current_order_id}.`
        : "Scan or pick a Free bag to swap onto this order.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const freshLoaded = await fetchFreshOrderDoc(savedOrderId, activeBag.current_collection);
      const freshOrder = freshLoaded?.data || orderDoc;
      const freshVer = freshLoaded?.verDoc || verDoc;
      const targetCol = freshLoaded?.col || orderCollection || activeBag.current_collection || "cartdetails";
      const batch = writeBatch(db);
      const curSlot = String(activeBag.slot_id || form.slot_id || "").trim();
      const rawSwapCnt = String(form.cloth_count ?? "").trim();
      const explicitSwapCnt = rawSwapCnt !== "" && Number.isFinite(Number(rawSwapCnt)) && Number(rawSwapCnt) >= 0 ? Math.round(Number(rawSwapCnt)) : null;
      const syncedOrderFields = freshOrder?.id
        ? buildBagSyncFieldsFromOrder(freshOrder, freshVer, {
            bag: activeBag,
            bagId: activeBag.id,
            collectionName: targetCol,
            preferredService: form.current_service || activeBag.current_service || "",
            preferredLane: form.service_lane || activeBag.service_lane || "",
            explicitClothCount: explicitSwapCnt,
          })
        : {};
      const newBagBase = {
        ...syncedOrderFields,
        status: activeBag.status && activeBag.status !== "unassigned" ? activeBag.status : "at_store",
        bag_stage: activeBag.bag_stage || "at_store_intake",
        service_lane: form.service_lane || activeBag.service_lane || syncedOrderFields.service_lane || "wash_fold",
        slot_id: curSlot || null,
        assigned_worker_id: activeBag.assigned_worker_id || null,
        assigned_worker_name: activeBag.assigned_worker_name || null,
        assigned_worker_at: activeBag.assigned_worker_at || null,
        assigned_worker_by: activeBag.assigned_worker_by || null,
        current_order_id: freshOrder?.id || savedOrderId,
        current_collection: targetCol,
        current_customer_name: activeBag.current_customer_name || syncedOrderFields.current_customer_name || freshOrder?.userName || freshOrder?.customerName || "",
        current_service: form.current_service || activeBag.current_service || syncedOrderFields.current_service || "Wash & Fold",
        area_zone: activeBag.area_zone || syncedOrderFields.area_zone || freshOrder?.area || "",
        ...(Array.isArray(activeBag.bag_notes) && activeBag.bag_notes.length > 0 ? { bag_notes: activeBag.bag_notes } : {}),
        ...(activeBag.latest_bag_note ? {
          latest_bag_note: activeBag.latest_bag_note,
          latest_bag_note_by: activeBag.latest_bag_note_by || null,
          latest_bag_note_role: activeBag.latest_bag_note_role || null,
          latest_bag_note_at: activeBag.latest_bag_note_at || null,
        } : {}),
        ...(activeBag.split_note ? { split_note: activeBag.split_note } : {}),
        priority_pinned: Boolean(activeBag.priority_pinned),
        priority_pin_note: activeBag.priority_pin_note || "",
      };
      const newBagPayload = {
        ...newBagBase,
        ...(!newBag.assigned_at ? { assigned_at: activeBag.assigned_at || serverTimestamp() } : {}),
        previous_codes: arrayUnion(activeBag.id),
        updated_at: serverTimestamp(),
      };
      batch.set(doc(db, "jute_bags", newBag.id), newBagPayload, { merge: true });
      const oldClearPatch = {
        status: "unassigned",
        bag_stage: null,
        slot_id: null,
        cloth_count: null,
        cloth_count_verified: null,
        verified_cloth_count: null,
        weight_kg: null,
        order_total_kg: null,
        order_total_pieces: null,
        order_global_number: null,
        service_breakdown: null,
        order_items_summary: "",
        order_source: null,
        subscription_order: false,
        assigned_worker_id: null,
        assigned_worker_name: null,
        assigned_worker_at: null,
        assigned_worker_by: null,
        current_order_id: null,
        current_collection: null,
        current_customer_name: null,
        current_customer_phone: null,
        current_service: null,
        split_note: "",
        priority_pinned: false,
        priority_pin_note: "",
      };
      batch.set(
        doc(db, "jute_bags", activeBag.id),
        { ...oldClearPatch, updated_at: serverTimestamp() },
        { merge: true }
      );

      if (curSlot) {
        const sl = slots.find((s) => s.slotId === curSlot);
        const nextIds = Array.from(new Set([...(sl?.bagIds || []).filter((id) => id !== activeBag.id), newBag.id]));
        batch.set(
          doc(db, "dark_store_slots", curSlot),
          { slotId: curSlot, bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      let nextOrderState = null;
      if (freshOrder?.id) {
        const replaceId = (arr) =>
          Array.isArray(arr) ? Array.from(new Set(arr.map((x) => (x === activeBag.id ? newBag.id : x)))) : undefined;
        const prevBags = Array.isArray(freshOrder.bags) ? freshOrder.bags : [];
        let replacedEntry = false;
        const nextBags = prevBags.map((entry) => {
          if (entry && (entry.bagId === activeBag.id || entry.bag_id === activeBag.id)) {
            replacedEntry = true;
            return { ...entry, bagId: newBag.id };
          }
          return entry;
        });
        if (!replacedEntry) {
          nextBags.push({ bagId: newBag.id, service: newBagPayload.current_service || "Laundry" });
        }
        const nextJuteIds = replaceId(freshOrder.juteBagIds) || nextBags.map((x) => x.bagId);
        const orderPatch = {
          bags: nextBags,
          bagFlow: "per-order-v2",
          juteBagIds: nextJuteIds,
          updatedAt: serverTimestamp(),
        };
        if (Array.isArray(freshOrder.readyBagIds)) orderPatch.readyBagIds = replaceId(freshOrder.readyBagIds);
        if (Array.isArray(freshOrder.deliveryJuteBagIds)) orderPatch.deliveryJuteBagIds = replaceId(freshOrder.deliveryJuteBagIds);
        batch.set(doc(db, targetCol, freshOrder.id), orderPatch, { merge: true });
        nextOrderState = {
          ...freshOrder,
          bags: nextBags,
          juteBagIds: nextJuteIds,
          bagFlow: "per-order-v2",
          ...(orderPatch.readyBagIds ? { readyBagIds: orderPatch.readyBagIds } : {}),
          ...(orderPatch.deliveryJuteBagIds ? { deliveryJuteBagIds: orderPatch.deliveryJuteBagIds } : {}),
        };
      }

      await batch.commit();

      const clientNewPatch = {
        ...newBagBase,
        ...(!newBag.assigned_at ? { assigned_at: activeBag.assigned_at || new Date().toISOString() } : {}),
        updated_at: new Date().toISOString(),
      };
      const clientOldPatch = { ...oldClearPatch, updated_at: new Date().toISOString() };
      onBagsPatched?.([
        { id: newBag.id, patch: clientNewPatch },
        { id: activeBag.id, patch: clientOldPatch },
      ]);
      if (nextOrderState) setOrderDoc(nextOrderState);

      const oldCode = bagDisplayCode(activeBag);
      const newCode = bagDisplayCode(newBag);
      await addDoc(collection(db, "bag_assignment_history"), {
        event: "bag_swapped",
        action: "bag_swapped",
        bag_id: newBag.id,
        replaced_bag_id: activeBag.id,
        bag_code: newCode,
        order_id: freshOrder?.id || savedOrderId,
        ...(freshOrder?.globalOrderNumber || activeBag.order_global_number ? { order_number: String(freshOrder?.globalOrderNumber || activeBag.order_global_number) } : {}),
        ...(freshOrder?.userName || freshOrder?.customerName || activeBag.current_customer_name ? { customer_name: String(freshOrder?.userName || freshOrder?.customerName || activeBag.current_customer_name) } : {}),
        slot_id: curSlot || null,
        previous_slot_id: activeBag.slot_id || null,
        from_stage: activeBag.bag_stage || null,
        to_stage: newBagPayload.bag_stage || activeBag.bag_stage || null,
        actor_name: user?.name || user?.email || "Admin",
        by: user?.email || "admin",
        actor_id: user?.email || "admin",
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});

      logStaffActivity({
        action: "dark_store_bag_swapped",
        portal: "b2b",
        role: user?.role || "",
        emailOverride: user?.email || "",
        nameOverride: user?.name || "",
        uidOverride: user?.uid || "",
        details: `Swapped bag ${oldCode} -> ${newCode} on Order #${freshOrder?.globalOrderNumber || savedOrderId}`,
      });

      onSaved?.(`Swapped ${oldCode} -> ${newCode} on order #${freshOrder?.globalOrderNumber || savedOrderId}`);
      onSelectBag?.({ ...newBag, ...clientNewPatch });
      setBagOpMode("");
    } catch (e) {
      setError(e?.message || "Could not swap bag.");
    } finally {
      setSaving(false);
    }
  };

  const handleExecuteAddSplitBag = async () => {
    if (!canEdit || !savedOrderId) return;
    const newBag = resolveFreeBagObject();
    if (!newBag) {
      setError(conflictingBagMatch
        ? `Bag ${bagDisplayCode(conflictingBagMatch)} is already active on Order #${conflictingBagMatch.current_order_id}.`
        : "Scan or pick a Free bag to attach to this order.");
      return;
    }
    setSaving(true);
    setError("");
    setScanOpFeedback(null);
    try {
      const freshLoaded = await fetchFreshOrderDoc(savedOrderId, activeBag.current_collection);
      const freshOrder = freshLoaded?.data || orderDoc;
      const freshVer = freshLoaded?.verDoc || verDoc;
      const targetCol = freshLoaded?.col || orderCollection || activeBag.current_collection || "cartdetails";
      const batch = writeBatch(db);
      const cleanSlot = String(splitSlotId || "").trim().toUpperCase();
      let chosenLane = splitLane || inferLaneFromSvc(splitService);
      let chosenService = splitService.trim() || canonicalServiceDisplay(chosenLane) || "Wash & Fold";
      const activeOrderWash =
        washBucketFromHint(form.service_lane || form.current_service || freshOrder?.service || activeBag.service_lane);
      // Allow Wash & Fold and Wash & Iron together on the same order (do not coerce split bag lane/service).
      void activeOrderWash;
      const rawSplitCnt = String(splitClothCount ?? "").trim();
      const parsedSplitCnt =
        rawSplitCnt !== "" && Number.isFinite(Number(rawSplitCnt)) && Number(rawSplitCnt) >= 0
          ? Math.round(Number(rawSplitCnt))
          : null;
      const rawSplitWt = String(splitWeightKg ?? "").trim();
      const parsedSplitWt =
        rawSplitWt !== "" && Number.isFinite(Number(rawSplitWt)) && Number(rawSplitWt) >= 0
          ? Math.round(Number(rawSplitWt) * 10) / 10
          : null;
      const syncedSplit = freshOrder?.id
        ? buildBagSyncFieldsFromOrder(freshOrder, freshVer, {
            bagId: newBag.id,
            collectionName: targetCol,
            preferredService: chosenService,
            preferredLane: chosenLane,
            explicitClothCount: parsedSplitCnt,
          })
        : {};
      const splitBase = {
        ...syncedSplit,
        status: "at_store",
        bag_stage: "at_store_intake",
        service_lane: chosenLane,
        slot_id: cleanSlot || null,
        current_order_id: freshOrder?.id || savedOrderId,
        current_collection: targetCol,
        current_customer_name: syncedSplit.current_customer_name || activeBag.current_customer_name || freshOrder?.userName || freshOrder?.customerName || "",
        current_service: canonicalServiceDisplay(chosenLane) || syncedSplit.current_service || chosenService,
        ...(syncedSplit.service_breakdown ? { service_breakdown: syncedSplit.service_breakdown } : {}),
        area_zone: syncedSplit.area_zone || activeBag.area_zone || freshOrder?.area || "",
        split_note: splitNote.trim(),
        ...(parsedSplitCnt !== null
          ? { cloth_count: parsedSplitCnt, cloth_count_verified: parsedSplitCnt, verified_cloth_count: parsedSplitCnt }
          : {}),
        ...(parsedSplitWt !== null ? { weight_kg: parsedSplitWt } : {}),
      };
      const newBagPayload = {
        ...splitBase,
        ...(!newBag.assigned_at ? { assigned_at: serverTimestamp() } : {}),
        updated_at: serverTimestamp(),
      };
      batch.set(doc(db, "jute_bags", newBag.id), newBagPayload, { merge: true });

      if (cleanSlot) {
        const sl = slots.find((s) => s.slotId === cleanSlot);
        const nextIds = Array.from(new Set([...(sl?.bagIds || []), newBag.id]));
        batch.set(
          doc(db, "dark_store_slots", cleanSlot),
          {
            slotId: cleanSlot,
            bagIds: nextIds,
            usedUnits: nextIds.length,
            ...(cleanSlot === "CR1" || cleanSlot === "CR2" ? { isCrate: true, capacity: 25 } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      let nextBagsList = null;
      let nextJuteIds = null;
      if (freshOrder?.id) {
        let existingBags = Array.isArray(freshOrder.bags) ? [...freshOrder.bags] : [];
        if (!existingBags.some((x) => String(x?.bagId || x?.bag_id || "").trim() === activeBag.id)) {
          existingBags = upsertOrderBagEntry(existingBags, {
            bagId: activeBag.id,
            service: activeBag.current_service || "Laundry",
          });
        }
        existingBags = upsertOrderBagEntry(existingBags, {
          bagId: newBag.id,
          service: newBagPayload.current_service,
          ...(splitNote.trim() ? { splitNote: splitNote.trim() } : {}),
        });
        nextBagsList = existingBags;
        nextJuteIds = Array.from(
          new Set([...(Array.isArray(freshOrder.juteBagIds) ? freshOrder.juteBagIds : []), activeBag.id, newBag.id])
        );
        batch.set(
          doc(db, targetCol, freshOrder.id),
          { bags: nextBagsList, juteBagIds: nextJuteIds, bagFlow: "per-order-v2", updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      await batch.commit();

      const clientNewPatch = {
        ...splitBase,
        ...(!newBag.assigned_at ? { assigned_at: new Date().toISOString() } : {}),
        updated_at: new Date().toISOString(),
      };
      const patchedBagObj = { ...newBag, ...clientNewPatch };
      onBagsPatched?.([{ id: newBag.id, patch: clientNewPatch }]);
      if (freshOrder?.id && nextBagsList) {
        setOrderCollection(targetCol);
        setOrderDoc({ ...freshOrder, bags: nextBagsList, juteBagIds: nextJuteIds, bagFlow: "per-order-v2" });
      }

      const newCode = bagDisplayCode(newBag);
      await addDoc(collection(db, "bag_assignment_history"), {
        event: "bag_added_split",
        action: "bag_added_split",
        bag_id: newBag.id,
        sibling_bag_id: activeBag.id,
        bag_code: newCode,
        order_id: freshOrder?.id || savedOrderId,
        ...(freshOrder?.globalOrderNumber || activeBag.order_global_number ? { order_number: String(freshOrder?.globalOrderNumber || activeBag.order_global_number) } : {}),
        ...(freshOrder?.userName || freshOrder?.customerName || activeBag.current_customer_name ? { customer_name: String(freshOrder?.userName || freshOrder?.customerName || activeBag.current_customer_name) } : {}),
        service: newBagPayload.current_service,
        slot_id: cleanSlot || null,
        previous_slot_id: null,
        from_stage: null,
        to_stage: newBagPayload.bag_stage || "at_store_intake",
        actor_name: user?.name || user?.email || "Admin",
        by: user?.email || "admin",
        actor_id: user?.email || "admin",
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});

      logStaffActivity({
        action: "dark_store_bag_split_added",
        portal: "b2b",
        role: user?.role || "",
        emailOverride: user?.email || "",
        nameOverride: user?.name || "",
        uidOverride: user?.uid || "",
        details: `Added bag ${newCode} (${newBagPayload.current_service}) to Order #${freshOrder?.globalOrderNumber || savedOrderId}`,
      });

      const orderLabel = `#${freshOrder?.globalOrderNumber || savedOrderId}`;
      onSaved?.(`Attached bag ${newCode} to Order ${orderLabel}`);
      setSplitSuccessInfo({ id: newBag.id, code: newCode, bagObj: patchedBagObj, orderLabel });
      setSelectedFreeBagId("");
      setTargetBagSearch("");
      setSplitClothCount("");
      setSplitWeightKg("");
      setSplitSlotId("");
      const nextBagIndex = Math.max(2, (nextJuteIds?.length || linkedBags.length + 1) + 1);
      setSplitNote(`Split load · Bag ${nextBagIndex}`);
      window.setTimeout(() => targetBagInputRef.current?.focus(), 40);
    } catch (e) {
      setError(e?.message || "Could not add bag to order.");
    } finally {
      setSaving(false);
    }
  };

  const handleExecuteMoveToOrder = async () => {
    if (!canEdit || !foundTargetOrder) return;
    const isConflictReassign = Boolean(activeBag?.conflict_flag);
    const effectivePrevOrderId = savedOrderId || String(activeBag?.conflict_order_id || "").trim();
    if (foundTargetOrder.id === savedOrderId) {
      setError("Bag is already on this order.");
      return;
    }
    const targetLabel = foundTargetOrder.globalOrderNumber || foundTargetOrder.id;
    const prevLabel = activeBag?.conflict_order_number || orderDoc?.globalOrderNumber || effectivePrevOrderId;
    if (isConflictReassign) {
      const ok = window.confirm(
        `Reassign conflicted bag ${bagDisplayCode(activeBag)} to Order #${targetLabel}?\n\nThis will clear the conflict${effectivePrevOrderId ? ` and AUTOMATICALLY mark previous Order #${prevLabel} as DELIVERED` : ""}.`
      );
      if (!ok) return;
    }
    setSaving(true);
    setError("");
    try {
      const actor = user?.email || user?.name || "admin";
      const actorUid = user?.uid || "";
      const batch = writeBatch(db);
      const targetCol = foundTargetOrder._collection || "cartdetails";
      const prevLoaded = effectivePrevOrderId ? await fetchFreshOrderDoc(effectivePrevOrderId, activeBag.current_collection) : null;
      const targetLoaded = await fetchFreshOrderDoc(foundTargetOrder.id, targetCol);
      const freshPrev = prevLoaded?.data || (effectivePrevOrderId === orderDoc?.id ? orderDoc : null);
      const freshPrevCol = prevLoaded?.col || orderCollection || "cartdetails";
      const freshTarget = targetLoaded?.data || foundTargetOrder;
      const freshTargetVer = targetLoaded?.verDoc || null;
      const freshTargetCol = targetLoaded?.col || targetCol;

      if (freshPrev?.id) {
        const nextOldBags = (Array.isArray(freshPrev.bags) ? freshPrev.bags : []).filter(
          (x) => (x?.bagId || x?.bag_id) !== activeBag.id
        );
        const filterOut = (arr) => (Array.isArray(arr) ? arr.filter((x) => x !== activeBag.id) : undefined);
        const oldPatch = {
          bags: nextOldBags,
          juteBagIds: filterOut(freshPrev.juteBagIds) || [],
          updatedAt: serverTimestamp(),
        };
        if (Array.isArray(freshPrev.readyBagIds)) oldPatch.readyBagIds = filterOut(freshPrev.readyBagIds);
        if (Array.isArray(freshPrev.deliveryJuteBagIds)) oldPatch.deliveryJuteBagIds = filterOut(freshPrev.deliveryJuteBagIds);
        if (isConflictReassign) {
          Object.assign(oldPatch, {
            status: "delivered",
            zoneStatus: "delivered",
            deliveredAt: serverTimestamp(),
            deliveredMarkedAt: serverTimestamp(),
            deliveryCompletedAt: serverTimestamp(),
            deliveredMarkedBy: actor,
            deliveredMarkedByEmail: actor,
            deliveredMarkedByUid: actorUid,
            deliveredReason: "conflict_bag_reassigned",
            lastEditedBy: actor,
            lastEditedByName: actor,
            lastEditedByRole: "admin",
            lastEditedVia: "admin_portal",
            lastEditedAt: serverTimestamp(),
            juteBagsDelivered: true,
            juteBagsDeliveredAt: serverTimestamp(),
            deliveredJuteBagIds: arrayUnion(activeBag.id),
            conflictFlag: false,
            conflictStatus: "resolved",
            conflictResolved: true,
            conflictResolvedAt: serverTimestamp(),
            conflictResolvedBy: actor,
            conflictResolvedByUid: actorUid,
            conflictResolvedByBagId: activeBag.id,
            conflictResolvedToOrderId: freshTarget.id,
            conflictResolutionNote: `Bag ${bagDisplayCode(activeBag)} reassigned to Order #${targetLabel}`,
            conflictBagIds: arrayRemove(activeBag.id),
          });
        }
        batch.set(doc(db, freshPrevCol, freshPrev.id), oldPatch, { merge: true });
      }
      if (isConflictReassign) {
        const oldSlots = Array.from(new Set([activeBag.slot_id, activeBag.conflict_slot_id].filter(Boolean)));
        for (const sid of oldSlots) {
          const sl = slots.find((s) => s.slotId === sid);
          if (sl) {
            const nextIds = (sl.bagIds || []).filter((x) => x !== activeBag.id);
            batch.set(
              doc(db, "dark_store_slots", sid),
              { bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
              { merge: true }
            );
          }
        }
      }
      // Pull full order reference details + 4-bucket breakdown from target order onto this bag
      const moveSyncFields = buildBagSyncFieldsFromOrder(freshTarget, freshTargetVer, {
        bagId: activeBag.id,
        collectionName: freshTargetCol,
        preferredService: "",
        preferredLane: "",
      });
      const nextTargetBags = upsertOrderBagEntry(freshTarget.bags, {
        bagId: activeBag.id,
        service: moveSyncFields.current_service || "Wash & Fold",
        ...(moveSyncFields.cloth_count != null ? { clothCount: moveSyncFields.cloth_count } : {}),
      });
      const nextTargetJuteIds = Array.from(
        new Set([...(Array.isArray(freshTarget.juteBagIds) ? freshTarget.juteBagIds : []), activeBag.id])
      );
      batch.set(
        doc(db, freshTargetCol, freshTarget.id),
        {
          bags: nextTargetBags,
          juteBagIds: nextTargetJuteIds,
          bagFlow: "per-order-v2",
          service_breakdown: moveSyncFields.service_breakdown,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      const moveBase = {
        ...moveSyncFields,
        status: activeBag.status && activeBag.status !== "unassigned" ? activeBag.status : "at_store",
        bag_stage: isConflictReassign ? "at_store_intake" : (activeBag.bag_stage || "at_store_intake"),
        ...(isConflictReassign
          ? {
              slot_id: null,
              conflict_flag: false,
              conflict_status: "resolved",
              conflict_reason: null,
              conflict_slot_id: null,
              conflict_order_id: null,
              conflict_order_number: null,
              conflict_customer_name: null,
              conflict_resolved_by: actor,
              conflict_resolved_by_uid: actorUid,
              awaiting_crate_return: false,
            }
          : { awaiting_crate_return: false }),
        current_order_id: freshTarget.id,
        current_collection: freshTargetCol,
      };
      batch.set(
        doc(db, "jute_bags", activeBag.id),
        {
          ...moveBase,
          ...(isConflictReassign ? { conflict_resolved_at: serverTimestamp() } : {}),
          ...(!activeBag.assigned_at ? { assigned_at: serverTimestamp() } : {}),
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );
      await batch.commit();

      onBagsPatched?.([
        {
          id: activeBag.id,
          patch: {
            ...moveBase,
            ...(isConflictReassign ? { conflict_resolved_at: new Date().toISOString() } : {}),
            ...(!activeBag.assigned_at ? { assigned_at: new Date().toISOString() } : {}),
            updated_at: new Date().toISOString(),
          },
        },
      ]);

      await addDoc(collection(db, "bag_assignment_history"), {
        event: isConflictReassign ? "conflict_resolved_reassigned" : "bag_moved_order",
        action: isConflictReassign ? "conflict_resolved_reassigned" : "bag_moved_order",
        bag_id: activeBag.id,
        bag_code: bagDisplayCode(activeBag),
        previous_order_id: effectivePrevOrderId || null,
        order_id: freshTarget.id,
        ...(freshTarget?.globalOrderNumber ? { order_number: String(freshTarget.globalOrderNumber) } : {}),
        ...(freshTarget?.userName || freshTarget?.customerName ? { customer_name: String(freshTarget.userName || freshTarget.customerName) } : {}),
        previous_slot_id: activeBag.slot_id || null,
        slot_id: moveBase.slot_id !== undefined ? moveBase.slot_id : (activeBag.slot_id || null),
        from_stage: activeBag.bag_stage || null,
        to_stage: moveBase.bag_stage || null,
        previous_order_marked_delivered: isConflictReassign && Boolean(freshPrev?.id),
        actor_name: user?.name || user?.email || "Admin",
        by: actor,
        actor_id: actor,
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});

      logStaffActivity({
        action: isConflictReassign ? "dark_store_conflict_reassigned" : "dark_store_bag_moved_order",
        portal: "b2b",
        role: user?.role || "",
        emailOverride: actor,
        nameOverride: user?.name || "",
        uidOverride: actorUid,
        details: isConflictReassign
          ? `Resolved conflict on bag ${bagDisplayCode(activeBag)} -> Order #${targetLabel}${effectivePrevOrderId ? ` (prev Order #${prevLabel} auto-marked delivered)` : ""}`
          : `Moved bag ${bagDisplayCode(activeBag)} -> Order #${targetLabel}`,
      });

      onSaved?.(
        isConflictReassign
          ? `Reassigned ${bagDisplayCode(activeBag)} -> Order #${targetLabel}${effectivePrevOrderId ? ` · Order #${prevLabel} marked Delivered` : ""}`
          : `Moved ${bagDisplayCode(activeBag)} -> Order #${targetLabel}`
      );
      onClose?.();
    } catch (e) {
      setError(e?.message || "Could not move bag to target order.");
    } finally {
      setSaving(false);
    }
  };

  const handleSendBagNote = async () => {
    const cleanText = noteInput.trim();
    if (!canEdit || !cleanText || sendingNote) return;
    setSendingNote(true);
    setError("");
    try {
      const authorName = String(user?.name || user?.email || "Admin").trim();
      const authorRole = user?.role === "manager" ? "manager" : "admin";
      const entry = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        text: cleanText,
        authorName,
        authorRole,
        authorId: String(user?.uid || user?.email || "admin"),
        createdAtMs: Date.now(),
      };
      await updateDoc(doc(db, "jute_bags", activeBag.id), {
        bag_notes: arrayUnion(entry),
        latest_bag_note: cleanText,
        latest_bag_note_by: authorName,
        latest_bag_note_role: authorRole,
        latest_bag_note_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      setBagNotes((prev) => [...prev, entry]);
      setNoteInput("");
      onSaved?.(`Added note on bag ${bagDisplayCode(activeBag)}`);
    } catch (err) {
      setError(err?.message || "Could not send bag note.");
    } finally {
      setSendingNote(false);
    }
  };

  const handlePlaceInCrate = async (crateId) => {
    if (!canEdit || !activeBag?.id || saving) return;
    setSaving(true);
    setError("");
    try {
      const batch = writeBatch(db);
      const prevSlot = String(activeBag.slot_id || "").trim();
      const bagPatch = {
        status: "unassigned",
        slot_id: crateId,
        awaiting_crate_return: false,
        updated_at: serverTimestamp(),
      };
      batch.set(doc(db, "jute_bags", activeBag.id), bagPatch, { merge: true });
      if (prevSlot && prevSlot !== crateId) {
        const oldSl = slots.find((s) => s.slotId === prevSlot);
        if (oldSl) {
          const nextOldIds = (oldSl.bagIds || []).filter((x) => x !== activeBag.id);
          batch.set(
            doc(db, "dark_store_slots", prevSlot),
            { bagIds: nextOldIds, usedUnits: nextOldIds.length, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      }
      const crateSl = slots.find((s) => s.slotId === crateId);
      const nextCrateIds = Array.from(new Set([...(crateSl?.bagIds || []), activeBag.id]));
      batch.set(
        doc(db, "dark_store_slots", crateId),
        { slotId: crateId, bagIds: nextCrateIds, usedUnits: nextCrateIds.length, updatedAt: serverTimestamp() },
        { merge: true }
      );
      await batch.commit();
      formDirtyRef.current = false;
      setForm((prev) => ({ ...prev, status: "unassigned", slot_id: crateId }));
      onBagsPatched?.([
        {
          id: activeBag.id,
          patch: {
            status: "unassigned",
            slot_id: crateId,
            awaiting_crate_return: false,
            updated_at: new Date().toISOString(),
          },
        },
      ]);
      onSaved?.(`Placed ${bagDisplayCode(activeBag)} in ${crateId === "CR1" ? "Crate 1 (CR1)" : "Crate 2 (CR2)"}`);
    } catch (err) {
      setError(err?.message || "Failed to place bag in crate.");
    } finally {
      setSaving(false);
    }
  };

  const handleQuickFreeBag = () => {
    if (!canEdit) return;
    laneTouchedRef.current = false;
    stageTouchedRef.current = false;
    setLinkedOrderLookup(null);
    if (!savedOrderId) {
      setOrderDoc(null);
      setVerDoc(null);
    }
    set({
      status: "unassigned",
      bag_stage: "",
      slot_id: "",
      assigned_worker_id: "",
      assigned_worker_name: "",
      current_order_id: "",
      current_customer_name: "",
      current_service: "",
      priority_pinned: false,
      priority_pin_note: "",
      reason: form.reason || "Force-released / cleared bag manually",
    });
  };

  const [pendingBagImpact, setPendingBagImpact] = useState(null);

  const handleSave = (e) => {
    e.preventDefault();
    if (!canEdit) return;
    setError("");
    const prevSlotCheck = String(activeBag.slot_id || "").trim().toUpperCase();
    const nextSlotCheck = String(form.slot_id || "").trim().toUpperCase();
    const rawOrderPreview = form.current_order_id.trim();
    const statusInputPreview = rawOrderPreview && form.status === "unassigned" ? "at_store" : (form.status || "unassigned");
    const isCrateCheck = nextSlotCheck === "CR1" || nextSlotCheck === "CR2";
    const plannedSlotCheck = statusInputPreview === "unassigned" ? (isCrateCheck ? nextSlotCheck : "") : nextSlotCheck;
    let shareNote = null;
    if (plannedSlotCheck && plannedSlotCheck !== prevSlotCheck && !isCrateCheck) {
      const targetSlotDoc = (slots || []).find((s) => s.slotId === plannedSlotCheck);
      const liveIds = (bags || [])
        .filter((b) => b.id !== activeBag.id && String(b.slot_id || "").trim().toUpperCase() === plannedSlotCheck)
        .map((b) => bagDisplayCode(b) || b.id);
      const otherIds = liveIds.length > 0
        ? liveIds
        : Array.from(new Set([...(targetSlotDoc?.bagIds || [])])).filter((id) => id && id !== activeBag.id);
      if (otherIds.length >= 3) {
        setError(`Rack ${plannedSlotCheck} is already full (3/3 max). Pick another slot.`);
        return;
      }
      if (otherIds.length >= 1) {
        shareNote = {
          tone: "warn",
          title: `Shares rack ${plannedSlotCheck} (${otherIds.length + 1}/3 bags)`,
          detail: `This slot already holds ${otherIds.slice(0, 3).join(", ")}. Confirming places this bag in the same slot.`,
        };
      }
    }
    const impact = analyzeBagOverrideConsequences({
      bagCode: bagDisplayCode(activeBag) || activeBag.id,
      before: {
        status: activeBag.status || "unassigned",
        stage: activeBag.bag_stage || "",
        lane: activeBag.lane || "",
        slotId: activeBag.slot_id || "",
        orderId: activeBag.current_order_id || "",
      },
      next: {
        status: statusInputPreview,
        stage: statusInputPreview === "unassigned" ? "" : (form.bag_stage || ""),
        lane: form.lane || "",
        slotId: plannedSlotCheck,
        orderId: rawOrderPreview,
      },
    });
    if (shareNote) {
      impact.hasChanges = true;
      impact.consequences.push(shareNote);
      if (impact.severity === "info") impact.severity = "warn";
    }
    if (impact.hasChanges) {
      setPendingBagImpact(impact);
      return;
    }
    executeSave();
  };

  const executeSave = async () => {
    setError("");
    setSaving(true);
    try {
      const reason = form.reason.trim() || "Manual dark store override";
      const prevSlotId = String(activeBag.slot_id || "").trim();
      const nextSlotId = String(form.slot_id || "").trim();
      const prevOrderId = String(activeBag.current_order_id || "").trim();
      const rawOrderInput = form.current_order_id.trim();

      // Prevent silent wipe when an Order ID was entered while Bag Status stayed "unassigned"
      const effectiveStatusInput = rawOrderInput && form.status === "unassigned" ? "at_store" : (form.status || "unassigned");
      const effectiveStageInput =
        effectiveStatusInput === "unassigned"
          ? null
          : form.bag_stage || (rawOrderInput && form.status === "unassigned" ? "at_store_intake" : null);

      const targetOrderLoaded =
        effectiveStatusInput !== "unassigned" && rawOrderInput
          ? await fetchFreshOrderDoc(rawOrderInput, activeBag.current_collection)
          : null;
      const nextOrderId =
        effectiveStatusInput === "unassigned"
          ? ""
          : targetOrderLoaded?.data?.id || rawOrderInput.replace(/^#/, "");

      const isSwitchingOrder = Boolean(nextOrderId && nextOrderId !== prevOrderId);
      const derivedOnSave =
        effectiveStatusInput !== "unassigned" && targetOrderLoaded?.data && isSwitchingOrder && !stageTouchedRef.current
          ? deriveBagStageAndStatusFromOrder(targetOrderLoaded.data)
          : null;
      const effectiveStatus = derivedOnSave ? derivedOnSave.bagStatus : effectiveStatusInput;
      const effectiveStage = derivedOnSave ? derivedOnSave.bagStage : effectiveStageInput;

      const prevOrderLoaded =
        prevOrderId && (prevOrderId !== nextOrderId || effectiveStatus === "unassigned")
          ? await fetchFreshOrderDoc(prevOrderId, activeBag.current_collection)
          : null;

      const rawCnt = String(form.cloth_count ?? "").trim();
      const parsedCnt = rawCnt !== "" && Number.isFinite(Number(rawCnt)) && Number(rawCnt) >= 0 ? Math.round(Number(rawCnt)) : null;
      const rawWt = String(form.weight_kg ?? "").trim();
      const parsedWt = rawWt !== "" && Number.isFinite(Number(rawWt)) && Number(rawWt) >= 0 ? Math.round(Number(rawWt) * 10) / 10 : null;

      const cleanWorkerId = effectiveStatus === "unassigned" ? "" : String(form.assigned_worker_id || "").trim();
      const resolvedWorkerObj = cleanWorkerId ? (workers || []).find((w) => w.id === cleanWorkerId) : null;
      const cleanWorkerName = cleanWorkerId
        ? String(resolvedWorkerObj?.name || form.assigned_worker_name || cleanWorkerId).trim()
        : "";
      const workerChanged = cleanWorkerId !== String(activeBag.assigned_worker_id || "").trim();

      const syncedOrderFields =
        effectiveStatus !== "unassigned" && targetOrderLoaded?.data?.id
          ? buildBagSyncFieldsFromOrder(
              targetOrderLoaded.data,
              targetOrderLoaded.verDoc || (targetOrderLoaded.data.id === orderDoc?.id ? verDoc : null),
              {
                bag: isSwitchingOrder ? null : activeBag,
                bagId: activeBag.id,
                collectionName: targetOrderLoaded.col,
                preferredService: laneTouchedRef.current
                  ? canonicalServiceDisplay(form.service_lane)
                  : isSwitchingOrder
                    ? form.current_service.trim() || ""
                    : form.current_service.trim() || activeBag.current_service || "",
                preferredLane: laneTouchedRef.current || !isSwitchingOrder ? form.service_lane || "" : "",
                explicitClothCount: parsedCnt,
              }
            )
          : {};

      const resolvedCustomerName = nextOrderId
        ? (form.current_customer_name.trim() ||
            syncedOrderFields.current_customer_name ||
            targetOrderLoaded?.data?.userName ||
            targetOrderLoaded?.data?.customerName ||
            null)
        : null;

      const isCrateSlot = nextSlotId === "CR1" || nextSlotId === "CR2";
      const resolvedServiceLane =
        effectiveStatus === "unassigned"
          ? null
          : isSwitchingOrder && !laneTouchedRef.current
            ? syncedOrderFields.service_lane || form.service_lane || null
            : form.service_lane || syncedOrderFields.service_lane || null;
      const laneExplicitlyChanged =
        laneTouchedRef.current &&
        Boolean(resolvedServiceLane && resolvedServiceLane !== (activeBag.service_lane || ""));
      const currentServiceTrimmed = form.current_service.trim();
      let resolvedCurrentService = nextOrderId
        ? (laneExplicitlyChanged
            ? canonicalServiceDisplay(resolvedServiceLane)
            : isSwitchingOrder && !laneTouchedRef.current
              ? syncedOrderFields.current_service || currentServiceTrimmed || canonicalServiceDisplay(resolvedServiceLane) || null
              : currentServiceTrimmed || syncedOrderFields.current_service || null)
        : null;
      const washFromLaneSave = washBucketFromHint(resolvedServiceLane);
      const washFromSvcSave = washBucketFromHint(resolvedCurrentService);
      if (resolvedCurrentService && washFromLaneSave && washFromSvcSave && washFromLaneSave !== washFromSvcSave) {
        resolvedCurrentService = canonicalServiceDisplay(resolvedServiceLane);
      }

      const resolvedBagBreakdown = syncedOrderFields.service_breakdown || null;

      const bagBase = {
        ...(effectiveStatus === "unassigned" ? {} : syncedOrderFields),
        ...(effectiveStatus !== "unassigned" && resolvedBagBreakdown ? { service_breakdown: resolvedBagBreakdown } : {}),
        status: effectiveStatus,
        bag_stage: effectiveStage,
        service_lane: resolvedServiceLane,
        slot_id: effectiveStatus === "unassigned" ? (isCrateSlot ? nextSlotId : null) : (nextSlotId || null),
        ...(effectiveStatus === "unassigned" && isCrateSlot ? { awaiting_crate_return: false } : {}),
        ...(effectiveStatus !== "unassigned" ? { awaiting_crate_return: false } : {}),
        assigned_worker_id: cleanWorkerId || null,
        assigned_worker_name: cleanWorkerId ? cleanWorkerName : null,
        ...(cleanWorkerId
          ? (workerChanged || !activeBag.assigned_worker_at
              ? { assigned_worker_at: serverTimestamp(), assigned_worker_by: user?.email || "admin" }
              : {})
          : { assigned_worker_at: null, assigned_worker_by: null }),
        ...(effectiveStatus === "unassigned"
          ? {
              cloth_count: null,
              cloth_count_verified: null,
              verified_cloth_count: null,
              weight_kg: null,
              order_total_kg: null,
              order_total_pieces: null,
              order_global_number: null,
              service_breakdown: null,
              order_items_summary: "",
              current_customer_phone: null,
              area_lat: null,
              area_lng: null,
              lane_overridden_by_manager: false,
              order_source: null,
              subscription_order: false,
            }
          : {
              ...(parsedCnt !== null
                ? { cloth_count: parsedCnt, cloth_count_verified: parsedCnt, verified_cloth_count: parsedCnt }
                : {}),
              ...(parsedWt !== null ? { weight_kg: parsedWt } : {}),
              ...(laneExplicitlyChanged ? { lane_overridden_by_manager: true } : {}),
            }),
        current_order_id: nextOrderId || null,
        current_collection: targetOrderLoaded?.col || (nextOrderId ? activeBag.current_collection || "cartdetails" : null),
        current_customer_name: resolvedCustomerName,
        current_service: resolvedCurrentService,
        priority_pinned: effectiveStatus === "unassigned" ? false : Boolean(form.priority_pinned),
        priority_pin_note: effectiveStatus === "unassigned" ? "" : (form.priority_pinned ? form.priority_pin_note.trim() : ""),
      };

      const bagPatch = {
        ...bagBase,
        ...(effectiveStatus !== "unassigned" && !activeBag.assigned_at ? { assigned_at: serverTimestamp() } : {}),
        updated_at: serverTimestamp(),
        manual_override_at: serverTimestamp(),
        manual_override_by: user?.email || "admin",
      };

      const batch = writeBatch(db);
      batch.set(doc(db, "jute_bags", activeBag.id), bagPatch, { merge: true });

      const finalSlotId = bagPatch.slot_id || "";
      if (prevSlotId && prevSlotId !== finalSlotId) {
        const oldSlot = slots.find((s) => s.slotId === prevSlotId);
        const nextOldIds = (oldSlot?.bagIds || []).filter((id) => id !== activeBag.id);
        batch.set(
          doc(db, "dark_store_slots", prevSlotId),
          { bagIds: nextOldIds, usedUnits: nextOldIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }
      if (finalSlotId && finalSlotId !== prevSlotId) {
        const newSlot = slots.find((s) => s.slotId === finalSlotId);
        const nextNewIds = Array.from(new Set([...(newSlot?.bagIds || []), activeBag.id]));
        batch.set(
          doc(db, "dark_store_slots", finalSlotId),
          { bagIds: nextNewIds, usedUnits: nextNewIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      const aliasSet = new Set(
        [activeBag.id, activeBag.short_code, activeBag.pending_short_code]
          .filter(Boolean)
          .map((x) => String(x).trim().toUpperCase())
      );

      const orderChanges = {};
      const bagStageChanged = bagPatch.bag_stage !== (activeBag.bag_stage || null);
      const nextBagIsReady = bagPatch.bag_stage === "ready_for_dispatch" || bagPatch.bag_stage === "rescheduled_return";
      if (orderDoc && orderDoc.id) {
        const fullCheck = evaluateOrderFullDelivery({
          orderDoc,
          bags,
          overrideBagId: activeBag.id,
          overrideStage: bagPatch.bag_stage,
        });
        const isPartReady = !fullCheck.allReady && fullCheck.readyCount > 0;
        orderChanges.partialDeliveryReady = isPartReady;

        const curOrderSt = effectiveOrderStatus(orderDoc);
        const isTerminal = isTerminalOrderStatus(curOrderSt);
        const requestedReady =
          String(form.orderStatus || "").toLowerCase().trim() === "ready for delivery" ||
          String(form.orderZoneStatus || "").toLowerCase().trim() === "ready_for_delivery" ||
          String(form.orderZoneStatus || "").toLowerCase().trim() === "ready for delivery";

        if (form.orderStatus && form.orderStatus !== orderDoc.status) {
          const nextIsCancel = String(form.orderStatus || "").toLowerCase().includes("cancel");
          const hasDeliveredTrips =
            (Array.isArray(orderDoc.partialDeliveries) && orderDoc.partialDeliveries.length > 0) ||
            (Array.isArray(orderDoc.deliveredJuteBagIds) && orderDoc.deliveredJuteBagIds.length > 0);
          if (nextIsCancel && hasDeliveredTrips) {
            setError("Cannot cancel an order after a part delivery. Settle or edit the remaining bags instead.");
            setSaving(false);
            return;
          }
          if (requestedReady && fullCheck.totalCount > 0 && fullCheck.readyCount === 0) {
            setError(`No active bags are ready yet (0/${fullCheck.totalCount}). Move at least one bag to Ready on Delivery Rack first.`);
            setSaving(false);
            return;
          }
          orderChanges.status = form.orderStatus;
        } else if (bagStageChanged && nextOrderId === orderDoc.id) {
          if (!isTerminal) {
            if (nextBagIsReady && fullCheck.allReady && curOrderSt !== "ready for delivery") {
              orderChanges.status = "ready for delivery";
              orderChanges.zoneStatus = "ready for delivery";
              orderChanges.readyForDeliveryAt = serverTimestamp();
            } else if ((!nextBagIsReady && fullCheck.readyCount === 0) && bagPatch.bag_stage && bagPatch.bag_stage !== "out_for_delivery" && curOrderSt === "ready for delivery") {
              orderChanges.status = "reached laundry facility";
              orderChanges.zoneStatus = "reached laundry facility";
            }
          }
        }
        if ((form.orderZoneStatus || "") !== (orderDoc.zoneStatus || "") && !orderChanges.zoneStatus) {
          if (requestedReady && fullCheck.totalCount > 0 && fullCheck.readyCount === 0) {
            setError(`No active bags are ready yet (0/${fullCheck.totalCount}).`);
            setSaving(false);
            return;
          }
          orderChanges.zoneStatus = form.orderZoneStatus || null;
        }
        if (form.orderNote.trim() !== String(orderDoc.dark_store_note || "").trim()) {
          orderChanges.dark_store_note = form.orderNote.trim();
        }
        if (bagStageChanged && bagPatch.bag_stage !== "out_for_delivery") {
          const prevReady = Array.isArray(orderDoc.readyBagIds) ? orderDoc.readyBagIds : [];
          const prevDel = Array.isArray(orderDoc.deliveryJuteBagIds) ? orderDoc.deliveryJuteBagIds : [];
          const nextReady = nextBagIsReady
            ? Array.from(new Set([...prevReady, activeBag.id]))
            : prevReady.filter((x) => x !== activeBag.id);
          const nextDel = nextBagIsReady
            ? Array.from(new Set([...prevDel, activeBag.id]))
            : prevDel.filter((x) => x !== activeBag.id);
          const sameArray = (a, b) => a.length === b.length && a.every((v, idx) => v === b[idx]);
          if (!sameArray(prevReady, nextReady)) orderChanges.readyBagIds = nextReady;
          if (!sameArray(prevDel, nextDel)) orderChanges.deliveryJuteBagIds = nextDel;
        }
      }

      // Remove from previous order if detached or moved
      const touchedOrderKeys = new Set();
      if (prevOrderLoaded?.data?.id) {
        const pd = prevOrderLoaded.data;
        const { patch: stripPatch } = stripBagAliasesFromOrderDoc(pd, Array.from(aliasSet));
        const prevPatch = {
          ...stripPatch,
          updatedAt: serverTimestamp(),
          ...(pd.id === orderDoc?.id ? orderChanges : {}),
        };
        batch.set(doc(db, prevOrderLoaded.col, pd.id), prevPatch, { merge: true });
        touchedOrderKeys.add(`${prevOrderLoaded.col}::${pd.id}`);
      }
      // Sweep orphan order refs when saving as unassigned (6 parallel array-contains-any queries instead of 48 serial)
      if (effectiveStatus === "unassigned") {
        const rawAliasArr = Array.from(aliasSet);
        const sweepAliases = Array.from(expandBagAliasSet(rawAliasArr)).slice(0, 8);
        if (sweepAliases.length > 0) {
          const sweepResults = await Promise.all(
            ["cartdetails", "hostels_orders"].flatMap((colName) =>
              ["juteBagIds", "deliveryJuteBagIds", "readyBagIds"].map((field) =>
                getDocs(query(collection(db, colName), where(field, "array-contains-any", sweepAliases), limit(25)))
                  .then((qs) => ({ colName, qs }))
                  .catch(() => null)
              )
            )
          );
          for (const res of sweepResults) {
            if (!res?.qs) continue;
            res.qs.docs.forEach((d) => {
              const key = `${res.colName}::${d.id}`;
              if (touchedOrderKeys.has(key)) return;
              const { changed, patch: oPatch } = stripBagAliasesFromOrderDoc(d.data() || {}, rawAliasArr);
              if (!changed) return;
              touchedOrderKeys.add(key);
              batch.set(doc(db, res.colName, d.id), { ...oPatch, updatedAt: serverTimestamp() }, { merge: true });
            });
          }
        }
      }

      // Ensure linked order contains activeBag.id on juteBagIds & bags[]
      if (targetOrderLoaded?.data?.id && nextOrderId && effectiveStatus !== "unassigned") {
        const td = targetOrderLoaded.data;
        const winWashBucket = laneExplicitlyChanged ? washBucketFromHint(resolvedServiceLane) : "";
        const winSvcLabel = winWashBucket ? canonicalServiceDisplay(resolvedServiceLane) : "";
        const existingBags = upsertOrderBagEntry(td.bags, {
          bagId: activeBag.id,
          service: bagPatch.current_service || "Wash & Fold",
          ...(resolvedServiceLane ? { lane: resolvedServiceLane } : {}),
        });
        const nextJuteIds = Array.from(
          new Set([...(Array.isArray(td.juteBagIds) ? td.juteBagIds : []), activeBag.id])
        );
        const washSyncPatch = {};
        if (winWashBucket && Array.isArray(td.riderAcceptedCategories) && td.riderAcceptedCategories.length > 0) {
          const updatedCats = [];
          const seenCats = new Set();
          for (const c of td.riderAcceptedCategories) {
            const val = String(c || "").trim();
            if (val && !seenCats.has(val.toLowerCase())) {
              seenCats.add(val.toLowerCase());
              updatedCats.push(val);
            }
          }
          if (winSvcLabel && !seenCats.has(winSvcLabel.toLowerCase())) {
            updatedCats.push(winSvcLabel);
          }
          washSyncPatch.riderAcceptedCategories = updatedCats;
        }
        const targetPatch = {
          bags: existingBags,
          juteBagIds: nextJuteIds,
          bagFlow: "per-order-v2",
          updatedAt: serverTimestamp(),
          ...washSyncPatch,
          ...(td.id === orderDoc?.id ? orderChanges : {}),
        };
        batch.set(doc(db, targetOrderLoaded.col, td.id), targetPatch, { merge: true });
      } else if (
        orderDoc &&
        orderDoc.id &&
        Object.keys(orderChanges).length > 0 &&
        prevOrderLoaded?.data?.id !== orderDoc.id
      ) {
        orderChanges.updatedAt = serverTimestamp();
        batch.set(doc(db, orderCollection || "cartdetails", orderDoc.id), orderChanges, { merge: true });
      }

      await batch.commit();

      onBagsPatched?.([
        {
          id: activeBag.id,
          patch: {
            ...bagBase,
            ...(cleanWorkerId && (workerChanged || !activeBag.assigned_worker_at)
              ? { assigned_worker_at: new Date().toISOString(), assigned_worker_by: user?.email || "admin" }
              : {}),
            ...(effectiveStatus !== "unassigned" && !activeBag.assigned_at
              ? { assigned_at: new Date().toISOString() }
              : {}),
            updated_at: new Date().toISOString(),
          },
        },
      ]);

      await addDoc(collection(db, "bag_assignment_history"), {
        action: "manual_override",
        bag_id: activeBag.id,
        bag_code: bagDisplayCode(activeBag),
        order_id: nextOrderId || displayOrderId || null,
        ...(targetOrderLoaded?.data?.globalOrderNumber || orderDoc?.globalOrderNumber || activeBag?.order_global_number ? { order_number: String(targetOrderLoaded?.data?.globalOrderNumber || orderDoc?.globalOrderNumber || activeBag?.order_global_number) } : {}),
        ...(targetOrderLoaded?.data?.userName || targetOrderLoaded?.data?.customerName || orderDoc?.userName || orderDoc?.customerName || activeBag?.current_customer_name ? { customer_name: String(targetOrderLoaded?.data?.userName || targetOrderLoaded?.data?.customerName || orderDoc?.userName || orderDoc?.customerName || activeBag?.current_customer_name) } : {}),
        from_stage: activeBag.bag_stage || null,
        to_stage: bagPatch.bag_stage || null,
        previous_slot_id: activeBag.slot_id || null,
        slot_id: bagPatch.slot_id || null,
        actor_name: user?.name || user?.email || "Admin",
        before: {
          status: activeBag.status || null,
          bag_stage: activeBag.bag_stage || null,
          service_lane: activeBag.service_lane || null,
          slot_id: activeBag.slot_id || null,
          assigned_worker_id: activeBag.assigned_worker_id || null,
          assigned_worker_name: activeBag.assigned_worker_name || null,
          current_order_id: activeBag.current_order_id || null,
          order_status: orderDoc?.status || null,
          zone_status: orderDoc?.zoneStatus || null,
        },
        after: {
          status: bagPatch.status,
          bag_stage: bagPatch.bag_stage,
          service_lane: bagPatch.service_lane,
          slot_id: bagPatch.slot_id,
          assigned_worker_id: bagPatch.assigned_worker_id,
          assigned_worker_name: bagPatch.assigned_worker_name,
          current_order_id: bagPatch.current_order_id,
          order_status: orderChanges.status ?? orderDoc?.status ?? null,
          zone_status: orderChanges.zoneStatus ?? orderDoc?.zoneStatus ?? null,
        },
        reason,
        by: user?.email || "admin",
        actor_id: user?.email || "admin",
        portal: "b2b",
        at: serverTimestamp(),
        timestamp: serverTimestamp(),
      }).catch(() => {});

      logStaffActivity({
        action: "dark_store_manual_override",
        portal: "b2b",
        role: user?.role || "",
        emailOverride: user?.email || "",
        nameOverride: user?.name || "",
        uidOverride: user?.uid || "",
        details: `Manual override on bag ${bagDisplayCode(activeBag)}${nextOrderId ? ` (Order ${nextOrderId})` : ""}: stage=${bagPatch.bag_stage || "none"}, slot=${bagPatch.slot_id || "none"}${bagPatch.assigned_worker_name ? `, worker=${bagPatch.assigned_worker_name}` : ""}${orderChanges.status ? `, orderStatus=${orderChanges.status}` : ""} · Reason: ${reason}`,
      });

      const laneChangedNote = laneExplicitlyChanged
        ? " · Reminder: bag edits do not auto-reprice the customer bill, open Order Workbench to sync."
        : "";
      onSaved?.(`Saved manual override for bag ${bagDisplayCode(activeBag)}${laneChangedNote}`);
      onClose?.();
    } catch (err) {
      setError(err?.message || "Could not save override.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        startedOnBackdropRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        const ok = startedOnBackdropRef.current && e.target === e.currentTarget;
        startedOnBackdropRef.current = false;
        if (ok && !saving) onClose?.();
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Inspect or Override Bag"
        onSubmit={handleSave}
        onKeyDown={(e) => {
          if (e.key === "Enter" && e.target?.tagName === "INPUT") {
            e.preventDefault();
          }
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl border p-5 console-scroll"
        style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-hairline)", boxShadow: "var(--shadow-lg)" }}
      >
        {/cancel/i.test(String(form.orderStatus || orderDoc?.status || orderDoc?.zoneStatus || "")) || orderDoc?.deleted === true ? (
          <div
            className="flex items-center gap-3 rounded-xl border px-4 py-3"
            style={{ backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }}
          >
            <FiAlertTriangle size={18} className="shrink-0" />
            <div>
              <div className="text-[13px] font-semibold">STOP · CANCELLED ORDER — DO NOT PROCESS</div>
              <div className="text-xs opacity-90">Do not wash, dry, iron, or pack this bag. Release or segregate it immediately.</div>
            </div>
          </div>
        ) : null}

        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-2 text-[var(--accent-ink)]">
              <FiPackage size={18} />
            </span>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Inspect / Override Bag <span className="font-mono">{bagDisplayCode(activeBag)}</span>
              </h2>
              <p className="text-xs text-slate-500">
                Bag ID: <span className="font-mono">{activeBag.id}</span>
                {displayOrderId ? (
                  <>
                    {" "}· Linked Order: <span className="font-mono font-bold text-slate-700">{displayOrderId}</span>
                    {!savedOrderId ? <span className="ml-1 text-emerald-700 font-semibold">(Save below to link)</span> : null}
                  </>
                ) : " · No order linked"}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <FiX size={18} />
          </button>
        </div>

        {bagBillMismatch.hasMismatch && (
          <div className="rounded-xl border-2 border-amber-400 bg-amber-50 p-3.5 space-y-2">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide text-amber-950">
                  <FiAlertTriangle size={15} className="text-amber-700 shrink-0" />
                  Bill &amp; Bag Sync Warning
                </div>
                <ul className="space-y-1 text-xs text-amber-900">
                  {bagBillMismatch.issues.map((iss) => (
                    <li key={iss.code}>
                      <span className={iss.severity === "critical" ? "font-extrabold text-red-800" : "font-bold"}>
                        {iss.title}
                      </span>
                      {iss.detail ? <span className="text-amber-800"> · {iss.detail}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
              <button
                type="button"
                onClick={() => {
                  const qNum = orderDoc?.globalOrderNumber || displayOrderId;
                  onClose?.();
                  navigate(`/admin/order-editor?q=${encodeURIComponent(String(qNum || ""))}`);
                }}
                className="shrink-0 rounded-lg bg-amber-900 px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-amber-950"
              >
                Open Order &amp; Sync Bill
              </button>
            </div>
            <p className="text-[10.5px] font-semibold text-amber-800">
              Note: changing a bag&apos;s service lane or count here does not automatically reprice the customer bill.
            </p>
          </div>
        )}

        {activeBag?.conflict_flag && (
          <div
            className="rounded-xl border-2 p-3.5 space-y-2.5"
            style={{ backgroundColor: "#fdf4ff", borderColor: "#e879f9" }}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-black uppercase tracking-wide" style={{ color: "#a21caf" }}>
                  <FiAlertTriangle size={15} />
                  Conflicted Bag Detected
                </div>
                <p className="mt-1 text-xs font-semibold text-slate-800">
                  {activeBag.conflict_order_number || activeBag.conflict_order_id || activeBag.current_order_id
                    ? `Prev Order #${activeBag.conflict_order_number || activeBag.conflict_order_id || activeBag.current_order_id}`
                    : "Unlinked conflict"}
                  {activeBag.conflict_customer_name ? ` · ${activeBag.conflict_customer_name}` : ""}
                  {activeBag.conflict_slot_id ? ` · Slot ${activeBag.conflict_slot_id}` : ""}
                </p>
                {activeBag.conflict_reason && (
                  <p className="mt-0.5 text-[11.5px] font-bold" style={{ color: "#a21caf" }}>
                    Reason: {activeBag.conflict_reason}
                  </p>
                )}
              </div>
              <span
                className="rounded-full px-2.5 py-0.5 text-[10px] font-black uppercase text-white"
                style={{ backgroundColor: "#a21caf" }}
              >
                CONFLICT
              </span>
            </div>
            {canEdit && (
              <div className="flex flex-wrap gap-2">
                {onClearBagConflict && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => onClearBagConflict(activeBag)}
                    className="rounded-lg border bg-white px-2.5 py-1.5 text-[11px] font-bold"
                    style={{ borderColor: "#e879f9", color: "#a21caf" }}
                  >
                    Clear Conflict
                  </button>
                )}
                {onMarkOrderDelivered && (activeBag.current_order_id || activeBag.conflict_order_id) && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => onMarkOrderDelivered(activeBag)}
                    className="rounded-lg bg-emerald-700 px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-emerald-800"
                  >
                    Mark Prev Order Delivered
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setError("");
                    setScanOpFeedback(null);
                    setBagOpMode("move_order");
                  }}
                  className="rounded-lg px-2.5 py-1.5 text-[11px] font-extrabold text-white"
                  style={{ backgroundColor: "#a21caf" }}
                >
                  Reassign to Another Order (Auto-Delivered)
                </button>
              </div>
            )}
          </div>
        )}

        {form.status === "unassigned" && activeBag?.awaiting_crate_return && (
          <div className="rounded-xl border-2 border-amber-300 bg-amber-50 p-3 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-amber-950">
            <div>
              <p className="font-extrabold">Unassigned (Order Marked Delivered)</p>
              <p className="text-[11px] font-semibold text-amber-800">
                {activeBag.last_delivered_order_number
                  ? `Order #${activeBag.last_delivered_order_number} marked delivered. `
                  : ""}
                Put this bag in Crate 1 (CR1) or Crate 2 (CR2).
              </p>
            </div>
            {canEdit && (
              <div className="flex gap-1.5">
                {["CR1", "CR2"].map((cid) => (
                  <button
                    key={cid}
                    type="button"
                    disabled={saving}
                    onClick={() => handlePlaceInCrate(cid)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-black ${
                      form.slot_id === cid
                        ? "border-[#1390f1] bg-[#1390f1] text-white"
                        : "border-amber-400 bg-white text-amber-950 hover:bg-amber-100"
                    }`}
                  >
                    {cid === "CR1" ? "Crate 1 (CR1)" : "Crate 2 (CR2)"}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {!canEdit && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900">
            <FiLock size={14} className="shrink-0" />
            <span>Read-only preview. Grant &ldquo;Manual Edit Dark Store Orders/Bags&rdquo; in Staff Accounts to modify stages, slots, or order status.</span>
          </div>
        )}

        {/* Bag fields */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-700">
              <FiEdit3 size={13} /> Bag Workflow &amp; Rack Placement
            </h3>
            {canEdit && (
              <div className="flex flex-wrap items-center gap-1.5">
                {!savedOrderId && onCreateOrderForBag && (
                  <button
                    type="button"
                    onClick={() => onCreateOrderForBag(activeBag)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1390f1] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0d7ad1]"
                  >
                    <FiPlus size={11} /> Create &amp; Link Order
                  </button>
                )}
                {savedOrderId && (
                  <>
                    <button
                      type="button"
                      onClick={() => { setError(""); setScanOpFeedback(null); setSplitSuccessInfo(null); setBagOpMode((m) => (m === "swap" ? "" : "swap")); }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                        bagOpMode === "swap" ? "border-indigo-700 bg-indigo-700 text-white" : "border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                      }`}
                    >
                      <FiRepeat size={11} /> Swap Bag
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setError("");
                        setScanOpFeedback(null);
                        setSplitSuccessInfo(null);
                        setSplitNote(`Split load · Bag ${Math.max(2, linkedBags.length + 1)}`);
                        setBagOpMode((m) => (m === "split" ? "" : "split"));
                      }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                        bagOpMode === "split" ? "border-emerald-700 bg-emerald-700 text-white" : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                      }`}
                    >
                      <FiGitBranch size={11} /> Add / Split Bag
                    </button>
                    <button
                      type="button"
                      onClick={() => { setError(""); setScanOpFeedback(null); setBagOpMode((m) => (m === "move_order" ? "" : "move_order")); }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                        bagOpMode === "move_order" ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <FiMove size={11} /> Move Order
                    </button>
                  </>
                )}
                {savedOrderId && onMarkOrderDelivered && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => onMarkOrderDelivered(activeBag)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-800"
                  >
                    <FiCheckCircle size={11} /> Mark Order as Delivered
                  </button>
                )}
                {!activeBag?.conflict_flag && onMarkBagConflict && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => onMarkBagConflict(activeBag)}
                    className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold"
                    style={{ borderColor: "#e879f9", backgroundColor: "#fdf4ff", color: "#a21caf" }}
                  >
                    <FiAlertTriangle size={11} /> Mark as Conflict
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleQuickFreeBag}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800 hover:bg-amber-100"
                >
                  <FiRefreshCw size={11} /> Unassign &amp; Free Bag
                </button>
              </div>
            )}
          </div>

          {/* Swap / Split / Move Order Action Panel */}
          {canEdit && bagOpMode && (
            <div className="rounded-xl border border-emerald-200 bg-white p-3.5 space-y-3 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-900">
                    {bagOpMode === "swap"
                      ? `Swap ${bagDisplayCode(activeBag)} With a Free Bag`
                      : bagOpMode === "split"
                        ? `Add Extra Bag to Order #${orderDoc?.globalOrderNumber || savedOrderId}`
                        : `Move Bag ${bagDisplayCode(activeBag)} to Another Order`}
                  </span>
                  {(bagOpMode === "swap" || bagOpMode === "split") && (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-extrabold text-emerald-900">
                      {allFreeBags.length} Free Ready
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => { setBagOpMode(""); setScanOpFeedback(null); setSplitSuccessInfo(null); }}
                  className="rounded-lg px-2 py-0.5 text-[11px] font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  Done
                </button>
              </div>

              {(bagOpMode === "swap" || bagOpMode === "split") && (
                <>
                  {/* Currently attached bags pill strip */}
                  {bagOpMode === "split" && linkedBags.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2">
                      <span className="text-[10px] font-extrabold uppercase text-slate-500">
                        Already on Order ({linkedBags.length}):
                      </span>
                      {linkedBags.map((lb) => (
                        <button
                          key={lb.id}
                          type="button"
                          disabled={lb.id === activeBag.id}
                          onClick={() => onSelectBag?.(lb.bagObj || { id: lb.id, current_order_id: savedOrderId })}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                            lb.id === activeBag.id
                              ? "border-[#1390f1] bg-[#1390f1] text-white"
                              : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                          }`}
                        >
                          {lb.displayCode}
                          {lb.clothCount != null && <span className="text-[9.5px] opacity-75">· {lb.clothCount}pcs</span>}
                          {lb.slot_id && <span className="text-[9.5px] opacity-75">@{lb.slot_id}</span>}
                        </button>
                      ))}
                    </div>
                  )}

                  {splitSuccessInfo && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-950">
                      <div className="flex items-center gap-1.5 font-bold">
                        <FiCheckCircle size={14} className="text-emerald-700 shrink-0" />
                        <span>
                          Attached <span className="font-mono font-black">{splitSuccessInfo.code}</span> to Order {splitSuccessInfo.orderLabel}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectBag?.(splitSuccessInfo.bagObj)}
                          className="rounded-lg bg-emerald-700 px-2.5 py-1 text-[10.5px] font-bold text-white hover:bg-emerald-800"
                        >
                          Inspect {splitSuccessInfo.code}
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Scanner-ready bag search bar */}
                  <div className="space-y-1">
                    <div className="relative">
                      <FiSearch size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-emerald-700" />
                      <input
                        ref={targetBagInputRef}
                        value={targetBagSearch}
                        onChange={(e) => {
                          setTargetBagSearch(e.target.value);
                          setSelectedFreeBagId("");
                          setScanOpFeedback(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            e.stopPropagation();
                            handleTargetBagScanEnter(e.currentTarget);
                          }
                        }}
                        placeholder="Scan barcode or search Free bag code (e.g. XQN2)..."
                        className="w-full rounded-xl border-2 border-emerald-200 bg-slate-50 py-2 pl-8 pr-28 font-mono text-xs font-bold text-slate-900 outline-none focus:border-emerald-600 focus:bg-white"
                      />
                      <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                        {targetBagSearch && (
                          <button
                            type="button"
                            onClick={() => {
                              setTargetBagSearch("");
                              setSelectedFreeBagId("");
                              setScanOpFeedback(null);
                              targetBagInputRef.current?.focus();
                            }}
                            className="rounded-md bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700 hover:bg-slate-300"
                          >
                            Clear
                          </button>
                        )}
                        <span className="rounded-md bg-emerald-100 px-1.5 py-0.5 text-[9.5px] font-extrabold text-emerald-900">
                          Scanner Ready
                        </span>
                      </div>
                    </div>
                    <p className="text-[10.5px] text-slate-500">
                      Scan a sticker or type bag code — spaces are ignored and Enter selects without closing this popup.
                    </p>
                  </div>

                  {/* Scan / Selection live match card */}
                  {resolvedCandidateBag && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50/70 px-3 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-[#1390f1] px-2 py-0.5 font-mono text-xs font-black text-white">
                          {bagDisplayCode(resolvedCandidateBag)}
                        </span>
                        <span className="font-bold text-emerald-950">Free bag ready</span>
                        <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-bold text-slate-600 border border-emerald-200">
                          {resolvedCandidateBag.pasted_confirmed_at
                            ? "4-Char Pasted"
                            : resolvedCandidateBag.pending_short_code
                              ? `Pending Paste (${resolvedCandidateBag.pending_short_code})`
                              : isShortCode(resolvedCandidateBag.id)
                                ? "4-Char QR"
                                : "Legacy ID"}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFreeBagId("");
                          setTargetBagSearch("");
                          setScanOpFeedback(null);
                          targetBagInputRef.current?.focus();
                        }}
                        className="text-[11px] font-bold text-slate-600 hover:text-slate-900"
                      >
                        Change
                      </button>
                    </div>
                  )}

                  {conflictingBagMatch && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-800">
                      <span className="flex items-center gap-1.5">
                        <FiAlertTriangle size={13} className="shrink-0" />
                        {conflictingBagMatch.retired_legacy_bag
                          ? `Bag ${bagDisplayCode(conflictingBagMatch)} is a retired legacy sticker.`
                          : `Bag ${bagDisplayCode(conflictingBagMatch)} is active on Order #${conflictingBagMatch.current_order_id}. Unassign it first or pick a Free bag.`}
                      </span>
                      <button
                        type="button"
                        onClick={() => onSelectBag?.(conflictingBagMatch)}
                        className="rounded-lg border border-rose-300 bg-white px-2 py-0.5 text-[10.5px] font-extrabold text-rose-900 hover:bg-rose-100"
                      >
                        Inspect {bagDisplayCode(conflictingBagMatch)}
                      </button>
                    </div>
                  )}

                  {scanOpFeedback && !resolvedCandidateBag && !conflictingBagMatch && (
                    <div
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-bold ${
                        scanOpFeedback.type === "warn"
                          ? "border-amber-200 bg-amber-50 text-amber-900"
                          : "border-slate-200 bg-slate-50 text-slate-700"
                      }`}
                    >
                      {scanOpFeedback.text}
                    </div>
                  )}

                  {/* Full searchable Free bag chip grid (all 286 inventory supported, no 40-bag cap) */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-600">
                        Pick Any Free Bag ({filteredFreeBags.length}{filteredFreeBags.length !== allFreeBags.length ? ` of ${allFreeBags.length}` : ""})
                      </span>
                      <div className="flex items-center gap-1">
                        {[
                          { id: "all", label: "All Free" },
                          { id: "short", label: "4-Char QR" },
                          { id: "legacy", label: "Legacy" },
                        ].map((fTab) => (
                          <button
                            key={fTab.id}
                            type="button"
                            onClick={() => setFreeBagTypeFilter(fTab.id)}
                            className={`rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                              freeBagTypeFilter === fTab.id
                                ? "bg-[#1390f1] text-white"
                                : "bg-[var(--bg-surface)] text-[var(--text-secondary)] border border-[var(--border-hairline)] hover:bg-[var(--bg-hover)]"
                            }`}
                          >
                            {fTab.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    {filteredFreeBags.length === 0 ? (
                      <p className="py-3 text-center text-[11px] text-slate-400">
                        No Free bags match this filter/search.
                      </p>
                    ) : (
                      <div className="max-h-36 overflow-y-auto pr-1 grid grid-cols-3 gap-1.5 sm:grid-cols-5">
                        {filteredFreeBags.map((fb) => {
                          const code = bagDisplayCode(fb);
                          const isSelected = resolvedCandidateBag?.id === fb.id;
                          return (
                            <button
                              key={fb.id}
                              type="button"
                              onClick={() => {
                                setSelectedFreeBagId(fb.id);
                                setError("");
                                setScanOpFeedback({ type: "ok", text: `Ready: ${code} (Free) selected.` });
                              }}
                              title={`${code}${fb.id !== code ? ` (${fb.id})` : ""} · ${fb.pasted_confirmed_at ? "4-Char Pasted" : fb.pending_short_code ? `Pending ${fb.pending_short_code}` : "Legacy"}`}
                              className={`flex flex-col items-start rounded-lg border px-2 py-1.5 text-left transition ${
                                isSelected
                                  ? "border-[#1390f1] bg-[#1390f1] text-white shadow-sm"
                                  : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--accent-soft)]"
                              }`}
                            >
                              <span className="font-mono text-xs font-black leading-tight">{code}</span>
                              <span className={`text-[9px] font-semibold truncate w-full ${isSelected ? "text-emerald-100/80" : "text-slate-400"}`}>
                                {fb.pasted_confirmed_at ? "Pasted" : fb.pending_short_code ? "Pending" : isShortCode(fb.id) ? "4-Char" : "Legacy"}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {bagOpMode === "split" && (() => {
                    const orderWash = washBucketFromHint(orderDoc?.service || form.service_lane || form.current_service || "");
                    const activeOrderWash = Array.isArray(orderDoc?.services) || (orderDoc?.services && typeof orderDoc.services === "object")
                      ? (parsedContents?.serviceBreakdown?.wash_and_iron?.qty > 0 || parsedContents?.serviceBreakdown?.wash_and_iron?.kg > 0
                          ? "wash_and_iron"
                          : (parsedContents?.serviceBreakdown?.wash_and_fold?.qty > 0 || parsedContents?.serviceBreakdown?.wash_and_fold?.kg > 0 ? "wash_and_fold" : ""))
                      : orderWash;
                    return (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 space-y-2.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[10px] font-extrabold uppercase text-slate-500">Service Preset:</span>
                        {SPLIT_SERVICE_PRESETS.map((preset) => {
                          const active = splitService.trim().toLowerCase() === preset.toLowerCase();
                          const presetLane = inferLaneFromSvc(preset);
                          return (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => {
                                setSplitService(preset);
                                setSplitLane(presetLane);
                              }}
                              className={`rounded-lg border px-2 py-0.5 text-[10.5px] font-bold transition ${
                                active
                                  ? "border-emerald-700 bg-emerald-700 text-white"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                              }`}
                            >
                              {preset}
                            </button>
                          );
                        })}
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Service Label</label>
                          <input
                            value={splitService}
                            onChange={(e) => {
                              setSplitService(e.target.value);
                              setSplitLane(inferLaneFromSvc(e.target.value));
                            }}
                            placeholder="e.g. Wash & Iron"
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Workflow Lane</label>
                          <select
                            value={splitLane}
                            onChange={(e) => {
                              const nl = e.target.value;
                              setSplitLane(nl);
                              setSplitService(canonicalServiceDisplay(nl));
                            }}
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold"
                          >
                            {WORKFLOW_LANES.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Rack (optional)</label>
                          <select
                            value={splitSlotId}
                            onChange={(e) => setSplitSlotId(e.target.value)}
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                          >
                            <option value="">Floor / Unracked</option>
                            {sortedSlots.filter((s) => !s.archivedLegacy && !s.excluded).map((s) => (
                              <option key={s.slotId} value={s.slotId}>{s.slotId} ({(s.bagIds || []).length}/{s.capacity ?? 1})</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Clothes in New Bag (optional)</label>
                          <input
                            type="number"
                            min="0"
                            value={splitClothCount}
                            onChange={(e) => setSplitClothCount(e.target.value)}
                            placeholder="Piece count (e.g. 4)"
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Weight in New Bag (kg)</label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            value={splitWeightKg}
                            onChange={(e) => setSplitWeightKg(e.target.value)}
                            placeholder="e.g. 2.5"
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-bold"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="mb-1 block text-[10px] font-bold uppercase text-slate-500">Split Note</label>
                          <input
                            value={splitNote}
                            onChange={(e) => setSplitNote(e.target.value)}
                            placeholder="Split label (e.g. Split load · Bag 2)"
                            className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                    );
                  })()}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-500">
                      {resolvedCandidateBag
                        ? `Ready to ${bagOpMode === "swap" ? "swap with" : "attach"} ${bagDisplayCode(resolvedCandidateBag)}`
                        : "Scan or click a Free bag above to enable"}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => { setBagOpMode(""); setScanOpFeedback(null); setSplitSuccessInfo(null); }}
                        className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={saving || !resolvedCandidateBag}
                        onClick={bagOpMode === "swap" ? handleExecuteSwapBag : handleExecuteAddSplitBag}
                        className="rounded-xl bg-[#1390f1] px-4 py-1.5 text-xs font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-40"
                      >
                        {saving
                          ? "Working..."
                          : bagOpMode === "swap"
                            ? resolvedCandidateBag
                              ? `Swap -> ${bagDisplayCode(resolvedCandidateBag)}`
                              : "Confirm Bag Swap"
                            : resolvedCandidateBag
                              ? `Attach ${bagDisplayCode(resolvedCandidateBag)} to Order`
                              : "Attach Additional Bag to Order"}
                      </button>
                    </div>
                  </div>
                </>
              )}

              {bagOpMode === "move_order" && (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      value={targetOrderInput}
                      onFocus={() => setTargetOrderOpen(true)}
                      onChange={(e) => {
                        setTargetOrderInput(e.target.value);
                        setTargetOrderOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.stopPropagation();
                          handleLookupTargetOrder();
                        }
                      }}
                      placeholder="Search name, phone, #order, area, or bag..."
                      className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold"
                    />
                    <button
                      type="button"
                      disabled={lookupOrderBusy}
                      onClick={handleLookupTargetOrder}
                      className="rounded-xl border border-slate-300 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-800 hover:bg-slate-200"
                    >
                      {lookupOrderBusy ? "Finding..." : "Find Order"}
                    </button>
                  </div>
                  {targetOrderOpen && targetOrderHits.length > 0 && (
                    <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                      {targetOrderHits.map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          onClick={() => {
                            setFoundTargetOrder(o);
                            setTargetOrderInput(String(o.globalOrderNumber || o.id));
                            setTargetOrderOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-emerald-50"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-slate-900 truncate">
                              #{o.globalOrderNumber || o.id} · {o.userName || o.customerName || o.name || "Customer"}
                            </div>
                            <div className="text-[10.5px] text-slate-500 truncate">
                              {[o.status, o.userMobile || o.phoneNumber, o.area || o.areaKey || o.hostel].filter(Boolean).join(" · ")}
                            </div>
                          </div>
                          <span className="shrink-0 text-[10.5px] font-bold text-emerald-700">Select</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {foundTargetOrder && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs">
                      <div>
                        <strong>#{foundTargetOrder.globalOrderNumber || foundTargetOrder.id}</strong> ·{" "}
                        {foundTargetOrder.userName || foundTargetOrder.customerName || "Customer"} ({foundTargetOrder._collection})
                      </div>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={handleExecuteMoveToOrder}
                        className="rounded-lg bg-emerald-700 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-800"
                      >
                        {saving ? "Moving..." : "Move Here"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Unified Process & Delivery Rack Overview */}
          {(() => {
            const stageOrder = {
              at_store_intake: 0,
              picked_up: 0,
              pre_treating: 1,
              in_wash_dry: 1,
              ready_for_finishing: 2,
              in_finishing: 2,
              sun_drying: 2,
              ready_for_dispatch: 3,
              rescheduled_return: 3,
              out_for_delivery: 4,
            };
            const activeStep = stageOrder[form.bag_stage || "at_store_intake"] ?? 0;
            const curSlotClean = String(form.slot_id || "").trim().toUpperCase();
            const sugSlotClean = String(placementRec?.slotId || "").trim().toUpperCase();
            const targetRackPrefix = String(placementRec?.matchedRack || "").trim().toUpperCase();
            const slotMismatch = !placementRec?.noRackNeeded && curSlotClean && targetRackPrefix && !curSlotClean.startsWith(targetRackPrefix);
            return (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-slate-700">
                    Process &amp; Rack Placement
                  </span>
                  {placementRec?.deliveryRack && (
                    <span className="rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[10.5px] font-extrabold text-[var(--accent-ink)]">
                      {placementRec.deliveryAreaMatched || "Delivery Area"} &rarr; Rack {placementRec.deliveryRack}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {["Intake", "Wash/Prep", "Finish", "Ready Rack", "Delivery"].map((lbl, idx) => (
                    <div
                      key={lbl}
                      className={`rounded-lg border py-1 text-center text-[10px] font-extrabold ${
                        idx === activeStep
                          ? "border-[#1390f1] bg-[#1390f1] text-white"
                          : idx < activeStep
                            ? "border-slate-300 bg-slate-200 text-slate-800"
                            : "border-slate-200 bg-white text-slate-400"
                      }`}
                    >
                      {idx + 1}. {lbl}
                    </div>
                  ))}
                </div>
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-2.5 py-2 ${
                    slotMismatch ? "border-amber-400" : "border-slate-200"
                  }`}
                >
                  <div className="text-xs text-slate-800">
                    <div className="font-extrabold">
                      {placementRec?.displayTarget || "Pick a Rack"}
                      {curSlotClean ? ` · Current Rack: ${curSlotClean}` : " · Not on rack yet"}
                    </div>
                    <div className={`text-[10.5px] font-semibold ${slotMismatch ? "text-amber-700" : "text-slate-500"}`}>
                      {slotMismatch
                        ? `Current rack ${curSlotClean} does not match ${placementRec?.reason}`
                        : placementRec?.reason}
                    </div>
                  </div>
                  {canEdit && (
                    <div className="flex gap-1.5">
                      {sugSlotClean && curSlotClean !== sugSlotClean && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => set({ slot_id: sugSlotClean })}
                          className="rounded-lg bg-[#1390f1] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#0d7ad1]"
                        >
                          Use {sugSlotClean}
                        </button>
                      )}
                      {placementRec?.noRackNeeded && curSlotClean && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => set({ slot_id: "" })}
                          className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-800"
                        >
                          Clear Rack ({curSlotClean})
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* 1-Click Quick Stage Pills */}
          {canEdit && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-extrabold uppercase text-slate-400">Quick Stage:</span>
              {[
                ["at_store_intake", "Intake", "at_store"],
                ["in_wash_dry", "Wash/Dry", "at_store"],
                ["sun_drying", "Sun Drying", "at_store"],
                ["ready_for_finishing", "To Finish", "at_store"],
                ["in_finishing", "Iron/Fold", "at_store"],
                ["ready_for_dispatch", "Ready on Rack", "at_store"],
                ["out_for_delivery", "Out for Delivery", "out_for_delivery"],
              ].map(([stId, lbl, bagSt]) => (
                <button
                  key={stId}
                  type="button"
                  onClick={() => {
                    stageTouchedRef.current = true;
                    set({
                      bag_stage: stId,
                      status: bagSt,
                      ...(stId === "sun_drying" ? { slot_id: "" } : {}),
                    });
                  }}
                  className={`rounded-lg border px-2 py-0.5 text-[10.5px] font-bold transition ${
                    form.bag_stage === stId
                      ? "border-[#1390f1] bg-[#1390f1] text-white"
                      : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Bag Stage</label>
              <select
                disabled={!canEdit || saving}
                value={form.bag_stage}
                onChange={(e) => {
                  stageTouchedRef.current = true;
                  set({ bag_stage: e.target.value });
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                <option value="">None / Cleared</option>
                {BAG_STAGES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Bag Status</label>
              <select
                disabled={!canEdit || saving}
                value={form.status}
                onChange={(e) => {
                  const nextSt = e.target.value;
                  if (nextSt === "unassigned") {
                    laneTouchedRef.current = false;
                    stageTouchedRef.current = false;
                    set({
                      status: "unassigned",
                      bag_stage: "",
                      slot_id: form.slot_id === "CR1" || form.slot_id === "CR2" ? form.slot_id : "",
                      assigned_worker_id: "",
                      assigned_worker_name: "",
                      current_order_id: "",
                      current_customer_name: "",
                      current_service: "",
                      priority_pinned: false,
                      priority_pin_note: "",
                    });
                    setLinkedOrderLookup(null);
                    if (!savedOrderId) {
                      setOrderDoc(null);
                      setVerDoc(null);
                    }
                  } else {
                    stageTouchedRef.current = true;
                    set({
                      status: nextSt,
                      bag_stage: form.bag_stage || "at_store_intake",
                    });
                  }
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                {BAG_STATUSES.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Workflow Lane</label>
              <select
                disabled={!canEdit || saving}
                value={form.service_lane}
                onChange={(e) => {
                  laneTouchedRef.current = true;
                  set({
                    service_lane: e.target.value,
                    current_service: canonicalServiceDisplay(e.target.value),
                  });
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                {WORKFLOW_LANES.map((l) => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Rack / Crate</label>
              <select
                disabled={!canEdit || saving}
                value={form.slot_id}
                onChange={(e) => set({ slot_id: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                <option value="">Not on rack (Keep in Crate 1 / Crate 2 if free)</option>
                {sortedSlots.map((sl) => (
                  <option key={sl.slotId} value={sl.slotId}>
                    {sl.slotId} ({liveSlotCounts.get(sl.slotId) || 0}/{sl.capacity ?? 1}{sl.excluded ? " · OFF" : ""})
                  </option>
                ))}
              </select>
              {form.status === "unassigned" && (
                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[10.5px] font-bold text-slate-700">
                  <span>Unassigned Bag: Put in Crate 1 (CR1) or Crate 2 (CR2)</span>
                  <span className="flex gap-1">
                    {["CR1", "CR2"].map((cid) => (
                      <button
                        key={cid}
                        type="button"
                        disabled={!canEdit || saving}
                        onClick={() => set({ slot_id: cid })}
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-black border ${
                          form.slot_id === cid
                            ? "border-[#1390f1] bg-[#1390f1] text-white"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {cid === "CR1" ? "Crate 1" : "Crate 2"}
                      </button>
                    ))}
                  </span>
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Linked Order (Name, Phone, #Order, Area, Bag)</label>
              <div className="flex gap-1.5">
                <input
                  disabled={!canEdit || saving}
                  value={form.current_order_id}
                  onFocus={() => { if (canEdit) setLinkedOrderOpen(true); }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setLinkedOrderLookup(null);
                    setLinkedOrderOpen(true);
                    if (!nextVal.trim() && !savedOrderId) {
                      setOrderDoc(null);
                      setVerDoc(null);
                    }
                    if (nextVal.trim() && form.status === "unassigned") {
                      set({
                        current_order_id: nextVal,
                        status: "at_store",
                        bag_stage: form.bag_stage || "at_store_intake",
                      });
                    } else {
                      set({ current_order_id: nextVal });
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      handleLookupLinkedOrder();
                    }
                  }}
                  placeholder="Search name, phone, #order, area, or bag..."
                  className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 disabled:bg-slate-100"
                />
                {canEdit && (
                  <button
                    type="button"
                    disabled={saving || linkedLookupBusy}
                    onClick={handleLookupLinkedOrder}
                    className="shrink-0 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                    title="Search orders by name, phone, area, bag code, or Order #"
                  >
                    {linkedLookupBusy ? "..." : "Find"}
                  </button>
                )}
              </div>
              {canEdit && linkedOrderOpen && linkedOrderHits.length > 0 && (
                <div className="mt-1.5 max-h-48 overflow-y-auto rounded-xl border border-slate-200 bg-white divide-y divide-slate-100">
                  {linkedOrderHits.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => applyLinkedOrderSelection(o)}
                      className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-emerald-50"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-extrabold text-slate-900 truncate">
                          #{o.globalOrderNumber || o.id} · {o.userName || o.customerName || o.name || "Customer"}
                        </div>
                        <div className="text-[10px] text-slate-500 truncate">
                          {[o.status, o.userMobile || o.phoneNumber, o.area || o.areaKey || o.hostel].filter(Boolean).join(" · ")}
                        </div>
                      </div>
                      <span className="shrink-0 text-[10px] font-bold text-emerald-700">Link</span>
                    </button>
                  ))}
                </div>
              )}
              {linkedOrderLookup && (
                <div className="mt-1.5 flex items-center gap-2 text-[10.5px] font-bold text-emerald-700">
                  <CustomerAvatar
                    userId={linkedOrderLookup.userId || linkedOrderLookup.uid || ""}
                    phone={linkedOrderLookup.userMobile || linkedOrderLookup.phone || ""}
                    name={linkedOrderLookup.userName || linkedOrderLookup.customerName || "Customer"}
                    size={32}
                  />
                  <span>
                    Matched #{linkedOrderLookup.globalOrderNumber || linkedOrderLookup.id} ·{" "}
                    {linkedOrderLookup.userName || linkedOrderLookup.customerName || "Customer"}
                    {form.current_service ? ` · ${form.current_service}` : ""}
                    {linkedOrderLookup.status ? ` · ${linkedOrderLookup.status}` : ""}
                    {!savedOrderId ? " · Save below to link" : ""}
                  </span>
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Customer Name (on bag)</label>
              <input
                disabled={!canEdit || saving}
                value={form.current_customer_name}
                onChange={(e) => set({ current_customer_name: e.target.value })}
                placeholder="Customer name"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Items / Clothes in This Bag</label>
              <input
                type="number"
                min="0"
                disabled={!canEdit || saving}
                value={form.cloth_count}
                onChange={(e) => set({ cloth_count: e.target.value })}
                placeholder="Piece count for this specific bag"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-800 disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Bag Weight (kg)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                disabled={!canEdit || saving}
                value={form.weight_kg}
                onChange={(e) => set({ weight_kg: e.target.value })}
                placeholder="e.g. 3.5"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-800 disabled:bg-slate-100"
              />
            </div>

            <div className="sm:col-span-2">
              <div className="mb-1 flex items-center justify-between">
                <label className="block text-[11px] font-bold uppercase text-slate-500">Assigned Floor Worker</label>
                {canEdit && form.assigned_worker_id && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => set({ assigned_worker_id: "", assigned_worker_name: "" })}
                    className="text-[11px] font-bold text-amber-700 hover:underline"
                  >
                    Clear Assignment
                  </button>
                )}
              </div>
              <select
                disabled={!canEdit || saving}
                value={form.assigned_worker_id}
                onChange={(e) => {
                  const wid = e.target.value;
                  const found = (workers || []).find((w) => w.id === wid);
                  set({
                    assigned_worker_id: wid,
                    assigned_worker_name: found?.name || "",
                  });
                }}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                <option value="">Unassigned (Auto-Split Queue)</option>
                {onFloorWorkers.length > 0 && (
                  <optgroup label="On Floor (Active Shift)">
                    {onFloorWorkers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.store_role || w.role || "floor"})
                      </option>
                    ))}
                  </optgroup>
                )}
                {offShiftWorkers.length > 0 && (
                  <optgroup label="Off Shift / Other Workers">
                    {offShiftWorkers.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.store_role || w.role || "floor"})
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 items-center pt-1">
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800">
              <input
                type="checkbox"
                disabled={!canEdit || saving}
                checked={form.priority_pinned}
                onChange={(e) => set({ priority_pinned: e.target.checked })}
              />
              Pin Bag to Priority Top
            </label>
            <input
              disabled={!canEdit || saving || !form.priority_pinned}
              value={form.priority_pin_note}
              onChange={(e) => set({ priority_pin_note: e.target.value })}
              placeholder="Priority note shown to floor workers"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 disabled:bg-slate-100"
            />
          </div>

          {/* Two-Way Bag Notes (Manager <-> Rider) */}
          <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-700">
                <FiMessageSquare size={12} className="text-emerald-700" /> Bag Notes (Manager &lt;-&gt; Rider) ({bagNotes.length})
              </span>
              {activeBag?.latest_bag_note && (
                <span className="text-[10px] font-semibold text-slate-400 truncate max-w-[220px]">
                  Latest: {activeBag.latest_bag_note}
                </span>
              )}
            </div>
            {bagNotes.length === 0 ? (
              <p className="text-[11px] text-slate-400">No notes on this bag yet. Add a note for floor staff or the delivery rider.</p>
            ) : (
              <div className="max-h-36 space-y-1.5 overflow-y-auto pr-1">
                {[...bagNotes]
                  .sort((a, b) => Number(b?.createdAtMs || 0) - Number(a?.createdAtMs || 0))
                  .map((n, idx) => {
                    const role = String(n?.authorRole || "staff").toLowerCase();
                    const roleBadge =
                      role === "rider"
                        ? "bg-blue-50 text-blue-800 border-blue-200"
                        : role === "admin" || role === "manager"
                          ? "bg-emerald-50 text-emerald-800 border-emerald-200"
                          : "bg-slate-100 text-slate-700 border-slate-200";
                    const timeStr = n?.createdAtMs
                      ? new Date(Number(n.createdAtMs)).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })
                      : "";
                    return (
                      <div key={n?.id || idx} className="rounded-lg border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className={`rounded border px-1.5 py-0.5 text-[9.5px] font-extrabold uppercase ${roleBadge}`}>
                              {role}
                            </span>
                            <span className="font-bold text-slate-800">{n?.authorName || "Staff"}</span>
                          </div>
                          {timeStr && <span className="text-[10px] text-slate-400">{timeStr}</span>}
                        </div>
                        <p className="mt-1 text-slate-700 leading-snug">{n?.text}</p>
                      </div>
                    );
                  })}
              </div>
            )}
            {canEdit && (
              <div className="flex gap-1.5 pt-1">
                <input
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      handleSendBagNote();
                    }
                  }}
                  placeholder="Write a note visible to Managers, Store & Riders..."
                  className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-800 outline-none focus:border-emerald-600"
                />
                <button
                  type="button"
                  disabled={sendingNote || !noteInput.trim()}
                  onClick={handleSendBagNote}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#1390f1] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-45"
                >
                  <FiSend size={11} /> {sendingNote ? "Sending..." : "Add Note"}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Linked Order Details, Contents & All Linked Bags */}
        {displayOrderId && (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <button
              type="button"
              onClick={() => setOrderDetailsOpen((v) => !v)}
              className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
              title="Click to toggle full order contents and linked bags"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                  Order <span className="font-mono text-emerald-800">#{orderDoc?.globalOrderNumber || displayOrderId}</span>
                </h3>
                {linkedBags.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-extrabold text-indigo-800 border border-indigo-200">
                    <FiLayers size={10} /> {linkedBags.length} Linked Bag{linkedBags.length === 1 ? "" : "s"}
                  </span>
                )}
                {orderDoc && (() => {
                  const fc = evaluateOrderFullDelivery({
                    orderDoc,
                    bags,
                    overrideBagId: activeBag.id,
                    overrideStage: form.bag_stage,
                  });
                  if (!fc.totalCount) return null;
                  return (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${
                        fc.allReady
                          ? "bg-emerald-600 text-white"
                          : "bg-amber-100 text-amber-900 border border-amber-300"
                      }`}
                    >
                      FULL DELIVERY ({fc.readyCount}/{fc.totalCount} READY)
                    </span>
                  );
                })()}
                {parsedContents.totalPieces > 0 && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                    {parsedContents.totalPieces} pcs{parsedContents.weightKg > 0 ? ` · ${parsedContents.weightKg} kg` : ""}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {orderDoc && (
                  <span className="text-[11px] font-semibold text-slate-500">
                    {parsedContents.customerName || activeBag.current_customer_name || "Customer"}
                    {parsedContents.customerPhone ? ` · ${parsedContents.customerPhone}` : ""}
                  </span>
                )}
                <span className="rounded-lg bg-slate-100 p-1 text-slate-600">
                  {orderDetailsOpen ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                </span>
              </div>
            </button>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose?.();
                  navigate(`/admin/order-editor/${encodeURIComponent(displayOrderId)}`);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1390f1] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-[#0d7ad1]"
              >
                <FiEdit3 size={11} /> Open Full Order Editor →
              </button>
            </div>

            {orderLoading ? (
              <p className="text-xs text-slate-400">Loading order record...</p>
            ) : !orderDoc ? (
              <div className="space-y-2">
                <p className="text-xs text-amber-700">Order document not found in cartdetails or hostels_orders (bag record can still be edited above).</p>
                {linkedBags.length > 0 && (
                  <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-2.5">
                    <div className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-900">
                      Other Bags Sharing Order {displayOrderId} ({linkedBags.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {linkedBags.map((lb) => {
                        const isCur = lb.id === activeBag.id;
                        return (
                          <button
                            key={lb.id}
                            type="button"
                            disabled={isCur}
                            onClick={() => onSelectBag?.(lb.bagObj || { id: lb.id, current_order_id: displayOrderId })}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                              isCur
                                ? "border-[#1390f1] bg-[#1390f1] text-white"
                                : "border-indigo-200 bg-white text-slate-800 hover:border-[#1390f1]"
                            }`}
                          >
                            <span className="font-mono font-black">{lb.displayCode}</span>
                            {lb.clothCount != null && (
                              <span className={`rounded px-1 py-0.5 text-[9.5px] font-bold ${isCur ? "bg-white/20 text-white" : "bg-blue-50 text-blue-800"}`}>
                                {lb.clothCount} pcs
                              </span>
                            )}
                            {lb.latestBagNote && (
                              <FiMessageSquare size={10} className={isCur ? "text-white" : "text-amber-600"} title={lb.latestBagNote} />
                            )}
                            {lb.slot_id && <span className="font-mono text-[10px] opacity-80">[{lb.slot_id}]</span>}
                            {isCur && <span className="text-[9px] uppercase text-white/90">This Bag</span>}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {orderDetailsOpen && (
                  <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50/80 p-3 sm:grid-cols-2">
                    {/* Customer & Riders */}
                    <div className="space-y-1.5 text-xs">
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Customer &amp; Riders</div>
                      <div className="flex items-center gap-1.5 font-bold text-slate-900">
                        <FiUser size={12} className="text-emerald-700" />
                        {parsedContents.customerName || activeBag.current_customer_name || "Customer"}
                      </div>
                      {parsedContents.customerPhone && (
                        <div className="flex items-center gap-1.5 text-slate-600">
                          <FiPhone size={11} className="text-slate-400" /> {parsedContents.customerPhone}
                        </div>
                      )}
                      {parsedContents.addressText && (
                        <div className="flex items-start gap-1.5 text-[11px] text-slate-600">
                          <FiMapPin size={11} className="mt-0.5 shrink-0 text-slate-400" />
                          <span>{parsedContents.addressText}</span>
                        </div>
                      )}
                      {(parsedContents.pickupRider || parsedContents.deliveryRider) && (
                        <div className="flex items-start gap-1.5 text-[11px] text-slate-600">
                          <FiTruck size={11} className="mt-0.5 shrink-0 text-slate-400" />
                          <span>
                            {parsedContents.pickupRider ? `Pickup: ${parsedContents.pickupRider}` : ""}
                            {parsedContents.pickupRider && parsedContents.deliveryRider ? " · " : ""}
                            {parsedContents.deliveryRider ? `Delivery: ${parsedContents.deliveryRider}` : ""}
                          </span>
                        </div>
                      )}
                      <div className="flex flex-wrap gap-1.5 pt-1 text-[10.5px]">
                        {parsedContents.amount > 0 && (
                          <span className="rounded-md bg-white px-2 py-0.5 font-bold text-slate-800 border border-slate-200">
                            ₹{parsedContents.amount.toLocaleString("en-IN")}
                            {parsedContents.paymentStatus ? ` · ${parsedContents.paymentStatus}` : ""}
                          </span>
                        )}
                        {orderDoc.pickupDate && (
                          <span className="rounded-md bg-white px-2 py-0.5 font-semibold text-slate-600 border border-slate-200">
                            Pickup: {String(orderDoc.pickupDate)}
                          </span>
                        )}
                        {orderDoc.dropDate && (
                          <span className="rounded-md bg-white px-2 py-0.5 font-semibold text-slate-600 border border-slate-200">
                            Drop: {String(orderDoc.dropDate)}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Order Contents */}
                    <div className="space-y-1.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">Order Contents</span>
                        <span className="text-[10px] font-bold text-slate-600">
                          {parsedContents.totalPieces || 0} pcs{parsedContents.weightKg > 0 ? ` · ${parsedContents.weightKg} kg` : ""}
                        </span>
                      </div>
                      {parsedContents.lines.length === 0 ? (
                        <p className="text-[11px] text-slate-400">No itemized services recorded on order.</p>
                      ) : (
                        <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                          {parsedContents.lines.map((line, idx) => (
                            <div
                              key={`${line.label}-${idx}`}
                              className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px]"
                            >
                              <div className="min-w-0 truncate font-semibold text-slate-800">
                                {line.label}
                                {line.note ? <span className="ml-1 text-[10px] text-slate-400">({line.note})</span> : null}
                              </div>
                              <div className="shrink-0 font-mono text-[10.5px] font-bold text-slate-700">
                                {line.kg > 0 ? `${line.kg} kg` : ""}
                                {line.kg > 0 && line.qty > 0 ? " · " : ""}
                                {line.qty > 0 ? `×${line.qty}` : ""}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      {parsedContents.notes && (
                        <p className="rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[10.5px] text-amber-900">
                          Note: {parsedContents.notes}
                        </p>
                      )}
                    </div>

                    {/* Compulsory 4-Category Segregation Grid */}
                    <div className="sm:col-span-2 rounded-xl border border-emerald-200 bg-white p-2.5">
                      <div className="mb-1.5 flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-emerald-900">
                        <span>Service Segregation (4 Categories)</span>
                        {parsedContents.serviceBreakdown?.other?.qty > 0 && (
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-700">
                            Shoes/Other: {parsedContents.serviceBreakdown.other.qty} pcs
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                        {SERVICE_BUCKETS.map((bkt) => {
                          const cell = parsedContents.serviceBreakdown?.[bkt.key] || { qty: 0, kg: 0 };
                          const active = cell.qty > 0 || cell.kg > 0;
                          return (
                            <div
                              key={bkt.key}
                              className={`rounded-lg border px-2 py-1.5 text-[11px] ${
                                active ? "border-emerald-300 bg-emerald-50/70" : "border-slate-200 bg-slate-50 opacity-70"
                              }`}
                            >
                              <div className="font-extrabold text-slate-800">{bkt.label}</div>
                              <div className="font-mono text-[10.5px] font-bold text-emerald-900">
                                {cell.qty || 0} pcs · {cell.kg || 0} kg
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* All Linked Bags */}
                    {linkedBags.length > 0 && (
                      <div className="sm:col-span-2 rounded-xl border border-indigo-200 bg-white p-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-indigo-900">
                          <span>All Bags Linked to This Order ({linkedBags.length})</span>
                          <span className="font-normal normal-case text-slate-500">Click another bag to inspect it</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {linkedBags.map((lb) => {
                            const isCur = lb.id === activeBag.id;
                            return (
                              <button
                                key={lb.id}
                                type="button"
                                disabled={isCur}
                                onClick={() => onSelectBag?.(lb.bagObj || { id: lb.id, current_order_id: displayOrderId })}
                                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition ${
                                  isCur
                                    ? "border-[#1390f1] bg-[#1390f1] text-white"
                                    : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[#1390f1] hover:bg-[var(--accent-soft)]"
                                }`}
                              >
                                <span className="font-mono font-black">{lb.displayCode}</span>
                                {lb.service && (
                                  <span className={`text-[10px] font-semibold ${isCur ? "text-white/90" : "text-[var(--text-secondary)]"}`}>
                                    · {lb.service}
                                  </span>
                                )}
                                {lb.clothCount != null && (
                                  <span className={`rounded px-1 py-0.5 text-[9.5px] font-extrabold ${isCur ? "bg-white/20 text-white" : "bg-blue-50 text-blue-800"}`}>
                                    {lb.clothCount} pcs
                                  </span>
                                )}
                                {lb.latestBagNote && (
                                  <FiMessageSquare size={10} className={isCur ? "text-white" : "text-amber-600"} title={lb.latestBagNote} />
                                )}
                                {lb.slot_id && (
                                  <span className={`rounded px-1 py-0.5 font-mono text-[9.5px] font-bold ${isCur ? "bg-white/20 text-white" : "border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-ink)]"}`}>
                                    {lb.slot_id}
                                  </span>
                                )}
                                {lb.stageLabel && (
                                  <span className={`text-[9.5px] font-bold ${isCur ? "text-white/85" : "text-[var(--text-muted)]"}`}>
                                    {lb.stageLabel}
                                  </span>
                                )}
                                {lb.isReady && (
                                  <span className="rounded bg-emerald-600 px-1 py-0.5 text-[9px] font-black text-white">READY</span>
                                )}
                                {isCur && (
                                  <span className="rounded bg-white px-1 py-0.5 text-[9px] font-black text-[#0b6cb8]">THIS</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Order Status</label>
                    <select
                      disabled={!canEdit || saving}
                      value={form.orderStatus}
                      onChange={(e) => set({ orderStatus: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
                    >
                      {!form.orderStatus && <option value="">Unset / Keep Current</option>}
                      {statusChoices.map((st) => (
                        <option key={st} value={st}>{st}</option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Dark Store Zone Status</label>
                    <select
                      disabled={!canEdit || saving}
                      value={form.orderZoneStatus}
                      onChange={(e) => set({ orderZoneStatus: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
                    >
                      {zoneStatusChoices.map((z) => (
                        <option key={z.id} value={z.id}>{z.label}</option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2 flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[10px] font-extrabold uppercase text-slate-400">Quick Order Status:</span>
                    {[
                      ["Reached Store", "intake"],
                      ["Washing", "washing"],
                      ["Ironing", "ironing_folding"],
                      ["Ready for Delivery", "ready_for_delivery"],
                      ["Out for Delivery", "out_for_delivery"],
                      ["Delivered", "delivered"],
                    ].map(([oSt, zSt]) => (
                      <button
                        key={oSt}
                        type="button"
                        disabled={!canEdit || saving}
                        onClick={() => set({ orderStatus: oSt, orderZoneStatus: zSt })}
                        className={`rounded-lg border px-2 py-0.5 text-[10.5px] font-bold transition ${
                          form.orderStatus === oSt
                            ? "border-emerald-700 bg-emerald-700 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {oSt}
                      </button>
                    ))}
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Dark Store / Floor Note</label>
                    <input
                      disabled={!canEdit || saving}
                      value={form.orderNote}
                      onChange={(e) => set({ orderNote: e.target.value })}
                      placeholder="Optional note for skipped stage or manual fix"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 disabled:bg-slate-100"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Full Chronological Timeline, Milestones, Notes, Sibling & Co-Occupant Bags */}
        <BagTimelinePanel
          bag={activeBag}
          bags={bags}
          orders={orders}
          orderDoc={orderDoc}
          parsedContents={parsedContents}
          onSelectBag={onSelectBag}
        />

        {canEdit && (
          <div>
            <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Audit Reason (logged)</label>
            <input
              disabled={saving}
              value={form.reason}
              onChange={(e) => set({ reason: e.target.value })}
              placeholder="e.g. Worker skipped drying scan, corrected stage manually"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
            />
          </div>
        )}

        {error && <p className="rounded-xl bg-red-50 p-2.5 text-xs font-semibold text-red-700">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-50"
          >
            {canEdit ? "Cancel" : "Close"}
          </button>
          {canEdit && (
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1390f1] px-4 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-50"
            >
              <FiSave size={13} /> {saving ? "Saving..." : "Save Manual Override"}
            </button>
          )}
        </div>
      </form>
      <ManualEditConfirmModal
        open={Boolean(pendingBagImpact)}
        impact={pendingBagImpact}
        saving={saving}
        onCancel={() => setPendingBagImpact(null)}
        onConfirm={() => {
          setPendingBagImpact(null);
          executeSave();
        }}
      />
    </div>
  );
}
