// 查词卡片的界面：取词小窗、阅读页的词旁卡片共用。只管显示，查什么、存什么由外面决定。
// 从上到下：搜索行（改词、收藏、钉住）→ 当前语境、各词典卡片、整句翻译 → 语境句（可多带前后句）。

import { type HTMLAttributes, type KeyboardEvent, type ReactNode, type Ref, useImperativeHandle, useRef } from "react";
import { DictBody } from "../../dict-render/DictBody";
import { tr } from "../../i18n";
import { useKeyLabel } from "../../keys";
import type { ContextSentence as Sentence } from "../../ipc/capture";
import { useFocusIn } from "../../headword/focusIn";
import { type Card, useLookup } from "../../stores/lookup";
import { useSettings } from "../../stores/settings";
import { ContextSenseCard, type SentenceCtx } from "../ContextSenseCard";
import { ContextSentence } from "../ContextSentence";
import { SearchIcon } from "../icons";
import { MissTranslation } from "../MissTranslation";
import { TranslateCard } from "../TranslateCard";
import styles from "./LookupCard.module.css";

export interface Extra {
  before: number;
  after: number;
}

export interface LookupCardProps {
  input: { value: string; onChange: (v: string) => void; onSubmit: () => void; ref?: Ref<HTMLInputElement> };
  save: { saved: boolean; enabled: boolean; run: () => void };
  pin: { on: boolean; toggle: () => void };
  /** query 为 null = 还没查过 */
  result: { query: string | null; cards: Card[]; done: boolean; suggestions: string[]; activeId: string | null };
  onLookup: (word: string) => void;
  /** 当前语境；null = 不显示 */
  sense: { ctx: SentenceCtx | null; onPick: (w: string, c: SentenceCtx) => void; hideSentence: boolean } | null;
  /** 整句翻译；top = 查的就是一整句，放最上面。auto = false 时总是折叠着，点开才翻 */
  translation: { top: boolean; sentence: string; before: string | null; after: string | null; auto?: boolean } | null;
  sentence: { ctx: Sentence; extra: Extra; setExtra: (x: Extra) => void } | null;
  /** 语境句下面的来源 */
  source: ReactNode;
  /** 语境句的位置放别的（剪贴板整句） */
  clip?: ReactNode;
  /** 查不到时代替「没有找到」的说明 */
  emptyNote?: string | null;
  /** 词典卡片的元素 id 前缀 */
  idPrefix: string;
  /** 能拖着移动的空白处 */
  dragProps?: HTMLAttributes<HTMLElement>;
}

/** 语境句那一块的外框：标题行 + 内容（剪贴板整句也用） */
export function ContextBox({ title, buttons, dragProps, children }: { title: string; buttons?: ReactNode; dragProps?: HTMLAttributes<HTMLElement>; children: ReactNode }) {
  return (
    <section className={styles.context} aria-label={tr("语境句")}>
      <div className={styles.contextHead} {...dragProps}>
        <span className={styles.captured} {...dragProps}>
          <span className={styles.dot} aria-hidden="true" />
          {title}
        </span>
        {buttons}
      </div>
      {children}
    </section>
  );
}

export const sourceClass = styles.source;

