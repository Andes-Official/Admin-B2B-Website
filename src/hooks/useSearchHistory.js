import { useCallback, useEffect, useState } from "react";

const MAX_ITEMS = 12;

function readItems(key) {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed)
      ? parsed.filter((s) => typeof s === "string" && s.trim()).slice(0, MAX_ITEMS)
      : [];
  } catch {
    return [];
  }
}

function writeItems(key, items) {
  try {
    window.localStorage.setItem(key, JSON.stringify(items.slice(0, MAX_ITEMS)));
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Per-device search history persisted in localStorage.
 * Auto-saves settled queries (after 1.2s pause) and exposes manual add/remove/clear.
 */
export function useSearchHistory(storageKey, currentQuery = "") {
  const [history, setHistory] = useState(() => readItems(storageKey));

  const addHistory = useCallback((raw) => {
    const q = String(raw || "").trim();
    if (q.length < 2) return;
    setHistory((prev) => {
      const next = [q, ...prev.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX_ITEMS);
      writeItems(storageKey, next);
      return next;
    });
  }, [storageKey]);

  const removeHistory = useCallback((item) => {
    setHistory((prev) => {
      const next = prev.filter((x) => x !== item);
      writeItems(storageKey, next);
      return next;
    });
  }, [storageKey]);

  const clearHistory = useCallback(() => {
    setHistory([]);
    writeItems(storageKey, []);
  }, [storageKey]);

  useEffect(() => {
    const q = String(currentQuery || "").trim();
    if (q.length < 2) return undefined;
    const t = setTimeout(() => addHistory(q), 1200);
    return () => clearTimeout(t);
  }, [currentQuery, addHistory]);

  return { history, addHistory, removeHistory, clearHistory };
}
