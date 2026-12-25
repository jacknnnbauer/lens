// 沉浸模式：隐藏标题栏等界面（由主窗口按设置处理）、可选全屏、F11 / Esc、J / K 翻词典，
// 以及鼠标停在顶部 48px 内 300ms 浮现（这 48px 在主窗口布局里占位，见 MainWindow 的 zoneSpace）、离开 1.5 秒隐藏的工具栏。

import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect, useRef, useState } from "react";
import { useImmersive } from "../stores/immersive";
import { useSettings } from "../stores/settings";
import styles from "./ImmersiveBar.module.css";
import { tr } from "../i18n";
import { viewTop } from "../windows/main/scroll";

const REVEAL_MS = 300;
const HIDE_MS = 1500;
const HINT_MS = 4000;

function isEditable(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
}

/** J / K：滚到下一本 / 上一本词典的标题处。以焦点所在的卡片为准（滚到底后位置不再变化），没有焦点时按位置找。 */
function stepCard(dir: 1 | -1) {
  const cards = Array.from(document.querySelectorAll<HTMLElement>("article[id^='dict-']"));
  const focused = cards.findIndex((c) => c.contains(document.activeElement));
  let index: number;
  if (focused >= 0) index = focused + dir;
  else {
    // 卡片 scroll-margin-top 为 16px：当前卡片停在内容上沿（标题栏 / 悬停区下面）16 附近
    const top = viewTop();
    const tops = cards.map((c) => c.getBoundingClientRect().top - top);
    index = dir === 1 ? tops.findIndex((t) => t > 24) : tops.map((t) => t < 8).lastIndexOf(true);
  }
  const target = cards[index];
  if (!target) return;
  target.scrollIntoView({ block: "start", behavior: "smooth" });
  target.querySelector<HTMLElement>("[data-card-toggle]")?.focus({ preventScroll: true });
}

