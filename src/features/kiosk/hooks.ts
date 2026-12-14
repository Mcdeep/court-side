import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

export function useClock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return now;
}

export function useRotatingPages<T>(items: T[], perPage: number, intervalMs: number) {
  const pages = useMemo(() => {
    const p: T[][] = [];
    for (let i = 0; i < items.length; i += perPage) p.push(items.slice(i, i + perPage));
    return p.length ? p : ([] as T[][]);
  }, [items, perPage]);
  const [page, setPage] = useState(0);
  useEffect(() => {
    if (pages.length <= 1) return;
    const t = setInterval(() => setPage((p) => (p + 1) % pages.length), intervalMs);
    return () => clearInterval(t);
  }, [pages.length, intervalMs]);
  return [pages[page % pages.length] ?? [], page, pages.length] as const;
}

/**
 * Measures overflow on a `<container><track>…</track></container>` pair and
 * toggles a CSS-driven auto-scroll animation when the track no longer fits.
 * Shared by every kiosk marquee/ticker/board-scroll — they only differ in
 * axis, class name, and which CSS custom properties drive their animation.
 */
export function useAutoScroll<T extends HTMLElement>(
  options: {
    axis: "x" | "y";
    activeClass: string;
    shiftVar: string;
    durationVar?: string;
    minDurationSec?: number;
    speedDivisor?: number;
    extraPadding?: number;
  },
  deps: unknown[],
) {
  const {
    axis,
    activeClass,
    shiftVar,
    durationVar,
    minDurationSec = 10,
    speedDivisor = 12,
    extraPadding = 0,
  } = options;
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const track = el.firstElementChild as HTMLElement | null;
    if (!track) return;

    const check = () => {
      const overflow =
        axis === "x" ? track.scrollWidth - el.clientWidth : track.scrollHeight - el.clientHeight;
      if (overflow > 4) {
        el.classList.add(activeClass);
        el.style.setProperty(shiftVar, `-${overflow + extraPadding}px`);
        if (durationVar) {
          el.style.setProperty(
            durationVar,
            `${Math.max(minDurationSec, overflow / speedDivisor)}s`,
          );
        }
      } else {
        el.classList.remove(activeClass);
      }
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return ref;
}

/**
 * Shrinks text to fit a fixed-size box. Steps the `--fit` CSS variable on the
 * content element down from 1 until the content fits inside the box's padding
 * (or `min` is reached), re-checking whenever the box resizes or web fonts
 * finish loading. Size the text
 * with {@link fitSize} so it follows the variable.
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
