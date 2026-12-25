// 设置页：左侧六个大类，右侧一次显示一类，类里几节从上到下排；改动立即生效，300ms 防抖写回 settings.json。
// 完整的主题库（18 套内置 + 自定义）在单独的页面（routes/themes）。

import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { PanelSettings } from "./PanelSettings";
import { ProfileSettings } from "./ProfileSettings";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useCaptureStatus } from "../../components/HotkeyNotice";
import { htmlToMarkdown, sourceLine } from "../../copy/convert";
import { BackupSettings } from "../../backup/BackupSettings";
import { SearchSettings } from "./SearchSettings";
import { useUpdater } from "../../stores/updater";
import { appPaths, checkUpdate, type AppPaths, type UpdateInfo, type Copy, type ExportPrefs, type Immersive, type Layout, type LayoutPreset } from "../../ipc/settings";
import { useSettings } from "../../stores/settings";
import { useDicts } from "../../stores/dicts";
import { exportStyleChoices, PAPER_CHOICES } from "../../components/ExportStyleOptions";
import type { ExportStyle, Paper } from "../../export-templates/template";
import { GroupIcon } from "../../components/icons";
import { ThemeThumb } from "../../components/ThemeThumb";
import { HEADWORD_FONTS, headwordStack } from "../../theme/fonts";
import { FontLicenses } from "./FontLicenses";
import { ACCENTS, allThemes, findTheme, type CustomTheme } from "../../theme/themes";
import { useAppliedTheme } from "../../theme/useApplyTheme";
import { formatHotkey } from "./hotkey";
import { AppKeys } from "./AppKeys";
import { scrollRoot } from "../../windows/main/scroll";
import { titleBarFlags, titleBarStyle, type TitleBarStyle } from "../../windows/main/titleBarStyle";
import styles from "./SettingsPage.module.css";
import { tr } from "../../i18n";
import { motionReduced } from "../../theme/motion";
import { AiSettings } from "./AiSettings";
import { groupOf, GROUPS, type SectionId } from "./groups";
import { Card, Fold, reveal, Row, Section, Select, Slider, Toggle } from "./rows";
import { useSettingsTarget } from "../../stores/settingsTarget";
import { LibraryPanel } from "../../components/LibraryDialog";
import { ReadingSettings } from "../reader/ReaderAa";
import { ReadingAutoSave } from "./ReadingAutoSave";
import { collectSettings, searchSettings, type SettingEntry } from "./settingsSearch";

const PRESETS: Array<{ id: LayoutPreset; name: string; hint: string; regions: Partial<Layout> }> = [
  { id: "compact", name: "简洁单栏", hint: "搜索框 + 词典卡片流", regions: { showNav: false, showContext: false, showStatusBar: false } },
  { id: "two-column", name: "双栏", hint: "导航 + 结果", regions: { showNav: true, showContext: false, showStatusBar: true } },
  { id: "three-column", name: "三栏", hint: "导航 + 结果 + 上下文", regions: { showNav: true, showContext: true, showStatusBar: true } },
];

/** 固定的应用内快捷键，只读说明；可改的见 src/keys.ts 与 AppKeys */
const SHORTCUTS: Array<[string, string]> = [
  ["↑ ↓", "候选 / 义项移动"],
  ["Tab / Shift+Tab", "下一本 / 上一本词典"],
  ["Ctrl+1 … 9", "切换场景配置组"],
  ["F11 / Esc", "进入 / 退出沉浸模式"],
  ["鼠标侧键 · Alt+← / Alt+→", "主窗口：后退 / 前进（回到刚才查的词或页面）"],
  ["Enter", "查词小窗：展开到主窗口（改过词时先在小窗里查）"],
  ["Tab / Shift+Tab", "查词小窗：下一本 / 上一本词典"],
  ["Alt+← / Alt+→", "查词小窗：语境句向前 / 向后多带一句"],
  ["Esc", "查词小窗：关闭"],
];

const COPY_SAMPLE = `<span class="phon">/juːˈbɪk.wɪ.təs/</span> <i>adj.</i>
<div class="sense">appearing or found everywhere, often at the same time
  <span class="x">Phone screens have become ubiquitous on the morning commute.</span></div>
<img src="https://example.org/commute.png" alt="插图">`;

/** 查词小窗用哪组词典：跟随当前场景配置组，或固定某一组（小窗窄，常用来放少几部简明词典） */
function PopupDicts() {
  const value = useSettings((s) => s.settings?.capture?.popupProfile) ?? "";
  const picked = useSettings((s) => s.settings?.capture?.popupDicts);
  const active = useSettings((s) => s.settings?.activeProfile);
  const update = useSettings((s) => s.update);
  const profiles = useDicts((s) => s.profiles);
  const dicts = useDicts((s) => s.dicts);
  const loaded = useDicts((s) => s.loaded);
  const refresh = useDicts((s) => s.refresh);
  useEffect(() => {
    if (!loaded) void refresh();
  }, [loaded, refresh]);
  // 选的组被删了：显示成跟随
  const current = value === "custom" || profiles.some((p) => p.id === value) ? value : "";
  const onChange = (v: string) => {
    // 第一次切到自选：先按当前配置组勾好，再让用户增减
    if (v === "custom" && !picked?.length && active) {
      update({ capture: { popupProfile: v, popupDicts: dicts.filter((d) => d.profiles.includes(active)).map((d) => d.id) } });
    } else update({ capture: { popupProfile: v } });
  };
  return (
    <Select
      label="查词小窗的词典"
      hint="只影响划词弹出的查词小窗，主窗口照旧按当前配置组查。选「自选词典」后，「场景配置组」表格最右边多出「查词小窗」一列，勾上小窗要查的词典即可（比如只留两三部简明词典）；顺序和词典库一致。"
      value={current}
      options={[["", "跟随当前配置组"], ["custom", "自选词典"], ...profiles.map((p) => [p.id, tr("配置组「{name}」· {n} 部", { name: p.name, n: p.dictCount })] as [string, string])]}
      onChange={onChange}
    />
  );
}

