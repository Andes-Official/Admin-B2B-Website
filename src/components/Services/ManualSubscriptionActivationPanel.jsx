import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import {
  FiAlertCircle,
  FiAlertTriangle,
  FiCalendar,
  FiCheckCircle,
  FiCopy,
  FiDownload,
  FiExternalLink,
  FiFileText,
  FiImage,
  FiPaperclip,
  FiRefreshCw,
  FiSearch,
  FiShield,
  FiTrash2,
  FiUploadCloud,
  FiUser,
  FiUserPlus,
  FiX,
} from "react-icons/fi";
import { auth, db, functions, storage } from "../../firebase";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { compressImage } from "../../utils/compressImage";
import { downloadCsvFile, downloadExcelFile } from "../../utils/walletExport";
import { StatusPill } from "../ui";

const SUBS_CACHE_KEY = "andes_b2b_subscribers_cache_v1";
const PAYMENT_MODES = ["PhonePe", "UPI", "Bank Transfer", "Card", "Other"];
const PIECE_KEYS = [
  { key: "iron", label: "Iron pieces" },
  { key: "dry_cleaning", label: "Dry cleaning pcs" },
  { key: "shoe_cleaning", label: "Shoe care pairs" },
];
const MAX_FILES = 5;
const MAX_FILE_BYTES = 10 * 1024 * 1024;

const inr = (n) => `₹${(Math.round(Number(n || 0) * 100) / 100).toLocaleString("en-IN")}`;
const todayIsoDate = () => {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
};
const fmtDate = (val) => {
  if (!val) return "—";
  const d = val?.toDate ? val.toDate() : typeof val === "number" ? new Date(val) : new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  });
};
const fmtDateTime = (val) => {
  if (!val) return "—";
  const d = val?.toDate ? val.toDate() : typeof val === "number" ? new Date(val) : new Date(val);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  });
};
const safeFilename = (name) =>
  String(name || "proof")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "proof";

