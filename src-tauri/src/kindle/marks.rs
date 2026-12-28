//! Kindle 标注的去处：先存进 kindle_mark；书在书架上、又找得到原文的，挪成那本书的批注。

use rusqlite::{params, Connection};

use super::clippings::Mark;
use super::Shelf;
use crate::app_state::AppState;
use crate::db::now_ms;
use crate::error::Result;

pub fn seen_key(m: &Mark) -> String {
    format!("m\n{}\n{}\n{}", m.title, squeeze(&m.quote), m.note.as_deref().unwrap_or_default())
}

/// 比原文时空白、软连字符、零宽字符不算
pub fn squeeze(s: &str) -> String {
    s.chars().filter(|c| !c.is_whitespace() && !matches!(c, '\u{ad}' | '\u{200b}'..='\u{200d}' | '\u{feff}')).collect()
}

/// 存一条。上次导入后在 Kindle 上把这条改长了、加了笔记：换掉原来那条，不多出一条
pub fn add(conn: &Connection, m: &Mark) -> Result<()> {
    let new = squeeze(&m.quote);
    let at = m.at.unwrap_or_else(now_ms);
    let same = |old: &str| {
        let old = squeeze(old);
        // 太短的不算：别处一个词的标注，碰巧也在这句里
        old == new || (old.chars().count() >= 10 && new.contains(&old))
    };
    let find = |sql: &str| -> Result<Option<i64>> {
        let mut st = conn.prepare_cached(sql)?;
        let rows = st.query_map(params![m.title, at], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        for r in rows {
            let (id, quote) = r?;
            if same(&quote) {
                return Ok(Some(id));
            }
        }
        Ok(None)
    };
    // 已经挪进书里的那些没有前后文（在 Lens 里自己划的都有）
    let moved = find(
        "SELECT n.id, n.quote FROM annotation n JOIN kindle_seen s ON s.key = 'a\n' || n.id || '\n' || ?1 WHERE n.prefix = '' AND n.suffix = '' AND ?2 IS NOT NULL",
    )?;
    if let Some(id) = moved {
        conn.execute("UPDATE annotation SET quote = ?2, note = COALESCE(?3, note), updated_at = ?4 WHERE id = ?1", params![id, m.quote, m.note, now_ms()])?;
    } else if let Some(id) = find("SELECT id, quote FROM kindle_mark WHERE title = ?1 AND ?2 IS NOT NULL")? {
        conn.execute("UPDATE kindle_mark SET quote = ?2, note = COALESCE(?3, note), tried = NULL, updated_at = ?4 WHERE id = ?1", params![id, m.quote, m.note, now_ms()])?;
    } else {
        conn.execute(
            "INSERT INTO kindle_mark (title, author, quote, note, loc, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![m.title, m.author, m.quote, m.note, m.loc.map_or(0, |l| l.0), at, now_ms()],
        )?;
    }
    conn.execute("INSERT OR IGNORE INTO kindle_seen (key) VALUES (?1)", params![seen_key(m)])?;
    Ok(())
}

struct Waiting {
    id: i64,
    title: String,
    quote: String,
}

/// 等着的标注里，书已经在书架上的：到书里找原文，找到就成为那本书的批注。返回挪了几条
pub fn settle(state: &AppState) -> Result<usize> {
    let mut moved = 0;
    // 同名的有几本时一本一本找：这本里没有的，下一轮到下一本里找
    loop {
        let todo = state.db.with_conn(waiting)?;
        if todo.is_empty() {
            break;
        }
        for (article, marks) in todo {
            // 读书在锁外做，不挡着别处用数据库；读不出来的当作没有
            let chapters = crate::corpus::chapters_of(state, article, crate::epub::joined_text_of_html)?.unwrap_or_default();
            moved += state.db.with_conn(|c| attach(c, article, &marks, &chapters))?;
        }
    }
    if moved > 0 {
        tracing::info!(moved, "Kindle：标注已挂到书上");
    }
    Ok(moved)
}

fn waiting(conn: &Connection) -> Result<Vec<(i64, Vec<Waiting>)>> {
    let mut st = conn.prepare("SELECT id, title, quote, tried FROM kindle_mark ORDER BY id")?;
    let rows = st
        .query_map([], |r| Ok((Waiting { id: r.get(0)?, title: r.get(1)?, quote: r.get(2)? }, r.get::<_, Option<i64>>(3)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut out: Vec<(i64, Vec<Waiting>)> = Vec::new();
    if rows.is_empty() {
        return Ok(out);
    }
    let shelf = Shelf::load(conn)?;
    for (w, tried) in rows {
        let Some(article) = shelf.all(&w.title).into_iter().find(|a| tried.is_none_or(|t| *a > t)) else { continue };
        match out.iter_mut().find(|(a, _)| *a == article) {
            Some((_, list)) => list.push(w),
            None => out.push((article, vec![w])),
        }
    }
    Ok(out)
}

fn attach(conn: &Connection, article: i64, marks: &[Waiting], chapters: &[(i64, String)]) -> Result<usize> {
    let text: Vec<(i64, String)> = chapters.iter().map(|(i, t)| (*i, squeeze(t))).collect();
    let tx = conn.unchecked_transaction()?;
    let mut n = 0;
    for m in marks {
        let quote = squeeze(&m.quote);
        let Some((chapter, _)) = text.iter().find(|(_, t)| !quote.is_empty() && t.contains(&quote)) else {
            tx.execute("UPDATE kindle_mark SET tried = ?2 WHERE id = ?1", params![m.id, article])?;
            continue;
        };
        tx.execute(
            "INSERT INTO annotation (article_id, chapter, quote, prefix, suffix, color, note, created_at, updated_at)
             SELECT ?2, ?3, quote, '', '', color, note, created_at, updated_at FROM kindle_mark WHERE id = ?1",
            params![m.id, article, chapter],
        )?;
        tx.execute("INSERT OR IGNORE INTO kindle_seen (key) VALUES (?1)", params![format!("a\n{}\n{}", tx.last_insert_rowid(), m.title)])?;
        tx.execute("DELETE FROM kindle_mark WHERE id = ?1", params![m.id])?;
        n += 1;
    }
    tx.commit()?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::annotations;
    use crate::db::Db;

    fn mark(quote: &str, note: Option<&str>) -> Mark {
        Mark { title: "Gatsby".into(), author: None, quote: quote.into(), note: note.map(Into::into), loc: Some((10, 11)), at: Some(1000) }
    }

    #[test]
    fn waits_in_the_excerpts_then_moves_into_the_book() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            add(c, &mark("boats against the current", Some("结尾")))?;
            add(c, &mark("not in this edition", None))?;
            let all = annotations::list_all(c)?;
            assert_eq!(all.iter().map(|e| (e.annotation.quote.as_str(), e.title.as_str())).collect::<Vec<_>>(), [("boats against the current", "Gatsby"), ("not in this edition", "Gatsby")]);
            assert!(all.iter().all(|e| e.annotation.id < 0 && e.annotation.article_id < 0 && e.annotation.article_id == all[0].annotation.article_id));
            // 摘录页照样能改笔记、删掉
            let n = annotations::update(c, all[0].annotation.id, None, Some(Some("改过")))?;
            assert_eq!(n.note.as_deref(), Some("改过"));

            assert!(waiting(c)?.is_empty(), "书架上没有这本书");
            c.execute("INSERT INTO article (id, title, body, words, created_at, updated_at) VALUES (7, 'Gatsby', 'b', 1, 0, 0)", [])?;
            let todo = waiting(c)?;
            assert_eq!(attach(c, 7, &todo[0].1, &[(0, "Chapter one".into()), (3, "So we beat on, boats against\u{2029} the cur\u{ad}rent.".into())])?, 1);
            let a = annotations::list(c, 7)?;
            assert_eq!((a[0].chapter, a[0].note.as_deref(), a[0].created_at), (3, Some("改过"), 1000));
            assert!(waiting(c)?.is_empty(), "找过没找到的不再翻这本书");
            c.execute("INSERT INTO article (id, title, body, words, created_at, updated_at) VALUES (9, 'Gatsby', 'b', 1, 0, 0)", [])?;
            assert_eq!(waiting(c)?[0].0, 9, "又来一本同名的，再找一次");
            let left = annotations::list_all(c)?.into_iter().find(|e| e.annotation.id < 0).unwrap();
            assert!(annotations::delete(c, left.annotation.id)?.is_some());
            assert_eq!(annotations::list_all(c)?.len(), 1);
            Ok(())
        })
    }

    #[test]
    fn a_highlight_changed_on_the_kindle_later_replaces_the_old_one() -> Result<()> {
        let db = Db::open_in_memory()?;
        db.with_conn(|c| {
            add(c, &mark("boats against", None))?;
            add(c, &mark("boats against the current", Some("n")))?;
            assert_eq!(annotations::list_all(c)?.len(), 1);
            c.execute("INSERT INTO article (id, title, body, words, created_at, updated_at) VALUES (7, 'Gatsby', 'b', 1, 0, 0)", [])?;
            attach(c, 7, &waiting(c)?[0].1, &[(0, "So we beat on, boats against the current, borne back".into())])?;
            add(c, &mark("boats against the current, borne back", None))?;
            let all = annotations::list_all(c)?;
            assert_eq!(all.iter().map(|e| (e.annotation.quote.as_str(), e.annotation.note.as_deref())).collect::<Vec<_>>(), [("boats against the current, borne back", Some("n"))]);
            Ok(())
        })
    }
}
