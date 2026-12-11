// 在排好的正文里找一句话（书库例句跳回书里时用）：空白按一个空格比较，句子跨 <em> 等标签也能找到。
// 例句两端截短时加的「…」不算在内。

/** 返回这段文字在 root 里的 Range；找不到为 null */
export function findText(root: HTMLElement, text: string): Range | null {
  const needle = text
    .replace(/^[\s…]+|[\s…]+$/g, "")
    .replace(/\s+/g, " ");
  if (!needle) return null;
  // 把正文压成一行，记下每个字符来自哪个文本节点的哪个位置
  const flat: string[] = [];
  const at: Array<[Text, number]> = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const data = n.data;
    for (let i = 0; i < data.length; i++) {
      const c = /\s/.test(data[i]) ? " " : data[i];
      if (c === " " && flat[flat.length - 1] === " ") continue;
      flat.push(c);
      at.push([n, i]);
    }
  }
  const start = flat.join("").indexOf(needle);
  if (start < 0) return null;
  const [sn, so] = at[start];
  const [en, eo] = at[start + needle.length - 1];
  const r = document.createRange();
  r.setStart(sn, so);
  r.setEnd(en, eo + 1);
  return r;
}
