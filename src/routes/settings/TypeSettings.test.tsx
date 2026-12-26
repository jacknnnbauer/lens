// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Appearance } from "../../ipc/settings";
import { setOf } from "../../theme/type";
import { TypeSettings } from "./TypeSettings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()), Channel: class {}, convertFileSrc: (s: string) => s }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
beforeEach(() => {
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const look = (o: Partial<Appearance>) => ({ theme: "xuan", followSystem: false, lightTheme: "paper", typeSet: "theme", typeOwn: setOf("study").spec, ...o }) as Appearance;
const button = (text: string) => [...box.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
const click = (text: string) => act(() => button(text)?.click());

describe("字体样张", () => {
  it("跟随主题时，显示这套主题配的字", () => {
    act(() => root.render(<TypeSettings a={look({})} setA={vi.fn()} />));
    expect(button("跟随主题")?.getAttribute("aria-checked")).toBe("true");
    expect(box.textContent).toContain("中文词头 · 霞鹜文楷");
    expect(box.textContent).toContain("译文与摘录 · 朱雀仿宋");
  });

  it("点一套就固定成那一套", () => {
    const setA = vi.fn();
    act(() => root.render(<TypeSettings a={look({})} setA={setA} />));
    click("长读");
    expect(setA).toHaveBeenCalledWith({ typeSet: "longread" });
  });

  it("点一行换其中一款：其余几行留着眼前这套的", () => {
    const setA = vi.fn();
    act(() => root.render(<TypeSettings a={look({})} setA={setA} />));
    click("中文词头");
    click("得意黑");
    expect(setA).toHaveBeenCalledWith({ typeSet: "own", typeOwn: { ...setOf("letter").spec, han: "slant" } });
  });

  it("自己配的：哪一套都不算选中", () => {
    act(() => root.render(<TypeSettings a={look({ typeSet: "own" })} setA={vi.fn()} />));
    expect(box.querySelectorAll('[class*="grid"] [aria-checked="true"]')).toHaveLength(0);
    expect(box.textContent).toContain("自己配的");
  });
});
