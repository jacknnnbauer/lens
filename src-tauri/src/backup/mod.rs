//! 备份与恢复：把恢复所需的一切装进一个 zip。
//!
//! 装：数据库、设置、电子书和 PDF、精读本与导读的 AI 结果、导入的 COCA 词频表、界面偏好。
//! 不装：词典文件和索引（太大，能重建）、API Key（在 Windows 凭据管理器里）、日志和缓存。
//!
//! 恢复分两步：`restore::stage` 先解到数据目录旁边并检查，全部通过后等重开；
//! `restore::apply_pending` 在启动时、打开数据库之前整体换上。任何一步失败，原来的数据都不动。

pub mod auto;
pub mod restore;

use std::fs::{self, File};
use std::io::{self, BufWriter, Read, Write};
use std::path::{Path, PathBuf};

use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::db::{migrations, now_ms};
use crate::error::{Error, Result};
use crate::i18n::t;

/// 备份文件的格式版本：结构有不兼容的变化才加
pub const FORMAT: u32 = 1;
const APP: &str = "Lens";
const MANIFEST: &str = "manifest.json";
const DB: &str = "lens.db";
const SETTINGS: &str = "settings.json";
const PREFS: &str = "prefs.json";
/// 精读本、导读：重新生成要花钱，任何备份都带上（文件名是书的哈希，不会串）
const AI_DIRS: [&str; 2] = ["digests", "guides"];
const BOOKS: &str = "books";

/// 备份里有多少东西，恢复前给用户对照
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Counts {
    pub words: i64,
    pub highlights: i64,
    pub texts: i64,
    pub lookups: i64,
}

impl Counts {
    pub fn read(c: &Connection) -> Result<Self> {
        let n = |table: &str| c.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get::<_, i64>(0));
        Ok(Self { words: n("word")?, highlights: n("annotation")?, texts: n("article")?, lookups: n("history")? })
    }

    /// 生词、划线、文章都没有：像是新装的或刚清空的
    pub fn is_blank(&self) -> bool {
        self.words == 0 && self.highlights == 0 && self.texts == 0
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub app: String,
    pub format: u32,
    /// 存这份备份的 Lens 版本
    pub version: String,
    /// 数据库版本
    pub schema: i32,
    pub created_at: i64,
    /// 当时的数据目录：恢复到别处时，用它换掉词典记录里的路径
    pub root: String,
    /// 带不带电子书
    pub books: bool,
    pub counts: Counts,
}

/// 备份里装多少
pub enum Contents {
    /// 手动存的：连书和词频表；`prefs` 是界面偏好（JSON）
    Full { books: bool, prefs: Option<serde_json::Value> },
    /// 自动存的、恢复前存的：数据库、设置、AI 结果
    Light,
}

/// 用完就删的临时文件夹
struct Scratch(PathBuf);

