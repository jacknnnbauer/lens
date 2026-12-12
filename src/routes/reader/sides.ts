// 阅读时开关左右栏。平时改的是设置里的布局；沉浸模式按设置藏着两侧栏、窗口窄得并排放不下时，
// 只临时露出来（窄窗口里浮在正文上），退出沉浸、窗口变宽就收回。

import { useImmersive } from "../../stores/immersive";
import { useReader } from "../../stores/reader";
import { useRoute } from "../../stores/route";
import { useSettings } from "../../stores/settings";

export type Side = "nav" | "context";

/** 窗口窄到放不下这一栏；和 MainWindow.module.css 里收起两侧栏的宽度一致 */
export const NARROW: Record<Side, string> = { nav: "(max-width: 719px)", context: "(max-width: 959px)" };

const reading = () => useReader.getState().openId !== null && useRoute.getState().page === "reader";
/** 正读着，这一栏只能浮在正文上 */
export const floats = (side: Side) => reading() && matchMedia(NARROW[side]).matches;

/** 这一栏正藏着：开它只是临时露出来 */
const hidden = (side: Side) => floats(side) || (useImmersive.getState().on && (useSettings.getState().settings?.immersive?.hideSidebars ?? true));

export function setSide(side: Side, on: boolean) {
  if (hidden(side)) useReader.setState(side === "nav" ? { peekNav: on } : { peekContext: on });
  else useSettings.getState().updateLayout(side === "nav" ? { showNav: on } : { showContext: on });
}

export function toggleSide(side: Side) {
  const layout = useSettings.getState().settings?.layout;
  const { peekNav, peekContext } = useReader.getState();
  const on = hidden(side) ? (side === "nav" ? peekNav : peekContext) : ((side === "nav" ? layout?.showNav : layout?.showContext) ?? false);
  setSide(side, !on);
}
