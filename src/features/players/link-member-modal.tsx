import { useState } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "#/../convex/_generated/api";
import type { Id } from "#/../convex/_generated/dataModel";
import { AppDialog } from "#/components/app-dialog";
import { PersonPicker } from "#/components/person-picker";
import { useAsyncAction } from "#/hooks/use-async-action";
import { cleanErrorText } from "#/lib/utils";

export function LinkMemberModal({
  organizationId,
  memberId,
  memberName,
  linkedUserIds,
  onClose,
}: {
  organizationId: Id<"organizations">;
  memberId: Id<"members">;
  memberName: string;
  linkedUserIds: Id<"users">[];
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const { working, error, run } = useAsyncAction();
  const allUsers = useQuery(api.users.list, { organizationId });
  const linkMember = useMutation(api.members.link);

  const filtered = (allUsers ?? [])
    .filter((u) => !linkedUserIds.includes(u._id))
    .filter(
      (u) =>
        !search ||
        u.name.toLowerCase().includes(search.toLowerCase()) ||
        u.email.toLowerCase().includes(search.toLowerCase()),
    );

  async function handleLink(userId: Id<"users">) {
    await run(async () => {
      await linkMember({ memberId, userId });
      onClose();
    });
  }

  return (
    <AppDialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Link "${memberName}" to an account`}
      description="Search across every signed-up account — the person doesn't need to have played here before."
    >
      {error && <p className="text-red-500 text-sm mb-3">{cleanErrorText(error)}</p>}
      <PersonPicker
        search={search}
        onSearchChange={setSearch}
        placeholder="Search by name or email…"
        items={allUsers && filtered.map((u) => ({ id: u._id, name: u.name, detail: u.email }))}
        emptyText="No accounts match."
        disabled={working}
        onPick={(id) => handleLink(id as Id<"users">)}
        onCancel={onClose}
      />
    </AppDialog>
  );
}
