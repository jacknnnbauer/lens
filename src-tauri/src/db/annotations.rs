//! 阅读批注：增删改查。定位信息（原文 + 前后文）由前端算，这里只存。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

pub const COLORS: [&str; 4] = ["yellow", "green", "blue", "pink"];

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Annotation {
    pub id: i64,
    pub article_id: i64,
    pub chapter: i64,
    pub quote: String,
    pub prefix: String,
    pub suffix: String,
    pub color: String,
    pub note: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    /// 只在 PDF 原版页面上的标注在第几页；None = 按正文定位
    pub page: Option<i64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewAnnotation {
    pub article_id: i64,
    pub chapter: i64,
    pub quote: String,
    pub prefix: String,
    pub suffix: String,
    pub color: String,
    pub note: Option<String>,
    /// 撤销删除时带回原来的时间
    pub created_at: Option<i64>,
    #[serde(default)]
    pub page: Option<i64>,
}

const COLS: &str = "id, article_id, chapter, quote, prefix, suffix, color, note, created_at, updated_at, page";

fn row(r: &rusqlite::Row) -> rusqlite::Result<Annotation> {
    Ok(Annotation {
        id: r.get(0)?,
        article_id: r.get(1)?,
        chapter: r.get(2)?,
        quote: r.get(3)?,
        prefix: r.get(4)?,
        suffix: r.get(5)?,
        color: r.get(6)?,
        note: r.get(7)?,
        created_at: r.get(8)?,
        updated_at: r.get(9)?,
        page: r.get(10)?,
    })
}

fn check_color(c: &str) -> Result<()> {
    if COLORS.contains(&c) {
        Ok(())
    } else {
        Err(Error::Other(format!("unknown color {c}")))
    }
}

/// 空白笔记存 NULL
fn clean_note(n: Option<&str>) -> Option<String> {
    n.map(str::trim).filter(|t| !t.is_empty()).map(str::to_string)
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

fn get(conn: &Connection, id: i64) -> Result<Option<Annotation>> {
    let sql = if id < 0 { format!("SELECT {KINDLE_COLS} FROM kindle_mark m WHERE m.id = ?1") } else { format!("SELECT {COLS} FROM annotation WHERE id = ?1") };
    Ok(conn.query_row(&sql, params![id.abs()], row).optional()?)
}

pub fn list(conn: &Connection, article_id: i64) -> Result<Vec<Annotation>> {
    let mut st = conn.prepare(&format!("SELECT {COLS} FROM annotation WHERE article_id = ?1 ORDER BY chapter, created_at, id"))?;
    let rows = st.query_map(params![article_id], row)?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

/// 生词本 › 摘录：一条批注，带上它所在的书（文章）和章节名
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Excerpt {
    #[serde(flatten)]
    pub annotation: Annotation,
    pub title: String,
    pub author: Option<String>,
    /// 电子书的章节名；普通文章为 None
    pub chapter_title: Option<String>,
}

/// 所有书的批注：最近打开的书在前，书里按章节、时间排
pub fn list_all(conn: &Connection) -> Result<Vec<Excerpt>> {
    let cols = COLS.split(", ").map(|c| format!("n.{c}")).collect::<Vec<_>>().join(", ");
    let mut st = conn.prepare(&format!(
        "SELECT {cols}, a.title, a.author, ch.title FROM annotation n
         JOIN article a ON a.id = n.article_id
         LEFT JOIN article_chapter ch ON ch.article_id = n.article_id AND ch.idx = n.chapter
         ORDER BY COALESCE(a.opened_at, a.updated_at) DESC, a.id, n.chapter, n.created_at, n.id"
    ))?;
    let rows = st
        .query_map([], |r| Ok(Excerpt { annotation: row(r)?, title: r.get(11)?, author: r.get(12)?, chapter_title: r.get(13)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    // 从 Kindle 导入、书还不在书架上的排在后面
    let mut st = conn.prepare(&format!("SELECT {KINDLE_COLS}, m.title, m.author FROM kindle_mark m ORDER BY 2 DESC, m.loc, m.created_at, m.id"))?;
    let waiting = st.query_map([], |r| Ok(Excerpt { annotation: row(r)?, title: r.get(11)?, author: r.get(12)?, chapter_title: None }))?;
    let mut out = rows;
    for w in waiting {
        out.push(w?);
    }
    Ok(out)
}

/// kindle_mark 借用批注的样子：编号用负数；同一本书的 article_id 也是同一个负数（书里最早那条的编号）
const KINDLE_COLS: &str = "-m.id, -(SELECT MIN(b.id) FROM kindle_mark b WHERE b.title = m.title), 0, m.quote, '', '', m.color, m.note, m.created_at, m.updated_at, NULL";

/// 编号落在哪张表：负数是等着挂到书上的 Kindle 标注
fn table(id: i64) -> (&'static str, i64) {
    if id < 0 { ("kindle_mark", -id) } else { ("annotation", id) }
}

pub fn add(conn: &Connection, a: &NewAnnotation) -> Result<Annotation> {
    check_color(&a.color)?;
    let now = now_ms();
    let created = a.created_at.unwrap_or(now);
    conn.execute(
        "INSERT INTO annotation (article_id, chapter, quote, prefix, suffix, color, note, created_at, updated_at, page) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
        params![a.article_id, a.chapter, a.quote, a.prefix, a.suffix, a.color, clean_note(a.note.as_deref()), created, now, a.page],
    )?;
    get(conn, conn.last_insert_rowid())?.ok_or_else(|| Error::Other("annotation".into()))
}

/// `color` / `note` 为 None 表示不改；`note: Some(None)` 表示清掉笔记
pub fn update(conn: &Connection, id: i64, color: Option<&str>, note: Option<Option<&str>>) -> Result<Annotation> {
    let (table, key) = table(id);
    if let Some(c) = color {
        check_color(c)?;
        conn.execute(&format!("UPDATE {table} SET color = ?2, updated_at = ?3 WHERE id = ?1"), params![key, c, now_ms()])?;
    }
    if let Some(n) = note {
        conn.execute(&format!("UPDATE {table} SET note = ?2, updated_at = ?3 WHERE id = ?1"), params![key, clean_note(n), now_ms()])?;
    }
    get(conn, id)?.ok_or_else(|| Error::Other(crate::i18n::t("这条批注已被删除", "This annotation has been deleted").into()))
}

/// 删掉，返回删掉的那条（给撤销用）
pub fn delete(conn: &Connection, id: i64) -> Result<Option<Annotation>> {
    let old = get(conn, id)?;
    let (table, key) = table(id);
    conn.execute(&format!("DELETE FROM {table} WHERE id = ?1"), params![key])?;
    Ok(old)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    fn new(article_id: i64, chapter: i64, quote: &str) -> NewAnnotation {
        NewAnnotation { article_id, chapter, quote: quote.into(), prefix: "before ".into(), suffix: " after".into(), color: "yellow".into(), note: None, created_at: None, page: None }
    }

    fn article(conn: &Connection) -> Result<i64> {
        conn.execute("INSERT INTO article (title, body, words, created_at, updated_at) VALUES ('t', 'b', 1, 0, 0)", [])?;
        Ok(conn.last_insert_rowid())
    }

    #[test]
    fn add_list_update_delete() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let id = article(c)?;
            let b = add(c, &new(id, 2, "second"))?;
            let a = add(c, &new(id, 1, "first"))?;
            assert_eq!(list(c, id)?.iter().map(|x| x.quote.as_str()).collect::<Vec<_>>(), ["first", "second"], "按章节排");
            let u = update(c, a.id, Some("green"), Some(Some("my note")))?;
            assert_eq!((u.color.as_str(), u.note.as_deref()), ("green", Some("my note")));
            let u = update(c, a.id, None, Some(None))?;
            assert_eq!((u.color.as_str(), u.note), ("green", None), "只清笔记，颜色不变");
            assert_eq!(delete(c, b.id)?.map(|x| x.quote), Some("second".into()));
            assert_eq!(delete(c, b.id)?, None);
            assert_eq!(list(c, id)?.len(), 1);
            Ok(())
        })
    }

    #[test]
    fn list_all_carries_book_and_chapter_titles_recent_book_first() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let old = article(c)?;
            let book = article(c)?;
            c.execute("UPDATE article SET title = 'Gatsby', author = 'Fitzgerald', opened_at = 50 WHERE id = ?1", params![book])?;
            c.execute("UPDATE article SET opened_at = 10 WHERE id = ?1", params![old])?;
            c.execute("INSERT INTO article_chapter (article_id, idx, href, title, words) VALUES (?1, 2, 'c.html', 'Chapter III', 9)", params![book])?;
            add(c, &new(old, 0, "plain"))?;
            add(c, &new(book, 2, "party"))?;
            add(c, &new(book, 1, "untitled"))?;
            let all = list_all(c)?;
            let got: Vec<_> = all.iter().map(|e| (e.annotation.quote.as_str(), e.title.as_str(), e.chapter_title.as_deref())).collect();
            assert_eq!(got, [("untitled", "Gatsby", None), ("party", "Gatsby", Some("Chapter III")), ("plain", "t", None)]);
            assert_eq!(all[0].author.as_deref(), Some("Fitzgerald"));
            Ok(())
        })
    }

    #[test]
    fn page_survives_delete_and_undo() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let id = article(c)?;
            let a = add(c, &NewAnnotation { page: Some(12), ..new(id, 0, "in a table") })?;
            assert_eq!(a.page, Some(12));
            assert_eq!(add(c, &new(id, 0, "in the text"))?.page, None);
            assert_eq!(delete(c, a.id)?.and_then(|x| x.page), Some(12), "撤销删除时要带回页码");
            assert_eq!(list_all(c)?.len(), 1);
            Ok(())
        })
    }

    #[test]
    fn rejects_unknown_color() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let id = article(c)?;
            let mut n = new(id, 0, "x");
            n.color = "red".into();
            assert!(add(c, &n).is_err());
            let a = add(c, &new(id, 0, "x"))?;
            assert!(update(c, a.id, Some("purple"), None).is_err());
            Ok(())
        })
    }

    #[test]
    fn blank_note_is_null() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let id = article(c)?;
            let mut n = new(id, 0, "x");
            n.note = Some("   ".into());
            assert_eq!(add(c, &n)?.note, None);
            let a = add(c, &new(id, 0, "y"))?;
            assert_eq!(update(c, a.id, None, Some(Some(" \n ")))?.note, None);
            Ok(())
        })
    }

    #[test]
    fn restore_keeps_created_at() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let id = article(c)?;
            let mut n = new(id, 0, "x");
            n.created_at = Some(1_700_000_000_000);
            n.note = Some("kept".into());
            let a = add(c, &n)?;
            assert_eq!((a.created_at, a.note.as_deref()), (1_700_000_000_000, Some("kept")));
            Ok(())
        })
    }

    #[test]
    fn deleting_article_deletes_annotations() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            let id = article(c)?;
            add(c, &new(id, 0, "x"))?;
            crate::db::articles::delete(c, id)?;
            assert_eq!(c.query_row("SELECT COUNT(*) FROM annotation", [], |r| r.get::<_, i64>(0))?, 0);
            Ok(())
        })
    }
}
