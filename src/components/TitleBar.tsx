// 自绘标题栏：系统标题栏在 Windows 10 上只能深 / 浅两种，跟不上主题色，所以主窗口去掉系统边框，
// 用主题变量画标题栏（拖动、双击最大化、最小化 / 最大化 / 关闭、侧栏开关）。

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useState } from "react";
import { ContextPanelIcon, MaximizeIcon, MinimizeIcon, SidebarIcon, WindowCloseIcon } from "./icons";
import styles from "./TitleBar.module.css";
import { ColumnBand } from "./ColumnBand";
import { HeadwordTag } from "./HeadwordTag";
import { tr } from "../i18n";
import { useKeyLabel } from "../keys";

interface Props {
  navShown: boolean;
  onToggleNav: () => void;
  /** 右侧上下文栏（COCA、例句、查询详情） */
  contextShown: boolean;
  onToggleContext: () => void;
  /** 融进侧栏时传两侧栏当前宽度（没显示的传 0；右栏含主区滚动条宽度）；不传 = 普通的一整条标题栏 */
  merged?: { navWidth: number; contextWidth: number };
  /** 浮在内容上（中栏铺满窗口）：中段透明、不挡内容 */
  overlay?: boolean;
  /** 落到中段的按钮几秒不动就淡出，鼠标回到顶部再出现（沉浸模式） */
  autoHide?: boolean;
}

const IDLE_MS = 3000;

/** 鼠标离开窗口顶部 IDLE_MS 后返回 true；回到顶部 zone 像素内立刻变回 false */
function useTopIdle(on: boolean, zone: number): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    if (!on) {
      setIdle(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), IDLE_MS);
    };
    const onMove = (e: MouseEvent) => {
      if (e.clientY < zone) {
        setIdle(false);
        arm();
      }
    };
    arm();
    window.addEventListener("mousemove", onMove);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("mousemove", onMove);
    };
  }, [on, zone]);
  return idle;
}

export function TitleBar({ navShown, onToggleNav, contextShown, onToggleContext, merged, overlay = false, autoHide = false }: Props) {
  const [maximized, setMaximized] = useState(false);
  const idle = useTopIdle(autoHide && overlay, 48);

  useEffect(() => {
    const w = getCurrentWindow();
    // 最大化时 <html data-maximized>：不画窗口边缘那条细线
    const sync = () =>
      void w.isMaximized().then((m) => {
        setMaximized(m);
        document.documentElement.toggleAttribute("data-maximized", m);
      }, () => undefined);
    sync();
    const off = w.onResized(sync);
    return () => void off.then((f) => f());
  }, []);

  const w = getCurrentWindow();
  const kNav = useKeyLabel("toggleNav");
  const kCtx = useKeyLabel("toggleContext");
  const navBtn = (
    <button
      type="button"
      className={styles.navBtn}
      data-hint="nav"
      aria-label={tr(navShown ? "隐藏左侧导航" : "显示左侧导航")}
      aria-pressed={navShown}
      title={`${tr(navShown ? "隐藏左侧导航" : "显示左侧导航")}（${kNav}）`}
      onClick={onToggleNav}
    >
      <SidebarIcon />
    </button>
  );
  const title = (
    <span className={styles.title} data-tauri-drag-region>
      {tr("词镜 Lens")}
    </span>
  );
  const ctxBtn = (
    <button
      type="button"
      className={styles.navBtn}
      aria-label={tr(contextShown ? "隐藏右侧上下文栏" : "显示右侧上下文栏")}
      aria-pressed={contextShown}
      title={`${tr(contextShown ? "隐藏右侧上下文栏" : "显示右侧上下文栏")}（${kCtx}）`}
      onClick={onToggleContext}
    >
      <ContextPanelIcon />
    </button>
  );
  const controls = (
    <span className={styles.controls}>
      <button type="button" className={styles.ctrl} aria-label={tr("最小化")} onClick={() => void w.minimize()}>
        <MinimizeIcon />
      </button>
      <button type="button" className={styles.ctrl} aria-label={tr(maximized ? "还原" : "最大化")} onClick={() => void w.toggleMaximize()}>
        <MaximizeIcon restore={maximized} />
      </button>
      <button type="button" className={`${styles.ctrl} ${styles.close}`} aria-label={tr("关闭")} onClick={() => void w.close()}>
        <WindowCloseIcon />
      </button>
    </span>
  );
  // 鼠标点标题栏按钮不抢焦点：点了最小化再 Win+数字 唤回时，焦点还在搜索框，Enter 不会又按一次最小化
  const keepFocus = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).closest("button")) e.preventDefault();
  };

  // 融进侧栏：左段放侧栏开关和名字，右段放右栏开关和窗口按钮；哪边的栏没开，那边的按钮就落到中段同一侧
  if (merged) {
    const nav = merged.navWidth > 0;
    const ctx = merged.contextWidth > 0;
    return (
      <header className={`${styles.bar} ${styles.merged}`} data-ui="titleband" data-overlay={overlay || undefined} data-idle={idle || undefined} onMouseDown={keepFocus}>
        <ColumnBand
          className={styles.band}
          passMid={overlay}
          navWidth={merged.navWidth}
          contextWidth={merged.contextWidth}
          left={
            <>
              {navBtn}
              {title}
            </>
          }
          mid={
            <>
              <HeadwordTag />
              {!nav && <span className={styles.chip}>{navBtn}</span>}
              {overlay ? <span className={styles.gap} /> : <span className={styles.title} data-tauri-drag-region />}
              {!ctx && (
                <span className={styles.chip}>
                  {ctxBtn}
                  {controls}
                </span>
              )}
            </>
          }
          right={
            <>
              {ctxBtn}
              <span className={styles.title} data-tauri-drag-region />
              {controls}
            </>
          }
        />
      </header>
    );
  }

  return (
    <header className={styles.bar} data-tauri-drag-region data-ui="titlebar" onMouseDown={keepFocus}>
      {navBtn}
      {title}
      <HeadwordTag />
      {ctxBtn}
      {controls}
    </header>
  );
}
