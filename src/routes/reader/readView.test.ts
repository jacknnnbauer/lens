// @vitest-environment jsdom
// jsdom 不排版：这里用假的滚动容器，元素的位置 = 它在正文里的高度 − 已经滚过的距离。
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { scrollView, type ReadView } from "./readView";

const SCREEN = 800;
let root: HTMLElement;
let target: HTMLElement;
let targetAt = 0;
let frames: FrameRequestCallback[] = [];
let calls: ScrollToOptions[] = [];
let view: ReadView;

const runFrames = () => {
  for (let i = 0; i < 20 && frames.length; i++) {
    const now = frames;
    frames = [];
    for (const f of now) f(0);
  }
};

beforeEach(() => {
  frames = [];
  calls = [];
  document.body.innerHTML = `<div id="lens-scroll"><div id="body"><p id="t">here</p></div></div>`;
  root = document.getElementById("lens-scroll")!;
  target = document.getElementById("t")!;
  Object.defineProperty(root, "clientHeight", { get: () => SCREEN });
  Object.defineProperty(root, "scrollHeight", { get: () => 50_000 });
  root.scrollTop = 0;
  const to = (o: ScrollToOptions) => {
    calls.push(o);
    root.scrollTop = o.top ?? 0;
  };
  root.scrollTo = to as typeof root.scrollTo;
  root.getBoundingClientRect = () => ({ top: 0, bottom: SCREEN, height: SCREEN }) as DOMRect;
  target.getBoundingClientRect = () => ({ top: targetAt - root.scrollTop, bottom: targetAt - root.scrollTop + 20, height: 20 }) as DOMRect;
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
  vi.stubGlobal("cancelAnimationFrame", () => (frames = []));
  view = scrollView(document.getElementById("body")!, () => null);
});

afterEach(() => {
  view.destroy();
  vi.unstubAllGlobals();
});

const top = () => target.getBoundingClientRect().top;

describe("scroll view: going to an element in the middle", () => {
  it("stays on it although the chapter was just opened at its start", () => {
    targetAt = 9000;
    view.goPos(0);
    view.goEl(target, { animate: true, middle: true });
    runFrames();
    expect(top()).toBeGreaterThan(0);
    expect(top()).toBeLessThan(SCREEN);
  });

  it("follows it when paragraphs above turn out taller than estimated", () => {
    targetAt = 9000;
    view.goEl(target, { animate: true, middle: true });
    targetAt = 11_500;
    runFrames();
    expect(top()).toBeGreaterThan(0);
    expect(top()).toBeLessThan(SCREEN);
  });

  it("only glides when it is close by", () => {
    targetAt = 1000;
    view.goEl(target, { animate: true, middle: true });
    expect(calls.map((c) => c.behavior)).toEqual(["smooth"]);
  });
});

describe("scroll view: changing the font size", () => {
  // 假排版：100 个词，每词 5 个字符；字号大一行放 5 个词，小一行放 7 个，行高 30
  const WORDS = 100;
  let perLine = 7;
  const spans: HTMLElement[] = [];
  const ix = () => ({ plain: "x".repeat(WORDS * 5), byStart: new Map<number, HTMLElement>(), spans });

  beforeEach(() => {
    vi.useFakeTimers();
    view.destroy();
    spans.length = 0;
    for (let i = 0; i < WORDS; i++) {
      const s = document.createElement("span");
      s.dataset.start = String(i * 5);
      s.getBoundingClientRect = () => {
        const t = Math.floor(i / perLine) * 30 - root.scrollTop;
        return { top: t, bottom: t + 20, height: 20 } as DOMRect;
      };
      spans.push(s);
    }
    perLine = 7;
    document.documentElement.style.cssText = "--reader-size: 17px";
    view = scrollView(document.getElementById("body")!, ix);
  });

  afterEach(() => {
    vi.useRealTimers();
    document.documentElement.style.cssText = "";
  });

  const settle = () => {
    runFrames();
    root.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(1000);
  };

  it("stays on the same word instead of creeping back a line each time", async () => {
    view.goPos(0.24); // 第 24 个词，在一行中间
    settle();
    for (let k = 0; k < 6; k++) {
      perLine = k % 2 ? 7 : 5;
      document.documentElement.style.cssText = `--reader-size: ${k % 2 ? 17 : 20}px`;
      await Promise.resolve(); // MutationObserver
      settle();
    }
    expect(view.pos()).toBeCloseTo(0.24, 5);
  });
});
