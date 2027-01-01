import { useState } from "react";
import { FiAlertTriangle, FiCheck, FiChevronDown, FiChevronUp, FiCopy, FiRefreshCw, FiX } from "react-icons/fi";
import { inferErrorCode } from "../../utils/consoleErrors";
import { classifyError } from "../../utils/errorGuidance";

export default function ErrorAlertCard({ error, context = "", code = "", onRetry, onDismiss }) {
  const [showTech, setShowTech] = useState(false);
  const [copied, setCopied] = useState(false);
  if (!error) return null;
  const info = classifyError(error, context);
  const errorCode = inferErrorCode(error, code);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(
          {
            code: errorCode,
            context,
            raw: info.raw,
            timestamp: new Date().toISOString(),
          },
          null,
          2
        )
      );
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div
      role="alert"
      className="rounded-2xl border border-red-200 bg-red-50 p-4 text-red-900"
    >
      <div className="flex items-start gap-3">
        <FiAlertTriangle className="mt-0.5 shrink-0 text-red-600" size={18} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-extrabold text-red-900">{info.title}</span>
            <span className="rounded bg-red-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-red-700">
              {errorCode}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-red-800">{info.explanation}</p>
          {info.suggestions?.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-red-800">
              {info.suggestions.map((s, idx) => (
                <li key={idx}>{s}</li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-800"
              >
                <FiRefreshCw size={12} /> Retry
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowTech((v) => !v)}
              className="inline-flex items-center gap-1 rounded-xl border border-red-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100"
            >
              Technical details {showTech ? <FiChevronUp size={12} /> : <FiChevronDown size={12} />}
            </button>
          </div>
          {showTech && (
            <div className="mt-2 rounded-xl border border-red-200 bg-white p-2.5">
              <div className="mb-1.5 flex justify-end">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                >
                  {copied ? <FiCheck size={10} /> : <FiCopy size={10} />}
                  {copied ? "Copied" : "Copy JSON"}
                </button>
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-slate-600">
                {info.raw}
              </pre>
            </div>
          )}
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="rounded-lg p-1 text-red-700 hover:bg-red-100"
          >
            <FiX size={16} />
          </button>
        )}
      </div>
    </div>
  );
}
