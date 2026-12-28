//! 从 Kindle 导入。读文件和入库在 `crate::kindle`。

use std::path::PathBuf;

use tauri::{AppHandle, Manager, State};

use crate::app_state::AppState;
use crate::error::{Error, Result};
use crate::kindle::{self, Done, Files, Preview};

/// 插着的 Kindle 上要读的文件；没插或者不显示成盘的机型返回空
#[tauri::command]
pub async fn kindle_find() -> Result<Vec<PathBuf>> {
    tauri::async_runtime::spawn_blocking(|| Files::plugged_in().list()).await.map_err(|e| Error::Other(e.to_string()))
}

/// 列出每本书有多少没导入过的词和标注。`offset_ms`：本地时间比 UTC 快多少
#[tauri::command]
pub async fn kindle_preview(app: AppHandle, paths: Vec<PathBuf>, offset_ms: i64) -> Result<Preview> {
    tauri::async_runtime::spawn_blocking(move || Ok(kindle::preview(&plan(&app.state::<AppState>(), &paths, offset_ms)?)))
        .await
        .map_err(|e| Error::Other(e.to_string()))?
}

/// 导入勾上的书
#[tauri::command]
pub async fn kindle_import(app: AppHandle, paths: Vec<PathBuf>, books: Vec<String>, offset_ms: i64) -> Result<Done> {
    tauri::async_runtime::spawn_blocking(move || {
        let state: State<AppState> = app.state();
        let plan = plan(&state, &paths, offset_ms)?;
        let briefs = super::lookup::briefs(&state, &kindle::lemmas(&plan.items, &books))?;
        let done = state.db.with_conn(|c| kindle::import(c, &plan, &books, &briefs))?;
        tracing::info!(added = done.added, joined = done.joined, marks = done.marks, "Kindle：已导入");
        // 挂不上也不算导入失败：摘录里照样有，下次打开再试
        if let Err(e) = kindle::marks::settle(&state) {
            tracing::warn!(error = %e, "Kindle：标注挂到书上失败");
        }
        Ok(done)
    })
    .await
    .map_err(|e| Error::Other(e.to_string()))?
}

fn plan(state: &AppState, paths: &[PathBuf], offset_ms: i64) -> Result<kindle::Plan> {
    let source = kindle::read(&Files::from_paths(paths), offset_ms)?;
    // 原形要查词典，先算好，别占着数据库
    let mut bases = std::collections::HashMap::new();
    for l in &source.vocab.lookups {
        if !bases.contains_key(&l.word) {
            bases.insert(l.word.clone(), crate::lemma::base_form(state, &l.word));
        }
    }
    state.db.with_conn(|c| kindle::plan(c, source, |w| bases.get(w).cloned().unwrap_or_default()))
}
