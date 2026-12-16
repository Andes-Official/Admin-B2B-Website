import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * Syncs a piece of UI state (tab, preset, filter, date) with URL search params
 * using history replace so refreshes preserve the current view cleanly.
 */
export function useUrlState(key, defaultValue, options = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { parse, serialize } = options;

  const raw = searchParams.get(key);
  let value;
  if (raw === null) {
    value = typeof defaultValue === "function" ? defaultValue() : defaultValue;
  } else if (parse) {
    value = parse(raw);
  } else if (typeof defaultValue === "boolean") {
    value = raw === "1" || raw === "true";
  } else if (typeof defaultValue === "number") {
    const n = Number(raw);
    value = Number.isFinite(n) ? n : defaultValue;
  } else {
    value = raw;
  }

  const defResolved = typeof defaultValue === "function" ? defaultValue() : defaultValue;

  const setValue = useCallback(
    (updater) => {
      setSearchParams(
        (prev) => {
          const nextParams = new URLSearchParams(prev);
          const curRaw = nextParams.get(key);
          let curVal;
          if (curRaw === null) {
            curVal = defResolved;
          } else if (parse) {
            curVal = parse(curRaw);
          } else if (typeof defResolved === "boolean") {
            curVal = curRaw === "1" || curRaw === "true";
          } else if (typeof defResolved === "number") {
            const n = Number(curRaw);
            curVal = Number.isFinite(n) ? n : defResolved;
          } else {
            curVal = curRaw;
          }

          const nextVal = typeof updater === "function" ? updater(curVal) : updater;
          const out = serialize
            ? serialize(nextVal)
            : typeof nextVal === "boolean"
              ? (nextVal ? "1" : "0")
              : String(nextVal ?? "");
          const defStr = serialize
            ? serialize(defResolved)
            : typeof defResolved === "boolean"
              ? (defResolved ? "1" : "0")
              : String(defResolved ?? "");

          if (nextVal === undefined || nextVal === null || out === "" || out === defStr) {
            nextParams.delete(key);
          } else {
            nextParams.set(key, out);
          }
          return nextParams;
        },
        { replace: true }
      );
    },
    [key, defResolved, parse, serialize, setSearchParams]
  );

  return [value, setValue];
}
