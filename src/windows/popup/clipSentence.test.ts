import { describe, expect, it } from "vitest";
import type { CaptureEvent } from "../../ipc/capture";
import { clipSentence } from "./clipSentence";

function ev(text: string, method: CaptureEvent["source"]["method"] = "clipboard", withSentence = false): CaptureEvent {
  return {
    id: 1,
    text,
    contextId: null,
    sentence: withSentence ? { sentence: text, hlStart: 0, hlEnd: 1, before: [], after: [] } : null,
    source: { method, app: "ebook-viewer.exe", windowTitle: "The Great Gatsby", url: null },
    ms: 0,
  };
}

describe("sentence copied to the clipboard", () => {
  it("a whole sentence from the clipboard becomes a sentence to pick words from", () => {
    const s = "In my younger and more vulnerable years my father gave me some advice.";
    expect(clipSentence(ev(s))).toBe(s);
  });

  it("a single word or a short phrase is looked up as usual", () => {
    expect(clipSentence(ev("vulnerable"))).toBeNull();
    expect(clipSentence(ev("look forward to"))).toBeNull();
  });

  it("only applies when the sentence came from the clipboard without a captured context", () => {
    const s = "In my younger and more vulnerable years my father gave me some advice.";
    expect(clipSentence(ev(s, "uia"))).toBeNull();
    expect(clipSentence(ev(s, "clipboard", true))).toBeNull();
    expect(clipSentence(null)).toBeNull();
  });
});
