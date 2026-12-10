import { describe, expect, it } from "vitest";

import { segmentPattern } from "./tokens";

describe("segmentPattern", () => {
  it.each([
    ["{id}", ".", "42", true],
    ["{id}", ".", "", false],
    ["{a}{b}", ".", "a", false],
    ["{a}{b}", ".", "ab", true],
    ["a-{x}", ".", "a-b", true],
    ["a-{x}", ".", "a-", false],
    ["{p}-{q}", ".", "a-b-c", true],
    ["{p}-", ".", "-", false],
    ["{a}", ".", "a.b", false],
    ["{a}", "./", "a/b", false],
    ["{a}/{b}", ".", "x/y", true],
    ["a.{p}", "./", "a.b", true],
    ["a.b", ".", "axb", false],
    ["(b)+", ".", "(b)+", true],
    ["(b)+", ".", "bb", false],
  ])("%s (excluding %s) vs %s -> %s", (pattern, excluded, value, expected) => {
    expect(segmentPattern(pattern, excluded).test(value)).toBe(expected);
  });

  it("rejects a long value without backtracking over adjacent parameters", () => {
    const matcher = segmentPattern(`${"{p}".repeat(6)}x`, ".");
    const started = performance.now();
    expect(matcher.test(`${"a".repeat(100)}xy`)).toBe(false);
    expect(matcher.test(`${"a".repeat(100)}x`)).toBe(true);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
