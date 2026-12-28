// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({ findKindle: vi.fn(), previewKindle: vi.fn(), importKindle: vi.fn() }));
vi.mock("../../ipc/kindle", () => ipc);
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));

import { KindleDialog } from "./KindleDialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const books = [
  { key: "a", title: "Gatsby", author: "Fitzgerald", words: 12, marks: 4 },
  { key: "b", title: "", author: null, words: 3, marks: 0 },
];

describe("从 Kindle 导入", () => {
  let host: HTMLElement;
  let root: Root;
  const imported = vi.fn();

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute("open");
    };
    for (const f of [...Object.values(ipc), imported]) f.mockReset();
    host = document.body.appendChild(document.createElement("div"));
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  const show = (from: string[] | null) => act(async () => root.render(<KindleDialog from={from} onClose={() => {}} onImported={imported} />));
  const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name);

  it("插着 Kindle 就直接列出来，去掉勾的书不导入", async () => {
    ipc.findKindle.mockResolvedValue(["K:/system/vocabulary/vocab.db"]);
    ipc.previewKindle.mockResolvedValue({ books, mastered: 5 });
    ipc.importKindle.mockResolvedValue({ added: 10, joined: 2, marks: 4 });
    await show([]);
    expect(host.querySelectorAll("li")).toHaveLength(2);
    expect([...host.querySelectorAll("li")].map((l) => l.querySelector("span:last-child")!.textContent)).toEqual(["12 个词 · 4 条标注", "3 个词"]);
    expect(host.textContent).toContain("已掌握的 5 个不导入");
    await act(async () => host.querySelectorAll<HTMLInputElement>("li input")[1].click());
    await act(async () => button("导入")!.click());
    expect(ipc.importKindle).toHaveBeenCalledWith(["K:/system/vocabulary/vocab.db"], ["a"]);
    expect(host.querySelector("[role=status]")!.textContent).toBe("添了 10 个词 · 4 条标注进了摘录 · 2 个已有的词多了例句");
    expect(imported).toHaveBeenCalledOnce();
  });

  it("没插时给出文件在哪；拖进来的文件不去找设备", async () => {
    ipc.findKindle.mockResolvedValue([]);
    await show([]);
    expect(button("选择文件…")).toBeTruthy();
    expect(ipc.previewKindle).not.toHaveBeenCalled();
    ipc.previewKindle.mockResolvedValue({ books: [], mastered: 0 });
    await show(["D:/copy/vocab.db"]);
    expect(ipc.findKindle).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("都导入过了");
  });

  it("读不出来时说明原因，还能另选文件", async () => {
    ipc.previewKindle.mockRejectedValue("读不出来");
    await show(["x.db"]);
    expect(host.querySelector("[role=alert]")!.textContent).toBe("读不出来");
    expect(button("选择文件…")!.disabled).toBe(false);
  });

  it("关掉以后，先前没读完的结果不再冒出来", async () => {
    let done!: (v: unknown) => void;
    ipc.previewKindle.mockReturnValueOnce(new Promise((r) => (done = r)));
    await show(["x.db"]);
    await show(null);
    await act(async () => done({ books, mastered: 0 }));
    expect(host.querySelectorAll("li")).toHaveLength(0);
  });
});
