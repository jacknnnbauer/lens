-- 前情提要（在线 AI）：按 书 + 章 + 位置（1/20 章）+ 模型 缓存
CREATE TABLE recap_ai (
  article_id INTEGER NOT NULL REFERENCES article (id) ON DELETE CASCADE,
  chapter    INTEGER NOT NULL,
  bucket     INTEGER NOT NULL,
  model      TEXT NOT NULL,
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (article_id, chapter, bucket, model)
);
