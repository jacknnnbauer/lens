// 词典库：已导入词典列表、导入（文件对话框）、导入进度、删除；在线词典的添加与设置。
// 内容在 LibraryPanel，设置页的「词典库」一节和 Ctrl+L 的对话框共用。

import { open as openFileDialog } from "@tauri-apps/plugin-dialog";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { useEffect, useRef, useState } from "react";
import { fileName, useDicts } from "../stores/dicts";
import { CloseIcon, GripIcon } from "./icons";
import { ImportMenu } from "./ImportMenu";
import { useDragReorder } from "./useDragReorder";
import styles from "./LibraryDialog.module.css";
import { AddOnlinePanel, OnlineSettings, onlineMeta } from "./OnlineDicts";
import { setRemoteAllowed } from "../dict-render/remote";
import { useSettings } from "../stores/settings";
import { tr } from "../i18n";
import { builtinDictAdd, relinkFolder } from "../ipc/dicts";
import { toast } from "../stores/toast";

const KIND_LABEL: Record<string, string> = { mdx: "MDict", stardict: "StarDict", json: "JSON", online: "在线" };

/** onClose：放在对话框里；不传就是设置页的一节。active：对话框关着时不接拖进来的文件 */
export function LibraryPanel({ titleId, onClose, active = true }: { titleId: string; onClose?: () => void; active?: boolean }) {
  const { dicts, imports, error, importPaths, remove, relink, reindex, move, setOrder, rename, refresh } = useDicts();
  // 正在改名的词典（双击名称进入）
  const [renaming, setRenaming] = useState<string | null>(null);
  // 文件挪走了：选新位置，沿用原来的索引
  const relocate = async (id: string, kind: string) => {
    const ext = kind === "stardict" ? "ifo" : kind;
    const picked = await openFileDialog({ multiple: false, title: tr("找到这部词典的文件"), filters: [{ name: tr("词典"), extensions: [ext] }] });
    if (typeof picked === "string") await relink(id, picked);
  };
  // 换了电脑、整个文件夹挪走：选一次文件夹，按文件名全部对上
  const missing = dicts.filter((d) => d.missing).length;
  const findMissing = async () => {
    const dir = await openFileDialog({ directory: true, title: tr("选择词典所在的文件夹") });
    if (typeof dir !== "string") return;
    const n = await relinkFolder(dir).catch(() => 0);
    toast(n > 0 ? tr("找回了 {n} 部词典", { n }) : tr("这个文件夹里没有同名的词典文件"));
    await refresh();
  };
  // 加回来的词典排在最后，列表长时看不见：说一声，并滚到它那里
  const addBuiltin = async () => {
    try {
      await builtinDictAdd();
      await refresh();
      toast(tr("内置词典加好了，在列表最后"));
      requestAnimationFrame(() => zone.current?.querySelector("li:last-child [data-grip]")?.scrollIntoView({ block: "nearest" }));
    } catch (e) {
      toast(String(e));
    }
  };
  const drag = useDragReorder(
    dicts.map((d) => d.id),
    (ids) => void setOrder(ids),
  );
  const onlineDicts = useSettings((s) => s.settings?.appearance?.onlineDicts);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState<string | null>(null);

  // 拖进来的文件或文件夹当词典导入（文件夹里的 .mdx / .ifo 由后台找出来）；在设置页里要放到这一节上才算
  const zone = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const off = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type !== "drop") return;
      if (!onClose) {
        const { x, y } = e.payload.position;
        const at = document.elementFromPoint(x / devicePixelRatio, y / devicePixelRatio);
        if (!at || !zone.current?.contains(at)) return;
      }
      void importPaths(e.payload.paths);
    });
    return () => void off.then((f) => f());
  }, [active, importPaths, onClose]);

  const pickFolder = async () => {
    const picked = await openFileDialog({ directory: true, multiple: true, title: tr("选择词典所在的文件夹") });
    if (picked) await importPaths(Array.isArray(picked) ? picked : [picked]);
  };
  const pick = async () => {
    const picked = await openFileDialog({
      multiple: true,
      title: tr("选择词典文件"),
      filters: [{ name: tr("词典（.mdx / .ifo / .json）"), extensions: ["mdx", "ifo", "json"] }],
    });
    if (picked) await importPaths(Array.isArray(picked) ? picked : [picked]);
  };

  const running = Object.values(imports).filter((p) => p.phase === "start");
  const failed = Object.values(imports).filter((p) => p.phase === "error");

  return (
    <div ref={zone} className={onClose ? undefined : styles.inPage}>
      <header className={styles.head}>
        <h2 id={titleId} className={onClose && styles.title}>
          {tr("词典库")}
        </h2>
        {!dicts.some((d) => d.path?.endsWith("lens-ecdict.ifo")) && (
          <button type="button" className={styles.ghost} onClick={() => void addBuiltin()}>
            {tr("添加内置词典")}
          </button>
        )}
        <button type="button" className={styles.ghost} aria-expanded={adding} onClick={() => setAdding((a) => !a)}>
          {tr("添加在线词典")}
        </button>
        <ImportMenu onFiles={() => void pick()} onFolder={() => void pickFolder()} />
        {onClose && (
          <button type="button" className={styles.iconBtn} aria-label={tr("关闭")} onClick={onClose}>
            <CloseIcon />
          </button>
        )}
      </header>

      {adding && <AddOnlinePanel onDone={() => setAdding(false)} />}

      {(running.length > 0 || failed.length > 0) && (
        <ul className={styles.progress} aria-live="polite">
          {running.map((p) => (
            <li key={p.path}>
              <span className={styles.spinner} aria-hidden="true" />
              {p.reindex
                ? tr("词典文件更新了，正在重建索引：{name}（{i}/{n}）", { name: p.name ?? fileName(p.path), i: p.index + 1, n: p.total })
                : tr("正在建索引：{file}（{i}/{n}）", { file: fileName(p.path), i: p.index + 1, n: p.total })}
            </li>
          ))}
          {failed.map((p) => (
            <li key={p.path} className={styles.failed}>
              {p.reindex ? tr("重建索引失败：{name}", { name: p.name ?? fileName(p.path) }) : fileName(p.path)}: {p.error}
            </li>
          ))}
        </ul>
      )}
      {error && <p className={styles.failed}>{error}</p>}

      {missing > 0 && (
        <p className={styles.missing}>
          {tr("有 {n} 部词典找不到文件。", { n: missing })}{" "}
          <button type="button" className={styles.ghost} onClick={() => void findMissing()}>
            {tr("到文件夹里找…")}
          </button>
        </p>
      )}

      {dicts.length === 0 ? (
        <p className={styles.empty}>{tr("还没有导入词典。支持 MDict（.mdx，同目录的 .mdd 自动带上）、StarDict（.ifo）和 Lens JSON。")}</p>
      ) : (
        <ul className={styles.list}>
          {dicts.map((d, index) => (
            <li
              key={d.id}
              ref={drag.rowRef(d.id)}
              className={styles.item}
              {...drag.rowState(d.id, index)}
              onKeyDown={(e) => {
                // Alt+↑ / Alt+↓ 移动
                if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
                e.preventDefault();
                void move(d.id, e.key === "ArrowUp" ? -1 : 1).then(() =>
                  requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(`[data-grip="${CSS.escape(d.id)}"]`)?.focus()),
                );
              }}
            >
              <div className={styles.row}>
                {/* 拖动把手：按住拖到新位置；获得焦点时 Alt+↑ / Alt+↓ 移动 */}
                <button
                  type="button"
                  className={styles.grip}
                  data-grip={d.id}
                  aria-label={tr("拖动调整顺序（Alt+↑ / Alt+↓）") + ` · ${d.name}`}
                  title={tr("拖动调整顺序（Alt+↑ / Alt+↓）")}
                  {...drag.handleProps(d.id)}
                >
                  <GripIcon />
                </button>
                <div className={styles.info}>
                  {renaming === d.id ? (
                    <input
                      className={styles.nameInput}
                      defaultValue={d.name}
                      aria-label={tr("新的词典名称")}
                      autoFocus
                      onFocus={(e) => e.currentTarget.select()}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") e.currentTarget.blur();
                        else if (e.key === "Escape") {
                          e.preventDefault();
                          e.currentTarget.value = d.name;
                          e.currentTarget.blur();
                        }
                      }}
                      onBlur={(e) => {
                        const v = e.currentTarget.value.trim();
                        setRenaming(null);
                        if (v && v !== d.name) void rename(d.id, v);
                      }}
                    />
                  ) : (
                    <span className={styles.name} title={tr("双击改名")} onDoubleClick={() => setRenaming(d.id)}>
                      {d.name}
                    </span>
                  )}
                  <span className={styles.meta}>
                    {tr(KIND_LABEL[d.kind] ?? d.kind)}
                    {d.kind === "online" && ` · ${onlineMeta(d)}`}
                    {d.entryCount != null && ` · ${tr("{n} 条", { n: d.entryCount.toLocaleString() })}`}
                    {!d.loaded &&
                      (d.indexState === "building" && !d.missing ? (
                        <span> · {tr("文件更新了，正在重建索引…")}</span>
                      ) : (
                        <span className={styles.failed}> · {tr(d.missing ? "找不到文件" : d.indexState === "error" ? "索引失败" : "未能加载")}</span>
                      ))}
                  </span>
                  {d.path && (
                    <span className={styles.path} title={d.path}>
                      {d.path}
                    </span>
                  )}
                </div>
                {confirming === d.id ? (
                  <span className={styles.confirm}>
                    <button type="button" className={styles.danger} onClick={() => void remove(d.id).then(() => setConfirming(null))}>
                      {tr("确认移除")}
                    </button>
                    <button type="button" className={styles.ghost} onClick={() => setConfirming(null)}>
                      {tr("取消")}
                    </button>
                  </span>
                ) : (
                  <span className={styles.confirm}>
                    {d.kind === "online" && (
                      <button
                        type="button"
                        className={styles.ghost}
                        aria-expanded={settingsOpen === d.id}
                        onClick={() => setSettingsOpen((o) => (o === d.id ? null : d.id))}
                      >
                        {tr("设置")}
                      </button>
                    )}
                    {/* 只在允许过之后出现：收回这部词典的联网许可 */}
                    {onlineDicts?.includes(d.id) && (
                      <button type="button" className={styles.ghost} onClick={() => setRemoteAllowed(d.id, false)} aria-label={tr("{name} 不再加载网络内容", { name: d.name })}>
                        {tr("停止加载网络内容")}
                      </button>
                    )}
                    {d.missing && (
                      <button type="button" className={styles.ghost} onClick={() => void relocate(d.id, d.kind)} aria-label={tr("重新指定 {name} 的位置", { name: d.name })}>
                        {tr("重新指定位置…")}
                      </button>
                    )}
                    {/* 自动重建失败、或加载不了：手动再建一次（文件在原位才有用） */}
                    {!d.loaded && !d.missing && d.kind !== "online" && d.indexState !== "building" && (
                      <button type="button" className={styles.ghost} onClick={() => void reindex(d.id)} aria-label={tr("重建 {name} 的索引", { name: d.name })}>
                        {tr("重建索引")}
                      </button>
                    )}
                    <button type="button" className={styles.ghost} onClick={() => setConfirming(d.id)} aria-label={tr("移除 {name}", { name: d.name })}>
                      {tr("移除")}
                    </button>
                  </span>
                )}
              </div>
              {settingsOpen === d.id && <OnlineSettings dict={d} />}
            </li>
          ))}
        </ul>
      )}
      <p className={styles.note}>{tr("查词结果与导出按这里的顺序排列，拖动左侧把手或用 Alt+↑ / Alt+↓ 调整。双击词典名称可以改名。词典文件或整个文件夹可以直接拖进这个窗口导入。移除只删除 Lens 的索引，不会删除你的词典文件；移除在线词典会一并删除它的缓存和 Key。")}</p>
    </div>
  );
}

interface Props {
  open: boolean;
  onClose: () => void;
}

export function LibraryDialog({ open, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const downOnBackdrop = useRef(false);

  useEffect(() => {
    const d = dialog.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      onClose={onClose}
      aria-labelledby="library-title"
      // 点框外（遮罩）关闭：按下与松开都落在 <dialog> 本身才算，框内拖选文字拖到框外不会误关
      onPointerDown={(e) => {
        downOnBackdrop.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (downOnBackdrop.current && e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
          if (!inside) onClose();
        }
        downOnBackdrop.current = false;
      }}
    >
      <LibraryPanel titleId="library-title" onClose={onClose} active={open} />
    </dialog>
  );
}
