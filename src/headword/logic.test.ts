import { describe, expect, it } from "vitest";
import { familiarWeight, fitSize, isLatin, lensAt, letterDiff, partStarts, placeLabels, splitGap, stressPlan } from "./logic";

describe("放大镜", () => {
  it("正对着的字母最大，62 像素外不动，两边对称", () => {
    expect(lensAt(0)).toBe(1);
    expect(lensAt(62)).toBe(0);
    expect(lensAt(500)).toBe(0);
    expect(lensAt(-31)).toBeCloseTo(lensAt(31));
    expect(lensAt(31)).toBeCloseTo(0.5);
  });
});

describe("字号", () => {
  it("放得下用 50，放不下按比例缩，最小 28", () => {
    expect(fitSize(300, 780)).toBe(50);
    expect(fitSize(1000, 800)).toBe(40);
    expect(fitSize(5000, 800)).toBe(28);
    // 还没排版（页面藏着）时量不出宽度，先用原大
    expect(fitSize(300, 0)).toBe(50);
  });
});

describe("只有字母词才有逐个字母的花样", () => {
  it.each([
    ["vivid", true],
    ["look up", true],
    ["naïve", true],
    ["well-known", true],
    ["牡丹", false],
    ["", false],
    ["привет", false],
  ])("%s → %s", (w, yes) => expect(isLatin(w)).toBe(yes));
});

describe("拆词", () => {
  const parts = [
    { text: "un", gloss: "不" },
    { text: "believ", gloss: "相信" },
    { text: "able", gloss: "能够…的" },
  ];
  it("每一段从第几个字母开始", () => expect(partStarts(parts)).toEqual([0, 2, 8]));
  it("缝宽 16，右边放不下就收窄，不收到负数", () => {
    expect(splitGap(300, 780, 3)).toBe(16);
    expect(splitGap(300, 320, 3)).toBe(10);
    expect(splitGap(320, 320, 3)).toBe(0);
    expect(splitGap(300, 780, 1)).toBe(0);
  });
  it("意思对着自己那一段的中间", () => expect(placeLabels([50, 200], [40, 60], 400)).toEqual([30, 170]));
  it("挨得太近就往右让，不叠在一起", () => expect(placeLabels([20, 50], [60, 60], 400)).toEqual([0, 72]));
  it("右边出界就整体往左挪", () => expect(placeLabels([100, 180], [60, 60], 200)).toEqual([68, 140]));
});

describe("重音", () => {
  it("每个音节一段，重读的跳得高、占得久", () => {
    const p = stressPlan(["re", "luc", "tant", "ly"], 1, null);
    expect(p.map((x) => [x.from, x.to, x.main])).toEqual([
      [0, 2, false],
      [2, 5, true],
      [5, 9, false],
      [9, 11, false],
    ]);
    expect(p.map((x) => x.lift)).toEqual([3, 7, 3, 3]);
    expect(p.map((x) => x.delay)).toEqual([0, 150, 450, 600]);
    expect(p.map((x) => x.ms)).toEqual([150, 300, 150, 150]);
  });
  it("跟着录音的长短走，但不太快也不太慢", () => {
    const total = (sec: number) => {
      const p = stressPlan(["re", "luc", "tant", "ly"], 1, sec);
      return p[3].delay + p[3].ms;
    };
    expect(total(0.9)).toBeCloseTo(900);
    expect(total(0.1)).toBeCloseTo(600);
    expect(total(1.9)).toBeCloseTo(1200);
  });
  it("超过 2 秒的是例句，不动；没有音节也不动", () => {
    expect(stressPlan(["re", "luc"], 1, 2.4)).toEqual([]);
    expect(stressPlan([], null, 1)).toEqual([]);
  });
  it("网络录音拿不到时长（Infinity）按平常速度走", () => expect(stressPlan(["cat"], 0, Infinity)[0].ms).toBe(300));
});

describe("越熟越实", () => {
  it("新词就是粗体，熟悉度 0 到 5 对应 600 到 800，超出的收住", () => {
    expect([0, 1, 3, 5].map(familiarWeight)).toEqual([600, 640, 720, 800]);
    expect(familiarWeight(9)).toBe(800);
    expect(familiarWeight(-1)).toBe(600);
  });
});

describe("易混词只亮不同的字母", () => {
  const mark = (a: string, b: string) =>
    letterDiff(a, b).map((side) => side.map(([c, differs]) => (differs ? c.toUpperCase() : c)).join(""));
  it.each([
    ["affect", "effect", "Affect", "Effect"],
    ["quite", "quiet", "quiTe", "quieT"],
    ["loose", "lose", "loOse", "lose"],
    ["Polish", "polish", "Polish", "polish"],
    ["same", "same", "same", "same"],
  ])("%s / %s", (a, b, x, y) => {
    const [p, q] = mark(a, b);
    // 相同的字母要一样多，不同的加起来就是差别；具体落在哪个重复字母上不要紧
    expect(p.toLowerCase()).toBe(a.toLowerCase());
    expect(q.toLowerCase()).toBe(b.toLowerCase());
    expect(letterDiff(a, b)[0].filter(([, d]) => d).length).toBe([...x].filter((c, i) => c !== a[i]).length);
    expect(letterDiff(a, b)[1].filter(([, d]) => d).length).toBe([...y].filter((c, i) => c !== b[i]).length);
  });
});
