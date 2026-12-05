import { describe, expect, it } from "vitest";
import { extractStayPreferences } from "../options.js";

describe("extractStayPreferences", () => {
  it.each([
    ["need an apartment with a kitchen, quiet area", ["kitchen", "apartment", "quiet"]],
    ["Find quieter stays with a kitchen", ["kitchen", "quiet"]],
    ["travelling with our dog, need parking", ["parking", "pets"]],
    ["two kids, want a pool and breakfast included", ["pool", "family", "breakfast"]],
    ["wheelchair user, needs A/C", ["accessible", "air_conditioning"]],
    ["we want to cook our own dinners", ["kitchen"]],
    ["we love cooking classes", []],
    ["cheaper please", []],
  ])("%s", (notes, expected) => {
    expect(extractStayPreferences(notes)).toEqual(expected);
  });

  it("merges several note sources and ignores empty ones", () => {
    expect(extractStayPreferences(undefined, "quiet please", "", "with a kitchenette")).toEqual(["kitchen", "quiet"]);
  });
});
