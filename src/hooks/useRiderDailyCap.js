import { useMemo } from "react";
import { useStoreConfig } from "./useStoreConfig";

export const DEFAULT_RIDER_DAILY_CAP = 30;

export function useRiderDailyCap() {
  const { config, loaded } = useStoreConfig();

  const riderDailyCap = useMemo(() => {
    const parsed = Number(config?.riderDailyOrderCap);
    return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : DEFAULT_RIDER_DAILY_CAP;
  }, [config]);

  return {
    riderDailyCap,
    defaultCap: DEFAULT_RIDER_DAILY_CAP,
    loaded,
  };
}
