// 阅读：书库（Shelf；粘贴 Markdown、打开或拖入 .md / .txt / .epub / .mobi / .azw3 / .pdf 文件；PDF 交给 usePdfImport 整理）→ 阅读视图（ArticleView）。

import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { createArticle, deleteArticle, fillCovers, importArticleFiles, listArticles, type ArticleMeta } from "../../ipc/articles";
import { useReader } from "../../stores/reader";
import { usePdfImport } from "../../stores/pdfImport";
import { toast } from "../../stores/toast";
import { ArticleView } from "./ArticleView";
import { Shelf } from "./Shelf";
import styles from "./ReaderPage.module.css";
import { tr } from "../../i18n";

const EXTENSIONS = ["md", "markdown", "txt", "epub", "mobi", "azw3", "azw", "pdf"];

export function ReaderPage() {
  const openId = useReader((s) => s.openId);
  const open = useReader((s) => s.open);
  const rev = useReader((s) => s.rev);
  const [list, setList] = useState<ArticleMeta[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState({ title: "", body: "" });

  const refresh = useCallback(() => {
    listArticles().then(setList, (e) => setError(String(e)));
  }, []);

  // 回到文章库、或后台又导入好一本 PDF 时刷新列表
  const pdfVersion = usePdfImport((s) => s.version);
  useEffect(() => {
    if (openId === null) refresh();
  }, [openId, refresh, pdfVersion]);

  // 以前导入的书补上封面，没封面的找插图和难词（每本只查一次）；新导入了书再查一遍
  const books = list?.filter((a) => a.chapters > 0).length ?? 0;
  useEffect(() => {
    fillCovers().then(
      (changed) => changed && refresh(),
      () => undefined,
    );
  }, [refresh, books]);

  const importPaths = useCallback(
    async (paths: string[]) => {
      const files = paths.filter((p) => EXTENSIONS.includes(p.split(".").pop()?.toLowerCase() ?? ""));
      if (files.length === 0) {
        toast(tr("只支持 .md、.txt、.epub、.mobi、.azw3 和 .pdf 文件"));
        return;
      }
      const pdfs = files.filter((p) => /\.pdf$/i.test(p));
      if (pdfs.length) usePdfImport.getState().enqueue(pdfs);
      const others = files.filter((p) => !/\.pdf$/i.test(p));
      if (others.length === 0) return;
      try {
        const r = await importArticleFiles(others);
        for (const [file, why] of r.failed) toast(tr("没有导入 {file}：{why}", { file: file.split(/[\\/]/).pop() ?? file, why }));
        if (r.ids.length === 1) open(r.ids[0]);
        else if (r.ids.length > 1) {
          toast(tr("已导入 {n} 篇文章", { n: r.ids.length }));
          refresh();
        }
      } catch (e) {
        setError(String(e));
      }
    },
    [open, refresh],
  );

  // 把文件拖进窗口
  useEffect(() => {
    const off = getCurrentWebview().onDragDropEvent((e) => {
      // 开着对话框（如词典库）时拖进来的东西归对话框处理
      if (e.payload.type === "drop" && !document.querySelector("dialog[open]")) void importPaths(e.payload.paths);
    });
    return () => void off.then((f) => f());
  }, [importPaths]);

  const pickFiles = async () => {
    const picked = await openDialog({ multiple: true, title: tr("打开文章"), filters: [{ name: tr("Markdown / 文本 / 电子书"), extensions: EXTENSIONS }] });
    if (!picked) return;
    await importPaths(Array.isArray(picked) ? picked : [picked]);
  };

  const savePaste = async () => {
    try {
      const id = await createArticle(draft.body, draft.title);
      setDraft({ title: "", body: "" });
      setPasting(false);
      open(id);
    } catch (e) {
      setError(String(e));
    }
  };

  const remove = async (id: number) => {
    try {
      await deleteArticle(id);
      refresh();
    } catch (e) {
      setError(String(e));
    }
  };

  const sideHost = useReader((s) => s.sideHost);

  if (openId !== null) return <ArticleView key={`${openId}-${rev}`} id={openId} onBack={() => open(null)} />;

  return (
    <Shelf list={list} onOpen={open} onRemove={remove} onChanged={refresh} onPickFiles={() => void pickFiles()} onPaste={() => setPasting(true)}>
      {sideHost && createPortal(<p className={styles.sideEmpty}>{tr("打开一篇文章，点词后释义显示在这里。")}</p>, sideHost)}

      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}

      {pasting && (
        <section className={styles.pasteBox} aria-label={tr("粘贴新文章")}>
          <label className={styles.field}>
            <span>{tr("标题（可选，不填就用第一个 # 标题或第一行）")}</span>
            <input type="text" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </label>
          <label className={styles.field}>
            <span className="sr-only">{tr("正文")}</span>
            <textarea className={styles.paste} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} placeholder={tr("在这里粘贴 Markdown 或纯文本…")} spellCheck={false} autoFocus />
          </label>
          <div className={styles.bar}>
            <button type="button" className={styles.ghost} onClick={() => setPasting(false)}>
              {tr("取消")}
            </button>
            <button type="button" className={styles.primary} disabled={!draft.body.trim()} onClick={() => void savePaste()}>
              {tr("保存并阅读")}
            </button>
          </div>
        </section>
      )}
    </Shelf>
  );
}
