import { useState } from "react";
import { FiArrowRight, FiCrosshair, FiShield } from "react-icons/fi";

/**
 * Architectural interactive vector map of India:
 * - Every state & UT outside Maharashtra is muted slate-grey (not launched yet)
 * - Maharashtra glows in Andes Emerald
 * - Pune pulses as the live operations HQ beacon inside Maharashtra
 */
const GREY_REGIONS = [
  {
    id: "north",
    name: "Jammu, Kashmir & Ladakh",
    d: "M176,34 L212,24 L248,38 L266,64 L252,96 L228,112 L196,104 L174,80 Z",
  },
  {
    id: "himachal_punjab",
    name: "Punjab, Himachal & Uttarakhand",
    d: "M174,86 L198,106 L236,112 L256,138 L234,158 L194,154 L164,132 L162,108 Z",
  },
  {
    id: "rajasthan",
    name: "Rajasthan",
    d: "M112,164 L162,136 L196,156 L216,184 L208,236 L170,264 L124,254 L96,214 Z",
  },
  {
    id: "up_bihar",
    name: "Uttar Pradesh & Bihar",
    d: "M218,158 L262,150 L318,178 L368,200 L388,238 L352,262 L292,258 L240,242 L212,216 Z",
  },
  {
    id: "northeast",
    name: "Northeast India",
    d: "M416,192 L456,174 L504,176 L526,198 L508,226 L486,258 L466,282 L450,256 L430,244 L410,224 Z",
  },
  {
    id: "bengal_jharkhand",
    name: "West Bengal & Jharkhand",
    d: "M354,262 L392,238 L412,256 L408,308 L374,322 L344,302 Z",
  },
  {
    id: "gujarat",
    name: "Gujarat",
    d: "M84,256 L126,256 L166,268 L176,306 L154,336 L132,324 L118,342 L84,322 L72,292 L96,282 Z",
  },
  {
    id: "mp_cg",
    name: "Madhya Pradesh & Chhattisgarh",
    d: "M176,262 L214,238 L288,258 L338,274 L344,326 L310,368 L272,346 L184,334 L172,302 Z",
  },
  {
    id: "odisha",
    name: "Odisha",
    d: "M342,306 L382,322 L374,366 L332,396 L308,370 L324,336 Z",
  },
  {
    id: "telangana_ap",
    name: "Telangana & Andhra Pradesh",
    d: "M272,366 L310,372 L332,400 L306,456 L278,510 L254,512 L242,462 L252,412 Z",
  },
  {
    id: "karnataka_goa",
    name: "Karnataka & Goa",
    d: "M176,438 L224,424 L252,422 L248,476 L262,516 L236,544 L204,536 L186,494 L172,460 Z",
  },
  {
    id: "kerala_tn",
    name: "Kerala & Tamil Nadu",
    d: "M204,538 L242,542 L274,516 L282,554 L264,606 L236,642 L218,626 L202,580 Z",
  },
];

// Maharashtra polygon (high-contrast emerald highlight)
const MAHARASHTRA_PATH =
  "M158,338 L192,334 L274,348 L302,364 L292,398 L254,414 L222,422 L176,438 L164,416 L154,376 Z";

// Pune sits in western Maharashtra (~18.52°N, 73.85°E)
const PUNE_POINT = { x: 184, y: 394 };

