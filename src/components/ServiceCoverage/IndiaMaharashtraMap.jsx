import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { FiArrowRight, FiCrosshair, FiLayers } from "react-icons/fi";
import { useTheme } from "../../context/ThemeContext";
import {
  MAP_THEME_OPTIONS,
  applyLeafletEsriBasemap,
  resolveEsriBasemap,
} from "../../utils/mapThemes";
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
  mapTheme: controlledMapTheme,
  onMapThemeChange,
  showThemeControls = false,
}) {
  const { isDark } = useTheme();
  const [internalMapTheme, setInternalMapTheme] = useState("auto");
  const activeMapTheme = controlledMapTheme ?? internalMapTheme;
  const setActiveMapTheme = onMapThemeChange ?? setInternalMapTheme;
  const showControls = showThemeControls || controlledMapTheme === undefined;

  const preset = resolveEsriBasemap(activeMapTheme, isDark);
  const isDarkSurface = preset.isDarkSurface;

  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const tileLayersRef = useRef([]);
  const overlayGroupRef = useRef(null);
  const onSelectPuneRef = useRef(onSelectPune);

  useEffect(() => {
    onSelectPuneRef.current = onSelectPune;
  }, [onSelectPune]);

  // Initialize Leaflet map once per mount / compact mode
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

    const overlays = L.layerGroup().addTo(map);
    mapRef.current = map;
    overlayGroupRef.current = overlays;

    let ro = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => map.invalidateSize({ animate: false }));
      ro.observe(containerRef.current);
    }
    const t = window.setTimeout(() => map.invalidateSize({ animate: false }), 100);

    return () => {
      window.clearTimeout(t);
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayersRef.current = [];
      overlayGroupRef.current = null;
    };
  }, [compact]);

  // Re-apply Esri basemap whenever mapTheme or app isDark changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const layers = applyLeafletEsriBasemap(L, map, activeMapTheme, isDark, tileLayersRef);
    layers.forEach((tl) => tl.bringToBack?.());
  }, [activeMapTheme, isDark, compact]);

  // Update Maharashtra veil, highlight polygon, and pulsing Andes Blue Pune beacon
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();

    // Neutral veil outside Maharashtra so Maharashtra stands out sharply
    L.polygon([WORLD_RING, MAHARASHTRA_COORDS], {
      color: "transparent",
      fillColor: isDarkSurface ? "#000000" : "#e4e4e7",
      fillOpacity: isDarkSurface ? 0.56 : 0.42,
      interactive: false,
    }).addTo(group);

    // Highlighted Maharashtra polygon in Andes Blue
    const mhPoly = L.polygon(MAHARASHTRA_COORDS, {
      color: "#1390f1",
      weight: 2.2,
      fillColor: "#1390f1",
      fillOpacity: isDarkSurface ? 0.22 : 0.14,
    }).addTo(group);
    mhPoly.bindTooltip(
      `<div style="font-family:Inter,system-ui,sans-serif;font-size:12px;"><b>Maharashtra</b><br/><span style="color:#1390f1;font-weight:700;">Live State · Pune Active</span></div>`,
      { sticky: true }
    );
    mhPoly.on("click", () => onSelectPuneRef.current?.());

    // Pulsing Pune Live Hub Beacon (Andes Blue)
    const puneIcon = L.divIcon({
      className: "andes-pune-beacon",
      html: `
        <div style="position:relative;width:28px;height:28px;display:flex;align-items:center;justify-content:center;">
          <span class="animate-ping" style="position:absolute;inset:0;border-radius:999px;background:rgba(19,144,241,0.45);"></span>
          <span style="position:relative;width:14px;height:14px;border-radius:999px;background:#1390f1;border:2.5px solid ${isDarkSurface ? "#09090b" : "#ffffff"};box-shadow:0 0 14px rgba(19,144,241,0.85);"></span>
        </div>
      `,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });

    const puneMarker = L.marker([STORE_HQ.lat, STORE_HQ.lng], { icon: puneIcon }).addTo(group);
    puneMarker.bindTooltip(
      `<div style="font-family:Inter,system-ui,sans-serif;font-size:12px;">
        <b>Pune · Andes Live Hub</b><br/>
        <span style="color:#059669;font-weight:700;">${activeCount} Active</span> ·
        <span style="color:#e11d48;font-weight:700;">${highDemandCount} Blocked</span> ·
        ${inactiveCount} Inactive
      </div>`,
      { direction: "top", offset: [0, -10] }
    );
    puneMarker.on("click", () => onSelectPuneRef.current?.());
  }, [isDarkSurface, activeCount, highDemandCount, inactiveCount, activeMapTheme, isDark, compact]);

  return (
    <div
      className={`console-bento relative flex h-full min-h-[470px] flex-col overflow-hidden ${
        isDarkSurface ? "bg-[#09090b] text-white" : "bg-[var(--bg-surface)] text-[var(--text-primary)]"
      }`}
    >
      {/* Top HUD Bar */}
      <div
        className={`relative z-10 flex flex-wrap items-center justify-between gap-2 border-b px-4 py-3 backdrop-blur-md ${
          isDarkSurface
            ? "border-white/10 bg-[#09090b]/90"
            : "border-[var(--border-hairline)] bg-[var(--bg-surface)]/92"
        }`}
      >
        <div className="flex items-center gap-2">
          <span
            className="inline-flex h-2.5 w-2.5 rounded-full"
            style={{ backgroundColor: "#1390f1", boxShadow: "0 0 10px rgba(19,144,241,0.75)" }}
          />
          <span
            className={`text-[11px] font-extrabold uppercase tracking-[0.14em] ${
              isDarkSurface ? "text-zinc-200" : "text-[var(--text-primary)]"
            }`}
          >
            India &rarr; Maharashtra &rarr; Pune
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-bold">
          {showControls && (
            <div
              className={`inline-flex items-center gap-0.5 rounded-lg border p-0.5 ${
                isDarkSurface
                  ? "border-white/12 bg-zinc-900/90"
                  : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)]"
              }`}
            >
              <FiLayers size={11} className="ml-1 mr-0.5 opacity-60" />
              {MAP_THEME_OPTIONS.map((opt) => {
                const active = activeMapTheme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setActiveMapTheme(opt.id)}
                    className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                      active
                        ? "bg-[#1390f1] text-white"
                        : isDarkSurface
                          ? "text-zinc-400 hover:text-white"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}
          <span
            className={`rounded-full border px-2.5 py-0.5 ${
              isDarkSurface
                ? "border-white/12 bg-white/5 text-zinc-300"
                : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)] text-[var(--text-secondary)]"
            }`}
          >
            1 / 28 States Live
          </span>
          <span
            className="rounded-full border px-2.5 py-0.5"
            style={{
              backgroundColor: "rgba(19, 144, 241, 0.14)",
              borderColor: "rgba(19, 144, 241, 0.34)",
              color: isDarkSurface ? "#60b8ff" : "#0b6cb8",
            }}
          >
            {serviceRadiusKm} km HQ Radius
          </span>
        </div>
      </div>

      {/* Zero-API-key Esri Geographic India Map */}
      <div className="relative flex-1 min-h-[370px]">
        <div
          ref={containerRef}
          className="h-full min-h-[370px] w-full z-0"
          style={{ backgroundColor: preset.bgColor }}
        />

        {/* Floating Pune Live Hub Callout */}
        <button
          type="button"
          onClick={() => onSelectPune?.()}
          className={`absolute bottom-3 left-3 z-[400] rounded-xl border px-3.5 py-2.5 text-left shadow-xl backdrop-blur-md transition ${
            isDarkSurface
              ? "border-white/15 bg-[#121214]/92 text-white hover:border-[#1390f1]/60"
              : "border-[var(--border-strong)] bg-[var(--bg-surface)]/95 text-[var(--text-primary)] hover:border-[#1390f1]/60"
          }`}
        >
          <div
            className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider"
            style={{ color: isDarkSurface ? "#60b8ff" : "#0b6cb8" }}
          >
            <span className="h-2 w-2 rounded-full bg-[#1390f1]" />
            Pune · Live Hub
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11px] font-bold">
            <span style={{ color: isDarkSurface ? "#34d399" : "#047857" }}>{activeCount} Active</span>
            <span className="opacity-40">·</span>
            <span style={{ color: isDarkSurface ? "#fb7185" : "#be123c" }}>{highDemandCount} Blocked</span>
            <span className="opacity-40">·</span>
            <span className={isDarkSurface ? "text-zinc-300" : "text-[var(--text-secondary)]"}>
              {inactiveCount} Inactive
            </span>
          </div>
        </button>
      </div>

      {/* Bottom Status Bar */}
      <div
        className={`relative z-10 flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2.5 ${
          isDarkSurface
            ? "border-white/10 bg-[#09090b]/95 text-zinc-300"
            : "border-[var(--border-hairline)] bg-[var(--bg-surface-2)]/80 text-[var(--text-secondary)]"
        }`}
      >
        <div className="flex items-center gap-2 text-[11px] font-semibold">
          <FiCrosshair size={13} style={{ color: "#1390f1" }} />
          <span className="tabular">
            HQ: {STORE_HQ.lat.toFixed(4)}° N, {STORE_HQ.lng.toFixed(4)}° E · Pune, MH
          </span>
        </div>
        {onSelectPune && (
          <button
            type="button"
            onClick={onSelectPune}
            className="console-btn-primary py-1.5 px-3 text-[11px]"
          >
            Inspect Pune Zones <FiArrowRight size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
