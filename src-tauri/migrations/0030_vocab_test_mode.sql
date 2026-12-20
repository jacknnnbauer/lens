-- 词汇量测试分宽松、严格两种；旧记录都是宽松
ALTER TABLE vocab_test ADD COLUMN mode TEXT NOT NULL DEFAULT 'loose';
