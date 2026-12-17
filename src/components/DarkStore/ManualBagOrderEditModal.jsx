import { useEffect, useMemo, useState } from "react";
import { addDoc, arrayUnion, collection, doc, getDoc, getDocs, limit, query, serverTimestamp, updateDoc, where, writeBatch } from "firebase/firestore";
import { getDownloadURL, listAll, ref } from "firebase/storage";
import {
  FiCamera,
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
  FiRefreshCw,
  FiRepeat,
  FiSave,
  FiSend,
  FiTruck,
  FiUser,
  FiX,
} from "react-icons/fi";
import { db, storage } from "../../firebase";
import { BAG_STAGES, bagDisplayCode, bagIsInCirculation, parseBagCode, WORKFLOW_LANES } from "../../utils/darkStore";
import { parseOrderContents, resolveOrderLinkedBags } from "../../utils/orderBagDetails";
import { logStaffActivity } from "../../utils/staffActivityLog";

const BAG_STATUSES = [
  { id: "unassigned", label: "Unassigned (Free)" },
  { id: "assigned", label: "Assigned (Pickup / Active)" },
  { id: "at_store", label: "At Store" },
  { id: "out_for_delivery", label: "Out for Delivery" },
];

const ORDER_STATUSES = [
  "Order Placed",
  "Picked Up",
  "Reached Store",
  "Washing",
  "Drying",
  "Ironing",
  "Ready for Delivery",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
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

export default function ManualBagOrderEditModal({
  bag,
  bags = [],
  slots = [],
  workers = [],
  todayShifts = [],
  user,
  canEdit = false,
  onSelectBag,
  onClose,
  onSaved,
}) {
  const buildFormFromBag = (b) => {
    const rawCount = b?.cloth_count ?? b?.cloth_count_verified ?? b?.verified_cloth_count;
    return {
      status: b?.status || "unassigned",
      bag_stage: b?.bag_stage || "",
      service_lane: b?.service_lane || WORKFLOW_LANES[0].id,
      slot_id: b?.slot_id || "",
      assigned_worker_id: b?.assigned_worker_id || "",
      assigned_worker_name: b?.assigned_worker_name || "",
      cloth_count: rawCount !== undefined && rawCount !== null && rawCount !== "" ? String(rawCount) : "",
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

  const [form, setForm] = useState(() => buildFormFromBag(bag));
  const [bagNotes, setBagNotes] = useState(() => (Array.isArray(bag?.bag_notes) ? bag.bag_notes : []));
  const [noteInput, setNoteInput] = useState("");
  const [sendingNote, setSendingNote] = useState(false);
  const [orderDoc, setOrderDoc] = useState(null);
  const [orderCollection, setOrderCollection] = useState("cartdetails");
  const [orderDetailsOpen, setOrderDetailsOpen] = useState(true);
  const [orderLoading, setOrderLoading] = useState(Boolean(bag?.current_order_id));
  const [extraStoragePhotos, setExtraStoragePhotos] = useState([]);
  const [lightboxUrl, setLightboxUrl] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // Swap / Add Split Bag / Move to Another Order state
  const [bagOpMode, setBagOpMode] = useState(""); // "" | "swap" | "split" | "move_order"
  const [targetBagSearch, setTargetBagSearch] = useState("");
  const [selectedFreeBagId, setSelectedFreeBagId] = useState("");
  const [splitService, setSplitService] = useState("Wash & Fold");
  const [splitLane, setSplitLane] = useState("wash_fold");
  const [splitSlotId, setSplitSlotId] = useState("");
  const [splitNote, setSplitNote] = useState("Split load · Bag 2");
  const [targetOrderInput, setTargetOrderInput] = useState("");
  const [foundTargetOrder, setFoundTargetOrder] = useState(null);
  const [lookupOrderBusy, setLookupOrderBusy] = useState(false);

  const resolvedOrderId = String(bag?.current_order_id || "").trim();

  useEffect(() => {
    setForm(buildFormFromBag(bag));
    setBagNotes(Array.isArray(bag?.bag_notes) ? bag.bag_notes : []);
    setNoteInput("");
    setError("");
    setBagOpMode("");
    setTargetBagSearch("");
    setSelectedFreeBagId("");
    setTargetOrderInput("");
    setFoundTargetOrder(null);
    setSplitService(bag?.current_service || "Wash & Fold");
    setSplitLane(bag?.service_lane || "wash_fold");
  }, [bag?.id]);

  useEffect(() => {
    if (Array.isArray(bag?.bag_notes)) {
      setBagNotes(bag.bag_notes);
    }
  }, [bag?.bag_notes]);

  useEffect(() => {
    let live = true;
    setExtraStoragePhotos([]);
    if (!resolvedOrderId) {
      setOrderDoc(null);
      setOrderLoading(false);
      return undefined;
    }
    setOrderLoading(true);
    const cols = Array.from(
      new Set([bag?.current_collection || "cartdetails", "cartdetails", "hostels_orders"].filter(Boolean))
    );
    (async () => {
      try {
        let foundSnap = null;
        let foundCol = "cartdetails";
        for (const colName of cols) {
          const snap = await getDoc(doc(db, colName, resolvedOrderId));
          if (snap.exists()) {
            foundSnap = snap;
            foundCol = colName;
            break;
          }
        }
        if (!live) return;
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
          const hasDocPhotos =
            (Array.isArray(data.photoUrls) && data.photoUrls.length > 0) ||
            (Array.isArray(data.rewashPhotoUrls) && data.rewashPhotoUrls.length > 0) ||
            (Array.isArray(data.imageUrls) && data.imageUrls.length > 0);
          if (!hasDocPhotos) {
            const rawName = String(data.userName || data.customerName || "").trim();
            const safeFolder = rawName.toLowerCase().replace(/[^a-z0-9]/g, "_") || "unknown_user";
            const candidates = [`order_photos/${resolvedOrderId}`, `order_photos/${safeFolder}/${resolvedOrderId}`];
            for (const p of candidates) {
              try {
                const listed = await listAll(ref(storage, p));
                if (listed.items.length > 0) {
                  const urls = await Promise.all(listed.items.slice(0, 12).map((item) => getDownloadURL(item)));
                  if (live) setExtraStoragePhotos(urls.filter(Boolean));
                  break;
                }
              } catch { /* ignore storage fallback error */ }
            }
          }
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
  }, [resolvedOrderId, bag?.current_collection]);

  const parsedContents = useMemo(() => parseOrderContents(orderDoc), [orderDoc]);
  const linkedBags = useMemo(
    () => resolveOrderLinkedBags(resolvedOrderId, orderDoc, bags),
    [resolvedOrderId, orderDoc, bags]
  );

  const orderPhotos = useMemo(() => {
    const items = [];
    const seen = new Set();
    const pushUrl = (url, tag) => {
      const s = String(url || "").trim();
      if (!s || seen.has(s)) return;
      seen.add(s);
      items.push({ url: s, tag });
    };
    (Array.isArray(orderDoc?.photoUrls) ? orderDoc.photoUrls : []).forEach((u) => pushUrl(u, "Rider / Order"));
    (Array.isArray(orderDoc?.rewashPhotoUrls) ? orderDoc.rewashPhotoUrls : []).forEach((u) => pushUrl(u, "Rewash"));
    (Array.isArray(orderDoc?.imageUrls) ? orderDoc.imageUrls : []).forEach((u) => pushUrl(u, "Pickup Photo"));
    extraStoragePhotos.forEach((u) => pushUrl(u, "Storage Photo"));
    return items;
  }, [orderDoc, extraStoragePhotos]);

  const sortedSlots = useMemo(
    () =>
      [...slots]
        .filter((s) => !s?.archivedLegacy)
        .sort((a, b) => String(a.slotId || "").localeCompare(String(b.slotId || ""), undefined, { numeric: true })),
    [slots]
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
    return Array.from(setVals);
  }, [orderDoc]);

  const freeBagCandidates = useMemo(() => {
    const q = targetBagSearch.trim().toLowerCase();
    const list = (bags || []).filter((b) => b.id !== bag?.id && !bagIsInCirculation(b));
    if (!q) return list.slice(0, 40);
    return list.filter((b) =>
      [b.id, b.short_code, b.pending_short_code, ...(Array.isArray(b.legacy_ids) ? b.legacy_ids : [])]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q))
    ).slice(0, 40);
  }, [bags, bag?.id, targetBagSearch]);

  const conflictingBagMatch = useMemo(() => {
    const raw = parseBagCode(targetBagSearch).toUpperCase();
    if (!raw) return null;
    const found = (bags || []).find((b) =>
      [b.id, b.short_code, b.pending_short_code, ...(Array.isArray(b.legacy_ids) ? b.legacy_ids : [])]
        .filter(Boolean)
        .map((x) => String(x).toUpperCase())
        .includes(raw)
    );
    if (found && found.id !== bag?.id && bagIsInCirculation(found)) return found;
    return null;
  }, [bags, bag?.id, targetBagSearch]);

  const inferLaneFromSvc = (svc) => {
    const s = String(svc || "").toLowerCase();
    if (s.includes("shoe") || s.includes("footwear") || s.includes("bag") || s.includes("trolley")) return "shoes";
    if (s.includes("dry")) return "dry_clean";
    if (s.includes("iron") && !s.includes("wash")) return "iron_only";
    if (s.includes("wash") && s.includes("iron")) return "wash_iron";
    return "wash_fold";
  };

  if (!bag) return null;

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const handleLookupTargetOrder = async () => {
    const clean = targetOrderInput.trim();
    if (!clean) return;
    setLookupOrderBusy(true);
    setError("");
    setFoundTargetOrder(null);
    try {
      for (const colName of ["cartdetails", "hostels_orders"]) {
        const directSnap = await getDoc(doc(db, colName, clean));
        if (directSnap.exists()) {
          setFoundTargetOrder({ id: directSnap.id, _collection: colName, ...directSnap.data() });
          setLookupOrderBusy(false);
          return;
        }
        const num = Number(clean);
        if (Number.isFinite(num) && clean !== "") {
          const qSnap = await getDocs(query(collection(db, colName), where("globalOrderNumber", "==", num), limit(1)));
          if (!qSnap.empty) {
            const d = qSnap.docs[0];
            setFoundTargetOrder({ id: d.id, _collection: colName, ...d.data() });
            setLookupOrderBusy(false);
            return;
          }
        }
      }
      setError(`Order "${clean}" not found in B2C or Hostel orders.`);
    } catch (e) {
      setError(e?.message || "Order lookup failed.");
    } finally {
      setLookupOrderBusy(false);
    }
  };

  const resolveFreeBagObject = () => {
    if (selectedFreeBagId) {
      const b = (bags || []).find((x) => x.id === selectedFreeBagId);
      if (b && !bagIsInCirculation(b)) return b;
    }
    const raw = parseBagCode(targetBagSearch).toUpperCase();
    if (raw) {
      const b = (bags || []).find((x) =>
        x.id !== bag.id &&
        [x.id, x.short_code, x.pending_short_code, ...(Array.isArray(x.legacy_ids) ? x.legacy_ids : [])]
          .filter(Boolean)
          .map((v) => String(v).toUpperCase())
          .includes(raw)
      );
      if (b && !bagIsInCirculation(b)) return b;
    }
    return null;
  };

  const handleExecuteSwapBag = async () => {
    if (!canEdit || !resolvedOrderId) return;
    const newBag = resolveFreeBagObject();
    if (!newBag) {
      setError(conflictingBagMatch
        ? `Bag ${bagDisplayCode(conflictingBagMatch)} is already active on Order #${conflictingBagMatch.current_order_id}.`
        : "Pick a valid Free bag to swap onto this order.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const batch = writeBatch(db);
      const curSlot = String(bag.slot_id || form.slot_id || "").trim();
      const newBagPayload = {
        status: bag.status && bag.status !== "unassigned" ? bag.status : "at_store",
        bag_stage: bag.bag_stage || "at_store_intake",
        service_lane: bag.service_lane || form.service_lane || "wash_fold",
        slot_id: curSlot || null,
        assigned_worker_id: bag.assigned_worker_id || null,
        assigned_worker_name: bag.assigned_worker_name || null,
        assigned_worker_at: bag.assigned_worker_at || null,
        assigned_worker_by: bag.assigned_worker_by || null,
        current_order_id: resolvedOrderId,
        current_collection: orderCollection || bag.current_collection || "cartdetails",
        current_customer_name: bag.current_customer_name || orderDoc?.userName || orderDoc?.customerName || "",
        current_service: bag.current_service || "",
        area_zone: bag.area_zone || orderDoc?.area || "",
        priority_pinned: Boolean(bag.priority_pinned),
        priority_pin_note: bag.priority_pin_note || "",
        previous_codes: arrayUnion(bag.id),
        updated_at: serverTimestamp(),
      };
      batch.set(doc(db, "jute_bags", newBag.id), newBagPayload, { merge: true });
      batch.set(
        doc(db, "jute_bags", bag.id),
        {
          status: "unassigned",
          bag_stage: null,
          slot_id: null,
          assigned_worker_id: null,
          assigned_worker_name: null,
          assigned_worker_at: null,
          assigned_worker_by: null,
          current_order_id: null,
          current_collection: null,
          current_customer_name: null,
          current_service: null,
          priority_pinned: false,
          priority_pin_note: "",
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );

      if (curSlot) {
        const sl = slots.find((s) => s.slotId === curSlot);
        const nextIds = Array.from(new Set([...(sl?.bagIds || []).filter((id) => id !== bag.id), newBag.id]));
        batch.set(
          doc(db, "dark_store_slots", curSlot),
          { slotId: curSlot, bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      if (orderDoc?.id) {
        const replaceId = (arr) =>
          Array.isArray(arr) ? Array.from(new Set(arr.map((x) => (x === bag.id ? newBag.id : x)))) : undefined;
        const prevBags = Array.isArray(orderDoc.bags) ? orderDoc.bags : [];
        let replacedEntry = false;
        const nextBags = prevBags.map((entry) => {
          if (entry && entry.bagId === bag.id) {
            replacedEntry = true;
            return { ...entry, bagId: newBag.id };
          }
          return entry;
        });
        if (!replacedEntry) {
          nextBags.push({ bagId: newBag.id, service: newBagPayload.current_service || "Laundry" });
        }
        const orderPatch = {
          bags: nextBags,
          bagFlow: "per-order-v2",
          juteBagIds: replaceId(orderDoc.juteBagIds) || nextBags.map((x) => x.bagId),
          updatedAt: serverTimestamp(),
        };
        if (Array.isArray(orderDoc.readyBagIds)) orderPatch.readyBagIds = replaceId(orderDoc.readyBagIds);
        if (Array.isArray(orderDoc.deliveryJuteBagIds)) orderPatch.deliveryJuteBagIds = replaceId(orderDoc.deliveryJuteBagIds);
        batch.set(doc(db, orderCollection || "cartdetails", orderDoc.id), orderPatch, { merge: true });
      }

      await batch.commit();

      const oldCode = bagDisplayCode(bag);
      const newCode = bagDisplayCode(newBag);
      await addDoc(collection(db, "bag_assignment_history"), {
        event: "bag_swapped",
        action: "bag_swapped",
        bag_id: newBag.id,
        replaced_bag_id: bag.id,
        bag_code: newCode,
        order_id: resolvedOrderId,
        slot_id: curSlot || null,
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
        details: `Swapped bag ${oldCode} -> ${newCode} on Order #${orderDoc?.globalOrderNumber || resolvedOrderId}`,
      });

      onSaved?.(`Swapped ${oldCode} -> ${newCode} on order #${orderDoc?.globalOrderNumber || resolvedOrderId}`);
      onSelectBag?.({ ...newBag, ...newBagPayload });
      setBagOpMode("");
    } catch (e) {
      setError(e?.message || "Could not swap bag.");
    } finally {
      setSaving(false);
    }
  };

  const handleExecuteAddSplitBag = async () => {
    if (!canEdit || !resolvedOrderId) return;
    const newBag = resolveFreeBagObject();
    if (!newBag) {
      setError(conflictingBagMatch
        ? `Bag ${bagDisplayCode(conflictingBagMatch)} is already active on Order #${conflictingBagMatch.current_order_id}.`
        : "Pick a Free bag to add to this order.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const batch = writeBatch(db);
      const cleanSlot = String(splitSlotId || "").trim().toUpperCase();
      const chosenLane = splitLane || inferLaneFromSvc(splitService);
      const newBagPayload = {
        status: "at_store",
        bag_stage: "at_store_intake",
        service_lane: chosenLane,
        slot_id: cleanSlot || null,
        current_order_id: resolvedOrderId,
        current_collection: orderCollection || bag.current_collection || "cartdetails",
        current_customer_name: bag.current_customer_name || orderDoc?.userName || orderDoc?.customerName || "",
        current_service: splitService.trim() || "Wash & Fold",
        area_zone: bag.area_zone || orderDoc?.area || "",
        split_note: splitNote.trim(),
        updated_at: serverTimestamp(),
      };
      batch.set(doc(db, "jute_bags", newBag.id), newBagPayload, { merge: true });

      if (cleanSlot) {
        const sl = slots.find((s) => s.slotId === cleanSlot);
        const nextIds = Array.from(new Set([...(sl?.bagIds || []), newBag.id]));
        batch.set(
          doc(db, "dark_store_slots", cleanSlot),
          { slotId: cleanSlot, bagIds: nextIds, usedUnits: nextIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      if (orderDoc?.id) {
        const existingBags = Array.isArray(orderDoc.bags) ? [...orderDoc.bags] : [];
        if (!existingBags.some((x) => x?.bagId === bag.id)) {
          existingBags.push({ bagId: bag.id, service: bag.current_service || "Laundry" });
        }
        existingBags.push({
          bagId: newBag.id,
          service: newBagPayload.current_service,
          ...(splitNote.trim() ? { splitNote: splitNote.trim() } : {}),
        });
        const nextJuteIds = Array.from(new Set([...(Array.isArray(orderDoc.juteBagIds) ? orderDoc.juteBagIds : []), bag.id, newBag.id]));
        batch.set(
          doc(db, orderCollection || "cartdetails", orderDoc.id),
          { bags: existingBags, juteBagIds: nextJuteIds, bagFlow: "per-order-v2", updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      await batch.commit();

      const newCode = bagDisplayCode(newBag);
      await addDoc(collection(db, "bag_assignment_history"), {
        event: "bag_added_split",
        action: "bag_added_split",
        bag_id: newBag.id,
        sibling_bag_id: bag.id,
        bag_code: newCode,
        order_id: resolvedOrderId,
        service: newBagPayload.current_service,
        slot_id: cleanSlot || null,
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
        details: `Added bag ${newCode} (${newBagPayload.current_service}) to Order #${orderDoc?.globalOrderNumber || resolvedOrderId}`,
      });

      onSaved?.(`Added bag ${newCode} to Order #${orderDoc?.globalOrderNumber || resolvedOrderId}`);
      setBagOpMode("");
      setSelectedFreeBagId("");
      setTargetBagSearch("");
    } catch (e) {
      setError(e?.message || "Could not add bag to order.");
    } finally {
      setSaving(false);
    }
  };

  const handleExecuteMoveToOrder = async () => {
    if (!canEdit || !foundTargetOrder) return;
    if (foundTargetOrder.id === resolvedOrderId) {
      setError("Bag is already on this order.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const batch = writeBatch(db);
      const targetCol = foundTargetOrder._collection || "cartdetails";
      if (orderDoc?.id) {
        const nextOldBags = (Array.isArray(orderDoc.bags) ? orderDoc.bags : []).filter((x) => x?.bagId !== bag.id);
        const filterOut = (arr) => (Array.isArray(arr) ? arr.filter((x) => x !== bag.id) : undefined);
        const oldPatch = {
          bags: nextOldBags,
          juteBagIds: filterOut(orderDoc.juteBagIds) || [],
          updatedAt: serverTimestamp(),
        };
        if (Array.isArray(orderDoc.readyBagIds)) oldPatch.readyBagIds = filterOut(orderDoc.readyBagIds);
        if (Array.isArray(orderDoc.deliveryJuteBagIds)) oldPatch.deliveryJuteBagIds = filterOut(orderDoc.deliveryJuteBagIds);
        batch.set(doc(db, orderCollection || "cartdetails", orderDoc.id), oldPatch, { merge: true });
      }
      const nextTargetBags = [...(Array.isArray(foundTargetOrder.bags) ? foundTargetOrder.bags : [])];
      if (!nextTargetBags.some((x) => x?.bagId === bag.id)) {
        nextTargetBags.push({ bagId: bag.id, service: form.current_service || bag.current_service || "Wash & Fold" });
      }
      const nextTargetJuteIds = Array.from(new Set([...(Array.isArray(foundTargetOrder.juteBagIds) ? foundTargetOrder.juteBagIds : []), bag.id]));
      batch.set(
        doc(db, targetCol, foundTargetOrder.id),
        { bags: nextTargetBags, juteBagIds: nextTargetJuteIds, bagFlow: "per-order-v2", updatedAt: serverTimestamp() },
        { merge: true }
      );
      const customerName = foundTargetOrder.userName || foundTargetOrder.customerName || "";
      batch.set(
        doc(db, "jute_bags", bag.id),
        {
          status: bag.status && bag.status !== "unassigned" ? bag.status : "at_store",
          current_order_id: foundTargetOrder.id,
          current_collection: targetCol,
          current_customer_name: customerName,
          area_zone: foundTargetOrder.area || "",
          updated_at: serverTimestamp(),
        },
        { merge: true }
      );
      await batch.commit();

      await addDoc(collection(db, "bag_assignment_history"), {
        event: "bag_moved_order",
        action: "bag_moved_order",
        bag_id: bag.id,
        bag_code: bagDisplayCode(bag),
        previous_order_id: resolvedOrderId || null,
        order_id: foundTargetOrder.id,
        by: user?.email || "admin",
        actor_id: user?.email || "admin",
        portal: "b2b",
        timestamp: serverTimestamp(),
      }).catch(() => {});

      onSaved?.(`Moved ${bagDisplayCode(bag)} -> Order #${foundTargetOrder.globalOrderNumber || foundTargetOrder.id}`);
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
      await updateDoc(doc(db, "jute_bags", bag.id), {
        bag_notes: arrayUnion(entry),
        latest_bag_note: cleanText,
        latest_bag_note_by: authorName,
        latest_bag_note_role: authorRole,
        latest_bag_note_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
      setBagNotes((prev) => [...prev, entry]);
      setNoteInput("");
      onSaved?.(`Added note on bag ${bagDisplayCode(bag)}`);
    } catch (err) {
      setError(err?.message || "Could not send bag note.");
    } finally {
      setSendingNote(false);
    }
  };

  const handleQuickFreeBag = () => {
    if (!canEdit) return;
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

  const handleSave = async (e) => {
    e.preventDefault();
    if (!canEdit) return;
    setError("");
    setSaving(true);
    try {
      const reason = form.reason.trim() || "Manual dark store override";
      const prevSlotId = String(bag.slot_id || "").trim();
      const nextSlotId = String(form.slot_id || "").trim();
      const prevOrderId = String(bag.current_order_id || "").trim();
      const nextOrderId = form.status === "unassigned" ? "" : form.current_order_id.trim();

      const loadOrderDoc = async (oid, hintCol) => {
        if (!oid) return null;
        if (orderDoc?.id === oid) return { col: orderCollection || "cartdetails", data: orderDoc };
        for (const col of Array.from(new Set([hintCol || "cartdetails", "cartdetails", "hostels_orders"].filter(Boolean)))) {
          const snap = await getDoc(doc(db, col, oid));
          if (snap.exists()) return { col, data: { id: snap.id, ...snap.data() } };
        }
        return null;
      };

      const targetOrderLoaded = nextOrderId
        ? await loadOrderDoc(nextOrderId, bag.current_collection)
        : null;
      const prevOrderLoaded =
        prevOrderId && (prevOrderId !== nextOrderId || form.status === "unassigned")
          ? await loadOrderDoc(prevOrderId, bag.current_collection)
          : null;

      const rawCnt = String(form.cloth_count ?? "").trim();
      const parsedCnt = rawCnt !== "" && Number.isFinite(Number(rawCnt)) && Number(rawCnt) >= 0 ? Math.round(Number(rawCnt)) : null;

      const cleanWorkerId = form.status === "unassigned" ? "" : String(form.assigned_worker_id || "").trim();
      const resolvedWorkerObj = cleanWorkerId ? (workers || []).find((w) => w.id === cleanWorkerId) : null;
      const cleanWorkerName = cleanWorkerId
        ? String(resolvedWorkerObj?.name || form.assigned_worker_name || cleanWorkerId).trim()
        : "";
      const workerChanged = cleanWorkerId !== String(bag.assigned_worker_id || "").trim();

      const bagPatch = {
        status: form.status || "unassigned",
        bag_stage: form.status === "unassigned" ? null : (form.bag_stage || null),
        service_lane: form.service_lane || null,
        slot_id: form.status === "unassigned" ? null : (nextSlotId || null),
        assigned_worker_id: cleanWorkerId || null,
        assigned_worker_name: cleanWorkerId ? cleanWorkerName : null,
        ...(cleanWorkerId
          ? (workerChanged || !bag.assigned_worker_at
              ? { assigned_worker_at: serverTimestamp(), assigned_worker_by: user?.email || "admin" }
              : {})
          : { assigned_worker_at: null, assigned_worker_by: null }),
        ...(form.status === "unassigned"
          ? { cloth_count: null, cloth_count_verified: null, verified_cloth_count: null }
          : parsedCnt !== null
            ? { cloth_count: parsedCnt, cloth_count_verified: parsedCnt, verified_cloth_count: parsedCnt }
            : {}),
        current_order_id: nextOrderId || null,
        current_collection: targetOrderLoaded?.col || (nextOrderId ? bag.current_collection || "cartdetails" : null),
        current_customer_name: nextOrderId ? (form.current_customer_name.trim() || null) : null,
        current_service: nextOrderId ? (form.current_service.trim() || null) : null,
        priority_pinned: form.status === "unassigned" ? false : Boolean(form.priority_pinned),
        priority_pin_note: form.status === "unassigned" ? "" : (form.priority_pinned ? form.priority_pin_note.trim() : ""),
        updated_at: serverTimestamp(),
        manual_override_at: serverTimestamp(),
        manual_override_by: user?.email || "admin",
      };

      const batch = writeBatch(db);
      batch.set(doc(db, "jute_bags", bag.id), bagPatch, { merge: true });

      const finalSlotId = bagPatch.slot_id || "";
      if (prevSlotId && prevSlotId !== finalSlotId) {
        const oldSlot = slots.find((s) => s.slotId === prevSlotId);
        const nextOldIds = (oldSlot?.bagIds || []).filter((id) => id !== bag.id);
        batch.set(
          doc(db, "dark_store_slots", prevSlotId),
          { bagIds: nextOldIds, usedUnits: nextOldIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }
      if (finalSlotId && finalSlotId !== prevSlotId) {
        const newSlot = slots.find((s) => s.slotId === finalSlotId);
        const nextNewIds = Array.from(new Set([...(newSlot?.bagIds || []), bag.id]));
        batch.set(
          doc(db, "dark_store_slots", finalSlotId),
          { bagIds: nextNewIds, usedUnits: nextNewIds.length, updatedAt: serverTimestamp() },
          { merge: true }
        );
      }

      const aliasSet = new Set(
        [bag.id, bag.short_code, bag.pending_short_code]
          .filter(Boolean)
          .map((x) => String(x).trim().toUpperCase())
      );

      const orderChanges = {};
      if (orderDoc && orderDoc.id) {
        if (form.orderStatus && form.orderStatus !== orderDoc.status) {
          orderChanges.status = form.orderStatus;
        }
        if ((form.orderZoneStatus || "") !== (orderDoc.zoneStatus || "")) {
          orderChanges.zoneStatus = form.orderZoneStatus || null;
        }
        if (form.orderNote.trim() !== String(orderDoc.dark_store_note || "").trim()) {
          orderChanges.dark_store_note = form.orderNote.trim();
        }
      }

      // Remove from previous order if detached or moved
      if (prevOrderLoaded?.data?.id) {
        const pd = prevOrderLoaded.data;
        const cleanArr = (arr) =>
          Array.isArray(arr) ? arr.filter((x) => !aliasSet.has(String(x || "").trim().toUpperCase())) : undefined;
        const prevBags = Array.isArray(pd.bags)
          ? pd.bags.filter((entry) => !aliasSet.has(String(entry?.bagId || entry?.bag_id || "").trim().toUpperCase()))
          : [];
        const prevPatch = {
          bags: prevBags,
          juteBagIds: cleanArr(pd.juteBagIds) || [],
          updatedAt: serverTimestamp(),
          ...(pd.id === orderDoc?.id ? orderChanges : {}),
        };
        if (Array.isArray(pd.deliveryJuteBagIds)) prevPatch.deliveryJuteBagIds = cleanArr(pd.deliveryJuteBagIds);
        if (Array.isArray(pd.readyBagIds)) prevPatch.readyBagIds = cleanArr(pd.readyBagIds);
        batch.set(doc(db, prevOrderLoaded.col, pd.id), prevPatch, { merge: true });
      }

      // Ensure linked order contains bag.id on juteBagIds & bags[]
      if (targetOrderLoaded?.data?.id && nextOrderId && form.status !== "unassigned") {
        const td = targetOrderLoaded.data;
        const existingBags = Array.isArray(td.bags) ? [...td.bags] : [];
        if (!existingBags.some((entry) => String(entry?.bagId || entry?.bag_id || "").trim() === bag.id)) {
          existingBags.push({
            bagId: bag.id,
            service: bagPatch.current_service || "Wash & Fold",
          });
        }
        const nextJuteIds = Array.from(
          new Set([...(Array.isArray(td.juteBagIds) ? td.juteBagIds : []), bag.id])
        );
        const targetPatch = {
          bags: existingBags,
          juteBagIds: nextJuteIds,
          bagFlow: "per-order-v2",
          updatedAt: serverTimestamp(),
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

      await addDoc(collection(db, "bag_assignment_history"), {
        action: "manual_override",
        bag_id: bag.id,
        bag_code: bagDisplayCode(bag),
        order_id: nextOrderId || resolvedOrderId || null,
        before: {
          status: bag.status || null,
          bag_stage: bag.bag_stage || null,
          service_lane: bag.service_lane || null,
          slot_id: bag.slot_id || null,
          assigned_worker_id: bag.assigned_worker_id || null,
          assigned_worker_name: bag.assigned_worker_name || null,
          current_order_id: bag.current_order_id || null,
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
        details: `Manual override on bag ${bagDisplayCode(bag)}${nextOrderId ? ` (Order ${nextOrderId})` : ""}: stage=${bagPatch.bag_stage || "none"}, slot=${bagPatch.slot_id || "none"}${bagPatch.assigned_worker_name ? `, worker=${bagPatch.assigned_worker_name}` : ""}${orderChanges.status ? `, orderStatus=${orderChanges.status}` : ""} · Reason: ${reason}`,
      });

      onSaved?.(`Saved manual override for bag ${bagDisplayCode(bag)}`);
      onClose?.();
    } catch (err) {
      setError(err?.message || "Could not save override.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-sm" onClick={() => !saving && onClose?.()}>
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <span className="rounded-xl bg-[#112d25] p-2 text-[#bceb90]">
              <FiPackage size={18} />
            </span>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">
                Inspect / Override Bag <span className="font-mono">{bagDisplayCode(bag)}</span>
              </h2>
              <p className="text-xs text-slate-500">
                Bag ID: <span className="font-mono">{bag.id}</span>
                {resolvedOrderId ? (
                  <> · Linked Order: <span className="font-mono font-bold text-slate-700">{resolvedOrderId}</span></>
                ) : " · No order linked"}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <FiX size={18} />
          </button>
        </div>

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
                {resolvedOrderId && (
                  <>
                    <button
                      type="button"
                      onClick={() => { setError(""); setBagOpMode((m) => (m === "swap" ? "" : "swap")); }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                        bagOpMode === "swap" ? "border-indigo-700 bg-indigo-700 text-white" : "border-indigo-200 bg-indigo-50 text-indigo-800 hover:bg-indigo-100"
                      }`}
                    >
                      <FiRepeat size={11} /> Swap Bag
                    </button>
                    <button
                      type="button"
                      onClick={() => { setError(""); setBagOpMode((m) => (m === "split" ? "" : "split")); }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                        bagOpMode === "split" ? "border-emerald-700 bg-emerald-700 text-white" : "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                      }`}
                    >
                      <FiGitBranch size={11} /> Add / Split Bag
                    </button>
                    <button
                      type="button"
                      onClick={() => { setError(""); setBagOpMode((m) => (m === "move_order" ? "" : "move_order")); }}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                        bagOpMode === "move_order" ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      <FiMove size={11} /> Move Order
                    </button>
                  </>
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
            <div className="rounded-xl border border-indigo-200 bg-white p-3 space-y-2.5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-indigo-900">
                  {bagOpMode === "swap"
                    ? `Swap ${bagDisplayCode(bag)} With Another Free Bag`
                    : bagOpMode === "split"
                      ? `Add Another Bag to Order #${orderDoc?.globalOrderNumber || resolvedOrderId} (Split Load / Category)`
                      : `Move Bag ${bagDisplayCode(bag)} to Another Order`}
                </span>
                <button type="button" onClick={() => setBagOpMode("")} className="text-slate-400 hover:text-slate-700">
                  <FiX size={14} />
                </button>
              </div>

              {(bagOpMode === "swap" || bagOpMode === "split") && (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <input
                      value={targetBagSearch}
                      onChange={(e) => { setTargetBagSearch(e.target.value); setSelectedFreeBagId(""); }}
                      placeholder="Scan or search Free bag code (e.g. K7M2)..."
                      className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold text-slate-900"
                    />
                    <select
                      value={selectedFreeBagId}
                      onChange={(e) => setSelectedFreeBagId(e.target.value)}
                      className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900"
                    >
                      <option value="">Pick from {freeBagCandidates.length} Free bags...</option>
                      {freeBagCandidates.map((fb) => (
                        <option key={fb.id} value={fb.id}>
                          {bagDisplayCode(fb)} ({fb.id})
                        </option>
                      ))}
                    </select>
                  </div>
                  {conflictingBagMatch && (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-800">
                      Bag {bagDisplayCode(conflictingBagMatch)} is currently active on Order #{conflictingBagMatch.current_order_id}. Unassign it first or pick a Free bag.
                    </div>
                  )}

                  {bagOpMode === "split" && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      <input
                        value={splitService}
                        onChange={(e) => {
                          setSplitService(e.target.value);
                          setSplitLane(inferLaneFromSvc(e.target.value));
                        }}
                        placeholder="Service category (e.g. Wash & Fold)"
                        className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold"
                      />
                      <select
                        value={splitLane}
                        onChange={(e) => setSplitLane(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-bold"
                      >
                        {WORKFLOW_LANES.map((l) => (
                          <option key={l.id} value={l.id}>{l.label}</option>
                        ))}
                      </select>
                      <select
                        value={splitSlotId}
                        onChange={(e) => setSplitSlotId(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold"
                      >
                        <option value="">Rack slot (optional)</option>
                        {sortedSlots.filter((s) => !s.archivedLegacy && !s.excluded).map((s) => (
                          <option key={s.slotId} value={s.slotId}>{s.slotId} ({(s.bagIds || []).length}/{s.capacity ?? 2})</option>
                        ))}
                      </select>
                      <input
                        value={splitNote}
                        onChange={(e) => setSplitNote(e.target.value)}
                        placeholder="Split label (e.g. Heavy Load Bag 2)"
                        className="sm:col-span-3 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving || !resolveFreeBagObject()}
                      onClick={bagOpMode === "swap" ? handleExecuteSwapBag : handleExecuteAddSplitBag}
                      className="rounded-xl bg-[#112d25] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#1a4337] disabled:opacity-45"
                    >
                      {saving
                        ? "Working..."
                        : bagOpMode === "swap"
                          ? "Confirm Bag Swap"
                          : "Attach Additional Bag to Order"}
                    </button>
                  </div>
                </>
              )}

              {bagOpMode === "move_order" && (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      value={targetOrderInput}
                      onChange={(e) => setTargetOrderInput(e.target.value)}
                      placeholder="Enter target Order # or ID..."
                      className="flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold"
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
                  onClick={() =>
                    set({
                      bag_stage: stId,
                      status: bagSt,
                      ...(stId === "sun_drying" ? { slot_id: "" } : {}),
                    })
                  }
                  className={`rounded-lg border px-2 py-0.5 text-[10.5px] font-bold transition ${
                    form.bag_stage === stId
                      ? "border-[#112d25] bg-[#112d25] text-[#bceb90]"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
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
                onChange={(e) => set({ bag_stage: e.target.value })}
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
                onChange={(e) => set({ status: e.target.value })}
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
                onChange={(e) => set({ service_lane: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                {WORKFLOW_LANES.map((l) => (
                  <option key={l.id} value={l.id}>{l.label}</option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Rack Slot</label>
              <select
                disabled={!canEdit || saving}
                value={form.slot_id}
                onChange={(e) => set({ slot_id: e.target.value })}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                <option value="">Unassigned / Floor</option>
                {sortedSlots.map((sl) => (
                  <option key={sl.slotId} value={sl.slotId}>
                    {sl.slotId} ({(sl.bagIds || []).length}/{sl.capacity ?? 2}{sl.excluded ? " · OFF" : ""})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase text-slate-500">Linked Order ID</label>
              <input
                disabled={!canEdit || saving}
                value={form.current_order_id}
                onChange={(e) => set({ current_order_id: e.target.value })}
                placeholder="e.g. ORD..."
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-800 disabled:bg-slate-100"
              />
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
              {bag?.latest_bag_note && (
                <span className="text-[10px] font-semibold text-slate-400 truncate max-w-[220px]">
                  Latest: {bag.latest_bag_note}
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
                      ? new Date(Number(n.createdAtMs)).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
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
                  className="inline-flex items-center gap-1 rounded-xl bg-[#112d25] px-3 py-1.5 text-xs font-bold text-[#bceb90] hover:bg-[#1a4337] disabled:opacity-45"
                >
                  <FiSend size={11} /> {sendingNote ? "Sending..." : "Add Note"}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Linked Order Details, Contents & All Linked Bags */}
        {resolvedOrderId && (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
            <button
              type="button"
              onClick={() => setOrderDetailsOpen((v) => !v)}
              className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
              title="Click to toggle full order contents and linked bags"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                  Order <span className="font-mono text-emerald-800">#{orderDoc?.globalOrderNumber || resolvedOrderId}</span>
                </h3>
                {linkedBags.length > 0 && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-extrabold text-indigo-800 border border-indigo-200">
                    <FiLayers size={10} /> {linkedBags.length} Linked Bag{linkedBags.length === 1 ? "" : "s"}
                  </span>
                )}
                {parsedContents.totalPieces > 0 && (
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                    {parsedContents.totalPieces} pcs{parsedContents.weightKg > 0 ? ` · ${parsedContents.weightKg} kg` : ""}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                {orderDoc && (
                  <span className="text-[11px] font-semibold text-slate-500">
                    {parsedContents.customerName || bag.current_customer_name || "Customer"}
                    {parsedContents.customerPhone ? ` · ${parsedContents.customerPhone}` : ""}
                  </span>
                )}
                <span className="rounded-lg bg-slate-100 p-1 text-slate-600">
                  {orderDetailsOpen ? <FiChevronUp size={13} /> : <FiChevronDown size={13} />}
                </span>
              </div>
            </button>

            {orderLoading ? (
              <p className="text-xs text-slate-400">Loading order record...</p>
            ) : !orderDoc ? (
              <div className="space-y-2">
                <p className="text-xs text-amber-700">Order document not found in cartdetails or hostels_orders (bag record can still be edited above).</p>
                {linkedBags.length > 0 && (
                  <div className="rounded-xl border border-indigo-100 bg-indigo-50/50 p-2.5">
                    <div className="mb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-indigo-900">
                      Other Bags Sharing Order {resolvedOrderId} ({linkedBags.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {linkedBags.map((lb) => {
                        const isCur = lb.id === bag.id;
                        return (
                          <button
                            key={lb.id}
                            type="button"
                            disabled={isCur}
                            onClick={() => onSelectBag?.(lb.bagObj || { id: lb.id, current_order_id: resolvedOrderId })}
                            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                              isCur
                                ? "border-[#112d25] bg-[#112d25] text-white"
                                : "border-indigo-200 bg-white text-slate-800 hover:border-emerald-400"
                            }`}
                          >
                            <span className="font-mono font-black">{lb.displayCode}</span>
                            {lb.clothCount != null && (
                              <span className={`rounded px-1 py-0.5 text-[9.5px] font-bold ${isCur ? "bg-white/20 text-[#bceb90]" : "bg-blue-50 text-blue-800"}`}>
                                {lb.clothCount} pcs
                              </span>
                            )}
                            {lb.latestBagNote && (
                              <FiMessageSquare size={10} className={isCur ? "text-[#bceb90]" : "text-amber-600"} title={lb.latestBagNote} />
                            )}
                            {lb.slot_id && <span className="font-mono text-[10px] opacity-80">[{lb.slot_id}]</span>}
                            {isCur && <span className="text-[9px] uppercase text-[#bceb90]">This Bag</span>}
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
                        {parsedContents.customerName || bag.current_customer_name || "Customer"}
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

                    {/* All Linked Bags */}
                    {linkedBags.length > 0 && (
                      <div className="sm:col-span-2 rounded-xl border border-indigo-200 bg-white p-2.5">
                        <div className="mb-1.5 flex items-center justify-between text-[10px] font-extrabold uppercase tracking-wider text-indigo-900">
                          <span>All Bags Linked to This Order ({linkedBags.length})</span>
                          <span className="font-normal normal-case text-slate-500">Click another bag to inspect it</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {linkedBags.map((lb) => {
                            const isCur = lb.id === bag.id;
                            return (
                              <button
                                key={lb.id}
                                type="button"
                                disabled={isCur}
                                onClick={() => onSelectBag?.(lb.bagObj || { id: lb.id, current_order_id: resolvedOrderId })}
                                className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition ${
                                  isCur
                                    ? "border-[#112d25] bg-[#112d25] text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-800 hover:border-emerald-400 hover:bg-emerald-50/50"
                                }`}
                              >
                                <span className="font-mono font-black">{lb.displayCode}</span>
                                {lb.service && (
                                  <span className={`text-[10px] font-semibold ${isCur ? "text-slate-200" : "text-slate-600"}`}>
                                    · {lb.service}
                                  </span>
                                )}
                                {lb.clothCount != null && (
                                  <span className={`rounded px-1 py-0.5 text-[9.5px] font-extrabold ${isCur ? "bg-white/20 text-[#bceb90]" : "bg-blue-50 text-blue-800"}`}>
                                    {lb.clothCount} pcs
                                  </span>
                                )}
                                {lb.latestBagNote && (
                                  <FiMessageSquare size={10} className={isCur ? "text-[#bceb90]" : "text-amber-600"} title={lb.latestBagNote} />
                                )}
                                {lb.slot_id && (
                                  <span className={`rounded px-1 py-0.5 font-mono text-[9.5px] font-bold ${isCur ? "bg-white/15 text-[#bceb90]" : "bg-slate-900 text-[#bceb90]"}`}>
                                    {lb.slot_id}
                                  </span>
                                )}
                                {lb.stageLabel && (
                                  <span className={`text-[9.5px] font-bold ${isCur ? "text-[#bceb90]" : "text-slate-500"}`}>
                                    {lb.stageLabel}
                                  </span>
                                )}
                                {lb.isReady && (
                                  <span className="rounded bg-emerald-600 px-1 py-0.5 text-[9px] font-black text-white">READY</span>
                                )}
                                {isCur && (
                                  <span className="rounded bg-[#bceb90] px-1 py-0.5 text-[9px] font-black text-[#112d25]">THIS</span>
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
                      {ZONE_STATUSES.map((z) => (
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
                  {orderPhotos.length > 0 && (
                    <div className="sm:col-span-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase text-slate-600">
                        <FiCamera size={12} /> Order &amp; Rider Photos ({orderPhotos.length})
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {orderPhotos.map((p) => (
                          <button
                            key={p.url}
                            type="button"
                            onClick={() => setLightboxUrl(p.url)}
                            className="group relative h-20 w-20 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm hover:ring-2 hover:ring-emerald-600"
                            title="Click to enlarge photo"
                          >
                            <img src={p.url} alt={p.tag} className="h-full w-full object-cover" loading="lazy" />
                            <span className="absolute inset-x-0 bottom-0 bg-slate-900/70 px-1 py-0.5 text-[9px] font-bold text-white truncate">
                              {p.tag}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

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
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a4337] disabled:opacity-50"
            >
              <FiSave size={13} /> {saving ? "Saving..." : "Save Manual Override"}
            </button>
          )}
        </div>
      </form>
      {lightboxUrl && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/85 p-4"
          onClick={() => setLightboxUrl("")}
        >
          <button
            type="button"
            onClick={() => setLightboxUrl("")}
            className="absolute right-4 top-4 rounded-full bg-white/15 p-2 text-white hover:bg-white/25"
          >
            <FiX size={20} />
          </button>
          <img
            src={lightboxUrl}
            alt="Order enlargement"
            className="max-h-[88vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
