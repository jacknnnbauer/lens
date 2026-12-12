// 章节正文的小缓存：正在读的一章和前后各一章，翻过章时不用等。

export class ChapterCache {
  private map = new Map<number, Promise<string>>();

  constructor(
    private load: (idx: number) => Promise<string>,
    private count: number,
  ) {}

  get(idx: number): Promise<string> {
    for (const k of [...this.map.keys()]) if (Math.abs(k - idx) > 1) this.map.delete(k);
    return this.fetch(idx);
  }

  /** 先取好，不等它；取不到时等真翻到那一章再报错 */
  warm(idx: number): void {
    if (idx >= 0 && idx < this.count) this.fetch(idx).catch(() => undefined);
  }

  private fetch(idx: number): Promise<string> {
    let p = this.map.get(idx);
    if (!p) {
      p = this.load(idx);
      this.map.set(idx, p);
      p.catch(() => this.map.get(idx) === p && this.map.delete(idx));
    }
    return p;
  }
}
