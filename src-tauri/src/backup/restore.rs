//! 从备份恢复：先解到旁边检查，重开时再换上。

use std::fs::{self, File};
use std::io;
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use zip::ZipArchive;

use super::{auto, check_db, create, inspect, not_ours, Contents, Manifest, AI_DIRS, BOOKS, DB, MANIFEST, PREFS, SETTINGS};
use crate::db::now_ms;
use crate::error::{Error, Result};
use crate::settings::Settings;

/// 正在解压、检查
const UNPACKING: &str = "restore-tmp";
/// 检查通过，等重开时换上
const READY: &str = "restore-ready";
/// 换下来的，换好就删（内容已经在「恢复前」备份里）
const REPLACED: &str = "restore-old";
/// 恢复的结果，界面读一次就删
const RESULT: &str = "restored.json";
/// 「恢复前」的备份留几份
const BEFORE_KEPT: usize = 2;
const BEFORE_PREFIX: &str = "lens-before-restore-";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Restored {
    /// 恢复的是什么时候的备份
    pub created_at: i64,
    /// 没换成：原因（原来的数据没动）
    pub error: Option<String>,
    /// 备份里的界面偏好
    pub prefs: Option<serde_json::Value>,
}

/// 只认这几类文件，别的一律忽略；返回在数据目录里的位置
fn accepted(name: &str) -> Option<PathBuf> {
    if [DB, SETTINGS, PREFS, MANIFEST, crate::coca::FILE].contains(&name) {
        return Some(name.into());
    }
    let mut parts = name.split('/');
    let top = parts.next()?;
    if top != BOOKS && !AI_DIRS.contains(&top) {
        return None;
    }
    let mut path = PathBuf::from(top);
    let mut deep = false;
    for p in parts {
        if p.is_empty() || p == "." || p == ".." || p.contains(['\\', ':']) {
            return None;
        }
        path.push(p);
        deep = true;
    }
    deep.then_some(path)
}

/// 检查备份、存一份现在的数据、把备份准备好。成功后重开 Lens 才真正换上。
pub fn stage(root: &Path, file: &Path) -> Result<Manifest> {
    let manifest = inspect(file)?;
    let tmp = root.join(UNPACKING);
    let _ = fs::remove_dir_all(&tmp);
    let done = unpack(root, file, &tmp, &manifest).and_then(|()| {
        let dir = auto::default_dir(root);
        create(root, &dir.join(format!("{BEFORE_PREFIX}{}.zip", now_ms())), Contents::Light)?;
        // 正在恢复的这份可能就是以前的「恢复前」备份，别把它清掉
        auto::prune(&dir, BEFORE_KEPT, |n| n.starts_with(BEFORE_PREFIX) && n.ends_with(".zip") && dir.join(n) != file);
        let ready = root.join(READY);
        if ready.exists() {
            fs::remove_dir_all(&ready)?;
        }
        Ok(fs::rename(&tmp, &ready)?)
    });
    if let Err(e) = done {
        let _ = fs::remove_dir_all(&tmp);
        return Err(e);
    }
    Ok(manifest)
}

fn unpack(root: &Path, file: &Path, tmp: &Path, manifest: &Manifest) -> Result<()> {
    fs::create_dir_all(tmp)?;
    let mut zip = ZipArchive::new(File::open(file)?).map_err(|_| not_ours())?;
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i).map_err(|_| not_ours())?;
        let Some(path) = entry.name().ok().and_then(|n| accepted(&n)) else { continue };
        let to = tmp.join(path);
        if let Some(dir) = to.parent() {
            fs::create_dir_all(dir)?;
        }
        io::copy(&mut entry, &mut File::create(&to)?).map_err(|e| match e.kind() {
            // 校验码不对、数据断了
            io::ErrorKind::InvalidData | io::ErrorKind::InvalidInput | io::ErrorKind::UnexpectedEof => not_ours(),
            _ => Error::Io(e),
        })?;
    }
    let db = tmp.join(DB);
    let (schema, _) = check_db(&db).map_err(|_| not_ours())?;
    if schema != manifest.schema {
        return Err(not_ours());
    }
    rebase_dicts(&db, Path::new(&manifest.root), root)?;
    keep_local_settings(root, &tmp.join(SETTINGS))
}

/// 词典记录里指着旧数据目录的路径（内置词典、索引）改到这台电脑的数据目录
fn rebase_dicts(db: &Path, old: &Path, new: &Path) -> Result<()> {
    if old == new {
        return Ok(());
    }
    let mut c = Connection::open(db)?;
    let tx = c.transaction()?;
    let rows: Vec<(String, Option<String>, Option<String>)> =
        tx.prepare("SELECT id, path, index_path FROM dict")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
    let moved = |p: Option<String>| p.map(|p| crate::portable::rebase(&p, old, new).unwrap_or(p));
    for (id, path, index) in rows {
        tx.execute("UPDATE dict SET path = ?2, index_path = ?3 WHERE id = ?1", params![id, moved(path), moved(index)])?;
    }
    tx.commit()?;
    Ok(())
}

