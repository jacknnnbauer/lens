// 网页搜索的打开方式和右键菜单。卡片上不摆按钮：右键卡片标题选引擎，没配 AI 时点标题直接用默认引擎搜。

import { useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ContextMenu, menuPoint, type MenuAt } from "../components/ContextMenu";
import { tr } from "../i18n";
import { openWebDict } from "../ipc/online";
import { useSettings } from "../stores/settings";
import { toast } from "../stores/toast";
import { allEngines, engineName, pickEngine, searchQuery, searchUrl, withEngine, type SearchEngine, type SearchKind } from "./engines";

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
  const [at, setAt] = useState<MenuAt | null>(null);
  const custom = useSettings((s) => s.settings?.search?.custom) ?? [];
  const onContextMenu = (e: React.MouseEvent) => {
    if (!text.trim()) return;
    e.preventDefault();
    setAt(menuPoint(e));
  };
  const menu = at && (
    <ContextMenu
      at={at}
      label={tr("网页搜索")}
      items={allEngines(custom).map((eng) => ({ key: eng.id, label: withEngine("用{name}搜", eng), run: () => void openSearch(kind, text, eng) }))}
      onClose={() => setAt(null)}
    />
  );
  return { onContextMenu, menu };
}
