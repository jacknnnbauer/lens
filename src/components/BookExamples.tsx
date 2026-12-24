// 我的书里：查到的词在「阅读」里的书和文章中出现过的原句（后台逐句建的索引）。
// 点书名回到书里那一句；句子里的词双击照常查。没有命中就不出现。

import { useEffect, useState } from "react";
import { tr } from "../i18n";
import { bookExamples, openBook, setArticleProgress, setBookPdfState, setBookProgress, type BookExample } from "../ipc/articles";
import { useReader } from "../stores/reader";
import { useRoute } from "../stores/route";
import { toast } from "../stores/toast";
import styles from "./BookExamples.module.css";

/** 先显示几句，点「还有 N 句」再全部展开 */
const FIRST = 4;

/** 按 UTF-16 区间把句子切成三段（JS 字符串下标就是 UTF-16） */
export function splitHighlight(s: string, a: number, z: number): [string, string, string] {
  const x = Math.max(0, Math.min(a, s.length));
  const y = Math.max(x, Math.min(z, s.length));
  return [s.slice(0, x), s.slice(x, y), s.slice(y)];
}

/** 回到书里那一句 */
export async function openExample(e: BookExample) {
  if (e.book) {
    await setBookProgress(e.articleId, e.chapter, e.pos);
    // PDF 书停在原版页面视图时换回重排视图，句子才找得到
    const info = await openBook(e.articleId);
    if (info?.pdfPages && info.pdfView === "pages") await setBookPdfState(e.articleId, "reflow", info.pdfPage);
  } else {
    await setArticleProgress(e.articleId, e.pos);
  }
  const reader = useReader.getState();
  reader.setFlash({ articleId: e.articleId, text: e.sentence });
  reader.open(e.articleId);
  useRoute.getState().go("reader");
}

export function BookExamples({ word }: { word: string }) {
  const [items, setItems] = useState<BookExample[]>([]);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    let alive = true;
    setItems([]);
    setAll(false);
    bookExamples(word).then(
      (list) => alive && setItems(list),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [word]);

  if (items.length === 0) return null;
  const shown = all ? items : items.slice(0, FIRST);
  const books = new Set(items.map((i) => i.articleId)).size;

  return (
    <section className={styles.card} aria-label={tr("我的书里")}>
      <button type="button" className={styles.title} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        {tr("我的书里")}
        <small>{tr("{n} 句 · {books} 本", { n: items.length, books })}</small>
      </button>
      {open && (
        <>
          <ul className={styles.list}>
            {shown.map((e, i) => {
              const [a, b, c] = splitHighlight(e.sentence, e.hlStart, e.hlEnd);
              return (
                <li key={`${e.articleId}-${i}`}>
                  <p className={styles.quote} data-word-lookup>
                    {a}
                    <mark className={styles.hl}>{b}</mark>
                    {c}
                  </p>
                  <button
                    type="button"
                    className={styles.source}
                    title={tr("回到书里这一句")}
                    onClick={() => void openExample(e).catch((err) => toast(String(err)))}
                  >
                    {e.title}
                  </button>
                </li>
              );
            })}
          </ul>
          {!all && items.length > FIRST && (
            <button type="button" className={styles.more} onClick={() => setAll(true)}>
              {tr("还有 {n} 句", { n: items.length - FIRST })}
            </button>
          )}
        </>
      )}
    </section>
  );
}
