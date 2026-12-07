// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { isDragGap } from "./scroll";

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
