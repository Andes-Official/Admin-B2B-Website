import { useState, useEffect, useMemo } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { FiX, FiEdit2, FiCheck, FiLoader, FiDownload, FiCopy, FiMapPin, FiTruck, FiPlus, FiTrash2, FiFileText } from "react-icons/fi";
import { BiRupee } from "react-icons/bi";
import { collection, doc, limit, onSnapshot, query, serverTimestamp, setDoc } from "firebase/firestore";
import { CANCELLATION_REASONS } from "../../constants/cancellationReasons";
import { db } from "../../firebase";
import RiderAssignModal, { canonicalAreaForOrder, fullAddressForOrder } from "./RiderAssignModal";
import { isNegativeNumberInput } from "../../utils/numberInputUtils";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useStoreConfig } from "../../hooks/useStoreConfig";
import { useSharedRiders } from "../../utils/sharedFirestoreCollections";
import { getOrAssignInvoiceNumber } from "../../utils/invoiceCounter";
import { generateSingleInvoicePDF } from "../../utils/pdfGenerator";
import { downloadCustomerBillPdf } from "../../utils/customerBillPdf";
import { formatTimeSlot, humanizeServiceLabel } from "../../utils/formatUtils";
import { isKgService, recalculateB2COrderTotal, resolveB2cDeliveryFee } from "../../utils/orderPricing";
import { buildCompactServiceBreakdown, buildOrderServiceBreakdownFromLines, washBucketFromHint } from "../../utils/orderBagDetails";
import { cleanFirestoreData } from "../../utils/cleanFirestoreData";
import { fillFromCatalog, loadLivePrices } from "../../utils/livePrices";
import { logStaffActivity } from "../../utils/staffActivityLog";
import CustomerAvatar from "./CustomerAvatar";
import OrderEditHistory from "./OrderEditHistory";
import ManualEditConfirmModal from "./ManualEditConfirmModal";
import { analyzeOrderManualEditConsequences } from "../../utils/manualEditConsequences";
import { canCancelOrDeleteOrder, fmtInrPlain, getOrderPartialMeta, previewEditedTotalDue } from "../../utils/partialDelivery";

