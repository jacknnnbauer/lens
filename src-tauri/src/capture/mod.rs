//! 取词：全局热键 / Ctrl+C+C → UIA 取选区与语境句（超时回退剪贴板）→ 常驻弹窗。
//!
//! 线程：
//! - `lens-capture`：常驻工作线程，初始化 COM 并持有 UIA 实例，串行处理取词请求
//! - `lens-kbd-hook`：低级键盘钩子 + 消息循环（hook.rs）
//! - 每次触发起一个短命线程：投递请求、最多等 `timeoutMs`，然后显示弹窗

pub mod ocr;
pub mod sentence;
#[cfg(windows)]
mod hook;
#[cfg(windows)]
pub mod uia;
#[cfg(windows)]
mod win;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};

use crate::app_state::AppState;
use crate::error::{Error, Result};
use sentence::ContextSentence;

pub const POPUP: &str = "popup";
pub const EVENT_TRIGGERED: &str = "capture:triggered";
pub const EVENT_URL: &str = "capture:url";
/// 弹窗逻辑尺寸
/// 弹窗默认大小：窄一点、修长一点，释义能铺满
pub const POPUP_W: f64 = 420.0;
pub const POPUP_H: f64 = 640.0;
/// 0.8.0 及以前的默认大小：设置里还是这个值时视为没调过，用新的默认值
const OLD_DEFAULT: (u32, u32) = (480, 560);
/// 弹窗最小尺寸（逻辑像素）
pub const POPUP_MIN_W: f64 = 320.0;
pub const POPUP_MIN_H: f64 = 260.0;
/// 选中的文本超过这么长就截断（再长按句子模式处理）
const MAX_QUERY_CHARS: usize = 200;
const BROWSERS: &[&str] = &["msedge.exe", "chrome.exe", "firefox.exe", "brave.exe", "opera.exe", "vivaldi.exe"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Trigger {
    /// 全局快捷键：有选区就查选区，否则弹出空白查词框
    Hotkey,
    /// Ctrl+C+C：用户刚复制过，UIA 拿不到时读剪贴板
    DoubleCopy,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureSource {
    /// uia | edit（Win32 编辑框）| clipboard | manual
    pub method: &'static str,
    pub app: Option<String>,
    pub window_title: Option<String>,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureEvent {
    pub id: u64,
    pub text: String,
    /// 已存入 context 表的语境句 id（有句子时）；收藏、历史引用它
    pub context_id: Option<i64>,
    pub sentence: Option<ContextSentence>,
    pub source: CaptureSource,
    /// 从触发到弹窗显示前的耗时
    pub ms: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct Anchor {
    pub x: f64,
    pub y: f64,
    pub h: f64,
}

struct Job {
    id: u64,
    trigger: Trigger,
    reply: Sender<(CaptureEvent, Option<Anchor>)>,
}

/// 全局快捷键与 Ctrl+C+C 的当前状态，供界面提示（快捷键常被其他程序占用）。
#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureStatus {
    pub hotkey: String,
    pub hotkey_registered: bool,
    pub hotkey_error: Option<String>,
    pub double_copy: bool,
    /// 截图取词快捷键（空 = 关闭）
    pub ocr_hotkey: String,
    pub ocr_registered: bool,
    pub ocr_error: Option<String>,
}

/// 注册（或改注册）全局快捷键：先注销旧的，再注册新的；失败只记录状态，不影响程序运行。
pub fn register_hotkey(app: &AppHandle, old: Option<&str>, new: &str) -> CaptureStatus {
    let gs = app.global_shortcut();
    if let Some(old) = old.and_then(|o| o.parse::<Shortcut>().ok()) {
        let _ = gs.unregister(old);
    }
    let result = new
        .parse::<Shortcut>()
        .map_err(|e| format!("快捷键格式无效：{e}"))
        .and_then(|sc| gs.register(sc).map_err(|e| e.to_string()));
    match &result {
        Ok(()) => tracing::info!(hotkey = new, "全局快捷键已注册"),
        Err(e) => tracing::warn!(hotkey = new, error = %e, "全局快捷键注册失败"),
    }
    CaptureStatus {
        hotkey: new.to_string(),
        hotkey_registered: result.is_ok(),
        hotkey_error: result.err().map(|e| {
            if e.contains("already registered") { "已被其他程序占用".to_string() } else { e }
        }),
        double_copy: false,
        ..Default::default()
    }
}

/// 注册（或改注册）截图取词快捷键；空字符串表示关闭。返回 (是否生效, 失败原因)
pub fn register_ocr_hotkey(app: &AppHandle, old: Option<&str>, new: &str) -> (bool, Option<String>) {
    let gs = app.global_shortcut();
    if let Some(old) = old.and_then(|o| o.parse::<Shortcut>().ok()) {
        let _ = gs.unregister(old);
    }
    ocr::SHORTCUT_ID.store(0, Ordering::Relaxed);
    if new.trim().is_empty() {
        return (false, None);
    }
    let result = new
        .parse::<Shortcut>()
        .map_err(|e| format!("快捷键格式无效：{e}"))
        .and_then(|sc| gs.register(sc).map(|()| sc.id()).map_err(|e| e.to_string()));
    match result {
        Ok(id) => {
            ocr::SHORTCUT_ID.store(id, Ordering::Relaxed);
            tracing::info!(hotkey = new, "截图取词快捷键已注册");
            (true, None)
        }
        Err(e) => {
            tracing::warn!(hotkey = new, error = %e, "截图取词快捷键注册失败");
            (false, Some(if e.contains("already registered") { "已被其他程序占用".to_string() } else { e }))
        }
    }
}

/// 截图取词：截下光标所在的屏幕，把截图窗口铺在这块屏幕上，推给界面（界面载入截图后再显示窗口）。
pub fn on_ocr_trigger(app: &AppHandle) {
    #[cfg(windows)]
    {
        let app = app.clone();
        let spawned = std::thread::Builder::new().name("lens-ocr-shot".into()).spawn(move || {
            // 已经开着截图窗口时再按：先收起，免得截到自己
            if let Some(w) = app.get_webview_window(ocr::OCR_WINDOW) {
                if w.is_visible().unwrap_or(false) {
                    let _ = w.hide();
                    std::thread::sleep(Duration::from_millis(120));
                }
            }
            let fg = win::foreground();
            let mut shot = match ocr::grab_at_cursor() {
                Ok(s) => s,
                Err(e) => {
                    tracing::warn!(error = %e, "截图取词：截屏失败");
                    return;
                }
            };
            shot.app = fg.app;
            shot.title = fg.title;
            let (left, top, width, height) = (shot.left, shot.top, shot.width, shot.height);
            if let Ok(mut s) = ocr::SHOT.lock() {
                *s = Some(shot);
            }
            crate::ensure_ocr_window(&app);
            let Some(w) = app.get_webview_window(ocr::OCR_WINDOW) else { return };
            let _ = w.set_position(PhysicalPosition::new(left, top));
            let _ = w.set_size(PhysicalSize::new(width, height));
            let _ = w.emit_to(ocr::OCR_WINDOW, ocr::EVENT_SHOT, serde_json::json!({ "width": width, "height": height }));
            tracing::info!(width, height, "截图取词：已截屏");
        });
        if let Err(e) = spawned {
            tracing::warn!(error = %e, "无法创建截屏线程");
        }
    }
    #[cfg(not(windows))]
    let _ = app;
}

/// 截图上点了一个词：所在的那几行当语境句存下（来源记成截图时的前台程序），在词旁边弹出查词小窗
pub fn show_ocr(app: &AppHandle, text: &str, paragraph: &str, sel16: (usize, usize), anchor: Anchor, source_app: Option<&str>, title: Option<&str>) -> Result<()> {
    let text = clip_query(text);
    if text.is_empty() {
        return Ok(());
    }
    let id = app.try_state::<CaptureService>().map_or(0, |s| s.next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let ctx = sentence::extract(paragraph, sel16);
    let context_id = ctx.as_ref().and_then(|c| store_context(app, &text, c, "ocr", source_app, title));
    let event = CaptureEvent {
        id,
        text,
        context_id,
        sentence: ctx,
        source: CaptureSource { method: "ocr", app: source_app.map(str::to_string), window_title: title.map(str::to_string), url: None },
        ms: 0.0,
    };
    show_popup(app, &event, Some(anchor))
}

/// 取词服务：持有发往工作线程的通道。
pub struct CaptureService {
    jobs: Mutex<Sender<Job>>,
    next_id: std::sync::atomic::AtomicU64,
    pub status: Mutex<CaptureStatus>,
    double_copy: Arc<AtomicBool>,
    #[cfg_attr(not(windows), allow(dead_code))]
    hook_installed: AtomicBool,
}

fn clip_query(s: &str) -> String {
    let t = s.split_whitespace().collect::<Vec<_>>().join(" ");
    t.chars().take(MAX_QUERY_CHARS).collect()
}

/// 启动工作线程（以及 Ctrl+C+C 钩子），返回服务句柄。
pub fn start(app: AppHandle, double_copy: bool) -> Result<CaptureService> {
    let (tx, rx) = mpsc::channel::<Job>();
    let worker_app = app.clone();
    std::thread::Builder::new()
        .name("lens-capture".into())
        .spawn(move || worker(worker_app, rx))
        .map_err(|e| Error::Other(format!("无法创建取词线程：{e}")))?;

    let service = CaptureService {
        jobs: Mutex::new(tx),
        next_id: std::sync::atomic::AtomicU64::new(1),
        status: Mutex::new(CaptureStatus::default()),
        double_copy: Arc::new(AtomicBool::new(false)),
        hook_installed: AtomicBool::new(false),
    };
    service.set_double_copy(&app, double_copy)?;
    Ok(service)
}

impl CaptureService {
    /// 开关 Ctrl+C+C。钩子第一次开启时才安装；关闭时钩子留着但不再触发（低级钩子开销很小，
    /// 反复装卸反而容易被系统摘掉），重启后按设置决定是否安装。
    pub fn set_double_copy(&self, app: &AppHandle, enabled: bool) -> Result<()> {
        self.double_copy.store(enabled, Ordering::Relaxed);
        #[cfg(windows)]
        if enabled && !self.hook_installed.swap(true, Ordering::Relaxed) {
            let (htx, hrx) = mpsc::channel::<hook::CPress>();
            hook::spawn(htx)?;
            let app = app.clone();
            let flag = Arc::clone(&self.double_copy);
            std::thread::Builder::new()
                .name("lens-double-copy".into())
                .spawn(move || {
                    // 确认每次 C 键确实是复制，再按时间判定是否「两次」
                    let mut last = 0u32;
                    while let Ok(press) = hrx.recv() {
                        if !flag.load(Ordering::Relaxed) || !hook::confirm_copy(press) {
                            continue;
                        }
                        let (hit, next) = hook::double_copy_step(last, press.time);
                        last = next;
                        if hit {
                            on_trigger(&app, Trigger::DoubleCopy);
                        }
                    }
                })
                .map_err(|e| Error::Other(format!("无法创建线程：{e}")))?;
        }
        #[cfg(not(windows))]
        let _ = app;
        if let Ok(mut s) = self.status.lock() {
            s.double_copy = enabled;
        }
        Ok(())
    }
}

#[cfg(windows)]
fn worker(app: AppHandle, rx: mpsc::Receiver<Job>) {
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    // SAFETY: 本线程只初始化一次 COM，生命周期与线程相同。
    let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    let uia = match uia::Uia::new() {
        Ok(u) => Some(u),
        Err(e) => {
            tracing::warn!(error = %e, "UIA 不可用，只能用剪贴板取词");
            None
        }
    };
    while let Ok(job) = rx.recv() {
        let fg = win::foreground();
        let selection = uia.as_ref().and_then(|u| u.selection());
        // UIA 拿不到时（经典 Win32 编辑框不提供 TextPattern）直接读编辑框
        let edit = if selection.is_none() { win::focused_control(fg.hwnd).and_then(win::edit_selection) } else { None };
        let (text, sentence, method, anchor) = match (&selection, &edit) {
            (Some(sel), _) => (
                clip_query(&sel.text),
                sentence::extract(&sel.surrounding, sel.sel16),
                "uia",
                sel.rect.map(|r| Anchor { x: r.x, y: r.y, h: r.h }),
            ),
            (None, Some(ed)) => (
                clip_query(&ed.text),
                sentence::extract(&ed.surrounding, ed.sel16),
                "edit",
                ed.anchor.map(|(x, y, h)| Anchor { x, y, h }),
            ),
            (None, None) if job.trigger == Trigger::DoubleCopy => {
                // 目标程序处理第二次 Ctrl+C 需要一点时间
                std::thread::sleep(Duration::from_millis(60));
                (win::clipboard_text().map(|t| clip_query(&t)).unwrap_or_default(), None, "clipboard", None)
            }
            (None, None) => (String::new(), None, "manual", None),
        };
        let is_browser = fg.app.as_deref().is_some_and(|a| BROWSERS.contains(&a.to_ascii_lowercase().as_str()));
        let context_id = sentence.as_ref().and_then(|ctx| save_context(&app, &text, ctx, method, &fg));
        let event = CaptureEvent {
            id: job.id,
            text,
            context_id,
            sentence,
            source: CaptureSource { method, app: fg.app.clone(), window_title: fg.title.clone(), url: None },
            ms: 0.0,
        };
        let _ = job.reply.send((event, anchor));

        // 地址栏 URL 查找可能较慢，弹窗显示后再补发
        if is_browser && method != "manual" {
            if let Some(url) = uia.as_ref().and_then(|u| u.browser_url(fg.hwnd)) {
                if let Some(cid) = context_id {
                    let state = app.state::<AppState>();
                    if let Err(e) = state.db.with_conn(|c| crate::db::history::set_context_url(c, cid, &url)) {
                        tracing::warn!(error = %e, "补写语境 URL 失败");
                    }
                }
                let _ = app.emit_to(POPUP, EVENT_URL, serde_json::json!({ "id": job.id, "url": url }));
            }
        }
    }
}

/// 把捕获到的语境句存进 context 表（每次划词捕获一条）。失败只记日志。
#[cfg(windows)]
fn save_context(app: &AppHandle, text: &str, ctx: &ContextSentence, method: &str, fg: &win::Foreground) -> Option<i64> {
    store_context(app, text, ctx, method, fg.app.as_deref(), fg.title.as_deref())
}

fn store_context(app: &AppHandle, text: &str, ctx: &ContextSentence, method: &str, source_app: Option<&str>, title: Option<&str>) -> Option<i64> {
    store_context_from(app, text, ctx, method, source_app, title, None)
}

/// `article_id`：在阅读页遇到的，记下是书架上的哪一篇
fn store_context_from(app: &AppHandle, text: &str, ctx: &ContextSentence, method: &str, source_app: Option<&str>, title: Option<&str>, article_id: Option<i64>) -> Option<i64> {
    use crate::db::history::{insert_context, NewContext};
    let state = app.state::<AppState>();
    let lemma = crate::lemma::base_form(&state, text);
    if lemma.is_empty() {
        return None;
    }
    let row = NewContext {
        lemma: &lemma,
        surface: text,
        sentence: &ctx.sentence,
        hl_start: ctx.hl_start as i64,
        hl_end: ctx.hl_end as i64,
        app: source_app,
        window_title: title,
        url: None,
        method,
        article_id,
    };
    // 已收藏的词再次遇到：语境句自动追加到生词本（「同一个词，N 个语境」）
    let saved = state.db.with_conn(|c| {
        let id = insert_context(c, &row)?;
        if let Some(word) = crate::db::words::id_by_lemma(c, &lemma)? {
            crate::db::words::link_context(c, word, id)?;
        }
        Ok(id)
    });
    match saved {
        Ok(id) => Some(id),
        Err(e) => {
            tracing::warn!(error = %e, "保存语境句失败");
            None
        }
    }
}

#[cfg(not(windows))]
fn worker(_app: AppHandle, rx: mpsc::Receiver<Job>) {
    while let Ok(job) = rx.recv() {
        let event = CaptureEvent {
            id: job.id,
            text: String::new(),
            context_id: None,
            sentence: None,
            source: CaptureSource::default(),
            ms: 0.0,
        };
        let _ = job.reply.send((event, None));
    }
}

/// 热键或 Ctrl+C+C 触发：在短命线程里取词（最多等 timeoutMs），然后显示弹窗。
pub fn on_trigger(app: &AppHandle, trigger: Trigger) {
    let app = app.clone();
    let spawned = std::thread::Builder::new().name("lens-capture-trigger".into()).spawn(move || {
        let started = Instant::now();
        let state = app.state::<AppState>();
        let timeout = state.settings.get().map(|s| s.capture.timeout_ms).unwrap_or(150);
        let Some(service) = app.try_state::<CaptureService>() else { return };
        let id = service.next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let (tx, rx) = mpsc::channel();
        let sent = service.jobs.lock().map(|j| j.send(Job { id, trigger, reply: tx }).is_ok()).unwrap_or(false);

        let (mut event, anchor) = match sent.then(|| rx.recv_timeout(Duration::from_millis(timeout))) {
            Some(Ok(r)) => r,
            _ => {
                // 超时（UIA 卡住）或工作线程不可用：先把弹窗弹出来
                tracing::debug!(timeout, "取词超时，回退");
                #[cfg(windows)]
                let text = if trigger == Trigger::DoubleCopy { win::clipboard_text().map(|t| clip_query(&t)) } else { None };
                #[cfg(not(windows))]
                let text: Option<String> = None;
                let method = if text.is_some() { "clipboard" } else { "manual" };
                let event = CaptureEvent {
                    id,
                    text: text.unwrap_or_default(),
                    context_id: None,
                    sentence: None,
                    source: CaptureSource { method, ..Default::default() },
                    ms: 0.0,
                };
                (event, None)
            }
        };
        event.ms = started.elapsed().as_secs_f64() * 1000.0;
        if let Err(e) = show_popup(&app, &event, anchor) {
            tracing::warn!(error = %e, "显示弹窗失败");
        }
        tracing::info!(trigger = ?trigger, method = event.source.method, ms = event.ms, "取词");
    });
    if let Err(e) = spawned {
        tracing::warn!(error = %e, "无法创建取词线程");
    }
}

/// 弹窗位置：优先放在锚点下方，放不下放上方；左右夹在工作区内。全部为物理像素。
pub fn place(anchor: Anchor, size: (f64, f64), work: (f64, f64, f64, f64)) -> (f64, f64) {
    const GAP: f64 = 8.0;
    let (wx, wy, ww, wh) = work;
    let (w, h) = size;
    let below = anchor.y + anchor.h + GAP;
    let above = anchor.y - GAP - h;
    let y = if below + h <= wy + wh {
        below
    } else if above >= wy {
        above
    } else {
        (wy + wh - h).max(wy)
    };
    let x = anchor.x.min(wx + ww - w).max(wx);
    (x.round(), y.round())
}

/// 主窗口内划词：只把所在句子存成语境句，返回 id（查词在主窗口里进行）。
/// `title`：语境的来源（阅读里是文章标题），默认「词镜 Lens」
pub fn save_in_app_context(app: &AppHandle, text: &str, paragraph: &str, sel16: (usize, usize), title: Option<&str>, article_id: Option<i64>) -> Option<i64> {
    let ctx = sentence::extract(paragraph, sel16)?;
    store_context_from(app, &clip_query(text), &ctx, "lens", Some("Lens"), Some(title.unwrap_or("词镜 Lens")), article_id)
}

/// 剪贴板拿到的是一整句（程序不对外提供文字，只能复制整句再取词）：用户在小窗里点了句中的词，
/// 把这句存成这个词的语境，来源记成取词时的程序和窗口。
pub fn save_clip_context(app: &AppHandle, text: &str, paragraph: &str, sel16: (usize, usize), source_app: Option<&str>, title: Option<&str>) -> Option<i64> {
    let ctx = sentence::extract(paragraph, sel16)?;
    store_context(app, &clip_query(text), &ctx, "clipboard", source_app, title)
}

/// Lens 窗口内划词（设置 › 取词 › 窗口内查词）：前端已经知道词和所在段落，不走 UIA / 剪贴板，直接弹出查词小窗。
/// `paragraph` + `sel16`（词在段落里的 UTF-16 区间）用来取语境句；`anchor` 为屏幕物理像素，None 时不移动小窗（在小窗里点词）。
pub fn show_in_app(app: &AppHandle, text: &str, paragraph: Option<&str>, sel16: Option<(usize, usize)>, anchor: Option<Anchor>, title: &str) -> Result<()> {
    let text = clip_query(text);
    if text.is_empty() {
        return Ok(());
    }
    let id = app.try_state::<CaptureService>().map_or(0, |s| s.next_id.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let ctx = match (paragraph, sel16) {
        (Some(p), Some(sel)) => sentence::extract(p, sel),
        _ => None,
    };
    let context_id = ctx.as_ref().and_then(|c| store_context(app, &text, c, "lens", Some("Lens"), Some(title)));
    let event = CaptureEvent {
        id,
        text,
        context_id,
        sentence: ctx,
        source: CaptureSource { method: "lens", app: Some("Lens".into()), window_title: Some(title.to_string()), url: None },
        ms: 0.0,
    };
    if anchor.is_some() {
        show_popup(app, &event, anchor)
    } else {
        crate::ensure_popup(app);
        let win = app.get_webview_window(POPUP).ok_or_else(|| Error::Other("弹窗窗口不存在".into()))?;
        win.emit_to(POPUP, EVENT_TRIGGERED, &event)?;
        win.show()?;
        win.set_focus()?;
        Ok(())
    }
}

/// 查词小窗钉住了（前端 Ctrl+P / 按钮同步过来）：钉住且开着时，再查词不挪位置、不改大小
pub static POPUP_PINNED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn show_popup(app: &AppHandle, event: &CaptureEvent, anchor: Option<Anchor>) -> Result<()> {
    crate::ensure_popup(app);
    let win = app.get_webview_window(POPUP).ok_or_else(|| Error::Other("弹窗窗口不存在".into()))?;
    // 钉住且还开着：留在用户挪到的地方
    let keep = POPUP_PINNED.load(std::sync::atomic::Ordering::Relaxed) && win.is_visible().unwrap_or(false);
    #[cfg(windows)]
    let cursor = win::cursor_pos();
    #[cfg(not(windows))]
    let cursor: Option<(i32, i32)> = None;
    let anchor = if keep { None } else { anchor.or_else(|| cursor.map(|(x, y)| Anchor { x: f64::from(x), y: f64::from(y), h: 16.0 })) };

    if let Some(a) = anchor {
        let monitor = app.monitor_from_point(a.x, a.y).ok().flatten().or_else(|| app.primary_monitor().ok().flatten());
        if let Some(m) = monitor {
            let scale = m.scale_factor();
            let wa = m.work_area();
            let work = (f64::from(wa.position.x), f64::from(wa.position.y), f64::from(wa.size.width), f64::from(wa.size.height));
            let (w, h) = popup_size(app);
            // 用户调过的大小；不超过工作区
            let size = ((w * scale).min(work.2), (h * scale).min(work.3));
            let (x, y) = place(a, size, work);
            win.set_size(PhysicalSize::new(size.0 as u32, size.1 as u32))?;
            win.set_position(PhysicalPosition::new(x as i32, y as i32))?;
        }
    }
    // 先推送内容再显示，避免闪一下上一次的结果
    win.emit_to(POPUP, EVENT_TRIGGERED, event)?;
    win.show()?;
    win.set_focus()?;
    Ok(())
}

/// 设置里记住的弹窗大小（逻辑像素）
fn popup_size(app: &AppHandle) -> (f64, f64) {
    match app.state::<AppState>().settings.get() {
        Ok(s) if (s.capture.popup_width, s.capture.popup_height) == OLD_DEFAULT => (POPUP_W, POPUP_H),
        Ok(s) => (f64::from(s.capture.popup_width).max(POPUP_MIN_W), f64::from(s.capture.popup_height).max(POPUP_MIN_H)),
        Err(_) => (POPUP_W, POPUP_H),
    }
}

/// 隐藏弹窗前记下当前大小，下次按这个大小弹出。
pub fn remember_popup_size(app: &AppHandle) {
    let Some(win) = app.get_webview_window(POPUP) else { return };
    let (Ok(size), Ok(scale)) = (win.inner_size(), win.scale_factor()) else { return };
    if scale <= 0.0 {
        return;
    }
    let w = (f64::from(size.width) / scale).round().max(POPUP_MIN_W) as u32;
    let h = (f64::from(size.height) / scale).round().max(POPUP_MIN_H) as u32;
    let state = app.state::<AppState>();
    let Ok(cur) = state.settings.get() else { return };
    if (cur.capture.popup_width, cur.capture.popup_height) == (w, h) {
        return;
    }
    if let Err(e) = state.settings.patch(serde_json::json!({ "capture": { "popupWidth": w, "popupHeight": h } })) {
        tracing::warn!(error = %e, "保存弹窗大小失败");
    }
}

impl From<tauri::Error> for Error {
    fn from(e: tauri::Error) -> Self {
        Error::Other(format!("窗口操作失败：{e}"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const WORK: (f64, f64, f64, f64) = (0.0, 0.0, 1920.0, 1040.0);

    #[test]
    fn popup_goes_below_then_above_and_stays_inside() {
        let a = |x, y| Anchor { x, y, h: 20.0 };
        assert_eq!(place(a(100.0, 100.0), (480.0, 560.0), WORK), (100.0, 128.0));
        // 下方放不下 → 上方
        assert_eq!(place(a(100.0, 900.0), (480.0, 560.0), WORK), (100.0, 332.0));
        // 右边超出 → 左移
        assert_eq!(place(a(1800.0, 100.0), (480.0, 560.0), WORK).0, 1440.0);
        // 第二块屏幕（负坐标）
        let work2 = (-1920.0, 0.0, 1920.0, 1040.0);
        assert_eq!(place(a(-2000.0, 100.0), (480.0, 560.0), work2).0, -1920.0);
        // 上下都放不下 → 贴底
        assert_eq!(place(a(100.0, 400.0), (480.0, 1000.0), WORK).1, 40.0);
    }

    #[test]
    fn queries_are_collapsed_and_capped() {
        assert_eq!(clip_query("  take\r\n off  "), "take off");
        assert_eq!(clip_query(&"x".repeat(500)).len(), MAX_QUERY_CHARS);
    }
}
