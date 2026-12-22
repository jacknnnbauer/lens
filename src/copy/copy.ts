// 复制入口：单部词典 / 合并所有展开的词典，四种格式；写剪贴板走 Rust（CF_HTML + 纯文本）。

import { invoke } from "@tauri-apps/api/core";
import type { Copy } from "../ipc/settings";
import type { Card } from "../stores/lookup";
import { toast } from "../stores/toast";
import { useAppliedTheme } from "../theme/useApplyTheme";
import { contextMarkdown, escapeHtml, htmlToMarkdown, htmlToText, sourceLine, type ContextMeta, type CopyFormat } from "./convert";
import { basicHtml, embedImages, inlineHtml, visibleHtml } from "./inlineHtml";
import { allowRemote, isRemoteAllowed } from "../dict-render/remote";
import { tr } from "../i18n";

export const FORMAT_NAME: Record<CopyFormat, string> = { md: "Markdown", html: "富文本", text: "纯文本", source: "HTML 源码" };
const FORMAT_HINT: Record<CopyFormat, string> = {
  md: "可粘贴到 Obsidian / Typora",
  html: "保留颜色和粗体，可粘贴到 Word / OneNote / 邮件",
  text: "可粘贴到任意位置",
  source: "带标签的 HTML 代码，可粘贴到网页编辑器、代码里",
};

export const DEFAULT_COPY: Copy = {
  defaultFormat: "md",
  appendSource: true,
  includeExamples: true,
  inlineHtmlStyles: true,
  mdImagesAsLinks: true,
};

interface Payload {
  text: string;
  html: string | null;
  /** text 本身是 HTML 源码：写剪贴板前把里面的 Lens 图片也转成内嵌地址 */
  source?: boolean;
}

/**
 * 已渲染的词条正文（DictBody 的 shadowRoot），按词条顺序。卡片折叠时为空。
 * 放在沙盒 iframe 里的词条读不到正文，对应位置为 null（改用原始词条），保持和词条一一对应。
 */
function renderedBodies(dictId: string): (ShadowRoot | null)[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-dict-body="${CSS.escape(dictId)}"]`)).map((h) => h.shadowRoot);
}

export function cardPayload(card: Card, format: CopyFormat, cfg: Copy, heading: boolean): Payload {
  const opts = { includeExamples: cfg.includeExamples, imagesAsLinks: cfg.mdImagesAsLinks };
  // 允许联网的词典：复制时也带上网络图片
  if (isRemoteAllowed(card.id)) card = { ...card, entries: card.entries.map((e) => ({ ...e, html: allowRemote(e.html) })) };
  const headword = card.entries[0]?.headword ?? "";
  const src = { dict: card.name, headword };

  if (format === "source") {
    const rich = cardPayload(card, "html", cfg, heading);
    return { text: rich.html ?? "", html: null, source: true };
  }

  if (format === "html") {
    const dark = useAppliedTheme.getState().dark;
    const inline = { colors: cfg.inlineHtmlStyles && !dark, includeExamples: cfg.includeExamples };
    const bodies = renderedBodies(card.id);
    const parts = card.entries.map((e, i) =>
      cfg.inlineHtmlStyles && bodies[i] ? inlineHtml(bodies[i], inline) : basicHtml(e.html, inline),
    );
    let html = parts.join("<hr>");
    if (heading) html = `<h2>${escapeHtml(card.name)}</h2>${html}`;
    if (cfg.appendSource) html += sourceLine("html", src);
    // 附带的纯文本（只认纯文本的软件粘出来的就是它）和「复制纯文本」一样按看得见的版式转
    const text = card.entries.map((e, i) => htmlToText(bodies[i] ? visibleHtml(bodies[i]) : e.html, opts)).join("\n\n");
    return { html, text: (heading ? `${card.name}\n` : "") + text };
  }

  const convert = format === "md" ? htmlToMarkdown : htmlToText;
  // 已渲染时用「看得见」的内容（去掉词典 CSS 隐藏的元素），否则用原始词条
  const rendered = renderedBodies(card.id);
  const sources = card.entries.map((e, i) => (rendered[i] ? visibleHtml(rendered[i]) : e.html));
  let body = sources.map((h) => convert(h, opts)).join(format === "md" ? "\n\n---\n\n" : "\n\n");
  if (heading) body = format === "md" ? `## ${card.name}\n\n${body}` : `【${card.name}】\n${body}`;
  if (cfg.appendSource) body += `\n\n${sourceLine(format, src)}`;
  return { text: body, html: null };
}

async function write(p: Payload) {
  // 发音图标等 Lens 图片转成内嵌的 data 地址，粘到别的程序里也能显示
  const html = p.html ? await embedImages(p.html) : null;
  const text = p.source ? await embedImages(p.text) : p.text;
  await invoke("write_clipboard", { text, html });
}

/** 复制一部词典；context 给出时（弹窗划词）在 Markdown / 纯文本末尾附上语境句。 */
export async function copyCard(card: Card, format: CopyFormat, cfg: Copy, context?: ContextMeta | null) {
  if (card.status !== "hit") return;
  try {
    const p = cardPayload(card, format, cfg, false);
    if (context && format === "md") p.text += `\n\n${contextMarkdown(context)}`;
    if (context && format === "text") p.text += `\n\n“${context.sentence}”`;
    await write(p);
    toast(tr("已复制「{name}」为 {format}", { name: card.name, format: tr(FORMAT_NAME[format]) }), tr(FORMAT_HINT[format]));
  } catch (e) {
    toast(tr("复制失败：{error}", { error: String(e) }));
  }
}

/** 合并复制所有展开且命中的词典（Ctrl+Shift+A）。 */
export async function copyMerged(cards: Card[], format: CopyFormat, cfg: Copy) {
  const hits = cards.filter((c) => c.status === "hit");
  if (hits.length === 0) return;
  try {
    const parts = hits.map((c) => cardPayload(c, format, cfg, true));
    const sep = format === "md" ? "\n\n" : "\n\n";
    await write({
      text: parts.map((p) => p.text).join(format === "source" ? "" : sep),
      html: format === "html" ? parts.map((p) => p.html ?? "").join("") : null,
      source: format === "source",
    });
    toast(tr("已合并复制 {n} 部词典为 {format}", { n: hits.length, format: tr(FORMAT_NAME[format]) }), tr(FORMAT_HINT[format]));
  } catch (e) {
    toast(tr("复制失败：{error}", { error: String(e) }));
  }
}
