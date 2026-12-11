// 截图取词：OCR 结果怎么拼成一段（当语境句用）、每个词在里面的位置、点在哪个词上。
// 坐标都是截图里的物理像素。

export interface OcrWord {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OcrLine {
  words: OcrWord[];
}

/** 一个词去掉两端标点后的样子，以及它在段落里的 UTF-16 区间 */
export interface WordSpan {
  word: string;
  start: number;
  end: number;
}

/** 词两端的标点（引号、逗号、括号…）不算词；中间的撇号、连字符留着 */
const EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;

/**
 * 认出的文字拼成一段：词之间空格，行之间换行（后端断句会把单个换行当空格，并接上行尾连字符断开的词）。
 * spans[行][词]：纯标点的「词」为 null
 */
export function paragraphOf(lines: OcrLine[]): { text: string; spans: Array<Array<WordSpan | null>> } {
  let text = "";
  const spans = lines.map((line, li) => {
    if (li > 0) text += "\n";
    return line.words.map((w, wi) => {
      if (wi > 0) text += " ";
      const at = text.length;
      text += w.text;
      const word = w.text.replace(EDGE, "");
      if (!word) return null;
      const start = at + w.text.indexOf(word);
      return { word, start, end: start + word.length };
    });
  });
  return { text, spans };
}

/** 点在哪个词上（框四周放宽几像素，好点中）：[行, 词] */
export function wordAt(lines: OcrLine[], x: number, y: number, slack = 3): [number, number] | null {
  for (let li = 0; li < lines.length; li++) {
    const words = lines[li].words;
    for (let wi = 0; wi < words.length; wi++) {
      const w = words[wi];
      if (x >= w.x - slack && x <= w.x + w.w + slack && y >= w.y - slack && y <= w.y + w.h + slack) return [li, wi];
    }
  }
  return null;
}
