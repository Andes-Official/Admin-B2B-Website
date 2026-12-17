import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { FiCheck, FiLayers, FiMapPin, FiPlus, FiSearch, FiX } from "react-icons/fi";
import {
  ALL_PUNE_AREAS,
  STORE_HQ,
  normalizeAreaKey,
} from "../../utils/puneAreas";

const TILE_PRESETS = {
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
};

export default function AreaPickerPopover({
  open,
  title,
  subtitle,
  initialAreas = [],
  claimedByOther = new Map(), // Map<areaKeyLower, labelString>
  showApplyAllShelvesOption = false,
  onSave,
  onClose,
}) {
  const [selected, setSelected] = useState([]);
  const [search, setSearch] = useState("");
  const [customArea, setCustomArea] = useState("");
  const [applyAllShelves, setApplyAllShelves] = useState(false);
  const [saving, setSaving] = useState(false);
  const [basemap, setBasemap] = useState("osm");

  const mapRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const tileLayerRef = useRef(null);
  const markersLayerRef = useRef(null);

  useEffect(() => {
    if (open) {
      setSelected(Array.isArray(initialAreas) ? [...initialAreas] : []);
      setSearch("");
      setCustomArea("");
      setApplyAllShelves(false);
    }
  }, [open, initialAreas]);

  const selectedKeys = useMemo(
    () => new Set(selected.map((x) => normalizeAreaKey(x)).filter(Boolean)),
    [selected]
  );

  const toggleArea = (areaName) => {
    const key = normalizeAreaKey(areaName);
    if (!key) return;
    setSelected((prev) => {
      const exists = prev.some((x) => normalizeAreaKey(x) === key || x.toLowerCase() === areaName.toLowerCase());
      if (exists) {
        return prev.filter((x) => normalizeAreaKey(x) !== key && x.toLowerCase() !== areaName.toLowerCase());
      }
      return [...prev, areaName];
    });
  };

  useEffect(() => {
    if (!open || !mapRef.current) return undefined;
    const container = mapRef.current;
    const map = L.map(container, {
      center: [18.508, 73.816],
      zoom: 12,
      zoomControl: true,
    });
    const preset = TILE_PRESETS[basemap] || TILE_PRESETS.osm;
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
    const timer = window.setTimeout(() => map.invalidateSize({ animate: false }), 120);

    return () => {
      window.clearTimeout(timer);
      ro?.disconnect();
      map.remove();
      mapInstanceRef.current = null;
      tileLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, [open]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!open || !map) return;
    const preset = TILE_PRESETS[basemap] || TILE_PRESETS.osm;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    tileLayerRef.current = L.tileLayer(preset.url, preset.options).addTo(map);
    tileLayerRef.current.bringToBack();
  }, [open, basemap]);

  useEffect(() => {
    const layer = markersLayerRef.current;
    if (!open || !layer) return;
    layer.clearLayers();

    L.circleMarker([STORE_HQ.lat, STORE_HQ.lng], {
      radius: 7,
      color: "#112d25",
      fillColor: "#bceb90",
      fillOpacity: 1,
      weight: 2.5,
    })
      .bindTooltip("Store HQ")
      .addTo(layer);

    for (const area of ALL_PUNE_AREAS) {
      const isSelected = selectedKeys.has(area.name.toLowerCase());
      const otherOwner = claimedByOther.get(area.name.toLowerCase());
      const color = isSelected ? "#059669" : otherOwner ? "#64748b" : "#d97706";
      const icon = L.divIcon({
        className: "andes-picker-pin",
        html: `<div style="transform:translate(-50%,-50%);padding:3px 7px;border-radius:999px;background:${color};color:#fff;font-size:10px;font-weight:800;white-space:nowrap;border:${
          isSelected ? "2px solid #bceb90" : "1.5px solid #fff"
        };box-shadow:0 3px 8px rgba(15,23,42,.24);cursor:pointer;">${area.name}</div>`,
        iconSize: [0, 0],
        iconAnchor: [0, 0],
      });
      const marker = L.marker([area.lat, area.lng], { icon }).addTo(layer);
      marker.on("click", () => toggleArea(area.name));
      marker.bindTooltip(
        otherOwner ? `${area.name} (Currently on ${otherOwner})` : `${area.name}${area.pincode ? ` (${area.pincode})` : ""}`,
        { direction: "top" }
      );
    }
  }, [open, selectedKeys, claimedByOther]);

  const filteredAreas = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = ALL_PUNE_AREAS.filter((a) => !q || a.name.toLowerCase().includes(q) || a.pincode.includes(q));
    const extraCustom = selected.filter(
      (s) => !ALL_PUNE_AREAS.some((a) => normalizeAreaKey(a.name) === normalizeAreaKey(s))
    );
    return {
      list,
      extraCustom: extraCustom.filter((c) => !q || c.toLowerCase().includes(q)),
    };
  }, [search, selected]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-900/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="my-auto w-full max-w-4xl rounded-2xl bg-white shadow-2xl border border-slate-200" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <FiMapPin className="text-emerald-700" size={16} />
              {title}
            </h3>
            {subtitle && <p className="mt-0.5 text-xs font-medium text-slate-500">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <FiX size={18} />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-12">
          <div className="space-y-3 md:col-span-5">
            <div className="relative">
              <FiSearch size={13} className="absolute left-3 top-2.5 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Pune areas or pincode..."
                className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 text-xs font-semibold outline-none focus:border-emerald-600"
              />
            </div>

            <div className="flex max-h-64 flex-wrap gap-1.5 overflow-y-auto rounded-xl border border-slate-100 bg-slate-50/70 p-2.5">
              {filteredAreas.list.map((area) => {
                const isSel = selectedKeys.has(area.name.toLowerCase());
                const otherOwner = claimedByOther.get(area.name.toLowerCase());
                return (
                  <button
                    key={area.name}
                    type="button"
                    onClick={() => toggleArea(area.name)}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
                      isSel
                        ? "border-emerald-600 bg-emerald-600 text-white shadow-sm"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {isSel && <FiCheck size={11} />}
                    <span>{area.name}</span>
                    {area.isWebsiteArea && (
                      <span className={`rounded px-1 text-[9px] font-black ${isSel ? "bg-white/20 text-white" : "bg-blue-50 text-blue-700"}`}>
                        Web
                      </span>
                    )}
                    {otherOwner && !isSel && (
                      <span className="text-[9px] font-semibold text-amber-700">({otherOwner})</span>
                    )}
                  </button>
                );
              })}
              {filteredAreas.extraCustom.map((name) => (
                <button
                  key={name}
                  type="button"
                  onClick={() => toggleArea(name)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-600 bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-sm"
                >
                  <FiCheck size={11} /> {name}
                </button>
              ))}
            </div>

            <div className="flex gap-1.5">
              <input
                value={customArea}
                onChange={(e) => setCustomArea(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const clean = customArea.trim();
                    if (clean) {
                      toggleArea(clean);
                      setCustomArea("");
                    }
                  }
                }}
                placeholder="Add custom locality..."
                className="flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold outline-none focus:border-emerald-600"
              />
              <button
                type="button"
                onClick={() => {
                  const clean = customArea.trim();
                  if (clean) {
                    toggleArea(clean);
                    setCustomArea("");
                  }
                }}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                <FiPlus size={12} /> Add
              </button>
            </div>

            {showApplyAllShelvesOption && (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">
                <input
                  type="checkbox"
                  checked={applyAllShelves}
                  onChange={(e) => setApplyAllShelves(e.target.checked)}
                />
                <span>Also overwrite custom shelf areas on this rack</span>
              </label>
            )}
          </div>

          <div className="space-y-2 md:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-600">
              <span>Click pins to toggle ({selected.length} selected)</span>
              <div className="flex items-center gap-2.5 text-[10px]">
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-emerald-600" /> Selected</span>
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-slate-500" /> Other Rack</span>
                <span className="inline-flex items-center gap-1"><span className="h-2 w-2 rounded-full bg-amber-600" /> Open</span>
              </div>
            </div>
            <div className="relative h-[340px] w-full overflow-hidden rounded-xl border border-slate-200 shadow-sm">
              <div ref={mapRef} className="h-full w-full z-0" />
              <div className="absolute right-2.5 top-2.5 z-[400] flex items-center gap-1 rounded-xl border border-slate-200/90 bg-white/95 p-1 shadow-sm backdrop-blur-sm">
                <FiLayers size={11} className="ml-1 text-slate-500" />
                {Object.entries(TILE_PRESETS).map(([key, cfg]) => (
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
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50/70 px-5 py-3">
          <button
            type="button"
            onClick={() => setSelected([])}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
          >
            Clear All
          </button>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  await onSave(selected, { applyAllShelves });
                  onClose();
                } finally {
                  setSaving(false);
                }
              }}
              className="rounded-xl bg-[#112d25] px-4 py-2 text-xs font-extrabold text-[#bceb90] hover:bg-[#1a4337] disabled:opacity-50 shadow-sm"
            >
              {saving ? "Saving..." : `Save Areas (${selected.length})`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