export default function AdminOrderModal({ isOpen, onClose, order, riders: ridersProp = null, riderLoads: riderLoadsProp = null, dailyCap: dailyCapProp = null }) {
  const navigate = useNavigate();
  const { client } = useHostelAuth();
  const { notify } = useConsoleNotice();
  const isViewer = client?.role === "admin_viewer";
  const [isEditing, setIsEditing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isGeneratingInvoice, setIsGeneratingInvoice] = useState(false);
  const [copiedPayId, setCopiedPayId] = useState(false);
  const [localRiders, setLocalRiders] = useState([]);
  const [localCap, setLocalCap] = useState(30);
  const [deliveryPolicy, setDeliveryPolicy] = useState(null);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [assignNotice, setAssignNotice] = useState("");
  const [editLines, setEditLines] = useState([]);
  const [addSvcOpen, setAddSvcOpen] = useState(false);
  const [changingLineIdx, setChangingLineIdx] = useState(null);
  const [addSvcSearch, setAddSvcSearch] = useState("");
  const [customSvcName, setCustomSvcName] = useState("");
  const [customSvcRate, setCustomSvcRate] = useState("");
  const [customSvcIsKg, setCustomSvcIsKg] = useState(false);
  const [editForm, setEditForm] = useState({
    status: "Pending",
    amount: 0,
    weight: 0,
    studentCount: 0,
    items: 0,
    cancelReasonCode: "",
    cancelNote: "",
  });

  const isB2COrder = order
    ? order.type === "regular" ||
      order.category === "B2C_RETAIL" ||
      order.source === "cartdetails" ||
      order.source === "website"
    : false;

  // Close modal on Escape key
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        setIsEditing(false);
        onClose?.();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  // Load the current order data into the edit form whenever the modal opens
  useEffect(() => {
    if (order) {
      const sbQty =
        order.service_breakdown && typeof order.service_breakdown === "object"
          ? ["wash_and_iron", "wash_and_fold", "only_iron", "dry_clean", "other"].reduce(
              (sum, k) => sum + (Number(order.service_breakdown[k]?.qty ?? order.service_breakdown[k]?.pieces) || 0),
              0
            )
          : 0;
      setEditForm({
        status: order.status || "Pending",
        amount: order.amount ?? order.totalCost ?? 0,
        weight: order.weight ?? order.clothesWeightKg ?? 0,
        studentCount: order.studentCount || 0,
        items: (Number(order.items) || 0) > 0 ? order.items : ((Number(order.clothesCount) || 0) > 0 ? order.clothesCount : sbQty),
        cancelReasonCode: "",
        cancelNote: "",
      });
      const initialLines = Array.isArray(order.serviceBreakdown) && order.serviceBreakdown.length > 0
        ? order.serviceBreakdown.map((it, idx) => {
            const name = humanizeServiceLabel(it.name || it.serviceType || "Laundry");
            const kgLine = isKgService(name);
            return {
              id: it.id || `line-${idx}`,
              name,
              isKg: kgLine,
              quantity: Math.max(0, Number(it.quantity ?? (kgLine ? 1 : 1)) || 0),
              weight: Math.max(0, Number(it.weight || 0) || 0),
              rate: Math.max(0, Number(it.rate ?? it.unitRate ?? 0) || 0),
              unitRate: Math.max(0, Number(it.unitRate ?? it.rate ?? 0) || 0),
              amount: Math.max(0, Number(it.amount || 0) || 0),
            };
          })
        : [];
      setEditLines(initialLines);
      setAddSvcOpen(false);
      setAddSvcSearch("");
      setCustomSvcName("");
      setCustomSvcRate("");
      setCustomSvcIsKg(false);
      setIsEditing(false); // Always start in "View" mode
    }
  }, [order, isOpen]);

  // Current catalog (`prices`) so unbilled service lines show their rate instead of ₹0
  const [livePrices, setLivePrices] = useState(null);
  useEffect(() => {
    if (!isOpen) return;
    let alive = true;
    loadLivePrices().then((p) => { if (alive) setLivePrices(p); }).catch((e) => console.error("prices:", e));
    return () => { alive = false; };
  }, [isOpen]);

  const { config: sharedStoreCfg } = useStoreConfig(isOpen);
  const { items: sharedRidersList } = useSharedRiders(isOpen && !ridersProp);

  useEffect(() => {
    if (!isOpen) return;
    setAssignNotice("");
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || ridersProp) return;
    setLocalRiders(sharedRidersList);
  }, [isOpen, ridersProp, sharedRidersList]);

  useEffect(() => {
    if (!isOpen) return;
    const data = sharedStoreCfg || {};
    if (dailyCapProp == null) {
      const rawCap = Number(data.riderDailyOrderCap);
      setLocalCap(Number.isFinite(rawCap) && rawCap > 0 ? Math.round(rawCap) : 20);
    }
    if (data.delivery_fee_policy && typeof data.delivery_fee_policy === "object") {
      setDeliveryPolicy(data.delivery_fee_policy);
    }
  }, [isOpen, dailyCapProp, sharedStoreCfg]);

  const effectiveRiders = ridersProp || localRiders;
  const effectiveCap = dailyCapProp ?? localCap;
  const effectiveLoads = riderLoadsProp || new Map();
  const pricedOrder = useMemo(
    () => (order && isB2COrder ? fillFromCatalog(order, livePrices) : order),
    [order, isB2COrder, livePrices],
  );

  const catalogOptions = useMemo(() => {
    const seen = new Set();
    const out = [];
    const addOpt = (name, rate, isKg) => {
      const clean = String(name || "").trim();
      if (!clean || seen.has(clean.toLowerCase())) return;
      seen.add(clean.toLowerCase());
      out.push({ name: clean, rate: Number(rate) || 0, isKg: Boolean(isKg) });
    };
    const presets = [
      ["Wash & Fold", 59, true],
      ["Wash & Iron", 89, true],
      ["Iron Only", 15, false],
      ["Dry Clean", 150, false],
      ["Shoes & Bags", 199, false],
    ];
    presets.forEach(([nm, fb, kg]) => {
      const hit = livePrices && (livePrices[nm.toLowerCase()] || livePrices.get?.(nm.toLowerCase()));
      const r = kg
        ? Number(hit?.pricePerKg ?? hit?.rateByKg ?? hit?.rate ?? fb)
        : Number(hit?.price ?? hit?.rateByPiece ?? hit?.rate ?? fb);
      addOpt(nm, r > 0 ? r : fb, kg);
    });
    if (livePrices) {
      const entries = livePrices instanceof Map ? Array.from(livePrices.values()) : Object.values(livePrices);
      entries.forEach((docObj) => {
        if (!docObj || typeof docObj !== "object") return;
        const nm = docObj.serviceName || docObj.name || "";
        const kg = isKgService(nm) || String(docObj.unit || "").toLowerCase().includes("kg");
        const r = kg
          ? Number(docObj.pricePerKg ?? docObj.rateByKg ?? docObj.rate ?? 0)
          : Number(docObj.rateByPiece ?? docObj.price ?? docObj.rate ?? 0);
        addOpt(nm, r, kg);
      });
    }
    return out;
  }, [livePrices]);

  const effectiveEditBase = useMemo(() => {
    if (!pricedOrder) return null;
    if (!isEditing || !isB2COrder || editLines.length === 0) return pricedOrder;
    return { ...pricedOrder, serviceBreakdown: editLines };
  }, [pricedOrder, isEditing, isB2COrder, editLines]);

  // Dynamic pricing preview recalculated whenever weight or lines change in edit mode
  const pricingPreview = useMemo(() => {
    if (!effectiveEditBase) return null;
    const totalLineWt = editLines.reduce((s, l) => s + (l.isKg ? (Number(l.weight) || 0) : 0), 0);
    return recalculateB2COrderTotal(effectiveEditBase, editLines.length > 0 ? totalLineWt : editForm.weight, null, deliveryPolicy);
  }, [effectiveEditBase, editLines, editForm.weight, deliveryPolicy]);

  if (!isOpen || !order) return null;

  const syncFormFromLines = (nextLines) => {
    setEditLines(nextLines);
    const totalWt = Math.round(nextLines.reduce((s, l) => s + (l.isKg ? (Number(l.weight) || 0) : 0), 0) * 100) / 100;
    const totalQty = Math.max(0, nextLines.reduce((s, l) => s + (Number(l.quantity) || 0), 0));
    const recomputed = recalculateB2COrderTotal({ ...(pricedOrder || order), serviceBreakdown: nextLines }, totalWt, null, deliveryPolicy);
    setEditForm((prev) => ({
      ...prev,
      weight: totalWt,
      items: totalQty,
      amount: recomputed.amount,
    }));
  };

  const handleUpdateLine = (idx, field, val) => {
    if (isNegativeNumberInput(val)) return;
    const next = editLines.map((l, i) => {
      if (i !== idx) return l;
      const numVal = val === "" ? 0 : Number(val);
      const updated = { ...l, [field]: numVal };
      if (field === "rate" || field === "unitRate") {
        updated.rate = numVal;
        updated.unitRate = numVal;
      }
      updated.amount = updated.isKg
        ? Math.round((Number(updated.weight) || 0) * (Number(updated.rate) || 0))
        : Math.round((Number(updated.quantity) || 0) * (Number(updated.unitRate || updated.rate) || 0));
      return updated;
    });
    syncFormFromLines(next);
  };

  const handleAddLine = (opt) => {
    const clean = String(opt?.name || "").trim();
    if (!clean) return;
    const dupIdx = editLines.findIndex((l) => l.name.toLowerCase() === clean.toLowerCase());
    if (dupIdx >= 0) {
      handleUpdateLine(dupIdx, "quantity", (Number(editLines[dupIdx].quantity) || 0) + 1);
      setAddSvcOpen(false);
      return;
    }
    const kgLine = Boolean(opt.isKg);
    const rate = Math.max(0, Number(opt.rate) || 0);
    const next = [
      ...editLines,
      {
        id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: clean,
        isKg: kgLine,
        quantity: 1,
        weight: kgLine ? 1 : 0,
        rate,
        unitRate: rate,
        amount: Math.round(rate),
      },
    ];
    syncFormFromLines(next);
    setAddSvcOpen(false);
    setAddSvcSearch("");
    setCustomSvcName("");
    setCustomSvcRate("");
  };

  const handleRemoveLine = (idx) => {
    if (editLines.length <= 1) return;
    syncFormFromLines(editLines.filter((_, i) => i !== idx));
  };

  const handleChangeLineService = (idx, opt) => {
    if (!opt?.name) return;
    const kgLine = Boolean(opt.isKg);
    const rate = Math.max(0, Number(opt.rate) || 0);
    const next = editLines.map((l, i) => {
      if (i !== idx) return l;
      const qty = Math.max(1, Number(l.quantity) || 1);
      const wt = kgLine ? (Number(l.weight) > 0 ? Number(l.weight) : 1) : 0;
      return {
        ...l,
        name: opt.name,
        isKg: kgLine,
        quantity: qty,
        weight: wt,
        rate,
        unitRate: rate,
        amount: Math.round((kgLine ? wt : qty) * rate),
      };
    });
    syncFormFromLines(next);
    setChangingLineIdx(null);
  };

  // Helper to remove undefined fields recursively which Firestore doesn't support
  const cleanObject = (obj) => cleanFirestoreData(obj);

  const updatePositiveField = (field, rawValue) => {
    if (isNegativeNumberInput(rawValue)) return;
    setEditForm((prev) => ({ ...prev, [field]: rawValue }));
  };

  const handleWeightChange = (newWeightVal) => {
    if (isNegativeNumberInput(newWeightVal)) return;

    if (isB2COrder) {
      const recomputed = recalculateB2COrderTotal(pricedOrder, newWeightVal, null, deliveryPolicy);
      setEditForm((prev) => ({
        ...prev,
        weight: newWeightVal,
        amount: recomputed.amount,
      }));
    } else {
      setEditForm((prev) => ({
        ...prev,
        weight: newWeightVal,
      }));
    }
  };

  // The function that securely updates the exact document in the correct collection
  const [pendingOrderImpact, setPendingOrderImpact] = useState(null);

  const handleUpdate = () => {
    if (!order) return;
    const impact = analyzeOrderManualEditConsequences({
      beforeOrder: order,
      draft: {
        status: editForm.status,
        totalCost: Number(editForm.amount),
        weight: Number(editForm.weight),
        items: Number(editForm.items),
        itemsChanged: editLines.length > 0,
        manualAmountOverride: Number(editForm.amount) === 0 ? true : undefined,
      },
      context: "order",
    });
    if (impact.hasChanges) {
      setPendingOrderImpact(impact);
      return;
    }
    executeUpdate();
  };

  const executeUpdate = async () => {
    setIsSubmitting(true);
    try {
      // Branch collection based on category roles
      let targetCollection;
      if (order.source === "hostels") {
        targetCollection = "hostels_orders";
      } else if (order.source === "website" || order.source === "cartdetails") {
        targetCollection = "cartdetails";
      } else if (order.source === "b2b") {
        targetCollection = "b2b_orders";
      } else if (order.source === "admin") {
        targetCollection = "b2b_admin_edits";
      } else if (order.source === "manager_b2b") {
        targetCollection = "managerB2bEntries";
      } else {
        const isB2B = 
          order.category === "STUDENT_LAUNDRY" || 
          order.category === "LINEN" || 
          order.category === "AIRBNB";
        targetCollection = isB2B ? "b2b_orders" : "b2b_admin_edits";
      }
      
      const docRef = doc(db, targetCollection, String(order.id));

      let pricingUpdates = {};
      if (isB2COrder || targetCollection === "cartdetails") {
        pricingUpdates = recalculateB2COrderTotal(effectiveEditBase || pricedOrder, editForm.weight, editForm.amount, deliveryPolicy);
      }

      const isNewCancel = /cancel/i.test(editForm.status) && !/cancel/i.test(String(order.status || ""));
      if (isNewCancel) {
        const guard = canCancelOrDeleteOrder(order);
        if (!guard.allowed) {
          notify.warn(guard.reason, {
            code: "ANDES-PARTIAL-BLOCK",
            title: "Cannot cancel after part delivery",
          });
          setIsSubmitting(false);
          return;
        }
      }
      if (isNewCancel && (!editForm.cancelReasonCode || (editForm.cancelReasonCode === "other" && !editForm.cancelNote.trim()))) {
        notify.warn("Pick a cancellation reason (and describe it for Other).", {
          code: "ANDES-FS-400",
          title: "Cancellation reason required",
        });
        setIsSubmitting(false);
        return;
      }
      const cancelFields = isNewCancel
        ? {
            cancellationReasonCode: editForm.cancelReasonCode,
            cancellationReason: editForm.cancelNote.trim() || CANCELLATION_REASONS[editForm.cancelReasonCode],
            cancellationNote: editForm.cancelNote.trim() || null,
            cancelledBy: "admin",
          }
        : {};

      const nextStatus =
        targetCollection === "cartdetails"
          ? String(editForm.status || "pending").trim().toLowerCase()
          : editForm.status;

      const editId = `edt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const actorEmail = client?.email || "admin";
      const actorName = client?.name || actorEmail.split("@")[0] || "Admin";
      const actorRole = client?.role || "admin";
      const prevAmt = Number(order.amount ?? order.totalCost ?? 0);
      const prevWt = Number(order.weight ?? order.clothesWeightKg ?? 0);
      const prevItems = Number(order.items ?? order.clothesCount ?? 0);
      const diffChanges = [];
      if (String(order.status || "").toLowerCase() !== String(nextStatus).toLowerCase()) {
        diffChanges.push({ field: "status", label: "Status", from: order.status || "", to: nextStatus });
      }
      if (Math.abs(prevAmt - Number(editForm.amount)) >= 0.01) {
        diffChanges.push({ field: "totalCost", label: "Total Cost", from: prevAmt, to: Number(editForm.amount) });
      }
      if (Math.abs(prevWt - Number(editForm.weight)) >= 0.01) {
        diffChanges.push({ field: "clothesWeightKg", label: "Weight (kg)", from: prevWt, to: Number(editForm.weight) });
      }
      if (prevItems !== Number(editForm.items)) {
        diffChanges.push({ field: "clothesCount", label: "Clothes Count", from: prevItems, to: Number(editForm.items) });
      }

      // Never spread ...order over assignmentFields() or serverOnlyOrderFields()!
      const updatedPayload = {
        status: nextStatus,
        amount: Number(editForm.amount),
        weight: Number(editForm.weight),
        studentCount: Number(editForm.studentCount),
        items: Number(editForm.items),
        updatedAt: new Date().toISOString(),
        lastEditedBy: actorEmail,
        lastEditedByName: actorName,
        lastEditedByUid: client?.uid || "",
        lastEditedByRole: actorRole,
        lastEditedVia: "admin_portal",
        lastEditReason: cancelFields.cancellationReason || "Edited via Admin Order Modal",
        lastEditId: editId,
        ...pricingUpdates,
        ...cancelFields,
      };

      if (targetCollection === "hostels_orders" || order.source === "hostels") {
        updatedPayload.clothesWeightKg = Number(editForm.weight);
      }

      if (targetCollection === "cartdetails") {
        const finalAmt = Number(editForm.amount);
        const finalQty = Number(editForm.items);
        updatedPayload.clothesWeightKg = Number(editForm.weight);
        updatedPayload.clothesCount = finalQty;
        updatedPayload.clothes = finalQty;
        updatedPayload.totalPieces = finalQty;
        updatedPayload.totalItems = finalQty;
        updatedPayload.total = finalAmt;
        updatedPayload.totalCost = finalAmt;
        updatedPayload.totalAmount = finalAmt;
        updatedPayload.finalAmount = finalAmt;
        updatedPayload.payableAmount = finalAmt;
        updatedPayload.calculatedAmount = finalAmt;
        const autoCalcTotal = Number(pricingUpdates.breakdown?.total ?? finalAmt);
        const delFeeVal = Number(pricingUpdates.deliveryFee ?? 0);
        updatedPayload.deliveryFee = delFeeVal;
        updatedPayload.deliveryCharge = delFeeVal;
        updatedPayload.freeDeliveryApplied = delFeeVal <= 0;
        const editPrev = previewEditedTotalDue(order, finalAmt);
        if (finalAmt === 0) {
          updatedPayload.amountPaid = 0;
          updatedPayload.manualPaidAmount = 0;
          updatedPayload.amountDue = 0;
          updatedPayload.remainingDueAmount = 0;
          if (order.partialBill && typeof order.partialBill === "object") {
            updatedPayload.partialBill = {
              ...order.partialBill,
              total: 0,
              laterAmount: 0,
            };
          }
        } else if (editPrev.hasPartialPayment) {
          updatedPayload.amountPaid = editPrev.alreadyPaid;
          updatedPayload.amountDue = editPrev.newDue;
          updatedPayload.remainingDueAmount = editPrev.newDue;
          updatedPayload.paymentStatus = editPrev.newDue > 0 ? "partial" : "completed";
          updatedPayload.isPaid = editPrev.newDue <= 0;
          updatedPayload.paymentDoneOnDelivery = editPrev.newDue <= 0;
          if (order.partialBill && typeof order.partialBill === "object") {
            updatedPayload.partialBill = {
              ...order.partialBill,
              total: finalAmt,
              laterAmount: editPrev.newDue,
              ...(editPrev.newDue <= 0 ? { laterPaidAt: serverTimestamp() } : {}),
            };
          }
        }
        updatedPayload.manualAmountOverride =
          finalAmt === 0
            ? true
            : Math.abs(finalAmt - Number(recalculateB2COrderTotal(effectiveEditBase || pricedOrder, editForm.weight, null, deliveryPolicy).total || autoCalcTotal)) >= 1;
        if (!order.originalTotalCost) {
          updatedPayload.originalTotalCost = finalAmt;
        }
        if (editLines.length > 0) {
          const isInstant = Boolean(order.ultraFastDelivery || order.isInstant);
          const suffix = isInstant ? "instant" : "regular";
          const servicesMap = {};
          const servicesList = [];
          const serviceRates = {};
          const serviceItemCosts = {};
          const serviceUnits = {};
          const serviceClothesCount = {};
          (pricingUpdates.serviceBreakdown || editLines).forEach((ln) => {
            const nm = String(ln.name || "Laundry").trim();
            const isKgLn = isKgService(nm) || Boolean(ln.isKg);
            const key = /_(regular|instant|deal)$/i.test(nm) ? nm : `${nm}_${suffix}`;
            const q = Math.max(0, Number(ln.quantity ?? 0) || 0);
            const w = Math.max(0, Number(ln.weight ?? 0) || 0);
            const r = Math.max(0, Number(ln.rate ?? ln.unitRate ?? 0) || 0);
            const amt = Math.max(0, Number(ln.amount ?? Math.round((isKgLn ? w : q) * r)) || 0);
            servicesMap[key] = isKgLn ? 1 : q;
            serviceRates[key] = r;
            serviceItemCosts[key] = amt;
            serviceUnits[key] = isKgLn ? "kg" : "piece";
            serviceClothesCount[key] = q;
            servicesList.push({
              service: nm,
              serviceName: nm,
              name: nm,
              quantity: q,
              pieces: q,
              weight: isKgLn ? w : 0,
              price: r,
              rate: r,
              totalCost: amt,
              totalPrice: amt,
              unit: isKgLn ? "kg" : "piece",
            });
          });
          updatedPayload.services = Array.isArray(order.services) ? servicesList : servicesMap;
          updatedPayload.extraServices = [];
          updatedPayload.serviceRates = serviceRates;
          updatedPayload.serviceItemCosts = serviceItemCosts;
          updatedPayload.serviceUnits = serviceUnits;
          updatedPayload.serviceClothesCount = serviceClothesCount;
          updatedPayload.servicesConfirmed = true;
          const perKgDetails = {};
          const lineObjs = (pricingUpdates.serviceBreakdown || editLines).map((ln) => {
            const nm = String(ln.name || "Laundry").trim();
            const isKgLn = isKgService(nm) || Boolean(ln.isKg);
            const q = Math.max(0, Number(ln.quantity ?? 0) || 0);
            const w = Math.max(0, Number(ln.weight ?? 0) || 0);
            const r = Math.max(0, Number(ln.rate ?? ln.unitRate ?? 0) || 0);
            const amt = Math.max(0, Number(ln.amount ?? Math.round((isKgLn ? w : q) * r)) || 0);
            if (isKgLn) perKgDetails[nm] = { weight: w, count: q, rate: r, subtotal: amt };
            return { name: nm, label: nm, qty: q, kg: isKgLn ? w : 0 };
          });
          updatedPayload.perKgDetails = perKgDetails;
          const washBuckets = new Set();
          lineObjs.forEach((lo) => {
            const wb = washBucketFromHint(lo.name);
            if (wb) washBuckets.add(wb);
          });
          const singleWash = washBuckets.size === 1 ? [...washBuckets][0] : "";
          updatedPayload.service_breakdown = buildCompactServiceBreakdown(
            buildOrderServiceBreakdownFromLines(lineObjs, {
              totalPieces: finalQty,
              weightKg: Number(editForm.weight),
              preferredWash: singleWash,
            })
          );
          if (singleWash) {
            updatedPayload.service = singleWash === "wash_and_iron" ? "Wash & Iron" : "Wash & Fold";
          } else if (lineObjs.length > 0 && !order.service) {
            updatedPayload.service = lineObjs[0].name;
          }
          if (Array.isArray(order.riderAcceptedCategories) && order.riderAcceptedCategories.length > 0) {
            const seenCats = new Set();
            const nextCats = [];
            const oppWash = singleWash === "wash_and_iron" ? "wash_and_fold" : singleWash === "wash_and_fold" ? "wash_and_iron" : "";
            const singleLbl = singleWash === "wash_and_iron" ? "Wash & Iron" : singleWash === "wash_and_fold" ? "Wash & Fold" : "";
            order.riderAcceptedCategories.forEach((c) => {
              const rawC = String(c || "").trim();
              if (!rawC) return;
              const wb = washBucketFromHint(rawC);
              const val = oppWash && wb === oppWash ? singleLbl : rawC;
              if (val && !seenCats.has(val.toLowerCase())) {
                seenCats.add(val.toLowerCase());
                nextCats.push(val);
              }
            });
            lineObjs.forEach((lo) => {
              if (lo.name && !seenCats.has(lo.name.toLowerCase())) {
                seenCats.add(lo.name.toLowerCase());
                nextCats.push(lo.name);
              }
            });
            updatedPayload.riderAcceptedCategories = nextCats;
          }
        }
      }

      await setDoc(docRef, cleanObject(updatedPayload), { merge: true });
      logStaffActivity({
        action: "order_edited",
        details: `Edited ${targetCollection}/${order.id}: status=${nextStatus}, amount=${editForm.amount}, weight=${editForm.weight}, items=${editForm.items}`,
        metadata: {
          orderId: String(order.id),
          collection: targetCollection,
          status: nextStatus,
          editId,
          changes: diffChanges,
        },
      });

      setIsEditing(false);
      onClose();
    } catch (error) {
      console.error("Error updating order:", error);
      const isPerm = String(error?.code || "").includes("permission") || /permission/i.test(String(error?.message || ""));
      notify.error(error, {
        code: isPerm ? "ANDES-FS-403" : "ANDES-FS-500",
        title: "Failed to update order",
        message: isPerm ? "Firestore blocked this update. Check your permissions." : (error?.message || "Please try again."),
        action: "AdminOrderModal.handleUpdate",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDownloadInvoice = async () => {
    setIsGeneratingInvoice(true);
    try {
      if (isB2COrder) {
        const res = await downloadCustomerBillPdf(order);
        notify.success("Bill PDF downloaded", { message: res?.filename || "Customer invoice saved." });
      } else {
        const invoiceNo = await getOrAssignInvoiceNumber(order);
        await generateSingleInvoicePDF(order, invoiceNo);
      }
    } catch (error) {
      console.error("Failed to generate invoice:", error);
      notify.error(error, {
        code: "ANDES-UI-500",
        title: "Failed to generate invoice",
        message: error?.message || "Please try again.",
        action: "AdminOrderModal.handleDownloadInvoice",
      });
    } finally {
      setIsGeneratingInvoice(false);
    }
  };

  const getStatusBadge = (status) => {
    const s = (status || "Pending").toLowerCase();
    if (s.includes("delivered") || s.includes("completed")) {
      return <span className="px-2.5 py-1 bg-green-100 text-green-700 text-[10px] font-black rounded-full uppercase tracking-wider">Delivered</span>;
    }
    if (s.includes("process") || s.includes("active")) {
      return <span className="px-2.5 py-1 bg-blue-100 text-blue-700 text-[10px] font-black rounded-full uppercase tracking-wider">Processing</span>;
    }
    return <span className="px-2.5 py-1 bg-amber-100 text-amber-700 text-[10px] font-black rounded-full uppercase tracking-wider">{status || "Pending"}</span>;
  };

  const modalNode = (
    <div className="console-font fixed inset-0 z-[60] flex items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-black/40 backdrop-blur-sm transition-opacity" onClick={() => { setIsEditing(false); onClose(); }} />

      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Order details for ${order.customerName || order.property || order.tenant || order.id}`}
        className="relative bg-[var(--bg-surface)] sm:rounded-2xl shadow-2xl border border-[var(--border-hairline)] w-full h-full max-h-[100dvh] sm:h-auto sm:max-w-2xl overflow-hidden animate-slide-up sm:animate-fade-in flex flex-col sm:max-h-[min(90vh,calc(100dvh-2rem))]"
      >
        {/* Header */}
        <div className="shrink-0 flex items-center justify-between gap-3 p-4 sm:p-5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)]">
          <div className="flex items-start gap-3 min-w-0">
            <CustomerAvatar
              userId={order.userId || order.uid || ""}
              phone={order.userMobile || order.phone || order.customerPhone || ""}
              name={order.customerName || order.userName || order.property || order.tenant || ""}
              size={44}
            />
            <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <h2
                className="text-[18px] font-black text-[var(--text-primary)] tracking-tight truncate"
                title={`Ref: ${order.source === "hostels" ? "hostels_orders" : order.source === "b2b" ? "b2b_orders" : (order.source === "cartdetails" || order.source === "website") ? "cartdetails" : "b2b_admin_edits"} / ${order.id}`}
              >
                {order.customerName || order.property || order.tenant || "Unnamed customer"}
              </h2>
              {(order.globalOrderNumber || order.id) && (
                <span className="tabular rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[11px] font-bold text-[var(--text-secondary)]">
                  #{String(order.globalOrderNumber || order.id.slice(-6)).replace(/^#/, "")}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 mt-1.5">
              <p className="text-[12px] font-bold text-slate-500">
                Placed: {order.date} {(() => {
                  const raw = order.createdAtRaw || order.orderTimestamp || order.createdAt;
                  if (!raw) return "";
                  if (typeof raw === "string" && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return "";
                  let d = typeof raw === "object" && typeof raw.toDate === "function" ? raw.toDate() : new Date(typeof raw === "number" && raw < 100000000000 ? raw * 1000 : raw);
                  return !isNaN(d.getTime()) ? `(${formatTimeSlot(d)})` : "";
                })()}
              </p>
              <span className="w-1 h-1 rounded-full bg-slate-300"></span>
              {isEditing ? (() => {
                const cGuard = canCancelOrDeleteOrder(order);
                const opts = [
                  "Pending",
                  "Confirmed",
                  "Pickup Partner on the Way",
                  "Order Picked Up",
                  "Reached Laundry Facility",
                  "Processing",
                  "Ready for Delivery",
                  "Delivery Partner on the Way",
                  "Out for Delivery",
                  "Partially Delivered",
                  "Delivered",
                  "Cancelled",
                ];
                if (editForm.status && !opts.some((x) => x.toLowerCase() === String(editForm.status).toLowerCase())) {
                  opts.unshift(editForm.status);
                }
                return (
                  <select
                    value={editForm.status}
                    onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                    className="text-[10px] font-black rounded-full uppercase tracking-wider px-2 py-1 border border-slate-300 outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {opts.map((st) => {
                      const blocked = st === "Cancelled" && !cGuard.allowed && !/cancel/i.test(String(order.status || ""));
                      return (
                        <option key={st} value={st} disabled={blocked}>
                          {blocked ? "Cancelled (blocked)" : st}
                        </option>
                      );
                    })}
                  </select>
                );
              })() : (
                getStatusBadge(order.status)
              )}
              {isEditing && /cancel/i.test(editForm.status) && !/cancel/i.test(String(order.status || "")) && (
                <>
                  <select
                    value={editForm.cancelReasonCode}
                    onChange={(e) => setEditForm({ ...editForm, cancelReasonCode: e.target.value })}
                    className="text-[11px] font-bold rounded-lg px-2 py-1 border border-rose-300 outline-none"
                  >
                    <option value="">Reason…</option>
                    {Object.entries(CANCELLATION_REASONS).map(([code, label]) => (
                      <option key={code} value={code}>{label}</option>
                    ))}
                  </select>
                  <input
                    value={editForm.cancelNote}
                    onChange={(e) => setEditForm({ ...editForm, cancelNote: e.target.value })}
                    placeholder={editForm.cancelReasonCode === "other" ? "What happened (required)" : "Note (optional)"}
                    className="text-[11px] rounded-lg px-2 py-1 border border-slate-300 outline-none"
                  />
                </>
              )}
            </div>
            </div>
          </div>
          <div className="shrink-0 flex items-center gap-1.5">
            {!isEditing && (
              <button
                type="button"
                onClick={handleDownloadInvoice}
                disabled={isGeneratingInvoice}
                title={isB2COrder ? "Generate Customer Bill (PDF)" : "Download Invoice PDF"}
                className="inline-flex items-center gap-1.5 rounded-xl border border-blue-200 bg-blue-50 px-2.5 py-2 text-[11.5px] font-bold text-blue-700 hover:bg-blue-100 transition-colors disabled:opacity-60"
              >
                {isGeneratingInvoice ? <FiLoader size={14} className="animate-spin" /> : <FiFileText size={14} />}
                <span className="hidden sm:inline">{isGeneratingInvoice ? "Generating…" : "Bill PDF"}</span>
              </button>
            )}
            {!isEditing && !isViewer && (
              <button onClick={() => setIsEditing(true)} className="p-2 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-colors" title="Edit Order">
                <FiEdit2 size={18} />
              </button>
            )}
            <button type="button" aria-label="Close" onClick={() => { setIsEditing(false); onClose(); }} className="p-2 text-slate-400 hover:text-[#DC2626] hover:bg-red-50 rounded-xl transition-colors">
              <FiX size={20} />
            </button>
          </div>
        </div>

        {/* Single Scrollable Body containing details, service breakdown, payment info, bill summary & audit history */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain console-scroll">
        <div className="p-5 sm:p-6">
          {order.type === 'student' ? (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Total Weight (kg)</p>
                  {isEditing ? (
                    <input type="number" step="0.1" min="0" value={editForm.weight} onChange={(e) => updatePositiveField("weight", e.target.value)} className="w-full text-[16px] font-black text-[var(--text-primary)] bg-white border border-slate-200 rounded px-2 py-1 outline-none focus:border-blue-500" />
                  ) : (
                    <p className="text-[18px] font-black text-[var(--text-primary)]">{Number(order.weight || 0).toFixed(1)} <span className="text-[12px] text-slate-500">kg</span></p>
                  )}
                </div>
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Students</p>
                  {isEditing ? (
                    <input type="number" min="0" value={editForm.studentCount} onChange={(e) => updatePositiveField("studentCount", e.target.value)} className="w-full text-[16px] font-black text-[var(--text-primary)] bg-white border border-slate-200 rounded px-2 py-1 outline-none focus:border-blue-500" />
                  ) : (
                    <p className="text-[18px] font-black text-[var(--text-primary)]">{order.studentCount || '—'}</p>
                  )}
                </div>
              </div>
              <div>
                <h3 className="text-[12px] font-black text-slate-400 uppercase tracking-widest mb-3 border-b border-slate-100 pb-2">Service Details</h3>
                <div className="flex items-center justify-between py-2 border-b border-slate-50">
                  <span className="text-[14px] font-bold text-slate-600">Total Clothes (pcs)</span>
                  {isEditing ? (
                    <input type="number" min="0" value={editForm.items} onChange={(e) => updatePositiveField("items", e.target.value)} className="w-24 text-right text-[14px] font-black text-[var(--text-primary)] bg-white border border-slate-200 rounded px-2 py-1 outline-none focus:border-blue-500" />
                  ) : (
                    <span className="text-[14px] font-black text-[var(--text-primary)]">{order.items || 0} pcs</span>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-6">
              {/* B2C Weight & Pieces */}
              <div className="grid grid-cols-2 gap-4">
                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Total Weight</p>
                    {pricingPreview?.ratePerKg > 0 && (
                      <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-1.5 py-0.5 rounded border border-blue-100">
                        ₹{pricingPreview.ratePerKg}/kg
                      </span>
                    )}
                  </div>
                  {isEditing ? (
                    <div>
                      <div className="relative">
                        <input
                          type="number"
                          step="0.1"
                          min="0"
                          value={editForm.weight}
                          onChange={(e) => handleWeightChange(e.target.value)}
                          className="w-full text-[16px] font-black text-[var(--text-primary)] bg-white border border-slate-200 rounded px-2 py-1 outline-none focus:border-blue-500 pr-7"
                          placeholder="0.0"
                        />
                        <span className="absolute right-2 top-1.5 text-[11px] font-bold text-slate-400">kg</span>
                      </div>
                      <p className="text-[10px] text-blue-600 font-semibold mt-1">
                        Auto-recalculates total bill
                      </p>
                    </div>
                  ) : (
                    <p className="text-[18px] font-black text-[var(--text-primary)]">
                      {Number(order.weight ?? order.clothesWeightKg ?? 0).toFixed(1)}{" "}
                      <span className="text-[12px] text-slate-500">kg</span>
                    </p>
                  )}
                </div>

                <div className="bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Total Clothes</p>
                  {isEditing ? (
                    <div className="relative">
                      <input
                        type="number"
                        min="0"
                        value={editForm.items}
                        onChange={(e) => updatePositiveField("items", e.target.value)}
                        className="w-full text-[16px] font-black text-[var(--text-primary)] bg-white border border-slate-200 rounded px-2 py-1 outline-none focus:border-blue-500 pr-8"
                        placeholder="0"
                      />
                      <span className="absolute right-2 top-1.5 text-[11px] font-bold text-slate-400">pcs</span>
                    </div>
                  ) : (
                    <p className="text-[18px] font-black text-[var(--text-primary)]">
                      {(() => {
                        const rawCount = Math.max(Number(order.items) || 0, Number(order.clothesCount) || 0);
                        const sbLinesSum = Array.isArray(pricedOrder?.serviceBreakdown)
                          ? pricedOrder.serviceBreakdown.reduce((sum, l) => sum + (Number(l?.quantity ?? l?.qty) || 0), 0)
                          : 0;
                        const sbObjSum =
                          order.service_breakdown && typeof order.service_breakdown === "object"
                            ? ["wash_and_iron", "wash_and_fold", "only_iron", "dry_clean", "other"].reduce(
                                (sum, k) => sum + (Number(order.service_breakdown[k]?.qty ?? order.service_breakdown[k]?.pieces) || 0),
                                0
                              )
                            : 0;
                        const detailsSum = Object.values(order.details || {}).reduce((s, v) => s + (Number(v) || 0), 0);
                        return Math.max(rawCount, sbLinesSum, sbObjSum, detailsSum, 0);
                      })()}{" "}
                      <span className="text-[12px] text-slate-500">pcs</span>
                    </p>
                  )}
                </div>
              </div>

              {/* Item Breakdown from details object */}
              {order.details && Object.keys(order.details).length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-3 border-b border-slate-100 pb-2">
                    <h3 className="text-[12px] font-black text-slate-400 uppercase tracking-widest">Itemized Pieces</h3>
                    <span className="text-[12px] font-black text-blue-600 bg-blue-50 px-2 py-0.5 rounded-full">
                      {Object.values(order.details).reduce((s, v) => s + v, 0)} pcs
                    </span>
                  </div>
                  <div className="space-y-2">
                    {Object.entries(order.details).filter(([, v]) => v > 0).map(([item, qty]) => (
                      <div key={item} className="flex items-center justify-between py-2 px-3 bg-slate-50 rounded-lg opacity-80">
                        <span className="text-[14px] font-bold text-slate-600">{item}</span>
                        <span className="text-[14px] font-black text-[var(--text-primary)]">{qty}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Full Customer Address, Canonical Area Pill & SLA Badges */}
          {(() => {
            const orderArea = canonicalAreaForOrder(order);
            const fullAddr = fullAddressForOrder(order);
            if (!orderArea && !fullAddr && !order.priorityAutoEscalated && !order.slaApologyWhatsAppSent) return null;
            return (
              <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-1.5 text-[12px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Customer Address</span>
                  {orderArea && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-extrabold text-emerald-800">
                      <FiMapPin size={9} /> {orderArea}
                    </span>
                  )}
                  {order.priorityAutoEscalated && (
                    <span className="rounded bg-fuchsia-700 px-1.5 py-0.5 text-[9px] font-black uppercase text-white">
                      AUTO-SLA
                    </span>
                  )}
                  {order.slaApologyWhatsAppSent && (
                    <span className="rounded bg-emerald-700 px-1.5 py-0.5 text-[9px] font-black uppercase text-white">
                      WA SENT
                    </span>
                  )}
                  {order.slaApologyWhatsAppError && (
                    <span className="rounded bg-rose-100 border border-rose-200 px-1.5 py-0.5 text-[9px] font-bold text-rose-800" title={order.slaApologyWhatsAppError}>
                      WA ERR
                    </span>
                  )}
                </div>
                {fullAddr && (
                  <p className="text-xs font-medium text-slate-700 break-words whitespace-normal leading-relaxed">
                    {fullAddr}
                  </p>
                )}
              </div>
            );
          })()}

          {/* Pickup Rider & Schedule Information */}
          <div className="mt-4 bg-slate-50 p-3.5 rounded-xl border border-slate-100 space-y-2.5 text-[12px]">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="text-xl">🚴</span>
                <div>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Assigned Rider</p>
                  <p className="font-bold text-slate-800 flex items-center gap-1.5 flex-wrap">
                    <span>{order.pickupRiderName || order.riderName || "Not assigned"}</span>
                    {order.riderPhone && (
                      <a href={`tel:${order.riderPhone}`} className="text-blue-600 font-medium hover:underline text-[11px]" title={`Call rider (${order.riderPhone})`}>
                        📞 {order.riderPhone}
                      </a>
                    )}
                  </p>
                </div>
              </div>
              <div className="text-right">
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Pickup Slot</p>
                <p className="font-bold text-slate-700">{formatTimeSlot(order.pickupDate || order.date) || "—"}</p>
              </div>
            </div>
            {!isViewer && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2">
                {assignNotice ? (
                  <span className="text-[11px] font-bold text-emerald-700">{assignNotice}</span>
                ) : (
                  <span className="text-[10.5px] font-medium text-slate-500">
                    Check rider area coverage &amp; daily cap ({effectiveCap}/day) before assigning.
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setAssignModalOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1390f1] px-3 py-1.5 text-[11px] font-extrabold text-white hover:bg-[#0d7ad1]"
                >
                  <FiTruck size={11} /> {order.riderId || order.deliveryRiderId ? "Reassign Rider" : "Assign Rider"}
                </button>
              </div>
            )}
          </div>

          {/* Tracking: Customer Acquisition Source vs Order Channel */}
          <div className="mt-3 grid grid-cols-2 gap-3 text-[12px]">
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Order Channel</p>
              <div className="flex items-center gap-1.5 font-bold text-slate-800">
                <span className="w-2 h-2 rounded-full bg-blue-500" />
                <span>{order.orderChannel || order.channel || "App"}</span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium mt-0.5">Where this order was placed</p>
            </div>
            <div className="bg-slate-50 p-3 rounded-xl border border-slate-100">
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Acquisition Source</p>
              <div className="flex items-center gap-1.5 font-bold text-slate-800">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                <span>{order.acquisitionSource || "Other / Unknown"}</span>
              </div>
              <p className="text-[10px] text-slate-400 font-medium mt-0.5">Where customer discovered us</p>
            </div>
          </div>
        </div>

        {/* Service Breakdown */}
        {((isEditing ? pricingPreview?.serviceBreakdown : pricedOrder.serviceBreakdown)?.length > 0 || (isB2COrder && (isEditing || Number(editForm.weight) > 0))) && (
          <div className="p-6 space-y-3 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest">Service Breakdown</span>
              <div className="flex items-center gap-2">
                {isEditing && isB2COrder && (
                  <button
                    type="button"
                    onClick={() => setAddSvcOpen((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-[10.5px] font-extrabold text-blue-700 hover:bg-blue-100"
                  >
                    <FiPlus size={11} /> Add Service
                  </button>
                )}
                {isEditing && (
                  <span className="text-[10px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded border border-blue-100">
                    Live Recalculation
                  </span>
                )}
              </div>
            </div>

            {isEditing && isB2COrder && addSvcOpen && (
              <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-3 space-y-2.5">
                <div className="flex flex-wrap gap-1.5">
                  {catalogOptions.slice(0, 5).map((opt) => (
                    <button
                      key={opt.name}
                      type="button"
                      onClick={() => handleAddLine(opt)}
                      className="rounded-lg border border-blue-200 bg-white px-2 py-1 text-[10.5px] font-bold text-blue-800 hover:bg-blue-100"
                    >
                      + {opt.name} (₹{opt.rate}/{opt.isKg ? "kg" : "pc"})
                    </button>
                  ))}
                </div>
                <input
                  value={addSvcSearch}
                  onChange={(e) => setAddSvcSearch(e.target.value)}
                  placeholder="Search catalog service..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
                />
                {addSvcSearch.trim() && (
                  <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-white divide-y divide-slate-100">
                    {catalogOptions
                      .filter((o) => o.name.toLowerCase().includes(addSvcSearch.trim().toLowerCase()))
                      .slice(0, 12)
                      .map((opt) => (
                        <button
                          key={opt.name}
                          type="button"
                          onClick={() => handleAddLine(opt)}
                          className="flex w-full items-center justify-between px-2.5 py-1.5 text-left text-xs hover:bg-blue-50"
                        >
                          <span className="font-bold text-slate-800">{opt.name}</span>
                          <span className="font-bold text-blue-700">₹{opt.rate}/{opt.isKg ? "kg" : "pc"}</span>
                        </button>
                      ))}
                  </div>
                )}
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 pt-1 border-t border-blue-100">
                  <input
                    value={customSvcName}
                    onChange={(e) => setCustomSvcName(e.target.value)}
                    placeholder="Custom service name"
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs outline-none focus:border-blue-500"
                  />
                  <input
                    type="number"
                    min="0"
                    value={customSvcRate}
                    onChange={(e) => setCustomSvcRate(e.target.value)}
                    placeholder={`Rate ₹/${customSvcIsKg ? "kg" : "pc"}`}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs outline-none focus:border-blue-500"
                  />
                  <div className="flex items-center gap-1.5">
                    <select
                      value={customSvcIsKg ? "kg" : "pc"}
                      onChange={(e) => setCustomSvcIsKg(e.target.value === "kg")}
                      className="rounded-lg border border-slate-200 bg-white px-1.5 py-1 text-xs font-bold"
                    >
                      <option value="pc">Per pc</option>
                      <option value="kg">Per kg</option>
                    </select>
                    <button
                      type="button"
                      disabled={!customSvcName.trim()}
                      onClick={() => handleAddLine({ name: customSvcName.trim(), rate: Number(customSvcRate) || 0, isKg: customSvcIsKg })}
                      className="flex-1 rounded-lg bg-blue-600 px-2 py-1 text-xs font-bold text-white hover:bg-blue-700 disabled:opacity-40"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="space-y-2">
              {isEditing && isB2COrder && editLines.length > 0 ? (
                editLines.map((item, idx) => (
                  <div key={item.id || `${item.name}-${idx}`} className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-bold text-slate-800">{item.name}</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setChangingLineIdx(changingLineIdx === idx ? null : idx)}
                          className="rounded-md border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-extrabold text-blue-700 hover:bg-blue-100"
                        >
                          {changingLineIdx === idx ? "Done" : "Change"}
                        </button>
                        <span className="text-[12.5px] font-black text-[var(--text-primary)]">
                          <BiRupee size={13} className="inline-block" />{Number(item.amount || 0).toLocaleString()}
                        </span>
                        {editLines.length > 1 && (
                          <button type="button" onClick={() => handleRemoveLine(idx)} className="text-slate-400 hover:text-rose-600" title="Remove service">
                            <FiTrash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                    {changingLineIdx === idx && (
                      <select
                        value=""
                        onChange={(e) => {
                          const picked = catalogOptions.find((o) => o.name === e.target.value);
                          if (picked) handleChangeLineService(idx, picked);
                        }}
                        className="w-full rounded-lg border border-blue-200 bg-white px-2 py-1 text-xs font-bold text-slate-800"
                      >
                        <option value="">Pick replacement service…</option>
                        {catalogOptions.map((opt) => (
                          <option key={opt.name} value={opt.name}>
                            {opt.name} · ₹{opt.rate}/{opt.isKg ? "kg" : "pc"}
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="grid grid-cols-3 gap-2 text-[11px]">
                      {item.isKg ? (
                        <label className="font-bold text-slate-500">
                          Kg
                          <input type="number" step="0.1" min="0" value={item.weight} onChange={(e) => handleUpdateLine(idx, "weight", e.target.value)} className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-800" />
                        </label>
                      ) : (
                        <label className="font-bold text-slate-500">
                          Rate/pc
                          <input type="number" min="0" value={item.unitRate ?? item.rate} onChange={(e) => handleUpdateLine(idx, "unitRate", e.target.value)} className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-800" />
                        </label>
                      )}
                      <label className="font-bold text-slate-500">
                        Pieces
                        <input type="number" min="0" value={item.quantity} onChange={(e) => handleUpdateLine(idx, "quantity", e.target.value)} className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-800" />
                      </label>
                      {item.isKg ? (
                        <label className="font-bold text-slate-500">
                          Rate/kg
                          <input type="number" min="0" value={item.rate} onChange={(e) => handleUpdateLine(idx, "rate", e.target.value)} className="mt-0.5 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs font-bold text-slate-800" />
                        </label>
                      ) : (
                        <div className="flex items-end pb-1 font-bold text-slate-500">
                          {item.quantity} × ₹{item.unitRate ?? item.rate}
                        </div>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                (isEditing && pricingPreview?.serviceBreakdown?.length > 0
                  ? pricingPreview.serviceBreakdown
                  : (pricedOrder.serviceBreakdown || [])
                ).map((item, idx) => (
                  <div key={`${item.name}-${item.quantity}-${item.amount}-${idx}`} className="flex items-center justify-between px-3 py-2 bg-slate-50 rounded-xl border border-slate-100">
                    <div>
                      <p className="text-[13px] font-bold text-slate-700">{humanizeServiceLabel(item.name)}</p>
                      <p className="text-[11px] text-slate-500">
                        {item.quantity ? `${item.quantity} pcs` : "—"}
                        {item.weight !== undefined && Number(item.weight) > 0 ? ` • ${Number(item.weight).toFixed(1)} kg` : ""}
                        {(item.isKg || isKgService(item.name)) && Number(item.rate || item.unitRate) > 0
                          ? ` (@ ₹${item.rate || item.unitRate}/kg)`
                          : Number(item.unitRate || item.rate) > 0
                            ? ` (@ ₹${item.unitRate || item.rate}/pc)`
                            : ""}
                        {item.estimated ? " • estimate" : ""}
                      </p>
                    </div>
                    {item.amount !== undefined ? (
                      <div className="text-[13px] font-black text-[var(--text-primary)]">
                        <BiRupee size={14} className="inline-block" /> {Number(item.amount).toLocaleString()}
                      </div>
                    ) : null}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* Payment Details */}
        {(() => {
          const pMeta = getOrderPartialMeta(order);
          const editPrev = isEditing ? previewEditedTotalDue(order, Number(editForm.amount) || 0) : null;
          const handleSettleRemaining = async () => {
            if (!order?.id || pMeta.amountDue <= 0 || isSubmitting) return;
            setIsSubmitting(true);
            try {
              const targetCol = order.source === "hostels" ? "hostels_orders" : (order.source === "website" || order.source === "cartdetails") ? "cartdetails" : "b2b_admin_edits";
              await setDoc(doc(db, targetCol, String(order.id)), cleanObject({
                paymentStatus: "completed",
                isPaid: true,
                paymentDoneOnDelivery: true,
                amountPaid: pMeta.total,
                amountDue: 0,
                remainingDueAmount: 0,
                ...(pMeta.partialBill ? { partialBill: { ...pMeta.partialBill, laterAmount: 0, laterPaidAt: serverTimestamp() } } : {}),
                updatedAt: serverTimestamp(),
              }), { merge: true });
              notify.success("Remaining balance settled", { message: `Marked ₹${fmtInrPlain(pMeta.amountDue)} paid.` });
              onClose();
            } catch (err) {
              notify.error(err, { title: "Could not settle balance", action: "AdminOrderModal.settleRemaining" });
            } finally {
              setIsSubmitting(false);
            }
          };
          return (
        <div className="p-6 border-t border-slate-100 bg-slate-50/50 space-y-3">
          {pMeta.trips.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-1.5 text-[11.5px]">
              <div className="flex items-center justify-between font-black uppercase tracking-wider text-[10px] text-slate-500">
                <span>Delivery Trips ({pMeta.trips.length})</span>
                {pMeta.moneySplitLabel && <span className="text-amber-700">{pMeta.moneySplitLabel}</span>}
              </div>
              {pMeta.trips.map((t) => (
                <div key={t.index} className="flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5">
                  <span className="font-mono text-[11px] text-slate-700">{t.bagIds.join(", ") || "Bags"}{t.reasonText ? ` · ${t.reasonText}` : ""}</span>
                  <span className="font-bold text-slate-900 whitespace-nowrap">Paid ₹{fmtInrPlain(t.amountPaid)}{t.amountLeft > 0 ? ` · Left ₹${fmtInrPlain(t.amountLeft)}` : ""}</span>
                </div>
              ))}
            </div>
          )}
          {editPrev?.hasPartialPayment && (
            <div className={`rounded-xl border p-2.5 text-[11.5px] font-semibold ${editPrev.needsRefund ? "border-rose-200 bg-rose-50 text-rose-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
              {editPrev.needsRefund
                ? `₹${fmtInrPlain(editPrev.alreadyPaid)} already paid. New total is lower: refund ₹${fmtInrPlain(editPrev.overpaidBy)} required.`
                : `₹${fmtInrPlain(editPrev.alreadyPaid)} already paid. Updated due will be ₹${fmtInrPlain(editPrev.newDue)}.`}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-black text-slate-400 uppercase tracking-widest">Payment Information</span>
            <div className="flex items-center gap-2">
              {!isViewer && pMeta.hasExplicitSplitDue && pMeta.amountDue > 0 && (
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={handleSettleRemaining}
                  className="px-2.5 py-1 rounded-full text-[10px] font-black bg-emerald-600 text-white hover:bg-emerald-700 transition-colors"
                >
                  Mark remaining ₹{fmtInrPlain(pMeta.amountDue)} paid
                </button>
              )}
              {pMeta.hasExplicitSplitDue && pMeta.amountDue > 0 ? (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200 uppercase tracking-wider">
                  {pMeta.moneySplitLabel}
                </span>
              ) : order.isPaid ? (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-200 uppercase tracking-wider">
                  ● Paid
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-200 uppercase tracking-wider">
                  ○ Pending
                </span>
              )}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 text-[13px]">
            <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-sm">
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-0.5">Payment Mode</span>
              <span className="font-black text-slate-800 flex items-center gap-1.5 flex-wrap">
                {order.isCashPayment ? "💵 Cash" : order.isOnlinePayment ? `💳 ${order.paymentGateway || "Online"}` : "—"}
                {order.isRiderPayment && (
                  <span className="text-[9px] font-bold px-1.5 py-0.5 bg-blue-50 text-blue-700 rounded border border-blue-100 uppercase">
                    Rider
                  </span>
                )}
              </span>
            </div>
            <div className="bg-white p-3 rounded-xl border border-slate-100 shadow-sm">
              <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-0.5">Method / Recorded</span>
              <span className="font-bold text-slate-800 text-[12px] truncate block" title={order.paymentMethodLabel || order.paymentMethodOnDelivery || order.paymentMethod}>
                {order.paymentMethodLabel || order.paymentMethodOnDelivery || order.paymentMethod || "Not specified"}
              </span>
            </div>
            {order.paymentId && (
              <div className="col-span-2 bg-white p-3 rounded-xl border border-slate-100 shadow-sm flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider block mb-0.5">
                    {order.paymentGateway ? `${order.paymentGateway} Payment ID` : "Online Payment / Transaction ID"}
                  </span>
                  <span className="font-mono text-[11px] font-bold text-slate-800 break-all">{order.paymentId}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(order.paymentId);
                    setCopiedPayId(true);
                    setTimeout(() => setCopiedPayId(false), 1800);
                  }}
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-bold text-slate-600 hover:bg-slate-50"
                >
                  {copiedPayId ? <><FiCheck size={12} className="text-emerald-600" /> Copied</> : <><FiCopy size={12} /> Copy</>}
                </button>
              </div>
            )}
            {order.walletAmountUsed > 0 && (
              <div className="col-span-2 text-[11px] text-violet-700 font-bold">
                👛 Wallet amount used: ₹{Number(order.walletAmountUsed).toLocaleString("en-IN")}
              </div>
            )}
            {order.paymentRecordedAt && (
              <div className="col-span-2 text-[11px] text-slate-500 font-medium">
                ⏱️ Payment recorded on delivery:{" "}
                <span className="font-bold text-slate-700">
                  {new Date(order.paymentRecordedAt?.toDate ? order.paymentRecordedAt.toDate() : order.paymentRecordedAt).toLocaleString("en-IN")}
                </span>
              </div>
            )}
          </div>
        </div>
          );
        })()}

        {/* B2C Bill Summary & Order Edit History (inside scroll body) */}
        <div className="p-5 sm:p-6 border-t border-slate-100 bg-[var(--bg-surface)] space-y-3">
          {isB2COrder && (() => {
            const itemsSub = ((isEditing ? pricingPreview?.serviceBreakdown : pricedOrder.serviceBreakdown) || [])
              .reduce((s, it) => s + (Number(it.amount) || 0), 0);
            const rawDelFee = Number(order.deliveryFee ?? order.deliveryCharge ?? order.breakdown?.fees?.chargesSubtotal ?? 0) || 0;
            const delFee = isEditing
              ? Number(pricingPreview?.deliveryFee ?? 0)
              : (order.deliveryFeeManuallyOverridden ? rawDelFee : resolveB2cDeliveryFee(order, itemsSub, deliveryPolicy).deliveryFee);
            const convFee = Number(order.convenienceFee ?? order.breakdown?.fees?.convenienceFee ?? 0) || 0;
            const disc = (Number(order.couponDiscount ?? order.breakdown?.couponDiscount ?? 0) || 0) +
              (Number(order.promotionDiscount ?? order.promoDiscount ?? order.breakdown?.promotionDiscount ?? 0) || 0) +
              (Number(order.passSteamIroningDiscount ?? 0) || 0);
            const wallet = Number(order.walletAmountUsed ?? order.breakdown?.fees?.walletAmountUsed ?? 0) || 0;
            return (
              <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-[12px] space-y-1">
                <div className="flex justify-between text-slate-600">
                  <span>Items Subtotal</span>
                  <span className="font-bold text-slate-800">₹{itemsSub.toLocaleString("en-IN")}</span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>Delivery Fee</span>
                  <span className={`font-bold ${delFee <= 0 ? "text-emerald-700" : "text-slate-800"}`}>
                    {delFee <= 0 ? "FREE" : `₹${delFee.toLocaleString("en-IN")}`}
                  </span>
                </div>
                {convFee > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Convenience Fee</span>
                    <span className="font-bold text-slate-800">₹{convFee.toLocaleString("en-IN")}</span>
                  </div>
                )}
                {disc > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Discounts / Coupon</span>
                    <span className="font-bold">-₹{disc.toLocaleString("en-IN")}</span>
                  </div>
                )}
                {wallet > 0 && (
                  <div className="flex justify-between text-violet-700">
                    <span>Wallet Used</span>
                    <span className="font-bold">-₹{wallet.toLocaleString("en-IN")}</span>
                  </div>
                )}
                {(() => {
                  const computedNet = Math.max(0, Math.round(itemsSub + delFee + convFee - disc - wallet));
                  const billed = Math.round(Number(order.amount ?? computedNet) || 0);
                  if (Math.abs(computedNet - billed) <= 2) return null;
                  return (
                    <div className="flex justify-between border-t border-slate-100 pt-1 text-[11px] text-amber-700">
                      <span>Computed Net Payable</span>
                      <span className="font-bold">₹{computedNet.toLocaleString("en-IN")}</span>
                    </div>
                  );
                })()}
              </div>
            );
          })()}

          {order?.id && <OrderEditHistory orderId={String(order.id)} />}
        </div>
        </div>

        {/* Pinned Footer */}
        <div className="shrink-0 px-5 py-3.5 sm:px-6 border-t border-[var(--border-hairline)] bg-[var(--bg-surface-2)] space-y-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[11.5px] font-black text-[var(--text-muted)] uppercase tracking-widest">Total Billed</span>
            <div className="flex items-center gap-1 text-[22px] font-black text-[var(--text-primary)] tabular">
              <BiRupee size={22} className="mb-0.5" />
              {isEditing ? (
                <input type="number" min="0" value={editForm.amount} onChange={(e) => updatePositiveField("amount", e.target.value)} className="w-28 text-right bg-white border border-slate-300 rounded-lg px-2 py-1 text-[19px] outline-none focus:border-blue-500" />
              ) : (
                <span>{order.amount?.toLocaleString("en-IN") || "0"}</span>
              )}
            </div>
          </div>

          {isEditing && (
            <div className="flex gap-2.5">
              <button onClick={() => setIsEditing(false)} className="flex-1 py-2.5 bg-white border border-slate-200 text-slate-600 text-[13px] font-bold rounded-xl hover:bg-slate-50 transition-colors">
                Cancel
              </button>
              <button onClick={handleUpdate} disabled={isSubmitting} className="flex-1 py-2.5 bg-blue-600 text-white text-[13px] font-bold rounded-xl hover:bg-blue-700 transition-colors flex justify-center items-center gap-2">
                {isSubmitting ? <FiLoader className="animate-spin" /> : <FiCheck />}
                {isSubmitting ? "Saving..." : "Save Changes"}
              </button>
            </div>
          )}

          {!isEditing && (
            <div className="flex flex-col gap-2 sm:flex-row">
              {!isViewer && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    navigate(`/admin/order-editor/${encodeURIComponent(order.id)}`);
                  }}
                  className="flex-1 py-2.5 bg-[#1390f1] text-white text-[13px] font-extrabold rounded-xl hover:bg-[#0d7ad1] transition-colors flex justify-center items-center gap-2"
                >
                  <FiEdit2 size={14} /> Open Full Order Editor
                </button>
              )}
              <button
                type="button"
                onClick={handleDownloadInvoice}
                disabled={isGeneratingInvoice}
                className="flex-1 py-2.5 bg-indigo-50 text-indigo-700 border border-indigo-200 text-[13px] font-bold rounded-xl hover:bg-indigo-100 transition-colors flex justify-center items-center gap-2 disabled:opacity-60"
              >
                {isGeneratingInvoice ? <FiLoader className="animate-spin" /> : <FiDownload />}
                {isGeneratingInvoice ? "Generating..." : (isB2COrder ? "Generate Bill (PDF)" : "Download Invoice")}
              </button>
            </div>
          )}
        </div>
      </div>

      <RiderAssignModal
        open={assignModalOpen}
        order={order}
        riders={effectiveRiders}
        riderLoads={effectiveLoads}
        dailyCap={effectiveCap}
        onAssigned={({ rider: target }) => {
          setAssignNotice(`Assigned to ${target?.name || "rider"}`);
        }}
        onClose={() => setAssignModalOpen(false)}
      />

      <ManualEditConfirmModal
        open={Boolean(pendingOrderImpact)}
        impact={pendingOrderImpact}
        saving={isSubmitting}
        onCancel={() => setPendingOrderImpact(null)}
        onConfirm={() => {
          setPendingOrderImpact(null);
          executeUpdate();
        }}
      />
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
