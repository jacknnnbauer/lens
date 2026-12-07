// 标题栏样式：设置里三选一，存成 layout.mergeTitleBar + layout.fillTop 两个开关（旧版设置文件只有前一个）。

export type TitleBarStyle = "classic" | "merged" | "fill";

interface Flags {
  mergeTitleBar?: boolean;
  fillTop?: boolean;
}

/** 设置 → 样式；缺省（旧设置文件）按 0.59 以后的默认：融进侧栏、中栏铺满 */
export function titleBarStyle(l: Flags | undefined): TitleBarStyle {
  if (!(l?.mergeTitleBar ?? true)) return "classic";
  return (l?.fillTop ?? true) ? "fill" : "merged";
}

/** 样式 → 要写回设置的两个开关。选经典时 fillTop 不动，切回融进侧栏时还是原来的选择 */
export function titleBarFlags(style: TitleBarStyle): Flags {
  if (style === "classic") return { mergeTitleBar: false };
  return { mergeTitleBar: true, fillTop: style === "fill" };
}
