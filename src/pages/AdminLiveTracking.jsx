import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { collection, doc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, where } from "firebase/firestore";
import {
  FiCalendar,
  FiClock,
  FiCompass,
  FiExternalLink,
  FiEye,
  FiEyeOff,
  FiKey,
  FiLayers,
  FiMapPin,
  FiMaximize2,
  FiNavigation,
  FiPhone,
  FiPower,
  FiSearch,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import AdminPageHeader from "../components/Layout/AdminPageHeader";
import { StoreScopeGate } from "../components/Shared/StoreLaunchingState";
import { RollingNumber, StatusPill } from "../components/ui";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import TrackingStatusLegend from "../components/Shared/TrackingStatusLegend";
import { useHostelAuth } from "../context/HostelAuthContext";
import { useTheme } from "../context/ThemeContext";
import { useConsoleNotice } from "../context/ConsoleNoticeContext";
import { useStoreConfig } from "../hooks/useStoreConfig";
import { useSharedRiders, useSharedSalaryWorkers } from "../utils/sharedFirestoreCollections";
import { db } from "../firebase";
import { computeRiderOpenOrderCounts, getOrderActiveLeg, isActiveDispatchRider, isPureStoreWalkInOrder } from "../components/Shared/RiderAssignModal";
import { isTestOrder as isCanonicalTestOrder } from "../utils/canonicalAnalytics";
import { humanizeOrderStatus } from "../utils/formatUtils";
import { isTerminalOrderStatus } from "../utils/darkStore";
import { loadGoogleMaps, resolveGoogleMapsApiKey } from "../utils/googleMapsLoader";
import {
  GOOGLE_DARK_MAP_STYLES,
  MAP_THEME_OPTIONS,
  applyLeafletEsriBasemap,
  resolveEsriBasemap,
} from "../utils/mapThemes";
import { STORE_HQ } from "../utils/puneAreas";
import {
  buildRiderRouteChronology,
  buildRiderTasksMap,
  mergeTrailPoints,
} from "../utils/riderRouteChronology";

const HQ_GEOFENCE_METERS = 200;
const RIDER_LIVE_WINDOW_MS = 12 * 60 * 1000;
const WORKER_LIVE_WINDOW_MS = 25 * 60 * 1000;

function todayIst() {
  return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
}

function yesterdayIst() {
  return new Date(Date.now() + 5.5 * 3600e3 - 86400e3).toISOString().slice(0, 10);
}

function minDateIst() {
  return new Date(Date.now() + 5.5 * 3600e3 - 60 * 86400e3).toISOString().slice(0, 10);
}

function toMs(val) {
  if (!val) return 0;
  if (typeof val?.toMillis === "function") return val.toMillis();
  if (typeof val?.seconds === "number") return val.seconds * 1000;
  if (typeof val === "number") return val < 1e12 ? val * 1000 : val;
  const parsed = Date.parse(val);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function fmtRelative(ms, nowMs) {
  if (!ms) return "Never";
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 15) return "Just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs}h ago`;
}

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

function fmtDist(meters) {
  if (!Number.isFinite(meters)) return "";
  return meters < 1000 ? `${Math.round(meters)} m` : `${(meters / 1000).toFixed(1)} km`;
}

function fmtIstTime(ms) {
  if (!ms) return "--";
  const d = new Date(ms + 5.5 * 3600 * 1000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function buildWorkerTrail(shift) {
  if (!shift) return [];
  const points = [];
  const pushPt = (raw, kind, fallbackMs = 0) => {
    if (!raw || raw.lat == null || raw.lng == null) return;
    const lat = Number(raw.lat);
    const lng = Number(raw.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) return;
    const tsMs =
      toMs(raw.tsMs) ||
      toMs(raw.capturedAtMs) ||
      toMs(raw.at) ||
      toMs(raw.timestamp) ||
      fallbackMs;
    const acc = Number(raw.acc ?? raw.accuracy ?? 0);
    points.push({
      lat,
      lng,
      tsMs,
      accuracy: Number.isFinite(acc) && acc > 0 ? acc : null,
      kind,
    });
  };

  pushPt(shift.check_in_location, "check_in", toMs(shift.check_in_at));
  pushPt(shift.break_start_location, "break_start", toMs(shift.break_start_at));
  pushPt(shift.break_end_location, "break_end", toMs(shift.break_end_at));
  pushPt(shift.check_out_location, "check_out", toMs(shift.check_out_at));
  if (Array.isArray(shift.location_pings)) {
    for (const p of shift.location_pings) {
      pushPt(p, String(p?.kind || "auto_15m"));
    }
  }
  pushPt(shift.last_location, "last_ping", toMs(shift.last_location_ms));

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

function workerRoleLabel(w) {
  const role = String(w?.store_role || "").toLowerCase();
  if (w?.is_b2b || role === "b2b_delivery") return "B2B Delivery";
  if (role === "manager") return "Manager";
  if (role === "washer") return "Washer";
  if (role === "ironing_folding") return "Iron & Fold";
  if (role === "shoe_tech") return "Shoe Tech";
  if (role === "tagging") return "Tagging";
  return role ? role.replaceAll("_", " ") : "Floor Worker";
}

function computeWorkedMins(shift, nowMs) {
  if (!shift) return 0;
  const st = String(shift.status || "").toLowerCase();
  const checkedOut = st === "checked_out" || st === "checked_out_stale" || (!st && Boolean(shift.check_out_at));
  if (checkedOut) return Number(shift.worked_minutes) || 0;
  const prior = Number(shift.prior_worked_minutes ?? shift.worked_minutes ?? 0);
  if (st === "between_blocks" || st === "reopened") return prior;
  const ciMs = toMs(shift.check_in_at);
  if (!ciMs) return prior;
  const total = Math.max(0, Math.floor((nowMs - ciMs) / 60000));
  const priorBrk = Number(shift.prior_break_minutes) || 0;
  const allBrk = Number(shift.break_minutes) || 0;
  const sessionBrk = Math.max(0, allBrk - priorBrk);
  let ongoingBrk = 0;
  if (shift.break_start_at && !shift.break_end_at) {
    ongoingBrk = Math.max(0, Math.floor((nowMs - toMs(shift.break_start_at)) / 60000));
  }
  return Math.max(0, Math.min(1440, prior + Math.max(0, total - sessionBrk - ongoingBrk)));
}

function fmtMins(mins) {
  const m = Math.max(0, Math.round(Number(mins) || 0));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return h > 0 ? `${h}h ${rem}m` : `${rem}m`;
}

// Apply a tiny visual ring offset (~14m) when pins overlap within < 20m so each stays clickable.
function spiderfyPoints(items) {
  const groups = [];
  for (const item of items) {
    if (item.lat == null || item.lng == null) continue;
    let placed = false;
    for (const g of groups) {
      if (haversineMeters(g.anchorLat, g.anchorLng, item.lat, item.lng) < 20) {
        g.members.push(item);
        placed = true;
        break;
      }
    }
    if (!placed) {
      groups.push({ anchorLat: item.lat, anchorLng: item.lng, members: [item] });
    }
  }
  const coordsByKey = new Map();
  for (const g of groups) {
    if (g.members.length === 1) {
      const m = g.members[0];
      coordsByKey.set(m.key, [m.lat, m.lng]);
    } else {
      const radiusDeg = 0.00013;
      g.members.forEach((m, idx) => {
        const angle = (2 * Math.PI * idx) / g.members.length;
        coordsByKey.set(m.key, [
          g.anchorLat + radiusDeg * Math.sin(angle),
          g.anchorLng + radiusDeg * Math.cos(angle),
        ]);
      });
    }
  }
  return coordsByKey;
}

function buildMapsRouteUrl(item) {
  const pts = item?.trail || [];
  if (pts.length >= 2) {
    const origin = `${pts[0].lat},${pts[0].lng}`;
    const dest = `${pts[pts.length - 1].lat},${pts[pts.length - 1].lng}`;
    const middle = pts.slice(1, -1);
    const step = Math.max(1, Math.ceil(middle.length / 8));
    const waypoints = middle
      .filter((_, i) => i % step === 0)
      .slice(0, 8)
      .map((p) => `${p.lat},${p.lng}`)
      .join("|");
    return `https://www.google.com/maps/dir/?api=1&origin=${origin}&destination=${dest}${waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : ""}&travelmode=driving`;
  }
  if (item?.lat != null && item?.lng != null) {
    return `https://www.google.com/maps?q=${item.lat},${item.lng}`;
  }
  return `https://www.google.com/maps?q=${STORE_HQ.lat},${STORE_HQ.lng}`;
}

export default function AdminLiveTracking({ embedded = false, initialFilter = "all" }) {
  const { client, logout, isViewer, hasAdminPermissions } = useHostelAuth();
  const { isDark } = useTheme();
  const { notify } = useConsoleNotice();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [flagConfig, setFlagConfig] = useState({ enabled: true, intervalSeconds: 300, transitIntervalSeconds: 120, googleMapsApiKey: "" });
  const [flagLoaded, setFlagLoaded] = useState(false);
  const [liveRows, setLiveRows] = useState([]);
  const [ridersMap, setRidersMap] = useState(() => new Map());
  const [riderShiftsMap, setRiderShiftsMap] = useState(() => new Map());
  const [openOrders, setOpenOrders] = useState([]);
  const [dailyCap, setDailyCap] = useState(30);
  const [workersList, setWorkersList] = useState([]);
  const [todayShiftsMap, setTodayShiftsMap] = useState(() => new Map());

  const [gmapsDraftKey, setGmapsDraftKey] = useState("");
  const [showGmapsKey, setShowGmapsKey] = useState(false);
  const [savingGmapsKey, setSavingGmapsKey] = useState(false);
  const [gmapsSdk, setGmapsSdk] = useState(null);
  const [gmapsError, setGmapsError] = useState("");
  const [gmapsType, setGmapsType] = useState("roadmap"); // roadmap | satellite
  const [gmapsTraffic, setGmapsTraffic] = useState(true);

  const [entityFilter, setEntityFilter] = useState(initialFilter); // all | riders | workers | live
  const [search, setSearch] = useState("");
  const [focusedKey, setFocusedKey] = useState("");
  const [showOffline, setShowOffline] = useState(true);
  const [confirmToggleModal, setConfirmToggleModal] = useState(null);
  const [showTrailList, setShowTrailList] = useState(true);
  const [selectedDate, setSelectedDate] = useState(() => todayIst());
  const [loadingHistoryDate, setLoadingHistoryDate] = useState(false);
  const [routeHistoryMap, setRouteHistoryMap] = useState(() => new Map());
  const [histRiderShiftsMap, setHistRiderShiftsMap] = useState(() => new Map());
  const [histWorkerShiftsMap, setHistWorkerShiftsMap] = useState(() => new Map());
  const [expandedTaskKeys, setExpandedTaskKeys] = useState(() => new Set());
  const [chronoNewestFirst, setChronoNewestFirst] = useState(false);
  const [riderOrdersCache, setRiderOrdersCache] = useState(() => ({}));
  const [loadingRiderOrdersId, setLoadingRiderOrdersId] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [mapTheme, setMapTheme] = useState("auto");
  const isTodaySelected = selectedDate === todayIst();
  const isGoogleDark = mapTheme === "dark" || (mapTheme === "auto" && isDark);
  const resolvedGmapsType = mapTheme === "satellite" ? "satellite" : "roadmap";
  const activeBasemap = useMemo(() => resolveEsriBasemap(mapTheme, isDark), [mapTheme, isDark]);

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayersRef = useRef([]);
  const markersLayerRef = useRef(null);
  const gmapsContainerRef = useRef(null);
  const gmapsMapRef = useRef(null);
  const gmapsTrafficRef = useRef(null);
  const gmapsOverlaysRef = useRef([]);
  const gmapsInfoWinRef = useRef(null);
  const lastCenteredKeyRef = useRef("");

  const canToggleFlag = Boolean(!isViewer && (hasAdminPermissions || client?.role === "admin" || client?.role === "developer"));
  const effectiveGmapsKey = useMemo(
    () => resolveGoogleMapsApiKey(flagConfig.googleMapsApiKey),
    [flagConfig.googleMapsApiKey]
  );
  const usingGoogleMaps = Boolean(gmapsSdk && effectiveGmapsKey && !gmapsError);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 10000);
    return () => window.clearInterval(id);
  }, []);

  const { config: sharedStoreCfg } = useStoreConfig();
  const { items: sharedRidersList } = useSharedRiders();
  const { items: sharedWorkersList } = useSharedSalaryWorkers();

  useEffect(() => {
    const rawCap = Number(sharedStoreCfg?.riderDailyOrderCap);
    setDailyCap(Number.isFinite(rawCap) && rawCap > 0 ? Math.round(rawCap) : 30);
  }, [sharedStoreCfg]);

  useEffect(() => {
    const m = new Map();
    for (const r of sharedRidersList || []) m.set(r.id, r);
    setRidersMap(m);
  }, [sharedRidersList]);

  useEffect(() => {
    setWorkersList(sharedWorkersList || []);
  }, [sharedWorkersList]);

  useEffect(() => {
    const unsubFlag = onSnapshot(
      doc(db, "store_settings", "live_tracking"),
      (snap) => {
        const d = snap.data() || {};
        const keyStr = String(d.googleMapsApiKey || "").trim();
        setFlagConfig({
          enabled: d.enabled !== false,
          intervalSeconds: Number(d.intervalSeconds) || 300,
          transitIntervalSeconds: Number(d.transitIntervalSeconds) || 120,
          trackAllLoggedInOnDuty: d.trackAllLoggedInOnDuty !== false,
          googleMapsApiKey: keyStr,
          updatedBy: d.updatedBy || "",
          updatedAt: d.updatedAt || null,
        });
        setGmapsDraftKey(keyStr);
        setFlagLoaded(true);
      },
      () => setFlagLoaded(true)
    );

    const unsubRiderShifts = onSnapshot(
      query(collection(db, "rider_shifts"), where("date", "==", todayIst())),
      (snap) => {
        const m = new Map();
        for (const d of snap.docs) {
          const data = { id: d.id, ...(d.data() || {}) };
          const rid = String(data.rider_id || d.id.split("_")[0] || "").trim();
          if (rid) m.set(rid, data);
        }
        setRiderShiftsMap(m);
      },
      () => {}
    );

    const CLOSED_QUERY_STATUSES = [
      "delivered",
      "Delivered",
      "completed",
      "Completed",
      "cancelled",
      "Cancelled",
      "canceled",
      "delivered_at_next_door",
      "archived",
    ];
    let cartOrders = [];
    let hostelOrders = [];
    const syncOpen = () => {
      setOpenOrders(
        [...cartOrders, ...hostelOrders].filter(
          (o) => !isCanonicalTestOrder(o) && !isPureStoreWalkInOrder(o) && getOrderActiveLeg(o) !== null
        )
      );
    };
    const unsubOrders = onSnapshot(
      query(collection(db, "cartdetails"), where("status", "not-in", CLOSED_QUERY_STATUSES)),
      (snap) => {
        cartOrders = snap.docs.map((d) => ({ id: d.id, _collection: "cartdetails", ...(d.data() || {}) }));
        syncOpen();
      },
      () => {}
    );
    const unsubHostelOrders = onSnapshot(
      query(collection(db, "hostels_orders"), where("status", "not-in", CLOSED_QUERY_STATUSES)),
      (snap) => {
        hostelOrders = snap.docs.map((d) => ({ id: d.id, _collection: "hostels_orders", ...(d.data() || {}) }));
        syncOpen();
      },
      () => {}
    );

    const unsubLive = onSnapshot(
      collection(db, "rider_live_locations"),
      (snap) => setLiveRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))),
      () => {}
    );

    const unsubShifts = onSnapshot(
      query(collection(db, "worker_shifts"), where("date", "==", todayIst())),
      (snap) => {
        const m = new Map();
        for (const d of snap.docs) {
          const data = { id: d.id, ...(d.data() || {}) };
          const wid = String(data.workerId || d.id.split("_")[0] || "");
          if (wid) m.set(wid, data);
        }
        setTodayShiftsMap(m);
      },
      () => {}
    );

    const unsubRouteToday = onSnapshot(
      query(collection(db, "rider_route_history"), where("date", "==", todayIst())),
      (snap) => {
        const m = new Map();
        for (const d of snap.docs) {
          const data = d.data() || {};
          const rid = String(data.rider_id || d.id.split("_")[0] || "").trim();
          if (rid) m.set(rid, Array.isArray(data.trail) ? data.trail : []);
        }
        setRouteHistoryMap(m);
      },
      () => {}
    );

    return () => {
      unsubFlag();
      unsubRiderShifts();
      unsubOrders();
      unsubHostelOrders();
      unsubLive();
      unsubShifts();
      unsubRouteToday();
    };
  }, []);

  // Load historical date snapshots when selectedDate != todayIst
  useEffect(() => {
    if (isTodaySelected) return undefined;
    let alive = true;
    setLoadingHistoryDate(true);
    Promise.all([
      getDocs(query(collection(db, "rider_route_history"), where("date", "==", selectedDate))),
      getDocs(query(collection(db, "rider_shifts"), where("date", "==", selectedDate))),
      getDocs(query(collection(db, "worker_shifts"), where("date", "==", selectedDate))),
    ])
      .then(([routeSnap, rShiftSnap, wShiftSnap]) => {
        if (!alive) return;
        const rMap = new Map();
        routeSnap.forEach((d) => {
          const data = d.data() || {};
          const rid = String(data.rider_id || d.id.split("_")[0] || "").trim();
          if (rid) rMap.set(rid, Array.isArray(data.trail) ? data.trail : []);
        });
        const rsMap = new Map();
        rShiftSnap.forEach((d) => {
          const data = { id: d.id, ...(d.data() || {}) };
          const rid = String(data.rider_id || d.id.split("_")[0] || "").trim();
          if (rid) rsMap.set(rid, data);
        });
        const wsMap = new Map();
        wShiftSnap.forEach((d) => {
          const data = { id: d.id, ...(d.data() || {}) };
          const wid = String(data.workerId || d.id.split("_")[0] || "").trim();
          if (wid) wsMap.set(wid, data);
        });
        setRouteHistoryMap(rMap);
        setHistRiderShiftsMap(rsMap);
        setHistWorkerShiftsMap(wsMap);
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setLoadingHistoryDate(false);
      });
    return () => {
      alive = false;
    };
  }, [selectedDate, isTodaySelected]);

  // Dynamically load Google Maps JS API ONLY when a key is configured
  useEffect(() => {
    if (!effectiveGmapsKey) {
      setGmapsSdk(null);
      setGmapsError("");
      gmapsMapRef.current = null;
      return undefined;
    }
    let alive = true;
    setGmapsError("");
    loadGoogleMaps(effectiveGmapsKey)
      .then((maps) => {
        if (alive) setGmapsSdk(maps);
      })
      .catch((err) => {
        if (alive) {
          setGmapsSdk(null);
          setGmapsError(err?.message || "Failed to load Google Maps. Falling back to Leaflet.");
        }
      });
    return () => {
      alive = false;
    };
  }, [effectiveGmapsKey]);

  const riderLoadsMap = useMemo(() => computeRiderOpenOrderCounts(openOrders), [openOrders]);
  const riderTasksMap = useMemo(() => buildRiderTasksMap(openOrders), [openOrders]);

  const showToastMsg = (msg) => {
    notify.success(msg);
  };

  const mergedRiders = useMemo(() => {
    const activeShifts = isTodaySelected ? riderShiftsMap : histRiderShiftsMap;
    const seen = new Set();
    const list = [];
    if (isTodaySelected) {
      for (const r of liveRows) {
        seen.add(r.id);
        const profile = ridersMap.get(r.id) || {};
        if (Object.keys(profile).length > 0 && !isActiveDispatchRider(profile)) continue;
        if (profile.removedAt || profile.role === "admin" || profile.role === "riderManager") continue;
        const updatedMs = toMs(r.updatedAt) || Number(r.updatedAtMs) || toMs(profile.locationUpdatedAt);
        const isFresh = updatedMs > 0 && nowMs - updatedMs <= RIDER_LIVE_WINDOW_MS;
        const rawLat = r.lat ?? profile.currentLatitude;
        const rawLng = r.lng ?? profile.currentLongitude;
        const lat = typeof rawLat === "number" ? rawLat : (rawLat != null ? Number(rawLat) : null);
        const lng = typeof rawLng === "number" ? rawLng : (rawLng != null ? Number(rawLng) : null);
        const validCoords = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
        const isOnDuty = typeof profile.onDuty === "boolean" ? profile.onDuty : Boolean(r.onDuty);
        const trackingActive = Boolean(r.trackingActive !== false && isFresh && validCoords);
        const allowFallback = trackingActive && isOnDuty;
        const activeOrderId = allowFallback ? (r.activeOrderId || "") : "";
        const trackingMode = r.trackingMode || (activeOrderId ? "transit" : "on_duty");
        const trail = mergeTrailPoints(r.trail, routeHistoryMap.get(r.id));
        const inTransit = trackingActive && isOnDuty && (trackingMode === "transit" || Boolean(activeOrderId));
        const rShift = activeShifts.get(r.id) || null;
        const checkInMs = Number(rShift?.check_in_at_ms || 0) || toMs(rShift?.check_in_at);
        const taskBucket = riderTasksMap.get(r.id) || { pickups: [], deliveries: [], total: 0, activeTask: null };
        const activeTask = taskBucket.activeTask;
        const rawLeg = allowFallback ? String(r.activeLeg || "").toLowerCase().trim() : "";
        const rawFallbackStage = allowFallback ? String(r.activeStage || "") : "";
        const activeLeg = activeTask?.leg || rawLeg || (/deliver/i.test(rawFallbackStage) ? "delivery" : (activeOrderId ? "pickup" : ""));
        list.push({
          key: `rider:${r.id}`,
          entityType: "rider",
          id: r.id,
          name: r.riderName || profile.name || "Rider",
          roleLabel: "Delivery Rider",
          phone: r.riderPhone || profile.phone || profile.mobile || "",
          assignedAreas: Array.isArray(profile.assignedAreas) ? profile.assignedAreas : [],
          dailyLoad: Number(riderLoadsMap.get(r.id) || 0),
          dailyCap,
          checkInMs,
          shiftDoc: rShift,
          lat: validCoords ? lat : null,
          lng: validCoords ? lng : null,
          distFromHqM: validCoords ? haversineMeters(STORE_HQ.lat, STORE_HQ.lng, lat, lng) : null,
          accuracy: r.accuracy ?? null,
          speed: r.speed ?? null,
          isLive: trackingActive,
          inTransit,
          isOnShift: isOnDuty,
          isOnBreak: false,
          statusBucket: inTransit ? "in_transit" : trackingActive && isOnDuty ? "rider_live" : isOnDuty ? "standby" : "offline",
          statusLabel: inTransit ? "IN TRANSIT · 2m" : trackingActive && isOnDuty ? "ON DUTY · LIVE" : isOnDuty ? "Standby" : "Offline",
          updatedMs,
          activeOrderId: activeTask?.id || activeOrderId,
          activeOrderNumber: activeTask?.orderNumber || (allowFallback ? (r.activeOrderNumber || activeOrderId || "") : ""),
          activeStage: activeTask?.status ? humanizeOrderStatus(activeTask.status) : (rawFallbackStage ? humanizeOrderStatus(rawFallbackStage) : ""),
          activeLeg,
          activeCustomerName: activeTask?.customerName || (allowFallback ? (r.activeCustomerName || "") : ""),
          activeArea: activeTask?.area || "",
          activeAddress: allowFallback ? (r.activeAddress || "") : "",
          pickups: taskBucket.pickups,
          deliveries: taskBucket.deliveries,
          pickupCount: taskBucket.pickups.length,
          deliveryCount: taskBucket.deliveries.length,
          trail,
        });
      }
    }
    for (const [id, profile] of ridersMap.entries()) {
      if (seen.has(id) || !isActiveDispatchRider(profile)) continue;
      const histTrail = mergeTrailPoints(routeHistoryMap.get(id));
      const tail = histTrail.length > 0 ? histTrail[histTrail.length - 1] : null;
      const lat = isTodaySelected
        ? (profile.currentLatitude != null ? Number(profile.currentLatitude) : null)
        : (tail ? tail.lat : null);
      const lng = isTodaySelected
        ? (profile.currentLongitude != null ? Number(profile.currentLongitude) : null)
        : (tail ? tail.lng : null);
      const validCoords = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
      const updatedMs = isTodaySelected ? toMs(profile.locationUpdatedAt) : (tail?.tsMs || 0);
      const rShift = activeShifts.get(id) || null;
      const checkInMs = Number(rShift?.check_in_at_ms || 0) || toMs(rShift?.check_in_at);
      const taskBucket = isTodaySelected
        ? (riderTasksMap.get(id) || { pickups: [], deliveries: [], total: 0, activeTask: null })
        : { pickups: [], deliveries: [], total: 0, activeTask: null };
      const activeTask = taskBucket.activeTask;
      list.push({
        key: `rider:${id}`,
        entityType: "rider",
        id,
        name: profile.name || "Rider",
        roleLabel: "Delivery Rider",
        phone: profile.phone || profile.mobile || "",
        assignedAreas: Array.isArray(profile.assignedAreas) ? profile.assignedAreas : [],
        dailyLoad: Number(riderLoadsMap.get(id) || 0),
        dailyCap,
        checkInMs,
        shiftDoc: rShift,
        lat: validCoords ? lat : null,
        lng: validCoords ? lng : null,
        distFromHqM: validCoords ? haversineMeters(STORE_HQ.lat, STORE_HQ.lng, lat, lng) : null,
        accuracy: null,
        speed: null,
        isLive: false,
        inTransit: false,
        isOnShift: isTodaySelected ? Boolean(profile.onDuty) : Boolean(rShift),
        isOnBreak: false,
        statusBucket: isTodaySelected
          ? (profile.onDuty ? "standby" : "offline")
          : (histTrail.length > 0 || rShift ? "standby" : "offline"),
        statusLabel: isTodaySelected
          ? (profile.onDuty ? "Standby" : "Offline")
          : (histTrail.length > 0 ? `${histTrail.length} ping${histTrail.length === 1 ? "" : "s"}` : rShift ? "Worked Shift" : "No Data"),
        updatedMs,
        activeOrderId: activeTask?.id || "",
        activeOrderNumber: activeTask?.orderNumber || "",
        activeStage: activeTask?.status ? humanizeOrderStatus(activeTask.status) : "",
        activeLeg: activeTask?.leg || "",
        activeCustomerName: activeTask?.customerName || "",
        activeArea: activeTask?.area || "",
        activeAddress: "",
        pickups: taskBucket.pickups,
        deliveries: taskBucket.deliveries,
        pickupCount: taskBucket.pickups.length,
        deliveryCount: taskBucket.deliveries.length,
        trail: histTrail,
      });
    }
    return list;
  }, [liveRows, ridersMap, riderShiftsMap, histRiderShiftsMap, routeHistoryMap, riderLoadsMap, riderTasksMap, dailyCap, nowMs, isTodaySelected]);

  const mergedWorkers = useMemo(() => {
    const activeWShifts = isTodaySelected ? todayShiftsMap : histWorkerShiftsMap;
    return workersList
      .filter((w) => w.is_active !== false)
      .map((w) => {
        const shift = activeWShifts.get(w.id) || null;
        const trail = buildWorkerTrail(shift);
        const latestTrail = trail.length > 0 ? trail[trail.length - 1] : null;
        const posSrc =
          shift?.last_location?.lat != null && shift?.last_location?.lng != null
            ? {
                lat: Number(shift.last_location.lat),
                lng: Number(shift.last_location.lng),
                tsMs: toMs(shift.last_location_ms) || toMs(shift.last_location.tsMs) || latestTrail?.tsMs || 0,
                accuracy: Number(shift.last_location.acc ?? shift.last_location.accuracy ?? 0) || null,
              }
            : latestTrail
              ? { lat: latestTrail.lat, lng: latestTrail.lng, tsMs: latestTrail.tsMs, accuracy: latestTrail.accuracy }
              : shift?.check_out_location?.lat != null && shift?.check_out_location?.lng != null
                ? {
                    lat: Number(shift.check_out_location.lat),
                    lng: Number(shift.check_out_location.lng),
                    tsMs: toMs(shift.check_out_at),
                    accuracy: null,
                  }
                : shift?.check_in_location?.lat != null && shift?.check_in_location?.lng != null
                  ? {
                      lat: Number(shift.check_in_location.lat),
                      lng: Number(shift.check_in_location.lng),
                      tsMs: toMs(shift.check_in_at),
                      accuracy: null,
                    }
                  : null;
        const validCoords =
          posSrc != null && Number.isFinite(posSrc.lat) && Number.isFinite(posSrc.lng) && !(posSrc.lat === 0 && posSrc.lng === 0);
        const updatedMs = validCoords ? posSrc.tsMs : 0;
        const st = String(shift?.status || "").toLowerCase();
        const checkedOut = st === "checked_out" || st === "checked_out_stale" || (!st && Boolean(shift?.check_out_at));
        const onBreak = Boolean(shift?.break_start_at && !shift?.break_end_at && !checkedOut && st !== "reopened");
        const betweenShifts = !checkedOut && (st === "between_blocks" || st === "reopened");
        const working = Boolean(shift?.check_in_at && !checkedOut && !onBreak && !betweenShifts);
        const isFresh = validCoords && updatedMs > 0 && nowMs - updatedMs <= WORKER_LIVE_WINDOW_MS && !checkedOut;
        const isB2b = Boolean(w.is_b2b || String(w.store_role || "").toLowerCase() === "b2b_delivery");
        const isLinkedStaff = Boolean(w.linked_staff_uid || w.linked_staff_email);
        const isPastDayUnclosed = working && shift?.date && shift.date < todayIst;
        const statusBucket = onBreak
          ? "on_break"
          : isPastDayUnclosed
            ? "off_shift"
            : working
              ? isB2b
                ? "worker_b2b"
                : "worker_on_shift"
              : betweenShifts
                ? "between_shifts"
                : "off_shift";
        const statusLabel = onBreak
          ? "On Break"
          : isPastDayUnclosed
            ? "Unclosed Shift"
            : working
              ? "On Shift"
              : betweenShifts
                ? "Between Shifts"
                : checkedOut
                  ? "Checked Out"
                  : "Off Shift";

        return {
          key: `worker:${w.id}`,
          entityType: "worker",
          id: w.id,
          name: w.name || w.id,
          roleLabel: workerRoleLabel(w),
          phone: w.phone || w.mobile || "",
          lat: validCoords ? posSrc.lat : null,
          lng: validCoords ? posSrc.lng : null,
          distFromHqM: validCoords ? haversineMeters(STORE_HQ.lat, STORE_HQ.lng, posSrc.lat, posSrc.lng) : null,
          accuracy: validCoords ? posSrc.accuracy : null,
          speed: null,
          isLive: isFresh || working || onBreak,
          hasFreshGps: isFresh,
          inTransit: false,
          isOnShift: working,
          isOnBreak: onBreak,
          isB2b,
          isLinkedStaff,
          statusBucket,
          statusLabel,
          updatedMs,
          workedMins: computeWorkedMins(shift, nowMs),
          bagsProcessed: Number(shift?.bags_processed) || 0,
          trail,
        };
      });
  }, [workersList, todayShiftsMap, histWorkerShiftsMap, isTodaySelected, nowMs]);

  const allTeam = useMemo(() => {
    const rank = {
      in_transit: 0,
      rider_live: 1,
      worker_b2b: 2,
      worker_on_shift: 3,
      on_break: 4,
      between_shifts: 5,
      standby: 6,
      off_shift: 7,
      offline: 8,
    };
    return [...mergedRiders, ...mergedWorkers].sort((a, b) => {
      const ra = rank[a.statusBucket] ?? 9;
      const rb = rank[b.statusBucket] ?? 9;
      if (ra !== rb) return ra - rb;
      if (a.updatedMs !== b.updatedMs) return b.updatedMs - a.updatedMs;
      return String(a.name).localeCompare(String(b.name));
    });
  }, [mergedRiders, mergedWorkers]);

  const stats = useMemo(
    () => ({
      liveRiders: mergedRiders.filter((r) => r.isLive).length,
      workersOnShift: mergedWorkers.filter((w) => w.isOnShift).length,
      workersOnBreak: mergedWorkers.filter((w) => w.isOnBreak).length,
      mappedPins: allTeam.filter((x) => x.lat != null && x.lng != null).length,
    }),
    [mergedRiders, mergedWorkers, allTeam]
  );

  const visibleList = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTeam.filter((item) => {
      if (entityFilter === "riders" && item.entityType !== "rider") return false;
      if (entityFilter === "workers" && item.entityType !== "worker") return false;
      if (entityFilter === "live") {
        const isCurrentlyLive =
          item.entityType === "rider" ? item.isLive : Boolean(item.hasFreshGps || item.isOnShift || item.isOnBreak);
        if (!isCurrentlyLive) return false;
      }
      if (!showOffline && item.lat == null) return false;
      if (!showOffline && item.statusBucket === "offline") return false;
      if (!showOffline && item.statusBucket === "off_shift" && item.lat == null) return false;
      if (!q) return true;
      return [item.name, item.phone, item.roleLabel, item.activeOrderNumber, item.statusLabel].some((v) =>
        String(v || "").toLowerCase().includes(q)
      );
    });
  }, [allTeam, entityFilter, search, showOffline]);

  const focusedItem = useMemo(() => {
    if (focusedKey) {
      const hit = allTeam.find((r) => r.key === focusedKey);
      if (hit) return hit;
    }
    return visibleList.find((r) => r.lat != null && r.lng != null) || visibleList[0] || null;
  }, [focusedKey, allTeam, visibleList]);

  // Fetch focused rider's orders for route chronology (single-field queries, cached per riderId)
  useEffect(() => {
    if (!focusedItem || focusedItem.entityType !== "rider") return undefined;
    const rid = focusedItem.id;
    if (!rid || Object.prototype.hasOwnProperty.call(riderOrdersCache, rid)) return undefined;
    let alive = true;
    setLoadingRiderOrdersId(rid);
    Promise.all([
      getDocs(query(collection(db, "cartdetails"), where("riderId", "==", rid), limit(120))),
      getDocs(query(collection(db, "cartdetails"), where("pickupRiderId", "==", rid), limit(120))),
      getDocs(query(collection(db, "cartdetails"), where("deliveryRiderId", "==", rid), limit(120))),
    ])
      .then((snaps) => {
        if (!alive) return;
        const byId = new Map();
        for (const s of snaps) {
          s.forEach((d) => byId.set(d.id, { id: d.id, ...(d.data() || {}) }));
        }
        setRiderOrdersCache((prev) => ({ ...prev, [rid]: [...byId.values()] }));
      })
      .catch(() => {
        if (alive) setRiderOrdersCache((prev) => ({ ...prev, [rid]: [] }));
      })
      .finally(() => {
        if (alive) setLoadingRiderOrdersId("");
      });
    return () => {
      alive = false;
    };
  }, [focusedItem?.key, focusedItem?.id, riderOrdersCache]);

  const focusedChronology = useMemo(() => {
    if (!focusedItem || focusedItem.entityType !== "rider") return null;
    return buildRiderRouteChronology({
      dateStr: selectedDate,
      gpsTrail: focusedItem.trail || [],
      shiftDoc: focusedItem.shiftDoc || null,
      orders: riderOrdersCache[focusedItem.id] || [],
      riderId: focusedItem.id || "",
      partialHistory: focusedItem.rider?.partialHistory || focusedItem.partialHistory || null,
      hq: STORE_HQ,
    });
  }, [focusedItem, selectedDate, riderOrdersCache]);

  const panMapToPoint = (lat, lng) => {
    if (lat == null || lng == null) return;
    if (usingGoogleMaps && gmapsMapRef.current) {
      gmapsMapRef.current.panTo({ lat, lng });
      if ((gmapsMapRef.current.getZoom() || 0) < 16) gmapsMapRef.current.setZoom(16);
      return;
    }
    if (mapInstanceRef.current) {
      mapInstanceRef.current.setView([lat, lng], Math.max(mapInstanceRef.current.getZoom(), 16), { animate: true });
    }
  };

  useEffect(() => {
    if (usingGoogleMaps) return undefined;
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return undefined;
    const map = L.map(container, {
      center: [focusedItem?.lat ?? STORE_HQ.lat, focusedItem?.lng ?? STORE_HQ.lng],
      zoom: focusedItem ? 14 : 13,
      zoomControl: true,
    });
    const layers = applyLeafletEsriBasemap(L, map, mapTheme, isDark, tileLayersRef);
    layers.forEach((tl) => tl.bringToBack?.());
    const layer = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    markersLayerRef.current = layer;

    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
      ro.observe(container);
    }
    const t1 = window.setTimeout(() => map.invalidateSize({ animate: false }), 120);
    return () => {
      window.clearTimeout(t1);
      ro?.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayersRef.current = [];
      markersLayerRef.current = null;
    };
  }, [usingGoogleMaps]);

  const buildPopupHtml = (item) => {
    const safeName = String(item.name || "").replace(/[<>&"]/g, "");
    const safeRole = String(item.roleLabel || "").replace(/[<>&"]/g, "");
    const safeAreas = Array.isArray(item.assignedAreas) && item.assignedAreas.length
      ? item.assignedAreas.map((a) => String(a).replace(/[<>&"]/g, "")).join(", ")
      : "No assigned areas";
    const lines = [
      `<div style="font-family:Inter,system-ui,sans-serif;font-size:12px;min-width:170px;line-height:1.45;">`,
      `<strong style="font-size:13px;color:#09090b;">${safeName}</strong>`,
      `<div style="color:#52525b;font-size:11px;">${safeRole} · <b>${item.statusLabel}</b></div>`,
    ];
    if (item.entityType === "rider") {
      lines.push(`<div style="margin-top:4px;font-size:11px;"><b>Load:</b> ${item.dailyLoad ?? 0} / ${item.dailyCap ?? dailyCap} (<b>P:</b> ${item.pickupCount ?? 0} · <b>D:</b> ${item.deliveryCount ?? 0})</div>`);
      if (item.activeOrderNumber) {
        lines.push(`<div style="font-size:11px;"><b>${item.activeLeg === "delivery" ? "DELIVERY" : "PICKUP"}:</b> #${item.activeOrderNumber}</div>`);
      }
      lines.push(`<div style="font-size:11px;"><b>Check-in:</b> ${item.checkInMs ? fmtIstTime(item.checkInMs) : "—"}</div>`);
      lines.push(`<div style="font-size:11px;"><b>Areas:</b> ${safeAreas}</div>`);
    }
    if (item.distFromHqM != null) {
      lines.push(`<div style="font-size:10.5px;color:#71717a;margin-top:3px;">${fmtDist(item.distFromHqM)} from HQ</div>`);
    }
    lines.push(`</div>`);
    return lines.join("");
  };

  const lastGmapsSigRef = useRef("");
  const lastLeafletSigRef = useRef("");

  const mapOverlaySignature = useMemo(() => {
    const plotSig = visibleList
      .filter((r) => r.lat != null && r.lng != null)
      .map((r) => `${r.key}:${r.lat.toFixed(5)},${r.lng.toFixed(5)}:${r.statusBucket}:${r.dailyLoad ?? 0}:${r.isLive ? 1 : 0}`)
      .join("|");
    const chronoCount = focusedItem?.entityType === "rider" && focusedChronology
      ? focusedChronology.events.length
      : (Array.isArray(focusedItem?.trail) ? focusedItem.trail.length : 0);
    const chronoLast = focusedItem?.entityType === "rider" && focusedChronology?.events?.length
      ? `${focusedChronology.events[focusedChronology.events.length - 1].lat || ""},${focusedChronology.events[focusedChronology.events.length - 1].lng || ""}`
      : "";
    return `${resolvedGmapsType}|${isGoogleDark ? 1 : 0}|${gmapsTraffic ? 1 : 0}|${activeBasemap.isDarkSurface ? 1 : 0}|${dailyCap}|${focusedItem?.key || ""}|${chronoCount}|${chronoLast}|${plotSig}`;
  }, [visibleList, focusedItem?.key, focusedItem?.entityType, focusedItem?.trail, focusedChronology, resolvedGmapsType, isGoogleDark, gmapsTraffic, activeBasemap.isDarkSurface, dailyCap]);

  // Initialize & update Google Maps when configured
  useEffect(() => {
    if (!usingGoogleMaps || !gmapsSdk || !gmapsContainerRef.current) return undefined;
    if (gmapsMapRef.current && lastGmapsSigRef.current === mapOverlaySignature) return undefined;
    lastGmapsSigRef.current = mapOverlaySignature;
    if (!gmapsMapRef.current) {
      gmapsMapRef.current = new gmapsSdk.Map(gmapsContainerRef.current, {
        center: { lat: focusedItem?.lat ?? STORE_HQ.lat, lng: focusedItem?.lng ?? STORE_HQ.lng },
        zoom: focusedItem ? 14 : 13,
        mapTypeId: resolvedGmapsType,
        styles: isGoogleDark ? GOOGLE_DARK_MAP_STYLES : [],
        streetViewControl: false,
        mapTypeControl: false,
        fullscreenControl: true,
      });
      gmapsTrafficRef.current = new gmapsSdk.TrafficLayer();
      gmapsInfoWinRef.current = new gmapsSdk.InfoWindow();
    }
    const map = gmapsMapRef.current;
    map.setOptions({
      mapTypeId: resolvedGmapsType,
      styles: isGoogleDark ? GOOGLE_DARK_MAP_STYLES : [],
    });
    if (gmapsTrafficRef.current) {
      gmapsTrafficRef.current.setMap(gmapsTraffic ? map : null);
    }

    // Clear previous overlays
    for (const ov of gmapsOverlaysRef.current) ov.setMap(null);
    gmapsOverlaysRef.current = [];

    const hqCircle = new gmapsSdk.Circle({
      map,
      center: { lat: STORE_HQ.lat, lng: STORE_HQ.lng },
      radius: HQ_GEOFENCE_METERS,
      strokeColor: "#1390f1",
      strokeOpacity: 0.72,
      strokeWeight: 1.5,
      fillColor: "#1390f1",
      fillOpacity: 0.08,
    });
    gmapsOverlaysRef.current.push(hqCircle);

    const hqMarker = new gmapsSdk.Marker({
      map,
      position: { lat: STORE_HQ.lat, lng: STORE_HQ.lng },
      title: "Andes Dark Store HQ",
      label: { text: "HQ", color: "#60b8ff", fontWeight: "bold", fontSize: "10px" },
    });
    gmapsOverlaysRef.current.push(hqMarker);

    const colorForHex = (item) => {
      if (item.statusBucket === "in_transit") return "#1390f1";
      if (item.statusBucket === "rider_live") return "#059669";
      if (item.statusBucket === "worker_b2b") return "#6d28d9";
      if (item.statusBucket === "worker_on_shift") return "#0d9488";
      if (item.statusBucket === "on_break") return "#d97706";
      return "#52525b";
    };

    const plotList = visibleList.filter((r) => r.lat != null && r.lng != null);
    const coordsByKey = spiderfyPoints(plotList);
    for (const item of plotList) {
      const [plotLat, plotLng] = coordsByKey.get(item.key) || [item.lat, item.lng];
      const isFocused = focusedItem?.key === item.key;
      const marker = new gmapsSdk.Marker({
        map,
        position: { lat: plotLat, lng: plotLng },
        title: `${item.name} (${item.roleLabel})`,
        icon: {
          path: gmapsSdk.SymbolPath.CIRCLE,
          scale: isFocused ? 11 : 9,
          fillColor: colorForHex(item),
          fillOpacity: 0.96,
          strokeColor: isFocused ? "#2ea0ff" : "#ffffff",
          strokeWeight: isFocused ? 3 : 2,
        },
        label: {
          text: item.entityType === "worker" ? "W" : "R",
          color: "#ffffff",
          fontSize: "9px",
          fontWeight: "bold",
        },
        zIndex: isFocused ? 500 : item.isLive ? 250 : 100,
      });
      marker.addListener("click", () => {
        setFocusedKey(item.key);
        if (gmapsInfoWinRef.current) {
          gmapsInfoWinRef.current.setContent(buildPopupHtml(item));
          gmapsInfoWinRef.current.open(map, marker);
        }
      });
      gmapsOverlaysRef.current.push(marker);
    }

    const chronoPins =
      focusedItem?.entityType === "rider" && focusedChronology
        ? focusedChronology.events.filter((e) => e.lat != null && e.lng != null)
        : (Array.isArray(focusedItem?.trail) ? focusedItem.trail.map((p) => ({ ...p, pinKind: "ping", title: String(p.kind || "ping").replaceAll("_", " ") })) : []);

    if (chronoPins.length > 0) {
      const coords = chronoPins.map((p) => ({ lat: p.lat, lng: p.lng }));
      if (coords.length >= 2) {
        const line = new gmapsSdk.Polyline({
          map,
          path: coords,
          strokeColor: focusedItem.entityType === "worker" ? "#0d9488" : "#1390f1",
          strokeOpacity: 0.85,
          strokeWeight: 3.5,
        });
        gmapsOverlaysRef.current.push(line);
      }
      chronoPins.forEach((p, idx) => {
        const pc = p.pinKind === "pickup" ? "#d97706" : p.pinKind === "delivery" ? "#6d28d9" : p.pinKind === "shift" || p.pinKind === "hq" ? "#18181b" : "#1390f1";
        gmapsOverlaysRef.current.push(
          new gmapsSdk.Marker({
            map,
            position: { lat: p.lat, lng: p.lng },
            title: `#${idx + 1} · ${fmtIstTime(p.tsMs)} · ${p.title || ""}`,
            label: { text: String(idx + 1), color: "#fff", fontSize: "9px", fontWeight: "bold" },
            icon: { path: gmapsSdk.SymbolPath.CIRCLE, scale: p.pinKind === "ping" ? 8 : 10, fillColor: pc, fillOpacity: 1, strokeColor: "#fff", strokeWeight: 1.5 },
            zIndex: p.pinKind === "ping" ? 160 : 320,
          })
        );
      });
    }
    return undefined;
  }, [usingGoogleMaps, gmapsSdk, resolvedGmapsType, isGoogleDark, gmapsTraffic, visibleList, focusedItem, focusedChronology, dailyCap]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || usingGoogleMaps) return;
    const layers = applyLeafletEsriBasemap(L, map, mapTheme, isDark, tileLayersRef);
    layers.forEach((tl) => tl.bringToBack?.());
  }, [mapTheme, isDark, usingGoogleMaps]);

  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    if (lastLeafletSigRef.current === mapOverlaySignature) return;
    lastLeafletSigRef.current = mapOverlaySignature;
    layer.clearLayers();

    // 200m Store HQ geofence circle (Andes Blue)
    L.circle([STORE_HQ.lat, STORE_HQ.lng], {
      radius: HQ_GEOFENCE_METERS,
      color: "#1390f1",
      weight: 1.5,
      opacity: 0.65,
      dashArray: "6 5",
      fillColor: "#1390f1",
      fillOpacity: activeBasemap.isDarkSurface ? 0.1 : 0.07,
    }).addTo(layer);

    const hqIcon = L.divIcon({
      className: "andes-tracking-hq",
      html: `<div style="background:#09090b;color:#60b8ff;padding:4px 9px;border-radius:999px;font-size:10.5px;font-weight:800;white-space:nowrap;border:2px solid #1390f1;box-shadow:0 4px 12px rgba(0,0,0,.38);">HQ Store</div>`,
      iconSize: [76, 24],
      iconAnchor: [38, 12],
    });
    L.marker([STORE_HQ.lat, STORE_HQ.lng], { icon: hqIcon })
      .bindTooltip("Andes Dark Store HQ (200m zone)")
      .addTo(layer);

    const plotList = visibleList.filter((r) => r.lat != null && r.lng != null);
    const coordsByKey = spiderfyPoints(plotList);

    const colorFor = (item) => {
      if (item.statusBucket === "in_transit") return { bg: "#1390f1", dot: "#dbeafe" };
      if (item.statusBucket === "rider_live") return { bg: "#059669", dot: "#d1fae5" };
      if (item.statusBucket === "worker_b2b") return { bg: "#6d28d9", dot: "#ede9fe" };
      if (item.statusBucket === "worker_on_shift") return { bg: "#0d9488", dot: "#ccfbf1" };
      if (item.statusBucket === "on_break") return { bg: "#d97706", dot: "#fef3c7" };
      if (item.entityType === "worker") return { bg: "#71717a", dot: "#e4e4e7" };
      return { bg: "#52525b", dot: "#e4e4e7" };
    };

    for (const item of plotList) {
      const [plotLat, plotLng] = coordsByKey.get(item.key) || [item.lat, item.lng];
      const isFocused = focusedItem?.key === item.key;
      const { bg, dot } = colorFor(item);
      const border = isFocused ? "#2ea0ff" : "#ffffff";
      const tag = item.entityType === "worker" ? "W" : "R";
      const safeName = String(item.name || "").replace(/[<>&"]/g, "");
      const icon = L.divIcon({
        className: "andes-live-team-pin",
        html: `<div style="transform:translate(-50%,-50%) scale(${isFocused ? 1.1 : 1});display:flex;align-items:center;gap:4px;padding:3px 8px 3px 4px;border-radius:999px;background:${bg};color:#fff;font-size:10.5px;font-weight:800;white-space:nowrap;border:2.5px solid ${border};box-shadow:0 5px 14px rgba(0,0,0,.32);cursor:pointer;">
          <span style="width:16px;height:16px;border-radius:999px;background:rgba(255,255,255,0.22);color:${dot};font-size:9px;font-weight:900;display:inline-flex;align-items:center;justify-content:center;">${tag}</span>
          <span>${safeName}</span>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker([plotLat, plotLng], {
        icon,
        zIndexOffset: isFocused ? 500 : item.isLive ? 250 : 100,
      }).addTo(layer);
      marker.on("click", () => setFocusedKey(item.key));
      marker.bindPopup(buildPopupHtml(item));
      marker.bindTooltip(
        `${item.name} (${item.roleLabel}) · ${item.statusLabel}${
          item.entityType === "rider" ? ` · ${item.dailyLoad ?? 0}/${item.dailyCap ?? dailyCap}` : ""
        }${item.distFromHqM != null ? ` · ${fmtDist(item.distFromHqM)} from HQ` : ""}`,
        { direction: "top", offset: [0, -14] }
      );
    }

    const chronoPins =
      focusedItem?.entityType === "rider" && focusedChronology
        ? focusedChronology.events.filter((e) => e.lat != null && e.lng != null)
        : (Array.isArray(focusedItem?.trail) ? focusedItem.trail.map((p) => ({ ...p, pinKind: "ping", title: String(p.kind || "ping").replaceAll("_", " ") })) : []);

    if (chronoPins.length > 0) {
      const trailColor = focusedItem.entityType === "worker" ? "#0d9488" : "#1390f1";
      const coords = chronoPins.map((p) => [p.lat, p.lng]);
      if (coords.length >= 2) {
        L.polyline(coords, {
          color: trailColor,
          weight: 3.5,
          opacity: 0.85,
          dashArray: "6 6",
        }).addTo(layer);
      }
      chronoPins.forEach((p, idx) => {
        const pc = p.pinKind === "pickup" ? "#d97706" : p.pinKind === "delivery" ? "#6d28d9" : p.pinKind === "shift" || p.pinKind === "hq" ? "#18181b" : trailColor;
        const sz = p.pinKind === "ping" ? 18 : 22;
        const dotIcon = L.divIcon({
          className: "andes-trail-dot",
          html: `<div style="width:${sz}px;height:${sz}px;border-radius:999px;background:${pc};color:#fff;font-size:9px;font-weight:800;display:flex;align-items:center;justify-content:center;border:1.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.28);">${idx + 1}</div>`,
          iconSize: [sz, sz],
          iconAnchor: [sz / 2, sz / 2],
        });
        L.marker([p.lat, p.lng], { icon: dotIcon, zIndexOffset: p.pinKind === "ping" ? 150 : 320 })
          .bindTooltip(`#${idx + 1} · ${fmtIstTime(Number(p.tsMs) || 0)} · ${p.title || "ping"}${p.subtitle ? ` · ${p.subtitle}` : ""}`)
          .addTo(layer);
      });
    }
  }, [visibleList, focusedItem, focusedChronology, activeBasemap.isDarkSurface]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !focusedItem || focusedItem.lat == null || focusedItem.lng == null) return;
    if (lastCenteredKeyRef.current === focusedItem.key) return;
    lastCenteredKeyRef.current = focusedItem.key;
    map.setView([focusedItem.lat, focusedItem.lng], Math.max(map.getZoom(), 15), { animate: true });
  }, [focusedItem?.key]);

  const handleFitAll = () => {
    const pts = [
      [STORE_HQ.lat, STORE_HQ.lng],
      ...visibleList.filter((r) => r.lat != null && r.lng != null).map((r) => [r.lat, r.lng]),
    ];
    if (usingGoogleMaps && gmapsSdk && gmapsMapRef.current) {
      if (pts.length <= 1) {
        gmapsMapRef.current.setCenter({ lat: STORE_HQ.lat, lng: STORE_HQ.lng });
        gmapsMapRef.current.setZoom(14);
        return;
      }
      const bounds = new gmapsSdk.LatLngBounds();
      pts.forEach(([lat, lng]) => bounds.extend({ lat, lng }));
      gmapsMapRef.current.fitBounds(bounds, 44);
      return;
    }
    const map = mapInstanceRef.current;
    if (!map) return;
    if (pts.length <= 1) {
      map.setView([STORE_HQ.lat, STORE_HQ.lng], 14, { animate: true });
      return;
    }
    map.fitBounds(pts, { padding: [44, 44], maxZoom: 16 });
  };

  const handleSaveGoogleMapsKey = async () => {
    if (!canToggleFlag || savingGmapsKey) return;
    setSavingGmapsKey(true);
    try {
      const clean = gmapsDraftKey.trim();
      await setDoc(
        doc(db, "store_settings", "live_tracking"),
        {
          googleMapsApiKey: clean,
          updatedAt: serverTimestamp(),
          updatedBy: client?.email || "admin",
        },
        { merge: true }
      );
      showToastMsg(clean ? "Google Maps API key saved. Loading Google Maps…" : "Google Maps key cleared. Using Leaflet fallback.");
    } catch (err) {
      notify.error(err?.message || "Failed to save Google Maps API key.", { action: "handleSaveGoogleMapsKey" });
    } finally {
      setSavingGmapsKey(false);
    }
  };

  const handleConfirmToggle = async () => {
    const nextEnabled = Boolean(confirmToggleModal?.nextEnabled);
    await setDoc(
      doc(db, "store_settings", "live_tracking"),
      {
        enabled: nextEnabled,
        intervalSeconds: flagConfig.intervalSeconds || 300,
        transitIntervalSeconds: flagConfig.transitIntervalSeconds || 120,
        trackAllLoggedInOnDuty: true,
        updatedAt: serverTimestamp(),
        updatedBy: client?.email || "admin",
      },
      { merge: true }
    );
    showToastMsg(nextEnabled ? "Live rider GPS tracking enabled (5m on-duty / 2m transit)." : "Live rider tracking turned OFF (standby).");
  };

  const handleIntervalChange = async (seconds) => {
    if (!canToggleFlag) return;
    await setDoc(
      doc(db, "store_settings", "live_tracking"),
      {
        intervalSeconds: seconds,
        updatedAt: serverTimestamp(),
        updatedBy: client?.email || "admin",
      },
      { merge: true }
    );
    showToastMsg(`On-duty GPS interval updated to ${Math.round(seconds / 60)} min.`);
  };

  const badgeStyleFor = (item) => {
    if (item.statusBucket === "in_transit") return { tone: "blue" };
    if (item.statusBucket === "rider_live") return { tone: "emerald" };
    if (item.statusBucket === "worker_b2b") return { tone: "violet" };
    if (item.statusBucket === "worker_on_shift") return { tone: "emerald" };
    if (item.statusBucket === "on_break") return { tone: "amber" };
    return { tone: "slate" };
  };

  const trackingControls = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2.5">
        <span
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)]"
          style={{ color: flagConfig.enabled ? "var(--sem-emerald-fg)" : "var(--text-muted)" }}
        >
          <FiNavigation size={15} />
        </span>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-[13.5px] font-semibold text-[var(--text-primary)]">
              GPS Telemetry
            </span>
            <StatusPill
              size="xs"
              tone={flagConfig.enabled ? "emerald" : "slate"}
              label={flagLoaded ? (flagConfig.enabled ? "LIVE · Active" : "OFF · Standby") : "Checking…"}
            />
          </div>
          <p className="text-[11.5px] text-[var(--text-muted)]">
            Riders: 2m transit · {Math.round((flagConfig.intervalSeconds || 300) / 60)}m standby · 15m parked. Workers: shift check-ins &amp; 15m pings.
          </p>
        </div>
      </div>

      {canToggleFlag && (
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5"
            role="group"
            aria-label="On-duty GPS interval"
          >
            {[120, 300, 600].map((sec) => {
              const active = (flagConfig.intervalSeconds || 300) === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => handleIntervalChange(sec)}
                  className={`tabular rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    active
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {sec / 60}m
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => setConfirmToggleModal({ nextEnabled: !flagConfig.enabled })}
            className={flagConfig.enabled ? "console-btn-secondary py-1.5 px-3 text-[12px]" : "console-btn-primary py-1.5 px-3 text-[12px]"}
            style={
              flagConfig.enabled
                ? {
                    backgroundColor: "var(--sem-rose-bg)",
                    borderColor: "var(--sem-rose-bd)",
                    color: "var(--sem-rose-fg)",
                  }
                : undefined
            }
          >
            <FiPower size={13} />
            <span>{flagConfig.enabled ? "Turn Off Tracking" : "Enable Tracking"}</span>
          </button>
        </div>
      )}
    </div>
  );

  const bodyContent = (
    <div className={embedded ? "space-y-4" : "mx-auto w-full max-w-[1600px] space-y-4 px-4 py-4 lg:px-6"}>
      {/* Sculpted Bento Telemetry Strip */}
      <div className="console-bento px-4 py-3.5 lg:px-5">
        {trackingControls}
      </div>

      {/* Sculpted Bento KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="console-bento px-4 py-3.5 lg:px-5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Live Riders</div>
          <div className="tabular font-display mt-1.5 text-[24px] font-bold leading-none" style={{ color: "var(--accent)" }}>
            <RollingNumber value={stats.liveRiders} />
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">12m live window</div>
        </div>
        <div className="console-bento px-4 py-3.5 lg:px-5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Workers On Shift</div>
          <div className="tabular font-display mt-1.5 text-[24px] font-bold leading-none" style={{ color: "var(--sem-emerald-fg)" }}>
            <RollingNumber value={stats.workersOnShift} />
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">Active today</div>
        </div>
        <div className="console-bento px-4 py-3.5 lg:px-5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Workers On Break</div>
          <div className="tabular font-display mt-1.5 text-[24px] font-bold leading-none" style={{ color: "var(--sem-amber-fg)" }}>
            <RollingNumber value={stats.workersOnBreak} />
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">Timed break active</div>
        </div>
        <div className="console-bento px-4 py-3.5 lg:px-5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Mapped Pins</div>
          <div className="tabular font-display mt-1.5 text-[24px] font-bold leading-none text-[var(--text-primary)]">
            <RollingNumber value={stats.mappedPins} />
          </div>
          <div className="mt-1 text-[11px] text-[var(--text-muted)]">Riders + workers with GPS</div>
        </div>
      </div>

      <TrackingStatusLegend compact />

      {/* Docked Bento Control Bar: Date + Entity Filter + Search + Roster + Map */}
      <div className="console-bento overflow-hidden p-0">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] px-4 py-2.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">
                <FiCalendar size={12} /> Date
              </span>
              <button
                type="button"
                onClick={() => setSelectedDate(todayIst())}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                  isTodaySelected
                    ? "bg-[var(--accent)] text-white"
                    : "border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Live · Today
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(yesterdayIst())}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                  selectedDate === yesterdayIst()
                    ? "bg-[var(--accent)] text-white"
                    : "border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Yesterday
              </button>
              <input
                type="date"
                value={selectedDate}
                min={minDateIst()}
                max={todayIst()}
                onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
                className="tabular rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-1 text-[11.5px] font-medium text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
            </div>
            <div className="text-[11.5px] text-[var(--text-muted)]">
              {loadingHistoryDate
                ? "Loading historical trails…"
                : isTodaySelected
                  ? "Live telemetry & full-day history"
                  : `Historical route snapshot · ${selectedDate}`}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50">
            <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5">
              {[
                ["all", "All Team"],
                ["riders", "Riders"],
                ["workers", "Workers"],
                ["live", "Live GPS"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setEntityFilter(key)}
                  className={`rounded-md px-2.5 py-1 text-[11.5px] font-semibold transition-colors ${
                    entityFilter === key
                      ? "bg-[var(--accent)] text-white"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <FiSearch size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search rider, worker, role..."
                  className="console-input w-56 py-1.5 pl-8 text-xs"
                />
              </div>
              <label className="flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={showOffline}
                  onChange={(e) => setShowOffline(e.target.checked)}
                />
                Show offline / no GPS
              </label>
            </div>
          </div>

          {/* Docked Roster beside Esri/Google Map */}
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Left Dock: Scrollable Rider/Worker Roster */}
            <aside className="divide-y divide-[var(--border-hairline)] border-b border-[var(--border-hairline)] lg:col-span-5 lg:max-h-[680px] lg:overflow-y-auto lg:border-b-0 lg:border-r console-scroll">
              {visibleList.length === 0 ? (
                <div className="p-10 text-center">
                  <FiMapPin size={24} className="mx-auto text-[var(--text-subtle)]" />
                  <p className="mt-2 text-xs font-semibold text-[var(--text-secondary)]">No matching riders or workers.</p>
                  <p className="mt-1 text-[11.5px] text-[var(--text-muted)]">Try clearing the filter or showing offline team members.</p>
                </div>
              ) : (
                visibleList.map((item) => {
                  const isFocused = focusedItem?.key === item.key;
                  const mapsUrl = item.lat != null && item.lng != null ? `https://www.google.com/maps?q=${item.lat},${item.lng}` : "";
                  return (
                    <div
                      key={item.key}
                      onClick={() => item.lat != null && setFocusedKey(item.key)}
                      className={`px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface-hover)] ${
                        item.lat != null ? "cursor-pointer" : ""
                      }`}
                      style={
                        isFocused
                          ? {
                              backgroundColor: "var(--accent-soft)",
                              boxShadow: "inset 3px 0 0 var(--accent)",
                            }
                          : undefined
                      }
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className="rounded border px-1.5 py-0.5 text-[9.5px] font-bold uppercase"
                              style={
                                item.entityType === "worker"
                                  ? { backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }
                                  : { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent-ink)" }
                              }
                            >
                              {item.entityType === "worker" ? "Worker" : "Rider"}
                            </span>
                            <span className="text-[13px] font-semibold text-[var(--text-primary)]">{item.name}</span>
                            <StatusPill size="xs" tone={badgeStyleFor(item).tone} label={item.statusLabel} />
                            {item.isLinkedStaff && (
                              <StatusPill size="xs" tone="violet" label="Staff Linked" />
                            )}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                            <span>{item.roleLabel}</span>
                            {item.phone && (
                              <span className="tabular inline-flex items-center gap-1">
                                <FiPhone size={10} /> {item.phone}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="tabular inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--text-muted)]">
                          <FiClock size={11} /> {fmtRelative(item.updatedMs, nowMs)}
                        </span>
                      </div>

                      {item.entityType === "rider" && (
                        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                          <span
                            className="tabular rounded border px-1.5 py-0.5 font-mono font-bold"
                            style={
                              (item.dailyLoad ?? 0) >= (item.dailyCap ?? dailyCap)
                                ? { backgroundColor: "var(--sem-rose-bg)", borderColor: "var(--sem-rose-bd)", color: "var(--sem-rose-fg)" }
                                : { backgroundColor: "var(--bg-surface-2)", borderColor: "var(--border-hairline)", color: "var(--text-primary)" }
                            }
                          >
                            Load {item.dailyLoad ?? 0}/{item.dailyCap ?? dailyCap}
                          </span>
                          <span
                            className="tabular rounded border px-1.5 py-0.5 font-semibold"
                            style={{ backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }}
                          >
                            P: {item.pickupCount ?? 0}
                          </span>
                          <span
                            className="tabular rounded border px-1.5 py-0.5 font-semibold"
                            style={{ backgroundColor: "var(--sem-violet-bg)", borderColor: "var(--sem-violet-bd)", color: "var(--sem-violet-fg)" }}
                          >
                            D: {item.deliveryCount ?? 0}
                          </span>
                          <span
                            className="tabular rounded border px-1.5 py-0.5 font-medium"
                            style={{ backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }}
                          >
                            In: {item.checkInMs ? fmtIstTime(item.checkInMs) : "—"}
                          </span>
                          {Array.isArray(item.assignedAreas) && item.assignedAreas.length > 0 && (
                            <span className="truncate max-w-[200px] rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                              {item.assignedAreas.join(", ")}
                            </span>
                          )}
                        </div>
                      )}

                      {item.entityType === "rider" && item.activeOrderId && (
                        <div
                          className="mt-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
                          style={
                            item.activeLeg === "delivery"
                              ? { backgroundColor: "var(--sem-violet-bg)", borderColor: "var(--sem-violet-bd)", color: "var(--sem-violet-fg)" }
                              : { backgroundColor: "var(--sem-amber-bg)", borderColor: "var(--sem-amber-bd)", color: "var(--sem-amber-fg)" }
                          }
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1 font-semibold">
                            <span>
                              {item.activeLeg === "delivery" ? "LIVE DELIVERY" : "LIVE PICKUP"} · #{item.activeOrderNumber}
                            </span>
                            <span className="uppercase text-[10px] opacity-90">
                              {item.activeStage || "In Transit"}
                            </span>
                          </div>
                          {(item.activeCustomerName || item.activeArea) && (
                            <div className="mt-0.5 text-[var(--text-primary)] opacity-85">
                              {[item.activeCustomerName, item.activeArea].filter(Boolean).join(" · ")}
                            </div>
                          )}
                        </div>
                      )}

                      {item.entityType === "rider" && ((item.pickups?.length || 0) + (item.deliveries?.length || 0) > 0) && (
                        <div className="mt-2">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedTaskKeys((prev) => {
                                const next = new Set(prev);
                                if (next.has(item.key)) next.delete(item.key);
                                else next.add(item.key);
                                return next;
                              });
                            }}
                            className="text-[11px] font-semibold hover:underline"
                            style={{ color: "var(--accent-ink)" }}
                          >
                            {expandedTaskKeys.has(item.key)
                              ? "Hide assigned tasks"
                              : `View tasks (P: ${item.pickups?.length || 0} · D: ${item.deliveries?.length || 0})`}
                          </button>
                          {expandedTaskKeys.has(item.key) && (
                            <div className="mt-1.5 divide-y divide-[var(--border-hairline)] overflow-hidden rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[10.5px]">
                              {[...(item.deliveries || []), ...(item.pickups || [])].map((t) => (
                                <div key={`${t.leg}-${t.id}`} className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                                  <div className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold uppercase"
                                      style={
                                        t.leg === "delivery"
                                          ? { backgroundColor: "var(--sem-violet-bg)", color: "var(--sem-violet-fg)" }
                                          : { backgroundColor: "var(--sem-amber-bg)", color: "var(--sem-amber-fg)" }
                                      }
                                    >
                                      {t.leg === "delivery" ? "DEL" : "PKP"}
                                    </span>
                                    <span className="truncate font-medium text-[var(--text-primary)]">
                                      #{t.orderNumber} {t.customerName ? `· ${t.customerName}` : ""}
                                    </span>
                                  </div>
                                  <span className="shrink-0 text-[10px] text-[var(--text-muted)]">{t.area || t.status}</span>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {item.entityType === "worker" && (item.workedMins > 0 || item.bagsProcessed > 0) && (
                        <div className="mt-2 flex flex-wrap gap-1.5 text-[11px]">
                          <span className="tabular rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-2 py-0.5 text-[var(--text-secondary)]">
                            Shift: {fmtMins(item.workedMins)}
                          </span>
                          {item.bagsProcessed > 0 && (
                            <span
                              className="tabular rounded border px-2 py-0.5 font-medium"
                              style={{ backgroundColor: "var(--sem-emerald-bg)", borderColor: "var(--sem-emerald-bd)", color: "var(--sem-emerald-fg)" }}
                            >
                              {item.bagsProcessed} bags
                            </span>
                          )}
                        </div>
                      )}

                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                        <div className="tabular font-mono text-[var(--text-muted)]">
                          {item.lat != null && item.lng != null
                            ? `${fmtDist(item.distFromHqM)} · ${item.lat.toFixed(4)}, ${item.lng.toFixed(4)}${
                                item.accuracy != null ? ` (~${Math.round(item.accuracy)}m)` : ""
                              }`
                            : "No GPS fix yet"}
                        </div>
                        <div className="flex items-center gap-1.5">
                          {item.lat != null && item.lng != null && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  lastCenteredKeyRef.current = "";
                                  setFocusedKey(item.key);
                                }}
                                className="console-btn-secondary py-1 px-2 text-[11px]"
                              >
                                Focus
                              </button>
                              <a
                                href={mapsUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="console-btn-secondary py-1 px-2 text-[11px]"
                                style={{ color: "var(--accent-ink)" }}
                              >
                                <FiExternalLink size={10} /> Maps
                              </a>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </aside>

            {/* Right Dock: Interactive Esri/Google Map & Route Chronology */}
            <div className="flex flex-col lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
                  <FiMapPin style={{ color: "var(--accent)" }} size={13.5} />
                  <span>
                    {focusedItem
                      ? `${focusedItem.name} (${focusedItem.roleLabel}) · ${fmtDist(focusedItem.distFromHqM)} from HQ`
                      : "Store Region Overview (Pune)"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleFitAll}
                    className="console-btn-secondary py-1 px-2.5 text-[11px]"
                  >
                    <FiMaximize2 size={11} style={{ color: "var(--accent)" }} /> Fit All
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (usingGoogleMaps && gmapsMapRef.current) {
                        gmapsMapRef.current.panTo({ lat: STORE_HQ.lat, lng: STORE_HQ.lng });
                        gmapsMapRef.current.setZoom(15);
                      } else {
                        mapInstanceRef.current?.setView([STORE_HQ.lat, STORE_HQ.lng], 15, { animate: true });
                      }
                    }}
                    className="console-btn-secondary py-1 px-2.5 text-[11px]"
                  >
                    <FiCompass size={11} style={{ color: "var(--accent)" }} /> Store HQ
                  </button>
                  {focusedItem && (
                    <a
                      href={buildMapsRouteUrl(focusedItem)}
                      target="_blank"
                      rel="noreferrer"
                      className="console-btn-secondary py-1 px-2.5 text-[11px]"
                      style={{ color: "var(--accent-ink)" }}
                    >
                      Google Maps <FiExternalLink size={11} />
                    </a>
                  )}
                </div>
              </div>

              <div
                className="relative h-[500px] w-full"
                style={{ backgroundColor: usingGoogleMaps ? (isGoogleDark ? "#09090b" : "#f4f4f6") : activeBasemap.bgColor }}
              >
                {usingGoogleMaps ? (
                  <div ref={gmapsContainerRef} className="z-0 h-full w-full" />
                ) : (
                  <div ref={mapContainerRef} className="z-0 h-full w-full" />
                )}
                <div className="absolute right-3 top-3 z-[400] flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 p-1 shadow-[var(--shadow-sm)] backdrop-blur-md">
                  <FiLayers size={11} className="ml-1 text-[var(--text-muted)]" />
                  {MAP_THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMapTheme(opt.id)}
                      className={`rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                        mapTheme === opt.id
                          ? "bg-[var(--accent)] text-white"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                  {usingGoogleMaps && (
                    <button
                      type="button"
                      onClick={() => setGmapsTraffic((v) => !v)}
                      className={`ml-0.5 rounded-md px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
                        gmapsTraffic ? "bg-emerald-600 text-white" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      Traffic
                    </button>
                  )}
                </div>
                <div className="absolute bottom-3 left-3 z-[400] flex flex-wrap gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-2.5 py-1.5 text-[10px] font-semibold text-[var(--text-secondary)] shadow-[var(--shadow-sm)] backdrop-blur-md">
                  <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#1390f1]" />Rider Transit</span>
                  <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#059669]" />Rider Live</span>
                  <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#0d9488]" />Worker On Shift</span>
                  <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#d97706]" />On Break</span>
                  <span className="inline-flex items-center gap-1"><i className="h-2 w-2 rounded-full bg-[#71717a]" />Off Shift</span>
                </div>
              </div>

              {focusedItem && (
                <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/50 px-4 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {focusedItem.name} · {focusedItem.entityType === "rider" ? `Route Chronology (${selectedDate})` : "Today's GPS Trail"}
                      </span>
                      {focusedItem.entityType === "rider" && focusedChronology && (
                        <div className="flex flex-wrap gap-1 text-[10px] font-semibold">
                          <StatusPill size="xs" tone="slate" label={`${focusedChronology.events.length} event${focusedChronology.events.length === 1 ? "" : "s"}`} />
                          <StatusPill size="xs" tone="amber" label={`${focusedChronology.pickupsDone} pickup${focusedChronology.pickupsDone === 1 ? "" : "s"}`} />
                          <StatusPill size="xs" tone="violet" label={`${focusedChronology.deliveriesDone} deliver${focusedChronology.deliveriesDone === 1 ? "y" : "ies"}`} />
                          <StatusPill size="xs" tone="blue" label={`${focusedChronology.pingCount} ping${focusedChronology.pingCount === 1 ? "" : "s"}`} />
                          <StatusPill size="xs" tone="emerald" label={`${focusedChronology.totalKm.toFixed(1)} km`} />
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      {focusedItem.entityType === "rider" && (
                        <button
                          type="button"
                          onClick={() => setChronoNewestFirst((v) => !v)}
                          className="text-[11px] font-semibold text-[var(--text-secondary)] hover:underline"
                        >
                          {chronoNewestFirst ? "Latest First ↓" : "Chronological ↑"}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setShowTrailList((v) => !v)}
                        className="text-[11px] font-semibold hover:underline"
                        style={{ color: "var(--accent-ink)" }}
                      >
                        {showTrailList ? "Hide" : "Show"}
                      </button>
                    </div>
                  </div>
                  {loadingRiderOrdersId === focusedItem.id && (
                    <div className="mt-1.5 text-[11px] text-[var(--text-muted)]">Loading order stop timestamps…</div>
                  )}
                  {showTrailList && focusedItem.entityType === "rider" && focusedChronology && (
                    focusedChronology.events.length === 0 ? (
                      <div className="mt-2 rounded-lg border border-dashed border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 text-center text-[11px] text-[var(--text-muted)]">
                        No GPS pings or order milestones recorded for {focusedItem.name} on {selectedDate}.
                      </div>
                    ) : (
                      <div className="mt-2 max-h-56 divide-y divide-[var(--border-hairline)] overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] console-scroll">
                        {(chronoNewestFirst ? [...focusedChronology.events].reverse() : focusedChronology.events).map((ev, idx, arr) => {
                          const stepNo = chronoNewestFirst ? arr.length - idx : idx + 1;
                          const badgeCls =
                            ev.pinKind === "pickup"
                              ? "bg-amber-600 text-white"
                              : ev.pinKind === "delivery"
                                ? "bg-violet-600 text-white"
                                : ev.pinKind === "shift" || ev.pinKind === "hq"
                                  ? "bg-zinc-800 text-white"
                                  : "bg-[var(--accent)] text-white";
                          return (
                            <div
                              key={`${ev.kind}-${ev.tsMs}-${idx}`}
                              onClick={() => ev.lat != null && ev.lng != null && panMapToPoint(ev.lat, ev.lng)}
                              className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors hover:bg-[var(--bg-surface-hover)] ${
                                ev.lat != null ? "cursor-pointer" : ""
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`tabular flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[9.5px] font-bold ${badgeCls}`}>
                                  {stepNo}
                                </span>
                                <div className="min-w-0">
                                  <div className="truncate font-semibold text-[var(--text-primary)]">
                                    {fmtIstTime(ev.tsMs)} · {ev.title}
                                  </div>
                                  <div className="truncate text-[10.5px] text-[var(--text-muted)]">{ev.subtitle}</div>
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                {ev.segmentMeters > 0 && (
                                  <span className="tabular font-mono text-[10px] text-[var(--text-muted)]">+{fmtDist(ev.segmentMeters)}</span>
                                )}
                                {ev.lat != null && ev.lng != null && (
                                  <a
                                    href={`https://www.google.com/maps?q=${ev.lat},${ev.lng}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="font-semibold hover:underline"
                                    style={{ color: "var(--accent-ink)" }}
                                  >
                                    Maps
                                  </a>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )
                  )}
                  {showTrailList && focusedItem.entityType !== "rider" && Array.isArray(focusedItem.trail) && focusedItem.trail.length > 0 && (
                    <div className="mt-2 max-h-40 divide-y divide-[var(--border-hairline)] overflow-y-auto rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px] console-scroll">
                      {[...focusedItem.trail].reverse().map((pt, idx) => (
                        <div key={`${pt.tsMs}-${idx}`} className="flex items-center justify-between px-3 py-2">
                          <span className="tabular font-medium text-[var(--text-primary)]">
                            {fmtIstTime(Number(pt.tsMs) || 0)} · {String(pt.kind || "ping").replaceAll("_", " ")} ·{" "}
                            {fmtDist(haversineMeters(STORE_HQ.lat, STORE_HQ.lng, pt.lat, pt.lng))} from HQ
                          </span>
                          <a
                            href={`https://www.google.com/maps?q=${pt.lat},${pt.lng}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-semibold hover:underline"
                            style={{ color: "var(--accent-ink)" }}
                          >
                            Maps
                          </a>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

      <DestructiveConfirmModal
        open={Boolean(confirmToggleModal)}
        tone="warning"
        confirmKeyword=""
        title={confirmToggleModal?.nextEnabled ? "Enable Rider Live Tracking?" : "Turn Off Live Tracking?"}
        subtitle="System-wide GPS telemetry switch"
        targetLabel={confirmToggleModal?.nextEnabled ? "Live Tracking -> ON" : "Live Tracking -> OFF"}
        consequences={
          confirmToggleModal?.nextEnabled
            ? [
                "Logged-in on-duty riders report GPS according to the configured interval (faster during active transit).",
                "Off-duty or signed-out riders stay dormant with zero extra writes.",
                "Worker shift GPS pings continue independently during active shifts.",
              ]
            : [
                "All rider apps will stop broadcasting live telemetry immediately.",
                "Core pickup/delivery operations and order statuses remain completely unaffected.",
              ]
        }
        confirmLabel={confirmToggleModal?.nextEnabled ? "Enable Live Tracking" : "Turn Off Live Tracking"}
        onConfirm={handleConfirmToggle}
        onClose={() => setConfirmToggleModal(null)}
      />
    </div>
  );

  if (embedded) return bodyContent;

  return (
    <div className="flex min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] console-font console-shell">
      <AdminSidebar
        activeTab="liveTracking"
        setActiveTab={(key) => navigate("/admin", { state: { initialTab: key } })}
        user={client}
        onLogout={logout}
        isCollapsed={collapsed}
        setIsCollapsed={setCollapsed}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />
      <main className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0 transition-[padding] duration-200 lg:pl-[var(--admin-rail-w,212px)]">
        <AdminPageHeader
          title="Live Map"
          subtitle="Unified team positions & daily GPS trails across active riders and store workers."
          onMenuClick={() => setMobileOpen(true)}
        />
        <StoreScopeGate>
          {bodyContent}
        </StoreScopeGate>
      </main>
    </div>
  );
}
