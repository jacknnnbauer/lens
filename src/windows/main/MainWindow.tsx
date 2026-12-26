import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { comboOf, pressed, type KeyAction } from "../../keys";
import { checkUpdate, mainReady, setUiZoom } from "../../ipc/settings";
import { useUpdater } from "../../stores/updater";
import { UpdateBanner } from "../../components/UpdateBanner";
import { toast } from "../../stores/toast";
import { applyPrefs, when } from "../../backup/backup";
import { restoredTake } from "../../ipc/backup";
import { locationResult } from "../../ipc/location";
import { Onboarding } from "../../components/vocab/Onboarding";
import { TrayHint } from "../../components/TrayHint";
import { StudyJobChip } from "../../components/StudyJobChip";
import { Hint, markHint } from "../../components/Hint";
import { useNavHistory } from "./navHistory";
import { ResizeHandle } from "../../components/ResizeHandle";
import { useInAppLookup } from "../../components/inAppLookup";
import { BatchChip, BatchDialog, BatchResumeNotice } from "../../components/batch/BatchDialog";
import { HotkeyNotice, useCaptureStatus } from "../../components/HotkeyNotice";
import { ImmersiveBar, useImmersiveMode } from "../../components/ImmersiveBar";
import { ContextPanel } from "../../components/ContextPanel";
import { GearIcon, ImmersiveIcon, LibraryIcon, WallIcon } from "../../components/icons";
import { TitleBar } from "../../components/TitleBar";
import { useImmersive } from "../../stores/immersive";
import { isDragGap, SCROLL_ID, scrollRoot, useScrollbarWidth, viewTop } from "./scroll";
import { cardRadius, deskPath, svgMaskUrl, useAppliedTheme, type Rect } from "./paneGap";
import { paneGapOf } from "../../theme/themes";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { titleBarStyle } from "./titleBarStyle";
import { ColumnBand } from "../../components/ColumnBand";
import { LibraryDialog } from "../../components/LibraryDialog";
import { SideNav } from "../../components/SideNav";
import { StatusBar } from "../../components/StatusBar";
import { Toast } from "../../components/Toast";
import { onMainLookup } from "../../ipc/capture";
import { onOpenArticle, takePendingArticle, takePendingPdfs } from "../../ipc/articles";
import { usePdfImport } from "../../stores/pdfImport";
import { PdfImportProgress } from "../../routes/reader/PdfImportProgress";
import { LookupPage, type LookupPageHandle } from "../../routes/lookup/LookupPage";
import { subscribeBatchEvents, useBatch } from "../../stores/batch";
import { subscribeDictEvents, useDicts } from "../../stores/dicts";
import { subscribeLookupEvents, useLookup } from "../../stores/lookup";
import { useReader } from "../../stores/reader";
import { NARROW, setSide, toggleSide } from "../../routes/reader/sides";
import { useMedia } from "./useMedia";
import { useRoute } from "../../stores/route";
import { useSettings } from "../../stores/settings";
import { hasContent, useWeekly, WeeklyDialog } from "../../weekly/WeeklyDialog";
import { QuoteCardDialog } from "../../quoteCard/QuoteCardDialog";
import { shiftWeek, weekOf } from "../../weekly/week";
import { weeklyReport } from "../../ipc/weekly";
import { useApplyTheme } from "../../theme/useApplyTheme";
import styles from "./MainWindow.module.css";
import { tr } from "../../i18n";

/**
 * 主窗口。布局：简洁单栏 / 双栏（+左侧导航）/ 三栏（+右侧查询详情），
 * 状态栏与跳转条可单独开关。页面由 stores/route 的页面栈切换。
 */
