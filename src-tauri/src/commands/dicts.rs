use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::app_state::AppState;
use crate::db::dicts;
use crate::dict::import;
use crate::error::{Error, Result};
use crate::online::{self, cache, credentials, KeyKind, OnlineMode, OnlineOptions};

pub const EVENT_INDEX_PROGRESS: &str = "dict:index-progress";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictInfo {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub category: Option<String>,
    pub entry_count: Option<i64>,
    pub path: Option<String>,
    pub index_state: &'static str,
    /// 是否已成功加载、可以查词
    pub loaded: bool,
    /// 本地词典的文件不在记录的位置（挪走、删掉、换了盘符）
    pub missing: bool,
    /// 在线词典：provider id、模式、需要的凭据、是否已填 Key、选项
    pub provider: Option<String>,
    pub mode: Option<OnlineMode>,
    pub key_kind: Option<KeyKind>,
    pub has_key: bool,
    pub options: Option<OnlineOptions>,
    /// 启用这部词典的场景配置组 id
    pub profiles: Vec<String>,
}

/// 词典列表，按当前场景配置组里的顺序。
#[tauri::command]
pub async fn list_dicts(state: State<'_, AppState>) -> Result<Vec<DictInfo>> {
    let mut rows = state.db.with_conn(dicts::list)?;
    let profile = state.settings.get()?.active_profile;
    let order = state.db.with_conn(|c| dicts::profile_order(c, &profile))?;
    rows.sort_by_key(|r| order.iter().position(|id| id == &r.id).unwrap_or(usize::MAX));
    let pairs = state.db.with_conn(dicts::enabled_pairs)?;
    rows.into_iter()
        .map(|r| {
            let profiles = pairs.iter().filter(|(d, _)| d == &r.id).map(|(_, p)| p.clone()).collect();
            let online = if r.kind == "online" { state.online.get(&r.id)? } else { None };
            let info = r.provider.as_deref().and_then(online::catalog_entry);
            Ok(DictInfo {
                loaded: state.dicts.get(&r.id)?.is_some() || online.is_some(),
                missing: r.kind != "online" && r.path.as_deref().is_some_and(|p| !std::path::Path::new(p).exists()),
                mode: info.map(|i| i.mode),
                key_kind: info.map(|i| i.key_kind),
                has_key: info.is_some_and(|i| i.key_kind != KeyKind::None) && super::online::has_key(&r.id),
                options: (r.kind == "online").then(|| OnlineOptions::parse(r.options.as_deref())),
                provider: r.provider,
                index_state: r.index_state.as_str(),
                id: r.id,
                name: r.name,
                kind: r.kind,
                category: r.category,
                entry_count: r.entry_count,
                path: r.path,
                profiles,
            })
        })
        .collect()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexProgress {
    pub path: String,
    /// 本批第几个（从 0 开始）/ 共几个
    pub index: usize,
    pub total: usize,
    /// start | done | error
    pub phase: &'static str,
    pub dict_id: Option<String>,
    pub name: Option<String>,
    pub error: Option<String>,
    /// 是重建已有词典的索引（文件换过），不是导入新词典
    pub reindex: bool,
}

/// 选中的文件和文件夹里找到几部词典、其中几部要导入
#[derive(Debug, Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPlan {
    pub found: usize,
    pub queued: usize,
}

