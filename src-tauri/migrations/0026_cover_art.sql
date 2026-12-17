-- 没有自带封面的书，画封面用的素材：书里第一张够大的插图（压缩包里的路径），书里反复出现的难词（空格分开）。
-- 空串 = 查过了，没有
ALTER TABLE article ADD COLUMN art TEXT;
ALTER TABLE article ADD COLUMN art_words TEXT;
