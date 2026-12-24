// 跳走以后能回到刚才读的地方：点链接、目录、书签、搜索结果、拖进度条之前记下位置。

export interface Place {
  chapter: number;
  pos: number;
  /** 那一节叫什么；普通文章是空的 */
  title: string;
  /** 在 PDF 原版页面上：第几页 */
  page?: number;
}

/** 那一处就在眼前这一屏（span：这一屏从哪到哪） */
export function inSight(p: Place, chapter: number, [from, to]: [number, number]): boolean {
  return p.chapter === chapter && p.pos >= from && (p.pos < to || to >= 1);
}

const MAX = 20;
/** 跳过去以后自己又读了这么多页：不打算回去了 */
const STAY = 5;

export class ReturnTo {
  private list: Place[] = [];
  private reads = 0;
  private finding = false;

  get top(): Place | null {
    return this.list[this.list.length - 1] ?? null;
  }

  /** 要跳走了。find：在搜索结果之间跳，一路只记出发的那一处 */
  leave(from: Place, why: "jump" | "find" = "jump") {
    if (why === "find" && this.finding && this.top) return;
    this.finding = why === "find";
    this.reads = 0;
    this.list.push(from);
    if (this.list.length > MAX) this.list.shift();
  }

  /** 自己往下读了一页 */
  read() {
    this.finding = false;
    if (++this.reads >= STAY) this.clear();
  }

  back(): Place | null {
    this.finding = false;
    this.reads = 0;
    return this.list.pop() ?? null;
  }

  clear() {
    this.list = [];
    this.reads = 0;
    this.finding = false;
  }
}
