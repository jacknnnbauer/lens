// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { glideTop, isDragGap, scrollToTop } from "./scroll";

function build(html: string): HTMLElement {
  document.body.innerHTML = `<div id="lens-scroll"><main id="m">${html}</main></div>`;
  return document.getElementById("m")!;
}

describe("isDragGap", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("treats the bare page background as a gap", () => {
    const main = build(`<div id="grid"><div id="col"></div></div>`);
    expect(isDragGap(main)).toBe(true);
    expect(isDragGap(document.getElementById("col"))).toBe(true);
    expect(isDragGap(document.getElementById("lens-scroll"))).toBe(true);
  });

  it("does not drag from a dictionary card or anything inside it", () => {
    build(`<article id="dict-1"><div id="inner"><span id="t">run</span></div></article>`);
    expect(isDragGap(document.getElementById("dict-1"))).toBe(false);
    expect(isDragGap(document.getElementById("inner"))).toBe(false);
  });

  it("does not drag from controls", () => {
    build(`<button id="b"><svg id="i"></svg></button><input id="q"><a id="l" href="#">x</a>`);
    expect(isDragGap(document.getElementById("b"))).toBe(false);
    expect(isDragGap(document.getElementById("i"))).toBe(false);
    expect(isDragGap(document.getElementById("q"))).toBe(false);
    expect(isDragGap(document.getElementById("l"))).toBe(false);
  });

  it("does not drag from painted panels or bare text", () => {
    build(`<section id="p" style="background-color: rgb(255, 255, 255)"><div id="pi"></div></section><p id="txt">词汇网络</p><div id="bd" style="border: 1px solid red"></div>`);
    expect(isDragGap(document.getElementById("p"))).toBe(false);
    expect(isDragGap(document.getElementById("pi"))).toBe(false);
    expect(isDragGap(document.getElementById("txt"))).toBe(false);
    expect(isDragGap(document.getElementById("bd"))).toBe(false);
  });

  it("returns false for nothing", () => {
    expect(isDragGap(null)).toBe(false);
  });
});

describe("glideTop", () => {
  it("starts where the page is, ends at the top, and never moves back down", () => {
    const at = Array.from({ length: 11 }, (_, i) => glideTop(500, i / 10));
    expect(at[0]).toBe(500);
    expect(at[10]).toBe(0);
    for (let i = 1; i < at.length; i++) expect(at[i]).toBeLessThan(at[i - 1]);
  });
});

describe("scrollToTop", () => {
  let frames: FrameRequestCallback[] = [];
  let root: HTMLElement;
  beforeEach(() => {
    frames = [];
    vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => frames.push(f));
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    document.body.innerHTML = `<div id="lens-scroll"></div>`;
    root = document.getElementById("lens-scroll")!;
    Object.defineProperty(root, "clientHeight", { value: 600 });
    root.scrollTop = 4000;
  });
  afterEach(() => {
    delete document.documentElement.dataset.motion;
    vi.unstubAllGlobals();
  });
  const run = (t: number) => frames.splice(0).forEach((f) => f(t));

  it("glides to the top over several frames", () => {
    scrollToTop();
    run(0);
    run(100);
    expect(root.scrollTop).toBeGreaterThan(0);
    run(1000);
    expect(root.scrollTop).toBe(0);
    expect(frames).toHaveLength(0);
  });

  it("jumps straight to the top when motion is reduced in settings", () => {
    document.documentElement.dataset.motion = "reduce";
    scrollToTop();
    expect(root.scrollTop).toBe(0);
    expect(frames).toHaveLength(0);
  });

  it("lets go as soon as the reader scrolls with the wheel", () => {
    scrollToTop();
    run(0);
    run(100);
    root.dispatchEvent(new Event("wheel"));
    root.scrollTop = 300;
    run(1000);
    expect(root.scrollTop).toBe(300);
  });
});
