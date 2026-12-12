-- 同一个词在同一句的同一处查过几次，以前就存几条一样的语境：合成一条，留最新的
CREATE TEMP TABLE ctx_merge AS
  SELECT id AS old, MAX(id) OVER (PARTITION BY lemma, sentence, hl_start, hl_end) AS keep FROM context;
DELETE FROM ctx_merge WHERE keep NOT IN (SELECT keep FROM ctx_merge WHERE old <> keep);
CREATE INDEX temp.ctx_merge_old ON ctx_merge (old);
CREATE INDEX temp.ctx_merge_keep ON ctx_merge (keep);

-- 生词本：改挂到留下的那条；「这句里的意思」取最近填过的
INSERT OR IGNORE INTO word_context (word_id, context_id)
  SELECT wc.word_id, m.keep FROM word_context wc JOIN ctx_merge m ON m.old = wc.context_id WHERE m.old <> m.keep;
UPDATE word_context SET sense = (
    SELECT o.sense FROM ctx_merge m JOIN word_context o ON o.context_id = m.old AND o.word_id = word_context.word_id
    WHERE m.keep = word_context.context_id AND o.sense IS NOT NULL ORDER BY o.context_id DESC LIMIT 1)
  WHERE sense IS NULL AND context_id IN (SELECT keep FROM ctx_merge);
DELETE FROM word_context WHERE context_id IN (SELECT old FROM ctx_merge WHERE old <> keep);

UPDATE history SET context_id = (SELECT keep FROM ctx_merge WHERE old = history.context_id)
  WHERE context_id IN (SELECT old FROM ctx_merge WHERE old <> keep);
UPDATE context SET url = (
    SELECT o.url FROM ctx_merge m JOIN context o ON o.id = m.old
    WHERE m.keep = context.id AND o.url IS NOT NULL ORDER BY o.id DESC LIMIT 1)
  WHERE url IS NULL AND id IN (SELECT keep FROM ctx_merge);
DELETE FROM context WHERE id IN (SELECT old FROM ctx_merge WHERE old <> keep);
DROP TABLE ctx_merge;

-- 存语境前先按词找有没有同一句
CREATE INDEX IF NOT EXISTS idx_context_lemma ON context (lemma);
