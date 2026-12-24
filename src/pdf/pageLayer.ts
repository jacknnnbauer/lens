// pdf.js 文字层里的字：换行处补上换行，记下每段字在哪个文本节点，选区和偏移互相换算。

export interface LayerText {
  text: string;
  pieces: { node: Text; at: number }[];
}

export function layerText(layer: Element): LayerText {
  const pieces: LayerText["pieces"] = [];
  let text = "";
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n instanceof Text) {
      pieces.push({ node: n, at: text.length });
      text += n.data;
    } else if ((n as Element).tagName === "BR" && !text.endsWith("\n")) text += "\n";
  }
  return { text, pieces };
}

export function rangeOf({ pieces }: LayerText, start: number, end: number): Range | null {
  if (end <= start) return null;
  // 空的一段和下一段起点相同：取后面那段
  const a = pieces.filter((p) => p.at <= start).pop();
  const z = pieces.filter((p) => p.at < end).pop();
  if (!a || !z) return null;
  const r = document.createRange();
  r.setStart(a.node, Math.min(start - a.at, a.node.length));
  r.setEnd(z.node, Math.min(end - z.at, z.node.length));
  return r;
}

/** 选区落在这一页上的部分；一个字都没有时返回 null */
export function selectedPart(layer: Element, { pieces }: LayerText, range: Range): [number, number] | null {
  if (!range.intersectsNode(layer)) return null;
  let start = -1;
  let end = -1;
  for (const { node, at } of pieces) {
    if (!node.length || !range.intersectsNode(node)) continue;
    const a = node === range.startContainer ? range.startOffset : 0;
    const z = node === range.endContainer ? range.endOffset : node.length;
    if (a >= z) continue;
    if (start < 0) start = at + a;
    end = at + z;
  }
  return start < 0 ? null : [start, end];
}
