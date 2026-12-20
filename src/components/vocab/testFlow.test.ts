import { afterEach, describe, expect, it, vi } from "vitest";
import { createTimer, keyToAction, LIMIT_MS, withAnswer, withCheck } from "./testFlow";

describe("词汇量测试的操作", () => {
  it("键盘：左不认识、右认识", () => {
    expect(keyToAction("ArrowLeft", "word")).toEqual({ known: false });
    expect(keyToAction("ArrowRight", "word")).toEqual({ known: true });
  });
  it("抽查：1–3 选释义，4 是不确定", () => {
    expect(keyToAction("2", "check")).toEqual({ option: 1 });
    expect(keyToAction("4", "check")).toEqual({ option: null });
  });
  it("词题不响应数字键，抽查题不响应方向键", () => {
    expect(keyToAction("1", "word")).toBeNull();
    expect(keyToAction("ArrowLeft", "check")).toBeNull();
  });
  it("答一道词题就追加一条记录", () => {
    const a = withAnswer([], { word: "house", band: 0 }, true);
    expect(a).toEqual([{ word: "house", band: 0, saidKnown: true, check: null }]);
  });
  it("抽查结果写回最后一道词题，选「不确定」算答错", () => {
    const a = withAnswer([], { word: "house", band: 0 }, true);
    expect(withCheck(a, 1, 1)[0].check).toBe(true);
    expect(withCheck(a, 0, 1)[0].check).toBe(false);
    expect(withCheck(a, null, 1)[0].check).toBe(false);
  });
});

describe("严格测试", () => {
  afterEach(() => vi.useRealTimers());

  it("四个选项时 1–4 选释义，5 是不确定", () => {
    expect(keyToAction("4", "check", 4)).toEqual({ option: 3 });
    expect(keyToAction("5", "check", 4)).toEqual({ option: null });
    expect(keyToAction("5", "check")).toBeNull();
  });

  it("限时：词 3 秒、释义 6 秒", () => {
    expect(LIMIT_MS).toEqual({ word: 3000, check: 6000 });
  });

  it("到时间只回调一次", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    createTimer(3000, onTimeout).start();
    vi.advanceTimersByTime(2999);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    vi.advanceTimersByTime(3000);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("切走窗口暂停，回来重新计时", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const t = createTimer(3000, onTimeout);
    t.start();
    vi.advanceTimersByTime(2500);
    t.pause();
    vi.advanceTimersByTime(10_000);
    t.start();
    vi.advanceTimersByTime(2500);
    expect(onTimeout).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("作答后停掉的计时器不再回调", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const t = createTimer(3000, onTimeout);
    t.start();
    t.stop();
    t.start();
    vi.advanceTimersByTime(5000);
    expect(onTimeout).not.toHaveBeenCalled();
  });
});
