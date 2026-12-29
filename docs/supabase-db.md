# 앱 DB: D1 → Supabase(Postgres) (2026-10-30)

worty 의 D1 읽기가 계정 공용 D1 무료 몫(하루 500만 행)을 다 써 ai-cli 까지 멈췄다. 그래서 DB 자리만 바꿨다 —
worty 는 Supabase Postgres, 이 계정의 D1 몫은 ai-cli 혼자 쓴다. Worker·Pages·KV·AI·알림 시계(DO)는 그대로 Cloudflare.

## 구성

| 무엇 | 값 |
|---|---|
| Supabase 프로젝트 | `azabpxwznskfbnemecte`(서울) — worty 는 스키마 `worty` 만 쓴다. `public` 에는 ai-cli 가 10-30 에 옮겨 보던 옛 표가 남아 있을 수 있다(쓰지 않음, ai-cli 는 D1) |
| 역할 | `worty_app`(스키마·표 주인, 검색 경로 `worty`, `public` 표 권한 없음). 표에는 RLS 를 켜고 정책은 없다(REST 로 못 읽음) |
| 연결 정보 | 저장소 밖 `~/.secrets/worty-supabase.env` 의 `WORTY_PG_URL`(세션 풀러 `aws-0-ap-northeast-2.pooler.supabase.com:5432`, 사용자 `worty_app.<ref>`). 직접 연결 주소는 IPv6 전용이라 이 PC 에서 안 된다 |
| Hyperdrive | `worty-pg`(id `15d5ba71556b4135a59fb4bc354782c3`) — **캐시 끔**(쓰고 바로 읽어야 한다) |
| 어댑터 | `worker/db.ts` — D1 모양(prepare·bind·first·all·run·batch)을 Postgres 위에. SQL 은 두 DB 공용 부분집합, 다른 곳만 도우미(`jsonEach` · `dayOf` · `crossJoin` · `ciLike` · `concatDistinct`) |
| 스키마 | `scripts/db/schema.pg.sql`(migrations 0001~0011 반영, TEXT 는 `COLLATE "C"` = SQLite 정렬과 같게) |

## 고칠 때

- 표·칸을 바꾸면 `migrations/`(SQLite: 시험, PC 백업, 로컬 사본)와 `scripts/db/schema.pg.sql` 을 같이 고치고 `node scripts/db/d1-to-pg.mjs --schema` 로 적용(몇 번 돌려도 안전 — 새 칸은 `ALTER TABLE … ADD COLUMN IF NOT EXISTS` 를 스키마 끝에 더한다).
- 새 SQL 은 두 방언에서 같이 도는 꼴로 쓴다. `npm test` 의 `tests/pg-backend.test.mjs` 가 같은 경로를 node:sqlite 와 PGlite 에 돌려 응답·표를 비교한다.
- 원격 일괄 SQL: `node scripts/db/remote-sql.mjs <파일.sql | --command "…">` — 한 거래로 보낸다(Postgres 방언).
- 백업: 앱 서버가 매일 04:30 에 모든 표를 비공개 R2 버킷 `worty-backup` 에 저장한다(`worker/backup.ts`, 시계 `worker/backup-clock.ts`, 2026-12-29~). 30일 보관하고, 끝난 백업 7개는 날짜와 상관없이 남긴다. 사전 표(`dict_*`)는 내용이 바뀐 때만 저장한다. Supabase 무료 플랜은 자동 백업이 없다.
  - 상태: 디스코드 아침 요약의 「DB 백업」 줄(26시간 넘게 묵으면 ✗). 지금 한 번 = `POST /api/admin/backup?run=1`(관리 열쇠). 끄기 = `wrangler.jsonc` 의 `BACKUP` 을 `off` 로 두고 배포.
  - 확인: `node scripts/db/r2-backup.mjs check` — 최신 백업을 이 PC 메모리의 빈 DB 에 복원해 표마다 줄 수와 내용 지문을 맞춰 본다(운영 DB 는 안 건드림).
  - 되살리기: 빈 프로젝트에 역할 `worty_app` 과 스키마 `worty` 를 만들고 `ALTER ROLE worty_app SET search_path = worty` 까지 한 뒤, `~/.secrets/worty-supabase.env` 를 맞추고 `node scripts/db/r2-backup.mjs restore`(검색 경로가 다르거나 자료가 한 줄이라도 있으면 멈춘다).
  - 지우기 잠금: `daily/` 와 `dict/` 는 올린 날부터 29일 동안 지우거나 덮을 수 없다(버킷 잠금 규칙). 오래 안 바뀐 사전 파일은 잠금이 풀리지만 공개 자료라 다시 만들 수 있다. `latest.json` 은 매일 덮으므로 잠그지 않는다.
  - 두 번째 사본: 회사 PC 작업 「Worty Backup」(`scripts/daily.mjs --no-text --no-image`, 평일 12:00)이 `backup/YYYY-MM-DD.sql.gz` 로도 받는다(SQLite 꼴 — `scripts/db/local-copy.mjs` 가 그대로 푼다).
- 무료 플랜은 1주일 접속이 없으면 프로젝트가 멈춘다(앱·알림이 매일 닿으니 보통은 괜찮다). 멈추면 대시보드에서 Restore.

## 되돌리기

- 코드: 병합을 되돌리면 앞 판이 자동으로 배포된다.
- 자료: 위의 백업에서 되살린다(`node scripts/db/r2-backup.mjs restore`).
- D1 로 돌아가는 길은 2026-12-29 에 지웠다. 자료가 옮겨져 있지 않은 빈 DB(표 모양만)라 돌아갈 수 없는 길이었다.

## 이전 기록 (2026-10-30)

- 17:19 KST `wrangler d1 export wortling --remote`(D1 읽기 한도 초과 중에도 됨). `d1_migrations` = 0001~0009 → 0010·0011 은 원격 D1 에 적용된 적 없음.
- `node scripts/db/d1-to-pg.mjs --schema <덤프>`: words 7,694 · cards 7,694 · reviews 327 · notifications 27 · settings 8 · word_changes 136 · news_days 16,931 · word_skips 889 · day_plans 5 · practice 117(word_reports · word_requests 0) — 덤프 = 이관 후. 시퀀스는 max(id, sqlite_sequence)+1.
- 대조: Supabase 를 다시 내려받아(dumpPg) SQLite 로 푼 것과 D1 내보내기가 12개 표 모두 칸까지 같음. 같은 Worker 경로 25개 응답이 D1 사본과 Postgres 에서 같음.
