// 跟着鼠标出现的右键菜单：方向键选、Esc 和点别处关、滚动就收起、别超出窗口。

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./ContextMenu.module.css";

export interface MenuItem {
  key: string;
  label: string;
  run: () => void;
  danger?: boolean;
  /** 上面画一条分隔线 */
  rule?: boolean;
}

export interface MenuAt {
  x: number;
  y: number;
}

/** 右键的位置；菜单键（没有鼠标坐标）时放在那个元素里面 */
export function menuPoint(e: React.MouseEvent): MenuAt {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY };
  const r = e.currentTarget.getBoundingClientRect();
  return { x: r.left + Math.min(40, r.width / 2), y: r.top + Math.min(40, r.height / 2) };
}

export function ContextMenu({ at, label, items, onClose }: { at: MenuAt; label: string; items: MenuItem[]; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(at);
  const close = useRef(onClose);
  close.current = onClose;

  useLayoutEffect(() => {
    const r = menu.current?.getBoundingClientRect();
    if (r) setPos({ x: Math.max(8, Math.min(at.x, window.innerWidth - r.width - 8)), y: Math.max(8, Math.min(at.y, window.innerHeight - r.height - 8)) });
  }, [at.x, at.y, items.length]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus({ preventScroll: true });
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node)) close.current();
    };
    const onScroll = (e: Event) => {
      if (!menu.current?.contains(e.target as Node)) close.current();
    };
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
      // 焦点还在菜单里（没被菜单项打开的窗口拿走）才还回去
      if (!document.activeElement || document.activeElement === document.body) before?.focus({ preventScroll: true });
    };
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    const list = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
    const i = list.indexOf(document.activeElement as HTMLButtonElement);
    e.stopPropagation();
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      list[(i + (e.key === "ArrowDown" ? 1 : -1) + list.length) % list.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      className={styles.menu}
      style={{ left: pos.x, top: pos.y }}
      onKeyDown={onKey}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {items.map((it) => (
        <button
          key={it.key}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={styles.item}
          data-danger={it.danger || undefined}
          data-rule={it.rule || undefined}
          onClick={() => {
            onClose();
            it.run();
          }}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}
