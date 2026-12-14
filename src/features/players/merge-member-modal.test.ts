import { expect, test } from "vitest";
import { mergeCandidates } from "./merge-member-modal";

const roster = [
  { _id: "1", name: "Ame Snyman" },
  { _id: "2", name: "Amé Snyman" },
  { _id: "3", name: "Sam Jones" },
];

const names = (search: string, duplicateId = "1") =>
  mergeCandidates(roster, duplicateId, search).map((m) => m.name);

test("ignores accents and case in either direction", () => {
  expect(names("ame")).toEqual(["Amé Snyman"]);
  expect(names("AMÉ", "3")).toEqual(["Ame Snyman", "Amé Snyman"]);
});

test("never offers the duplicate itself", () => {
  expect(names("")).toEqual(["Amé Snyman", "Sam Jones"]);
});

test("blank or whitespace search lists everyone else", () => {
  expect(names("   ", "3")).toEqual(["Ame Snyman", "Amé Snyman"]);
});
