// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MatchCell } from "./match-cell";
import type { Id, Match } from "./types";

const saveResult = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({ useMutation: () => saveResult }));
beforeEach(() => saveResult.mockReset().mockResolvedValue(null));
afterEach(cleanup);

const match: Match = {
  _id: "match" as Id<"matches">,
  _creationTime: 0,
  roundId: "round" as Id<"rounds">,
  pairAId: "a" as Id<"pairs">,
  pairBId: "b" as Id<"pairs">,
  courtNumber: 1,
  state: "completed",
  pairA: { participantA: null, participantB: null },
  pairB: { participantA: null, participantB: null },
};

function enterPreviousScore(a: string, b: string) {
  fireEvent.change(screen.getByRole("spinbutton", { name: "Previous score for side A" }), {
    target: { value: a },
  });
  fireEvent.change(screen.getByRole("spinbutton", { name: "Previous score for side B" }), {
    target: { value: b },
  });
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
}

test("repairs a missing score through the normal editor before applying a correction", async () => {
  render(<MatchCell match={match} pin="1234" />);
  fireEvent.click(screen.getByRole("button", { name: /Court 1/ }));
  enterPreviousScore("10", "8");
  expect(saveResult).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole("button", { name: "12" })[0]);
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(saveResult).toHaveBeenCalledWith({
      matchId: match._id,
      scoreA: 12,
      scoreB: 8,
      pin: "1234",
      previousScore: { scoreA: 10, scoreB: 8 },
    }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

test("requires both previous scores and accepts zero as a real score", async () => {
  render(<MatchCell match={match} />);
  fireEvent.click(screen.getByRole("button", { name: /Court 1/ }));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(screen.getByRole("alert").textContent).toContain("Enter both previous scores");
  expect(saveResult).not.toHaveBeenCalled();
  enterPreviousScore("0", "8");
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(saveResult).toHaveBeenCalledWith({
      matchId: match._id,
      scoreA: 0,
      scoreB: 8,
      pin: undefined,
      previousScore: { scoreA: 0, scoreB: 8 },
    }),
  );
});

test("keeps a failed save open and shows its error", async () => {
  saveResult.mockRejectedValueOnce(new Error("Score could not be saved"));
  render(<MatchCell match={{ ...match, scoreA: 10, scoreB: 8 }} />);
  fireEvent.click(screen.getByRole("button", { name: /Court 1/ }));
  expect(screen.queryByRole("spinbutton")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("Score could not be saved"),
  );
  expect(screen.getByRole("dialog")).toBeTruthy();
});

test("explains that a finals match requires a winner", () => {
  render(<MatchCell match={{ ...match, state: "in_progress", finalMatchIndex: 0 }} />);
  fireEvent.click(screen.getByRole("button", { name: /Court 1/ }));
  expect(screen.getByText(/Finals require a winner/)).toBeTruthy();
  expect(screen.getByText(/do not change group standings/)).toBeTruthy();
  expect(screen.getByText(/1st \/ 2nd place · Court 1 · Score/)).toBeTruthy();
});

const finalMatch: Match = { ...match, state: "in_progress", finalMatchIndex: 0 };
const openEditor = () => fireEvent.click(screen.getByRole("button", { name: /Court 1/ }));
const tapScore = (n: number, side = 0) =>
  fireEvent.click(screen.getAllByRole("button", { name: String(n) })[side]);
const prompt = () => screen.queryByRole("group", { name: /who won the deciding point/i });
const winners = () => within(prompt()!).getAllByRole("button");
const saveButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Save" });

function renderShared(shown: Match, pointsToWin = 20) {
  render(<MatchCell match={shown} pointsToWin={pointsToWin} scoringMode="shared_total" />);
  openEditor();
}

test.each([
  [0, 11, 10],
  [1, 10, 11],
])("a tied final saves the chosen deciding-point winner (%i)", async (side, scoreA, scoreB) => {
  renderShared(finalMatch);
  expect(prompt()).toBeNull();
  tapScore(10);
  expect(saveButton().disabled).toBe(true);
  fireEvent.click(winners()[side]);
  expect(winners()[side].getAttribute("aria-pressed")).toBe("true");
  expect(winners()[1 - side].getAttribute("aria-pressed")).toBe("false");
  expect(screen.getByText(`Final score: ${scoreA}–${scoreB}`)).toBeTruthy();
  fireEvent.click(saveButton());
  await waitFor(() =>
    expect(saveResult).toHaveBeenCalledWith(expect.objectContaining({ scoreA, scoreB })),
  );
});

test("moving away from a tie clears the winner and restores auto-fill", async () => {
  renderShared(finalMatch);
  tapScore(10);
  fireEvent.click(winners()[0]);
  tapScore(12);
  expect(prompt()).toBeNull();
  tapScore(10);
  expect(saveButton().disabled).toBe(true);
  tapScore(12);
  fireEvent.click(saveButton());
  await waitFor(() =>
    expect(saveResult).toHaveBeenCalledWith(expect.objectContaining({ scoreA: 12, scoreB: 8 })),
  );
});

test("cancelling discards an unsaved winner", () => {
  renderShared(finalMatch);
  tapScore(10);
  fireEvent.click(winners()[0]);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  openEditor();
  expect(prompt()).toBeNull();
  tapScore(10);
  expect(saveButton().disabled).toBe(true);
});

test.each([
  [0, 11, 10],
  [1, 10, 11],
])("reopening a deciding-point result keeps its winner (%i)", async (side, scoreA, scoreB) => {
  renderShared({ ...finalMatch, state: "completed", scoreA, scoreB });
  expect(winners()[side].getAttribute("aria-pressed")).toBe("true");
  tapScore(10);
  expect(screen.getByText(`Final score: ${scoreA}–${scoreB}`)).toBeTruthy();
  fireEvent.click(saveButton());
  await waitFor(() =>
    expect(saveResult).toHaveBeenCalledWith(expect.objectContaining({ scoreA, scoreB })),
  );
});

test("a final already stored as a draw needs a winner", () => {
  renderShared({ ...finalMatch, state: "completed", scoreA: 10, scoreB: 10 });
  expect(prompt()).not.toBeNull();
  expect(saveButton().disabled).toBe(true);
});

test("restoring 11–10 selects its winner and sends the previous score as entered", async () => {
  renderShared({ ...finalMatch, state: "completed" });
  enterPreviousScore("11", "10");
  expect(winners()[0].getAttribute("aria-pressed")).toBe("true");
  fireEvent.click(saveButton());
  await waitFor(() =>
    expect(saveResult).toHaveBeenCalledWith(
      expect.objectContaining({
        scoreA: 11,
        scoreB: 10,
        previousScore: { scoreA: 11, scoreB: 10 },
      }),
    ),
  );
});

test("a failed save keeps the deciding-point winner", async () => {
  saveResult.mockRejectedValueOnce(new Error("Score could not be saved"));
  renderShared(finalMatch);
  tapScore(10);
  fireEvent.click(winners()[0]);
  fireEvent.click(saveButton());
  await screen.findByRole("alert");
  expect(winners()[0].getAttribute("aria-pressed")).toBe("true");
  expect(saveButton().disabled).toBe(false);
});

test("a drawn group match can be saved without a deciding point", () => {
  renderShared({ ...match, state: "in_progress" });
  tapScore(10);
  expect(prompt()).toBeNull();
  expect(saveButton().disabled).toBe(false);
});

test("an odd total never asks for a deciding point", () => {
  renderShared({ ...finalMatch, state: "completed", scoreA: 11, scoreB: 10 }, 21);
  expect(prompt()).toBeNull();
  tapScore(10);
  expect(prompt()).toBeNull();
});

test.each(["first_to", "time_based"] as const)("%s finals don't show the prompt", (mode) => {
  render(<MatchCell match={finalMatch} pointsToWin={20} scoringMode={mode} />);
  openEditor();
  tapScore(10, 0);
  tapScore(10, 1);
  expect(prompt()).toBeNull();
});

test("shared-total finals explain how to enter a deciding-point result", () => {
  renderShared(finalMatch);
  expect(
    screen.getByText(
      /For a final that ended 11–10, tap 10, then choose who won the deciding point\./,
    ),
  ).toBeTruthy();
});
