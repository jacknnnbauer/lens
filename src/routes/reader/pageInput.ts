// 按键和滚轮 → 翻页。

export type PageAction = "next" | "prev" | "start" | "end";

const KEYS: Record<string, PageAction> = {
  ArrowRight: "next",
  ArrowLeft: "prev",
  PageDown: "next",
  PageUp: "prev",
  Home: "start",
  End: "end",
};

/** 这次按键是不是要翻页：带修饰键、正在输入、开着对话框时都不是 */
export function pageKey(e: KeyboardEvent): PageAction | null {
  if (e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return null;
  const action = e.key === " " ? (e.shiftKey ? "prev" : "next") : e.shiftKey ? null : (KEYS[e.key] ?? null);
  if (!action) return null;
  const el = e.target instanceof Element ? e.target : null;
  // 全书进度条例外：一格还不到一页，按方向键仍是翻页
  if (!el?.matches("[data-seek]") && el?.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return null;
  if (e.key === " " && el?.closest("button, a, summary")) return null;
  if (document.querySelector("dialog[open]")) return null;
  return action;
}

/** 用鼠标点过的按钮不留焦点，否则接着按空格又是点它，不是翻页。键盘按的、词旁卡片里的不动 */
export function releaseButton(e: MouseEvent) {
  const b = e.detail > 0 && e.target instanceof Element ? e.target.closest("button") : null;
  if (b && b === document.activeElement && !b.closest("[data-word-card]")) b.blur();
}

export interface WheelState {
  /** 触控板这一下已经划了多少 */
  sum: number;
  last: number;
  turnedAt: number;
  /** 这一下已经翻过了，等手停下来 */
  locked: boolean;
}

/** 鼠标滚轮一格 */
export const NOTCH = 100;
const NOTCH_GAP_MS = 120;
/** 触控板划过这么多翻一页 */
const SWIPE = 60;
/** 停这么久算手离开了触控板 */
const IDLE_MS = 160;

/** 滚动了 dy：要不要翻页（1 往后，-1 往前，0 不翻）。s 会被改 */
export function wheelTurn(s: WheelState, dy: number, now: number): 0 | 1 | -1 {
  if (now - s.last > IDLE_MS) {
    s.sum = 0;
    s.locked = false;
  }
  s.last = now;
  const dir = dy > 0 ? 1 : -1;
  if (dy === 0 || s.locked) return 0;
  // 鼠标一格翻一页；触控板划得快时一次也可能这么多，但它总是从小的数开始的
  if (Math.abs(dy) >= NOTCH && s.sum === 0) {
    if (now - s.turnedAt < NOTCH_GAP_MS) return 0;
    s.turnedAt = now;
    return dir;
  }
  s.sum = Math.sign(s.sum) === -dir ? dy : s.sum + dy;
  if (Math.abs(s.sum) < SWIPE) return 0;
  s.locked = true;
  s.turnedAt = now;
  return dir;
}
