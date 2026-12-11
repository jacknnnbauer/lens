// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { findText } from "./findText";

function root(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  document.body.append(el);
  return el;
}

describe("findText", () => {
  it("finds a sentence that spans inline elements and line breaks", () => {
    const el = root("<p>Alice was <em>beginning</em> to get\n   very tired of sitting by her sister.</p>");
    const r = findText(el, "beginning to get very tired");
    expect(r?.toString().replace(/\s+/g, " ")).toBe("beginning to get very tired");
  });

  it("ignores the ellipses added when a long sentence was clipped", () => {
    const el = root("<p>There was nothing so very remarkable in that; nor did Alice think it so very much out of the way.</p>");
    const r = findText(el, "…nor did Alice think it so very much out of the way.");
    expect(r?.toString()).toBe("nor did Alice think it so very much out of the way.");
  });

  it("returns null when the text is not there", () => {
    expect(findText(root("<p>Nothing here.</p>"), "The whale swam")).toBeNull();
  });
});
