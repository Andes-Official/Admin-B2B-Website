import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  FiCheck,
  FiCompass,
  FiLayers,
  FiMapPin,
  FiRefreshCw,
  FiSearch,
  FiUser,
  FiX,
  FiZap,
} from "react-icons/fi";
import { httpsCallable } from "firebase/functions";
import { useTheme } from "../../context/ThemeContext";
import { useConsoleNotice } from "../../context/ConsoleNoticeContext";
import { functions } from "../../firebase";
import {
  MAP_THEME_OPTIONS,
  applyLeafletEsriBasemap,
  resolveEsriBasemap,
} from "../../utils/mapThemes";
import {
  ALL_PUNE_AREAS,
  STORE_HQ,
  WEBSITE_PUNE_AREAS,
  directActivatedMatch,
  normalizeAreaKey,
} from "../../utils/puneAreas";

const call = (name, data) => httpsCallable(functions, name)(data).then((r) => r.data);
const errText = (e) =>
  e && e.message ? String(e.message).replace(/^.*?:\s(?=[A-Z])/, "") : "Failed to update rider area.";

const RIDER_PALETTE = [
  "#1390f1",
  "#059669",
  "#7c3aed",
  "#d97706",
  "#db2777",
  "#0284c7",
  "#dc2626",
  "#4f46e5",
  "#ea580c",
  "#0d9488",
];

function initialsOf(name) {
  const parts = String(name || "R").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(parts[0] || "R").slice(0, 2).toUpperCase();
}

