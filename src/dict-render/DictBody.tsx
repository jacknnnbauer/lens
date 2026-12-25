// 在 Shadow DOM 里渲染已清洗的词典正文：词典 CSS 只作用于自己的卡片，不污染界面，也不被界面样式影响。
// 链接点击在宿主侧统一处理。带脚本的词条改由 FrameBody 放进沙盒 iframe，脚本在那里执行。

import { openUrl } from "@tauri-apps/plugin-opener";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useAppliedTheme } from "../theme/useApplyTheme";
import { adjustContrast, parseColor, type RGB } from "./contrast";
import styles from "./DictBody.module.css";
import { isLensUrl, lensUrl } from "./lensUrl";
import { allowRemote, blockedHosts, setRemoteAllowed, useRemoteAllowed } from "./remote";
import { playSound } from "./sound";
import { scopeCss } from "./scopeCss";
import { FrameBody } from "./FrameBody";
import { useSettings } from "../stores/settings";
import { tr } from "../i18n";

// 主题变量穿透 Shadow 边界继承；词典自带 CSS 写在后面，可以覆盖这里的默认值
// 滚动条照抄界面的细滚动条（base.css）：全局样式进不了 Shadow DOM 和 iframe，词典里自带的滚动区域会显示系统的粗滚动条
// :host 用 flow-root：有的词典把整个词条包在 float:left 的容器里（如美国传统词典的 #results），
// 普通 block 会塌成 0 高，卡片底边距失效、内容压到边框上
// * 限宽：词典 CSS 常按 GoldenDict 的宽窗口写死宽度（如 width: 48em），卡片比它窄、字号又大，
// 会撑出卡片右边；只限 max-width，词典想要更宽可以自己写 max-width 覆盖（通配符优先级为 0）
export const BASE_CSS = `
:host { display: flow-root; color: var(--text); font-family: var(--font-gloss); font-size: var(--gloss-size, 17px);
  line-height: 1.65; overflow-wrap: anywhere; }
* { max-width: 100%; }
.lens-plain { white-space: pre-wrap; }
img { height: auto; }
a { color: var(--accent); }
a[data-sound], a[data-entry] { cursor: pointer; }
::-webkit-scrollbar { width: 10px; height: 10px; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent; }
::-webkit-scrollbar-thumb { border: 3px solid transparent; border-radius: 10px; background: var(--scrollbar) padding-box; }
::-webkit-scrollbar-thumb:hover { border-width: 2px; background: var(--scrollbar-hover) padding-box; }
::-webkit-scrollbar-button { display: none; }
`;

interface Props {
  html: string;
  onEntry: (word: string) => void;
  /** 标在宿主元素上（data-dict-body），复制 HTML 时据此找到已渲染的正文 */
  dictId?: string;
  /** 词条带脚本时保留脚本的版本（prepareEntry 的 frame）：设置允许时放进沙盒 iframe 渲染 */
  frame?: string;
}

/** 词典样式表最多等这么久，超时也照常显示 */
const STYLESHEET_WAIT_MS = 1500;

function waitForLink(l: HTMLLinkElement): Promise<void> {
  return new Promise<void>((resolve) => {
    if (l.sheet) return resolve();
    l.addEventListener("load", () => resolve(), { once: true });
    l.addEventListener("error", () => resolve(), { once: true });
    setTimeout(resolve, STYLESHEET_WAIT_MS);
  });
}

/** 词典样式表原文，按地址缓存（同一部词典的每张卡片都引用同一份） */
const cssText = new Map<string, Promise<string | null>>();

function fetchCss(href: string): Promise<string | null> {
  let p = cssText.get(href);
  if (!p) {
    p = Promise.race([
      fetch(href).then((r) => (r.ok ? r.text() : null)),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), STYLESHEET_WAIT_MS)),
    ]).catch(() => null);
    cssText.set(href, p);
    // 失败的不缓存，下次再试
    void p.then((t) => t === null && cssText.delete(href));
  }
  return p;
}

/** 词典里的 @font-face 注册到页面外层（Shadow DOM 里声明的不生效），同一条只注册一次 */
const registeredFonts = new Set<string>();

function registerFonts(fonts: string[]) {
  const fresh = fonts.filter((f) => !registeredFonts.has(f));
  if (fresh.length === 0) return;
  for (const f of fresh) registeredFonts.add(f);
  let sheet = document.getElementById("lens-dict-fonts");
  if (!sheet) {
    sheet = document.createElement("style");
    sheet.id = "lens-dict-fonts";
    document.head.append(sheet);
  }
  sheet.textContent += `${fresh.join("\n")}\n`;
}

/**
 * 把词典样式改写成能在 Shadow DOM 里生效的样子（见 scopeCss）：
 * <link> 取回原文改写后换成 <style>；词条里内联的 <style> 就地改写。取不到原文的 <link> 原样留着。
 */
function applyDictStyles(root: ShadowRoot, dictId: string | undefined): Promise<void> {
  const dictBase = dictId ? lensUrl(dictId, "") : location.href;
  const styles = Array.from(root.querySelectorAll("style")).slice(1);
  for (const st of styles) {
    const { css, fonts } = scopeCss(st.textContent ?? "", dictBase, dictBase);
    st.textContent = css;
    registerFonts(fonts);
  }
  const links = Array.from(root.querySelectorAll("link"));
  return Promise.all(
    links.map(async (l) => {
      const href = l.href;
      const text = href ? await fetchCss(href) : null;
      if (text === null || !l.isConnected) return waitForLink(l);
      const { css, fonts } = scopeCss(text, href, dictBase);
      registerFonts(fonts);
      const st = document.createElement("style");
      st.textContent = css;
      l.replaceWith(st);
    }),
  ).then(() => undefined);
}

