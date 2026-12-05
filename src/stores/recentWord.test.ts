import { describe, expect, it } from "vitest";
import { recentWord } from "./recentWord";

describe("recentWord", () => {
  it("词典词头带着结尾标点时保留原样", () => {
    const q = "16.42 动词 + “-ing”形式（不可用不定式）";
    expect(recentWord(q, "16.42 动词 + “-ing”形式（不可用不定式", [q])).toBe(q);
  });
  it("查的是去掉标点后的词时用归一化的词", () => {
    expect(recentWord("ubiquitous,", "ubiquitous", ["ubiquitous"])).toBe("ubiquitous");
    expect(recentWord("  Take   Off ", "Take Off", ["take off"])).toBe("Take Off");
  });
  it("没有归一化结果时用原文", () => {
    expect(recentWord(" abc ", "", [])).toBe("abc");
  });
});
