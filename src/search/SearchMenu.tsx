// 网页搜索的打开方式和右键菜单。卡片上不摆按钮：右键卡片标题选引擎，没配 AI 时点标题直接用默认引擎搜。

import { useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { tr } from "../i18n";
import { openWebDict } from "../ipc/online";
import { useSettings } from "../stores/settings";
import { toast } from "../stores/toast";
import { allEngines, engineName, pickEngine, searchQuery, searchUrl, withEngine, type SearchEngine, type SearchKind } from "./engines";
import styles from "./SearchMenu.module.css";

function prefs() {
  return useSettings.getState().settings?.search;
}

/** 当前默认引擎（界面提示用） */
export function useDefaultEngine(): SearchEngine {
  const engine = useSettings((s) => s.settings?.search?.engine);
  const custom = useSettings((s) => s.settings?.search?.custom) ?? [];
  return pickEngine(engine, custom);
}

/** 用某个引擎（不给就用默认引擎）搜，按设置在 Lens 网页窗口或系统浏览器里打开 */
export async function openSearch(kind: SearchKind, text: string, engine?: SearchEngine): Promise<void> {
  const p = prefs();
  const e = engine ?? pickEngine(p?.engine, p?.custom ?? []);
  const url = searchUrl(e.template, searchQuery(e, kind, text));
  try {
    if (!/^https?:\/\//i.test(url)) throw new Error(tr("网址只能是 http:// 或 https:// 开头"));
    if (p?.openIn === "browser") await openUrl(url);
    else await openWebDict(url, engineName(e));
  } catch (err) {
    toast(String(err));
  }
}

/** 右键菜单：返回挂到标题上的 onContextMenu 和要渲染的菜单 */
export function useSearchMenu(kind: SearchKind, text: string) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const menu = useRef<HTMLDivElement>(null);
  const custom = useSettings((s) => s.settings?.search?.custom) ?? [];

  useEffect(() => {
    if (!at) return;
    menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node)) setAt(null);
    };
    const onScroll = () => setAt(null);
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [at]);

  const onContextMenu = (e: React.MouseEvent) => {
    if (!text.trim()) return;
    e.preventDefault();
    // 菜单别超出窗口
    setAt({ x: Math.min(e.clientX, window.innerWidth - 220), y: Math.min(e.clientY, window.innerHeight - 260) });
  };

  const onKey = (e: React.KeyboardEvent) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === "Escape" || e.key === "Tab") {
      e.preventDefault();
      e.stopPropagation();
      setAt(null);
    }
  };

  const node = at && (
    <div ref={menu} role="menu" aria-label={tr("网页搜索")} className={styles.menu} style={{ left: at.x, top: at.y }} onKeyDown={onKey}>
      {allEngines(custom).map((eng) => (
        <button
          key={eng.id}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={styles.item}
          onClick={() => {
            setAt(null);
            void openSearch(kind, text, eng);
          }}
        >
          {withEngine("用{name}搜", eng)}
        </button>
      ))}
    </div>
  );

  return { onContextMenu, menu: node };
}
