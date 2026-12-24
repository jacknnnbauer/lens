//! 词典引擎：`DictSource` trait、`DictRegistry`。

pub mod import;
pub mod index;
pub mod json;
pub mod mdx;
pub mod stardict;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};

use crate::db::{dicts, Db};
use crate::error::{Error, Result};
use index::DictIndex;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum DictKind {
    Mdx,
    Stardict,
    Json,
    Online,
}

impl DictKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Mdx => "mdx",
            Self::Stardict => "stardict",
            Self::Json => "json",
            Self::Online => "online",
        }
    }

    pub fn parse(s: &str) -> Result<Self> {
        match s {
            "mdx" => Ok(Self::Mdx),
            "stardict" => Ok(Self::Stardict),
            "json" => Ok(Self::Json),
            "online" => Ok(Self::Online),
            other => Err(Error::UnsupportedFormat(other.to_string())),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DictMeta {
    pub id: String,
    pub name: String,
    pub kind: DictKind,
    pub category: Option<String>,
    pub entry_count: u64,
    /// 词典文件名（不含扩展名）：用户改了显示名称后，靠它仍能认出 COCA、搭配这类参考词典
    #[serde(skip)]
    pub file_stem: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", content = "content", rename_all = "lowercase")]
pub enum EntryBody {
    Html(String),
    Text(String),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RawEntry {
    pub headword: String,
    pub body: EntryBody,
}

pub trait DictSource: Send + Sync {
    fn meta(&self) -> &DictMeta;
    /// 精确查词条，返回原始 HTML（或纯文本），可能多条（同形异义）
    fn lookup(&self, key: &str) -> Result<Vec<RawEntry>>;
    /// 读取资源（mdd 里的图片/音频/CSS），路径为词典内相对路径
    fn resource(&self, path: &str) -> Result<Option<Vec<u8>>>;
    /// 词条总数（遍历进度用）
    fn entry_total(&self) -> u64 {
        self.meta().entry_count
    }
    /// 按词典顺序遍历全部词条（全文索引用）：`f(序号, 词头, 正文)`，返回 false 时停止。
    /// 跳转词条（mdx 的 `@@@LINK=`）和同一记录的重复词头不回调；序号是遍历位置，只用于进度。
    fn for_each_entry(&self, f: &mut dyn FnMut(u64, &str, &EntryBody) -> bool) -> Result<()>;
}

/// 读词典目录下的散装资源文件（mdx 同目录的 CSS、StarDict 的 res/）。
/// 去掉 `?query` / `#fragment`；含 `..`、盘符或指向目录本身时返回 None，不允许越出 `dir`。
pub fn read_local_resource(dir: &Path, path: &str) -> Result<Option<Vec<u8>>> {
    let rel = path.split(['?', '#']).next().unwrap_or_default().trim().replace('\\', "/");
    let mut full = dir.to_path_buf();
    let mut depth = 0;
    for comp in rel.split('/').filter(|c| !c.is_empty() && *c != ".") {
        if comp == ".." || comp.contains(':') {
            return Ok(None);
        }
        full.push(comp);
        depth += 1;
    }
    if depth == 0 {
        return Ok(None);
    }
    match std::fs::read(&full) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if matches!(e.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::IsADirectory) => Ok(None),
        // Windows 上读目录会得到 PermissionDenied
        Err(_) if full.is_dir() => Ok(None),
        Err(e) => Err(e.into()),
    }
}

/// 已加载的词典：数据源 + 它的 FST（前缀 / 模糊查询直接用索引，不经过数据源）。
#[derive(Clone)]
pub struct LoadedDict {
    pub source: Arc<dyn DictSource>,
    pub index: Arc<DictIndex>,
}

/// 按数据库里的一行打开词典（索引必须已建好）。
/// load_all_checked 的结果
#[derive(Debug, Default, Clone, PartialEq)]
pub struct LoadReport {
    pub loaded: usize,
    /// 文件换过、要重建索引的词典 id
    pub stale: Vec<String>,
}

pub fn open_dict(row: &dicts::DictRow, index_dir: &Path) -> Result<LoadedDict> {
    let path = row
        .path
        .as_deref()
        .map(PathBuf::from)
        .ok_or_else(|| Error::InvalidDict(format!("词典 {} 缺少文件路径", row.name)))?;
    let (fst_path, dup_path) = index::index_paths(index_dir, &row.id);
    let index = Arc::new(DictIndex::open(&fst_path, &dup_path)?);
    let meta = row.meta()?;
    let source: Arc<dyn DictSource> = match meta.kind {
        DictKind::Json => Arc::new(json::JsonDict::open(meta, &path, index.clone())?),
        DictKind::Mdx => Arc::new(mdx::Mdx::open(meta, &path, index_dir, index.clone())?),
        DictKind::Stardict => {
            Arc::new(stardict::StarDict::open(meta, &path, index_dir, index.clone())?)
        }
        other => return Err(Error::UnsupportedFormat(other.as_str().to_string())),
    };
    Ok(LoadedDict { source, index })
}

pub struct DictRegistry {
    index_dir: PathBuf,
    dicts: RwLock<HashMap<String, LoadedDict>>,
}

impl DictRegistry {
    pub fn new(index_dir: PathBuf) -> Self {
        Self { index_dir, dicts: RwLock::new(HashMap::new()) }
    }

    pub fn index_dir(&self) -> &Path {
        &self.index_dir
    }

    /// 启动时加载所有索引就绪的词典；单部失败只记日志，不影响其他词典。返回成功加载的数量。
    #[cfg(test)]
    pub fn load_all(&self, db: &Db) -> Result<usize> {
        Ok(self.load_all_checked(db)?.loaded)
    }

    /// 加载全部本地词典，同时找出文件换过、索引已经对不上的（不加载，交给 reindex_dict 重建）：
    /// - 记下的文件指纹和现在的不同；
    /// - 上次重建到一半就退出了（状态还是 building）；
    /// - 文件在、索引不在（从备份恢复的）；
    /// - 0.53 以前导入、没有指纹的：词条数对不上才算（打开时报 InvalidDict），能打开就补记指纹。
    pub fn load_all_checked(&self, db: &Db) -> Result<LoadReport> {
        use dicts::IndexState;
        let rows = db.with_conn(dicts::list)?;
        let mut report = LoadReport::default();
        for row in rows.iter().filter(|r| r.kind != "online") {
            let Ok(kind) = DictKind::parse(&row.kind) else { continue };
            let current = row.path.as_deref().and_then(|p| import::file_signature(kind, Path::new(p)));
            if row.index_state == IndexState::Building && current.is_some() {
                report.stale.push(row.id.clone());
                continue;
            }
            if row.index_state != IndexState::Ready {
                continue;
            }
            if current.is_some() && !index::index_paths(&self.index_dir, &row.id).0.is_file() {
                tracing::info!(dict = %row.name, "词典没有索引，需要重建");
                report.stale.push(row.id.clone());
                continue;
            }
            let stored = db.with_conn(|c| dicts::file_sig(c, &row.id))?;
            if let (Some(s), Some(c)) = (&stored, &current) {
                if s != c {
                    tracing::info!(dict = %row.name, "词典文件换过，需要重建索引");
                    report.stale.push(row.id.clone());
                    continue;
                }
            }
            match open_dict(row, &self.index_dir) {
                Ok(d) => {
                    self.insert(d)?;
                    report.loaded += 1;
                    if stored.is_none() {
                        db.with_conn(|c| dicts::set_file_sig(c, &row.id, current.as_deref()))?;
                    }
                }
                Err(Error::InvalidDict(e)) if current.is_some() => {
                    tracing::info!(dict = %row.name, error = %e, "词典文件和索引对不上，需要重建索引");
                    report.stale.push(row.id.clone());
                }
                Err(e) => tracing::warn!(dict = %row.name, error = %e, "词典加载失败，已跳过"),
            }
        }
        Ok(report)
    }

    pub fn insert(&self, dict: LoadedDict) -> Result<()> {
        let id = dict.source.meta().id.clone();
        self.dicts.write().map_err(|_| Error::LockPoisoned)?.insert(id, dict);
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<Option<LoadedDict>> {
        Ok(self.dicts.read().map_err(|_| Error::LockPoisoned)?.get(id).cloned())
    }

    pub fn remove(&self, id: &str) -> Result<Option<LoadedDict>> {
        Ok(self.dicts.write().map_err(|_| Error::LockPoisoned)?.remove(id))
    }

    /// 已加载的全部本地词典（顺序不定）
    pub fn all(&self) -> Result<Vec<LoadedDict>> {
        Ok(self.dicts.read().map_err(|_| Error::LockPoisoned)?.values().cloned().collect())
    }

    pub fn len(&self) -> Result<usize> {
        Ok(self.dicts.read().map_err(|_| Error::LockPoisoned)?.len())
    }
}
