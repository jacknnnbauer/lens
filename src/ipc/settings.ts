// settings 相关命令的类型化封装。

import { Channel, invoke } from "@tauri-apps/api/core";

/** 主窗口画好第一帧，请后端显示窗口 */
export const mainReady = () => invoke<void>("main_ready").catch(() => undefined);
import type { ExportLayout, ExportStyle, Paper } from "../export-templates/template";
import type { CustomTheme } from "../theme/themes";
import type { TypeSpec } from "../theme/type";
import type { AnnotationColor } from "./annotations";

export interface Appearance {
  theme: string;
  followSystem: boolean;
  lightTheme: string;
  darkTheme: string;
  accent: string;
  glossFontSize: number;
  /** 用哪套字：theme（跟随主题）| own（自己配的）| 一套的 id（theme/type.ts） */
  typeSet: string;
  typeOwn: TypeSpec;
  /** 查词页显示词头那一行 */
  showHeadword: boolean;
  /** 阅读正文字号（px） */
  readerFontSize: number;
  /** 阅读方式：翻页 / 滚动 */
  readerMode: "page" | "scroll";
  readerLineHeight: number;
  /** "serif" | "sans" | 本机字体的名字 */
  readerFont: string;
  readerWidth: "narrow" | "mid" | "wide";
  readerPara: "space" | "indent";
  /** 读书时的底色；空 = 跟随软件 */
  readerTheme: "" | "sepia" | "dark";
  /** 标注颜色的名字（没起的不在里面） */
  markNames: Partial<Record<AnnotationColor, string>>;
  /** 主窗口缩放（百分比，80–150） */
  uiZoom: number;
  /** 界面语言 */
  language: "zh" | "en";
  /** 运行词典自带的脚本（沙盒里） */
  dictScripts: boolean;
  /** 允许加载网络图片、音频、视频的词典（id） */
  onlineDicts: string[];
  /** 减少动画：滚动、展开、弹出都直接到位 */
  reduceMotion: boolean;
}

export type LayoutPreset = "compact" | "two-column" | "three-column";

export interface Layout {
  preset: LayoutPreset;
  showNav: boolean;
  showSenseAtlas: boolean;
  showContext: boolean;
  showStatusBar: boolean;
  showJumpBar: boolean;
  /** 查词结果上方的「当前语境」 */
  showContextSense: boolean;
  /** 查词结果里的「词汇网络」 */
  showWordFamily: boolean;
  /** 词汇网络：放射图 / 表格 */
  wordFamilyView: "graph" | "table";
  cardsExpanded: "first2" | "all" | "none";
  /** 每次启动都回到简洁单栏 */
  startCompact: boolean;
  /** 侧栏宽度（px） */
  navWidth: number;
  contextWidth: number;
  /** 右侧栏内容与顺序：coca | vocab | ai | query | dicts | dict:<词典 id> */
  panel: PanelItem[];
  /** 卡片墙（瀑布流）：卡片按自身高度铺满多列 */
  cardWall: boolean;
  /** 每列最小宽度（px） */
  wallColumn: number;
  /** 单张卡片最大高度（px），0 = 不限 */
  wallMaxHeight: number;
  /** 标题栏融进侧栏：左右栏的底色和分隔线通到窗口顶端 */
  mergeTitleBar: boolean;
  /** 融进侧栏时中栏也铺满到窗口顶端（标题栏浮在内容上）；只在 mergeTitleBar 时生效 */
  fillTop: boolean;
  /** 词头滚出去以后，收进标题栏中间 */
  headwordTag: boolean;
}

export interface PanelItem {
  id: string;
  show: boolean;
}

export interface Immersive {
  hideTitleBar: boolean;
  hideStatusBar: boolean;
  hideSidebars: boolean;
  /** 隐藏跳转条与复制按钮，卡片去边框只留小标题 */
  hideCardChrome: boolean;
  borderless: boolean;
  revealOnHover: boolean;
  fullscreen: boolean;
  /** 0 = 不限 */
  width: 0 | 600 | 720 | 900;
  /** null = 跟随当前主题 */
  theme: string | null;
  onStartup: boolean;
}