/** 侧栏宽度范围（px） */
// 查词页以外的页面不在启动路径上：窗口出来后再在后台加载，第一次点开时已经就绪
const loadHistory = () => import("../../routes/history/HistoryPage");
const loadWordbook = () => import("../../routes/wordbook/WordbookPage");
const loadSettingsPage = () => import("../../routes/settings/SettingsPage");
const loadThemes = () => import("../../routes/themes/ThemeLibraryPage");
const loadSearch = () => import("../../routes/search/SearchPage");
const loadReader = () => import("../../routes/reader/ReaderPage");
const HistoryPage = lazy(() => loadHistory().then((m) => ({ default: m.HistoryPage })));
const WordbookPage = lazy(() => loadWordbook().then((m) => ({ default: m.WordbookPage })));
const SettingsPage = lazy(() => loadSettingsPage().then((m) => ({ default: m.SettingsPage })));
const ThemeLibraryPage = lazy(() => loadThemes().then((m) => ({ default: m.ThemeLibraryPage })));
const SearchPage = lazy(() => loadSearch().then((m) => ({ default: m.SearchPage })));
const ReaderPage = lazy(() => loadReader().then((m) => ({ default: m.ReaderPage })));

const NAV_DEFAULT = 220;
const NAV_MIN = 160;
const CONTEXT_DEFAULT = 280;
const CONTEXT_MIN = 220;
/** 中间主区至少留这么宽 */
const MAIN_MIN = 420;

