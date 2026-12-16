import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  FiMenu,
  FiUpload,
  FiUsers,
  FiSave,
  FiCheck,
  FiAlertCircle,
  FiX,
  FiDatabase,
  FiEdit2,
  FiPlus,
  FiTrash2,
  FiActivity,
  FiCalendar,
  FiArrowRight,
  FiTarget,
} from "react-icons/fi";
import readXlsxFile from "read-excel-file/browser";
import { collection, getDocs, writeBatch, doc, getDoc, setDoc, Timestamp, query, orderBy } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";
import AdminSidebar from "../components/Layout/AdminSidebar";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import { useHostelAuth } from "../context/HostelAuthContext";
import { db, auth } from "../firebase";
import {
  saveMetaAdsDailyReport,
  deleteMetaAdsDailyReport,
  subscribeMetaAdsDailyReports,
} from "../api/customerAcquisitionApi";

// ─── Constants ───────────────────────────────────────────────────────────────
const COLLECTION        = "meta_ads_leads";
const SETTINGS_DOC      = "meta_ads_settings/config"; // stores admin-entered values like CPC

// Well-known statuses get hand-picked, consistent colours.
// Any unknown status is automatically assigned a unique colour via hash.
const PINNED_STATUS_STYLES = {
  "Pending":            { bg: "#FEF3C7", text: "#92400E", border: "#FDE68A" },
  "Closed":             { bg: "#D1FAE5", text: "#065F46", border: "#6EE7B7" },
  "No Response":        { bg: "#FEE2E2", text: "#991B1B", border: "#FCA5A5" },
  "Service Completed":  { bg: "#d9f1e3", text: "#1E40AF", border: "#93C5FD" },
  "Unserviceable":      { bg: "#eef5f0", text: "#3d5450", border: "#c7d5cd" },
  "Follow-up Required": { bg: "#EDE9FE", text: "#5B21B6", border: "#C4B5FD" },
};

// A palette of 12 visually distinct pastel hues for unknown statuses.
const DYNAMIC_PALETTE = [
  { bg: "#FFF0F6", text: "#9D174D", border: "#FBCFE8" }, // pink
  { bg: "#FFF7ED", text: "#9A3412", border: "#FDBA74" }, // orange
  { bg: "#ECFDF5", text: "#065F46", border: "#6EE7B7" }, // teal
  { bg: "#EFF6FF", text: "#1D4ED8", border: "#b7e0c8" }, // blue
  { bg: "#F5F3FF", text: "#6D28D9", border: "#DDD6FE" }, // violet
  { bg: "#FDF4FF", text: "#7E22CE", border: "#E9D5FF" }, // purple
  { bg: "#ECFEFF", text: "#155E75", border: "#A5F3FC" }, // cyan
  { bg: "#F0FDF4", text: "#166534", border: "#BBF7D0" }, // green
  { bg: "#FEF9C3", text: "#854D0E", border: "#FDE047" }, // yellow
  { bg: "#FFF1F2", text: "#881337", border: "#FECDD3" }, // rose
  { bg: "#F0F9FF", text: "#075985", border: "#BAE6FD" }, // sky
  { bg: "#FEFCE8", text: "#713F12", border: "#FEF08A" }, // lime-yellow
];

// Simple djb2-style hash: maps any string to a consistent index in the palette.
function hashString(str) {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash) + str.charCodeAt(i);
    hash |= 0; // keep 32-bit int
  }
  return Math.abs(hash);
}

// Returns an inline style object { backgroundColor, color, borderColor } for any status.
function getStatusStyle(status) {
  if (!status) return { backgroundColor: "#eef5f0", color: "#3d5450", borderColor: "#c7d5cd" };
  const pinned = PINNED_STATUS_STYLES[status];
  if (pinned) return { backgroundColor: pinned.bg, color: pinned.text, borderColor: pinned.border };
  const palette = DYNAMIC_PALETTE[hashString(status) % DYNAMIC_PALETTE.length];
  return { backgroundColor: palette.bg, color: palette.text, borderColor: palette.border };
}

// ─── Security: validate a parsed row ─────────────────────────────────────────
function validateRow(row) {
  const phone = String(row.phone || "").trim();
  if (!phone || phone.length < 6) return null; // must have a phone number
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 6) return null;           // must be at least 6 digits

  return {
    srNo:     String(row.srNo     || "").trim(),
    phone:    phone,
    location: String(row.location || "").trim(),
    status:   String(row.status   || "Pending").trim() || "Pending",
    remarks:  String(row.remarks  || "").trim(),
  };
}

