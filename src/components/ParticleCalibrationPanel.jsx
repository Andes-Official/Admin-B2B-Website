import { useEffect, useMemo, useRef, useState } from "react";
import { FiCheck, FiRotateCcw, FiSliders, FiStar } from "react-icons/fi";
import { FaSnowflake } from "react-icons/fa6";

export const SNOW_CALIBRATION_PRESETS = {
  gentle: { count: 24, mobile_count: 14, speed: 0.72, size: 0.85, wind: 0.7, opacity: 0.75 },
  normal: { count: 48, mobile_count: 26, speed: 0.95, size: 0.95, wind: 0.9, opacity: 0.88 },
  blizzard: { count: 95, mobile_count: 48, speed: 1.35, size: 1.1, wind: 1.4, opacity: 0.95 },
};

export const NY_CALIBRATION_PRESETS = {
  gentle: { confetti_count: 18, mobile_confetti_count: 10, bubbles_count: 8, speed: 0.75, size: 0.85, sway: 0.75, opacity: 0.75 },
  normal: { confetti_count: 34, mobile_confetti_count: 18, bubbles_count: 14, speed: 0.95, size: 0.95, sway: 0.95, opacity: 0.88 },
  celebration: { confetti_count: 68, mobile_confetti_count: 34, bubbles_count: 26, speed: 1.25, size: 1.1, sway: 1.25, opacity: 0.96 },
};

