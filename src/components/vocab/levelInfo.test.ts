import { describe, expect, it } from "vitest";
import { en } from "../../i18n/en";
import { LEARNER_MEDIAN, learnerCurve, learnerPercentile, levelInfo, MILESTONES, percentileText, scalePos } from "./levelInfo";

describe("levelInfo", () => {
  it("刚好到参照点就算这一档", () => {
    expect(levelInfo(6000).title).toContain("六级");
    expect(levelInfo(5999).title).toContain("四级");
  });
  it("很少的词汇量算入门", () => {
    expect(levelInfo(0).title).toBe("入门阶段");
  });
  it("测量上限算接近母语者", () => {
    expect(levelInfo(40000).title).toBe("接近英语母语者");
  });
  it("每一档都有评价、能读什么和下一步", () => {
    for (const v of [0, 2000, 3500, 5000, 7000, 9000, 15000, 30000]) {
      const i = levelInfo(v);
      expect(i.summary && i.canRead && i.next).toBeTruthy();
    }
  });
});

describe("scalePos", () => {
  it("两端夹在 0 和 1", () => {
    expect(scalePos(10)).toBe(0);
    expect(scalePos(99999)).toBe(1);
  });
  it("参照点从左到右排", () => {
    const xs = MILESTONES.map((m) => scalePos(m.at));
    expect([...xs].sort((a, b) => a - b)).toEqual(xs);
  });
});

describe("英文界面", () => {
  it("每一档的文字和刻度名都有英文", () => {
    const texts = MILESTONES.flatMap((m) => [m.short, m.label]);
    for (const v of [0, 2400, 3500, 4500, 6000, 8000, 13000, 20000]) {
      const i = levelInfo(v);
      texts.push(i.title, i.summary, i.canRead, i.next);
    }
    expect(texts.filter((x) => !(x in en))).toEqual([]);
  });
});

describe("刻度标签", () => {
  // 标签居中放在刻度上，分两行：上面 12px 的名字（实测汉字 12px 一个，英文约 7px 一个），下面 10px 的数字（约 5.2px 一位）。
  // 每一行里相邻两个之间至少留 4px
  const nameWidth = (s: string) => [...s].reduce((w, c) => w + (/[\u4e00-\u9fff]/.test(c) ? 12 : 7), 0);
  const rows: [string, number[]][] = [
    ["中文名字", MILESTONES.map((m) => nameWidth(m.short))],
    ["英文名字", MILESTONES.map((m) => nameWidth(en[m.short as keyof typeof en] as string))],
    ["数字", MILESTONES.map((m) => m.at.toLocaleString("en-US").length * 5.2)],
  ];
  it("相邻标签在 560px 宽的刻度上不挤在一起（中英文界面都看）", () => {
    const xs = MILESTONES.map((m) => scalePos(m.at) * 560);
    for (const [row, ws] of rows) {
      for (let i = 1; i < xs.length; i++) expect(xs[i] - xs[i - 1], `${row}：${MILESTONES[i - 1].short} / ${MILESTONES[i].short}`).toBeGreaterThan((ws[i - 1] + ws[i]) / 2 + 4);
    }
  });
  it("初中、高中按实际需要的词数", () => {
    expect(MILESTONES.slice(0, 2).map((m) => m.at)).toEqual([2400, 3500]);
    expect(levelInfo(2399).title).toBe("入门阶段");
    expect(levelInfo(3500).title).toContain("高中");
  });
});

describe("学习者参照曲线", () => {
  it("中位数正好超过一半", () => {
    expect(learnerPercentile(LEARNER_MEDIAN)).toBeCloseTo(50, 3);
  });
  it("词汇量越大超过的人越多", () => {
    expect(learnerPercentile(8000)).toBeGreaterThan(learnerPercentile(6000));
    expect(learnerPercentile(0)).toBe(0);
  });
  it("显示的百分比收在 1–99", () => {
    expect(percentileText(50)).toBe(1);
    expect(percentileText(40000)).toBe(99);
  });
  it("曲线最高点是 1，两头接近 0", () => {
    const c = learnerCurve();
    expect(Math.max(...c.map((p) => p[1]))).toBe(1);
    expect(c[c.length - 1][1]).toBeLessThan(0.1);
  });
});
