-- Worty 0018: 표현을 단어 표 하나로(판 4 과제 16, J2, 2026-12-07). 기사에서 저장한 표현은 품사 phrase 단어가 되고,
-- article_id = 저장한 기사 번호(출처 기사). 옛 expressions 표는 되돌리기용으로 그대로 둔다(더는 안 씀).
ALTER TABLE words ADD COLUMN article_id INTEGER;
CREATE INDEX IF NOT EXISTS words_article ON words(article_id) WHERE article_id IS NOT NULL;
