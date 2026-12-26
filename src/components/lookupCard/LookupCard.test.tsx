// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type Card, useLookup } from "../../stores/lookup";
import { LookupCard, type LookupCardProps } from "./LookupCard";

const ipc = vi.hoisted(() => ({ ready: true, translate: vi.fn() }));
vi.mock("../../ipc/ai", async (load) => ({ ...(await load<object>()), aiKeyStatus: () => Promise.resolve(ipc.ready) }));
vi.mock("../../ipc/translate", () => ({ translateCached: () => Promise.resolve(null), translateSentence: ipc.translate }));
vi.mock("../../dict-render/DictBody", () => ({ DictBody: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let box: HTMLElement;
beforeEach(() => {
  ipc.ready = true;
  ipc.translate.mockReset().mockResolvedValue({ zh: "猫很开心", cachedAt: null, costUsd: 0 });
  box = document.body.appendChild(document.createElement("div"));
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  useLookup.getState().clear();
});

const card = (status: Card["status"]): Card => ({ id: "d", name: "词典", source: "local", status, entries: [], error: null, ms: 1, cachedAt: null, stale: false, webUrl: null });

async function show(query: string, status: Card["status"], extra: Partial<LookupCardProps["result"]> = {}) {
  useLookup.setState({ handle: { requestId: "1", query, normalized: query.replace(/[?.]$/, ""), dicts: [] } as never });
  await act(async () => {
    root.render(
      <LookupCard
        input={{ value: query, onChange: () => undefined, onSubmit: () => undefined }}
        save={{ saved: false, enabled: false, run: () => undefined }}
        pin={{ on: false, toggle: () => undefined }}
        result={{ query: query.replace(/[?.]$/, ""), cards: [card(status)], done: true, suggestions: [], activeId: null, ...extra }}
        onLookup={() => undefined}
        sense={null}
        translation={null}
        sentence={null}
        source={null}
        idPrefix="t"
      />,
    );
    await new Promise((r) => setTimeout(r, 20));
  });
}

describe("词典没查到时改用翻译", () => {
  it("短句没查到：自动翻译，仍说明没有找到、给出候选", async () => {
    await show("the cat is happy", "miss", { suggestions: ["happy"] });
    expect(ipc.translate).toHaveBeenCalledTimes(1);
    expect(ipc.translate.mock.calls[0][0]).toBe("the cat is happy");
    expect(box.textContent).toContain("猫很开心");
    expect(box.textContent).toContain("没有找到「the cat is happy」");
    expect(box.textContent).toContain("你是不是要找：happy");
  });

  it("翻的是原文，句末标点还在", async () => {
    await show("is it?", "miss");
    expect(ipc.translate.mock.calls[0][0]).toBe("is it?");
  });

  it("查到了、还没查完：不翻译", async () => {
    await show("take off", "hit");
    await show("take off", "pending");
    await show("take off", "miss", { done: false });
    expect(ipc.translate).not.toHaveBeenCalled();
  });

  it("没配 AI 服务：和以前一样只说没有找到", async () => {
    ipc.ready = false;
    await show("the cat is happy", "miss");
    expect(ipc.translate).not.toHaveBeenCalled();
    expect(box.querySelector("section")).toBeNull();
    expect(box.textContent).toContain("没有找到");
  });
});
