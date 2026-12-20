-- 词汇量改按词族数计：1 = 旧版的词频排名，2 = 词族数。旧记录启动时换算一次
ALTER TABLE vocab_test ADD COLUMN scale INTEGER NOT NULL DEFAULT 1;
ALTER TABLE vocab_snapshot ADD COLUMN scale INTEGER NOT NULL DEFAULT 1;