export interface Capture {
  hotkey: string;
  doubleCopy: boolean;
  ocrFallback: boolean;
  /** 截图取词快捷键；空 = 关闭 */
  ocrHotkey: string;
  timeoutMs: number;
  /** Lens 窗口内查词：双击 / 单击 / 划词 / 关闭 */
  inAppTrigger: "dblclick" | "click" | "drag" | "off";
  /** 划词查到后自动收进生词本（连同语境句）；false = 手动收藏 */
  autoSave: boolean;
  /** 弹窗大小（逻辑像素），拖动边缘后由 Rust 记下 */
  popupWidth: number;
  popupHeight: number;
  /** 查词小窗用的词典：空 = 跟随当前配置组；"custom" = popupDicts；其余是场景配置组 id */
  popupProfile?: string;
  /** popupProfile 为 "custom" 时小窗查的词典 id */
  popupDicts?: string[];
  /** 查词小窗是否显示「当前语境」；没设过跟随 layout.showContextSense */
  popupContextSense?: boolean;
}

/** 生词本 */
export interface WordbookPrefs {
  /** 语境卡 / 复习卡背面用哪本词典（词典 id）；空 = 自动 */
  cardDict: string;
  /** 主窗口查词有结果就自动收藏 */
  autoSaveLookup: boolean;
  /** 词典里查不到也允许收藏（释义自己在生词本里写） */
  saveUnmatched: boolean;
}

/** 常规：整个应用的行为 */
export interface General {
  /** 启动时检查新版本（每天最多一次） */
  checkUpdates: boolean;
  lastUpdateCheck: number;
  /** 点关闭按钮时隐藏到托盘（Lens 留在后台）；false = 退出 */
  closeToTray: boolean;
  /** 第一次隐藏到托盘时已提示过 */
  trayHintShown: boolean;
  /** 全新安装的第一次启动已经过了 */
  introDone: boolean;
  /** 用户删除过内置词典 */
  builtinDictRemoved: boolean;
  /** 看过的一次性提示 */
  hintsSeen: string[];
  /** 最后提示过「上周周报已生成」的那周周一（YYYY-MM-DD） */
  weeklySeen: string;
  /** 下次启动按上次关闭时的位置、大小打开（含最大化）；false = 默认大小居中 */
  rememberWindow: boolean;
  /** 每天自动备份一份 */
  autoBackup: boolean;
  /** 自动备份放哪个文件夹；空 = 数据文件夹里的 backups */
  backupDir: string;
}

/** 词汇量和阅读的生词门槛 */
export interface VocabPrefs {
  /** 阅读的生词门槛；0 = 还没设置过 */
  level: number;
  /** 门槛跟随词汇量 */
  follow: boolean;
  /** 当前词汇量；0 = 还没测过 */
  estimate: number;
}

export interface Online {
  /** 默认查询时机，每部词典可在词典库里覆盖 */
  trigger: "always" | "localMiss" | "manual";
  timeoutMs: number;
  /** 0 = 不缓存，-1 = 永久 */
  cacheDays: number;
  /** vocabulary.com 真实例句（非官方接口） */
  vocabExamples: boolean;
}

export interface BatchPrefs {
  maxWords: number;
  lookupConcurrency: number;
  renderRecycleEvery: number;
  memLimitMb: number;
  mergeVolumeSize: number;
}

export interface Copy {
  defaultFormat: "md" | "html" | "text" | "source";
  appendSource: boolean;
  includeExamples: boolean;
  inlineHtmlStyles: boolean;
  mdImagesAsLinks: boolean;
}

export interface ExportPrefs {
  layout: ExportLayout;
  style: ExportStyle;
  paper: Paper;
  /** 卡片墙的纸张：A3 横向或纵向 */
  wallPaper: Paper;
  dir: string | null;
}

/** AI 服务与双语例句等；Key 存在凭据管理器（每个服务一条），不在这里 */
export interface AiPrefs {
  /** 用哪家服务（src/ai/services.ts）；旧设置没有，按 deepseek */
  service?: string;
  /** 非 DeepSeek 服务的模型名；空 = 这家服务的默认模型 */
  serviceModel?: string;
  /** 自定义服务的地址 */
  baseUrl?: string;
  /** DeepSeek 的模型 */
  deepseekModel: string;
  /** 整句翻译单独用哪家服务；空（旧设置没有）= 和上面一样 */
  translateService?: string;
  translateModel?: string;
  translateBaseUrl?: string;
  count: number;
  /** 查词后自动生成（否则点按钮） */
  auto: boolean;
  /** 例句长度：short | medium | long */
  length: "short" | "medium" | "long";
  /** 指定的从句类型（空 = 不限）；每种各一句 */
  clauses: string[];
  /** 整句翻译：看到句子就翻（否则点了再翻）；旧设置没有这一项，按开着算 */
  translateAuto?: boolean;
  /** 隔几天再打开一本书时用 AI 写前情提要（默认关） */
  recap?: boolean;
}

