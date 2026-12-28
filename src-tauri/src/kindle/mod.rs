//! 从 Kindle 导入：查过的词进生词本，带着当时那句话和书名；标注和笔记进摘录。
//! 只读 Kindle 上的文件，不往上面写任何东西。

pub mod clippings;
pub mod marks;
pub mod vocab;

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use rusqlite::{params, Connection};
use serde::Serialize;

use crate::db::history::{self, NewContext};
use crate::db::words;
use crate::error::{Error, Result};

/// 要读的文件
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Files {
    pub vocab: Option<PathBuf>,
    pub clippings: Option<PathBuf>,
}

impl Files {
    /// Kindle 的根目录（或者从它上面拷下来的文件夹）里有没有要的文件
    pub fn in_dir(dir: &Path) -> Files {
        let first = |at: &[&str]| at.iter().map(|p| dir.join(p)).find(|p| p.is_file());
        Files {
            vocab: first(&["system/vocabulary/vocab.db", "vocabulary/vocab.db", "vocab.db"]),
            clippings: first(&["documents/My Clippings.txt", "My Clippings.txt"]),
        }
    }

    pub fn is_empty(&self) -> bool {
        self.vocab.is_none() && self.clippings.is_none()
    }

    pub fn list(self) -> Vec<PathBuf> {
        self.vocab.into_iter().chain(self.clippings).collect()
    }

    /// 用户选的、拖进来的：可以是文件，也可以是整个文件夹或盘符
    pub fn from_paths(paths: &[PathBuf]) -> Files {
        let mut out = Files::default();
        for p in paths {
            let found = if p.is_dir() {
                Files::in_dir(p)
            } else if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("db")) {
                Files { vocab: Some(p.clone()), clippings: None }
            } else if p.extension().is_some_and(|e| e.eq_ignore_ascii_case("txt")) {
                Files { vocab: None, clippings: Some(p.clone()) }
            } else {
                Files::default()
            };
            out.vocab = out.vocab.or(found.vocab);
            out.clippings = out.clippings.or(found.clippings);
        }
        out
    }

    /// 插在电脑上的 Kindle（显示成一个盘的那些机型）
    pub fn plugged_in() -> Files {
        #[cfg(windows)]
        for letter in 'D'..='Z' {
            let root = PathBuf::from(format!("{letter}:/"));
            // 网络盘断开时会等很久，只看可移动的盘
            if !removable(&root) {
                continue;
            }
            let found = Files::in_dir(&root);
            if !found.is_empty() {
                return found;
            }
        }
        Files::default()
    }
}

#[cfg(windows)]
fn removable(root: &Path) -> bool {
    use windows::core::HSTRING;
    // 2 = DRIVE_REMOVABLE
    unsafe { windows::Win32::Storage::FileSystem::GetDriveTypeW(&HSTRING::from(root.to_string_lossy().replace('/', "\\"))) == 2 }
}

/// 列表里的一本书
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    pub key: String,
    pub title: String,
    pub author: Option<String>,
    /// 还没导入过的词（按原形算）
    pub words: usize,
    /// 还没导入过的标注
    pub marks: usize,
}

#[derive(Debug, Default, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    pub books: Vec<Book>,
    /// 在 Kindle 上标成已掌握、不导入的词数
    pub mastered: usize,
}

#[derive(Debug, Default, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Done {
    /// 生词本里新添的词
    pub added: usize,
    /// 原来就在生词本里、这次多了例句的词
    pub joined: usize,
    pub marks: usize,
}

/// 一次还没导入过的查词
#[derive(Debug, Clone)]
pub struct Item {
    book: String,
    lemma: String,
    lookup: vocab::Lookup,
}

/// 从文件里读出来的
#[derive(Debug, Default)]
pub struct Source {
    pub vocab: vocab::Vocab,
    pub marks: Vec<clippings::Mark>,
}

/// 还没导入过的
#[derive(Debug, Default)]
pub struct Plan {
    pub items: Vec<Item>,
    pub marks: Vec<(String, clippings::Mark)>,
    mastered: usize,
}

