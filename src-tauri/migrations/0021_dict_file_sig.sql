-- 词典文件的指纹（各文件的名字、大小、修改时间）：启动时对不上就说明文件换过，自动重建索引
ALTER TABLE dict ADD COLUMN file_sig TEXT;
