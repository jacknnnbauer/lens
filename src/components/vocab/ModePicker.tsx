// 词汇量测试开始前选模式：宽松（凭感觉答）或严格（限时、认识的都要选出词义）。默认选上次用的那种。

import { useEffect, useState } from "react";
import { tr } from "../../i18n";
import { vocabLastMode, type VocabMode } from "../../ipc/vocabTest";
import styles from "./VocabTest.module.css";

const MODES: { mode: VocabMode; name: string; desc: string }[] = [
  { mode: "loose", name: "宽松", desc: "凭感觉答「认识」，偶尔抽查释义。约 3 分钟" },
  { mode: "strict", name: "严格（限时）", desc: "每个词 3 秒内判断，认识的都要选出词义。约 6 分钟" },
];

export function ModePicker({ onStart, onCancel }: { onStart: (mode: VocabMode) => void; onCancel: () => void }) {
  const [mode, setMode] = useState<VocabMode>("loose");

  useEffect(() => {
    let alive = true;
    vocabLastMode().then(
      (m) => alive && setMode(m),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat) return;
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        setMode(e.key === "ArrowLeft" ? "loose" : "strict");
      } else if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        onStart(mode);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode, onStart]);

  return (
    <div className={styles.test}>
      <div className={styles.top}>
        <strong className={styles.pickTitle}>{tr("词汇量测试")}</strong>
        <button type="button" className={styles.link} onClick={onCancel}>
          {tr("退出测试")}
        </button>
      </div>
      <div className={styles.modes} role="radiogroup" aria-label={tr("测试方式")}>
        {MODES.map((m) => (
          <button
            key={m.mode}
            type="button"
            role="radio"
            aria-checked={mode === m.mode}
            className={styles.mode}
            onClick={() => setMode(m.mode)}
            onDoubleClick={() => onStart(m.mode)}
          >
            <strong>{tr(m.name)}</strong>
            <span>{tr(m.desc)}</span>
          </button>
        ))}
      </div>
      <p className={styles.note}>{tr("测出的数字会用来标出阅读时的生词。严格版的数字通常小得多，更接近「一看就懂」的词。")}</p>
      <div className={styles.choices}>
        <button type="button" className={`${styles.choice} ${styles.main}`} onClick={() => onStart(mode)}>
          {tr("开始测试")} <kbd>Enter</kbd>
        </button>
      </div>
    </div>
  );
}
