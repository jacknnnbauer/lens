-- 从 Kindle 导入过的查词和标注：下次只导新的，导入后在 Lens 里删掉的也不会再回来
CREATE TABLE kindle_seen (
  key TEXT PRIMARY KEY
) WITHOUT ROWID;
-- 书还不在书架上的标注先放这里，摘录里照样看得到；那本书导入后挪进 annotation
CREATE TABLE kindle_mark (
  id         INTEGER PRIMARY KEY,
  title      TEXT NOT NULL,
  author     TEXT,
  quote      TEXT NOT NULL,
  note       TEXT,
  loc        INTEGER NOT NULL DEFAULT 0,   -- 在 Kindle 那本书里的位置，用来排序
  color      TEXT NOT NULL DEFAULT 'yellow',
  tried      INTEGER,                      -- 书架上编号到这里的都找过了，没有这句原文
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