function clampVal(v, min, max, fallback) {
  if (v === "" || v === null || v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function normalizeSnowCalibration(raw, fallback = null, intensity = "normal") {
  const preset = SNOW_CALIBRATION_PRESETS[intensity] || SNOW_CALIBRATION_PRESETS.normal;
  const src = raw && typeof raw === "object" ? raw : {};
  const fb = fallback && typeof fallback === "object" ? fallback : {};
  const pick = (snake, camel) =>
    src[snake] !== undefined ? src[snake] : src[camel] !== undefined ? src[camel] : fb[snake] !== undefined ? fb[snake] : fb[camel];
  return {
    count: Math.round(clampVal(pick("count", "count"), 0, 160, preset.count)),
    mobile_count: Math.round(clampVal(pick("mobile_count", "mobileCount"), 0, 90, preset.mobile_count)),
    speed: Number(clampVal(pick("speed", "speed"), 0.25, 2.5, preset.speed).toFixed(2)),
    size: Number(clampVal(pick("size", "size"), 0.4, 2.0, preset.size).toFixed(2)),
    wind: Number(clampVal(pick("wind", "wind"), 0, 2.0, preset.wind).toFixed(2)),
    opacity: Number(clampVal(pick("opacity", "opacity"), 0.15, 1.0, preset.opacity).toFixed(2)),
  };
}

export function normalizeNyCalibration(raw, fallback = null, intensity = "normal") {
  const preset = NY_CALIBRATION_PRESETS[intensity] || NY_CALIBRATION_PRESETS.normal;
  const src = raw && typeof raw === "object" ? raw : {};
  const fb = fallback && typeof fallback === "object" ? fallback : {};
  const pick = (snake, camel) =>
    src[snake] !== undefined ? src[snake] : src[camel] !== undefined ? src[camel] : fb[snake] !== undefined ? fb[snake] : fb[camel];
  return {
    confetti_count: Math.round(clampVal(pick("confetti_count", "confettiCount"), 0, 140, preset.confetti_count)),
    mobile_confetti_count: Math.round(clampVal(pick("mobile_confetti_count", "mobileConfettiCount"), 0, 80, preset.mobile_confetti_count)),
    bubbles_count: Math.round(clampVal(pick("bubbles_count", "bubblesCount"), 0, 60, preset.bubbles_count)),
    speed: Number(clampVal(pick("speed", "speed"), 0.25, 2.5, preset.speed).toFixed(2)),
    size: Number(clampVal(pick("size", "size"), 0.4, 2.0, preset.size).toFixed(2)),
    sway: Number(clampVal(pick("sway", "sway"), 0, 2.0, preset.sway).toFixed(2)),
    opacity: Number(clampVal(pick("opacity", "opacity"), 0.15, 1.0, preset.opacity).toFixed(2)),
  };
}

function shallowCalEqual(a, b) {
  if (!a || !b) return false;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => Math.abs(Number(a[k]) - Number(b[k])) < 0.001);
}

function findMatchingPreset(cal, presets) {
  for (const [k, p] of Object.entries(presets)) {
    if (shallowCalEqual(cal, p)) return k;
  }
  return "custom";
}

const PREVIEW_NY_PALETTES = {
  champagne_gold: {
    bg: "border-amber-300/40 bg-gradient-to-b from-[#051226] via-[#0B2040] to-[#163056]",
    dot: "bg-amber-300",
    label: "Champagne & Gold",
    bubbleStroke: "#FDE68A",
    bubbleFill: "rgba(255, 251, 235, 0.35)",
    ribbonA: "#FDE047",
    ribbonB: "#FFFDF5",
    ribbonC: "#38BDF8",
  },
  sapphire_silver: {
    bg: "border-sky-300/40 bg-gradient-to-b from-[#041024] via-[#0A2248] to-[#173A6B]",
    dot: "bg-sky-300",
    label: "Sapphire & Silver",
    bubbleStroke: "#93C5FD",
    bubbleFill: "rgba(240, 249, 255, 0.35)",
    ribbonA: "#E2E8F0",
    ribbonB: "#BFDBFE",
    ribbonC: "#38BDF8",
  },
  firework_carnival: {
    bg: "border-pink-300/40 bg-gradient-to-b from-[#0B1026] via-[#1B173D] to-[#2B1F4E]",
    dot: "bg-pink-300",
    label: "Firework Carnival",
    bubbleStroke: "#F472B6",
    bubbleFill: "rgba(253, 242, 248, 0.32)",
    ribbonA: "#FDE047",
    ribbonB: "#F472B6",
    ribbonC: "#67E8F9",
  },
};

function MiniParticleCanvas({ mode, nyStyle = "champagne_gold", cal }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return undefined;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(200, Math.round(rect.width));
      const h = Math.max(120, Math.round(rect.height));
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return { w, h };
    };

    let { w, h } = resize();
    const isSnow = mode === "snow";
    const fallTarget = isSnow ? cal.count : cal.confetti_count;
    // Scale preview proportionally so changing 24 -> 48 -> 95 visibly transforms the canvas
    const drawFallCount = fallTarget <= 0 ? 0 : Math.min(120, Math.max(1, Math.round(fallTarget * 0.65)));
    const drawBubbleCount = isSnow || cal.bubbles_count <= 0 ? 0 : Math.min(48, Math.max(1, Math.round(cal.bubbles_count * 0.65)));

    const particles = Array.from({ length: drawFallCount }, () => {
      const z = 0.3 + Math.random() * 0.7;
      const roll = Math.random();
      const kind = isSnow ? (roll > 0.78 ? "crystal" : "dot") : roll > 0.85 ? "sapphire" : roll > 0.62 ? "star" : roll > 0.35 ? "ivory" : "gold";
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        z,
        vy: (isSnow ? 22 + Math.random() * 28 : 20 + Math.random() * 28) * (0.55 + z * 0.7) * cal.speed,
        size: (kind === "crystal" || kind === "star" ? 6 + z * 6 : 2.5 + z * 3.8) * cal.size,
        phase: Math.random() * Math.PI * 2,
        rot: Math.random() * Math.PI * 2,
        rotSpeed: (Math.random() - 0.5) * 2.2,
        tilt: Math.random() * Math.PI * 2,
        kind,
        alpha: 0.45 + z * 0.5,
      };
    });

    const bubbles = Array.from({ length: drawBubbleCount }, () => {
      const z = 0.3 + Math.random() * 0.6;
      return {
        x: Math.random() * w,
        y: Math.random() * h,
        vy: -(16 + Math.random() * 18) * cal.speed,
        r: (1.2 + z * 2.0) * cal.size,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.25 + z * 0.35,
      };
    });

    let rafId = null;
    let last = performance.now();
    let elapsed = 0;

    const swayFactor = isSnow ? cal.wind : cal.sway;

    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
      last = now;
      elapsed += dt;
      ctx.clearRect(0, 0, w, h);

      // Rising champagne bubbles (New Year only)
      for (let i = 0; i < bubbles.length; i++) {
        const b = bubbles[i];
        b.y += b.vy * dt;
        b.x += Math.sin(elapsed * 1.4 + b.phase) * 8 * swayFactor * dt;
        if (b.y < -6) {
          b.y = h + 6;
          b.x = Math.random() * w;
        }
        ctx.globalAlpha = Math.min(1, b.alpha * cal.opacity);
        ctx.strokeStyle = (PREVIEW_NY_PALETTES[nyStyle] || PREVIEW_NY_PALETTES.champagne_gold).bubbleStroke;
        ctx.lineWidth = 0.8;
        ctx.fillStyle = (PREVIEW_NY_PALETTES[nyStyle] || PREVIEW_NY_PALETTES.champagne_gold).bubbleFill;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Falling flakes or confetti/stars
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.y += p.vy * dt;
        p.x += Math.sin(elapsed * 1.3 + p.phase) * 18 * swayFactor * p.z * dt;
        p.rot += p.rotSpeed * dt;
        p.tilt += 2.2 * dt;
        if (p.x < -10) p.x = w + 10;
        else if (p.x > w + 10) p.x = -10;
        if (p.y > h + 10) {
          p.y = -10;
          p.x = Math.random() * w;
        }

        ctx.globalAlpha = Math.min(1, p.alpha * cal.opacity);
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);

        if (isSnow) {
          if (p.kind === "crystal") {
            ctx.strokeStyle = "#E0F2FE";
            ctx.lineWidth = 1.1;
            for (let k = 0; k < 3; k++) {
              ctx.rotate(Math.PI / 3);
              ctx.beginPath();
              ctx.moveTo(0, -p.size * 0.55);
              ctx.lineTo(0, p.size * 0.55);
              ctx.stroke();
            }
          } else {
            ctx.fillStyle = "#FFFFFF";
            ctx.beginPath();
            ctx.arc(0, 0, p.size * 0.52, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (p.kind === "star") {
          ctx.fillStyle = "#FFFBEB";
          ctx.beginPath();
          for (let k = 0; k < 8; k++) {
            const r = k % 2 === 0 ? p.size * 0.58 : p.size * 0.14;
            const a = (Math.PI / 4) * k;
            if (k === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
            else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
          }
          ctx.closePath();
          ctx.fill();
        } else {
          const nyp = PREVIEW_NY_PALETTES[nyStyle] || PREVIEW_NY_PALETTES.champagne_gold;
          ctx.scale(1, 0.35 + 0.65 * Math.abs(Math.cos(p.tilt)));
          ctx.fillStyle = p.kind === "sapphire" ? nyp.ribbonC : p.kind === "ivory" ? nyp.ribbonB : nyp.ribbonA;
          ctx.fillRect(-p.size * 0.65, -p.size * 0.28, p.size * 1.3, p.size * 0.56);
        }
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      rafId = window.requestAnimationFrame(tick);
    };

    const onResize = () => {
      const next = resize();
      w = next.w;
      h = next.h;
    };
    window.addEventListener("resize", onResize, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", onResize);
    };
  }, [mode, nyStyle, cal]);

  return (
    <canvas
      ref={canvasRef}
      aria-label={mode === "snow" ? "Live snowflake calibration preview" : "Live confetti calibration preview"}
      className="block h-36 w-full sm:h-40"
    />
  );
}

