import { useState, useEffect, useMemo, useDeferredValue } from "react";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { collection, onSnapshot, query, limit, orderBy, doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } from "firebase/firestore";
import { db } from "../../firebase";
import {
  FiBriefcase, FiDownload, FiEye, FiImage, FiLayers, FiSearch, FiUsers, FiX,
  FiEdit2, FiPlus, FiTrash2, FiCheck, FiMapPin,
} from "react-icons/fi";
import { FaIndianRupeeSign, FaWeightHanging } from "react-icons/fa6";
import LoadingSpinner from "../Shared/LoadingSpinner";
import EmptyState from "../Shared/EmptyState";
import { MetricFormulaEye, RollingNumber, StatusPill } from "../ui";
import { useHostelAuth } from "../../context/HostelAuthContext";
import { useUrlState } from "../../hooks/useUrlState";
import { recordDeletionReport } from "../../utils/deletionReports";
import {
  ONE8_RATE_MAP,
  ZOLO_RATE_MAP,
  ITEM_RATE_MAP,
  HOSTEL_99_MONTHLY_REVENUE,
  isHostel99Client,
  getDaysInMonth,
  calculateBatchRevenue,
  calculateB2bWeight,
  calculateLinenWeight,
  getItemsForPartner,
} from "../../config/orderRateCard";

const getTodayStr = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const getDaysAgoStr = (days) => {
  const today = getTodayStr();
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
};

