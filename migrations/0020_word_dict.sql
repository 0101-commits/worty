-- Worty 0020: 단어 ↔ 사전 짝(프라임 사전 기획 A3, 2026-12-07). dict_entry.id, NULL = 짝 없음(품사 다름 · 못 찾음)
ALTER TABLE words ADD COLUMN dict_id INTEGER;
