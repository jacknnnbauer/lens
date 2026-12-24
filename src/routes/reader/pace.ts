// 自己读得多快：一页从翻到它、到往后翻走，算一页。跳过来的、重排过的、中途去了别的窗口的、翻回去重看的都不算。
// 一页多少词、看了几秒交给 Rust 存，太快太慢的在那边滤掉（db/pace.rs）。

/** 这一屏从哪到哪（占这一章的 0–1） */
type Span = readonly [number, number];

export class PageClock {
  private page: { key: string; span: Span; since: number | null } | null = null;
  /** 这一章翻到过的最远处 */
  private seen: { key: string; to: number } = { key: "", to: 0 };

  /** 现在露着的是这一屏；还是同一屏就接着算 */
  open(key: string, span: Span, now: number) {
    if (!this.same(key, span)) this.page = { key, span, since: now };
  }

  /** 重排过，或者去了别的窗口：这一屏不算了 */
  away() {
    if (this.page) this.page.since = null;
  }

  /** 往后翻走了；words 是这一章的词数。不该算的返回 null */
  turned(key: string, span: Span, words: number, now: number): { words: number; seconds: number } | null {
    const p = this.page;
    const again = this.seen.key === key && span[0] < this.seen.to;
    if (!again) this.seen = { key, to: span[1] };
    if (!p || p.since === null || again || !this.same(key, span)) return null;
    return { words: Math.round((span[1] - span[0]) * words), seconds: (now - p.since) / 1000 };
  }

  private same(key: string, span: Span) {
    const p = this.page;
    return !!p && p.key === key && p.span[0] === span[0] && p.span[1] === span[1];
  }
}

/** 这一屏之后，这一章还要读几分钟；速度没量出来、没有剩下的为 null */
export function minutesLeft(words: number, to: number, wpm: number | null): number | null {
  const rest = words * (1 - to);
  return !wpm || rest < 1 ? null : Math.max(1, Math.round(rest / wpm));
}
