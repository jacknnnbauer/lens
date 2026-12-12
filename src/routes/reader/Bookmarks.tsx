// 阅读：书签。工具栏上的「书签」按钮打开列表：顶上「在这里加书签」，下面按在书里的先后列出，点一下跳过去，× 删除。
// 读到哪里本来就会自动记住（再打开回到上次的位置）；书签是自己想多记几处（好段落、回头要查的地方）。

import { useCallback, useEffect, useRef, useState } from "react";
import { addBookmark, deleteBookmark, listBookmarks, type Bookmark } from "../../ipc/articles";
import { pressed, useKeyLabel } from "../../keys";
import { toast } from "../../stores/toast";
import styles from "./ReaderPage.module.css";
import type { ReadView } from "./readView";
import { tr } from "../../i18n";

interface Props {
  articleId: number;
  /** 当前章（普通文章为 0） */
  chapter: number;
  /** 电子书各章标题；普通文章为 null */
  chapterTitles: string[] | null;
  view: React.RefObject<ReadView | null>;
  onJump: (chapter: number, pos: number) => void;
}

export function Bookmarks({ articleId, chapter, chapterTitles, view, onJump }: Props) {
  const [list, setList] = useState<Bookmark[]>([]);
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);
  const key = useKeyLabel("bookmark");

  const reload = useCallback(() => {
    listBookmarks(articleId).then(setList, () => undefined);
  }, [articleId]);
  useEffect(reload, [reload]);

  const add = useCallback(async () => {
    try {
      const label = view.current?.visibleText() || tr("（无文字）");
      await addBookmark(articleId, chapter, view.current?.pos() ?? 0, label);
      toast(tr("已加书签：{label}", { label: label.length > 30 ? `${label.slice(0, 30)}…` : label }));
      reload();
    } catch (e) {
      toast(String(e));
    }
  }, [articleId, chapter, view, reload]);

  const remove = async (id: number) => {
    await deleteBookmark(id).catch(() => undefined);
    reload();
  };

  // 快捷键（默认 Ctrl+D，可在设置里改）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!pressed(e, "bookmark") || (e.target as HTMLElement | null)?.closest?.('[contenteditable="true"], textarea, input')) return;
      e.preventDefault();
      void add();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [add]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", close);
    window.addEventListener("mousedown", close);
    return () => {
      window.removeEventListener("keydown", close);
      window.removeEventListener("mousedown", close);
    };
  }, [open]);

  return (
    <span ref={wrap} className={styles.bmWrap}>
      <button type="button" className={styles.ghost} aria-expanded={open} title={tr("书签（{key} 在当前位置加书签）", { key })} onClick={() => setOpen((o) => !o)}>
        {tr("书签")}
        {list.length > 0 && ` ${list.length}`}
      </button>
      {open && (
        <div className={styles.bmMenu} role="menu" aria-label={tr("书签")}>
          <button
            type="button"
            role="menuitem"
            className={styles.bmAdd}
            onClick={() => {
              setOpen(false);
              void add();
            }}
          >
            {tr("＋ 在这里加书签")}
            <kbd>{key}</kbd>
          </button>
          {list.length === 0 ? (
            <p className={styles.bmEmpty}>{tr("还没有书签。读到想回头看的地方，加一个书签；读到哪里会自动记住，不用为这个加。")}</p>
          ) : (
            list.map((b) => (
              <div key={b.id} className={styles.bmItem}>
                <button
                  type="button"
                  role="menuitem"
                  className={styles.bmJump}
                  onClick={() => {
                    setOpen(false);
                    onJump(b.chapter, b.pos);
                  }}
                >
                  <span className={styles.bmWhere}>
                    {chapterTitles ? `${chapterTitles[b.chapter] ?? tr("第 {n} 章", { n: b.chapter + 1 })} · ` : ""}
                    {`${Math.round(b.pos * 100)}%`}
                  </span>
                  <span className={styles.bmLabel}>{b.label}</span>
                </button>
                <button type="button" className={styles.bmDel} aria-label={tr("删除书签")} title={tr("删除书签")} onClick={() => void remove(b.id)}>
                  ×
                </button>
              </div>
            ))
          )}
        </div>
      )}
    </span>
  );
}