const safeCsvCell = (val) => {
  let s = String(val ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

const b2bSlug = (s) =>
  String(s || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "x";

const formatB2bClientDisplay = (name) =>
  String(name || "")
    .replace(/\bkothurd\b/gi, "Kothrud")
    .replace(/\s+/g, " ")
    .trim();

const getBatchProofPhoto = (e) =>
  e?.photoUrl ||
  e?.proofPhotoUrl ||
  e?.proofUrl ||
  e?.challanPhotoUrl ||
  e?.imageUrl ||
  (Array.isArray(e?.photoUrls) && e.photoUrls[0]) ||
  "";

const LABEL_CLS = "mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]";

export default function AdminB2BTab() {
  const { client, isViewer, permissions } = useHostelAuth();
  const canDelete = !isViewer && Boolean(permissions?.canDelete);
  const canExport = Boolean(permissions?.canExportData);
  const actorEmail = client?.email || "admin";
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [selectedPhoto, setSelectedPhoto] = useState(null);
  const [editingEntry, setEditingEntry] = useState(null);
  const [showAdd, setShowAdd] = useState(false);
  const [showProps, setShowProps] = useState(false);
  const [toastMessage, setToastMessage] = useState("");

  // Filters
  const [datePreset, setDatePreset] = useUrlState("preset", "month");
  const [dateFrom, setDateFrom] = useUrlState("from", () => `${getTodayStr().slice(0, 8)}01`, { allowEmpty: true });
  const [dateTo, setDateTo] = useUrlState("to", () => getTodayStr(), { allowEmpty: true });
  const [selectedClient, setSelectedClient] = useState("All");
  const [statusFilter, setStatusFilter] = useUrlState("status", "All");
  const [searchTerm, setSearchTerm] = useState("");

  // Live Subscription to managerB2bEntries
  useEffect(() => {
    setLoading(true);
    const q = query(collection(db, "managerB2bEntries"), orderBy("date", "desc"), limit(2000));
    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const rawList = snapshot.docs.map((docSnap) => {
          const data = docSnap.data();
          return {
            id: docSnap.id,
            ...data,
          };
        });

        // Count active Hostel 99 batches per date to evenly divide daily ₹28k share
        const hostel99CountByDate = {};
        rawList.forEach((e) => {
          if (isHostel99Client(e.client) && e.status !== "cancelled") {
            const d = e.date || "unknown";
            hostel99CountByDate[d] = (hostel99CountByDate[d] || 0) + 1;
          }
        });

        const list = rawList
          .map((data) => {
            const isH99 = isHostel99Client(data.client);
            const d = data.date || "unknown";
            const countOnDate = isH99 ? (hostel99CountByDate[d] || 1) : 1;
            const autoWeight = Number(data.kg) > 0 ? Number(data.kg) : calculateB2bWeight(data.items, data.client);
            return {
              ...data,
              kg: autoWeight > 0 ? autoWeight : (Number(data.kg) || 0),
              canonicalClient: isH99 ? "Hostel 99" : (data.client || "").trim(),
              h99BatchesOnDate: countOnDate,
              calculatedRevenue: calculateBatchRevenue(data, countOnDate),
            };
          })
          .sort(
            (a, b) =>
              (b.date || "").localeCompare(a.date || "") ||
              (a.canonicalClient || a.client || "").localeCompare(b.canonicalClient || b.client || "")
          );

        setEntries(list);
        setLoading(false);
      },
      (error) => {
        console.error("managerB2bEntries sync error:", error);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  // Quick date presets
  const handlePresetChange = (preset) => {
    setDatePreset(preset);
    const today = getTodayStr();
    if (preset === "today") {
      setDateFrom(today);
      setDateTo(today);
    } else if (preset === "yesterday") {
      const yest = getDaysAgoStr(1);
      setDateFrom(yest);
      setDateTo(yest);
    } else if (preset === "week") {
      setDateFrom(getDaysAgoStr(6));
      setDateTo(today);
    } else if (preset === "month") {
      setDateFrom(`${today.slice(0, 8)}01`);
      setDateTo(today);
    } else if (preset === "all") {
      setDateFrom("");
      setDateTo("");
    }
  };

  // Unique clients list for filter dropdown (all Hostel 99 properties combined)
  const uniqueClients = useMemo(() => {
    const set = new Set();
    entries.forEach((e) => {
      const canonical = isHostel99Client(e.client) ? "Hostel 99" : (e.client && e.client.trim());
      if (canonical) set.add(canonical);
    });
    return Array.from(set).sort();
  }, [entries]);

  const isDesktop = useMediaQuery("(min-width: 768px)", true);
  const deferredSearchTerm = useDeferredValue(searchTerm);
  const [visibleRowLimit, setVisibleRowLimit] = useState(80);

  // Filtered dataset
  const filteredEntries = useMemo(() => {
    const queryStr = deferredSearchTerm.trim().toLowerCase();
    return entries.filter((e) => {
      if (dateFrom && e.date && e.date < dateFrom) return false;
      if (dateTo && e.date && e.date > dateTo) return false;

      if (selectedClient !== "All") {
        if (selectedClient === "Hostel 99") {
          if (!isHostel99Client(e.client)) return false;
        } else if ((e.client || "").trim() !== selectedClient) {
          return false;
        }
      }

      if (statusFilter !== "All" && e.status !== statusFilter.toLowerCase()) return false;

      if (queryStr) {
        const clientMatch = (e.client || "").toLowerCase().includes(queryStr);
        const batchMatch = String(e.batchNo || "").toLowerCase().includes(queryStr);
        const noteMatch = (e.note || "").toLowerCase().includes(queryStr);
        const itemsMatch = Array.isArray(e.items) && e.items.some((it) => (it.name || "").toLowerCase().includes(queryStr));
        if (!clientMatch && !batchMatch && !noteMatch && !itemsMatch) return false;
      }

      return true;
    });
  }, [entries, dateFrom, dateTo, selectedClient, statusFilter, deferredSearchTerm]);

  const dateClientCountMap = useMemo(() => {
    const m = new Map();
    for (let i = 0; i < filteredEntries.length; i += 1) {
      const e = filteredEntries[i];
      const key = `${e.date || ""}|${formatB2bClientDisplay(e.canonicalClient || e.client)}`;
      m.set(key, (m.get(key) || 0) + 1);
    }
    return m;
  }, [filteredEntries]);

  const visibleEntries = useMemo(
    () => (filteredEntries.length > visibleRowLimit ? filteredEntries.slice(0, visibleRowLimit) : filteredEntries),
    [filteredEntries, visibleRowLimit]
  );

  // Aggregate KPI metrics (excludes cancelled batches from revenue)
  const kpis = useMemo(() => {
    let nonH99Revenue = 0;
    let totalKg = 0;
    let totalClothes = 0;
    let totalStudents = 0;
    let verifiedBatches = 0;
    const h99Entries = [];

    filteredEntries.forEach((e) => {
      if (e.status === "cancelled") return;
      totalKg += Number(e.kg) || 0;
      totalClothes += Number(e.clothes) || 0;
      totalStudents += Number(e.students) || 0;
      if (e.status === "verified") verifiedBatches++;

      if (isHostel99Client(e.client)) {
        h99Entries.push(e);
      } else {
        nonH99Revenue += Number(e.calculatedRevenue) || 0;
      }
    });

    const h99Dates = new Set();
    h99Entries.forEach((e) => {
      if (e.date) h99Dates.add(e.date);
    });

    const todayStr = getTodayStr();
    const isCompletedPastFullMonth =
      dateFrom &&
      dateTo &&
      dateTo < todayStr &&
      dateFrom.slice(0, 7) === dateTo.slice(0, 7) &&
      dateFrom.slice(8, 10) === "01" &&
      dateTo ===
        `${dateTo.slice(0, 8)}${String(
          new Date(parseInt(dateTo.slice(0, 4), 10), parseInt(dateTo.slice(5, 7), 10), 0).getDate()
        ).padStart(2, "0")}`;

    const hostel99Revenue = isCompletedPastFullMonth
      ? HOSTEL_99_MONTHLY_REVENUE
      : Array.from(h99Dates).reduce((sum, d) => sum + HOSTEL_99_MONTHLY_REVENUE / getDaysInMonth(d), 0);

    const totalRevenue = nonH99Revenue + (h99Dates.size > 0 ? hostel99Revenue : 0);

    return {
      totalBatches: filteredEntries.length,
      totalRevenue: Math.round(totalRevenue),
      nonH99Revenue: Math.round(nonH99Revenue),
      hostel99Revenue: Math.round(h99Dates.size > 0 ? hostel99Revenue : 0),
      h99DaysCount: h99Dates.size,
      isFullMonth: Boolean(isCompletedPastFullMonth),
      totalKg: Math.round(totalKg * 100) / 100,
      totalClothes,
      totalStudents,
      verifiedBatches,
    };
  }, [filteredEntries, dateFrom, dateTo]);

  // CSV Export
  const handleExportCSV = () => {
    if (filteredEntries.length === 0) {
      alert("No entries to export for the selected filter.");
      return;
    }

    const headers = [
      "Date",
      "Client",
      "Batch No",
      "Weight (kg)",
      "Clothes Count",
      "Students",
      "Calculated Revenue (INR)",
      "Status",
      "Items Breakdown",
      "Proof Photo URL",
      "Note",
      "Created By",
    ];

    const rows = filteredEntries.map((e) => [
      safeCsvCell(e.date || ""),
      safeCsvCell(e.client || ""),
      safeCsvCell(e.batchNo || "1"),
      safeCsvCell(e.kg || 0),
      safeCsvCell(e.clothes || 0),
      safeCsvCell(e.students || 0),
      safeCsvCell(Math.round(Number(e.calculatedRevenue) || 0)),
      safeCsvCell(e.status || "pending"),
      safeCsvCell((e.items || []).map((it) => `${it.name}: ${it.qty}`).join("; ")),
      safeCsvCell(e.photoUrl || ""),
      safeCsvCell(e.note || ""),
      safeCsvCell(e.createdBy || ""),
    ]);

    const csvText = "\uFEFF" + [headers.map(safeCsvCell).join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csvText], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Andes_B2B_Orders_${dateFrom || "all"}_to_${dateTo || "today"}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (loading) return <LoadingSpinner fullscreen />;

  return (
    <div className="space-y-5 pb-12 console-font">
      {/* 1. Calm Monochrome Bento KPI Band */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-5">
        <div className="console-bento col-span-2 lg:col-span-1 flex flex-col justify-between p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
                B2B Revenue
              </span>
              <MetricFormulaEye
                title="Total B2B Revenue"
                formula="Σ ONE8/ZOLO/Standard Rate-Card Batches + Hostel 99 Fixed Monthly Share"
                calculation={`₹${kpis.nonH99Revenue.toLocaleString("en-IN")} item/kg + ₹${kpis.hostel99Revenue.toLocaleString("en-IN")} Hostel 99${kpis.h99DaysCount > 0 ? (kpis.isFullMonth ? " (full month ₹28k)" : ` (${kpis.h99DaysCount}d pro-rated)`) : ""} = ₹${kpis.totalRevenue.toLocaleString("en-IN")}`}
                source="Hostel 99: ₹28,000/mo (pro-rated ₹28,000 ÷ days in month for partial ranges, split across same-day batches)."
                note="ONE8 & ZOLO use per-item rate cards in orderRateCard.js."
              />
            </div>
            <span
              className="console-medallion"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              <FaIndianRupeeSign size={12.5} />
            </span>
          </div>
          <div className="font-display mt-3 text-[24px] font-bold leading-none tracking-[-0.025em]" style={{ color: "var(--text-primary)" }}>
            <RollingNumber value={Math.round(kpis.totalRevenue)} prefix="₹" formatINR decimals={0} />
          </div>
          <div className="mt-1.5 text-[11px]" style={{ color: "var(--text-subtle)" }}>
            {kpis.hostel99Revenue > 0
              ? `Incl. ₹${kpis.hostel99Revenue.toLocaleString("en-IN")} Hostel 99 ${kpis.isFullMonth ? "monthly retainer" : "pro-rated share"}`
              : "One8, Hostel 99 & catalogue rates"}
          </div>
        </div>

        <div className="console-bento flex flex-col justify-between p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
                Total Batches
              </span>
              <MetricFormulaEye
                title="Total Batches"
                formula="Count of managerB2bEntries matching active filters"
                calculation={`${kpis.totalBatches} total (${kpis.verifiedBatches} verified, ${Math.max(0, kpis.totalBatches - kpis.verifiedBatches)} pending/other)`}
                source="Live synced from Firestore managerB2bEntries."
              />
            </div>
            <span
              className="console-medallion"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              <FiBriefcase size={13} />
            </span>
          </div>
          <div className="font-display mt-3 text-[22px] font-bold leading-none tracking-[-0.025em]" style={{ color: "var(--text-primary)" }}>
            <RollingNumber value={kpis.totalBatches} decimals={0} />
          </div>
          <div className="tabular mt-1.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
            {kpis.verifiedBatches} verified
          </div>
        </div>

        <div className="console-bento flex flex-col justify-between p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
                Total Weight
              </span>
              <MetricFormulaEye
                title="Total Weight (kg)"
                formula="Σ (recorded kg, else item qty × rate-card unit weight)"
                calculation={`${kpis.totalKg.toFixed(1)} kg across ${kpis.totalBatches} batches`}
                source="Falls back to calculateB2bWeight() for ONE8, ZOLO & Hostel 99 linen items."
              />
            </div>
            <span
              className="console-medallion"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              <FaWeightHanging size={12} />
            </span>
          </div>
          <div className="font-display mt-3 text-[22px] font-bold leading-none tracking-[-0.025em]" style={{ color: "var(--text-primary)" }}>
            <RollingNumber value={kpis.totalKg} suffix=" kg" decimals={1} />
          </div>
          <div className="mt-1.5 text-[11px]" style={{ color: "var(--text-subtle)" }}>
            Processed in period
          </div>
        </div>

        <div className="console-bento flex flex-col justify-between p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
              Total Clothes
            </span>
            <span
              className="console-medallion"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              <FiLayers size={13} />
            </span>
          </div>
          <div className="font-display mt-3 text-[22px] font-bold leading-none tracking-[-0.025em]" style={{ color: "var(--text-primary)" }}>
            <RollingNumber value={kpis.totalClothes} suffix=" pcs" formatINR decimals={0} />
          </div>
          <div className="mt-1.5 text-[11px]" style={{ color: "var(--text-subtle)" }}>
            Pieces cleaned
          </div>
        </div>

        <div className="console-bento flex flex-col justify-between p-4 sm:p-5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
              Students Handled
            </span>
            <span
              className="console-medallion"
              style={{
                backgroundColor: "var(--bg-surface-2)",
                borderColor: "var(--border-hairline)",
                color: "var(--text-secondary)",
              }}
            >
              <FiUsers size={13} />
            </span>
          </div>
          <div className="font-display mt-3 text-[22px] font-bold leading-none tracking-[-0.025em]" style={{ color: "var(--text-primary)" }}>
            {kpis.totalStudents ? <RollingNumber value={kpis.totalStudents} formatINR decimals={0} /> : "—"}
          </div>
          <div className="mt-1.5 text-[11px]" style={{ color: "var(--text-subtle)" }}>
            Hostels &amp; colleges
          </div>
        </div>
      </div>

      {/* 2. Filter & Controls Toolbar */}
      <div className="console-card space-y-3.5 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="console-seg-group flex-wrap">
            {[
              { id: "today", label: "Today" },
              { id: "yesterday", label: "Yesterday" },
              { id: "week", label: "Last 7 Days" },
              { id: "month", label: "This Month" },
              { id: "all", label: "All Time" },
            ].map((p) => {
              const active = datePreset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => handlePresetChange(p.id)}
                  className={`console-seg-btn ${active ? "is-active" : ""}`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isViewer && (
              <>
                <button type="button" onClick={() => setShowProps(true)} className="console-btn-secondary h-8">
                  <FiMapPin size={13} /> Properties
                </button>
                <button type="button" onClick={() => setShowAdd(true)} className="console-btn-primary h-8">
                  <FiPlus size={13.5} /> Add B2B entry
                </button>
              </>
            )}
            {canExport && (
              <button type="button" onClick={handleExportCSV} className="console-btn-secondary h-8">
                <FiDownload size={13} /> Export CSV
              </button>
            )}
          </div>
        </div>

        <div
          className="grid grid-cols-1 gap-2.5 border-t pt-3 sm:grid-cols-2 lg:grid-cols-4"
          style={{ borderColor: "var(--border-hairline)" }}
        >
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setDatePreset("custom");
              }}
              className="console-input tabular py-1.5 text-[12px]"
            />
            <span className="text-[11px] font-medium" style={{ color: "var(--text-subtle)" }}>to</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setDatePreset("custom");
              }}
              className="console-input tabular py-1.5 text-[12px]"
            />
          </div>

          <select
            value={selectedClient}
            onChange={(e) => setSelectedClient(e.target.value)}
            className="console-input py-1.5 text-[12px]"
          >
            <option value="All">All B2B Clients ({uniqueClients.length})</option>
            {uniqueClients.map((c) => (
              <option key={c} value={c}>{formatB2bClientDisplay(c)}</option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="console-input py-1.5 text-[12px]"
          >
            <option value="All">All Statuses</option>
            <option value="Verified">Verified</option>
            <option value="Pending">Pending</option>
            <option value="Cancelled">Cancelled</option>
          </select>

          <div className="relative">
            <FiSearch
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
              size={13}
              style={{ color: "var(--text-muted)" }}
            />
            <input
              type="text"
              placeholder="Search client, batch, item..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="console-input py-1.5 pl-8 pr-8 text-[12px]"
            />
            {searchTerm && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => setSearchTerm("")}
                className="absolute right-2.5 top-1/2 -translate-y-1/2"
                style={{ color: "var(--text-muted)" }}
              >
                <FiX size={13} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 3. B2B Batches Table & Mobile Cards */}
      {filteredEntries.length === 0 ? (
        <EmptyState
          title="No B2B batches found"
          sub="No manager B2B entries match the current date and filter selection."
        />
      ) : (
        <div className="console-card overflow-hidden">
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 sm:px-5"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
              Showing <span className="tabular" style={{ color: "var(--accent-ink)" }}>{filteredEntries.length}</span> B2B batches
            </div>
            <div className="flex items-center gap-1.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
              <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--sem-emerald-fg)" }} />
              Live synced from Manager Portal
            </div>
          </div>

          {/* Desktop Table (mounted only on desktop to avoid 2x DOM bloat) */}
          {isDesktop && (
          <div className="console-table-wrap">
            <table className="console-table min-w-[920px]">
              <thead className="sticky top-0 z-10 bg-[var(--bg-surface-2)]">
                <tr>
                  <th>Date &amp; Batch</th>
                  <th>Client / Property</th>
                  <th>Weight &amp; Clothes</th>
                  <th>Item Breakdown</th>
                  <th className="!text-center">Students</th>
                  <th className="!text-right">
                    <span className="inline-flex items-center justify-end gap-1">
                      Revenue
                      <MetricFormulaEye
                        title="B2B Rate Card Pricing"
                        formula="ONE8: Σ(qty × ONE8 rate) · ZOLO: Σ(qty × ZOLO rate) · Hostel 99: ₹28,000/mo ÷ days"
                        calculation={`Period total ₹${kpis.totalRevenue.toLocaleString("en-IN")} (${kpis.totalBatches} batches)`}
                        source="ONE8 examples: Wiping Cloth ₹9, Chef Coat ₹13, Cap ₹5, Blazer ₹200. ZOLO: Single Sheet ₹13, Double ₹15, Towel ₹12, Pillow ₹10, Duvet ₹30–35."
                        note="Hostel 99 daily share divides evenly across multiple active batches on the same date."
                      />
                    </span>
                  </th>
                  <th className="!text-center">Proof</th>
                  <th className="!text-center">Status</th>
                  {!isViewer && <th className="sticky right-0 z-20 bg-[var(--bg-surface-2)] !text-center">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {visibleEntries.map((e) => {
                  const isOne8 = (e.client || "").toLowerCase().includes("one8") || (e.client || "").toLowerCase().includes("one 8");
                  const isZolo = (e.client || "").toLowerCase().includes("zolo");
                  const isHostel99 = isHostel99Client(e.client);
                  const daysInMonth = getDaysInMonth(e.date);
                  const isVerified = e.status === "verified";
                  const isCancelled = e.status === "cancelled";
                  const proofUrl = getBatchProofPhoto(e);
                  const clientDateBatchCount = dateClientCountMap.get(
                    `${e.date || ""}|${formatB2bClientDisplay(e.canonicalClient || e.client)}`
                  ) || 1;
                  const showBatchBadge = clientDateBatchCount > 1 || (e.batchNo && String(e.batchNo) !== "1");

                  return (
                    <tr key={e.id}>
                      <td className="tabular whitespace-nowrap">
                        <div className="text-[12.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                          {e.date || "—"}
                        </div>
                        {showBatchBadge && (
                          <div className="mt-0.5 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                            Batch #{e.batchNo || "1"}
                          </div>
                        )}
                      </td>

                      <td>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className="inline-block h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{
                              backgroundColor: isOne8 ? "var(--sem-amber-fg)" : isHostel99 ? "var(--sem-violet-fg)" : "var(--text-subtle)",
                            }}
                          />
                          <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
                            {isHostel99 ? "Hostel 99" : formatB2bClientDisplay(e.client)}
                          </span>
                          {isHostel99 && (
                            <span className="text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
                              · Fixed ₹28k/mo
                            </span>
                          )}
                        </div>
                        {isHostel99 && e.client && e.client.trim().toLowerCase() !== "hostel 99" && (
                          <div className="mt-0.5 text-[11px]" style={{ color: "var(--text-muted)" }}>
                            Property: {e.client}
                          </div>
                        )}
                        {e.note && (
                          <p className="mt-0.5 max-w-xs truncate text-[11px] italic" style={{ color: "var(--text-muted)" }} title={e.note}>
                            “{e.note}”
                          </p>
                        )}
                      </td>

                      <td className="tabular whitespace-nowrap">
                        <div className="font-semibold" style={{ color: "var(--text-primary)" }}>
                          {e.kg ? `${e.kg} kg` : "—"}
                        </div>
                        <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                          {e.clothes ? `${e.clothes} pcs` : "—"}
                        </div>
                      </td>

                      <td className="max-w-xs">
                        {Array.isArray(e.items) && e.items.length > 0 ? (
                          <div
                            className="flex flex-wrap items-center gap-1"
                            title={e.items.map((it) => `${it.name}: ${it.qty}`).join(", ")}
                          >
                            {e.items.slice(0, 3).map((it, idx) => (
                              <span
                                key={idx}
                                className="tabular inline-flex items-center rounded-md border px-1.5 py-[1px] text-[10.5px] font-medium"
                                style={{
                                  backgroundColor: "var(--bg-surface-2)",
                                  borderColor: "var(--border-hairline)",
                                  color: "var(--text-secondary)",
                                }}
                              >
                                {it.name}: <strong className="ml-1" style={{ color: "var(--text-primary)" }}>{it.qty}</strong>
                              </span>
                            ))}
                            {e.items.length > 3 && (
                              <span
                                className="tabular inline-flex items-center rounded-md px-1.5 py-[1px] text-[10.5px] font-medium"
                                style={{ color: "var(--text-muted)" }}
                              >
                                +{e.items.length - 3} more
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px]" style={{ color: "var(--text-subtle)" }}>Bulk laundry</span>
                        )}
                      </td>

                      <td className="tabular text-center whitespace-nowrap text-[12.5px] font-medium" style={{ color: e.students ? "var(--text-primary)" : "var(--text-subtle)" }}>
                        {e.students ? e.students : "—"}
                      </td>

                      <td className="tabular text-right whitespace-nowrap">
                        <div
                          className="text-[13.5px] font-semibold"
                          style={{ color: "var(--text-primary)" }}
                          title={
                            isHostel99
                              ? `Hostel 99 flat monthly share: ₹28,000 ÷ ${daysInMonth} days${e.h99BatchesOnDate > 1 ? ` ÷ ${e.h99BatchesOnDate} same-day batches` : ""} = ₹${(e.calculatedRevenue || 0).toFixed(2)}`
                              : undefined
                          }
                        >
                          ₹{(isHostel99 ? Math.round(e.calculatedRevenue || 0) : (e.calculatedRevenue || 0)).toLocaleString("en-IN", {
                            minimumFractionDigits: !isHostel99 && !Number.isInteger(e.calculatedRevenue) ? 2 : 0,
                            maximumFractionDigits: isHostel99 ? 0 : 2,
                          })}
                        </div>
                        {isOne8 && (
                          <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                            One8 rates
                          </div>
                        )}
                        {isZolo && (
                          <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                            Zolo rates
                          </div>
                        )}
                        {isHostel99 && (
                          <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                            {e.h99BatchesOnDate > 1
                              ? `₹28k ÷ ${daysInMonth}d ÷ ${e.h99BatchesOnDate} batches`
                              : `₹28,000 ÷ ${daysInMonth} days`}
                          </div>
                        )}
                      </td>

                      <td className="text-center whitespace-nowrap">
                        {proofUrl ? (
                          <button
                            type="button"
                            onClick={() => setSelectedPhoto(proofUrl)}
                            className="group relative inline-block overflow-hidden rounded-lg border transition-colors hover:border-[var(--accent)]"
                            style={{ borderColor: "var(--border-hairline)" }}
                            title="Click to view full photo"
                          >
                            <img src={proofUrl} alt="Challan" loading="lazy" decoding="async" className="h-9 w-9 object-cover transition-transform group-hover:scale-105" />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/35 text-white opacity-0 transition-opacity group-hover:opacity-100">
                              <FiEye size={13} />
                            </div>
                          </button>
                        ) : (
                          <span className="text-[11px]" style={{ color: "var(--text-subtle)" }}>—</span>
                        )}
                      </td>

                      <td className="text-center whitespace-nowrap">
                        <StatusPill
                          tone={isVerified ? "emerald" : isCancelled ? "rose" : "amber"}
                          label={isVerified ? "Verified" : isCancelled ? "Cancelled" : "Pending"}
                          size="xs"
                        />
                      </td>

                      {!isViewer && (
                        <td className="sticky right-0 z-10 bg-[var(--bg-surface)] text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setEditingEntry(e)}
                            className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                          >
                            <FiEdit2 size={11.5} /> Edit
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          )}

          {/* Mobile Card List (mounted only on mobile to avoid 2x DOM bloat) */}
          {!isDesktop && (
          <div className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
            {visibleEntries.map((e) => {
              const isOne8 = (e.client || "").toLowerCase().includes("one8") || (e.client || "").toLowerCase().includes("one 8");
              const isZolo = (e.client || "").toLowerCase().includes("zolo");
              const isHostel99 = isHostel99Client(e.client);
              const isVerified = e.status === "verified";
              const isCancelled = e.status === "cancelled";

              return (
                <div key={e.id} className="space-y-2.5 p-4" style={{ borderColor: "var(--border-hairline)" }}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: isOne8 ? "var(--sem-amber-fg)" : isHostel99 ? "var(--sem-violet-fg)" : "var(--text-subtle)" }}
                        />
                        <span className="text-[13.5px] font-semibold" style={{ color: "var(--text-primary)" }}>
                          {isHostel99 ? "Hostel 99" : e.client}
                        </span>
                        <span className="tabular text-[11px]" style={{ color: "var(--text-muted)" }}>
                          #{e.batchNo || "1"}
                        </span>
                      </div>
                      <p className="tabular mt-0.5 text-[11.5px]" style={{ color: "var(--text-muted)" }}>
                        {e.date || "—"}
                        {isHostel99 && e.client && e.client.trim().toLowerCase() !== "hostel 99" ? ` · ${e.client}` : ""}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="tabular text-[14px] font-semibold" style={{ color: "var(--text-primary)" }}>
                        ₹{(e.calculatedRevenue || 0).toLocaleString("en-IN", {
                          minimumFractionDigits: Number.isInteger(e.calculatedRevenue) ? 0 : 2,
                          maximumFractionDigits: 2,
                        })}
                      </div>
                      <StatusPill
                        tone={isVerified ? "emerald" : isCancelled ? "rose" : "amber"}
                        label={isVerified ? "Verified" : isCancelled ? "Cancelled" : "Pending"}
                        size="xs"
                        className="mt-1"
                      />
                    </div>
                  </div>

                  <div
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11.5px]"
                    style={{
                      backgroundColor: "var(--bg-surface-2)",
                      borderColor: "var(--border-hairline)",
                      color: "var(--text-secondary)",
                    }}
                  >
                    <span className="tabular font-medium">
                      {e.kg ? `${e.kg} kg` : "—"} · {e.clothes ? `${e.clothes} pcs` : "—"}
                      {e.students ? ` · ${e.students} students` : ""}
                    </span>
                    <span className="text-[11px] font-medium" style={{ color: "var(--text-muted)" }}>
                      {isOne8 ? "One8 rates" : isZolo ? "Zolo rates" : isHostel99 ? "Fixed ₹28k/mo" : "Standard"}
                    </span>
                  </div>

                  {Array.isArray(e.items) && e.items.length > 0 && (
                    <div
                      className="flex flex-wrap items-center gap-1"
                      title={e.items.map((it) => `${it.name}: ${it.qty}`).join(", ")}
                    >
                      {e.items.slice(0, 3).map((it, idx) => (
                        <span
                          key={idx}
                          className="tabular rounded border px-1.5 py-[1px] text-[10.5px]"
                          style={{
                            backgroundColor: "var(--bg-surface)",
                            borderColor: "var(--border-hairline)",
                            color: "var(--text-secondary)",
                          }}
                        >
                          {it.name}: <strong style={{ color: "var(--text-primary)" }}>{it.qty}</strong>
                        </span>
                      ))}
                      {e.items.length > 3 && (
                        <span className="tabular text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                          +{e.items.length - 3} more
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    {e.photoUrl ? (
                      <button
                        type="button"
                        onClick={() => setSelectedPhoto(e.photoUrl)}
                        className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold"
                        style={{ color: "var(--accent-ink)" }}
                      >
                        <FiImage size={13} /> View proof photo
                      </button>
                    ) : (
                      <span className="text-[11px] italic" style={{ color: "var(--text-subtle)" }}>No proof photo</span>
                    )}
                    {!isViewer && (
                      <button
                        type="button"
                        onClick={() => setEditingEntry(e)}
                        className="console-btn-secondary px-3 py-1 text-[11.5px]"
                      >
                        <FiEdit2 size={11.5} /> Edit
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          )}

          {filteredEntries.length > visibleEntries.length && (
            <div className="flex items-center justify-center gap-3 border-t px-4 py-3 text-[12px]" style={{ borderColor: "var(--border-hairline)", backgroundColor: "var(--bg-surface-2)" }}>
              <span style={{ color: "var(--text-muted)" }}>
                Showing {visibleEntries.length} of {filteredEntries.length} batches
              </span>
              <button
                type="button"
                onClick={() => setVisibleRowLimit((n) => n + 100)}
                className="console-btn-secondary px-3 py-1 text-[11.5px] font-semibold"
              >
                Show 100 more
              </button>
              <button
                type="button"
                onClick={() => setVisibleRowLimit(filteredEntries.length)}
                className="console-btn-secondary px-3 py-1 text-[11.5px]"
              >
                Show all ({filteredEntries.length})
              </button>
            </div>
          )}
        </div>
      )}

      {/* 4. Full Photo Lightbox Modal */}
      {selectedPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 backdrop-blur-sm animate-fade-in"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => setSelectedPhoto(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Challan / Batch Photo Proof"
            className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border"
            style={{
              backgroundColor: "var(--bg-surface)",
              borderColor: "var(--border-hairline)",
              boxShadow: "var(--shadow-lg)",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between border-b px-4 py-3"
              style={{
                borderColor: "var(--border-hairline)",
                backgroundColor: "var(--bg-surface-2)",
              }}
            >
              <span className="flex items-center gap-2 text-[13px] font-semibold" style={{ color: "var(--text-primary)" }}>
                <FiImage size={15} /> Challan / Batch Photo Proof
              </span>
              <div className="flex items-center gap-3">
                <a
                  href={selectedPhoto}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[12px] font-semibold hover:underline"
                  style={{ color: "var(--accent-ink)" }}
                >
                  Open Original
                </a>
                <button
                  type="button"
                  onClick={() => setSelectedPhoto(null)}
                  className="console-btn-secondary h-7 w-7 p-0"
                >
                  <FiX size={15} />
                </button>
              </div>
            </div>

            <div className="flex max-h-[80vh] items-center justify-center overflow-auto bg-black/90 p-3">
              <img
                src={selectedPhoto}
                alt="B2B Proof"
                loading="lazy"
                decoding="async"
                className="max-h-[75vh] w-auto rounded-lg object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && (
        <div
          className="fixed top-5 right-5 z-[100] flex items-center gap-2.5 rounded-xl border px-4 py-3 animate-slide-left"
          style={{
            backgroundColor: "var(--bg-elevated)",
            borderColor: "var(--border-strong)",
            color: "var(--text-primary)",
            boxShadow: "var(--shadow-lg)",
          }}
        >
          <span
            className="flex h-5 w-5 items-center justify-center rounded-full"
            style={{
              backgroundColor: "var(--sem-emerald-bg)",
              color: "var(--sem-emerald-fg)",
              border: "1px solid var(--sem-emerald-bd)",
            }}
          >
            <FiCheck size={12} />
          </span>
          <span className="text-[12.5px] font-semibold">{toastMessage}</span>
        </div>
      )}

      {showProps && <B2BPropertiesModal canDelete={canDelete} derivedClients={uniqueClients} onClose={() => setShowProps(false)} />}

      {showAdd && (
        <B2BAddModal
          clients={uniqueClients}
          defaultDate={dateTo || getTodayStr()}
          actorEmail={actorEmail}
          onClose={() => setShowAdd(false)}
          onSuccess={(msg) => {
            setToastMessage(msg);
            setTimeout(() => setToastMessage(""), 5000);
          }}
        />
      )}

      {editingEntry && (
        <B2BEditModal
          entry={editingEntry}
          canDelete={canDelete}
          actorEmail={actorEmail}
          onClose={() => setEditingEntry(null)}
          onSuccess={(msg) => {
            setToastMessage(msg);
            setTimeout(() => setToastMessage(""), 3500);
          }}
        />
      )}
    </div>
  );
}

/**
 * B2B properties: name + area + location. The manager dashboard reads these
 * so the manager can enter each property's order for the day.
 */
function B2BPropertiesModal({ onClose, canDelete = true, derivedClients = [] }) {
  const [props, setProps] = useState([]);
  const [form, setForm] = useState({ id: null, name: "", area: "", location: "" });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(
    () =>
      onSnapshot(
        collection(db, "b2bProperties"),
        (snap) => {
          setProps(
            snap.docs
              .map((d) => ({ id: d.id, ...d.data() }))
              .sort(
                (a, b) =>
                  String(a.area || "").localeCompare(String(b.area || "")) ||
                  String(a.name).localeCompare(String(b.name))
              )
          );
        },
        (err) => setError(err.message)
      ),
    []
  );

  const save = async (e) => {
    e.preventDefault();
    setError("");
    const name = form.name.trim();
    const area = form.area.trim();
    if (!name) return setError("Enter the property name.");
    if (!area) return setError("Enter the area.");
    const id = form.id || b2bSlug(name);
    if (!form.id && props.some((p) => p.id === id)) return setError("A property with this name already exists.");
    setSaving(true);
    try {
      await setDoc(
        doc(db, "b2bProperties", id),
        {
          name,
          area,
          location: form.location.trim(),
          active: true,
          updatedAt: serverTimestamp(),
          ...(form.id ? {} : { createdAt: serverTimestamp() }),
        },
        { merge: true }
      );
      setForm({ id: null, name: "", area: "", location: "" });
    } catch (err) {
      setError(err.message || "Could not save.");
    }
    setSaving(false);
  };

  const toggle = (p) =>
    updateDoc(doc(db, "b2bProperties", p.id), { active: p.active === false, updatedAt: serverTimestamp() }).catch((err) =>
      setError(err.message)
    );
  const remove = (p) => {
    if (!window.confirm(`Delete ${p.name}? Past entries are not affected.`)) return;
    deleteDoc(doc(db, "b2bProperties", p.id)).catch((err) => setError(err.message));
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 backdrop-blur-sm"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="B2B properties"
        className="relative my-auto flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <div>
            <h2 className="font-display text-[15.5px] font-semibold tracking-[-0.015em]" style={{ color: "var(--text-primary)" }}>
              B2B properties
            </h2>
            <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
              The manager sees these each day and enters their orders
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="console-btn-secondary h-8 w-8 p-0">
            <FiX size={16} />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-[12px] console-scroll">
          {error && (
            <div
              className="rounded-lg border p-3 font-semibold"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              {error}
            </div>
          )}

          <form onSubmit={save} className="grid grid-cols-1 items-end gap-3 sm:grid-cols-3">
            <div>
              <label className={LABEL_CLS}>Property name</label>
              <input
                className="console-input"
                value={form.name}
                disabled={!!form.id}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Area</label>
              <input
                className="console-input"
                value={form.area}
                onChange={(e) => setForm((f) => ({ ...f, area: e.target.value }))}
                placeholder="e.g. Baner"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Location / address</label>
              <input
                className="console-input"
                value={form.location}
                onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
                placeholder="Address or map link"
              />
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <button type="submit" disabled={saving} className="console-btn-primary">
                {saving ? "Saving…" : form.id ? "Save changes" : "Add property"}
              </button>
              {form.id && (
                <button
                  type="button"
                  onClick={() => setForm({ id: null, name: "", area: "", location: "" })}
                  className="console-btn-secondary"
                >
                  Cancel edit
                </button>
              )}
            </div>
          </form>

          <div
            className="divide-y overflow-hidden rounded-xl border"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            {props.length === 0 && derivedClients.length === 0 && (
              <div className="p-4" style={{ color: "var(--text-muted)" }}>No properties yet.</div>
            )}
            {props.length === 0 && derivedClients.length > 0 && (
              <div className="divide-y" style={{ borderColor: "var(--border-hairline)" }}>
                <div className="px-3 py-2 text-[11px] font-medium" style={{ color: "var(--text-muted)", backgroundColor: "var(--bg-surface-2)" }}>
                  Active clients seen in batches (click Add above to save full area &amp; address):
                </div>
                {derivedClients.map((name) => (
                  <div key={name} className="flex items-center justify-between gap-3 p-3">
                    <div className="font-semibold" style={{ color: "var(--text-primary)" }}>{formatB2bClientDisplay(name)}</div>
                    <button
                      type="button"
                      onClick={() => setForm({ id: null, name: formatB2bClientDisplay(name), area: "", location: "" })}
                      className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                    >
                      Configure
                    </button>
                  </div>
                ))}
              </div>
            )}
            {props.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 p-3"
                style={{ borderColor: "var(--border-hairline)" }}
              >
                <div className={p.active === false ? "opacity-50" : ""}>
                  <div className="font-semibold" style={{ color: "var(--text-primary)" }}>{p.name}</div>
                  <div style={{ color: "var(--text-muted)" }}>
                    {p.area}
                    {p.location ? ` · ${p.location}` : ""}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setForm({ id: p.id, name: p.name, area: p.area || "", location: p.location || "" })}
                    className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => toggle(p)}
                    className="console-btn-secondary px-2.5 py-1 text-[11.5px]"
                  >
                    {p.active === false ? "Enable" : "Disable"}
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => remove(p)}
                      className="rounded-lg p-1.5 transition-colors hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)]"
                      style={{ color: "var(--text-muted)" }}
                      aria-label={`Delete ${p.name}`}
                    >
                      <FiTrash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Every date from `from` to `to` (inclusive, YYYY-MM-DD). */
const datesInRange = (from, to) => {
  const out = [];
  const end = new Date(`${to}T00:00:00Z`);
  for (let d = new Date(`${from}T00:00:00Z`); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
};

const MAX_RANGE_DAYS = 62;

/**
 * Adds a B2B batch for one date, or the same batch for every date in a range.
 * Ids match the manager dashboard (date__client__batch), so a day that is
 * already entered is skipped, never overwritten.
 */
function B2BAddModal({ clients, defaultDate, actorEmail = "admin", onClose, onSuccess }) {
  const [form, setForm] = useState({
    client: "",
    batchNo: "1",
    kg: "",
    clothes: "",
    students: "",
    note: "",
    status: "pending",
    isRange: false,
    from: defaultDate,
    to: defaultDate,
    skipSundays: false,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const dates = useMemo(() => {
    if (!form.isRange) return form.from ? [form.from] : [];
    if (!form.from || !form.to || form.to < form.from) return [];
    const all = datesInRange(form.from, form.to);
    return form.skipSundays ? all.filter((d) => new Date(`${d}T00:00:00Z`).getUTCDay() !== 0) : all;
  }, [form.isRange, form.from, form.to, form.skipSundays]);

  const handleSave = async (e) => {
    e.preventDefault();
    setError("");
    const client = form.client.trim();
    if (!client) return setError("Enter the client name.");
    if (dates.length === 0) return setError("Pick a valid date range (From must be on or before To).");
    if (dates.length > MAX_RANGE_DAYS) return setError(`A range can cover at most ${MAX_RANGE_DAYS} days.`);
    if (dates.length > 1 && !window.confirm(`Add ${dates.length} entries for ${client} (${dates[0]} to ${dates[dates.length - 1]})?`)) return;

    setSaving(true);
    try {
      const batchNo = String(form.batchNo || "1").trim();
      let added = 0;
      const skipped = [];
      for (const date of dates) {
        const ref = doc(db, "managerB2bEntries", `${date}__${b2bSlug(client)}__${b2bSlug(batchNo)}`);
        if ((await getDoc(ref)).exists()) {
          skipped.push(date);
          continue;
        }
        const payload = {
          date,
          client,
          batchNo,
          kg: Number(form.kg) || 0,
          clothes: Number(form.clothes) || 0,
          students: Number(form.students) || 0,
          status: form.status,
          note: form.note.trim(),
          photoUrl: "",
          items: [],
        };
        const revenue = calculateBatchRevenue(payload, 1);
        await setDoc(ref, {
          ...payload,
          calculatedRevenue: revenue,
          amount: revenue,
          source: "b2b",
          createdAt: serverTimestamp(),
          createdBy: actorEmail,
          updatedAt: serverTimestamp(),
          updatedBy: actorEmail,
        });
        added += 1;
      }
      onSuccess(
        `Added ${added} B2B entr${added === 1 ? "y" : "ies"}${
          skipped.length ? `; skipped ${skipped.length} already entered (${skipped.slice(0, 3).join(", ")}${skipped.length > 3 ? "…" : ""})` : ""
        }.`
      );
      onClose();
    } catch (err) {
      setError(err.message || "Failed to add entry.");
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 backdrop-blur-sm"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Add B2B entry"
        className="relative my-auto flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <div>
            <h2 className="font-display text-[15.5px] font-semibold tracking-[-0.015em]" style={{ color: "var(--text-primary)" }}>
              Add B2B entry
            </h2>
            <p className="text-[12px]" style={{ color: "var(--text-muted)" }}>
              One date, or the same batch for every date in a range
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="console-btn-secondary h-8 w-8 p-0">
            <FiX size={16} />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 space-y-4 overflow-y-auto p-5 text-[12px] console-scroll">
          {error && (
            <div
              className="rounded-lg border p-3 font-semibold"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              {error}
            </div>
          )}

          <label className="flex cursor-pointer items-center gap-2 font-semibold" style={{ color: "var(--text-primary)" }}>
            <input
              type="checkbox"
              checked={form.isRange}
              onChange={(e) => set({ isRange: e.target.checked, to: form.to < form.from ? form.from : form.to })}
              className="accent-[var(--accent)]"
            />
            Add for a date range
          </label>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>{form.isRange ? "From" : "Date"}</label>
              <input
                type="date"
                value={form.from}
                onChange={(e) => set({ from: e.target.value, to: form.to < e.target.value ? e.target.value : form.to })}
                className="console-input tabular"
                required
              />
            </div>
            {form.isRange && (
              <div>
                <label className={LABEL_CLS}>To</label>
                <input
                  type="date"
                  value={form.to}
                  min={form.from}
                  onChange={(e) => set({ to: e.target.value })}
                  className="console-input tabular"
                  required
                />
              </div>
            )}
          </div>

          {form.isRange && (
            <label className="flex cursor-pointer items-center gap-2 font-medium" style={{ color: "var(--text-secondary)" }}>
              <input
                type="checkbox"
                checked={form.skipSundays}
                onChange={(e) => set({ skipSundays: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              Skip Sundays
            </label>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>Client</label>
              <input
                list="b2b-add-clients"
                type="text"
                value={form.client}
                onChange={(e) => set({ client: e.target.value })}
                className="console-input"
                required
              />
              <datalist id="b2b-add-clients">
                {clients.map((c) => <option key={c} value={c} />)}
              </datalist>
            </div>
            <div>
              <label className={LABEL_CLS}>Batch No.</label>
              <input
                type="text"
                value={form.batchNo}
                onChange={(e) => set({ batchNo: e.target.value })}
                className="console-input tabular"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className={LABEL_CLS}>Weight (kg)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={form.kg}
                onChange={(e) => set({ kg: e.target.value })}
                className="console-input tabular"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Clothes</label>
              <input
                type="number"
                min="0"
                value={form.clothes}
                onChange={(e) => set({ clothes: e.target.value })}
                className="console-input tabular"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Students</label>
              <input
                type="number"
                min="0"
                value={form.students}
                onChange={(e) => set({ students: e.target.value })}
                className="console-input tabular"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className={LABEL_CLS}>Status</label>
              <select value={form.status} onChange={(e) => set({ status: e.target.value })} className="console-input">
                <option value="pending">Pending</option>
                <option value="verified">Verified</option>
              </select>
            </div>
            <div>
              <label className={LABEL_CLS}>Note</label>
              <input type="text" value={form.note} onChange={(e) => set({ note: e.target.value })} className="console-input" />
            </div>
          </div>

          <p className="text-[11.5px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
            {dates.length > 0
              ? `Will add ${dates.length} entr${dates.length === 1 ? "y" : "ies"}${
                  dates.length > 1 ? ` (${dates[0]} to ${dates[dates.length - 1]})` : ` for ${dates[0]}`
                }. Days already entered for this client and batch are skipped.`
              : "Pick a date."}
          </p>

          <button type="submit" disabled={saving} className="console-btn-primary w-full py-2.5">
            {saving ? "Saving…" : "Add entries"}
          </button>
        </form>
      </div>
    </div>
  );
}

function B2BEditModal({ entry, onClose, onSuccess, canDelete = true, actorEmail = "admin" }) {
  const [form, setForm] = useState(() => ({
    date: entry.date || "",
    client: entry.client || "",
    batchNo: entry.batchNo || "1",
    kg: entry.kg ?? "",
    clothes: entry.clothes ?? "",
    students: entry.students ?? "",
    note: entry.note || "",
    status: entry.status || "pending",
    photoUrl: entry.photoUrl || "",
    items: Array.isArray(entry.items) ? entry.items.map((it) => ({ name: it.name || "", qty: it.qty ?? "" })) : [],
  }));
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState("");

  const handleDelete = async () => {
    if (!window.confirm(`Are you sure you want to permanently delete this ${form.client} batch #${form.batchNo}? This cannot be undone.`)) {
      return;
    }
    setDeleting(true);
    try {
      await deleteDoc(doc(db, "managerB2bEntries", entry.id));
      await recordDeletionReport({
        category: "order_delete",
        actionLabel: `Deleted B2B batch ${form.client} #${form.batchNo}`,
        records: [
          {
            id: entry.id,
            client: form.client,
            date: form.date,
            batchNo: form.batchNo,
            amount: entry.calculatedRevenue ?? entry.amount ?? "",
            collection: "managerB2bEntries",
          },
        ],
        app: "b2b_portal",
      }).catch(() => {});
      onSuccess?.("B2B batch deleted successfully!");
      onClose();
    } catch (err) {
      alert(`Delete failed: ${err.message}`);
      setDeleting(false);
    }
  };

  const isH99 = isHostel99Client(form.client);
  const partnerItems = useMemo(() => getItemsForPartner(form.client), [form.client]);

  const updateItems = (newItems) => {
    const autoW = calculateB2bWeight(newItems, form.client);
    const totalPcs = newItems.reduce((s, it) => s + (Number(it.qty) || 0), 0);
    setForm((f) => ({
      ...f,
      items: newItems,
      kg: autoW > 0 ? autoW : f.kg,
      clothes: totalPcs > 0 ? totalPcs : f.clothes,
    }));
  };

  const handleItemChange = (index, field, value) => {
    const updated = form.items.map((it, idx) => (idx === index ? { ...it, [field]: value } : it));
    updateItems(updated);
  };

  const addItem = (name = "", qty = 1) => {
    const updated = [...form.items, { name, qty }];
    updateItems(updated);
  };

  const removeItem = (index) => {
    const updated = form.items.filter((_, idx) => idx !== index);
    updateItems(updated);
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError("");

    try {
      const cleanItems = form.items
        .filter((it) => it.name.trim() && Number(it.qty) > 0)
        .map((it) => ({ name: it.name.trim(), qty: Number(it.qty) }));

      const cleanKg = Number(form.kg) || 0;
      const cleanClothes = cleanItems.length > 0
        ? cleanItems.reduce((s, it) => s + it.qty, 0)
        : Number(form.clothes) || 0;

      const payload = {
        date: form.date,
        client: form.client.trim(),
        batchNo: String(form.batchNo || "1").trim(),
        kg: cleanKg,
        clothes: cleanClothes,
        students: Number(form.students) || 0,
        status: form.status,
        note: form.note.trim(),
        photoUrl: form.photoUrl.trim(),
        items: cleanItems,
        updatedAt: serverTimestamp(),
        updatedBy: actorEmail,
      };

      const newRev = calculateBatchRevenue(payload, entry.h99BatchesOnDate || 1);
      const hasManual = entry.manualAmount != null && entry.manualAmount !== "" && Number.isFinite(Number(entry.manualAmount));
      payload.calculatedRevenue = newRev;
      payload.amount = hasManual ? Number(entry.manualAmount) : newRev;

      const docRef = doc(db, "managerB2bEntries", entry.id);
      await updateDoc(docRef, payload);

      onSuccess("B2B entry updated successfully!");
      onClose();
    } catch (err) {
      setError(err.message || "Failed to update entry.");
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto p-4 backdrop-blur-sm animate-fade-in"
      style={{ backgroundColor: "var(--bg-overlay)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Edit B2B Entry"
        className="relative my-auto flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border"
        style={{
          backgroundColor: "var(--bg-surface)",
          borderColor: "var(--border-hairline)",
          boxShadow: "var(--shadow-lg)",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="flex items-center justify-between border-b px-5 py-4"
          style={{
            borderColor: "var(--border-hairline)",
            backgroundColor: "var(--bg-surface-2)",
          }}
        >
          <div>
            <h2 className="font-display text-[15.5px] font-semibold tracking-[-0.015em]" style={{ color: "var(--text-primary)" }}>
              Edit B2B Entry
            </h2>
            <p className="tabular text-[12px]" style={{ color: "var(--text-muted)" }}>
              {entry.client} · Batch #{entry.batchNo} · {entry.date}
            </p>
          </div>
          <button type="button" aria-label="Close" onClick={onClose} className="console-btn-secondary h-8 w-8 p-0">
            <FiX size={16} />
          </button>
        </div>

        <form onSubmit={handleSave} className="flex-1 space-y-4 overflow-y-auto p-5 text-[12px] console-scroll">
          {error && (
            <div
              className="rounded-lg border p-3 font-semibold"
              style={{
                backgroundColor: "var(--sem-rose-bg)",
                borderColor: "var(--sem-rose-bd)",
                color: "var(--sem-rose-fg)",
              }}
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className={LABEL_CLS}>Date</label>
              <input
                type="date"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                className="console-input tabular"
                required
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Client</label>
              <input
                type="text"
                value={form.client}
                onChange={(e) => setForm((f) => ({ ...f, client: e.target.value }))}
                className="console-input"
                required
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Batch No.</label>
              <input
                type="text"
                value={form.batchNo}
                onChange={(e) => setForm((f) => ({ ...f, batchNo: e.target.value }))}
                className="console-input tabular"
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <div className="mb-1 flex items-center justify-between gap-1">
                <label className="text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                  Weight (KG)
                </label>
                {isH99 && <span className="text-[10px] font-semibold" style={{ color: "var(--accent-ink)" }}>Auto</span>}
              </div>
              <input
                type="number"
                step="0.1"
                min="0"
                value={form.kg}
                onChange={(e) => setForm((f) => ({ ...f, kg: e.target.value }))}
                className="console-input tabular"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Clothes (Pcs)</label>
              <input
                type="number"
                min="0"
                value={form.items.length ? form.items.reduce((s, it) => s + (Number(it.qty) || 0), 0) : form.clothes}
                onChange={(e) => setForm((f) => ({ ...f, clothes: e.target.value }))}
                disabled={form.items.length > 0}
                className="console-input tabular"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Students</label>
              <input
                type="number"
                min="0"
                value={form.students}
                onChange={(e) => setForm((f) => ({ ...f, students: e.target.value }))}
                className="console-input tabular"
                placeholder="Optional"
              />
            </div>
            <div>
              <label className={LABEL_CLS}>Status</label>
              <select
                value={form.status}
                onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
                className="console-input"
              >
                <option value="pending">Pending</option>
                <option value="verified">Verified</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
          </div>

          <div className="pt-1">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <label className="text-[10.5px] font-semibold uppercase tracking-[0.05em]" style={{ color: "var(--text-muted)" }}>
                Item Breakdown {isH99 ? "(Hostel 99 Linen — Weights Auto-Calculated)" : ""}
              </label>
              <button
                type="button"
                onClick={() => {
                  const existing = new Set(form.items.map((it) => it.name.toLowerCase()));
                  const toAdd = partnerItems.filter((name) => !existing.has(name.toLowerCase())).map((name) => ({ name, qty: 1 }));
                  updateItems([...form.items, ...toAdd]);
                }}
                className="console-btn-secondary px-2.5 py-1 text-[11px]"
              >
                + Pre-fill Catalogue
              </button>
            </div>

            <div className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-1.5 console-scroll">
              {partnerItems.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => {
                    const idx = form.items.findIndex((it) => it.name.toLowerCase() === name.toLowerCase());
                    if (idx >= 0) {
                      handleItemChange(idx, "qty", (Number(form.items[idx].qty) || 0) + 1);
                    } else {
                      addItem(name, 1);
                    }
                  }}
                  className="shrink-0 rounded-md border px-2 py-0.5 text-[10.5px] font-medium transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-ink)]"
                  style={{
                    backgroundColor: "var(--bg-surface-2)",
                    borderColor: "var(--border-hairline)",
                    color: "var(--text-secondary)",
                  }}
                >
                  + {name}
                </button>
              ))}
            </div>

            <div className="max-h-40 space-y-2 overflow-y-auto pr-1 console-scroll">
              {form.items.map((it, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={it.name}
                    onChange={(e) => handleItemChange(idx, "name", e.target.value)}
                    placeholder="Item name"
                    className="console-input flex-1 py-1.5"
                  />
                  <input
                    type="number"
                    min="0"
                    value={it.qty}
                    onChange={(e) => handleItemChange(idx, "qty", e.target.value)}
                    placeholder="Qty"
                    className="console-input tabular w-20 py-1.5 text-center"
                  />
                  <button
                    type="button"
                    onClick={() => removeItem(idx)}
                    className="rounded-lg p-1.5 transition-colors hover:bg-[var(--sem-rose-bg)] hover:text-[var(--sem-rose-fg)]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <FiTrash2 size={14} />
                  </button>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => addItem("", 1)}
              className="mt-2 inline-flex items-center gap-1 text-[12px] font-semibold hover:underline"
              style={{ color: "var(--accent-ink)" }}
            >
              <FiPlus size={13} /> Add item
            </button>
          </div>

          <div>
            <label className={LABEL_CLS}>Note</label>
            <input
              type="text"
              value={form.note}
              onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
              placeholder="e.g. Sent for deep wash, special handling"
              className="console-input"
            />
          </div>

          <div>
            <label className={LABEL_CLS}>Proof Photo URL</label>
            <input
              type="text"
              value={form.photoUrl}
              onChange={(e) => setForm((f) => ({ ...f, photoUrl: e.target.value }))}
              placeholder="https://..."
              className="console-input"
            />
          </div>

          <div
            className="flex flex-wrap items-center justify-between gap-3 border-t pt-4"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            {canDelete ? (
              <button
                type="button"
                onClick={handleDelete}
                disabled={saving || deleting}
                className="console-btn-danger py-2"
              >
                <FiTrash2 size={13.5} /> {deleting ? "Deleting..." : "Delete Batch"}
              </button>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={saving || deleting}
                className="console-btn-secondary py-2"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || deleting}
                className="console-btn-primary py-2 px-5"
              >
                {saving ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
