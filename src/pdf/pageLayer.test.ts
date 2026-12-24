// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { layerText, rangeOf, selectedPart } from "./pageLayer";

const layer = (html: string) => {
  const el = document.createElement("div");
  el.className = "textLayer";
  el.innerHTML = html;
  document.body.append(el);
  return el;
};
const range = (a: Node, ao: number, b: Node, bo: number) => {
  const r = document.createRange();
  r.setStart(a, ao);
  r.setEnd(b, bo);
  return r;
};

describe("page text layer", () => {
  it("puts a line break where the page has one", () => {
    const l = layer('<span>driv-</span><br role="presentation"><span>ing</span><span> </span><span>off</span>');
    expect(layerText(l).text).toBe("driv-\ning off");
  });

  it("turns offsets back into a range", () => {
    const l = layer("<span>Call me</span><br><span>Ishmael.</span>");
    expect(rangeOf(layerText(l), 5, 15)?.toString()).toBe("meIshmael");
    expect(rangeOf(layerText(l), 3, 3)).toBeNull();
  });

  it("finds the selected part of one page", () => {
    const l = layer("<span>Call me</span><br><span>Ishmael.</span>");
    const [a, b] = [l.children[0].firstChild!, l.children[2].firstChild!];
    expect(selectedPart(l, layerText(l), range(a, 5, b, 7))).toEqual([5, 15]);
  });

  it("splits a selection running over two pages", () => {
    const one = layer("<span>first page</span><div class='endOfContent'></div>");
    const two = layer("<span>second page</span>");
    const other = layer("<span>third</span>");
    const r = range(one.children[0].firstChild!, 6, two.children[0].firstChild!, 6);
    expect(selectedPart(one, layerText(one), r)).toEqual([6, 10]);
    expect(selectedPart(two, layerText(two), r)).toEqual([0, 6]);
    expect(selectedPart(other, layerText(other), r)).toBeNull();
    // 松手时停在页面空白处：选区末尾落在元素上而不是文字上
    expect(selectedPart(one, layerText(one), range(one.children[0].firstChild!, 6, one, 2))).toEqual([6, 10]);
  });
});
