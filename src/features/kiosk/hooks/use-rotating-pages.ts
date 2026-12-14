import { useEffect, useMemo, useState } from "react";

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
