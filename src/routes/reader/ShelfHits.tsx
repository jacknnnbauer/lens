// 书架搜索框下面的「正文里」：用查词时那份书库例句索引，每本最多三句，点了直接到那一页。

import { useEffect, useState } from "react";
import { openExample, splitHighlight } from "../../components/BookExamples";
import { tr } from "../../i18n";
import { bookExamples, type BookExample } from "../../ipc/articles";
import styles from "./ShelfHits.module.css";

const TYPING_MS = 250;

/** 正文里有这个词的句子；q 太短时不找 */
export function useShelfHits(query: string): BookExample[] {
  const [hits, setHits] = useState<BookExample[]>([]);
  const q = query.trim();
  useEffect(() => {
    if (q.length < 2) return setHits([]);
    let alive = true;
    const t = setTimeout(() => {
      bookExamples(q).then(
        (list) => alive && setHits(list),
        () => alive && setHits([]),
      );
    }, TYPING_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [q]);
  return q.length < 2 ? [] : hits;
}

export function ShelfHits({ hits }: { hits: BookExample[] }) {
  const books = new Map<number, BookExample[]>();
  for (const h of hits) books.set(h.articleId, [...(books.get(h.articleId) ?? []), h]);
  return (
    <ul className={styles.list}>
      {[...books.values()].map((list) => (
        <li key={list[0].articleId}>
          <h3 className={styles.title}>{list[0].title}</h3>
          {list.map((h, i) => {
            const [a, b, c] = splitHighlight(h.sentence, h.hlStart, h.hlEnd);
            return (
              <button key={i} type="button" className={styles.hit} title={tr("回到书里这一句")} onClick={() => void openExample(h).catch(() => undefined)}>
                {a}
                <b>{b}</b>
                {c}
              </button>
            );
          })}
        </li>
      ))}
    </ul>
  );
}
