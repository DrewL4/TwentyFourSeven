import { useCallback, useState } from "react";

/** Callback ref + measured height (ResizeObserver), for virtualized lists that fill a flex area. */
export function useElementHeight<T extends HTMLElement>(fallback = 480) {
  const [height, setHeight] = useState(fallback);
  const ref = useCallback((node: T | null) => {
    if (!node) return;
    const update = () => setHeight(Math.max(120, Math.floor(node.getBoundingClientRect().height)));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(node);
    // Disconnect when the node leaves the DOM.
    const mo = new MutationObserver(() => {
      if (!node.isConnected) {
        ro.disconnect();
        mo.disconnect();
      }
    });
    if (node.parentNode) mo.observe(node.parentNode, { childList: true });
  }, []);
  return { ref, height };
}
