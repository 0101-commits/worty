# worty (Worty) — AI 작업 규칙

## 배포
- main 에 병합하면 Cloudflare 가 `npm run ci:build`(형 검사, 시험, 빌드)를 돌리고, 통과하면 `npm run ci:deploy`(배포, 점검)로 올린다. 병합이 곧 배포다. 결과 = 커밋의 검사 「Workers Builds: worty」. 시험이나 빌드에서 멈추면 운영은 앞 버전 그대로고, 배포 뒤 점검에서 걸리면 새 버전이 떠 있으니 되돌림 커밋을 병합한다(급하면 `npx wrangler rollback`).
- 배포를 시작하지 않는 폴더와 연결 설정은 PC-mem 의 `scripts/pcm/infra.json` 에 있다(`pcm infra builds`).
- 손 배포(`npm run deploy`)는 자동 배포가 멈췄을 때와 Pages 전달기(`pages/`)를 고쳤을 때만. main 과 다른 사본에서는 멈춘다.
- 표나 칸을 바꾸는 변경은 DB 를 먼저 고치고 나서 병합한다(새 코드가 병합 직후 돈다).
- `wrangler pages deploy dist` 금지 — Pages 는 `pages/` 에서만 올린다(전달기 `pages/public/_worker.js` 가 없으면 `/api/*` 가 index.html 을 200 으로 돌려준다).
- Worker 를 화면(`dist`) 없이 올리지 않는다(`/` 가 404). 손으로 `wrangler deploy` 하려면 먼저 `npm run build`.
- 배포 뒤 확인은 `npm run verify`(상태와 내용 종류 점검). DB 연결, 오늘 화면이 쓰는 칸, 관리 열쇠는 `/api/health` 가 열쇠 없이도 답한다(고장이면 200 이 아님). 매일 작업(words · daily)도 시작할 때 같은 점검을 한다.

## 앱 DB = Supabase Postgres(2026-10-30~, `docs/supabase-db.md`)
- 앱 서버 → Hyperdrive `worty-pg`(캐시 끔) → 스키마 `worty`. 2026-10-30 에 D1 에서 옮겼고, D1 로 돌아가는 길은 12-29 에 지웠다(이 계정 D1 무료 몫은 ai-cli 가 쓴다).
- 표·칸을 바꾸면 `migrations/`(SQLite: 시험, PC 백업, 로컬 사본)와 `scripts/db/schema.pg.sql` 을 같이 고친다. Worker SQL 은 SQLite 와 Postgres 공용 꼴로 쓰고, 다른 곳만 `worker/db.ts` 도우미로 가른다(`npm test` 의 `tests/pg-backend.test.mjs` 가 두 DB 결과를 비교).
- 원격 일괄 SQL 은 `node scripts/db/remote-sql.mjs <파일.sql | --command "..."> `로만 보낸다(한 거래, Postgres 방언).
- DB 백업은 앱 서버가 매일 04:30 에 비공개 R2 버킷 `worty-backup` 으로 한다(`worker/backup.ts`). 표를 더하면 저절로 들어간다. 확인 = `node scripts/db/r2-backup.mjs check`. 이 버킷에 공개 주소를 켜거나 백업 내용을 내보내는 길을 만들지 않는다.
- 연결 정보는 저장소 밖 `~/.secrets/worty-supabase.env` 에만 둔다(커밋·출력 금지).
- 분석·검수 스크립트는 원격 대신 최신 백업의 로컬 사본(`scripts/db/local-copy.mjs`)을 읽는다.
