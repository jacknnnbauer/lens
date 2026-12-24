-- 只在 PDF 原版页面上的标注（页眉、表格这类，重排正文里没有这段）记下在第几页；NULL = 按正文定位
ALTER TABLE annotation ADD COLUMN page INTEGER;
-- 书架：读完没有（NULL = 按进度算，1 / 0 = 用户自己标的），放在哪个书单
CREATE TABLE shelf_group (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
ALTER TABLE article ADD COLUMN finished INTEGER;
ALTER TABLE article ADD COLUMN shelf_group INTEGER REFERENCES shelf_group(id) ON DELETE SET NULL;
-- 阅读速度：一页一页往后翻时，这一页多少词、看了几秒（只留最近的）
CREATE TABLE reading_pace (
  id      INTEGER PRIMARY KEY,
  words   INTEGER NOT NULL,
  seconds REAL NOT NULL
);
-- 语境句出自书架上的哪一篇（旧数据为 NULL，按标题对）
ALTER TABLE context ADD COLUMN article_id INTEGER;
CREATE INDEX context_article ON context (article_id) WHERE article_id IS NOT NULL;