/// 后台依次导入；每个文件开始、完成或失败时推送 `dict:index-progress`。找齐词典文件就返回，不等导入完。
#[tauri::command]
pub async fn import_dicts(app: AppHandle, paths: Vec<String>) -> Result<ImportPlan> {
    // 文件夹展开成里面的词典；文件夹里已经导入过的跳过（直接选中的照旧报「已导入」）
    let app0 = app.clone();
    let (found, paths) = tokio::task::spawn_blocking(move || {
        let state = app0.state::<AppState>();
        let raw: Vec<std::path::PathBuf> = paths.iter().map(std::path::PathBuf::from).collect();
        let all = import::expand_dict_paths(&raw);
        let found = all.len();
        let fresh: Vec<String> = all
            .into_iter()
            .filter(|(p, from_dir)| {
                !*from_dir || {
                    let abs = std::path::absolute(p).unwrap_or_else(|_| p.clone()).to_string_lossy().into_owned();
                    !matches!(state.db.with_conn(|c| crate::db::dicts::find_id_by_path(c, &abs)), Ok(Some(_)))
                }
            })
            .map(|(p, _)| p.to_string_lossy().into_owned())
            .collect();
        (found, fresh)
    })
    .await
    .unwrap_or_default();
    let plan = ImportPlan { found, queued: paths.len() };
    tauri::async_runtime::spawn(async move {
        let total = paths.len();
        for (index, path) in paths.into_iter().enumerate() {
            let progress = |phase, dict_id, name, error| IndexProgress {
                path: path.clone(),
                index,
                total,
                phase,
                dict_id,
                name,
                error,
                reindex: false,
            };
            tracing::info!(path = %path, index, total, "开始导入词典");
            let _ = app.emit(EVENT_INDEX_PROGRESS, progress("start", None, None, None));
            let (app2, p) = (app.clone(), path.clone());
            let res = tokio::task::spawn_blocking(move || {
                let state = app2.state::<AppState>();
                import::import_dict(&state.db, &state.dicts, std::path::Path::new(&p))
            })
            .await;
            let event = match res {
                Ok(Ok(meta)) => progress("done", Some(meta.id), Some(meta.name), None),
                Ok(Err(e)) => {
                    tracing::warn!(path = %path, error = %e, "导入词典失败");
                    progress("error", None, None, Some(e.to_string()))
                }
                Err(e) => {
                    tracing::error!(path = %path, error = %e, "导入任务 panic");
                    progress("error", None, None, Some("导入时发生内部错误".into()))
                }
            };
            let _ = app.emit(EVENT_INDEX_PROGRESS, event);
        }
    });
    Ok(plan)
}

/// 正在（或排队）重建索引的词典：启动时自动排的和手动点的不重复
static REINDEXING: std::sync::Mutex<std::collections::BTreeSet<String>> = std::sync::Mutex::new(std::collections::BTreeSet::new());

/// 后台依次重建这些词典的索引（文件换过），每部开始、完成或失败时推送 `dict:index-progress`。
/// 原来建过全文索引（反查、正文搜索）的，重建完再排进全文索引队列，因为旧的已经对不上了。
pub fn spawn_reindex(app: AppHandle, ids: Vec<String>) {
    let ids: Vec<String> = match REINDEXING.lock() {
        Ok(mut busy) => ids.into_iter().filter(|id| busy.insert(id.clone())).collect(),
        Err(_) => return,
    };
    if ids.is_empty() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let total = ids.len();
        for (index, id) in ids.into_iter().enumerate() {
            let state = app.state::<AppState>();
            let row = state.db.with_conn(dicts::list).ok().and_then(|rows| rows.into_iter().find(|r| r.id == id));
            let path = row.as_ref().and_then(|r| r.path.clone()).unwrap_or_default();
            let name = row.map(|r| r.name);
            let had_fulltext = crate::fulltext::index_path(state.dicts.index_dir(), &id).exists();
            let progress = |phase, error| IndexProgress {
                path: path.clone(),
                index,
                total,
                phase,
                dict_id: Some(id.clone()),
                name: name.clone(),
                error,
                reindex: true,
            };
            tracing::info!(dict = ?name, "开始重建词典索引");
            let _ = app.emit(EVENT_INDEX_PROGRESS, progress("start", None));
            let (app2, id2) = (app.clone(), id.clone());
            let res = tokio::task::spawn_blocking(move || {
                let state = app2.state::<AppState>();
                state.res_cache.evict_dict(&id2);
                import::reindex_dict(&state.db, &state.dicts, &id2)
            })
            .await;
            let event = match res {
                Ok(Ok(_)) => {
                    if had_fulltext {
                        if let Err(e) = super::fulltext::enqueue(&app, vec![id.clone()]) {
                            tracing::warn!(error = %e, "重排全文索引失败");
                        }
                    }
                    progress("done", None)
                }
                Ok(Err(e)) => progress("error", Some(e.to_string())),
                Err(e) => {
                    tracing::error!(error = %e, "重建索引任务 panic");
                    progress("error", Some(crate::i18n::t("重建索引时发生内部错误", "Internal error while rebuilding the index").into()))
                }
            };
            let _ = app.emit(EVENT_INDEX_PROGRESS, event);
            if let Ok(mut busy) = REINDEXING.lock() {
                busy.remove(&id);
            }
        }
    });
}

/// 词典库里手动点「重建索引」
#[tauri::command]
pub async fn reindex_dict(app: AppHandle, id: String) -> Result<()> {
    spawn_reindex(app, vec![id]);
    Ok(())
}

