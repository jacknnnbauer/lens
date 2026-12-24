// 左栏里的书内搜索：目录上方一行，点开是输入框，结果按章列在下面。

import { useEffect, useRef } from "react";
import { SearchIcon } from "../../components/icons";
import { tr } from "../../i18n";
import type { SearchHit } from "../../ipc/articles";
import { useKeyLabel } from "../../keys";
import type { BookSearch } from "./useBookSearch";
import styles from "./BookSearchPanel.module.css";

export function SearchLine({ search, book }: { search: BookSearch; book: boolean }) {
  const key = useKeyLabel("findInBook");
  const input = useRef<HTMLInputElement>(null);
  const { open, focus } = search;
  useEffect(() => {
    if (open) input.current?.select();
  }, [open, focus]);
  const label = book ? tr("在书里找") : tr("在文章里找");
  if (!open)
    return (
      <button type="button" className={styles.line} onClick={search.begin}>
        <SearchIcon size={14} />
        <span>{label}</span>
        <kbd>{key}</kbd>
      </button>
    );
  const total = search.result?.total ?? 0;
  return (
    <div className={styles.box}>
      <input
        ref={input}
        type="text"
        value={search.query}
        placeholder={label}
        aria-label={label}
        spellCheck={false}
        autoComplete="off"
        onChange={(e) => search.setQuery(e.target.value)}
        onBlur={() => {
          if (!search.query.trim()) search.close();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            search.step(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            search.close();
          }
        }}
      />
      {total > 0 && <span className={styles.count}>{search.at < 0 ? tr("{n} 处", { n: total }) : `${search.at + 1} / ${total}`}</span>}
    </div>
  );
}

export function SearchResults({ search, titles }: { search: BookSearch; titles: string[] | null }) {
  const { result, at } = search;
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [at]);
  if (!result) return null;
  if (!result.hits.length) return <p className={styles.none}>{tr("没找到「{q}」。", { q: search.query.trim() })}</p>;
  const groups: { chapter: number; from: number; hits: SearchHit[] }[] = [];
  result.hits.forEach((h, i) => {
    const last = groups[groups.length - 1];
    if (last?.chapter === h.chapter) last.hits.push(h);
    else groups.push({ chapter: h.chapter, from: i, hits: [h] });
  });
  return (
    <div ref={list}>
      {groups.map((g) => (
        <section key={g.chapter}>
          {titles && (
            <h3 className={styles.chapter}>
              <span>{titles[g.chapter] ?? tr("第 {n} 章", { n: g.chapter + 1 })}</span>
              <small>{g.hits.length}</small>
            </h3>
          )}
          {g.hits.map((h, k) => (
            <button key={k} type="button" className={styles.hit} aria-current={g.from + k === at ? "true" : undefined} onClick={() => search.show(g.from + k)}>
              {h.before}
              <b>{h.text}</b>
              {h.after}
            </button>
          ))}
        </section>
      ))}
      {result.total > result.hits.length && <p className={styles.none}>{tr("只列出前 {n} 处。", { n: result.hits.length })}</p>}
    </div>
  );
}
