import { describe, expect, it } from "vitest";
import { examplesText } from "./examplesText";

describe("复制 AI 双语例句", () => {
  it("puts each English sentence above its Chinese, one blank line between pairs", () => {
    const text = examplesText([
      { en: " They addressed the issue. ", zh: "他们处理了这个问题。", collocation: "address the issue" },
      { en: "She addressed the crowd.", zh: "她向人群发表讲话。", collocation: "" },
    ]);
    expect(text).toBe("They addressed the issue.\n他们处理了这个问题。\n\nShe addressed the crowd.\n她向人群发表讲话。");
  });

  it("skips empty halves", () => {
    expect(examplesText([{ en: "Hi.", zh: "  ", collocation: "" }])).toBe("Hi.");
    expect(examplesText([])).toBe("");
  });
});