/// 自动备份放哪、开不开跟着电脑走，不跟着备份走
fn keep_local_settings(root: &Path, staged: &Path) -> Result<()> {
    if !staged.is_file() {
        return Ok(());
    }
    let mut s: Settings = serde_json::from_str(&fs::read_to_string(staged)?).map_err(|_| not_ours())?;
    let here: Settings = fs::read_to_string(root.join(SETTINGS)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
    s.general.backup_dir = here.general.backup_dir;
    s.general.auto_backup = here.general.auto_backup;
    fs::write(staged, serde_json::to_vec_pretty(&s)?)?;
    Ok(())
}

/// 启动时、打开数据库之前调用：有准备好的备份就换上。返回有没有换。
pub fn apply_pending(root: &Path) -> bool {
    let _ = fs::remove_dir_all(root.join(UNPACKING));
    let ready = root.join(READY);
    if !ready.is_dir() {
        return false;
    }
    let created_at = fs::read_to_string(ready.join(MANIFEST)).ok().and_then(|t| serde_json::from_str::<Manifest>(&t).ok()).map_or(0, |m| m.created_at);
    let prefs = fs::read_to_string(ready.join(PREFS)).ok().and_then(|t| serde_json::from_str(&t).ok());
    let done = swap(root, &ready);
    let result = Restored { created_at, error: done.as_ref().err().map(ToString::to_string), prefs: prefs.filter(|_| done.is_ok()) };
    if let Ok(bytes) = serde_json::to_vec(&result) {
        let _ = fs::write(root.join(RESULT), bytes);
    }
    let _ = fs::remove_dir_all(&ready);
    let _ = fs::remove_dir_all(root.join(REPLACED));
    match &done {
        Ok(()) => tracing::info!("已从备份恢复"),
        Err(e) => tracing::error!(error = %e, "从备份恢复失败，原来的数据没动"),
    }
    done.is_ok()
}

/// 界面取恢复的结果，取过就没有了
pub fn take_result(root: &Path) -> Option<Restored> {
    let path = root.join(RESULT);
    let text = fs::read_to_string(&path).ok()?;
    let _ = fs::remove_file(&path);
    serde_json::from_str(&text).ok()
}

/// 先补书和 AI 结果（只加没有的，文件名是哈希，多出来的不碍事），再换数据库和设置。
/// 换到一半断了电，下次启动接着换；换不了就全部换回去。
fn swap(root: &Path, ready: &Path) -> Result<()> {
    for dir in AI_DIRS.iter().chain([&BOOKS]) {
        add_missing(&ready.join(dir), &root.join(dir))?;
    }
    let coca = ready.join(crate::coca::FILE);
    if coca.is_file() && !root.join(crate::coca::FILE).exists() {
        move_file(&coca, &root.join(crate::coca::FILE))?;
    }

    let old = root.join(REPLACED);
    fs::create_dir_all(&old)?;
    // -wal、-shm 属于旧数据库，必须一起拿走，不然会并进新的里
    let names: [&str; 4] = [DB, "lens.db-wal", "lens.db-shm", SETTINGS];
    let has_settings = ready.join(SETTINGS).is_file() || old.join(SETTINGS).is_file();
    let out = || -> Result<()> {
        // 数据库还在 ready 里 = 还没换；已经不在了 = 上次换好了数据库才断的
        if ready.join(DB).is_file() {
            for n in names.iter().filter(|n| **n != SETTINGS) {
                if root.join(n).exists() && !old.join(n).exists() {
                    move_file(&root.join(n), &old.join(n))?;
                }
            }
            move_file(&ready.join(DB), &root.join(DB))?;
        }
        if has_settings && ready.join(SETTINGS).is_file() {
            if root.join(SETTINGS).exists() && !old.join(SETTINGS).exists() {
                move_file(&root.join(SETTINGS), &old.join(SETTINGS))?;
            }
            move_file(&ready.join(SETTINGS), &root.join(SETTINGS))?;
        }
        Ok(())
    };
    if let Err(e) = out() {
        for n in names {
            if old.join(n).exists() {
                let _ = fs::remove_file(root.join(n));
                if let Err(e) = move_file(&old.join(n), &root.join(n)) {
                    tracing::error!(file = n, error = %e, "把原来的数据放回去失败");
                }
            }
        }
        return Err(e);
    }
    // 书库例句的索引按文章编号记，换了数据库就对不上了：删掉，后台会重建
    for n in ["corpus.db", "corpus.db-wal", "corpus.db-shm"] {
        let _ = fs::remove_file(root.join("index").join(n));
    }
    Ok(())
}

fn add_missing(from: &Path, to: &Path) -> Result<()> {
    let Ok(rd) = fs::read_dir(from) else { return Ok(()) };
    fs::create_dir_all(to)?;
    for e in rd.flatten() {
        let (src, dest) = (e.path(), to.join(e.file_name()));
        if src.is_dir() {
            add_missing(&src, &dest)?;
        } else if !dest.exists() {
            move_file(&src, &dest)?;
        }
    }
    Ok(())
}

/// 改名；刚退出的那个 Lens、杀毒软件可能还占着文件，等一等再试
fn move_file(from: &Path, to: &Path) -> Result<()> {
    let mut tries = 0;
    loop {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if tries >= 25 || e.kind() == io::ErrorKind::NotFound => return Err(e.into()),
            Err(_) => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(200));
            }
        }
    }
}
