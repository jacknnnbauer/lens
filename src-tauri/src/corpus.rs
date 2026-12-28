//! 书库例句：把「阅读」里的文章和书逐句建全文索引（`index/corpus.db`，不进主库，备份不会变大），
//! 查词时列出这个词在你自己书里的原句，点一下回到书里那一页。
//!
//! - `doc(article_id, version)`：建过索引的文章，version = 文章的 updated_at，改过就重建
//! - `sent(id, article_id, chapter, pos)`：每句在第几章、章内的位置（0–1）
//! - `fts(text)`：FTS5，rowid = sent.id；不用 porter 词干（university 不该命中 universe），
//!   变形靠查询时把原形展开成 went / goes / going 这些写法

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

use rusqlite::{params, Connection};
use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::app_state::AppState;
use crate::error::{Error, Result};

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS doc (article_id INTEGER PRIMARY KEY, version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sent (id INTEGER PRIMARY KEY, article_id INTEGER NOT NULL, chapter INTEGER NOT NULL, pos REAL NOT NULL);
CREATE INDEX IF NOT EXISTS sent_article ON sent (article_id);
CREATE VIRTUAL TABLE IF NOT EXISTS fts USING fts5(text, tokenize = 'unicode61 remove_diacritics 2');
";

/// 太短（标题、页眉）或太长（没断开的整段）的句子不收
const MIN_WORDS: usize = 4;
const MAX_CHARS: usize = 1500;
/// 一个词最多返回几句；同一本书最多几句（免得一本书占满）
pub const MAX_HITS: usize = 30;
const PER_DOC: usize = 3;

static DB: Mutex<Option<(PathBuf, Connection)>> = Mutex::new(None);
static APP: OnceLock<AppHandle> = OnceLock::new();
static RUNNING: AtomicBool = AtomicBool::new(false);
static DIRTY: AtomicBool = AtomicBool::new(false);

pub fn open(path: &Path) -> Result<Connection> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let conn = Connection::open(path)?;
    conn.execute_batch(SCHEMA)?;
    Ok(conn)
}

fn with_db<R>(root: &Path, f: impl FnOnce(&mut Connection) -> Result<R>) -> Result<R> {
    let path = root.join("index").join("corpus.db");
    let mut guard = DB.lock().map_err(|_| Error::Other("corpus lock".into()))?;
    if guard.as_ref().is_none_or(|(p, _)| *p != path) {
        *guard = Some((path.clone(), open(&path)?));
    }
    let (_, conn) = guard.as_mut().expect("opened above");
    f(conn)
}

/// 一个词可能的写法：原形、规则变化（-s -es -ed -ing -er -est，y→i，去 e，双写词尾）、不规则变化。
pub fn forms(word: &str) -> Vec<String> {
    let w = word.to_lowercase();
    let mut out = vec![w.clone()];
    let mut add = |s: String| {
        if !out.contains(&s) {
            out.push(s);
        }
    };
    let chars: Vec<char> = w.chars().collect();
    let n = chars.len();
    if n >= 2 && chars.iter().all(|c| c.is_ascii_alphabetic()) {
        let vowel = |c: char| "aeiou".contains(c);
        for suf in ["s", "ed", "ing", "er", "est"] {
            add(format!("{w}{suf}"));
        }
        if w.ends_with(['s', 'x', 'z']) || w.ends_with("ch") || w.ends_with("sh") || w.ends_with('o') {
            add(format!("{w}es"));
        }
        if let Some(stem) = w.strip_suffix('y').filter(|_| n >= 3 && !vowel(chars[n - 2])) {
            for suf in ["ies", "ied", "ier", "iest"] {
                add(format!("{stem}{suf}"));
            }
        }
        if let Some(stem) = w.strip_suffix('e') {
            for suf in ["d", "r", "st"] {
                add(format!("{w}{suf}"));
            }
            if !w.ends_with("ee") {
                add(format!("{stem}ing"));
            }
        }
        // 辅音 + 元音 + 辅音结尾的短词双写：stop → stopped, big → bigger
        let last = chars[n - 1];
        if n >= 3 && !vowel(last) && !"wxy".contains(last) && vowel(chars[n - 2]) && !vowel(chars[n - 3]) {
            for suf in ["ed", "ing", "er", "est"] {
                add(format!("{w}{last}{suf}"));
            }
        }
    }
    for f in crate::batch::parse::irregular_forms(&w) {
        add(f.to_string());
    }
    out
}

