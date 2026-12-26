//! 设置 › 数据 › 数据文件夹：换位置。

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::app_state::AppState;
use crate::backup::Counts;
use crate::error::{Error, Result};
use crate::i18n::t;
use crate::location::{self, transfer, Moved, Plan};

const EVENT: &str = "data-move";
static STOP: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Serialize)]
struct Progress {
    done: u64,
    total: u64,
}

/// 便携版的数据就在程序旁边，商店版的归系统管，都不能换
pub fn movable() -> bool {
    cfg!(windows) && crate::portable::base().is_none() && !crate::store::packaged()
}

fn look(state: &AppState, chosen: Option<PathBuf>) -> Result<Plan> {
    if !movable() {
        return Err(Error::Other(t("这个版本不能换数据文件夹", "This edition can't change its data folder").into()));
    }
    let home = location::home(&state.root);
    let exe = std::env::current_exe().ok().and_then(|e| e.parent().map(PathBuf::from));
    let now = state.db.with_conn(Counts::read)?;
    location::plan(home, &state.root, exe.as_deref(), chosen.as_deref().unwrap_or(home), now)
}

async fn blocking<T: Send + 'static>(app: &AppHandle, f: impl FnOnce(&AppState) -> Result<T> + Send + 'static) -> Result<T> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || f(&app.state::<AppState>())).await.map_err(|e| Error::Other(e.to_string()))?
}

/// 选的文件夹接下来会怎样；`dir` 为空时看默认位置
#[tauri::command]
pub async fn location_plan(app: AppHandle, dir: Option<PathBuf>) -> Result<Plan> {
    blocking(&app, move |state| look(state, dir)).await
}

/// 照 `location_plan` 说的做；做好就重新打开。返回时要么是取消了，要么出错（都没有改动）。
#[tauri::command]
pub async fn location_change(app: AppHandle, dir: Option<PathBuf>, prefs: Option<serde_json::Value>) -> Result<()> {
    STOP.store(false, Ordering::Relaxed);
    let events = app.clone();
    let ready = blocking(&app, move |state| {
        let home = location::home(&state.root);
        match look(state, dir)? {
            Plan::Use { dir, .. } => location::switch(home, &dir).map(|()| true),
            Plan::Move { dir, .. } => {
                tracing::info!(from = %state.root.display(), to = %dir.display(), "开始搬数据");
                transfer::begin(home, &state.root, &dir, prefs, &STOP, &mut |done, total| {
                    let _ = events.emit_to("main", EVENT, Progress { done, total });
                })
            }
        }
    })
    .await?;
    if ready {
        app.restart();
    }
    Ok(())
}

#[tauri::command]
pub async fn location_cancel() -> Result<()> {
    STOP.store(true, Ordering::Relaxed);
    Ok(())
}

/// 上次换位置的结果；没有换过、或已经取过时为 null
#[tauri::command]
pub async fn location_result(state: State<'_, AppState>) -> Result<Option<Moved>> {
    Ok(location::take_result(&state.root))
}
