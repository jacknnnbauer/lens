use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::app_state::AppState;
use crate::capture::{self, CaptureService};
use crate::error::{Error, Result};
use crate::settings::Settings;

/// 主窗口画好第一帧：现在显示它（启动时先隐藏，免得闪空白窗口）
#[tauri::command]
pub fn main_ready(app: tauri::AppHandle) {
    crate::first_show_main(&app);
}

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<Settings> {
    state.settings.get()
}

pub const EVENT_CAPTURE_STATUS: &str = "capture:status";

/// `patch` 为部分设置对象，按 JSON Merge Patch 合并；返回合并后的完整设置。
#[tauri::command]
pub async fn set_settings(app: AppHandle, state: State<'_, AppState>, patch: serde_json::Value) -> Result<Settings> {
    let before = state.settings.get()?;
    let after = state.settings.patch(patch)?;
    crate::i18n::set_language(&after.appearance.language);
    // 托盘图标只在「隐藏到托盘」模式下显示
    if before.general.close_to_tray != after.general.close_to_tray {
        crate::set_tray_visible(&app, after.general.close_to_tray);
    }
    let Some(service) = app.try_state::<CaptureService>() else { return Ok(after) };
    // 快捷键改了就立即重新注册；Ctrl+C+C 开关立即生效。结果推给各窗口
    let hotkey_changed = before.capture.hotkey != after.capture.hotkey;
    if hotkey_changed {
        let status = capture::register_hotkey(&app, Some(&before.capture.hotkey), &after.capture.hotkey);
        if let Ok(mut s) = service.status.lock() {
            let keep = s.clone();
            *s = capture::CaptureStatus { double_copy: keep.double_copy, ocr_hotkey: keep.ocr_hotkey, ocr_registered: keep.ocr_registered, ocr_error: keep.ocr_error, ..status };
        }
    }
    let ocr_changed = before.capture.ocr_hotkey != after.capture.ocr_hotkey;
    if ocr_changed {
        let (ok, err) = capture::register_ocr_hotkey(&app, Some(&before.capture.ocr_hotkey), &after.capture.ocr_hotkey);
        if let Ok(mut s) = service.status.lock() {
            s.ocr_hotkey = after.capture.ocr_hotkey.clone();
            s.ocr_registered = ok;
            s.ocr_error = err;
        }
    }
    let double_copy_changed = before.capture.double_copy != after.capture.double_copy;
    if double_copy_changed {
        service.set_double_copy(&app, after.capture.double_copy)?;
    }
    if hotkey_changed || double_copy_changed || ocr_changed {
        if let Ok(s) = service.status.lock() {
            let _ = app.emit(EVENT_CAPTURE_STATUS, s.clone());
        }
    }
    Ok(after)
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppPaths {
    pub data: PathBuf,
    pub settings: PathBuf,
    pub logs: PathBuf,
    pub version: &'static str,
    pub portable: bool,
    /// 微软商店版（MSIX 包）：由商店更新，不显示软件内更新
    pub store: bool,
    /// 能换数据文件夹
    pub movable: bool,
    /// 数据不在默认位置
    pub moved: bool,
}

/// 设置页「数据」一节：数据目录、设置文件与日志的位置。
#[tauri::command]
pub async fn app_paths(state: State<'_, AppState>) -> Result<AppPaths> {
    let data = state.root.clone();
    Ok(AppPaths {
        settings: data.join("settings.json"),
        logs: data.join("logs"),
        data,
        version: env!("CARGO_PKG_VERSION"),
        portable: crate::portable::base().is_some(),
        store: crate::store::packaged(),
        movable: super::location::movable(),
        moved: crate::location::custom().is_some(),
    })
}

/// 新增或更新一套自定义主题（按 id），返回校验后的主题。
#[tauri::command]
pub async fn save_custom_theme(state: State<'_, AppState>, theme: crate::themes::CustomTheme) -> Result<crate::themes::CustomTheme> {
    let theme = crate::themes::validate(theme)?;
    let mut list = state.settings.get()?.custom_themes;
    match list.iter_mut().find(|t| t.id == theme.id) {
        Some(t) => *t = theme.clone(),
        None => list.push(theme.clone()),
    }
    state.settings.patch(serde_json::json!({ "customThemes": list }))?;
    Ok(theme)
}

/// 删除自定义主题；正在用它的地方退回纸本 / 石墨。
#[tauri::command]
pub async fn delete_custom_theme(state: State<'_, AppState>, id: String) -> Result<Settings> {
    let s = state.settings.get()?;
    let list: Vec<_> = s.custom_themes.into_iter().filter(|t| t.id != id).collect();
    let fix = |cur: &str, fallback: &str| if cur == id { fallback.to_string() } else { cur.to_string() };
    let a = &s.appearance;
    let mut patch = serde_json::json!({
        "customThemes": list,
        "appearance": {
            "theme": fix(&a.theme, "paper"),
            "lightTheme": fix(&a.light_theme, "paper"),
            "darkTheme": fix(&a.dark_theme, "dark"),
        }
    });
    if s.immersive.theme.as_deref() == Some(id.as_str()) {
        patch["immersive"] = serde_json::json!({ "theme": null });
    }
    state.settings.patch(patch)
}

/// 导出主题为 `.lens-theme`。
#[tauri::command]
pub async fn export_theme(path: PathBuf, theme: crate::themes::CustomTheme) -> Result<()> {
    let ext = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase);
    if ext.as_deref() != Some("lens-theme") {
        return Err(crate::error::Error::Other(crate::i18n::t("主题文件扩展名应为 .lens-theme", "Theme files use the .lens-theme extension").into()));
    }
    let theme = crate::themes::validate(theme)?;
    tauri::async_runtime::spawn_blocking(move || crate::themes::export(&path, &theme))
        .await
        .map_err(|e| crate::error::Error::Other(e.to_string()))?
}

