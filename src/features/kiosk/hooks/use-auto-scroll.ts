import { useEffect, useRef } from "react";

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
