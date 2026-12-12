/** 要不要省掉动画：设置 › 外观「减少动画」打开，或者 Windows 里关了动画效果 */
export function motionReduced(): boolean {
  return document.documentElement.dataset.motion === "reduce" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