/** 关于 › 检查更新：安装版有新版本时直接「更新并重启」（进度和主窗口右下角的更新条共用），便携版去发布页下载 */
function UpdateCheck({ store }: { store: boolean }) {
  const [state, setState] = useState<{ kind: "idle" | "busy" } | { kind: "done"; info: UpdateInfo } | { kind: "error"; message: string }>({ kind: "idle" });
  const phase = useUpdater((s) => s.phase);
  const run = async () => {
    setState({ kind: "busy" });
    try {
      const info = await checkUpdate(false);
      if (info) setState({ kind: "done", info });
      else setState({ kind: "idle" });
    } catch (e) {
      setState({ kind: "error", message: String(e) });
    }
  };
  const updating = phase.kind === "downloading" || phase.kind === "installing";
  const status = updating
    ? phase.kind === "installing"
      ? tr("正在安装 {v}…", { v: phase.version })
      : tr("正在下载 {v}…", { v: phase.version }) + (phase.percent !== null ? ` ${phase.percent}%` : "")
    : phase.kind === "error"
      ? tr("更新没有成功：{e}", { e: phase.message })
      : state.kind === "busy"
        ? tr("正在检查…")
        : state.kind === "error"
          ? state.message
          : state.kind === "done"
            ? state.info.newer
              ? tr("有新版本 {v}", { v: state.info.latest ?? "" })
              : state.info.latest
                ? tr("已是最新版本")
                : tr("还没有公开发布的版本")
            : tr("从 GitHub 发布页读取最新版本号，不上传任何数据");
  const info = state.kind === "done" && state.info.newer ? state.info : null;
  if (store)
    return <Row label={tr("检查更新")} note={tr("从 Microsoft Store 安装的版本由商店自动更新")} />;
  return (
    <Row label={tr("检查更新")} note={status} noteRole="status">
      {updating ? null : info?.canInstall ? (
        <span className={styles.buttons}>
          <button type="button" className={styles.primary} onClick={() => void useUpdater.getState().install(info)}>
            {phase.kind === "error" ? tr("重试") : tr("更新并重启")}
          </button>
          {info.url && (
            <button type="button" className={styles.ghost} onClick={() => info.url && void openUrl(info.url)}>
              {tr("更新说明 ↗")}
            </button>
          )}
        </span>
      ) : info?.url ? (
        <button type="button" className={styles.ghost} onClick={() => info.url && void openUrl(info.url)}>
          {tr("去下载 ↗")}
        </button>
      ) : (
        <button type="button" className={styles.ghost} disabled={state.kind === "busy"} onClick={() => void run()}>
          {tr("检查更新")}
        </button>
      )}
    </Row>
  );
}

/**
 * 关于 › 意见反馈：打开 GitHub 的新建 issue 页，描述框里预先填好两个问题和版本号。
 * 只是在浏览器里打开一个网址，软件本身不发送任何东西；提交要用户自己登录 GitHub 点按钮。
 */
function Feedback({ version, portable }: { version?: string; portable?: boolean }) {
  const open = () => {
    const env = [`词镜 Lens v${version ?? "?"}`, portable ? tr("便携版") : tr("安装版"), "Windows"].join(" · ");
    const body = [`**${tr("你希望词镜做什么？")}**`, "", "", `**${tr("这对你有什么帮助？")}**`, "", "", "---", env].join("\n");
    void openUrl(`https://github.com/jacknnnbauer/lens/issues/new?body=${encodeURIComponent(body)}`);
  };
  return (
    <Row label={tr("意见反馈")} note={tr("在 GitHub 上新建一条反馈（需要 GitHub 账号）")}>
      <button type="button" className={styles.ghost} onClick={open}>
        {tr("提意见 ↗")}
      </button>
    </Row>
  );
}

/** 全局快捷键录制框。`kind`：划词查词 / 截图取词（截图取词按 Backspace 可以关掉） */
function HotkeyField({ value, onSave, kind = "lookup" }: { value: string; onSave: (v: string) => void; kind?: "lookup" | "ocr" }) {
  const [recording, setRecording] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const captureStatus = useCaptureStatus();
  const status =
    captureStatus &&
    (kind === "ocr"
      ? { hotkey: captureStatus.ocrHotkey, hotkeyRegistered: captureStatus.ocrRegistered, hotkeyError: captureStatus.ocrError }
      : captureStatus);
  const btn = useRef<HTMLButtonElement>(null);
  const statusId = `hotkey-status-${kind}`;

  return (
    <div className={styles.hotkey}>
      <button
        ref={btn}
        type="button"
        className={styles.recorder}
        data-recording={recording || undefined}
        aria-describedby={statusId}
        onClick={() => {
          setRecording(true);
          setMessage(null);
        }}
        onBlur={() => setRecording(false)}
        onKeyDown={(e) => {
          if (!recording) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Escape" && !e.ctrlKey && !e.altKey) {
            setRecording(false);
            return;
          }
          if (kind === "ocr" && (e.key === "Backspace" || e.key === "Delete") && !e.ctrlKey && !e.altKey && !e.shiftKey) {
            setRecording(false);
            setMessage(null);
            if (value) onSave("");
            return;
          }
          const r = formatHotkey(e);
          if (!r) return;
          if (!r.ok) {
            setMessage(r.reason);
            return;
          }
          setRecording(false);
          setMessage(null);
          if (r.value !== value) onSave(r.value);
        }}
      >
        {recording ? (kind === "ocr" ? tr("请按下新的组合键…（Esc 取消，Backspace 关闭）") : tr("请按下新的组合键…（Esc 取消）")) : value ? <kbd>{value}</kbd> : tr("已关闭")}
      </button>
      <span id={statusId} className={styles.hint} role="status">
        {message ??
          (value && status?.hotkey === value
            ? status.hotkeyRegistered
              ? tr("已生效")
              : tr("未生效：{reason}", { reason: status.hotkeyError ?? tr("注册失败") })
            : "")}
      </span>
    </div>
  );
}