function cssVarColor(el: Element, name: string): RGB | null {
  return parseColor(getComputedStyle(el).getPropertyValue(name))?.rgb ?? null;
}

export function DictBody(props: Props) {
  const scripts = useSettings((s) => s.settings?.appearance?.dictScripts) ?? true;
  const { dictId, onEntry } = props;
  const framed = props.frame !== undefined && scripts;
  const source = framed ? (props.frame ?? "") : props.html;
  const allowed = useRemoteAllowed(dictId);
  const hosts = useMemo(() => blockedHosts(source), [source]);
  const html = useMemo(() => (allowed ? allowRemote(source) : source), [allowed, source]);
  // 没加载出来的那一份正文；换了词条自然失效。attempt 加一就重画一遍（重试）
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const onNetError = () => setFailed(html);
  const retry = failed === html;

  return (
    <>
      {dictId && hosts.length > 0 && (!allowed || retry) && (
        <button
          type="button"
          className={styles.remote}
          onClick={() => {
            setFailed(null);
            if (allowed) setAttempt((n) => n + 1);
            else setRemoteAllowed(dictId, true);
          }}
        >
          {tr(allowed ? "网络内容没有加载出来，需要联网。点击重试（{host}）" : "点击加载网络内容（{host}）", { host: hosts.join("、") })}
        </button>
      )}
      {framed ? (
        <FrameBody key={attempt} html={html} baseCss={BASE_CSS} onEntry={onEntry} dictId={dictId} onNetError={onNetError} />
      ) : (
        <ShadowBody key={attempt} html={html} onEntry={onEntry} dictId={dictId} onNetError={onNetError} />
      )}
    </>
  );
}

function ShadowBody({ html, onEntry, dictId, onNetError }: Omit<Props, "frame"> & { onNetError: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const onEntryRef = useRef(onEntry);
  onEntryRef.current = onEntry;
  const onNetErrorRef = useRef(onNetError);
  onNetErrorRef.current = onNetError;
  const theme = useAppliedTheme((s) => s.theme);
  const dark = useAppliedTheme((s) => s.dark);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const root = el.shadowRoot ?? el.attachShadow({ mode: "open" });
    const onError = (ev: Event) => {
      const src = (ev.target as Element | null)?.getAttribute?.("src") ?? "";
      if (/^https?:/i.test(src) && !isLensUrl(src)) onNetErrorRef.current();
    };
    root.addEventListener("error", onError, true);
    root.innerHTML = `<style>${BASE_CSS}</style>${html}`;

    // 词典 CSS 加载完后修正对比度；修正前先隐藏，避免闪一下看不清的原始配色
    let cancelled = false;
    el.style.visibility = "hidden";
    void applyDictStyles(root, dictId).then(() => {
      if (cancelled) return;
      const panel = cssVarColor(el, "--panel");
      const raised = cssVarColor(el, "--raised");
      if (panel && raised) {
        adjustContrast(root, { panel, raised, dark });
      }
      el.style.visibility = "";
    });

    // 词典 mdd 里缺的图片（发音小喇叭等）不显示破图标
    const hideBroken = (img: HTMLImageElement) => {
      // 高清图缺了先退回普通图
      if (img.hasAttribute("srcset")) img.removeAttribute("srcset");
      else img.style.display = "none";
    };
    root.querySelectorAll("img").forEach((img) => {
      if (img.complete && img.naturalWidth === 0 && img.getAttribute("src")) hideBroken(img);
      if (img.style.display !== "none") img.addEventListener("error", () => hideBroken(img));
    });

    const onClick = (ev: Event) => {
      const a = (ev.target as Element | null)?.closest?.("a");
      if (!a) return;
      const href = a.getAttribute("href") ?? "";
      if (a.hasAttribute("data-sound")) {
        ev.preventDefault();
        void playSound(a.getAttribute("data-sound") ?? "");
      } else if (a.hasAttribute("data-entry")) {
        ev.preventDefault();
        const word = a.getAttribute("data-entry") ?? "";
        if (word) onEntryRef.current(word);
      } else if (href.startsWith("#")) {
        ev.preventDefault();
        const id = decodeURIComponent(href.slice(1));
        const target = id ? (root.getElementById(id) ?? root.querySelector(`[name="${CSS.escape(id)}"]`)) : null;
        target?.scrollIntoView({ block: "start", behavior: "smooth" });
      } else if (a.hasAttribute("data-external")) {
        ev.preventDefault();
        void openUrl(href);
      } else {
        // 其他链接（lens:// 资源等）不在窗口内导航
        ev.preventDefault();
      }
    };
    root.addEventListener("click", onClick);
    return () => {
      cancelled = true;
      root.removeEventListener("click", onClick);
      root.removeEventListener("error", onError, true);
    };
  }, [html, theme, dark, dictId]);

  return <div ref={host} data-dict-body={dictId} data-word-lookup="" />;
}