impl Scratch {
    fn new(root: &Path) -> Result<Self> {
        let dir = root.join(format!("backup-tmp-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir_all(&dir)?;
        Ok(Self(dir))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn zip_err(e: zip::result::ZipError) -> Error {
    match e {
        zip::result::ZipError::Io(e) => Error::Io(e),
        e => Error::Other(e.to_string()),
    }
}

/// 把 `root` 的数据存成 `dest`。先写 `<dest>.part`，读回来校验过才改名，不会留下半个文件。
pub fn create(root: &Path, dest: &Path, contents: Contents) -> Result<Manifest> {
    let tmp = Scratch::new(root)?;
    let copy = tmp.0.join(DB);
    // 另开一个连接复制：不占着软件正在用的那个，备份时照常查词
    let source = Connection::open(root.join(DB))?;
    source.busy_timeout(std::time::Duration::from_secs(10))?;
    source.execute("VACUUM INTO ?1", [copy.to_string_lossy()])?;
    drop(source);
    let (schema, counts) = check_db(&copy)?;

    let mut files: Vec<(String, PathBuf)> = vec![(DB.into(), copy)];
    let mut add = |name: &str| {
        let p = root.join(name);
        if p.is_file() {
            files.push((name.into(), p));
        }
    };
    add(SETTINGS);
    let mut with_books = false;
    if let Contents::Full { books, .. } = &contents {
        add(crate::coca::FILE);
        with_books = *books;
    }
    for dir in AI_DIRS.iter().chain(with_books.then_some(&BOOKS)) {
        collect(&root.join(dir), dir, &mut files);
    }
    let manifest = Manifest {
        app: APP.into(),
        format: FORMAT,
        version: env!("CARGO_PKG_VERSION").into(),
        schema,
        created_at: now_ms(),
        root: root.to_string_lossy().into_owned(),
        books: with_books,
        counts,
    };
    let mut extra = vec![(MANIFEST, serde_json::to_vec_pretty(&manifest)?)];
    if let Contents::Full { prefs: Some(p), .. } = &contents {
        extra.push((PREFS, serde_json::to_vec(p)?));
    }

    if let Some(dir) = dest.parent() {
        fs::create_dir_all(dir)?;
    }
    let part = PathBuf::from(format!("{}.part", dest.display()));
    let done = write_zip(&part, &extra, &files).and_then(|()| verify(&part, extra.len() + files.len())).and_then(|()| Ok(fs::rename(&part, dest)?));
    if let Err(e) = done {
        let _ = fs::remove_file(&part);
        return Err(e);
    }
    Ok(manifest)
}

/// `dir` 下的所有文件，名字写成 `<prefix>/…`；没写完的临时文件不要
fn collect(dir: &Path, prefix: &str, out: &mut Vec<(String, PathBuf)>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut items: Vec<_> = rd.flatten().collect();
    items.sort_by_key(|e| e.file_name());
    for e in items {
        let name = format!("{prefix}/{}", e.file_name().to_string_lossy());
        let p = e.path();
        if p.is_dir() {
            collect(&p, &name, out);
        } else if !name.ends_with(".tmp") {
            out.push((name, p));
        }
    }
}

fn write_zip(part: &Path, extra: &[(&str, Vec<u8>)], files: &[(String, PathBuf)]) -> Result<()> {
    let mut zip = ZipWriter::new(BufWriter::new(File::create(part)?));
    let packed = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for (name, bytes) in extra {
        zip.start_file(*name, packed).map_err(zip_err)?;
        zip.write_all(bytes)?;
    }
    for (name, path) in files {
        let mut f = File::open(path)?;
        // epub、pdf 本来就压缩过，再压只费时间
        let options = if name.ends_with(".epub") || name.ends_with(".pdf") { packed.compression_method(CompressionMethod::Stored) } else { packed };
        zip.start_file(name.as_str(), options.large_file(f.metadata()?.len() > u32::MAX as u64 / 2)).map_err(zip_err)?;
        io::copy(&mut f, &mut zip)?;
    }
    let file = zip.finish().map_err(zip_err)?.into_inner().map_err(|e| Error::Io(e.into_error()))?;
    file.sync_all()?;
    Ok(())
}

/// 读回来从头到尾过一遍（zip 每个文件都有校验码）
fn verify(path: &Path, expected: usize) -> Result<()> {
    let mut zip = ZipArchive::new(File::open(path)?).map_err(zip_err)?;
    if zip.len() != expected {
        return Err(Error::Other(t("备份文件没有写完整", "The backup file is incomplete").into()));
    }
    for i in 0..zip.len() {
        io::copy(&mut zip.by_index(i).map_err(zip_err)?, &mut io::sink())?;
    }
    Ok(())
}

/// 数据库是好的：返回版本和数量
pub fn check_db(path: &Path) -> Result<(i32, Counts)> {
    let c = Connection::open(path)?;
    let state: String = c.query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))?;
    if state != "ok" {
        return Err(Error::Other(crate::tf!("数据库有损坏：{}", "The database is damaged: {}", state)));
    }
    Ok((migrations::current_version(&c)?, Counts::read(&c)?))
}

fn not_ours() -> Error {
    Error::Other(t("这不是 Lens 的备份文件，或者文件已经损坏", "This is not a Lens backup, or the file is damaged").into())
}

/// 看一眼备份是什么时候的、有多少东西；不是 Lens 的备份、或比软件新的，报错
pub fn inspect(path: &Path) -> Result<Manifest> {
    let mut zip = ZipArchive::new(File::open(path)?).map_err(|_| not_ours())?;
    let mut text = String::new();
    zip.by_name(MANIFEST).map_err(|_| not_ours())?.take(1 << 20).read_to_string(&mut text).map_err(|_| not_ours())?;
    // 先只看版本：更新的格式可能连字段都变了
    let raw: serde_json::Value = serde_json::from_str(&text).map_err(|_| not_ours())?;
    if raw["app"] != APP {
        return Err(not_ours());
    }
    let newer = raw["format"].as_u64().is_some_and(|f| f > FORMAT as u64) || raw["schema"].as_i64().is_some_and(|s| s > migrations::latest_version() as i64);
    if newer {
        let v = raw["version"].as_str().unwrap_or("?");
        return Err(Error::Other(crate::tf!("这份备份是更新的 Lens（v{}）存的，请先升级 Lens 再恢复", "This backup was made by a newer Lens (v{}). Update Lens first, then restore", v)));
    }
    if zip.by_name(DB).is_err() {
        return Err(not_ours());
    }
    serde_json::from_value(raw).map_err(|_| not_ours())
}

/// 文件夹里的文件一共多大
pub fn dir_size(dir: &Path) -> u64 {
    let Ok(rd) = fs::read_dir(dir) else { return 0 };
    rd.flatten().map(|e| if e.path().is_dir() { dir_size(&e.path()) } else { e.metadata().map_or(0, |m| m.len()) }).sum()
}

#[cfg(test)]
mod tests;
