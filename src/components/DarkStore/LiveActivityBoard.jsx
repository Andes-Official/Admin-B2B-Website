import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { collection, getDocs, query, where } from "firebase/firestore";
import {
  FiActivity,
  FiAlertTriangle,
  FiCalendar,
  FiCheckCircle,
  FiClock,
  FiCoffee,
  FiDownload,
  FiExternalLink,
  FiFileText,
  FiLayers,
  FiMapPin,
  FiNavigation,
  FiPackage,
  FiPhone,
  FiRotateCcw,
  FiSearch,
  FiTruck,
  FiUser,
  FiUserCheck,
  FiUserX,
  FiX,
} from "react-icons/fi";
import { useTheme } from "../../context/ThemeContext";
import { applyLeafletEsriBasemap, MAP_THEME_OPTIONS } from "../../utils/mapThemes";
import { db } from "../../firebase";
import { bagDisplayCode, effectiveOrderStatus, isTerminalOrderStatus, laneMeta, resolveOrderRouteDate, stageMeta, todayIstStr } from "../../utils/darkStore";
import { canonicalAreaForOrder, fullAddressForOrder } from "../Shared/RiderAssignModal";
import {
  formatBreakPolicySummary,
  formatHhmm12,
  hhmmToMins,
  resolveWorkerSchedule,
} from "../../utils/orderBagDetails";
import { STORE_HQ } from "../../utils/puneAreas";
import { downloadCsvFile, downloadExcelFile, downloadPdfReport } from "../../utils/walletExport";

const LOG_LABELS = {
  check_in: "Checked In",
  break_start: "Started Break",
  break_end: "Returned from Break",
  check_out: "Checked Out",
  checked_out_stale: "Auto-Closed Stale Shift",
  block_check_out: "Finished Shift Block",
  role_switched: "Switched Active Role",
  self_reopen_shift: "Restarted Shift on App",
  shift_reopened: "Re-Check-In Allowed",
  signed_out_while_checked_in: "Signed Out While Checked In",
  slot_override_rack_full: "Rack Full · Moved Slot",
  slot_override_undone: "Undid Slot Move",
  bag_swapped: "Swapped Bag",
  bag_added_split: "Added Split Bag",
  bag_moved_order: "Moved Bag to Order",
  qr_pasted: "Pasted New QR",
  qr_paste_undone: "Undid QR Paste",
  bag_code_replaced: "Linked Old -> New QR",
};

function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fmtDistance(m) {
  if (!Number.isFinite(m)) return "—";
  if (m < 1000) return `${Math.round(m)}m`;
  return `${(m / 1000).toFixed(2)} km`;
}

