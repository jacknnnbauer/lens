//! 随程序自带的反查索引：用内置词典的数据建一份「中文释义 → 英文词」，装好就能用中文找词。
//!
//! 和词典库无关：没有内置词典的老用户、删掉过它的人也有，词典库里不会多出一部词典。
//! 放在 `index/builtin-reverse.db`，表结构和各词典的全文索引一样（只有释义列）；启动时在后台建，数据换了就重建。

use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex};
use std::time::Duration;

use rusqlite::Connection;

use crate::error::Result;
use crate::fulltext;
use crate::gloss::{is_cjk, plain_text};

/// 索引目录里的文件名开头：清理残留索引时要留着
pub const FILE_PREFIX: &str = "builtin-reverse.";
const FILE: &str = "builtin-reverse.db";
/// 建法变了就加一
const FORMAT: u32 = 1;
/// 一段释义最多这么多个汉字
const MAX_CJK: usize = 12;
/// 刚启动就反查：最多等它建这么久
const WAIT: Duration = Duration::from_secs(20);

/// 建好了没有（建的时候反查等着）
pub struct Ready {
    pending: Mutex<bool>,
    done: Condvar,
}

impl Default for Ready {
    fn default() -> Self {
        Self { pending: Mutex::new(true), done: Condvar::new() }
    }
}

impl Ready {
    pub fn wait(&self) {
        if let Ok(p) = self.pending.lock() {
            let _ = self.done.wait_timeout_while(p, WAIT, |p| *p);
        }
    }

    fn finish(&self) {
        if let Ok(mut p) = self.pending.lock() {
            *p = false;
        }
        self.done.notify_all();
    }
}

fn version() -> String {
    format!("builtin-{FORMAT}-{}", crate::builtin_dict::data_len())
}

fn path_in(index_dir: &Path) -> PathBuf {
    index_dir.join(FILE)
}

pub fn open(index_dir: &Path) -> Option<Connection> {
    fulltext::open_file(&path_in(index_dir), &version())
}

/// 内置词典的释义 →「；」连起来的中文短语。单个字也收（狗、水）；
/// 专业标签 [计]、夹着英文的说明（run的过去式）不收
fn segments(html: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in html.split("</div>") {
        if line.contains("class=\"ph\"") {
            continue;
        }
        let text = plain_text(line);
        let mut depth = 0i32;
        let mut square = false;
        let mut cur = String::new();
        let mut push = |cur: &mut String| {
            let seg = std::mem::take(cur);
            // 行首的词性（a. / vt. / n.）
            let seg = match seg.trim().split_once('.') {
                Some((p, rest)) if !p.is_empty() && p.len() <= 6 && p.chars().all(|c| c.is_ascii_alphabetic()) => rest.trim().to_string(),
                _ => seg.trim().to_string(),
            };
            let n = seg.chars().filter(|c| is_cjk(*c)).count();
            let mixed = seg.chars().any(|c| c.is_ascii_alphanumeric());
            if (1..=MAX_CJK).contains(&n) && !mixed && !out.contains(&seg) {
                out.push(seg);
            }
        };
        for c in text.chars() {
            match c {
                '[' => square = true,
                ']' => square = false,
                _ if square => {}
                '(' | '（' => {
                    depth += 1;
                    cur.push('（');
                }
                ')' | '）' => {
                    depth = (depth - 1).max(0);
                    cur.push('）');
                }
                ',' | ';' | '，' | '；' | '、' | '/' | '\n' if depth == 0 => push(&mut cur),
                _ => cur.push(c),
            }
        }
        push(&mut cur);
    }
    out
}

/// 没有或过期就建；已经是最新的什么也不做
pub fn ensure(index_dir: &Path) -> Result<()> {
    if crate::builtin_dict::data_len() == 0 || open(index_dir).is_some() {
        return Ok(());
    }
    let entries = crate::builtin_dict::entries()?;
    let rows = entries.iter().map(|(w, html)| (w.as_str(), segments(html).join("；")));
    fulltext::write_glosses(&path_in(index_dir), &version(), rows)
}

/// 启动时在后台调用
pub fn prepare(index_dir: &Path, ready: &Ready) {
    let started = std::time::Instant::now();
    match ensure(index_dir) {
        Ok(()) => tracing::info!(ms = started.elapsed().as_millis() as u64, "自带的反查索引就绪"),
        Err(e) => tracing::warn!(error = %e, "建自带的反查索引失败"),
    }
    ready.finish();
}

/// 反查自带的索引。文件坏了就重建一次再查；还不行当没有
pub fn hits(index_dir: &Path, query: &str) -> Option<Vec<(String, String)>> {
    let look = || open(index_dir).and_then(|c| fulltext::reverse_hits(&c, query).ok());
    if crate::builtin_dict::data_len() == 0 {
        return None;
    }
    look().or_else(|| {
        let _ = std::fs::remove_file(path_in(index_dir));
        ensure(index_dir).ok()?;
        look()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn segments_keep_single_characters_and_drop_labels() {
        let s = segments(
            "<div class=\"ph\">/dɒg/</div><div>n. 狗, 卑鄙的人, (尤指)家伙</div><div>vt. 跟踪, 尾随</div><div>run的过去式和过去分词</div><div>[计] 数据组, DOS命令</div>",
        );
        assert_eq!(s, ["狗", "卑鄙的人", "（尤指）家伙", "跟踪", "尾随", "数据组"]);
        assert_eq!(segments("<div>a. 使(权利, 要求)失效的；空的</div>"), ["使（权利, 要求）失效的", "空的"]);
    }

    #[test]
    fn built_once_answers_and_survives_damage() -> Result<()> {
        let dir = tempfile::tempdir()?;
        ensure(dir.path())?;
        let words = |q: &str| -> Vec<String> {
            let h = vec![("内置".to_string(), hits(dir.path(), q).unwrap_or_default())];
            let freq = crate::freq::get();
            fulltext::rank_reverse(q, &h, &|w| freq.rank(w), 10).into_iter().map(|w| w.word).collect()
        };
        for (zh, en) in [("狗", "dog"), ("猫", "cat"), ("水", "water"), ("桥", "bridge"), ("放弃", "abandon"), ("普遍存在", "ubiquitous"), ("生锈", "rust")] {
            assert!(words(zh).iter().any(|w| w == en), "{zh} → {:?}", words(zh));
        }
        // 单个字只要释义就是它的，不列「热狗、走狗」
        assert!(!words("狗").iter().any(|w| w == "hot dog" || w == "hotdog"));

        // 已经是最新的不重建
        let at = std::fs::metadata(path_in(dir.path()))?.modified()?;
        ensure(dir.path())?;
        assert_eq!(std::fs::metadata(path_in(dir.path()))?.modified()?, at);

        // 文件坏了：查的时候重建
        std::fs::write(path_in(dir.path()), b"not a database")?;
        assert!(words("狗").contains(&"dog".to_string()));
        Ok(())
    }

    #[test]
    fn lookups_wait_until_it_is_ready() {
        let ready = std::sync::Arc::new(Ready::default());
        let r = ready.clone();
        let t = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            r.finish();
        });
        let started = std::time::Instant::now();
        ready.wait();
        assert!(started.elapsed() >= Duration::from_millis(60) && started.elapsed() < Duration::from_secs(5));
        t.join().unwrap();
        ready.wait();
    }
}
