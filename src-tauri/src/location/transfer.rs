//! 把数据搬到另一个文件夹。只碰清单里的文件，别的一概不动。
//!
//! 1. `begin`：软件开着时复制大部分文件，可以取消；
//! 2. `finish`：重新打开、数据库还没打开时，补齐变过的，核对，最后才改位置记录；
//! 3. `clean`：从新位置正常打开后，删掉旧位置里核对过的那些文件。

use std::collections::HashSet;
use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::{put_result, rebase, same, Moved, DB, LOCK, RESULT};
use crate::backup;
use crate::error::{Error, Result};
use crate::i18n::t;

/// 随时会变的小文件：每次都在第二步重新复制
const LIVE: [&str; 5] = [DB, "lens.db-wal", "settings.json", "backup.json", "window-state.json"];
const FILES: [&str; 1] = [crate::coca::FILE];
const DIRS: [&str; 7] = ["index", "books", "digests", "guides", "backups", "builtin", "media-cache"];
/// 书库例句的数据库也一直开着
const LIVE_IN_INDEX: &str = "corpus.db";

/// 目标文件夹里有它：上次没搬完，里面的东西不算数
const MARKER: &str = "lens-unfinished.txt";
/// 等重新打开时做第二步
const PENDING: &str = "data-move.json";
/// 旧位置里可以删的文件
const LEFTOVER: &str = "data-old.json";

/// 清理旧文件和开始新的搬动不能同时来
static BUSY: Mutex<()> = Mutex::new(());

#[derive(Debug, Serialize, Deserialize)]
struct Pending {
    /// 第一步做完了；没做完就断掉的，下次打开时清掉
    ready: bool,
    from: PathBuf,
    to: PathBuf,
    /// 目标文件夹是这次新建的，没搬成就删掉
    created: bool,
    prefs: Option<serde_json::Value>,
}

#[derive(Debug, Serialize, Deserialize)]
struct Leftover {
    root: PathBuf,
    /// 相对路径和大小
    files: Vec<(PathBuf, u64)>,
}

fn read<T: serde::de::DeserializeOwned>(file: &Path) -> Option<T> {
    serde_json::from_str(&fs::read_to_string(file).ok()?).ok()
}

pub fn unfinished(dir: &Path) -> bool {
    dir.join(MARKER).is_file()
}

/// 要搬的文件：相对路径和大小
fn list(root: &Path) -> Vec<(PathBuf, u64)> {
    fn walk(root: &Path, rel: &Path, out: &mut Vec<(PathBuf, u64)>) {
        let Ok(rd) = fs::read_dir(root.join(rel)) else { return };
        for e in rd.flatten() {
            let rel = rel.join(e.file_name());
            let name = e.file_name().to_string_lossy().into_owned();
            match e.metadata() {
                Ok(m) if m.is_dir() => walk(root, &rel, out),
                // -shm 是数据库开着时的临时文件，会自己重建
                Ok(m) if m.is_file() && !name.ends_with(".tmp") && !name.ends_with(".db-shm") => out.push((rel, m.len())),
                _ => {}
            }
        }
    }
    let mut out = Vec::new();
    for name in LIVE.iter().chain(&FILES) {
        if let Ok(m) = fs::metadata(root.join(name)) {
            if m.is_file() {
                out.push((name.into(), m.len()));
            }
        }
    }
    for dir in DIRS {
        walk(root, Path::new(dir), &mut out);
    }
    out
}

pub fn size(root: &Path) -> u64 {
    list(root).iter().map(|(_, n)| n).sum()
}

fn live(rel: &Path) -> bool {
    LIVE.iter().any(|n| rel == Path::new(n)) || rel.parent() == Some(Path::new("index")) && rel.file_name().is_some_and(|n| n.to_string_lossy().starts_with(LIVE_IN_INDEX))
}

/// 复制一个文件并确认写到盘上；修改时间照旧，第二步靠它看有没有变过
fn copy(from: &Path, to: &Path) -> io::Result<()> {
    if let Some(dir) = to.parent() {
        fs::create_dir_all(dir)?;
    }
    let meta = fs::metadata(from)?;
    let n = fs::copy(from, to)?;
    if n != meta.len() {
        return Err(io::Error::new(io::ErrorKind::UnexpectedEof, format!("{} 没有写完整", to.display())));
    }
    let f = File::options().write(true).open(to)?;
    if let Ok(at) = meta.modified() {
        let _ = f.set_modified(at);
    }
    f.sync_all()
}

