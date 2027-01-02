import { useMemo } from "react";

function toDateStr(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Last full month against the month before it. */
export function useKpiMonths() {
  return useMemo(() => {
    const now = new Date();
    const lastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const before = new Date(now.getFullYear(), now.getMonth() - 2, 1);
    const range = {
      from: toDateStr(new Date(lastMonth.getFullYear(), lastMonth.getMonth(), 1)),
      to: toDateStr(new Date(lastMonth.getFullYear(), lastMonth.getMonth() + 1, 0)),
    };
    return { lastMonth, before, range };
  }, []);
}
