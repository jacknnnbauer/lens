// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { AUTO_SAVE_PREF, readFlag } from "../reader/prefs";
import { ReadingAutoSave } from "./ReadingAutoSave";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
beforeEach(() => {
  localStorage.clear();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

it("和另外两个加入生词本的开关放在一起，关掉后阅读页点词也不再收藏", () => {
  act(() => root.render(<ReadingAutoSave />));
  const input = box.querySelector("input")!;
  expect(input.checked).toBe(true);
  act(() => input.click());
  expect(input.checked).toBe(false);
  expect(readFlag(AUTO_SAVE_PREF)).toBe(false);
});
