// 章节正文的小缓存：正在读的一章和前后各一章，翻过章时不用等。

export class ChapterCache<T> {
  private map = new Map<number, Promise<T>>();

  constructor(
    private load: (idx: number) => Promise<T>,
    private count: number,
  ) {}

  get(idx: number): Promise<T> {
    for (const k of [...this.map.keys()]) if (Math.abs(k - idx) > 1) this.map.delete(k);
    return this.fetch(idx);
  }

  /** 只看一眼别的章（注释所在的那一章）：不动正在读的和前后两章 */
  peek(idx: number): Promise<T> {
    return this.fetch(idx);
  }

  /** 先取好，不等它；取不到时等真翻到那一章再报错 */
  warm(idx: number): void {
    if (idx >= 0 && idx < this.count) this.fetch(idx).catch(() => undefined);
  }

  private fetch(idx: number): Promise<T> {
    let p = this.map.get(idx);
    if (!p) {
      p = this.load(idx);
      this.map.set(idx, p);
      p.catch(() => this.map.get(idx) === p && this.map.delete(idx));
    }
    return p;
  }
}
