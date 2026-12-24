//! 设置 › 数据：存备份、从备份恢复、自动备份的状态。

use std::path::PathBuf;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};

use crate::app_state::AppState;
use crate::backup::{self, auto, restore, Contents, Counts, Manifest};
use crate::error::{Error, Result};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    /// 自动备份放在哪
    pub dir: PathBuf,
    pub last_at: i64,
    pub last_auto: bool,
    pub error: Option<String>,
    pub books_bytes: u64,
}

async fn blocking<T: Send + 'static>(app: AppHandle, f: impl FnOnce(&AppState) -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<AppState>())).await.map_err(|e| Error::Other(e.to_string()))?
}

#[tauri::command]
pub async fn backup_info(app: AppHandle) -> Result<BackupInfo> {
    blocking(app, |state| {
        let s = auto::state(&state.root);
        Ok(BackupInfo {
            dir: auto::dir(&state.root, &state.settings.get()?.general.backup_dir),
            last_at: s.last_at,
            last_auto: s.last_auto,
            error: s.error,
            books_bytes: backup::dir_size(&state.root.join("books")),
        })
    })
    .await
}

/// 存一份到 `path`；`prefs` 是界面偏好（localStorage 里 lens. 开头的）
#[tauri::command]
pub async fn backup_create(app: AppHandle, path: PathBuf, books: bool, prefs: Option<serde_json::Value>) -> Result<Manifest> {
    blocking(app, move |state| {
        let m = backup::create(&state.root, &path, Contents::Full { books, prefs })?;
        auto::note_manual(&state.root, &m)?;
        Ok(m)
    })
    .await
}

/// 打开了自动备份、换了文件夹：马上存一份，看看能不能用
#[tauri::command]
pub async fn backup_auto_now(app: AppHandle) -> Result<()> {
    blocking(app, |state| {
        auto::tick(state);
        Ok(())
    })
    .await
}

#[derive(Debug, Serialize)]
pub struct Compare {
    pub backup: Manifest,
    pub now: Counts,
}

/// 恢复前对照：备份里有什么，现在有什么
#[tauri::command]
pub async fn backup_inspect(app: AppHandle, path: PathBuf) -> Result<Compare> {
    blocking(app, move |state| Ok(Compare { backup: backup::inspect(&path)?, now: state.db.with_conn(Counts::read)? })).await
}

/// 准备好就重新打开 Lens，启动时换上；出错时什么都没改
#[tauri::command]
pub async fn backup_restore(app: AppHandle, path: PathBuf) -> Result<()> {
    blocking(app.clone(), move |state| restore::stage(&state.root, &path).map(|_| ())).await?;
    app.restart();
}

/// 上次恢复的结果；没有恢复过、或已经取过时为 null
#[tauri::command]
pub async fn restored_take(state: State<'_, AppState>) -> Result<Option<restore::Restored>> {
    Ok(restore::take_result(&state.root))
}
