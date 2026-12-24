// 词汇量测试：约 60 道「认识 / 不认识」。宽松模式偶尔抽查释义；严格模式限时作答，认识的都要选出词义。
// 答案只留在这个组件里，中途退出什么都不保存。

import { useCallback, useEffect, useRef, useState } from "react";
import { tr } from "../../i18n";
import { vocabTestFinish, vocabTestNext, type VocabAnswer, type VocabEstimate, type VocabMode, type VocabNext } from "../../ipc/vocabTest";
import { useSettings } from "../../stores/settings";
import { motionReduced } from "../../theme/motion";
import { useModalFocus } from "../modalFocus";
import { ModePicker } from "./ModePicker";
import { createTimer, keyToAction, LIMIT_MS, withAnswer, withCheck, type Action } from "./testFlow";
import { VocabResult } from "./VocabResult";
import styles from "./VocabTest.module.css";

export { VocabResult };

interface Props {
  mode: VocabMode;
  onDone: (result: VocabEstimate) => void;
  onCancel: () => void;
}

/** 严格模式的倒计时：细进度条走完，旁边是剩余秒数。切走窗口暂停，回来这一题重新计时 */
function Countdown({ limit, onTimeout }: { limit: number; onTimeout: () => void }) {
  const [round, setRound] = useState(0);
  const [left, setLeft] = useState(Math.ceil(limit / 1000));
  const fire = useRef(onTimeout);
  fire.current = onTimeout;

  useEffect(() => {
    const timer = createTimer(limit, () => fire.current());
    let startedAt = performance.now();
    const tick = window.setInterval(() => setLeft(Math.max(0, Math.ceil((limit - (performance.now() - startedAt)) / 1000))), 200);
    const onVisible = () => {
      if (document.hidden) {
        timer.pause();
        return;
      }
      startedAt = performance.now();
      setLeft(Math.ceil(limit / 1000));
      setRound((r) => r + 1);
      timer.start();
    };
    timer.start();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      timer.stop();
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [limit]);

  return (
    <div className={styles.countdown} aria-hidden="true">
      <span className={styles.clock}>
        <span key={round} className={motionReduced() ? undefined : styles.clockRun} style={{ animationDuration: `${limit}ms` }} />
      </span>
      <span className={styles.secs}>{left}</span>
    </div>
  );
}

export function VocabTest({ mode, onDone, onCancel }: Props) {
  const [seed] = useState(() => Math.floor(Math.random() * 2 ** 31));
  const [answers, setAnswers] = useState<VocabAnswer[]>([]);
  const [question, setQuestion] = useState<VocabNext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const finished = useRef(false);

  useEffect(() => {
    let alive = true;
    setQuestion(null);
    vocabTestNext(seed, answers, mode).then(
      (next) => {
        if (!alive) return;
        if (next.kind !== "done") {
          setQuestion(next);
          return;
        }
        if (finished.current) return;
        finished.current = true;
        vocabTestFinish(seed, answers, mode).then(
          async (result) => {
            await useSettings.getState().load();
            onDone(result);
          },
          (e) => setError(String(e)),
        );
      },
      (e) => alive && setError(String(e)),
    );
    return () => {
      alive = false;
    };
    // onDone 只在结束时用一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, answers]);

  // 每道题只记一次：超时和按键前后脚到的时候，后到的不算
  const answered = useRef<VocabNext | null>(null);
  const act = useCallback(
    (action: Action) => {
      if (!question || question.kind === "done" || answered.current === question) return;
      if (question.kind === "word" && "known" in action) {
        answered.current = question;
        setAnswers((a) => withAnswer(a, question, action.known));
      }
      if (question.kind === "check" && "option" in action) {
        answered.current = question;
        setAnswers((a) => withCheck(a, action.option, question.correct));
      }
    },
    [question],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !question || question.kind === "done") return;
      const action = keyToAction(e.key, question.kind, question.kind === "check" ? question.options.length : 3);
      if (action) {
        e.preventDefault();
        act(action);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [question, act]);

  const index = question && question.kind !== "done" ? question.index : answers.length;
  const total = question && question.kind !== "done" ? question.total : 60;
  const strict = mode === "strict";

  return (
    <div className={styles.test}>
      <div className={styles.top}>
        <div className={styles.bar} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={index}>
          <span style={{ width: `${(index / total) * 100}%` }} />
        </div>
        <span className={styles.count}>
          {Math.min(index + 1, total)} / {total}
        </span>
        <button type="button" className={styles.link} onClick={onCancel}>
          {tr("退出测试")}
        </button>
      </div>

      {error && (
        <p className={styles.note} role="alert">
          {error}
        </p>
      )}

      {question?.kind === "word" && (
        <div className={styles.card}>
          <p className={styles.word} lang="en">
            {question.word}
          </p>
          {strict && <Countdown key={`${question.word}-w`} limit={LIMIT_MS.word} onTimeout={() => act({ known: false })} />}
          <p className={styles.note}>
            {strict ? tr("3 秒内凭第一反应判断，超时算不认识。里面混了一些假词。") : tr("凭第一感觉回答。拿不准的词选「不认识」，里面混了一些假词。")}
          </p>
          <div className={styles.choices}>
            <button type="button" className={styles.choice} onClick={() => act({ known: false })}>
              {tr("不认识")} <kbd>←</kbd>
            </button>
            <button type="button" className={`${styles.choice} ${styles.main}`} onClick={() => act({ known: true })}>
              {tr("认识")} <kbd>→</kbd>
            </button>
          </div>
        </div>
      )}

      {question?.kind === "check" && (
        <div className={styles.card}>
          <p className={styles.word} lang="en">
            {question.word}
          </p>
          {strict && <Countdown key={`${question.word}-c`} limit={LIMIT_MS.check} onTimeout={() => act({ option: null })} />}
          <p className={styles.note}>{tr("这个词是什么意思？")}</p>
          <div className={styles.options}>
            {question.options.map((o, i) => (
              <button key={o} type="button" className={styles.choice} onClick={() => act({ option: i })}>
                <kbd>{i + 1}</kbd> {o}
              </button>
            ))}
            <button type="button" className={styles.choice} onClick={() => act({ option: null })}>
              <kbd>{question.options.length + 1}</kbd> {tr("不确定")}
            </button>
          </div>
        </div>
      )}

      {!question && !error && <p className={styles.note}>{finished.current ? tr("正在计算结果…") : " "}</p>}
    </div>
  );
}

/** 盖住整个窗口的测试：从生词本进入时用。先选宽松还是严格 */
export function VocabTestOverlay({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<VocabMode | null>(null);
  const [result, setResult] = useState<VocabEstimate | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useModalFocus(box);
  return (
    <div ref={box} className={styles.overlay} role="dialog" aria-modal="true" aria-label={tr("词汇量测试")}>
      {result && mode ? (
        <VocabResult result={result} mode={mode} onClose={onClose} closeLabel={tr("完成")} />
      ) : mode ? (
        <VocabTest mode={mode} onDone={setResult} onCancel={onClose} />
      ) : (
        <ModePicker onStart={setMode} onCancel={onClose} />
      )}
    </div>
  );
}
