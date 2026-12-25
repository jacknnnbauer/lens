import { describe, expect, it } from "vitest";
import { groupOf, GROUPS, SECTION_IDS } from "./groups";

describe("设置的分组", () => {
  it("六组，词典在最前，关于在最后", () => {
    expect(GROUPS.map((g) => g.name)).toEqual(["词典", "外观", "查词与取词", "阅读", "AI", "数据与其他"]);
    expect(SECTION_IDS[0]).toBe("library");
    expect(SECTION_IDS[SECTION_IDS.length - 1]).toBe("about");
  });
  it("每一节只出现一次", () => expect(new Set(SECTION_IDS).size).toBe(SECTION_IDS.length));
  it("由节找到所在的组，不认识的归到第一组", () => {
    expect(groupOf("shortcuts")).toBe(2);
    expect(groupOf("about")).toBe(5);
    expect(groupOf("nothing")).toBe(0);
  });
});
