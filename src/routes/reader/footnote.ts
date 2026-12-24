// 点了书里的链接：它是不是注号，注释的内容是哪一段。认不准的一律当普通链接（照旧跳过去）。
// 书里的写法很不统一，多半没有标准标记，索引页的页码又长得和注号一样，所以要连目标那一段一起看。

export interface NoteLink {
  /** 标准标记（epub:type noteref、role doc-noteref）：不用再看目标长什么样 */
  marked: boolean;
  /** 注号，去掉括号；图标做的注号是空的 */
  label: string;
  /** 注号这里的锚点：注释里有链接跳回其中一个，就是它的注释 */
  ids: string[];
}

const BLOCK = "p, li, dd, dt, aside, td, th, tr, blockquote, section, article, figure, div, h1, h2, h3, h4, h5, h6";
const NUMBER = /^\d{1,4}$/;
const SYMBOL = /^(?:[*†‡§¶#]{1,4}|[\u2460-\u24ff\u2776-\u2793])$/;
/** 字母还可能是索引的分组：上标的才算 */
const LETTER = /^(?:[a-z]|[ivxlc]{1,6})$/i;
/** 注释再长也就这么多字；更长的是整章 */
const MAX_NOTE = 6000;

const textOf = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const bare = (s: string) => s.replace(/^[\s[(（【〔]+|[\s\])）】〕.:：、]+$/g, "");

/** 段落里、这个链接前面有没有字 */
function afterText(a: Element, root: Element): boolean {
  const block = a.closest(BLOCK);
  if (!block || !root.contains(block)) return false;
  const r = a.ownerDocument.createRange();
  r.setStart(block, 0);
  r.setEndBefore(a);
  return r.toString().trim() !== "";
}

export function noteLink(a: HTMLAnchorElement, root: Element): NoteLink | null {
  const marked = a.dataset.noteref !== undefined;
  const label = bare(textOf(a));
  const ids: string[] = [];
  const block = a.closest(BLOCK);
  for (let el: Element | null = a; el && el !== block && el !== root; el = el.parentElement) if (el.id) ids.push(el.id);
  for (const el of Array.from(a.querySelectorAll("[id]"))) ids.push(el.id);
  // 锚点常写成注号前面的一个空 <a id>
  const before = (a.closest("sup") ?? a).previousElementSibling;
  if (before?.id && !textOf(before)) ids.push(before.id);
  if (a.name) ids.push(a.name);
  if (marked) return { marked, label, ids };
  if (!afterText(a, root)) return null;
  const raised = !!a.closest("sup") || !!a.querySelector("sup") || !!a.closest('[style*="super"]') || !!a.querySelector('[style*="super"]');
  const icon = !label && !!a.querySelector("img") && ids.length > 0;
  if (!icon && !NUMBER.test(label) && !SYMBOL.test(label) && !(raised && LETTER.test(label))) return null;
  return { marked, label, ids };
}

/** 锚点落在哪一段：锚点常是段落里、或段落前面的一个空标签 */
function blockAt(target: Element, root: Element): Element | null {
  let el: Element | null = target;
  while (el && el !== root) {
    // 里面还有段落的（一条注释写成一个 dl）也算
    if ((el.matches(BLOCK) || el.querySelector(BLOCK)) && textOf(el)) return el;
    const parent: Element | null = el.parentElement;
    if (!parent) return null;
    // 夹在段落之间：内容在它后面
    if (el.matches(BLOCK) || Array.from(parent.children).some((c) => c.matches(BLOCK))) {
      let next = el.nextElementSibling;
      while (next && !textOf(next)) next = next.nextElementSibling;
      return next;
    }
    el = parent;
  }
  return null;
}

/** 注释的内容（HTML）；认不准时为 null。isBack：这个链接是不是跳回注号那里 */
export function findNote(root: Element, anchor: string, link: NoteLink, isBack: (href: string) => boolean): string | null {
  const id = anchor.replace(/["\\]/g, "\\$&");
  const target = root.querySelector(`[id="${id}"], [name="${id}"]`);
  let el = target && blockAt(target, root);
  if (!el) return null;
  // 一条注释有几段时，整条都要；表格排的注释编号和正文各占一格
  const whole = el.closest("[data-note], li, aside, tr");
  if (whole && root.contains(whole) && whole !== root && textOf(whole).length <= MAX_NOTE) el = whole;
  const text = textOf(el);
  if (text.length > MAX_NOTE) return null;
  if (!link.marked) {
    if (el.matches("h1, h2, h3, h4, h5, h6") || el.querySelector("h1, h2, h3, h4, h5, h6")) return null;
    const lead = text.replace(/^[\s[(（【〔←↑↩^]+/, "");
    const same = link.label !== "" && lead.startsWith(link.label) && !(/[\p{L}\p{N}]$/u.test(link.label) && /^[\p{L}\p{N}]/u.test(lead.slice(link.label.length)) && !/^[\u3400-\u9fff]/.test(lead.slice(link.label.length)));
    const back = Array.from(el.querySelectorAll("a[href]")).some((a) => isBack(a.getAttribute("href") ?? ""));
    if (!back && !same) return null;
  }
  const parts = [el];
  // 只有编号：正文在下一段
  if (bare(text) === link.label || !/[\p{L}\p{N}]/u.test(text)) {
    const next = el.nextElementSibling;
    if (next && textOf(next) && textOf(next).length <= MAX_NOTE) parts.push(next);
  }
  return parts.map((p) => (p.matches("tr") ? Array.from(p.children, (c) => `<span>${c.innerHTML}</span>`).join(" ") : p.innerHTML)).map((h) => `<div>${h}</div>`).join("");
}