export function MainWindow() {
  const loadSettings = useSettings((s) => s.load);
  const settingsError = useSettings((s) => s.error);
  const layout = useSettings((s) => s.settings?.layout);
  const updateNow = useSettings((s) => s.updateNow);
  const refreshDicts = useDicts((s) => s.refresh);
  const profiles = useDicts((s) => s.profiles);
  useApplyTheme();
  // 设置读到、主题套上、界面渲染好后再显示窗口（启动时窗口先隐藏，免得闪一下空白）。
  // 这里已经提交到 DOM，直接通知；隐藏的 WebView 里 requestAnimationFrame 不跑、setTimeout 被压到每秒一次
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current || (!layout && !settingsError)) return;
    shown.current = true;
    performance.mark("lens-ready");
    void mainReady().then(() =>
      setTimeout(() => {
        for (const load of [loadSettingsPage, loadWordbook, loadHistory, loadThemes, loadSearch, loadReader]) void load().catch(() => undefined);
      }, 1500),
    );
  }, [layout, settingsError]);
  const immersive = useImmersiveMode();
  const immersivePrefs = useSettings((s) => s.settings?.immersive);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const lookupPage = useRef<LookupPageHandle>(null);
  const capture = useCaptureStatus();
  const page = useRoute((s) => s.page);
  // 导航提示只在还没查词的空白查词页出现，不挡阅读、查词结果里那些更具体的提示
  const idleLookup = useLookup((s) => s.handle === null);
  const go = useRoute((s) => s.go);
  // 从其他页面查一个词：切回查词页（查词页一直挂载，只是隐藏）
  const lookupWord = useCallback(
    (w: string, contextId?: number | null) => {
      go("lookup");
      lookupPage.current?.lookupWord(w, contextId);
    },
    [go],
  );
  // 主窗口里划词：直接在主窗口查这个词（不弹小窗）
  useInAppLookup(lookupWord);
  // 鼠标侧键 / Alt+←→：后退、前进
  useNavHistory(lookupWord);
  const focusSearch = useCallback(() => {
    go("lookup");
    requestAnimationFrame(() => lookupPage.current?.focusSearch());
  }, [go]);

  useEffect(() => {
    void loadSettings();
    void useBatch.getState().refreshUnfinished();
    // 刚从备份恢复：放回界面偏好，说一声结果；换了电脑的，词典要重新找
    void Promise.all([restoredTake().catch(() => null), refreshDicts()]).then(([r]) => {
      if (!r) return;
      if (r.error) return toast(tr("没有恢复，原来的数据没动"), r.error);
      if (r.prefs) applyPrefs(r.prefs);
      const lost = useDicts.getState().dicts.filter((d) => d.missing).length;
      toast(
        tr("已恢复 {when} 的备份", { when: when(r.createdAt) }),
        lost > 0 ? tr("有 {n} 部词典找不到文件。", { n: lost }) : null,
        lost > 0 ? { label: tr("打开词典库"), run: () => setLibraryOpen(true) } : null,
      );
    });
    // 刚换过数据文件夹：放回界面偏好，说一声结果
    void (async () => {
      const r = await locationResult().catch(() => null);
      if (!r) return;
      if (r.error) return toast(tr("数据没有搬成，还在原来的位置"), r.error);
      if (r.prefs) applyPrefs(r.prefs);
      await refreshDicts();
      const lost = useDicts.getState().dicts.filter((d) => d.missing).length;
      toast(
        r.used ? tr("现在用的是这个文件夹里的数据") : tr("数据已经搬好"),
        lost > 0 ? tr("有 {n} 部词典找不到文件。", { n: lost }) : r.dir,
        lost > 0 ? { label: tr("打开词典库"), run: () => setLibraryOpen(true) } : null,
      );
    })();
    // 资源管理器右键「用 Lens 打开」：启动时取一次，开着时收到事件再取
    const openPending = () => {
      void takePendingArticle().then(
        (id) => {
          if (id === null) return;
          useReader.getState().open(id);
          useRoute.getState().go("reader");
        },
        () => undefined,
      );
      void takePendingPdfs().then((paths) => {
        if (paths.length === 0) return;
        useRoute.getState().go("reader");
        usePdfImport.getState().enqueue(paths);
      }, () => undefined);
    };
    openPending();
    const subs = [
      onOpenArticle(openPending),
      subscribeLookupEvents(),
      subscribeDictEvents(),
      subscribeBatchEvents(),
      // 弹窗里按 Enter：在主窗口查同一个词
      onMainLookup((q) => {
        useRoute.getState().go("lookup");
        lookupPage.current?.lookupWord(q);
      }),
    ];
    return () => {
      for (const s of subs) void s.then((off) => off());
    };
  }, [loadSettings, refreshDicts]);

  // 切换场景配置组：先立即保存（后端查词时读取），再用同一个词重新查
  const switchProfile = useCallback(
    async (id: string) => {
      await updateNow({ activeProfile: id });
      await useLookup.getState().rerun();
    },
    [updateNow],
  );

  // 启动时检查新版本（设置 › 常规，每天最多一次；失败不打扰）
  useEffect(() => {
    const t = setTimeout(() => {
      checkUpdate(true).then(
        (u) => {
          if (!u?.newer) return;
          // 安装版：右下角更新条，一键更新；便携版只能自己去下载
          if (u.canInstall) useUpdater.getState().offer(u);
          else toast(tr("Lens 有新版本 {v}", { v: u.latest ?? "" }), tr("设置 › 关于 › 去下载"));
        },
        () => undefined,
      );
    }, 5000);
    return () => clearTimeout(t);
  }, []);

  // 启动时回到简洁单栏（设置 › 布局，默认开）
  const startApplied = useRef(false);
  const [onboarding, setOnboarding] = useState(false);
  useEffect(() => {
    if (!layout || startApplied.current) return;
    startApplied.current = true;
    // 全新安装的第一次启动：展开左侧导航，让人看到阅读、生词本、设置这些入口
    if (useSettings.getState().settings?.general.introDone === false) {
      // introDone 等引导走完（或跳过）才写，中途关掉下次还会出现
      useSettings.getState().update({
        layout: { preset: "two-column", showNav: true, showContext: false, showStatusBar: true },
      });
      setOnboarding(true);
      return;
    }
    if (layout.startCompact) {
      useSettings.getState().updateLayout({ preset: "compact", showNav: false, showContext: false, showStatusBar: false });
    }
    // 每周第一次打开：上周有阅读数据就提示一次周报
    const last = shiftWeek(weekOf(new Date()), -1);
    if (useSettings.getState().settings?.general.weeklySeen !== last.fromDay) {
      useSettings.getState().update({ general: { weeklySeen: last.fromDay } });
      void weeklyReport(last).then(
        (r) => hasContent(r) && toast(tr("上周周报已生成"), null, { label: tr("查看"), run: () => useWeekly.getState().show(last) }),
        () => undefined,
      );
    }
  }, [layout]);

  // 标题栏按钮 / Ctrl+\：随时显示或隐藏左侧导航
  const toggleNav = useCallback(() => {
    toggleSide("nav");
    markHint("nav");
  }, []);
  // 标题栏右侧按钮 / Ctrl+Shift+\：右侧上下文栏
  // 查词页工具栏按钮 / Ctrl+Shift+W：卡片墙
  const toggleWall = useCallback(() => {
    const cur = useSettings.getState().settings?.layout.cardWall ?? false;
    useSettings.getState().updateLayout({ cardWall: !cur });
  }, []);
  // 主窗口缩放：设置 › 外观「界面缩放」，Ctrl + / − / 0、Ctrl+滚轮
  const uiZoom = useSettings((s) => s.settings?.appearance.uiZoom);
  useEffect(() => {
    if (uiZoom) void setUiZoom(uiZoom).catch(() => undefined);
  }, [uiZoom]);
  useEffect(() => {
    const step = (d: number) => {
      const cur = useSettings.getState().settings?.appearance.uiZoom ?? 100;
      const next = d === 0 ? 100 : Math.min(150, Math.max(80, cur + d));
      if (next !== cur) useSettings.getState().update({ appearance: { uiZoom: next } });
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey) return;
      const d = e.key === "=" || e.key === "+" ? 10 : e.key === "-" ? -10 : e.key === "0" ? 0 : null;
      if (d === null) return;
      e.preventDefault();
      step(d);
    };
    const onWheel = (e: WheelEvent) => {
      // PDF 原版页面自己用 Ctrl+滚轮缩放页面
      if (!e.ctrlKey || (e.target as Element | null)?.closest?.("[data-pdf-pages]")) return;
      e.preventDefault();
      step(e.deltaY < 0 ? 10 : -10);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("wheel", onWheel);
    };
  }, []);
  const toggleContext = useCallback(() => {
    toggleSide("context");
  }, []);

  // 应用级快捷键：卡片墙、全文、侧栏、设置、词典库、历史、生词本、回到查词（可在设置里改，见 src/keys.ts）；Ctrl+1…9 切换配置组
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 阅读里的所见即所得编辑器自己用 Ctrl+B（加粗）等：编辑区里不抢 Ctrl+字母
      const inEditor = !!(e.target as HTMLElement | null)?.closest?.('[contenteditable="true"]');
      const letter = /^Ctrl\+[A-Z]$/.test(comboOf(e) ?? "");
      const act = (id: KeyAction, fn: () => void) => {
        if (!pressed(e, id) || (inEditor && letter)) return false;
        e.preventDefault();
        fn();
        return true;
      };
      if (
        act("cardWall", toggleWall) ||
        act("fulltext", () => go("search")) ||
        act("toggleContext", toggleContext) ||
        act("toggleNav", toggleNav) ||
        act("settings", () => {
          go("settings");
          scrollRoot().scrollTo(0, 0);
        }) ||
        act("library", () => setLibraryOpen(true)) ||
        act("history", () => go("history")) ||
        act("wordbook", () => go("wordbook"))
      )
        return;
      // 查词页自己处理聚焦搜索框（LookupPage）
      if (useRoute.getState().page !== "lookup" && act("focusSearch", focusSearch)) return;
      // Ctrl+1…9 切换配置组（固定）
      if (!e.ctrlKey || e.altKey || e.shiftKey) return;
      const n = Number(e.key);
      if (n >= 1 && n <= 9 && profiles[n - 1]) {
        e.preventDefault();
        void switchProfile(profiles[n - 1].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [profiles, switchProfile, go, focusSearch, toggleNav, toggleContext, toggleWall]);

  // 侧栏宽度：拖动中用本地值实时预览，松手写回设置
  const [navW, setNavW] = useState<number | null>(null);
  const [ctxW, setCtxW] = useState<number | null>(null);
  const navWidth = navW ?? layout?.navWidth ?? NAV_DEFAULT;
  const contextWidth = ctxW ?? layout?.contextWidth ?? CONTEXT_DEFAULT;
  // 中间至少留 MAIN_MIN；另一侧栏也算进去
  const maxSide = (other: number) => () => Math.max(0, window.innerWidth - MAIN_MIN - other);

  // 设置页有自己的分类导航，不显示两侧栏；沉浸模式按设置隐藏
  const inSettings = page === "settings" || page === "themes";
  const hideSides = inSettings || (immersive && (immersivePrefs?.hideSidebars ?? true));
  const setReaderNav = useReader((s) => s.setNavHost);
  // 打开了书：左侧栏放目录、批注、书签，回书库或去别的页面时恢复导航
  const reading = useReader((s) => s.openId !== null) && page === "reader";
  // 沉浸模式藏着两侧栏、窗口窄得放不下时，读书时可以临时露出来；退出沉浸、窗口变宽、离开阅读页就收回
  const floatNav = useMedia(NARROW.nav) && reading;
  const floatContext = useMedia(NARROW.context) && reading;
  const hideNav = hideSides || floatNav;
  const hideContext = hideSides || floatContext;
  const peekNav = useReader((s) => s.peekNav) && reading && hideNav;
  const peekContext = useReader((s) => s.peekContext) && reading && hideContext;
  useEffect(() => {
    if (!reading || !hideNav) useReader.setState({ peekNav: false });
    if (!reading || !hideContext) useReader.setState({ peekContext: false });
  }, [reading, hideNav, hideContext]);
  const showNav = ((layout?.showNav ?? false) && !hideNav) || peekNav;
  // 右侧栏：阅读页放释义 / 生词，其他页放「当前语境」，开关是同一个（标题栏右上角）
  const showContext = ((layout?.showContext ?? false) && !hideContext) || peekContext;
  const setReaderSide = useReader((s) => s.setSideHost);
  const showStatus = (layout?.showStatusBar ?? false) && !(immersive && (immersivePrefs?.hideStatusBar ?? true));
  const showTitleBar = !(immersive && (immersivePrefs?.hideTitleBar ?? true));
  // 标题栏（和沉浸模式顶部的悬停区）融进侧栏：按三栏切段。右段要多算主区滚动条的宽度才能和右栏对齐
  const tbStyle = titleBarStyle(layout);
  const merged = tbStyle !== "classic";
  const sbw = useScrollbarWidth();
  // 「分栏」主题把三栏分成卡片、留缝：滚动条落在右边那道缝里，右段不用再多算它
  const gap = paneGapOf(useAppliedTheme());
  const band = { navWidth: showNav && !floatNav ? navWidth : 0, contextWidth: showContext && !floatContext ? contextWidth + (gap ? 0 : sbw) : 0 };
  // 沉浸时开着侧栏：中栏填满，不按「正文宽度」限宽
  const immersiveFill = immersive && (showNav || showContext);
  // 融进侧栏时标题栏（和沉浸悬停区）浮在内容上：中栏上下铺满窗口，往下滚时卡片从标题栏底下穿过
  const overlay = tbStyle === "fill" && (showTitleBar || immersive);
  // 顶上那条里按在空隙上：拖动窗口，双击最大化 / 还原；按在卡片、按钮、文字上照常
  const onTopStripDown = (e: React.MouseEvent) => {
    if (!(overlay || gap) || e.button !== 0 || e.clientY >= viewTop()) return;
    if (!isDragGap(e.target as Element)) return;
    e.preventDefault();
    const w = getCurrentWindow();
    void (e.detail === 2 ? w.toggleMaximize() : w.startDragging());
  };

  // 卡片之间的缝（桌面）：按住拖动窗口，双击最大化 / 还原
  const frameRef = useRef<HTMLDivElement>(null);
  const shellRef = useRef<HTMLDivElement>(null);
  const deskRef = useRef<HTMLDivElement>(null);
  const onDeskDown = (e: React.MouseEvent) => {
    if (!gap || e.button !== 0 || (e.target !== frameRef.current && e.target !== shellRef.current)) return;
    e.preventDefault();
    const w = getCurrentWindow();
    void (e.detail === 2 ? w.toggleMaximize() : w.startDragging());
  };
  // 桌面按实际量到的栏位置挖出卡片：窗口缩放、侧栏开合、拖宽度、窄窗口自动收栏都重算
  useLayoutEffect(() => {
    const frame = frameRef.current;
    const shell = shellRef.current;
    const desk = deskRef.current;
    if (!gap || !frame || !shell || !desk) return;
    const update = () => {
      const fr = frame.getBoundingClientRect();
      const head = tbStyle === "classic" ? (showTitleBar ? 32 : 0) + (immersive ? 48 : 0) : 0;
      const top = head + gap;
      const h = Math.max(0, fr.height - gap - top);
      const cards = Array.from(shell.children)
        .filter((el) => el.tagName === "MAIN" || el.classList.contains(styles.side))
        .map((el) => el.getBoundingClientRect())
        .filter((rc) => rc.width > 0)
        .map((rc) => ({ x: rc.left - fr.left, y: top, w: rc.width, h }));
      const keep: Rect[] = [];
      if (head) keep.push({ x: 0, y: 0, w: fr.width, h: head });
      if (sbw) keep.push({ x: fr.width - sbw, y: 0, w: sbw, h: fr.height });
      const url = svgMaskUrl(fr.width, fr.height, deskPath(fr.width, fr.height, cards, keep, cardRadius(gap)));
      desk.style.maskImage = url;
      desk.style.setProperty("-webkit-mask-image", url);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(frame);
    ro.observe(shell);
    for (const el of Array.from(shell.children)) ro.observe(el);
    return () => ro.disconnect();
  }, [gap, tbStyle, showTitleBar, immersive, showNav, showContext, sbw, navWidth, contextWidth, page]);

  return (
    <div
      ref={frameRef}
      className={styles.frame}
      data-titlebar={showTitleBar || undefined}
      data-immersive={immersive || undefined}
      data-overlay={overlay || undefined}
      data-merged={merged || undefined}
      data-gap={gap || undefined}
      style={gap ? ({ "--gap": `${gap}px`, "--sbw": `${sbw}px` } as React.CSSProperties) : undefined}
      onMouseDown={onDeskDown}
    >
    {showTitleBar && (
      <TitleBar
        navShown={layout?.showNav ?? false}
        onToggleNav={toggleNav}
        contextShown={layout?.showContext ?? false}
        onToggleContext={toggleContext}
        // 新用户引导盖住了两侧栏：标题栏也不再分出侧栏那一段，整条和引导页同色
        merged={merged ? (onboarding ? { navWidth: 0, contextWidth: 0 } : band) : undefined}
        overlay={overlay}
        autoHide={immersive}
      />
    )}
    {immersive &&
      (merged ? (
        <div className={overlay ? styles.zoneOverlay : styles.zoneSpace} aria-hidden>
          <ColumnBand className={styles.zoneBand} navWidth={band.navWidth} contextWidth={band.contextWidth} drag={false} />
        </div>
      ) : (
        <div className={styles.zoneSpace} aria-hidden />
      ))}
    {onboarding && <Onboarding onFinish={() => setOnboarding(false)} />}
    <div id={SCROLL_ID} className={styles.scroller} onMouseDown={onTopStripDown}>
    <div
      ref={shellRef}
      className={styles.shell}
      data-nav={showNav || undefined}
      data-context={showContext || undefined}
      style={{ "--nav-w": `${navWidth}px`, "--context-w": `${contextWidth}px` } as React.CSSProperties}
    >
      {showNav && (
        <div className={styles.side} data-ui="side">
          <ResizeHandle
            side="left"
            label={tr("拖动调整左侧导航宽度（双击恢复默认）")}
            width={navWidth}
            min={NAV_MIN}
            max={maxSide(showContext ? contextWidth : 0)}
            defaultWidth={NAV_DEFAULT}
            onPreview={setNavW}
            onCommit={(w) => {
              useSettings.getState().updateLayout({ navWidth: w });
              setNavW(null);
            }}
          />
          {reading ? (
            <div ref={setReaderNav} className={styles.readerNav} />
          ) : (
            <SideNav
              onFocusSearch={focusSearch}
              onOpenHistory={() => go("history")}
              onOpenWordbook={() => go("wordbook")}
              onOpenSearch={() => go("search")}
              onOpenReader={() => go("reader")}
              onOpenLibrary={() => setLibraryOpen(true)}
              onOpenSettings={() => go("settings")}
              onOpenBatch={() => useBatch.getState().openDialog()}
              onSwitchProfile={(id) => void switchProfile(id)}
              onLookup={lookupWord}
            />
          )}
        </div>
      )}

      <main
        className={styles.main}
        data-page={page}
        // 左栏浮在正文上时，点正文就收起。栏里的内容是阅读页挂过去的，事件也会冒到这里，要按实际位置分
        onPointerDown={(e) => floatNav && peekNav && e.currentTarget.contains(e.target as Node) && setSide("nav", false)}
      >
        {!immersive && <HotkeyNotice status={capture} />}
        {!immersive && <BatchResumeNotice />}
        {settingsError && (
          <p role="alert" className={styles.error}>
            {tr("设置读取失败：{error}", { error: settingsError })}
          </p>
        )}
        <div hidden={page !== "lookup"}>
          <LookupPage
            ref={lookupPage}
            onOpenLibrary={() => setLibraryOpen(true)}
            onOpenSearch={() => go("search")}
            showJumpBar={layout?.showJumpBar ?? true}
            // 只留查词相关的按钮，历史、生词本、设置从左侧导航或 Ctrl+H / Ctrl+B / Ctrl+, 进入
            actions={
              <>
                <button type="button" className={styles.iconBtn} data-ui="tool" aria-label={tr("词典库")} title={tr("词典库（Ctrl+L）")} onClick={() => setLibraryOpen(true)}>
                  <LibraryIcon />
                </button>
                <button type="button" className={styles.iconBtn} data-ui="tool" aria-label={tr("设置")} title={tr("设置（Ctrl+,）")} onClick={() => go("settings")}>
                  <GearIcon />
                </button>
                <button
                  type="button"
                  className={styles.iconBtn} data-ui="tool"
                  aria-label={tr("卡片墙")}
                  aria-pressed={layout?.cardWall ?? false}
                  title={tr(layout?.cardWall ? "退出卡片墙（Ctrl+Shift+W）" : "卡片墙：词典卡片铺满整个界面（Ctrl+Shift+W）")}
                  onClick={toggleWall}
                >
                  <WallIcon />
                </button>
                <button type="button" className={styles.iconBtn} data-ui="tool" aria-label={tr("沉浸模式")} title={tr("沉浸模式（F11）")} onClick={() => useImmersive.getState().enter()}>
                  <ImmersiveIcon />
                </button>
              </>
            }
          />
        </div>
        <Suspense fallback={null}>
          {page === "history" && <HistoryPage active onLookup={lookupWord} />}
          {page === "wordbook" && <WordbookPage active onLookup={lookupWord} />}
          {page === "search" && <SearchPage active onLookup={lookupWord} />}
          {page === "reader" && <ReaderPage />}
          {page === "settings" && <SettingsPage onBack={focusSearch} onOpenThemes={() => go("themes")} />}
          {page === "themes" && <ThemeLibraryPage onBack={() => go("settings")} />}
        </Suspense>
      </main>

      {showContext && (
        <div className={`${styles.side} ${styles.context}`}>
          <ResizeHandle
            side="right"
            label={tr("拖动调整右侧栏宽度（双击恢复默认）")}
            width={contextWidth}
            min={CONTEXT_MIN}
            max={maxSide(showNav ? navWidth : 0)}
            defaultWidth={CONTEXT_DEFAULT}
            onPreview={setCtxW}
            onCommit={(w) => {
              useSettings.getState().updateLayout({ contextWidth: w });
              setCtxW(null);
            }}
          />
          {page === "reader" ? <div ref={setReaderSide} className={styles.readerSide} /> : <ContextPanel onLookup={lookupWord} />}
        </div>
      )}

      {showStatus && (
        <div className={styles.status}>
          <StatusBar capture={capture} />
        </div>
      )}

      <LibraryDialog open={libraryOpen} onClose={() => setLibraryOpen(false)} />
      <TrayHint />
      <Hint id="nav" anchor="nav" show={showTitleBar && !(layout?.showNav ?? false) && !immersive && page === "lookup" && idleLookup}>
        {tr("阅读、生词本、设置都在左侧导航里：点这里或按 Ctrl+\\ 打开。")}
      </Hint>
      <PdfImportProgress />
      <WeeklyDialog />
      <QuoteCardDialog />
      <Toast />
      <UpdateBanner />
      <BatchDialog />
      {!immersive && <BatchChip />}
      {!immersive && <StudyJobChip />}
      {immersive && (
        <ImmersiveBar
          revealOnHover={immersivePrefs?.revealOnHover ?? true}
          fill={immersiveFill}
          overlay={overlay}
          onLookupPage={page === "lookup"}
          onBackToLookup={() => go("lookup")}
          onWordbook={() => go("wordbook")}
          onExport={() => lookupPage.current?.openExport()}
          onSettings={() => {
            go("settings");
            scrollRoot().scrollTo(0, 0);
          }}
        />
      )}
    </div>
    </div>
    {gap > 0 && <div ref={deskRef} className={styles.desk} aria-hidden />}
    </div>
  );
}
