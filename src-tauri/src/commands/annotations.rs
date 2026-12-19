//! 阅读批注的命令。业务逻辑在 `crate::db::annotations`。

use tauri::State;

use crate::app_state::AppState;
use crate::db::annotations::{self, Annotation, NewAnnotation};
use crate::error::Result;

#[tauri::command]
pub async fn annotation_list(state: State<'_, AppState>, article_id: i64) -> Result<Vec<Annotation>> {
    state.db.with_conn(|c| annotations::list(c, article_id))
}

#[tauri::command]
pub async fn annotation_add(state: State<'_, AppState>, input: NewAnnotation) -> Result<Annotation> {
    state.db.with_conn(|c| annotations::add(c, &input))
}

#[tauri::command]
pub async fn annotation_set_color(state: State<'_, AppState>, id: i64, color: String) -> Result<Annotation> {
    state.db.with_conn(|c| annotations::update(c, id, Some(&color), None))
}

/// `note` 为 null 或空白 = 清掉笔记
#[tauri::command]
pub async fn annotation_set_note(state: State<'_, AppState>, id: i64, note: Option<String>) -> Result<Annotation> {
    state.db.with_conn(|c| annotations::update(c, id, None, Some(note.as_deref())))
}

/// 删掉，返回删掉的那条（撤销时用它恢复）
#[tauri::command]
pub async fn annotation_delete(state: State<'_, AppState>, id: i64) -> Result<Option<Annotation>> {
    state.db.with_conn(|c| annotations::delete(c, id))
}

/// 生词本 › 摘录：所有书的批注
#[tauri::command]
pub async fn annotation_all(state: State<'_, AppState>) -> Result<Vec<annotations::Excerpt>> {
    state.db.with_conn(annotations::list_all)
}

/// 摘录导出 Markdown：正文由前端排好，这里只写到用户在保存对话框里选的 .md 文件
#[tauri::command]
pub async fn annotation_save_markdown(path: String, text: String) -> Result<()> {
    let p = std::path::Path::new(&path);
    if !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("md")) {
        return Err(crate::error::Error::Other("not a .md path".into()));
    }
    std::fs::write(p, text)?;
    Ok(())
}