/** 主窗口调用一次：把开关状态落实到 <html> 标记、窗口外观与快捷键上。 */
export function useImmersiveMode() {
  const on = useImmersive((s) => s.on);
  const prefs = useSettings((s) => s.settings?.immersive);
  const started = useRef(false);

  // 启动时直接进入
  useEffect(() => {
    if (!prefs || started.current) return;
    started.current = true;
    if (prefs.onStartup) useImmersive.getState().enter();
  }, [prefs]);

  const cards = prefs?.hideCardChrome ?? true;
  const width = prefs?.width ?? 720;
  useEffect(() => {
    const root = document.documentElement;
    if (on) {
      root.dataset.immersive = "on";
      if (cards) root.dataset.immersiveCards = "bare";
      else delete root.dataset.immersiveCards;
      // 0 = 不限：按窗口宽度，等于不限
      root.style.setProperty("--immersive-width", width > 0 ? `${width}px` : "100vw");
    } else {
      delete root.dataset.immersive;
      delete root.dataset.immersiveCards;
      root.style.removeProperty("--immersive-width");
    }
  }, [on, cards, width]);

  // 全屏；退出时恢复。主窗口没有系统标题栏（自绘），隐藏标题栏由主窗口处理。只在开关变化后改窗口，启动时不碰
  const fullscreen = !!prefs?.fullscreen;
  const touched = useRef(false);
  useEffect(() => {
    if (!on && !touched.current) return;
    touched.current = true;
    void getCurrentWindow()
      .setFullscreen(on && fullscreen)
      .catch(() => undefined);
    if (!on || !fullscreen) return;
    // 词典里的视频退出全屏时，窗口会跟着退出全屏：沉浸模式本来就是全屏的话，再铺满
    const back = () => {
      if (!document.fullscreenElement) setTimeout(() => void getCurrentWindow().setFullscreen(true).catch(() => undefined), 150);
    };
    document.addEventListener("fullscreenchange", back);
    return () => document.removeEventListener("fullscreenchange", back);
  }, [on, fullscreen]);

  // F11 进入 / 退出；Esc 退出（对话框、菜单、搜索框先处理自己的 Esc）；J / K 翻词典
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { on: active, toggle, exit } = useImmersive.getState();
      if (e.key === "F11" && !e.ctrlKey && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        toggle();
        return;
      }
      if (!active || e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key === "Escape") {
        if (document.querySelector("dialog[open]")) return;
        e.preventDefault();
        exit();
      } else if ((e.key === "j" || e.key === "k") && !e.shiftKey && !isEditable(e.target)) {
        e.preventDefault();
        stepCard(e.key === "j" ? 1 : -1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return on;
}

interface BarProps {
  revealOnHover: boolean;
  /** 开着两侧栏：中栏填满，不按「正文宽度」限宽 */
  fill: boolean;
  /** 当前在查词页：工具栏给生词本、导出；在别的页给「回到查词」 */
  onLookupPage: boolean;
  onBackToLookup: () => void;
  onWordbook: () => void;
  onExport: () => void;
  onSettings: () => void;
  /** 标题栏浮在内容上：悬停区不挡点击（内容从它底下穿过），按鼠标位置判断是否在顶部 */
  overlay?: boolean;
}

export function ImmersiveBar({ revealOnHover, fill, onLookupPage, onBackToLookup, onWordbook, onExport, onSettings, overlay = false }: BarProps) {
  const exit = useImmersive((s) => s.exit);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    if (fill) root.dataset.immersiveFill = "";
    else delete root.dataset.immersiveFill;
    return () => void delete root.dataset.immersiveFill;
  }, [fill]);
  const [hint, setHint] = useState(true);
  const revealTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const t = setTimeout(() => setHint(false), HINT_MS);
    return () => {
      clearTimeout(t);
      clearTimeout(revealTimer.current);
      clearTimeout(hideTimer.current);
    };
  }, []);

  const enter = () => {
    clearTimeout(hideTimer.current);
    if (!revealOnHover || shown) return;
    revealTimer.current = setTimeout(() => setShown(true), REVEAL_MS);
  };
  const leave = () => {
    clearTimeout(revealTimer.current);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setShown(false), HIDE_MS);
  };

  // 浮在内容上时悬停区不接收鼠标事件，改看鼠标是不是在它的范围里（拖动窗口由主窗口在空隙处接管）
  const zone = useRef<HTMLDivElement>(null);
  const inZone = useRef(false);
  const hover = useRef({ enter, leave });
  hover.current = { enter, leave };
  useEffect(() => {
    if (!overlay) return;
    const onMove = (e: MouseEvent) => {
      const r = zone.current?.getBoundingClientRect();
      const inside = !!r && e.clientY >= r.top && e.clientY < r.bottom;
      if (inside === inZone.current) return;
      inZone.current = inside;
      if (inside) hover.current.enter();
      else hover.current.leave();
    };
    const onOut = (e: MouseEvent) => {
      if (e.relatedTarget || !inZone.current) return;
      inZone.current = false;
      hover.current.leave();
    };
    window.addEventListener("mousemove", onMove);
    document.addEventListener("mouseout", onOut);
    return () => {
      window.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseout", onOut);
    };
  }, [overlay]);

  return (
    <>
      {/* 顶部 48px：悬停浮现工具栏；无边框时也是拖动窗口的区域 */}
      <div
        ref={zone}
        className={styles.zone}
        data-pass={overlay || undefined}
        {...(overlay ? {} : { "data-tauri-drag-region": true, onMouseEnter: enter, onMouseLeave: leave })}
      >
        <div role="toolbar" aria-label={tr("沉浸模式工具栏")} className={styles.bar} data-shown={shown || undefined} onMouseEnter={enter} onMouseLeave={leave}>
          <button type="button" onClick={exit}>
            {tr("退出沉浸")}
          </button>
          {onLookupPage ? (
            <>
              <button
                type="button"
                onClick={() => {
                  exit();
                  onWordbook();
                }}
              >
                {tr("生词本")}
              </button>
              <button type="button" onClick={onExport}>
                {tr("导出")}
              </button>
            </>
          ) : (
            <button type="button" onClick={onBackToLookup}>
              {tr("回到查词")}
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              exit();
              onSettings();
            }}
          >
            {tr("设置")}
          </button>
          <span className={styles.note}>{tr("鼠标离开后 1.5 秒自动隐藏")}</span>
        </div>
      </div>
      <p className={styles.hint} data-hidden={!hint || undefined} aria-hidden={!hint}>
        {tr("F11 / Esc 退出沉浸")}
        {revealOnHover ? ` · ${tr("鼠标移到顶部显示工具栏")}` : ""}
        {onLookupPage ? ` · ${tr("J / K 上下翻词典")}` : ""}
      </p>
    </>
  );
}
