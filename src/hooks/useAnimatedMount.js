import { useEffect, useState } from "react";

/**
 * Keeps an overlay mounted during its CSS exit transition while triggering
 * enter transitions cleanly on the next animation frame.
 */
export function useAnimatedMount(open, exitMs = 200) {
  const isOpen = Boolean(open);
  const [prevOpen, setPrevOpen] = useState(isOpen);
  const [exiting, setExiting] = useState(false);
  const [visible, setVisible] = useState(isOpen);

  if (isOpen !== prevOpen) {
    setPrevOpen(isOpen);
    setExiting(!isOpen);
    setVisible(false);
  }

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;

    if (isOpen) {
      if (typeof requestAnimationFrame === "function") {
        raf1 = requestAnimationFrame(() => {
          raf2 = requestAnimationFrame(() => setVisible(true));
        });
      } else {
        timer = window.setTimeout(() => setVisible(true), 0);
      }
    } else if (exiting) {
      timer = window.setTimeout(() => setExiting(false), exitMs);
    }

    return () => {
      if (raf1 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf1);
      if (raf2 && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf2);
      if (timer) window.clearTimeout(timer);
    };
  }, [isOpen, exiting, exitMs]);

  return { mounted: isOpen || exiting, visible: isOpen && visible };
}
