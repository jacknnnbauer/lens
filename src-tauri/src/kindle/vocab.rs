//! `vocab.db`：Kindle 的「生词本」。WORDS 是词，LOOKUPS 是每次查词（带当时那句话），BOOK_INFO 是书。

use std::path::Path;

use rusqlite::{Connection, OpenFlags};

use crate::error::Result;

#[derive(Debug, Clone, PartialEq)]
pub struct Lookup {
    pub word: String,
    pub stem: String,
    pub usage: String,
    pub title: String,
    pub author: Option<String>,
    pub at: i64,
}

#[derive(Debug, Default, PartialEq)]
pub struct Vocab {
    pub lookups: Vec<Lookup>,
    /// 在 Kindle 上标成「已掌握」的词数（不导入）
    pub mastered: usize,
    /// 别的语言的词数（不导入）
    pub foreign: usize,
}

/// 先整个拷出来再读：不在 Kindle 上留下任何东西，读到一半拔线也不要紧
pub fn read(path: &Path) -> Result<Vocab> {
    let copy = std::env::temp_dir().join(format!("lens-kindle-{}.db", uuid::Uuid::new_v4()));
    let done = std::fs::copy(path, &copy).map_err(Into::into).and_then(|_| {
        let conn = Connection::open_with_flags(&copy, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        load(&conn)
    });
    let _ = std::fs::remove_file(&copy);
    done
}

fn load(conn: &Connection) -> Result<Vocab> {
    let mut out = Vocab::default();
    let (known, other): (i64, i64) = conn.query_row(
        "SELECT COALESCE(SUM(COALESCE(category, 0) = 100), 0),
                COALESCE(SUM(COALESCE(category, 0) <> 100 AND NOT (COALESCE(lang, '') = '' OR lang LIKE 'en%' OR lang LIKE 'zh%')), 0) FROM WORDS",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    out.mastered = known as usize;
    out.foreign = other as usize;
    // 书对不上（BOOK_INFO 少了那行）时词照样要
    let mut st = conn.prepare(
        "SELECT w.word, COALESCE(w.stem, ''), COALESCE(l.usage, ''), COALESCE(b.title, ''), b.authors, COALESCE(l.timestamp, 0)
         FROM LOOKUPS l JOIN WORDS w ON w.id = l.word_key LEFT JOIN BOOK_INFO b ON b.id = l.book_key
         WHERE COALESCE(w.category, 0) <> 100 AND (COALESCE(w.lang, '') = '' OR w.lang LIKE 'en%' OR w.lang LIKE 'zh%')
         ORDER BY l.timestamp",
    )?;
    let rows = st.query_map([], |r| {
        Ok(Lookup { word: r.get(0)?, stem: r.get(1)?, usage: r.get(2)?, title: r.get(3)?, author: r.get(4)?, at: r.get(5)? })
    })?;
    for l in rows {
        let mut l = l?;
        l.word = l.word.trim().to_string();
        l.usage = l.usage.split_whitespace().collect::<Vec<_>>().join(" ");
        l.title = l.title.trim().to_string();
        l.author = l.author.map(|a| a.trim().to_string()).filter(|a| !a.is_empty());
        if !l.word.is_empty() {
            out.lookups.push(l);
        }
    }
    Ok(out)
}

/// 词在这句里的位置（UTF-16，界面按它高亮）：先找整词，再退到包含；大小写不分
pub fn spot(usage: &str, word: &str) -> Option<(i64, i64, String)> {
    let edge = |c: Option<char>| c.is_none_or(|c| !c.is_alphanumeric());
    let lower = |s: &str| s.chars().map(|c| c.to_lowercase().next().unwrap_or(c)).collect::<Vec<_>>();
    let (hay, need) = (lower(usage), lower(word));
    if need.is_empty() || need.len() > hay.len() {
        return None;
    }
    let at: Vec<usize> = (0..=hay.len() - need.len()).filter(|&i| hay[i..i + need.len()] == need[..]).collect();
    let whole = at.iter().copied().find(|&i| edge(i.checked_sub(1).map(|p| hay[p])) && edge(hay.get(i + need.len()).copied()));
    let i = whole.or(at.first().copied())?;
    let chars: Vec<char> = usage.chars().collect();
    let units = |r: &[char]| r.iter().map(|c| c.len_utf16() as i64).sum::<i64>();
    let start = units(&chars[..i]);
    let hit = &chars[i..i + need.len()];
    Some((start, start + units(hit), hit.iter().collect()))
}

#[cfg(test)]
pub mod tests {
    use super::*;

    /// 和真机上一样的表
    pub fn sample(path: &Path) {
        let c = Connection::open(path).unwrap();
        c.execute_batch(
            "CREATE TABLE WORDS (id TEXT PRIMARY KEY NOT NULL, word TEXT, stem TEXT, lang TEXT, category INTEGER DEFAULT 0, timestamp INTEGER DEFAULT 0, profileid TEXT);
             CREATE TABLE LOOKUPS (id TEXT PRIMARY KEY NOT NULL, word_key TEXT, book_key TEXT, dict_key TEXT, pos TEXT, usage TEXT, timestamp INTEGER DEFAULT 0);
             CREATE TABLE BOOK_INFO (id TEXT PRIMARY KEY NOT NULL, asin TEXT, guid TEXT, lang TEXT, title TEXT, authors TEXT);
             INSERT INTO WORDS (id, word, stem, lang, category) VALUES ('en:ran','ran','run','en',0), ('en:running','running','run','en-GB',0), ('en:easy','easy','easy','en',100), ('de:Haus','Haus','Haus','de',0), ('en:lost','lost','lose','en',0);
             INSERT INTO BOOK_INFO (id, title, authors) VALUES ('b1','The Great Gatsby','Fitzgerald, F. Scott');
             INSERT INTO LOOKUPS (id, word_key, book_key, usage, timestamp) VALUES
               ('1','en:ran','b1','He ran  down the hall. ',1000), ('2','en:running','b1','She was running.',2000), ('3','en:easy','b1','It was easy.',3000), ('4','de:Haus','b1','Das Haus.',4000), ('5','en:lost','gone','I lost it.',5000);",
        )
        .unwrap();
    }

    #[test]
    fn reads_words_still_being_learned() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("vocab.db");
        sample(&p);
        let before = std::fs::read(&p).unwrap();
        let v = read(&p).unwrap();
        assert_eq!((v.mastered, v.foreign), (1, 1));
        assert_eq!(v.lookups.iter().map(|l| l.word.as_str()).collect::<Vec<_>>(), ["ran", "running", "lost"]);
        assert_eq!((v.lookups[0].usage.as_str(), v.lookups[0].title.as_str()), ("He ran down the hall.", "The Great Gatsby"));
        assert_eq!(v.lookups[2].title, "", "书的信息丢了，词还在");
        assert_eq!(std::fs::read(&p).unwrap(), before, "不改 Kindle 上的文件");
    }

    #[test]
    fn not_a_vocab_file_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("x.db");
        std::fs::write(&p, "hello").unwrap();
        assert!(read(&p).is_err());
    }

    #[test]
    fn finds_the_word_in_its_sentence() {
        assert_eq!(spot("They ran an errand, and Ran away", "ran"), Some((5, 8, "ran".into())));
        assert_eq!(spot("“Ran” he said", "ran"), Some((1, 4, "Ran".into())));
        assert_eq!(spot("😀 ran", "ran"), Some((3, 6, "ran".into())));
        assert_eq!(spot("nothing here", "ran"), None);
    }
}