export function LookupCard({ input, save, pin, result, onLookup, sense, translation, sentence, source, clip, emptyNote, idPrefix, dragProps }: LookupCardProps) {
  const saveKey = useKeyLabel("save");
  const pinKey = useKeyLabel("popupPin");
  const { query, cards, done, suggestions, activeId } = result;
  const hits = cards.filter((c) => c.status === "hit");
  const pending = cards.some((c) => c.status === "pending");
  const box = useRef<HTMLInputElement>(null);
  useImperativeHandle(input.ref, () => box.current as HTMLInputElement, []);
  const committed = useLookup((s) => s.committed);
  const lookedUp = useLookup((s) => s.handle?.query.trim());
  const plain = useSettings((s) => s.settings?.appearance.headwordFont) === "none";
  useFocusIn(box, input.value, !plain && hits.length > 0 && committed?.query === lookedUp ? (committed?.seq ?? null) : null);
  const saveLabel = tr(save.saved ? "已收藏（{key} 追加语境）" : "收藏（{key}）", { key: saveKey });

  const onInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    input.onSubmit();
  };
  const translateCard = translation && (
    <TranslateCard sentence={translation.sentence} before={translation.before} after={translation.after} auto={translation.auto} inPopup />
  );

  return (
    <>
      <label className={styles.searchRow} {...dragProps}>
        <span className={styles.icon}>
          <SearchIcon size={16} />
        </span>
        <span className="sr-only">{tr("查词")}</span>
        <input
          ref={box}
          className={styles.input}
          value={input.value}
          placeholder={tr("输入单词")}
          spellCheck={false}
          onChange={(e) => input.onChange(e.target.value)}
          onKeyDown={onInputKeyDown}
        />
        <button type="button" className={styles.pin} aria-pressed={save.saved} aria-label={saveLabel} title={saveLabel} disabled={!save.enabled} onClick={save.run}>
          {tr(save.saved ? "已收藏" : "收藏")}
        </button>
        <button
          type="button"
          className={styles.pin}
          aria-pressed={pin.on}
          aria-label={tr(pin.on ? "取消钉住（{key}）" : "钉住（{key}）", { key: pinKey })}
          title={tr("钉住后失焦不自动关闭")}
          onClick={pin.toggle}
        >
          {tr(pin.on ? "已钉住" : "钉住")}
        </button>
      </label>

      {/* 与简洁单栏一样：每本词典一张卡片，依次排列，不折叠 */}
      <div className={styles.body}>
        {translation?.top && translateCard}
        {/* 当前语境：带着句子时，直接说明这个词在句中是哪个意思 */}
        {sense && hits.length > 0 && query !== null && (
          <ContextSenseCard word={hits[0]?.entries[0]?.headword || query} cards={cards} ctx={sense.ctx} onPick={sense.onPick} hideSentence={sense.hideSentence} inPopup />
        )}
        {hits.length > 0 ? (
          hits.map((c) => (
            <article key={c.id} id={`${idPrefix}-${c.id}`} className={styles.card} data-active={(c.id === activeId && hits.length > 1) || undefined}>
              <h2 className={styles.cardHead}>
                {c.name}
                {c.source !== "local" && <span className={styles.cardTag}>{tr(c.source === "api" ? "在线" : c.source === "ai" ? "AI" : "网页")}</span>}
              </h2>
              {c.entries.map((e, i) => (
                <div key={`${c.id}-${i}`} className={styles.entry}>
                  <DictBody html={e.html} frame={e.frame} onEntry={onLookup} dictId={c.id} />
                </div>
              ))}
            </article>
          ))
        ) : query === null ? (
          <p className={styles.note}>{tr("输入单词后按 Enter 查询。")}</p>
        ) : translation?.top ? null : pending || !done ? (
          <p className={styles.note}>{tr("查询中…")}</p>
        ) : emptyNote ? (
          <p className={styles.note}>{emptyNote}</p>
        ) : (
          <>
            <div className={styles.note}>
              <p>{tr("没有找到「{q}」", { q: query })}</p>
              {suggestions.length > 0 && (
                <p className={styles.suggest}>
                  {tr("你是不是要找：")}
                  {suggestions.map((s) => (
                    <button key={s} type="button" className={styles.suggestBtn} onClick={() => onLookup(s)}>
                      {s}
                    </button>
                  ))}
                </p>
              )}
            </div>
            {/* query 去掉了首尾标点；翻译要原文（问号会影响意思） */}
            <MissTranslation text={lookedUp || query} inPopup />
          </>
        )}
        {translation && !translation.top && translateCard}
      </div>

      {sentence && (
        <ContextBox
          title={tr("已捕获语境句")}
          dragProps={dragProps}
          buttons={
            <>
              <button
                type="button"
                className={styles.small}
                disabled={sentence.extra.before >= sentence.ctx.before.length}
                aria-label={tr("向前多带一句（Alt+←）")}
                onClick={() => sentence.setExtra({ ...sentence.extra, before: sentence.extra.before + 1 })}
              >
                {tr("+ 前句")}
              </button>
              <button
                type="button"
                className={styles.small}
                disabled={sentence.extra.after >= sentence.ctx.after.length}
                aria-label={tr("向后多带一句（Alt+→）")}
                onClick={() => sentence.setExtra({ ...sentence.extra, after: sentence.extra.after + 1 })}
              >
                {tr("后句 +")}
              </button>
            </>
          }
        >
          <ContextSentence ctx={sentence.ctx} extraBefore={sentence.extra.before} extraAfter={sentence.extra.after} />
          {source}
        </ContextBox>
      )}
      {clip}
    </>
  );
}

/** 多带一句，不超过这段里有的 */
export function moreSentence(ctx: Sentence, x: Extra, side: "before" | "after"): Extra {
  return { ...x, [side]: Math.min(x[side] + 1, ctx[side].length) };
}

/** 滚到下一本 / 上一本词典的卡片，返回它的 id */
export function cycleDict(cards: Card[], activeId: string | null, dir: 1 | -1, idPrefix: string): string | null {
  const hits = cards.filter((c) => c.status === "hit");
  if (hits.length === 0) return null;
  const i = Math.max(0, hits.findIndex((c) => c.id === activeId));
  const next = hits[(i + dir + hits.length) % hits.length].id;
  document.getElementById(`${idPrefix}-${next}`)?.scrollIntoView({ block: "start", behavior: "smooth" });
  return next;
}