/// 词典文件挪了位置：重新指定文件，不用重建索引
#[tauri::command]
pub async fn relink_dict(app: AppHandle, id: String, path: String) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || relink(&app, &id, std::path::Path::new(&path)))
        .await
        .map_err(|e| crate::error::Error::Other(e.to_string()))?
}

/// 指到新文件；没有索引的（从备份恢复的）接着在后台建
fn relink(app: &AppHandle, id: &str, path: &std::path::Path) -> Result<()> {
    let state = app.state::<AppState>();
    state.res_cache.evict_dict(id);
    import::relink_dict(&state.db, &state.dicts, id, path)?;
    if state.dicts.get(id)?.is_none() {
        spawn_reindex(app.clone(), vec![id.to_string()]);
    }
    Ok(())
}

/// 选一个文件夹，把里面的文件按名字对到所有找不到文件的词典上；返回对上了几部
#[tauri::command]
pub async fn relink_folder(app: AppHandle, dir: String) -> Result<usize> {
    tauri::async_runtime::spawn_blocking(move || {
        let files: Vec<std::path::PathBuf> = import::expand_dict_paths(&[dir.into()]).into_iter().map(|(p, _)| p).collect();
        let rows = app.state::<AppState>().db.with_conn(dicts::list)?;
        let mut n = 0;
        for (id, path) in import::match_missing(&rows, &files) {
            match relink(&app, &id, &path) {
                Ok(()) => n += 1,
                Err(e) => tracing::warn!(error = %e, "词典没有对上"),
            }
        }
        Ok(n)
    })
    .await
    .map_err(|e| crate::error::Error::Other(e.to_string()))?
}

#[tauri::command]
pub async fn remove_dict(state: State<'_, AppState>, id: String) -> Result<bool> {
    state.res_cache.evict_dict(&id);
    if state.online.remove(&id)?.is_some() {
        // 在线词典：连同缓存与凭据一起删
        state.db.with_conn(|c| cache::delete_dict(c, &id))?;
        if let Err(e) = credentials::delete(&id) {
            tracing::warn!(error = %e, "删除在线词典凭据失败");
        }
        return state.db.with_conn(|c| dicts::delete(c, &id));
    }
    let builtin = crate::builtin_dict::is_builtin(&state.db, &state.root, &id)?;
    let removed = import::remove_dict(&state.db, &state.dicts, &id)?;
    if removed && builtin {
        state.settings.patch(serde_json::json!({ "general": { "builtinDictRemoved": true } }))?;
    }
    Ok(removed)
}

/// 告诉界面内置词典装好了（词典列表跟着刷新）
pub fn announce_builtin(app: &AppHandle, meta: &crate::dict::DictMeta) {
    let event = IndexProgress {
        path: crate::builtin_dict::IFO_NAME.to_string(),
        index: 0,
        total: 1,
        phase: "done",
        dict_id: Some(meta.id.clone()),
        name: Some(meta.name.clone()),
        error: None,
        reindex: false,
    };
    let _ = app.emit(EVENT_INDEX_PROGRESS, event);
}

/// 词典库的「添加内置词典」：删过之后可以加回来
#[tauri::command]
pub async fn builtin_dict_add(app: AppHandle) -> Result<bool> {
    let app2 = app.clone();
    let meta = tokio::task::spawn_blocking(move || {
        let state = app2.state::<AppState>();
        state.settings.patch(serde_json::json!({ "general": { "builtinDictRemoved": false } }))?;
        crate::builtin_dict::install_into(&state.db, &state.dicts, &state.root)
    })
    .await
    .map_err(|e| crate::error::Error::Other(e.to_string()))??;
    if let Some(m) = &meta {
        announce_builtin(&app, m);
    }
    Ok(meta.is_some())
}

/// 调整词典顺序（词典库里上移 / 下移）。
#[tauri::command]
pub async fn reorder_dicts(state: State<'_, AppState>, ids: Vec<String>) -> Result<()> {
    state.db.with_conn(|c| dicts::reorder(c, &ids))
}