const cleanPhoneDigits = (raw) => {
  let d = String(raw || "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return d.slice(0, 10);
};

function formatPlanPerks(p) {
  const parts = [];
  const kind = ["kg", "piece", "both", "perks"].includes(p?.kind) ? p.kind : "piece";
  if (kind === "perks") {
    if (p?.freeDeliveryAbove !== null && p?.freeDeliveryAbove !== undefined && p?.freeDeliveryAbove !== "") {
      parts.push(Number(p.freeDeliveryAbove) <= 0 ? "Free delivery" : `Free delivery ≥₹${p.freeDeliveryAbove}`);
    }
    if (p?.separateWash) parts.push("Separate wash");
    if (p?.freeSteamIroningUpgrade) parts.push("Free steam ironing");
    if (p?.prioritySlots) parts.push("Priority slots");
    return parts.length > 0 ? parts.join(" + ") : "VIP Benefits Pass";
  }
  if (kind !== "piece" && Number(p?.kg) > 0) {
    parts.push(`${p.kg} kg ${p.kgService === "wash_fold" ? "Wash & Fold" : "Wash & Iron"}`);
  }
  if (kind !== "kg" && p?.pieces) {
    if (Number(p.pieces.iron) > 0) parts.push(`${p.pieces.iron} Iron`);
    if (Number(p.pieces.dry_cleaning) > 0) parts.push(`${p.pieces.dry_cleaning} Dry Clean`);
    if (Number(p.pieces.shoe_cleaning) > 0) parts.push(`${p.pieces.shoe_cleaning} Shoe Care`);
  }
  return parts.length > 0 ? parts.join(" + ") : "No allowance set";
}

function formatPickups(pickups) {
  if (!pickups || !(Number(pickups.count) > 0)) return "Unlimited pickups";
  const base = `${pickups.count} pickup${Number(pickups.count) === 1 ? "" : "s"}/${pickups.per === "week" ? "wk" : "mo"}`;
  return Number(pickups.total) > 0 ? `${base} (${pickups.total} total)` : base;
}

const INITIAL_FORM = {
  uid: "",
  fullName: "",
  phone: "",
  email: "",
  address: "",
  society: "",
  planId: "",
  planNumber: "",
  planLabel: "",
  planSubtitle: "",
  kind: "piece",
  kg: "",
  kgService: "wash_iron",
  iron: "",
  dry_cleaning: "",
  shoe_cleaning: "",
  pickupCount: "",
  pickupPer: "month",
  pickupTotal: "",
  originalPrice: "",
  discountedAmount: "",
  couponCode: "",
  startDate: todayIsoDate(),
  validityDays: "30",
  paymentMode: "PhonePe",
  billNumber: "",
  transactionId: "",
  utrNumber: "",
  proofText: "",
};

export default function ManualSubscriptionActivationPanel({
  isViewer = false,
  plans = [],
  societyPlans = [],
  studentPlans = [],
}) {
  const { client, permissions } = useHostelAuth();
  const canExport = Boolean(permissions?.canExportData);

  // Customer lookup state
  const [lookupQuery, setLookupQuery] = useState("");
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupResults, setLookupResults] = useState(null);
  const [lookupError, setLookupError] = useState("");
  const [matchedCustomer, setMatchedCustomer] = useState(null);
  const lookupSeqRef = useRef(0);

  // Plan & activation form state
  const [includeArchived, setIncludeArchived] = useState(false);
  const [form, setForm] = useState(INITIAL_FORM);
  const [queuedFiles, setQueuedFiles] = useState([]); // [{ id, file, previewUrl, isPdf }]
  const [isDragging, setIsDragging] = useState(false);
  const [formError, setFormError] = useState("");
  const [successInfo, setSuccessInfo] = useState(null);

  // Confirmation & submission state
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [overwriteAck, setOverwriteAck] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadStatus, setUploadStatus] = useState("");

  // History state
  const [history, setHistory] = useState(null);
  const [historyError, setHistoryError] = useState("");
  const [historySearch, setHistorySearch] = useState("");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [modeFilter, setModeFilter] = useState("all");
  const [previewProof, setPreviewProof] = useState(null); // { url, name, isPdf }
  const [copiedId, setCopiedId] = useState("");

  const fileInputRef = useRef(null);

  // Live history listener
  useEffect(() => {
    const q = query(
      collection(db, "manual_subscription_activations"),
      orderBy("activatedAt", "desc"),
      limit(300)
    );
    return onSnapshot(
      q,
      (snap) => {
        setHistory(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setHistoryError("");
      },
      (err) => {
        setHistory([]);
        setHistoryError(err?.message || "Could not load activation history.");
      }
    );
  }, []);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      queuedFiles.forEach((f) => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Build plan catalog options
  const planOptions = useMemo(() => {
    const pack = (list, groupLabel, coll) =>
      (list || [])
        .filter((p) => {
          if (p.deleted === true) return false;
          if (!includeArchived && (p.active === false || p.isActive === false || p.movedTo)) {
            return false;
          }
          return true;
        })
        .map((p, idx) => ({
          ...p,
          _group: groupLabel,
          _coll: coll,
          _inactive: p.active === false || p.isActive === false || Boolean(p.movedTo),
          _planNo: p.sortOrder ?? idx + 1,
        }))
        .sort((a, b) => Number(a._inactive) - Number(b._inactive) || (Number(a.sortOrder) || 999) - (Number(b.sortOrder) || 999) || Number(a.price) - Number(b.price));

    return [
      ...pack(plans, "Regular Plans", "subscription_plans"),
      ...pack(societyPlans, "Society / Stall Plans", "society_plans"),
      ...pack(studentPlans, "Student Plans", "student_plans"),
    ];
  }, [plans, societyPlans, studentPlans, includeArchived]);

  const selectedPlanObj = useMemo(
    () => (form.planId && form.planId !== "custom" ? planOptions.find((p) => p.id === form.planId) || null : null),
    [form.planId, planOptions]
  );

  const applyPlanToForm = useCallback((p) => {
    if (!p) {
      setForm((prev) => ({
        ...prev,
        planId: "custom",
        planNumber: "",
        planLabel: "",
        planSubtitle: "",
      }));
      return;
    }
    setForm((prev) => ({
      ...prev,
      planId: p.id,
      planNumber: String(p.sortOrder ?? p._planNo ?? ""),
      planLabel: p.label || "",
      planSubtitle: p.subtitle || "",
      kind: ["kg", "piece", "both", "perks"].includes(p.kind) ? p.kind : "kg",
      kg: p.kg ? String(p.kg) : "",
      kgService: p.kgService === "wash_fold" ? "wash_fold" : "wash_iron",
      iron: p.pieces?.iron ? String(p.pieces.iron) : "",
      dry_cleaning: p.pieces?.dry_cleaning ? String(p.pieces.dry_cleaning) : "",
      shoe_cleaning: p.pieces?.shoe_cleaning ? String(p.pieces.shoe_cleaning) : "",
      pickupCount: p.pickups?.count ? String(p.pickups.count) : "",
      pickupPer: p.pickups?.per === "week" ? "week" : "month",
      pickupTotal: p.pickups?.total ? String(p.pickups.total) : "",
      originalPrice: String(p.price || p.originalPrice || ""),
      discountedAmount: String(p.price || ""),
      validityDays: String(p.validityDays || 30),
    }));
  }, []);

  // Select default active plan when plans load
  useEffect(() => {
    if (!form.planId && planOptions.length > 0) {
      const first = planOptions[0];
      applyPlanToForm(first);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planOptions.length]);

  const setField = (key) => (e) => {
    const val = e.target.value;
    setForm((prev) => ({ ...prev, [key]: val }));
    setFormError("");
  };

  // Customer lookup function
  const runLookup = useCallback(async (rawInput) => {
    const q = String(rawInput ?? lookupQuery).trim();
    if (q.length < 2) {
      setLookupResults(null);
      setLookupError("Enter at least 2 characters (phone, name, email, or UID).");
      return;
    }
    const seq = ++lookupSeqRef.current;
    setLookupLoading(true);
    setLookupError("");
    try {
      const fn = httpsCallable(functions, "adminLookupSubscriptionCustomer", { timeout: 30000 });
      const res = await fn({ query: q });
      if (seq !== lookupSeqRef.current) return;
      setLookupResults(res.data?.customers || []);
    } catch (e) {
      if (seq !== lookupSeqRef.current) return;
      setLookupError(e?.message || "Could not search customers.");
      setLookupResults([]);
    } finally {
      if (seq === lookupSeqRef.current) setLookupLoading(false);
    }
  }, [lookupQuery]);

  // Debounced lookup while typing
  useEffect(() => {
    const q = lookupQuery.trim();
    if (q.length < 3) return undefined;
    const t = setTimeout(() => runLookup(q), 450);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lookupQuery]);

  const selectCustomer = (c) => {
    setMatchedCustomer(c);
    setLookupResults(null);
    setLookupQuery("");
    setFormError("");
    setOverwriteAck(false);
    setForm((prev) => ({
      ...prev,
      uid: c.uid || "",
      fullName: c.name || prev.fullName,
      phone: cleanPhoneDigits(c.phone) || prev.phone,
      email: c.email || prev.email,
      address: c.address || prev.address,
      society: c.society || prev.society,
    }));
  };

  const clearMatchedCustomer = () => {
    setMatchedCustomer(null);
    setOverwriteAck(false);
    setForm((prev) => ({ ...prev, uid: "" }));
  };

  // File queueing
  const addFiles = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    setFormError("");
    setQueuedFiles((prev) => {
      const remaining = MAX_FILES - prev.length;
      if (remaining <= 0) {
        setFormError(`Maximum ${MAX_FILES} proof files allowed per activation.`);
        return prev;
      }
      const next = [...prev];
      for (const f of incoming.slice(0, remaining)) {
        const isImg = /^image\//.test(f.type);
        const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
        if (!isImg && !isPdf) {
          setFormError("Only images (JPG, PNG, WebP) and PDF documents are supported.");
          continue;
        }
        if (f.size > MAX_FILE_BYTES) {
          setFormError(`"${f.name}" exceeds 10 MB limit.`);
          continue;
        }
        next.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          file: f,
          name: f.name,
          size: f.size,
          isPdf,
          previewUrl: isImg ? URL.createObjectURL(f) : "",
        });
      }
      return next;
    });
  };

  const removeFile = (id) => {
    setQueuedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  // Computed pricing & expiry previews
  const origNum = Number(form.originalPrice) || 0;
  const paidNum = form.discountedAmount === "" ? NaN : Number(form.discountedAmount);
  const savingsAmt = Number.isFinite(paidNum) && origNum > paidNum ? Math.round((origNum - paidNum) * 100) / 100 : 0;
  const savingsPct = savingsAmt > 0 && origNum > 0 ? Math.round((savingsAmt / origNum) * 100) : 0;

  const validityNum = Math.max(1, Math.min(365, Math.round(Number(form.validityDays) || 30)));
  const startDateObj = useMemo(() => {
    if (!form.startDate) return new Date();
    const d = new Date(`${form.startDate}T00:00:00+05:30`);
    return Number.isNaN(d.getTime()) ? new Date() : d;
  }, [form.startDate]);
  const expiryDateObj = useMemo(
    () => new Date(startDateObj.getTime() + validityNum * 86400000),
    [startDateObj, validityNum]
  );

  const previewPieces = {
    iron: Math.max(0, Math.floor(Number(form.iron) || 0)),
    dry_cleaning: Math.max(0, Math.floor(Number(form.dry_cleaning) || 0)),
    shoe_cleaning: Math.max(0, Math.floor(Number(form.shoe_cleaning) || 0)),
  };
  const previewPickups = Number(form.pickupCount) > 0
    ? {
        count: Math.floor(Number(form.pickupCount) || 0),
        per: form.pickupPer === "week" ? "week" : "month",
        ...(Number(form.pickupTotal) > 0 ? { total: Math.floor(Number(form.pickupTotal)) } : {}),
      }
    : null;

  const hasProof =
    Boolean(form.billNumber.trim()) ||
    Boolean(form.transactionId.trim()) ||
    Boolean(form.utrNumber.trim()) ||
    Boolean(form.proofText.trim()) ||
    queuedFiles.length > 0;

  const validateAndOpenConfirm = (e) => {
    e?.preventDefault();
    setFormError("");
    setSuccessInfo(null);

    if (form.fullName.trim().length < 2) return setFormError("Enter the customer's full name.");
    const phone10 = cleanPhoneDigits(form.phone);
    if (!/^[6-9]\d{9}$/.test(phone10)) return setFormError("Enter a valid 10-digit Indian mobile number.");
    if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      return setFormError("Enter a valid email address or leave it blank.");
    }
    const totalPcs = previewPieces.iron + previewPieces.dry_cleaning + previewPieces.shoe_cleaning;
    const kgVal = form.kind === "piece" || form.kind === "perks" ? 0 : Number(form.kg) || 0;
    if ((form.kind === "piece" && totalPcs <= 0) || (form.kind === "kg" && kgVal <= 0) || (form.kind === "both" && kgVal <= 0 && totalPcs <= 0)) {
      return setFormError("Select a plan or enter at least 1 kg or 1 piece for this custom plan.");
    }
    if (!Number.isFinite(paidNum) || paidNum < 0) return setFormError("Enter a valid paid/discounted amount (0 or higher).");
    if (!hasProof) {
      return setFormError("Add at least one proof of payment (Bill #, Transaction ID, UTR, note, or uploaded image/PDF).");
    }

    setOverwriteAck(false);
    setConfirmOpen(true);
  };

  const executeActivation = async () => {
    const existingActive = matchedCustomer?.subscription?.active === true;
    if (existingActive && !overwriteAck) {
      setFormError("Please confirm replacing the customer's active subscription.");
      return;
    }

    setSubmitting(true);
    setFormError("");
    setUploadStatus("");

    const activationId = `manual_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    try {
      // 1. Upload proof files into dedicated bucket folder
      const proofFiles = [];
      for (let i = 0; i < queuedFiles.length; i++) {
        const item = queuedFiles[i];
        setUploadStatus(`Uploading proof ${i + 1} of ${queuedFiles.length}…`);
        const fileToUpload = item.isPdf ? item.file : await compressImage(item.file);
        const path = `subscription_payment_proofs/${activationId}/${Date.now()}_${i + 1}_${safeFilename(fileToUpload.name)}`;
        const storageRef = ref(storage, path);
        const snap = await uploadBytes(storageRef, fileToUpload, {
          contentType: fileToUpload.type || (item.isPdf ? "application/pdf" : "image/jpeg"),
        });
        const url = await getDownloadURL(snap.ref);
        proofFiles.push({
          url,
          path,
          name: item.name,
          contentType: fileToUpload.type || (item.isPdf ? "application/pdf" : "image/jpeg"),
          size: fileToUpload.size,
        });
      }

      // 2. Call server-side activation
      setUploadStatus("Activating subscription across app & website…");
      const phone10 = cleanPhoneDigits(form.phone);
      const payload = {
        activationId,
        uid: matchedCustomer?.uid || form.uid || "",
        fullName: form.fullName.trim(),
        phone: `+91${phone10}`,
        email: form.email.trim(),
        address: form.address.trim(),
        society: form.society.trim(),
        planId: form.planId || "custom",
        planNumber: form.planNumber.trim(),
        planLabel: form.planLabel.trim(),
        planSubtitle: form.planSubtitle.trim(),
        kind: form.kind,
        kg: form.kind === "piece" || form.kind === "perks" ? 0 : Number(form.kg) || 0,
        kgService: form.kgService,
        pieces: form.kind === "perks" ? { iron: 0, dry_cleaning: 0, shoe_cleaning: 0 } : previewPieces,
        pickups: previewPickups,
        originalPrice: origNum > 0 ? origNum : paidNum,
        discountedAmount: paidNum,
        couponCode: form.couponCode.trim().toUpperCase(),
        startDateIso: startDateObj.toISOString(),
        validityDays: validityNum,
        paymentMode: form.paymentMode,
        billNumber: form.billNumber.trim(),
        transactionId: form.transactionId.trim(),
        utrNumber: form.utrNumber.trim(),
        proofText: form.proofText.trim(),
        proofFiles,
        overwriteActive: Boolean(overwriteAck),
        activatedByName: client?.name || auth.currentUser?.displayName || auth.currentUser?.email || "",
      };

      const fn = httpsCallable(functions, "adminActivateManualSubscription", { timeout: 60000 });
      const res = await fn(payload);
      const data = res.data || {};

      if (data.needsConfirmation) {
        setMatchedCustomer((prev) => ({
          ...(prev || { uid: data.uid, name: form.fullName, phone: `+91${phone10}` }),
          uid: data.uid,
          subscription: data.existingSubscription,
        }));
        setOverwriteAck(false);
        setFormError("This customer already has an active plan. Tick the confirmation box below and click Activate to replace it.");
        setSubmitting(false);
        setUploadStatus("");
        return;
      }

      if (!data.ok) {
        throw new Error(data.message || "Activation did not succeed.");
      }

      try {
        window.sessionStorage.removeItem(SUBS_CACHE_KEY);
      } catch {
        // ignore storage errors
      }

      setConfirmOpen(false);
      setSuccessInfo({
        name: form.fullName.trim(),
        phone: `+91${phone10}`,
        uid: data.uid,
        planLabel: data.planLabel,
        wasNewAccount: data.wasNewAccount,
        expiryDate: data.expiryDate,
        activationId: data.activationId,
        proofCount: proofFiles.length,
      });

      // Reset form cleanly
      queuedFiles.forEach((f) => {
        if (f.previewUrl) URL.revokeObjectURL(f.previewUrl);
      });
      setQueuedFiles([]);
      setMatchedCustomer(null);
      setOverwriteAck(false);
      setForm((prev) => ({
        ...INITIAL_FORM,
        planId: prev.planId,
        planNumber: prev.planNumber,
        planLabel: prev.planLabel,
        planSubtitle: prev.planSubtitle,
        kind: prev.kind,
        kg: prev.kg,
        kgService: prev.kgService,
        iron: prev.iron,
        dry_cleaning: prev.dry_cleaning,
        shoe_cleaning: prev.shoe_cleaning,
        pickupCount: prev.pickupCount,
        pickupPer: prev.pickupPer,
        pickupTotal: prev.pickupTotal,
        originalPrice: prev.originalPrice,
        discountedAmount: prev.discountedAmount,
        validityDays: prev.validityDays,
      }));
    } catch (e) {
      setFormError(e?.message || "Could not activate subscription.");
    } finally {
      setSubmitting(false);
      setUploadStatus("");
    }
  };

  // Filtered activation history
  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    return (history || []).filter((h) => {
      if (sourceFilter !== "all" && (h.source || "admin_portal") !== sourceFilter) return false;
      if (modeFilter !== "all" && String(h.paymentMode || "").toLowerCase() !== modeFilter.toLowerCase()) return false;
      if (!q) return true;
      const hay = [
        h.customerName,
        h.phone,
        h.email,
        h.uid,
        h.address,
        h.society,
        h.planLabel,
        h.planId,
        h.planNumber,
        h.billNumber,
        h.transactionId,
        h.utrNumber,
        h.proofText,
        h.activatedByName,
        h.activatedByEmail,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [history, historySearch, sourceFilter, modeFilter]);

  const exportHistoryRows = () => {
    const head = [
      "Activated At", "Activation ID", "Source", "Customer Name", "Phone", "Email",
      "Address / Society", "Plan #", "Plan Label", "Plan ID", "Allowance",
      "Original Price (INR)", "Paid Amount (INR)", "Start Date", "Expiry Date",
      "Payment Mode", "Bill #", "Txn ID", "UTR / Bank Ref", "Proof Notes", "Proof Files", "Activated By",
    ];
    const body = filteredHistory.map((h) => [
      fmtDateTime(h.activatedAt),
      h.activationId || h.id,
      h.source || "admin_portal",
      h.customerName || "",
      h.phone || "",
      h.email || "",
      [h.address, h.society].filter(Boolean).join(", "),
      h.planNumber || "",
      h.planLabel || "",
      h.planId || "",
      formatPlanPerks(h),
      Number(h.originalPrice) || 0,
      Number(h.discountedAmount) || 0,
      fmtDate(h.startDate),
      fmtDate(h.expiryDate),
      h.paymentMode || "",
      h.billNumber || "",
      h.transactionId || "",
      h.utrNumber || "",
      h.proofText || "",
      Array.isArray(h.proofFiles) ? h.proofFiles.map((f) => f.url).join(" | ") : "",
      h.activatedByName || h.activatedByEmail || "",
    ]);
    return [head, ...body];
  };

  const copyText = (val, key) => {
    navigator.clipboard?.writeText(val).then(() => {
      setCopiedId(key);
      setTimeout(() => setCopiedId(""), 1500);
    }).catch(() => {});
  };

  const labelCls = "mb-1 block text-[11px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]";

  return (
    <div className="space-y-6 pb-16 lg:pb-6">
      {/* Success Banner */}
      {successInfo && (
        <div
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border p-4"
          style={{
            backgroundColor: "var(--sem-emerald-bg)",
            borderColor: "var(--sem-emerald-bd)",
            color: "var(--sem-emerald-fg)",
          }}
        >
          <div className="flex items-start gap-3">
            <FiCheckCircle className="mt-0.5 shrink-0" size={18} />
            <div className="space-y-0.5 text-[12.5px]">
              <p className="font-semibold">
                Subscription activated for {successInfo.name} ({successInfo.phone})
              </p>
              <p className="text-[12px] opacity-90">
                <b>{successInfo.planLabel}</b> is now live across both the Andes App and Website until{" "}
                <b>{fmtDate(successInfo.expiryDate)}</b>.
                {successInfo.wasNewAccount ? " A new unified customer account was created automatically." : ""}
                {successInfo.proofCount > 0 ? ` ${successInfo.proofCount} proof file(s) saved.` : ""}
              </p>
              <p className="font-mono text-[11px] opacity-80">
                UID: {successInfo.uid} · Ref: {successInfo.activationId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSuccessInfo(null)}
            className="rounded-lg p-1 transition-opacity hover:opacity-75"
            aria-label="Dismiss"
          >
            <FiX size={16} />
          </button>
        </div>
      )}

      {/* Activation Form (Hidden for Viewers) */}
      {!isViewer && (
        <form onSubmit={validateAndOpenConfirm} className="grid gap-5 lg:grid-cols-12">
          {/* Left 7 cols: Form Sections */}
          <div className="space-y-5 lg:col-span-7">
            {/* 1. Customer Lookup & Details */}
            <section className="console-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border"
                    style={{
                      backgroundColor: "var(--sem-emerald-bg)",
                      borderColor: "var(--sem-emerald-bd)",
                      color: "var(--sem-emerald-fg)",
                    }}
                  >
                    <FiUser size={15} />
                  </span>
                  <div>
                    <h2 className="font-display text-[14.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                      1. Customer details
                    </h2>
                    <p className="text-[11.5px] text-[var(--text-muted)]">
                      Search an existing user or enter a new customer to create their account
                    </p>
                  </div>
                </div>
                {matchedCustomer && (
                  <button
                    type="button"
                    onClick={clearMatchedCustomer}
                    className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                  >
                    <FiX size={12} /> Clear match
                  </button>
                )}
              </div>

              {/* Search Bar */}
              <div className="relative mt-4">
                <FiSearch className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" size={14} />
                <input
                  type="text"
                  value={lookupQuery}
                  onChange={(e) => setLookupQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      runLookup(lookupQuery);
                    }
                  }}
                  placeholder="Lookup by phone number, name, email, or UID…"
                  className="console-input pl-9 pr-24"
                />
                <button
                  type="button"
                  onClick={() => runLookup(lookupQuery)}
                  disabled={lookupLoading}
                  className="console-btn-primary absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-1 text-[11.5px]"
                >
                  {lookupLoading ? "Searching…" : "Find"}
                </button>
              </div>

              {lookupError && (
                <p className="mt-2 text-[12px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
                  {lookupError}
                </p>
              )}

              {/* Lookup Results */}
              {Array.isArray(lookupResults) && (
                <div className="mt-2 overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-[var(--shadow-sm)]">
                  {lookupResults.length === 0 ? (
                    <div className="flex items-center justify-between gap-2 px-3.5 py-3 text-[12px] text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-2">
                        <FiUserPlus style={{ color: "var(--sem-emerald-fg)" }} /> No existing account found. Enter details below to auto-create one.
                      </span>
                      <button type="button" onClick={() => setLookupResults(null)} className="text-[var(--text-subtle)] hover:text-[var(--text-primary)]">
                        <FiX size={14} />
                      </button>
                    </div>
                  ) : (
                    <div className="max-h-60 divide-y divide-[var(--border-hairline)] overflow-y-auto">
                      {lookupResults.map((c) => (
                        <button
                          key={c.uid}
                          type="button"
                          onClick={() => selectCustomer(c)}
                          className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                              {c.name || "(no name)"}{" "}
                              <span className="font-normal text-[var(--text-muted)]">{c.phone}</span>
                            </p>
                            <p className="truncate text-[11px] text-[var(--text-muted)]">
                              {[c.email, c.society, c.uid].filter(Boolean).join(" · ")}
                            </p>
                          </div>
                          <StatusPill
                            tone={c.subscription?.active ? "emerald" : c.subscription?.expired ? "amber" : "slate"}
                            label={c.subscription?.active ? "Active" : c.subscription?.expired ? "Expired" : "No plan"}
                            size="xs"
                          />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Matched Status Pill */}
              {matchedCustomer ? (
                <div
                  className="mt-3 rounded-xl border p-3 text-[12px]"
                  style={
                    matchedCustomer.subscription?.active
                      ? {
                          backgroundColor: "var(--sem-amber-bg)",
                          borderColor: "var(--sem-amber-bd)",
                          color: "var(--sem-amber-fg)",
                        }
                      : {
                          backgroundColor: "var(--sem-emerald-bg)",
                          borderColor: "var(--sem-emerald-bd)",
                          color: "var(--sem-emerald-fg)",
                        }
                  }
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      Matched existing account: {matchedCustomer.name || matchedCustomer.phone}
                    </span>
                    <span className="font-mono text-[10.5px] opacity-80">{matchedCustomer.uid}</span>
                  </div>
                  {matchedCustomer.subscription?.active && (
                    <p className="mt-1 flex items-center gap-1.5 font-semibold">
                      <FiAlertTriangle size={13} className="shrink-0" />
                      Already has active plan ({matchedCustomer.subscription.planLabel || matchedCustomer.subscription.planId || "Active"}) until{" "}
                      {fmtDate(matchedCustomer.subscription.expiryMs)}.
                    </p>
                  )}
                </div>
              ) : (
                cleanPhoneDigits(form.phone).length === 10 && (
                  <p className="mt-3 flex items-center gap-1.5 text-[12px] text-[var(--text-muted)]">
                    <FiUserPlus size={13} style={{ color: "var(--sem-emerald-fg)" }} />
                    If +91{cleanPhoneDigits(form.phone)} is not registered yet, a unified account will be created automatically.
                  </p>
                )
              )}

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Full name *</label>
                  <input className="console-input" value={form.fullName} onChange={setField("fullName")} placeholder="e.g. Rohan Kulkarni" required />
                </div>
                <div>
                  <label className={labelCls}>Phone number (+91) *</label>
                  <div className="flex">
                    <span className="inline-flex items-center rounded-l-lg border border-r-0 border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3 text-[12.5px] font-semibold text-[var(--text-secondary)]">
                      +91
                    </span>
                    <input
                      className="console-input tabular rounded-l-none"
                      inputMode="tel"
                      value={form.phone}
                      onChange={(e) => {
                        setForm((prev) => ({ ...prev, phone: cleanPhoneDigits(e.target.value) }));
                        setFormError("");
                      }}
                      placeholder="98XXXXXXXX"
                      required
                    />
                  </div>
                </div>
                <div>
                  <label className={labelCls}>Email ID</label>
                  <input className="console-input" type="email" value={form.email} onChange={setField("email")} placeholder="customer@example.com" />
                </div>
                <div>
                  <label className={labelCls}>Society / Flat</label>
                  <input className="console-input" value={form.society} onChange={setField("society")} placeholder="e.g. Pebbles 2, B-404" />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Full address</label>
                  <textarea className="console-input" rows={2} value={form.address} onChange={setField("address")} placeholder="Flat, wing, society, landmark, area, Pune" />
                </div>
              </div>
            </section>

            {/* 2. Plan & Pricing */}
            <section className="console-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3">
                <div className="flex items-center gap-2.5">
                  <span
                    className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border"
                    style={{
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent-border)",
                      color: "var(--accent-ink)",
                    }}
                  >
                    <FiCalendar size={15} />
                  </span>
                  <div>
                    <h2 className="font-display text-[14.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                      2. Plan &amp; pricing
                    </h2>
                    <p className="text-[11.5px] text-[var(--text-muted)]">Choose a live/society plan or define custom perks</p>
                  </div>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-[12px] font-medium text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={includeArchived}
                    onChange={(e) => setIncludeArchived(e.target.checked)}
                  />
                  Include archived / stall plans
                </label>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls}>Select plan</label>
                  <select
                    className="console-input"
                    value={form.planId}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === "custom") {
                        applyPlanToForm(null);
                      } else {
                        const found = planOptions.find((p) => p.id === val);
                        if (found) applyPlanToForm(found);
                      }
                    }}
                  >
                    {["Regular Plans", "Society / Stall Plans", "Student Plans"].map((grp) => {
                      const items = planOptions.filter((p) => p._group === grp && p.kind !== "perks");
                      if (!items.length) return null;
                      return (
                        <optgroup key={grp} label={grp}>
                          {items.map((p) => (
                            <option key={p.id} value={p.id}>
                              #{p._planNo} · {p.label || p.id} — {inr(p.price)} ({formatPlanPerks(p)}){p._inactive ? " [archived]" : ""}
                            </option>
                          ))}
                        </optgroup>
                      );
                    })}
                    <option value="custom">Custom / One-off Plan</option>
                  </select>
                </div>

                <div>
                  <label className={labelCls}>Plan number / code</label>
                  <input className="console-input" value={form.planNumber} onChange={setField("planNumber")} placeholder="e.g. #2 or NANDED999" />
                </div>
                <div>
                  <label className={labelCls}>Plan name</label>
                  <input className="console-input" value={form.planLabel} onChange={setField("planLabel")} placeholder="e.g. ANDES PASS" />
                </div>
                <div>
                  <label className={labelCls}>Original price (₹)</label>
                  <input className="console-input tabular" type="number" min="0" step="0.01" value={form.originalPrice} onChange={setField("originalPrice")} placeholder="e.g. 1499" />
                </div>
                <div>
                  <label className={labelCls}>Discounted / paid amount (₹) *</label>
                  <input className="console-input tabular" type="number" min="0" step="0.01" value={form.discountedAmount} onChange={setField("discountedAmount")} placeholder="e.g. 499" required />
                  {savingsAmt > 0 && (
                    <span className="tabular mt-1 inline-block text-[11px] font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                      Saving {inr(savingsAmt)} ({savingsPct}% off)
                    </span>
                  )}
                </div>
                <div>
                  <label className={labelCls}>Start date</label>
                  <input className="console-input" type="date" value={form.startDate} onChange={setField("startDate")} />
                </div>
                <div>
                  <label className={labelCls}>Validity (days)</label>
                  <input className="console-input tabular" type="number" min="1" max="365" value={form.validityDays} onChange={setField("validityDays")} />
                  <span className="mt-1 block text-[11px] text-[var(--text-muted)]">
                    Expires: <b className="text-[var(--text-primary)]">{fmtDate(expiryDateObj)}</b>
                  </span>
                </div>
                <div>
                  <label className={labelCls}>Coupon code (optional)</label>
                  <input
                    className="console-input font-mono uppercase"
                    value={form.couponCode}
                    onChange={(e) => setForm((prev) => ({ ...prev, couponCode: e.target.value.toUpperCase() }))}
                    placeholder="e.g. NANDED999"
                  />
                </div>
                <div>
                  <label className={labelCls}>Plan subtitle (optional)</label>
                  <input className="console-input" value={form.planSubtitle} onChange={setField("planSubtitle")} placeholder="e.g. Society stall activation" />
                </div>
              </div>

              {/* Perks Editor */}
              {form.planId === "custom" ? (
                <div
                  className="mt-4 space-y-3 rounded-xl border p-4"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                  }}
                >
                  <p className="text-[11px] font-semibold uppercase tracking-[0.06em]" style={{ color: "var(--accent-ink)" }}>
                    Custom plan perks
                  </p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {[
                      ["piece", "Pieces"],
                      ["kg", "Kg wash"],
                      ["both", "Both"],
                      ["perks", "Benefits Pass"],
                    ].map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setForm((prev) => ({ ...prev, kind: val }))}
                        className={`rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                          form.kind === val
                            ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                            : "border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                  {form.kind !== "piece" && form.kind !== "perks" && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls}>Kg included</label>
                        <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="0" step="0.5" value={form.kg} onChange={setField("kg")} placeholder="e.g. 10" />
                      </div>
                      <div>
                        <label className={labelCls}>Kg service</label>
                        <select className="console-input bg-[var(--bg-surface)]" value={form.kgService} onChange={setField("kgService")}>
                          <option value="wash_iron">Wash &amp; Iron</option>
                          <option value="wash_fold">Wash &amp; Fold</option>
                        </select>
                      </div>
                    </div>
                  )}
                  {form.kind !== "kg" && form.kind !== "perks" && (
                    <div className="grid grid-cols-3 gap-2.5">
                      {PIECE_KEYS.map((pk) => (
                        <div key={pk.key}>
                          <label className={labelCls}>{pk.label}</label>
                          <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="0" max="200" value={form[pk.key]} onChange={setField(pk.key)} placeholder="0" />
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className={labelCls}>Pickups</label>
                      <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="0" max="60" value={form.pickupCount} onChange={setField("pickupCount")} placeholder="0 = unlimited" />
                    </div>
                    <div>
                      <label className={labelCls}>Per</label>
                      <select className="console-input bg-[var(--bg-surface)]" value={form.pickupPer} onChange={setField("pickupPer")}>
                        <option value="month">Month</option>
                        <option value="week">Week</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Total cap</label>
                      <input className="console-input tabular bg-[var(--bg-surface)]" type="number" min="0" max="60" value={form.pickupTotal} onChange={setField("pickupTotal")} placeholder="Optional" />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-3.5 py-2.5 text-[12px]">
                  <span className="font-semibold text-[var(--text-secondary)]">Includes:</span>
                  <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-semibold text-[var(--text-primary)]">
                    {formatPlanPerks(selectedPlanObj || { kind: form.kind, kg: form.kg, kgService: form.kgService, pieces: previewPieces })}
                  </span>
                  <span className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-medium text-[var(--text-secondary)]">
                    {formatPickups(previewPickups)}
                  </span>
                  {selectedPlanObj?.walletCashbackPercent > 0 && (
                    <StatusPill tone="emerald" label={`${selectedPlanObj.walletCashbackPercent}% cashback`} size="xs" />
                  )}
                </div>
              )}
            </section>

            {/* 3. Proof of Payment */}
            <section className="console-card p-4 sm:p-5">
              <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] pb-3">
                <span
                  className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border"
                  style={{
                    backgroundColor: "var(--sem-amber-bg)",
                    borderColor: "var(--sem-amber-bd)",
                    color: "var(--sem-amber-fg)",
                  }}
                >
                  <FiPaperclip size={15} />
                </span>
                <div>
                  <h2 className="font-display text-[14.5px] font-semibold tracking-tight text-[var(--text-primary)]">
                    3. Proof of payment *
                  </h2>
                  <p className="text-[11.5px] text-[var(--text-muted)]">
                    Enter a bill number, transaction ID, UTR, note, or upload images/PDFs
                  </p>
                </div>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Payment mode</label>
                  <select className="console-input" value={form.paymentMode} onChange={setField("paymentMode")}>
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Bill / receipt number</label>
                  <input className="console-input" value={form.billNumber} onChange={setField("billNumber")} placeholder="e.g. INV-2026-104" />
                </div>
                <div>
                  <label className={labelCls}>PhonePe / payment txn ID</label>
                  <input className="console-input font-mono" value={form.transactionId} onChange={setField("transactionId")} placeholder="e.g. OM261213143109..." />
                </div>
                <div>
                  <label className={labelCls}>UTR / bank ref</label>
                  <input className="console-input font-mono" value={form.utrNumber} onChange={setField("utrNumber")} placeholder="e.g. 634745503881" />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Notes / payment proof text</label>
                  <textarea className="console-input" rows={2} value={form.proofText} onChange={setField("proofText")} placeholder="e.g. Paid via society stall QR, screenshot confirmed on WhatsApp by Pranay" />
                </div>
              </div>

              {/* Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  addFiles(e.dataTransfer.files);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                  isDragging
                    ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                    : "border-[var(--border-strong)] bg-[var(--bg-surface-2)] hover:border-[var(--accent)]"
                }`}
              >
                <FiUploadCloud size={24} className="text-[var(--accent)]" />
                <p className="mt-2 text-[13px] font-semibold text-[var(--text-primary)]">
                  Tap or drag payment proof images / PDFs here
                </p>
                <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                  Up to {MAX_FILES} files · JPG, PNG, WebP, or PDF (max 10 MB each) · Stored securely in Firebase Storage
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    addFiles(e.target.files);
                    e.target.value = "";
                  }}
                />
              </div>

              {/* Queued Files */}
              {queuedFiles.length > 0 && (
                <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {queuedFiles.map((f) => (
                    <div key={f.id} className="group relative overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2">
                      {f.isPdf ? (
                        <div
                          className="flex h-20 flex-col items-center justify-center rounded-lg"
                          style={{
                            backgroundColor: "var(--sem-rose-bg)",
                            color: "var(--sem-rose-fg)",
                          }}
                        >
                          <FiFileText size={22} />
                          <span className="mt-1 text-[10px] font-bold uppercase">PDF</span>
                        </div>
                      ) : (
                        <img src={f.previewUrl} alt={f.name} className="h-20 w-full rounded-lg object-cover" />
                      )}
                      <p className="mt-1.5 truncate text-[11px] font-medium text-[var(--text-secondary)]" title={f.name}>
                        {f.name}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFile(f.id);
                        }}
                        aria-label={`Remove ${f.name}`}
                        className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-black/75 text-white transition-colors hover:bg-rose-600"
                      >
                        <FiTrash2 size={11} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Right 5 cols: Sticky Live Summary & Submit Card */}
          <div className="lg:col-span-5">
            <div className="console-card sticky top-16 space-y-4 p-5">
              <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-3">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--text-muted)]">
                    Activation preview
                  </p>
                  <h3 className="font-display text-[17px] font-semibold tracking-tight text-[var(--text-primary)]">
                    {form.planLabel || "Subscription plan"}
                  </h3>
                </div>
                <StatusPill tone="emerald" label="App + Web" size="xs" />
              </div>

              <div className="space-y-2.5 text-[12.5px]">
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--text-muted)]">Customer</span>
                  <span className="text-right font-semibold text-[var(--text-primary)]">{form.fullName || "—"}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--text-muted)]">Mobile</span>
                  <span className="tabular font-medium text-[var(--text-primary)]">
                    {cleanPhoneDigits(form.phone) ? `+91 ${cleanPhoneDigits(form.phone)}` : "—"}
                  </span>
                </div>
                {form.email && (
                  <div className="flex justify-between gap-3">
                    <span className="text-[var(--text-muted)]">Email</span>
                    <span className="truncate text-right text-[var(--text-secondary)]">{form.email}</span>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--text-muted)]">Plan # / ID</span>
                  <span className="truncate text-right font-mono text-[11.5px] text-[var(--text-secondary)]">
                    {form.planNumber ? `#${form.planNumber} · ` : ""}{form.planId || "custom"}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--text-muted)]">Includes</span>
                  <span className="text-right font-semibold text-[var(--text-primary)]">
                    {formatPlanPerks({ kind: form.kind, kg: form.kg, kgService: form.kgService, pieces: previewPieces })}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--text-muted)]">Pickups</span>
                  <span className="text-right font-medium text-[var(--text-secondary)]">{formatPickups(previewPickups)}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-[var(--text-muted)]">Validity</span>
                  <span className="tabular text-right font-medium text-[var(--text-secondary)]">
                    {fmtDate(startDateObj)} → {fmtDate(expiryDateObj)} ({validityNum}d)
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--text-muted)]">
                    Amount paid
                  </span>
                  <div className="flex items-baseline gap-2">
                    {origNum > (Number.isFinite(paidNum) ? paidNum : 0) && (
                      <span className="tabular text-[12px] text-[var(--text-subtle)] line-through">{inr(origNum)}</span>
                    )}
                    <span className="tabular font-display text-[22px] font-bold text-[var(--text-primary)]">
                      {Number.isFinite(paidNum) ? inr(paidNum) : "—"}
                    </span>
                  </div>
                </div>
                {savingsAmt > 0 && (
                  <p className="tabular mt-1 text-right text-[11.5px] font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                    Discount: {inr(savingsAmt)} ({savingsPct}% off)
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-[12px]">
                <p className="font-semibold text-[var(--text-primary)]">
                  {hasProof ? `Proof attached: ${form.paymentMode}` : `Payment mode: ${form.paymentMode} (no proof added yet)`}
                </p>
                <p
                  className="mt-0.5"
                  style={{ color: hasProof ? "var(--sem-emerald-fg)" : "var(--sem-amber-fg)" }}
                >
                  {hasProof
                    ? [
                        form.billNumber && `Bill #${form.billNumber}`,
                        form.transactionId && `Txn ${form.transactionId}`,
                        form.utrNumber && `UTR ${form.utrNumber}`,
                        form.proofText && "Note added",
                        queuedFiles.length > 0 && `${queuedFiles.length} file(s)`,
                      ]
                        .filter(Boolean)
                        .join(" · ")
                    : "Add a bill #, transaction ID, UTR, note, or upload a proof file."}
                </p>
              </div>

              {formError && (
                <div
                  className="flex items-start gap-2 rounded-xl border p-3 text-[12px] font-semibold"
                  style={{
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }}
                >
                  <FiAlertCircle size={15} className="mt-0.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="console-btn-primary w-full py-2.5 text-[13px]"
              >
                <FiShield size={14} /> Review &amp; Activate Subscription
              </button>
              <p className="text-center text-[11px] text-[var(--text-subtle)]">
                Writes canonical subscription fields so it shows live on Andes App &amp; Website immediately.
              </p>
            </div>
          </div>
        </form>
      )}

      {/* Activation & Proofs History */}
      <section className="console-card space-y-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
              Activation &amp; payment proof history
            </h2>
            <p className="tabular text-[12px] text-[var(--text-muted)]">
              {history ? `${filteredHistory.length} of ${history.length} records` : "Loading audit log…"}
            </p>
          </div>
          {canExport && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!filteredHistory.length}
                onClick={() => downloadCsvFile(`manual_subscriptions_${Date.now()}.csv`, exportHistoryRows())}
                className="console-btn-secondary px-3 py-1.5 text-[12px]"
              >
                <FiDownload size={13} /> CSV
              </button>
              <button
                type="button"
                disabled={!filteredHistory.length}
                onClick={() =>
                  downloadExcelFile(`manual_subscriptions_${Date.now()}.xlsx`, [
                    { name: "Activations", rows: exportHistoryRows() },
                  ])
                }
                className="console-btn-secondary px-3 py-1.5 text-[12px]"
              >
                <FiDownload size={13} /> Excel
              </button>
            </div>
          )}
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <FiSearch size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search name, phone, plan, bill #, txn ID, UTR, or society…"
              className="console-input pl-9 pr-8 text-[12px]"
            />
            {historySearch && (
              <button
                type="button"
                onClick={() => setHistorySearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-subtle)] hover:text-[var(--text-primary)]"
              >
                <FiX size={13} />
              </button>
            )}
          </div>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="console-input w-auto text-[12px]"
          >
            <option value="all">All sources</option>
            <option value="admin_portal">Admin portal</option>
            <option value="excel_bulk_import">Excel import</option>
          </select>
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
            className="console-input w-auto text-[12px]"
          >
            <option value="all">All payment modes</option>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>

        {historyError && (
          <p
            className="rounded-xl border p-3 text-[12px] font-semibold"
            style={{
              backgroundColor: "var(--sem-rose-bg)",
              borderColor: "var(--sem-rose-bd)",
              color: "var(--sem-rose-fg)",
            }}
          >
            {historyError}
          </p>
        )}

        {history === null ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[12.5px] font-medium text-[var(--text-muted)]">
            <FiRefreshCw className="animate-spin" /> Loading activation records…
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="py-8 text-center text-[12.5px] text-[var(--text-muted)]">
            No manual activations match your filters.
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="console-table-wrap hidden rounded-xl border border-[var(--border-hairline)] md:block">
              <table className="console-table min-w-[920px] text-[12px]">
                <thead>
                  <tr>
                    <th>When / Source</th>
                    <th>Customer</th>
                    <th>Plan &amp; Amount</th>
                    <th>Validity</th>
                    <th>Payment Proof</th>
                    <th>Activated By</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredHistory.map((h) => (
                    <tr key={h.id}>
                      <td className="whitespace-nowrap align-top">
                        <div className="tabular font-medium text-[var(--text-primary)]">{fmtDateTime(h.activatedAt)}</div>
                        <div className="mt-1">
                          <StatusPill
                            tone={h.source === "excel_bulk_import" ? "violet" : "emerald"}
                            label={h.source === "excel_bulk_import" ? "Excel Import" : "Admin Portal"}
                            size="xs"
                          />
                        </div>
                      </td>
                      <td className="align-top">
                        <div className="font-semibold text-[var(--text-primary)]">{h.customerName}</div>
                        <div className="tabular text-[var(--text-secondary)]">{h.phone}</div>
                        {h.email && <div className="text-[11px] text-[var(--text-muted)]">{h.email}</div>}
                        {(h.society || h.address) && (
                          <div className="mt-0.5 max-w-[200px] truncate text-[10.5px] text-[var(--text-subtle)]" title={[h.society, h.address].filter(Boolean).join(", ")}>
                            {[h.society, h.address].filter(Boolean).join(" · ")}
                          </div>
                        )}
                      </td>
                      <td className="align-top">
                        <div className="font-semibold text-[var(--text-primary)]">{h.planLabel || h.planId}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{formatPlanPerks(h)}</div>
                        <div className="mt-0.5 flex items-baseline gap-1.5">
                          <span className="tabular font-bold" style={{ color: "var(--sem-emerald-fg)" }}>
                            {inr(h.discountedAmount)}
                          </span>
                          {Number(h.originalPrice) > Number(h.discountedAmount) && (
                            <span className="tabular text-[10.5px] text-[var(--text-subtle)] line-through">
                              {inr(h.originalPrice)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="tabular whitespace-nowrap align-top text-[var(--text-secondary)]">
                        <div>Start: <b className="text-[var(--text-primary)]">{fmtDate(h.startDate)}</b></div>
                        <div>End: <b className="text-[var(--text-primary)]">{fmtDate(h.expiryDate)}</b></div>
                      </td>
                      <td className="align-top">
                        <span className="inline-block rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--text-secondary)]">
                          {h.paymentMode || "Manual"}
                        </span>
                        {h.billNumber && (
                          <div className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                            Bill: <b className="text-[var(--text-primary)]">{h.billNumber}</b>
                          </div>
                        )}
                        {h.transactionId && (
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[10.5px] text-[var(--text-muted)]">
                            <span className="max-w-[140px] truncate" title={h.transactionId}>{h.transactionId}</span>
                            <button
                              type="button"
                              onClick={() => copyText(h.transactionId, `${h.id}_tx`)}
                              className="text-[var(--text-subtle)] hover:text-[var(--text-primary)]"
                              title="Copy Txn ID"
                            >
                              {copiedId === `${h.id}_tx` ? (
                                <FiCheckCircle size={11} style={{ color: "var(--sem-emerald-fg)" }} />
                              ) : (
                                <FiCopy size={11} />
                              )}
                            </button>
                          </div>
                        )}
                        {h.utrNumber && <div className="font-mono text-[10.5px] text-[var(--text-muted)]">UTR: {h.utrNumber}</div>}
                        {h.proofText && <div className="mt-0.5 max-w-[200px] text-[10.5px] text-[var(--text-muted)]">{h.proofText}</div>}
                        {Array.isArray(h.proofFiles) && h.proofFiles.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {h.proofFiles.map((pf, idx) => {
                              const isPdf = pf.contentType === "application/pdf" || /\.pdf$/i.test(pf.name || "");
                              return (
                                <button
                                  key={`${h.id}_pf_${idx}`}
                                  type="button"
                                  onClick={() => setPreviewProof({ url: pf.url, name: pf.name || `Proof ${idx + 1}`, isPdf })}
                                  className="inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10.5px] font-semibold transition-opacity hover:opacity-85"
                                  style={{
                                    backgroundColor: "var(--accent-soft)",
                                    borderColor: "var(--accent-border)",
                                    color: "var(--accent-ink)",
                                  }}
                                >
                                  {isPdf ? <FiFileText size={11} /> : <FiImage size={11} />}
                                  Proof {idx + 1}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="align-top text-[11.5px] text-[var(--text-secondary)]">
                        <div className="font-semibold text-[var(--text-primary)]">{h.activatedByName || h.activatedByEmail || "—"}</div>
                        {h.overwrittenPrevious && (
                          <div className="mt-1">
                            <StatusPill tone="amber" label="Replaced active" size="xs" />
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {filteredHistory.map((h) => (
                <div key={h.id} className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5 text-[12px]">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[13.5px] font-semibold text-[var(--text-primary)]">{h.customerName}</p>
                      <p className="tabular text-[var(--text-secondary)]">{h.phone}</p>
                    </div>
                    <StatusPill
                      tone={h.source === "excel_bulk_import" ? "violet" : "emerald"}
                      label={h.source === "excel_bulk_import" ? "Excel" : "Portal"}
                      size="xs"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2">
                    <span className="font-semibold text-[var(--text-primary)]">{h.planLabel || h.planId}</span>
                    <span className="tabular font-bold" style={{ color: "var(--sem-emerald-fg)" }}>{inr(h.discountedAmount)}</span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {fmtDate(h.startDate)} → {fmtDate(h.expiryDate)} · {h.paymentMode}
                    {h.transactionId ? ` · ${h.transactionId}` : ""}
                  </p>
                  {Array.isArray(h.proofFiles) && h.proofFiles.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {h.proofFiles.map((pf, idx) => {
                        const isPdf = pf.contentType === "application/pdf" || /\.pdf$/i.test(pf.name || "");
                        return (
                          <button
                            key={`${h.id}_mpf_${idx}`}
                            type="button"
                            onClick={() => setPreviewProof({ url: pf.url, name: pf.name || `Proof ${idx + 1}`, isPdf })}
                            className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent-border)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            {isPdf ? <FiFileText size={12} /> : <FiImage size={12} />}
                            View proof {idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* Confirmation Modal */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
        >
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-lg)]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-[16px] font-bold text-[var(--text-primary)]">
                  Confirm subscription activation
                </h3>
                <p className="text-[12px] text-[var(--text-muted)]">Live immediately across Andes App &amp; Website</p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
              >
                <FiX size={18} />
              </button>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-3.5 text-[12px]">
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Customer</span>
                <span className="font-semibold text-[var(--text-primary)]">{form.fullName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Phone</span>
                <span className="tabular font-semibold text-[var(--text-primary)]">+91 {cleanPhoneDigits(form.phone)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Account</span>
                <span className="font-medium text-[var(--text-secondary)]">
                  {matchedCustomer ? `Existing (${matchedCustomer.uid.slice(0, 8)}…)` : "Lookup / auto-create"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Plan</span>
                <span className="font-semibold text-[var(--text-primary)]">{form.planLabel || form.planId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Paid</span>
                <span className="tabular font-bold" style={{ color: "var(--sem-emerald-fg)" }}>
                  {inr(paidNum)} {origNum > paidNum ? `(was ${inr(origNum)})` : ""}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Validity</span>
                <span className="tabular font-medium text-[var(--text-secondary)]">
                  {fmtDate(startDateObj)} → {fmtDate(expiryDateObj)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--text-muted)]">Proof files</span>
                <span className="font-medium text-[var(--text-secondary)]">{queuedFiles.length} file(s) · {form.paymentMode}</span>
              </div>
            </div>

            {matchedCustomer?.subscription?.active && (
              <label
                className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-[12px] font-medium"
                style={{
                  backgroundColor: "var(--sem-amber-bg)",
                  borderColor: "var(--sem-amber-bd)",
                  color: "var(--sem-amber-fg)",
                }}
              >
                <input
                  type="checkbox"
                  checked={overwriteAck}
                  onChange={(e) => setOverwriteAck(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I understand this customer already has an active plan (
                  {matchedCustomer.subscription.planLabel || matchedCustomer.subscription.planId} until{" "}
                  {fmtDate(matchedCustomer.subscription.expiryMs)}) and want to replace it.
                </span>
              </label>
            )}

            {formError && (
              <p className="mt-3 text-[12px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>
                {formError}
              </p>
            )}
            {uploadStatus && (
              <p className="mt-3 text-[12px] font-semibold" style={{ color: "var(--accent-ink)" }}>
                {uploadStatus}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
                className="console-btn-secondary"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || (matchedCustomer?.subscription?.active && !overwriteAck)}
                onClick={executeActivation}
                className="console-btn-primary"
              >
                {submitting ? <FiRefreshCw className="animate-spin" size={13} /> : <FiCheckCircle size={13} />}
                {submitting ? "Activating…" : "Activate Now"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Proof Preview Lightbox */}
      {previewProof && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center p-4 backdrop-blur-[3px]"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => setPreviewProof(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-lg)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
              <p className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">{previewProof.name}</p>
              <div className="flex items-center gap-2">
                <a
                  href={previewProof.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                >
                  <FiExternalLink size={12} /> Open
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewProof(null)}
                  className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
                >
                  <FiX size={18} />
                </button>
              </div>
            </div>
            <div className="flex flex-1 items-center justify-center overflow-auto bg-[var(--bg-surface-2)] p-3">
              {previewProof.isPdf ? (
                <iframe src={previewProof.url} title={previewProof.name} className="h-[72vh] w-full rounded-lg bg-white" />
              ) : (
                <img src={previewProof.url} alt={previewProof.name} className="max-h-[75vh] rounded-lg object-contain" />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
