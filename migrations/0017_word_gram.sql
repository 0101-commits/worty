-- Worty 0017: 독일어 문법 칸(판 4 과제 8, 2026-12-07). 위키낱말사전(kaikki) 원본에서 AI 없이 채운다(scripts/words/gram.mjs).
-- gram = JSON. 동사 {k:'v', p3, pret, pp, aux:'h'|'s'|'hs', pres:[6], sep?, insep?, strong?} · 명사 {k:'n', gen?}. NULL = 아직 안 채움 또는 원본에 없음.
-- forms = 검색용 활용형 '|nimmt zu|nimmt|nahm|…|'(소문자). 「nahm」으로 zunehmen 을 찾는다(shared/search.ts).
ALTER TABLE words ADD COLUMN gram TEXT;
ALTER TABLE words ADD COLUMN forms TEXT;
