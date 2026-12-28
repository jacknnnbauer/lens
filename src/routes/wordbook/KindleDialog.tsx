// 从 Kindle 导入查过的词和标注：插着就直接列出来，没插就选文件；按书勾选。

import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { findKindle, importKindle, previewKindle, type KindlePreview } from "../../ipc/kindle";
import { tr } from "../../i18n";
import dialogStyles from "./AnkiExportDialog.module.css";
import styles from "./KindleDialog.module.css";

type Phase = { kind: "looking" } | { kind: "none" } | { kind: "list" } | { kind: "busy" } | { kind: "done"; message: string; added: boolean };

interface Props {
  /** null = 关着；空数组 = 去找插着的 Kindle；有路径 = 拖进来的文件 */
  from: string[] | null;
  onClose: () => void;
  onImported: () => void;
}

export function KindleDialog({ from, onClose, onImported }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [phase, setPhase] = useState<Phase>({ kind: "looking" });
  const [error, setError] = useState<string | null>(null);
  const [paths, setPaths] = useState<string[]>([]);
  const [found, setFound] = useState<KindlePreview | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  // 关掉再开、又拖了别的文件：前一次慢吞吞读完的结果不要
  const turn = useRef(0);

  const load = useCallback(async (files: string[]) => {
    const mine = ++turn.current;
    setPhase({ kind: "looking" });
    setError(null);
    try {
      const at = files.length > 0 ? files : await findKindle();
      if (mine !== turn.current) return;
      if (at.length === 0) return setPhase({ kind: "none" });
      const p = await previewKindle(at);
      if (mine !== turn.current) return;
      setPaths(at);
      setFound(p);
      setOff(new Set());
      setPhase({ kind: "list" });
    } catch (e) {
      if (mine !== turn.current) return;
      setError(String(e));
      setPhase({ kind: "none" });
    }
  }, []);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (from) {
      if (!d.open) d.showModal();
      void load(from);
    } else {
      turn.current++;
      if (d.open) d.close();
    }
  }, [from, load]);

  const pick = async () => {
    const picked = await openFileDialog({ multiple: true, title: tr("选择 Kindle 上的 vocab.db 或 My Clippings.txt"), filters: [{ name: "vocab.db, My Clippings.txt", extensions: ["db", "txt"] }] });
    if (picked) await load(picked);
  };

  const books = found?.books ?? [];
  const chosen = books.filter((b) => !off.has(b.key));

  const run = async () => {
    setPhase({ kind: "busy" });
    setError(null);
    try {
      const r = await importKindle(paths, chosen.map((b) => b.key));
      const parts = [tr("添了 {n} 个词", { n: r.added })];
      if (r.marks > 0) parts.push(tr("{n} 条标注进了摘录", { n: r.marks }));
      if (r.joined > 0) parts.push(tr("{n} 个已有的词多了例句", { n: r.joined }));
      setPhase({ kind: "done", message: parts.join(" · "), added: r.added > 0 });
      onImported();
    } catch (e) {
      setError(String(e));
      setPhase({ kind: "list" });
    }
  };

  const toggle = (key: string) =>
    setOff((s) => {
      const next = new Set(s);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  const listing = phase.kind === "list" || phase.kind === "busy";

  return (
    <dialog ref={dialog} className={dialogStyles.dialog} aria-labelledby="kindle-title" onClose={onClose} onCancel={onClose}>
      <header className={dialogStyles.head}>
        <h2 id="kindle-title">{tr("从 Kindle 导入")}</h2>
        {listing && books.length > 0 && found!.mastered > 0 && <span className={dialogStyles.sub}>{tr("已掌握的 {n} 个不导入", { n: found!.mastered })}</span>}
      </header>
      <div className={dialogStyles.body}>
        {phase.kind === "looking" && <p className={styles.hint}>{tr("正在读取…")}</p>}
        {phase.kind === "none" && <p className={styles.hint}>{tr("用数据线接上 Kindle 再打开这里；或者选它上面的两个文件，拖进来也行：")}</p>}
        {phase.kind === "none" && <p className={styles.hint}>{tr("查过的词：system › vocabulary › vocab.db")}<br />{tr("标注：documents › My Clippings.txt")}</p>}
        {phase.kind === "done" && (
          <p className={styles.hint} role="status">
            {phase.message}
          </p>
        )}
        {phase.kind === "done" && phase.added && (
          <p className={styles.hint}>
            {tr("词按在 Kindle 上查的时间排在列表里。")}
          </p>
        )}
        {listing && books.length === 0 && <p className={styles.hint}>{tr("没有新的，都导入过了。")}</p>}
        {listing && books.length > 0 && (
          <ul className={styles.list}>
            {books.map((b) => (
              <li key={b.key}>
                <label className={styles.row}>
                  <input type="checkbox" checked={!off.has(b.key)} disabled={phase.kind === "busy"} onChange={() => toggle(b.key)} />
                  <span className={styles.title}>
                    {b.title || tr("不知道是哪本书")}
                    {b.author && <small>{b.author}</small>}
                  </span>
                  <span>{[b.words > 0 && tr("{n} 个词", { n: b.words }), b.marks > 0 && tr("{n} 条标注", { n: b.marks })].filter(Boolean).join(" · ")}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
      <footer className={dialogStyles.foot}>
        {error && (
          <span className={dialogStyles.error} role="alert">
            {error}
          </span>
        )}
        {phase.kind === "done" || (listing && books.length === 0) ? (
          <button type="button" className={dialogStyles.primary} onClick={onClose}>
            {tr("完成")}
          </button>
        ) : (
          <>
            <button type="button" className={dialogStyles.ghost} onClick={onClose}>
              {tr("取消")}
            </button>
            {listing ? (
              <button type="button" className={dialogStyles.primary} disabled={phase.kind === "busy" || chosen.length === 0} onClick={() => void run()}>
                {phase.kind === "busy" ? tr("导入中…") : tr("导入")}
              </button>
            ) : (
              <button type="button" className={dialogStyles.primary} disabled={phase.kind === "looking"} onClick={() => void pick()}>
                {tr("选择文件…")}
              </button>
            )}
          </>
        )}
      </footer>
    </dialog>
  );
}
