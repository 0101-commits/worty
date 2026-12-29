// 게이트 G1: 메모리 SQLite 에 migrations/ 와 씨앗을 넣고 수를 센 뒤 seed/g1.md 에 적는다.
// 실행: node scripts/seed/verify.mjs   (실행 뒤 npm run seed:build 를 다시 돌리면 report.md 끝에 붙는다)
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIG = path.join(ROOT, 'migrations');
const db = new DatabaseSync(':memory:');
for (const f of fs.readdirSync(MIG).filter((n) => n.endsWith('.sql')).sort()) db.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));
db.exec(fs.readFileSync(path.join(ROOT, 'seed', 'seed.sql'), 'utf8'));
const query = (sql) => db.prepare(sql).all();

const out = [
  `## 게이트 G1 (메모리 SQLite 적재 검증, ${new Date().toISOString().slice(0, 16)}Z)`,
  '```',
  `SELECT level, count(*) FROM words GROUP BY level → ${JSON.stringify(query('SELECT level, count(*) n FROM words GROUP BY level'))}`,
  `SELECT count(*) FROM cards → ${JSON.stringify(query('SELECT count(*) n FROM cards'))}`,
  `SELECT gloss_status, count(*) FROM words GROUP BY 1 → ${JSON.stringify(query('SELECT gloss_status, count(*) n FROM words GROUP BY 1'))}`,
  `카드 없는 단어 → ${JSON.stringify(query('SELECT count(*) n FROM words w LEFT JOIN cards c ON c.word_id=w.id WHERE c.word_id IS NULL'))}`,
  '표본:',
  // 표본: 첫 줄·넷째 줄·B1 끝·B2 처음·C1 처음·맨 끝 (단어 수가 바뀌어도 경계를 따라간다)
  ...query("SELECT id,level,lemma,pos,gender,plural,ipa,gloss_en,gloss_ko,example_de,example_src,freq_rank FROM words WHERE seq IN (1,4,(SELECT max(seq) FROM words WHERE level='B1'),(SELECT min(seq) FROM words WHERE level='B2'),(SELECT min(seq) FROM words WHERE level='C1'),(SELECT max(seq) FROM words)) ORDER BY seq").map((r) => JSON.stringify(r)),
  `id·seq 어긋남 → ${JSON.stringify(query("SELECT count(*) n FROM words WHERE id <> 'w' || substr('0000' || seq, -4)"))}`,
  '```',
];
fs.writeFileSync(path.join(ROOT, 'seed', 'g1.md'), out.join('\n') + '\n');
console.log(out.join('\n'));
