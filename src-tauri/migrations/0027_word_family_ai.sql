-- 词汇网络的在线 AI 版：按 词 + 模型 缓存
CREATE TABLE word_family_ai (
  word       TEXT NOT NULL,
  model      TEXT NOT NULL,
  payload    TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (word, model)
);
