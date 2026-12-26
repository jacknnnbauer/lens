import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { useImmersive } from "../stores/immersive";
import { useReader } from "../stores/reader";
import { useRoute } from "../stores/route";
import { useSettings } from "../stores/settings";
import { applyTheme, findTheme, isThemeId, resolveTheme, themeOverride, type AccentId, type CustomTheme, type ThemeId } from "./themes";
import { currentType, loadType, typeVars } from "./type";

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** 当前已应用到 <html> 的主题，供词典正文等需要随主题重算的地方订阅；type 是当前这套字，换了字就变 */
export const useAppliedTheme = create<{ theme: ThemeId | null; dark: boolean; type: string }>(() => ({ theme: null, dark: false, type: "" }));

/** 正文字体：serif / sans 或本机字体的名字；字体后来被卸载了就落回衬线 */
export function readerFontStack(font: string): string {
  if (font === "sans") return "var(--font-sans)";
  if (font === "serif") return "var(--font-serif)";
  return `"${font.replace(/["\\]/g, "")}", var(--font-serif)`;
}

const NO_CUSTOM: CustomTheme[] = [];

/** 把设置里的主题 / 强调色同步到 <html data-theme data-accent>，并跟随系统深浅色变化。 */
export function useApplyTheme(): { theme: ThemeId; accent: AccentId } | null {
  const appearance = useSettings((s) => s.settings?.appearance);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(DARK_QUERY).matches);

  useEffect(() => {
    const mq = window.matchMedia(DARK_QUERY);
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // 沉浸模式可单独指定主题（设置 › 沉浸模式）；只有主窗口会打开沉浸模式
  const customs = useSettings((s) => s.settings?.customThemes) ?? NO_CUSTOM;
  const immersiveTheme = useSettings((s) => s.settings?.immersive?.theme ?? null);
  const immersiveOn = useImmersive((s) => s.on);
  // 阅读页可以单独选底色（Aa 面板），只在打开着文章时生效
  const onReader = useRoute((s) => s.page === "reader");
  const reading = useReader((s) => s.openId !== null) && onReader;
  const wanted = themeOverride({ reading, readerTheme: appearance?.readerTheme ?? "", immersive: immersiveOn ? immersiveTheme : null });
  const override = wanted && isThemeId(wanted, customs) ? wanted : null;
  const base = appearance ? resolveTheme(appearance, systemDark, customs) : null;
  const resolved = base && override ? { ...base, theme: override } : base;
  const theme = resolved?.theme;
  const accent = resolved?.accent;

  const info = findTheme(theme, customs);
  const custom = info?.custom;
  const dark = info?.dark ?? false;
  // 颜色和字一起换。字要换的话先载好再动手，不会先空一下；头一次直接上
  const type = appearance ? JSON.stringify(currentType(appearance, override, customs).spec) : "";
  const wearing = useRef("");
  useEffect(() => {
    if (!theme || !accent || !type) return;
    let stale = false;
    const wear = () => {
      if (stale) return;
      const root = document.documentElement;
      applyTheme(theme, accent, root, custom);
      if (wearing.current !== type) for (const [k, v] of Object.entries(typeVars(JSON.parse(type)))) root.style.setProperty(k, v);
      wearing.current = type;
      useAppliedTheme.setState({ theme, dark, type });
    };
    if (!wearing.current || wearing.current === type) wear();
    else void loadType(JSON.parse(type)).then(wear);
    return () => {
      stale = true;
    };
  }, [theme, accent, custom, dark, type]);

  // 释义字号，阅读的字号、行距、字体
  const glossSize = appearance?.glossFontSize;
  const readerSize = appearance?.readerFontSize;
  const readerLine = appearance?.readerLineHeight;
  const readerFont = appearance?.readerFont;
  const readerWidth = appearance?.readerWidth;
  const readerPara = appearance?.readerPara;
  useEffect(() => {
    const root = document.documentElement;
    if (glossSize) root.style.setProperty("--gloss-size", `${glossSize}px`);
    if (readerSize) root.style.setProperty("--reader-size", `${readerSize}px`);
    if (readerLine) root.style.setProperty("--reader-lh", String(readerLine));
    if (readerFont) root.style.setProperty("--reader-font", readerFontStack(readerFont));
  }, [glossSize, readerSize, readerLine, readerFont]);
  // 阅读的版面（Aa 面板）：默认值不写，正文就照样式表里原来的样子排
  useEffect(() => {
    const root = document.documentElement;
    const set = (name: string, value: string | undefined) => (value ? root.style.setProperty(name, value) : root.style.removeProperty(name));
    set("--reader-measure", readerWidth === "narrow" ? "0.8" : readerWidth === "wide" ? "1.3" : undefined);
    set("--reader-gap", readerPara === "indent" ? "0" : undefined);
    set("--reader-indent", readerPara === "indent" ? "1.6em" : undefined);
  }, [readerWidth, readerPara]);

  // 减少动画（设置 › 外观）：base.css 关掉过渡，脚本里的动画问 motionReduced
  const reduceMotion = appearance?.reduceMotion ?? false;
  useEffect(() => {
    if (reduceMotion) document.documentElement.dataset.motion = "reduce";
    else delete document.documentElement.dataset.motion;
  }, [reduceMotion]);

  return resolved;
}
