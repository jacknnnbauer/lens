//! 自己的阅读速度：只记一页一页往后翻的那些页（跳章、拖进度条不算），取中位数，跟着最近的走。

use rusqlite::{params, Connection};

use crate::error::Result;

/// 攒够这么多页才给出速度
const ENOUGH: usize = 30;
/// 只留最近这么多页
const KEEP: i64 = 200;
/// 折合每分钟多少词以外的不算：太快是在翻找，太慢是走开了
const SANE: std::ops::RangeInclusive<f64> = 60.0..=600.0;
/// 一页不到这么多词（章末那几行、插图页）量不准
const MIN_WORDS: i64 = 40;

/// 记一页，返回现在的速度（每分钟多少词）
pub fn add(conn: &Connection, words: i64, seconds: f64) -> Result<Option<u32>> {
    if words >= MIN_WORDS && seconds > 0.0 && SANE.contains(&(words as f64 / seconds * 60.0)) {
        conn.execute("INSERT INTO reading_pace (words, seconds) VALUES (?1, ?2)", params![words, seconds])?;
        conn.execute("DELETE FROM reading_pace WHERE id <= (SELECT MAX(id) FROM reading_pace) - ?1", params![KEEP])?;
    }
    wpm(conn)
}

/// 每分钟读多少词；还没攒够为 None
pub fn wpm(conn: &Connection) -> Result<Option<u32>> {
    let mut st = conn.prepare("SELECT words * 60.0 / seconds AS v FROM reading_pace ORDER BY v")?;
    let v = st.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<Vec<f64>>>()?;
    Ok((v.len() >= ENOUGH).then(|| ((v[(v.len() - 1) / 2] + v[v.len() / 2]) / 2.0).round() as u32))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;

    #[test]
    fn needs_thirty_honest_pages_and_follows_the_latest() -> Result<()> {
        Db::open_in_memory()?.with_conn(|c| {
            for _ in 0..29 {
                assert_eq!(add(c, 200, 60.0)?, None);
            }
            add(c, 200, 1.0)?; // 一秒一页：在翻找
            add(c, 200, 900.0)?; // 走开了
            add(c, 10, 3.0)?; // 章末几行
            assert_eq!(add(c, 200, 0.0)?, None);
            assert_eq!(add(c, 300, 60.0)?, Some(200), "中位数，不受个别页影响");
            for _ in 0..200 {
                add(c, 250, 60.0)?;
            }
            assert_eq!(wpm(c)?, Some(250));
            let n: i64 = c.query_row("SELECT COUNT(*) FROM reading_pace", [], |r| r.get(0))?;
            assert_eq!(n, 200);
            Ok(())
        })
    }
}
