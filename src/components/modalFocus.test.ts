// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { holdFocus } from "./modalFocus";

describe("holdFocus", () => {
  const $ = (id: string) => document.getElementById(id)!;
  const tab = (shiftKey = false) => {
    const e = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
    (document.activeElement ?? document.body).dispatchEvent(e);
    return e.defaultPrevented;
  };
  let off = () => undefined as void;

  beforeEach(() => {
    document.body.innerHTML = '<button id="opener"></button><div id="box"><button id="a"></button><button disabled></button><input id="b"></div><button id="after"></button>';
    $("opener").focus();
  });
  afterEach(() => off());

  it("moves into the dialog, and back to where it was on closing", () => {
    off = holdFocus($("box"));
    expect(document.activeElement).toBe($("box"));
    off();
    expect(document.activeElement).toBe($("opener"));
  });

  it("leaves focus alone when the dialog has already taken it", () => {
    $("b").focus();
    off = holdFocus($("box"));
    expect(document.activeElement).toBe($("b"));
  });

  it("Tab goes round inside the dialog", () => {
    off = holdFocus($("box"));
    expect(tab()).toBe(true);
    expect(document.activeElement).toBe($("a"));
    expect(tab()).toBe(false); // 中间的交给浏览器
    $("b").focus();
    tab();
    expect(document.activeElement).toBe($("a"));
    tab(true);
    expect(document.activeElement).toBe($("b"));
  });

  it("comes back when focus has slipped out", () => {
    off = holdFocus($("box"));
    $("after").focus();
    tab();
    expect(document.activeElement).toBe($("a"));
  });
});
