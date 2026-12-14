import { Icon } from "#/components/ui/icon";

// Shared by the Rankings and series Season Review pages.

export function RankBadge({ rank }: { rank: number }) {
  if (rank === 1)
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-yellow-100 text-yellow-700 font-bold text-xs">
        1
      </span>
    );
  if (rank === 2)
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-zinc-100 text-zinc-600 font-bold text-xs">
        2
      </span>
    );
  if (rank === 3)
    return (
      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-orange-100 text-orange-700 font-bold text-xs">
        3
      </span>
    );
  return <span className="tnum text-sm text-ink-mute font-semibold">{rank}</span>;
}

export function Stat({ label, value, icon }: { label: string; value: number; icon: string }) {
  return (
    <div className="rounded-2xl p-4 bg-white ring-1 ring-zinc-200/80 shadow-card">
      <div className="flex items-center justify-between">
        <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-mute">
          {label}
        </span>
        <span className="w-7 h-7 rounded-lg flex items-center justify-center bg-zinc-100 text-zinc-400">
          <Icon name={icon as any} className="w-4 h-4" />
        </span>
      </div>
      <div className="mt-2 font-display font-bold text-[30px] leading-none tnum">{value}</div>
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="w-full px-10 py-8 animate-pulse">
      <div className="h-9 w-32 bg-zinc-100 rounded-xl mb-7" />
      <div className="grid grid-cols-3 gap-4 mb-7">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-24 bg-zinc-100 rounded-2xl" />
        ))}
      </div>
      <div className="h-64 bg-zinc-100 rounded-2xl" />
    </div>
  );
}