/// 在某个场景配置组里启用 / 停用一部词典（设置 › 场景配置组）。
/// 词典库里改显示名称（双击名称）。空名称不改；本地词典重新打开一次，让查词结果的标题马上换掉。
#[tauri::command]
pub async fn rename_dict(state: State<'_, AppState>, id: String, name: String) -> Result<()> {
    let name: String = name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(MAX_DICT_NAME).collect();
    if name.is_empty() {
        return Ok(());
    }
    state.db.with_conn(|c| dicts::rename(c, &id, &name))?;
    let row = state.db.with_conn(dicts::list)?.into_iter().find(|r| r.id == id);
    let Some(row) = row else { return Ok(()) };
    if row.kind == "online" {
        state.online.insert(crate::online::OnlineDict::from_row(&row)?)?;
    } else if state.dicts.get(&id)?.is_some() {
        let dict = crate::dict::open_dict(&row, state.dicts.index_dir())?;
        state.dicts.insert(dict)?;
    }
    Ok(())
}

/// 词典显示名称最长多少字
const MAX_DICT_NAME: usize = 80;

#[tauri::command]
pub async fn set_profile_dict(state: State<'_, AppState>, profile: String, dict: String, enabled: bool) -> Result<bool> {
    state.db.with_conn(|c| dicts::set_profile_enabled(c, &profile, &dict, enabled))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    pub id: String,
    pub name: String,
    pub dict_count: i64,
}

#[tauri::command]
pub async fn list_profiles(state: State<'_, AppState>) -> Result<Vec<ProfileInfo>> {
    let rows = state.db.with_conn(dicts::profiles)?;
    Ok(rows.into_iter().map(|(id, name, dict_count)| ProfileInfo { id, name, dict_count }).collect())
}

/// 配置组名称：去掉首尾空白，不能为空，最长 20 个字
pub fn profile_name(name: &str) -> Result<String> {
    let n = name.trim();
    if n.is_empty() {
        return Err(Error::Other(crate::i18n::t("名称不能为空", "The name can't be empty").into()));
    }
    if n.chars().count() > 20 {
        return Err(Error::Other(crate::i18n::t("名称最长 20 个字", "Names can be at most 20 characters").into()));
    }
    Ok(n.to_string())
}

/// 新建场景配置组（排在最后，一部词典都不勾）
#[tauri::command]
pub async fn create_profile(state: State<'_, AppState>, name: String) -> Result<ProfileInfo> {
    let name = profile_name(&name)?;
    let id = format!("p-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]);
    state.db.with_conn(|c| dicts::create_profile(c, &id, &name))?;
    Ok(ProfileInfo { id, name, dict_count: 0 })
}

#[tauri::command]
pub async fn rename_profile(state: State<'_, AppState>, id: String, name: String) -> Result<()> {
    let name = profile_name(&name)?;
    state.db.with_conn(|c| dicts::rename_profile(c, &id, &name))?;
    Ok(())
}

/// 调整配置组的先后（左侧栏顺序、Ctrl+1…9）
#[tauri::command]
pub async fn reorder_profiles(state: State<'_, AppState>, ids: Vec<String>) -> Result<()> {
    state.db.with_conn(|c| dicts::reorder_profiles(c, &ids))
}

/// 删除配置组：词典不动。删的是当前组就切到第一个组；
/// 阅读页、查词小窗固定用这个组的，改回「跟随当前配置组」。
#[tauri::command]
pub async fn delete_profile(state: State<'_, AppState>, id: String) -> Result<()> {
    if !state.db.with_conn(|c| dicts::delete_profile(c, &id))? {
        return Ok(());
    }
    let s = state.settings.get()?;
    let first = state.db.with_conn(dicts::profiles)?.into_iter().next().map(|p| p.0).unwrap_or_default();
    let mut patch = serde_json::json!({});
    if s.active_profile == id {
        patch["activeProfile"] = first.into();
    }
    if s.reading.profile == id {
        patch["reading"] = serde_json::json!({ "profile": "" });
    }
    if s.capture.popup_profile == id {
        patch["capture"] = serde_json::json!({ "popupProfile": "" });
    }
    if patch.as_object().is_some_and(|o| !o.is_empty()) {
        state.settings.patch(patch)?;
    }
    Ok(())
}

#[cfg(test)]
mod profile_name_tests {
    use super::profile_name;

    #[test]
    fn profile_names_are_trimmed_and_bounded() {
        assert_eq!(profile_name("  日语 ").ok().as_deref(), Some("日语"));
        assert!(profile_name("   ").is_err());
        assert!(profile_name(&"长".repeat(21)).is_err());
        assert!(profile_name(&"长".repeat(20)).is_ok());
    }
}
