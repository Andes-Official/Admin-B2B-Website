import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { collection, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import {
  FiClock,
  FiExternalLink,
  FiMapPin,
  FiMenu,
  FiNavigation,
  FiPhone,
  FiPower,
  FiRadio,
  FiRefreshCw,
} from "react-icons/fi";
import AdminSidebar from "../components/Layout/AdminSidebar";
import DestructiveConfirmModal from "../components/Shared/DestructiveConfirmModal";
import { useHostelAuth } from "../context/HostelAuthContext";
import { db } from "../firebase";

const DEFAULT_LAT = 18.5204; // Pune fallback center when idle
const DEFAULT_LNG = 73.8567;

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

export default function AdminLiveTracking({ embedded = false }) {
  const { client, logout, isViewer, hasAdminPermissions } = useHostelAuth();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  const [flagConfig, setFlagConfig] = useState({ enabled: false, intervalSeconds: 15 });
  const [flagLoaded, setFlagLoaded] = useState(false);
  const [liveRows, setLiveRows] = useState([]);
  const [ridersMap, setRidersMap] = useState(() => new Map());
  const [focusedRiderId, setFocusedRiderId] = useState("");
  const [showStandbyRiders, setShowStandbyRiders] = useState(false);
  const [confirmToggleModal, setConfirmToggleModal] = useState(null);
  const [toast, setToast] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());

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
          enabled: d.enabled === true,
          intervalSeconds: Number(d.intervalSeconds) || 15,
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
      const isFresh = updatedMs > 0 && nowMs - updatedMs < 5 * 60 * 1000;
      const lat = r.lat ?? profile.currentLatitude;
      const lng = r.lng ?? profile.currentLongitude;
      list.push({
        id: r.id,
        name: r.riderName || profile.name || "Rider",
        phone: r.riderPhone || profile.phone || profile.mobile || "",
        lat: typeof lat === "number" ? lat : null,
        lng: typeof lng === "number" ? lng : null,
        accuracy: r.accuracy ?? null,
        speed: r.speed ?? null,
        trackingActive: Boolean(r.trackingActive && isFresh),
        isFresh,
        updatedMs,
        activeOrderId: r.activeOrderId || "",
        activeOrderNumber: r.activeOrderNumber || r.activeOrderId || "",
        activeStage: r.activeStage || "",
        activeCustomerName: r.activeCustomerName || "",
        activeAddress: r.activeAddress || "",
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
        isFresh: false,
        updatedMs,
        activeOrderId: "",
        activeOrderNumber: "",
        activeStage: "",
        activeCustomerName: "",
        activeAddress: "",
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

  const mapLat = focusedRider?.lat ?? DEFAULT_LAT;
  const mapLng = focusedRider?.lng ?? DEFAULT_LNG;
  const delta = focusedRider ? 0.012 : 0.045;
  const osmUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${mapLng - delta},${mapLat - delta},${mapLng + delta},${mapLat + delta}&layer=mapnik${
    focusedRider ? `&marker=${mapLat},${mapLng}` : ""
  }`;

  const handleConfirmToggle = async () => {
    const nextEnabled = Boolean(confirmToggleModal?.nextEnabled);
    await setDoc(
      doc(db, "store_settings", "live_tracking"),
      {
        enabled: nextEnabled,
        intervalSeconds: flagConfig.intervalSeconds || 15,
        updatedAt: serverTimestamp(),
        updatedBy: client?.email || "admin",
      },
      { merge: true }
    );
    showToastMsg(nextEnabled ? "Live rider GPS tracking enabled." : "Live rider tracking turned OFF (standby).");
  };

  const bodyContent = (
    <>
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-[#112d25] px-4 py-2.5 text-xs font-bold text-white shadow-xl">
          {toast}
        </div>
      )}

      {embedded ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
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
                Real-time rider GPS during active pickup and delivery runs. Dormant with zero Firestore overhead while OFF.
              </p>
            </div>
          </div>

          {canToggleFlag && (
            <button
              type="button"
              onClick={() => setConfirmToggleModal({ nextEnabled: !flagConfig.enabled })}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold shadow-xs transition ${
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
                className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-extrabold shadow-xs transition ${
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
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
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
                    Active Transit Riders ({activeLiveRiders.length})
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Updates every ~{flagConfig.intervalSeconds || 15}s when on pickup/delivery.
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
                        className={`rounded-2xl border bg-white p-4 shadow-xs transition ${
                          isFocused ? "border-emerald-500 ring-2 ring-emerald-500/15" : "border-slate-200"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-extrabold text-slate-900">{r.name}</span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                                  r.trackingActive
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-slate-100 text-slate-500"
                                }`}
                              >
                                {r.trackingActive ? "LIVE" : "Standby"}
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

            {/* Right column: Map Viewport */}
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-3">
                <div className="flex items-center gap-2 text-xs font-extrabold text-slate-800">
                  <FiMapPin className="text-emerald-700" size={14} />
                  {focusedRider
                    ? `Focused: ${focusedRider.name} (${focusedRider.lat.toFixed(4)}, ${focusedRider.lng.toFixed(4)})`
                    : "Store Region Overview (Pune)"}
                </div>
                {focusedRider && (
                  <a
                    href={`https://www.google.com/maps?q=${focusedRider.lat},${focusedRider.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 hover:underline"
                  >
                    Open Fullscreen Google Maps <FiExternalLink size={11} />
                  </a>
                )}
              </div>
              <div className="relative h-[480px] w-full bg-slate-100">
                <iframe
                  title="Rider Live Tracking Map"
                  src={osmUrl}
                  className="h-full w-full border-0"
                  loading="lazy"
                />
              </div>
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
                "Riders with an active pickup or delivery run will begin streaming GPS coordinates every ~15 seconds.",
                "Idle riders and riders signed out will stay dormant.",
                "You can turn this switch back OFF anytime from this page.",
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
