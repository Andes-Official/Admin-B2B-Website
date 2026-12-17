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
import { functions } from "../../firebase";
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
  "#2563eb",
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

const TILE_LAYERS = {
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

function initialsOf(name) {
  const parts = String(name || "R").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(parts[0] || "R").slice(0, 2).toUpperCase();
}

export default function RiderAreaMap({ riders, canManageRiders = true, onToast, onError }) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayerRef = useRef(null);
  const layerGroupRef = useRef(null);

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
  const [basemap, setBasemap] = useState("osm");
  const [quickAssignOnPinClick, setQuickAssignOnPinClick] = useState(true);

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
        onToast?.(`Removed ${areaItem.name} from ${ownerToClear.name}.`);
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
      onToast?.(
        currentOwner
          ? `Reassigned ${areaItem.name}: ${currentOwner.name} -> ${targetRider.name}.`
          : `Assigned ${areaItem.name} to ${targetRider.name}.`
      );
    } catch (err) {
      onError?.(errText(err));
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
    const preset = TILE_LAYERS[basemap] || TILE_LAYERS.osm;
    const tile = L.tileLayer(preset.url, preset.options).addTo(map);
    const group = L.layerGroup().addTo(map);

    mapInstanceRef.current = map;
    tileLayerRef.current = tile;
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
      tileLayerRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const preset = TILE_LAYERS[basemap] || TILE_LAYERS.osm;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = L.tileLayer(preset.url, preset.options).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [basemap]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();

    // 10km Store Service Radius & Store HQ Marker
    L.circle([STORE_HQ.lat, STORE_HQ.lng], {
      radius: STORE_HQ.radiusKm * 1000,
      color: "#112d25",
      weight: 1.5,
      dashArray: "6 6",
      fillColor: "#112d25",
      fillOpacity: 0.035,
    }).addTo(group);

    const hqIcon = L.divIcon({
      className: "andes-map-hq-pin",
      html: `<div style="display:flex;align-items:center;gap:5px;background:#112d25;color:#bceb90;padding:5px 10px;border-radius:999px;font-size:11px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 6px 14px rgba(15,23,42,.28);">HQ Store</div>`,
      iconSize: [86, 26],
      iconAnchor: [43, 13],
    });
    L.marker([STORE_HQ.lat, STORE_HQ.lng], { icon: hqIcon, zIndexOffset: 500 })
      .bindTooltip("Andes Dark Store HQ (10 km radius)")
      .addTo(group);

    for (const item of areaItems) {
      const owner = item.owner;
      const color = owner ? riderColorMap.get(owner.id) || "#059669" : item.isWebsiteArea ? "#d97706" : "#64748b";
      const isSelectedOwned = selectedRider && owner && owner.id === selectedRider.id;
      const isClicked = clickedAreaName === item.name;
      const badgeText = owner ? initialsOf(owner.name) : "!";

      // Soft zone coverage halo
      L.circle([item.lat, item.lng], {
        radius: isClicked ? 820 : 680,
        color,
        weight: isSelectedOwned || isClicked ? 1.5 : 0.75,
        opacity: isSelectedOwned || isClicked ? 0.55 : 0.25,
        fillColor: color,
        fillOpacity: isSelectedOwned || isClicked ? 0.14 : owner ? 0.07 : 0.05,
        interactive: false,
      }).addTo(group);

      const icon = L.divIcon({
        className: "andes-area-pin",
        html: `<div style="display:flex;flex-direction:column;align-items:center;cursor:pointer;transform:translate(-50%,-50%) scale(${isClicked ? 1.07 : 1});transition:transform .12s ease;">
          <div style="display:flex;align-items:center;gap:5px;padding:3px 8px;border-radius:999px;background:${color};color:#ffffff;font-size:11px;font-weight:800;white-space:nowrap;border:${
            isClicked ? "2.5px solid #0f172a" : isSelectedOwned ? "2px solid #bceb90" : "2px solid #ffffff"
          };box-shadow:0 4px 12px rgba(15,23,42,.26);">
            <span style="display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;border-radius:999px;background:rgba(0,0,0,.25);font-size:9px;">${badgeText}</span>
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
  }, [areaItems, riderColorMap, selectedRider, clickedAreaName, canManageRiders, quickAssignOnPinClick]);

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
      {/* Top KPI Coverage Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Assigned Areas</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-black text-slate-900">{stats.assignedTotal}</span>
            <span className="text-xs font-bold text-slate-400">/ {stats.totalAreas}</span>
          </div>
        </div>
        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 px-4 py-3 shadow-sm">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-700">Unassigned Areas</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-black text-amber-900">{stats.unassignedTotal}</span>
            <span className="text-[11px] font-bold text-amber-700">need rider</span>
          </div>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 px-4 py-3 shadow-sm">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">Website-{WEBSITE_PUNE_AREAS.length} Coverage</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-black text-emerald-950">{stats.webAssigned}/{stats.webTotal}</span>
            <span className="text-[11px] font-bold text-emerald-700">
              {stats.webUnassigned === 0 ? "Complete" : `${stats.webUnassigned} open`}
            </span>
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
          <div className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Active Dispatch Riders</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-xl font-black text-slate-900">{stats.activeRidersCount}</span>
            <span className="text-[11px] font-bold text-slate-500">on roster</span>
          </div>
        </div>
      </div>

      {/* Main Dispatch Console */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Control Rail */}
        <div className="space-y-3 lg:col-span-4 xl:col-span-4">
          {/* Rider Selector */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                1. Active Rider ({activeRiders.length})
              </h3>
              {busyArea && (
                <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[10px] font-extrabold text-blue-700">
                  <FiRefreshCw size={10} className="animate-spin" /> Saving {busyArea}
                </span>
              )}
            </div>
            <div className="relative mb-2">
              <FiSearch size={12} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                value={riderSearch}
                onChange={(e) => setRiderSearch(e.target.value)}
                placeholder="Filter riders..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs font-semibold outline-none focus:border-emerald-600"
              />
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {filteredRiders.map((r) => {
                const color = riderColorMap.get(r.id) || "#2563eb";
                const isSel = selectedRider?.id === r.id;
                const cleanAreas = (r.assignedAreas || []).map((a) => directActivatedMatch(a)).filter(Boolean);
                const count = cleanAreas.length;
                const autoOn = r.autoAssignEnabled !== false;
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedRiderId(r.id)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition ${
                      isSel
                        ? "border-slate-900 bg-slate-900 text-white shadow-sm"
                        : "border-slate-200 bg-slate-50/70 text-slate-800 hover:bg-slate-100"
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
                          <span className="truncate font-extrabold">{r.name || "Rider"}</span>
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
                                onToast?.(`Auto-assign for ${r.name}: ${!autoOn ? "Yes" : "No"}.`);
                              } catch (err) {
                                onError?.(errText(err));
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
                            className={`shrink-0 rounded px-1.5 py-0.2 text-[9.5px] font-black ${
                              autoOn
                                ? isSel
                                  ? "bg-blue-500 text-white"
                                  : "bg-blue-50 text-blue-700"
                                : "bg-slate-200 text-slate-600"
                            }`}
                          >
                            Auto: {autoOn ? "Yes" : "No"}
                          </span>
                        </div>
                        <div className={`truncate text-[10px] ${isSel ? "text-slate-300" : "text-slate-500"}`}>
                          {count ? cleanAreas.join(", ") : "No regions (skipped from auto-assign)"}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${
                        isSel ? "bg-[#bceb90] text-[#112d25]" : "bg-white text-slate-700 border border-slate-200"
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
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-sm">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-600">
                2. Areas ({visibleAreas.length})
              </h3>
              <div className="flex flex-wrap gap-1 rounded-lg bg-slate-100 p-0.5 text-[10px] font-bold">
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
                    className={`rounded-md px-2 py-0.5 transition ${
                      areaFilter === k ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            <div className="relative mb-2">
              <FiSearch size={12} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                value={areaSearch}
                onChange={(e) => setAreaSearch(e.target.value)}
                placeholder="Search Pune locality or pincode..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs font-semibold outline-none focus:border-emerald-600"
              />
            </div>

            <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
              {visibleAreas.map((item) => {
                const owner = item.owner;
                const color = owner ? riderColorMap.get(owner.id) : "#d97706";
                const isSelectedOwned = selectedRider && owner && owner.id === selectedRider.id;
                const isFocused = clickedAreaName === item.name;
                return (
                  <div
                    key={item.name}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition ${
                      isFocused
                        ? "border-emerald-500 bg-emerald-50/40"
                        : "border-slate-200/80 bg-slate-50/50 hover:bg-slate-100/70"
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
                        <span className="truncate font-extrabold text-slate-900">{item.name}</span>
                        {item.isWebsiteArea && (
                          <span className="rounded bg-blue-50 px-1 py-0.5 text-[9px] font-bold text-blue-700">WEB</span>
                        )}
                      </div>
                      <div className="pl-4 text-[10px] font-semibold text-slate-500">
                        {owner ? `Rider: ${owner.name}` : "Unassigned · needs rider"}
                      </div>
                    </button>
                    {canManageRiders && selectedRider && (
                      <button
                        type="button"
                        disabled={Boolean(busyArea)}
                        onClick={() => assignAreaToRider(item, selectedRider)}
                        className={`shrink-0 rounded-lg px-2.5 py-1 text-[10px] font-extrabold transition ${
                          isSelectedOwned
                            ? "border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                            : "bg-[#112d25] text-[#bceb90] hover:bg-[#1a4337]"
                        } disabled:opacity-40`}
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
        <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 font-extrabold text-slate-900">
              <FiUser size={13} className="text-emerald-700" />
              <span>
                {selectedRider
                  ? `Target Rider: ${selectedRider.name}`
                  : "Select an active rider on the left"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-bold">
              {canManageRiders && (
                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-slate-700">
                  <input
                    type="checkbox"
                    checked={quickAssignOnPinClick}
                    onChange={(e) => setQuickAssignOnPinClick(e.target.checked)}
                  />
                  <FiZap size={11} className={quickAssignOnPinClick ? "text-amber-500" : "text-slate-400"} />
                  <span>Quick-assign on pin click</span>
                </label>
              )}
              <span className="inline-flex items-center gap-1 text-slate-500">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Open
              </span>
              <span className="inline-flex items-center gap-1 text-slate-500">
                <span className="h-2.5 w-2.5 rounded-full bg-[#112d25]" /> Store HQ
              </span>
            </div>
          </div>

          <div className="relative h-[620px] w-full overflow-hidden">
            <div ref={mapContainerRef} className="h-full w-full z-0" />

            {/* Floating Map Layer & Navigation Controls */}
            <div className="absolute right-3 top-3 z-[400] flex flex-wrap items-center gap-1.5">
              <div className="flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-md backdrop-blur-sm">
                <FiLayers size={12} className="ml-1.5 text-slate-500" />
                {Object.entries(TILE_LAYERS).map(([key, cfg]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setBasemap(key)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition ${
                      basemap === key ? "bg-[#112d25] text-[#bceb90]" : "text-slate-600 hover:bg-slate-100"
                    }`}
                  >
                    {cfg.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={fitAllPuneAreas}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-[11px] font-extrabold text-slate-800 shadow-md backdrop-blur-sm hover:bg-white"
              >
                <FiCompass size={12} className="text-emerald-700" /> Fit Pune
              </button>
              <button
                type="button"
                onClick={() => mapInstanceRef.current?.setView([STORE_HQ.lat, STORE_HQ.lng], 14, { animate: true })}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 px-2.5 py-1.5 text-[11px] font-extrabold text-slate-800 shadow-md backdrop-blur-sm hover:bg-white"
              >
                <FiMapPin size={12} className="text-[#112d25]" /> Store HQ
              </button>
            </div>

            {/* Selected Area Inspector Card */}
            {focusedAreaItem && (
              <div className="absolute bottom-3 left-3 right-3 z-[400] flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 bg-white/95 px-4 py-3 shadow-xl backdrop-blur-sm sm:right-auto sm:min-w-[360px]">
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-sm font-black text-slate-900">{focusedAreaItem.name}</span>
                    {focusedAreaItem.pincode && (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600">
                        {focusedAreaItem.pincode}
                      </span>
                    )}
                    {focusedAreaItem.isWebsiteArea && (
                      <span className="rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-extrabold text-blue-700">
                        Website {WEBSITE_PUNE_AREAS.length}
                      </span>
                    )}
                  </div>
                  <div className="text-xs font-semibold text-slate-600">
                    {focusedAreaItem.owner ? (
                      <span>
                        Assigned to{" "}
                        <strong className="text-slate-900">{focusedAreaItem.owner.name}</strong>
                      </span>
                    ) : (
                      <span className="text-amber-700">Unassigned zone (ready for pickup rider)</span>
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
                          className="inline-flex items-center gap-1 rounded-xl bg-[#112d25] px-3 py-1.5 text-xs font-extrabold text-[#bceb90] hover:bg-[#1a4337] disabled:opacity-45"
                        >
                          <FiCheck size={12} />
                          {focusedAreaItem.owner ? `Reassign to ${selectedRider.name}` : `Assign to ${selectedRider.name}`}
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={Boolean(busyArea)}
                          onClick={() => assignAreaToRider(focusedAreaItem, selectedRider, true)}
                          className="inline-flex items-center gap-1 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-extrabold text-rose-700 hover:bg-rose-100 disabled:opacity-45"
                        >
                          <FiX size={12} /> Remove
                        </button>
                      )}
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setClickedAreaName("")}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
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