/// 读入 `.lens-theme` 并加入自定义主题。
#[tauri::command]
pub async fn import_theme(state: State<'_, AppState>, path: PathBuf) -> Result<crate::themes::CustomTheme> {
    let theme = tauri::async_runtime::spawn_blocking(move || crate::themes::import(&path))
        .await
        .map_err(|e| crate::error::Error::Other(e.to_string()))??;
    let mut list = state.settings.get()?.custom_themes;
    list.push(theme.clone());
    state.settings.patch(serde_json::json!({ "customThemes": list }))?;
    Ok(theme)
}

/// 第一次点关闭（隐藏到托盘模式）后的提示框：「隐藏到托盘」。以后不再提示。
#[tauri::command]
pub async fn hide_to_tray(app: AppHandle, state: State<'_, AppState>) -> Result<()> {
    state.settings.patch(serde_json::json!({ "general": { "trayHintShown": true } }))?;
    if let Some(w) = app.get_webview_window("main") {
        w.hide()?;
    }
    Ok(())
}

/// 提示框里选「退出 Lens」，或托盘菜单「退出」。
#[tauri::command]
pub async fn quit_app(app: AppHandle) -> Result<()> {
    app.exit(0);
    Ok(())
}

const DAY_MS: i64 = 86_400_000;

/// 检查新版本。auto = 启动时自动检查：设置里关了、或一天内查过就直接返回 None，失败也只返回 None。
#[tauri::command]
pub async fn check_update(state: State<'_, AppState>, auto: bool) -> Result<Option<crate::update::UpdateInfo>> {
    // 微软商店版由商店负责更新：既不自动检查，也不提示去发布页下载
    if crate::store::packaged() {
        return Ok(None);
    }
    if auto {
        let g = state.settings.get()?.general;
        let now = crate::db::now_ms();
        if !g.check_updates || now - g.last_update_check < DAY_MS {
            return Ok(None);
        }
        state.settings.patch(serde_json::json!({ "general": { "lastUpdateCheck": now } }))?;
        return Ok(crate::update::check(state.online.client()).await.ok().map(with_install));
    }
    crate::update::check(state.online.client()).await.map(|u| Some(with_install(u)))
}

fn with_install(mut u: crate::update::UpdateInfo) -> crate::update::UpdateInfo {
    u.can_install = crate::update::installable();
    u
}

/// 下载并安装新版本（Tauri 更新插件：读发布页的 latest.json，验过签名才安装）。
/// Windows 上安装程序一启动本程序就退出，装完由安装程序重新打开；所以成功时这个命令不会返回。
#[tauri::command]
pub async fn install_update(app: AppHandle, on_progress: tauri::ipc::Channel<crate::update::Progress>) -> Result<()> {
    #[cfg(windows)]
    {
        use crate::update::{Progress, PROGRESS_STEP};
        use tauri_plugin_updater::UpdaterExt;
        if !crate::update::installable() {
            return Err(Error::Other(crate::i18n::t("这个版本不能在软件里更新，请到发布页下载", "This copy can't update itself. Download the new version from the releases page").into()));
        }
        let update = app
            .updater()
            .map_err(|e| Error::Online(e.to_string()))?
            .check()
            .await
            .map_err(|e| Error::Online(crate::tf!("检查更新失败：{}", "Update check failed: {}", e)))?
            .ok_or_else(|| Error::Other(crate::i18n::t("发布页上还没有能自动安装的新版本，请到发布页下载", "No auto-installable update was found. Download it from the releases page").into()))?;
        let installing = on_progress.clone();
        let (mut downloaded, mut reported) = (0u64, 0u64);
        update
            .download_and_install(
                |chunk, total| {
                    downloaded += chunk as u64;
                    if downloaded - reported >= PROGRESS_STEP || total == Some(downloaded) {
                        reported = downloaded;
                        let _ = on_progress.send(Progress::Downloading { downloaded, total });
                    }
                },
                || {
                    let _ = installing.send(Progress::Installing);
                },
            )
            .await
            .map_err(|e| Error::Online(crate::tf!("下载或安装失败：{}", "Download or install failed: {}", e)))?;
        app.restart();
    }
    #[cfg(not(windows))]
    {
        let _ = (app, on_progress);
        Err(Error::Other(crate::i18n::t("这个平台不能在软件里更新", "In-app updates are not available on this platform").into()))
    }
}

/// 主窗口缩放的范围（百分比）
pub const ZOOM_MIN: u32 = 80;
pub const ZOOM_MAX: u32 = 150;

/// 把缩放百分比限制在范围内
pub fn clamp_zoom(percent: u32) -> u32 {
    percent.clamp(ZOOM_MIN, ZOOM_MAX)
}

/// 设主窗口缩放（WebView 自身缩放，点词、选区坐标不受影响），返回实际用的百分比
#[tauri::command]
pub fn set_ui_zoom(window: tauri::WebviewWindow, percent: u32) -> Result<u32> {
    let p = clamp_zoom(percent);
    window.set_zoom(f64::from(p) / 100.0).map_err(|e| crate::error::Error::Other(e.to_string()))?;
    Ok(p)
}

#[cfg(test)]
mod zoom_tests {
    use super::clamp_zoom;

    #[test]
    fn zoom_is_kept_in_range() {
        assert_eq!((clamp_zoom(50), clamp_zoom(110), clamp_zoom(300)), (80, 110, 150));
    }
}
