import { describe, expect, it, vi } from "vitest";
import { ChapterCache } from "./chapterCache";

describe("chapter cache", () => {
  it("warm_then_get_loads_once", async () => {
    const load = vi.fn(async (i: number) => `c${i}`);
    const c = new ChapterCache(load, 5);
    expect(await c.get(1)).toBe("c1");
    c.warm(2);
    expect(await c.get(2)).toBe("c2");
    expect(load.mock.calls.map((x) => x[0])).toEqual([1, 2]);
  });

  it("keeps_only_neighbours", async () => {
    const load = vi.fn(async (i: number) => `c${i}`);
    const c = new ChapterCache(load, 9);
    await c.get(1);
    await c.get(2);
    await c.get(3); // 第 1 章离得远了
    await c.get(2);
    expect(load).toHaveBeenCalledTimes(3);
    await c.get(1);
    expect(load).toHaveBeenCalledTimes(4);
  });

  it("failed_load_is_tried_again", async () => {
    const load = vi.fn(async () => "ok").mockRejectedValueOnce(new Error("x"));
    const c = new ChapterCache(load, 2);
    await expect(c.get(0)).rejects.toThrow("x");
    expect(await c.get(0)).toBe("ok");
  });

  it("warming_outside_the_book_does_nothing", () => {
    const load = vi.fn(async () => "");
    const c = new ChapterCache(load, 2);
    c.warm(-1);
    c.warm(2);
    expect(load).not.toHaveBeenCalled();
  });
});
