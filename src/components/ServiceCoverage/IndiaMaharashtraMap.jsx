import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { FiArrowRight, FiCrosshair } from "react-icons/fi";
import { STORE_HQ } from "../../utils/puneAreas";

// Accurate geographic boundary polygon for Maharashtra (lat, lng)
const MAHARASHTRA_COORDS = [
  [20.13, 72.76],
  [20.78, 72.92],
  [21.18, 73.68],
  [21.62, 74.22],
  [21.38, 75.15],
  [21.48, 76.18],
  [21.68, 77.32],
  [21.52, 78.75],
  [21.25, 80.18],
  [20.52, 80.58],
  [19.35, 80.42],
  [18.82, 79.92],
  [19.15, 78.65],
  [18.85, 77.95],
  [18.18, 77.52],
  [17.68, 76.78],
  [17.25, 76.15],
  [16.82, 75.35],
  [16.38, 74.55],
  [15.65, 74.02],
  [15.72, 73.68],
  [16.65, 73.32],
  [17.92, 73.02],
  [18.95, 72.82],
  [19.72, 72.72],
];

// Outer India bounding mask (dimming everything outside Maharashtra)
const WORLD_RING = [
  [40, 55],
  [40, 105],
  [0, 105],
  [0, 55],
];

export default function IndiaMaharashtraMap({
  activeCount = 0,
  highDemandCount = 0,
  inactiveCount = 0,
  serviceRadiusKm = 10,
  onSelectPune,
  compact = false,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);

  useEffect(() => {
    if (!containerRef.current) return undefined;

    const map = L.map(containerRef.current, {
      center: [21.2, 78.6],
      zoom: compact ? 4 : 5,
      minZoom: 4,
      maxZoom: 10,
      zoomControl: false,
      attributionControl: false,
      maxBounds: [
        [5.5, 65.0],
        [37.5, 98.5],
      ],
    });

    // Real high-resolution Esri Dark Gray Canvas tiles (zero API key!)
    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 16 }
    ).addTo(map);
    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
      { maxZoom: 16, opacity: 0.7 }
    ).addTo(map);

    // Subtle dark veil everywhere OUTSIDE Maharashtra so Maharashtra pops cleanly
    L.polygon([WORLD_RING, MAHARASHTRA_COORDS], {
      color: "transparent",
      fillColor: "#06110e",
      fillOpacity: 0.56,
      interactive: false,
    }).addTo(map);

    // Highlighted Maharashtra polygon
    const mhPoly = L.polygon(MAHARASHTRA_COORDS, {
      color: "#6ee7b7",
      weight: 2.2,
      fillColor: "#10b981",
      fillOpacity: 0.24,
    }).addTo(map);
    mhPoly.bindTooltip(
      `<div style="font-family:DM Sans,sans-serif;font-size:12px;"><b>Maharashtra</b><br/><span style="color:#059669;font-weight:700;">Live State · Pune Active</span></div>`,
      { sticky: true }
    );
    mhPoly.on("click", () => onSelectPune?.());

    // Pulsing Pune Live Hub Marker
    const puneIcon = L.divIcon({
      className: "andes-pune-beacon",
      html: `
        <div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;">
          <span style="position:absolute;inset:0;border-radius:999px;background:rgba(16,185,129,0.45);animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;"></span>
          <span style="position:relative;width:14px;height:14px;border-radius:999px;background:#bceb90;border:2.5px solid #112d25;box-shadow:0 0 12px #34d399;"></span>
        </div>
      `,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });

    const puneMarker = L.marker([STORE_HQ.lat, STORE_HQ.lng], { icon: puneIcon }).addTo(map);
    puneMarker.bindTooltip(
      `<div style="font-family:DM Sans,sans-serif;font-size:12px;">
        <b>Pune · Andes Live Hub</b><br/>
        <span style="color:#059669;font-weight:700;">${activeCount} Active</span> ·
        <span style="color:#e11d48;font-weight:700;">${highDemandCount} Blocked</span> ·
        ${inactiveCount} Inactive
      </div>`,
      { direction: "top", offset: [0, -10] }
    );
    puneMarker.on("click", () => onSelectPune?.());

    mapRef.current = map;
    const t = setTimeout(() => map.invalidateSize(), 100);

    return () => {
      clearTimeout(t);
      map.remove();
      mapRef.current = null;
    };
  }, [compact, activeCount, highDemandCount, inactiveCount, onSelectPune]);

  return (
    <div className="relative flex h-full min-h-[470px] flex-col overflow-hidden rounded-2xl border border-[#1d4539] bg-[#071813] text-white shadow-lg">
      {/* Top HUD Bar */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#071813]/90 px-4 py-3 backdrop-blur-sm">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_#34d399]" />
          <span className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-emerald-200">
            India &rarr; Maharashtra &rarr; Pune
          </span>
        </div>
        <div className="flex items-center gap-1.5 text-[10px] font-bold text-slate-300">
          <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5">
            1 / 28 States Live
          </span>
          <span className="rounded-full border border-emerald-400/30 bg-emerald-500/15 px-2.5 py-0.5 text-emerald-200">
            {serviceRadiusKm} km HQ Radius
          </span>
        </div>
      </div>

      {/* Real Dark-Theme Geographic India Map */}
      <div className="relative flex-1 min-h-[370px]">
        <div ref={containerRef} className="h-full min-h-[370px] w-full z-0" />

        {/* Floating Pune Live Hub Callout */}
        <button
          type="button"
          onClick={() => onSelectPune?.()}
          className="absolute bottom-3 left-3 z-[400] rounded-xl border border-emerald-400/40 bg-[#071813]/92 px-3.5 py-2.5 text-left shadow-xl backdrop-blur-md transition hover:border-emerald-300"
        >
          <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-[#bceb90]">
            <span className="h-2 w-2 rounded-full bg-emerald-400" />
            Pune · Live Hub
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11px] font-bold">
            <span className="text-emerald-300">{activeCount} Active</span>
            <span className="text-slate-500">·</span>
            <span className="text-rose-300">{highDemandCount} Blocked</span>
            <span className="text-slate-500">·</span>
            <span className="text-slate-300">{inactiveCount} Inactive</span>
          </div>
        </button>
      </div>

      {/* Bottom Status Bar */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#071813]/95 px-4 py-2.5">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-300">
          <FiCrosshair size={13} className="text-emerald-400" />
          <span>HQ: {STORE_HQ.lat.toFixed(4)}° N, {STORE_HQ.lng.toFixed(4)}° E · Pune, MH</span>
        </div>
        {onSelectPune && (
          <button
            type="button"
            onClick={onSelectPune}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#bceb90] px-3 py-1.5 text-[11px] font-extrabold text-[#112d25] shadow-sm transition hover:bg-[#cef5a8]"
          >
            Inspect Pune Zones <FiArrowRight size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
