// 沙盒 iframe 里跑的小脚本：带脚本的词典词条在 iframe 里渲染（见 FrameBody），词典自己的 JS 在那里执行。
//
// 这个函数会被 `frameRuntime.toString()` 原样塞进 iframe，**不能引用函数外面的任何东西**
// （import、模块里的常量、tr() 都不行），用到的对比度修正由参数 kitFn 传进来。
//
// 和外面只通过 postMessage 通信：报高度、点了词典内链 / 外链 / 页内锚点、在释义里取词。

import type { contrastKit, RGB } from "./contrast";

export interface FrameOpts {
  /** 窗口内查词的触发方式（设置 › 取词） */
  trigger: "dblclick" | "click" | "drag" | "off";
  panel: RGB | null;
  raised: RGB | null;
  dark: boolean;
  /** lens 协议根地址（如 http://lens.localhost/），探测协议是否已通 */
  base: string;
  /** 软件自带字体的 @font-face（地址走 lens 协议） */
  fontCss?: string;
}

export type FrameMessage =
  | { lensFrame: true; type: "height"; height: number }
  | { lensFrame: true; type: "entry"; word: string }
  | { lensFrame: true; type: "external"; url: string }
  /** 网络图片、音频、视频没加载出来 */
  | { lensFrame: true; type: "neterror"; sound: boolean }
  /** 发音开始出声，带录音长度（秒） */
  | { lensFrame: true; type: "sounded"; seconds: number }
  | { lensFrame: true; type: "scroll"; top: number }
  | { lensFrame: true; type: "lookup"; text: string; phrase: boolean; paragraph: string | null; sel16: [number, number] | null };

