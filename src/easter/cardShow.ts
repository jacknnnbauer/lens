// 彩蛋：查词结果有 3 张以上词典卡片时，连按 5 次 Enter 或连点 5 次空白处，屏幕上的卡片随机来一段动画：
// 翻牌（依次翻一圈，背面露出词典名）、波浪（依次弹起落下）、扇形（收成一摞 → 摊成一把牌 → 一张张发回）。
// 纯视觉：不改顺序、内容和滚动位置；动画中按键、点击、滚动立刻还原。系统「减少动画」时只轻轻跳一下。

export type ShowKind = "flip" | "wave" | "fan";
const KINDS: ShowKind[] = ["flip", "wave", "fan"];

/** 连击计数：windowMs 内第 count 次 hit 返回 true（然后重新计数） */
export function burstCounter(count: number, windowMs: number) {
  let hits: number[] = [];
  return {
    hit(now: number): boolean {
      hits = hits.filter((t) => now - t < windowMs);
      hits.push(now);
      if (hits.length < count) return false;
      hits = [];
      return true;
    },
    reset() {
      hits = [];
    },
  };
}

/** 随机挑一种，不和上一次相同 */
export function pickShow(last: ShowKind | null, random: () => number = Math.random): ShowKind {
  const pool = KINDS.filter((k) => k !== last);
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))];
}

/** 扇形里每张牌的角度（度）：左右对称，整把不超过 70 度、相邻不超过 12 度 */
export function fanAngles(n: number): number[] {
  if (n <= 1) return [0];
  const step = Math.min(12, 70 / (n - 1));
  return Array.from({ length: n }, (_, i) => Math.round((i - (n - 1) / 2) * step * 10) / 10);
}

/** 主滚动区上边界（下面才是卡片能露出来的地方；上面是标题栏） */
function viewTop(): number {
  return document.getElementById("lens-scroll")?.getBoundingClientRect().top ?? 0;
}

/** 卡片是否在滚动区可见范围内 */
function visible(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom > viewTop() + 8 && r.top < window.innerHeight && r.width > 0;
}

const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

let running: (() => void) | null = null;
let last: ShowKind | null = null;

