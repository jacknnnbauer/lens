//! 一个月的阅读：每天读了多久、哪本读得最久；这个月读过的每本书多久、收了几个词、划了几处。

use rusqlite::{params, Connection};
use serde::Serialize;

use crate::error::Result;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthDay {
    pub day: String,
    pub seconds: i64,
    /// 当天读得最久、现在还在书架上的那一篇
    pub article_id: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthBook {
    pub article_id: i64,
    pub seconds: i64,
    /// 这个月从这本书里收的词
    pub words: i64,
    pub marks: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MonthReport {
    pub days: Vec<MonthDay>,
    /// 读得久的在前；读了不到一分钟的不列
    pub books: Vec<MonthBook>,
}

/// 语境句出自哪一篇：新的直接记着，旧的按标题对（只看阅读页和生词扫描存的）
const FROM_ARTICLE: &str = "(x.article_id = b.article_id OR (x.article_id IS NULL AND x.method IN ('lens', 'manual') AND x.window_title = a.title))";

/// 区间都是左闭右开；日期按本地日期，毫秒按本地零点，由前端算好
pub fn month_report(conn: &Connection, from_day: &str, to_day: &str, from_ms: i64, to_ms: i64) -> Result<MonthReport> {
    let mut st = conn.prepare(
        "SELECT day, SUM(seconds),
                (SELECT l.article_id FROM reading_log l JOIN article a ON a.id = l.article_id
                 WHERE l.day = reading_log.day AND l.seconds > 0 ORDER BY l.seconds DESC, l.article_id LIMIT 1)
         FROM reading_log WHERE day >= ?1 AND day < ?2 GROUP BY day HAVING SUM(seconds) > 0 ORDER BY day",
    )?;
    let days = st
        .query_map(params![from_day, to_day], |r| Ok(MonthDay { day: r.get(0)?, seconds: r.get(1)?, article_id: r.get(2)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;

    let mut st = conn.prepare(&format!(
        "SELECT b.article_id, b.seconds,
                (SELECT COUNT(DISTINCT w.id) FROM word w JOIN word_context wc ON wc.word_id = w.id JOIN context x ON x.id = wc.context_id
                 WHERE w.created_at >= ?3 AND w.created_at < ?4 AND {FROM_ARTICLE}),
                (SELECT COUNT(*) FROM annotation n WHERE n.article_id = b.article_id AND n.created_at >= ?3 AND n.created_at < ?4)
         FROM (SELECT article_id, SUM(seconds) AS seconds FROM reading_log WHERE day >= ?1 AND day < ?2 GROUP BY article_id) b
         JOIN article a ON a.id = b.article_id
         WHERE b.seconds >= 60 ORDER BY b.seconds DESC, b.article_id"
    ))?;
    let books = st
        .query_map(params![from_day, to_day, from_ms, to_ms], |r| Ok(MonthBook { article_id: r.get(0)?, seconds: r.get(1)?, words: r.get(2)?, marks: r.get(3)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(MonthReport { days, books })
}

#[cfg(test)]
mod tests {
    use super::super::{articles, history, weekly::add_reading, words};
    use super::*;
    use crate::db::Db;

    fn meet(c: &Connection, word: &str, title: &str, article_id: Option<i64>, method: &str) -> Result<()> {
        let sentence = format!("{word} in {title}");
        let id = history::insert_context(
            c,
            &history::NewContext { lemma: word, surface: word, sentence: &sentence, hl_start: 0, hl_end: 1, app: None, window_title: Some(title), url: None, method, article_id },
        )?;
        words::save(c, word, None, Some(id), &[])?;
        Ok(())
    }

    #[test]
    fn days_show_the_longest_book_and_books_add_up() -> Result<()> {
        Db::open_in_memory()?.with_conn(|c| {
            let a = articles::create(c, Some("Emma"), "x", None)?;
            let b = articles::create(c, Some("Walden"), "x", None)?;
            for (day, id, s) in [("2026-10-31", a, 999), ("2026-11-02", a, 600), ("2026-11-02", b, 900), ("2026-11-03", a, 700), ("2026-11-03", 99, 5000), ("2026-11-04", a, 0), ("2026-12-01", b, 999)] {
                add_reading(c, day, id, s, 0)?;
            }
            meet(c, "one", "Emma", Some(a), "lens")?;
            meet(c, "two", "Emma", None, "lens")?; // 旧数据：按标题对
            meet(c, "three", "Emma", None, "manual")?;
            meet(c, "four", "Emma", None, "uia")?; // 别的程序里碰巧同名的窗口
            meet(c, "five", "Walden", Some(b), "lens")?;
            c.execute("INSERT INTO annotation (article_id, chapter, quote, color, created_at, updated_at) VALUES (?1, 0, 'q', 'yellow', 1, 1)", params![b])?;
            let r = month_report(c, "2026-11-01", "2026-12-01", 0, i64::MAX)?;
            assert_eq!(
                r.days,
                [("2026-11-02", 1500, Some(b)), ("2026-11-03", 5700, Some(a))].map(|(d, seconds, article_id)| MonthDay { day: d.into(), seconds, article_id }),
                "删掉的文章时长照算，封面给还在的那本"
            );
            assert_eq!(r.books.iter().map(|m| (m.article_id, m.seconds, m.words, m.marks)).collect::<Vec<_>>(), [(a, 1300, 3, 0), (b, 900, 1, 1)]);

            articles::rename(c, a, "Emma (annotated)")?;
            let r = month_report(c, "2026-11-01", "2026-12-01", 0, i64::MAX)?;
            assert_eq!(r.books[0].words, 3, "改了书名，以前收的词还跟着");
            assert!(month_report(c, "2026-01-01", "2026-02-01", 0, 1)?.days.is_empty());
            Ok(())
        })
    }
}
