// 生词本 › 摘录的导出：Markdown（放进 Obsidian 等笔记软件）、PDF（沿用读书笔记的排版，白纸配色）。导出的是当前筛选出来的那些。

import { save as saveDialog } from "@tauri-apps/plugin-dialog";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { buildNotesBody } from "../../export-templates/notes";
import { exportTheme, isoDate } from "../../export-templates/template";
import { runExport } from "../../export/run";
import { currentColorNames } from "../../annotations/colorNames";
import { getLang, tr } from "../../i18n";
import { saveExcerptsMarkdown, type Excerpt } from "../../ipc/annotations";
import { useSettings } from "../../stores/settings";
import { toast } from "../../stores/toast";
import { useAppliedTheme } from "../../theme/useApplyTheme";
import { excerptsMarkdown, excerptsNotesInput } from "./excerpts";

async function pickPath(ext: "md" | "pdf", name: string): Promise<string | null> {
  const dir = useSettings.getState().settings?.export?.dir;
  const fileName = `${tr("摘录")}_${isoDate(new Date())}.${ext}`;
  return saveDialog({ title: tr("导出摘录"), defaultPath: dir ? `${dir}\\${fileName}` : fileName, filters: [{ name, extensions: [ext] }] });
}

const done = (path: string) => toast(tr("摘录已导出"), null, { label: tr("打开文件夹"), run: () => void revealItemInDir(path) });

export async function exportExcerptsMarkdown(items: Excerpt[]): Promise<void> {
  if (items.length === 0) return;
  const path = await pickPath("md", "Markdown");
  if (!path) return;
  try {
    await saveExcerptsMarkdown(path, excerptsMarkdown(items, new Date(), currentColorNames()));
    done(path);
  } catch (e) {
    toast(tr("导出失败：{e}", { e: String(e instanceof Error ? e.message : e) }));
  }
}

export async function exportExcerptsPdf(items: Excerpt[]): Promise<void> {
  if (items.length === 0) return;
  const path = await pickPath("pdf", "PDF");
  if (!path) return;
  const s = useSettings.getState().settings;
  toast(tr("正在导出摘录…"));
  try {
    await runExport({
      jobId: crypto.randomUUID(),
      format: "pdf",
      body: buildNotesBody(excerptsNotesInput(items, new Date(), currentColorNames())),
      title: tr("摘录"),
      theme: exportTheme("paperWhite", useAppliedTheme.getState().theme ?? "paper"),
      accent: s?.appearance.accent ?? "blue",
      path,
      paper: s?.export?.paper ?? "a4",
      lang: getLang(),
    });
    done(path);
  } catch (e) {
    toast(tr("导出失败：{e}", { e: String(e instanceof Error ? e.message : e) }));
  }
}
