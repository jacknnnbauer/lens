// 从正文里拖着选字，在正文外面（两边空白、翻页的边缘）松手：正文自己收不到这次松手，在这里补上。

/** 选到了正文里的字、又在正文外面松手时叫一声 */
export function onReleaseOutside(text: HTMLElement, cb: (e: MouseEvent) => void): () => void {
  let selecting = false;
  const start = () => {
    selecting = true;
  };
  const up = (e: MouseEvent) => {
    if (!selecting) return;
    selecting = false;
    if (e.target instanceof Node && text.contains(e.target)) return;
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount > 0 && sel.getRangeAt(0).intersectsNode(text)) cb(e);
  };
  document.addEventListener("selectstart", start, true);
  window.addEventListener("mouseup", up, true);
  return () => {
    document.removeEventListener("selectstart", start, true);
    window.removeEventListener("mouseup", up, true);
  };
}
