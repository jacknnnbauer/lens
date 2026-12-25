// 「当前语境」：这句话里，这个词是词典里的哪个意思、为什么（本地判断：词性 + 搭配，见 Rust context_sense）。
// 句子来自划词 / 窗口内查词捕获的语境句；也可以自己粘贴一句话，再点其中的词（主窗口直接粘进搜索框，见 SentencePicker）。

import { senseCards } from "./senseCards";
import { Fragment, useEffect, useState } from "react";
import { useStore } from "zustand";
import { tr } from "../i18n";
import { contextSense, type ContextSenseResult, type SenseCandidate } from "../ipc/lookup";
import { useContextSense } from "../stores/contextSense";
import { createContextAi } from "../stores/contextAi";
import type { Card } from "../stores/lookup";
import styles from "./ContextSenseCard.module.css";
import { openSettingsAt } from "../stores/settingsTarget";
import { footText } from "./ExpressionCard";
import shared from "./ExpressionCard.module.css";
import { splitWords } from "./sentence";

export interface SentenceCtx {
  sentence: string;
  /** 所查的词在句中的 UTF-16 区间 */
  hlStart: number;
  hlEnd: number;
}

interface Props {
  /** 词典里的词头（原形） */
  word: string;
  cards: Card[];
  ctx: SentenceCtx | null;
  /** 粘贴了一句话并选了其中的词：查这个词，并用这句话判断 */
  onPick: (word: string, ctx: SentenceCtx) => void;
  /** 句子已经在别处显示（查词小窗底部的语境栏）时不再重复 */
  hideSentence?: boolean;
  /** 卡片里自带「粘贴一句话」输入框（查词小窗）；主窗口在搜索框里粘贴，不再给 */
  allowPaste?: boolean;
  /** 给了就能在句子里点词换查：点一个词查它，Shift+点从当前词扩到这里（区间是 UTF-16） */
  onPickSpan?: (start: number, end: number) => void;
  /** 查词小窗：没有设置页，缺 Key 时只提示去主窗口填 */
  inPopup?: boolean;
}

const POS_NAME: Record<string, string> = { "n.": "名词", "v.": "动词", "adj.": "形容词", "adv.": "副词" };

