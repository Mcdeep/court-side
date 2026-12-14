// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Doc, Id } from "#/../convex/_generated/dataModel";
import { MergeMemberModal, mergeCandidates } from "./merge-member-modal";

type Preview = {
  error: string | null;
  keep: { points?: number; tournaments: number; skillRating?: number };
  drop: { points?: number; tournaments: number; skillRating?: number };
  result: { points?: number; tournaments: number; skillRating?: number };
  movedEntries: number;
};

const merge = vi.hoisted(() => vi.fn());
const preview = vi.hoisted(() => ({ current: undefined as Preview | null | undefined }));
const previewArgs = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({
  useMutation: () => merge,
  useQuery: (_ref: unknown, args: unknown) => {
    previewArgs(args);
    return args === "skip" ? undefined : preview.current;
  },
}));

afterEach(cleanup);
beforeEach(() => {
  merge.mockReset().mockResolvedValue(null);
  previewArgs.mockReset();
  preview.current = undefined;
});

const member = (id: string, name: string, extra: Partial<Doc<"members">> = {}) =>
  ({
    _id: id as Id<"members">,
    _creationTime: 0,
    organizationId: "org" as Id<"organizations">,
    name,
    ...extra,
  }) as Doc<"members">;

const duplicate = member("dup", "Ame Snyman");
const keep = member("keep", "Amé Snyman", { startingPoints: 29.5 });
const roster = [duplicate, keep, member("other", "Sam Jones")];

const okPreview: Preview = {
  error: null,
  keep: { points: 29.5, tournaments: 3 },
  drop: { tournaments: 1 },
  result: { points: 29.5, tournaments: 4 },
  movedEntries: 1,
};

function view() {
  const onClose = vi.fn();
  const utils = render(<MergeMemberModal duplicate={duplicate} roster={roster} onClose={onClose} />);
  const rerender = () =>
    utils.rerender(<MergeMemberModal duplicate={duplicate} roster={roster} onClose={onClose} />);
  return { onClose, rerender };
}

test("previews the merge, lets you pick the name, and submits the chosen ids", async () => {
  const { onClose, rerender } = view();
  expect(previewArgs).toHaveBeenLastCalledWith("skip");

  fireEvent.click(screen.getByRole("button", { name: /Amé Snyman/ }));
  expect(previewArgs).toHaveBeenLastCalledWith({ keepMemberId: "keep", dropMemberId: "dup" });
  expect(screen.getByText("Checking…")).toBeTruthy();
  expect((screen.getByRole("button", { name: "Merge" }) as HTMLButtonElement).disabled).toBe(true);

  preview.current = okPreview;
  rerender();
  expect(screen.getByText("29.5 points")).toBeTruthy();
  expect(screen.getByText("4 tournaments")).toBeTruthy();

  // Same length, so the kept member's name is preselected; switch it.
  expect((screen.getByRole("radio", { name: "Amé Snyman" }) as HTMLInputElement).checked).toBe(
    true,
  );
  fireEvent.click(screen.getByRole("radio", { name: "Ame Snyman" }));

  fireEvent.click(screen.getByRole("button", { name: "Merge" }));
  await waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(merge).toHaveBeenCalledWith({
    keepMemberId: "keep",
    dropMemberId: "dup",
    name: "Ame Snyman",
  });
});

test("shows why a merge is refused and won't submit it", () => {
  preview.current = { ...okPreview, error: "These members played in the same tournament" };
  view();
  fireEvent.click(screen.getByRole("button", { name: /Amé Snyman/ }));
  expect(screen.getByText("These members played in the same tournament")).toBeTruthy();
  const button = screen.getByRole("button", { name: "Merge" }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  fireEvent.click(button);
  expect(merge).not.toHaveBeenCalled();
});

test("keeps the dialog open and shows the error when the merge fails", async () => {
  preview.current = okPreview;
  merge.mockRejectedValueOnce(new Error("Member not found"));
  const { onClose } = view();
  fireEvent.click(screen.getByRole("button", { name: /Amé Snyman/ }));
  fireEvent.click(screen.getByRole("button", { name: "Merge" }));
  await waitFor(() => expect(screen.getByText(/Member not found/)).toBeTruthy());
  expect(onClose).not.toHaveBeenCalled();
});

test("Back returns to the picker", () => {
  view();
  fireEvent.click(screen.getByRole("button", { name: /Amé Snyman/ }));
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByPlaceholderText("Search roster…")).toBeTruthy();
  expect(previewArgs).toHaveBeenLastCalledWith("skip");
});

const names = (search: string, duplicateId = "1") =>
  mergeCandidates(
    [
      { _id: "1", name: "Ame Snyman" },
      { _id: "2", name: "Amé Snyman" },
      { _id: "3", name: "Sam Jones" },
    ],
    duplicateId,
    search,
  ).map((m) => m.name);

test("search ignores accents and case in either direction", () => {
  expect(names("ame")).toEqual(["Amé Snyman"]);
  expect(names("AMÉ", "3")).toEqual(["Ame Snyman", "Amé Snyman"]);
});

test("search never offers the duplicate itself, and blank lists everyone else", () => {
  expect(names("")).toEqual(["Amé Snyman", "Sam Jones"]);
  expect(names("   ", "3")).toEqual(["Ame Snyman", "Amé Snyman"]);
});
