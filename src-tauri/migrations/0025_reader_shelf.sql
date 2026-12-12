-- 书架：书里自带的封面（压缩包里的路径；空串 = 查过了，没有），上次读到的那句话
ALTER TABLE article ADD COLUMN cover TEXT;
ALTER TABLE article ADD COLUMN last_text TEXT;