function CalibrationRow({ label, hint, value, min, max, step, unit = "", formatValue, disabled, onChange }) {
  const display = formatValue ? formatValue(value) : `${value}${unit}`;
  return (
    <div className="space-y-1.5 rounded-xl border border-[#edf2ee] bg-[#fafcfa] px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-[#18372e]">{label}</p>
          {hint && <p className="text-[10.5px] text-[#6b8279]">{hint}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <input
            type="number"
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            value={value}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") return;
              const n = Number(raw);
              if (!Number.isFinite(n)) return;
              const clamped = Math.min(max, Math.max(min, n));
              onChange(step < 1 ? Number(clamped.toFixed(2)) : Math.round(clamped));
            }}
            aria-label={label}
            className="w-16 rounded-lg border border-[#d6e0d9] bg-white px-2 py-1 text-right font-mono text-xs font-semibold text-[#112d25] outline-none focus:border-[#112d25] disabled:opacity-50"
          />
          {unit && <span className="w-5 text-[10.5px] font-semibold text-[#5d776d]">{unit}</span>}
        </div>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          disabled={disabled}
          value={value}
          onChange={(e) => {
            const n = Number(e.target.value);
            onChange(step < 1 ? Number(n.toFixed(2)) : Math.round(n));
          }}
          className="h-1.5 w-full cursor-pointer accent-[#112d25] disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span className="w-12 shrink-0 text-right font-mono text-[10.5px] text-[#647a72]">{display}</span>
      </div>
    </div>
  );
}

