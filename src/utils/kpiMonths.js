import { useMemo } from "react";
import { rangeFor, toDateStr } from "../hooks/useOpsDashboard";

/** Last full month against the month before it. */
export function useKpiMonths() {
  return useMemo(() => {
    const now = new Date();
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const before = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    return { lastMonth, before, range: rangeFor("month", toDateStr(lastMonth)) };
  }, []);
}
