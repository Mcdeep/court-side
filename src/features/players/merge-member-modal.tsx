import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "#/../convex/_generated/api";
import type { Doc } from "#/../convex/_generated/dataModel";
import { AppDialog } from "#/components/app-dialog";
import { Avatar } from "#/components/ui/avatar";
import { Button } from "#/components/ui/button";
import { Input } from "#/components/ui/input";
import { useAsyncAction } from "#/hooks/use-async-action";
import { cleanErrorText } from "#/lib/utils";

type RosterMember = Doc<"members"> & { email?: string };

// Ignore case and accents, so "Ame" finds "Amé".
function normalize(s: string) {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim();
}

// Opened from a duplicate roster row: pick the member to keep, confirm,
// and the duplicate is folded into it (see convex/members.ts `merge`).
export function MergeMemberModal({
  duplicate,
  roster,
  onClose,
}: {
  duplicate: RosterMember;
  roster: RosterMember[];
  onClose: () => void;
}) {
  const [search, setSearch] = useState(duplicate.name.split(/\s+/)[0] ?? "");
  const [keep, setKeep] = useState<RosterMember | null>(null);
  const [nameChoice, setNameChoice] = useState<"keep" | "duplicate">("keep");
  const { working, error, setError, run } = useAsyncAction();
  const merge = useMutation(api.members.merge);

  const q = normalize(search);
  const candidates = roster
    .filter((m) => m._id !== duplicate._id)
    .filter((m) => !q || normalize(m.name).includes(q));

  async function handleMerge() {
    if (!keep) return;
    setError("");
    await run(async () => {
      await merge({
        keepMemberId: keep._id,
        dropMemberId: duplicate._id,
        name: nameChoice === "keep" ? keep.name : duplicate.name,
      });
      onClose();
    });
  }

  if (!keep) {
    return (
      <AppDialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={`Merge "${duplicate.name}" into…`}
        description="Pick the roster member this is a duplicate of. Their history and points are combined into one player."
      >
        <div className="space-y-3">
          <Input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search roster…"
          />
          <div className="max-h-64 overflow-y-auto -mx-1 space-y-0.5">
            {candidates.length === 0 ? (
              <div className="text-center py-6 text-ink-mute text-sm">No members match.</div>
            ) : (
              candidates.map((m) => (
                <button
                  key={m._id}
                  onClick={() => {
                    setKeep(m);
                    setNameChoice(m.name.length >= duplicate.name.length ? "keep" : "duplicate");
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors hover:bg-zinc-50 text-left"
                >
                  <Avatar name={m.name} size={32} />
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-sm">{m.name}</div>
                    <div className="text-[12px] text-ink-mute">
                      {m.email ?? "Not linked to an account"}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
          <Button variant="outline" className="w-full" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </AppDialog>
    );
  }

  const bothLinked = Boolean(keep.userId && duplicate.userId);
  const combinedPoints =
    keep.startingPoints === undefined && duplicate.startingPoints === undefined
      ? undefined
      : (keep.startingPoints ?? 0) + (duplicate.startingPoints ?? 0);

  return (
    <AppDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Confirm merge"
      description={`"${duplicate.name}" will be removed and everything moves to "${keep.name}".`}
      maxWidth="sm:max-w-[520px]"
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <MemberCard label="Keep" member={keep} />
          <MemberCard label="Remove" member={duplicate} />
        </div>

        <div className="rounded-xl bg-zinc-50 px-4 py-3 text-sm">
          <span className="text-ink-mute">Combined points: </span>
          <span className="font-semibold tnum">{combinedPoints ?? "—"}</span>
        </div>

        {keep.name !== duplicate.name && (
          <fieldset className="space-y-1.5">
            <legend className="text-[12px] font-semibold text-ink-mute mb-1">Name to keep</legend>
            {(["keep", "duplicate"] as const).map((choice) => {
              const label = choice === "keep" ? keep.name : duplicate.name;
              return (
                <label key={choice} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="radio"
                    name="merge-name"
                    checked={nameChoice === choice}
                    onChange={() => setNameChoice(choice)}
                  />
                  {label}
                </label>
              );
            })}
          </fieldset>
        )}

        {bothLinked && (
          <p className="text-red-500 text-sm">
            Both members are linked to accounts. Unlink one before merging.
          </p>
        )}
        {error && <p className="text-red-500 text-sm">{cleanErrorText(error)}</p>}

        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setKeep(null)}>
            Back
          </Button>
          <Button
            variant="primary"
            className="flex-1"
            onClick={handleMerge}
            disabled={working || bothLinked}
          >
            {working ? "Merging…" : "Merge"}
          </Button>
        </div>
      </div>
    </AppDialog>
  );
}

function MemberCard({ label, member }: { label: string; member: RosterMember }) {
  return (
    <div className="rounded-xl ring-1 ring-zinc-200 p-3 space-y-2">
      <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">{label}</div>
      <div className="flex items-center gap-2 min-w-0">
        <Avatar name={member.name} size={28} />
        <div className="font-semibold text-sm truncate">{member.name}</div>
      </div>
      <dl className="text-[12px] text-ink-mute space-y-0.5">
        <Row term="Points" value={member.startingPoints ?? "—"} />
        <Row term="Tournaments" value={member.tournamentsPlayed ?? 0} />
        <Row
          term="Rating"
          value={member.skillRating !== undefined ? member.skillRating.toFixed(1) : "—"}
        />
        <Row term="Account" value={member.email ?? (member.userId ? "Linked" : "Not linked")} />
      </dl>
    </div>
  );
}

function Row({ term, value }: { term: string; value: string | number }) {
  return (
    <div className="flex justify-between gap-2">
      <dt>{term}</dt>
      <dd className="tnum text-zinc-700 truncate">{value}</dd>
    </div>
  );
}
