import { useCallback, useSyncExternalStore } from "react";

export function useMediaQuery(query, defaultValue = true) {
  const subscribe = useCallback(
    (onStoreChange) => {
      if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
        return () => {};
      }
      const mq = window.matchMedia(query);
      if (mq.addEventListener) mq.addEventListener("change", onStoreChange);
      else if (mq.addListener) mq.addListener(onStoreChange);
      return () => {
        if (mq.removeEventListener) mq.removeEventListener("change", onStoreChange);
        else if (mq.removeListener) mq.removeListener(onStoreChange);
      };
    },
    [query],
  );

  const getSnapshot = useCallback(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return defaultValue;
    }
    return window.matchMedia(query).matches;
  }, [query, defaultValue]);

  const getServerSnapshot = useCallback(() => defaultValue, [defaultValue]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
