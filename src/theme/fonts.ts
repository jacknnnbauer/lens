// 自带字体（见 fonts.css）：词头可选的几款，以及词典 iframe 里怎么用上它们。

import fontsCss from "./fonts.css?raw";

/** 词头可以选的字体（设置 › 外观），名字就是 font-family */
export const HEADWORD_FONTS = ["Newsreader", "Fraunces", "Playfair", "Literata", "Bricolage Grotesque", "Geist"] as const;

const HAN = `"Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans SC"`;

/** 选了某一款时的 --font-headword；不显示词头时和释义一样；跟随主题、不认识的名字返回 null（用 tokens.css 里主题的） */
export function headwordStack(font: string | undefined): string | null {
  if (font === "none") return "var(--font-gloss)";
  return (HEADWORD_FONTS as readonly string[]).includes(font ?? "") ? `"${font}", ${HAN}, serif` : null;
}

/** 阅读的字体列表里多给两款适合长文的 */
export const READING_FONTS = ["Newsreader", "Literata"];

// 文件名 → 打包后的地址（形如 /assets/newsreader-latin-xxxx.woff2）
const FILES = import.meta.glob<string>("../assets/fonts/*.woff2", { eager: true, query: "?url", import: "default" });

/** 带脚本的词典在不同源的 iframe 里，直接引用界面的字体文件会被拦下：改走允许跨源的 lens 协议 */
export function frameFontCss(base: string): string {
  return (fontsCss.match(/@font-face \{[^}]*\}/g) ?? [])
    .filter((f) => /font-family: "(Newsreader|Instrument Sans|Charis SIL)"/.test(f))
    .map((f) => f.replace(/url\("(\.\.\/assets\/fonts\/[^"]+)"\)/, (_, file: string) => `url("${base}app${new URL(FILES[file], "http://x/").pathname}")`))
    .join("\n");
}
