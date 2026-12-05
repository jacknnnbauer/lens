-- 语境释义（AI）的缓存：同一个词、同一句（标出了词的位置）、同一模型只请求一次
CREATE TABLE context_ai (
  word       TEXT NOT NULL,
  sentence   TEXT NOT NULL,
  model      TEXT NOT NULL,
  data       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (word, sentence, model)
);
