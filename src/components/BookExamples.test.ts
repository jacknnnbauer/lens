import { describe, expect, it } from "vitest";
import { splitHighlight } from "./BookExamples";

describe("splitHighlight", () => {
  it("cuts the sentence around the UTF-16 highlight", () => {
    expect(splitHighlight("She ran away.", 4, 7)).toEqual(["She ", "ran", " away."]);
  });
  it("clamps bad offsets instead of throwing", () => {
    expect(splitHighlight("abc", 5, 9)).toEqual(["abc", "", ""]);
    expect(splitHighlight("abc", 2, 1)).toEqual(["ab", "", "c"]);
  });
});
