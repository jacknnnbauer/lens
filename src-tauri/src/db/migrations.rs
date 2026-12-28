//! 手写迁移：按 `PRAGMA user_version` 记录已执行到的版本，每个迁移在一个事务里执行。
//! 已发布的迁移文件不得修改；新增字段写新的 `NNNN_*.sql` 并追加到 `MIGRATIONS`。

use rusqlite::Connection;

use crate::error::{Error, Result};

const MIGRATIONS: &[(i32, &str)] = &[
    (1, include_str!("../../migrations/0001_init.sql")),
    (2, include_str!("../../migrations/0002_online.sql")),
    (3, include_str!("../../migrations/0003_review.sql")),
    (4, include_str!("../../migrations/0004_ai.sql")),
    (5, include_str!("../../migrations/0005_vocab.sql")),
    (6, include_str!("../../migrations/0006_ai_usage.sql")),
    (7, include_str!("../../migrations/0007_known.sql")),
    (8, include_str!("../../migrations/0008_articles.sql")),
    (9, include_str!("../../migrations/0009_article_edited.sql")),
    (10, include_str!("../../migrations/0010_books.sql")),
    (11, include_str!("../../migrations/0011_bookmarks.sql")),
    (12, include_str!("../../migrations/0012_vocab_growth.sql")),
    (13, include_str!("../../migrations/0013_pdf.sql")),
    (14, include_str!("../../migrations/0014_annotations.sql")),
    (15, include_str!("../../migrations/0015_sentence_breakdown.sql")),
    (16, include_str!("../../migrations/0016_expression.sql")),
    (17, include_str!("../../migrations/0017_reading_log.sql")),
    (18, include_str!("../../migrations/0018_expression_entry.sql")),
    (19, include_str!("../../migrations/0019_ai_example_style.sql")),
    (20, include_str!("../../migrations/0020_translation.sql")),
    (21, include_str!("../../migrations/0021_dict_file_sig.sql")),
    (22, include_str!("../../migrations/0022_context_ai.sql")),
    (23, include_str!("../../migrations/0023_context_sense.sql")),
    (24, include_str!("../../migrations/0024_merge_contexts.sql")),
    (25, include_str!("../../migrations/0025_reader_shelf.sql")),
    (26, include_str!("../../migrations/0026_cover_art.sql")),
    (27, include_str!("../../migrations/0027_word_family_ai.sql")),
    (28, include_str!("../../migrations/0028_recap_ai.sql")),
    (29, include_str!("../../migrations/0029_article_previous_open.sql")),
    (30, include_str!("../../migrations/0030_vocab_test_mode.sql")),
    (31, include_str!("../../migrations/0031_reader.sql")),
    (32, include_str!("../../migrations/0032_kindle.sql")),
];

pub fn latest_version() -> i32 {
    MIGRATIONS.last().map_or(0, |(v, _)| *v)
}

pub fn current_version(conn: &Connection) -> Result<i32> {
    Ok(conn.pragma_query_value(None, "user_version", |r| r.get(0))?)
}

pub fn apply(conn: &mut Connection) -> Result<()> {
    let current = current_version(conn)?;
    let latest = latest_version();
    if current > latest {
        return Err(Error::DbTooNew { found: current, supported: latest });
    }
    for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v > current) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", version)?;
        tx.commit()?;
        tracing::info!(version, "已执行数据库迁移");
    }
    Ok(())
}

