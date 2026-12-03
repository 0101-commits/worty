-- Worty 0016: 두 언어 틀(v15 L1), 2026-12-03. 더하기만 한다 — 옛 Worker 가 그대로 돌아야 한다.
-- words.lang: 단어 언어(de = 독일어, en = 영어). 지금 단어는 모두 de.
-- words.source: 어디서 왔나(deck = 기본 덱, mine = 내가 넣음, csv = CSV 가져오기). 지금 단어는 모두 deck.
-- 고유 규칙은 (lemma, pos) → (lang, lemma, pos): 독일어 also 와 영어 also 가 부딪히지 않게.
-- day_plans 열쇠는 그대로: 독일어 day = 'YYYY-MM-DD', 영어 day = 'YYYY-MM-DD:en'. settings 영어 키는 'en.' 접두.
ALTER TABLE words ADD COLUMN lang TEXT NOT NULL DEFAULT 'de';
ALTER TABLE words ADD COLUMN source TEXT NOT NULL DEFAULT 'deck';
CREATE UNIQUE INDEX words_lang_lemma_pos ON words(lang, lemma, pos);
DROP INDEX words_lemma_pos;
CREATE INDEX words_lang_seq ON words(lang, seq);
