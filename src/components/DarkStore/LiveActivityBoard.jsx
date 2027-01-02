import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { collection, getDocs, limit, orderBy, query, where } from "firebase/firestore";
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
import { collectRiderPartialTrips, fmtInrPlain } from "../../utils/partialDelivery";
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

function getInitials(name) {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

const WORKER_COLUMNS = [
  {
    id: "working",
    title: "Working",
    subtitle: "Active on floor",
    dotColor: "var(--sem-emerald-fg)",
  },
  {
    id: "idle",
    title: "Signed In",
    subtitle: "Available / between shifts",
    dotColor: "var(--accent-ink)",
  },
  {
    id: "on_break",
    title: "On Break",
    subtitle: "Timed break active",
    dotColor: "var(--sem-amber-fg)",
  },
  {
    id: "signed_out",
    title: "Off Shift",
    subtitle: "Checked out / off floor",
    dotColor: "var(--text-muted)",
  },
];

const RIDER_COLUMNS = [
  {
    id: "pickup",
    title: "On Pickup",
    subtitle: "Active pickup legs",
    dotColor: "var(--accent-ink)",
  },
  {
    id: "delivery",
    title: "Out for Delivery",
    subtitle: "Delivering ready bags",
    dotColor: "var(--sem-violet-fg)",
  },
  {
    id: "available",
    title: "Available",
    subtitle: "Online for assignment",
    dotColor: "var(--sem-emerald-fg)",
  },
  {
    id: "offline",
    title: "Off Duty",
    subtitle: "No active session",
    dotColor: "var(--text-muted)",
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
    const fetchWorkerShifts = async () => {
      try {
        return await getDocs(query(collection(db, "worker_shifts"), where("workerId", "==", selectedEntity.id), orderBy("date", "desc"), limit(45)));
      } catch {
        return await getDocs(query(collection(db, "worker_shifts"), where("workerId", "==", selectedEntity.id), limit(60)));
      }
    };
    fetchWorkerShifts()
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

  const logsByWorker = useMemo(() => {
    const m = new Map();
    const sorted = (activityLogs || [])
      .map((l) => ({ item: l, ms: Number(tsToDate(l.timestamp || l.timestampMs)?.getTime() || 0) }))
      .sort((a, b) => b.ms - a.ms);
    for (const { item } of sorted) {
      const wid = item.workerId;
      if (!wid) continue;
      let list = m.get(wid);
      if (!list) { list = []; m.set(wid, list); }
      list.push(item);
    }
    return m;
  }, [activityLogs]);

  const sortedBagHistory = useMemo(
    () =>
      (bagHistory || [])
        .map((ev) => ({ item: ev, ms: Number(tsToDate(ev.timestamp || ev.at)?.getTime() || 0) }))
        .sort((a, b) => b.ms - a.ms),
    [bagHistory]
  );

  // Build worker Trello cards with done vs pending intelligence
  const workerCards = useMemo(() => {
    const curIstMins = istNowMins();
    return (workers || []).map((w) => {
      const sh = shiftByWorker.get(w.id) || null;
      const email = String(w.internal_email || "").toLowerCase();
      const myLogs = logsByWorker.get(w.id) || [];
      const actorKey = `worker_${w.id}`.toLowerCase();
      const wNameLower = w.name ? w.name.toLowerCase() : "";

      const myBagEvents = [];
      for (let i = 0; i < sortedBagHistory.length; i += 1) {
        const ev = sortedBagHistory[i].item;
        const evWid = String(ev.worker_id || "").trim();
        const evActor = String(ev.actor_id || "").toLowerCase();
        const evWName = String(ev.worker_name || "").toLowerCase();
        if (
          evWid === w.id ||
          evActor === actorKey ||
          (email && evActor === email) ||
          (wNameLower && evWName === wNameLower)
        ) {
          myBagEvents.push(ev);
        }
      }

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
        const partialInfo = collectRiderPartialTrips(r, orders, { dateFrom: selectedDate, dateTo: selectedDate });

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
          ...partialInfo.trips.map((t, idx) => ({
            id: `part_${t.orderId}_${idx}`,
            kind: "order",
            time: t.atMs || null,
            title: `Part delivery #${t.globalOrderNumber || t.orderId.slice(-6).toUpperCase()} (${t.bagIds.length} bag${t.bagIds.length === 1 ? "" : "s"})`,
            detail: `${t.bagIds.join(", ") || "Bags"} · Paid ₹${fmtInrPlain(t.amountPaid)}${t.amountLeft > 0 ? ` · Left ₹${fmtInrPlain(t.amountLeft)}` : ""}`,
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
          dailyCap: riderDailyOrderCap || 30,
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
          ordersCompleted: completedOrders.length + partialInfo.totalTrips,
          partialTrips: partialInfo.totalTrips,
          partialCollected: partialInfo.totalCollected,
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
      "Part Delivery Trips",
      "Part Delivery Collected (₹)",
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
      r.partialTrips || 0,
      r.partialCollected || 0,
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
      {/* Calm Control Header */}
      <div className="console-bento p-4 sm:px-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-display text-[15px] font-bold tracking-[-0.015em] text-[var(--text-primary)]">
                Live Activity
              </h2>
              {isToday ? (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold" style={{ color: "var(--sem-emerald-fg)" }}>
                  <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: "var(--sem-emerald-fg)" }} />
                  Live
                </span>
              ) : (
                <span className="text-[11px] font-semibold" style={{ color: "var(--sem-amber-fg)" }}>
                  History · {selectedDate}
                </span>
              )}
              {loadingHistory && <span className="text-[11px] text-[var(--text-muted)]">Syncing…</span>}
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Select any team member to review shifts, assigned queues, GPS trail, and activity log.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button type="button" onClick={handleExportCsv} className="console-btn-secondary py-1.5 px-2.5 text-xs">
              <FiDownload size={12} /> CSV
            </button>
            <button type="button" disabled={exporting === "xlsx"} onClick={handleExportExcel} className="console-btn-secondary py-1.5 px-2.5 text-xs">
              <FiDownload size={12} /> {exporting === "xlsx" ? "Exporting…" : "Excel"}
            </button>
            <button type="button" disabled={exporting === "pdf"} onClick={handleExportPdf} className="console-btn-primary py-1.5 px-3 text-xs">
              <FiFileText size={12} /> {exporting === "pdf" ? "Generating…" : "EOD PDF"}
            </button>
          </div>
        </div>

        {/* Calm Segmented Toolbar */}
        <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-hairline)] pt-3">
          <div className="console-seg-group">
            {[
              { id: "workers", label: "Workers", count: filteredWorkers.length },
              { id: "riders", label: "Riders", count: filteredRiders.length },
              { id: "both", label: "Both", count: null },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBoardType(opt.id)}
                className={`console-seg-btn ${boardType === opt.id ? "is-active" : ""}`}
              >
                <span>{opt.label}</span>
                {opt.count != null && <span className="tabular text-[10.5px] text-[var(--text-muted)]">{opt.count}</span>}
              </button>
            ))}
          </div>

          <div className="relative flex-1 min-w-[180px]">
            <FiSearch size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, role, area…"
              className="console-input py-1.5 pl-8 pr-3 text-xs"
            />
          </div>

          {boardType !== "riders" && (
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="console-input w-auto py-1.5 text-xs font-semibold"
            >
              <option value="all">All Roles</option>
              {workerRolesList.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          )}

          <div className="console-seg-group">
            <button
              type="button"
              onClick={() => onDateChange?.(shiftDateIst(0))}
              className={`console-seg-btn py-1 px-2.5 text-[11.5px] ${selectedDate === shiftDateIst(0) ? "is-active" : ""}`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => onDateChange?.(shiftDateIst(-1))}
              className={`console-seg-btn py-1 px-2.5 text-[11.5px] ${selectedDate === shiftDateIst(-1) ? "is-active" : ""}`}
            >
              Yesterday
            </button>
          </div>

          <label className="inline-flex items-center gap-1.5 rounded-[10px] border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)]">
            <FiCalendar size={12} className="text-[var(--text-muted)]" />
            <input
              type="date"
              value={selectedDate}
              onChange={(e) => e.target.value && onDateChange?.(e.target.value)}
              className="bg-transparent font-mono text-[11.5px] font-semibold text-[var(--text-primary)] outline-none"
            />
          </label>
        </div>

        {/* Unified Monochrome Summary Strip */}
        <div className="console-kpi-strip">
          {[
            { label: "Working", val: filteredWorkers.filter((c) => c.column === "working" || c.column === "idle").length, dot: "var(--sem-emerald-fg)" },
            { label: "On Break", val: filteredWorkers.filter((c) => c.column === "on_break").length, dot: filteredWorkers.some((c) => c.column === "on_break") ? "var(--sem-amber-fg)" : null },
            { label: "Off Shift", val: filteredWorkers.filter((c) => c.column === "signed_out").length, dot: null },
            { label: "Worked Hours", val: fmtDuration(filteredWorkers.reduce((s, c) => s + c.workedMins, 0)), dot: null },
            { label: "Bags Done", val: filteredWorkers.reduce((s, c) => s + c.bagsDone, 0), dot: null },
            { label: "GPS Pings", val: filteredWorkers.reduce((s, c) => s + (c.gpsTrail?.length || 0), 0), dot: null },
          ].map((k) => (
            <div key={k.label} className="console-kpi-cell" style={{ backgroundColor: "var(--bg-surface-2)" }}>
              <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--text-muted)]">
                {k.dot && <span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: k.dot }} />}
                <span>{k.label}</span>
              </div>
              <div className="tabular mt-0.5 text-[17px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">{k.val}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Store Workers Kanban */}
      {(boardType === "workers" || boardType === "both") && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <h3 className="text-[11.5px] font-semibold text-[var(--text-secondary)]">
              Store Floor Workers <span className="tabular ml-1 text-[var(--text-muted)]">{filteredWorkers.length}</span>
            </h3>
            <span className="tabular text-[11.5px] text-[var(--text-muted)]">
              {filteredWorkers.reduce((s, c) => s + c.ordersCompleted, 0)} orders · {filteredWorkers.reduce((s, c) => s + c.bagsDone, 0)} bags
            </span>
          </div>

          <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-4">
            {WORKER_COLUMNS.map((col) => {
              const colCards = filteredWorkers.filter((c) => c.column === col.id);
              return (
                <div
                  key={col.id}
                  className="flex min-h-[240px] flex-col gap-2 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-rail)] p-2.5"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-1 pb-2 pt-0.5" title={col.subtitle}>
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ backgroundColor: col.dotColor }} />
                      <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">{col.title}</span>
                    </div>
                    <span className="tabular rounded-full bg-[var(--bg-surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
                      {colCards.length}
                    </span>
                  </div>

                  <div className="flex flex-col gap-2">
                    {colCards.length === 0 ? (
                      <div className="rounded-[10px] border border-dashed border-[var(--border-hairline)] py-6 text-center text-[11.5px] text-[var(--text-muted)]">
                        No workers
                      </div>
                    ) : (
                      colCards.map((c) => {
                        const lastEv = c.timeline[0];
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => setSelectedEntity({ type: "worker", id: c.id })}
                            className="flex w-full flex-col gap-2.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-left transition-colors hover:border-[var(--border-strong)]"
                          >
                            {/* Identity Row */}
                            <div className="flex items-center justify-between gap-2.5">
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <div className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[11px] font-bold tracking-[0.02em] text-[var(--text-primary)]">
                                  {getInitials(c.name)}
                                  <span
                                    className="absolute -bottom-[1px] -right-[1px] h-[9px] w-[9px] rounded-full border-2 border-[var(--bg-surface)]"
                                    style={{ backgroundColor: col.dotColor }}
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">{c.name}</span>
                                    {c.signedOutWarn && (
                                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: "var(--sem-rose-fg)" }} title="Signed out while checked in" />
                                    )}
                                  </div>
                                  <div className="truncate text-[11.5px] text-[var(--text-muted)]">
                                    {c.roleLabel}{c.isInactive ? " · Inactive" : ""}
                                  </div>
                                </div>
                              </div>
                              <span className="tabular shrink-0 text-[11.5px] font-semibold text-[var(--text-secondary)]">
                                {fmtDuration(c.workedMins)}
                              </span>
                            </div>

                            {/* Quiet Metrics Strip */}
                            <div className="grid grid-cols-3 gap-2 rounded-[9px] bg-[var(--bg-surface-2)] px-2.5 py-2">
                              <div>
                                <div className="text-[10px] font-medium text-[var(--text-muted)]">Orders</div>
                                <div className="tabular text-[13px] font-semibold text-[var(--text-primary)]">{c.ordersCompleted}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-medium text-[var(--text-muted)]">Bags</div>
                                <div className="tabular text-[13px] font-semibold text-[var(--text-primary)]">{c.bagsDone}</div>
                              </div>
                              <div>
                                <div className="text-[10px] font-medium text-[var(--text-muted)]">Break</div>
                                <div
                                  className="tabular text-[13px] font-semibold whitespace-nowrap"
                                  style={{
                                    color: c.breakOverdue
                                      ? "var(--sem-rose-fg)"
                                      : col.id === "on_break" || c.breakOutsideWindow
                                        ? "var(--sem-amber-fg)"
                                        : "var(--text-primary)",
                                  }}
                                >
                                  {c.isNoBreak ? "Off" : `${c.totalBreakMins}m`}
                                </div>
                              </div>
                            </div>

                            {/* Quiet Schedule & Single Attention Line */}
                            {(c.schedule || c.pendingItems.length > 0) && (
                              <div className="flex flex-col gap-1">
                                {c.schedule && (
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                                    <span className="truncate">
                                      {c.schedule.overviewRangeLabel}{c.schedule.isMultiShift ? ` · ${c.schedule.shiftCount} shifts` : ""}
                                    </span>
                                    {(c.worker?.linked_staff_email || c.worker?.linked_staff_uid) && (
                                      <span className="shrink-0 text-[10px]" style={{ color: "var(--accent-ink)" }}>Linked</span>
                                    )}
                                  </div>
                                )}
                                {c.pendingItems.length > 0 && (
                                  <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: "var(--sem-rose-fg)" }}>
                                    <span className="h-[5px] w-[5px] shrink-0 rounded-full" style={{ backgroundColor: "var(--sem-rose-fg)" }} />
                                    <span className="truncate">{c.pendingItems[0]}</span>
                                  </div>
                                )}
                              </div>
                            )}

                            {/* Hairline Footer */}
                            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-muted)]">
                              <span className="truncate">
                                {lastEv ? `${fmtTime(lastEv.time)} · ${lastEv.title}` : c.subStatus}
                              </span>
                              {c.gpsTrail?.length > 0 && (
                                <span className="inline-flex shrink-0 items-center gap-1 text-[10.5px] font-medium text-[var(--text-secondary)]">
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

      {/* Delivery Riders Kanban */}
      {(boardType === "riders" || boardType === "both") && (
        <div className="space-y-2.5 pt-1">
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <h3 className="text-[11.5px] font-semibold text-[var(--text-secondary)]">
              Delivery Riders <span className="tabular ml-1 text-[var(--text-muted)]">{filteredRiders.length}</span>
            </h3>
            <span className="tabular text-[11.5px] text-[var(--text-muted)]">
              {filteredRiders.reduce((s, r) => s + r.ordersCompleted, 0)} completed · {filteredRiders.reduce((s, r) => s + r.pendingCount, 0)} open legs
            </span>
          </div>

          <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2 xl:grid-cols-4">
            {RIDER_COLUMNS.map((col) => {
              const colCards = filteredRiders.filter((c) => c.column === col.id);
              return (
                <div
                  key={col.id}
                  className="flex min-h-[220px] flex-col gap-2 rounded-[14px] border border-[var(--border-hairline)] bg-[var(--bg-rail)] p-2.5"
                >
                  <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-1 pb-2 pt-0.5" title={col.subtitle}>
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ backgroundColor: col.dotColor }} />
                      <span className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">{col.title}</span>
                    </div>
                    <span className="tabular rounded-full bg-[var(--bg-surface-2)] px-2 py-0.5 text-[11px] font-semibold text-[var(--text-muted)]">
                      {colCards.length}
                    </span>
                  </div>

                  <div className="flex flex-col gap-2">
                    {colCards.length === 0 ? (
                      <div className="rounded-[10px] border border-dashed border-[var(--border-hairline)] py-6 text-center text-[11.5px] text-[var(--text-muted)]">
                        No riders
                      </div>
                    ) : (
                      colCards.map((r) => {
                        const loadPct = Math.min(100, Math.round((r.dailyLoad / Math.max(1, r.dailyCap)) * 100));
                        const loadColor = r.dailyLoad >= r.dailyCap ? "var(--sem-rose-fg)" : r.dailyLoad >= Math.ceil(r.dailyCap * 0.8) ? "var(--sem-amber-fg)" : "var(--accent)";
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => setSelectedEntity({ type: "rider", id: r.id })}
                            className="flex w-full flex-col gap-2.5 rounded-[12px] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-left transition-colors hover:border-[var(--border-strong)]"
                          >
                            <div className="flex items-center justify-between gap-2.5">
                              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                <div className="relative grid h-8 w-8 shrink-0 place-items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[11px] font-bold text-[var(--text-primary)]">
                                  {getInitials(r.name)}
                                  <span
                                    className="absolute -bottom-[1px] -right-[1px] h-[9px] w-[9px] rounded-full border-2 border-[var(--bg-surface)]"
                                    style={{ backgroundColor: col.dotColor }}
                                  />
                                </div>
                                <div className="min-w-0 flex-1">
                                  <div className="truncate text-[13.5px] font-semibold text-[var(--text-primary)]">{r.name}</div>
                                  <div className="truncate text-[11.5px] text-[var(--text-muted)]">
                                    {r.areas.length > 0 ? r.areas.join(", ") : "No assigned areas"}
                                  </div>
                                </div>
                              </div>
                              <span
                                className="tabular shrink-0 text-[11px] font-semibold"
                                style={{ color: r.dailyLoad >= r.dailyCap ? "var(--sem-rose-fg)" : "var(--text-secondary)" }}
                              >
                                {r.dailyLoad}/{r.dailyCap}
                              </span>
                            </div>

                            <div className="flex flex-col gap-2 rounded-[9px] bg-[var(--bg-surface-2)] px-2.5 py-2">
                              <div className="grid grid-cols-3 gap-2">
                                <div>
                                  <div className="text-[10px] font-medium text-[var(--text-muted)]">Done</div>
                                  <div className="tabular text-[13px] font-semibold text-[var(--text-primary)]">{r.ordersCompleted}</div>
                                </div>
                                <div>
                                  <div className="text-[10px] font-medium text-[var(--text-muted)]">Open</div>
                                  <div className="tabular text-[13px] font-semibold text-[var(--text-primary)]">{r.pendingCount}</div>
                                </div>
                                <div>
                                  <div className="text-[10px] font-medium text-[var(--text-muted)]">Bags out</div>
                                  <div className="tabular text-[13px] font-semibold text-[var(--text-primary)]">{r.activeBags.length}</div>
                                </div>
                              </div>
                              <div className="h-[3px] overflow-hidden rounded-full bg-[var(--border-strong)]">
                                <div className="h-full rounded-full" style={{ width: `${loadPct}%`, backgroundColor: loadColor }} />
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[11px] text-[var(--text-muted)]">
                              <span className="truncate">
                                {r.timeline[0]
                                  ? `${fmtTime(r.timeline[0].time)} · ${r.timeline[0].title}`
                                  : r.riderShift?.check_in_at
                                    ? `In ${fmtTime(r.riderShift.check_in_at_ms || r.riderShift.check_in_at)}`
                                    : r.subStatus}
                              </span>
                              {r.phone && <span className="tabular shrink-0 text-[10.5px]">{r.phone}</span>}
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

      {/* Rack Overrides & Bag Audit Feed */}
      <div className="console-card overflow-hidden">
        <div className="border-b border-[var(--border-hairline)] px-4 py-3 sm:px-5">
          <h3 className="text-[13px] font-semibold text-[var(--text-primary)]">
            Rack Overrides &amp; Bag Audit Log <span className="tabular ml-1 text-[var(--text-muted)]">{slotAuditEvents.length}</span>
          </h3>
          <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
            Rack-full placements, undos, swaps, splits, and QR confirmations on {selectedDate}.
          </p>
        </div>
        {slotAuditEvents.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-[var(--text-muted)]">
            No rack overrides, bag swaps, or QR events logged on {selectedDate}.
          </p>
        ) : (
          <div className="max-h-72 overflow-y-auto divide-y divide-[var(--border-hairline)]">
            {slotAuditEvents.slice(0, 60).map((ev) => {
              const evKey = ev.event || ev.action || "event";
              const badgeLabel = LOG_LABELS[evKey] || evKey;
              const isUndo = evKey === "slot_override_undone" || evKey === "qr_paste_undone";
              const isRackFull = evKey === "slot_override_rack_full";
              const matchedBag = (bags || []).find((b) => b.id === ev.bag_id);
              const occ = Array.isArray(ev.slot_occupancy_before) ? ev.slot_occupancy_before : [];
              return (
                <div key={ev.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs sm:px-5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: isUndo
                            ? "var(--sem-violet-fg)"
                            : isRackFull
                              ? "var(--sem-amber-fg)"
                              : "var(--accent-ink)",
                        }}
                      />
                      <span className="font-semibold text-[var(--text-primary)]">{badgeLabel}</span>
                      <span className="font-mono font-semibold text-[var(--accent-ink)]">
                        {ev.bag_code || (matchedBag ? bagDisplayCode(matchedBag) : ev.bag_id)}
                      </span>
                      {(ev.previous_slot_id || ev.slot_id) && (
                        <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                          {ev.previous_slot_id && ev.slot_id
                            ? `${ev.previous_slot_id} → ${ev.slot_id}`
                            : ev.slot_id || ev.previous_slot_id}
                        </span>
                      )}
                      {occ.length > 0 && (
                        <span className="text-[11px]" style={{ color: "var(--sem-amber-fg)" }}>
                          had {occ.join(", ")}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 pl-3.5 text-[11px] text-[var(--text-muted)]">
                      {ev.worker_name || ev.actor_id || ev.by || "Staff"}
                      {ev.actor_app ? ` (${ev.actor_app})` : ""}
                      {ev.order_id ? ` · #${ev.order_id}` : ""}
                      {ev.reason ? ` · ${ev.reason}` : ""}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="tabular font-mono text-[11px] text-[var(--text-muted)]">
                      {fmtTime(ev.timestamp || ev.at)}
                    </span>
                    {onInspectBag && (matchedBag || ev.bag_id) && (
                      <button
                        type="button"
                        onClick={() => onInspectBag(matchedBag || { id: ev.bag_id, current_order_id: ev.order_id || "" })}
                        className="console-btn-secondary py-1 px-2 text-[11px]"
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

      {/* Team Member Slide-Over Inspector Drawer */}
      {activeEntity && (() => {
        const colList = activeEntity.type === "worker" ? WORKER_COLUMNS : RIDER_COLUMNS;
        const entityCol = colList.find((c) => c.id === activeEntity.column);
        const dotColor = entityCol?.dotColor || "var(--text-muted)";
        return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeEntity.name}
          className="fixed inset-0 z-[80] flex items-center justify-end backdrop-blur-sm"
          style={{ backgroundColor: "var(--bg-overlay)" }}
          onClick={() => setSelectedEntity(null)}
        >
          <div
            className="flex h-full w-full max-w-[520px] flex-col border-l border-[var(--border-strong)]"
            style={{ backgroundColor: "var(--bg-rail)", boxShadow: "var(--shadow-lg)" }}
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex flex-col gap-3 border-b border-[var(--border-hairline)] px-5 pb-3.5 pt-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="relative grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface-2)] text-[14px] font-bold text-[var(--text-primary)]">
                    {getInitials(activeEntity.name)}
                    <span
                      className="absolute bottom-0 right-0 h-[11px] w-[11px] rounded-full border-2 border-[var(--bg-rail)]"
                      style={{ backgroundColor: dotColor }}
                    />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display truncate text-[16px] font-bold tracking-[-0.02em] text-[var(--text-primary)]">
                      {activeEntity.name}
                    </h3>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {activeEntity.type === "worker" ? activeEntity.roleLabel : "Delivery Rider"} ·{" "}
                      <span className="text-[var(--text-secondary)]">{activeEntity.subStatus}</span>
                      {activeEntity.type === "rider" && activeEntity.areas.length > 0 ? ` · ${activeEntity.areas.join(", ")}` : ""}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEntity(null)}
                  className="console-btn-secondary h-8 w-8 p-0"
                  aria-label="Close"
                >
                  <FiX size={15} />
                </button>
              </div>

              {activeEntity.type === "worker" && canEdit && (onEditWorkerBreak || (isToday && activeEntity.column === "signed_out" && activeEntity.shift?.check_out_at && onReopenShift) || (activeEntity.signedOutWarn && onDismissSignOutWarning)) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {onEditWorkerBreak && (
                    <button type="button" onClick={() => onEditWorkerBreak(activeEntity.worker)} className="console-btn-secondary py-1.5 px-2.5 text-[11.5px]">
                      <FiCoffee size={12} /> Break Policy
                    </button>
                  )}
                  {isToday && activeEntity.column === "signed_out" && activeEntity.shift?.check_out_at && onReopenShift && (
                    <button type="button" onClick={() => onReopenShift(activeEntity.worker)} className="console-btn-primary py-1.5 px-2.5 text-[11.5px]">
                      <FiRotateCcw size={12} /> Allow Re-Check-In
                    </button>
                  )}
                  {activeEntity.signedOutWarn && onDismissSignOutWarning && (
                    <button
                      type="button"
                      onClick={() => onDismissSignOutWarning(activeEntity.worker)}
                      className="console-btn-secondary py-1.5 px-2.5 text-[11.5px]"
                      style={{ color: "var(--sem-rose-fg)", borderColor: "var(--sem-rose-bd)" }}
                    >
                      Dismiss Sign-Out Warning
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Underline Tabs */}
            {activeEntity.type === "worker" && (
              <div className="flex gap-1 border-b border-[var(--border-hairline)] px-5">
                {[
                  { id: "overview", label: "Overview" },
                  { id: "location", label: `Location (${activeEntity.gpsTrail?.length || 0})` },
                  { id: "history", label: "30-Day History" },
                ].map((t) => {
                  const active = drawerTab === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setDrawerTab(t.id)}
                      className={`-mb-px border-b-2 px-2.5 py-2.5 text-xs font-semibold transition-colors ${
                        active
                          ? "border-[var(--accent)] text-[var(--text-primary)]"
                          : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Body */}
            <div className="flex-1 space-y-4 overflow-y-auto bg-[var(--bg-canvas)] p-5 text-xs">
              {activeEntity.type === "worker" && drawerTab === "location" ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="font-semibold text-[13px] text-[var(--text-primary)]">GPS Trail · {selectedDate}</h4>
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Check-in, breaks, check-out &amp; 15-min background pings relative to {STORE_HQ.label}.
                      </p>
                    </div>
                    {activeEntity.gpsTrail?.length >= 2 && (
                      <a
                        href={`https://www.google.com/maps/dir/${activeEntity.gpsTrail.slice(-10).map((p) => `${p.lat},${p.lng}`).join("/")}`}
                        target="_blank"
                        rel="noreferrer"
                        className="console-btn-secondary py-1.5 px-2.5 text-[11px]"
                      >
                        <FiNavigation size={11} /> Full Route
                      </a>
                    )}
                  </div>

                  <WorkerGpsLeafletMap trail={activeEntity.gpsTrail || []} />

                  {(activeEntity.gpsTrail?.length || 0) === 0 ? (
                    <div className="rounded-xl border border-dashed border-[var(--border-hairline)] p-6 text-center text-xs text-[var(--text-muted)]">
                      No GPS points recorded for {activeEntity.name} on {selectedDate}.
                    </div>
                  ) : (
                    <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                      {activeEntity.gpsTrail.map((p, idx) => (
                        <div key={`${p.tsMs}_${idx}`} className="flex items-center justify-between gap-3 px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="tabular grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--bg-surface-2)] text-[10.5px] font-bold text-[var(--text-secondary)]">
                              {idx + 1}
                            </span>
                            <div className="min-w-0">
                              <div className="font-semibold text-[var(--text-primary)]">
                                {p.label} <span className="tabular ml-1 font-mono text-[11px] font-normal text-[var(--text-muted)]">{fmtTime(p.tsMs)}</span>
                              </div>
                              <div className="tabular text-[10.5px] text-[var(--text-muted)]">
                                ±{Math.round(p.accuracy)}m · {fmtDistance(p.distFromHqM)} from HQ
                              </div>
                            </div>
                          </div>
                          <a href={p.mapsUrl} target="_blank" rel="noreferrer" className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold hover:underline" style={{ color: "var(--accent-ink)" }}>
                            <FiExternalLink size={10} /> Pin
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : activeEntity.type === "worker" && drawerTab === "history" ? (
                <div className="space-y-3">
                  {loadingWorkerHistory ? (
                    <div className="py-10 text-center text-xs text-[var(--text-muted)]">Loading past 30 days…</div>
                  ) : (
                    <>
                      <div className="console-kpi-strip" style={{ gridTemplateColumns: "repeat(4, 1fr)" }}>
                        {[
                          { label: "Days", val: workerHistoryRows.length },
                          { label: "Hours", val: fmtDuration(workerHistoryRows.reduce((s, r) => s + (Number(r.worked_minutes) || 0), 0)) },
                          { label: "Bags", val: workerHistoryRows.reduce((s, r) => s + (Number(r.bags_processed) || 0), 0) },
                          { label: "GPS", val: workerHistoryRows.reduce((s, r) => s + (Array.isArray(r.location_pings) ? r.location_pings.length : 0), 0) },
                        ].map((m) => (
                          <div key={m.label} className="console-kpi-cell">
                            <div className="text-[10.5px] font-medium text-[var(--text-muted)]">{m.label}</div>
                            <div className="tabular mt-0.5 text-[16px] font-bold text-[var(--text-primary)]">{m.val}</div>
                          </div>
                        ))}
                      </div>
                      <p className="text-[11px] text-[var(--text-muted)]">Select any date to inspect its GPS trail.</p>
                      <div className="overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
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
                              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-surface-hover)]"
                            >
                              <div>
                                <div className="tabular font-mono text-xs font-semibold text-[var(--text-primary)]">
                                  {r.date} <span className="font-sans text-[11px] font-normal text-[var(--text-muted)]">· {r.storeRole || "floor"}</span>
                                </div>
                                <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                  In {fmtTime(r.first_check_in_at || r.check_in_at)} · Out {r.check_out_at ? fmtTime(r.check_out_at) : (r.status === "checked_out_stale" ? "Auto-closed" : "Active")}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="tabular font-semibold text-[var(--text-primary)]">{fmtDuration(r.worked_minutes || 0)}</div>
                                <div className="tabular text-[10.5px] text-[var(--text-muted)]">{r.bags_processed || 0} bags · {pingsCount} GPS</div>
                              </div>
                            </button>
                          );
                        })}
                        {workerHistoryRows.length === 0 && (
                          <p className="py-6 text-center text-xs text-[var(--text-muted)]">No shift history found.</p>
                        )}
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <>
                  {/* Unified 4-Cell Monochrome Metric Bar */}
                  <div className="console-kpi-strip" style={{ gridTemplateColumns: "repeat(4, minmax(0, 1fr))" }}>
                    {activeEntity.type === "worker" ? (
                      [
                        { label: "Worked", val: fmtDuration(activeEntity.workedMins), tone: "var(--text-primary)" },
                        { label: "Orders", val: activeEntity.ordersCompleted, tone: "var(--text-primary)" },
                        { label: "Bags", val: activeEntity.bagsDone, tone: "var(--text-primary)" },
                        { label: "Break", val: activeEntity.isNoBreak ? "Off" : `${activeEntity.totalBreakMins}m`, tone: activeEntity.breakOverdue ? "var(--sem-rose-fg)" : activeEntity.column === "on_break" ? "var(--sem-amber-fg)" : "var(--text-primary)" },
                      ].map((m) => (
                        <div key={m.label} className="console-kpi-cell">
                          <div className="text-[10.5px] font-medium text-[var(--text-muted)]">{m.label}</div>
                          <div className="tabular mt-0.5 text-[16px] font-bold" style={{ color: m.tone }}>{m.val}</div>
                        </div>
                      ))
                    ) : (
                      [
                        { label: "Done", val: activeEntity.ordersCompleted, tone: "var(--text-primary)" },
                        { label: "Load", val: `${activeEntity.dailyLoad}/${activeEntity.dailyCap}`, tone: activeEntity.dailyLoad >= activeEntity.dailyCap ? "var(--sem-rose-fg)" : "var(--text-primary)" },
                        { label: "Pending", val: activeEntity.pendingCount, tone: "var(--text-primary)" },
                        { label: "Scans", val: activeEntity.bagsDone, tone: "var(--text-primary)" },
                      ].map((m) => (
                        <div key={m.label} className="console-kpi-cell">
                          <div className="text-[10.5px] font-medium text-[var(--text-muted)]">{m.label}</div>
                          <div className="tabular mt-0.5 text-[16px] font-bold" style={{ color: m.tone }}>{m.val}</div>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Shift & Policy Details */}
                  {activeEntity.type === "worker" && (
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 space-y-2.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Shift &amp; Policy</div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                        <div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">Check-In</div>
                          <div className="tabular mt-0.5 font-semibold text-[var(--text-primary)]">{fmtTime(activeEntity.checkInTime)}</div>
                        </div>
                        <div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">Check-Out</div>
                          <div className="tabular mt-0.5 font-semibold text-[var(--text-primary)]">{fmtTime(activeEntity.checkOutTime)}</div>
                        </div>
                        <div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">Schedule</div>
                          <div className="mt-0.5 font-semibold text-[var(--text-primary)]">{activeEntity.schedule?.overviewRangeLabel || "—"}</div>
                        </div>
                        <div>
                          <div className="text-[10.5px] text-[var(--text-muted)]">Break Policy</div>
                          <div className="mt-0.5 font-semibold text-[var(--text-primary)]">{activeEntity.breakPolicyText}</div>
                        </div>
                      </div>
                      {activeEntity.schedule?.isMultiShift && (
                        <div className="space-y-1 border-t border-[var(--border-hairline)] pt-2">
                          {activeEntity.schedule.shifts.map((s) => (
                            <div key={s.id} className="flex items-center justify-between text-[11.5px] text-[var(--text-secondary)]">
                              <span>Shift {s.number} · {s.label}</span>
                              <span className="tabular">{formatHhmm12(s.start)} – {formatHhmm12(s.end)} · {s.breakText}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

              {activeEntity.type === "rider" && (
                <div className="space-y-3">
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">Duty &amp; Daily Load</span>
                      <span className="text-[11.5px] font-semibold" style={{ color: activeEntity.onDuty ? "var(--sem-emerald-fg)" : "var(--text-muted)" }}>
                        {activeEntity.onDuty ? "On Duty" : "Off Duty"}
                      </span>
                    </div>
                    <div className="h-1 overflow-hidden rounded-full bg-[var(--bg-surface-2)]">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, Math.round((activeEntity.dailyLoad / Math.max(1, activeEntity.dailyCap)) * 100))}%`,
                          backgroundColor: activeEntity.dailyLoad >= activeEntity.dailyCap ? "var(--sem-rose-fg)" : "var(--accent)",
                        }}
                      />
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11.5px]">
                      <div>
                        <div className="text-[10.5px] text-[var(--text-muted)]">Check-In</div>
                        <div className="tabular mt-0.5 font-semibold text-[var(--text-primary)]">
                          {activeEntity.riderShift ? fmtTime(activeEntity.riderShift.check_in_at_ms || activeEntity.riderShift.check_in_at) : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10.5px] text-[var(--text-muted)]">Check-Out</div>
                        <div className="tabular mt-0.5 font-semibold text-[var(--text-primary)]">
                          {activeEntity.riderShift ? fmtTime(activeEntity.riderShift.check_out_at_ms || activeEntity.riderShift.check_out_at) : "—"}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10.5px] text-[var(--text-muted)]">Phone</div>
                        <div className="tabular mt-0.5 font-semibold text-[var(--text-primary)]">{activeEntity.phone || "—"}</div>
                      </div>
                    </div>
                  </div>

                  {Array.isArray(activeEntity.openOrders) && (
                    <div className="space-y-2">
                      <h4 className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                        Assigned Open Orders · {activeEntity.openOrders.length}
                      </h4>
                      {activeEntity.openOrders.length === 0 ? (
                        <p className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-3 text-xs text-[var(--text-muted)]">
                          No open orders assigned to this rider.
                        </p>
                      ) : (
                        <div className="max-h-64 overflow-y-auto rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] divide-y divide-[var(--border-hairline)]">
                          {activeEntity.openOrders.map((o) => (
                            <div key={o.id} className="space-y-1 px-3.5 py-2.5 text-[11.5px]">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono font-semibold text-[var(--accent-ink)]">#{o.globalOrderNumber || o.id}</span>
                                  {o._area && <span className="text-[11px] text-[var(--text-muted)]">· {o._area}</span>}
                                  {o._isOverdue && <span className="text-[10.5px] font-semibold" style={{ color: "var(--sem-rose-fg)" }}>· Overdue ({o._routeDate})</span>}
                                </div>
                                <span className="text-[10.5px] text-[var(--text-muted)]">{o.rawStatus || o.status}</span>
                              </div>
                              <div className="font-medium text-[var(--text-primary)]">{o.userName || o.customerName || "Customer"}</div>
                              {o._fullAddr && <div className="break-words text-[10.5px] text-[var(--text-muted)]">{o._fullAddr}</div>}
                              {o._bags?.length > 0 && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {o._bags.map((b) => (
                                    <button
                                      key={b.id}
                                      type="button"
                                      onClick={() => onInspectBag?.(b)}
                                      className="rounded border border-[var(--border-strong)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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

              {/* Attention & Pending (calm neutral when clear!) */}
              <div className="space-y-2">
                <h4 className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  Attention &amp; Pending{activeEntity.pendingItems.length > 0 ? ` · ${activeEntity.pendingItems.length}` : ""}
                </h4>
                {activeEntity.pendingItems.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                    <FiCheckCircle size={14} className="shrink-0" style={{ color: "var(--sem-emerald-fg)" }} />
                    <span>All clear · No missed steps or overdue alerts.</span>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5">
                    {activeEntity.pendingItems.map((msg, idx) => (
                      <div key={idx} className="flex items-start gap-2 text-xs text-[var(--text-primary)]">
                        <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: "var(--sem-rose-fg)" }} />
                        <span>{msg}</span>
                      </div>
                    ))}
                    {activeEntity.type === "worker" && activeEntity.rolePendingBags?.length > 0 && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5">
                        <div className="mb-1.5 text-[10.5px] text-[var(--text-muted)]">Queued bags for this role:</div>
                        <div className="flex flex-wrap gap-1.5">
                          {activeEntity.rolePendingBags.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => onInspectBag?.(b)}
                              className="console-btn-secondary py-1 px-2 font-mono text-[11px]"
                            >
                              {bagDisplayCode(b)}{b.slot_id ? ` · ${b.slot_id}` : ""}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                    {activeEntity.type === "rider" && activeEntity.activeBags?.length > 0 && (
                      <div className="border-t border-[var(--border-hairline)] pt-2.5">
                        <div className="mb-1.5 text-[10.5px] text-[var(--text-muted)]">Bags with rider:</div>
                        <div className="flex flex-wrap gap-1.5">
                          {activeEntity.activeBags.map((b) => (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => onInspectBag?.(b)}
                              className="console-btn-secondary py-1 px-2 font-mono text-[11px]"
                            >
                              {bagDisplayCode(b)} · #{b.current_order_id}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Vertical Activity Timeline */}
              <div className="space-y-2">
                <h4 className="text-[10.5px] font-semibold uppercase tracking-[0.05em] text-[var(--text-muted)]">
                  Activity Timeline · {selectedDate} ({activeEntity.timeline.length})
                </h4>
                {activeEntity.timeline.length === 0 ? (
                  <p className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-5 text-center text-xs text-[var(--text-muted)]">
                    No events recorded on {selectedDate}.
                  </p>
                ) : (
                  <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3.5 py-3">
                    {activeEntity.timeline.map((ev, idx) => {
                      const loc = ev.location;
                      const mapUrl = loc?.lat != null && loc?.lng != null ? (loc.mapsUrl || `https://www.google.com/maps?q=${loc.lat},${loc.lng}`) : "";
                      const isLast = idx === activeEntity.timeline.length - 1;
                      const evDot = ev.kind === "shift" ? "var(--sem-emerald-fg)" : ev.kind === "order" ? "var(--accent-ink)" : "var(--text-muted)";
                      return (
                        <div key={ev.id} className={`flex gap-3 ${isLast ? "" : "pb-3"}`}>
                          <div className="flex w-2.5 shrink-0 flex-col items-center pt-1.5">
                            <span className="h-[7px] w-[7px] shrink-0 rounded-full" style={{ backgroundColor: evDot }} />
                            {!isLast && <span className="mt-1 w-px flex-1 bg-[var(--border-hairline)]" />}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="font-semibold text-[var(--text-primary)]">{ev.title}</span>
                              <span className="tabular shrink-0 font-mono text-[10.5px] text-[var(--text-muted)]">{fmtTime(ev.time)}</span>
                            </div>
                            {ev.detail && <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{ev.detail}</div>}
                            {mapUrl && (
                              <a href={mapUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-[10.5px] font-medium hover:underline" style={{ color: "var(--accent-ink)" }}>
                                <FiExternalLink size={10} /> Map ({Number(loc.lat).toFixed(4)}, {Number(loc.lng).toFixed(4)})
                              </a>
                            )}
                          </div>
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
        );
      })()}
    </div>
  );
}
