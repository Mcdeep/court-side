import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "#/../convex/_generated/api";
import type { Doc, Id } from "#/../convex/_generated/dataModel";
import { AppDialog } from "#/components/app-dialog";
import { PersonPicker } from "#/components/person-picker";
import { Avatar } from "#/components/ui/avatar";
import { Button } from "#/components/ui/button";
import { useAsyncAction } from "#/hooks/use-async-action";
import { cleanErrorText } from "#/lib/utils";

type RosterMember = Doc<"members"> & { email?: string };
type Totals = { points?: number; tournaments: number; skillRating?: number };

// Ignore case and accents, so "Ame" finds "Amé".
function normalize(s: string) {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

// The roster members `duplicate` could be merged into, matching `search`.
export function mergeCandidates<T extends { _id: string; name: string }>(
  roster: T[],
  duplicateId: string,
  search: string,
) {
  const q = normalize(search);
  return roster.filter((m) => m._id !== duplicateId && (!q || normalize(m.name).includes(q)));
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
  const { working, error, run } = useAsyncAction();
  const merge = useMutation(api.members.merge);
  const preview = useQuery(
    api.members.mergePreview,
    keep ? { keepMemberId: keep._id, dropMemberId: duplicate._id } : "skip",
  );

  const candidates = mergeCandidates(roster, duplicate._id, search);

  function pick(id: Id<"members">) {
    const m = roster.find((r) => r._id === id);
    if (!m) return;
    setKeep(m);
    setNameChoice(m.name.length >= duplicate.name.length ? "keep" : "duplicate");
  }

  async function handleMerge() {
    if (!keep) return;
    await run(async () => {
      await merge({
        keepMemberId: keep._id,
        dropMemberId: duplicate._id,
        name: nameChoice === "keep" ? keep.name : duplicate.name,
      });
      onClose();
    });
  }

  return (
    <AppDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={keep ? "Confirm merge" : `Merge "${duplicate.name}" into…`}
      description={
        keep
          ? `"${duplicate.name}" will be removed and everything moves to "${keep.name}".`
          : "Pick the roster member this is a duplicate of. Their history and points are combined into one player."
      }
      maxWidth={keep ? "sm:max-w-[520px]" : undefined}
    >
      {!keep ? (
        <PersonPicker
          search={search}
          onSearchChange={setSearch}
          placeholder="Search roster…"
          items={candidates.map((m) => ({
            id: m._id,
            name: m.name,
            detail: m.email ?? "Not linked to an account",
          }))}
          emptyText="No members match."
          onPick={(id) => pick(id as Id<"members">)}
          onCancel={onClose}
        />
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <MemberCard label="Keep" member={keep} totals={preview?.keep} />
            <MemberCard label="Remove" member={duplicate} totals={preview?.drop} />
          </div>

          <div className="rounded-xl bg-zinc-50 px-4 py-3 text-sm">
            {!preview ? (
              <span className="text-ink-mute animate-pulse">Checking…</span>
            ) : (
              <>
                <span className="text-ink-mute">After merging: </span>
                <span className="font-semibold tnum">{preview.result.points ?? 0} points</span>
                <span className="text-ink-mute"> · </span>
                <span className="tnum">{preview.result.tournaments} tournaments</span>
                {preview.movedEntries > 0 && (
                  <span className="text-ink-mute">
                    {" "}
                    · {preview.movedEntries} entr{preview.movedEntries === 1 ? "y" : "ies"} moved
                  </span>
                )}
              </>
            )}
          </div>

          {keep.name !== duplicate.name && (
            <fieldset className="space-y-1.5">
              <legend className="text-[12px] font-semibold text-ink-mute mb-1">
                Name to keep
              </legend>
              {(["keep", "duplicate"] as const).map((choice) => (
                <label key={choice} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="radio"
                    name="merge-name"
                    checked={nameChoice === choice}
                    onChange={() => setNameChoice(choice)}
                  />
                  {choice === "keep" ? keep.name : duplicate.name}
                </label>
              ))}
            </fieldset>
          )}

          {preview?.error && <p className="text-red-500 text-sm">{preview.error}</p>}
          {error && <p className="text-red-500 text-sm">{cleanErrorText(error)}</p>}

          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setKeep(null)}>
              Back
            </Button>
            <Button
              variant="primary"
              className="flex-1"
              onClick={handleMerge}
              disabled={working || !preview || Boolean(preview.error)}
            >
              {working ? "Merging…" : "Merge"}
            </Button>
          </div>
        </div>
      )}
    </AppDialog>
  );
}

function MemberCard({
  label,
  member,
  totals,
}: {
  label: string;
  member: RosterMember;
  totals: Totals | undefined;
}) {
  return (
    <div className="rounded-xl ring-1 ring-zinc-200 p-3 space-y-2">
      <div className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">{label}</div>
      <div className="flex items-center gap-2 min-w-0">
        <Avatar name={member.name} size={28} />
        <div className="font-semibold text-sm truncate">{member.name}</div>
      </div>
      <dl className="text-[12px] text-ink-mute space-y-0.5">
        <Row term="Points" value={totals ? (totals.points ?? "—") : "…"} />
        <Row term="Tournaments" value={totals ? totals.tournaments : "…"} />
        <Row
          term="Rating"
          value={totals ? (totals.skillRating?.toFixed(1) ?? "—") : "…"}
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
