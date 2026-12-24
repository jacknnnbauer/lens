//! 书架整理：手动标读完、改书名作者、书单（一本书只在一个书单里，剩一本时散掉）。

use rusqlite::{params, Connection, OptionalExtension};

use super::now_ms;
use crate::error::{Error, Result};

/// 标为读完 / 没读完。标没读完时，进度本来就没到头的回到「按进度算」
pub fn set_finished(conn: &Connection, id: i64, finished: bool) -> Result<()> {
    conn.execute(
        "UPDATE article SET finished = CASE WHEN ?2 THEN 1 WHEN progress >= 0.98 THEN 0 ELSE NULL END WHERE id = ?1",
        params![id, finished],
    )?;
    Ok(())
}

/// 改书名和作者（作者空着 = 没有）
pub fn describe(conn: &Connection, id: i64, title: &str, author: &str) -> Result<()> {
    super::articles::rename(conn, id, title)?;
    let author = author.trim();
    conn.execute("UPDATE article SET author = ?2 WHERE id = ?1", params![id, (!author.is_empty()).then_some(author)])?;
    Ok(())
}

fn group_of(conn: &Connection, id: i64) -> Result<Option<i64>> {
    Ok(conn.query_row("SELECT shelf_group FROM article WHERE id = ?1", params![id], |r| r.get(0)).optional()?.flatten())
}

/// 有书离开以后：只剩一本（或没有了）就散掉
pub fn settle(conn: &Connection, group: Option<i64>) -> Result<()> {
    conn.execute("DELETE FROM shelf_group WHERE id = ?1 AND (SELECT COUNT(*) FROM article WHERE shelf_group = ?1) < 2", params![group])?;
    Ok(())
}

fn clean_name(name: &str) -> Result<String> {
    let n: String = name.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(40).collect();
    if n.is_empty() {
        return Err(Error::Other(crate::i18n::t("书单名不能为空", "The list needs a name").into()));
    }
    Ok(n)
}

/// 把几本书放进一个书单；没给书单就新建一个。返回书单 id
pub fn put(conn: &Connection, books: &[i64], group: Option<i64>, name: &str) -> Result<i64> {
    let group = match group {
        Some(g) => g,
        None => {
            conn.execute("INSERT INTO shelf_group (name, created_at) VALUES (?1, ?2)", params![clean_name(name)?, now_ms()])?;
            conn.last_insert_rowid()
        }
    };
    for &id in books {
        let from = group_of(conn, id)?;
        conn.execute("UPDATE article SET shelf_group = ?2 WHERE id = ?1", params![id, group])?;
        if from != Some(group) {
            settle(conn, from)?;
        }
    }
    Ok(group)
}

pub fn take_out(conn: &Connection, id: i64) -> Result<()> {
    let from = group_of(conn, id)?;
    conn.execute("UPDATE article SET shelf_group = NULL WHERE id = ?1", params![id])?;
    settle(conn, from)
}

pub fn rename_group(conn: &Connection, group: i64, name: &str) -> Result<()> {
    conn.execute("UPDATE shelf_group SET name = ?2 WHERE id = ?1", params![group, clean_name(name)?])?;
    Ok(())
}

/// 拆开书单：书都留在书架上
pub fn ungroup(conn: &Connection, group: i64) -> Result<()> {
    conn.execute("DELETE FROM shelf_group WHERE id = ?1", params![group])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::articles::{create, delete, list};
    use super::*;
    use crate::db::Db;

    fn books(c: &Connection, n: usize) -> Result<Vec<i64>> {
        (0..n).map(|i| create(c, Some(&format!("B{i}")), "text", None)).collect()
    }

    fn groups(c: &Connection) -> Result<Vec<(String, i64)>> {
        let mut st = c.prepare("SELECT name, (SELECT COUNT(*) FROM article WHERE shelf_group = shelf_group.id) FROM shelf_group ORDER BY id")?;
        let r = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        Ok(r)
    }

    #[test]
    fn finished_by_hand_wins_over_progress() -> Result<()> {
        Db::open_in_memory()?.with_conn(|c| {
            let id = books(c, 1)?[0];
            let state = |c: &Connection| -> Result<Option<bool>> { Ok(list(c)?[0].finished) };
            assert_eq!(state(c)?, None);
            set_finished(c, id, true)?;
            assert_eq!(state(c)?, Some(true));
            set_finished(c, id, false)?;
            assert_eq!(state(c)?, None, "没读到头：回到按进度算");
            c.execute("UPDATE article SET progress = 1", [])?;
            set_finished(c, id, false)?;
            assert_eq!(state(c)?, Some(false), "进度到头了：记住用户说没读完");
            Ok(())
        })
    }

    #[test]
    fn a_book_is_in_one_group_and_a_group_of_one_dissolves() -> Result<()> {
        Db::open_in_memory()?.with_conn(|c| {
            let b = books(c, 4)?;
            let g = put(c, &b[..2], None, "  Jane \n Austen ")?;
            assert_eq!(groups(c)?, [("Jane Austen".to_string(), 2)]);
            let m = list(c)?.into_iter().find(|m| m.id == b[0]).unwrap();
            assert_eq!((m.group_id, m.group_name.as_deref()), (Some(g), Some("Jane Austen")));
            put(c, &[b[2]], Some(g), "")?;
            let h = put(c, &[b[2], b[3]], None, "其他")?;
            assert_eq!(groups(c)?, [("Jane Austen".to_string(), 2), ("其他".to_string(), 2)], "换到别的书单");
            take_out(c, b[0])?;
            assert_eq!(groups(c)?, [("其他".to_string(), 2)], "只剩一本就散掉");
            assert_eq!(list(c)?.iter().filter(|m| m.group_id.is_some()).count(), 2);
            rename_group(c, h, "小说")?;
            assert!(rename_group(c, h, "  ").is_err());
            delete(c, b[3])?;
            assert_eq!(groups(c)?, [], "删书也一样");
            let one = put(c, &[b[0]], None, "先放一本")?;
            assert_eq!(groups(c)?.len(), 1, "自己建的书单可以先只有一本");
            ungroup(c, one)?;
            assert_eq!((groups(c)?.len(), list(c)?.len()), (0, 3), "拆开书单，书还在");
            assert!(put(c, &[b[0]], None, " ").is_err());
            Ok(())
        })
    }

    #[test]
    fn title_and_author_can_be_corrected() -> Result<()> {
        Db::open_in_memory()?.with_conn(|c| {
            let id = books(c, 1)?[0];
            describe(c, id, " Emma ", " Jane Austen ")?;
            let m = &list(c)?[0];
            assert_eq!((m.title.as_str(), m.author.as_deref()), ("Emma", Some("Jane Austen")));
            describe(c, id, "Emma", " ")?;
            assert_eq!(list(c)?[0].author, None);
            assert!(describe(c, id, " ", "x").is_err());
            Ok(())
        })
    }
}
