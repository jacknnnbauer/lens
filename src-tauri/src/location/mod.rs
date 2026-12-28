//! 数据文件夹放在哪：安装版可以搬到别的盘。
//!
//! 位置记在默认数据文件夹的 `data-location.txt` 里：第一行是路径，第二行是界面语言（找不到文件夹时用来说话）；没有这个文件就用默认位置。
//! 搬数据分两步（见 `transfer`）：软件开着时先复制，重新打开、数据库还没打开时补齐、核对，最后才改记录。
//! 任何一步失败，原来的位置照常用。

pub mod missing;
pub mod transfer;

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};

use crate::backup::{self, Counts};
use crate::error::{Error, Result};
use crate::i18n::t;

const POINTER: &str = "data-location.txt";
/// 开着的时候占住它，另一个 Lens 就不会同时用这份数据
const LOCK: &str = "lens.lock";
/// 选的文件夹里已经有别的东西时，在里面建这个文件夹
const SUBFOLDER: &str = "LensData";
/// 换位置的结果，界面读一次就删
const RESULT: &str = "moved.json";
const DB: &str = "lens.db";
/// 复制完还要剩这么多，免得一搬完盘就满了
const SPARE: u64 = 100 * 1024 * 1024;

/// 换位置的结果
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Moved {
    pub dir: PathBuf,
    /// 直接用了那里已有的数据（没有搬）
    pub used: bool,
    /// 没换成：原因（原来的数据没动）
    pub error: Option<String>,
    /// 搬过来的界面偏好
    pub prefs: Option<serde_json::Value>,
}

pub struct Opened {
    pub home: PathBuf,
    pub root: PathBuf,
    /// 占着数据文件夹，进程结束自动放开
    _lock: Option<File>,
}

static OPENED: OnceLock<Opened> = OnceLock::new();

/// 数据不在默认位置时，它在哪
pub fn custom() -> Option<&'static Path> {
    OPENED.get().filter(|o| o.root != o.home).map(|o| o.root.as_path())
}

/// 默认的数据文件夹；`root` 是没有经过 `start` 时（手机、测试）的替补
pub fn home(root: &Path) -> &Path {
    OPENED.get().map_or(root, |o| o.home.as_path())
}

// ───── 记录位置 ─────

fn pointer(home: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(home.join(POINTER)).ok()?;
    let line = text.trim_start_matches('\u{feff}').lines().next()?.trim();
    let dir = PathBuf::from(line);
    dir.is_absolute().then_some(dir)
}

/// 记录里的界面语言：设置在找不到的那个文件夹里，只能从这里知道
fn language(home: &Path) -> Option<&'static str> {
    let text = fs::read_to_string(home.join(POINTER)).ok()?;
    match text.lines().nth(1)?.trim() {
        "en" => Some("en"),
        "zh" => Some("zh"),
        _ => None,
    }
}

/// 设置读好以后调用：界面语言换过就更新记录
pub fn note_language() {
    let Some(o) = OPENED.get().filter(|o| o.root != o.home) else { return };
    if language(&o.home) != Some(t("zh", "en")) && pointer(&o.home).as_deref() == Some(&o.root) {
        if let Err(e) = point_to(&o.home, &o.root) {
            tracing::warn!(error = %e, "更新数据文件夹的记录失败");
        }
    }
}

/// 记下数据在哪；就是默认位置时删掉记录
fn point_to(home: &Path, dir: &Path) -> Result<()> {
    let file = home.join(POINTER);
    if same(home, dir) {
        return match fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
            _ => Ok(()),
        };
    }
    fs::create_dir_all(home)?;
    let tmp = home.join("data-location.tmp");
    {
        use std::io::Write;
        let mut f = File::create(&tmp)?;
        writeln!(f, "{}\n{}", dir.display(), t("zh", "en"))?;
        f.sync_all()?;
    }
    Ok(fs::rename(&tmp, &file)?)
}

// ───── 启动 ─────

