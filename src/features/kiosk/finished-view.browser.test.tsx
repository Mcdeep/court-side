// Layout regression tests for the end-of-tournament kiosk screen. These run in
// real Chromium (vitest browser mode) because jsdom does no layout.
import "#/styles.css";
import { afterEach, describe, expect, test } from "vitest";
import { page } from "vitest/browser";
import { cleanup, render } from "vitest-browser-react";
import type { Award } from "./awards-showcase";
import { FinishedView } from "./finished-view";

afterEach(() => cleanup());

const award = (id: string, winners: string[], detail: string): Award => ({
  id,
  title: id.toUpperCase(),
  emoji: "🎯",
  winners,
  detail,
  short: id,
});

const LONG_NAMES: Award[] = [
  award(
    "giantSlayer",
    ["Steve Riley / Leah Nasson"],
    "From 5th & 7th, beat Jovan Jackson / Candice Rautenbach (1st & 3rd) · Round 3",
  ),
  award("onFire", ["Christopher Montgomery-Smith", "Anastasia Papadopoulou"], "6 wins in a row"),
  award("clutch", ["Jovan Jackson / Candice Rautenbach"], "Won 3 deciding points"),
];

const UNBROKEN_NAME: Award[] = [
  award("giantSlayer", ["AlexandriaMontgomeryRichardson"], "Beat the top seed · Round 3"),
  ...LONG_NAMES.slice(1),
];

const SHORT_NAMES: Award[] = [award("giantSlayer", ["Al / Jo"], "Round 3"), ...LONG_NAMES.slice(1)];

// Mirrors the kiosk route's frame around FinishedView (src/routes/kiosk/$tournamentId.tsx).
function Kiosk({ awards }: { awards: Award[] }) {
  return (
    <div className="h-screen bg-ink text-paper flex flex-col overflow-hidden">
      <header className="h-24 shrink-0" />
      <FinishedView leaderboard={[]} awards={awards} />
    </div>
  );
}

const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
const settle = async () => {
  await nextFrame();
  await nextFrame();
};

function featured() {
  const box = document.querySelector<HTMLElement>('[data-testid="featured-award"] > div')!;
  const content = box.firstElementChild as HTMLElement;
  return { box, content };
}

function fitScale() {
  return Number(featured().content.style.getPropertyValue("--fit") || "1");
}

function featuredOverflow() {
  const { box, content } = featured();
  const s = getComputedStyle(box);
  const availH = box.clientHeight - parseFloat(s.paddingTop) - parseFloat(s.paddingBottom);
  const availW = box.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
  return { y: content.scrollHeight - availH, x: content.scrollWidth - availW };
}

function expectLayoutFits() {
  const overflow = featuredOverflow();
  // 1. The featured award's content stays inside the card's padded area.
  expect(overflow.y).toBeLessThanOrEqual(1);
  expect(overflow.x).toBeLessThanOrEqual(1);

  // 2. The awards column stays within its grid track: no horizontal overflow
  //    of the page, and it never runs into the standings column.
  const main = document.querySelector("main")!;
  expect(main.scrollWidth).toBeLessThanOrEqual(main.clientWidth);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth);
  const awardsColumn = main.firstElementChild!.getBoundingClientRect();
  const standings = main.querySelector("aside")!.getBoundingClientRect();
  expect(awardsColumn.right).toBeLessThanOrEqual(standings.left);
}

describe.each([
  { name: "ordinary long names", awards: LONG_NAMES },
  { name: "a long unbroken name", awards: UNBROKEN_NAME },
])("featured award with $name", ({ awards }) => {
  test.each([
    [1280, 720],
    [1440, 900],
    [1920, 1080],
  ])("fits at %ix%i", async (width, height) => {
    await page.viewport(width, height);
    await render(<Kiosk awards={awards} />);
    await settle();
    expectLayoutFits();
  });

  test("refits when the viewport resizes", async () => {
    await page.viewport(1920, 1080);
    await render(<Kiosk awards={awards} />);
    await settle();
    const large = fitScale();

    await page.viewport(1280, 720);
    await settle();
    expectLayoutFits();
    expect(fitScale()).toBeLessThan(large);
  });
});

test("short names stay at full size", async () => {
  await page.viewport(1920, 1080);
  await render(<Kiosk awards={SHORT_NAMES} />);
  await settle();
  expect(fitScale()).toBe(1);
  expectLayoutFits();
});

test("restarts at full size and refits when the featured award changes", async () => {
  await page.viewport(1280, 720);
  const screen = await render(<Kiosk awards={LONG_NAMES} />);
  await settle();
  expect(fitScale()).toBeLessThan(1);

  await screen.rerender(<Kiosk awards={SHORT_NAMES} />);
  await settle();
  expect(fitScale()).toBe(1);

  await screen.rerender(<Kiosk awards={LONG_NAMES} />);
  await settle();
  expect(fitScale()).toBeLessThan(1);
  expectLayoutFits();
});

test("stops shrinking at the minimum scale", async () => {
  await page.viewport(1280, 720);
  const endless = Array.from({ length: 40 }, (_, i) => `Player Number ${i}`);
  await render(
    <Kiosk awards={[award("giantSlayer", endless, "Round 3"), ...LONG_NAMES.slice(1)]} />,
  );
  await settle();
  expect(fitScale()).toBeCloseTo(0.4);
});

test("refits when a web font finishes loading", async () => {
  // Start from a card that is already shrunk to a tight fit.
  await page.viewport(1280, 720);
  await render(<Kiosk awards={LONG_NAMES} />);
  await settle();
  expectLayoutFits();
  expect(fitScale()).toBeLessThan(1);

  // Simulate a font swap: the text gets wider without the card changing size.
  const { content } = featured();
  content.style.fontFamily = "monospace";
  content.style.letterSpacing = "0.3em";
  await settle();
  expect(featuredOverflow().y).toBeGreaterThan(1); // the swap alone overflows the card

  document.fonts.dispatchEvent(new Event("loadingdone"));
  await settle();
  expectLayoutFits();
});