/// 查询里的词（字母数字串，小写）；和 FTS 的 unicode61 分词一致
fn tokens(s: &str) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let mut start = None;
    for (i, c) in s.char_indices() {
        if c.is_alphanumeric() {
            start.get_or_insert(i);
        } else if let Some(st) = start.take() {
            out.push((st, i));
        }
    }
    if let Some(st) = start {
        out.push((st, s.len()));
    }
    out
}

/// 要找的说法：每个候选是一串词（短语的第一个词换成各种变形：give up → gave up）
fn variants(query: &str, base: &str) -> Vec<Vec<String>> {
    let words: Vec<String> = tokens(query).iter().map(|&(a, z)| query[a..z].to_lowercase()).collect();
    let Some(first) = words.first() else { return Vec::new() };
    let mut heads = forms(first);
    if words.len() == 1 && !base.is_empty() {
        for f in forms(&base.to_lowercase()) {
            if !heads.contains(&f) {
                heads.push(f);
            }
        }
    }
    heads.into_iter().map(|h| std::iter::once(h).chain(words[1..].iter().cloned()).collect()).collect()
}

/// FTS5 查询串：`"went" OR "goes" OR "give up"`
fn fts_query(variants: &[Vec<String>]) -> Option<String> {
    let parts: Vec<String> = variants.iter().filter(|v| !v.is_empty()).map(|v| format!("\"{}\"", v.join(" "))).collect();
    (!parts.is_empty()).then(|| parts.join(" OR "))
}

/// 句中第一处命中的 UTF-16 区间
fn locate(sentence: &str, variants: &[Vec<String>]) -> Option<(usize, usize)> {
    let toks = tokens(sentence);
    let lower: Vec<String> = toks.iter().map(|&(a, z)| sentence[a..z].to_lowercase()).collect();
    for i in 0..toks.len() {
        for v in variants {
            if i + v.len() <= toks.len() && v.iter().zip(&lower[i..]).all(|(a, b)| a == b) {
                let (a, z) = (toks[i].0, toks[i + v.len() - 1].1);
                let u16 = |b: usize| sentence[..b].encode_utf16().count();
                return Some((u16(a), u16(z)));
            }
        }
    }
    None
}

fn worth_indexing(s: &str) -> bool {
    s.chars().count() <= MAX_CHARS && s.split_whitespace().filter(|w| w.chars().any(|c| c.is_ascii_alphabetic())).count() >= MIN_WORDS
}

/// 重建一篇文章的索引。`chapters`：(章序号, 正文纯文本)
pub fn index_doc(conn: &mut Connection, article_id: i64, version: i64, chapters: &[(i64, String)]) -> Result<usize> {
    let tx = conn.transaction()?;
    remove_in(&tx, article_id)?;
    let mut n = 0;
    {
        let mut ins_sent = tx.prepare("INSERT INTO sent (article_id, chapter, pos) VALUES (?1, ?2, ?3)")?;
        let mut ins_fts = tx.prepare("INSERT INTO fts (rowid, text) VALUES (?1, ?2)")?;
        for (chapter, text) in chapters {
            let sentences = crate::capture::sentence::split(text);
            let total: usize = sentences.iter().map(String::len).sum::<usize>().max(1);
            let mut seen = 0usize;
            for s in &sentences {
                let pos = seen as f64 / total as f64;
                seen += s.len();
                if !worth_indexing(s) {
                    continue;
                }
                ins_sent.execute(params![article_id, chapter, pos])?;
                ins_fts.execute(params![tx.last_insert_rowid(), s])?;
                n += 1;
            }
        }
    }
    tx.execute("INSERT OR REPLACE INTO doc (article_id, version) VALUES (?1, ?2)", params![article_id, version])?;
    tx.commit()?;
    Ok(n)
}

fn remove_in(conn: &Connection, article_id: i64) -> Result<()> {
    conn.execute("DELETE FROM fts WHERE rowid IN (SELECT id FROM sent WHERE article_id = ?1)", [article_id])?;
    conn.execute("DELETE FROM sent WHERE article_id = ?1", [article_id])?;
    conn.execute("DELETE FROM doc WHERE article_id = ?1", [article_id])?;
    Ok(())
}

/// 命中的一句（书名在命令里补上）
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    pub article_id: i64,
    pub chapter: i64,
    pub pos: f64,
    /// 长句按从句截过（两端带 …）
    pub sentence: String,
    pub hl_start: usize,
    pub hl_end: usize,
}