/// 启动时定下用哪个文件夹，占住它，把没做完的搬动做完。必须在创建窗口、打开数据库之前调用。
/// `changeable`：安装版才能换位置，便携版和商店版只占住自己的文件夹。
pub fn start(home: PathBuf, changeable: bool) -> Result<&'static Opened> {
    fs::create_dir_all(&home)?;
    let mut root = home.clone();
    if changeable {
        if let Some(dir) = pointer(&home) {
            missing::speak(language(&home));
            root = locate(&home, dir)?;
        }
    }
    // 刚重新打开时，上一个进程可能还没退干净
    let mut lock = hold(&root, Duration::from_secs(5));
    if lock.is_none() && root != home {
        return Err(Error::Other(in_use(&root)));
    }
    if changeable {
        // 占不到说明上一个还没退干净：数据库可能还开着，留到下次再做
        if let Some(to) = lock.is_some().then(|| transfer::finish(&home, &root)).flatten() {
            lock = hold(&to, Duration::from_secs(2));
            root = to;
        }
        if root != home {
            // 这个文件夹可能换过盘符，或者是从别处直接复制来的
            if let Err(e) = rebase(&root) {
                eprintln!("更新词典路径失败：{e}");
            }
        }
    }
    Ok(OPENED.get_or_init(|| Opened { home, root, _lock: lock }))
}

/// 记录的文件夹还在就用它；不在就问用户，不悄悄新建一份空的
fn locate(home: &Path, dir: PathBuf) -> Result<PathBuf> {
    loop {
        if dir.join(DB).is_file() {
            return Ok(dir);
        }
        match missing::ask(&dir) {
            missing::Answer::Retry => {}
            missing::Answer::Elsewhere(picked) => match existing(&picked) {
                Some(found) => {
                    point_to(home, &found)?;
                    return Ok(found);
                }
                None => crate::fatal::show_error(&crate::tf!("这个文件夹里没有 Lens 的数据：{}", "There is no Lens data in this folder: {}", picked.display())),
            },
            missing::Answer::Default { always } => {
                if always {
                    point_to(home, home)?;
                }
                transfer::discard_unfinished(home);
                return Ok(home.to_path_buf());
            }
            missing::Answer::Quit => std::process::exit(0),
        }
    }
}

