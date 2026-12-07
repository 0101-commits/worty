-- Worty 0019: 프라임 독한/한독 사전 표 5개(프라임 사전 기획 판 1 과제 A2, 2026-12-07).
-- 글은 저장소에 두지 않는다 — PC 의 정제본(scripts/dict/refine.py)을 scripts/dict/load.mjs 가 관리 길로 싣는다.
-- 이 파일은 정제본(SQLite) 표 모양으로도 쓰인다(refine.py 가 그대로 읽음). 색인은 앱 DB 쪽에서만 쓰지만 같이 둔다.
CREATE TABLE IF NOT EXISTS dict_entry (
  id INTEGER PRIMARY KEY,          -- 사전 일련번호
  lemma TEXT NOT NULL,             -- 맨 꼴(분철점·강세 없음, NFC)
  fold TEXT NOT NULL,              -- 찾기 열쇠: 소문자 + 움라우트 풀기 + ß→ss
  head TEXT NOT NULL,              -- 보이는 꼴(분철점·강세 표시 그대로)
  homonym INTEGER,                 -- 동형어 번호
  pos TEXT,                        -- 첫 품사(Worty 품사 이름)
  pos_all TEXT,                    -- 품사 전부(쉼표)
  gender TEXT,                     -- der/die/das
  plural TEXT,
  decl TEXT,                       -- 변화 줄(명사 2격·복수 어미 · 강변화 동사 과거·과거분사)
  ipa TEXT,
  star INTEGER NOT NULL DEFAULT 0, -- 사전 별(3 고교 기본 · 2 중요 · 1 기본)
  parent_id INTEGER,               -- 하위 표제어면 본 표제어 id
  strong INTEGER NOT NULL DEFAULT 0,
  aux TEXT                         -- 완료 조동사 h,s
);
CREATE INDEX IF NOT EXISTS dict_entry_lemma ON dict_entry(lemma);
CREATE INDEX IF NOT EXISTS dict_entry_fold ON dict_entry(fold);
CREATE INDEX IF NOT EXISTS dict_entry_parent ON dict_entry(parent_id) WHERE parent_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS dict_sense (
  entry_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,            -- 표제어 안 차례(0부터) = dict_example.sense_seq
  grp INTEGER NOT NULL DEFAULT 0,  -- Ⅰ Ⅱ … 묶음(0부터)
  pos_label TEXT,                  -- 사전 품사 표기 원문
  no TEXT,                         -- 뜻 번호
  frame TEXT,                      -- 묶음 머리의 쓰임 틀(격 안내)
  domain TEXT,                     -- 전문어·말투 꼬리표(쉼표)
  note TEXT,                       -- 쓰임 안내
  gloss TEXT NOT NULL,             -- 뜻(앞머리 걷음, 줄임 풀음)
  see TEXT,                        -- 참조 표제어
  PRIMARY KEY (entry_id, seq)
);

CREATE TABLE IF NOT EXISTS dict_example (
  entry_id INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  sense_seq INTEGER,
  label TEXT,
  de TEXT NOT NULL,
  ko TEXT NOT NULL,
  sentence INTEGER NOT NULL DEFAULT 0, -- 문장꼴(대문자 시작 · 마침표)
  PRIMARY KEY (entry_id, seq)
);

CREATE TABLE IF NOT EXISTS dict_ko (
  id INTEGER PRIMARY KEY,
  head TEXT NOT NULL,              -- 한국어 표제어
  hanja TEXT,
  kind TEXT,
  body TEXT NOT NULL               -- 풀이 본문(독일어 쪽 줄임 풀음, 예문 줄 포함)
);
CREATE INDEX IF NOT EXISTS dict_ko_head ON dict_ko(head);

CREATE TABLE IF NOT EXISTS dict_form (
  form TEXT NOT NULL,              -- 접힌 꼴(fold 와 같은 규칙)
  entry_id INTEGER NOT NULL,
  kind TEXT NOT NULL,              -- alt 다른 표제어 · var 변이형 · pl 복수 · vf 동사 과거/과거분사
  PRIMARY KEY (form, entry_id, kind)
);
