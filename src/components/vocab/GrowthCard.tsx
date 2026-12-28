// 生词本顶部那行数字里的词汇量：没测过是「测一下」，测过点数字展开成长曲线，展开与否记住。

import { useCallback, useEffect, useState } from "react";
import { tr } from "../../i18n";
import { localDay, vocabSummary, type VocabSummary } from "../../ipc/vocabTest";
import { syncVocab } from "../../stores/vocabSync";
import { Hint } from "../Hint";
import { readPref, writePref } from "../../routes/reader/prefs";
import { buildChart, daysBetween, type Chart, type ChartRange } from "./growthChart";
import { VocabTestOverlay } from "./VocabTest";
import styles from "./GrowthCard.module.css";

/** 距上次测试满这么多天，轻提示可以重测 */
const RETEST_DAYS = 90;
const OPEN_PREF = "lens.wordbook.growthOpen";
const RANGES: [ChartRange, string][] = [
  [30, "30 天"],
  [90, "90 天"],
  ["all", "全部"],
];
const W = 640;
const H = 120;
const PAD = 8;

function Curve({ chart }: { chart: Chart }) {
  const span = Math.max(1, chart.points.length - 1);
  const x = (v: number) => PAD + (v / span) * (W - PAD * 2);
  const y = (v: number) => H - PAD - ((v - chart.min) / (chart.max - chart.min)) * (H - PAD * 2);
  // 换了测试模式（宽松 ↔ 严格）的地方折线断开：两种测法的数字不能连起来看
  const runs: Chart["points"][] = [];
  for (const p of chart.points) {
    const run = runs[runs.length - 1];
    if (run && run[0].mode === p.mode) run.push(p);
    else runs.push([p]);
  }
  return (
    <div className={styles.chart} role="img" aria-label={tr("词汇量成长曲线")}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        {runs.map((run) => (
          <polyline
            key={run[0].x}
            className={styles.line}
            data-mode={run[0].mode}
            points={run.map((p) => `${x(p.x).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ")}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {/* 曲线会随卡片宽度拉伸，圆点单独画，才不会变成椭圆 */}
      {chart.dots.map((d) => (
        <i
          key={d.x}
          className={styles.dot}
          data-mode={d.mode}
          style={{ left: `${(x(d.x) / W) * 100}%`, top: `${(y(d.y) / H) * 100}%` }}
          title={tr("测试结果 {n}", { n: d.value.toLocaleString() })}
        />
      ))}
    </div>
  );
}

export function GrowthCard({ active }: { active: boolean }) {
  const [data, setData] = useState<VocabSummary | null | undefined>(undefined);
  const [range, setRange] = useState<ChartRange>(30);
  const [testing, setTesting] = useState(false);
  const [open, setOpen] = useState(() => readPref(OPEN_PREF, false, (v) => typeof v === "boolean"));

  const load = useCallback(async () => {
    await syncVocab();
    setData(await vocabSummary().catch(() => null));
  }, []);
  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  const test = (
    <>
      {testing && (
        <VocabTestOverlay
          onClose={() => {
            setTesting(false);
            void load();
          }}
        />
      )}
    </>
  );
  if (!data) {
    return (
      <div className={styles.figure}>
        <span>{tr("词汇量")}</span>
        {data === null && (
          <button type="button" className={styles.start} data-hint="vocab-test" title={tr("三分钟测出你的词汇量，阅读时自动标出生词，之后这里会记录你的成长。")} onClick={() => setTesting(true)}>
            {tr("测一下")}
          </button>
        )}
        {data === null && (
          <Hint id="vocab-test" anchor="vocab-test" show={active}>
            {tr("新功能：测出词汇量后，阅读时会按你的水平标生词。")}
          </Hint>
        )}
        {test}
      </div>
    );
  }

  const today = localDay();
  const since = daysBetween(data.lastTest.day, today);
  const chart = buildChart(data.days, data.tests, range, today);
  const toggle = () => {
    writePref(OPEN_PREF, !open);
    setOpen(!open);
  };
  return (
    <>
      <div className={styles.figure}>
        <span>{tr("词汇量")}</span>
        <strong>
          <button type="button" className={styles.value} aria-expanded={open} title={tr("成长曲线")} onClick={toggle}>
            {data.current.toLocaleString()}
          </button>
          {since >= RETEST_DAYS ? (
            <small>{tr("可以重测了")}</small>
          ) : (
            data.monthGain !== 0 && <small>{tr("本月 {n}", { n: `${data.monthGain > 0 ? "+" : ""}${data.monthGain}` })}</small>
          )}
        </strong>
        {test}
      </div>
      {open && (
        <section className={styles.card} aria-label={tr("我的词汇量")}>
          {since >= RETEST_DAYS && <p className={styles.tip}>{tr("距上次测试已经很久了，可以重测一次校准。")}</p>}
          <Curve chart={chart} />
          {data.tests.some((t) => t.mode === "strict") && data.tests.some((t) => t.mode === "loose") && (
            <p className={styles.legend}>
              <span>
                <i className={styles.dot} data-mode="strict" /> {tr("严格测试")}
              </span>
              <span>
                <i className={styles.dot} data-mode="loose" /> {tr("宽松测试")}
              </span>
            </p>
          )}
          <div className={styles.foot}>
            <div role="group" aria-label={tr("时间范围")} className={styles.ranges}>
              {RANGES.map(([r, name]) => (
                <button key={String(r)} type="button" aria-pressed={range === r} onClick={() => setRange(r)}>
                  {tr(name)}
                </button>
              ))}
            </div>
            <span className={styles.meta}>
              {since === 0 ? tr("今天测试过") : tr("距上次测试 {n} 天", { n: since })}
              <button type="button" className={styles.start} onClick={() => setTesting(true)}>
                {tr("重新测试")}
              </button>
            </span>
          </div>
        </section>
      )}
    </>
  );
}