// ─── Component ───────────────────────────────────────────────────────────────
export default function AdminMetaAdsLeads() {
  const navigate = useNavigate();
  const { client, logout, isViewer } = useHostelAuth();
  const fileInputRef = useRef(null);

  const [isSidebarCollapsed, setIsSidebarCollapsed]   = useState(false);
  const [isMobileMenuOpen,   setIsMobileMenuOpen]     = useState(false);
  const [previewData,        setPreviewData]           = useState([]);    // parsed from excel
  const [savedData,          setSavedData]             = useState([]);    // loaded from firebase
  const [dailyReports,       setDailyReports]          = useState([]);    // daily summary reports
  const [activeView,         setActiveView]            = useState("daily"); // "daily" | "saved" | "preview"
  const [isUploading,        setIsUploading]           = useState(false);
  const [isSaving,           setIsSaving]              = useState(false);
  const [isLoadingDb,        setIsLoadingDb]           = useState(true);
  const [toast,              setToast]                 = useState(null);   // { type, message }
  const [skippedCount,       setSkippedCount]          = useState(0);

  // Daily entry modal state
  const [isAddModalOpen,     setIsAddModalOpen]        = useState(false);
  const [editingDate,        setEditingDate]           = useState(null);
  const [formData,           setFormData]              = useState({
    date: "2026-10-20",
    totalLeads: "",
    conversions: "",
    potential: "",
    osa: "",
    noResponse: "",
    remarks: "",
  });
  const [isSavingDaily,      setIsSavingDaily]         = useState(false);

  // CPC state
  const [cpc,         setCpc]         = useState(null);   // stored value from Firestore
  const [cpcInput,    setCpcInput]    = useState("");      // editing input value
  const [isEditingCpc, setIsEditingCpc] = useState(false);
  const [isSavingCpc,  setIsSavingCpc]  = useState(false);
  const [confirmDeleteDate, setConfirmDeleteDate] = useState("");

  // ── Sidebar resize ──────────────────────────────────────────────────────
  useEffect(() => {
    const handleResize = () => {
      const isMobile = window.innerWidth < 1024;
      setIsSidebarCollapsed(isMobile);
      if (!isMobile) setIsMobileMenuOpen(false);
    };
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // ── Load existing leads from Firestore ─────────────────────────────────
  useEffect(() => {
    let unsubAuth = () => {};
    unsubAuth = onAuthStateChanged(auth, async (user) => {
      if (!user) { setIsLoadingDb(false); return; }
      try {
        // Load leads
        const snap = await getDocs(query(collection(db, COLLECTION), orderBy("uploadedAt", "desc")));
        const rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        setSavedData(rows);

        // Load CPC setting
        const settingsSnap = await getDoc(doc(db, SETTINGS_DOC));
        if (settingsSnap.exists() && settingsSnap.data().cpc != null) {
          setCpc(settingsSnap.data().cpc);
        }
      } catch (err) {
        console.error("Failed to load meta_ads_leads:", err);
      } finally {
        setIsLoadingDb(false);
      }
    });
    return () => unsubAuth();
  }, []);

  // ── Load daily Meta Ads summary reports from Firestore ────────────────
  useEffect(() => {
    const unsub = subscribeMetaAdsDailyReports(
      (reports) => setDailyReports(reports),
      (err) => console.error("Failed to load daily Meta Ads reports:", err)
    );
    return () => unsub?.();
  }, []);

  // ── Daily KPI stats computed from dailyReports ────────────────────────
  const dailyKpiStats = useMemo(() => {
    let totalLeads = 0;
    let conversions = 0;
    let potential = 0;
    let osa = 0;
    let noResponse = 0;

    dailyReports.forEach((r) => {
      totalLeads += Number(r.totalLeads) || 0;
      conversions += Number(r.conversions) || 0;
      potential += Number(r.potential) || 0;
      osa += Number(r.osa) || 0;
      noResponse += Number(r.noResponse) || 0;
    });

    const conversionRate = totalLeads > 0 ? Math.round((conversions / totalLeads) * 1000) / 10 : 0;
    const potentialRate = totalLeads > 0 ? Math.round((potential / totalLeads) * 1000) / 10 : 0;
    const osaRate = totalLeads > 0 ? Math.round((osa / totalLeads) * 1000) / 10 : 0;
    const noResponseRate = totalLeads > 0 ? Math.round((noResponse / totalLeads) * 1000) / 10 : 0;

    return {
      totalLeads,
      conversions,
      potential,
      osa,
      noResponse,
      conversionRate,
      potentialRate,
      osaRate,
      noResponseRate,
      daysCount: dailyReports.length,
    };
  }, [dailyReports]);

  // ── Handlers for Adding / Editing Daily Meta Leads ─────────────────────
  const handleOpenAddModal = (existing = null) => {
    if (existing) {
      setEditingDate(existing.date);
      setFormData({
        date: existing.date,
        totalLeads: String(existing.totalLeads ?? ""),
        conversions: String(existing.conversions ?? ""),
        potential: String(existing.potential ?? ""),
        osa: String(existing.osa ?? ""),
        noResponse: String(existing.noResponse ?? ""),
        remarks: existing.remarks || "",
      });
    } else {
      setEditingDate(null);
      setFormData({
        date: "2026-10-20",
        totalLeads: "",
        conversions: "",
        potential: "",
        osa: "",
        noResponse: "",
        remarks: "",
      });
    }
    setIsAddModalOpen(true);
  };

  const handleSaveDailyReport = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!formData.date) {
      showToast("error", "Please select a date.");
      return;
    }
    const total = Number(formData.totalLeads) || 0;
    if (total <= 0) {
      showToast("error", "Total leads must be greater than 0.");
      return;
    }

    setIsSavingDaily(true);
    try {
      const user = auth.currentUser;
      await saveMetaAdsDailyReport({
        date: formData.date,
        totalLeads: total,
        conversions: Number(formData.conversions) || 0,
        potential: Number(formData.potential) || 0,
        osa: Number(formData.osa) || 0,
        noResponse: Number(formData.noResponse) || 0,
        remarks: formData.remarks,
        userEmail: user?.email || client?.email || "ceo@andes.co.in",
      });

      showToast("success", `Meta leads for ${formData.date} saved successfully!`);
      setIsAddModalOpen(false);
    } catch (err) {
      console.error("Save daily report error:", err);
      showToast("error", "Failed to save daily report. Please try again.");
    } finally {
      setIsSavingDaily(false);
    }
  };

  const handleDeleteDailyReport = (date) => {
    setConfirmDeleteDate(date);
  };

  const executeDeleteDailyReport = async () => {
    if (!confirmDeleteDate) return;
    await deleteMetaAdsDailyReport(confirmDeleteDate);
    showToast("success", `Deleted record for ${confirmDeleteDate}.`);
  };

  // ── Save CPC to Firestore ───────────────────────────────────────────────
  const handleSaveCpc = async () => {
    const val = parseFloat(cpcInput);
    if (isNaN(val) || val < 0) return;
    setIsSavingCpc(true);
    try {
      await setDoc(doc(db, SETTINGS_DOC), { cpc: val }, { merge: true });
      setCpc(val);
      setIsEditingCpc(false);
      setCpcInput("");
      showToast("success", `Cost per click updated to ₹${val.toFixed(2)}`);
    } catch (err) {
      console.error("CPC save error:", err);
      showToast("error", "Failed to save CPC. Check your permissions.");
    } finally {
      setIsSavingCpc(false);
    }
  };

  // ── Sidebar tab routing ─────────────────────────────────────────────────
  const handleSidebarTabChange = useCallback((tab) => {
    setIsMobileMenuOpen(false);
    if (tab === "metaleads") return;
    if (tab === "b2b") { navigate("/admin/b2b-orders"); return; }
    if (tab === "investors") { navigate("/admin/investors"); return; }
    if (tab === "expenses")  { navigate("/admin/expenses");  return; }
    if (tab === "salaries")  { navigate("/admin/salaries");  return; }
    if (tab === "regular")   { navigate("/admin/regular-orders"); return; }
    if (tab === "calculator"){ navigate("/admin/calculator"); return; }
    if (tab === "dailyReport") { navigate("/admin/daily-report"); return; }
    if (tab === "services") { navigate("/admin/services"); return; }
    if (tab === "wallets") { navigate("/admin/wallets"); return; }
    if (tab === "dataExport") { navigate("/admin/data-export"); return; }
    navigate("/admin", { state: { initialTab: tab } });
  }, [navigate]);

  // ── Show toast helper ───────────────────────────────────────────────────
  const showToast = (type, message) => {
    setToast({ type, message });
    setTimeout(() => setToast(null), 4500);
  };

  // ── Excel parsing with read-excel-file ──────────────────────────────────
  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setIsUploading(true);
    setPreviewData([]);
    setSkippedCount(0);

    try {
      // readXlsxFile automatically reads the File object and returns a 2D array of rows
      const rows = await readXlsxFile(file);

      if (!rows || rows.length === 0) {
        throw new Error("Empty file");
      }

      let skipped = 0;
      const parsed = [];

      // Skip row[0] (header), then map each row to our schema
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        // In read-excel-file, empty cells are null, so we convert them to empty strings
        const raw = {
          srNo:     r[0] != null ? String(r[0]) : "",
          phone:    r[1] != null ? String(r[1]) : "",
          location: r[2] != null ? String(r[2]) : "",
          status:   r[3] != null ? String(r[3]) : "",
          remarks:  r[4] != null ? String(r[4]) : "",
        };
        const valid = validateRow(raw);
        if (!valid) { skipped++; continue; }
        parsed.push(valid);
      }

      setPreviewData(parsed);
      setSkippedCount(skipped);
      setActiveView("preview");

      if (parsed.length === 0) {
        showToast("error", "No valid rows found. Make sure Column B has phone numbers.");
      } else {
        showToast("success", `Loaded ${parsed.length} valid rows${skipped > 0 ? ` (${skipped} skipped – missing phone)` : ""}.`);
      }
    } catch (err) {
      console.error("Excel parse error:", err);
      showToast("error", "Failed to read file. Please upload a valid .xlsx file.");
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = null;
    }
  };

  // ── Save to Firebase with deduplication ────────────────────────────────
  const handleSaveToFirebase = async () => {
    if (previewData.length === 0) return;
    setIsSaving(true);

    try {
      // Security: only an authenticated user can save
      const user = auth.currentUser;
      if (!user) {
        showToast("error", "You must be signed in to save data.");
        setIsSaving(false);
        return;
      }

      // Fetch all existing leads — build a map of phone → { docId, status, remarks, location }
      const existingSnap = await getDocs(collection(db, COLLECTION));
      const existingMap  = {};
      existingSnap.docs.forEach(d => {
        const data = d.data();
        if (data.phone) existingMap[data.phone] = { id: d.id, ...data };
      });

      const now = Timestamp.now();

      const toCreate = [];  // brand new leads
      const toUpdate = [];  // existing leads with changed fields
      let   unchanged = 0;  // existing leads with no changes

      previewData.forEach(lead => {
        const existing = existingMap[lead.phone];

        if (!existing) {
          // Phone not in DB at all → create
          toCreate.push(lead);
        } else {
          // Phone exists → check if any tracked field changed
          const statusChanged   = lead.status   !== existing.status;
          const remarksChanged  = lead.remarks  !== existing.remarks;
          const locationChanged = lead.location !== existing.location;

          if (statusChanged || remarksChanged || locationChanged) {
            toUpdate.push({
              docId: existing.id,
              changes: {
                ...(statusChanged   && { status:   lead.status }),
                ...(remarksChanged  && { remarks:  lead.remarks }),
                ...(locationChanged && { location: lead.location }),
                updatedAt:  now,
                updatedBy:  user.email || user.uid,
              },
            });
          } else {
            unchanged++;
          }
        }
      });

      // Nothing to do at all
      if (toCreate.length === 0 && toUpdate.length === 0) {
        showToast("error", `All ${unchanged} leads are already up to date — nothing to save.`);
        setIsSaving(false);
        return;
      }

      // ── Batch writes in chunks of 500 ──────────────────────────────────
      const CHUNK = 500;
      const allOps = [
        ...toCreate.map(lead => ({ type: "create", lead })),
        ...toUpdate.map(upd  => ({ type: "update", upd  })),
      ];

      for (let i = 0; i < allOps.length; i += CHUNK) {
        const chunk = allOps.slice(i, i + CHUNK);
        const batch = writeBatch(db);

        chunk.forEach(op => {
          if (op.type === "create") {
            const ref = doc(collection(db, COLLECTION));
            batch.set(ref, {
              ...op.lead,
              uploadedBy: user.email || user.uid,
              uploadedAt: now,
            });
          } else {
            const ref = doc(db, COLLECTION, op.upd.docId);
            batch.update(ref, op.upd.changes);
          }
        });

        await batch.commit();
      }

      // Refresh saved view
      const refreshSnap = await getDocs(query(collection(db, COLLECTION), orderBy("uploadedAt", "desc")));
      setSavedData(refreshSnap.docs.map(d => ({ id: d.id, ...d.data() })));

      // Build a human-readable summary toast
      const parts = [];
      if (toCreate.length > 0) parts.push(`${toCreate.length} new added`);
      if (toUpdate.length > 0) parts.push(`${toUpdate.length} updated`);
      if (unchanged      > 0) parts.push(`${unchanged} unchanged`);
      showToast("success", parts.join(" · "));

      setPreviewData([]);
      setActiveView("saved");

    } catch (err) {
      console.error("Firebase save error:", err);
      showToast("error", "Failed to save. Check your connection and try again.");
    } finally {
      setIsSaving(false);
    }
  };

  const [sortField, setSortField] = useState(null);
  const [sortDir, setSortDir] = useState("asc");

  const handleSort = (field) => {
    if (sortField === field) {
      setSortDir(prev => prev === "asc" ? "desc" : "asc");
    } else {
      setSortField(field);
      setSortDir("asc");
    }
  };

  const displayData = useMemo(() => {
    const list = [...(activeView === "preview" ? previewData : savedData)];
    if (!sortField) return list;
    return list.sort((a, b) => {
      let valA = a[sortField] ?? "";
      let valB = b[sortField] ?? "";
      if (typeof valA === "number" && typeof valB === "number") {
        return sortDir === "asc" ? valA - valB : valB - valA;
      }
      valA = String(valA).toLowerCase();
      valB = String(valB).toLowerCase();
      if (valA < valB) return sortDir === "asc" ? -1 : 1;
      if (valA > valB) return sortDir === "asc" ? 1 : -1;
      return 0;
    });
  }, [activeView, previewData, savedData, sortField, sortDir]);

  // ── KPI stats — computed from saved DB data only ──────────────────────
  const kpiStats = useMemo(() => {
    const total = savedData.length;
    const statusCounts = {};
    savedData.forEach(lead => {
      const s = lead.status || "Unknown";
      statusCounts[s] = (statusCounts[s] || 0) + 1;
    });
    return { total, statusCounts };
  }, [savedData]);

  // ─── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="flex min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
      <AdminSidebar
        activeTab="metaleads"
        setActiveTab={handleSidebarTabChange}
        user={client}
        onLogout={logout}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={setIsSidebarCollapsed}
        isMobileOpen={isMobileMenuOpen}
        setIsMobileOpen={setIsMobileMenuOpen}
      />

      <main
        className={`flex min-h-screen flex-1 flex-col transition-all duration-300 ${
          isSidebarCollapsed ? "lg:ml-[80px]" : "lg:ml-[218px]"
        } ml-0`}
      >
        {/* ── Top Bar ── */}
        <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-[#eef5f0]/95 backdrop-blur">
          <div className="flex items-center justify-between gap-4 px-4 py-4 lg:px-8">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setIsMobileMenuOpen(true)}
                aria-label="Toggle mobile menu"
                className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-slate-200 bg-white text-slate-700 shadow-sm lg:hidden"
              >
                <FiMenu size={20} />
              </button>
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.24em] text-slate-500">Admin Portal</p>
                <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-slate-950">
                  <FiUsers size={20} className="text-blue-500" />
                  Meta Ads Leads
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-3">
              {/* Add Daily Leads button */}
              {!isViewer && (
                <button
                  type="button"
                  onClick={() => handleOpenAddModal()}
                  className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-blue-700 cursor-pointer"
                >
                  <FiPlus size={16} />
                  Add Daily Leads
                </button>
              )}

              {/* Upload Excel */}
              {!isViewer && (
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50">
                  <FiUpload size={15} />
                  {isUploading ? "Reading…" : "Upload Excel"}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls"
                    className="hidden"
                    onChange={handleFileUpload}
                  />
                </label>
              )}

              {/* Save to Firebase — only visible in preview mode with data */}
              {!isViewer && activeView === "preview" && previewData.length > 0 && (
                <button
                  onClick={handleSaveToFirebase}
                  disabled={isSaving}
                  aria-label="Save leads to database"
                  className="flex items-center gap-2 rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:bg-blue-400"
                >
                  {isSaving
                    ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                    : <FiSave size={15} />
                  }
                  {isSaving ? "Saving…" : `Save ${previewData.length} Leads`}
                </button>
              )}
            </div>
          </div>

          {/* ── Sub-tabs ── */}
          <div className="flex items-center gap-1 border-t border-slate-100 bg-white px-4 py-2 lg:px-8">
            <button
              onClick={() => setActiveView("daily")}
              aria-label="View daily performance & analytics"
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-black uppercase tracking-widest transition-all cursor-pointer ${
                activeView === "daily"
                  ? "bg-blue-600 text-white shadow"
                  : "text-slate-500 hover:bg-slate-100"
              }`}
            >
              <FiActivity size={14} />
              Daily Performance & Analytics
              {dailyReports.length > 0 && (
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                  activeView === "daily" ? "bg-white/20 text-white" : "bg-blue-100 text-blue-700"
                }`}>
                  {dailyReports.length}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveView("saved")}
              aria-label="View saved database leads"
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-black uppercase tracking-widest transition-all cursor-pointer ${
                activeView === "saved"
                  ? "bg-blue-600 text-white shadow"
                  : "text-slate-500 hover:bg-slate-100"
              }`}
            >
              <FiDatabase size={14} />
              Saved Contacts (DB)
              {savedData.length > 0 && (
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                  activeView === "saved" ? "bg-white/20 text-white" : "bg-slate-100 text-slate-600"
                }`}>
                  {savedData.length}
                </span>
              )}
            </button>

            <button
              onClick={() => previewData.length > 0 && setActiveView("preview")}
              aria-label="View preview upload leads"
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-black uppercase tracking-widest transition-all ${
                activeView === "preview"
                  ? "bg-amber-500 text-white shadow"
                  : previewData.length > 0
                    ? "text-slate-500 hover:bg-slate-100 cursor-pointer"
                    : "cursor-not-allowed text-slate-300"
              }`}
            >
              <FiUpload size={14} />
              Preview Upload
              {previewData.length > 0 && (
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-black ${
                  activeView === "preview" ? "bg-white/20 text-white" : "bg-amber-100 text-amber-700"
                }`}>
                  {previewData.length}
                </span>
              )}
            </button>
          </div>
        </header>

        {/* ── Toast ── */}
        {toast && (
          <div className={`fixed right-6 top-6 z-[100] flex items-start gap-3 rounded-2xl border px-5 py-4 shadow-xl backdrop-blur-md ${
            toast.type === "success"
              ? "border-green-200 bg-green-50 text-green-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}>
            {toast.type === "success" ? <FiCheck className="mt-0.5 shrink-0" /> : <FiAlertCircle className="mt-0.5 shrink-0" />}
            <p className="text-sm font-semibold">{toast.message}</p>
            <button onClick={() => setToast(null)} aria-label="Close notification" className="ml-2 text-current opacity-60 hover:opacity-100">
              <FiX size={14} />
            </button>
          </div>
        )}

        {/* ── Main Content ── */}
        <div className="flex flex-1 flex-col p-4 lg:p-8">

          {/* ══════════════════════════════════════════════════════════════
              VIEW 1: DAILY PERFORMANCE & ANALYTICS
             ══════════════════════════════════════════════════════════════ */}
          {activeView === "daily" && (
            <div className="flex flex-col gap-6">

              {/* ── Daily KPI Cards ── */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">

                {/* Total Leads */}
                <div className="flex flex-col justify-between rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-600 to-indigo-600 p-4 sm:p-5 shadow-sm shadow-blue-200">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.16em] text-blue-200">Total Leads</p>
                    <FiActivity className="text-blue-200" size={16} />
                  </div>
                  <p className="mt-3 text-3xl sm:text-4xl font-black text-white leading-none">
                    {dailyKpiStats.totalLeads.toLocaleString()}
                  </p>
                  <p className="mt-2 text-[10px] sm:text-[11px] font-semibold text-blue-200">
                    {dailyKpiStats.daysCount} logged day{dailyKpiStats.daysCount !== 1 ? "s" : ""}
                  </p>
                </div>

                {/* Conversions */}
                <div className="flex flex-col justify-between rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 sm:p-5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.16em] text-emerald-700">Conversions</p>
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-black text-emerald-800">
                      {dailyKpiStats.conversionRate}%
                    </span>
                  </div>
                  <p className="mt-3 text-3xl sm:text-4xl font-black text-emerald-950 leading-none">
                    {dailyKpiStats.conversions.toLocaleString()}
                  </p>
                  <p className="mt-2 text-[10px] sm:text-[11px] font-bold text-emerald-700">
                    Closed Deals
                  </p>
                </div>

                {/* Potential */}
                <div className="flex flex-col justify-between rounded-2xl border border-blue-200 bg-blue-50/70 p-4 sm:p-5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.16em] text-blue-700">Potential</p>
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-black text-blue-800">
                      {dailyKpiStats.potentialRate}%
                    </span>
                  </div>
                  <p className="mt-3 text-3xl sm:text-4xl font-black text-blue-950 leading-none">
                    {dailyKpiStats.potential.toLocaleString()}
                  </p>
                  <p className="mt-2 text-[10px] sm:text-[11px] font-bold text-blue-700">
                    Warm Pipeline
                  </p>
                </div>

                {/* OSA */}
                <div className="flex flex-col justify-between rounded-2xl border border-amber-200 bg-amber-50/70 p-4 sm:p-5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.16em] text-amber-700">OSA</p>
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-black text-amber-800">
                      {dailyKpiStats.osaRate}%
                    </span>
                  </div>
                  <p className="mt-3 text-3xl sm:text-4xl font-black text-amber-950 leading-none">
                    {dailyKpiStats.osa.toLocaleString()}
                  </p>
                  <p className="mt-2 text-[10px] sm:text-[11px] font-bold text-amber-700">
                    Out of Service Area
                  </p>
                </div>

                {/* No Response */}
                <div className="flex flex-col justify-between rounded-2xl border border-rose-200 bg-rose-50/70 p-4 sm:p-5 shadow-sm">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.16em] text-rose-700">No Response</p>
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-black text-rose-800">
                      {dailyKpiStats.noResponseRate}%
                    </span>
                  </div>
                  <p className="mt-3 text-3xl sm:text-4xl font-black text-rose-950 leading-none">
                    {dailyKpiStats.noResponse.toLocaleString()}
                  </p>
                  <p className="mt-2 text-[10px] sm:text-[11px] font-bold text-rose-700">
                    Unreachable
                  </p>
                </div>

                {/* Cost Per Click — editable card */}
                <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-sm relative group">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] sm:text-[11px] font-black uppercase tracking-[0.16em] text-slate-400">Cost Per Click</p>
                    {!isEditingCpc && (
                      <button
                        onClick={() => { setIsEditingCpc(true); setCpcInput(cpc != null ? String(cpc) : ""); }}
                        title="Edit CPC"
                        aria-label="Edit Cost Per Click"
                        className="opacity-0 group-hover:opacity-100 transition-opacity p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                      >
                        <FiEdit2 size={13} />
                      </button>
                    )}
                  </div>

                  {isEditingCpc ? (
                    <div className="mt-2 flex items-center gap-1.5">
                      <span className="text-slate-400 font-black text-base">₹</span>
                      <input
                        autoFocus
                        type="number"
                        min="0"
                        step="0.01"
                        value={cpcInput}
                        onChange={e => setCpcInput(e.target.value)}
                        onKeyDown={e => { if (e.key === "Enter") handleSaveCpc(); if (e.key === "Escape") setIsEditingCpc(false); }}
                        className="w-20 border-b-2 border-blue-500 bg-transparent text-xl font-black text-slate-900 focus:outline-none"
                        placeholder="0.00"
                      />
                      <button
                        onClick={handleSaveCpc}
                        disabled={isSavingCpc}
                        aria-label="Save CPC value"
                        className="rounded bg-blue-600 p-1 text-white hover:bg-blue-700 disabled:opacity-50"
                      >
                        <FiCheck size={12} />
                      </button>
                      <button
                        onClick={() => setIsEditingCpc(false)}
                        aria-label="Cancel editing CPC"
                        className="p-1 text-slate-400 hover:text-slate-600"
                      >
                        <FiX size={12} />
                      </button>
                    </div>
                  ) : (
                    <p className="mt-3 text-3xl sm:text-4xl font-black text-slate-900 leading-none">
                      {cpc != null ? `₹${Number(cpc).toFixed(2)}` : <span className="text-slate-300 text-xl">Not set</span>}
                    </p>
                  )}

                  <p className="mt-2 text-[10px] sm:text-[11px] font-semibold text-slate-400">
                    {cpc != null ? "Hover to edit CPC" : "Click ✏ to set"}
                  </p>
                </div>

              </div>

              {/* ── Daily Breakdown Table ── */}
              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-4">
                  <div>
                    <h3 className="text-base font-black text-slate-900">Daily Leads & Conversion Records</h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Log daily performance metrics to feed real-time analytics across Overview and Acquisition dashboards.
                    </p>
                  </div>
                  <button
                    onClick={() => handleOpenAddModal()}
                    className="flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-black text-white shadow-sm shadow-blue-500/20 hover:bg-blue-700 transition"
                  >
                    <FiPlus size={14} />
                    Add Daily Leads
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-slate-100">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">Date</th>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">Total Leads</th>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">Conversions</th>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">Potential</th>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">OSA</th>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">No Response</th>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">Conv. %</th>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">Remarks</th>
                        <th className="px-5 py-3.5 text-left text-xs font-black uppercase tracking-wider text-slate-500">Logged By</th>
                        <th className="px-5 py-3.5 text-right text-xs font-black uppercase tracking-wider text-slate-500">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {dailyReports.length > 0 ? (
                        dailyReports.map((report) => {
                          const dateObj = new Date(report.date + "T00:00:00");
                          const formattedDate = isNaN(dateObj)
                            ? report.date
                            : dateObj.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
                          const dayName = isNaN(dateObj)
                            ? ""
                            : dateObj.toLocaleDateString("en-GB", { weekday: "short" });

                          return (
                            <tr key={report.id || report.date} className="transition-colors hover:bg-slate-50/80">
                              <td className="whitespace-nowrap px-5 py-3.5">
                                <div className="flex items-center gap-2">
                                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600 font-bold text-xs">
                                    <FiCalendar size={14} />
                                  </div>
                                  <div>
                                    <p className="text-sm font-bold text-slate-900">{formattedDate}</p>
                                    <p className="text-[11px] font-semibold text-slate-400">{dayName} ({report.date})</p>
                                  </div>
                                </div>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5">
                                <span className="inline-flex items-center rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-black text-slate-900">
                                  {report.totalLeads}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5">
                                <span className="inline-flex items-center rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 text-xs font-black text-emerald-800">
                                  {report.conversions || 0}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5">
                                <span className="inline-flex items-center rounded-full bg-blue-100 border border-blue-200 px-2.5 py-0.5 text-xs font-black text-blue-800">
                                  {report.potential || 0}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5">
                                <span className="inline-flex items-center rounded-full bg-amber-100 border border-amber-200 px-2.5 py-0.5 text-xs font-black text-amber-800">
                                  {report.osa || 0}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5">
                                <span className="inline-flex items-center rounded-full bg-rose-100 border border-rose-200 px-2.5 py-0.5 text-xs font-black text-rose-800">
                                  {report.noResponse || 0}
                                </span>
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5">
                                <span className="text-xs font-black text-emerald-700">
                                  {report.conversionRate != null ? `${report.conversionRate}%` : "0%"}
                                </span>
                              </td>
                              <td className="max-w-xs truncate px-5 py-3.5 text-xs font-medium text-slate-600" title={report.remarks}>
                                {report.remarks || "—"}
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5 text-xs text-slate-400">
                                {report.uploadedBy || "ceo@andes.co.in"}
                              </td>
                              <td className="whitespace-nowrap px-5 py-3.5 text-right">
                                <div className="flex items-center justify-end gap-1">
                                  <button
                                    onClick={() => handleOpenAddModal(report)}
                                    title="Edit this entry"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition"
                                  >
                                    <FiEdit2 size={14} />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteDailyReport(report.date)}
                                    title="Delete this entry"
                                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                                  >
                                    <FiTrash2 size={14} />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan="10" className="px-6 py-16 text-center">
                            <div className="flex flex-col items-center gap-3">
                              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-50 text-blue-600">
                                <FiCalendar size={26} />
                              </div>
                              <p className="text-base font-bold text-slate-800">No daily Meta Ads entries logged yet</p>
                              <p className="text-xs text-slate-400 max-w-sm">
                                Track daily lead metrics and outcome funnels by adding an entry.
                              </p>
                              <button
                                onClick={() => handleOpenAddModal()}
                                className="mt-2 flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-black text-white hover:bg-blue-700"
                              >
                                <FiPlus size={14} />
                                Add First Entry
                              </button>
                            </div>
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                {dailyReports.length > 0 && (
                  <div className="border-t border-slate-100 bg-slate-50 px-5 py-3 flex items-center justify-between text-xs text-slate-500 font-semibold">
                    <span>{dailyReports.length} recorded date{dailyReports.length !== 1 ? "s" : ""}</span>
                    <span>Total leads across records: <strong className="text-slate-900">{dailyKpiStats.totalLeads}</strong></span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ══════════════════════════════════════════════════════════════
              VIEW 2 & 3: SAVED CONTACTS OR PREVIEW UPLOAD
             ══════════════════════════════════════════════════════════════ */}
          {(activeView === "saved" || activeView === "preview") && (
            <>
              {/* ── KPI Cards — shown only in saved view ── */}
              {activeView === "saved" && !isLoadingDb && (
            <div className="mb-6 flex flex-col sm:flex-row gap-4">

              {/* Total Impressions */}
              <div className="flex flex-col justify-between rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-600 to-indigo-600 p-5 shadow-sm shadow-blue-200 min-w-[180px]">
                <p className="text-[11px] font-black uppercase tracking-[0.18em] text-blue-200">Total Impressions</p>
                <p className="mt-3 text-4xl font-black text-white leading-none">
                  {kpiStats.total > 0 ? kpiStats.total.toLocaleString() : "—"}
                </p>
                <p className="mt-2 text-[11px] font-semibold text-blue-200">Leads from Meta Ads</p>
              </div>

              {/* Cost Per Click — admin editable */}
              <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm min-w-[180px] relative group">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-black uppercase tracking-[0.18em] text-slate-400">Cost Per Click</p>
                  {!isEditingCpc && (
                    <button
                      onClick={() => { setIsEditingCpc(true); setCpcInput(cpc != null ? String(cpc) : ""); }}
                      title="Edit CPC"
                      aria-label="Edit Cost Per Click"
                      className="opacity-0 group-hover:opacity-100 transition-opacity p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                    >
                      <FiEdit2 size={13} />
                    </button>
                  )}
                </div>

                {isEditingCpc ? (
                  <div className="mt-3 flex items-center gap-2">
                    <span className="text-slate-400 font-black text-lg">₹</span>
                    <input
                      autoFocus
                      type="number"
                      min="0"
                      step="0.01"
                      value={cpcInput}
                      onChange={e => setCpcInput(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter") handleSaveCpc(); if (e.key === "Escape") setIsEditingCpc(false); }}
                      className="w-24 border-b-2 border-blue-500 bg-transparent text-2xl font-black text-slate-900 focus:outline-none"
                      placeholder="0.00"
                    />
                    <button
                      onClick={handleSaveCpc}
                      disabled={isSavingCpc}
                      aria-label="Save CPC value"
                      className="ml-1 flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-black text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      {isSavingCpc
                        ? <span className="h-3 w-3 animate-spin rounded-full border border-white border-t-transparent" />
                        : <FiCheck size={12} />}
                      Save
                    </button>
                    <button
                      onClick={() => setIsEditingCpc(false)}
                      aria-label="Cancel editing CPC"
                      className="p-1 text-slate-400 hover:text-slate-600"
                    >
                      <FiX size={14} />
                    </button>
                  </div>
                ) : (
                  <p className="mt-3 text-4xl font-black text-slate-900 leading-none">
                    {cpc != null ? `₹${Number(cpc).toFixed(2)}` : <span className="text-slate-300 text-2xl">Not set</span>}
                  </p>
                )}

                <p className="mt-2 text-[11px] font-semibold text-slate-400">
                  {cpc != null ? "Hover card to edit" : "Click ✏ to set value"}
                </p>
              </div>

            </div>
          )}

          {/* Info banner for preview mode */}
          {activeView === "preview" && previewData.length > 0 && (
            <div className="mb-4 flex items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
              <FiAlertCircle className="shrink-0 text-amber-600" />
              <p className="text-sm font-semibold text-amber-800">
                Previewing <span className="font-black">{previewData.length}</span> rows from your Excel file.
                {skippedCount > 0 && <> <span className="font-black text-red-600">{skippedCount} rows skipped</span> (missing phone number).</>}
                {" "}Click <span className="font-black">"Save Leads"</span> to push them to Firebase.
              </p>
            </div>
          )}

          {/* Table */}
          <div className="flex-1 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-100">
                <thead className="bg-slate-50">
                  <tr>
                    {[
                      { key: "srNo", label: "Sr. No." },
                      { key: "phone", label: "Phone Number" },
                      { key: "location", label: "Location / Address" },
                      { key: "status", label: "Status" },
                      { key: "remarks", label: "Remarks" },
                    ].map(col => (
                      <th key={col.key} className="px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleSort(col.key)}
                          aria-label={`Sort by ${col.label}`}
                          className="flex items-center gap-1 hover:text-slate-800 font-semibold"
                        >
                          {col.label}
                          {sortField === col.key && (
                            <span className="text-[10px] text-blue-600">{sortDir === "asc" ? "▲" : "▼"}</span>
                          )}
                        </button>
                      </th>
                    ))}
                    {activeView === "saved" && (
                      <th className="px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-slate-500">
                        <button
                          type="button"
                          onClick={() => handleSort("uploadedBy")}
                          aria-label="Sort by Uploaded By"
                          className="flex items-center gap-1 hover:text-slate-800 font-semibold"
                        >
                          Uploaded By
                          {sortField === "uploadedBy" && (
                            <span className="text-[10px] text-blue-600">{sortDir === "asc" ? "▲" : "▼"}</span>
                          )}
                        </button>
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {isLoadingDb && activeView === "saved" ? (
                    <tr>
                      <td colSpan="6" className="px-6 py-16 text-center">
                        <div className="flex flex-col items-center gap-3 text-slate-400">
                          <span className="h-8 w-8 animate-spin rounded-full border-2 border-slate-300 border-t-blue-500" />
                          <p className="text-sm font-semibold">Loading from database…</p>
                        </div>
                      </td>
                    </tr>
                  ) : displayData.length > 0 ? (
                    displayData.map((lead, i) => (
                      <tr key={lead.id || i} className="transition-colors hover:bg-slate-50">
                        <td className="whitespace-nowrap px-5 py-3.5 text-sm text-slate-500">{lead.srNo || "-"}</td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-sm font-semibold text-slate-900">{lead.phone || "-"}</td>
                        <td className="px-5 py-3.5 text-sm text-slate-600">{lead.location || "-"}</td>
                        <td className="whitespace-nowrap px-5 py-3.5 text-sm">
                          {(() => {
                            const style = getStatusStyle(lead.status);
                            return (
                              <span
                                style={{
                                  backgroundColor: style.backgroundColor,
                                  color: style.color,
                                  borderColor: style.borderColor,
                                  borderWidth: "1px",
                                  borderStyle: "solid",
                                }}
                                className="inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider"
                              >
                                {lead.status || "Unknown"}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="max-w-xs truncate px-5 py-3.5 text-sm text-slate-600" title={lead.remarks}>
                          {lead.remarks || "-"}
                        </td>
                        {activeView === "saved" && (
                          <td className="whitespace-nowrap px-5 py-3.5 text-xs text-slate-400">
                            {lead.uploadedBy || "-"}
                          </td>
                        )}
                      </tr>
                    ))
                  ) : (
                    <tr>
                      <td colSpan="6" className="px-6 py-20 text-center">
                        <div className="flex flex-col items-center gap-3">
                          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-100">
                            <FiUsers size={28} className="text-slate-400" />
                          </div>
                          <p className="text-base font-bold text-slate-700">
                            {activeView === "saved" ? "No leads saved yet" : "No preview data"}
                          </p>
                          <p className="text-sm text-slate-400">
                            {activeView === "saved"
                              ? "Upload an Excel file from Meta Ads and save it to the database."
                              : "Upload an Excel file to preview the data here."}
                          </p>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Footer row count */}
            {displayData.length > 0 && (
              <div className="border-t border-slate-100 bg-slate-50 px-5 py-3">
                <p className="text-xs font-semibold text-slate-500">
                  {displayData.length} record{displayData.length !== 1 ? "s" : ""}
                  {activeView === "preview" ? " — not yet saved" : " in database"}
                </p>
              </div>
            )}
          </div>
            </>
          )}

        </div>

        {/* ══════════════════════════════════════════════════════════════
            ADD / EDIT DAILY LEADS MODAL
           ══════════════════════════════════════════════════════════════ */}
        {isAddModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-sm">
            <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-slate-100 relative animate-in fade-in zoom-in-95 duration-150">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div>
                  <h3 className="text-lg font-black text-slate-900">
                    {editingDate ? `Edit Meta Leads (${editingDate})` : "Add Daily Meta Leads"}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Record total leads, conversions, and disposition for this date.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
                >
                  <FiX size={18} />
                </button>
              </div>

              <form onSubmit={handleSaveDailyReport} className="mt-5 space-y-4">
                {/* Date */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                    Date <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    required
                    value={formData.date}
                    onChange={(e) => setFormData(prev => ({ ...prev, date: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                {/* Total Leads */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                    Total Leads <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    placeholder="e.g. 20"
                    value={formData.totalLeads}
                    onChange={(e) => setFormData(prev => ({ ...prev, totalLeads: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm font-semibold text-slate-900 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                {/* Breakdown Grid */}
                <div className="rounded-xl border border-slate-100 bg-slate-50/70 p-4">
                  <p className="text-xs font-black uppercase tracking-wider text-slate-600 mb-3">
                    Outcome Breakdown
                  </p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-bold text-emerald-800 mb-1">
                        Conversions (Closed Deals)
                      </label>
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={formData.conversions}
                        onChange={(e) => setFormData(prev => ({ ...prev, conversions: e.target.value }))}
                        className="w-full rounded-lg border border-emerald-200 bg-white px-3 py-2 text-sm font-semibold text-emerald-900 focus:border-emerald-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-blue-800 mb-1">
                        Potential (Warm Leads)
                      </label>
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={formData.potential}
                        onChange={(e) => setFormData(prev => ({ ...prev, potential: e.target.value }))}
                        className="w-full rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-900 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-amber-800 mb-1">
                        OSA (Out of Service Area)
                      </label>
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={formData.osa}
                        onChange={(e) => setFormData(prev => ({ ...prev, osa: e.target.value }))}
                        className="w-full rounded-lg border border-amber-200 bg-white px-3 py-2 text-sm font-semibold text-amber-900 focus:border-amber-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-rose-800 mb-1">
                        No Response
                      </label>
                      <input
                        type="number"
                        min="0"
                        placeholder="0"
                        value={formData.noResponse}
                        onChange={(e) => setFormData(prev => ({ ...prev, noResponse: e.target.value }))}
                        className="w-full rounded-lg border border-rose-200 bg-white px-3 py-2 text-sm font-semibold text-rose-900 focus:border-rose-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  {/* Sum helper check */}
                  {(() => {
                    const sum = (Number(formData.conversions) || 0) +
                      (Number(formData.potential) || 0) +
                      (Number(formData.osa) || 0) +
                      (Number(formData.noResponse) || 0);
                    const total = Number(formData.totalLeads) || 0;
                    if (total > 0) {
                      if (sum === total) {
                        return (
                          <p className="mt-3 text-xs font-semibold text-emerald-700 flex items-center gap-1.5">
                            <FiCheck className="shrink-0" />
                            Sum matches Total Leads ({sum} / {total})
                          </p>
                        );
                      }
                      return (
                        <p className="mt-3 text-xs font-semibold text-amber-700 flex items-center gap-1.5">
                          <FiAlertCircle className="shrink-0" />
                          Sum of breakdown ({sum}) is {sum > total ? `${sum - total} above` : `${total - sum} below`} Total Leads ({total})
                        </p>
                      );
                    }
                    return null;
                  })()}
                </div>

                {/* Remarks */}
                <div>
                  <label className="block text-xs font-bold uppercase tracking-wider text-slate-600 mb-1">
                    Remarks (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 2 converted from morning batch, high response"
                    value={formData.remarks}
                    onChange={(e) => setFormData(prev => ({ ...prev, remarks: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm text-slate-800 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                {/* Actions */}
                <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setIsAddModalOpen(false)}
                    className="rounded-xl px-4 py-2 text-sm font-bold text-slate-600 hover:bg-slate-100 transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingDaily}
                    className="flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-bold text-white shadow-md shadow-blue-500/20 hover:bg-blue-700 transition disabled:opacity-50"
                  >
                    {isSavingDaily ? (
                      <>
                        <span className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
                        Saving...
                      </>
                    ) : (
                      <>
                        <FiSave size={15} />
                        Save Entry
                      </>
                    )}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </main>
      <DestructiveConfirmModal
        open={Boolean(confirmDeleteDate)}
        tone="danger"
        confirmKeyword="DELETE"
        title="Delete Meta Ads Daily Entry?"
        targetLabel={confirmDeleteDate}
        consequences={[
          `Permanently removes meta_ads_daily/${confirmDeleteDate} from Firestore.`,
          "Lead totals and acquisition metrics for this date will no longer appear in Analytics.",
        ]}
        confirmLabel="Delete Entry"
        onConfirm={executeDeleteDailyReport}
        onClose={() => setConfirmDeleteDate("")}
      />
    </div>
  );
}