export default function ParticleCalibrationPanel({
  activeTheme,
  nyStyle = "champagne_gold",
  domain,
  savedSnow,
  savedNy,
  canEdit,
  saving,
  onSave,
}) {
  const [mode, setMode] = useState(activeTheme === "new_year" ? "new_year" : "snow");
  const [snowDraft, setSnowDraft] = useState(() => normalizeSnowCalibration(savedSnow));
  const [nyDraft, setNyDraft] = useState(() => normalizeNyCalibration(savedNy));

  useEffect(() => {
    if (activeTheme === "new_year") setMode("new_year");
    else if (activeTheme === "winter_christmas") setMode("snow");
  }, [activeTheme]);

  useEffect(() => {
    setSnowDraft(normalizeSnowCalibration(savedSnow));
  }, [savedSnow?.count, savedSnow?.mobile_count, savedSnow?.speed, savedSnow?.size, savedSnow?.wind, savedSnow?.opacity]);

  useEffect(() => {
    setNyDraft(normalizeNyCalibration(savedNy));
  }, [savedNy?.confetti_count, savedNy?.mobile_confetti_count, savedNy?.bubbles_count, savedNy?.speed, savedNy?.size, savedNy?.sway, savedNy?.opacity]);

  const isSnow = mode === "snow";
  const currentDraft = isSnow ? snowDraft : nyDraft;
  const currentSaved = useMemo(
    () => (isSnow ? normalizeSnowCalibration(savedSnow) : normalizeNyCalibration(savedNy)),
    [isSnow, savedSnow, savedNy]
  );
  const presets = isSnow ? SNOW_CALIBRATION_PRESETS : NY_CALIBRATION_PRESETS;
  const activePreset = findMatchingPreset(currentDraft, presets);
  const isDirty = !shallowCalEqual(currentDraft, currentSaved);

  const updateField = (key, val) => {
    if (isSnow) setSnowDraft((p) => ({ ...p, [key]: val }));
    else setNyDraft((p) => ({ ...p, [key]: val }));
  };

  const applyPreset = (presetKey) => {
    const p = presets[presetKey];
    if (!p) return;
    if (isSnow) setSnowDraft({ ...p });
    else setNyDraft({ ...p });
  };

  const handleSave = () => {
    if (!canEdit || saving || !isDirty) return;
    const matchedPreset = findMatchingPreset(currentDraft, presets);
    onSave(mode, currentDraft, matchedPreset === "custom" ? null : matchedPreset);
  };

  return (
    <section className="overflow-hidden rounded-2xl border border-[#dfe8e2] bg-white shadow-2xs">
      <div className="flex flex-col gap-3 border-b border-[#edf2ee] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#dfe8e2] bg-[#f4f7f5] text-[#112d25]">
            <FiSliders size={15} />
          </span>
          <div>
            <h2 className="text-[15px] font-bold text-[#112d25]">
              Particle Calibration ({domain})
            </h2>
            <p className="mt-0.5 text-xs text-[#5d776d]">
              Dial in exact snowflake and confetti density, speed, size, drift, and opacity. Preview updates live right after saving.
            </p>
          </div>
        </div>

        <div className="inline-flex shrink-0 rounded-xl border border-[#d9e3dc] bg-[#f6f9f6] p-1">
          <button
            type="button"
            onClick={() => setMode("snow")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              isSnow ? "bg-[#112d25] text-white" : "text-[#4c675d] hover:text-[#112d25]"
            }`}
          >
            <FaSnowflake size={11} />
            <span>Snowflakes</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("new_year")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              !isSnow ? "bg-[#112d25] text-white" : "text-[#4c675d] hover:text-[#112d25]"
            }`}
          >
            <FiStar size={11} />
            <span>Confetti &amp; Sparkles</span>
          </button>
        </div>
      </div>

      <div className="space-y-4 px-5 py-4 sm:px-6 sm:py-5">
        {/* Live Mini Canvas Preview */}
        {(() => {
          const nyp = PREVIEW_NY_PALETTES[nyStyle] || PREVIEW_NY_PALETTES.champagne_gold;
          return (
            <div
              className={`relative overflow-hidden rounded-xl border ${
                isSnow
                  ? "border-sky-200/60 bg-gradient-to-b from-[#0A2540] via-[#123A63] to-[#1E5080]"
                  : nyp.bg
              }`}
            >
              <MiniParticleCanvas mode={mode} nyStyle={nyStyle} cal={currentDraft} />
              <div className="pointer-events-none absolute inset-x-3 top-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-black/35 px-2.5 py-0.5 text-[10.5px] font-semibold text-white backdrop-blur-sm">
                  <span className={`h-1.5 w-1.5 rounded-full ${isSnow ? "bg-sky-300" : nyp.dot}`} />
                  Live Preview · {isSnow ? "Winter Snow" : nyp.label}
                </span>
                <span className="rounded-full bg-black/35 px-2.5 py-0.5 font-mono text-[10.5px] font-semibold text-white/95 backdrop-blur-sm">
                  {isSnow
                    ? `${snowDraft.count} desktop · ${snowDraft.mobile_count} mobile`
                    : `${nyDraft.confetti_count} confetti · ${nyDraft.mobile_confetti_count} mobile · ${nyDraft.bubbles_count} bubbles`}
                </span>
              </div>
              {((isSnow && snowDraft.count === 0) || (!isSnow && nyDraft.confetti_count === 0 && nyDraft.bubbles_count === 0)) && (
                <div className="pointer-events-none absolute inset-0 grid place-items-center">
                  <span className="rounded-full bg-black/50 px-3 py-1 text-xs font-semibold text-white/90">
                    0 particles (completely clear)
                  </span>
                </div>
              )}
            </div>
          );
        })()}

        {/* Preset Chips */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[10.5px] font-bold uppercase tracking-wider text-[#647a72]">Presets:</span>
            {isSnow
              ? [
                  ["gentle", "Gentle (24)"],
                  ["normal", "Balanced (48)"],
                  ["blizzard", "Blizzard (95)"],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    disabled={!canEdit || saving}
                    onClick={() => applyPreset(k)}
                    className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      activePreset === k
                        ? "border-[#112d25] bg-[#112d25] text-white"
                        : "border-[#d4dfd7] bg-[#f8faf8] text-[#112d25] hover:border-[#112d25]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))
              : [
                  ["gentle", "Gentle (18+8)"],
                  ["normal", "Balanced (34+14)"],
                  ["celebration", "Celebration (68+26)"],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    disabled={!canEdit || saving}
                    onClick={() => applyPreset(k)}
                    className={`rounded-full border px-3 py-1 text-[11px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                      activePreset === k
                        ? "border-[#112d25] bg-[#112d25] text-white"
                        : "border-[#d4dfd7] bg-[#f8faf8] text-[#112d25] hover:border-[#112d25]"
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
            {activePreset === "custom" && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10.5px] font-bold text-amber-800">
                Custom
              </span>
            )}
          </div>
        </div>

        {/* Sliders + Exact Number Inputs */}
        {isSnow ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <CalibrationRow
              label="Desktop Flakes"
              hint="Exact snowflakes on screens ≥ 768px (0 to disable)"
              value={snowDraft.count}
              min={0}
              max={160}
              step={1}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("count", v)}
            />
            <CalibrationRow
              label="Mobile Flakes"
              hint="Exact snowflakes on phones & narrow screens"
              value={snowDraft.mobile_count}
              min={0}
              max={90}
              step={1}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("mobile_count", v)}
            />
            <CalibrationRow
              label="Fall Speed"
              hint="Vertical drift multiplier"
              value={snowDraft.speed}
              min={0.25}
              max={2.5}
              step={0.05}
              unit="x"
              formatValue={(v) => `${Number(v).toFixed(2)}x`}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("speed", v)}
            />
            <CalibrationRow
              label="Flake Size"
              hint="Scale dots, pellets, and frost crystals"
              value={snowDraft.size}
              min={0.4}
              max={2.0}
              step={0.05}
              unit="x"
              formatValue={(v) => `${Number(v).toFixed(2)}x`}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("size", v)}
            />
            <CalibrationRow
              label="Wind & Sway"
              hint="Horizontal breeze and side-to-side drift"
              value={snowDraft.wind}
              min={0}
              max={2.0}
              step={0.05}
              unit="x"
              formatValue={(v) => `${Number(v).toFixed(2)}x`}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("wind", v)}
            />
            <CalibrationRow
              label="Opacity"
              hint="Subtle background feel vs crisp foreground"
              value={Math.round(snowDraft.opacity * 100)}
              min={15}
              max={100}
              step={5}
              unit="%"
              disabled={!canEdit || saving}
              onChange={(v) => updateField("opacity", Number((v / 100).toFixed(2)))}
            />
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <CalibrationRow
              label="Desktop Confetti & Stars"
              hint="Exact ribbons & glints on screens ≥ 768px"
              value={nyDraft.confetti_count}
              min={0}
              max={140}
              step={1}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("confetti_count", v)}
            />
            <CalibrationRow
              label="Mobile Confetti & Stars"
              hint="Exact ribbons & glints on phones"
              value={nyDraft.mobile_confetti_count}
              min={0}
              max={80}
              step={1}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("mobile_confetti_count", v)}
            />
            <CalibrationRow
              label="Rising Bubbles"
              hint="Slow champagne effervescence bubbles (desktop)"
              value={nyDraft.bubbles_count}
              min={0}
              max={60}
              step={1}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("bubbles_count", v)}
            />
            <CalibrationRow
              label="Drift Speed"
              hint="Speed of confetti falling & bubbles rising"
              value={nyDraft.speed}
              min={0.25}
              max={2.5}
              step={0.05}
              unit="x"
              formatValue={(v) => `${Number(v).toFixed(2)}x`}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("speed", v)}
            />
            <CalibrationRow
              label="Particle Size"
              hint="Scale metallic ribbons, stars, and bubbles"
              value={nyDraft.size}
              min={0.4}
              max={2.0}
              step={0.05}
              unit="x"
              formatValue={(v) => `${Number(v).toFixed(2)}x`}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("size", v)}
            />
            <CalibrationRow
              label="Breeze & Sway"
              hint="Side-to-side flutter of tumbling ribbons"
              value={nyDraft.sway}
              min={0}
              max={2.0}
              step={0.05}
              unit="x"
              formatValue={(v) => `${Number(v).toFixed(2)}x`}
              disabled={!canEdit || saving}
              onChange={(v) => updateField("sway", v)}
            />
            <div className="sm:col-span-2">
              <CalibrationRow
                label="Opacity"
                hint="Keep sparkles understated behind copy or dial up for midnight"
                value={Math.round(nyDraft.opacity * 100)}
                min={15}
                max={100}
                step={5}
                unit="%"
                disabled={!canEdit || saving}
                onChange={(v) => updateField("opacity", Number((v / 100).toFixed(2)))}
              />
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#edf2ee] pt-3">
          <div className="flex items-center gap-2 text-[11px] text-[#657f75]">
            {isDirty ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 font-semibold text-amber-800 border border-amber-200">
                Unsaved changes
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                <FiCheck size={12} /> Synced with {domain}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!canEdit || saving || activePreset === "normal"}
              onClick={() => applyPreset("normal")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#d4dfd7] bg-white px-3 py-2 text-xs font-semibold text-[#112d25] hover:border-[#112d25] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FiRotateCcw size={12} />
              Reset to Balanced
            </button>
            <button
              type="button"
              disabled={!canEdit || saving || !isDirty}
              onClick={handleSave}
              className="rounded-xl bg-[#112d25] px-4 py-2 text-xs font-bold text-white hover:bg-[#1a4337] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {saving ? "Saving…" : "Save Calibration"}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