/** 目前建模到 appearance、layout、immersive、capture、online、copy、export、batch；其他分组由 Rust 原样保留，接入时再补类型。 */
export interface Settings {
  general: General;
  wordbook: WordbookPrefs;
  appearance: Appearance;
  layout: Layout;
  immersive: Immersive;
  capture: Capture;
  online: Online;
  copy: Copy;
  export: ExportPrefs;
  batch: BatchPrefs;
  ai: AiPrefs;
  study: StudyPrefs;
  vocab: VocabPrefs;
  /** 阅读页点词用的词典 */
  reading: ReadingPrefs;
  /** 英文怎么说：对象 */
  expression: ExpressionPrefs;
  /** 网页搜索 */
  search: SearchPrefs;
  customThemes: CustomTheme[];
  activeProfile: string;
  /** 应用内快捷键：只存改过的（动作 id → 组合键），见 src/keys.ts */
  keys: Record<string, string>;
  [section: string]: unknown;
}

/** 英文怎么说的对象：名字和一行描述 */
export interface Audience {
  id: string;
  name: string;
  note: string;
}

/** 英文怎么说：存好的对象、上次选的哪个（空 = 不指定） */
export interface ExpressionPrefs {
  audiences: Audience[];
  lastAudience: string;
}

/** 网页搜索：默认引擎 id、自定义引擎、在 Lens 网页窗口还是系统浏览器里打开 */
export interface SearchPrefs {
  engine: string;
  custom: Array<{ id: string; name: string; template: string }>;
  openIn: "lens" | "browser";
}

/** 阅读页点词用的词典：profile 空 = 跟随当前配置组；"custom" = dicts；其余是配置组 id */
export interface ReadingPrefs {
  profile: string;
  dicts: string[];
}

/** 全书预习包 */
export interface StudyPrefs {
  /** 读前导读里放情节梗概和人物（会剧透结局） */
  spoilers: boolean;
  /** zh = 有中文条目就用中文维基，en = 英文维基 */
  guideLang: "zh" | "en";
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export function getSettings(): Promise<Settings> {
  return invoke<Settings>("get_settings");
}

/** 按 JSON Merge Patch 合并，返回合并后的完整设置。 */
export function setSettings(patch: DeepPartial<Settings>): Promise<Settings> {
  return invoke<Settings>("set_settings", { patch });
}

/** 新增或更新自定义主题（Rust 校验颜色格式），返回校验后的主题 */
export function saveCustomTheme(theme: CustomTheme): Promise<CustomTheme> {
  return invoke<CustomTheme>("save_custom_theme", { theme });
}

/** 删除自定义主题；正在使用它的设置回退到纸本 / 石墨。返回新的完整设置。 */
export function deleteCustomTheme(id: string): Promise<Settings> {
  return invoke<Settings>("delete_custom_theme", { id });
}

export function exportTheme(path: string, theme: CustomTheme): Promise<void> {
  return invoke("export_theme", { path, theme });
}

export function importTheme(path: string): Promise<CustomTheme> {
  return invoke<CustomTheme>("import_theme", { path });
}

export interface AppPaths {
  data: string;
  settings: string;
  logs: string;
  version: string;
  portable: boolean;
  /** 微软商店版：由商店更新 */
  store: boolean;
  /** 能换数据文件夹（安装版） */
  movable: boolean;
  /** 数据不在默认位置 */
  moved: boolean;
}

export function appPaths(): Promise<AppPaths> {
  return invoke<AppPaths>("app_paths");
}

export interface UpdateInfo {
  current: string;
  /** 还没有公开发布时为 null */
  latest: string | null;
  newer: boolean;
  url: string | null;
  notes: string | null;
  /** 能在软件里直接下载安装（安装版的正式构建）；便携版只能去发布页下载 */
  canInstall: boolean;
}

/** 下载安装新版本的进度 */
export type UpdateProgress = { phase: "downloading"; downloaded: number; total: number | null } | { phase: "installing" };

/** 下载并安装新版本：成功时程序会退出、装完自动重新打开，所以只有失败时才会返回（抛错） */
export function installUpdate(onProgress: (p: UpdateProgress) => void): Promise<void> {
  const channel = new Channel<UpdateProgress>();
  channel.onmessage = onProgress;
  return invoke<void>("install_update", { onProgress: channel });
}

/** auto：启动时自动检查（关了或一天内查过返回 null，失败也返回 null） */
export function checkUpdate(auto: boolean): Promise<UpdateInfo | null> {
  return invoke<UpdateInfo | null>("check_update", { auto });
}

/** 设主窗口缩放（百分比），返回实际用的值 */
export function setUiZoom(percent: number): Promise<number> {
  return invoke<number>("set_ui_zoom", { percent });
}
