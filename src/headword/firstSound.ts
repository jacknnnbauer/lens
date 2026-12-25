/** 第一本带读音的词典里的第一个读音（地址）；没有为 null */
export function firstSound(cards: Array<{ status: string; entries: Array<{ html: string; frame?: string }> }>): string | null {
  for (const c of cards) {
    if (c.status !== "hit") continue;
    for (const e of c.entries) {
      const html = e.frame ?? e.html;
      if (!html.includes("data-sound")) continue;
      const url = new DOMParser().parseFromString(html, "text/html").querySelector("[data-sound]")?.getAttribute("data-sound");
      if (url) return url;
    }
  }
  return null;
}
