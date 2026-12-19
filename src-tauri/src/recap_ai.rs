//! 前情提要（在线 AI，设置里开启才用）：隔了几天再打开一本书时，把读到的地方之前约 3000 词概括成几条要点，列出出场人物。
//! 按 书 + 章 + 位置（取到 1/20 章）+ 模型 缓存：同一处再打开不再花钱。

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

/// 发给模型的前文最多这么多词
pub const MAX_WORDS: usize = 3000;
/// 位置取到 1/BUCKETS 章：差一点点的位置共用一份提要
pub const BUCKETS: f64 = 20.0;

pub const SYSTEM: &str = "你帮一位中国读者接着读一本英文书。他隔了几天没读，给你的是他停下来之前读过的最后一段原文（可能从一章中间开始）。\n\
请用简体中文写「前情提要」，帮他想起刚才读到哪里：\n\
1. points：3–5 条要点，按发生的先后，每条不超过 40 字，只写这段原文里发生的事，最后一条写他停下来时正在发生什么；\n\
2. people：这段里出场的主要人物（最多 6 个），name 用原文里的英文名，note 用不超过 20 字的中文说明他是谁、刚做了什么；\n\
不要剧透这段之后的内容，不要评价，不要编原文里没有的事。";

pub const JSON_FORMAT: &str = r#"只输出 JSON，格式：
{"points": ["要点"], "people": [{"name": "英文名", "note": "中文说明"}]}"#;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Person {
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub note: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Recap {
    #[serde(default)]
    pub points: Vec<String>,
    #[serde(default)]
    pub people: Vec<Person>,
}

/// 读到的地方之前的原文：前面各章整章，当前章取到 pos（0–1，按字符算）；只留最后 max_words 个词
pub fn text_before(chapters: &[(i64, String)], chapter: i64, pos: f64, max_words: usize) -> String {
    let mut text = String::new();
    for (idx, t) in chapters.iter().filter(|(i, _)| *i <= chapter) {
        let part = if *idx == chapter {
            let n = t.chars().count();
            let cut = ((pos.clamp(0.0, 1.0) * n as f64).round() as usize).min(n);
            t.chars().take(cut).collect::<String>()
        } else {
            t.clone()
        };
        if !part.trim().is_empty() {
            text.push_str(part.trim());
            text.push_str("\n\n");
        }
    }
    let words: Vec<&str> = text.split(' ').collect();
    let keep = words.len().saturating_sub(max_words);
    words[keep..].join(" ").trim().to_string()
}

pub fn prompt(title: &str, chapter_title: &str, text: &str) -> String {
    format!("书名：{title}\n读到：{chapter_title}\n\n停下来之前读过的原文：\n{text}")
}

fn bad() -> Error {
    Error::Online(crate::i18n::t("这次没写好，再试一次", "That didn't come out right. Please try again").into())
}

/// 解析模型输出：去掉空的；至少一条要点；要点最多 5 条、人物最多 6 个
pub fn parse(text: &str) -> Result<Recap> {
    let raw: Recap = serde_json::from_str(crate::ai::json_part(text)).map_err(|_| bad())?;
    let points: Vec<String> = raw.points.iter().map(|p| p.trim().to_string()).filter(|p| !p.is_empty()).take(5).collect();
    if points.is_empty() {
        return Err(bad());
    }
    let people = raw
        .people
        .into_iter()
        .map(|p| Person { name: p.name.trim().to_string(), note: p.note.trim().to_string() })
        .filter(|p| !p.name.is_empty())
        .take(6)
        .collect();
    Ok(Recap { points, people })
}

pub fn bucket(pos: f64) -> i64 {
    (pos.clamp(0.0, 1.0) * BUCKETS).floor() as i64
}

pub fn cached(conn: &Connection, article_id: i64, chapter: i64, bucket: i64, model: &str) -> Result<Option<Recap>> {
    let row: Option<String> = conn
        .query_row(
            "SELECT payload FROM recap_ai WHERE article_id = ?1 AND chapter = ?2 AND bucket = ?3 AND model = ?4",
            params![article_id, chapter, bucket, model],
            |r| r.get(0),
        )
        .optional()?;
    Ok(row.and_then(|p| serde_json::from_str(&p).ok()))
}

pub fn store(conn: &Connection, article_id: i64, chapter: i64, bucket: i64, model: &str, recap: &Recap, now: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO recap_ai (article_id, chapter, bucket, model, payload, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(article_id, chapter, bucket, model) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at",
        params![article_id, chapter, bucket, model, serde_json::to_string(recap)?, now],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn text_before_takes_earlier_chapters_and_the_current_one_up_to_the_position() {
        let ch = vec![(1, "one two".to_string()), (2, "three four".to_string()), (3, "abcdefghij".to_string()), (4, "later".to_string())];
        assert_eq!(text_before(&ch, 3, 0.5, 100), "one two\n\nthree four\n\nabcde");
        // 只留最后几个词
        assert_eq!(text_before(&ch, 2, 1.0, 2), "two\n\nthree four");
        assert_eq!(text_before(&ch, 1, 0.0, 100), "");
    }

    #[test]
    fn parses_points_and_people_dropping_blanks() -> Result<()> {
        let r = parse(r#"```json {"points": [" Nick 到东卵赴宴 ", "", "Daisy 哭了"], "people": [{"name": "Daisy", "note": "尼克的表妹"}, {"name": " ", "note": "x"}]} ```"#)?;
        assert_eq!(r.points, ["Nick 到东卵赴宴", "Daisy 哭了"]);
        assert_eq!(r.people, [Person { name: "Daisy".into(), note: "尼克的表妹".into() }]);
        assert!(parse(r#"{"points": [], "people": []}"#).is_err());
        assert!(parse("nope").is_err());
        Ok(())
    }

    #[test]
    fn cache_is_per_book_chapter_bucket_and_model() -> Result<()> {
        let db = Db::open_in_memory()?;
        let r = Recap { points: vec!["p".into()], people: vec![] };
        db.with_conn(|c| {
            c.execute("INSERT INTO article (title, body, words, created_at, updated_at) VALUES ('t', 'b', 1, 0, 0)", [])?;
            let id = c.last_insert_rowid();
            store(c, id, 3, bucket(0.52), "m", &r, 1)?;
            assert_eq!(cached(c, id, 3, bucket(0.54), "m")?, Some(r.clone()));
            assert_eq!(cached(c, id, 3, bucket(0.56), "m")?, None);
            assert_eq!(cached(c, id, 3, bucket(0.52), "other")?, None);
            Ok(())
        })
    }
}
