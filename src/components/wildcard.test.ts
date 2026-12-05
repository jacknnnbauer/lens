import { describe, expect, it } from "vitest";
import { isWildcard, WILDCARD_LIMIT } from "./wildcard";

describe("isWildcard", () => {
  it("带 * 且还有别的字才算", () => {
    expect(isWildcard("16.4*")).toBe(true);
    expect(isWildcard("*不定式*")).toBe(true);
    expect(isWildcard("running")).toBe(false);
    expect(isWildcard(" * ")).toBe(false);
    expect(WILDCARD_LIMIT).toBe(50);
  });
});
