// 书架上拖书：松手时算什么。落点写在元素的 data-drop 上：book:<id>、group:<id>（收着的书单）、panel:<id>（展开的书单）。

import type { ArticleMeta } from "../../ipc/articles";

export type Drop = { kind: "book" | "group"; id: number } | { kind: "out" };

/** null = 松手什么也不做 */
export function dropOf(book: Pick<ArticleMeta, "id" | "groupId">, target: string | null): Drop | null {
  const [kind, raw] = target?.split(":") ?? [];
  const id = Number(raw);
  if (kind === "book") return id === book.id ? null : { kind: "book", id };
  if (kind === "group" || kind === "panel") return id === book.groupId ? null : { kind: "group", id };
  return book.groupId === null ? null : { kind: "out" };
}
