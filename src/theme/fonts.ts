// 自带字体（见 fonts.css）：阅读里多给的两款，以及词典 iframe 里怎么用上它们。哪里用哪款见 type.ts。

import fontsCss from "./fonts.css?raw";

/** 阅读的字体列表里多给两款适合长文的 */
export const READING_FONTS = ["Newsreader", "Literata"];

// 文件名 → 打包后的地址（形如 /assets/newsreader-latin-xxxx.woff2）
const FILES = import.meta.glob<string>("../assets/fonts/*.woff2", { eager: true, query: "?url", import: "default" });

/** 带脚本的词典在不同源的 iframe 里，直接引用界面的字体文件会被拦下：改走允许跨源的 lens 协议 */
export function frameFontCss(base: string): string {
  return (fontsCss.match(/@font-face \{[^}]*\}/g) ?? [])
    .filter((f) => /font-family: "(Newsreader|Literata|Instrument Sans|Charis SIL)"/.test(f))
    .map((f) => f.replace(/url\("(\.\.\/assets\/fonts\/[^"]+)"\)/, (_, file: string) => `url("${base}app${new URL(FILES[file], "http://x/").pathname}")`))
    .join("\n");
}