const NO_CUSTOM: CustomTheme[] = [];
/** 外观里直接列出的主题；其余在主题库 */
const QUICK_THEMES = ["paper", "light", "dark"];

export function SettingsPage({ onBack, onOpenThemes }: { onBack: () => void; onOpenThemes: () => void }) {
  const settings = useSettings((s) => s.settings);
  const update = useSettings((s) => s.update);
  const updateNow = useSettings((s) => s.updateNow);
  const appliedTheme = useAppliedTheme((s) => s.theme) ?? "paper";
  const [current, setCurrent] = useState<string>("library");
  const group = groupOf(current);
  const [paths, setPaths] = useState<AppPaths | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SettingEntry[]>([]);

  // 有搜索词就重新从页面上读一遍设置项（开关会随别的设置出现、消失）
  useEffect(() => {
    setResults(query.trim() && body.current ? searchSettings(collectSettings(body.current), query) : []);
  }, [query]);

  // 设置页里按 Ctrl+F 到搜索框
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        searchBox.current?.focus();
        searchBox.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /** 收着的展开，再滚过去；隔着大类的直接到，免得一路翻过去 */
  const goTo = (el: HTMLElement | null, block: ScrollLogicalPosition = "center") => {
    const section = el?.closest("section[id^='set-']")?.id.replace(/^set-/, "");
    if (!el || !section) return;
    const smooth = groupOf(section) === group && !motionReduced();
    reveal(el);
    el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block });
  };
  /** 搜索结果跳过去以后淡淡地亮一下 */
  const flash = (el: HTMLElement | null) => {
    goTo(el);
    if (!el) return;
    el.removeAttribute("data-found");
    void el.offsetWidth;
    el.setAttribute("data-found", "");
    window.setTimeout(() => el.removeAttribute("data-found"), 2000);
  };

  // 从别处点「去设置」过来的：停在那一节
  const target = useSettingsTarget((s) => s.id);
  useEffect(() => {
    if (!target || settings === null) return;
    useSettingsTarget.setState({ id: "" });
    requestAnimationFrame(() => goTo(document.getElementById(target), "start"));
  }, [target, settings === null]);

  useEffect(() => {
    appPaths().then(setPaths, () => setPaths(null));
  }, []);

  // 滚动时左边高亮当前那一节：上沿已越过窗口上方 1/4 处的最后一节；滚到底时取最后一节
  useEffect(() => {
    const root = body.current;
    if (!root) return;
    const onScroll = () => {
      const sections = Array.from(root.querySelectorAll<HTMLElement>("section[id^='set-']"));
      const scroller = scrollRoot();
      const atBottom = scroller.scrollTop > 0 && scroller.clientHeight + scroller.scrollTop >= scroller.scrollHeight - 4;
      const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 4;
      const hit = atBottom ? sections[sections.length - 1] : sections.filter((s) => s.getBoundingClientRect().top <= line).pop();
      setCurrent((hit ?? sections[0])?.id.replace(/^set-/, "") ?? "library");
    };
    onScroll();
    const scroller = scrollRoot();
    scroller.addEventListener("scroll", onScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", onScroll);
  }, [settings === null]);

  const copy = settings?.copy;
  const mdPreview = useMemo(() => {
    if (!copy) return "";
    const md = htmlToMarkdown(COPY_SAMPLE, { includeExamples: copy.includeExamples, imagesAsLinks: copy.mdImagesAsLinks });
    return `## ubiquitous\n${md}${copy.appendSource ? `\n\n${sourceLine("md", { dict: tr("牛津高阶"), headword: "ubiquitous" })}` : ""}`;
  }, [copy]);

  if (!settings) return null;
  const { appearance: a, layout: l, immersive: im, capture: cap, export: ex } = settings;
  const setA = (p: Partial<typeof a>) => update({ appearance: p });
  const headwordFont = a.headwordFont || "theme";
  const setL = (p: Partial<Layout>) => update({ layout: p });
  const setI = (p: Partial<Immersive>) => update({ immersive: p });
  const setC = (p: Partial<Copy>) => update({ copy: p });
  const setE = (p: Partial<ExportPrefs>) => update({ export: p });
  const customs = settings.customThemes ?? NO_CUSTOM;
  const themes = allThemes(customs);
  const quick = themes.filter((t) => QUICK_THEMES.includes(t.id));
  const lightThemes = themes.filter((t) => !t.dark);
  const darkThemes = themes.filter((t) => t.dark);
  const thumbAccent = a.accent;
  const chosen = findTheme(a.theme, customs);
  const otherChosen = !a.followSystem && chosen && !QUICK_THEMES.includes(chosen.id) ? chosen : null;
  const appliedInfo = findTheme(appliedTheme, customs);
  const themeName = (t: { name: string; custom?: unknown }) => (t.custom ? t.name : tr(t.name));

  const views: Record<SectionId, ReactNode> = {
    library: (
      <section id="set-library" className={styles.section} aria-labelledby="h-library">
        <LibraryPanel titleId="h-library" />
      </section>
    ),
    online: (
      <Section id="online" title={tr("在线词典")} intro={tr("添加在线词典、填写 API Key 在上面的「词典库」。")}>
        <Card title={tr("查询方式")}>
          <Select
            label="默认查询时机"
            hint="每次都查：结果最全，会多发网络请求。本地词典没有结果时才查：快，而且尽量少联网。手动点击才查：卡片上显示「查询」按钮。也可以在词典库里给每部词典单独设置。"
            value={settings.online.trigger}
            options={[
              ["always", "每次都查"],
              ["localMiss", "本地词典没有结果时才查"],
              ["manual", "手动点击才查"],
            ]}
            onChange={(v) => update({ online: { trigger: v } })}
          />
          <Select
            label="请求超时"
            hint="超时不会拖慢本地词典的结果"
            value={settings.online.timeoutMs}
            options={[
              [3000, "3 秒"],
              [5000, "5 秒"],
              [10000, "10 秒"],
            ]}
            onChange={(v) => update({ online: { timeoutMs: v } })}
          />
          <Select
            label="结果缓存"
            hint="联网失败时显示过期的缓存，并标注获取时间"
            value={settings.online.cacheDays}
            options={[
              [7, "7 天"],
              [30, "30 天"],
              [-1, "永久"],
              [0, "不缓存"],
            ]}
            onChange={(v) => update({ online: { cacheDays: v } })}
          />
          <Toggle
            label="vocabulary.com 真实例句"
            hint="右侧栏和 vocabulary.com 词典卡片里的例句与发音。来自 vocabulary.com 网站的公开接口（非官方），可能随时失效；关闭后不再联网获取"
            checked={settings.online.vocabExamples ?? true}
            onChange={(v) => update({ online: { vocabExamples: v } })}
          />
        </Card>
      </Section>
    ),
    profiles: <ProfileSettings />,
    search: <SearchSettings />,
    look: (
      <Section id="look" title={tr("主题与字体")}>
        <Card title={tr("主题")}>
          <div className={styles.pad}>
            <div className={styles.cards4}>
              {quick.map((t) => (
                <label key={t.id} className={styles.choice} data-checked={(!a.followSystem && a.theme === t.id) || undefined}>
                  <ThemeThumb theme={t} accent={thumbAccent} />
                  <span className={styles.choiceLabel}>
                    <input type="radio" name="theme" className="sr-only" checked={!a.followSystem && a.theme === t.id} onChange={() => setA({ theme: t.id, followSystem: false })} />
                    {tr(t.name)}
                  </span>
                </label>
              ))}
              <label className={styles.choice} data-checked={a.followSystem || undefined}>
                <span className={styles.split} aria-hidden="true">
                  <ThemeThumb theme={lightThemes.find((t) => t.id === a.lightTheme) ?? lightThemes[0]} accent={thumbAccent} />
                  <ThemeThumb theme={darkThemes.find((t) => t.id === a.darkTheme) ?? darkThemes[0]} accent={thumbAccent} />
                </span>
                <span className={styles.choiceLabel}>
                  <input type="radio" name="theme" className="sr-only" checked={a.followSystem} onChange={() => setA({ followSystem: true })} />
                  {tr("跟随系统")}
                </span>
              </label>
            </div>
          </div>
          {a.followSystem && <Select label="亮色时使用" value={a.lightTheme} options={lightThemes.map((t) => [t.id, themeName(t)] as [string, string])} onChange={(v) => setA({ lightTheme: v })} />}
          {a.followSystem && <Select label="暗色时使用" value={a.darkTheme} options={darkThemes.map((t) => [t.id, themeName(t)] as [string, string])} onChange={(v) => setA({ darkTheme: v })} />}
          <Row
            label={tr("主题库")}
            hint={tr("主题库还有分栏、繁花、宣纸、护眼棕、霜蓝、墨水屏、午夜蓝、高对比等主题，也可以自己调色、导入导出。")}
            note={otherChosen ? tr("正在使用主题库中的「{name}」", { name: themeName(otherChosen) }) : undefined}
          >
            <button type="button" className={styles.ghost} onClick={onOpenThemes}>
              {tr("打开主题库 · {n} 套", { n: themes.length })}
            </button>
          </Row>
          <Row
            label={tr("强调色")}
            hint={
              appliedInfo && !appliedInfo.accentable
                ? tr("当前主题「{name}」自带强调色，这里的选择只对纸本、冷白、石墨生效。", { name: themeName(appliedInfo) })
                : tr("每种强调色在亮色、暗色主题下各有一套值，保证文字对比度。")
            }
          >
            <span className={styles.accents} role="radiogroup" aria-label={tr("强调色")}>
              {ACCENTS.map((ac) => (
                <label key={ac.id} className={styles.accent} title={tr(ac.name)}>
                  <input type="radio" name="accent" className="sr-only" aria-label={tr(ac.name)} checked={a.accent === ac.id} onChange={() => setA({ accent: ac.id })} />
                  <span className={styles.dot} data-theme={appliedInfo?.accentable ? appliedTheme : appliedInfo?.dark ? "dark" : "paper"} data-accent={ac.id} aria-hidden="true" />
                </label>
              ))}
            </span>
          </Row>
        </Card>
        <Card title={tr("字体")}>
          <Row label={tr("词头字体")} hint={tr("查词结果上方的大字、生词本里的词。选「不显示」时查词页没有这一行。")}>
            <select aria-label={tr("词头字体")} value={headwordFont} style={{ fontFamily: headwordStack(headwordFont) ?? undefined }} onChange={(e) => setA({ headwordFont: e.target.value })}>
              <option value="theme">{tr("跟随主题")}</option>
              {HEADWORD_FONTS.map((f) => (
                <option key={f} value={f} style={{ fontFamily: headwordStack(f) ?? undefined }}>
                  {f}
                </option>
              ))}
              <option value="none">{tr("不显示")}</option>
            </select>
          </Row>
          <Select
            label="中文字体"
            hint="只管 Lens 自己写的字；词典里的释义一直是微软雅黑，阅读正文在阅读设置里选。"
            value={a.hanFont}
            options={[
              ["study", "词头宋体 · 译文楷体"],
              ["yahei", "都用微软雅黑"],
            ]}
            onChange={(v) => setA({ hanFont: v })}
          />
          <Select
            label="释义字体"
            value={a.glossFont}
            options={[
              ["serif", "衬线 · Newsreader + 微软雅黑"],
              ["sans", "无衬线 · Instrument Sans + 微软雅黑"],
            ]}
            onChange={(v) => setA({ glossFont: v })}
          />
          <Slider label="释义字号" value={a.glossFontSize} min={12} max={32} onChange={(v) => setA({ glossFontSize: v })} />
          <Slider label="界面缩放" hint="Ctrl + / Ctrl − / Ctrl 0 或 Ctrl + 滚轮也能调" value={a.uiZoom ?? 100} unit="%" min={80} max={150} step={10} onChange={(v) => setA({ uiZoom: v })} />
        </Card>
        <Card title={tr("界面与动画")}>
          {/* 语言名用各自的写法，不翻译 */}
          <Row label={<>{tr("界面语言")} · Language</>} asLabel>
            <select aria-label="Language" value={a.language} onChange={(e) => setA({ language: e.target.value as "zh" | "en" })}>
              <option value="zh">中文</option>
              <option value="en">English</option>
            </select>
          </Row>
          <Toggle label="减少动画" hint="滚动、展开、弹出都直接到位。Windows 里关了动画效果时，Lens 也会跟着减少" checked={a.reduceMotion ?? false} onChange={(v) => setA({ reduceMotion: v })} />
          <Toggle
            label="运行词典自带的脚本"
            hint="有的 mdx 词典靠脚本实现折叠展开、点喇叭发音等交互。脚本在隔离的沙盒里运行，碰不到 Lens 和你的文件"
            checked={a.dictScripts ?? true}
            onChange={(v) => setA({ dictScripts: v })}
          />
        </Card>
      </Section>
    ),
    layout: (
      <Section id="layout" title={tr("布局")}>
        <Card title={tr("布局预设")}>
          <div className={styles.pad} role="radiogroup" aria-label={tr("布局预设")}>
            <div className={styles.cards3}>
              {PRESETS.map((p) => (
                <label key={p.id} className={styles.choice} data-checked={l.preset === p.id || undefined}>
                  <span className={styles.layoutThumb} data-preset={p.id} aria-hidden="true">
                    <i />
                    <b>
                      <em />
                      <u />
                      <u />
                    </b>
                    <i />
                  </span>
                  <span className={styles.choiceLabel}>
                    <input type="radio" name="layout" className="sr-only" checked={l.preset === p.id} onChange={() => setL({ preset: p.id, ...p.regions })} />
                    {tr(p.name)}
                    <small>{tr(p.hint)}</small>
                  </span>
                </label>
              ))}
            </div>
          </div>
          <Toggle label="启动时回到简洁单栏" hint="不管上次用的是哪种布局" checked={l.startCompact} onChange={(v) => setL({ startCompact: v })} />
          <Select<TitleBarStyle>
            label="标题栏样式"
            value={titleBarStyle(l)}
            options={[
              ["classic", "经典：单独占一条"],
              ["merged", "融进侧栏：左右栏通到窗口顶端"],
              ["fill", "融进侧栏，中栏也铺满到窗口顶端"],
            ]}
            onChange={(v) => setL(titleBarFlags(v))}
          />
          <Toggle label="词头收进标题栏" hint="查词页往下滚、词头看不见以后，标题栏中间显示正在看的词，点它回到顶部" checked={l.headwordTag} onChange={(v) => setL({ headwordTag: v })} />
        </Card>
        <Card title={tr("显示哪些")}>
          <Toggle label="显示左侧导航" checked={l.showNav} onChange={(v) => setL({ showNav: v })} />
          <Toggle label="显示右侧上下文栏" checked={l.showContext} onChange={(v) => setL({ showContext: v })} />
          <Toggle label="显示状态栏" checked={l.showStatusBar} onChange={(v) => setL({ showStatusBar: v })} />
          <Toggle label="词典名称条" hint="查词结果上方一排词典名称，点一下跳到那本词典" checked={l.showJumpBar} onChange={(v) => setL({ showJumpBar: v })} />
          <Toggle
            label="当前语境"
            hint="有语境句时（划词、窗口内查词，或自己粘贴一句话），结果上方说明这个词在句中是哪个意思、依据是什么。查词小窗在「取词」里单独设置"
            checked={l.showContextSense ?? true}
            onChange={(v) => setL({ showContextSense: v })}
          />
          <Toggle label="词汇网络" hint="查词结果里把派生词、同根词、易混词、近义词画成一张网，点任何一个词就查它（离线）" checked={l.showWordFamily ?? true} onChange={(v) => setL({ showWordFamily: v })} />
          {(l.showWordFamily ?? true) && (
            <Select
              label="词汇网络的显示方式"
              value={l.wordFamilyView ?? "graph"}
              options={[
                ["graph", "放射图"],
                ["table", "表格（词性 + 中文释义）"],
              ]}
              onChange={(v) => setL({ wordFamilyView: v })}
            />
          )}
          <Toggle label="义项图谱（实验）" hint="查词结果上方把几部词典的义项对齐，显示共识与差异" checked={l.showSenseAtlas} onChange={(v) => setL({ showSenseAtlas: v })} />
        </Card>
        <Card title={tr("卡片墙")} hint={tr("各词典卡片按自身长短铺满整个界面：第一排上沿对齐，同一列上下紧挨，列底参差。查词页工具栏的卡片墙按钮或 Ctrl+Shift+W 一键开关。")}>
          <Toggle label="使用卡片墙" checked={l.cardWall} onChange={(v) => setL({ cardWall: v })} />
          <Select
            label="每列宽度"
            value={l.wallColumn}
            options={[
              [300, "窄（300 px，列多）"],
              [380, "适中（380 px）"],
              [460, "宽（460 px，列少）"],
            ]}
            onChange={(v) => setL({ wallColumn: v })}
          />
          <Select
            label="卡片最大高度"
            value={l.wallMaxHeight}
            options={[
              [0, "不限（显示完整词条）"],
              [480, "480 px，超出在卡片内滚动"],
              [640, "640 px，超出在卡片内滚动"],
              [800, "800 px，超出在卡片内滚动"],
            ]}
            onChange={(v) => setL({ wallMaxHeight: v })}
          />
        </Card>
        <PanelSettings />
      </Section>
    ),
    immersive: (
      <Section id="immersive" title={tr("沉浸模式")} intro={tr("只留下单词和释义；按 F11 进入，Esc 或 F11 退出")}>
        <Card title={tr("隐藏哪些")}>
          <Toggle label="隐藏标题栏" checked={im.hideTitleBar} onChange={(v) => setI({ hideTitleBar: v, borderless: v })} />
          <Toggle label="隐藏状态栏" hint="只想去掉状态栏，不需要完整的沉浸模式？用上面「布局」里的「显示状态栏」开关即可。" checked={im.hideStatusBar} onChange={(v) => setI({ hideStatusBar: v })} />
          <Toggle label="隐藏左侧导航与右侧栏" checked={im.hideSidebars} onChange={(v) => setI({ hideSidebars: v })} />
          <Toggle label="隐藏跳转条与复制按钮" checked={im.hideCardChrome} onChange={(v) => setI({ hideCardChrome: v })} />
          <Toggle label="鼠标移到顶部时浮现工具栏" checked={im.revealOnHover} onChange={(v) => setI({ revealOnHover: v })} />
        </Card>
        <Card title={tr("窗口与正文")}>
          <Select
            label="窗口方式"
            value={im.fullscreen ? "full" : "window"}
            options={[
              ["window", "保持窗口大小"],
              ["full", "全屏"],
            ]}
            onChange={(v) => setI({ fullscreen: v === "full" })}
          />
          <Select
            label="正文宽度"
            value={im.width}
            options={[
              [720, "720 px（推荐）"],
              [600, "600 px"],
              [900, "900 px"],
              [0, "不限"],
            ]}
            onChange={(v) => setI({ width: v })}
          />
          <Select label="沉浸时使用主题" value={im.theme ?? ""} options={[["", "跟随当前主题"], ...themes.map((t) => [t.id, t.name] as [string, string])]} onChange={(v) => setI({ theme: v || null })} />
          <Toggle label="启动时直接进入沉浸模式" checked={im.onStartup} onChange={(v) => setI({ onStartup: v })} />
        </Card>
      </Section>
    ),
    capture: (
      <Section id="capture" title={tr("取词")} intro={tr("在别的软件里选中文字来查词。")}>
        <Card title={tr("划词小窗")}>
          <Toggle label="Ctrl+C+C 划词" hint="连按两次复制即查词，任何程序都能用" checked={cap.doubleCopy} onChange={(v) => void updateNow({ capture: { doubleCopy: v } })} />
          <Select
            label="取词等待"
            hint="取词超过等待时间仍未拿到语境句时先弹窗，用剪贴板里的文字查词。"
            value={cap.timeoutMs}
            options={[
              [100, "100 ms（更快弹出）"],
              [150, "150 ms（推荐）"],
              [300, "300 ms"],
              [500, "500 ms（较慢的程序）"],
            ]}
            onChange={(v) => update({ capture: { timeoutMs: v } })}
          />
          <PopupDicts />
          <Toggle
            label="小窗显示「当前语境」"
            hint="划词弹出的小窗顶部，说明这个词在句中是哪个意思；关掉后小窗只显示词典释义，主窗口不受影响"
            checked={cap.popupContextSense ?? settings.layout?.showContextSense ?? true}
            onChange={(v) => update({ capture: { popupContextSense: v } })}
          />
        </Card>
        <Card title={tr("窗口里")}>
          <Select
            label="窗口内查词"
            hint="在 Lens 里的释义、真实例句、AI 例句、COCA 搭配和生词本语境句中查词：直接跳到查词页查这个词（在查词小窗里则原地换词），并记下所在句子，收藏时一并保存。双击：最不影响正常操作；单击：点一下就查，像 Kindle；划词：拖选一个词或短语后松开即查（也可双击选词）。按钮、链接、输入框不受影响。"
            value={cap.inAppTrigger ?? "dblclick"}
            options={[
              ["dblclick", "双击查词（推荐）"],
              ["click", "单击查词"],
              ["drag", "划词查词"],
              ["off", "关闭"],
            ]}
            onChange={(v) => update({ capture: { inAppTrigger: v } })}
          />
        </Card>
        <Card
          title={tr("自动收藏")}
          hint={tr("自动：查到释义后收进生词本（划词时连同当时的语境句）；已在生词本里的词只追加语境。主窗口里只有确定的查询才算（按 Enter、点候选、点链接、窗口内划词），打字过程中的联想不算。")}
        >
          <Toggle label="划词时加入生词本" checked={cap.autoSave} onChange={(v) => update({ capture: { autoSave: v } })} />
          <Toggle label="主窗口查词时加入生词本" checked={settings.wordbook?.autoSaveLookup ?? false} onChange={(v) => update({ wordbook: { autoSaveLookup: v } })} />
          <ReadingAutoSave />
          <Toggle
            label="查不到的词也能收藏"
            hint="词典里没有的词组（如 first year）也能收进生词本，连同语境句；释义留空，到生词本里自己写"
            checked={settings.wordbook?.saveUnmatched ?? true}
            onChange={(v) => update({ wordbook: { saveUnmatched: v } })}
          />
        </Card>
      </Section>
    ),
    shortcuts: (
      <Section id="shortcuts" title={tr("快捷键")} intro={tr("点一下组合键，再按下新的就能更换。")}>
        <Card title={tr("在任何程序里")}>
          <Row label={tr("全局划词快捷键")} hint={tr("在任何程序里选中文字后按下，弹出查词窗口；点击后按下新组合键即可更换")}>
            <HotkeyField value={cap.hotkey} onSave={(v) => void updateNow({ capture: { hotkey: v } })} />
          </Row>
          <Row label={tr("截图取词快捷键")} hint={tr("扫描版 PDF、图片、视频字幕这类复制不了文字的地方：按下后框选或直接点词，用 Windows 自带的文字识别，不联网")}>
            <HotkeyField kind="ocr" value={cap.ocrHotkey ?? ""} onSave={(v) => void updateNow({ capture: { ocrHotkey: v } })} />
          </Row>
        </Card>
        <Card title={tr("只在 Lens 窗口里")}>
          <AppKeys />
        </Card>
        <Card title={tr("固定快捷键")}>
          <table className={styles.keys}>
            <caption className="sr-only">{tr("应用内快捷键")}</caption>
            <tbody>
              {SHORTCUTS.map(([k, what]) => (
                <tr key={`${k}·${what}`}>
                  <th scope="row">{tr(what)}</th>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </Section>
    ),
    reading: (
      <Section id="reading" title={tr("阅读版面")} intro={tr("和读书时右上角的 Aa 是同一份设置，在哪边改都一样。")}>
        <Card title={tr("正文")}>
          <ReadingSettings />
        </Card>
      </Section>
    ),
    study: (
      <Section id="study" title={tr("全书预习包")} intro={tr("阅读 › 导出 › 全书预习包。读前导读要联网查维基百科，只发送书名和作者。")}>
        <Card title={tr("读前导读")}>
          <Toggle label="读前导读里放情节梗概和人物介绍" hint="会剧透结局。关掉时只放简介、背景、主题和评价" checked={settings.study?.spoilers ?? false} onChange={(v) => update({ study: { spoilers: v } })} />
          <Select
            label="读前导读的语言"
            value={settings.study?.guideLang ?? "zh"}
            options={[
              ["zh", "中文优先（没有中文条目时用英文）"],
              ["en", "英文"],
            ]}
            onChange={(v) => update({ study: { guideLang: v as "zh" | "en" } })}
          />
        </Card>
      </Section>
    ),
    ai: <AiSettings />,
    copy: (
      <Section id="copy" title={tr("复制")}>
        <Card title={tr("格式与内容")}>
          <Row label={tr("点击复制按钮时的默认格式")}>
            <span className={styles.segmented} role="radiogroup" aria-label={tr("点击复制按钮时的默认格式")}>
              {(
                [
                  ["md", "Markdown"],
                  ["html", "富文本"],
                  ["text", "纯文本"],
                  ["source", "HTML 源码"],
                ] as const
              ).map(([id, name]) => (
                <label key={id} data-checked={settings.copy.defaultFormat === id || undefined}>
                  <input type="radio" name="copy-format" className="sr-only" aria-label={tr(name)} checked={settings.copy.defaultFormat === id} onChange={() => setC({ defaultFormat: id })} />
                  {tr(name)}
                </label>
              ))}
            </span>
          </Row>
          <Toggle label="末尾附来源（词典名 · 词条）" checked={settings.copy.appendSource} onChange={(v) => setC({ appendSource: v })} />
          <Toggle label="包含例句" checked={settings.copy.includeExamples} onChange={(v) => setC({ includeExamples: v })} />
          <Toggle label="富文本保留词典配色" hint="粘贴到 Word 保留颜色与粗斜体；HTML 源码同样适用" checked={settings.copy.inlineHtmlStyles} onChange={(v) => setC({ inlineHtmlStyles: v })} />
          <Toggle label="Markdown 图片转为链接" checked={settings.copy.mdImagesAsLinks} onChange={(v) => setC({ mdImagesAsLinks: v })} />
          <Fold label={tr("Markdown 预览")}>
            <pre className={styles.preview}>{mdPreview}</pre>
          </Fold>
        </Card>
      </Section>
    ),
    export: (
      <Section id="export" title={tr("导出")} intro={tr("导出对话框（Ctrl+E）的默认值；在对话框里改过后会记住上一次的选择。")}>
        <Card title={tr("默认值")}>
          <Select
            label="版式"
            value={ex.layout}
            options={[
              ["cards", "卡片式"],
              ["document", "文档式"],
            ]}
            onChange={(v) => setE({ layout: v })}
          />
          <Select label="样式" value={ex.style} options={exportStyleChoices(customs)} onChange={(v) => setE({ style: v as ExportStyle })} />
          <Select label="纸张" value={ex.paper === "letter" ? "a4" : ex.paper} options={PAPER_CHOICES} onChange={(v) => setE({ paper: v as Paper })} />
          <Row label={tr("保存位置")} note={ex.dir ?? tr("上次导出的位置（尚未导出过）")}>
            <button
              type="button"
              className={styles.ghost}
              onClick={async () => {
                const dir = await openDialog({ directory: true, title: tr("选择导出文件夹"), defaultPath: ex.dir ?? undefined });
                if (typeof dir === "string") setE({ dir });
              }}
            >
              {tr("选择…")}
            </button>
          </Row>
        </Card>
      </Section>
    ),
    data: (
      <Section id="data" title={tr("数据")} intro={tr("查词历史、生词本、词典索引都保存在本机，不会上传。清空历史在「历史」页。")}>
        <Card title={tr("备份与恢复")}>
          <BackupSettings />
        </Card>
        {paths && (
          <Card title={tr("存放位置")}>
            <Row label={tr("数据文件夹")} note={paths.data}>
              <button type="button" className={styles.ghost} onClick={() => void revealItemInDir(paths.settings)}>
                {tr("在资源管理器中显示")}
              </button>
            </Row>
            <Row label={tr("日志")} note={paths.logs}>
              <button type="button" className={styles.ghost} onClick={() => void revealItemInDir(paths.logs)}>
                {tr("在资源管理器中显示")}
              </button>
            </Row>
          </Card>
        )}
      </Section>
    ),
    general: (
      <Section id="general" title={tr("常规")}>
        <Card title={tr("启动和关闭")}>
          <Select
            label="点击关闭按钮时"
            hint="隐藏到托盘：点 × 后 Lens 留在后台，在任何程序里划词按快捷键或 Ctrl+C+C 都能随时查词。点任务栏右下角的托盘图标重新打开窗口，右键托盘图标选「退出」才真正关闭。"
            value={settings.general?.closeToTray ? "tray" : "quit"}
            options={[
              ["quit", "退出 Lens"],
              ["tray", "隐藏到托盘（后台继续运行）"],
            ]}
            onChange={(v) => void updateNow({ general: { closeToTray: v === "tray" } })}
          />
          <Toggle
            label="记住窗口位置和大小"
            hint="下次打开时回到上次关闭时的位置和大小，关闭时是最大化的就最大化打开；关掉则每次按默认大小居中"
            checked={settings.general?.rememberWindow ?? true}
            onChange={(v) => update({ general: { rememberWindow: v } })}
          />
          {!paths?.store && (
            <Toggle label="启动时检查新版本" hint="每天最多一次，只读 GitHub 发布页的版本号；有新版本时提示" checked={settings.general?.checkUpdates ?? true} onChange={(v) => update({ general: { checkUpdates: v } })} />
          )}
        </Card>
      </Section>
    ),
    about: (
      <Section id="about" title={tr("关于")} intro={`词镜 Lens ${paths ? `v${paths.version}` : ""}${paths?.portable ? ` · ${tr("便携版")}` : ""}`}>
        <Card title={tr("软件")}>
          <UpdateCheck store={!!paths?.store} />
          <Feedback version={paths?.version} portable={paths?.portable} />
          <Fold label={tr("用到的数据和字体")}>
            <div className={styles.about}>
              <p>{tr("离线多词典查词、划词取句、复制与导出。软件不附带任何词典；释义内容版权归各词典所有，仅供个人学习使用。")}</p>
              <p>{tr("词性、近义词、派生关系用到了内置的 WordNet 3.1（Copyright 2011 Princeton University，按 WordNet 许可分发）。")}</p>
              <p>{tr("文章生词扫描的内置词频表来自 wordfreq 3.1（Robyn Speer），按 CC BY-SA 4.0 许可分发。")}</p>
              <p>{tr("内置词典和词汇量测试的释义来自 ECDICT（skywind3000，MIT 许可）。")}</p>
              <p>{tr("PDF 的读取和显示用的是 Mozilla 的 pdf.js（Apache 2.0 许可）。")}</p>
              <p>{tr("自带的西文字体 Newsreader、Fraunces、Playfair、Literata、Bricolage Grotesque、Geist、Instrument Sans、Charis SIL，都按 SIL Open Font License 1.1 分发。")}</p>
              <p>{tr("自带的中文字体：思源宋体（Noto Serif SC，Adobe 与 Google）和由霞鹜文楷裁剪的 Lens Kai，都按 SIL Open Font License 1.1 分发。")}</p>
              <p>{tr("中文词头的笔画和部件来自 Make Me a Hanzi（Arphic Public License、LGPL），拼音和繁体来自 CC-CEDICT（CC BY-SA 4.0）。")}</p>
              <FontLicenses />
            </div>
          </Fold>
        </Card>
      </Section>
    ),
  };

  return (
    <div className={styles.page}>
      <nav className={styles.nav} aria-label={tr("设置分类")}>
        <button type="button" className={styles.back} onClick={onBack}>
          {tr("← 返回查词")}
        </button>
        <input
          ref={searchBox}
          type="search"
          className={styles.search}
          placeholder={tr("搜索设置")}
          aria-label={tr("搜索设置")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              e.stopPropagation();
              setQuery("");
            } else if (e.key === "Enter" && results[0]) {
              flash(results[0].el);
            }
          }}
        />
        {query.trim() && (
          <ul className={styles.results} aria-label={tr("搜索结果")}>
            {results.length === 0 && <li className={styles.noResult}>{tr("没有找到相关设置")}</li>}
            {results.map((r, i) => (
              <li key={`${r.section}|${r.title}|${i}`}>
                <button type="button" className={styles.result} onClick={() => flash(r.el)}>
                  <span>{r.title}</span>
                  {r.section !== r.title && <small>{r.section}</small>}
                </button>
              </li>
            ))}
          </ul>
        )}
        {!query.trim() &&
          GROUPS.map((g, i) => (
            <Fragment key={g.name}>
              <button
                type="button"
                className={styles.navItem}
                aria-current={i === group ? "true" : undefined}
                onClick={() => (i === 0 ? scrollRoot().scrollTo({ top: 0 }) : goTo(document.getElementById(`set-${g.sections[0].id}`), "start"))}
              >
                <GroupIcon name={g.icon} />
                {tr(g.name)}
              </button>
              {g.sections.length > 1 && (
                <div className={styles.kids} data-open={i === group || undefined} inert={i !== group}>
                  <div>
                    {g.sections.map((x) => (
                      <button key={x.id} type="button" className={styles.kid} aria-current={current === x.id ? "true" : undefined} onClick={() => goTo(document.getElementById(`set-${x.id}`), "start")}>
                        {tr(x.name)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </Fragment>
          ))}
      </nav>

      <div ref={body} className={styles.body}>
        {GROUPS.map((g) => (
          <div key={g.name} data-group="" className={styles.group}>
            <h1 className="sr-only">{tr(g.name)}</h1>
            {g.sections.map((x) => (
              <Fragment key={x.id}>{views[x.id]}</Fragment>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
