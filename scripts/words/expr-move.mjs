// 판 4 과제 16(J2): 옛 저장한 표현 표(expressions)를 단어 표로 한 번 옮긴다. 다시 돌려도 같은 결과(서버 moveExpressions).
// 1) 백업: /api/admin/expressions/backup(복습 칸 전부) → .data/backup/expressions-<날>.json. 줄 수와 복습 칸을 확인한 뒤에만 옮긴다.
// 2) 옮기기: /api/admin/expressions/move. 3) 확인: 독일어 표현 탭 수(/api/words?kind=expr).
// 사용: node scripts/words/expr-move.mjs [--dry](백업과 확인만)
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { api, kstDay, requireEnv, ROOT } from '../admin.mjs';

const DRY = process.argv.includes('--dry');
requireEnv();
const count = async () => (await api('/api/words?kind=expr&size=1&lang=de')).total;

const backup = (await api('/api/admin/expressions/backup')).items;
const dir = path.join(ROOT, '.data', 'backup');
mkdirSync(dir, { recursive: true });
const file = path.join(dir, `expressions-${kstDay()}.json`);
writeFileSync(file, JSON.stringify(backup, null, 1));
const full = backup.every((x) => ['stability', 'difficulty', 'elapsed_days', 'scheduled_days', 'learning_steps', 'reps', 'last_review'].every((k) => k in x));
console.log(`백업 ${backup.length}줄 → ${path.relative(ROOT, file)} · 복습 칸 ${full ? '있음' : '빠짐'}`);
if (!full) throw new Error('백업에 복습 칸이 빠졌다 — 옮기지 않음');
const before = await count();
console.log(`표현 탭(독일어) 옮기기 전 ${before}`);
if (DRY) process.exit(0);
const r = await api('/api/admin/expressions/move', { method: 'POST', body: {} });
writeFileSync(path.join(dir, `expressions-move-${kstDay()}.json`), JSON.stringify(r, null, 1));
console.log(`옮김: 전체 ${r.total}, 합침 ${r.merged}, 새로 ${r.added}`);
for (const x of r.items.filter((i) => i.how === 'merge')) console.log(`  합침 ${x.base} → ${x.word}(카드 ${x.card === 'expr' ? '표현 쪽 복습' : '단어 쪽 그대로'})`);
console.log(`표현 탭(독일어) 옮긴 뒤 ${await count()}`);