export function ContextSenseCard({ word, cards, ctx, onPick, hideSentence, allowPaste = true, onPickSpan, inPopup = false }: Props) {
  const [result, setResult] = useState<ContextSenseResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState("");
  const [showWhy, setShowWhy] = useState(false);
  /** 在备选里点选的意思（收藏时用它） */
  const [picked, setPicked] = useState<SenseCandidate | null>(null);
  const hits = senseCards(cards);
  const hitKey = hits.map((c) => c.id).join(",");
  // 词义判断靠英文义项、COCA 搭配和词性规则：点的是中文词就只显示句子，供换词
  const english = /[A-Za-z]/.test(word);

  const [aiStore] = useState(createContextAi);
  const ai = useStore(aiStore);

  useEffect(() => {
    setResult(null);
    setError(null);
    setPicked(null);
    useContextSense.getState().clear();
    if (!ctx || !word || !english || hits.length === 0) {
      void aiStore.getState().show(null);
      return;
    }
    let alive = true;
    const input = {
      word,
      sentence: ctx.sentence,
      hlStart: ctx.hlStart,
      hlEnd: ctx.hlEnd,
      dicts: hits.map((c) => ({ id: c.id, name: c.name, entries: c.entries.map((e) => e.html) })),
    };
    // AI 判断过的这句直接显示（只读缓存，不花钱）
    void aiStore.getState().show(input);
    contextSense(input).then(
      (r) => {
        if (!alive) return;
        setResult(r);
        // 有把握才拿来当收藏的释义；没把握时用词典摘要，等用户点选或让 AI 判断
        if (r.best && r.confident) useContextSense.getState().publish(r.best.label, "auto");
      },
      (e) => alive && setError(String(e)),
    );
    return () => {
      alive = false;
    };
    // hits 由 hitKey 代表：卡片内容变了（查询完成）才重算
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [word, english, ctx?.sentence, ctx?.hlStart, ctx?.hlEnd, hitKey]);

  useEffect(() => () => useContextSense.getState().clear(), []);
  // AI 判断出的中文意思（含缓存）比本地判断更贴切
  useEffect(() => {
    if (ai.status === "done" && ai.result?.zh) useContextSense.getState().publish(ai.result.zh, "ai");
  }, [ai.status, ai.result]);

  const pick = (c: SenseCandidate) => {
    setPicked(c);
    useContextSense.getState().publish(c.label, "pick");
  };
  const shown = picked ?? result?.best ?? null;
  // 点选后，原来的判断也放进备选，可以点回去
  const alternatives = result ? [result.best, ...result.others].filter((c): c is SenseCandidate => !!c && c !== shown) : [];

  const draftWords = splitWords(draft.trim());
  const ctxWords = ctx ? splitWords(ctx.sentence) : [];

  // 没有语境句：只给一个入口，粘贴整句
  if (!ctx && !pasting) {
    if (!allowPaste) return null;
    return (
      <div className={styles.entry}>
        <button type="button" className={styles.link} onClick={() => setPasting(true)}>
          {tr("粘贴一句话，看这个词在句中是什么意思")}
        </button>
      </div>
    );
  }

  return (
    <section className={styles.card} aria-label={tr("当前语境")} data-word-lookup="" data-ui="card">
      <header className={styles.head}>
        <span className={styles.title}>{tr("当前语境")}</span>
        {result?.best &&
          (picked ? (
            <span className={styles.badge} data-sure="">{tr("你选的")}</span>
          ) : (
            <span className={styles.badge} data-sure={result.confident || undefined}>{tr(result.confident ? "有把握" : "初步判断")}</span>
          ))}
        {allowPaste && (
          <button type="button" className={styles.link} onClick={() => setPasting((p) => !p)}>
            {tr(pasting ? "收起" : "换一句")}
          </button>
        )}
      </header>

      {pasting && (
        <div className={styles.paste}>
          <textarea
            value={draft}
            rows={2}
            placeholder={tr("粘贴一句英文，例如：The company addressed the issue.")}
            spellCheck={false}
            onChange={(e) => setDraft(e.target.value)}
          />
          {draftWords.length > 0 && (
            <div className={styles.words} role="group" aria-label={tr("点句中要理解的词")}>
              <span>{tr("点要理解的词：")}</span>
              {draftWords.map((w, i) => (
                <button
                  key={`${w.start}-${i}`}
                  type="button"
                  onClick={() => {
                    onPick(w.text, { sentence: draft.trim(), hlStart: w.start, hlEnd: w.end });
                    setPasting(false);
                  }}
                >
                  {w.text}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {ctx && !hideSentence && onPickSpan && (
        <p className={styles.sentence}>
          {ctxWords.map((w, i, all) => (
            <Fragment key={w.start}>
              {ctx.sentence.slice(i === 0 ? 0 : all[i - 1].end, w.start)}
              <button
                type="button"
                className={styles.word}
                data-on={(w.start >= ctx.hlStart && w.end <= ctx.hlEnd) || undefined}
                onClick={(e) =>
                  e.shiftKey ? onPickSpan(Math.min(w.start, ctx.hlStart), Math.max(w.end, ctx.hlEnd)) : onPickSpan(w.start, w.end)
                }
              >
                {w.text}
              </button>
            </Fragment>
          ))}
          {ctx.sentence.slice(ctxWords.length ? ctxWords[ctxWords.length - 1].end : 0)}
        </p>
      )}

      {ctx && !hideSentence && !onPickSpan && (
        <p className={styles.sentence}>
          {ctx.sentence.slice(0, ctx.hlStart)}
          <mark>{ctx.sentence.slice(ctx.hlStart, ctx.hlEnd)}</mark>
          {ctx.sentence.slice(ctx.hlEnd)}
        </p>
      )}

      {ctx && error && <p className={styles.note}>{error}</p>}
      {ctx && english && !result && !error && hits.length > 0 && <p className={styles.note}>{tr("判断中…")}</p>}
      {ctx && result && !result.best && <p className={styles.note}>{tr("词典里没有抽出可比较的义项")}</p>}

      {ctx && result?.best && shown && (
        <>
          <p className={styles.sense}>
            <span className={styles.k}>{tr("当前词义")}</span>
            <span className={styles.v}>{shown.label}</span>
          </p>
          <p className={styles.meta}>
            {result.pos && (
              <span>
                {tr("词性：{pos}", { pos: tr(POS_NAME[result.pos] ?? result.pos) })}
              </span>
            )}
            <span>{tr("{dict} · 义项 {n}", { dict: shown.firstDict, n: shown.senseNo })}</span>
            {shown.dicts.length > 1 && <span>{tr("{n} 本词典都有这个意思", { n: shown.dicts.length })}</span>}
          </p>
          {!picked && result.reasons.length > 0 && (
            <ul className={styles.reasons}>
              {result.reasons.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {(result.ruledOut.length > 0 || alternatives.length > 0) && (
            <>
              <button type="button" className={styles.link} aria-expanded={showWhy} onClick={() => setShowWhy((s) => !s)}>
                {tr(showWhy ? "收起" : "为什么不是其他意思？")}
              </button>
              {showWhy && (
                <ul className={styles.reasons} data-muted="">
                  {result.ruledOut.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                  {alternatives.map((o) => (
                    <li key={o.label}>
                      <button type="button" className={styles.alt} title={tr("用这个意思（收藏时记在这句下面）")} onClick={() => pick(o)}>
                        {tr(o === result.best ? "原判断：{label}（{dict} · 义项 {n}）" : "备选：{label}（{dict} · 义项 {n}）", {
                          label: o.label,
                          dict: o.firstDict,
                          n: o.senseNo,
                        })}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </>
      )}

      {ctx && result && (ai.status !== "idle" || !result.best || !result.confident) && (
        <div className={styles.ai}>
          {ai.status === "idle" && (
            <button type="button" className={styles.link} onClick={() => void ai.run()}>
              {tr("用 AI 判断这句里的意思")}
            </button>
          )}
          {ai.status === "loading" && !ai.result && <p className={styles.note}>{tr("AI 判断中…")}</p>}
          {ai.result && (ai.status === "done" || ai.status === "loading") && (
            <>
              <p className={styles.sense} aria-busy={ai.status === "loading" || undefined}>
                <span className={styles.k}>{tr("AI 判断")}</span>
                <span className={styles.v}>{ai.result.zh}</span>
              </p>
              <p className={styles.meta}>
                {ai.result.sense ? (
                  <span>
                    {tr("{dict} · 义项 {n}：{label}", {
                      dict: ai.result.sense.firstDict,
                      n: ai.result.sense.senseNo,
                      label: ai.result.sense.label,
                    })}
                  </span>
                ) : (
                  <span>{tr("词典里没有完全贴切的义项")}</span>
                )}
              </p>
              {ai.result.why && <p className={styles.why}>{ai.result.why}</p>}
              <footer className={shared.foot}>
                <span>{footText(ai.result)}</span>
                <button type="button" className={shared.link} disabled={ai.status === "loading"} onClick={() => void ai.run(true)}>
                  {tr("重新判断")}
                </button>
              </footer>
            </>
          )}
          {ai.status === "error" && (
            <p className={shared.error}>
              {ai.error}{" "}
              <button type="button" className={shared.link} onClick={() => void ai.run()}>
                {tr("重试")}
              </button>
            </p>
          )}
          {ai.status === "nokey" &&
            (inPopup ? (
              <p className={shared.error}>{tr("要先在主窗口的 设置 › AI 服务 里配好 AI 服务。")}</p>
            ) : (
              <p className={shared.error}>
                {tr("要先配好 AI 服务（填 Key 或选本机模型）。")}{" "}
                <button type="button" className={shared.link} onClick={() => openSettingsAt("set-ai")}>
                  {tr("去填写")}
                </button>
              </p>
            ))}
        </div>
      )}
    </section>
  );
}
