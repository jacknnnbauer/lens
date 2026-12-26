// 设置页的搜索：从页面上读出每一项的名字和说明，按输入的词筛出来。
// 新加的设置项不用登记，写在页面上就能搜到；只有常被叫成别的名字的才在 ALIASES 里补别名。

import { tr } from "../../i18n";

export interface SettingEntry {
  /** 设置项的名字 */
  title: string;
  /** 名字下面的灰色说明 */
  hint: string;
  /** 所在分组 */
  section: string;
  /** 别名（空格分开） */
  aliases: string;
  /** 页面上的那一项，跳过去用 */
  el: HTMLElement | null;
}

/** 别名：按设置项的中文名登记，界面是英文时照样对得上 */
const ALIASES: Record<string, string> = {
  减少动画: "动效 动画 过渡 motion animation transition",
  点击关闭按钮时: "托盘 后台 退出 tray quit",
  启动时检查新版本: "更新 升级 update",
  记住窗口位置和大小: "窗口大小 window size",
  运行词典自带的脚本: "js javascript script",
  英文词头: "词头字体 font",
  中文词头: "词头字体 中文字体 font",
  释义: "释义字体 font",
  译文与摘录: "中文字体 译文字体 font",
};

function normalize(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/** 每个词都要出现；名字（含别名）里就有的排在只在说明里出现的前面，其余按页面顺序 */
export function searchSettings(entries: SettingEntry[], query: string): SettingEntry[] {
  const terms = normalize(query).split(" ").filter(Boolean);
  if (terms.length === 0) return [];
  const named: SettingEntry[] = [];
  const explained: SettingEntry[] = [];
  for (const e of entries) {
    const name = normalize(`${e.title} ${e.aliases}`);
    const all = `${name} ${normalize(e.hint)}`;
    if (!terms.every((t) => all.includes(t))) continue;
    (terms.every((t) => name.includes(t)) ? named : explained).push(e);
  }
  return [...named, ...explained];
}

/** 一个元素里除了说明（small）、当前数值（code）和控件以外的文字 */
function ownText(el: Element): string {
  let out = "";
  for (const n of Array.from(el.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) out += n.textContent ?? "";
    else if (n instanceof HTMLElement && !["SMALL", "CODE", "SELECT", "INPUT", "TEXTAREA", "BUTTON", "OPTION"].includes(n.tagName)) out += ownText(n);
  }
  return out;
}

/** 名字太长的多半是一段说明文字，不算一项（中日文一个字算两格，英文界面的名字长一些也不误伤） */
const MAX_TITLE = 60;

function width(s: string): number {
  return [...s].reduce((n, ch) => n + (ch > "\u2e80" ? 2 : 1), 0);
}

/** 读出页面上的设置项：每一节的标题，和里面的开关、下拉框（label）、小标题 */
export function collectSettings(root: HTMLElement): SettingEntry[] {
  const aliasOf = new Map(Object.entries(ALIASES).map(([zh, words]) => [normalize(tr(zh)), `${zh} ${words}`]));
  const seen = new Set<string>();
  const out: SettingEntry[] = [];
  for (const section of Array.from(root.querySelectorAll<HTMLElement>("section[id^='set-']"))) {
    const name = section.querySelector("h2")?.textContent?.trim() ?? "";
    for (const el of Array.from(section.querySelectorAll<HTMLElement>("h2, label, h3, legend, [data-setting]"))) {
      // 设置行里专门标了名字的那一小块；卡片标题（h3）归它自己那一项
      const own = Array.from(el.querySelectorAll("[data-name]")).find((n) => n.closest("[data-setting]") === el);
      const first = own ?? (el.tagName === "LABEL" ? (el.querySelector(":scope > span") ?? el) : el);
      const title = ownText(first).replace(/\s+/g, " ").trim();
      if (!title || width(title) > MAX_TITLE) continue;
      const key = `${name}|${title}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const hint = Array.from(el.querySelectorAll("small"))
        .filter((n) => !el.matches("[data-setting]") || n.closest("[data-setting]") === el)
        .map((n) => n.textContent?.trim())
        .join(" ");
      out.push({ title, hint, section: name, aliases: aliasOf.get(normalize(title)) ?? "", el });
    }
  }
  return out;
}