export default function IndiaMaharashtraMap({
  activeCount = 0,
  highDemandCount = 0,
  inactiveCount = 0,
  serviceRadiusKm = 10,
  onSelectPune,
  compact = false,
}) {
  const [hoveredRegion, setHoveredRegion] = useState(null);

  return (
    <div className="relative flex h-full min-h-[470px] flex-col overflow-hidden rounded-2xl border border-[#1d4539] bg-gradient-to-br from-[#071813] via-[#0c241c] to-[#081b15] text-white shadow-lg">
      {/* Subtle coordinate grid backdrop */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(188,235,144,0.14) 1px, transparent 1px), linear-gradient(to bottom, rgba(188,235,144,0.14) 1px, transparent 1px)",
          backgroundSize: "36px 36px",
        }}
      />

      {/* Top HUD Bar */}
      <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-black/20 px-4 py-3 backdrop-blur-sm">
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

      {/* Interactive SVG Map */}
      <div className="relative z-10 flex flex-1 items-center justify-center p-3">
        <svg
          viewBox="55 15 490 645"
          className={`w-full select-none ${compact ? "max-h-[430px]" : "max-h-[540px]"}`}
          role="img"
          aria-label="India service coverage map highlighting Maharashtra and Pune"
        >
          <defs>
            <radialGradient id="mhGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#10b981" stopOpacity="0.42" />
              <stop offset="60%" stopColor="#10b981" stopOpacity="0.12" />
              <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="mhFill" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#10b981" />
              <stop offset="100%" stopColor="#059669" />
            </linearGradient>
            <filter id="mhShadow" x="-20%" y="-20%" width="140%" height="140%">
              <feDropShadow dx="0" dy="0" stdDeviation="6" floodColor="#10b981" floodOpacity="0.55" />
            </filter>
          </defs>

          {/* Soft glow aura behind Maharashtra */}
          <circle cx="215" cy="385" r="105" fill="url(#mhGlow)" />

          {/* Greyed-out states (Not launched yet) */}
          {GREY_REGIONS.map((region) => (
            <path
              key={region.id}
              d={region.d}
              fill={hoveredRegion === region.name ? "#33443f" : "#1e2e29"}
              stroke="#354a43"
              strokeWidth="1.5"
              strokeLinejoin="round"
              opacity="0.72"
              className="cursor-not-allowed transition-colors duration-200"
              onMouseEnter={() => setHoveredRegion(region.name)}
              onMouseLeave={() => setHoveredRegion(null)}
            />
          ))}

          {/* Maharashtra — Active State */}
          <path
            d={MAHARASHTRA_PATH}
            fill="url(#mhFill)"
            stroke="#a7f3d0"
            strokeWidth="2.4"
            strokeLinejoin="round"
            filter="url(#mhShadow)"
            className="cursor-pointer transition-all duration-200 hover:brightness-110"
            onClick={onSelectPune}
            onMouseEnter={() => setHoveredRegion("Maharashtra · Active State (Pune Live)")}
            onMouseLeave={() => setHoveredRegion(null)}
          />

          {/* Maharashtra label */}
          <text
            x="232"
            y="376"
            textAnchor="middle"
            fill="#ecfdf5"
            fontSize="11"
            fontWeight="800"
            letterSpacing="1.6"
            className="pointer-events-none"
          >
            MAHARASHTRA
          </text>

          {/* Pune Pulsing Radar Beacon */}
          <g
            transform={`translate(${PUNE_POINT.x}, ${PUNE_POINT.y})`}
            className="cursor-pointer"
            onClick={onSelectPune}
            onMouseEnter={() => setHoveredRegion("Pune · Live Operations Hub")}
            onMouseLeave={() => setHoveredRegion(null)}
          >
            <circle r="20" fill="#bceb90" opacity="0.16">
              <animate attributeName="r" values="10;26;10" dur="2.6s" repeatCount="indefinite" />
              <animate attributeName="opacity" values="0.35;0.02;0.35" dur="2.6s" repeatCount="indefinite" />
            </circle>
            <circle r="11" fill="#bceb90" opacity="0.28" />
            <circle r="5.5" fill="#bceb90" stroke="#062018" strokeWidth="2" />
          </g>

          {/* Callout line + floating Pune badge */}
          <g className="cursor-pointer" onClick={onSelectPune}>
            <line
              x1={PUNE_POINT.x - 6}
              y1={PUNE_POINT.y + 4}
              x2="108"
              y2="452"
              stroke="#bceb90"
              strokeWidth="1.5"
              strokeDasharray="3 3"
              opacity="0.85"
            />
            <rect
              x="64"
              y="446"
              width="142"
              height="68"
              rx="12"
              fill="#0b221b"
              stroke="#34d399"
              strokeWidth="1.5"
            />
            <text x="76" y="466" fill="#bceb90" fontSize="11" fontWeight="800">
              PUNE · LIVE HUB
            </text>
            <text x="76" y="484" fill="#d1fae5" fontSize="10" fontWeight="600">
              {activeCount} Active · {highDemandCount} Blocked
            </text>
            <text x="76" y="500" fill="#94a3b8" fontSize="9.5" fontWeight="600">
              {inactiveCount} Inactive / Upcoming
            </text>
          </g>

          {/* "Other States Greyed" badge */}
          <g transform="translate(345, 555)">
            <rect
              x="0"
              y="0"
              width="178"
              height="56"
              rx="10"
              fill="#0c1e18"
              stroke="#2a4039"
              strokeWidth="1"
            />
            <circle cx="16" cy="18" r="4.5" fill="#10b981" />
            <text x="28" y="21" fill="#ecfdf5" fontSize="10" fontWeight="700">
              Maharashtra (Pune Live)
            </text>
            <circle cx="16" cy="39" r="4.5" fill="#33443f" stroke="#526b62" strokeWidth="1" />
            <text x="28" y="42" fill="#94a3b8" fontSize="10" fontWeight="600">
              Other States (Not Active)
            </text>
          </g>
        </svg>

        {/* Hover Status Pill */}
        {hoveredRegion && (
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-xl border border-white/15 bg-[#091c16]/90 px-3 py-1.5 text-[11px] font-bold text-emerald-100 shadow-lg backdrop-blur-md">
            {hoveredRegion.includes("Active") || hoveredRegion.includes("Pune") ? (
              <span className="inline-flex items-center gap-1.5 text-emerald-300">
                <FiCrosshair size={12} /> {hoveredRegion}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-slate-300">
                <FiShield size={12} className="text-slate-400" /> {hoveredRegion} · Greyed out (Not active)
              </span>
            )}
          </div>
        )}
      </div>

      {/* Bottom CTA Bar */}
      <div className="relative z-10 flex items-center justify-between gap-3 border-t border-white/10 bg-black/25 px-4 py-3">
        <div className="text-[11px] text-emerald-100/80">
          <span className="font-bold text-white">HQ:</span> 18.4917° N, 73.8190° E · Pune, MH
        </div>
        {onSelectPune && (
          <button
            type="button"
            onClick={onSelectPune}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#bceb90] px-3.5 py-1.5 text-xs font-extrabold text-[#0b231b] transition hover:bg-[#d2f5b1]"
          >
            Inspect Pune Zones <FiArrowRight size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
