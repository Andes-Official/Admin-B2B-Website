import { useEffect, useMemo, useState } from "react";
import { FiPlus, FiPrinter, FiRotateCcw, FiTrash2 } from "react-icons/fi";
import {
  computeQrLabelMetrics,
  generateQrDataUrl,
  normalizeQrPrintDims,
} from "../utils/darkStore";

const SIZE_PRESETS = [
  { id: "44x44", label: "44 × 44 mm", widthMm: 44, heightMm: 44, marginMm: 1 },
  { id: "60x60", label: "60 × 60 mm", widthMm: 60, heightMm: 60, marginMm: 1 },
];

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export default function CodePrintPage() {
  const [codeInput, setCodeInput] = useState("A11");
  const [formatMode, setFormatMode] = useState("qr"); // 'qr' | 'text'
  const [widthMm, setWidthMm] = useState(44);
  const [heightMm, setHeightMm] = useState(44);
  const [marginMm, setMarginMm] = useState(1);
  const [copies, setCopies] = useState(1);
  const [queue, setQueue] = useState([]);
  const [previewQrUrl, setPreviewQrUrl] = useState("");
  const [printing, setPrinting] = useState(false);
  const [err, setErr] = useState("");

  const cleanCode = codeInput.trim().toUpperCase().slice(0, 3);
  const dims = useMemo(
    () => normalizeQrPrintDims({ widthMm, heightMm, marginMm }),
    [widthMm, heightMm, marginMm]
  );
  const metrics = useMemo(
    () => computeQrLabelMetrics(dims, cleanCode || "A11"),
    [dims, cleanCode]
  );

  useEffect(() => {
    let live = true;
    if (formatMode !== "qr" || !cleanCode) {
      setPreviewQrUrl("");
      return undefined;
    }
    generateQrDataUrl(cleanCode, 360)
      .then((url) => {
        if (live) setPreviewQrUrl(url);
      })
      .catch(() => {
        if (live) setPreviewQrUrl("");
      });
    return () => {
      live = false;
    };
  }, [cleanCode, formatMode]);

  const applyPreset = (p) => {
    setWidthMm(p.widthMm);
    setHeightMm(p.heightMm);
    setMarginMm(p.marginMm);
  };

  const handleCodeChange = (val) => {
    const cleaned = String(val || "")
      .replace(/[^a-zA-Z0-9]/g, "")
      .toUpperCase()
      .slice(0, 3);
    setCodeInput(cleaned);
    setErr("");
  };

  const handleAddToQueue = () => {
    if (!cleanCode) {
      setErr("Enter 1 to 3 alphanumeric characters first.");
      return;
    }
    const cCount = Math.max(1, Math.min(50, Math.round(Number(copies) || 1)));
    setQueue((prev) => [
      ...prev,
      { id: `${cleanCode}_${Date.now()}_${Math.random()}`, code: cleanCode, copies: cCount, mode: formatMode },
    ]);
    setCodeInput("");
    setErr("");
  };

  const openPrintWindow = async (items) => {
    setPrinting(true);
    setErr("");
    try {
      const expanded = [];
      for (const item of items) {
        const c = String(item.code || "").trim().toUpperCase().slice(0, 3);
        if (!c) continue;
        const count = Math.max(1, Math.min(50, Math.round(Number(item.copies) || 1)));
        const mode = item.mode || formatMode;
        const dataUrl = mode === "qr" ? await generateQrDataUrl(c, 420) : "";
        const m = computeQrLabelMetrics(dims, c);
        const textOnlyPt = Math.max(
          14,
          Math.min(
            dims.heightMm * 1.45,
            ((m.usableW * 2.8346) / Math.max(1.8, c.length * 0.72))
          )
        ).toFixed(1);
        for (let i = 0; i < count; i += 1) {
          expanded.push({ code: c, mode, dataUrl, qrFontPt: m.fontPt, textOnlyPt });
        }
      }
      if (!expanded.length) {
        setErr("Nothing to print. Enter a 1–3 character code first.");
        setPrinting(false);
        return;
      }

      const win = window.open("", "_blank", "width=540,height=660");
      if (!win) {
        setErr("Popup blocked. Allow popups in your browser to open the print sheet.");
        setPrinting(false);
        return;
      }

      const cardsHtml = expanded
        .map((s) =>
          s.mode === "text"
            ? `<div class="sticker sticker-text">
                <div class="big-code" style="font-size:${s.textOnlyPt}pt">${escapeHtml(s.code)}</div>
              </div>`
            : `<div class="sticker">
                <img class="qr" src="${s.dataUrl}" alt="${escapeHtml(s.code)}" />
                <div class="code" style="font-size:${s.qrFontPt}pt">${escapeHtml(s.code)}</div>
              </div>`
        )
        .join("");

      win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Andes Labels (${expanded.length})</title>
  <style>
    @page { size: ${dims.widthMm}mm ${dims.heightMm}mm; margin: 0; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #000000;
      background: #f1f5f9;
    }
    .toolbar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px 16px;
      background: #ffffff;
      border-bottom: 1px solid #e2e8f0;
    }
    .toolbar button {
      background: #112d25;
      color: #ffffff;
      border: 0;
      border-radius: 8px;
      padding: 8px 16px;
      font-weight: 700;
      cursor: pointer;
      font-size: 13px;
    }
    .sheet {
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      padding: 16px;
      justify-content: flex-start;
    }
    .sticker {
      width: ${dims.widthMm}mm;
      height: ${dims.heightMm}mm;
      padding: ${dims.marginMm}mm;
      background: #ffffff;
      border: 1px dashed #cbd5e1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: ${metrics.gapMm}mm;
      page-break-after: always;
      break-after: page;
    }
    .sticker-text {
      gap: 0;
    }
    .qr {
      width: ${metrics.qrMm}mm;
      height: ${metrics.qrMm}mm;
      display: block;
      image-rendering: pixelated;
    }
    .code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 900;
      letter-spacing: 0.08em;
      line-height: 1;
      color: #000000;
      text-align: center;
    }
    .big-code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 900;
      letter-spacing: 0.06em;
      line-height: 1;
      color: #000000;
      text-align: center;
    }
    @media print {
      html, body { background: #ffffff; }
      .toolbar { display: none !important; }
      .sheet { display: block; padding: 0; gap: 0; }
      .sticker {
        margin: 0;
        border: 0;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <strong>Andes Labels · ${dims.widthMm} × ${dims.heightMm} mm · ${expanded.length} label${expanded.length === 1 ? "" : "s"}</strong>
    <button onclick="window.print()">Print ${dims.widthMm}×${dims.heightMm} mm</button>
  </div>
  <div class="sheet">${cardsHtml}</div>
  <script>setTimeout(function(){ window.focus(); window.print(); }, 250);</script>
</body>
</html>`);
      win.document.close();
    } catch (e) {
      setErr(e?.message || "Failed to generate print sheet.");
    } finally {
      setPrinting(false);
    }
  };

  const previewScale = Math.min(220 / Math.max(dims.widthMm, dims.heightMm), 4.2);
  const previewW = Math.round(dims.widthMm * previewScale);
  const previewH = Math.round(dims.heightMm * previewScale);
  const previewPad = Math.max(2, Math.round(dims.marginMm * previewScale));

  return (
    <div className="min-h-screen bg-[#f3f6f2] px-4 py-8 text-slate-900">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
          <div>
            <span className="inline-block rounded-md bg-[#112d25] px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-[#bceb90]">
              Quick Label Utility · /code
            </span>
            <h1 className="mt-1 text-xl font-black tracking-tight text-slate-900">
              3-Character Rack & Bag Sticker Printer
            </h1>
            <p className="text-xs text-slate-500">
              Type up to 3 characters (e.g. A11, C12, CR1, CR2), pick or edit paper size, and print directly.
            </p>
          </div>
          <a
            href="/admin/dark-store"
            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100"
          >
            Back to Dark Store
          </a>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-12">
          {/* Controls */}
          <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:col-span-7">
            <div>
              <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600">
                Code (Max 3 Characters)
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  type="text"
                  maxLength={3}
                  value={codeInput}
                  onChange={(e) => handleCodeChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && cleanCode) {
                      e.preventDefault();
                      openPrintWindow([{ code: cleanCode, copies, mode: formatMode }]);
                    }
                  }}
                  placeholder="A11"
                  autoFocus
                  className="w-full rounded-xl border-2 border-slate-300 bg-slate-50 px-4 py-3 font-mono text-2xl font-black uppercase tracking-[0.2em] text-slate-900 focus:border-[#112d25] focus:bg-white focus:outline-none"
                />
                <span className="shrink-0 rounded-lg bg-slate-100 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-600">
                  {cleanCode.length}/3
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {["A11", "B11", "C11", "CR1", "CR2", "G11"].map((ex) => (
                  <button
                    key={ex}
                    type="button"
                    onClick={() => handleCodeChange(ex)}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] font-bold transition ${
                      cleanCode === ex
                        ? "border-[#112d25] bg-[#112d25] text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    {ex}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600">
                Label Style
              </label>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setFormatMode("qr")}
                  className={`rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
                    formatMode === "qr"
                      ? "border-[#112d25] bg-[#112d25] text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  QR + Code
                </button>
                <button
                  type="button"
                  onClick={() => setFormatMode("text")}
                  className={`rounded-xl border px-3 py-2 text-xs font-extrabold transition ${
                    formatMode === "text"
                      ? "border-[#112d25] bg-[#112d25] text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Text Only (Large)
                </button>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="block text-xs font-extrabold uppercase tracking-wide text-slate-600">
                  Sticker Size (mm)
                </label>
                <button
                  type="button"
                  onClick={() => applyPreset(SIZE_PRESETS[0])}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-slate-800"
                >
                  <FiRotateCcw size={11} /> Reset
                </button>
              </div>
              <div className="mt-1.5 grid grid-cols-2 gap-2">
                {SIZE_PRESETS.map((p) => {
                  const active = Number(widthMm) === p.widthMm && Number(heightMm) === p.heightMm;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p)}
                      className={`rounded-xl border px-3 py-2 text-xs font-black transition ${
                        active
                          ? "border-emerald-700 bg-emerald-50 text-emerald-900"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 grid grid-cols-4 gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-500">Width (mm)</label>
                  <input
                    type="number"
                    min={15}
                    max={210}
                    step={0.5}
                    value={widthMm}
                    onChange={(e) => setWidthMm(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500">Height (mm)</label>
                  <input
                    type="number"
                    min={15}
                    max={297}
                    step={0.5}
                    value={heightMm}
                    onChange={(e) => setHeightMm(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500">Margin (mm)</label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    step={0.5}
                    value={marginMm}
                    onChange={(e) => setMarginMm(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-500">Copies</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    step={1}
                    value={copies}
                    onChange={(e) => setCopies(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-bold"
                  />
                </div>
              </div>
            </div>

            {err && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">
                {err}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                disabled={!cleanCode || printing}
                onClick={() => openPrintWindow([{ code: cleanCode, copies, mode: formatMode }])}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#112d25] px-4 py-3 text-sm font-black text-white hover:bg-[#1a4337] disabled:opacity-50"
              >
                <FiPrinter size={16} />
                {printing ? "Preparing..." : `Print ${cleanCode || "---"} (${dims.widthMm}×${dims.heightMm} mm)`}
              </button>
              <button
                type="button"
                disabled={!cleanCode || printing}
                onClick={handleAddToQueue}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-3 text-xs font-extrabold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <FiPlus size={15} /> Add to Queue
              </button>
            </div>
          </div>

          {/* Live Preview */}
          <div className="flex flex-col items-center justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:col-span-5">
            <div className="w-full text-left">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                Live Sticker Preview
              </span>
              <p className="text-[11px] text-slate-400">
                {dims.widthMm} × {dims.heightMm} mm · {dims.marginMm} mm margin
              </p>
            </div>

            <div className="my-4 flex items-center justify-center rounded-xl bg-slate-100 p-6 w-full">
              <div
                style={{
                  width: `${previewW}px`,
                  height: `${previewH}px`,
                  padding: `${previewPad}px`,
                }}
                className="flex flex-col items-center justify-center border border-dashed border-slate-400 bg-white shadow-sm"
              >
                {!cleanCode ? (
                  <span className="text-xs font-bold text-slate-400">Type code</span>
                ) : formatMode === "text" ? (
                  <span
                    className="font-mono font-black leading-none tracking-wider text-black"
                    style={{ fontSize: `${Math.round(previewH * 0.42)}px` }}
                  >
                    {cleanCode}
                  </span>
                ) : (
                  <>
                    {previewQrUrl ? (
                      <img
                        src={previewQrUrl}
                        alt={cleanCode}
                        style={{
                          width: `${Math.round(metrics.qrMm * previewScale)}px`,
                          height: `${Math.round(metrics.qrMm * previewScale)}px`,
                          imageRendering: "pixelated",
                        }}
                      />
                    ) : null}
                    <span
                      className="mt-1 font-mono font-black leading-none tracking-widest text-black"
                      style={{ fontSize: `${Math.max(12, Math.round(metrics.fontPt * 0.3528 * previewScale))}px` }}
                    >
                      {cleanCode}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="w-full rounded-xl bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
              Pure black-on-white thermal format with no background ink.
            </div>
          </div>
        </div>

        {/* Batch Print Queue */}
        {queue.length > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-extrabold text-slate-900">
                  Batch Print Queue ({queue.reduce((s, q) => s + (Number(q.copies) || 1), 0)} labels total)
                </h2>
                <p className="text-[11px] text-slate-500">All queued labels print at {dims.widthMm} × {dims.heightMm} mm</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQueue([])}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50"
                >
                  <FiTrash2 size={12} /> Clear
                </button>
                <button
                  type="button"
                  disabled={printing}
                  onClick={() => openPrintWindow(queue)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-4 py-2 text-xs font-black text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  <FiPrinter size={13} /> Print Batch ({queue.length})
                </button>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {queue.map((item) => (
                <div
                  key={item.id}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold"
                >
                  <span className="font-mono font-black text-slate-900">{item.code}</span>
                  <span className="text-slate-500">×{item.copies} · {item.mode === "text" ? "Text" : "QR"}</span>
                  <button
                    type="button"
                    onClick={() => setQueue((prev) => prev.filter((x) => x.id !== item.id))}
                    className="text-slate-400 hover:text-red-600"
                    title="Remove"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
