import { beforeEach, describe, expect, it, vi } from "vitest";

const result = (zh: string) => ({ zh, why: "宾语是问题", sense: null, model: "m", cachedAt: null as number | null, costUsd: 0.0001 });
let hasKey = true;
let fail = false;
const resolvers: Record<string, () => void> = {};
const sent: { sentence: string; force: boolean }[] = [];
let cache: Record<string, ReturnType<typeof result>> = {};
vi.mock("../ipc/lookup", () => ({
  contextSenseAi: vi.fn(
    (input: { sentence: string }, force: boolean) =>
      new Promise((res, rej) => {
        sent.push({ sentence: input.sentence, force });
        resolvers[input.sentence] = () => (fail ? rej("还没有填写 DeepSeek API Key") : res(result(`意:${input.sentence}`)));
      }),
  ),
  contextSenseAiCached: vi.fn(async (_w: string, sentence: string) => cache[sentence] ?? null),
}));
vi.mock("../ipc/ai", () => ({ aiKeyStatus: vi.fn(async () => hasKey) }));

const { createContextAi } = await import("./contextAi");
let store = createContextAi();
const s = () => store.getState();
const flush = () => new Promise((r) => setTimeout(r, 0));
const input = (sentence: string) => ({ word: "address", sentence, hlStart: 0, hlEnd: 3, dicts: [] });

beforeEach(() => {
  hasKey = true;
  fail = false;
  sent.length = 0;
  cache = {};
  store = createContextAi();
});

describe("语境释义（AI）store", () => {
  it("only reads the cache when a sentence is shown, never asks on its own", async () => {
    await s().show(input("They addressed it."));
    expect(s().status).toBe("idle");
    expect(sent).toEqual([]);
    cache["Seen it before."] = { ...result("处理"), cachedAt: 5 };
    await s().show(input("Seen it before."));
    expect(s()).toMatchObject({ status: "done", result: { zh: "处理" } });
    expect(sent).toEqual([]);
  });

  it("asks when run, and clears when there is no sentence", async () => {
    await s().show(input("Ask about this."));
    const p = s().run();
    expect(s().status).toBe("loading");
    resolvers["Ask about this."]();
    await p;
    expect(s()).toMatchObject({ status: "done", result: { zh: "意:Ask about this." } });
    await s().show(null);
    expect(s()).toMatchObject({ status: "idle", result: undefined, input: null });
  });

  it("drops a late reply for a sentence that is no longer shown", async () => {
    await s().show(input("First one."));
    const a = s().run();
    await s().show(input("Second one."));
    const b = s().run();
    resolvers["Second one."]();
    await b;
    resolvers["First one."]();
    await a;
    expect(s().result?.zh).toBe("意:Second one.");
  });

  it("asks for a key when the call fails without one", async () => {
    hasKey = false;
    fail = true;
    await s().show(input("No key."));
    const p = s().run();
    await flush();
    resolvers["No key."]();
    await p;
    expect(s().status).toBe("nokey");
  });

  it("asks again with force and keeps the old answer while waiting", async () => {
    await s().show(input("Redo it."));
    const p = s().run();
    resolvers["Redo it."]();
    await p;
    const r = s().run(true);
    expect(s()).toMatchObject({ status: "loading", result: { zh: "意:Redo it." } });
    resolvers["Redo it."]();
    await r;
    expect(sent[sent.length - 1].force).toBe(true);
  });
});
