import { useLayoutEffect, useRef } from "react";

/**
 * Shrinks text to fit a fixed-size box. Steps the `--fit` CSS variable on the
 * content element down from 1 until the content fits inside the box's padding
 * (or `min` is reached), re-checking whenever the box resizes or web fonts
 * finish loading. Size the text with {@link fitSize} so it follows the variable.
 */
export function useFitText(
  deps: unknown[],
  { min = 0.4, step = 0.05 }: { min?: number; step?: number } = {},
) {
  const boxRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const box = boxRef.current;
    const content = contentRef.current;
    if (!box || !content) return;

    const fit = () => {
      const style = getComputedStyle(box);
      const availH =
        box.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const availW =
        box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const overflows = () => content.scrollHeight > availH || content.scrollWidth > availW;
      let scale = 1;
      content.style.setProperty("--fit", "1");
      while (scale > min && overflows()) {
        scale = Math.max(min, scale - step);
        content.style.setProperty("--fit", String(scale));
      }
    };
    fit();

    // A web font swapping in (font-display: swap) changes the text's size
    // without resizing the box, so refit when fonts finish loading too.
    let active = true;
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    void fonts?.ready.then(() => active && fit());
    fonts?.addEventListener("loadingdone", fit);

    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(fit);
    ro?.observe(box);
    return () => {
      active = false;
      fonts?.removeEventListener("loadingdone", fit);
      ro?.disconnect();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, min, step]);

  return { boxRef, contentRef };
}

/** Inline font size that scales with the `--fit` variable set by {@link useFitText}. */
export const fitSize = (px: number) => ({ fontSize: `calc(${px}px * var(--fit, 1))` });
