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

const SUBS_CACHE_KEY = "andes_b2b_subscribers_cache_v1";
const PAYMENT_MODES = ["PhonePe", "UPI", "Cash", "Bank Transfer", "Card", "Other"];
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
      originalPrice: String(p.originalPrice || p.price || ""),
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

  const inputCls =
    "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/15";
  const labelCls = "mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-500";

  return (
    <div className="space-y-6 pb-16 lg:pb-6">
      {/* Success Banner */}
      {successInfo && (
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950 shadow-sm">
          <div className="flex items-start gap-3">
            <FiCheckCircle className="mt-0.5 shrink-0 text-emerald-600" size={20} />
            <div className="space-y-0.5 text-sm">
              <p className="font-extrabold">
                Subscription activated for {successInfo.name} ({successInfo.phone})
              </p>
              <p className="text-xs text-emerald-800">
                <b>{successInfo.planLabel}</b> is now live across both the Andes App and Website until{" "}
                <b>{fmtDate(successInfo.expiryDate)}</b>.
                {successInfo.wasNewAccount ? " A new unified customer account was created automatically." : ""}
                {successInfo.proofCount > 0 ? ` ${successInfo.proofCount} proof file(s) saved.` : ""}
              </p>
              <p className="font-mono text-[11px] text-emerald-700">
                UID: {successInfo.uid} · Ref: {successInfo.activationId}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSuccessInfo(null)}
            className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100"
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
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
                    <FiUser size={16} />
                  </span>
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">1. Customer details</h2>
                    <p className="text-xs text-slate-500">Search an existing user or enter a new customer to create their account</p>
                  </div>
                </div>
                {matchedCustomer && (
                  <button
                    type="button"
                    onClick={clearMatchedCustomer}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-600 hover:bg-slate-50"
                  >
                    <FiX size={12} /> Clear match
                  </button>
                )}
              </div>

              {/* Search Bar */}
              <div className="relative mt-4">
                <FiSearch className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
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
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-10 pr-24 text-sm outline-none transition focus:border-emerald-500 focus:bg-white focus:ring-2 focus:ring-emerald-500/15"
                />
                <button
                  type="button"
                  onClick={() => runLookup(lookupQuery)}
                  disabled={lookupLoading}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {lookupLoading ? "Searching…" : "Find"}
                </button>
              </div>

              {lookupError && <p className="mt-2 text-xs font-semibold text-red-600">{lookupError}</p>}

              {/* Lookup Results */}
              {Array.isArray(lookupResults) && (
                <div className="mt-2 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
                  {lookupResults.length === 0 ? (
                    <div className="flex items-center justify-between gap-2 px-3.5 py-3 text-xs text-slate-500">
                      <span className="inline-flex items-center gap-2">
                        <FiUserPlus className="text-emerald-600" /> No existing account found. Enter details below to auto-create one.
                      </span>
                      <button type="button" onClick={() => setLookupResults(null)} className="text-slate-400 hover:text-slate-700">
                        <FiX size={14} />
                      </button>
                    </div>
                  ) : (
                    <div className="max-h-60 divide-y divide-slate-100 overflow-y-auto">
                      {lookupResults.map((c) => (
                        <button
                          key={c.uid}
                          type="button"
                          onClick={() => selectCustomer(c)}
                          className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-emerald-50/60"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-bold text-slate-900">
                              {c.name || "(no name)"}{" "}
                              <span className="font-normal text-slate-500">{c.phone}</span>
                            </p>
                            <p className="truncate text-[11px] text-slate-500">
                              {[c.email, c.society, c.uid].filter(Boolean).join(" · ")}
                            </p>
                          </div>
                          {c.subscription?.active ? (
                            <span className="shrink-0 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black uppercase text-emerald-800">
                              Active
                            </span>
                          ) : c.subscription?.expired ? (
                            <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black uppercase text-amber-800">
                              Expired
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold uppercase text-slate-500">
                              No plan
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Matched Status Pill */}
              {matchedCustomer ? (
                <div
                  className={`mt-3 rounded-xl border p-3 text-xs ${
                    matchedCustomer.subscription?.active
                      ? "border-amber-300 bg-amber-50 text-amber-950"
                      : "border-emerald-200 bg-emerald-50/70 text-emerald-950"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-bold">
                      Matched existing account: {matchedCustomer.name || matchedCustomer.phone}
                    </span>
                    <span className="font-mono text-[10px] opacity-80">{matchedCustomer.uid}</span>
                  </div>
                  {matchedCustomer.subscription?.active && (
                    <p className="mt-1 flex items-center gap-1.5 font-semibold text-amber-900">
                      <FiAlertTriangle size={13} className="shrink-0" />
                      Already has active plan ({matchedCustomer.subscription.planLabel || matchedCustomer.subscription.planId || "Active"}) until{" "}
                      {fmtDate(matchedCustomer.subscription.expiryMs)}.
                    </p>
                  )}
                </div>
              ) : (
                cleanPhoneDigits(form.phone).length === 10 && (
                  <p className="mt-3 flex items-center gap-1.5 text-xs font-medium text-slate-500">
                    <FiUserPlus size={13} className="text-emerald-600" />
                    If +91{cleanPhoneDigits(form.phone)} is not registered yet, a unified account will be created automatically.
                  </p>
                )
              )}

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Full name *</label>
                  <input className={inputCls} value={form.fullName} onChange={setField("fullName")} placeholder="e.g. Rohan Kulkarni" required />
                </div>
                <div>
                  <label className={labelCls}>Phone number (+91) *</label>
                  <div className="flex">
                    <span className="inline-flex items-center rounded-l-xl border border-r-0 border-slate-200 bg-slate-50 px-3 text-sm font-bold text-slate-600">
                      +91
                    </span>
                    <input
                      className={`${inputCls} rounded-l-none`}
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
                  <input className={inputCls} type="email" value={form.email} onChange={setField("email")} placeholder="customer@example.com" />
                </div>
                <div>
                  <label className={labelCls}>Society / Flat</label>
                  <input className={inputCls} value={form.society} onChange={setField("society")} placeholder="e.g. Pebbles 2, B-404" />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Full address</label>
                  <textarea className={inputCls} rows={2} value={form.address} onChange={setField("address")} placeholder="Flat, wing, society, landmark, area, Pune" />
                </div>
              </div>
            </section>

            {/* 2. Plan & Pricing */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <span className="grid h-8 w-8 place-items-center rounded-xl bg-blue-50 text-blue-700">
                    <FiCalendar size={16} />
                  </span>
                  <div>
                    <h2 className="text-base font-extrabold text-slate-900">2. Plan & pricing</h2>
                    <p className="text-xs text-slate-500">Choose a live/society plan or define custom perks</p>
                  </div>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-600">
                  <input
                    type="checkbox"
                    checked={includeArchived}
                    onChange={(e) => setIncludeArchived(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  Include archived / stall plans
                </label>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label className={labelCls}>Select plan</label>
                  <select
                    className={inputCls}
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
                      const items = planOptions.filter((p) => p._group === grp);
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
                  <input className={inputCls} value={form.planNumber} onChange={setField("planNumber")} placeholder="e.g. #2 or NANDED999" />
                </div>
                <div>
                  <label className={labelCls}>Plan name</label>
                  <input className={inputCls} value={form.planLabel} onChange={setField("planLabel")} placeholder="e.g. ANDES PASS" />
                </div>
                <div>
                  <label className={labelCls}>Original price (₹)</label>
                  <input className={inputCls} type="number" min="0" step="0.01" value={form.originalPrice} onChange={setField("originalPrice")} placeholder="e.g. 1499" />
                </div>
                <div>
                  <label className={labelCls}>Discounted / paid amount (₹) *</label>
                  <input className={inputCls} type="number" min="0" step="0.01" value={form.discountedAmount} onChange={setField("discountedAmount")} placeholder="e.g. 499" required />
                  {savingsAmt > 0 && (
                    <span className="mt-1 inline-block text-[11px] font-bold text-emerald-700">
                      Saving {inr(savingsAmt)} ({savingsPct}% off)
                    </span>
                  )}
                </div>
                <div>
                  <label className={labelCls}>Start date</label>
                  <input className={inputCls} type="date" value={form.startDate} onChange={setField("startDate")} />
                </div>
                <div>
                  <label className={labelCls}>Validity (days)</label>
                  <input className={inputCls} type="number" min="1" max="365" value={form.validityDays} onChange={setField("validityDays")} />
                  <span className="mt-1 block text-[11px] text-slate-500">
                    Expires: <b className="text-slate-700">{fmtDate(expiryDateObj)}</b>
                  </span>
                </div>
                <div>
                  <label className={labelCls}>Coupon code (optional)</label>
                  <input className={`${inputCls} uppercase`} value={form.couponCode} onChange={(e) => setForm((prev) => ({ ...prev, couponCode: e.target.value.toUpperCase() }))} placeholder="e.g. NANDED999" />
                </div>
                <div>
                  <label className={labelCls}>Plan subtitle (optional)</label>
                  <input className={inputCls} value={form.planSubtitle} onChange={setField("planSubtitle")} placeholder="e.g. Society stall activation" />
                </div>
              </div>

              {/* Perks Editor (Editable in Custom mode, read-only summary otherwise) */}
              {form.planId === "custom" ? (
                <div className="mt-4 space-y-3 rounded-xl border border-blue-200 bg-blue-50/40 p-4">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-blue-800">Custom plan perks</p>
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
                        className={`rounded-xl border px-3 py-2 text-xs font-bold ${
                          form.kind === val ? "border-blue-600 bg-blue-600 text-white" : "border-slate-200 bg-white text-slate-700"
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
                        <input className={inputCls} type="number" min="0" step="0.5" value={form.kg} onChange={setField("kg")} placeholder="e.g. 10" />
                      </div>
                      <div>
                        <label className={labelCls}>Kg service</label>
                        <select className={inputCls} value={form.kgService} onChange={setField("kgService")}>
                          <option value="wash_iron">Wash & Iron</option>
                          <option value="wash_fold">Wash & Fold</option>
                        </select>
                      </div>
                    </div>
                  )}
                  {form.kind !== "kg" && form.kind !== "perks" && (
                    <div className="grid grid-cols-3 gap-2.5">
                      {PIECE_KEYS.map((pk) => (
                        <div key={pk.key}>
                          <label className={labelCls}>{pk.label}</label>
                          <input className={inputCls} type="number" min="0" max="200" value={form[pk.key]} onChange={setField(pk.key)} placeholder="0" />
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className={labelCls}>Pickups</label>
                      <input className={inputCls} type="number" min="0" max="60" value={form.pickupCount} onChange={setField("pickupCount")} placeholder="0 = unlimited" />
                    </div>
                    <div>
                      <label className={labelCls}>Per</label>
                      <select className={inputCls} value={form.pickupPer} onChange={setField("pickupPer")}>
                        <option value="month">Month</option>
                        <option value="week">Week</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Total cap</label>
                      <input className={inputCls} type="number" min="0" max="60" value={form.pickupTotal} onChange={setField("pickupTotal")} placeholder="Optional" />
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <span className="font-bold text-slate-700">Includes:</span>
                  <span className="rounded-lg bg-white px-2 py-0.5 font-bold text-slate-900 shadow-2xs">
                    {formatPlanPerks(selectedPlanObj || { kind: form.kind, kg: form.kg, kgService: form.kgService, pieces: previewPieces })}
                  </span>
                  <span className="rounded-lg bg-white px-2 py-0.5 font-semibold text-slate-600 shadow-2xs">
                    {formatPickups(previewPickups)}
                  </span>
                  {selectedPlanObj?.walletCashbackPercent > 0 && (
                    <span className="rounded-lg bg-emerald-100 px-2 py-0.5 font-bold text-emerald-800">
                      {selectedPlanObj.walletCashbackPercent}% cashback
                    </span>
                  )}
                </div>
              )}
            </section>

            {/* 3. Proof of Payment */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <span className="grid h-8 w-8 place-items-center rounded-xl bg-amber-50 text-amber-700">
                  <FiPaperclip size={16} />
                </span>
                <div>
                  <h2 className="text-base font-extrabold text-slate-900">3. Proof of payment *</h2>
                  <p className="text-xs text-slate-500">Enter a bill number, transaction ID, UTR, note, or upload images/PDFs</p>
                </div>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls}>Payment mode</label>
                  <select className={inputCls} value={form.paymentMode} onChange={setField("paymentMode")}>
                    {PAYMENT_MODES.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Bill / receipt number</label>
                  <input className={inputCls} value={form.billNumber} onChange={setField("billNumber")} placeholder="e.g. INV-2026-104" />
                </div>
                <div>
                  <label className={labelCls}>PhonePe / payment txn ID</label>
                  <input className={inputCls} value={form.transactionId} onChange={setField("transactionId")} placeholder="e.g. OM261213143109..." />
                </div>
                <div>
                  <label className={labelCls}>UTR / bank ref</label>
                  <input className={inputCls} value={form.utrNumber} onChange={setField("utrNumber")} placeholder="e.g. 634745503881" />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Notes / payment proof text</label>
                  <textarea className={inputCls} rows={2} value={form.proofText} onChange={setField("proofText")} placeholder="e.g. Paid via society stall QR, screenshot confirmed on WhatsApp by Pranay" />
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
                className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed p-5 text-center transition ${
                  isDragging
                    ? "border-emerald-500 bg-emerald-50"
                    : "border-slate-300 bg-slate-50/70 hover:border-emerald-400 hover:bg-emerald-50/30"
                }`}
              >
                <FiUploadCloud size={26} className="text-emerald-600" />
                <p className="mt-2 text-sm font-bold text-slate-800">
                  Tap or drag payment proof images / PDFs here
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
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
                    <div key={f.id} className="group relative overflow-hidden rounded-xl border border-slate-200 bg-white p-2 shadow-2xs">
                      {f.isPdf ? (
                        <div className="flex h-20 flex-col items-center justify-center rounded-lg bg-red-50 text-red-700">
                          <FiFileText size={24} />
                          <span className="mt-1 text-[10px] font-bold uppercase">PDF</span>
                        </div>
                      ) : (
                        <img src={f.previewUrl} alt={f.name} className="h-20 w-full rounded-lg object-cover" />
                      )}
                      <p className="mt-1.5 truncate text-[11px] font-semibold text-slate-700" title={f.name}>
                        {f.name}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeFile(f.id);
                        }}
                        aria-label={`Remove ${f.name}`}
                        className="absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded-full bg-slate-900/80 text-white hover:bg-red-600"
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
            <div className="sticky top-24 space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-slate-400">Activation preview</p>
                  <h3 className="text-lg font-extrabold text-slate-900">{form.planLabel || "Subscription plan"}</h3>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-700">
                  <FiShield size={11} /> App + Web
                </span>
              </div>

              <div className="space-y-2.5 text-sm">
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Customer</span>
                  <span className="text-right font-bold text-slate-900">{form.fullName || "—"}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Mobile</span>
                  <span className="font-semibold text-slate-800">
                    {cleanPhoneDigits(form.phone) ? `+91 ${cleanPhoneDigits(form.phone)}` : "—"}
                  </span>
                </div>
                {form.email && (
                  <div className="flex justify-between gap-3">
                    <span className="text-slate-500">Email</span>
                    <span className="truncate text-right text-slate-700">{form.email}</span>
                  </div>
                )}
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Plan # / ID</span>
                  <span className="truncate text-right font-mono text-xs text-slate-600">
                    {form.planNumber ? `#${form.planNumber} · ` : ""}{form.planId || "custom"}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Includes</span>
                  <span className="text-right font-bold text-slate-900">
                    {formatPlanPerks({ kind: form.kind, kg: form.kg, kgService: form.kgService, pieces: previewPieces })}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Pickups</span>
                  <span className="text-right font-semibold text-slate-700">{formatPickups(previewPickups)}</span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-slate-500">Validity</span>
                  <span className="text-right font-semibold text-slate-700">
                    {fmtDate(startDateObj)} → {fmtDate(expiryDateObj)} ({validityNum}d)
                  </span>
                </div>
              </div>

              <div className="rounded-xl bg-slate-50 p-3.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500">Amount paid</span>
                  <div className="flex items-baseline gap-2">
                    {origNum > (Number.isFinite(paidNum) ? paidNum : 0) && (
                      <span className="text-xs text-slate-400 line-through">{inr(origNum)}</span>
                    )}
                    <span className="text-2xl font-black text-slate-900">
                      {Number.isFinite(paidNum) ? inr(paidNum) : "—"}
                    </span>
                  </div>
                </div>
                {savingsAmt > 0 && (
                  <p className="mt-1 text-right text-xs font-bold text-emerald-700">
                    Discount: {inr(savingsAmt)} ({savingsPct}% off)
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-slate-100 p-3 text-xs">
                <p className="font-bold text-slate-700">Proof attached: {form.paymentMode}</p>
                <p className={`mt-0.5 ${hasProof ? "text-emerald-700" : "text-amber-700"}`}>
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
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">
                  <FiAlertCircle size={15} className="mt-0.5 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-extrabold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
              >
                <FiCheckCircle size={16} /> Review & Activate Subscription
              </button>
              <p className="text-center text-[11px] text-slate-400">
                Writes canonical subscription fields so it shows live on Andes App & Website immediately.
              </p>
            </div>
          </div>
        </form>
      )}

      {/* Activation & Proofs History */}
      <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-extrabold text-slate-900">Activation & payment proof history</h2>
            <p className="text-xs text-slate-500">
              {history ? `${filteredHistory.length} of ${history.length} records` : "Loading audit log…"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <>
                <button
                  type="button"
                  disabled={!filteredHistory.length}
                  onClick={() => downloadCsvFile(`manual_subscriptions_${Date.now()}.csv`, exportHistoryRows())}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <FiDownload size={13} /> Excel
                </button>
              </>
            )}
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <FiSearch size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search name, phone, plan, bill #, txn ID, UTR, or society…"
              className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-8 text-xs font-medium outline-none focus:border-emerald-500"
            />
            {historySearch && (
              <button
                type="button"
                onClick={() => setHistorySearch("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              >
                <FiX size={13} />
              </button>
            )}
          </div>
          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
          >
            <option value="all">All sources</option>
            <option value="admin_portal">Admin portal</option>
            <option value="excel_bulk_import">Excel import</option>
          </select>
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700"
          >
            <option value="all">All payment modes</option>
            {PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>

        {historyError && (
          <p className="rounded-xl bg-red-50 p-3 text-xs font-semibold text-red-700">{historyError}</p>
        )}

        {history === null ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs font-semibold text-slate-500">
            <FiRefreshCw className="animate-spin" /> Loading activation records…
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">No manual activations match your filters.</div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5">When / Source</th>
                    <th className="px-3 py-2.5">Customer</th>
                    <th className="px-3 py-2.5">Plan & Amount</th>
                    <th className="px-3 py-2.5">Validity</th>
                    <th className="px-3 py-2.5">Payment Proof</th>
                    <th className="px-3 py-2.5">Activated By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 align-top">
                  {filteredHistory.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-3 text-slate-600">
                        <div className="font-semibold text-slate-800">{fmtDateTime(h.activatedAt)}</div>
                        <span
                          className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            h.source === "excel_bulk_import"
                              ? "bg-indigo-100 text-indigo-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {h.source === "excel_bulk_import" ? "Excel Import" : "Admin Portal"}
                        </span>
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-bold text-slate-900">{h.customerName}</div>
                        <div className="text-slate-600">{h.phone}</div>
                        {h.email && <div className="text-[11px] text-slate-400">{h.email}</div>}
                        {(h.society || h.address) && (
                          <div className="mt-0.5 max-w-[200px] truncate text-[10px] text-slate-400" title={[h.society, h.address].filter(Boolean).join(", ")}>
                            {[h.society, h.address].filter(Boolean).join(" · ")}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-bold text-slate-900">{h.planLabel || h.planId}</div>
                        <div className="text-[11px] text-slate-500">{formatPlanPerks(h)}</div>
                        <div className="mt-0.5 flex items-baseline gap-1.5">
                          <span className="font-black text-emerald-700">{inr(h.discountedAmount)}</span>
                          {Number(h.originalPrice) > Number(h.discountedAmount) && (
                            <span className="text-[10px] text-slate-400 line-through">{inr(h.originalPrice)}</span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-600">
                        <div>Start: <b>{fmtDate(h.startDate)}</b></div>
                        <div>End: <b>{fmtDate(h.expiryDate)}</b></div>
                      </td>
                      <td className="px-3 py-3">
                        <span className="inline-block rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                          {h.paymentMode || "Manual"}
                        </span>
                        {h.billNumber && <div className="mt-0.5 text-[11px] text-slate-700">Bill: <b>{h.billNumber}</b></div>}
                        {h.transactionId && (
                          <div className="mt-0.5 flex items-center gap-1 font-mono text-[10px] text-slate-600">
                            <span className="max-w-[140px] truncate" title={h.transactionId}>{h.transactionId}</span>
                            <button
                              type="button"
                              onClick={() => copyText(h.transactionId, `${h.id}_tx`)}
                              className="text-slate-400 hover:text-slate-700"
                              title="Copy Txn ID"
                            >
                              {copiedId === `${h.id}_tx` ? <FiCheckCircle size={11} className="text-emerald-600" /> : <FiCopy size={11} />}
                            </button>
                          </div>
                        )}
                        {h.utrNumber && <div className="font-mono text-[10px] text-slate-500">UTR: {h.utrNumber}</div>}
                        {h.proofText && <div className="mt-0.5 max-w-[200px] text-[10px] text-slate-500">{h.proofText}</div>}
                        {Array.isArray(h.proofFiles) && h.proofFiles.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {h.proofFiles.map((pf, idx) => {
                              const isPdf = pf.contentType === "application/pdf" || /\.pdf$/i.test(pf.name || "");
                              return (
                                <button
                                  key={`${h.id}_pf_${idx}`}
                                  type="button"
                                  onClick={() => setPreviewProof({ url: pf.url, name: pf.name || `Proof ${idx + 1}`, isPdf })}
                                  className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 hover:bg-blue-100"
                                >
                                  {isPdf ? <FiFileText size={11} /> : <FiImage size={11} />}
                                  Proof {idx + 1}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-[11px] text-slate-600">
                        <div className="font-semibold text-slate-800">{h.activatedByName || h.activatedByEmail || "—"}</div>
                        {h.overwrittenPrevious && (
                          <span className="mt-0.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-amber-800">
                            Replaced active
                          </span>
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
                <div key={h.id} className="space-y-2 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-extrabold text-slate-900">{h.customerName}</p>
                      <p className="text-slate-600">{h.phone}</p>
                    </div>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                        h.source === "excel_bulk_import"
                          ? "bg-indigo-100 text-indigo-800"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      {h.source === "excel_bulk_import" ? "Excel" : "Portal"}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 border-t border-slate-200/70 pt-2">
                    <span className="font-bold text-slate-800">{h.planLabel || h.planId}</span>
                    <span className="font-black text-emerald-700">{inr(h.discountedAmount)}</span>
                  </div>
                  <p className="text-[11px] text-slate-500">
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
                            className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-bold text-blue-700"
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
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[1px]">
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-lg font-extrabold text-slate-900">Confirm subscription activation</h3>
                <p className="text-xs text-slate-500">Live immediately across Andes App & Website</p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
              >
                <FiX size={18} />
              </button>
            </div>

            <div className="mt-4 space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Customer</span>
                <span className="font-bold text-slate-900">{form.fullName}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Phone</span>
                <span className="font-bold text-slate-900">+91 {cleanPhoneDigits(form.phone)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Account</span>
                <span className="font-semibold text-slate-700">
                  {matchedCustomer ? `Existing (${matchedCustomer.uid.slice(0, 8)}…)` : "Lookup / auto-create"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Plan</span>
                <span className="font-bold text-slate-900">{form.planLabel || form.planId}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Paid</span>
                <span className="font-black text-emerald-700">
                  {inr(paidNum)} {origNum > paidNum ? `(was ${inr(origNum)})` : ""}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Validity</span>
                <span className="font-semibold text-slate-700">
                  {fmtDate(startDateObj)} → {fmtDate(expiryDateObj)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Proof files</span>
                <span className="font-semibold text-slate-700">{queuedFiles.length} file(s) · {form.paymentMode}</span>
              </div>
            </div>

            {matchedCustomer?.subscription?.active && (
              <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs font-semibold text-amber-950">
                <input
                  type="checkbox"
                  checked={overwriteAck}
                  onChange={(e) => setOverwriteAck(e.target.checked)}
                  className="mt-0.5 rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                />
                <span>
                  I understand this customer already has an active plan (
                  {matchedCustomer.subscription.planLabel || matchedCustomer.subscription.planId} until{" "}
                  {fmtDate(matchedCustomer.subscription.expiryMs)}) and want to replace it.
                </span>
              </label>
            )}

            {formError && <p className="mt-3 text-xs font-bold text-red-600">{formError}</p>}
            {uploadStatus && <p className="mt-3 text-xs font-semibold text-blue-700">{uploadStatus}</p>}

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setConfirmOpen(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={submitting || (matchedCustomer?.subscription?.active && !overwriteAck)}
                onClick={executeActivation}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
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
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4"
          onClick={() => setPreviewProof(null)}
        >
          <div
            className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
              <p className="truncate text-sm font-bold text-slate-900">{previewProof.name}</p>
              <div className="flex items-center gap-2">
                <a
                  href={previewProof.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-50"
                >
                  <FiExternalLink size={12} /> Open
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewProof(null)}
                  className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"
                >
                  <FiX size={18} />
                </button>
              </div>
            </div>
            <div className="flex flex-1 items-center justify-center overflow-auto bg-slate-100 p-3">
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