fn hold(dir: &Path, patience: Duration) -> Option<File> {
    let started = Instant::now();
    loop {
        if let Some(f) = try_hold(dir) {
            return Some(f);
        }
        if started.elapsed() >= patience {
            return None;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
}

fn try_hold(dir: &Path) -> Option<File> {
    let f = File::options().create(true).truncate(false).write(true).open(dir.join(LOCK)).ok()?;
    held(f.try_lock()).then_some(f)
}

/// 安卓不支持文件锁（每次都是 Unsupported）：那里只会有一个 Lens，当作占住了，不能在启动时干等
fn held(r: std::result::Result<(), fs::TryLockError>) -> bool {
    match r {
        Ok(()) => true,
        Err(fs::TryLockError::Error(e)) => e.kind() == std::io::ErrorKind::Unsupported,
        Err(fs::TryLockError::WouldBlock) => false,
    }
}

fn in_use(dir: &Path) -> String {
    crate::tf!("这个文件夹正被另一个 Lens 使用，请先关掉它：{}", "Another Lens is using this folder. Close it first: {}", dir.display())
}

/// 索引和内置词典就在数据文件夹里：文件夹换了地方，把词典记录里的路径改过来。
/// 原来在哪从索引的路径看出来（索引总在 `<数据文件夹>\index` 下）。
fn rebase(root: &Path) -> Result<usize> {
    let mut c = Connection::open(root.join(DB))?;
    c.busy_timeout(Duration::from_secs(5))?;
    let tx = c.transaction()?;
    let rows: Vec<(String, Option<String>, String)> = tx
        .prepare("SELECT id, path, index_path FROM dict WHERE index_path IS NOT NULL")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut n = 0;
    for (id, path, index) in rows {
        let Some(dir) = Path::new(&index).parent().filter(|p| p.ends_with("index")) else { continue };
        let Some(old) = dir.parent().filter(|p| *p != root) else { continue };
        let index = crate::portable::rebase(&index, old, root);
        // 词典原文件跟着搬过来了才改；没跟来的还在原处
        let path = path.map(|p| crate::portable::rebase(&p, old, root).filter(|new| Path::new(new).is_file()).unwrap_or(p));
        tx.execute("UPDATE dict SET path = ?2, index_path = ?3 WHERE id = ?1", params![id, path, index])?;
        n += 1;
    }
    tx.commit()?;
    Ok(n)
}

pub fn take_result(root: &Path) -> Option<Moved> {
    let path = root.join(RESULT);
    let text = fs::read_to_string(&path).ok()?;
    let _ = fs::remove_file(&path);
    serde_json::from_str(&text).ok()
}

fn put_result(root: &Path, result: &Moved) {
    if let Ok(bytes) = serde_json::to_vec(result) {
        let _ = fs::write(root.join(RESULT), bytes);
    }
}

// ───── 选文件夹 ─────

/// 选了一个文件夹，接下来会怎样
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Plan {
    /// 里面没有 Lens 数据：搬过去
    Move {
        dir: PathBuf,
        bytes: u64,
        free: Option<u64>,
        /// 在 OneDrive 这类同步文件夹里
        synced: bool,
        /// 那里有一份没用过的空数据，会被换掉
        replaces: bool,
    },
    /// 里面已有 Lens 数据：直接用
    Use { dir: PathBuf, there: Counts, now: Counts, synced: bool },
}

fn no(zh: &'static str, en: &'static str) -> Error {
    Error::Other(t(zh, en).into())
}

/// 看看选的文件夹能不能用、里面有什么。什么都不改。`exe` 是程序所在的文件夹。
pub fn plan(home: &Path, root: &Path, exe: Option<&Path>, chosen: &Path, now: Counts) -> Result<Plan> {
    if remote(chosen) {
        return Err(no("数据库放在网络位置上容易损坏，请选这台电脑上的文件夹", "A database on a network location can get damaged. Choose a folder on this computer"));
    }
    if !chosen.is_dir() {
        return Err(no("找不到这个文件夹", "This folder does not exist"));
    }
    let found = existing(chosen);
    let dir = match &found {
        Some(d) => d.clone(),
        None if same(chosen, home) => home.to_path_buf(),
        None => fresh(chosen)?,
    };
    if same(&dir, root) {
        return Err(no("现在用的就是这个文件夹", "This is the folder in use now"));
    }
    if inside(&dir, root) || (inside(&dir, home) && !same(&dir, home)) {
        return Err(no("不能放在现在的数据文件夹里面", "The new folder can't be inside the current data folder"));
    }
    if exe.is_some_and(|e| inside(&dir, e)) {
        return Err(no("不能放在 Lens 程序所在的文件夹里", "The data can't go in the folder Lens is installed in"));
    }
    probe(chosen)?;
    let synced = synced(&dir);
    let mut replaces = false;
    if found.is_some() {
        if dir.join(LOCK).is_file() && try_hold(&dir).is_none() {
            return Err(Error::Other(in_use(&dir)));
        }
        let (schema, there) = backup::check_db(&dir.join(DB))?;
        let supported = crate::db::migrations::latest_version();
        if schema > supported {
            return Err(no("这个文件夹里的数据是更新的 Lens 存的，请先升级 Lens", "The data in this folder comes from a newer Lens. Update Lens first"));
        }
        // 默认位置那份从没用过（重装后刚打开过一次）：不值得留，搬回来时换掉
        replaces = same(&dir, home) && there == Counts::default();
        if !replaces {
            return Ok(Plan::Use { dir, there, now, synced });
        }
    }
    let bytes = transfer::size(root);
    let free = crate::batch::sys::free_bytes(&dir);
    if let Some(free) = free.filter(|f| *f < bytes + SPARE) {
        return Err(Error::Other(crate::tf!("空间不够：需要 {} MB，只剩 {} MB", "Not enough space: {} MB needed, {} MB free", (bytes + SPARE) >> 20, free >> 20)));
    }
    Ok(Plan::Move { dir, bytes, free, synced, replaces })
}

/// 直接用 `dir` 里已有的数据：重新打开后生效
pub fn switch(home: &Path, dir: &Path) -> Result<()> {
    put_result(dir, &Moved { dir: dir.to_path_buf(), used: true, error: None, prefs: None });
    point_to(home, dir)
}

/// 选的文件夹里（或它下面的 LensData、便携版的 data 里）已有的 Lens 数据
fn existing(chosen: &Path) -> Option<PathBuf> {
    let portable = chosen.join("portable.txt").is_file().then(|| chosen.join("data"));
    [Some(chosen.to_path_buf()), Some(chosen.join(SUBFOLDER)), portable].into_iter().flatten().find(|d| d.join(DB).is_file() && !transfer::unfinished(d))
}

/// 新数据放哪：空文件夹直接用；整个盘、或已有别的东西的，在里面建一个 LensData
fn fresh(chosen: &Path) -> Result<PathBuf> {
    let usable = |d: &Path| transfer::unfinished(d) || fs::read_dir(d).is_ok_and(|mut rd| rd.next().is_none());
    if chosen.parent().is_some() && usable(chosen) {
        return Ok(chosen.to_path_buf());
    }
    let sub = chosen.join(SUBFOLDER);
    if !sub.exists() || usable(&sub) {
        return Ok(sub);
    }
    Err(no("里面的 LensData 文件夹已经有别的文件，请换一个文件夹", "Its LensData folder already holds other files. Choose another folder"))
}

fn probe(dir: &Path) -> Result<()> {
    let file = dir.join(".lens-write-test");
    fs::write(&file, b"").map_err(|_| no("这个文件夹不能写入", "This folder can't be written to"))?;
    Ok(fs::remove_file(&file)?)
}

/// 用来比较的写法：不分大小写，去掉 `\\?\`，联接和替换盘符都还原；还不存在的部分原样接上
fn norm(p: &Path) -> PathBuf {
    let mut base = p.to_path_buf();
    let mut rest = Vec::new();
    let real = loop {
        if let Ok(real) = base.canonicalize() {
            break real;
        }
        match (base.file_name().map(|n| n.to_os_string()), base.parent().map(Path::to_path_buf)) {
            (Some(name), Some(up)) => {
                rest.push(name);
                base = up;
            }
            _ => break base,
        }
    };
    let full = rest.into_iter().rev().fold(real, |p, n| p.join(n));
    let text = full.to_string_lossy();
    let text = text.strip_prefix(r"\\?\").unwrap_or(&text);
    PathBuf::from(if cfg!(windows) { text.to_lowercase() } else { text.to_string() })
}

fn same(a: &Path, b: &Path) -> bool {
    norm(a) == norm(b)
}

fn inside(dir: &Path, outer: &Path) -> bool {
    norm(dir).starts_with(norm(outer))
}

#[cfg(windows)]
fn remote(dir: &Path) -> bool {
    use std::path::{Component, Prefix};
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::GetDriveTypeW;
    const DRIVE_REMOTE: u32 = 4;
    match dir.components().next() {
        Some(Component::Prefix(p)) => match p.kind() {
            Prefix::UNC(..) | Prefix::VerbatimUNC(..) => true,
            Prefix::Disk(d) | Prefix::VerbatimDisk(d) => {
                // SAFETY: 字符串在调用期间有效
                unsafe { GetDriveTypeW(&HSTRING::from(format!("{}:\\", d as char))) == DRIVE_REMOTE }
            }
            _ => false,
        },
        _ => false,
    }
}

#[cfg(not(windows))]
fn remote(_dir: &Path) -> bool {
    false
}

/// 在网盘的同步文件夹里
fn synced(dir: &Path) -> bool {
    const NAMES: [&str; 7] = ["onedrive", "dropbox", "google drive", "iclouddrive", "nutstore", "坚果云", "baidusyncdisk"];
    let by_env = ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"].iter().filter_map(std::env::var_os).any(|d| !d.is_empty() && inside(dir, Path::new(&d)));
    by_env || norm(dir).components().any(|c| NAMES.iter().any(|n| c.as_os_str().to_string_lossy().starts_with(n)))
}

#[cfg(test)]
mod tests;
