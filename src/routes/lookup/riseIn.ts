// 按 Enter（或点链接、划词）确定查一个词后，结果依次浮上来。
// 只动眼前看得到的几块，用 opacity / transform，不引起重新排版；搜索框那一行不动。

import { motionReduced } from "../../theme/motion";

const RISE_MS = 260;
const STEP_MS = 40;
/** 后面的不再往后拖，整段动画不超过半秒 */
const MAX_STEPS = 6;

function blocks(root: HTMLElement): HTMLElement[] {
  return Array.from(root.children as HTMLCollectionOf<HTMLElement>).flatMap((el) => {
    if (el.hasAttribute("data-no-rise")) return [];
    // 卡片墙的外层用 transform 定位，动里面的卡片
    const walled = Array.from(el.querySelectorAll<HTMLElement>("[data-wall-key] > *"));
    return walled.length > 0 ? walled : [el];
  });
}

export function riseIn(root: HTMLElement): void {
  if (motionReduced()) return;
  blocks(root)
    .map((el) => ({ el, r: el.getBoundingClientRect() }))
    .filter(({ r }) => r.height > 0 && r.bottom > 0 && r.top < window.innerHeight)
    .sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)
    .forEach(({ el }, i) => {
      el.animate(
        [
          { opacity: 0, transform: "translateY(14px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: RISE_MS, delay: Math.min(i, MAX_STEPS) * STEP_MS, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)", fill: "backwards" },
      );
    });
}