/** 播一段动画；正在播时不重复开始。返回播的是哪种（没播返回 null） */
export function playCardShow(cards: HTMLElement[], kind: ShowKind = pickShow(last)): ShowKind | null {
  if (running) return null;
  const shown = cards.filter(visible);
  if (shown.length === 0) return null;
  last = kind;

  const anims: Animation[] = [];
  const cleanups: Array<() => void> = [];
  // 替身：把卡片从 y0 起 h 高的一截复制成固定定位的小卡片来动，原卡片暂时隐藏。
  // 词典卡片可能有上万像素高，直接变形这么大的元素浏览器会画错；替身只有露出的那一截，也不会挤动布局
  // 舞台：只覆盖滚动区（标题栏下面），替身转出去的部分裁掉，不会盖住标题栏
  let stage: HTMLElement | null = null;
  const stageTop = viewTop();
  const getStage = () => {
    if (stage) return stage;
    stage = document.createElement("div");
    stage.setAttribute("aria-hidden", "true");
    Object.assign(stage.style, { position: "fixed", left: "0", right: "0", bottom: "0", top: `${stageTop}px`, overflow: "hidden", pointerEvents: "none", zIndex: "900" });
    document.body.appendChild(stage);
    const s = stage;
    cleanups.push(() => s.remove());
    return s;
  };
  const ghost = (el: HTMLElement, y0: number, h: number, z: number): HTMLElement => {
    const r = el.getBoundingClientRect();
    const box = document.createElement("div");
    box.setAttribute("aria-hidden", "true");
    Object.assign(box.style, {
      position: "absolute",
      left: `${r.left}px`,
      top: `${r.top + y0 - stageTop}px`,
      width: `${r.width}px`,
      height: `${h}px`,
      overflow: "hidden",
      borderRadius: getComputedStyle(el).borderRadius,
      zIndex: String(z),
      pointerEvents: "none",
    });
    const copy = el.cloneNode(true) as HTMLElement;
    // 词条正文画在 shadow DOM 里，cloneNode 带不过去：按同样的顺序逐个补上
    const from = [el, ...el.querySelectorAll<HTMLElement>("*")];
    const to = [copy, ...copy.querySelectorAll<HTMLElement>("*")];
    from.forEach((o, k) => {
      const root = o.shadowRoot;
      const c = to[k];
      if (!root || !c || c.shadowRoot) return;
      const sr = c.attachShadow({ mode: "open" });
      sr.innerHTML = root.innerHTML;
      sr.adoptedStyleSheets = root.adoptedStyleSheets;
    });
    copy.removeAttribute("id");
    copy.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
    Object.assign(copy.style, { margin: "0", width: `${r.width}px`, position: "relative", top: `${-y0}px` });
    box.appendChild(copy);
    getStage().appendChild(box);
    const prev = el.style.visibility;
    el.style.visibility = "hidden";
    cleanups.push(() => {
      box.remove();
      el.style.visibility = prev;
    });
    return box;
  };

  if (reduced()) {
    for (const el of shown) anims.push(el.animate([{ transform: "none" }, { transform: "translateY(-4px)" }, { transform: "none" }], { duration: 300, easing: "ease-out" }));
  } else if (kind === "wave") {
    shown.forEach((el, i) => {
      anims.push(
        el.animate([{ transform: "none" }, { transform: "translateY(-22px) rotate(-0.6deg)", offset: 0.4 }, { transform: "translateY(3px)", offset: 0.75 }, { transform: "none" }], {
          duration: 560,
          delay: i * 90,
          easing: "ease-in-out",
        }),
      );
    });
  } else if (kind === "flip") {
    shown.forEach((el, i) => {
      // 只翻滚动区里露出来的那一截（上面被标题栏挡住的部分不算）
      const r = el.getBoundingClientRect();
      const top = viewTop();
      const y0 = Math.max(0, top - r.top);
      const box = ghost(el, y0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, top), 900 + i);
      // 背面：词典名。卡片转过去时文字是反的，这层再水平翻一次摆正
      const back = document.createElement("div");
      back.setAttribute("aria-hidden", "true");
      back.textContent = el.querySelector("[data-ui=card-name]")?.textContent ?? "";
      Object.assign(back.style, {
        position: "absolute",
        inset: "0",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "16px",
        borderRadius: "inherit",
        background: "var(--accent)",
        color: "var(--accent-ink, #fff)",
        font: "600 20px var(--font-display, inherit)",
        textAlign: "center",
        transform: "scaleX(-1)",
        opacity: "0",
        pointerEvents: "none",
        zIndex: "10",
      });
      box.appendChild(back);
      const timing = { duration: 900, delay: i * 110, easing: "ease-in-out", fill: "both" as const };
      anims.push(box.animate([{ transform: "perspective(1400px) rotateY(0)" }, { transform: "perspective(1400px) rotateY(360deg)" }], timing));
      anims.push(back.animate([{ opacity: 0 }, { opacity: 0, offset: 0.25 }, { opacity: 1, offset: 0.26 }, { opacity: 1, offset: 0.74 }, { opacity: 0, offset: 0.75 }, { opacity: 0 }], timing));
    });
  } else {
    // 扇形：每张牌底边中点飞到窗口中下方同一点，缩小后按角度摊开
    const angles = fanAngles(shown.length);
    const cx = window.innerWidth / 2;
    const cy = window.innerHeight * 0.62;
    const GATHER = 550;
    const SPREAD = 450;
    const HOLD = 1200;
    const BACK = 450;
    const STAGGER = 80;
    shown.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      // 长卡片只取顶上一截，裁成扑克牌比例（词典名在顶上），再按宽度缩小
      const h = Math.min(r.height, r.width * 1.4);
      const box = ghost(el, 0, h, 900 + i);
      const s = Math.min(0.55, 300 / r.width, 360 / h);
      const dx = cx - (r.left + r.width / 2);
      const dy = cy - (r.top + h);
      const at = (rot: number) => `translate(${dx}px, ${dy}px) rotate(${rot}deg) scale(${s})`;
      const back = GATHER + SPREAD + HOLD + i * STAGGER;
      const total = back + BACK;
      box.style.transformOrigin = "50% 100%";
      box.style.boxShadow = "0 10px 30px color-mix(in srgb, var(--text) 18%, transparent)";
      anims.push(
        box.animate(
          [
            { transform: "none", offset: 0 },
            { transform: at(0), offset: GATHER / total, easing: "ease-in-out" },
            { transform: at(angles[i]), offset: (GATHER + SPREAD) / total },
            { transform: at(angles[i]), offset: back / total, easing: "cubic-bezier(.3,1.4,.6,1)" },
            { transform: "none", offset: 1 },
          ],
          { duration: total, easing: "linear" },
        ),
      );
    });
  }

  const stop = () => {
    for (const a of anims) a.cancel();
    for (const c of cleanups.reverse()) c();
    window.removeEventListener("keydown", stop, true);
    window.removeEventListener("pointerdown", stop, true);
    window.removeEventListener("wheel", stop, true);
    running = null;
  };
  running = stop;
  // 播完自己收尾；中途按键、点击、滚动立刻还原
  void Promise.all(anims.map((a) => a.finished)).then(stop, () => undefined);
  window.addEventListener("keydown", stop, true);
  window.addEventListener("pointerdown", stop, true);
  window.addEventListener("wheel", stop, true);
  return kind;
}

/** 立即结束正在播的动画并还原（页面卸载时用） */
export function stopCardShow(): void {
  running?.();
}
