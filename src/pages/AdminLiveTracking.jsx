import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  FiClock,
  FiCompass,
  FiExternalLink,
  FiLayers,
  FiMapPin,
  FiMenu,
  FiNavigation,
  FiPhone,
  FiPower,
  FiRadio,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import { useHostelAuth } from "../context/HostelAuthContext";
import { db } from "../firebase";
import { STORE_HQ } from "../utils/puneAreas";

const DEFAULT_LAT = 18.5204; // Pune fallback center when idle
const DEFAULT_LNG = 73.8567;

const TRACKING_TILE_LAYERS = {
  osm: {
    label: "Map",
    url: "https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png",
    options: {
      subdomains: ["a", "b", "c"],
      attribution: "&copy; OpenStreetMap contributors, Humanitarian OSM Team",
      maxZoom: 19,
    },
  },
  street: {
    label: "Street",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
    options: {
      attribution: "Tiles &copy; Esri",
      maxZoom: 19,
    },
  },
  satellite: {
    label: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    options: {
      attribution: "Tiles &copy; Esri",
      maxZoom: 19,
    },
  },
};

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
  if (diffSec < 10) return "Just now";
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
  const hh = d.getUTCHours();
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const suf = hh >= 12 ? "PM" : "AM";
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${mm} ${suf}`;
}

export default function AdminLiveTracking({ embedded = false }) {
  const { client, logout, isViewer, hasAdminPermissions } = useHostelAuth();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [flagConfig, setFlagConfig] = useState({ enabled: true, intervalSeconds: 300, transitIntervalSeconds: 120 });
  const [flagLoaded, setFlagLoaded] = useState(false);
  const [liveRows, setLiveRows] = useState([]);
  const [ridersMap, setRidersMap] = useState(() => new Map());
  const [focusedRiderId, setFocusedRiderId] = useState("");
  const [showStandbyRiders, setShowStandbyRiders] = useState(true);
  const [confirmToggleModal, setConfirmToggleModal] = useState(null);
  const [showTrailList, setShowTrailList] = useState(true);
  const [toast, setToast] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [basemap, setBasemap] = useState("osm");

  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayerRef = useRef(null);
  const markersLayerRef = useRef(null);

  const canToggleFlag = Boolean(!isViewer && (hasAdminPermissions || client?.role === "admin" || client?.role === "developer"));

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 5000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const unsubFlag = onSnapshot(
      doc(db, "store_settings", "live_tracking"),
      (snap) => {
        const d = snap.data() || {};
        setFlagConfig({
          enabled: d.enabled !== false,
          intervalSeconds: Number(d.intervalSeconds) || 300,
          transitIntervalSeconds: Number(d.transitIntervalSeconds) || 120,
          trackAllLoggedInOnDuty: d.trackAllLoggedInOnDuty !== false,
          updatedBy: d.updatedBy || "",
          updatedAt: d.updatedAt || null,
        });
        setFlagLoaded(true);
      },
      () => setFlagLoaded(true)
    );

    const unsubLive = onSnapshot(
      collection(db, "rider_live_locations"),
      (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        setLiveRows(rows);
      },
      () => {}
    );

    const unsubRiders = onSnapshot(
      collection(db, "riders"),
      (snap) => {
        const m = new Map();
        for (const d of snap.docs) {
          m.set(d.id, { id: d.id, ...(d.data() || {}) });
        }
        setRidersMap(m);
      },
      () => {}
    );

    return () => {
      unsubFlag();
      unsubLive();
      unsubRiders();
    };
  }, []);

  const showToastMsg = (msg) => {
    setToast(msg);
    window.setTimeout(() => setToast(""), 4000);
  };

  const mergedRiders = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const r of liveRows) {
      seen.add(r.id);
      const profile = ridersMap.get(r.id) || {};
      const updatedMs = toMs(r.updatedAt) || Number(r.updatedAtMs) || toMs(profile.locationUpdatedAt);
      const isFresh = updatedMs > 0 && nowMs - updatedMs < 12 * 60 * 1000;
      const lat = r.lat ?? profile.currentLatitude;
      const lng = r.lng ?? profile.currentLongitude;
      const activeOrderId = r.activeOrderId || "";
      const trackingMode = r.trackingMode || (activeOrderId ? "transit" : "on_duty");
      const trail = Array.isArray(r.trail)
        ? r.trail.filter((p) => typeof p?.lat === "number" && typeof p?.lng === "number")
        : [];
      list.push({
        id: r.id,
        name: r.riderName || profile.name || "Rider",
        phone: r.riderPhone || profile.phone || profile.mobile || "",
        lat: typeof lat === "number" ? lat : null,
        lng: typeof lng === "number" ? lng : null,
        accuracy: r.accuracy ?? null,
        speed: r.speed ?? null,
        trackingActive: Boolean(r.trackingActive !== false && isFresh),
        trackingMode,
        onDuty: Boolean(r.onDuty || profile.onDuty),
        activeStops: Number(r.activeStops || profile.activeOrderCount || 0),
        isFresh,
        updatedMs,
        activeOrderId,
        activeOrderNumber: r.activeOrderNumber || activeOrderId || "",
        activeStage: r.activeStage || "",
        activeCustomerName: r.activeCustomerName || "",
        activeAddress: r.activeAddress || "",
        trail,
      });
    }
    for (const [id, profile] of ridersMap.entries()) {
      if (seen.has(id) || profile.removedAt) continue;
      if (profile.currentLatitude == null || profile.currentLongitude == null) continue;
      const updatedMs = toMs(profile.locationUpdatedAt);
      list.push({
        id,
        name: profile.name || "Rider",
        phone: profile.phone || profile.mobile || "",
        lat: Number(profile.currentLatitude),
        lng: Number(profile.currentLongitude),
        accuracy: null,
        speed: null,
        trackingActive: false,
        trackingMode: "standby",
        onDuty: Boolean(profile.onDuty),
        activeStops: Number(profile.activeOrderCount || 0),
        isFresh: false,
        updatedMs,
        activeOrderId: "",
        activeOrderNumber: "",
        activeStage: "",
        activeCustomerName: "",
        activeAddress: "",
        trail: [],
      });
    }
    list.sort((a, b) => {
      if (a.trackingActive !== b.trackingActive) return a.trackingActive ? -1 : 1;
      return b.updatedMs - a.updatedMs;
    });
    return list;
  }, [liveRows, ridersMap, nowMs]);

  const activeLiveRiders = useMemo(
    () => mergedRiders.filter((r) => r.trackingActive && r.lat != null && r.lng != null),
    [mergedRiders]
  );

  const visibleList = useMemo(
    () => (showStandbyRiders ? mergedRiders : activeLiveRiders),
    [showStandbyRiders, mergedRiders, activeLiveRiders]
  );

  const focusedRider = useMemo(() => {
    if (focusedRiderId) {
      const hit = mergedRiders.find((r) => r.id === focusedRiderId && r.lat != null && r.lng != null);
      if (hit) return hit;
    }
    return activeLiveRiders[0] || mergedRiders.find((r) => r.lat != null && r.lng != null) || null;
  }, [focusedRiderId, mergedRiders, activeLiveRiders]);

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return undefined;
    const map = L.map(container, {
      center: [focusedRider?.lat ?? STORE_HQ.lat, focusedRider?.lng ?? STORE_HQ.lng],
      zoom: focusedRider ? 14 : 13,
      zoomControl: true,
    });
    const preset = TRACKING_TILE_LAYERS[basemap] || TRACKING_TILE_LAYERS.osm;
    const tile = L.tileLayer(preset.url, preset.options).addTo(map);
    const layer = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    tileLayerRef.current = tile;
    markersLayerRef.current = layer;

    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        map.invalidateSize({ animate: false });
      });
      ro.observe(container);
    }
    const t1 = window.setTimeout(() => map.invalidateSize({ animate: false }), 120);
    return () => {
      window.clearTimeout(t1);
      ro?.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const preset = TRACKING_TILE_LAYERS[basemap] || TRACKING_TILE_LAYERS.osm;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = L.tileLayer(preset.url, preset.options).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [basemap]);

  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    const hqIcon = L.divIcon({
      className: "andes-tracking-hq",
      html: `<div style="background:#112d25;color:#bceb90;padding:4px 9px;border-radius:999px;font-size:10.5px;font-weight:800;white-space:nowrap;border:2px solid #fff;box-shadow:0 4px 10px rgba(0,0,0,.22);">HQ Store</div>`,
      iconSize: [76, 24],
      iconAnchor: [38, 12],
    });
    L.marker([STORE_HQ.lat, STORE_HQ.lng], { icon: hqIcon })
      .bindTooltip("Andes Dark Store HQ")
      .addTo(layer);

    const plotList = visibleList.filter((r) => r.lat != null && r.lng != null);
    for (const r of plotList) {
      const isFocused = focusedRider?.id === r.id;
      const bg = r.trackingActive ? "#059669" : "#475569";
      const border = isFocused ? "#bceb90" : "#ffffff";
      const icon = L.divIcon({
        className: "andes-live-rider-pin",
        html: `<div style="transform:translate(-50%,-50%) scale(${isFocused ? 1.08 : 1});display:flex;align-items:center;gap:5px;padding:4px 9px;border-radius:999px;background:${bg};color:#fff;font-size:11px;font-weight:800;white-space:nowrap;border:2.5px solid ${border};box-shadow:0 5px 14px rgba(15,23,42,.28);cursor:pointer;">
          <span style="width:7px;height:7px;border-radius:999px;background:${r.trackingActive ? "#bceb90" : "#cbd5e1"};display:inline-block;"></span>
          <span>${String(r.name || "Rider").replace(/[<>&"]/g, "")}</span>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker([r.lat, r.lng], {
        icon,
        zIndexOffset: isFocused ? 500 : r.trackingActive ? 250 : 100,
      }).addTo(layer);
      marker.on("click", () => setFocusedRiderId(r.id));
      marker.bindTooltip(
        `${r.name} · ${r.trackingActive ? (r.trackingMode === "transit" ? "IN TRANSIT" : "ON DUTY · LIVE") : "Standby"}${
          r.activeOrderNumber ? ` · Order #${r.activeOrderNumber}` : ""
        }`,
        { direction: "top", offset: [0, -14] }
      );
    }

    // Draw focused rider's daily GPS trail polyline + breadcrumb markers
    if (focusedRider && Array.isArray(focusedRider.trail) && focusedRider.trail.length > 0) {
      const coords = focusedRider.trail.map((p) => [p.lat, p.lng]);
      if (coords.length >= 2) {
        L.polyline(coords, {
          color: "#1d4ed8",
          weight: 3.5,
          opacity: 0.78,
          dashArray: "6 6",
        }).addTo(layer);
      }
      focusedRider.trail.forEach((p, idx) => {
        const dotIcon = L.divIcon({
          className: "andes-trail-dot",
          html: `<div style="width:18px;height:18px;border-radius:999px;background:#1d4ed8;color:#fff;font-size:9px;font-weight:800;display:flex;align-items:center;justify-content:center;border:1.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.22);">${idx + 1}</div>`,
          iconSize: [18, 18],
          iconAnchor: [9, 9],
        });
        L.marker([p.lat, p.lng], { icon: dotIcon, zIndexOffset: 150 })
          .bindTooltip(`#${idx + 1} · ${fmtIstTime(Number(p.tsMs) || 0)} · ${p.kind || "ping"}`)
          .addTo(layer);
      });
    }
  }, [visibleList, focusedRider]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !focusedRider || focusedRider.lat == null || focusedRider.lng == null) return;
    map.setView([focusedRider.lat, focusedRider.lng], Math.max(map.getZoom(), 14), { animate: true });
  }, [focusedRider?.id]);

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

  const bodyContent = (
    <>
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-[#112d25] px-4 py-2.5 text-xs font-bold text-white shadow-xl">
          {toast}
        </div>
      )}

      {embedded ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="rounded-xl bg-emerald-50 p-2 text-emerald-700">
              <FiNavigation size={16} />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">Rider Live Tracking</h2>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                    flagConfig.enabled
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  <FiRadio size={11} className={flagConfig.enabled ? "animate-pulse" : ""} />
                  {flagLoaded ? (flagConfig.enabled ? "LIVE · Active" : "OFF · Standby") : "Checking..."}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Battery-friendly GPS: 5m on duty, 2m in active transit, 15m parked heartbeat.
              </p>
            </div>
          </div>

          {canToggleFlag && (
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
                {[120, 300, 600].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => handleIntervalChange(sec)}
                    className={`rounded-lg px-2 py-1 text-[10.5px] font-extrabold transition ${
                      (flagConfig.intervalSeconds || 300) === sec
                        ? "bg-[#112d25] text-[#bceb90]"
                        : "text-slate-600 hover:bg-white"
                    }`}
                  >
                    {sec / 60}m
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setConfirmToggleModal({ nextEnabled: !flagConfig.enabled })}
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold shadow-sm transition ${
                  flagConfig.enabled
                    ? "border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                    : "bg-[#112d25] text-[#bceb90] hover:bg-[#1a4337]"
                }`}
              >
                <FiPower size={14} />
                {flagConfig.enabled ? "Turn Off Live Tracking" : "Enable Live Tracking"}
              </button>
            </div>
          )}
        </div>
      ) : (
        <header className="sticky top-0 z-30 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 bg-white/95 px-6 py-4 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setMobileOpen(true)} className="rounded-xl p-2 text-slate-600 hover:bg-slate-100 lg:hidden">
              <FiMenu size={22} />
            </button>
            <span className="rounded-xl bg-emerald-50 p-2 text-emerald-700">
              <FiNavigation size={20} />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-extrabold tracking-tight text-slate-900">Rider Live Tracking</h1>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                    flagConfig.enabled
                      ? "bg-emerald-100 text-emerald-800"
                      : "bg-slate-100 text-slate-600"
                  }`}
                >
                  <FiRadio size={11} className={flagConfig.enabled ? "animate-pulse" : ""} />
                  {flagLoaded ? (flagConfig.enabled ? "LIVE · Active" : "OFF · Standby") : "Checking..."}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Real-time rider GPS during active pickup and delivery runs. Dormant with zero Firestore overhead while OFF.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canToggleFlag && (
              <button
                type="button"
                onClick={() =>
                  setConfirmToggleModal({
                    nextEnabled: !flagConfig.enabled,
                  })
                }
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold shadow-sm transition ${
                  flagConfig.enabled
                    ? "border border-red-200 bg-red-50 text-red-700 hover:bg-red-100"
                    : "bg-[#112d25] text-[#bceb90] hover:bg-[#1a4337]"
                }`}
              >
                <FiPower size={14} />
                {flagConfig.enabled ? "Turn Off Live Tracking" : "Enable Live Tracking"}
              </button>
            )}
          </div>
        </header>
      )}

      <div className={embedded ? "w-full space-y-4" : "mx-auto w-full max-w-7xl space-y-4 p-4 lg:p-6"}>
        {!flagConfig.enabled && !embedded && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
            <div>
              <div className="text-sm font-extrabold text-slate-900">Live Tracking is on Standby (OFF by default)</div>
              <p className="mt-0.5 text-xs text-slate-500">
                Rider apps are NOT streaming live coordinates yet so extra Firestore writes and battery use stay at 0. Turn it on when dispatchers need live map visibility.
              </p>
            </div>
            {canToggleFlag && (
              <button
                type="button"
                onClick={() => setConfirmToggleModal({ nextEnabled: true })}
                className="rounded-xl bg-[#112d25] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1a4337]"
              >
                Enable Now
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Left column: Active / Standby Riders */}
            <div className="space-y-3 lg:col-span-5">
              <div className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white px-4 py-3">
                <div>
                  <h2 className="text-sm font-extrabold text-slate-900">
                    Live &amp; On-Duty Riders ({activeLiveRiders.length})
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Every {Math.round((flagConfig.intervalSeconds || 300) / 60)}m on duty · {Math.round((flagConfig.transitIntervalSeconds || 120) / 60)}m in transit · 15m parked.
                  </p>
                </div>
                <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-bold text-slate-600">
                  <input
                    type="checkbox"
                    checked={showStandbyRiders}
                    onChange={(e) => setShowStandbyRiders(e.target.checked)}
                  />
                  Show standby ({mergedRiders.length})
                </label>
              </div>

              {visibleList.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-8 text-center">
                  <FiMapPin size={26} className="mx-auto text-slate-300" />
                  <p className="mt-2 text-xs font-bold text-slate-600">
                    {flagConfig.enabled
                      ? "No riders are currently in active transit."
                      : "Live tracking is turned OFF."}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {flagConfig.enabled
                      ? "Once a rider marks an order Pickup On The Way or Delivery On The Way, their live pin appears here."
                      : "Enable Live Tracking above to stream live locations from rider devices."}
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {visibleList.map((r) => {
                    const isFocused = focusedRider?.id === r.id;
                    const mapsUrl = r.lat != null && r.lng != null ? `https://www.google.com/maps?q=${r.lat},${r.lng}` : "";
                    return (
                      <div
                        key={r.id}
                        className={`rounded-2xl border bg-white p-4 shadow-sm transition ${
                          isFocused ? "border-emerald-500 ring-2 ring-emerald-500/15" : "border-slate-200"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-extrabold text-slate-900">{r.name}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                  r.trackingActive && r.trackingMode === "transit"
                                    ? "bg-blue-100 text-blue-800"
                                    : r.trackingActive
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-slate-100 text-slate-500"
                                }`}
                              >
                                {r.trackingActive
                                  ? r.trackingMode === "transit"
                                    ? "IN TRANSIT · 2m"
                                    : "ON DUTY · LIVE"
                                  : r.onDuty
                                  ? "Standby"
                                  : "Offline"}
                              </span>
                            </div>
                            {r.phone && (
                              <div className="mt-0.5 flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                                <FiPhone size={10} /> {r.phone}
                              </div>
                            )}
                          </div>
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500">
                            <FiClock size={11} /> {fmtRelative(r.updatedMs, nowMs)}
                          </span>
                        </div>

                        {r.activeOrderId && (
                          <div className="mt-2.5 rounded-xl border border-slate-100 bg-slate-50 px-3 py-2 text-[11px]">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                              <span className="font-extrabold text-slate-900">
                                Order #{r.activeOrderNumber}
                              </span>
                              <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-bold uppercase text-blue-700">
                                {r.activeStage || "In Transit"}
                              </span>
                            </div>
                            {r.activeCustomerName && (
                              <div className="mt-0.5 font-medium text-slate-600">{r.activeCustomerName}</div>
                            )}
                            {r.activeAddress && (
                              <div className="mt-0.5 line-clamp-1 text-[10px] text-slate-400">{r.activeAddress}</div>
                            )}
                          </div>
                        )}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="font-mono text-[10px] text-slate-500">
                            {r.lat != null && r.lng != null
                              ? `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}${
                                  r.accuracy != null ? ` (~${Math.round(r.accuracy)}m)` : ""
                                }${r.speed != null && r.speed > 0 ? ` · ${Math.round(r.speed * 3.6)} km/h` : ""}`
                              : "No GPS fix yet"}
                          </div>
                          <div className="flex items-center gap-2">
                            {r.lat != null && r.lng != null && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setFocusedRiderId(r.id)}
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-50"
                                >
                                  Focus Map
                                </button>
                                <a
                                  href={mapsUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 font-bold text-emerald-800 hover:bg-emerald-100"
                                >
                                  <FiExternalLink size={11} /> Maps
                                </a>
                              </>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Right column: Interactive Leaflet Map Viewport */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
                  <FiMapPin className="text-emerald-700" size={14} />
                  {focusedRider
                    ? `Focused: ${focusedRider.name} (${focusedRider.lat.toFixed(4)}, ${focusedRider.lng.toFixed(4)})`
                    : "Store Region Overview (Pune)"}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => mapInstanceRef.current?.setView([STORE_HQ.lat, STORE_HQ.lng], 13, { animate: true })}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-700 hover:bg-slate-50"
                  >
                    <FiCompass size={11} className="text-emerald-700" /> Store HQ
                  </button>
                  {focusedRider && (
                    <a
                      href={`https://www.google.com/maps?q=${focusedRider.lat},${focusedRider.lng}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100"
                    >
                      Open in Google Maps <FiExternalLink size={11} />
                    </a>
                  )}
                </div>
              </div>
              <div className="relative h-[500px] w-full bg-slate-100">
                <div ref={mapContainerRef} className="h-full w-full z-0" />
                <div className="absolute right-3 top-3 z-[400] flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-md backdrop-blur-sm">
                  <FiLayers size={11} className="ml-1 text-slate-500" />
                  {Object.entries(TRACKING_TILE_LAYERS).map(([key, cfg]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setBasemap(key)}
                      className={`rounded-lg px-2 py-0.5 text-[10px] font-extrabold transition ${
                        basemap === key ? "bg-[#112d25] text-[#bceb90]" : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      {cfg.label}
                    </button>
                  ))}
                </div>
              </div>
              {focusedRider && Array.isArray(focusedRider.trail) && focusedRider.trail.length > 0 && (
                <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-800">
                      Today&apos;s GPS Trail ({focusedRider.trail.length} pings)
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowTrailList((v) => !v)}
                      className="text-[11px] font-bold text-indigo-700 hover:underline"
                    >
                      {showTrailList ? "Hide Trail" : "Show Trail"}
                    </button>
                  </div>
                  {showTrailList && (
                    <div className="mt-2 max-h-40 space-y-1 overflow-y-auto pr-1 text-[11px]">
                      {[...focusedRider.trail].reverse().map((pt, idx) => (
                        <div key={`${pt.tsMs}-${idx}`} className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2.5 py-1.5">
                          <span className="font-semibold text-slate-700">
                            {fmtIstTime(Number(pt.tsMs) || 0)} · {String(pt.kind || "ping").replaceAll("_", " ")} ·{" "}
                            {fmtDist(haversineMeters(STORE_HQ.lat, STORE_HQ.lng, pt.lat, pt.lng))} from HQ
                          </span>
                          <a
                            href={`https://www.google.com/maps?q=${pt.lat},${pt.lng}`}
                            target="_blank"
                            rel="noreferrer"
                            className="font-bold text-emerald-700 hover:underline"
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
        targetLabel={confirmToggleModal?.nextEnabled ? "store_settings/live_tracking -> ON" : "store_settings/live_tracking -> OFF"}
        consequences={
          confirmToggleModal?.nextEnabled
            ? [
                "Logged-in on-duty riders report GPS every 5 minutes (2 minutes when in active transit, 15 minutes when parked).",
                "Off-duty or signed-out riders stay dormant with zero extra writes.",
                "You can adjust the interval or turn this OFF anytime from this page.",
              ]
            : [
                "All rider apps will stop broadcasting live telemetry to rider_live_locations immediately.",
                "Core pickup/delivery operations and order statuses remain completely unaffected.",
              ]
        }
        confirmLabel={confirmToggleModal?.nextEnabled ? "Enable Live Tracking" : "Turn Off Live Tracking"}
        onConfirm={handleConfirmToggle}
        onClose={() => setConfirmToggleModal(null)}
      />
    </>
  );

  if (embedded) return bodyContent;

  return (
    <div className="flex min-h-screen bg-[#f3f6f2]" style={{ fontFamily: "DM Sans, sans-serif" }}>
      <AdminSidebar
        activeTab="riders"
        setActiveTab={(key) => navigate("/admin", { state: { initialTab: key } })}
        user={client}
        onLogout={logout}
        isCollapsed={collapsed}
        setIsCollapsed={setCollapsed}
        isMobileOpen={mobileOpen}
        setIsMobileOpen={setMobileOpen}
      />
      <main className={`flex min-w-0 flex-1 flex-col transition-all duration-300 ${collapsed ? "lg:ml-[80px]" : "lg:ml-[218px]"} p-6`}>
        {bodyContent}
      </main>
    </div>
  );
}