/// 在索引里找这个词（`base` 是原形，用来补变形；短语只变第一个词）。同一篇最多 3 句，先挑长短适中的。
pub fn search(conn: &Connection, query: &str, base: &str, limit: usize) -> Result<Vec<Hit>> {
    let vs = variants(query, base);
    let Some(q) = fts_query(&vs) else { return Ok(Vec::new()) };
    let mut stmt = conn.prepare(
        "SELECT s.article_id, s.chapter, s.pos, f.text FROM fts f JOIN sent s ON s.id = f.rowid
         WHERE fts MATCH ?1 ORDER BY rank LIMIT 400",
    )?;
    let rows = stmt.query_map([q], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, f64>(2)?, r.get::<_, String>(3)?)))?;
    let mut all: Vec<(i64, i64, f64, String)> = rows.collect::<std::result::Result<_, _>>()?;
    // 长短适中（40–220 字）的排前面，其余按原来的相关度
    all.sort_by_key(|(_, _, _, s)| {
        let n = s.chars().count();
        u8::from(!(40..=220).contains(&n))
    });
    let mut per: HashMap<i64, usize> = HashMap::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for (article_id, chapter, pos, text) in all {
        if out.len() >= limit {
            break;
        }
        let count = per.entry(article_id).or_default();
        if *count >= PER_DOC || !seen.insert(text.clone()) {
            continue;
        }
        let Some(hl) = locate(&text, &vs) else { continue };
        let (sentence, hl_start, hl_end) = match crate::capture::sentence::extract(&text, hl) {
            Some(c) => (c.sentence, c.hl_start, c.hl_end),
            None => (text, hl.0, hl.1),
        };
        *count += 1;
        out.push(Hit { article_id, chapter, pos, sentence, hl_start, hl_end });
    }
    Ok(out)
}

/// 一篇文章的纯文本，按章：书读 epub 每章（`text` 把 XHTML 变成纯文本），普通文章去掉 Markdown 记号
pub fn chapters_of(state: &AppState, id: i64, text: fn(&str) -> String) -> Result<Option<Vec<(i64, String)>>> {
    let (hash, info, article) = state.db.with_conn(|c| {
        let hash = crate::db::articles::book_hash(c, id)?;
        let info = if hash.is_some() { crate::db::articles::book_info(c, id)? } else { None };
        let article = if hash.is_none() { crate::db::articles::get(c, id)? } else { None };
        Ok((hash, info, article))
    })?;
    match (hash, info, article) {
        (Some(hash), Some(info), _) => {
            let path = crate::commands::articles::book_file(&state.root, &hash);
            let mut out = Vec::new();
            for c in &info.chapters {
                match crate::epub::read_chapter(&path, &c.href) {
                    Ok(html) => out.push((c.idx, text(&html))),
                    Err(e) => tracing::debug!(id, chapter = c.idx, error = %e, "书库例句：读章节失败"),
                }
            }
            Ok(Some(out))
        }
        (None, _, Some(a)) => Ok(Some(vec![(0, crate::db::articles::plain(&a.body))])),
        _ => Ok(None),
    }
}

/// 让索引跟上阅读里的文章：新的、改过的重建，删掉的去掉。
pub fn sync(state: &AppState) -> Result<()> {
    let articles: Vec<(i64, i64)> = state.db.with_conn(|c| {
        let mut stmt = c.prepare("SELECT id, updated_at FROM article")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    })?;
    let indexed: HashMap<i64, i64> = with_db(&state.root, |c| {
        let mut stmt = c.prepare("SELECT article_id, version FROM doc")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    })?;
    let live: HashSet<i64> = articles.iter().map(|(id, _)| *id).collect();
    for id in indexed.keys().filter(|id| !live.contains(id)) {
        with_db(&state.root, |c| remove_in(c, *id))?;
    }
    for (id, version) in articles {
        if indexed.get(&id) == Some(&version) {
            continue;
        }
        let t = std::time::Instant::now();
        // 读书在锁外做，建索引时才拿锁，查词不会被一整本书卡住
        let Some(chapters) = chapters_of(state, id, crate::epub::text_of_html)? else { continue };
        let n = with_db(&state.root, |c| index_doc(c, id, version, &chapters))?;
        tracing::info!(id, sentences = n, ms = t.elapsed().as_millis() as u64, "书库例句：已建索引");
    }
    Ok(())
}

/// 启动时记下 AppHandle，之后导入、编辑、删除文章时调 `touch` 即可
pub fn init(app: &AppHandle) {
    let _ = APP.set(app.clone());
    // 等启动的活（词典、词频表）忙完再开始
    let _ = std::thread::Builder::new().name("lens-corpus-start".into()).spawn(|| {
        std::thread::sleep(std::time::Duration::from_secs(8));
        touch();
    });
}