function buildWorkerGpsTrail(shift, logs = []) {
  const points = [];
  const pushPt = (raw, label, kind) => {
    if (!raw || raw.lat == null || raw.lng == null) return;
    const lat = Number(raw.lat);
    const lng = Number(raw.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const tsMs =
      Number(raw.tsMs || raw.capturedAtMs || 0) ||
      (typeof raw.at === "number" ? raw.at : 0) ||
      (raw.timestamp ? tsToDate(raw.timestamp)?.getTime() || 0 : 0);
    const acc = Number(raw.acc ?? raw.accuracy ?? 0);
    points.push({
      lat,
      lng,
      tsMs,
      accuracy: Number.isFinite(acc) ? acc : 0,
      label,
      kind,
      provider: raw.provider || "",
      distFromHqM: haversineMeters(STORE_HQ.lat, STORE_HQ.lng, lat, lng),
      mapsUrl: raw.mapsUrl || `https://www.google.com/maps?q=${lat},${lng}`,
    });
  };
  if (shift) {
    pushPt(shift.check_in_location, "Check-In", "check_in");
    pushPt(shift.break_start_location, "Break Started", "break_start");
    pushPt(shift.break_end_location, "Returned from Break", "break_end");
    pushPt(shift.check_out_location, "Check-Out", "check_out");
    if (Array.isArray(shift.location_pings)) {
      for (const p of shift.location_pings) {
        const k = String(p?.kind || "auto_15m");
        const lbl =
          k === "auto_15m" || k === "ping"
            ? "15m Auto Ping"
            : k === "role_switched"
              ? "Role Switch"
              : LOG_LABELS[k] || k;
        pushPt(p, lbl, k);
      }
    }
  }
  for (const l of logs || []) {
    if (l?.location?.lat != null && l?.location?.lng != null) {
      pushPt(
        {
          ...l.location,
          capturedAtMs: l.location.capturedAtMs || Number(l.timestampMs || 0) || tsToDate(l.timestamp)?.getTime() || 0,
        },
        LOG_LABELS[l.action] || l.action || "Event",
        l.action || "log"
      );
    }
  }
  points.sort((a, b) => (a.tsMs || 0) - (b.tsMs || 0));
  const deduped = [];
  for (const pt of points) {
    const prev = deduped[deduped.length - 1];
    if (
      prev &&
      Math.abs((pt.tsMs || 0) - (prev.tsMs || 0)) < 60000 &&
      Math.abs(pt.lat - prev.lat) < 0.0001 &&
      Math.abs(pt.lng - prev.lng) < 0.0001
    ) {
      continue;
    }
    deduped.push(pt);
  }
  return deduped;
}

function shiftDateIst(offsetDays = 0) {
  return new Date(Date.now() + 5.5 * 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10);
}

function fmtAgo(ms, nowMs) {
  if (!ms) return "";
  const mins = Math.max(0, Math.round((nowMs - ms) / 60000));
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function WorkerGpsLeafletMap({ trail = [] }) {
  const { isDark } = useTheme();
  const [mapTheme, setMapTheme] = useState("auto");
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayersRef = useRef([]);
  const layerRef = useRef(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return undefined;
    const center = trail.length > 0 ? [trail[trail.length - 1].lat, trail[trail.length - 1].lng] : [STORE_HQ.lat, STORE_HQ.lng];
    const map = L.map(el, { center, zoom: 15, zoomControl: true });
    applyLeafletEsriBasemap(L, map, mapTheme, isDark, tileLayersRef);
    const layer = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerRef.current = layer;
    const t = window.setTimeout(() => map.invalidateSize({ animate: false }), 180);
    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      tileLayersRef.current = [];
      layerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current) return;
    applyLeafletEsriBasemap(L, mapRef.current, mapTheme, isDark, tileLayersRef);
    tileLayersRef.current.forEach((l) => {
      if (typeof l.bringToBack === "function") l.bringToBack();
    });
  }, [mapTheme, isDark]);

  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    const hqIcon = L.divIcon({
      className: "",
      html: `<div style="background:#1390f1;color:#ffffff;border:2px solid #fff;border-radius:999px;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:10px;box-shadow:0 2px 6px rgba(0,0,0,0.45);">HQ</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
    L.marker([STORE_HQ.lat, STORE_HQ.lng], { icon: hqIcon })
      .bindPopup(`<strong>${STORE_HQ.label}</strong>`)
      .addTo(layer);

    const bounds = [[STORE_HQ.lat, STORE_HQ.lng]];
    if (trail.length > 1) {
      L.polyline(
        trail.map((p) => [p.lat, p.lng]),
        { color: "#059669", weight: 3, opacity: 0.85, dashArray: "6 5" }
      ).addTo(layer);
    }
    trail.forEach((p, idx) => {
      bounds.push([p.lat, p.lng]);
      const isLast = idx === trail.length - 1;
      const bg =
        p.kind === "check_in"
          ? "#059669"
          : p.kind === "check_out"
            ? "#dc2626"
            : p.kind === "break_start" || p.kind === "break_end"
              ? "#d97706"
              : "#2563eb";
      const icon = L.divIcon({
        className: "",
        html: `<div style="background:${bg};color:#fff;border:${isLast ? "3px solid #fde047" : "2px solid #fff"};border-radius:999px;width:${isLast ? 26 : 22}px;height:${isLast ? 26 : 22}px;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:10px;box-shadow:0 2px 6px rgba(0,0,0,0.3);">${idx + 1}</div>`,
        iconSize: [isLast ? 26 : 22, isLast ? 26 : 22],
        iconAnchor: [isLast ? 13 : 11, isLast ? 13 : 11],
      });
      L.marker([p.lat, p.lng], { icon })
        .bindPopup(
          `<div style="font-size:12px;"><strong>#${idx + 1} ${p.label}</strong><br/>${fmtTime(p.tsMs)} IST<br/>±${Math.round(p.accuracy)}m · ${fmtDistance(p.distFromHqM)} from HQ</div>`
        )
        .addTo(layer);
    });
    if (bounds.length === 1) {
      map.setView(bounds[0], 15);
    } else {
      map.fitBounds(bounds, { padding: [34, 34], maxZoom: 16 });
    }
    window.setTimeout(() => map.invalidateSize({ animate: false }), 120);
  }, [trail]);

  return (
    <div className="relative">
      <div ref={containerRef} className="h-64 w-full rounded-xl border border-[var(--border-hairline)] overflow-hidden bg-[var(--bg-surface-2)]" />
      <div className="absolute right-2 top-2 z-[400] flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 p-0.5 shadow-sm backdrop-blur-sm">
        {MAP_THEME_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => setMapTheme(opt.id)}
            className={`rounded-md px-1.5 py-0.5 text-[9.5px] font-bold transition ${
              mapTheme === opt.id
                ? "bg-[#1390f1] text-white"
                : "text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function tsToDate(val) {
  if (!val) return null;
  if (typeof val?.toDate === "function") return val.toDate();
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  if (typeof val === "number" && Number.isFinite(val)) return new Date(val < 1e12 ? val * 1000 : val);
  if (typeof val?.seconds === "number") return new Date(val.seconds * 1000);
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d;
}

function fmtTime(val) {
  const d = tsToDate(val);
  if (!d) return "—";
  return d.toLocaleTimeString("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function fmtDuration(mins) {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

function istNowMins() {
  const d = new Date(Date.now() + 5.5 * 3600e3);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}

function toIstDay(val) {
  const d = tsToDate(val);
  if (!d) return "";
  return new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
}

function workerCanHandleBag(worker, bag) {
  const role = String(worker?.store_role || "").toLowerCase();
  const roles = new Set([role, ...(Array.isArray(worker?.roles) ? worker.roles : [])]);
  if (roles.has("manager")) return true;
  const lane = String(bag?.service_lane || "wash_fold");
  const stage = String(bag?.bag_stage || "at_store_intake");
  if (roles.has("washer")) {
    if (lane === "iron_only") return false;
    if (lane === "shoes") return stage === "at_store_intake" || stage === "sun_drying" || stage === "in_wash_dry";
    return stage === "at_store_intake" || stage === "pre_treating" || stage === "in_wash_dry";
  }
  if (roles.has("ironing_folding")) {
    if (lane === "iron_only" && stage === "at_store_intake") return true;
    return stage === "ready_for_finishing" || stage === "in_finishing";
  }
  if (roles.has("shoe_tech")) {
    return lane === "shoes" && (stage === "at_store_intake" || stage === "in_wash_dry" || stage === "sun_drying");
  }
  if (roles.has("tagging")) return stage === "at_store_intake";
  return false;
}

const WORKER_COLUMNS = [
  {
    id: "working",
    title: "Currently Working",
    subtitle: "Active on floor & processing",
    barClass: "bg-emerald-600",
    headerBg: "bg-emerald-50/90 border-emerald-200 text-emerald-950",
    countBg: "bg-emerald-600 text-white",
    icon: FiUserCheck,
  },
  {
    id: "idle",
    title: "Signed In / Idle",
    subtitle: "On floor or between shifts",
    barClass: "bg-blue-600",
    headerBg: "bg-blue-50/90 border-blue-200 text-blue-950",
    countBg: "bg-blue-600 text-white",
    icon: FiClock,
  },
  {
    id: "on_break",
    title: "On Break",
    subtitle: "Timed break active",
    barClass: "bg-amber-500",
    headerBg: "bg-amber-50/90 border-amber-200 text-amber-950",
    countBg: "bg-amber-500 text-white",
    icon: FiCoffee,
  },
  {
    id: "signed_out",
    title: "Signed Out / Off Shift",
    subtitle: "Checked out or not yet signed in",
    barClass: "bg-slate-500",
    headerBg: "bg-slate-100 border-slate-200 text-slate-800",
    countBg: "bg-slate-600 text-white",
    icon: FiUserX,
  },
];

const RIDER_COLUMNS = [
  {
    id: "pickup",
    title: "On Pickup",
    subtitle: "Picking up from customers",
    barClass: "bg-sky-600",
    headerBg: "bg-sky-50/90 border-sky-200 text-sky-950",
    countBg: "bg-sky-600 text-white",
    icon: FiTruck,
  },
  {
    id: "delivery",
    title: "Out for Delivery",
    subtitle: "Delivering ready bags",
    barClass: "bg-indigo-600",
    headerBg: "bg-indigo-50/90 border-indigo-200 text-indigo-950",
    countBg: "bg-indigo-600 text-white",
    icon: FiPackage,
  },
  {
    id: "available",
    title: "Available / On Duty",
    subtitle: "Online & ready for legs",
    barClass: "bg-emerald-600",
    headerBg: "bg-emerald-50/90 border-emerald-200 text-emerald-950",
    countBg: "bg-emerald-600 text-white",
    icon: FiUserCheck,
  },
  {
    id: "offline",
    title: "Off Duty / Signed Out",
    subtitle: "No active duty session",
    barClass: "bg-slate-500",
    headerBg: "bg-slate-100 border-slate-200 text-slate-800",
    countBg: "bg-slate-600 text-white",
    icon: FiUserX,
  },
];

export default function LiveActivityBoard({
  workers = [],
  shifts = [],
  riderShifts = [],
  riderDailyOrderCap = 20,
  activityLogs = [],
  bagHistory = [],
  riders = [],
  orders = [],
  bags = [],
  selectedDate,
  onDateChange,
  isToday = true,
  loadingHistory = false,
  canEdit = false,
  onEditWorkerBreak,
  onReopenShift,
  onDismissSignOutWarning,
  onInspectBag,
}) {
  const [boardType, setBoardType] = useState("both"); // workers | riders | both
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [selectedEntity, setSelectedEntity] = useState(null); // { type: 'worker'|'rider', id }
  const [drawerTab, setDrawerTab] = useState("overview"); // overview | location | history
  const [workerHistoryRows, setWorkerHistoryRows] = useState([]);
  const [loadingWorkerHistory, setLoadingWorkerHistory] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [exporting, setExporting] = useState("");

  useEffect(() => {
    setDrawerTab("overview");
    setWorkerHistoryRows([]);
  }, [selectedEntity?.id, selectedEntity?.type]);

  useEffect(() => {
    if (drawerTab !== "history" || !selectedEntity || selectedEntity.type !== "worker") return undefined;
    let alive = true;
    setLoadingWorkerHistory(true);
    getDocs(query(collection(db, "worker_shifts"), where("workerId", "==", selectedEntity.id)))
      .then((snap) => {
        if (!alive) return;
        const rows = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")))
          .slice(0, 30);
        setWorkerHistoryRows(rows);
      })
      .catch(() => { if (alive) setWorkerHistoryRows([]); })
      .finally(() => { if (alive) setLoadingWorkerHistory(false); });
    return () => { alive = false; };
  }, [drawerTab, selectedEntity]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  const shiftByWorker = useMemo(() => {
    const m = new Map();
    for (const s of shifts || []) {
      if (s.workerId) m.set(s.workerId, s);
    }
    return m;
  }, [shifts]);

  const activeBags = useMemo(
    () => (bags || []).filter((b) => ["assigned", "at_store", "out_for_delivery", "in_use"].includes(String(b?.status || "").toLowerCase())),
    [bags]
  );

  const slotAuditEvents = useMemo(() => {
    const auditTypes = new Set([
      "slot_override_rack_full",
      "slot_override_undone",
      "bag_swapped",
      "bag_added_split",
      "bag_moved_order",
      "qr_pasted",
      "qr_paste_undone",
      "bag_code_replaced",
    ]);
    return (bagHistory || [])
      .filter((ev) => auditTypes.has(ev.event || ev.action))
      .sort((a, b) => Number(tsToDate(b.timestamp || b.at)?.getTime() || 0) - Number(tsToDate(a.timestamp || a.at)?.getTime() || 0));
  }, [bagHistory]);

  // Build worker Trello cards with done vs pending intelligence
  const workerCards = useMemo(() => {
    const curIstMins = istNowMins();
    return (workers || []).map((w) => {
      const sh = shiftByWorker.get(w.id) || null;
      const email = String(w.internal_email || "").toLowerCase();
      const myLogs = (activityLogs || [])
        .filter((l) => l.workerId === w.id)
        .sort((a, b) => Number(tsToDate(b.timestamp || b.timestampMs)?.getTime() || 0) - Number(tsToDate(a.timestamp || a.timestampMs)?.getTime() || 0));

      const myBagEvents = (bagHistory || [])
        .filter((ev) => {
          const evWid = String(ev.worker_id || "").trim();
          const evActor = String(ev.actor_id || "").toLowerCase();
          const evWName = String(ev.worker_name || "").toLowerCase();
          return (
            evWid === w.id ||
            evActor === `worker_${w.id}`.toLowerCase() ||
            (email && evActor === email) ||
            (w.name && evWName === w.name.toLowerCase())
          );
        })
        .sort((a, b) => Number(tsToDate(b.timestamp || b.at)?.getTime() || 0) - Number(tsToDate(a.timestamp || a.at)?.getTime() || 0));

      const completedOrderIds = new Set();
      const touchedOrderIds = new Set();
      for (const ev of myBagEvents) {
        if (ev.order_id) {
          touchedOrderIds.add(String(ev.order_id));
          if (ev.event === "ready_for_dispatch" || ev.event === "ready_for_finishing" || ev.event === "tagged") {
            completedOrderIds.add(String(ev.order_id));
          }
        }
      }

      const st = String(sh?.status || "").toLowerCase();
      const checkedOut = st === "checked_out" || Boolean(sh?.check_out_at && st !== "between_blocks" && st !== "reopened");
      const betweenBlocks = st === "between_blocks";
      const reopened = st === "reopened" && !checkedOut;
      const onBreak = Boolean(sh?.break_start_at && !sh?.break_end_at && !checkedOut && !reopened);
      const checkedIn = Boolean(sh?.check_in_at && !checkedOut && !reopened && !betweenBlocks);

      // Break elapsed & compliance (preserve 0 / no_break)
      const schedule = resolveWorkerSchedule(w);
      const breakPolicyText = formatBreakPolicySummary(w);
      const isNoBreak = breakPolicyText === "No breaks" || sh?.break_policy_mode === "no_break";
      const rawAllow =
        sh?.break_allowance_mins !== undefined && sh?.break_allowance_mins !== null
          ? Number(sh.break_allowance_mins)
          : (w.break_window_allowance_mins !== undefined && w.break_window_allowance_mins !== null
              ? Number(w.break_window_allowance_mins)
              : (w.break_duration_mins !== undefined && w.break_duration_mins !== null
                  ? Number(w.break_duration_mins)
                  : (w.break_allowance_mins !== undefined && w.break_allowance_mins !== null
                      ? Number(w.break_allowance_mins)
                      : 60)));
      const allowance = isNoBreak ? 0 : (Number.isFinite(rawAllow) ? Math.max(0, rawAllow) : 60);
      const grace = Number(w.break_grace_mins || 0);
      let activeBreakMins = 0;
      if (onBreak && sh?.break_start_at) {
        const bs = tsToDate(sh.break_start_at);
        if (bs) activeBreakMins = Math.max(0, Math.round((nowMs - bs.getTime()) / 60000));
      }
      const recordedBreakMins = Number(sh?.break_minutes || 0);
      const totalBreakMins = onBreak ? recordedBreakMins + activeBreakMins : recordedBreakMins;
      const breakOverdue = allowance > 0 && (Boolean(sh?.break_overdue) || totalBreakMins > allowance + grace);
      const gpsTrail = buildWorkerGpsTrail(sh, myLogs);
      const lastPingMs = gpsTrail.length > 0 ? gpsTrail[gpsTrail.length - 1].tsMs : 0;
      const winStart = hhmmToMins(w.break_window_start);
      const winEnd = hhmmToMins(w.break_window_end);
      let breakOutsideWindow = Boolean(sh?.break_outside_window);
      if (onBreak && sh?.break_start_at && winStart != null && winEnd != null) {
        const bsDate = tsToDate(sh.break_start_at);
        if (bsDate) {
          const istD = new Date(bsDate.getTime() + 5.5 * 3600e3);
          const bsMins = istD.getUTCHours() * 60 + istD.getUTCMinutes();
          if (bsMins < winStart || bsMins > winEnd) breakOutsideWindow = true;
        }
      }

      // Worked mins
      const activeCheckInDate = tsToDate(sh?.check_in_at);
      const sessionElapsed = (checkedIn || onBreak) && activeCheckInDate ? Math.max(0, Math.round((nowMs - activeCheckInDate.getTime()) / 60000)) : 0;
      const workedMins = isToday && (checkedIn || onBreak)
        ? Number(sh?.worked_minutes || 0) + Math.max(0, sessionElapsed - activeBreakMins)
        : Number(sh?.worked_minutes || 0);

      // Last activity timestamp (shift log OR bag event)
      const latestLogDate = tsToDate(myLogs[0]?.timestamp || myLogs[0]?.timestampMs);
      const latestBagDate = tsToDate(myBagEvents[0]?.timestamp || myBagEvents[0]?.at);
      const lastEventDate =
        latestLogDate && latestBagDate
          ? (latestLogDate > latestBagDate ? latestLogDate : latestBagDate)
          : (latestLogDate || latestBagDate);
      const minsSinceLast = lastEventDate ? Math.max(0, Math.round((nowMs - lastEventDate.getTime()) / 60000)) : 999;

      // Determine Kanban column
      const bagsDone = Math.max(Number(sh?.bags_processed || 0), myBagEvents.length);
      let column = "signed_out";
      let subStatus = checkedOut ? "Checked Out" : "Not Signed In";
      if (onBreak) {
        column = "on_break";
        subStatus = betweenBlocks ? "Break Between Shifts" : "On Break";
      } else if (checkedIn) {
        const recentlyCheckedIn = activeCheckInDate && Math.round((nowMs - activeCheckInDate.getTime()) / 60000) <= 45;
        const activeOnBags = bagsDone > 0 || (latestBagDate && Math.round((nowMs - latestBagDate.getTime()) / 60000) <= 60);
        if (!isToday) {
          // Viewing past date & still checked in -> flag incomplete sign-out, put in idle/working
          column = bagsDone > 0 ? "working" : "idle";
          subStatus = "Shift Not Closed";
        } else if (activeOnBags || recentlyCheckedIn || minsSinceLast <= 45) {
          column = "working";
          subStatus = bagsDone > 0 ? "Active Floor Work" : "Checked In";
        } else {
          column = "idle";
          subStatus = `Idle (${minsSinceLast}m)`;
        }
      } else if (betweenBlocks || reopened) {
        column = "idle";
        subStatus = reopened ? "Re-Check-In Allowed" : "Between Shift Blocks";
      }

      // What they DID (merged timeline)
      const timeline = [
        ...myLogs.map((l) => ({
          id: `log_${l.id}`,
          kind: "shift",
          time: l.timestamp || l.timestampMs,
          title: LOG_LABELS[l.action] || l.action,
          detail: l.note || "",
          location: l.location || null,
        })),
        ...myBagEvents.map((ev) => ({
          id: `bag_${ev.id}`,
          kind: "bag",
          time: ev.timestamp || ev.at,
            title: `${LOG_LABELS[ev.event || ev.action] || stageMeta(ev.event).label || ev.event || "Bag Action"} · ${ev.bag_code || ev.bag_id || ""}`,
            detail: [
              ev.order_id ? `Order #${ev.order_id}` : "",
              ev.previous_slot_id && ev.slot_id ? `${ev.previous_slot_id} → ${ev.slot_id}` : ev.slot_id ? `Slot ${ev.slot_id}` : "",
              Array.isArray(ev.slot_occupancy_before) && ev.slot_occupancy_before.length ? `Had ${ev.slot_occupancy_before.join(", ")}` : "",
              ev.cloth_count ? `${ev.cloth_count} pcs` : "",
              ev.reason ? `${ev.reason}` : "",
            ].filter(Boolean).join(" · "),
          location: null,
        })),
      ].sort((a, b) => Number(tsToDate(b.time)?.getTime() || 0) - Number(tsToDate(a.time)?.getTime() || 0));

      // What they have NOT done / Pending & Missed
      const pendingItems = [];
      const isInactive = String(w.status || "active").toLowerCase() === "inactive";
      if (!isInactive) {
        const shiftStartMins = hhmmToMins(w.shift_start || "09:00");
        const shiftEndMins = hhmmToMins(w.shift_end || "19:00");
        if (!sh?.first_check_in_at && !sh?.check_in_at) {
          if (!isToday || (shiftStartMins != null && curIstMins > shiftStartMins + 15)) {
            pendingItems.push(`No check-in logged (shift starts ${w.shift_start || "09:00"})`);
          }
        }
        if ((checkedIn || onBreak) && (!isToday || (shiftEndMins != null && curIstMins > shiftEndMins + 30))) {
          pendingItems.push(isToday ? `Past shift end (${w.shift_end || "19:00"}) without check-out` : "Shift check-out missing for this date");
        }
        if (sh?.signed_out_warning) {
          pendingItems.push("Signed out of Store App while still checked in");
        }
        if (breakOverdue) {
          pendingItems.push(`Break exceeded limit (${totalBreakMins}m used vs ${allowance}m${grace ? `+${grace}m` : ""} allowed)`);
        }
        if (breakOutsideWindow && w.break_window_start && w.break_window_end) {
          pendingItems.push(`Break taken outside allowed window (${w.break_window_start}–${w.break_window_end})`);
        }
        if (betweenBlocks) {
          pendingItems.push(`Waiting to check in for Block ${(Number(sh?.active_block_index) || 0) + 1}`);
        }
        const totalBlocks = Array.isArray(w.shift_blocks) ? w.shift_blocks.length : 0;
        const doneBlocks = Array.isArray(sh?.completed_blocks) ? sh.completed_blocks.length : 0;
        if (totalBlocks > 0 && doneBlocks < totalBlocks && (checkedOut || !isToday)) {
          pendingItems.push(`Completed ${doneBlocks}/${totalBlocks} scheduled shift blocks`);
        }
      }

      const rolePendingBags = activeBags.filter((b) => workerCanHandleBag(w, b));
      if (isToday && !checkedOut && !isInactive && rolePendingBags.length > 0 && w.store_role !== "b2b") {
        pendingItems.push(`${rolePendingBags.length} queued bag${rolePendingBags.length === 1 ? "" : "s"} waiting in ${w.role || w.store_role} queue`);
      }

      return {
        type: "worker",
        id: w.id,
        worker: w,
        shift: sh,
        name: w.name || w.id,
        roleLabel: w.role || w.store_role || "Floor",
        column,
        subStatus,
        isInactive,
        workedMins,
        bagsDone,
        ordersCompleted: completedOrderIds.size || touchedOrderIds.size,
        touchedOrderIds: Array.from(touchedOrderIds),
        totalBreakMins,
        breakAllowance: allowance,
        isNoBreak,
        breakPolicyText,
        breakOverdue,
        breakOutsideWindow,
        schedule,
        gpsTrail,
        lastPingMs,
        signedOutWarn: Boolean(sh?.signed_out_warning),
        checkInTime: sh?.first_check_in_at || sh?.check_in_at || null,
        checkOutTime: sh?.check_out_at || null,
        lastLocation: sh?.check_out_location || sh?.last_location || sh?.check_in_location || null,
        timeline,
        pendingItems,
        rolePendingBags: rolePendingBags.slice(0, 12),
      };
    });
  }, [workers, shiftByWorker, activityLogs, bagHistory, activeBags, isToday, nowMs]);

  // Build rider Trello cards
  const riderCards = useMemo(() => {
    const bagByOrder = new Map();
    for (const b of bags || []) {
      const oid = String(b?.current_order_id || "").trim();
      if (!oid) continue;
      if (!bagByOrder.has(oid)) bagByOrder.set(oid, []);
      bagByOrder.get(oid).push(b);
    }
    const shiftByRider = new Map();
    for (const rs of riderShifts || []) {
      const rid = String(rs?.rider_id || rs?.riderId || "").trim();
      if (rid) shiftByRider.set(rid, rs);
    }
    const workerById = new Map((workers || []).map((w) => [w.id, w]));
    const todayIst = todayIstStr();

    return (riders || [])
      .filter((r) => !r.removedAt)
      .map((r) => {
        const rid = r.id;
        const rEmail = String(r.email || "").toLowerCase();
        const rShift = shiftByRider.get(rid) || null;
        const linkedWorker = r.linkedWorkerId ? workerById.get(r.linkedWorkerId) || null : null;
        const myOrders = (orders || []).filter(
          (o) => o.riderId === rid || o.pickupRiderId === rid || o.deliveryRiderId === rid
        );
        const isDeliveredDone = (st) =>
          st === "delivered" ||
          st === "delivered_at_next_door" ||
          st === "delivered at next door" ||
          st === "completed";
        const completedOrders = myOrders.filter((o) => {
          const st = effectiveOrderStatus(o);
          const doneDay = toIstDay(o.deliveredAt || o.updatedAt);
          const pickedDay = toIstDay(o.pickedUpAt || o.updatedAt);
          if (isDeliveredDone(st) && doneDay === selectedDate) return true;
          if (pickedDay === selectedDate && (o.riderId === rid || o.pickupRiderId === rid) && ["picked up", "reached laundry facility", "processing", "ready for delivery"].some((k) => st.includes(k))) return true;
          return false;
        });

        const pendingPickups = myOrders.filter((o) => {
          const st = effectiveOrderStatus(o);
          if (isTerminalOrderStatus(st)) return false;
          return (o.riderId === rid || o.pickupRiderId === rid) && (st.includes("placed") || st.includes("pending") || st.includes("pickup partner") || st === "assigned");
        });
        const activeDeliveries = myOrders.filter((o) => {
          const st = effectiveOrderStatus(o);
          if (isTerminalOrderStatus(st)) return false;
          return (o.deliveryRiderId === rid || (!o.deliveryRiderId && o.riderId === rid)) && (st.includes("delivery partner") || st.includes("out for delivery") || st.includes("ready for delivery") || st.includes("partial"));
        });
        const openOrderMap = new Map();
        for (const o of [...pendingPickups, ...activeDeliveries]) {
          if (!openOrderMap.has(o.id)) openOrderMap.set(o.id, o);
        }
        const openOrders = Array.from(openOrderMap.values());

        const myBagScans = (bagHistory || []).filter((ev) => {
          const a = String(ev.actor_id || "").toLowerCase();
          return ev.rider_id === rid || a === rid.toLowerCase() || (rEmail && a === rEmail);
        });

        const outBags = (bags || []).filter(
          (b) => String(b.status || "").toLowerCase() === "out_for_delivery" && activeDeliveries.some((o) => o.id === b.current_order_id)
        );

        let column = r.onDuty ? "available" : "offline";
        let subStatus = r.onDuty ? "Online / Ready" : "Off Duty";
        if (activeDeliveries.length > 0 || outBags.length > 0) {
          column = "delivery";
          subStatus = `${activeDeliveries.length} Delivery Leg${activeDeliveries.length === 1 ? "" : "s"}`;
        } else if (pendingPickups.length > 0) {
          column = "pickup";
          subStatus = `${pendingPickups.length} Pickup Leg${pendingPickups.length === 1 ? "" : "s"}`;
        }

        const timeline = [
          ...completedOrders.map((o) => ({
            id: `ord_${o.id}`,
            kind: "order",
            time: o.deliveredAt || o.pickedUpAt || o.updatedAt,
            title: `Order #${o.globalOrderNumber || o.id} · ${o.status}`,
            detail: `${o.userName || o.customerName || "Customer"}${bagByOrder.get(o.id)?.length ? ` · ${bagByOrder.get(o.id).map(bagDisplayCode).join(", ")}` : ""}`,
            location: null,
          })),
          ...myBagScans.map((ev) => ({
            id: `bag_${ev.id}`,
            kind: "bag",
            time: ev.timestamp || ev.at,
            title: `Bag ${ev.bag_code || ev.bag_id || ""} · ${ev.event || ev.action || "Scan"}`,
            detail: ev.order_id ? `Order #${ev.order_id}` : "",
            location: null,
          })),
        ].sort((a, b) => Number(tsToDate(b.time)?.getTime() || 0) - Number(tsToDate(a.time)?.getTime() || 0));

        const pendingItems = [];
        for (const o of pendingPickups) {
          pendingItems.push(`Pickup pending: #${o.globalOrderNumber || o.id} (${o.userName || o.customerName || "Customer"} · ${canonicalAreaForOrder(o) || o.area || ""})`);
        }
        for (const o of activeDeliveries) {
          pendingItems.push(`Delivery pending: #${o.globalOrderNumber || o.id} (${o.userName || o.customerName || "Customer"} · ${canonicalAreaForOrder(o) || o.area || ""})`);
        }

        return {
          type: "rider",
          id: rid,
          rider: r,
          riderShift: rShift,
          linkedWorker,
          dailyLoad: openOrders.length,
          dailyCap: riderDailyOrderCap || 20,
          openOrders: openOrders.map((o) => ({
            ...o,
            _area: canonicalAreaForOrder(o),
            _fullAddr: fullAddressForOrder(o),
            _routeDate: resolveOrderRouteDate(o),
            _isOverdue: Boolean(resolveOrderRouteDate(o) && resolveOrderRouteDate(o) < todayIst),
            _bags: bagByOrder.get(o.id) || [],
          })),
          name: r.name || r.email || rid,
          phone: r.phone || "",
          areas: Array.isArray(r.assignedAreas) ? r.assignedAreas : [],
          onDuty: Boolean(r.onDuty),
          column,
          subStatus,
          ordersCompleted: completedOrders.length,
          bagsDone: myBagScans.length,
          pendingCount: pendingPickups.length + activeDeliveries.length,
          timeline,
          pendingItems,
          activeBags: outBags,
        };
      });
  }, [riders, riderShifts, riderDailyOrderCap, workers, orders, bags, bagHistory, selectedDate]);

  const filteredWorkers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return workerCards.filter((c) => {
      if (roleFilter !== "all" && String(c.worker?.store_role || "") !== roleFilter) return false;
      if (!q) return true;
      return [c.name, c.roleLabel, c.worker?.internal_email, c.subStatus]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [workerCards, search, roleFilter]);

  const filteredRiders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return riderCards.filter((c) => {
      if (!q) return true;
      return [c.name, c.phone, ...(c.areas || []), c.subStatus]
        .some((v) => String(v || "").toLowerCase().includes(q));
    });
  }, [riderCards, search]);

  const activeEntity = useMemo(() => {
    if (!selectedEntity) return null;
    if (selectedEntity.type === "worker") return workerCards.find((c) => c.id === selectedEntity.id) || null;
    return riderCards.find((c) => c.id === selectedEntity.id) || null;
  }, [selectedEntity, workerCards, riderCards]);

  // EOD Exports
  const buildEodData = () => {
    const workerHeaders = [
      "Date (IST)",
      "Worker",
      "Role",
      "Status",
      "First Check-In",
      "Check-Out",
      "Net Worked",
      "Break Used (m)",
      "Break Policy",
      "Break Compliance",
      "Orders Completed",
      "Bags Processed",
      "What Was Done",
      "Not Done / Missed / Pending",
    ];
    const workerRows = filteredWorkers.map((c) => [
      selectedDate,
      c.name,
      c.roleLabel,
      c.subStatus,
      fmtTime(c.checkInTime),
      fmtTime(c.checkOutTime),
      fmtDuration(c.workedMins),
      c.totalBreakMins,
      c.breakPolicyText,
      c.breakOverdue ? "Overdue" : c.breakOutsideWindow ? "Outside Window" : "OK",
      c.ordersCompleted,
      c.bagsDone,
      c.timeline.slice(0, 6).map((t) => `${fmtTime(t.time)} ${t.title}`).join("; ") || "No floor activity logged",
      c.pendingItems.join("; ") || "None",
    ]);

    const timelineHeaders = ["Date (IST)", "Person", "Type", "Time (IST)", "Action", "Details", "GPS"];
    const timelineRows = [];
    for (const c of filteredWorkers) {
      for (const t of c.timeline) {
        const loc = t.location;
        timelineRows.push([
          selectedDate,
          c.name,
          "Worker",
          fmtTime(t.time),
          t.title,
          t.detail || "",
          loc?.lat != null ? `${Number(loc.lat).toFixed(5)}, ${Number(loc.lng).toFixed(5)}` : "",
        ]);
      }
    }
    for (const r of filteredRiders) {
      for (const t of r.timeline) {
        timelineRows.push([selectedDate, r.name, "Rider", fmtTime(t.time), t.title, t.detail || "", ""]);
      }
    }

    const riderHeaders = [
      "Date (IST)",
      "Rider",
      "Phone",
      "Areas",
      "Current Board Column",
      "Orders Completed",
      "Bag Scans",
      "Pending Pickups / Deliveries",
    ];
    const riderRows = filteredRiders.map((r) => [
      selectedDate,
      r.name,
      r.phone || "—",
      r.areas.join(", ") || "—",
      r.subStatus,
      r.ordersCompleted,
      r.bagsDone,
      r.pendingItems.join("; ") || "None",
    ]);

    return { workerHeaders, workerRows, timelineHeaders, timelineRows, riderHeaders, riderRows };
  };

  const handleExportCsv = () => {
    const { workerHeaders, workerRows } = buildEodData();
    downloadCsvFile(`andes_eod_workers_${selectedDate}.csv`, [workerHeaders, ...workerRows]);
  };

  const handleExportExcel = async () => {
    setExporting("xlsx");
    try {
      const { workerHeaders, workerRows, timelineHeaders, timelineRows, riderHeaders, riderRows } = buildEodData();
      await downloadExcelFile(`andes_eod_activity_${selectedDate}.xlsx`, [
        { name: "Workers EOD Summary", rows: [workerHeaders, ...workerRows] },
        { name: "Activity Timeline", rows: [timelineHeaders, ...timelineRows] },
        { name: "Riders EOD Summary", rows: [riderHeaders, ...riderRows] },
      ]);
    } finally {
      setExporting("");
    }
  };

  const handleExportPdf = async () => {
    setExporting("pdf");
    try {
      const { workerHeaders, workerRows } = buildEodData();
      const totalOrders = filteredWorkers.reduce((s, c) => s + c.ordersCompleted, 0);
      const totalBags = filteredWorkers.reduce((s, c) => s + c.bagsDone, 0);
      const workingCount = filteredWorkers.filter((c) => c.column === "working" || c.column === "idle" || c.column === "on_break").length;
      await downloadPdfReport({
        baseName: `andes_eod_workers_${selectedDate}`,
        title: `Andes Dark Store EOD Activity Report — ${selectedDate}`,
        subtitle: `Store Workers & Floor Execution Summary (${isToday ? "Live Today" : "Historical Snapshot"})`,
        summaryLines: [
          `Workers: ${filteredWorkers.length}`,
          `Active on Shift: ${workingCount}`,
          `Orders Completed: ${totalOrders}`,
          `Bags Processed: ${totalBags}`,
        ],
        head: workerHeaders,
        body: workerRows,
        footerLabel: "Andes Dark Store EOD Activity Report",
      });
    } finally {
      setExporting("");
    }
  };

  const workerRolesList = useMemo(() => {
    const s = new Set((workers || []).map((w) => w.store_role).filter(Boolean));
    return Array.from(s);
  }, [workers]);

  return (
    <div className="space-y-4">
      {/* Control Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-extrabold text-slate-900">
                Live Worker &amp; Rider Activity Board (Trello View)
              </h2>
              {isToday ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-[10px] font-black uppercase text-emerald-800">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 animate-pulse" /> LIVE
                </span>
              ) : (
                <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-black uppercase text-amber-800">
                  History · {selectedDate}
                </span>
              )}
              {loadingHistory && <span className="text-[11px] font-semibold text-slate-400">Syncing history…</span>}
            </div>
            <p className="text-xs text-slate-500">
              Click any card to see completed orders, timestamped actions, pending/missed items, break compliance &amp; GPS logs.
            </p>
          </div>

          {/* EOD Report Buttons */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
            >
              <FiDownload size={13} /> EOD CSV
            </button>
            <button
              type="button"
              disabled={exporting === "xlsx"}
              onClick={handleExportExcel}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
            >
              <FiDownload size={13} /> {exporting === "xlsx" ? "Exporting…" : "EOD Excel"}
            </button>
            <button
              type="button"
              disabled={exporting === "pdf"}
              onClick={handleExportPdf}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1390f1] px-3 py-2 text-xs font-bold text-white hover:bg-[#0d7ad1] disabled:opacity-50"
            >
              <FiFileText size={13} /> {exporting === "pdf" ? "Generating…" : "EOD PDF Report"}
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-xs font-bold">
            {[
              { id: "workers", label: `Store Workers (${filteredWorkers.length})` },
              { id: "riders", label: `Delivery Riders (${filteredRiders.length})` },
              { id: "both", label: "Both Boards" },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBoardType(opt.id)}
                className={`rounded-lg px-3 py-1.5 transition ${
                  boardType === opt.id ? "bg-[#1390f1] text-white shadow-sm" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[200px]">
            <FiSearch size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search worker, rider, area, status..."
              className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs font-semibold text-slate-800 outline-none focus:border-emerald-600 focus:bg-white"
            />
          </div>

          {boardType !== "riders" && (
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700"
            >
              <option value="all">All Roles</option>
              {workerRolesList.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          )}

          <div className="inline-flex items-center rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-bold">
            <button
              type="button"
              onClick={() => onDateChange?.(shiftDateIst(0))}
              className={`rounded-lg px-2.5 py-1 ${selectedDate === shiftDateIst(0) ? "bg-[#1390f1] text-white" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => onDateChange?.(shiftDateIst(-1))}
              className={`rounded-lg px-2.5 py-1 ${selectedDate === shiftDateIst(-1) ? "bg-[#1390f1] text-white" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"}`}
            >
              Yesterday
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700">
            <FiCalendar size={13} className="text-emerald-700" />
            <span>Date:</span>
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onDateChange?.(e.target.value)}
              className="bg-transparent font-mono text-xs font-extrabold text-slate-900 outline-none"
            />
          </label>
        </div>

        {/* Operational KPI Strip */}
        <div className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { label: "Working Now", val: filteredWorkers.filter((c) => c.column === "working" || c.column === "idle").length, cls: "bg-emerald-50 border-emerald-200 text-emerald-900" },
            { label: "On Break", val: filteredWorkers.filter((c) => c.column === "on_break").length, cls: "bg-amber-50 border-amber-200 text-amber-900" },
            { label: "Off Shift", val: filteredWorkers.filter((c) => c.column === "signed_out").length, cls: "bg-slate-50 border-slate-200 text-slate-800" },
            { label: "Worked Hours", val: fmtDuration(filteredWorkers.reduce((s, c) => s + c.workedMins, 0)), cls: "bg-indigo-50 border-indigo-200 text-indigo-900" },
            { label: "Bags Processed", val: filteredWorkers.reduce((s, c) => s + c.bagsDone, 0), cls: "bg-sky-50 border-sky-200 text-sky-900" },
            { label: "GPS Pings", val: filteredWorkers.reduce((s, c) => s + (c.gpsTrail?.length || 0), 0), cls: "bg-emerald-50/70 border-emerald-200 text-emerald-950" },
          ].map((k) => (
            <div key={k.label} className={`rounded-xl border px-3 py-2 ${k.cls}`}>
              <div className="text-[9.5px] font-bold uppercase tracking-wider opacity-70">{k.label}</div>
              <div className="mt-0.5 text-base font-black">{k.val}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Store Workers Trello Kanban */}
      {(boardType === "workers" || boardType === "both") && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              Store Floor Workers Kanban ({filteredWorkers.length})
            </h3>
            <span className="text-[11px] font-semibold text-slate-500">
              Total Completed Orders Today: {filteredWorkers.reduce((s, c) => s + c.ordersCompleted, 0)} · Bags Processed: {filteredWorkers.reduce((s, c) => s + c.bagsDone, 0)}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {WORKER_COLUMNS.map((col) => {
              const ColIcon = col.icon;
              const colCards = filteredWorkers.filter((c) => c.column === col.id);
              return (
                <div
                  key={col.id}
                  className="flex flex-col rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5 min-h-[300px]"
                >
                  <div className={`mb-2.5 flex items-center justify-between rounded-xl border px-3 py-2 ${col.headerBg}`}>
                    <div className="flex items-center gap-2 min-w-0">
                      <ColIcon size={14} className="shrink-0" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-extrabold">{col.title}</div>
                        <div className="truncate text-[10px] opacity-75">{col.subtitle}</div>
                      </div>
                    </div>
                    <span className={`ml-2 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black ${col.countBg}`}>
                      {colCards.length}
                    </span>
                  </div>

                  <div className="flex-1 space-y-2">
                    {colCards.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-300 bg-white/50 p-4 text-center text-[11px] font-semibold text-slate-400">
                        No workers in {col.title}
                      </div>
                    ) : (
                      colCards.map((c) => {
                        const lastEv = c.timeline[0];
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setSelectedEntity({ type: "worker", id: c.id })}
                            className="group relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-400 hover:shadow-md"
                          >
                            <div className={`absolute inset-x-0 top-0 h-1 ${col.barClass}`} />
                            <div className="flex items-start justify-between gap-2 pt-0.5">
                              <div className="min-w-0">
                                <div className="truncate text-xs font-extrabold text-slate-900 group-hover:text-emerald-800">
                                  {c.name}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                                    {c.roleLabel}
                                  </span>
                                  {c.isInactive && (
                                    <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-600">Inactive</span>
                                  )}
                                  {c.signedOutWarn && (
                                    <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[9.5px] font-extrabold text-rose-800">Sign-Out Warn</span>
                                  )}
                                </div>
                              </div>
                              <span className="shrink-0 font-mono text-[10.5px] font-extrabold text-slate-600">
                                {fmtDuration(c.workedMins)}
                              </span>
                            </div>

                            {/* Multi-shift schedule + Orders & Bags Metrics */}
                            {c.schedule && (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[10px] font-bold text-slate-600">
                                <FiClock size={10} className="text-indigo-600" />
                                <span>{c.schedule.overviewRangeLabel}</span>
                                {c.schedule.isMultiShift && (
                                  <span className="rounded bg-indigo-100 px-1.5 py-0.2 text-[9px] font-black text-indigo-800">
                                    {c.schedule.shiftCount} Shifts
                                  </span>
                                )}
                                {(c.worker?.linked_staff_email || c.worker?.linked_staff_uid) && (
                                  <span className="rounded bg-sky-100 px-1.5 py-0.2 text-[9px] font-black text-sky-800">
                                    Staff Linked
                                  </span>
                                )}
                              </div>
                            )}
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 font-extrabold text-emerald-800 border border-emerald-200">
                                <FiCheckCircle size={10} /> {c.ordersCompleted} orders
                              </span>
                              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 font-extrabold text-indigo-800 border border-indigo-200">
                                <FiPackage size={10} /> {c.bagsDone} bags
                              </span>
                              {c.isNoBreak ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 font-bold text-slate-600 border border-slate-200">
                                  No breaks
                                </span>
                              ) : (col.id === "on_break" || c.totalBreakMins > 0) && (
                                <span
                                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-extrabold border ${
                                    c.breakOverdue
                                      ? "bg-red-50 border-red-200 text-red-700"
                                      : c.breakOutsideWindow
                                        ? "bg-amber-100 border-amber-300 text-amber-900"
                                        : "bg-amber-50 border-amber-200 text-amber-800"
                                  }`}
                                >
                                  <FiCoffee size={10} /> {c.totalBreakMins}m / {c.breakAllowance}m
                                  {c.breakOverdue ? " OVER" : ""}
                                </span>
                              )}
                            </div>

                            {c.pendingItems.length > 0 && (
                              <div className="mt-2 flex items-center gap-1 rounded-md bg-rose-50 px-2 py-1 text-[10px] font-bold text-rose-800">
                                <FiAlertTriangle size={10} className="shrink-0" />
                                <span className="truncate">{c.pendingItems[0]}</span>
                              </div>
                            )}

                            <div className="mt-2 flex items-center justify-between gap-2 border-t border-slate-100 pt-1.5 text-[10px] text-slate-500">
                              <span className="truncate">
                                {lastEv ? `${fmtTime(lastEv.time)} · ${lastEv.title}` : c.subStatus}
                              </span>
                              {c.gpsTrail?.length > 0 && (
                                <span className="inline-flex shrink-0 items-center gap-0.5 font-bold text-emerald-700" title="GPS trail points logged">
                                  <FiMapPin size={10} /> {c.lastPingMs ? fmtAgo(c.lastPingMs, nowMs) : c.gpsTrail.length}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Delivery Riders Trello Kanban */}
      {(boardType === "riders" || boardType === "both") && (
        <div className="space-y-2 pt-2">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
              Delivery Riders Kanban ({filteredRiders.length})
            </h3>
            <span className="text-[11px] font-semibold text-slate-500">
              Completed Orders on {selectedDate}: {filteredRiders.reduce((s, r) => s + r.ordersCompleted, 0)} · Open Legs: {filteredRiders.reduce((s, r) => s + r.pendingCount, 0)}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
            {RIDER_COLUMNS.map((col) => {
              const ColIcon = col.icon;
              const colCards = filteredRiders.filter((c) => c.column === col.id);
              return (
                <div
                  key={col.id}
                  className="flex flex-col rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-2.5 min-h-[260px]"
                >
                  <div className={`mb-2.5 flex items-center justify-between rounded-xl border px-3 py-2 ${col.headerBg}`}>
                    <div className="flex items-center gap-2 min-w-0">
                      <ColIcon size={14} className="shrink-0" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-extrabold">{col.title}</div>
                        <div className="truncate text-[10px] opacity-75">{col.subtitle}</div>
                      </div>
                    </div>
                    <span className={`ml-2 shrink-0 rounded-full px-2 py-0.5 text-[11px] font-black ${col.countBg}`}>
                      {colCards.length}
                    </span>
                  </div>

                  <div className="flex-1 space-y-2">
                    {colCards.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-300 bg-white/50 p-4 text-center text-[11px] font-semibold text-slate-400">
                        No riders here
                      </div>
                    ) : (
                      colCards.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => setSelectedEntity({ type: "rider", id: r.id })}
                          className="group relative w-full overflow-hidden rounded-xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-emerald-400 hover:shadow-md"
                        >
                          <div className={`absolute inset-x-0 top-0 h-1 ${col.barClass}`} />
                          <div className="flex items-start justify-between gap-2 pt-0.5">
                            <div className="min-w-0">
                              <div className="truncate text-xs font-extrabold text-slate-900 group-hover:text-emerald-800">
                                {r.name}
                              </div>
                              <div className="mt-0.5 truncate text-[10px] font-semibold text-slate-500">
                                {r.areas.length > 0 ? r.areas.join(", ") : "No assigned areas"}
                              </div>
                            </div>
                            {r.phone && <span className="shrink-0 font-mono text-[10px] text-slate-500">{r.phone}</span>}
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 font-mono font-black ${
                                r.dailyLoad >= r.dailyCap
                                  ? "bg-rose-50 border-rose-200 text-rose-800"
                                  : r.dailyLoad >= Math.ceil(r.dailyCap * 0.8)
                                    ? "bg-amber-50 border-amber-200 text-amber-800"
                                    : "bg-slate-50 border-slate-200 text-slate-800"
                              }`}
                            >
                              {r.dailyLoad} / {r.dailyCap} load
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 font-extrabold text-emerald-800 border border-emerald-200">
                              <FiCheckCircle size={10} /> {r.ordersCompleted} done
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-extrabold text-amber-800 border border-amber-200">
                              {r.pendingCount} pending
                            </span>
                            {r.activeBags.length > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-50 px-2 py-0.5 font-extrabold text-indigo-800 border border-indigo-200">
                                {r.activeBags.length} bags out
                              </span>
                            )}
                            {r.linkedWorker && (
                              <span className="inline-flex items-center gap-1 rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-[9.5px] font-extrabold text-sky-800">
                                Worker: {r.linkedWorker.name}
                              </span>
                            )}
                          </div>

                          {r.riderShift && (
                            <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[10px] font-semibold text-slate-600">
                              <FiClock size={10} className="text-emerald-700" />
                              <span>In: <strong>{fmtTime(r.riderShift.check_in_at_ms || r.riderShift.check_in_at)}</strong></span>
                              <span>Out: <strong>{fmtTime(r.riderShift.check_out_at_ms || r.riderShift.check_out_at)}</strong></span>
                            </div>
                          )}

                          <div className="mt-2 flex items-center justify-between border-t border-slate-100 pt-1.5 text-[10px] text-slate-500">
                            <span className="truncate">
                              {r.timeline[0] ? `${fmtTime(r.timeline[0].time)} · ${r.timeline[0].title}` : r.subStatus}
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Rack Full Overrides, Bag Swaps & QR Audit Feed */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
              Rack Full Overrides, Bag Swaps &amp; QR Audit Log ({slotAuditEvents.length})
            </h3>
            <p className="text-[11px] text-slate-500">
              Tracks alternate rack placements when a shelf was full, undo actions, bag swaps/splits, and QR confirmations on {selectedDate}.
            </p>
          </div>
        </div>
        {slotAuditEvents.length === 0 ? (
          <p className="py-3 text-center text-xs text-slate-400">
            No rack overrides, bag swaps, or QR paste events logged on {selectedDate}.
          </p>
        ) : (
          <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
            {slotAuditEvents.slice(0, 60).map((ev) => {
              const evKey = ev.event || ev.action || "event";
              const badgeLabel = LOG_LABELS[evKey] || evKey;
              const isUndo = evKey === "slot_override_undone" || evKey === "qr_paste_undone";
              const isRackFull = evKey === "slot_override_rack_full";
              const matchedBag = (bags || []).find((b) => b.id === ev.bag_id);
              const occ = Array.isArray(ev.slot_occupancy_before) ? ev.slot_occupancy_before : [];
              return (
                <div
                  key={ev.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs ${
                    isUndo
                      ? "border-amber-200 bg-amber-50/70"
                      : isRackFull
                        ? "border-indigo-200 bg-indigo-50/50"
                        : "border-slate-200 bg-slate-50"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-md px-2 py-0.5 text-[10px] font-black uppercase ${
                          isUndo
                            ? "bg-amber-600 text-white"
                            : isRackFull
                              ? "bg-indigo-700 text-white"
                              : "bg-slate-800 text-white"
                        }`}
                      >
                        {badgeLabel}
                      </span>
                      <span className="font-mono font-black text-slate-900">
                        {ev.bag_code || (matchedBag ? bagDisplayCode(matchedBag) : ev.bag_id)}
                      </span>
                      {(ev.previous_slot_id || ev.slot_id) && (
                        <span className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--accent-ink)]">
                          {ev.previous_slot_id && ev.slot_id
                            ? `${ev.previous_slot_id} -> ${ev.slot_id}`
                            : ev.slot_id || ev.previous_slot_id}
                        </span>
                      )}
                      {occ.length > 0 && (
                        <span className="text-[10.5px] font-semibold text-amber-800">
                          (Target had: {occ.join(", ")})
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-600">
                      By <strong>{ev.worker_name || ev.actor_id || ev.by || "Staff"}</strong>
                      {ev.actor_app ? ` (${ev.actor_app})` : ""}
                      {ev.order_id ? ` · Order #${ev.order_id}` : ""}
                      {ev.reason ? ` · ${ev.reason}` : ""}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[10.5px] font-bold text-slate-500">
                      {fmtTime(ev.timestamp || ev.at)}
                    </span>
                    {onInspectBag && (matchedBag || ev.bag_id) && (
                      <button
                        type="button"
                        onClick={() => onInspectBag(matchedBag || { id: ev.bag_id, current_order_id: ev.order_id || "" })}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-bold text-slate-700 hover:bg-slate-100"
                      >
                        Inspect
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Detail Drawer / Modal when clicking any Worker or Rider card */}
      {activeEntity && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-end bg-slate-900/55 backdrop-blur-sm"
          onClick={() => setSelectedEntity(null)}
        >
          <div
            className="flex h-full w-full max-w-xl flex-col bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-slate-50 p-5">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-1.5 text-[var(--accent-ink)]">
                    {activeEntity.type === "worker" ? <FiUser size={16} /> : <FiTruck size={16} />}
                  </span>
                  <h3 className="text-base font-extrabold text-slate-900">{activeEntity.name}</h3>
                  <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-[10px] font-extrabold text-slate-700">
                    {activeEntity.type === "worker" ? activeEntity.roleLabel : "Delivery Rider"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  {activeEntity.type === "worker"
                    ? `${activeEntity.subStatus} · Break Policy: ${activeEntity.breakPolicyText}`
                    : `${activeEntity.subStatus}${activeEntity.areas.length ? ` · Areas: ${activeEntity.areas.join(", ")}` : ""}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedEntity(null)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
              >
                <FiX size={18} />
              </button>
            </div>

            {/* Worker Drawer Tabs */}
            {activeEntity.type === "worker" && (
              <div className="flex border-b border-slate-200 bg-white px-5 pt-2 gap-1 text-xs font-bold">
                {[
                  { id: "overview", label: "Overview & Timeline" },
                  { id: "location", label: `Location Map (${activeEntity.gpsTrail?.length || 0})` },
                  { id: "history", label: "Past History (30d)" },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setDrawerTab(t.id)}
                    className={`border-b-2 px-3 py-2 transition ${
                      drawerTab === t.id
                        ? "border-emerald-700 text-emerald-900"
                        : "border-transparent text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            )}

            {/* Body */}
            <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs">
              {activeEntity.type === "worker" && drawerTab === "location" ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-extrabold text-slate-900">GPS Trail · {selectedDate}</h4>
                      <p className="text-[11px] text-slate-500">
                        Check-in, breaks, check-out &amp; 15-min background pings relative to {STORE_HQ.label}.
                      </p>
                    </div>
                    {activeEntity.gpsTrail?.length >= 2 && (
                      <a
                        href={`https://www.google.com/maps/dir/${activeEntity.gpsTrail.slice(-10).map((p) => `${p.lat},${p.lng}`).join("/")}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#1390f1] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0d7ad1]"
                      >
                        <FiNavigation size={11} /> Full Route in Maps
                      </a>
                    )}
                  </div>

                  <WorkerGpsLeafletMap trail={activeEntity.gpsTrail || []} />

                  {(activeEntity.gpsTrail?.length || 0) === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
                      No GPS points recorded for {activeEntity.name} on {selectedDate}.
                    </div>
                  ) : (
                    <div className="overflow-x-auto rounded-xl border border-slate-200">
                      <table className="w-full text-left text-[11px]">
                        <thead className="border-b border-slate-200 bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                          <tr>
                            <th className="px-2.5 py-2">#</th>
                            <th className="px-2.5 py-2">Time</th>
                            <th className="px-2.5 py-2">Event</th>
                            <th className="px-2.5 py-2">Accuracy</th>
                            <th className="px-2.5 py-2">From HQ</th>
                            <th className="px-2.5 py-2">Map</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {activeEntity.gpsTrail.map((p, idx) => (
                            <tr key={`${p.tsMs}_${idx}`}>
                              <td className="px-2.5 py-2 font-black text-slate-700">{idx + 1}</td>
                              <td className="px-2.5 py-2 font-mono font-bold text-slate-800">{fmtTime(p.tsMs)}</td>
                              <td className="px-2.5 py-2 font-semibold text-slate-900">{p.label}</td>
                              <td className="px-2.5 py-2 text-slate-600">±{Math.round(p.accuracy)}m</td>
                              <td className="px-2.5 py-2 font-semibold text-slate-700">{fmtDistance(p.distFromHqM)}</td>
                              <td className="px-2.5 py-2">
                                <a href={p.mapsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-bold text-emerald-700 hover:underline">
                                  <FiExternalLink size={10} /> Pin
                                </a>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              ) : activeEntity.type === "worker" && drawerTab === "history" ? (
                <div className="space-y-3">
                  {loadingWorkerHistory ? (
                    <div className="py-10 text-center text-xs font-semibold text-slate-400">Loading past 30 days…</div>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 text-center">
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                          <div className="text-[9.5px] font-bold uppercase text-slate-500">Days</div>
                          <div className="mt-0.5 text-lg font-black text-slate-900">{workerHistoryRows.length}</div>
                        </div>
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-2.5">
                          <div className="text-[9.5px] font-bold uppercase text-emerald-700">Total Hrs</div>
                          <div className="mt-0.5 text-lg font-black text-emerald-900">
                            {fmtDuration(workerHistoryRows.reduce((s, r) => s + (Number(r.worked_minutes) || 0), 0))}
                          </div>
                        </div>
                        <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-2.5">
                          <div className="text-[9.5px] font-bold uppercase text-indigo-700">Bags</div>
                          <div className="mt-0.5 text-lg font-black text-indigo-900">
                            {workerHistoryRows.reduce((s, r) => s + (Number(r.bags_processed) || 0), 0)}
                          </div>
                        </div>
                        <div className="rounded-xl border border-sky-200 bg-sky-50 p-2.5">
                          <div className="text-[9.5px] font-bold uppercase text-sky-700">GPS Pings</div>
                          <div className="mt-0.5 text-lg font-black text-sky-900">
                            {workerHistoryRows.reduce((s, r) => s + (Array.isArray(r.location_pings) ? r.location_pings.length : 0), 0)}
                          </div>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500">Click any date below to open that day&apos;s timeline &amp; GPS trail map.</p>
                      <div className="space-y-1.5">
                        {workerHistoryRows.map((r) => {
                          const pingsCount = Array.isArray(r.location_pings) ? r.location_pings.length : 0;
                          return (
                            <button
                              key={r.id}
                              type="button"
                              onClick={() => {
                                if (r.date) {
                                  onDateChange?.(r.date);
                                  setDrawerTab("location");
                                }
                              }}
                              className="flex w-full items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left hover:border-emerald-400 hover:bg-emerald-50/40"
                            >
                              <div>
                                <div className="font-mono text-xs font-extrabold text-slate-900">
                                  {r.date} <span className="font-sans text-[10px] font-bold text-slate-500">· {r.storeRole || "floor"}</span>
                                </div>
                                <div className="mt-0.5 text-[10.5px] text-slate-600">
                                  In {fmtTime(r.first_check_in_at || r.check_in_at)} · Out {r.check_out_at ? fmtTime(r.check_out_at) : (r.status === "checked_out_stale" ? "Auto-closed" : "Active")}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="font-extrabold text-emerald-800">{fmtDuration(r.worked_minutes || 0)}</div>
                                <div className="text-[10px] text-slate-500">{r.bags_processed || 0} bags · {pingsCount} GPS</div>
                              </div>
                            </button>
                          );
                        })}
                        {workerHistoryRows.length === 0 && (
                          <p className="py-6 text-center text-xs text-slate-400">No shift history found.</p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <>
                  {/* Multi-Shift Schedule Breakdown inside Drawer */}
                  {activeEntity.type === "worker" && activeEntity.schedule?.isMultiShift && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] font-extrabold text-indigo-950">
                        <span>Daily Multi-Shift Plan</span>
                        <span>{activeEntity.schedule.overviewRangeLabel} ({activeEntity.schedule.shiftCount} Shifts)</span>
                      </div>
                      <div className="space-y-1">
                        {activeEntity.schedule.shifts.map((s) => (
                          <div key={s.id} className="flex items-center justify-between rounded-lg bg-white px-2.5 py-1.5 text-[11px] font-bold border border-indigo-100">
                            <span>Shift {s.number} · {s.label}</span>
                            <span className="text-indigo-800">{formatHhmm12(s.start)} – {formatHhmm12(s.end)} · {s.breakText}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Stats Grid */}
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                      <div className="text-[10px] font-bold uppercase text-emerald-700">Orders Completed</div>
                      <div className="mt-1 text-xl font-black text-emerald-950">{activeEntity.ordersCompleted}</div>
                    </div>
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3">
                      <div className="text-[10px] font-bold uppercase text-indigo-700">Bags / Scans</div>
                      <div className="mt-1 text-xl font-black text-indigo-950">{activeEntity.bagsDone}</div>
                    </div>
                    {activeEntity.type === "worker" ? (
                      <>
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                          <div className="text-[10px] font-bold uppercase text-slate-500">Net Worked</div>
                          <div className="mt-1 text-lg font-black text-slate-900">{fmtDuration(activeEntity.workedMins)}</div>
                        </div>
                        <div className={`rounded-xl border p-3 ${activeEntity.breakOverdue ? "border-red-200 bg-red-50" : activeEntity.isNoBreak ? "border-slate-200 bg-slate-50" : "border-amber-200 bg-amber-50"}`}>
                          <div className="text-[10px] font-bold uppercase text-amber-800">Break Used</div>
                          <div className="mt-1 text-lg font-black text-slate-900">
                            {activeEntity.isNoBreak ? "No breaks" : `${activeEntity.totalBreakMins}m / ${activeEntity.breakAllowance}m`}
                          </div>
                        </div>
                      </>
                    ) : (
                  <>
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
                      <div className="text-[10px] font-bold uppercase text-amber-800">Pending Legs</div>
                      <div className="mt-1 text-xl font-black text-amber-950">{activeEntity.pendingCount}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                      <div className="text-[10px] font-bold uppercase text-slate-500">Duty</div>
                      <div className="mt-1 text-sm font-black text-slate-900">{activeEntity.onDuty ? "On Duty" : "Off Duty"}</div>
                    </div>
                  </>
                )}
              </div>

              {/* Worker Quick Manager Actions */}
              {activeEntity.type === "worker" && canEdit && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                  {onEditWorkerBreak && (
                    <button
                      type="button"
                      onClick={() => onEditWorkerBreak(activeEntity.worker)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-1.5 font-bold text-amber-900 hover:bg-amber-100"
                    >
                      <FiCoffee size={12} /> Edit Break Time / Window
                    </button>
                  )}
                  {isToday && activeEntity.column === "signed_out" && activeEntity.shift?.check_out_at && onReopenShift && (
                    <button
                      type="button"
                      onClick={() => onReopenShift(activeEntity.worker)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1390f1] px-3 py-1.5 font-bold text-white hover:bg-[#0d7ad1]"
                    >
                      <FiRotateCcw size={12} /> Allow Re-Check-In
                    </button>
                  )}
                  {activeEntity.signedOutWarn && onDismissSignOutWarning && (
                    <button
                      type="button"
                      onClick={() => onDismissSignOutWarning(activeEntity.worker)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3 py-1.5 font-bold text-rose-800 hover:bg-rose-50"
                    >
                      Dismiss Sign-Out Warn
                    </button>
                  )}
                </div>
              )}

              {activeEntity.type === "rider" && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-700 font-semibold">
                    {activeEntity.phone && (
                      <span className="inline-flex items-center gap-1.5">
                        <FiPhone size={13} className="text-emerald-700" /> {activeEntity.phone}
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] font-black ${
                        activeEntity.dailyLoad >= activeEntity.dailyCap
                          ? "bg-rose-100 text-rose-800"
                          : "bg-emerald-100 text-emerald-800"
                      }`}
                    >
                      Load: {activeEntity.dailyLoad} / {activeEntity.dailyCap}
                    </span>
                    {activeEntity.linkedWorker && (
                      <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[10.5px] font-extrabold text-sky-800">
                        Worker: {activeEntity.linkedWorker.name}
                      </span>
                    )}
                    {activeEntity.riderShift && (
                      <span className="text-[10.5px] text-slate-600">
                        In {fmtTime(activeEntity.riderShift.check_in_at_ms || activeEntity.riderShift.check_in_at)} · Out{" "}
                        {fmtTime(activeEntity.riderShift.check_out_at_ms || activeEntity.riderShift.check_out_at)}
                      </span>
                    )}
                  </div>

                  {/* ALL Assigned Open Orders for Rider */}
                  {Array.isArray(activeEntity.openOrders) && (
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/40 p-3 space-y-2">
                      <h4 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-indigo-900">
                        <FiPackage size={12} /> All Assigned Open Orders ({activeEntity.openOrders.length})
                      </h4>
                      {activeEntity.openOrders.length === 0 ? (
                        <p className="text-[11px] text-slate-500">No open orders assigned to this rider.</p>
                      ) : (
                        <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                          {activeEntity.openOrders.map((o) => (
                            <div
                              key={o.id}
                              className={`rounded-lg border bg-white p-2.5 text-[11px] ${
                                o._isOverdue ? "border-rose-300" : "border-slate-200"
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono font-black text-slate-900">#{o.globalOrderNumber || o.id}</span>
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[9.5px] font-bold text-slate-700">
                                  {o.rawStatus || o.status}
                                </span>
                                {o._area && (
                                  <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[9.5px] font-extrabold text-emerald-800">
                                    {o._area}
                                  </span>
                                )}
                                {o._isOverdue && (
                                  <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[9px] font-black uppercase text-white">
                                    Overdue ({o._routeDate})
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 font-bold text-slate-800">{o.userName || o.customerName || "Customer"}</div>
                              {o._fullAddr && (
                                <div className="mt-0.5 text-[10.5px] text-slate-600 break-words">{o._fullAddr}</div>
                              )}
                              {o._bags?.length > 0 && (
                                <div className="mt-1.5 flex flex-wrap gap-1">
                                  {o._bags.map((b) => (
                                    <button
                                      key={b.id}
                                      type="button"
                                      onClick={() => onInspectBag?.(b)}
                                      className="rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[9.5px] font-black text-[var(--accent-ink)] hover:opacity-85"
                                    >
                                      {bagDisplayCode(b)}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* What They Have NOT Done / Pending / Missed */}
              <div className="rounded-xl border border-rose-200 bg-rose-50/50 p-3.5 space-y-2">
                <h4 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-rose-900">
                  <FiAlertTriangle size={13} /> What They Have NOT Done / Pending &amp; Missed ({activeEntity.pendingItems.length})
                </h4>
                {activeEntity.pendingItems.length === 0 ? (
                  <p className="text-xs font-semibold text-emerald-700">No pending alerts or missed steps recorded.</p>
                ) : (
                  <ul className="space-y-1 text-xs text-rose-950 list-disc pl-4">
                    {activeEntity.pendingItems.map((msg, idx) => (
                      <li key={idx} className="font-semibold">{msg}</li>
                    ))}
                  </ul>
                )}

                {activeEntity.type === "worker" && activeEntity.rolePendingBags?.length > 0 && (
                  <div className="pt-2 border-t border-rose-200/70">
                    <div className="mb-1.5 text-[10px] font-bold uppercase text-rose-800">
                      Queued Bags Waiting for {activeEntity.name} (click to inspect):
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeEntity.rolePendingBags.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => onInspectBag?.(b)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 font-mono text-[10.5px] font-bold text-slate-800 hover:border-emerald-400"
                        >
                          {bagDisplayCode(b)}
                          {b.slot_id ? ` [${b.slot_id}]` : ""}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {activeEntity.type === "rider" && activeEntity.activeBags?.length > 0 && (
                  <div className="pt-2 border-t border-rose-200/70">
                    <div className="mb-1.5 text-[10px] font-bold uppercase text-rose-800">
                      Bags Currently With Rider:
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {activeEntity.activeBags.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => onInspectBag?.(b)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 font-mono text-[10.5px] font-bold text-slate-800 hover:border-emerald-400"
                        >
                          {bagDisplayCode(b)} · Order #{b.current_order_id}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* What They Have Done (Chronological Timeline) */}
              <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
                <h4 className="flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-700">
                  <FiLayers size={13} className="text-emerald-700" /> What They Have Done — {selectedDate} ({activeEntity.timeline.length} events)
                </h4>
                {activeEntity.timeline.length === 0 ? (
                  <p className="py-4 text-center text-xs text-slate-400">
                    No floor scans or shift transitions recorded on {selectedDate}.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {activeEntity.timeline.map((ev) => {
                      const loc = ev.location;
                      const mapUrl = loc?.lat != null && loc?.lng != null ? (loc.mapsUrl || `https://www.google.com/maps?q=${loc.lat},${loc.lng}`) : "";
                      return (
                        <div key={ev.id} className="flex items-start justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className={`rounded px-1.5 py-0.5 text-[9.5px] font-black uppercase ${ev.kind === "shift" ? "bg-emerald-100 text-emerald-800" : "bg-indigo-100 text-indigo-800"}`}>
                                {ev.kind === "shift" ? "Shift" : ev.kind === "order" ? "Order" : "Bag"}
                              </span>
                              <span className="font-bold text-slate-900">{ev.title}</span>
                            </div>
                            {ev.detail && <div className="mt-0.5 text-[11px] text-slate-600">{ev.detail}</div>}
                            {mapUrl && (
                              <a
                                href={mapUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="mt-1 inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-700 hover:underline"
                              >
                                <FiExternalLink size={10} /> GPS ({Number(loc.lat).toFixed(4)}, {Number(loc.lng).toFixed(4)})
                              </a>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-[10.5px] font-bold text-slate-500">
                            {fmtTime(ev.time)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
