//! 记住主窗口的位置、大小和是否最大化，下次启动照原样打开。
//! 存在数据目录的 `window-state.json`（便携版就在 data 文件夹里），不进 settings.json：
//! 拖窗口时会频繁写，和设置分开，也不用推给界面。

use std::fs;
use std::path::Path;
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

const FILE: &str = "window-state.json";
/// 窗口至少要有这么大一块落在某个屏幕的工作区里，才按上次的位置打开（物理像素）
const MIN_VISIBLE_W: i64 = 200;
const MIN_VISIBLE_H: i64 = 100;
/// 小于这个尺寸的记录当作坏数据
const MIN_W: u32 = 400;
const MIN_H: u32 = 300;

/// 一个矩形（物理像素）：左上角 + 宽高
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

/// 上次关闭时的窗口状态。rect 是「还原」时的位置和大小（最大化时也记着，取消最大化后回到这里）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowState {
    pub rect: Rect,
    pub maximized: bool,
}

/// 上次的位置还能不能用：要有足够大的一块落在某个屏幕的工作区里（屏幕拔了、分辨率变了就不行）。
/// 能用时返回要用的矩形：比所在工作区大的话缩到工作区以内。
pub fn placement(saved: Rect, work_areas: &[Rect]) -> Option<Rect> {
    if saved.w < MIN_W || saved.h < MIN_H {
        return None;
    }
    let overlap = |a: &Rect| {
        let w = (i64::from(saved.x) + i64::from(saved.w)).min(i64::from(a.x) + i64::from(a.w)) - i64::from(saved.x).max(i64::from(a.x));
        let h = (i64::from(saved.y) + i64::from(saved.h)).min(i64::from(a.y) + i64::from(a.h)) - i64::from(saved.y).max(i64::from(a.y));
        (w.max(0), h.max(0))
    };
    let area = work_areas.iter().max_by_key(|a| {
        let (w, h) = overlap(a);
        w * h
    })?;
    let (ow, oh) = overlap(area);
    if ow < MIN_VISIBLE_W || oh < MIN_VISIBLE_H {
        return None;
    }
    if saved.w <= area.w && saved.h <= area.h {
        return Some(saved);
    }
    // 比工作区大：缩到工作区以内，并整个放进工作区
    let w = saved.w.min(area.w);
    let h = saved.h.min(area.h);
    let x = saved.x.clamp(area.x, area.x + (area.w - w) as i32);
    let y = saved.y.clamp(area.y, area.y + (area.h - h) as i32);
    Some(Rect { x, y, w, h })
}

pub fn load(root: &Path) -> Option<WindowState> {
    let text = fs::read_to_string(root.join(FILE)).ok()?;
    serde_json::from_str(&text).ok()
}

fn save(root: &Path, state: &WindowState) {
    let path = root.join(FILE);
    let tmp = path.with_extension("json.tmp");
    let Ok(bytes) = serde_json::to_vec_pretty(state) else { return };
    if fs::write(&tmp, bytes).and_then(|()| fs::rename(&tmp, &path)).is_err() {
        tracing::warn!("保存窗口位置失败");
    }
}

fn work_areas(window: &WebviewWindow) -> Vec<Rect> {
    window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let a = m.work_area();
            Rect { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height }
        })
        .collect()
}

/// 启动时（窗口还没显示）：按上次的位置和大小摆好。返回 true 表示摆好了，
/// 返回 false 表示没有可用的记录，由调用方用默认摆法。
/// 上次是最大化的，要在显示时再最大化（见 [`maximize_on_show`]）。
pub fn restore(window: &WebviewWindow, root: &Path) -> bool {
    let Some(state) = load(root) else { return false };
    let Some(rect) = placement(state.rect, &work_areas(window)) else { return false };
    let _ = window.set_size(PhysicalSize::new(rect.w, rect.h));
    let _ = window.set_position(PhysicalPosition::new(rect.x, rect.y));
    MAXIMIZE_ON_SHOW.set(state.maximized).ok();
    true
}

static MAXIMIZE_ON_SHOW: OnceLock<bool> = OnceLock::new();

/// 第一次显示主窗口前调用：上次关闭时是最大化的，就最大化
pub fn maximize_on_show(window: &WebviewWindow) {
    if MAXIMIZE_ON_SHOW.get().copied().unwrap_or(false) {
        let _ = window.maximize();
    }
}

static TX: OnceLock<Sender<()>> = OnceLock::new();

