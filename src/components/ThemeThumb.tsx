// 主题缩略图：直接用该主题的变量渲染（data-theme 作用在缩略图元素上；自定义主题再叠内联变量）。

import type { CSSProperties } from "react";
import { tr } from "../i18n";
import { useSettings } from "../stores/settings";
import { customVars, type ThemeInfo } from "../theme/themes";
import { setOfTheme, typeVars } from "../theme/type";
import styles from "./ThemeThumb.module.css";

export function themeScope(t: ThemeInfo, accent: string): { "data-theme": string; "data-accent": string; style?: CSSProperties } {
  if (t.custom) return { "data-theme": t.dark ? "dark" : "paper", "data-accent": accent, style: customVars(t.custom) as CSSProperties };
  return { "data-theme": t.id, "data-accent": accent };
}

/** 预览里用这套主题自己的字；固定了某一套字的，换主题不换字，预览也就都一样 */
export function useTypeScope(theme: ThemeInfo): CSSProperties | undefined {
  const follow = useSettings((s) => (s.settings?.appearance.typeSet ?? "theme") === "theme");
  return follow ? (typeVars(setOfTheme(theme.id, theme.custom ? [theme.custom] : []).spec) as CSSProperties) : undefined;
}

export function ThemeThumb({ theme, accent }: { theme: ThemeInfo; accent: string }) {
  const { style, ...scope } = themeScope(theme, accent);
  const type = useTypeScope(theme);
  return (
    <span className={styles.thumb} {...scope} style={{ ...style, ...type }} aria-hidden="true">
      <span className={styles.word}>{tr("词镜 Aa")}</span>
      <span className={styles.search} />
      <span className={styles.cards}>
        <i />
        <i />
      </span>
    </span>
  );
}
