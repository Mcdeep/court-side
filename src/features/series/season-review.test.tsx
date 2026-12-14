// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SeasonReview, type SeasonData } from "./season-review";

afterEach(cleanup);

const empty: SeasonData["stats"] = {
  summary: { events: 0, players: 0, matches: 0 },
  hallOfFame: [],
  mostAttended: [],
  mostWins: [],
  winRate: [],
  records: [],
};

const data = (
  stats: Partial<SeasonData["stats"]>,
  extra: Partial<SeasonData> = {},
): SeasonData => ({
  seriesName: "Tuesday",
  years: [2026, 2025],
  year: 2026,
  stats: { ...empty, summary: { events: 3, players: 4, matches: 9 }, ...stats },
  ...extra,
});

test("shows an empty state when the season has no tournaments", () => {
  render(
    <SeasonReview
      orgName="Club"
      data={data({ summary: { events: 0, players: 0, matches: 0 } }, { years: [] })}
      onYearChange={() => {}}
    />,
  );
  expect(screen.getByText("No completed tournaments in 2026 yet.")).toBeTruthy();
  expect(screen.queryByLabelText("Season")).toBeNull();
});

test("lists tied players and every record holder", () => {
  render(
    <SeasonReview
      orgName="Club"
      data={data({
        mostAttended: [
          { name: "Ana", rank: 1, events: 3 },
          { name: "Ben", rank: 1, events: 3 },
        ],
        records: [
          {
            id: "biggestWin",
            title: "Biggest win",
            value: 16,
            holders: [
              { names: ["Ana", "Ben"], detail: "18–2 · Week 1" },
              { names: ["Cy", "Di"], detail: "18–2 · Week 3" },
            ],
          },
        ],
      })}
      onYearChange={() => {}}
    />,
  );
  expect(screen.getByText("Biggest win")).toBeTruthy();
  expect(screen.getByText("Ana & Ben")).toBeTruthy();
  expect(screen.getByText("Cy & Di")).toBeTruthy();
  expect(screen.getAllByText("Ana")).toHaveLength(1);
});

test("picking All time reports it to the page", () => {
  const onYearChange = vi.fn();
  render(<SeasonReview orgName="Club" data={data({})} onYearChange={onYearChange} />);
  fireEvent.change(screen.getByLabelText("Season"), { target: { value: "all" } });
  expect(onYearChange).toHaveBeenCalledWith("all");
});