/// 测试用：只执行到第 `upto` 个迁移，模拟旧版本的库
#[cfg(test)]
pub fn apply_upto(conn: &mut Connection, upto: i32) -> Result<()> {
    for (version, sql) in MIGRATIONS.iter().filter(|(v, _)| *v <= upto) {
        let tx = conn.transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", version)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_strictly_increase_from_one() {
        for (i, (v, _)) in MIGRATIONS.iter().enumerate() {
            assert_eq!(*v, i as i32 + 1);
        }
    }

    #[test]
    fn apply_is_idempotent() -> Result<()> {
        let mut conn = Connection::open_in_memory()?;
        apply(&mut conn)?;
        apply(&mut conn)?;
        assert_eq!(current_version(&conn)?, latest_version());
        let profiles: i64 = conn.query_row("SELECT COUNT(*) FROM profile", [], |r| r.get(0))?;
        assert_eq!(profiles, 3);
        Ok(())
    }

    #[test]
    fn rejects_newer_database() -> Result<()> {
        let mut conn = Connection::open_in_memory()?;
        conn.pragma_update(None, "user_version", latest_version() + 1)?;
        assert!(matches!(apply(&mut conn), Err(Error::DbTooNew { .. })));
        Ok(())
    }

    #[test]
    fn merges_repeated_contexts() -> Result<()> {
        let mut conn = Connection::open_in_memory()?;
        apply_upto(&mut conn, 23)?;
        conn.execute_batch(
            "INSERT INTO context (id, lemma, surface, sentence, hl_start, hl_end, url, method, created_at) VALUES
               (1, 'run', 'ran', 'She ran home.', 4, 7, 'https://e.com', 'uia', 1),
               (2, 'run', 'ran', 'She ran home.', 4, 7, NULL, 'uia', 2),
               (3, 'run', 'ran', 'She ran home.', 4, 7, NULL, 'uia', 3),
               (4, 'run', 'ran', 'He ran off.', 3, 6, NULL, 'uia', 4),
               (5, 'can', 'can', 'I can can it.', 2, 5, NULL, 'uia', 5),
               (6, 'can', 'can', 'I can can it.', 6, 9, NULL, 'uia', 6);
             INSERT INTO word (id, lemma, created_at) VALUES (1, 'run', 0), (2, 'can', 0);
             INSERT INTO word_context (word_id, context_id, sense) VALUES (1, 1, '旧'), (1, 2, '跑'), (1, 4, NULL), (2, 5, NULL), (2, 6, NULL);
             INSERT INTO history (query, lemma, source, context_id, created_at) VALUES ('ran', 'run', 'main', 1, 1), ('ran', 'run', 'main', 3, 3), ('x', 'x', 'main', NULL, 4);",
        )?;
        apply(&mut conn)?;
        let col = |sql: &str| -> Result<Vec<String>> {
            let mut st = conn.prepare(sql)?;
            let v = st.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
            Ok(v)
        };
        assert_eq!(col("SELECT id || ':' || ifnull(url, '-') FROM context ORDER BY id")?, ["3:https://e.com", "4:-", "5:-", "6:-"], "位置不同的两处不合并");
        assert_eq!(col("SELECT context_id || ':' || ifnull(sense, '-') FROM word_context ORDER BY context_id")?, ["3:跑", "4:-", "5:-", "6:-"]);
        assert_eq!(col("SELECT ifnull(context_id, 0) || '' FROM history ORDER BY id")?, ["3", "3", "0"]);
        Ok(())
    }

    #[test]
    fn old_database_keeps_progress_and_marks() -> Result<()> {
        let mut conn = Connection::open_in_memory()?;
        apply_upto(&mut conn, 24)?;
        conn.execute_batch(
            "INSERT INTO article (id, title, body, words, progress, created_at, updated_at, book_hash, chapter, chapter_pos) VALUES (1, 'B', 'b', 9, 0.4, 1, 1, 'h', 2, 0.5);
             INSERT INTO bookmark (article_id, chapter, pos, label, created_at) VALUES (1, 2, 0.25, 'here', 1);
             INSERT INTO annotation (article_id, chapter, quote, color, created_at, updated_at) VALUES (1, 2, 'quoted', 'yellow', 1, 1);",
        )?;
        apply(&mut conn)?;
        let row: (f64, i64, f64, Option<String>, Option<String>) =
            conn.query_row("SELECT progress, chapter, chapter_pos, cover, last_text FROM article", [], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))?;
        assert_eq!(row, (0.4, 2, 0.5, None, None));
        let label: String = conn.query_row("SELECT label FROM bookmark", [], |r| r.get(0))?;
        let quote: String = conn.query_row("SELECT quote FROM annotation", [], |r| r.get(0))?;
        assert_eq!((label.as_str(), quote.as_str()), ("here", "quoted"));
        Ok(())
    }
}
