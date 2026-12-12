// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { riseIn } from "./riseIn";

interface Played {
  id: string;
  delay: number;
}

describe("riseIn", () => {
  let played: Played[] = [];
  const tops: Record<string, number> = { head: 100, a: 200, b: 200, c: 600, far: 5000 };
  beforeEach(() => {
    played = [];
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    vi.stubGlobal("innerHeight", 800);
    document.body.innerHTML = `<div id="root"><div data-no-rise id="box"></div><header id="head"></header><div id="wall"><div data-wall-key="a"><article id="a"></article></div><div data-wall-key="c"><article id="c"></article></div><div data-wall-key="b"><article id="b"></article></div></div><p id="far"></p><p id="empty"></p></div>`;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const top = tops[this.id];
      return { top: top ?? 0, bottom: (top ?? 0) + 50, height: top === undefined ? 0 : 50, left: this.id === "b" ? 400 : 0 } as DOMRect;
    };
    HTMLElement.prototype.animate = function (this: HTMLElement, _k: unknown, o: KeyframeAnimationOptions) {
      played.push({ id: this.id, delay: Number(o.delay) });
      return {} as Animation;
    } as unknown as typeof HTMLElement.prototype.animate;
  });
  afterEach(() => {
    delete document.documentElement.dataset.motion;
    vi.unstubAllGlobals();
  });
  const root = () => document.getElementById("root")!;

  it("raises what is on screen one after another, top to bottom and left to right, and leaves the search box alone", () => {
    riseIn(root());
    expect(played.map((p) => p.id)).toEqual(["head", "a", "b", "c"]);
    expect(played.map((p) => p.delay)).toEqual([...played.map((p) => p.delay)].sort((x, y) => x - y));
    expect(played[0].delay).toBe(0);
    expect(played[3].delay).toBeGreaterThan(0);
  });

  it("does nothing when motion is reduced", () => {
    document.documentElement.dataset.motion = "reduce";
    riseIn(root());
    expect(played).toEqual([]);
  });
});
