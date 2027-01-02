import { Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  addDoc,
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  FiAlertTriangle,
  FiEdit2,
  FiGrid,
  FiLayers,
  FiMapPin,
  FiPackage,
  FiPlus,
  FiShield,
  FiSliders,
  FiStar,
  FiTrello,
  FiUsers,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import FloorPlanCanvas from "../components/DarkStore/FloorPlanCanvas";
import ConsoleSkeleton from "../components/ui/ConsoleSkeleton";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import ManualDeliveryPaymentModal from "../components/DarkStore/ManualDeliveryPaymentModal";
import {
  computeManualDeliveryPaymentPatch,
  getManualDeliveryDueState,
  DELIVERY_PAYMENT_OUTCOMES,
} from "../utils/manualDeliveryPayment";
import { lazyWithRetry } from "../utils/lazyWithRetry";

const BagStickerManager = lazyWithRetry(() => import("../components/DarkStore/BagStickerManager"));
const LaneMappingEditor = lazyWithRetry(() => import("../components/DarkStore/LaneMappingEditor"));
const WorkerPinManager = lazyWithRetry(() => import("../components/DarkStore/WorkerPinManager"));
const LiveActivityBoard = lazyWithRetry(() => import("../components/DarkStore/LiveActivityBoard"));
const WorkerBreakPolicyModal = lazyWithRetry(() => import("../components/DarkStore/WorkerBreakPolicyModal"));
const ManualBagOrderEditModal = lazyWithRetry(() => import("../components/DarkStore/ManualBagOrderEditModal"));
const CreateOrderLinkModal = lazyWithRetry(() => import("../components/DarkStore/CreateOrderLinkModal"));
const DelayedOnHoldPanel = lazyWithRetry(() => import("../components/DarkStore/DelayedOnHoldPanel"));
const OpsAlertsSettingsPanel = lazyWithRetry(() => import("../components/DarkStore/OpsAlertsSettingsPanel"));
import { formatActionableError } from "../utils/errorGuidance";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useStoreConfig } from "../hooks/useStoreConfig";
import {
  useSharedDarkStoreSlots,
  useSharedJuteBags,
  useSharedRiders,
  useSharedSalaryWorkers,
} from "../utils/sharedFirestoreCollections";
import { loadPricesDocs } from "../utils/livePrices";
import { auth, db } from "../firebase";
import { useUrlState } from "../hooks/useUrlState";
import { recordDeletionReport } from "../utils/deletionReports";
import {
  bagDisplayCode,
  bagIsInCirculation,
  DEFAULT_B2C_10_RACK_LAYOUT,
  DEFAULT_QUEUE_POLICY,
  evaluateOrderFullDelivery,
  expandBagAliasSet,
  isTerminalOrderStatus,
  laneMeta,
  parseBagCode,
  resolveOrderRouteDate,
  scorePriorityBag,
  stageMeta,
  stripBagAliasesFromOrderDoc,
  todayIstStr,
} from "../utils/darkStore";
import { logStaffActivity } from "../utils/staffActivityLog";

const SUB_TABS = [
  { id: "floor", label: "Floor Map & Racks", icon: FiGrid },
  { id: "bags", label: "Jute Bags & QR Stickers", icon: FiPackage },
  { id: "lanes", label: "5-Lane Service Mapping", icon: FiSliders },
  { id: "workers", label: "Workers, PINs & Shifts", icon: FiUsers },
  { id: "live_board", label: "Live Activity Board", icon: FiTrello },
  { id: "priority", label: "Live Priority Queue", icon: FiStar },
  { id: "delayed_hold", label: "Delayed & On Hold", icon: FiAlertTriangle },
  { id: "settings", label: "Ops & Alerts Settings", icon: FiShield },
];

const todayIst = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);

function istDayBounds(dateStr) {
  const startMs = Date.parse(`${dateStr}T00:00:00.000+05:30`);
  const endMs = Date.parse(`${dateStr}T23:59:59.999+05:30`);
  return {
    startTs: Timestamp.fromMillis(Number.isFinite(startMs) ? startMs : Date.now() - 86400000),
    endTs: Timestamp.fromMillis(Number.isFinite(endMs) ? endMs : Date.now()),
  };
}

