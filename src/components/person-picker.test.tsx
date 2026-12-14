// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PersonPicker, type PersonPickerItem } from "./person-picker";

afterEach(cleanup);

const people: PersonPickerItem[] = [
  { id: "a", name: "Amé Snyman", detail: "Not linked to an account" },
  { id: "b", name: "Sam Jones", detail: "sam@example.test" },
];

function renderPicker(props: Partial<Parameters<typeof PersonPicker>[0]> = {}) {
  const handlers = { onPick: vi.fn(), onCancel: vi.fn(), onSearchChange: vi.fn() };
  render(
    <PersonPicker
      search=""
      placeholder="Search…"
      items={people}
      emptyText="Nobody matches."
      {...handlers}
      {...props}
    />,
  );
  return handlers;
}

test("lists people and reports the one picked", () => {
  const { onPick } = renderPicker();
  expect(screen.getByText("sam@example.test")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /Amé Snyman/ }));
  expect(onPick).toHaveBeenCalledWith("a");
});

test("shows loading while items are undefined and the empty text when there are none", () => {
  renderPicker({ items: undefined });
  expect(screen.getByText("Loading…")).toBeTruthy();
  cleanup();
  renderPicker({ items: [] });
  expect(screen.getByText("Nobody matches.")).toBeTruthy();
});

test("passes typing and cancel through", () => {
  const { onSearchChange, onCancel } = renderPicker();
  fireEvent.change(screen.getByPlaceholderText("Search…"), { target: { value: "sam" } });
  expect(onSearchChange).toHaveBeenCalledWith("sam");
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(onCancel).toHaveBeenCalled();
});

test("can't pick anyone while disabled", () => {
  const { onPick } = renderPicker({ disabled: true });
  fireEvent.click(screen.getByRole("button", { name: /Sam Jones/ }));
  expect(onPick).not.toHaveBeenCalled();
});
