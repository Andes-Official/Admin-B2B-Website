import { useCallback, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";

// Module-level batch queue so synchronous calls to multiple useUrlState setters
// in the same event handler commit in a single setSearchParams call instead of
// clobbering each other in React Router v7.
const pendingOps = new Map(); // key -> { updater, defResolved, parse, serialize, allowEmpty }
let flushScheduled = false;
let latestSetSearchParams = null;
let latestSearchString = "";

function parseParamValue(raw, defResolved, parse) {
  if (raw === null) return defResolved;
  if (parse) return parse(raw);
  if (typeof defResolved === "boolean") return raw === "1" || raw === "true";
  if (typeof defResolved === "number") {
    const n = Number(raw);
    return Number.isFinite(n) ? n : defResolved;
  }
  return raw;
}

function serializeParamValue(val, serialize) {
  if (serialize) return serialize(val);
  if (typeof val === "boolean") return val ? "1" : "0";
  return String(val ?? "");
}

function getBaseSearchString() {
  if (typeof window !== "undefined" && window.location && typeof window.location.search === "string") {
    return window.location.search.replace(/^\?/, "");
  }
  return latestSearchString;
}

function flushPendingUrlUpdates() {
  flushScheduled = false;
  if (pendingOps.size === 0 || !latestSetSearchParams) {
    pendingOps.clear();
    return;
  }
  const ops = Array.from(pendingOps.entries());
  pendingOps.clear();

  const setter = latestSetSearchParams;
  const baseStr = getBaseSearchString();
  const nextParams = new URLSearchParams(baseStr);
  const beforeStr = nextParams.toString();

  for (const [key, list] of ops) {
    for (const op of list) {
      const curRaw = nextParams.get(key);
      const curVal = parseParamValue(curRaw, op.defResolved, op.parse);
      const nextVal = typeof op.updater === "function" ? op.updater(curVal) : op.updater;
      const out = serializeParamValue(nextVal, op.serialize);
      const defStr = serializeParamValue(op.defResolved, op.serialize);

      if (nextVal === undefined || nextVal === null) {
        nextParams.delete(key);
      } else if (out === "" && op.allowEmpty) {
        if (defStr === "") {
          nextParams.delete(key);
        } else {
          nextParams.set(key, "");
        }
      } else if (out === "" || out === defStr) {
        nextParams.delete(key);
      } else {
        nextParams.set(key, out);
      }
    }
  }

  const afterStr = nextParams.toString();
  if (afterStr === beforeStr) return;

  latestSearchString = afterStr;
  setter(nextParams, { replace: true });
}

export function __resetUrlStateBatchForTests() {
  pendingOps.clear();
  flushScheduled = false;
  latestSetSearchParams = null;
  latestSearchString = "";
}

/**
 * Syncs a piece of UI state (tab, preset, filter, date) with URL search params
 * using history replace so refreshes preserve the current view cleanly.
 * Batches multiple synchronous setter calls in the same tick to prevent clobbering.
 */
export function useUrlState(key, defaultValue, options = {}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const { parse, serialize, allowEmpty = false } = options;

  const defResolved = typeof defaultValue === "function" ? defaultValue() : defaultValue;
  const defRef = useRef(defResolved);
  defRef.current = defResolved;

  const raw = searchParams.get(key);
  const value = parseParamValue(raw, defResolved, parse);

  const searchStr = searchParams.toString();
  latestSetSearchParams = setSearchParams;
  latestSearchString = searchStr;

  useEffect(() => {
    latestSetSearchParams = setSearchParams;
    latestSearchString = searchStr;
  }, [setSearchParams, searchStr]);

  const setValue = useCallback(
    (updater) => {
      latestSetSearchParams = setSearchParams;
      const list = pendingOps.get(key) || [];
      list.push({
        updater,
        defResolved: defRef.current,
        parse,
        serialize,
        allowEmpty,
      });
      pendingOps.set(key, list);

      if (!flushScheduled) {
        flushScheduled = true;
        Promise.resolve().then(flushPendingUrlUpdates);
      }
    },
    [key, parse, serialize, allowEmpty, setSearchParams]
  );

  return [value, setValue];
}
