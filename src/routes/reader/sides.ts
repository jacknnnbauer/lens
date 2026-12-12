// 阅读时开关左右栏。平时改的是设置里的布局；沉浸模式按设置藏着两侧栏，那时只临时露出来，退出沉浸就收回。

import { useImmersive } from "../../stores/immersive";
import { useReader } from "../../stores/reader";
import { useSettings } from "../../stores/settings";

export type Side = "nav" | "context";

/** 沉浸模式正藏着两侧栏 */
export const sidesHidden = () => useImmersive.getState().on && (useSettings.getState().settings?.immersive?.hideSidebars ?? true);

export function setSide(side: Side, on: boolean) {
  if (sidesHidden()) useReader.setState(side === "nav" ? { peekNav: on } : { peekContext: on });
  else useSettings.getState().updateLayout(side === "nav" ? { showNav: on } : { showContext: on });
}

export function toggleSide(side: Side) {
  const layout = useSettings.getState().settings?.layout;
  const { peekNav, peekContext } = useReader.getState();
  const on = sidesHidden() ? (side === "nav" ? peekNav : peekContext) : ((side === "nav" ? layout?.showNav : layout?.showContext) ?? false);
  setSide(side, !on);
}
