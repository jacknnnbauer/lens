// 词典库的「导入」按钮：点开选「词典文件」或「文件夹」（系统的选择窗口一次只能选其中一种）。
// 键盘：↑↓ 移动，Enter 选择，Esc 关闭并回到按钮。

import { useEffect, useId, useRef, useState } from "react";
import { tr } from "../i18n";
import menu from "./CopyMenu.module.css";
import { ChevronIcon, PlusIcon } from "./icons";
import styles from "./LibraryDialog.module.css";

interface Props {
  onFiles: () => void;
  onFolder: () => void;
}

export function ImportMenu({ onFiles, onFolder }: Props) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    wrap.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const onKey = (e: React.KeyboardEvent) => {
    const items = Array.from(wrap.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      // Esc 只关菜单，不连着关掉词典库
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };

  const item = (label: string, note: string, run: () => void) => (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className={menu.item}
      onClick={() => {
        close();
        run();
      }}
    >
      <span className={styles.importItem}>
        {label}
        <small>{note}</small>
      </span>
    </button>
  );

  return (
    <div ref={wrap} className={menu.wrap}>
      <button ref={trigger} type="button" className={styles.primary} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined} onClick={() => setOpen((o) => !o)}>
        <PlusIcon />
        {tr("导入")}
        <ChevronIcon size={12} open={open} />
      </button>
      {open && (
        <div id={menuId} role="menu" aria-label={tr("导入")} className={menu.menu} onKeyDown={onKey}>
          {item(tr("词典文件…"), tr("选一个或多个 .mdx / .ifo / .json"), onFiles)}
          {item(tr("整个文件夹…"), tr("自动找出里面所有的词典"), onFolder)}
        </div>
      )}
    </div>
  );
}
