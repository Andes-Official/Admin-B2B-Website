import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { httpsCallable } from "firebase/functions";
import { FiCheck, FiMapPin, FiRefreshCw, FiUser, FiX } from "react-icons/fi";
import { functions } from "../../firebase";
import {
  ALL_PUNE_AREAS,
  STORE_HQ,
  WEBSITE_PUNE_AREAS,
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

function initialsOf(name) {
  const parts = String(name || "R").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return String(parts[0] || "R").slice(0, 2).toUpperCase();
}

export default function RiderAreaMap({ riders, canManageRiders = true, onToast, onError }) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const layerGroupRef = useRef(null);

  const activeRiders = useMemo(
    () =>
      (riders || [])
        .filter((r) => !r.removedAt && r.isActive !== false)
        .sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""))),
    [riders]
  );

  const [selectedRiderId, setSelectedRiderId] = useState("");
  const [areaFilter, setAreaFilter] = useState("all"); // all | website | unassigned
  const [busyArea, setBusyArea] = useState("");
  const [clickedAreaName, setClickedAreaName] = useState("");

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
        const key = normalizeAreaKey(rawArea);
        if (key && !ownerByKey.has(key)) {
          ownerByKey.set(key, { rider: r, rawName: rawArea });
        }
      }
    }

    const items = [];
    const seenKeys = new Set();
    for (const area of ALL_PUNE_AREAS) {
      const key = area.name.toLowerCase();
      seenKeys.add(key);
      const hit = ownerByKey.get(key) || null;
      items.push({
        ...area,
        owner: hit?.rider || null,
        storedAreaLabel: hit?.rawName || area.name,
      });
    }

    let extraIdx = 0;
    for (const r of activeRiders) {
      for (const rawArea of r.assignedAreas || []) {
        const key = normalizeAreaKey(rawArea);
        if (!key || seenKeys.has(key)) continue;
        seenKeys.add(key);
        const angle = (extraIdx * 52) * (Math.PI / 180);
        extraIdx += 1;
        items.push({
          name: rawArea,
          lat: STORE_HQ.lat + Math.sin(angle) * 0.025,
          lng: STORE_HQ.lng + Math.cos(angle) * 0.025,
          pincode: "",
          isWebsiteArea: false,
          approximate: true,
          owner: r,
          storedAreaLabel: rawArea,
        });
      }
    }
    return items;
  }, [activeRiders]);

  const selectedRider = useMemo(
    () => activeRiders.find((r) => r.id === selectedRiderId) || null,
    [activeRiders, selectedRiderId]
  );

  const websiteStats = useMemo(() => {
    const total = WEBSITE_PUNE_AREAS.length;
    const assigned = areaItems.filter((a) => a.isWebsiteArea && a.owner).length;
    return { total, assigned, unassigned: total - assigned };
  }, [areaItems]);

  const visibleAreas = useMemo(() => {
    return areaItems.filter((a) => {
      if (areaFilter === "website") return a.isWebsiteArea;
      if (areaFilter === "unassigned") return !a.owner;
      return true;
    });
  }, [areaItems, areaFilter]);

  const assignAreaToRider = async (areaItem, targetRider) => {
    if (!canManageRiders || !targetRider || busyArea) return;
    setBusyArea(areaItem.name);
    try {
      const currentOwner = areaItem.owner;
      if (currentOwner && currentOwner.id === targetRider.id) {
        const nextAreas = (currentOwner.assignedAreas || []).filter(
          (x) => normalizeAreaKey(x) !== normalizeAreaKey(areaItem.name) && x !== areaItem.storedAreaLabel
        );
        await call("setRiderRole", { riderId: currentOwner.id, assignedAreas: nextAreas });
        onToast?.(`Removed ${areaItem.name} from ${currentOwner.name}.`);
        return;
      }

      if (currentOwner && currentOwner.id !== targetRider.id) {
        const prevNextAreas = (currentOwner.assignedAreas || []).filter(
          (x) => normalizeAreaKey(x) !== normalizeAreaKey(areaItem.name) && x !== areaItem.storedAreaLabel
        );
        await call("setRiderRole", { riderId: currentOwner.id, assignedAreas: prevNextAreas });
      }

      const existing = (targetRider.assignedAreas || []).filter(
        (x) => normalizeAreaKey(x) !== normalizeAreaKey(areaItem.name)
      );
      const nextTargetAreas = [...existing, areaItem.name];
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
    if (!mapContainerRef.current || mapInstanceRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [18.508, 73.816],
      zoom: 13,
      zoomControl: true,
    });
    L.tileLayer("https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png", {
      attribution: "&copy; OpenStreetMap &copy; CARTO",
      maxZoom: 18,
    }).addTo(map);
    const group = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();

    // 10km Store Service Radius & Store HQ Marker
    L.circle([STORE_HQ.lat, STORE_HQ.lng], {
      radius: STORE_HQ.radiusKm * 1000,
      color: "#112d25",
      weight: 1.25,
      dashArray: "5 5",
      fillColor: "#112d25",
      fillOpacity: 0.03,
    }).addTo(group);

    const hqIcon = L.divIcon({
      className: "andes-map-hq-pin",
      html: `<div style="display:flex;align-items:center;gap:4px;background:#112d25;color:#bceb90;padding:4px 8px;border-radius:999px;font-size:11px;font-weight:800;white-space:nowrap;border:2px solid #ffffff;box-shadow:0 4px 10px rgba(0,0,0,.22);">HQ Store</div>`,
      iconSize: [74, 24],
      iconAnchor: [37, 12],
    });
    L.marker([STORE_HQ.lat, STORE_HQ.lng], { icon: hqIcon }).addTo(group);

    for (const item of areaItems) {
      const owner = item.owner;
      const color = owner ? riderColorMap.get(owner.id) || "#059669" : item.isWebsiteArea ? "#d97706" : "#64748b";
      const isSelectedOwned = selectedRider && owner && owner.id === selectedRider.id;
      const isClicked = clickedAreaName === item.name;
      const badgeText = owner ? initialsOf(owner.name) : "!";

      const icon = L.divIcon({
        className: "andes-area-pin",
        html: `<div style="display:flex;flex-direction:column;align-items:center;cursor:pointer;transform:translate(-50%,-50%);">
          <div style="display:flex;align-items:center;gap:4px;padding:3px 7px;border-radius:999px;background:${color};color:#ffffff;font-size:11px;font-weight:800;white-space:nowrap;border:${
            isClicked ? "2.5px solid #0f172a" : isSelectedOwned ? "2px solid #bceb90" : "2px solid #ffffff"
          };box-shadow:0 3px 10px rgba(15,23,42,.24);">
            <span style="display:inline-flex;width:16px;height:16px;align-items:center;justify-content:center;border-radius:999px;background:rgba(0,0,0,.24);font-size:9px;">${badgeText}</span>
            <span>${item.name}</span>
          </div>
        </div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });

      const marker = L.marker([item.lat, item.lng], { icon }).addTo(group);
      marker.on("click", () => {
        setClickedAreaName(item.name);
        if (canManageRiders && selectedRider) {
          assignAreaToRider(item, selectedRider);
        }
      });
      marker.bindTooltip(
        `${item.name}${item.pincode ? ` (${item.pincode})` : ""}${
          owner ? ` · Rider: ${owner.name}` : " · UNASSIGNED"
        }${canManageRiders && selectedRider ? ` — Click to ${owner?.id === selectedRider.id ? "unassign" : `assign to ${selectedRider.name}`}` : ""}`,
        { direction: "top", offset: [0, -14] }
      );
    }
  }, [areaItems, riderColorMap, selectedRider, clickedAreaName, canManageRiders]);

  const focusedAreaItem = useMemo(
    () => areaItems.find((a) => a.name === clickedAreaName) || null,
    [areaItems, clickedAreaName]
  );

  return (
    <div className="space-y-4">
      {/* Top Coverage Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-3 py-1 font-extrabold text-emerald-900">
            <FiMapPin size={12} /> {websiteStats.assigned}/{websiteStats.total} Website Areas Covered
          </span>
          {websiteStats.unassigned > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-50 px-3 py-1 font-extrabold text-amber-900">
              {websiteStats.unassigned} Unassigned Website Area{websiteStats.unassigned === 1 ? "" : "s"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-3 py-1 font-bold text-blue-800">
              All website areas covered
            </span>
          )}
        </div>
        <div className="text-xs font-semibold text-slate-500">
          {selectedRider ? (
            <span>
              Click any area pin on the map to assign/unassign it to{" "}
              <strong className="text-slate-900">{selectedRider.name}</strong>
            </span>
          ) : (
            "Select an active rider to assign areas."
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Left Control Rail: Riders & Area Filter List */}
        <div className="space-y-3 lg:col-span-4">
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">
                1. Pick Active Rider ({activeRiders.length})
              </h3>
              {busyArea && (
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700">
                  <FiRefreshCw size={11} className="animate-spin" /> Saving {busyArea}...
                </span>
              )}
            </div>
            <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1">
              {activeRiders.map((r) => {
                const color = riderColorMap.get(r.id) || "#2563eb";
                const isSel = selectedRider?.id === r.id;
                const count = (r.assignedAreas || []).length;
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
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-black text-white"
                        style={{ backgroundColor: color }}
                      >
                        {initialsOf(r.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate font-extrabold">{r.name || "Rider"}</div>
                        <div className={`truncate text-[10px] ${isSel ? "text-slate-300" : "text-slate-500"}`}>
                          {count ? (r.assignedAreas || []).join(", ") : "No areas assigned"}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-black ${
                        isSel ? "bg-[#bceb90] text-[#112d25]" : "bg-white text-slate-600 border border-slate-200"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-black uppercase tracking-wider text-slate-500">
                2. Areas ({visibleAreas.length})
              </h3>
              <div className="flex gap-1 rounded-lg bg-slate-100 p-0.5 text-[10px] font-bold">
                {[
                  ["all", "All"],
                  ["website", "Website (14)"],
                  ["unassigned", "Unassigned"],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setAreaFilter(k)}
                    className={`rounded-md px-2 py-1 ${
                      areaFilter === k ? "bg-white text-slate-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>
            <div className="max-h-64 space-y-1 overflow-y-auto pr-1">
              {visibleAreas.map((item) => {
                const owner = item.owner;
                const color = owner ? riderColorMap.get(owner.id) : "#d97706";
                const isSelectedOwned = selectedRider && owner && owner.id === selectedRider.id;
                return (
                  <div
                    key={item.name}
                    className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-slate-50/50 px-2.5 py-1.5 text-xs"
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
                        className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-extrabold transition ${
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

        {/* Right Interactive Leaflet Map */}
        <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/70 px-4 py-2.5 text-xs">
            <div className="flex items-center gap-2 font-extrabold text-slate-900">
              <FiUser size={13} className="text-emerald-700" />
              {focusedAreaItem ? (
                <span>
                  {focusedAreaItem.name}
                  {focusedAreaItem.pincode ? ` (${focusedAreaItem.pincode})` : ""} ·{" "}
                  {focusedAreaItem.owner ? `Covered by ${focusedAreaItem.owner.name}` : "Unassigned"}
                </span>
              ) : (
                "Pune Service Areas Map (Store HQ + 10 km radius)"
              )}
            </div>
            <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-amber-500" /> Unassigned
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#112d25]" /> Store HQ
              </span>
            </div>
          </div>
          <div ref={mapContainerRef} className="h-[540px] w-full z-0" />
        </div>
      </div>
    </div>
  );
}