/// 主窗口移动、改大小、最大化时调用。拖动时事件很密，停下 0.6 秒后才写一次盘。
pub fn changed(app: &AppHandle) {
    let tx = TX.get_or_init(|| {
        let (tx, rx) = mpsc::channel::<()>();
        let app = app.clone();
        std::thread::spawn(move || {
            while rx.recv().is_ok() {
                loop {
                    match rx.recv_timeout(Duration::from_millis(600)) {
                        Ok(()) => continue,
                        Err(RecvTimeoutError::Timeout) => break,
                        Err(RecvTimeoutError::Disconnected) => return,
                    }
                }
                snapshot(&app);
            }
        });
        tx
    });
    let _ = tx.send(());
}

/// 关闭前调用：马上记一次（不等防抖）
pub fn snapshot(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else { return };
    let Some(state) = app.try_state::<crate::app_state::AppState>() else { return };
    if !state.settings.get().map(|s| s.general.remember_window).unwrap_or(true) {
        return;
    }
    let root = state.root.clone();
    // 还没显示（启动中）、最小化、全屏（沉浸模式）时的大小都不是用户要的窗口大小
    if !window.is_visible().unwrap_or(false)
        || window.is_minimized().unwrap_or(false)
        || window.is_fullscreen().unwrap_or(false)
    {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let rect = if maximized {
        // 最大化时的位置大小是整个屏幕，不记；沿用上次还原时的
        match load(&root) {
            Some(prev) => prev.rect,
            None => return save(&root, &WindowState { rect: default_rect(&window), maximized }),
        }
    } else {
        let (Ok(pos), Ok(size)) = (window.outer_position(), window.outer_size()) else { return };
        Rect { x: pos.x, y: pos.y, w: size.width, h: size.height }
    };
    save(&root, &WindowState { rect, maximized });
}

/// 没有还原位置可记时（一打开就最大化）：用所在屏幕居中的默认大小
fn default_rect(window: &WebviewWindow) -> Rect {
    let area = window
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let a = m.work_area();
            Rect { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height }
        })
        .unwrap_or(Rect { x: 0, y: 0, w: 1280, h: 800 });
    let w = (f64::from(area.w) * 0.8) as u32;
    let h = (f64::from(area.h) * 0.85) as u32;
    Rect { x: area.x + ((area.w - w) / 2) as i32, y: area.y + ((area.h - h) / 2) as i32, w, h }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Rect = Rect { x: 0, y: 0, w: 1920, h: 1040 };
    const RIGHT: Rect = Rect { x: 1920, y: 0, w: 2560, h: 1400 };

    #[test]
    fn keeps_a_window_that_is_on_screen() {
        let r = Rect { x: 100, y: 80, w: 1200, h: 800 };
        assert_eq!(placement(r, &[SCREEN]), Some(r));
    }

    #[test]
    fn keeps_a_window_on_the_second_screen() {
        let r = Rect { x: 2100, y: 100, w: 1400, h: 900 };
        assert_eq!(placement(r, &[SCREEN, RIGHT]), Some(r));
    }

    #[test]
    fn drops_a_window_whose_screen_is_gone() {
        let r = Rect { x: 2100, y: 100, w: 1400, h: 900 };
        assert_eq!(placement(r, &[SCREEN]), None);
    }

    #[test]
    fn drops_a_window_with_only_a_sliver_on_screen() {
        let r = Rect { x: 1850, y: 100, w: 1000, h: 700 };
        assert_eq!(placement(r, &[SCREEN]), None);
    }

    #[test]
    fn drops_a_tiny_or_broken_record() {
        assert_eq!(placement(Rect { x: 100, y: 100, w: 50, h: 40 }, &[SCREEN]), None);
        assert_eq!(placement(Rect { x: 100, y: 100, w: 0, h: 0 }, &[SCREEN]), None);
    }

    #[test]
    fn shrinks_a_window_bigger_than_its_screen() {
        // 上次在大屏上，换到小屏：缩到工作区以内并放进工作区
        let r = Rect { x: 0, y: 0, w: 2400, h: 1300 };
        assert_eq!(placement(r, &[SCREEN]), Some(SCREEN));
    }

    #[test]
    fn no_screens_means_no_placement() {
        assert_eq!(placement(Rect { x: 100, y: 80, w: 1200, h: 800 }, &[]), None);
    }

    #[test]
    fn state_round_trips_through_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let s = WindowState { rect: Rect { x: -8, y: 20, w: 1300, h: 900 }, maximized: true };
        save(dir.path(), &s);
        assert_eq!(load(dir.path()), Some(s));
    }
}
