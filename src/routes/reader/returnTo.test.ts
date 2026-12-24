import { describe, expect, it } from "vitest";
import { inSight, ReturnTo } from "./returnTo";

const at = (chapter: number, pos = 0) => ({ chapter, pos, title: `c${chapter}` });

describe("ReturnTo", () => {
  it("记住跳走前的地方，一处一处往回退", () => {
    const r = new ReturnTo();
    expect(r.top).toBeNull();
    r.leave(at(1, 0.4));
    r.leave(at(5, 0.1));
    expect(r.back()).toEqual(at(5, 0.1));
    expect(r.top).toEqual(at(1, 0.4));
    expect(r.back()).toEqual(at(1, 0.4));
    expect(r.back()).toBeNull();
  });

  it("自己接着读过 5 页就不再提", () => {
    const r = new ReturnTo();
    r.leave(at(1));
    for (let i = 0; i < 4; i++) r.read();
    expect(r.top).not.toBeNull();
    r.read();
    expect(r.top).toBeNull();
  });

  it("再跳一次重新数；最多记 20 处", () => {
    const r = new ReturnTo();
    for (let i = 0; i < 4; i++) r.read();
    for (let i = 0; i < 30; i++) r.leave(at(i));
    r.read();
    let n = 0;
    while (r.back()) n++;
    expect(n).toBe(20);
  });

  it("连着翻搜索结果只记第一次离开的地方；中间自己读过再搜就另记一处", () => {
    const r = new ReturnTo();
    r.leave(at(1), "find");
    r.leave(at(2), "find");
    r.leave(at(3), "find");
    expect(r.top).toEqual(at(1));
    r.read();
    r.leave(at(4), "find");
    expect(r.top).toEqual(at(4));
  });
});

describe("inSight", () => {
  it("那一处就在眼前这一屏时不用再回去", () => {
    expect(inSight(at(2, 0.3), 2, [0.3, 0.4])).toBe(true);
    expect(inSight(at(2, 0.4), 2, [0.3, 0.4])).toBe(false);
    expect(inSight(at(2, 1), 2, [0.9, 1])).toBe(true);
    expect(inSight(at(1, 0.3), 2, [0.3, 0.4])).toBe(false);
  });
});