export function frameRuntime(kitFn: typeof contrastKit, o: FrameOpts): void {
  const post = (m: Record<string, unknown>) => parent.postMessage({ lensFrame: true, ...m }, "*");

  // ---- 高度：iframe 不滚动，高度跟着内容走 ----
  let last = -1;
  const report = () => {
    const b = document.body;
    // 视频全屏时版面是整个屏幕的，不算数；退出后再量
    if (!b || document.fullscreenElement) return;
    const cs = getComputedStyle(b);
    const br = b.getBoundingClientRect();
    let h = Math.ceil(br.height + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0));
    // 词典里绝对定位等内容可能伸出 body：按看得见的元素最低处算。
    // 不用 scrollHeight：清浮动用的隐形「.」（vocabulary.com 的 .buttons:after）也会撑大它，卡片底下多出空白
    let bottom = br.bottom;
    for (const e of Array.from(b.getElementsByTagName("*"))) {
      const r = e.getBoundingClientRect();
      if (r.height === 0 || r.bottom <= bottom + 0.5) continue;
      if (getComputedStyle(e).visibility === "hidden") continue;
      let clipped = false;
      for (let p = e.parentElement; p && p !== b; p = p.parentElement) {
        if (getComputedStyle(p).overflowY !== "visible") {
          clipped = true;
          break;
        }
      }
      if (!clipped) bottom = r.bottom;
    }
    h = Math.max(h, Math.ceil(bottom - br.top + (parseFloat(cs.marginTop) || 0)));
    if (h !== last) {
      last = h;
      post({ type: "height", height: h });
    }
  };

  // ---- 样式加载完：修正对比度，再显示 ----
  let shown = false;
  const show = () => {
    if (shown) return;
    shown = true;
    if (o.panel && o.raised) {
      try {
        kitFn().adjustContrast(document.body, { panel: o.panel, raised: o.raised, dark: o.dark });
      } catch {
        // 修不了就按词典原样显示
      }
    }
    document.getElementById("lens-hide")?.remove();
    report();
  };
  setTimeout(show, 4000);
  let observed = false;
  addEventListener("DOMContentLoaded", () => {
    if (observed) return;
    observed = true;
    new ResizeObserver(report).observe(document.body);
    // 词典脚本改了内容、字体或图片加载完，body 尺寸不一定变（内容伸在 body 外），也要重新量
    let queued = false;
    const later = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        report();
      });
    };
    new MutationObserver(later).observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
    addEventListener("load", later);
    document.addEventListener("fullscreenchange", later);
    document.fonts?.addEventListener?.("loadingdone", later);
    report();
    void boot();
  });

  // ---- 词典的 CSS / 图片 / 脚本：等 lens 协议在这个 iframe 里能用了再加载 ----
  // WebView2 刚建好的沙盒 iframe 里，最初一小段时间发出的 lens:// 请求不会交给 Lens 处理（直接失败），
  // 所以 FrameBody 把这些资源都改成了 data-lens-*，这里先探测协议通了，再按原顺序恢复。
  async function ready(): Promise<void> {
    const until = Date.now() + 3000;
    while (Date.now() < until) {
      // 能拿到响应（哪怕 404）就说明请求到了 Lens：别的服务器不会带 Access-Control-Allow-Origin
      const ok = await fetch(`${o.base}res/~probe`, { cache: "no-store" }).then(
        () => true,
        () => false,
      );
      if (ok) return;
      await new Promise((r) => setTimeout(r, 30));
    }
  }

  function loaded(el: HTMLElement): Promise<void> {
    return new Promise((r) => {
      el.addEventListener("load", () => r(), { once: true });
      el.addEventListener("error", () => r(), { once: true });
      setTimeout(r, 3000);
    });
  }

  function sized(): Promise<void> {
    return new Promise((r) => {
      const wide = () => document.documentElement.clientWidth > 0;
      if (wide()) return r();
      const done = () => {
        if (!wide()) return;
        removeEventListener("resize", done);
        r();
      };
      addEventListener("resize", done);
      setTimeout(() => {
        removeEventListener("resize", done);
        r();
      }, 3000);
    });
  }

  async function boot(): Promise<void> {
    await ready();
    if (o.fontCss) {
      const faces = document.createElement("style");
      faces.textContent = o.fontCss;
      document.head.prepend(faces);
    }
    const sheets: Promise<void>[] = [];
    document.querySelectorAll<HTMLLinkElement>("link[data-lens-href]").forEach((l) => {
      sheets.push(loaded(l));
      l.href = l.getAttribute("data-lens-href") ?? "";
      l.removeAttribute("data-lens-href");
    });
    document.querySelectorAll<HTMLStyleElement>("style[data-lens-media]").forEach((s) => {
      s.media = s.getAttribute("data-lens-media") ?? "";
      s.removeAttribute("data-lens-media");
    });
    document.querySelectorAll<HTMLElement>("[data-lens-style]").forEach((e) => {
      e.setAttribute("style", e.getAttribute("data-lens-style") ?? "");
      e.removeAttribute("data-lens-style");
    });
    for (const attr of ["srcset", "src", "poster"]) {
      document.querySelectorAll<HTMLElement>(`[data-lens-${attr}]:not(script)`).forEach((e) => {
        e.setAttribute(attr, e.getAttribute(`data-lens-${attr}`) ?? "");
        e.removeAttribute(`data-lens-${attr}`);
      });
    }
    document.querySelectorAll("audio, video").forEach((m) => (m as HTMLMediaElement).load());
    await Promise.all(sheets);
    // 词典脚本常按当时的版面量宽度再写死（COCA 的 .pos）：iframe 还没排版、宽度为 0 时量出来是 0，
    // 之后宽度回来了也不会重量，所以等 iframe 有了宽度再执行
    await sized();
    // 脚本按原顺序一个个执行（外部脚本等它加载完再执行下一个）
    for (const old of Array.from(document.querySelectorAll<HTMLScriptElement>('script[type="text/x-lens-defer"]'))) {
      const s = document.createElement("script");
      for (const a of Array.from(old.attributes)) {
        if (a.name === "type" || a.name.startsWith("data-lens-")) continue;
        s.setAttribute(a.name, a.value);
      }
      const type = old.getAttribute("data-lens-type");
      if (type) s.type = type;
      const src = old.getAttribute("data-lens-src");
      if (src) {
        s.src = src;
        const done = loaded(s);
        old.replaceWith(s);
        await done;
      } else {
        s.text = old.text;
        old.replaceWith(s);
      }
    }
    // 词典脚本常等 DOMContentLoaded / load 才动手：真的那两次已经过去了，补发一次
    document.dispatchEvent(new Event("DOMContentLoaded", { bubbles: true }));
    dispatchEvent(new Event("load"));
    // 等脚本改完版面（jQuery 的 ready 回调是异步的）
    await new Promise((r) => setTimeout(r, 50));
    show();
  }

  const remote = (u: string | null) => !!u && /^https?:/i.test(u) && !u.startsWith(o.base);

  // 词典里缺的图片（发音小喇叭等）不显示破图标
  document.addEventListener(
    "error",
    (e) => {
      const t = e.target as HTMLElement | null;
      if (t && /^(IMG|VIDEO|AUDIO|SOURCE)$/.test(t.tagName) && remote(t.getAttribute("src"))) post({ type: "neterror", sound: false });
      if (!t || t.tagName !== "IMG") return;
      // 高清图缺了先退回普通图
      if (t.hasAttribute("srcset")) t.removeAttribute("srcset");
      else t.style.display = "none";
    },
    true,
  );

  // ---- 链接：词典自己的点击处理先跑（冒泡到 document 最后才到这里） ----
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a");
    if (!a) return;
    const href = a.getAttribute("href") ?? "";
    if (a.hasAttribute("data-sound")) {
      e.preventDefault();
      const url = a.getAttribute("data-sound");
      const audio = new Audio(url ?? "");
      audio.addEventListener("playing", () => post({ type: "sounded", seconds: audio.duration }), { once: true });
      audio.play().catch(() => remote(url) && post({ type: "neterror", sound: true }));
    } else if (a.hasAttribute("data-entry")) {
      e.preventDefault();
      const word = a.getAttribute("data-entry") ?? "";
      if (word) post({ type: "entry", word });
    } else if (a.hasAttribute("data-external")) {
      e.preventDefault();
      post({ type: "external", url: href });
    } else if (href.startsWith("#")) {
      e.preventDefault();
      const id = decodeURIComponent(href.slice(1));
      if (!id) return;
      const t = document.getElementById(id) ?? document.querySelector(`[name="${CSS.escape(id)}"]`);
      if (t) post({ type: "scroll", top: t.getBoundingClientRect().top + scrollY });
    } else if (!/^\s*javascript:/i.test(href)) {
      // 其他地址不在 iframe 里跳转
      e.preventDefault();
    }
  });

  // ---- 窗口内查词：在 iframe 里取词和所在段落，交给外面查 ----
  if (o.trigger === "off") return;
  const SKIP = "a, button, input, textarea, select, label, summary, [contenteditable], [data-sound], [role=button], [onclick]";
  const WORD_CHAR = /[A-Za-zÀ-ɏ'’-]/;

  const paragraphOf = (range: Range): { paragraph: string; sel16: [number, number] } | null => {
    let el: Element | null = range.startContainer instanceof Element ? range.startContainer : range.startContainer.parentElement;
    while (el && el.parentElement && /^inline/.test(getComputedStyle(el).display)) el = el.parentElement;
    if (!el) return null;
    const before = document.createRange();
    before.setStart(el, 0);
    before.setEnd(range.startContainer, range.startOffset);
    const start = before.toString().length;
    const paragraph = el.textContent ?? "";
    const end = start + range.toString().length;
    if (end > paragraph.length || paragraph.length > 2000) return null;
    return { paragraph, sel16: [start, end] };
  };

  const send = (range: Range, text: string, phrase: boolean) => {
    const p = paragraphOf(range);
    post({ type: "lookup", text, phrase, paragraph: p ? p.paragraph : null, sel16: p ? p.sel16 : null });
  };

  const skipped = (e: Event) => !!(e.target as Element | null)?.closest?.(SKIP);

  const fromSelection = (phrase: boolean) =>
    setTimeout(() => {
      const sel = getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return;
      send(sel.getRangeAt(0), sel.toString(), phrase);
    }, 0);

  if (o.trigger === "dblclick") {
    document.addEventListener("dblclick", (e) => {
      if (e.button === 0 && !skipped(e)) fromSelection(false);
    });
  } else if (o.trigger === "drag") {
    document.addEventListener("mouseup", (e) => {
      if (e.button === 0 && e.detail <= 1 && !skipped(e)) fromSelection(true);
    });
  } else {
    document.addEventListener("click", (e) => {
      if (e.button !== 0 || e.detail > 1 || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || skipped(e)) return;
      const sel = getSelection();
      if (sel && !sel.isCollapsed) return;
      const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
      const pos = d.caretPositionFromPoint?.(e.clientX, e.clientY);
      if (!pos || pos.offsetNode.nodeType !== Node.TEXT_NODE) return;
      const text = pos.offsetNode.textContent ?? "";
      let a = pos.offset;
      let b = pos.offset;
      while (a > 0 && WORD_CHAR.test(text[a - 1])) a--;
      while (b < text.length && WORD_CHAR.test(text[b])) b++;
      while (a < b && /['’-]/.test(text[a])) a++;
      while (b > a && /['’-]/.test(text[b - 1])) b--;
      if (a === b) return;
      const r = document.createRange();
      r.setStart(pos.offsetNode, a);
      r.setEnd(pos.offsetNode, b);
      const rect = r.getBoundingClientRect();
      if (e.clientX < rect.left - 2 || e.clientX > rect.right + 2 || e.clientY < rect.top - 2 || e.clientY > rect.bottom + 2) return;
      send(r, r.toString(), false);
    });
  }
}