export default function RiderAreaMap({ riders, canManageRiders = true, onToast, onError }) {
  const { isDark } = useTheme();
  const { notify } = useConsoleNotice();
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayersRef = useRef([]);
  const layerGroupRef = useRef(null);

  const emitToast = (msg) => {
    if (typeof onToast === "function") onToast(msg);
    else notify.success(msg);
  };
  const emitError = (msg) => {
    if (typeof onError === "function") onError(msg);
    else notify.error(msg, { action: "RiderAreaMap" });
  };

  const activeRiders = useMemo(
    () =>
      (riders || [])
        .filter((r) => !r.removedAt && r.isActive !== false && r.role !== "admin" && r.role !== "riderManager")
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))),
    [riders]
  );

  const [selectedRiderId, setSelectedRiderId] = useState("");
  const [areaFilter, setAreaFilter] = useState("all"); // all | website | unassigned | mine
  const [riderSearch, setRiderSearch] = useState("");
  const [areaSearch, setAreaSearch] = useState("");
  const [busyArea, setBusyArea] = useState("");
  const [clickedAreaName, setClickedAreaName] = useState("");
  const [mapTheme, setMapTheme] = useState("auto");
  const [quickAssignOnPinClick, setQuickAssignOnPinClick] = useState(true);
  const activeBasemap = useMemo(() => resolveEsriBasemap(mapTheme, isDark), [mapTheme, isDark]);

  useEffect(() => {
    if (!selectedRiderId && activeRiders.length > 0) {
      setSelectedRiderId(activeRiders[0].id);
    } else if (selectedRiderId && !activeRiders.some((r) => r.id === selectedRiderId)) {
      setSelectedRiderId(activeRiders[0]?.id || "");
    }
  }, [activeRiders, selectedRiderId]);

  const riderColorMap = useMemo(() => {
    const map = new Map();
    activeRiders.forEach((r, idx) => {
      map.set(r.id, RIDER_PALETTE[idx % RIDER_PALETTE.length]);
    });
    return map;
  }, [activeRiders]);

  const areaItems = useMemo(() => {
    const ownerByKey = new Map();
    for (const r of activeRiders) {
      for (const rawArea of r.assignedAreas || []) {
        const canonical = directActivatedMatch(rawArea);
        if (!canonical) continue;
        const key = canonical.toLowerCase();
        if (!ownerByKey.has(key)) {
          ownerByKey.set(key, { rider: r, rawName: rawArea });
        }
      }
    }

    return ALL_PUNE_AREAS.map((area) => {
      const key = area.name.toLowerCase();
      const hit = ownerByKey.get(key) || null;
      return {
        ...area,
        owner: hit?.rider || null,
        storedAreaLabel: hit?.rawName || area.name,
      };
    });
  }, [activeRiders]);

  const selectedRider = useMemo(
    () => activeRiders.find((r) => r.id === selectedRiderId) || null,
    [activeRiders, selectedRiderId]
  );

  const stats = useMemo(() => {
    const assignedTotal = areaItems.filter((a) => Boolean(a.owner)).length;
    const unassignedTotal = areaItems.length - assignedTotal;
    const webTotal = WEBSITE_PUNE_AREAS.length;
    const webAssigned = areaItems.filter((a) => a.isWebsiteArea && a.owner).length;
    return {
      assignedTotal,
      unassignedTotal,
      totalAreas: areaItems.length,
      webTotal,
      webAssigned,
      webUnassigned: webTotal - webAssigned,
      activeRidersCount: activeRiders.length,
    };
  }, [areaItems, activeRiders.length]);

  const filteredRiders = useMemo(() => {
    const q = riderSearch.trim().toLowerCase();
    if (!q) return activeRiders;
    return activeRiders.filter((r) =>
      `${r.name || ""} ${(r.assignedAreas || []).join(" ")}`.toLowerCase().includes(q)
    );
  }, [activeRiders, riderSearch]);

  const visibleAreas = useMemo(() => {
    const q = areaSearch.trim().toLowerCase();
    return areaItems.filter((a) => {
      if (areaFilter === "website" && !a.isWebsiteArea) return false;
      if (areaFilter === "unassigned" && a.owner) return false;
      if (areaFilter === "mine" && (!selectedRider || a.owner?.id !== selectedRider.id)) return false;
      if (q && !`${a.name} ${a.pincode || ""} ${a.owner?.name || ""}`.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [areaItems, areaFilter, areaSearch, selectedRider]);

  const assignAreaToRider = async (areaItem, targetRider, forceRemove = false) => {
    if (!canManageRiders || !targetRider || busyArea) return;
    setBusyArea(areaItem.name);
    try {
      const currentOwner = areaItem.owner;
      if (forceRemove || (currentOwner && currentOwner.id === targetRider.id)) {
        const ownerToClear = forceRemove ? currentOwner : currentOwner;
        if (!ownerToClear) return;
        const nextAreas = (ownerToClear.assignedAreas || [])
          .map((x) => directActivatedMatch(x))
          .filter((x) => x && normalizeAreaKey(x) !== normalizeAreaKey(areaItem.name));
        await call("setRiderRole", { riderId: ownerToClear.id, assignedAreas: nextAreas });
        emitToast(`Removed ${areaItem.name} from ${ownerToClear.name}.`);
        return;
      }

      if (currentOwner && currentOwner.id !== targetRider.id) {
        const prevNextAreas = (currentOwner.assignedAreas || [])
          .map((x) => directActivatedMatch(x))
          .filter((x) => x && normalizeAreaKey(x) !== normalizeAreaKey(areaItem.name));
        await call("setRiderRole", { riderId: currentOwner.id, assignedAreas: prevNextAreas });
      }

      const currentAreasClean = (targetRider.assignedAreas || [])
        .map((x) => directActivatedMatch(x))
        .filter((x) => x && normalizeAreaKey(x) !== normalizeAreaKey(areaItem.name));
      const nextTargetAreas = [...new Set([...currentAreasClean, areaItem.name])];
      await call("setRiderRole", { riderId: targetRider.id, assignedAreas: nextTargetAreas });
      emitToast(
        currentOwner
          ? `Reassigned ${areaItem.name}: ${currentOwner.name} -> ${targetRider.name}.`
          : `Assigned ${areaItem.name} to ${targetRider.name}.`
      );
    } catch (err) {
      emitError(errText(err));
    } finally {
      setBusyArea("");
    }
  };

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapInstanceRef.current) return undefined;

    const map = L.map(container, {
      center: [18.508, 73.816],
      zoom: 13,
      zoomControl: true,
    });
    const layers = applyLeafletEsriBasemap(L, map, mapTheme, isDark, tileLayersRef);
    layers.forEach((tl) => tl.bringToBack?.());
    const group = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    layerGroupRef.current = group;

    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        map.invalidateSize({ animate: false });
      });
      ro.observe(container);
    }
    const t1 = window.setTimeout(() => map.invalidateSize({ animate: false }), 120);
    const t2 = window.setTimeout(() => map.invalidateSize({ animate: false }), 400);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      ro?.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayersRef.current = [];
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const layers = applyLeafletEsriBasemap(L, map, mapTheme, isDark, tileLayersRef);
    layers.forEach((tl) => tl.bringToBack?.());
  }, [mapTheme, isDark]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();

    // 10km Store Service Radius & Store HQ Marker (Andes Blue + Neutral Carbon)
    L.circle([STORE_HQ.lat, STORE_HQ.lng], {
      radius: STORE_HQ.radiusKm * 1000,
      color: "#1390f1",
      weight: 1.5,
      dashArray: "6 6",
      fillColor: "#1390f1",
      fillOpacity: activeBasemap.isDarkSurface ? 0.06 : 0.035,
    }).addTo(group);

    const hqIcon = L.divIcon({
      className: "andes-map-hq-pin",
      html: `<div style="display:flex;align-items:center;gap:5px;background:#09090b;color:#60b8ff;padding:5px 10px;border-radius:999px;font-size:11px;font-weight:800;white-space:nowrap;border:2px solid #1390f1;box-shadow:0 6px 14px rgba(0,0,0,.38);">HQ Store</div>`,
      iconSize: [86, 26],
      iconAnchor: [43, 13],
    });
    L.marker([STORE_HQ.lat, STORE_HQ.lng], { icon: hqIcon, zIndexOffset: 500 })
      .bindTooltip("Andes Dark Store HQ (10 km radius)")
      .addTo(group);

    for (const item of areaItems) {
      const owner = item.owner;
      const color = owner ? riderColorMap.get(owner.id) || "#059669" : item.isWebsiteArea ? "#d97706" : "#71717a";
      const isSelectedOwned = selectedRider && owner && owner.id === selectedRider.id;
      const isClicked = clickedAreaName === item.name;
      const badgeText = owner ? initialsOf(owner.name) : "!";

      // Soft zone coverage halo
      L.circle([item.lat, item.lng], {
        radius: isClicked ? 820 : 680,
        color: isClicked ? "#1390f1" : color,
        weight: isSelectedOwned || isClicked ? 1.8 : 0.75,
        opacity: isSelectedOwned || isClicked ? 0.65 : 0.28,
        fillColor: color,
        fillOpacity: isSelectedOwned || isClicked ? 0.16 : owner ? 0.08 : 0.05,
        interactive: false,
      }).addTo(group);

      const icon = L.divIcon({
        className: "andes-area-pin",
        html: `<div style="display:flex;flex-direction:column;align-items:center;cursor:pointer;transform:translate(-50%,-50%) scale(${isClicked ? 1.07 : 1});transition:transform .12s ease;">
          <div style="display:flex;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;background:${color};color:#ffffff;font-size:11px;font-weight:800;white-space:nowrap;border:${
            isClicked ? "2.5px solid #1390f1" : isSelectedOwned ? "2px solid #ffffff" : "2px solid rgba(255,255,255,0.9)"
          };box-shadow:${
            isClicked || isSelectedOwned
              ? "0 0 0 3px rgba(19,144,241,0.4), 0 4px 12px rgba(0,0,0,.34)"
              : "0 4px 12px rgba(0,0,0,.28)"
          };">
            <span style="display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;border-radius:999px;background:rgba(0,0,0,.26);font-size:9px;">${badgeText}</span>
            <span>${item.name}</span>
          </div>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([item.lat, item.lng], {
        icon,
        zIndexOffset: isClicked ? 450 : isSelectedOwned ? 250 : 100,
      }).addTo(group);

      marker.on("click", () => {
        setClickedAreaName(item.name);
        if (quickAssignOnPinClick && canManageRiders && selectedRider) {
          assignAreaToRider(item, selectedRider);
        }
      });
      marker.bindTooltip(
        `${item.name}${item.pincode ? ` (${item.pincode})` : ""}${
          owner ? ` · Rider: ${owner.name}` : " · UNASSIGNED"
        }${
          quickAssignOnPinClick && canManageRiders && selectedRider
            ? ` — Click to ${owner?.id === selectedRider.id ? "unassign" : `assign to ${selectedRider.name}`}`
            : " — Click to inspect"
        }`,
        { direction: "top", offset: [0, -14] }
      );
    }
  }, [areaItems, riderColorMap, selectedRider, clickedAreaName, canManageRiders, quickAssignOnPinClick, activeBasemap.isDarkSurface]);

  const focusedAreaItem = useMemo(
    () => areaItems.find((a) => a.name === clickedAreaName) || null,
    [areaItems, clickedAreaName]
  );

  const fitAllPuneAreas = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const pts = [
      [STORE_HQ.lat, STORE_HQ.lng],
      ...areaItems.map((a) => [a.lat, a.lng]),
    ];
    map.fitBounds(L.latLngBounds(pts), { padding: [36, 36], maxZoom: 14 });
  };

  return (
    <div className="space-y-4">
      {/* Top Bento KPI Coverage Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="console-bento px-4 py-3.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Assigned Areas</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="tabular font-display text-xl font-bold text-[var(--text-primary)]">{stats.assignedTotal}</span>
            <span className="tabular text-xs font-semibold text-[var(--text-muted)]">/ {stats.totalAreas}</span>
          </div>
        </div>
        <div className="console-bento px-4 py-3.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--sem-amber-fg)" }}>Unassigned Areas</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="tabular font-display text-xl font-bold" style={{ color: "var(--sem-amber-fg)" }}>{stats.unassignedTotal}</span>
            <span className="text-[11px] font-medium text-[var(--text-muted)]">need rider</span>
          </div>
        </div>
        <div className="console-bento px-4 py-3.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em]" style={{ color: "var(--sem-emerald-fg)" }}>Website-{WEBSITE_PUNE_AREAS.length} Coverage</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="tabular font-display text-xl font-bold" style={{ color: "var(--sem-emerald-fg)" }}>{stats.webAssigned}/{stats.webTotal}</span>
            <span className="text-[11px] font-medium text-[var(--text-muted)]">
              {stats.webUnassigned === 0 ? "Complete" : `${stats.webUnassigned} open`}
            </span>
          </div>
        </div>
        <div className="console-bento px-4 py-3.5">
          <div className="text-[10.5px] font-semibold uppercase tracking-[0.04em] text-[var(--text-muted)]">Active Dispatch Riders</div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="tabular font-display text-xl font-bold" style={{ color: "var(--accent)" }}>{stats.activeRidersCount}</span>
            <span className="text-[11px] font-medium text-[var(--text-muted)]">on roster</span>
          </div>
        </div>
      </div>

      {/* Main Dispatch Console */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Control Rail */}
        <div className="space-y-3 lg:col-span-4 xl:col-span-4">
          {/* Rider Selector */}
          <div className="console-bento p-3.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                1. Active Riders ({activeRiders.length})
              </h3>
              {busyArea && (
                <span
                  className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold"
                  style={{
                    backgroundColor: "var(--accent-soft)",
                    borderColor: "var(--accent-border)",
                    color: "var(--accent-ink)",
                  }}
                >
                  <FiRefreshCw size={10} className="animate-spin" /> Saving {busyArea}
                </span>
              )}
            </div>
            <div className="relative mb-2">
              <FiSearch size={12} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
              <input
                value={riderSearch}
                onChange={(e) => setRiderSearch(e.target.value)}
                placeholder="Filter riders..."
                className="console-input py-1.5 pl-8 pr-3 text-xs"
              />
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1 console-scroll">
              {filteredRiders.map((r) => {
                const color = riderColorMap.get(r.id) || "#1390f1";
                const isSel = selectedRider?.id === r.id;
                const cleanAreas = (r.assignedAreas || []).map((a) => directActivatedMatch(a)).filter(Boolean);
                const count = cleanAreas.length;
                const autoOn = r.autoAssignEnabled !== false;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRiderId(r.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                      isSel
                        ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-primary)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-black text-white shadow-sm"
                        style={{ backgroundColor: color }}
                      >
                        {initialsOf(r.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate font-semibold">{r.name || "Rider"}</span>
                          <span
                            role="button"
                            tabIndex={0}
                            title="Toggle auto-assign Yes/No"
                            onClick={async (e) => {
                              e.stopPropagation();
                              if (!canManageRiders || busyArea) return;
                              setBusyArea(r.name || r.id);
                              try {
                                await call("setRiderRole", { riderId: r.id, autoAssignEnabled: !autoOn });
                                emitToast(`Auto-assign for ${r.name}: ${!autoOn ? "Yes" : "No"}.`);
                              } catch (err) {
                                emitError(errText(err));
                              } finally {
                                setBusyArea("");
                              }
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.currentTarget.click();
                              }
                            }}
                            className="shrink-0 rounded border px-1.5 py-0.5 text-[9.5px] font-bold"
                            style={
                              autoOn
                                ? {
                                    backgroundColor: "var(--accent-soft)",
                                    borderColor: "var(--accent-border)",
                                    color: "var(--accent-ink)",
                                  }
                                : {
                                    backgroundColor: "var(--bg-surface)",
                                    borderColor: "var(--border-hairline)",
                                    color: "var(--text-muted)",
                                  }
                            }
                          >
                            Auto: {autoOn ? "Yes" : "No"}
                          </span>
                        </div>
                        <div className="truncate text-[10px] text-[var(--text-muted)]">
                          {count ? cleanAreas.join(", ") : "No regions (skipped from auto-assign)"}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`tabular shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        isSel
                          ? "bg-[var(--accent)] text-white"
                          : "border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Searchable Areas Rail */}
          <div className="console-bento p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                2. Areas ({visibleAreas.length})
              </h3>
              <div className="flex flex-wrap gap-0.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] p-0.5 text-[10px] font-semibold">
                {[
                  ["all", "All"],
                  ["website", `Web ${WEBSITE_PUNE_AREAS.length}`],
                  ["unassigned", "Open"],
                  ["mine", "Selected"],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setAreaFilter(k)}
                    className={`rounded-md px-2 py-0.5 transition-colors ${
                      areaFilter === k
                        ? "bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-[var(--shadow-xs)] ring-1 ring-inset ring-[var(--border-hairline)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative mb-2">
              <FiSearch size={12} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-subtle)]" />
              <input
                value={areaSearch}
                onChange={(e) => setAreaSearch(e.target.value)}
                placeholder="Search Pune locality or pincode..."
                className="console-input py-1.5 pl-8 pr-3 text-xs"
              />
            </div>

            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1 console-scroll">
              {visibleAreas.map((item) => {
                const owner = item.owner;
                const color = owner ? riderColorMap.get(owner.id) : "#d97706";
                const isSelectedOwned = selectedRider && owner && owner.id === selectedRider.id;
                const isFocused = clickedAreaName === item.name;
                return (
                  <div
                    key={item.name}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition-colors ${
                      isFocused
                        ? "border-[var(--accent)] bg-[var(--accent-soft)]"
                        : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] hover:border-[var(--border-strong)]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setClickedAreaName(item.name);
                        mapInstanceRef.current?.setView([item.lat, item.lng], 14, { animate: true });
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: owner ? color : "#f59e0b" }} />
                        <span className="truncate font-semibold text-[var(--text-primary)]">{item.name}</span>
                        {item.isWebsiteArea && (
                          <span
                            className="rounded border px-1 py-0.5 text-[9px] font-bold"
                            style={{
                              backgroundColor: "var(--accent-soft)",
                              borderColor: "var(--accent-border)",
                              color: "var(--accent-ink)",
                            }}
                          >
                            WEB
                          </span>
                        )}
                      </div>
                      <div className="pl-4 text-[10px] font-medium text-[var(--text-muted)]">
                        {owner ? `Rider: ${owner.name}` : "Unassigned · needs rider"}
                      </div>
                    </button>
                    {canManageRiders && selectedRider && (
                      <button
                        type="button"
                        disabled={Boolean(busyArea)}
                        onClick={() => assignAreaToRider(item, selectedRider)}
                        className={`shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-bold transition disabled:opacity-40 ${
                          isSelectedOwned
                            ? "border"
                            : "bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]"
                        }`}
                        style={
                          isSelectedOwned
                            ? {
                                backgroundColor: "var(--sem-rose-bg)",
                                borderColor: "var(--sem-rose-bd)",
                                color: "var(--sem-rose-fg)",
                              }
                            : undefined
                        }
                      >
                        {isSelectedOwned ? (
                          <span className="inline-flex items-center gap-0.5"><FiX size={10} /> Remove</span>
                        ) : (
                          <span className="inline-flex items-center gap-0.5"><FiCheck size={10} /> Assign</span>
                        )}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Full-Height Interactive Map */}
        <div className="console-bento flex flex-col overflow-hidden p-0 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <FiUser size={13} style={{ color: "var(--accent)" }} />
              <span>
                {selectedRider
                  ? `Target Rider: ${selectedRider.name}`
                  : "Select an active rider on the left"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-semibold">
              {canManageRiders && (
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={quickAssignOnPinClick}
                    onChange={(e) => setQuickAssignOnPinClick(e.target.checked)}
                    className="accent-[#1390f1]"
                  />
                  <FiZap size={11} style={{ color: quickAssignOnPinClick ? "var(--sem-amber-fg)" : "var(--text-subtle)" }} />
                  <span>Quick-assign on pin click</span>
                </label>
              )}
              <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Open
              </span>
              <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                <span className="h-2.5 w-2.5 rounded-full bg-[#1390f1]" /> Store HQ
              </span>
            </div>
          </div>

          <div
            className="relative h-[620px] w-full overflow-hidden"
            style={{ backgroundColor: activeBasemap.bgColor }}
          >
            <div ref={mapContainerRef} className="h-full w-full z-0" />

            {/* Floating Map Theme & Navigation Controls */}
            <div className="absolute right-3 top-3 z-[400] flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-0.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 p-1 shadow-[var(--shadow-sm)] backdrop-blur-md">
                <FiLayers size={12} className="ml-1.5 mr-0.5 text-[var(--text-muted)]" />
                {MAP_THEME_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setMapTheme(opt.id)}
                    className={`rounded-lg px-2 py-1 text-[10.5px] font-semibold transition-colors ${
                      mapTheme === opt.id
                        ? "bg-[var(--accent)] text-white"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={fitAllPuneAreas}
                className="console-btn-secondary py-1.5 px-2.5 text-[11px] bg-[var(--bg-surface)]/95 backdrop-blur-md"
              >
                <FiCompass size={12} style={{ color: "var(--accent)" }} /> Fit Pune
              </button>
              <button
                type="button"
                onClick={() => mapInstanceRef.current?.setView([STORE_HQ.lat, STORE_HQ.lng], 14, { animate: true })}
                className="console-btn-secondary py-1.5 px-2.5 text-[11px] bg-[var(--bg-surface)]/95 backdrop-blur-md"
              >
                <FiMapPin size={12} style={{ color: "var(--accent)" }} /> Store HQ
              </button>
            </div>

            {/* Selected Area Inspector Card */}
            {focusedAreaItem && (
              <div className="absolute bottom-3 left-3 right-3 z-[400] flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/95 px-4 py-3 shadow-[var(--shadow-lg)] backdrop-blur-md sm:right-auto sm:min-w-[360px]">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-display text-sm font-bold text-[var(--text-primary)]">{focusedAreaItem.name}</span>
                    {focusedAreaItem.pincode && (
                      <span className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface-2)] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[var(--text-secondary)]">
                        {focusedAreaItem.pincode}
                      </span>
                    )}
                    {focusedAreaItem.isWebsiteArea && (
                      <span
                        className="rounded border px-1.5 py-0.5 text-[10px] font-bold"
                        style={{
                          backgroundColor: "var(--accent-soft)",
                          borderColor: "var(--accent-border)",
                          color: "var(--accent-ink)",
                        }}
                      >
                        Website {WEBSITE_PUNE_AREAS.length}
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-medium text-[var(--text-secondary)]">
                    {focusedAreaItem.owner ? (
                      <span>
                        Assigned to{" "}
                        <strong className="text-[var(--text-primary)]">{focusedAreaItem.owner.name}</strong>
                      </span>
                    ) : (
                      <span style={{ color: "var(--sem-amber-fg)" }}>Unassigned zone (ready for pickup rider)</span>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {canManageRiders && selectedRider && (
                    <>
                      {focusedAreaItem.owner?.id !== selectedRider.id ? (
                        <button
                          type="button"
                          disabled={Boolean(busyArea)}
                          onClick={() => assignAreaToRider(focusedAreaItem, selectedRider)}
                          className="console-btn-primary py-1.5 px-3 text-xs"
                        >
                          <FiCheck size={12} />
                          {focusedAreaItem.owner ? `Reassign to ${selectedRider.name}` : `Assign to ${selectedRider.name}`}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(busyArea)}
                          onClick={() => assignAreaToRider(focusedAreaItem, selectedRider, true)}
                          className="inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-bold disabled:opacity-45"
                          style={{
                            backgroundColor: "var(--sem-rose-bg)",
                            borderColor: "var(--sem-rose-bd)",
                            color: "var(--sem-rose-fg)",
                          }}
                        >
                          <FiX size={12} /> Remove
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setClickedAreaName("")}
                    className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface-2)] hover:text-[var(--text-primary)]"
                    title="Close inspector"
                  >
                    <FiX size={14} />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
