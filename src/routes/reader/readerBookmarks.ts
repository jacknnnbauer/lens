// 书签：Ctrl+D（可改）在这一页加一个，这一页已经有时就取消；列表在左栏（ReaderSide），翻页时页角有丝带。
// 读到哪里本来就会自动记住（再打开回到上次的位置）；书签是自己想多记几处（好段落、回头要查的地方）。

import { useCallback, useEffect, useState, type RefObject } from "react";
import { addBookmark, deleteBookmark, listBookmarks, type Bookmark } from "../../ipc/articles";
import { pressed } from "../../keys";
import { toast } from "../../stores/toast";
import { tr } from "../../i18n";
import type { ReadView } from "./readView";

/** 这一屏上的书签。from 含、to 不含（那是下一屏的第一个词）；到本章末尾时含末尾；整屏没有文字时 from 和 to 相等 */
export function bookmarksHere(list: Bookmark[], chapter: number, from: number, to: number): Bookmark[] {
  return list.filter((b) => b.chapter === chapter && b.pos >= from && (b.pos < to || to >= 1 || (from === to && b.pos === from)));
}

export interface ReaderBookmarks {
  list: Bookmark[];
  /** 这一页有就全取消，没有就加一个 */
  toggle: () => Promise<void>;
  remove: (id: number) => Promise<void>;
}

/** enabled：正文看得见（不在编辑、不在 PDF 原版视图；书签记的是重排正文里的位置） */
export function useBookmarks({ articleId, chapter, view, enabled }: { articleId: number | undefined; chapter: number; view: RefObject<ReadView | null>; enabled: boolean }): ReaderBookmarks {
  const [list, setList] = useState<Bookmark[]>([]);

  const reload = useCallback(() => {
    if (articleId === undefined) return setList([]);
    listBookmarks(articleId).then(setList, () => undefined);
  }, [articleId]);
  useEffect(reload, [reload]);

  const toggle = useCallback(async () => {
    const v = view.current;
    if (!v || articleId === undefined) return;
    const here = bookmarksHere(list, chapter, ...v.span());
    try {
      if (here.length > 0) {
        for (const b of here) await deleteBookmark(b.id);
        toast(tr("已取消书签"));
      } else {
        const label = v.visibleText() || tr("（无文字）");
        await addBookmark(articleId, chapter, v.pos(), label);
        toast(tr("已加书签：{label}", { label: label.length > 30 ? `${label.slice(0, 30)}…` : label }));
      }
    } catch (e) {
      toast(String(e));
    }
    reload();
  }, [articleId, chapter, view, list, reload]);

  const remove = useCallback(
    async (id: number) => {
      await deleteBookmark(id).catch(() => undefined);
      reload();
    },
    [reload],
  );

  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || !pressed(e, "bookmark") || (e.target as HTMLElement | null)?.closest?.('[contenteditable="true"], textarea, input')) return;
      e.preventDefault();
      void toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, toggle]);

  return { list, toggle, remove };
}