/// 大小一样、修改时间也一样（有的盘时间只精确到 2 秒）
fn unchanged(from: &Path, to: &Path) -> bool {
    let (Ok(a), Ok(b)) = (fs::metadata(from), fs::metadata(to)) else { return false };
    let (Ok(at), Ok(bt)) = (a.modified(), b.modified()) else { return false };
    let gap = at.duration_since(bt).unwrap_or_else(|e| e.duration());
    a.len() == b.len() && gap <= Duration::from_secs(2)
}

/// 第一步：复制大部分文件。`tick(已复制, 总共)`。取消或失败时清掉已经复制的，返回 false 表示取消了。
pub fn begin(home: &Path, from: &Path, to: &Path, prefs: Option<serde_json::Value>, stop: &AtomicBool, tick: &mut dyn FnMut(u64, u64)) -> Result<bool> {
    let _busy = BUSY.lock();
    // 上次搬动剩下的清理不用做了：旧位置可能正是这次要搬去的地方
    let _ = fs::remove_file(home.join(LEFTOVER));
    let created = !to.exists();
    fs::create_dir_all(to)?;
    let mut pending = Pending { ready: false, from: from.to_path_buf(), to: to.to_path_buf(), created, prefs };
    let mut done = (|| {
        fs::write(to.join(MARKER), t("Lens 正在把数据搬到这里，还没有搬完。\n", "Lens is moving its data here and has not finished.\n"))?;
        put_pending(home, &pending)?;
        drop_known(to);
        let files = list(from);
        let total = files.iter().map(|(_, n)| n).sum();
        let mut copied = 0;
        tick(0, total);
        for (rel, n) in &files {
            if stop.load(Ordering::Relaxed) {
                return Ok(false);
            }
            if !live(rel) {
                match copy(&from.join(rel), &to.join(rel)) {
                    Ok(()) => {}
                    // 正在用、或刚被删掉的：留给第二步
                    Err(e) if e.kind() == io::ErrorKind::NotFound || matches!(e.raw_os_error(), Some(32 | 33)) => {}
                    Err(e) => return Err(e.into()),
                }
            }
            copied += n;
            tick(copied, total);
        }
        Ok(!stop.load(Ordering::Relaxed))
    })();
    if matches!(done, Ok(true)) {
        pending.ready = true;
        if let Err(e) = put_pending(home, &pending) {
            done = Err(e);
        }
    }
    if !matches!(done, Ok(true)) {
        undo(to, created);
        let _ = fs::remove_file(home.join(PENDING));
    }
    done
}

fn put_pending(home: &Path, pending: &Pending) -> Result<()> {
    let tmp = home.join("data-move.tmp");
    fs::write(&tmp, serde_json::to_vec(pending)?)?;
    Ok(fs::rename(&tmp, home.join(PENDING))?)
}

/// 记录的文件夹找不到、改用默认位置时：默认位置里没搬完的半套东西不能当数据用
pub fn discard_unfinished(dir: &Path) {
    undo(dir, false);
}

/// 清单里的东西全部删掉（只对没搬完的目标文件夹用）
fn drop_known(dir: &Path) {
    for name in LIVE.iter().chain(&FILES).chain(&["lens.db-shm"]) {
        let _ = fs::remove_file(dir.join(name));
    }
    for name in DIRS {
        let _ = fs::remove_dir_all(dir.join(name));
    }
}

fn undo(to: &Path, created: bool) {
    if !unfinished(to) {
        return;
    }
    drop_known(to);
    let _ = fs::remove_file(to.join(MARKER));
    if created {
        // 只删得掉空文件夹
        let _ = fs::remove_dir(to);
    }
}

