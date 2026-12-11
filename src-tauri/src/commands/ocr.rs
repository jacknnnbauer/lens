//! 截图取词窗口的命令：取截图、显示窗口、识别框选的一块、点词查词、关闭。业务逻辑在 `crate::capture::ocr`。

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::capture::ocr::{self, OcrLine, OCR_WINDOW, SHOT};
use crate::capture::Anchor;
use crate::error::{Error, Result};

fn no_shot() -> Error {
    Error::Other(crate::i18n::t("截图已关闭", "The screenshot was closed").into())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShotMeta {
    pub width: u32,
    pub height: u32,
}

/// 当前有没有截图（窗口第一次建好时，界面用它补拿错过的那次推送）
#[tauri::command]
pub fn ocr_shot() -> Option<ShotMeta> {
    SHOT.lock().ok()?.as_ref().map(|s| ShotMeta { width: s.width, height: s.height })
}

/// 截图本身（BMP），界面铺满窗口当背景
#[tauri::command]
pub async fn ocr_image() -> Result<tauri::ipc::Response> {
    let bytes = {
        let guard = SHOT.lock().map_err(|_| no_shot())?;
        let shot = guard.as_ref().ok_or_else(no_shot)?;
        ocr::bmp(&shot.bgra, shot.width, shot.height)
    };
    Ok(tauri::ipc::Response::new(bytes))
}

/// 界面画好截图了：显示窗口并拿到焦点（Esc 才能直接关）
#[tauri::command]
pub async fn ocr_ready(app: AppHandle) -> Result<()> {
    if let Some(w) = app.get_webview_window(OCR_WINDOW) {
        w.show()?;
        w.set_focus()?;
    }
    Ok(())
}

/// 识别截图里的一块（截图里的物理像素）。字小的先放大两倍再认
#[tauri::command]
pub async fn ocr_recognize(x: i32, y: i32, w: i32, h: i32) -> Result<Vec<OcrLine>> {
    let (px, cw, ch, (ox, oy)) = {
        let guard = SHOT.lock().map_err(|_| no_shot())?;
        let shot = guard.as_ref().ok_or_else(no_shot)?;
        ocr::crop(&shot.bgra, shot.width, shot.height, x, y, w, h).ok_or_else(|| Error::Other("empty".into()))?
    };
    #[cfg(windows)]
    {
        let t = std::time::Instant::now();
        let lines = tauri::async_runtime::spawn_blocking(move || -> Result<Vec<OcrLine>> {
            use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
            // SAFETY: 线程池线程上初始化 MTA；重复初始化返回 S_FALSE，无害
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            // OCR 单边最长约 10000 像素；块小（字小）才放大
            let small = u64::from(cw) * u64::from(ch) <= 2_000_000 && cw.max(ch) * 2 <= 8000;
            let mut lines = if small { ocr::recognize(&ocr::upscale2(&px, cw, ch), cw * 2, ch * 2, 2.0)? } else { ocr::recognize(&px, cw, ch, 1.0)? };
            for l in &mut lines {
                for word in &mut l.words {
                    word.x += f64::from(ox);
                    word.y += f64::from(oy);
                }
            }
            Ok(lines)
        })
        .await
        .map_err(|e| Error::Other(e.to_string()))??;
        tracing::info!(w = cw, h = ch, lines = lines.len(), ms = t.elapsed().as_millis() as u64, "截图取词：识别完成");
        Ok(lines)
    }
    #[cfg(not(windows))]
    {
        let _ = (px, cw, ch, ox, oy);
        Err(Error::Other("OCR is only available on Windows".into()))
    }
}

/// 点了截图上的词：`paragraph` 是框里认出的文字，`sel16` 是这个词在里面的 UTF-16 区间；
/// `x/y/h` 是词在截图里的位置，小窗弹在词的下方
#[tauri::command]
pub async fn ocr_lookup(app: AppHandle, text: String, paragraph: String, sel16: (usize, usize), x: f64, y: f64, h: f64) -> Result<()> {
    let (left, top, source_app, title) = {
        let guard = SHOT.lock().map_err(|_| no_shot())?;
        let shot = guard.as_ref().ok_or_else(no_shot)?;
        (shot.left, shot.top, shot.app.clone(), shot.title.clone())
    };
    let anchor = Anchor { x: f64::from(left) + x, y: f64::from(top) + y, h };
    crate::capture::show_ocr(&app, &text, &paragraph, sel16, anchor, source_app.as_deref(), title.as_deref())
}

/// 退出截图取词：收起窗口，丢掉截图
#[tauri::command]
pub async fn ocr_close(app: AppHandle) -> Result<()> {
    tracing::info!("截图取词：退出");
    if let Some(w) = app.get_webview_window(OCR_WINDOW) {
        w.hide()?;
    }
    if let Ok(mut s) = SHOT.lock() {
        *s = None;
    }
    Ok(())
}