/// 阅读里的文章变了：后台同步索引（正在同步就做完再来一遍）
pub fn touch() {
    let Some(app) = APP.get().cloned() else { return };
    DIRTY.store(true, Ordering::SeqCst);
    if RUNNING.swap(true, Ordering::SeqCst) {
        return;
    }
    let spawned = std::thread::Builder::new().name("lens-corpus".into()).spawn(move || {
        while DIRTY.swap(false, Ordering::SeqCst) {
            if let Err(e) = sync(&app.state::<AppState>()) {
                tracing::warn!(error = %e, "书库例句：同步索引失败");
            }
            // 新来的书正好有 Kindle 标注在等它
            if let Err(e) = crate::kindle::marks::settle(&app.state::<AppState>()) {
                tracing::warn!(error = %e, "Kindle：标注挂到书上失败");
            }
        }
        RUNNING.store(false, Ordering::SeqCst);
        // 结束前又有新改动、但没赶上这一轮
        if DIRTY.load(Ordering::SeqCst) {
            touch();
        }
    });
    if spawned.is_err() {
        RUNNING.store(false, Ordering::SeqCst);
    }
}

/// 查词用：在书库里找这个词
pub fn find(state: &AppState, query: &str, base: &str) -> Result<Vec<Hit>> {
    with_db(&state.root, |c| search(c, query, base, MAX_HITS))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        let c = Connection::open_in_memory().unwrap();
        c.execute_batch(SCHEMA).unwrap();
        c
    }

    fn hl(h: &Hit) -> String {
        let u: Vec<u16> = h.sentence.encode_utf16().collect();
        String::from_utf16_lossy(&u[h.hl_start..h.hl_end])
    }

    #[test]
    fn forms_cover_regular_and_irregular_inflections() {
        let f = forms("run");
        for w in ["run", "runs", "running", "ran"] {
            assert!(f.contains(&w.to_string()), "{w} 不在 {f:?}");
        }
        assert!(forms("carry").contains(&"carried".to_string()));
        assert!(forms("make").contains(&"making".to_string()));
        assert!(forms("stop").contains(&"stopped".to_string()));
        assert!(forms("watch").contains(&"watches".to_string()));
    }

    #[test]
    fn finds_inflected_words_and_phrases_in_indexed_books() {
        let mut c = mem();
        let ch = vec![
            (0, "Alice was beginning to get very tired of sitting by her sister on the bank. She ran across the field after it.".to_string()),
            (3, "There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself.".to_string()),
        ];
        assert_eq!(index_doc(&mut c, 7, 1, &ch).unwrap(), 3);

        let hits = search(&c, "run", "run", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!((hits[0].article_id, hits[0].chapter), (7, 0));
        assert_eq!(hl(&hits[0]), "ran");

        let hits = search(&c, "out of the way", "", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chapter, 3);
        assert_eq!(hl(&hits[0]), "out of the way");

        // university 不该命中 universe 这类词干相同的词；没有的词返回空
        assert!(search(&c, "sit", "sit", 10).unwrap().iter().all(|h| hl(h) == "sitting"));
        assert!(search(&c, "universe", "universe", 10).unwrap().is_empty());
    }

    #[test]
    fn reindexing_replaces_old_sentences_and_short_lines_are_skipped() {
        let mut c = mem();
        index_doc(&mut c, 1, 1, &[(0, "Chapter One\n\nThe whale swam far beyond the ship.".into())]).unwrap();
        index_doc(&mut c, 1, 2, &[(0, "The boat drifted slowly toward the shore.".into())]).unwrap();
        assert!(search(&c, "whale", "", 10).unwrap().is_empty());
        assert_eq!(search(&c, "boat", "", 10).unwrap().len(), 1);
        // 「Chapter One」太短，不收
        assert!(search(&c, "chapter", "", 10).unwrap().is_empty());
        remove_in(&c, 1).unwrap();
        assert!(search(&c, "boat", "", 10).unwrap().is_empty());
    }

    #[test]
    fn one_book_cannot_fill_all_the_results() {
        let mut c = mem();
        let text = (0..10).map(|i| format!("The tide number {i} rose over the old harbour wall.")).collect::<Vec<_>>().join(" ");
        index_doc(&mut c, 1, 1, &[(0, text)]).unwrap();
        index_doc(&mut c, 2, 1, &[(0, "A second tide came in before the dawn broke.".into())]).unwrap();
        let hits = search(&c, "tide", "", 30).unwrap();
        assert_eq!(hits.iter().filter(|h| h.article_id == 1).count(), PER_DOC);
        assert_eq!(hits.iter().filter(|h| h.article_id == 2).count(), 1);
    }
}
