import { Avatar } from "#/components/ui/avatar";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";

export type PersonPickerItem = { id: string; name: string; detail: string };

// Search box + scrolling list of people + Cancel. Callers own the
// filtering and what picking someone does.
export function PersonPicker({
  search,
  onSearchChange,
  placeholder,
  items,
  emptyText,
  disabled,
  onPick,
  onCancel,
}: {
  search: string;
  onSearchChange: (search: string) => void;
  placeholder: string;
  /** undefined while loading */
  items: PersonPickerItem[] | undefined;
  emptyText: string;
  disabled?: boolean;
  onPick: (id: string) => void;
  onCancel: () => void;
}) {
  return (
    <div className="space-y-3">
      <Input
        autoFocus
        value={search}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder={placeholder}
      />
      <div className="max-h-64 overflow-y-auto -mx-1 space-y-0.5">
        {items === undefined ? (
          <div className="text-center py-6 text-ink-mute text-sm animate-pulse">Loading…</div>
        ) : items.length === 0 ? (
          <div className="text-center py-6 text-ink-mute text-sm">{emptyText}</div>
        ) : (
          items.map((item) => (
            <button
              key={item.id}
              onClick={() => onPick(item.id)}
              disabled={disabled}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors hover:bg-zinc-50 text-left disabled:opacity-50"
            >
              <Avatar name={item.name} size={32} />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-sm">{item.name}</div>
                <div className="text-[12px] text-ink-mute">{item.detail}</div>
              </div>
            </button>
          ))
        )}
      </div>
      <Button variant="outline" className="w-full" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
