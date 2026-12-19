-- 上一次打开的时间：一分钟内反复打开（界面重新加载）算同一次，前情提要仍能看出隔了多久
ALTER TABLE article ADD COLUMN previous_opened_at INTEGER;
