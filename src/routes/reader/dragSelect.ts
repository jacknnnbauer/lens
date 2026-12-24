// 翻页时拖着选字：正文只露出一屏，前后各页其实就排在两边。鼠标一离开这几行字，浏览器会把后面整章都选上，
// 这里改成按离得最近的词算。

export interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** 到第 at 个词为止：after = 连它一起；否则停在它前面 */
export interface Near {
  at: number;
  after: boolean;
}

/** words：露着的词，按先后；columns：这一屏每一栏的左右边 */
export function wordNear(words: Box[], columns: [number, number][], x: number, y: number): Near | null {
  if (words.length === 0 || columns.length === 0) return null;
  const off = ([l, r]: [number, number]) => Math.max(l - x, x - r, 0);
  const [l, r] = columns.reduce((a, b) => (off(b) < off(a) ? b : a));
  let first = -1;
  let last = -1;
  words.forEach((w, i) => {
    if (w.left < l - 2 || w.left > r) return;
    if (first < 0) first = i;
    if (w.bottom <= y || (w.top <= y && (w.left + w.right) / 2 <= x)) last = i;
  });
  if (first < 0) return { at: words.length - 1, after: true };
  return last < 0 ? { at: first, after: false } : { at: last, after: true };
}

/** 选区的一头：词的前面，或后面（带上紧跟着的标点） */
function caret(word: Element, after: boolean): [Node, number] {
  if (!after) return [word, 0];
  const next = word.nextSibling;
  return next instanceof Text ? [next, /^\S*/.exec(next.data)![0].length] : [word, word.childNodes.length];
}

/** text：正文；area：书页连同两边的空白；near：离这一点最近的词（滚动读法给不出来，照浏览器原来的） */
export function mendDrag(text: HTMLElement, area: HTMLElement, near: (x: number, y: number) => { word: Element; after: boolean } | null): () => void {
  const over = (t: EventTarget | null) => t instanceof Node && t !== text && text.contains(t);
  const under = (e: MouseEvent): [Node, number] | null => {
    const r = document.caretRangeFromPoint(e.clientX, e.clientY);
    return r && text.contains(r.startContainer) ? [r.startContainer, r.startOffset] : null;
  };
  const caretAt = (x: number, y: number) => {
    const n = near(x, y);
    return n && caret(n.word, n.after);
  };
  let press: MouseEvent | null = null;
  let active = false;
  /** 按下的地方。自己记着：鼠标离开这几行字以后，浏览器会把选区的起点也挪走 */
  let from: [Node, number] | null = null;
  /** 这一次拖动离开过这几行字 */
  let strayed = false;
  let frame = 0;

  const mend = (e: MouseEvent) => {
    const sel = window.getSelection();
    const to = over(e.target) ? under(e) : caretAt(e.clientX, e.clientY);
    if (sel && from && to) sel.setBaseAndExtent(from[0], from[1], to[0], to[1]);
  };
  const down = (e: MouseEvent) => {
    // 双击、三击按词、按段选，不去动它
    press = e.button === 0 && e.detail <= 1 && e.target instanceof Node && area.contains(e.target) ? e : null;
    active = false;
  };
  const begin = () => {
    if (!press) return;
    active = true;
    strayed = !over(press.target);
    from = strayed ? caretAt(press.clientX, press.clientY) : under(press);
  };
  const move = (e: MouseEvent) => {
    if (!active || !(e.buttons & 1)) return;
    strayed ||= !over(e.target);
    if (!strayed) return;
    // 等浏览器自己选完再改，赶在画出来之前
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => mend(e));
  };
  const up = (e: MouseEvent) => {
    cancelAnimationFrame(frame);
    strayed ||= !over(e.target);
    if (active && strayed && !window.getSelection()?.isCollapsed) mend(e);
    active = false;
    press = null;
  };
  document.addEventListener("mousedown", down, true);
  document.addEventListener("selectstart", begin, true);
  window.addEventListener("mousemove", move, true);
  window.addEventListener("mouseup", up, true);
  return () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("mousedown", down, true);
    document.removeEventListener("selectstart", begin, true);
    window.removeEventListener("mousemove", move, true);
    window.removeEventListener("mouseup", up, true);
  };
}
