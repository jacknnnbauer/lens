//! 每天自动留一份：后台悄悄做，只留最近几天；失败只记在状态里，由设置页显示。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use super::{create, Contents, Counts, Manifest, DB};
use crate::app_state::AppState;
use crate::db::now_ms;
use crate::error::Result;

const STATE: &str = "backup.json";
const PREFIX: &str = "lens-auto-";
/// 自动备份留几天
pub const KEPT: usize = 7;
/// 启动后过一会儿再做，不和启动抢
const START_DELAY: std::time::Duration = std::time::Duration::from_secs(30);
/// 一直开着时，隔多久看一次有没有跨天
const CHECK_EVERY: std::time::Duration = std::time::Duration::from_secs(20 * 60);

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct State {
    /// 这台电脑的记号，写进文件名：几台电脑放同一个同步文件夹也不会互相覆盖
    pub tag: String,
    /// 上次备份的时间（毫秒），0 = 还没有过
    pub last_at: i64,
    /// 上次那份是不是自动存的
    pub last_auto: bool,
    /// 上次自动备份没做成的原因
    pub error: Option<String>,
    /// 上次自动备份时有多少东西
    pub counts: Counts,
}

/// 读改写状态文件时不能两处同时来
static LOCK: Mutex<()> = Mutex::new(());

pub fn default_dir(root: &Path) -> PathBuf {
    root.join("backups")
}

/// 自动备份放哪：用户选的文件夹，没选就是数据目录里的 backups
pub fn dir(root: &Path, chosen: &str) -> PathBuf {
    if chosen.trim().is_empty() { default_dir(root) } else { PathBuf::from(chosen) }
}

pub fn state(root: &Path) -> State {
    fs::read_to_string(root.join(STATE)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn update(root: &Path, f: impl FnOnce(&mut State)) -> Result<State> {
    let _guard = LOCK.lock();
    let mut s = state(root);
    if s.tag.is_empty() {
        s.tag = uuid::Uuid::new_v4().simple().to_string()[..4].to_string();
    }
    f(&mut s);
    let tmp = root.join("backup.json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(&s)?)?;
    fs::rename(&tmp, root.join(STATE))?;
    Ok(s)
}

/// 手动存好了一份
pub fn note_manual(root: &Path, m: &Manifest) -> Result<()> {
    update(root, |s| (s.last_at, s.last_auto) = (m.created_at, false)).map(|_| ())
}

/// 今天的日期（本地时间）
fn today() -> Result<String> {
    Ok(Connection::open_in_memory()?.query_row("SELECT date('now', 'localtime')", [], |r| r.get(0))?)
}

/// 名字符合的只留最新的 `keep` 份（名字里有日期或时间，按名字排）
pub fn prune(dir: &Path, keep: usize, ours: impl Fn(&str) -> bool) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut names: Vec<String> = rd.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).filter(|n| ours(n)).collect();
    names.sort();
    names.reverse();
    for n in names.into_iter().skip(keep) {
        if let Err(e) = fs::remove_file(dir.join(&n)) {
            tracing::warn!(file = %n, error = %e, "删除旧备份失败");
        }
    }
}

/// 是不是这台电脑的自动备份：`lens-auto-2026-12-24-3f2a.zip`
fn is_ours(name: &str, tag: &str) -> bool {
    name.strip_prefix(PREFIX)
        .and_then(|r| r.strip_suffix(&format!("-{tag}.zip")))
        .is_some_and(|d| d.len() == 10 && d.bytes().enumerate().all(|(i, b)| if i == 4 || i == 7 { b == b'-' } else { b.is_ascii_digit() }))
}

/// 今天还没存就存一份。返回有没有新存。
pub fn run_once(root: &Path, chosen: &str) -> Result<bool> {
    run_for(root, chosen, &today()?)
}

pub(super) fn run_for(root: &Path, chosen: &str, day: &str) -> Result<bool> {
    let s = update(root, |_| {})?;
    let name = format!("{PREFIX}{day}-{}.zip", s.tag);
    let wanted = dir(root, chosen);
    if wanted.join(&name).is_file() {
        if s.error.is_some() {
            update(root, |s| s.error = None)?;
        }
        return Ok(false);
    }
    let now = {
        let c = Connection::open(root.join(DB))?;
        Counts::read(&c)?
    };
    // 数据像是刚被清空：别拿空的把以前的挤掉
    if now.is_blank() && !s.counts.is_blank() {
        tracing::warn!("生词、划线和文章都空了，今天不自动备份，保留以前的");
        return Ok(false);
    }
    let save = |dir: &Path| -> Result<Manifest> {
        let m = create(root, &dir.join(&name), Contents::Light)?;
        prune(dir, KEPT, |n| is_ours(n, &s.tag));
        Ok(m)
    };
    let fallback = default_dir(root);
    let (made, error) = match save(&wanted) {
        Ok(m) => (Some(m), None),
        Err(e) if wanted != fallback => {
            // 选的文件夹用不了（U 盘拔了、同步盘没挂上）：先存在本机，同时告诉用户
            let error = Some(e.to_string());
            let done = if fallback.join(&name).is_file() { None } else { Some(save(&fallback)?) };
            (done, error)
        }
        Err(e) => (None, Some(e.to_string())),
    };
    update(root, |s| {
        s.error = error;
        if let Some(m) = &made {
            (s.last_at, s.last_auto) = (m.created_at, true);
            s.counts = m.counts.clone();
        }
    })?;
    Ok(made.is_some())
}

/// 后台守着：启动后做一次，跨天了再做
pub fn start(app: &AppHandle) {
    let app = app.clone();
    let spawned = std::thread::Builder::new().name("lens-backup".into()).spawn(move || {
        std::thread::sleep(START_DELAY);
        loop {
            let state = app.state::<AppState>();
            tick(&state);
            std::thread::sleep(CHECK_EVERY);
        }
    });
    if let Err(e) = spawned {
        tracing::warn!(error = %e, "自动备份没有启动");
    }
}

pub fn tick(state: &AppState) {
    let Ok(s) = state.settings.get() else { return };
    if !s.general.auto_backup {
        return;
    }
    let at = now_ms();
    match run_once(&state.root, &s.general.backup_dir) {
        Ok(true) => tracing::info!(ms = now_ms() - at, "已自动备份"),
        Ok(false) => {}
        Err(e) => {
            tracing::warn!(error = %e, "自动备份失败");
            let _ = update(&state.root, |s| s.error = Some(e.to_string()));
        }
    }
}
