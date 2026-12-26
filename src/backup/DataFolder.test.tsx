// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppPaths } from "../ipc/settings";
import { DataFolder } from "./DataFolder";

const invoke = vi.fn();
const pick = vi.fn();
let progress: (e: { payload: { done: number; total: number } }) => void = () => undefined;
vi.mock("@tauri-apps/api/core", () => ({ invoke: (...a: unknown[]) => invoke(...a) }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: (_: string, cb: typeof progress) => {
    progress = cb;
    return Promise.resolve(() => undefined);
  },
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: () => pick() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

const paths = { data: "C:\\old\\Lens", settings: "C:\\old\\Lens\\settings.json", logs: "", version: "1", portable: false, store: false, movable: true, moved: false } satisfies AppPaths;
const move = { kind: "move", dir: "D:\\LensData", bytes: 615 << 20, free: 120 * 2 ** 30, synced: false, replaces: false };
const counts = (words: number) => ({ words, highlights: 0, texts: 0, lookups: 0 });

/** 命令 → 返回什么 */
let answers: Record<string, unknown>;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
beforeEach(() => {
  answers = { location_plan: move };
  invoke.mockReset().mockImplementation((cmd: string) => (answers[cmd] instanceof Error ? Promise.reject(answers[cmd].message) : Promise.resolve(answers[cmd])));
  pick.mockReset().mockResolvedValue("D:\\");
  localStorage.clear();
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});
const called = (cmd: string) => invoke.mock.calls.filter((c) => c[0] === cmd).map((c) => c[1]);
const show = (p: AppPaths) => act(() => root.render(<DataFolder paths={p} />));
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text);
const click = (text: string) => act(async () => button(text)?.click());
const dialog = () => document.querySelector("[role=dialog]");

describe("数据文件夹", () => {
  it("点路径选文件夹，确认后才搬，搬的时候有进度、能取消", async () => {
    localStorage.setItem("lens.reader.marks", "false");
    let finish = () => undefined as void;
    answers.location_change = new Promise<void>((r) => (finish = r));
    show(paths);
    await click(paths.data);
    expect(dialog()?.textContent).toContain("D:\\LensData");
    expect(called("location_plan")).toEqual([{ dir: "D:\\" }]);
    expect(called("location_change")).toEqual([]);
    expect(document.activeElement?.textContent).toBe("取消");
    await click("搬过去");
    expect(called("location_change")).toEqual([{ dir: "D:\\", prefs: { "lens.reader.marks": "false" } }]);
    act(() => progress({ payload: { done: 1, total: 4 } }));
    expect(document.querySelector("[role=progressbar]")?.getAttribute("aria-valuenow")).toBe("25");
    // 告诉后台停下，等它清理完才关
    await click("取消");
    expect(called("location_cancel")).toHaveLength(1);
    expect(dialog()).not.toBeNull();
    await act(async () => finish());
    expect(dialog()).toBeNull();
  });

  it("里面已有数据：左右对照，直接用", async () => {
    answers.location_plan = { kind: "use", dir: "D:\\LensData", there: counts(1240), now: counts(3), synced: true };
    show(paths);
    await click(paths.data);
    expect(dialog()?.querySelector("tbody tr")?.textContent).toBe("生词本1,2403");
    expect(dialog()?.textContent).toContain("网盘的同步文件夹");
    expect(button("用这个文件夹")).toBeTruthy();
    expect(button("搬过去")).toBeUndefined();
  });

  it("不能用的文件夹说明原因", async () => {
    answers.location_plan = new Error("这个文件夹不能写入");
    show(paths);
    await click(paths.data);
    expect(document.querySelector("[role=alert]")?.textContent).toBe("这个文件夹不能写入");
    expect(dialog()).toBeNull();
  });

  it("搬过之后才有「放回默认位置」", async () => {
    show(paths);
    expect(button("放回默认位置")).toBeUndefined();
    show({ ...paths, moved: true });
    await click("放回默认位置");
    expect(called("location_plan")).toEqual([{ dir: null }]);
  });

  it("便携版、商店版只显示路径", () => {
    show({ ...paths, movable: false });
    expect(button(paths.data)).toBeUndefined();
    expect(box.textContent).toContain(paths.data);
  });
});
