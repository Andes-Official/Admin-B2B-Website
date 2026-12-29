import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "../firebase";

export const DEFAULT_RIDER_DAILY_CAP = 20;

let sharedState = { riderDailyCap: DEFAULT_RIDER_DAILY_CAP, loaded: false };
let unsubFirestore = null;
const listeners = new Set();

function notifyListeners() {
  for (const fn of listeners) fn(sharedState);
}

function ensureSubscribed() {
  if (unsubFirestore) return;
  try {
    unsubFirestore = onSnapshot(
      doc(db, "store_settings", "config"),
      (snap) => {
        const data = snap.exists() ? snap.data() || {} : {};
        const parsed = Number(data.riderDailyOrderCap);
        const riderDailyCap = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : DEFAULT_RIDER_DAILY_CAP;
        sharedState = { riderDailyCap, loaded: true };
        notifyListeners();
      },
      () => {
        sharedState = { riderDailyCap: sharedState.riderDailyCap || DEFAULT_RIDER_DAILY_CAP, loaded: true };
        notifyListeners();
      }
    );
  } catch {
    sharedState = { riderDailyCap: DEFAULT_RIDER_DAILY_CAP, loaded: true };
    notifyListeners();
  }
}

export function useRiderDailyCap() {
  const [state, setState] = useState(sharedState);

  useEffect(() => {
    listeners.add(setState);
    ensureSubscribed();
    setState(sharedState);
    return () => {
      listeners.delete(setState);
      if (listeners.size === 0 && unsubFirestore) {
        try {
          unsubFirestore();
        } catch {
          // ignore
        }
        unsubFirestore = null;
      }
    };
  }, []);

  return {
    riderDailyCap: state.riderDailyCap,
    defaultCap: DEFAULT_RIDER_DAILY_CAP,
    loaded: state.loaded,
  };
}
