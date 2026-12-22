import { useState } from "react";
import { FiAlertTriangle, FiChevronDown, FiChevronUp, FiRefreshCw, FiX } from "react-icons/fi";
import { classifyError } from "../../utils/errorGuidance";

export default function ErrorAlertCard({ error, context = "", onRetry, onDismiss }) {
  const [showTech, setShowTech] = useState(false);
  if (!error) return null;
  const info = classifyError(error, context);

  return (
    <div
      role="alert"
      className="rounded-2xl border border-red-200 bg-red-50 p-4 text-red-900"
    >
      <div className="flex items-start gap-3">
        <FiAlertTriangle className="mt-0.5 shrink-0 text-red-600" size={18} />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-extrabold text-red-900">{info.title}</div>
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
            <pre className="mt-2 whitespace-pre-wrap break-words rounded-xl border border-red-200 bg-white p-2.5 text-[11px] text-slate-600">
              {info.raw}
            </pre>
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
