// 一章引用了哪些样式表，以及从书里把它们取出来。

import { bookUrl } from "../../dict-render/lensUrl";
import { resolveBookPath } from "./markdown";

const LINK = /<link\b[^>]*>/gi;
const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((x) => x !== undefined) ?? null;

/** 章节引用的样式表（还没解析的相对路径） */
export function sheetHrefs(raw: string): string[] {
  const out: string[] = [];
  for (const [tag] of raw.matchAll(LINK)) {
    const href = attr(tag, "href");
    if (href && /^\s*stylesheet\s*$/i.test(attr(tag, "rel") ?? "")) out.push(href.replace(/&amp;/g, "&"));
  }
  return out;
}

/** 从书里取样式表；同一个文件只取一次，取不到当作没有 */
export function sheetLoader(articleId: number): (raw: string, base: string) => Promise<string[]> {
  const got = new Map<string, Promise<string>>();
  return (raw, base) =>
    Promise.all(
      sheetHrefs(raw)
        .filter((h) => !/^[a-z][a-z0-9+.-]*:/i.test(h))
        .map((h) => {
          const path = resolveBookPath(base, h)[0];
          let p = got.get(path);
          if (!p) {
            p = fetch(bookUrl(articleId, path)).then(
              (r) => (r.ok ? r.text() : ""),
              () => "",
            );
            got.set(path, p);
          }
          return p;
        }),
    );
}
