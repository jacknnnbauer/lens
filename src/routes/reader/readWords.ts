// 往前读了多少词（周报用）：只算往前，回翻不算；从目录、书签、进度条跳过去的那一段也不算。

export class ReadWords {
  private key = "";
  private max = 0;
  /** 这一章已经算进去的词数 */
  private counted = 0;

  /** 现在读到 pos（0–1，这一章共 words 词）；返回新读的词数。key 换了（换章、换书）从这里重新起算 */
  at(key: string, pos: number, words: number, why: "read" | "jump"): number {
    if (key !== this.key) {
      this.key = key;
      this.max = pos;
      this.counted = 0;
      return 0;
    }
    if (pos <= this.max) return 0;
    const read = why === "read" ? (pos - this.max) * words : 0;
    this.max = pos;
    this.counted += read;
    return read;
  }

  /** 翻过本章最后一页：补上还没算的那一段 */
  finish(key: string, words: number): number {
    if (key !== this.key) {
      this.key = key;
      this.max = 1;
      this.counted = 0;
      return 0;
    }
    const rest = (1 - this.max) * words;
    this.max = 1;
    this.counted += rest;
    return rest;
  }

  /** 整篇一屏就放得下、停下来看过了：还没算的都算上（没法往前滚，也没有下一页） */
  whole(key: string, words: number): number {
    if (key !== this.key) {
      this.key = key;
      this.counted = 0;
    }
    this.max = 1;
    const rest = Math.max(0, words - this.counted);
    this.counted = words;
    return rest;
  }
}