/// 第二步。返回新的数据文件夹；没有要做的、或没做成（原因留给界面）时返回 None。
pub fn finish(home: &Path, root: &Path) -> Option<PathBuf> {
    // 位置刚改好就断了电：东西是全的，记号去掉就行
    let _ = fs::remove_file(root.join(MARKER));
    // 又用回了旧位置：那里的数据是正在用的，不再清理
    let record = home.join(LEFTOVER);
    if read::<Leftover>(&record).is_some_and(|old| same(&old.root, root)) {
        let _ = fs::remove_file(&record);
    }
    let file = home.join(PENDING);
    let pending: Pending = read(&file)?;
    if same(&pending.to, root) {
        put_result(root, &Moved { dir: pending.to, used: false, error: None, prefs: pending.prefs });
        let _ = fs::remove_file(&file);
        return None;
    }
    if !pending.ready {
        undo(&pending.to, pending.created);
        let _ = fs::remove_file(&file);
        return None;
    }
    let done = if same(&pending.from, root) { settle(home, &pending) } else { Err(Error::Other(t("原来的数据文件夹不见了", "The original data folder is gone").into())) };
    let _ = fs::remove_file(&file);
    match done {
        Ok(()) => {
            put_result(&pending.to, &Moved { dir: pending.to.clone(), used: false, error: None, prefs: pending.prefs });
            Some(pending.to)
        }
        Err(e) => {
            undo(&pending.to, pending.created);
            put_result(root, &Moved { dir: pending.to, used: false, error: Some(e.to_string()), prefs: None });
            None
        }
    }
}

fn settle(home: &Path, Pending { from, to, .. }: &Pending) -> Result<()> {
    if !unfinished(to) {
        return Err(Error::Other(t("新的文件夹不见了", "The new folder is gone").into()));
    }
    let files = list(from);
    for (rel, _) in &files {
        let (a, b) = (from.join(rel), to.join(rel));
        if live(rel) || !unchanged(&a, &b) {
            copy(&a, &b)?;
        }
    }
    // 第一步之后删掉的文件，新位置也不留
    let wanted: HashSet<&PathBuf> = files.iter().map(|(p, _)| p).collect();
    for (rel, _) in list(to) {
        if !wanted.contains(&rel) {
            fs::remove_file(to.join(rel))?;
        }
    }
    for (rel, n) in &files {
        if fs::metadata(to.join(rel)).map_or(true, |m| m.len() != *n) {
            return Err(Error::Other(crate::tf!("核对时发现文件不对：{}", "A file did not match when checked: {}", rel.display())));
        }
    }
    // 先读新的那份：它带着没并回的日志，读一遍就并好了
    let (_, there) = backup::check_db(&to.join(DB))?;
    let (_, here) = backup::check_db(&from.join(DB))?;
    if there != here {
        return Err(Error::Other(t("核对时发现数据库不一致", "The databases did not match when checked").into()));
    }
    rebase(to)?;
    super::point_to(home, to)?;
    let _ = fs::remove_file(to.join(MARKER));
    if let Ok(bytes) = serde_json::to_vec(&Leftover { root: from.clone(), files }) {
        let _ = fs::write(home.join(LEFTOVER), bytes);
    }
    Ok(())
}

/// 第三步：从 `root` 正常打开了，删掉旧位置的数据。返回腾出多少。
pub fn clean(home: &Path, root: &Path) -> Option<u64> {
    let _busy = BUSY.lock();
    let record = home.join(LEFTOVER);
    let old: Leftover = read(&record)?;
    let mut freed = 0;
    // 又换回来了：那就是正在用的，不能删
    if !same(&old.root, root) && old.root.is_dir() {
        for (rel, n) in &old.files {
            let file = old.root.join(rel);
            // 大小变了：搬走以后又被改过，留着
            let untouched = fs::metadata(&file).is_ok_and(|m| m.len() == *n) || rel == Path::new(DB);
            if untouched && !rel.is_absolute() && fs::remove_file(&file).is_ok() {
                freed += n;
            }
        }
        for name in ["lens.db-shm", "lens.db-wal"] {
            if !old.root.join(DB).exists() {
                let _ = fs::remove_file(old.root.join(name));
            }
        }
        for dir in DIRS {
            drop_empty(&old.root.join(dir));
        }
        if !same(&old.root, home) {
            // 自己选的那个文件夹整个不用了：网页数据、日志也不留
            for name in ["webview", "logs"] {
                gone(&old.root.join(name));
            }
            for name in [LOCK, RESULT] {
                let _ = fs::remove_file(old.root.join(name));
            }
            let _ = fs::remove_dir(&old.root);
        }
    }
    let _ = fs::remove_file(&record);
    Some(freed)
}

/// 由里到外删空文件夹；还有东西的留着
fn drop_empty(dir: &Path) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for e in rd.flatten() {
        if e.path().is_dir() {
            drop_empty(&e.path());
        }
    }
    let _ = fs::remove_dir(dir);
}

/// 上一个进程的网页组件可能还没退干净，多试几次
fn gone(dir: &Path) {
    for _ in 0..10 {
        if !dir.exists() || fs::remove_dir_all(dir).is_ok() {
            return;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
}