export default function AdminDarkStore() {
  const { client, logout, permissions, canAccessTab } = useHostelAuth();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [tab, setTab] = useUrlState("tab", "floor");
  const [selectedRack, setSelectedRack] = useUrlState("rack", "A");
  const [toast, setToast] = useState("");
  const [inspectingBag, setInspectingBag] = useState(null);
  const [createOrderModal, setCreateOrderModal] = useState(null);
  const [confirmReopenWorker, setConfirmReopenWorker] = useState(null);
  const [confirmStaleOpen, setConfirmStaleOpen] = useState(false);
  // Hide ancient stuck/stale orders (> 100h / > 168h / > 200h / > 720h) from Priority Queue by default
  const [maxStaleHours, setMaxStaleHours] = useUrlState("stale", 200);
  const [showStaleOnly, setShowStaleOnly] = useUrlState("staleOnly", false);
  const [pqSearch, setPqSearch] = useState("");
  const [pqSortBy, setPqSortBy] = useState("score");
  const [pqSortDir, setPqSortDir] = useState("desc");
  const [pqStatusFilter, setPqStatusFilter] = useState("all");
  const [pqLaneFilter, setPqLaneFilter] = useState("all");

  const canViewDarkStore = canAccessTab("darkStore");
  const canManageDarkStore = Boolean(permissions?.canEditDarkStore);
  const canEditFloorLayout = Boolean(permissions?.canEditFloorLayout ?? permissions?.canEditDarkStore);
  const canManageBagQrs = Boolean(permissions?.canManageBagQrs ?? permissions?.canEditDarkStore);
  const canEditWorkerPolicies = Boolean(permissions?.canEditWorkerPolicies ?? permissions?.canEditDarkStore);
  const canResetWorkerPins = Boolean(permissions?.canResetWorkerPins ?? permissions?.canEditDarkStore);
  const canManageQueuePolicy = Boolean(permissions?.canManageQueuePolicy);
  const canEditDarkStoreOrders = Boolean(permissions?.canEditDarkStoreOrders);
  const canDeleteRecords = Boolean(permissions?.canDelete);

  const [layout, setLayout] = useState(null);
  const [queuePolicy, setQueuePolicy] = useState(DEFAULT_QUEUE_POLICY);
  const [savingQueuePolicy, setSavingQueuePolicy] = useState(false);
  const [laneRules, setLaneRules] = useState(null);
  const [slots, setSlots] = useState([]);
  const [bags, setBags] = useState([]);
  const [prices, setPrices] = useState([]);
  const [workers, setWorkers] = useState([]);
  const [todayShifts, setTodayShifts] = useState([]);
  const [workerActivityLogs, setWorkerActivityLogs] = useState([]);
  const [boardDate, setBoardDate] = useState(() => todayIst());
  const [boardShifts, setBoardShifts] = useState([]);
  const [boardRiderShifts, setBoardRiderShifts] = useState([]);
  const [boardLogs, setBoardLogs] = useState([]);
  const [boardBagHistory, setBoardBagHistory] = useState([]);
  const [boardRiders, setBoardRiders] = useState([]);
  const [boardOrders, setBoardOrders] = useState([]);
  const [boardLoading, setBoardLoading] = useState(false);
  const [priorityOrders, setPriorityOrders] = useState([]);
  const [extraLinkedOrders, setExtraLinkedOrders] = useState({});
  const fetchedLinkedRef = useRef(new Set());
  const [pastDaysAlert, setPastDaysAlert] = useState(null);
  const [riderDailyOrderCap, setRiderDailyOrderCap] = useState(20);
  const [breakPolicyWorker, setBreakPolicyWorker] = useState(null);
  const [deliveryPayModal, setDeliveryPayModal] = useState(null); // { bag, order, orderId, orderLabel, colName, dueState, submitting }

  const liveInspectingBag = useMemo(
    () => (inspectingBag ? bags.find((b) => b.id === inspectingBag.id) || inspectingBag : null),
    [inspectingBag, bags]
  );

  const handlePatchLocalBags = (patches) => {
    if (!Array.isArray(patches) || patches.length === 0) return;
    const byId = new Map(
      patches.filter((p) => p?.id && p?.patch).map((p) => [p.id, p.patch])
    );
    if (byId.size === 0) return;
    setBags((prev) => {
      const seen = new Set();
      const updated = prev.map((b) => {
        const p = byId.get(b.id);
        if (!p) return b;
        seen.add(b.id);
        return { ...b, ...p };
      });
      for (const [id, patch] of byId.entries()) {
        if (!seen.has(id)) updated.push({ id, ...patch });
      }
      updated.sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true, sensitivity: "base" }));
      return updated;
    });
    setInspectingBag((cur) => {
      if (!cur) return cur;
      const p = byId.get(cur.id);
      return p ? { ...cur, ...p } : cur;
    });
  };

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? "" : cur)), 3500);
  };

  const { config: sharedStoreCfg } = useStoreConfig(canViewDarkStore);
  const { items: sharedSlots } = useSharedDarkStoreSlots(canViewDarkStore);
  const { items: sharedBags } = useSharedJuteBags(canViewDarkStore);
  const { items: sharedWorkers } = useSharedSalaryWorkers(canViewDarkStore);
  const needBoardRiders = canViewDarkStore && tab === "live_board";
  const { items: sharedBoardRiders } = useSharedRiders(needBoardRiders);

  useEffect(() => {
    if (!canViewDarkStore) return;
    setSlots(sharedSlots || []);
  }, [canViewDarkStore, sharedSlots]);

  useEffect(() => {
    if (!canViewDarkStore) return;
    setBags(sharedBags || []);
  }, [canViewDarkStore, sharedBags]);

  useEffect(() => {
    if (!canViewDarkStore) return;
    setWorkers(sharedWorkers || []);
  }, [canViewDarkStore, sharedWorkers]);

  useEffect(() => {
    if (!canViewDarkStore) return;
    const rawCap = Number(sharedStoreCfg?.riderDailyOrderCap);
    setRiderDailyOrderCap(Number.isFinite(rawCap) && rawCap > 0 ? Math.round(rawCap) : 20);
  }, [canViewDarkStore, sharedStoreCfg]);

  useEffect(() => {
    if (!needBoardRiders) return;
    setBoardRiders(sharedBoardRiders || []);
  }, [needBoardRiders, sharedBoardRiders]);

  useEffect(() => {
    if (!canViewDarkStore) return undefined;
    const unsubs = [];

    let tokenRetried = false;
    const onSnapErr = (label) => (err) => {
      const code = String(err?.code || "").toLowerCase();
      if (!tokenRetried && (code.includes("permission-denied") || code.includes("unauthenticated")) && auth.currentUser) {
        tokenRetried = true;
        auth.currentUser.getIdToken(true).catch(() => {});
        return;
      }
      console.error(`AdminDarkStore ${label} sync error:`, err);
      showToast(formatActionableError(err, label));
    };

    unsubs.push(
      onSnapshot(
        doc(db, "dark_store_config", "layout"),
        (snap) => { if (snap.exists()) setLayout(snap.data()); },
        onSnapErr("layout")
      )
    );
    unsubs.push(
      onSnapshot(
        doc(db, "dark_store_config", "queue_policy"),
        (snap) => {
          if (snap.exists()) setQueuePolicy({ ...DEFAULT_QUEUE_POLICY, ...snap.data() });
        },
        () => {}
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, "worker_shifts"), where("date", "==", todayIst())),
        (snap) => {
          setTodayShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        },
        onSnapErr("shifts")
      )
    );
    unsubs.push(
      onSnapshot(
        doc(db, "alerts", `past_days_open_orders_${todayIst()}`),
        (snap) => {
          setPastDaysAlert(snap.exists() ? { id: snap.id, ...snap.data() } : null);
        },
        () => {}
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [canViewDarkStore]);

  // Load recent open orders when Floor Map or Priority Queue is open (boolean dep avoids
  // tearing down & re-reading 350 docs when switching floor <-> priority!).
  const needPriorityOrders = canViewDarkStore && (tab === "priority" || tab === "floor");
  useEffect(() => {
    if (!needPriorityOrders) return undefined;
    let triedFallback = false;
    let unsubCart = () => {};
    const subCart = (ordered) => {
      const qCart = ordered
        ? query(collection(db, "cartdetails"), orderBy("createdAt", "desc"), limit(350))
        : query(collection(db, "cartdetails"), limit(350));
      return onSnapshot(
        qCart,
        (snap) => {
          setPriorityOrders(snap.docs.map((d) => ({ id: d.id, _collection: "cartdetails", ...d.data() })));
        },
        () => {
          if (ordered && !triedFallback) {
            triedFallback = true;
            unsubCart = subCart(false);
          }
        }
      );
    };
    unsubCart = subCart(true);
    return () => {
      unsubCart();
    };
  }, [needPriorityOrders]);

  // Lazy-load `prices` (shared cache) & `lane_rules` only when opening the 5-Lane Mapping tab
  useEffect(() => {
    if (!canViewDarkStore || tab !== "lanes") return undefined;
    let alive = true;
    const unsubRules = onSnapshot(
      doc(db, "dark_store_config", "lane_rules"),
      (snap) => { if (snap.exists()) setLaneRules(snap.data()); },
      (err) => showToast(formatActionableError(err, "Load lane rules"))
    );
    if (prices.length === 0) {
      loadPricesDocs()
        .then((docs) => {
          if (alive) setPrices(docs);
        })
        .catch(() => {});
    }
    return () => {
      alive = false;
      unsubRules();
    };
  }, [canViewDarkStore, tab, prices.length]);

  // Subscribe to today's `worker_activity_logs` when Workers or Live Board tab is open
  // (boolean dep prevents tearing down & re-reading when switching workers <-> live_board!).
  const needWorkerLogs = canViewDarkStore && (tab === "workers" || tab === "live_board");
  useEffect(() => {
    if (!needWorkerLogs) return undefined;
    const unsubLogs = onSnapshot(
      query(collection(db, "worker_activity_logs"), where("date", "==", todayIst())),
      (snap) => {
        const logs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        logs.sort((a, b) => Number(b.timestampMs || 0) - Number(a.timestampMs || 0));
        setWorkerActivityLogs(logs);
      },
      () => {}
    );
    return () => {
      unsubLogs();
    };
  }, [needWorkerLogs]);

  // Lazy-load Trello Live Activity Board & EOD data only when `live_board` tab is active
  useEffect(() => {
    if (!canViewDarkStore || tab !== "live_board") return undefined;
    let alive = true;
    const viewingToday = boardDate === todayIst();
    const { startTs, endTs } = istDayBounds(boardDate);
    setBoardLoading(true);

    let unsubOrders = () => {};
    let triedFallbackOrders = false;
    const subOrders = (ordered) => {
      const qOrders = ordered
        ? query(collection(db, "cartdetails"), orderBy("createdAt", "desc"), limit(250))
        : query(collection(db, "cartdetails"), limit(250));
      return onSnapshot(
        qOrders,
        (snap) => {
          if (alive) setBoardOrders(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        },
        () => {
          if (ordered && !triedFallbackOrders) {
            triedFallbackOrders = true;
            unsubOrders = subOrders(false);
          }
        }
      );
    };
    unsubOrders = subOrders(true);

    let unsubDayShifts = () => {};
    let unsubDayLogs = () => {};
    let unsubBagHist = () => {};
    const unsubRiderShifts = onSnapshot(
      query(collection(db, "rider_shifts"), where("date", "==", boardDate)),
      (snap) => {
        if (alive) setBoardRiderShifts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      () => {}
    );

    if (viewingToday) {
      unsubBagHist = onSnapshot(
        query(
          collection(db, "bag_assignment_history"),
          where("timestamp", ">=", startTs),
          where("timestamp", "<=", endTs),
          limit(800)
        ),
        (snap) => {
          if (alive) {
            setBoardBagHistory(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
            setBoardLoading(false);
          }
        },
        () => { if (alive) setBoardLoading(false); }
      );
    } else {
      Promise.all([
        getDocs(query(collection(db, "worker_shifts"), where("date", "==", boardDate))),
        getDocs(query(collection(db, "worker_activity_logs"), where("date", "==", boardDate))),
        getDocs(
          query(
            collection(db, "bag_assignment_history"),
            where("timestamp", ">=", startTs),
            where("timestamp", "<=", endTs),
            limit(800)
          )
        ).catch(() => ({ docs: [] })),
      ])
        .then(([sSnap, lSnap, hSnap]) => {
          if (!alive) return;
          setBoardShifts(sSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
          const logs = lSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
          logs.sort((a, b) => Number(b.timestampMs || 0) - Number(a.timestampMs || 0));
          setBoardLogs(logs);
          setBoardBagHistory((hSnap.docs || []).map((d) => ({ id: d.id, ...d.data() })));
        })
        .catch(() => {})
        .finally(() => { if (alive) setBoardLoading(false); });
    }

    return () => {
      alive = false;
      unsubOrders();
      unsubDayShifts();
      unsubDayLogs();
      unsubBagHist();
      unsubRiderShifts();
    };
  }, [canViewDarkStore, tab, boardDate]);

  // Seed default workers into Firestore once if collection only came from fallback
  const handleSaveWorker = async (workerObj) => {
    if (workerObj?._policyOnly && workerObj.id) {
      const { id, _policyOnly, name, ...policyFields } = workerObj;
      await updateDoc(doc(db, "salary_workers", id), {
        ...policyFields,
        updatedAt: serverTimestamp(),
      });
      showToast(`Updated break policy for ${name || id}`);
      return;
    }
    const clean = {
      ...workerObj,
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, "salary_workers", clean.id), clean, { merge: true });
    showToast(`Saved worker ${clean.name}`);
  };

  const handleDeleteWorker = async (worker, reason) => {
    try {
      await deleteDoc(doc(db, "salary_workers", worker.id));
    } catch (err) {
      showToast(formatActionableError(err, `Delete worker ${worker.name}`));
      throw err;
    }
    try {
      const cached = JSON.parse(localStorage.getItem("andes_salary_workers") || "[]");
      if (Array.isArray(cached)) {
        localStorage.setItem(
          "andes_salary_workers",
          JSON.stringify(cached.filter((w) => w?.id !== worker.id))
        );
      }
    } catch (_) {}
    await recordDeletionReport({
      category: "manager_delete",
      actionLabel: `Deleted store worker ${worker.name}`,
      reason,
      records: [worker],
      app: "b2b_portal",
    });
    setWorkers((prev) => prev.filter((x) => x.id !== worker.id));
    showToast(`Removed worker ${worker.name}`);
  };

  const handleReopenWorkerShift = (worker) => {
    setConfirmReopenWorker(worker);
  };

  const executeReopenWorkerShift = async () => {
    const worker = confirmReopenWorker;
    if (!worker) return;
    const actor = client?.email || "admin";
    const sid = `${worker.id}_${todayIst()}`;
    await setDoc(
      doc(db, "worker_shifts", sid),
      {
        workerId: worker.id,
        workerName: worker.name,
        storeRole: worker.store_role || worker.role || "",
        internalEmail: worker.internal_email || "",
        date: todayIst(),
        check_out_at: null,
        status: "reopened",
        reopened_by: actor,
        reopened_at: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await addDoc(collection(db, "worker_activity_logs"), {
      workerId: worker.id,
      workerName: worker.name,
      storeRole: worker.store_role || worker.role || "",
      date: todayIst(),
      action: "shift_reopened",
      timestamp: serverTimestamp(),
      timestampMs: Date.now(),
      actor,
      note: `Re-check-in enabled by ${actor}`,
    });
    showToast(`Allowed re-check-in for ${worker.name}`);
  };

  const handleDismissSignOutWarning = async (worker) => {
    try {
      const sid = `${worker.id}_${todayIst()}`;
      await setDoc(
        doc(db, "worker_shifts", sid),
        {
          signed_out_warning: false,
          signed_out_warning_dismissed_by: client?.email || "admin",
          signed_out_warning_dismissed_at: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
      showToast(`Dismissed sign-out warning for ${worker.name}`);
    } catch (err) {
      showToast(formatActionableError(err, "Dismiss warning"));
    }
  };

  const handleSaveLayout = async (nextLayout, changedRackCode, meta = {}) => {
    try {
      await setDoc(
        doc(db, "dark_store_config", "layout"),
        { ...nextLayout, updatedAt: serverTimestamp(), updatedBy: client?.email || "admin" },
        { merge: true }
      );

      // Create 15 slots if a new rack was added
      if (meta.createdRack) {
        const r = meta.createdRack;
        const batch = writeBatch(db);
        for (const shelf of r.shelves || ["U", "1", "2", "3", "4"]) {
          for (const sec of r.sections || [1, 2, 3]) {
            const sid = `${r.code}${shelf}${sec}`;
            batch.set(doc(db, "dark_store_slots", sid), {
              slotId: sid,
              rackCode: r.code,
              shelf,
              section: sec,
              purpose: shelf === "U" ? r.upperPurpose || r.purpose : r.purpose,
              label: `${r.name} · Shelf ${shelf} Sec ${sec}`,
              areas: [],
              capacity: r.defaultCapacity || 1,
              usedUnits: 0,
              bagIds: [],
              excluded: false,
              excludeReason: "",
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      }

      // Rename slots when rack code/alphabet changes and migrate jute_bags.slot_id
      if (meta.renameTo && changedRackCode) {
        const oldSlots = slots.filter((s) => s.rackCode === changedRackCode);
        const batch = writeBatch(db);
        const renamedMap = new Map();
        for (const s of oldSlots) {
          const newSid = `${meta.renameTo}${s.shelf}${s.section}`;
          renamedMap.set(s.slotId, newSid);
          batch.set(doc(db, "dark_store_slots", newSid), {
            ...s,
            slotId: newSid,
            rackCode: meta.renameTo,
            updatedAt: serverTimestamp(),
          });
          batch.delete(doc(db, "dark_store_slots", s.slotId));
        }
        for (const b of bags) {
          if (b.slot_id && renamedMap.has(b.slot_id)) {
            batch.set(
              doc(db, "jute_bags", b.id),
              { slot_id: renamedMap.get(b.slot_id), updated_at: serverTimestamp() },
              { merge: true }
            );
          }
        }
        await batch.commit();
      }

      // Propagate default shelf purpose edits to existing non-upper slots
      if (meta.syncShelfPurposes && changedRackCode) {
        const targetSlots = slots.filter((s) => s.rackCode === changedRackCode && s.shelf !== "U");
        const batch = writeBatch(db);
        for (const s of targetSlots) {
          batch.update(doc(db, "dark_store_slots", s.slotId), {
            purpose: meta.purpose,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      if (meta.syncUpperPurpose && changedRackCode) {
        const targetSlots = slots.filter((s) => s.rackCode === changedRackCode && s.shelf === "U");
        const batch = writeBatch(db);
        for (const s of targetSlots) {
          batch.update(doc(db, "dark_store_slots", s.slotId), {
            purpose: meta.upperPurpose,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      if (meta.syncRackAreas && changedRackCode) {
        const rackObj = (nextLayout.racks || []).find((r) => r.code === changedRackCode);
        const nextAreas = Array.isArray(meta.areas) ? meta.areas : [];
        const shelfOv = rackObj?.shelfOverrides || {};
        const targetSlots = slots.filter((s) => !s.archivedLegacy && s.rackCode === changedRackCode && s.shelf !== "U");
        const batch = writeBatch(db);
        for (const s of targetSlots) {
          const hasShelfCustom = Array.isArray(shelfOv?.[s.shelf]?.areas) && shelfOv[s.shelf].areas.length > 0;
          if (meta.forceOverrideAllShelves || !hasShelfCustom) {
            batch.set(
              doc(db, "dark_store_slots", s.slotId),
              { areas: nextAreas, updatedAt: serverTimestamp() },
              { merge: true }
            );
          }
        }
        if (meta.forceOverrideAllShelves && Object.keys(shelfOv).length > 0) {
          const cleanedOv = { ...shelfOv };
          for (const sh of Object.keys(cleanedOv)) {
            if (cleanedOv[sh]?.areas) cleanedOv[sh] = { ...cleanedOv[sh], areas: [] };
          }
          const cleanedRacks = (nextLayout.racks || []).map((r) =>
            r.code === changedRackCode ? { ...r, shelfOverrides: cleanedOv } : r
          );
          batch.set(
            doc(db, "dark_store_config", "layout"),
            { racks: cleanedRacks, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
        await batch.commit();
      }

      showToast("Floor layout saved");
    } catch (err) {
      showToast(formatActionableError(err, "Save floor layout"));
    }
  };

  const handleApplyBlueprint = async () => {
    if (!canEditFloorLayout) return;
    if (!window.confirm("Apply redesigned 10-rack B2C Blueprint (Racks A–J, Doorway, no Desk)? Existing bag occupancies on slots will be preserved.")) return;
    try {
      const nextLayout = {
        ...DEFAULT_B2C_10_RACK_LAYOUT,
        deliveryAreas: Array.isArray(layout?.deliveryAreas) && layout.deliveryAreas.length > 0
          ? layout.deliveryAreas
          : DEFAULT_B2C_10_RACK_LAYOUT.deliveryAreas,
      };
      await setDoc(
        doc(db, "dark_store_config", "layout"),
        { ...nextLayout, updatedAt: serverTimestamp(), updatedBy: client?.email || "admin" },
        { merge: true }
      );
      const slotMap = new Map(slots.map((s) => [s.slotId, s]));
      const batch = writeBatch(db);
      for (const r of nextLayout.racks) {
        if (r.kind === "crate" || r.purpose === "unassigned_crate") {
          const sid = r.code;
          const prev = slotMap.get(sid);
          batch.set(
            doc(db, "dark_store_slots", sid),
            {
              slotId: sid,
              rackCode: r.code,
              shelf: "1",
              section: 1,
              kind: "crate",
              purpose: "unassigned_crate",
              areas: [],
              capacity: prev?.capacity ?? r.defaultCapacity ?? 25,
              usedUnits: prev?.usedUnits ?? (prev?.bagIds?.length || 0),
              bagIds: Array.isArray(prev?.bagIds) ? prev.bagIds : [],
              excluded: false,
              archivedLegacy: false,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
          continue;
        }
        const rAreas = Array.isArray(r.areas) ? r.areas : [];
        for (const shelf of r.shelves) {
          for (const sec of r.sections) {
            const sid = `${r.code}${shelf}${sec}`;
            const prev = slotMap.get(sid);
            batch.set(
              doc(db, "dark_store_slots", sid),
              {
                slotId: sid,
                rackCode: r.code,
                shelf,
                section: sec,
                purpose: shelf === "U" ? r.upperPurpose || r.purpose : r.purpose,
                areas: r.purpose === "dispatch_ready" && shelf !== "U" ? (prev?.areas?.length ? prev.areas : rAreas) : [],
                capacity: prev?.capacity ?? 1,
                usedUnits: prev?.usedUnits ?? (prev?.bagIds?.length || 0),
                bagIds: Array.isArray(prev?.bagIds) ? prev.bagIds : [],
                excluded: false,
                archivedLegacy: false,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          }
        }
      }
      for (const s of slots) {
        if (String(s.slotId || "").startsWith("AB") && !s.archivedLegacy) {
          batch.set(doc(db, "dark_store_slots", s.slotId), { excluded: true, archivedLegacy: true, updatedAt: serverTimestamp() }, { merge: true });
        }
      }
      await batch.commit();
      showToast("Applied 10-rack B2C blueprint (A–J · 150 rack slots + 2 crates (152 total))");
    } catch (err) {
      showToast(formatActionableError(err, "Apply 10-rack blueprint"));
    }
  };

  const handleSaveQueuePolicy = async (patch, logLabel = "") => {
    if (!canManageQueuePolicy) return;
    setSavingQueuePolicy(true);
    try {
      const next = { ...queuePolicy, ...patch };
      await setDoc(
        doc(db, "dark_store_config", "queue_policy"),
        { ...next, updatedAt: serverTimestamp(), updatedBy: client?.email || "admin" },
        { merge: true }
      );
      setQueuePolicy(next);
      logStaffActivity({
        action: "dark_store_queue_policy",
        portal: "b2b",
        role: client?.role || "",
        emailOverride: client?.email || "",
        nameOverride: client?.name || "",
        uidOverride: client?.uid || "",
        details: logLabel || `Updated Dark Store queue policy: workerNewOrdersOnly=${next.workerNewOrdersOnly}, maxAge=${next.workerMaxOrderAgeHours}h, quietMode=${next.transitionQuietMode}, suppressLegacyAlerts=${next.suppressLegacyCustomerAlerts}`,
      });
      showToast(logLabel || "Queue & transition policy saved");
    } catch (err) {
      showToast(formatActionableError(err, "Update queue policy"));
    } finally {
      setSavingQueuePolicy(false);
    }
  };

  const handleUpdateSlot = async (slotId, patch) => {
    try {
      await setDoc(
        doc(db, "dark_store_slots", slotId),
        { ...patch, updatedAt: serverTimestamp() },
        { merge: true }
      );
      showToast(`Updated rack ${slotId}`);
    } catch (err) {
      showToast(formatActionableError(err, `Update rack ${slotId}`));
    }
  };

  const handleMoveBag = async (bag, targetSlotId) => {
    const cleanTarget = String(targetSlotId || "").trim().toUpperCase();
    if (!cleanTarget) return;
    const newSlot = slots.find((s) => s.slotId === cleanTarget);
    if (!newSlot) {
      showToast(`Rack "${cleanTarget}" not found in floor layout`);
      return;
    }
    const isCrate = cleanTarget === "CR1" || cleanTarget === "CR2";
    const occCount = bags.filter((x) => x.id !== bag.id && (x.slot_id || x.slotId) === cleanTarget).length;
    if (!isCrate && occCount >= 3) {
      showToast(`Rack ${cleanTarget} is full (3/3 max). Please pick another slot.`);
      return;
    }
    if (!isCrate && occCount >= 1) {
      const ok = window.confirm(`Rack ${cleanTarget} already holds ${occCount} bag${occCount === 1 ? "" : "s"} (standard is 1 per slot, max 3 for small bags or tight racks). Keep ${bagDisplayCode(bag)} here too (${occCount + 1}/3)?`);
      if (!ok) return;
    }
    try {
      const oldSlotId = bag.slot_id || "";
      const batch = writeBatch(db);
      batch.set(
        doc(db, "jute_bags", bag.id),
        { slot_id: cleanTarget, slot_placed_at: serverTimestamp(), updated_at: serverTimestamp() },
        { merge: true }
      );
      if (oldSlotId && oldSlotId !== cleanTarget) {
        const oldSlot = slots.find((s) => s.slotId === oldSlotId);
        if (oldSlot) {
          const nextIds = (oldSlot.bagIds || []).filter((x) => x !== bag.id);
          batch.set(
            doc(db, "dark_store_slots", oldSlotId),
            { bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      }
      const nextTargetIds = Array.from(new Set([...(newSlot.bagIds || []), bag.id]));
      batch.set(
        doc(db, "dark_store_slots", cleanTarget),
        { bagIds: nextTargetIds, usedUnits: nextTargetIds.length, updatedAt: serverTimestamp() },
        { merge: true }
      );
      await batch.commit();
      showToast(`Moved ${bagDisplayCode(bag)} -> ${cleanTarget}`);
    } catch (err) {
      showToast(formatActionableError(err, "Move bag"));
    }
  };

  const handleTogglePinBag = async (bag, pinned, note) => {
    try {
      await setDoc(
        doc(db, "jute_bags", bag.id),
        {
          priority_pinned: Boolean(pinned),
          priority_pin_note: pinned ? note : "",
          priority_pinned_at: pinned ? serverTimestamp() : null,
          priority_pinned_by: pinned ? client?.email || "admin" : null,
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );
      showToast(pinned ? `Pinned ${bagDisplayCode(bag)} to top of queue` : `Unpinned ${bagDisplayCode(bag)}`);
    } catch (err) {
      showToast(formatActionableError(err, "Update pin"));
    }
  };

  const handleGenerateShortCode = async (bag, code) => {
    try {
      await setDoc(
        doc(db, "jute_bags", bag.id),
        {
          pending_short_code: code,
          qr_version: 2,
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );
      showToast(`Generated 4-char QR ${code} for ${bag.id}`);
    } catch (err) {
      showToast(formatActionableError(err, "Generate QR"));
    }
  };

  const handleConfirmPasted = async (bag, opts = {}) => {
    const code = bag.pending_short_code || bag.short_code;
    if (!code) return;
    const legacyIds = Array.from(new Set([...(bag.legacy_ids || []), bag.id]));
    try {
      await setDoc(
        doc(db, "jute_bags", bag.id),
        {
          short_code: code,
          pending_short_code: null,
          legacy_ids: legacyIds,
          pasted_confirmed_at: serverTimestamp(),
          pasted_confirmed_by: client?.email || "admin",
          qr_version: 2,
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );
      await addDoc(collection(db, "bag_assignment_history"), {
        event: "qr_pasted",
        bag_id: bag.id,
        bag_code: code,
        order_id: bag.current_order_id || "",
        actor_id: client?.email || "admin",
        actor_app: "b2b_portal",
        timestamp: serverTimestamp(),
      }).catch(() => {});
      if (!opts?.silent) showToast(`Activated ${code} as primary QR for ${bag.id}`);
    } catch (err) {
      showToast(formatActionableError(err, "Confirm QR"));
    }
  };

  const handleUndoConfirmPasted = async (bag) => {
    const code = bag.short_code || bag.pending_short_code || bag.id;
    try {
      await setDoc(
        doc(db, "jute_bags", bag.id),
        {
          pending_short_code: code,
          pasted_confirmed_at: null,
          pasted_confirmed_by: null,
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );
      await addDoc(collection(db, "bag_assignment_history"), {
        event: "qr_paste_undone",
        bag_id: bag.id,
        bag_code: code,
        actor_id: client?.email || "admin",
        actor_app: "b2b_portal",
        timestamp: serverTimestamp(),
      }).catch(() => {});
      showToast(`Undid paste confirmation for ${code}`);
    } catch (err) {
      showToast(formatActionableError(err, "Undo paste"));
    }
  };

  const handleReassignShortCode = async (bag, code) => {
    const legacyIds = Array.from(new Set([...(bag.legacy_ids || []), bag.id]));
    try {
      await setDoc(
        doc(db, "jute_bags", bag.id),
        {
          pending_short_code: code,
          legacy_ids: legacyIds,
          pasted_confirmed_at: null,
          qr_version: 2,
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );
      showToast(`Reassigned QR ${code} to ${bag.id} (confirm paste when ready)`);
    } catch (err) {
      showToast(formatActionableError(err, "Reassign QR"));
    }
  };

  const handleReplaceOldBagWithNewCode = async (oldBag, rawNewCode) => {
    const newCode = parseBagCode(rawNewCode).toUpperCase();
    if (!oldBag?.id || !newCode || newCode === String(oldBag.id).toUpperCase()) {
      showToast("Enter a different valid new bag QR code.");
      return null;
    }
    const targetBag = (bags || []).find(
      (b) =>
        b.id !== oldBag.id &&
        (String(b.id || "").toUpperCase() === newCode || String(b.short_code || "").toUpperCase() === newCode),
    );
    if (
      targetBag &&
      bagIsInCirculation(targetBag) &&
      targetBag.current_order_id &&
      targetBag.current_order_id !== oldBag.current_order_id
    ) {
      showToast(`Bag ${newCode} is currently active on Order #${targetBag.current_order_id}. Choose a Free bag or free it first.`);
      return null;
    }

    const actorEmail = client?.email || "admin";
    try {
      const batch = writeBatch(db);
      if (targetBag) {
        const targetId = targetBag.id;
        const mergedLegacy = Array.from(
          new Set([...(targetBag.legacy_ids || []), ...(oldBag.legacy_ids || []), oldBag.id]),
        );
        batch.set(
          doc(db, "jute_bags", targetId),
          {
            status: oldBag.status || "unassigned",
            bag_stage: oldBag.bag_stage || null,
            service_lane: oldBag.service_lane || targetBag.service_lane || null,
            slot_id: oldBag.slot_id || null,
            slot_placed_at: oldBag.slot_id ? (oldBag.slot_placed_at || serverTimestamp()) : null,
            current_order_id: oldBag.current_order_id || null,
            current_collection: oldBag.current_collection || null,
            current_customer_name: oldBag.current_customer_name || null,
            current_service: oldBag.current_service || null,
            area_zone: oldBag.area_zone || null,
            priority_pinned: Boolean(oldBag.priority_pinned),
            priority_pin_note: oldBag.priority_pin_note || "",
            short_code: newCode,
            pending_short_code: null,
            replaced_bag_id: oldBag.id,
            legacy_ids: mergedLegacy,
            pasted_confirmed_at: serverTimestamp(),
            pasted_confirmed_by: actorEmail,
            qr_version: 2,
            updated_at: serverTimestamp(),
          },
          { merge: true },
        );
        batch.set(
          doc(db, "jute_bags", oldBag.id),
          {
            retired_legacy_bag: true,
            replaced_by_bag_id: targetId,
            migrated_to_code: targetId,
            status: "unassigned",
            bag_stage: null,
            slot_id: null,
            slot_placed_at: null,
            current_order_id: null,
            current_collection: null,
            current_customer_name: null,
            current_service: null,
            priority_pinned: false,
            priority_pin_note: "",
            updated_at: serverTimestamp(),
          },
          { merge: true },
        );

        if (oldBag.slot_id) {
          const sl = slots.find((s) => s.slotId === oldBag.slot_id);
          const nextIds = Array.from(
            new Set([...(sl?.bagIds || []).filter((id) => id !== oldBag.id), targetId]),
          );
          batch.set(
            doc(db, "dark_store_slots", oldBag.slot_id),
            { slotId: oldBag.slot_id, bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
            { merge: true },
          );
        }

        if (oldBag.current_order_id) {
          const oid = String(oldBag.current_order_id).trim();
          const cols = Array.from(new Set([oldBag.current_collection || "cartdetails", "cartdetails", "hostels_orders"]));
          for (const colName of cols) {
            const oSnap = await getDoc(doc(db, colName, oid));
            if (oSnap.exists()) {
              const od = oSnap.data() || {};
              const repArr = (arr) =>
                Array.isArray(arr) ? Array.from(new Set(arr.map((x) => (x === oldBag.id ? targetId : x)))) : undefined;
              const prevBags = Array.isArray(od.bags) ? od.bags : [];
              let foundInBags = false;
              const nextBags = prevBags.map((entry) => {
                if (entry && (entry.bagId === oldBag.id || entry.bag_id === oldBag.id)) {
                  foundInBags = true;
                  return { ...entry, bagId: targetId };
                }
                return entry;
              });
              if (!foundInBags) {
                nextBags.push({ bagId: targetId, service: oldBag.current_service || "Wash & Fold" });
              }
              const orderPatch = {
                bags: nextBags,
                bagFlow: "per-order-v2",
                juteBagIds: repArr(od.juteBagIds) || nextBags.map((x) => x.bagId),
                updatedAt: serverTimestamp(),
              };
              if (Array.isArray(od.readyBagIds)) orderPatch.readyBagIds = repArr(od.readyBagIds);
              if (Array.isArray(od.deliveryJuteBagIds)) orderPatch.deliveryJuteBagIds = repArr(od.deliveryJuteBagIds);
              batch.set(doc(db, colName, oid), orderPatch, { merge: true });
              break;
            }
          }
        }
      } else {
        const legacyIds = Array.from(new Set([...(oldBag.legacy_ids || []), oldBag.id]));
        batch.set(
          doc(db, "jute_bags", oldBag.id),
          {
            short_code: newCode,
            pending_short_code: null,
            legacy_ids: legacyIds,
            pasted_confirmed_at: serverTimestamp(),
            pasted_confirmed_by: actorEmail,
            qr_version: 2,
            updated_at: serverTimestamp(),
          },
          { merge: true },
        );
      }

      await batch.commit();
      const canonicalId = targetBag ? targetBag.id : oldBag.id;
      await addDoc(collection(db, "bag_assignment_history"), {
        event: "bag_code_replaced",
        action: "bag_code_replaced",
        old_bag_id: oldBag.id,
        replaced_bag_id: oldBag.id,
        bag_id: canonicalId,
        bag_code: newCode,
        order_id: oldBag.current_order_id || null,
        slot_id: oldBag.slot_id || null,
        by: actorEmail,
        actor_id: actorEmail,
        actor_app: "b2b_portal",
        timestamp: serverTimestamp(),
      }).catch(() => {});

      logStaffActivity({
        action: "dark_store_bag_code_replaced",
        portal: "b2b",
        role: client?.role || "",
        emailOverride: client?.email || "",
        nameOverride: client?.name || "",
        uidOverride: client?.uid || "",
        details: `Linked old bag ${oldBag.id} -> new QR ${newCode}`,
      });
      showToast(`Linked old ${oldBag.id} -> new ${newCode}`);
      return canonicalId;
    } catch (err) {
      showToast(formatActionableError(err, "Replace old bag code"));
      return null;
    }
  };

  const handleCreateNewBags = async (codes) => {
    try {
      const batch = writeBatch(db);
      const created = [];
      for (const code of codes) {
        const obj = {
          id: code,
          bag_id: code,
          short_code: code,
          pending_short_code: code,
          legacy_ids: [],
          status: "unassigned",
          qr_version: 2,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        };
        batch.set(doc(db, "jute_bags", code), obj, { merge: true });
        created.push(obj);
      }
      await batch.commit();
      showToast(`Added ${codes.length} new 4-char bag${codes.length === 1 ? "" : "s"}`);
      return created;
    } catch (err) {
      showToast(formatActionableError(err, "Create bags"));
      return [];
    }
  };

  const detachBagsFromLinkedOrders = async (freedBags) => {
    const aliasSetsByOrder = new Map();
    const allAliases = new Set();
    for (const b of freedBags || []) {
      const bagAliases = [];
      for (const cand of [b?.id, b?.short_code, b?.pending_short_code, ...(Array.isArray(b?.legacy_ids) ? b.legacy_ids : [])]) {
        const norm = String(cand || "").trim();
        if (norm) {
          bagAliases.push(norm);
          allAliases.add(norm);
        }
      }
      const oid = String(b?.current_order_id || "").trim();
      if (!oid) continue;
      const hintCol = String(b?.current_collection || "cartdetails").trim() || "cartdetails";
      const key = `${hintCol}::${oid}`;
      if (!aliasSetsByOrder.has(key)) {
        aliasSetsByOrder.set(key, { oid, hintCol, aliases: new Set() });
      }
      const bucket = aliasSetsByOrder.get(key);
      for (const norm of bagAliases) bucket.aliases.add(norm);
    }
    if (allAliases.size === 0) return;

    const batch = writeBatch(db);
    let ops = 0;
    const touchedPaths = new Set();
    const tryPatchOrder = (colName, oid, od, aliases) => {
      const docKey = `${colName}::${oid}`;
      if (touchedPaths.has(docKey)) return;
      const { changed, patch } = stripBagAliasesFromOrderDoc(od, aliases);
      if (!changed) return;
      touchedPaths.add(docKey);
      batch.set(doc(db, colName, oid), { ...patch, updatedAt: serverTimestamp() }, { merge: true });
      ops += 1;
    };

    await Promise.all(
      Array.from(aliasSetsByOrder.values()).map(async ({ oid, hintCol, aliases }) => {
        const cols = Array.from(new Set([hintCol, "cartdetails", "hostels_orders"]));
        const snaps = await Promise.all(cols.map((colName) => getDoc(doc(db, colName, oid)).catch(() => null)));
        for (let i = 0; i < cols.length; i += 1) {
          const oSnap = snaps[i];
          if (oSnap && oSnap.exists()) {
            tryPatchOrder(cols[i], oid, oSnap.data() || {}, Array.from(aliases));
            break;
          }
        }
      })
    );

    // Sweep orphan references with 6 parallel array-contains-any queries instead of 48 serial reads
    const aliasArr = Array.from(allAliases);
    const sweepAliases = Array.from(expandBagAliasSet(aliasArr)).slice(0, 8);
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
        res.qs.docs.forEach((d) => tryPatchOrder(res.colName, d.id, d.data() || {}, aliasArr));
      }
    }

    if (ops > 0) await batch.commit();
  };

  const handleMarkOrderDelivered = async (bag, { skipConfirm = false, paymentChoice = null, prefetchedOrder = null } = {}) => {
    if (!bag?.id) return;
    const orderId = String(bag.current_order_id || bag.conflict_order_id || "").trim();
    const orderLabel = bag.order_global_number || bag.order_number || bag.conflict_order_number || orderId;
    const bagCode = bagDisplayCode(bag);
    if (!skipConfirm && !paymentChoice) {
      let orderDoc = prefetchedOrder || null;
      let resolvedCol = String(bag.current_collection || "cartdetails").trim() || "cartdetails";
      if (orderId && !orderDoc) {
        const cols = Array.from(new Set([resolvedCol, "cartdetails", "hostels_orders"]));
        for (const colName of cols) {
          const oSnap = await getDoc(doc(db, colName, orderId)).catch(() => null);
          if (oSnap && oSnap.exists()) {
            orderDoc = { id: oSnap.id, ...oSnap.data() };
            resolvedCol = colName;
            break;
          }
        }
      }
      if (orderId && orderDoc) {
        const dueState = getManualDeliveryDueState(orderDoc);
        if (dueState.requiresPaymentPrompt) {
          setDeliveryPayModal({
            bag,
            order: orderDoc,
            orderId,
            orderLabel: `#${orderLabel}`,
            colName: resolvedCol,
            dueState,
            submitting: false,
          });
          return;
        }
      }
      const ok = window.confirm(
        orderId
          ? `Mark Order #${orderLabel} as DELIVERED and release bag ${bagCode}?\n\nAll bags linked to this order will reset to Unassigned and prompt to be placed in Crate 1 (CR1) or Crate 2 (CR2).`
          : `Release bag ${bagCode} as Unassigned (Marked Delivered) and prompt for Crate 1 (CR1) or Crate 2 (CR2)?`
      );
      if (!ok) return;
    }
    try {
      if (paymentChoice) {
        setDeliveryPayModal((prev) => (prev ? { ...prev, submitting: true } : prev));
      }
      const actor = client?.email || client?.name || "admin";
      const actorName = client?.name || actor;
      const actorUid = client?.uid || "";
      const actorRole = client?.role || "admin";
      const linkedOrderBags = orderId
        ? bags.filter(
            (b) =>
              b?.id === bag.id ||
              String(b?.current_order_id || "").trim() === orderId ||
              String(b?.conflict_order_id || "").trim() === orderId
          )
        : [bag];
      const allAliases = Array.from(
        new Set(
          linkedOrderBags
            .flatMap((b) => [b.id, b.short_code, b.pending_short_code])
            .filter(Boolean)
            .map((x) => String(x).trim())
        )
      );
      const batch = writeBatch(db);
      if (orderId) {
        const hintCol = String(bag.current_collection || "cartdetails").trim() || "cartdetails";
        const cols = Array.from(new Set([hintCol, "cartdetails", "hostels_orders"]));
        for (const colName of cols) {
          const oSnap = await getDoc(doc(db, colName, orderId)).catch(() => null);
          if (oSnap && oSnap.exists()) {
            const od = oSnap.data() || {};
            const aliasSet = new Set(allAliases.map((x) => x.toUpperCase()));
            const nextBags = Array.isArray(od.bags)
              ? od.bags.filter((entry) => !aliasSet.has(String(entry?.bagId || entry?.bag_id || "").trim().toUpperCase()))
              : [];
            const releasedBagIds = linkedOrderBags.map((b) => b.id);
            const existingDeliveredIds = Array.isArray(od.deliveredJuteBagIds) ? od.deliveredJuteBagIds : [];
            const mergedDeliveredIds = Array.from(new Set([...existingDeliveredIds, ...releasedBagIds, bag.id]));
            const payPatch = computeManualDeliveryPaymentPatch(
              od,
              paymentChoice || {},
              { email: actor, name: actorName, uid: actorUid, role: actorRole },
              { source: "admin_portal", timestampFactory: () => serverTimestamp() }
            );
            const orderPatch = {
              status: "delivered",
              zoneStatus: "delivered",
              deliveredAt: serverTimestamp(),
              deliveredMarkedAt: serverTimestamp(),
              deliveryCompletedAt: serverTimestamp(),
              deliveredReason: "manual_rack_inspection",
              juteBagsDelivered: true,
              juteBagsDeliveredAt: serverTimestamp(),
              deliveredJuteBagIds: mergedDeliveredIds,
              pendingJuteBagIds: [],
              partialDeliveryReady: false,
              juteBagIds: allAliases.length > 0 ? arrayRemove(...allAliases) : arrayRemove(bag.id),
              deliveryJuteBagIds: allAliases.length > 0 ? arrayRemove(...allAliases) : arrayRemove(bag.id),
              readyBagIds: allAliases.length > 0 ? arrayRemove(...allAliases) : arrayRemove(bag.id),
              bags: nextBags,
              conflictFlag: false,
              conflictStatus: "resolved",
              updatedAt: serverTimestamp(),
              ...payPatch,
            };
            batch.set(doc(db, colName, orderId), orderPatch, { merge: true });
            break;
          }
        }
      }
      const bagClearBase = {
        status: "unassigned",
        current_order_id: null,
        current_collection: null,
        current_customer_name: null,
        current_customer_phone: null,
        current_service: null,
        bag_stage: null,
        slot_id: null,
        slot_placed_at: null,
        delivery_rack_override: null,
        assigned_worker_id: null,
        assigned_worker_name: null,
        assigned_worker_at: null,
        assigned_worker_by: null,
        priority_pinned: false,
        priority_pin_note: "",
        conflict_flag: false,
        conflict_status: "resolved",
        conflict_reason: null,
        conflict_slot_id: null,
        conflict_order_id: null,
        conflict_order_number: null,
        conflict_customer_name: null,
        awaiting_crate_return: true,
        last_delivered_order_id: orderId || null,
        last_delivered_order_number: orderLabel ? String(orderLabel) : null,
      };
      const slotRemovals = new Map();
      const localPatches = [];
      for (const b of linkedOrderBags) {
        batch.set(
          doc(db, "jute_bags", b.id),
          {
            ...bagClearBase,
            last_delivered_at: serverTimestamp(),
            updated_at: serverTimestamp(),
          },
          { merge: true }
        );
        localPatches.push({
          id: b.id,
          patch: { ...bagClearBase, last_delivered_at: new Date().toISOString(), updated_at: new Date().toISOString() },
        });
        if (b.slot_id) {
          if (!slotRemovals.has(b.slot_id)) slotRemovals.set(b.slot_id, new Set());
          slotRemovals.get(b.slot_id).add(b.id);
        }
      }
      for (const [sid, remSet] of slotRemovals.entries()) {
        const sl = slots.find((s) => s.slotId === sid);
        if (sl) {
          const nextIds = (sl.bagIds || []).filter((x) => !remSet.has(x));
          batch.set(
            doc(db, "dark_store_slots", sid),
            { bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      }
      await batch.commit();
      handlePatchLocalBags(localPatches);
      setInspectingBag((prev) => {
        if (!prev || prev.id === bag.id) {
          return { ...bag, ...bagClearBase, last_delivered_at: new Date().toISOString() };
        }
        return prev;
      });
      await addDoc(collection(db, "bag_assignment_history"), {
        action: "marked_delivered_from_rack",
        event: "marked_delivered_from_rack",
        bag_id: bag.id,
        bag_code: bagCode,
        released_bag_ids: linkedOrderBags.map((b) => b.id),
        previous_order_id: orderId || null,
        order_number: orderLabel ? String(orderLabel) : null,
        previous_slot_id: bag.slot_id || null,
        by: actor,
        actor_id: actor,
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});
      logStaffActivity({
        action: "dark_store_order_marked_delivered",
        portal: "b2b",
        role: client?.role || "",
        emailOverride: client?.email || "",
        nameOverride: client?.name || "",
        uidOverride: actorUid,
        details: `Marked Order #${orderLabel || "—"} delivered from rack inspection & freed ${linkedOrderBags.length} bag(s) (${bagCode}) — awaiting CR1/CR2 crate return`,
      });
      showToast(`Order #${orderLabel || "—"} marked delivered · Put ${bagCode} in Crate 1 (CR1) or Crate 2 (CR2)`);
    } catch (err) {
      showToast(formatActionableError(err, "Mark order as delivered"));
    }
  };

  const handleMarkBagConflict = async (bag, explicitReason) => {
    if (!bag?.id) return;
    const bagCode = bagDisplayCode(bag);
    const reasonInput =
      typeof explicitReason === "string"
        ? explicitReason
        : window.prompt(
            `Conflict reason for Bag ${bagCode} (e.g. "Not physically on rack"):`,
            "Not physically on rack"
          );
    if (reasonInput === null) return;
    const reason = reasonInput.trim() || "Not physically on rack";
    const orderId = String(bag.current_order_id || "").trim();
    const orderLabel = bag.order_global_number || bag.order_number || orderId;
    const ok = window.confirm(
      `Mark Bag ${bagCode}${orderId ? ` (Order #${orderLabel})` : ""} as CONFLICT?\n\nReason: ${reason}\n\nThis will highlight it in magenta across all 4 apps until resolved or reassigned.`
    );
    if (!ok) return;
    try {
      const actor = client?.email || client?.name || "admin";
      const actorUid = client?.uid || "";
      const role = client?.role || "admin";
      const bagPatch = {
        conflict_flag: true,
        conflict_status: "open",
        conflict_reason: reason,
        conflict_slot_id: bag.slot_id || null,
        conflict_order_id: orderId || null,
        conflict_order_number: orderLabel ? String(orderLabel) : null,
        conflict_customer_name: bag.current_customer_name || null,
        conflict_marked_by: actor,
        conflict_marked_by_uid: actorUid,
        conflict_marked_role: role,
      };
      const batch = writeBatch(db);
      batch.set(
        doc(db, "jute_bags", bag.id),
        { ...bagPatch, conflict_marked_at: serverTimestamp(), updated_at: serverTimestamp() },
        { merge: true }
      );
      if (orderId) {
        const hintCol = String(bag.current_collection || "cartdetails").trim() || "cartdetails";
        const cols = Array.from(new Set([hintCol, "cartdetails", "hostels_orders"]));
        for (const colName of cols) {
          const oSnap = await getDoc(doc(db, colName, orderId)).catch(() => null);
          if (oSnap && oSnap.exists()) {
            batch.set(
              doc(db, colName, orderId),
              {
                conflictFlag: true,
                conflictStatus: "open",
                conflictReason: reason,
                conflictBagIds: arrayUnion(bag.id),
                conflictSlotId: bag.slot_id || null,
                conflictMarkedAt: serverTimestamp(),
                conflictMarkedBy: actor,
                conflictMarkedByUid: actorUid,
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
            break;
          }
        }
      }
      await batch.commit();
      handlePatchLocalBags([
        { id: bag.id, patch: { ...bagPatch, conflict_marked_at: new Date().toISOString(), updated_at: new Date().toISOString() } },
      ]);
      await addDoc(collection(db, "bag_assignment_history"), {
        action: "conflict_marked",
        event: "conflict_marked",
        bag_id: bag.id,
        bag_code: bagCode,
        order_id: orderId || null,
        slot_id: bag.slot_id || null,
        reason,
        by: actor,
        actor_id: actor,
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});
      logStaffActivity({
        action: "dark_store_bag_conflict_marked",
        portal: "b2b",
        role,
        emailOverride: client?.email || "",
        nameOverride: client?.name || "",
        uidOverride: actorUid,
        details: `Marked bag ${bagCode}${orderId ? ` (Order #${orderLabel})` : ""} as CONFLICT: ${reason}`,
      });
      showToast(`Marked bag ${bagCode} as CONFLICT`);
    } catch (err) {
      showToast(formatActionableError(err, "Mark conflict"));
    }
  };

  const handleClearBagConflict = async (bag) => {
    if (!bag?.id) return;
    const bagCode = bagDisplayCode(bag);
    const ok = window.confirm(`Clear conflict flag on Bag ${bagCode}?\n\nThis marks the conflict resolved without changing the order's delivery status.`);
    if (!ok) return;
    try {
      const actor = client?.email || client?.name || "admin";
      const actorUid = client?.uid || "";
      const orderId = String(bag.current_order_id || bag.conflict_order_id || "").trim();
      const bagPatch = {
        conflict_flag: false,
        conflict_status: "resolved",
        conflict_reason: null,
        conflict_resolved_by: actor,
        conflict_resolved_by_uid: actorUid,
      };
      const batch = writeBatch(db);
      batch.set(
        doc(db, "jute_bags", bag.id),
        { ...bagPatch, conflict_resolved_at: serverTimestamp(), updated_at: serverTimestamp() },
        { merge: true }
      );
      if (orderId) {
        const hintCol = String(bag.current_collection || "cartdetails").trim() || "cartdetails";
        const cols = Array.from(new Set([hintCol, "cartdetails", "hostels_orders"]));
        for (const colName of cols) {
          const oSnap = await getDoc(doc(db, colName, orderId)).catch(() => null);
          if (oSnap && oSnap.exists()) {
            batch.set(
              doc(db, colName, orderId),
              {
                conflictFlag: false,
                conflictStatus: "resolved",
                conflictResolved: true,
                conflictResolvedAt: serverTimestamp(),
                conflictResolvedBy: actor,
                conflictResolvedByUid: actorUid,
                conflictBagIds: arrayRemove(bag.id),
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
            break;
          }
        }
      }
      await batch.commit();
      handlePatchLocalBags([
        { id: bag.id, patch: { ...bagPatch, conflict_resolved_at: new Date().toISOString(), updated_at: new Date().toISOString() } },
      ]);
      await addDoc(collection(db, "bag_assignment_history"), {
        action: "conflict_cleared",
        event: "conflict_cleared",
        bag_id: bag.id,
        bag_code: bagCode,
        order_id: orderId || null,
        by: actor,
        actor_id: actor,
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});
      logStaffActivity({
        action: "dark_store_bag_conflict_cleared",
        portal: "b2b",
        role: client?.role || "",
        emailOverride: client?.email || "",
        nameOverride: client?.name || "",
        uidOverride: actorUid,
        details: `Cleared conflict on bag ${bagCode}`,
      });
      showToast(`Cleared conflict on bag ${bagCode}`);
    } catch (err) {
      showToast(formatActionableError(err, "Clear conflict"));
    }
  };

  const handleUnassignBag = async (bag) => {
    try {
      const baseClearPatch = {
        status: "unassigned",
        current_order_id: null,
        current_collection: null,
        current_customer_name: null,
        current_customer_phone: null,
        current_service: null,
        service_lane: null,
        is_store_pickup: false,
        bag_stage: null,
        slot_id: null,
        slot_placed_at: null,
        delivery_rack_override: null,
        assigned_worker_id: null,
        assigned_worker_name: null,
        assigned_worker_at: null,
        assigned_worker_by: null,
        priority_pinned: false,
        priority_pin_note: "",
        conflict_flag: false,
        conflict_status: null,
        conflict_order_id: null,
        conflict_reason: null,
        bag_notes: [],
        latest_bag_note: null,
        awaiting_crate_return: true,
      };
      await setDoc(
        doc(db, "jute_bags", bag.id),
        {
          ...baseClearPatch,
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );
      if (bag.slot_id) {
        const sl = slots.find((s) => s.slotId === bag.slot_id);
        if (sl) {
          const nextIds = (sl.bagIds || []).filter((x) => x !== bag.id);
          await setDoc(
            doc(db, "dark_store_slots", bag.slot_id),
            { bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      }
      await detachBagsFromLinkedOrders([bag]);
      handlePatchLocalBags([{ id: bag.id, patch: { ...baseClearPatch, updated_at: new Date().toISOString() } }]);
      await addDoc(collection(db, "bag_assignment_history"), {
        action: "manual_unassign",
        event: "manual_unassign",
        bag_id: bag.id,
        bag_code: bagDisplayCode(bag),
        previous_order_id: bag.current_order_id || null,
        by: client?.email || "admin",
        actor_id: client?.email || "admin",
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});
      logStaffActivity({
        action: "dark_store_bag_unassigned",
        portal: "b2b",
        role: client?.role || "",
        emailOverride: client?.email || "",
        nameOverride: client?.name || "",
        uidOverride: client?.uid || "",
        details: `Manually unassigned & freed bag ${bagDisplayCode(bag)}${bag.current_order_id ? ` (was Order ${bag.current_order_id})` : ""}`,
      });
      showToast(`Freed bag ${bagDisplayCode(bag)} — place in Crate 1 (CR1) or Crate 2 (CR2)`);
    } catch (err) {
      showToast(formatActionableError(err, "Unassign bag"));
    }
  };

  const handleDeleteBag = async (bag, reason) => {
    try {
      await deleteDoc(doc(db, "jute_bags", bag.id));
      await detachBagsFromLinkedOrders([bag]).catch(() => {});
      if (bag.slot_id) {
        const sl = slots.find((s) => s.slotId === bag.slot_id);
        if (sl) {
          const nextIds = (sl.bagIds || []).filter((x) => x !== bag.id);
          await setDoc(
            doc(db, "dark_store_slots", bag.slot_id),
            { bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      }
      await recordDeletionReport({
        category: "jute_bag_delete",
        actionLabel: `Deleted jute bag ${bag.id}`,
        reason,
        records: [bag],
        app: "b2b_portal",
      });
      showToast(`Deleted bag ${bag.id} (logged in Deletion Reports)`);
    } catch (err) {
      showToast(formatActionableError(err, "Delete bag"));
    }
  };

  const handleSaveLaneRules = async (nextRules) => {
    try {
      await setDoc(
        doc(db, "dark_store_config", "lane_rules"),
        { ...nextRules, updatedAt: serverTimestamp(), updatedBy: client?.email || "admin" },
        { merge: true }
      );
      showToast("5-Lane mapping rules updated");
    } catch (err) {
      showToast(formatActionableError(err, "Save lane rules"));
    }
  };

  // Fetch any active bag's linked order doc that isn't already in priorityOrders/boardOrders
  useEffect(() => {
    if (!canViewDarkStore) return undefined;
    const known = new Set([
      ...(priorityOrders || []).map((o) => o?.id),
      ...(boardOrders || []).map((o) => o?.id),
      ...Object.keys(extraLinkedOrders || {}),
    ].filter(Boolean));
    const missing = [];
    for (const b of bags || []) {
      if (!bagIsInCirculation(b)) continue;
      const oid = String(b?.current_order_id || "").trim();
      if (!oid || known.has(oid) || fetchedLinkedRef.current.has(oid)) continue;
      fetchedLinkedRef.current.add(oid);
      missing.push(oid);
    }
    if (missing.length === 0) return undefined;
    const batchIds = missing.slice(0, 60);
    const chunks = [];
    for (let i = 0; i < batchIds.length; i += 30) chunks.push(batchIds.slice(i, i + 30));
    let alive = true;
    Promise.all(
      chunks.map(async (chunk) => {
        const [cartSnap, hostelSnap] = await Promise.all([
          getDocs(query(collection(db, "cartdetails"), where(documentId(), "in", chunk))).catch(() => null),
          getDocs(query(collection(db, "hostels_orders"), where(documentId(), "in", chunk))).catch(() => null),
        ]);
        const found = {};
        hostelSnap?.docs?.forEach((h) => {
          found[h.id] = { id: h.id, _collection: "hostels_orders", ...(h.data() || {}) };
        });
        cartSnap?.docs?.forEach((s) => {
          found[s.id] = { id: s.id, _collection: "cartdetails", ...(s.data() || {}) };
        });
        return found;
      })
    ).then((parts) => {
      if (!alive) return;
      const add = Object.assign({}, ...parts);
      if (Object.keys(add).length > 0) setExtraLinkedOrders((prev) => ({ ...prev, ...add }));
    });
    return () => { alive = false; };
  }, [canViewDarkStore, bags, priorityOrders, boardOrders, extraLinkedOrders]);

  const deferredPqSearch = useDeferredValue(pqSearch);

  // Heavy scoring & full-delivery evaluation runs ONLY when bags/orders/policy change — NOT on search keystrokes!
  const { scoredPriorityAll, priorityLanes, computedPastDays } = useMemo(() => {
    const now = Date.now();
    const istToday = todayIstStr(now);
    const laneSet = new Set();

    const orderSource = priorityOrders.length > 0 ? priorityOrders : boardOrders;
    const orderById = new Map();
    for (const [id, o] of Object.entries(extraLinkedOrders || {})) {
      if (o) orderById.set(id, o);
    }
    let overduePickups = 0;
    let overdueDeliveries = 0;
    for (const o of orderSource || []) {
      if (!o?.id) continue;
      orderById.set(o.id, o);
      if (isTerminalOrderStatus(o.rawStatus || o.status || o.zoneStatus)) continue;
      const rd = resolveOrderRouteDate(o);
      if (rd && rd < istToday) {
        const st = String(o.rawStatus || o.status || o.zoneStatus || "").toLowerCase();
        if (st.includes("ready for delivery") || st.includes("out for delivery") || st.includes("delivery partner")) {
          overdueDeliveries += 1;
        } else {
          overduePickups += 1;
        }
      }
    }

    const fullCheckByOrder = new Map();
    const getFullCheck = (oid, orderDoc) => {
      if (!oid) return null;
      if (fullCheckByOrder.has(oid)) return fullCheckByOrder.get(oid);
      const res = evaluateOrderFullDelivery({ orderDoc: orderDoc || { id: oid }, bags });
      fullCheckByOrder.set(oid, res);
      return res;
    };

    const all = bags
      .filter(bagIsInCirculation)
      .map((b) => {
        const oid = String(b.current_order_id || "").trim();
        const orderDoc = oid ? orderById.get(oid) || null : null;
        const laneKey = String(b.service_lane || "").trim();
        if (laneKey) laneSet.add(laneKey);
        const scored = scorePriorityBag({ bag: b, order: orderDoc, nowMs: now, todayIst: istToday });
        const fullCheck = oid ? getFullCheck(oid, orderDoc) : null;
        const isStale = maxStaleHours > 0 && scored.ageHours > maxStaleHours;
        const isCancelledBag =
          b?.order_cancelled === true ||
          orderDoc?.deleted === true ||
          /cancel/i.test(String(orderDoc?.status || orderDoc?.zoneStatus || ""));
        return {
          ...b,
          ...scored,
          isStale,
          isCancelledBag,
          orderDoc,
          fullCheck,
        };
      });

    return {
      scoredPriorityAll: all,
      priorityLanes: Array.from(laneSet).sort(),
      computedPastDays: {
        openPickups: overduePickups,
        openDeliveries: overdueDeliveries,
        total: overduePickups + overdueDeliveries,
      },
    };
  }, [bags, priorityOrders, boardOrders, extraLinkedOrders, maxStaleHours]);

  const { visiblePriorityQueue, stalePriorityBags } = useMemo(() => {
    const q = deferredPqSearch.trim().toLowerCase();
    const dir = pqSortDir === "asc" ? 1 : -1;
    const sorted = [...scoredPriorityAll].sort((a, b) => {
      let cmp = 0;
      if (pqSortBy === "age") {
        cmp = a.ageHours - b.ageHours;
      } else if (pqSortBy === "slot") {
        cmp = String(a.slot_id || "ZZZ").localeCompare(String(b.slot_id || "ZZZ"), undefined, {
          numeric: true,
        });
      } else if (pqSortBy === "bagId") {
        cmp = bagDisplayCode(a).localeCompare(bagDisplayCode(b), undefined, { numeric: true });
      } else if (pqSortBy === "status") {
        cmp = String(a.bag_stage || a.status || "").localeCompare(
          String(b.bag_stage || b.status || "")
        );
      } else {
        cmp = a.score - b.score;
      }
      if (cmp === 0) cmp = a.score - b.score;
      return cmp * dir;
    });

    const stale = sorted.filter((b) => b.isStale);
    const active = sorted.filter((b) => !b.isStale);
    const baseList = showStaleOnly ? stale : maxStaleHours === 0 ? sorted : active;
    const filtered = baseList.filter((b) => {
      if (pqLaneFilter !== "all" && String(b.service_lane || "") !== pqLaneFilter) return false;
      if (pqStatusFilter === "pinned" && !b.priority_pinned && !b.orderPriorityHigh) return false;
      if (pqStatusFilter === "start_today" && !b.needsSameDayStart) return false;
      if (pqStatusFilter === "overdue_start" && !b.isOverdueStartInIntake) return false;
      if (pqStatusFilter === "auto_sla" && !b.autoSla) return false;
      if (pqStatusFilter === "delayed" && !b.isDelayed) return false;
      if (pqStatusFilter === "express" && !b.isExpress) return false;
      if (pqStatusFilter === "at_store" && b.status !== "at_store") return false;
      if (pqStatusFilter === "out_for_delivery" && b.status !== "out_for_delivery") return false;
      if (pqStatusFilter === "assigned" && b.status !== "assigned") return false;
      if (q) {
        const hay = [
          bagDisplayCode(b),
          b.id,
          b.short_code,
          b.current_order_id,
          b.current_customer_name,
          b.slot_id,
          b.current_service,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    return {
      visiblePriorityQueue: filtered,
      stalePriorityBags: stale,
    };
  }, [scoredPriorityAll, maxStaleHours, showStaleOnly, deferredPqSearch, pqSortBy, pqSortDir, pqStatusFilter, pqLaneFilter]);

  const cancelledBagsInStore = useMemo(() => {
    const byId = new Map();
    for (const [id, o] of Object.entries(extraLinkedOrders || {})) if (o) byId.set(id, o);
    for (const o of boardOrders || []) if (o?.id) byId.set(o.id, o);
    for (const o of priorityOrders || []) if (o?.id) byId.set(o.id, o);
    return (bags || []).filter((b) => {
      if (!bagIsInCirculation(b)) return false;
      if (b?.order_cancelled === true) return true;
      const oid = String(b?.current_order_id || "").trim();
      const ord = oid ? byId.get(oid) : null;
      return Boolean(ord && (ord.deleted === true || /cancel/i.test(String(ord.status || ord.zoneStatus || ""))));
    });
  }, [bags, priorityOrders, boardOrders, extraLinkedOrders]);

  const handleBulkFreeStale = () => {
    if (!stalePriorityBags.length) return;
    setConfirmStaleOpen(true);
  };

  const executeBulkFreeStale = async () => {
    if (!stalePriorityBags.length) return;
    const removedBySlot = new Map();
    for (const b of stalePriorityBags) {
      if (b.slot_id) {
        if (!removedBySlot.has(b.slot_id)) removedBySlot.set(b.slot_id, new Set());
        removedBySlot.get(b.slot_id).add(b.id);
      }
    }
    for (let i = 0; i < stalePriorityBags.length; i += 200) {
      const batch = writeBatch(db);
      for (const b of stalePriorityBags.slice(i, i + 200)) {
        batch.set(
          doc(db, "jute_bags", b.id),
          {
            status: "unassigned",
            current_order_id: null,
            current_collection: null,
            current_customer_name: null,
            current_service: null,
            bag_stage: null,
            slot_id: null,
            slot_placed_at: null,
            assigned_worker_id: null,
            assigned_worker_name: null,
            assigned_worker_at: null,
            assigned_worker_by: null,
            priority_pinned: false,
            priority_pin_note: "",
            updated_at: serverTimestamp(),
          },
          { merge: true }
        );
      }
      await batch.commit();
    }
    const slotEntries = Array.from(removedBySlot.entries());
    for (let i = 0; i < slotEntries.length; i += 200) {
      const batch = writeBatch(db);
      for (const [sid, removedIds] of slotEntries.slice(i, i + 200)) {
        const sl = slots.find((s) => s.slotId === sid);
        if (sl) {
          const nextIds = (sl.bagIds || []).filter((x) => !removedIds.has(x));
          batch.set(
            doc(db, "dark_store_slots", sid),
            { bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
            { merge: true }
          );
        }
      }
      await batch.commit();
    }
    await detachBagsFromLinkedOrders(stalePriorityBags);
    setShowStaleOnly(false);
    showToast(`Freed ${stalePriorityBags.length} stale bags back to Free`);
  };

  if (!canViewDarkStore) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)] console-font console-shell">
        <div className="console-card max-w-md p-6 text-center">
          <FiShield size={32} className="mx-auto" style={{ color: "var(--sem-rose-fg)" }} />
          <h1 className="font-display mt-3 text-base font-bold text-[var(--text-primary)]">Dark Store Access Required</h1>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            Your account does not have Dark Store Operations access enabled. Contact an Admin or Developer to grant the Dark Store tab.
          </p>
          <button
            type="button"
            onClick={() => navigate("/admin")}
            className="console-btn-primary mt-4"
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const conflictCount = bags.filter((b) => !b?.retired_legacy_bag && Boolean(b?.conflict_flag)).length;
  const activeBagCount = bags.filter(bagIsInCirculation).length;
  const onFloorCount = todayShifts.filter((s) => s.check_in_at && !s.check_out_at && s.status !== "reopened").length;

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="darkStore"
        user={client}
        onLogout={logout}
        isMobileOpen={mobileMenuOpen}
        setIsMobileOpen={setMobileMenuOpen}
      />

      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Dark Store Operations"
          subtitle="Ground Floor Racks (A–J · 150 rack slots + 2 crates (152 total)), 5-Lane Service Routing, Jute Bag QR Studio (60×60 mm default) & Worker 4-Digit PINs."
          onMenuClick={() => setMobileMenuOpen(true)}
          actions={(
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => navigate("/admin/live-tracking")}
                className="console-btn-secondary whitespace-nowrap"
              >
                <FiMapPin size={13} />
                <span className="hidden sm:inline">Live Map</span>
              </button>
              {canEditDarkStoreOrders && (
                <button
                  type="button"
                  onClick={() => setCreateOrderModal({ initialBag: null })}
                  className="console-btn-primary whitespace-nowrap"
                >
                  <FiPlus size={14} />
                  <span className="hidden sm:inline">Create Order</span>
                </button>
              )}
            </div>
          )}
        />

        <StoreScopeGate>
          {/* Sculpted Bento Status Header & Sub-Tab Bar */}
          <div className="mx-auto w-full max-w-[1480px] px-4 pt-4 lg:px-6">
            <div className="console-bento overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] px-4 py-3 lg:px-5 text-[11.5px]">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.03em]"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--accent)" }} />
                  B2C Live
                </span>
                {queuePolicy?.transitionQuietMode && (
                  <span
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.03em]"
                    style={{
                      backgroundColor: "var(--sem-amber-bg)",
                      borderColor: "var(--sem-amber-bd)",
                      color: "var(--sem-amber-fg)",
                    }}
                  >
                    Quiet Mode ON · Alerts Paused
                  </span>
                )}
                {conflictCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      const first = bags.find((b) => !b?.retired_legacy_bag && Boolean(b?.conflict_flag));
                      setTab("floor");
                      if (first?.slot_id) setSelectedRack(String(first.slot_id).replace(/[0-9U]+$/i, "") || selectedRack);
                      if (first) setInspectingBag(first);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-opacity hover:opacity-85"
                    style={{
                      backgroundColor: "var(--sem-violet-bg)",
                      borderColor: "var(--sem-violet-bd)",
                      color: "var(--sem-violet-fg)",
                    }}
                  >
                    <FiAlertTriangle size={12} />
                    {conflictCount} Conflict{conflictCount === 1 ? "" : "s"}
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[12px] text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1.5">
                  <FiLayers size={13} className="text-[var(--text-muted)]" />
                  <span className="tabular font-semibold text-[var(--text-primary)]">{activeBagCount}</span>
                  <span>active /</span>
                  <span className="tabular font-medium">{bags.length}</span>
                  <span>bags</span>
                </span>
                <span className="h-3.5 w-px bg-[var(--border-hairline)]" aria-hidden="true" />
                <span className="inline-flex items-center gap-1.5">
                  <FiUsers size={13} className="text-[var(--text-muted)]" />
                  <span className="tabular font-semibold text-[var(--text-primary)]">{onFloorCount}</span>
                  <span>{onFloorCount === 1 ? "worker on floor" : "workers on floor"}</span>
                </span>
              </div>
            </div>

            {/* Hairline Underline Navigation Tabs */}
            <nav className="flex items-center gap-1 overflow-x-auto px-4 lg:px-5 console-scroll" role="tablist" aria-label="Dark Store sections">
              {SUB_TABS.map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(t.id)}
                    className={`relative inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-3 text-[12.5px] font-semibold transition-colors ${
                      active
                        ? "text-[var(--text-primary)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Icon size={13.5} style={active ? { color: "var(--accent)" } : undefined} />
                    <span>{t.label}</span>
                    {active && (
                      <span
                        className="absolute inset-x-1 bottom-0 h-[2px] rounded-full"
                        style={{ backgroundColor: "var(--accent)" }}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
            </div>
          </div>

          <div className="mx-auto w-full max-w-[1480px] flex-1 space-y-4 px-4 py-5 lg:px-6">
        {cancelledBagsInStore.length > 0 && (
          <div
            role="alert"
            className="flex flex-col gap-2.5 rounded-xl border p-4"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-semibold">
              <FiAlertTriangle size={16} />
              <span>
                STOP · {cancelledBagsInStore.length} Cancelled Order Bag{cancelledBagsInStore.length === 1 ? "" : "s"} Still in Store
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              {cancelledBagsInStore.map((cb) => (
                <button
                  key={cb.id}
                  type="button"
                  onClick={() => setInspectingBag(cb)}
                  className="console-btn-secondary py-1 px-2.5 font-mono text-[11.5px] font-semibold"
                  style={{
                    backgroundColor: "var(--bg-surface)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  {bagDisplayCode(cb)}{cb.slot_id ? ` · ${cb.slot_id}` : ""} · Release
                </button>
              ))}
            </div>
          </div>
        )}
        {(() => {
          const alertData =
            pastDaysAlert && Number(pastDaysAlert.total) > 0
              ? pastDaysAlert
              : computedPastDays.total > 0
                ? computedPastDays
                : null;
          if (!alertData) return null;
          return (
          <div
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
              <div className="flex items-start gap-2.5">
                <FiAlertTriangle size={16} className="mt-0.5 shrink-0" />
                <div>
                  <div className="font-semibold">
                    Past-Days Overdue Orders: {alertData.total} open order{Number(alertData.total) === 1 ? "" : "s"} from before today ({todayIst()})
                  </div>
                  <div className="mt-0.5 text-[11.5px] opacity-90">
                    {alertData.message ||
                      `${alertData.openPickups || 0} open pickup(s) · ${alertData.openDeliveries || 0} open deliver${Number(alertData.openDeliveries || 0) === 1 ? "y" : "ies"}`}
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigate("/admin/riders")}
                  className="console-btn-danger py-1.5 px-3 text-[11.5px]"
                >
                  Open Riders &amp; Reassign
                </button>
                <button
                  type="button"
                  onClick={() => setTab("settings")}
                  className="console-btn-secondary py-1.5 px-3 text-[11.5px]"
                >
                  Alert Settings
                </button>
              </div>
            </div>
          );
        })()}

        {tab === "floor" && (
          <FloorPlanCanvas
            layout={layout}
            slots={slots}
            bags={bags}
            orders={priorityOrders.length > 0 ? priorityOrders : boardOrders}
            canEditLayout={canEditFloorLayout}
            canEditOrders={canEditDarkStoreOrders}
            selectedRackCode={selectedRack}
            onSelectRack={setSelectedRack}
            onSaveLayout={handleSaveLayout}
            onApplyBlueprint={handleApplyBlueprint}
            onUpdateSlot={handleUpdateSlot}
            onMoveBag={handleMoveBag}
            onTogglePinBag={handleTogglePinBag}
            onInspectBag={(b) => setInspectingBag(b)}
            onMarkOrderDelivered={handleMarkOrderDelivered}
            onMarkBagConflict={handleMarkBagConflict}
            onClearBagConflict={handleClearBagConflict}
          />
        )}

        {tab === "bags" && (
          <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
            <BagStickerManager
              bags={bags}
              onGenerateShortCode={handleGenerateShortCode}
              onConfirmPasted={handleConfirmPasted}
              onUndoConfirmPasted={handleUndoConfirmPasted}
              onReassignShortCode={handleReassignShortCode}
              onReplaceOldWithNew={handleReplaceOldBagWithNewCode}
              onCreateNewBags={handleCreateNewBags}
              onDeleteBag={handleDeleteBag}
              onUnassignBag={handleUnassignBag}
              onInspectBag={(b) => setInspectingBag(b)}
              canEdit={canManageBagQrs}
              canEditOrders={canEditDarkStoreOrders}
              canDelete={canDeleteRecords}
            />
          </Suspense>
        )}

        {tab === "lanes" && (
          <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
            <LaneMappingEditor
              prices={prices}
              laneRules={laneRules}
              onSaveLaneRules={handleSaveLaneRules}
              canEdit={canManageDarkStore}
            />
          </Suspense>
        )}

        {tab === "workers" && (
          <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
            <WorkerPinManager
              workers={workers}
              todayShifts={todayShifts}
              activityLogs={workerActivityLogs}
              bags={bags}
              user={client}
              canEdit={canEditWorkerPolicies}
              canResetPins={canResetWorkerPins}
              canDelete={canDeleteRecords}
              onSaveWorker={handleSaveWorker}
              onDeleteWorker={handleDeleteWorker}
              onReopenShift={handleReopenWorkerShift}
              onDismissSignOutWarning={handleDismissSignOutWarning}
              onOpenLiveBoard={() => setTab("live_board")}
              onInspectBag={(b) => setInspectingBag(b)}
            />
          </Suspense>
        )}

        {tab === "live_board" && (
          <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
            <LiveActivityBoard
              workers={workers}
              shifts={boardDate === todayIst() ? todayShifts : boardShifts}
              riderShifts={boardRiderShifts}
              riderDailyOrderCap={riderDailyOrderCap}
              activityLogs={boardDate === todayIst() ? workerActivityLogs : boardLogs}
              bagHistory={boardBagHistory}
              riders={boardRiders}
              orders={boardOrders}
              bags={bags}
              selectedDate={boardDate}
              onDateChange={setBoardDate}
              isToday={boardDate === todayIst()}
              loadingHistory={boardLoading}
              canEdit={canManageDarkStore}
              onEditWorkerBreak={(w) => setBreakPolicyWorker(w)}
              onReopenShift={handleReopenWorkerShift}
              onDismissSignOutWarning={handleDismissSignOutWarning}
              onInspectBag={(b) => setInspectingBag(b)}
            />
          </Suspense>
        )}

        {tab === "delayed_hold" && (
          <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
            <DelayedOnHoldPanel
              bags={bags}
              staffUser={client}
              canEdit={Boolean(canEditDarkStoreOrders || canManageDarkStore)}
              onToast={showToast}
            />
          </Suspense>
        )}

        {tab === "settings" && (
          <Suspense fallback={<ConsoleSkeleton variant="page" rows={4} />}>
            <OpsAlertsSettingsPanel
              canEdit={Boolean(canManageQueuePolicy || canManageDarkStore)}
              onToast={showToast}
            />
          </Suspense>
        )}

        {tab === "priority" && (
          <div className="space-y-4">
            {/* Admin Floor Queue Cutoff & Customer Quiet Mode Controls */}
            <div className="console-bento p-4 sm:p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
                    Floor Worker Queue Cutoff &amp; Customer Transition Quiet Mode
                  </h2>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Keep floor workers focused on current orders first and suppress WhatsApp / ready pushes while re-tagging older backlog bags.
                  </p>
                </div>
                {!canManageQueuePolicy && (
                  <span className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-muted)]">
                    View Only (Admin / canManageQueuePolicy)
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">Worker Floor Queue Filtering</span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                      <input
                        type="checkbox"
                        disabled={!canManageQueuePolicy || savingQueuePolicy}
                        checked={Boolean(queuePolicy.workerNewOrdersOnly)}
                        onChange={(e) => handleSaveQueuePolicy({ workerNewOrdersOnly: e.target.checked })}
                      />
                      New Orders First
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-medium text-[var(--text-secondary)]">Hide backlog older than:</span>
                    <select
                      disabled={!canManageQueuePolicy || savingQueuePolicy || !queuePolicy.workerNewOrdersOnly}
                      value={Number(queuePolicy.workerMaxOrderAgeHours ?? 72)}
                      onChange={(e) => handleSaveQueuePolicy({ workerMaxOrderAgeHours: Number(e.target.value) })}
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--text-primary)]"
                    >
                      <option value={24}>24 hours</option>
                      <option value={48}>48 hours</option>
                      <option value={72}>72 hours (3 days)</option>
                      <option value={168}>7 days</option>
                      <option value={0}>No age limit (cutoff only)</option>
                    </select>
                    <button
                      type="button"
                      disabled={!canManageQueuePolicy || savingQueuePolicy}
                      onClick={() => handleSaveQueuePolicy({ workerQueueCutoffAt: new Date().toISOString() }, "Set floor worker cutoff to right now")}
                      className="console-btn-secondary py-1 px-2.5 text-[11px]"
                    >
                      Set Cutoff = Now
                    </button>
                    {queuePolicy.workerQueueCutoffAt && (
                      <button
                        type="button"
                        disabled={!canManageQueuePolicy || savingQueuePolicy}
                        onClick={() => handleSaveQueuePolicy({ workerQueueCutoffAt: null }, "Cleared timestamp cutoff")}
                        className="console-btn-secondary py-1 px-2 text-[11px]"
                      >
                        Clear Cutoff ({String(queuePolicy.workerQueueCutoffAt).slice(0, 10)})
                      </button>
                    )}
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-[11.5px] font-medium text-[var(--text-secondary)]">
                    <input
                      type="checkbox"
                      disabled={!canManageQueuePolicy || savingQueuePolicy}
                      checked={Boolean(queuePolicy.allowWorkersToExpandLegacy)}
                      onChange={(e) => handleSaveQueuePolicy({ allowWorkersToExpandLegacy: e.target.checked })}
                    />
                    Allow floor workers to manually expand &ldquo;Legacy Backlog&rdquo; section on Store App
                  </label>
                </div>

                <div
                  className="rounded-xl border p-3.5 space-y-2.5"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold">Customer Notification Safeguards</span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold">
                      <input
                        type="checkbox"
                        disabled={!canManageQueuePolicy || savingQueuePolicy}
                        checked={Boolean(queuePolicy.transitionQuietMode)}
                        onChange={(e) => handleSaveQueuePolicy({ transitionQuietMode: e.target.checked }, e.target.checked ? "Enabled Global Transition Quiet Mode" : "Turned off Global Transition Quiet Mode")}
                      />
                      Global Quiet Mode
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium">
                      <input
                        type="checkbox"
                        disabled={!canManageQueuePolicy || savingQueuePolicy}
                        checked={Boolean(queuePolicy.suppressLegacyCustomerAlerts)}
                        onChange={(e) => handleSaveQueuePolicy({ suppressLegacyCustomerAlerts: e.target.checked })}
                      />
                      Suppress customer pushes &amp; invoices for orders older than:
                    </label>
                    <select
                      disabled={!canManageQueuePolicy || savingQueuePolicy || !queuePolicy.suppressLegacyCustomerAlerts}
                      value={Number(queuePolicy.legacyAlertMaxAgeHours ?? 72)}
                      onChange={(e) => handleSaveQueuePolicy({ legacyAlertMaxAgeHours: Number(e.target.value) })}
                      className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-xs font-medium text-[var(--text-primary)]"
                    >
                      <option value={24}>24h</option>
                      <option value={48}>48h</option>
                      <option value={72}>72h</option>
                      <option value={168}>7 days</option>
                    </select>
                  </div>
                  <p className="text-[11px] opacity-90">
                    {queuePolicy.transitionQuietMode
                      ? "ACTIVE: ALL customer ready/count/invoice alerts are paused globally during QR transition."
                      : queuePolicy.suppressLegacyCustomerAlerts
                        ? `Orders older than ${queuePolicy.legacyAlertMaxAgeHours ?? 72}h stay silent when re-tagged or marked ready; new orders still notify normally.`
                        : "Customer alerts active for all orders."}
                  </p>
                </div>
              </div>
            </div>

          <div className="console-bento p-4 sm:p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
                  {showStaleOnly
                    ? `Stale / Stuck Bags (> ${maxStaleHours}h) · ${visiblePriorityQueue.length}`
                    : `Live Priority Queue (${visiblePriorityQueue.length} Active Bags)`}
                </h2>
                <p className="text-xs text-[var(--text-secondary)]">
                  Sort ascending or descending by Priority Score, Age, Rack, Bag ID, or Stage, and filter by lane or flag.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={pqSearch}
                  onChange={(e) => setPqSearch(e.target.value)}
                  placeholder="Search bag, order, customer, rack..."
                  className="console-input w-56 py-1.5 text-xs"
                />
                <select
                  value={pqStatusFilter}
                  onChange={(e) => setPqStatusFilter(e.target.value)}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                >
                  <option value="all">All flags</option>
                  <option value="pinned">Pinned / High Priority</option>
                  <option value="overdue_start">Overdue Start (Intake)</option>
                  <option value="start_today">Start Today (Intake)</option>
                  <option value="auto_sla">Priority Escalated</option>
                  <option value="delayed">Delayed past SLA</option>
                  <option value="express">Express only</option>
                  <option value="at_store">At Store</option>
                  <option value="assigned">Assigned (Pickup)</option>
                  <option value="out_for_delivery">Out for Delivery</option>
                </select>
                {priorityLanes.length > 0 && (
                  <select
                    value={pqLaneFilter}
                    onChange={(e) => setPqLaneFilter(e.target.value)}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                  >
                    <option value="all">All lanes</option>
                    {priorityLanes.map((lk) => (
                      <option key={lk} value={lk}>
                        {laneMeta(lk).label}
                      </option>
                    ))}
                  </select>
                )}
                <select
                  value={pqSortBy}
                  onChange={(e) => setPqSortBy(e.target.value)}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                >
                  <option value="score">Sort: Priority Score</option>
                  <option value="age">Sort: Age / Wait Time</option>
                  <option value="slot">Sort: Rack</option>
                  <option value="bagId">Sort: Bag Code</option>
                  <option value="status">Sort: Stage / Status</option>
                </select>
                <button
                  type="button"
                  onClick={() => setPqSortDir((d) => (d === "desc" ? "asc" : "desc"))}
                  className="console-btn-secondary py-1.5 px-3 text-xs"
                  title="Toggle ascending / descending order"
                >
                  {pqSortDir === "desc" ? "Descending ↓" : "Ascending ↑"}
                </button>
                <select
                  value={maxStaleHours}
                  onChange={(e) => {
                    setMaxStaleHours(Number(e.target.value));
                    setShowStaleOnly(false);
                  }}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)]"
                >
                  <option value={100}>Hide stale &gt; 100 hrs</option>
                  <option value={168}>Hide stale &gt; 7 days (168h)</option>
                  <option value={200}>Hide stale &gt; 200 hrs (Default)</option>
                  <option value={720}>Hide stale &gt; 30 days</option>
                  <option value={0}>Show all ages</option>
                </select>
                {(stalePriorityBags.length > 0 || showStaleOnly) && (
                  <button
                    type="button"
                    onClick={() => setShowStaleOnly((v) => !v)}
                    className={showStaleOnly ? "console-btn-primary py-1.5 px-3 text-xs" : "console-btn-secondary py-1.5 px-3 text-xs"}
                  >
                    {showStaleOnly ? "Back to Active Queue" : `${stalePriorityBags.length} Stale Hidden · Inspect`}
                  </button>
                )}
                {canEditDarkStoreOrders && showStaleOnly && stalePriorityBags.length > 0 && (
                  <button
                    type="button"
                    onClick={handleBulkFreeStale}
                    className="console-btn-danger py-1.5 px-3 text-xs"
                  >
                    Free All {stalePriorityBags.length} Stale Bags
                  </button>
                )}
              </div>
            </div>

            {visiblePriorityQueue.length === 0 ? (
              <p className="py-10 text-center text-xs text-[var(--text-muted)]">
                {showStaleOnly ? "No stale bags found." : "No active bags in this window."}
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] divide-y divide-[var(--border-hairline)]">
                {visiblePriorityQueue.map((b, idx) => {
                  const lm = laneMeta(b.service_lane);
                  const sm = stageMeta(b.bag_stage);
                  return (
                    <div
                      key={b.id}
                      onClick={() => setInspectingBag(b)}
                      className="flex cursor-pointer flex-wrap items-center justify-between gap-3 bg-[var(--bg-surface)] px-3.5 py-3 transition-colors hover:bg-[var(--bg-surface-hover)]"
                      style={
                        b.isCancelledBag
                          ? { boxShadow: "inset 3px 0 0 var(--sem-rose-fg)", backgroundColor: "var(--sem-rose-bg)" }
                          : b.priority_pinned
                            ? { boxShadow: "inset 3px 0 0 var(--sem-rose-fg)" }
                            : b.isDelayed
                              ? { boxShadow: "inset 3px 0 0 var(--sem-amber-fg)" }
                              : undefined
                      }
                    >
                      {b.isCancelledBag && (
                        <div
                          className="flex w-full items-center gap-2 rounded-lg border px-3 py-1.5 text-[11.5px] font-semibold"
                          style={{
                            backgroundColor: "var(--sem-rose-bg)",
                            borderColor: "var(--sem-rose-bd)",
                            color: "var(--sem-rose-fg)",
                          }}
                        >
                          <FiAlertTriangle size={13} /> CANCELLED · DO NOT PROCESS
                        </div>
                      )}
                      <div className="flex items-center gap-3">
                        <span className="tabular flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[11.5px] font-semibold text-[var(--text-primary)]">
                          #{idx + 1}
                        </span>
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[13.5px] font-semibold text-[var(--text-primary)]">
                              {bagDisplayCode(b)}
                            </span>
                            {b.slot_id && (
                              <span
                                className="rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--accent-soft)",
                                  borderColor: "var(--accent-border)",
                                  color: "var(--accent-ink)",
                                }}
                              >
                                {b.slot_id}
                              </span>
                            )}
                            <span
                              className="inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
                              style={{
                                backgroundColor: "var(--bg-surface-2)",
                                borderColor: "var(--border-hairline)",
                                color: "var(--text-secondary)",
                              }}
                            >
                              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: lm.color }} />
                              {lm.label}
                            </span>
                            <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                              {sm.label}
                            </span>
                            {b.assigned_worker_name && (
                              <span
                                className="rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
                                style={{
                                  backgroundColor: "var(--bg-surface-2)",
                                  borderColor: "var(--border-hairline)",
                                  color: "var(--text-primary)",
                                }}
                              >
                                {b.assigned_worker_name}
                              </span>
                            )}
                            {b.isOverdueStartInIntake && (
                              <span
                                className="rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--sem-rose-bg)",
                                  borderColor: "var(--sem-rose-bd)",
                                  color: "var(--sem-rose-fg)",
                                }}
                              >
                                Overdue start
                              </span>
                            )}
                            {b.needsSameDayStart && (
                              <span
                                className="rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--sem-amber-bg)",
                                  borderColor: "var(--sem-amber-bd)",
                                  color: "var(--sem-amber-fg)",
                                }}
                              >
                                Start today
                              </span>
                            )}
                            {b.autoSla && (
                              <span
                                className="rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--sem-violet-bg)",
                                  borderColor: "var(--sem-violet-bd)",
                                  color: "var(--sem-violet-fg)",
                                }}
                                title={b.priorityReason || "SLA Auto-Escalated"}
                              >
                                Priority Escalated
                              </span>
                            )}
                            {b.waSent && (
                              <span
                                className="rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--sem-emerald-bg)",
                                  borderColor: "var(--sem-emerald-bd)",
                                  color: "var(--sem-emerald-fg)",
                                }}
                              >
                                WA sent
                              </span>
                            )}
                            {b.fullCheck && b.fullCheck.totalCount > 0 && (
                              <span
                                className="rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                                style={
                                  b.fullCheck.allReady
                                    ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                                    : { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                                }
                              >
                                Full delivery ({b.fullCheck.readyCount}/{b.fullCheck.totalCount} ready)
                              </span>
                            )}
                            {b.isDelayed && (
                              <span
                                className="rounded-md border px-1.5 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--sem-rose-bg)",
                                  borderColor: "var(--sem-rose-bd)",
                                  color: "var(--sem-rose-fg)",
                                }}
                              >
                                Delayed ({Math.round(b.ageHours)}h / {b.slaHours}h)
                              </span>
                            )}
                            {b.priority_pinned && (
                              <span
                                className="rounded-md border px-2 py-0.5 text-[10px] font-semibold"
                                style={{
                                  backgroundColor: "var(--sem-rose-bg)",
                                  borderColor: "var(--sem-rose-bd)",
                                  color: "var(--sem-rose-fg)",
                                }}
                              >
                                Pinned{b.priority_pin_note ? ` · ${b.priority_pin_note}` : ""}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
                            <strong className="text-[var(--text-primary)]">{b.orderDoc?.userName || b.orderDoc?.customerName || b.current_customer_name || "Customer"}</strong>
                            {(b.orderDoc?.globalOrderNumber || b.order_global_number || b.order_number) ? <> · Order <span className="font-mono">#{b.orderDoc?.globalOrderNumber || b.order_global_number || b.order_number}</span></> : null}{" "}
                            · Age <span className="tabular">{Math.round(b.ageHours)}h</span>
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          onClick={() => setInspectingBag(b)}
                          className="console-btn-secondary py-1.5 px-2.5 text-xs"
                        >
                          <FiEdit2 size={12} /> {canEditDarkStoreOrders ? "Edit Order / Bag" : "Inspect"}
                        </button>
                        {canEditDarkStoreOrders && (
                          <button
                            type="button"
                            onClick={() => {
                              if (b.priority_pinned) {
                                if (!window.confirm(`Unpin bag ${bagDisplayCode(b)} from Priority Queue?`)) return;
                                handleTogglePinBag(b, false, "");
                              } else {
                                const note = window.prompt(
                                  `Priority note for ${bagDisplayCode(b)} (shown to workers):`,
                                  "Heavy load / priority"
                                );
                                if (note === null) return;
                                handleTogglePinBag(b, true, note.trim());
                              }
                            }}
                            className="console-btn-secondary py-1.5 px-2.5 text-xs"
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
                            <FiStar size={12} /> {b.priority_pinned ? "Unpin" : "Pin to Top"}
                          </button>
                        )}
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
        </StoreScopeGate>
      </main>

      {toast && (
        <div
          className="fixed bottom-5 right-5 z-50 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-4 py-2.5 text-xs font-semibold text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
          style={{ backgroundColor: "var(--bg-surface)", color: "var(--text-primary)" }}
        >
          {toast}
        </div>
      )}

      {liveInspectingBag && (
        <Suspense fallback={null}>
          <ManualBagOrderEditModal
            bag={liveInspectingBag}
            bags={bags}
            orders={Array.from(
              new Map(
                [...priorityOrders, ...boardOrders, ...Object.values(extraLinkedOrders)]
                  .filter((o) => o && o.id)
                  .map((o) => [o.id, o])
              ).values()
            )}
            slots={slots}
            racks={layout?.racks || []}
            workers={workers}
            todayShifts={todayShifts}
            user={client}
            canEdit={canEditDarkStoreOrders}
            onBagsPatched={handlePatchLocalBags}
            onSelectBag={(nextBag) => setInspectingBag(nextBag)}
            onCreateOrderForBag={(bagObj) => {
              setInspectingBag(null);
              setCreateOrderModal({ initialBag: bagObj });
            }}
            onClose={() => setInspectingBag(null)}
            onSaved={(msg) => showToast(msg)}
            onMarkOrderDelivered={handleMarkOrderDelivered}
            onMarkBagConflict={handleMarkBagConflict}
            onClearBagConflict={handleClearBagConflict}
          />
        </Suspense>
      )}

      <ManualDeliveryPaymentModal
        open={Boolean(deliveryPayModal)}
        orderLabel={deliveryPayModal?.orderLabel || ""}
        customerName={deliveryPayModal?.order?.userName || deliveryPayModal?.order?.customerName || ""}
        bagCode={deliveryPayModal?.bag ? bagDisplayCode(deliveryPayModal.bag) : ""}
        dueState={deliveryPayModal?.dueState || null}
        submitting={Boolean(deliveryPayModal?.submitting)}
        onClose={() => setDeliveryPayModal(null)}
        onConfirm={async (choice) => {
          const cur = deliveryPayModal;
          if (!cur) return;
          const lbl = DELIVERY_PAYMENT_OUTCOMES.find((o) => o.id === choice.outcome)?.label || choice.outcome;
          await handleMarkOrderDelivered(cur.bag, { skipConfirm: true, paymentChoice: choice, prefetchedOrder: cur.order });
          logStaffActivity({
            action: "dark_store_delivery_payment_confirmed",
            portal: "b2b",
            role: client?.role || "",
            emailOverride: client?.email || "",
            nameOverride: client?.name || "",
            uidOverride: client?.uid || "",
            details: `Confirmed payment (${lbl}${choice.dueReason ? `: ${choice.dueReason}` : ""}) while manually marking ${cur.orderLabel} delivered`,
          });
          setDeliveryPayModal(null);
        }}
      />

      {createOrderModal && (
        <Suspense fallback={null}>
          <CreateOrderLinkModal
            open={Boolean(createOrderModal)}
            bags={bags}
            slots={slots}
            user={client}
            initialBag={createOrderModal.initialBag || null}
            onClose={() => setCreateOrderModal(null)}
            onSaved={(msg) => showToast(msg)}
          />
        </Suspense>
      )}

      {breakPolicyWorker && (
        <Suspense fallback={null}>
          <WorkerBreakPolicyModal
            worker={breakPolicyWorker}
            onClose={() => setBreakPolicyWorker(null)}
            onSave={handleSaveWorker}
          />
        </Suspense>
      )}

      <DestructiveConfirmModal
        open={Boolean(confirmReopenWorker)}
        tone="warning"
        confirmKeyword=""
        title="Allow Worker Re-Check-In Today?"
        targetLabel={confirmReopenWorker?.name || ""}
        consequences={[
          "Unlocks the worker's checked-out state for today so they can sign back in with their PIN.",
          "Previously completed bags and worked minutes today remain preserved and add to the next session.",
        ]}
        confirmLabel="Allow Re-Check-In"
        onConfirm={executeReopenWorkerShift}
        onClose={() => setConfirmReopenWorker(null)}
      />

      <DestructiveConfirmModal
        open={confirmStaleOpen}
        tone="danger"
        confirmKeyword="RELEASE"
        title="Release All Stale Bags?"
        targetLabel={`${stalePriorityBags.length} stale bags (>${maxStaleHours}h old)`}
        consequences={[
          `Resets all ${stalePriorityBags.length} listed bags to Free / Unassigned and clears their rack occupation.`,
          "Any bag physically still in a rack will lose its bag-to-order link on the floor queue.",
          "Historical orders in cartdetails / hostels_orders are NOT deleted.",
        ]}
        confirmLabel={`Release ${stalePriorityBags.length} Bags`}
        onConfirm={executeBulkFreeStale}
        onClose={() => setConfirmStaleOpen(false)}
      />
    </div>
  );
}