/// 两个文件里作者的写法不一样（「Fitzgerald, F. Scott」和「F. Scott Fitzgerald」），只按书名认
fn book_key(title: &str) -> String {
    title.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

fn seen_key(l: &vocab::Lookup) -> String {
    format!("w\n{}\n{}", l.word, l.usage)
}

/// 读出来，去掉导过的，词换成原形
pub fn plan(conn: &Connection, Source { vocab, marks }: Source, base: impl Fn(&str) -> String) -> Result<Plan> {
    let mut st = conn.prepare("SELECT 1 FROM kindle_seen WHERE key = ?1")?;
    let mut bases: HashMap<String, String> = HashMap::new();
    let mut here = HashSet::new();
    let mut out = Vec::new();
    for l in vocab.lookups {
        let key = seen_key(&l);
        if st.exists(params![key])? || !here.insert(key) {
            continue;
        }
        let lemma = bases.entry(l.word.clone()).or_insert_with(|| base(&l.word)).clone();
        if lemma.is_empty() {
            continue;
        }
        out.push(Item { book: book_key(&l.title), lemma, lookup: l });
    }
    let mut fresh = Vec::new();
    for m in marks {
        if !st.exists(params![marks::seen_key(&m)])? {
            fresh.push((book_key(&m.title), m));
        }
    }
    Ok(Plan { items: out, marks: fresh, mastered: vocab.mastered })
}

/// 每本书一行，最近读的在前
pub fn preview(p: &Plan) -> Preview {
    let mut books: Vec<(Book, HashSet<&str>, i64)> = Vec::new();
    let slot = |books: &mut Vec<(Book, HashSet<&str>, i64)>, key: &str, title: &str, author: &Option<String>| {
        books.iter().position(|(b, ..)| b.key == key).unwrap_or_else(|| {
            books.push((Book { key: key.into(), title: title.into(), author: author.clone(), words: 0, marks: 0 }, HashSet::new(), 0));
            books.len() - 1
        })
    };
    for i in &p.items {
        let at = slot(&mut books, &i.book, &i.lookup.title, &i.lookup.author);
        books[at].1.insert(&i.lemma);
        books[at].2 = books[at].2.max(i.lookup.at);
    }
    for (key, m) in &p.marks {
        let at = slot(&mut books, key, &m.title, &m.author);
        books[at].0.marks += 1;
        books[at].2 = books[at].2.max(m.at.unwrap_or(0));
    }
    books.sort_by_key(|(.., last)| std::cmp::Reverse(*last));
    Preview { books: books.into_iter().map(|(b, lemmas, _)| Book { words: lemmas.len(), ..b }).collect(), mastered: p.mastered }
}

/// 勾上的书里有哪些词（给调用的人去查简释）
pub fn lemmas(items: &[Item], books: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    items.iter().filter(|i| books.contains(&i.book) && seen.insert(&i.lemma)).map(|i| i.lemma.clone()).collect()
}

/// 书架上的书：按书名找
pub struct Shelf(Vec<(i64, String, String)>);

/// 去掉副标题和括号里的版本说明
fn main_title(t: &str) -> String {
    let short = book_key(t.split([':', '：', '(', '（', '[', '【']).next().unwrap_or(t));
    if short.is_empty() { book_key(t) } else { short }
}

impl Shelf {
    pub fn load(conn: &Connection) -> Result<Shelf> {
        let mut st = conn.prepare("SELECT id, title FROM article ORDER BY id")?;
        let rows = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        Ok(Shelf(rows.map(|r| r.map(|(id, t)| (id, book_key(&t), main_title(&t)))).collect::<rusqlite::Result<_>>()?))
    }

    /// 书名一样；或者只有一边写了副标题（两边都写了又不一样，多半是同一套里的另一本）
    pub fn find(&self, title: &str) -> Option<i64> {
        self.all(title).first().copied()
    }

    /// 同名的可能有几本（两个版本都导入过）
    pub fn all(&self, title: &str) -> Vec<i64> {
        let (full, main) = (book_key(title), main_title(title));
        if full.is_empty() {
            return Vec::new();
        }
        let same: Vec<i64> = self.0.iter().filter(|(_, f, _)| *f == full).map(|b| b.0).collect();
        if !same.is_empty() {
            return same;
        }
        let near: Vec<i64> = self.0.iter().filter(|(_, f, m)| *m == main && (*f == *m || full == main)).map(|b| b.0).collect();
        if near.len() == 1 { near } else { Vec::new() }
    }
}

/// 存进生词本和摘录：全部成功或者一条不留
pub fn import(conn: &Connection, plan: &Plan, books: &[String], briefs: &HashMap<String, String>) -> Result<Done> {
    let tx = conn.unchecked_transaction()?;
    let shelf = Shelf::load(&tx)?;
    let (mut added, mut joined) = (HashSet::new(), HashSet::new());
    for i in plan.items.iter().filter(|i| books.contains(&i.book)) {
        let l = &i.lookup;
        let at = if l.at > 0 { l.at } else { crate::db::now_ms() };
        let old = words::id_by_lemma(&tx, &i.lemma)?;
        let id = words::ensure(&tx, &i.lemma, briefs.get(&i.lemma).map(String::as_str), at)?;
        if old.is_none() {
            added.insert(id);
        }
        if !l.usage.is_empty() {
            let (hl_start, hl_end, surface) = vocab::spot(&l.usage, &l.word).unwrap_or((0, 0, l.word.clone()));
            let ctx = history::add_context(
                &tx,
                &NewContext {
                    lemma: &i.lemma,
                    surface: &surface,
                    sentence: &l.usage,
                    hl_start,
                    hl_end,
                    app: Some("Kindle"),
                    window_title: Some(&l.title).filter(|t| !t.is_empty()).map(String::as_str),
                    url: None,
                    method: "kindle",
                    article_id: shelf.find(&l.title),
                },
                at,
            )?;
            words::link_context(&tx, id, ctx)?;
            if !added.contains(&id) {
                joined.insert(id);
            }
        }
        tx.execute("INSERT OR IGNORE INTO kindle_seen (key) VALUES (?1)", params![seen_key(l)])?;
    }
    let mut marks = 0;
    for (_, m) in plan.marks.iter().filter(|(key, _)| books.contains(key)) {
        marks::add(&tx, m)?;
        marks += 1;
    }
    tx.commit()?;
    Ok(Done { added: added.len(), joined: joined.len(), marks })
}

/// `offset_ms`：本地时间比 UTC 快多少（标注文件里写的是 Kindle 上显示的时间）
pub fn read(files: &Files, offset_ms: i64) -> Result<Source> {
    if files.is_empty() {
        return Err(Error::Other(crate::i18n::t("没有找到 vocab.db 或 My Clippings.txt", "No vocab.db or My Clippings.txt found").into()));
    }
    let mut out = Source::default();
    if let Some(p) = &files.vocab {
        out.vocab = vocab::read(p).map_err(|e| {
            tracing::warn!(error = %e, "Kindle：读生词本失败");
            Error::Other(crate::i18n::t("这个文件读不出来，不像是 Kindle 的生词本（vocab.db）", "This file can't be read as a Kindle Vocabulary Builder file (vocab.db)").into())
        })?;
    }
    if let Some(p) = &files.clippings {
        out.marks = clippings::parse(&crate::db::articles::decode_file(&std::fs::read(p)?));
        for m in &mut out.marks {
            m.at = m.at.map(|t| t - offset_ms);
        }
        if out.marks.is_empty() && files.vocab.is_none() {
            return Err(Error::Other(crate::i18n::t("这个文件里没有 Kindle 的标注（要选 My Clippings.txt）", "No Kindle highlights in this file (choose My Clippings.txt)").into()));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn base(w: &str) -> String {
        match w {
            "ran" | "running" => "run".into(),
            "lost" => "lose".into(),
            w => w.to_lowercase(),
        }
    }

    const CLIPPINGS: &str = "The Great Gatsby (F. Scott Fitzgerald)\n- Your Highlight on Location 10-11 | Added on Monday, 1 January 2018 10:00:00\n\nSo we beat on, boats against the current\n==========\n原则 (瑞·达利欧)\n- 您在位置 #86-88的标注 | 添加于 2018年2月24日星期六 下午1:05:33\n\n痛苦加反思等于进步。\n==========\n";

    fn sample() -> Source {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("vocab.db");
        vocab::tests::sample(&p);
        let t = dir.path().join("My Clippings.txt");
        std::fs::write(&t, CLIPPINGS).unwrap();
        read(&Files::in_dir(dir.path()), 3_600_000).unwrap()
    }

    #[test]
    fn finds_the_file_on_the_device_or_in_a_copy() {
        let dir = tempfile::tempdir().unwrap();
        assert!(Files::in_dir(dir.path()).is_empty());
        let deep = dir.path().join("system/vocabulary");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::write(deep.join("vocab.db"), "").unwrap();
        assert!(Files::from_paths(&[dir.path().to_path_buf()]).vocab.is_some());
        assert_eq!(Files::from_paths(&["a.txt".into(), "x/vocab.DB".into()]), Files { vocab: Some("x/vocab.DB".into()), clippings: Some("a.txt".into()) });
        assert!(read(&Files::default(), 0).is_err());
        let other = dir.path().join("notes.txt");
        std::fs::write(&other, "随便写的").unwrap();
        assert!(read(&Files::from_paths(&[other]), 0).is_err(), "别的 txt 要说清楚");
    }

    #[test]
    fn imports_once_with_the_sentence_book_and_time() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            c.execute("INSERT INTO article (title, body, words, created_at, updated_at) VALUES ('The Great Gatsby: A Novel', 'b', 1, 0, 0)", [])?;
            // lose 早就收着，还有自己写的简释
            words::save(c, "lose", Some("丢"), None, &[])?;
            let p = plan(c, sample(), base)?;
            let v = preview(&p);
            assert_eq!(v.books.iter().map(|b| (b.title.as_str(), b.words)).collect::<Vec<_>>(), [("原则", 0), ("The Great Gatsby", 1), ("", 1)], "ran 和 running 是同一个词");
            assert_eq!(v.books.iter().map(|b| b.marks).collect::<Vec<_>>(), [1, 1, 0]);
            assert_eq!(v.mastered, 1);
            let all: Vec<String> = v.books.iter().map(|b| b.key.clone()).collect();
            assert_eq!(lemmas(&p.items, &all).len(), 2);
            let briefs = HashMap::from([("run".to_string(), "跑".to_string()), ("lose".to_string(), "失去".to_string())]);
            assert_eq!(import(c, &p, &all, &briefs)?, Done { added: 1, joined: 1, marks: 2 });

            let run = words::id_by_lemma(c, "run")?.unwrap();
            let (brief, at): (String, i64) = c.query_row("SELECT brief, created_at FROM word WHERE id = ?1", [run], |r| Ok((r.get(0)?, r.get(1)?)))?;
            assert_eq!((brief.as_str(), at), ("跑", 1000), "收藏时间是在 Kindle 上第一次查的时间");
            let lose: String = c.query_row("SELECT brief FROM word WHERE lemma = 'lose'", [], |r| r.get(0))?;
            assert_eq!(lose, "丢", "自己写的简释不动");
            let mut st = c.prepare("SELECT x.surface, x.window_title, x.article_id, x.hl_start, x.created_at FROM word_context w JOIN context x ON x.id = w.context_id WHERE w.word_id = ?1 ORDER BY x.id")?;
            let rows = st
                .query_map([run], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, Option<i64>>(2)?, r.get::<_, i64>(3)?, r.get::<_, i64>(4)?)))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            assert_eq!(rows, [("ran".into(), "The Great Gatsby".into(), Some(1), 3, 1000), ("running".into(), "The Great Gatsby".into(), Some(1), 8, 2000)]);

            // 删掉一个再导一次：没有新的，删掉的也不回来
            words::delete(c, run)?;
            let again = plan(c, sample(), base)?;
            assert!(again.items.is_empty() && again.marks.is_empty());
            Ok(())
        })
    }

    #[test]
    fn only_the_ticked_books_come_in() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let p = plan(c, sample(), base)?;
            let gatsby = preview(&p).books.into_iter().find(|b| b.title == "The Great Gatsby").unwrap().key;
            assert_eq!(import(c, &p, &[gatsby], &HashMap::new())?, Done { added: 1, joined: 0, marks: 1 });
            let left = preview(&plan(c, sample(), base)?);
            assert_eq!(left.books.iter().map(|b| b.title.as_str()).collect::<Vec<_>>(), ["原则", ""], "没勾的下次还在");
            Ok(())
        })
    }

    #[test]
    fn books_are_matched_by_title_but_not_across_a_series() {
        let s = Shelf([(1, "Dune"), (2, "Harry Potter: The Chamber"), (3, "原则（实践版）")].iter().map(|(i, t)| (*i, book_key(t), main_title(t))).collect());
        assert_eq!(s.find("DUNE: Deluxe Edition"), Some(1));
        assert_eq!(s.find("Harry Potter: The Goblet"), None);
        assert_eq!(s.find("原则"), Some(3));
        assert_eq!(s.find(""), None);
        let two = Shelf(vec![(4, book_key("Dune"), main_title("Dune")), (9, book_key("Dune"), main_title("Dune"))]);
        assert_eq!(two.all("Dune"), [4, 9]);
    }
}
