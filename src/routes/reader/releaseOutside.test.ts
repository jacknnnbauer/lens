// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onReleaseOutside } from "./releaseOutside";

describe("onReleaseOutside", () => {
  let text: HTMLElement;
  let margin: HTMLElement;
  let off: () => void;
  const cb = vi.fn();
  const fire = (el: Element, type: string) => el.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0 }));
  const select = (from: Element) => {
    getSelection()!.selectAllChildren(text);
    from.dispatchEvent(new Event("selectstart", { bubbles: true }));
  };

  beforeEach(() => {
    document.body.innerHTML = "<main><p>Some words here</p></main><aside><input></aside>";
    text = document.querySelector("main")!;
    margin = document.querySelector("aside")!;
    cb.mockReset();
    off = onReleaseOutside(text, cb);
  });
  afterEach(() => off());

  it("a selection let go of beyond the text still counts", () => {
    select(text);
    fire(margin, "mouseup");
    expect(cb).toHaveBeenCalledTimes(1);
    fire(margin, "mouseup"); // 之后在别处点一下，选区还在，也不该再来一次
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it("letting go inside the text is left to the text itself", () => {
    select(text);
    fire(text, "mouseup");
    fire(margin, "mouseup");
    expect(cb).not.toHaveBeenCalled();
  });

  it("selecting something else on the page is none of its business", () => {
    getSelection()!.selectAllChildren(margin);
    margin.dispatchEvent(new Event("selectstart", { bubbles: true }));
    fire(margin, "mouseup");
    expect(cb).not.toHaveBeenCalled();
  });
});
