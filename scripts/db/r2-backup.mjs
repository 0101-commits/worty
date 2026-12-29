#!/usr/bin/env node
// 서버가 R2(worty-backup)에 남긴 DB 백업을 받아 확인하거나 되살린다(만드는 쪽 = worker/backup.ts).
//   node scripts/db/r2-backup.mjs check             최신 백업을 빈 DB(PGlite, 이 PC 메모리)에 복원해 줄 수와 내용 지문을 맞춰 본다
//   node scripts/db/r2-backup.mjs restore           빈 Supabase(스키마 worty)에 되살린다. 자료가 한 줄이라도 있으면 멈춘다
//   뒤에 --run daily/2026-12-30T19-30-00Z 를 붙이면 그 백업으로(이름은 디스코드 아침 요약의 시각 또는 Cloudflare R2 화면)
// 필요: wrangler 로그인(R2 읽기). restore 는 ~/.secrets/worty-supabase.env 도(scripts/db/pg.mjs). 받은 파일은 backup/r2/(git 에 안 올라감)
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { LATEST, tableStat } from '../../worker/backup.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DIR = join(ROOT, 'backup', 'r2');
const BUCKET = 'worty-backup';
const CHUNK = 2000;
const q = (s) => `"${s.replace(/"/g, '""')}"`;

/** 부모 표 먼저(외래 키 순서). 순서를 코드에 적어 두지 않아 새 표가 생겨도 된다 */
export function parentsFirst(tables, links) {
  const out = [];
  const visit = (t, path = []) => {
    if (out.includes(t) || !tables.includes(t)) return;
    if (path.includes(t)) throw new Error(`외래 키가 서로 물림: ${[...path, t].join(' → ')}`);
    for (const l of links) if (l.child === t && l.parent !== t) visit(l.parent, [...path, t]);
    out.push(t);
  };
  tables.forEach((t) => visit(t));
  return out;
}

/**
 * 백업 → 빈 DB. query(text, params) 는 행 배열을 돌려준다(한 거래 안이어야 실패 때 되돌아간다). read(key) 는 저장된 파일(gzip).
 * 다 넣은 뒤 줄 수와 내용 지문을 백업 목록과 맞춰 보고 하나라도 다르면 던진다.
 */
export async function restoreInto(query, m, read, log = () => {}) {
  for (const t of Object.keys(m.tables)) {
    if (t === 'settings') continue; // 스키마가 기본 설정을 넣어 둔다
    const [{ n }] = await query(`SELECT count(*) AS n FROM ${q(t)}`, []);
    if (Number(n)) throw new Error(`${t} 에 이미 ${n}줄이 있다 — 빈 DB 에만 되살린다`);
  }
  const links = await query(
    `SELECT c.relname AS child, p.relname AS parent FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class p ON p.oid = k.confrelid
     WHERE k.contype = 'f' AND c.relnamespace = to_regnamespace(current_schema())`,
    [],
  );
  for (const t of parentsFirst(Object.keys(m.tables), links)) {
    const x = m.tables[t];
    const gz = await read(x.key);
    if (createHash('sha256').update(gz).digest('hex') !== x.sha256) throw new Error(`${x.key}: 파일이 백업 때와 다르다`);
    const lines = gunzipSync(gz).toString('utf8').split('\n').filter(Boolean);
    if (lines.length !== x.rows) throw new Error(`${t}: 파일 ${lines.length}줄 ≠ 목록 ${x.rows}줄`);
    await query(`DELETE FROM ${q(t)}`, []); // 스키마가 넣어 둔 기본 설정(settings)
    const cols = x.cols.map(q).join(', ');
    // 글자로 받은 뒤 json 으로 — 자리표시자가 곧장 json 이면 postgres.js 가 한 번 더 감싼다(worker/db.ts jsonEach)
    for (let i = 0; i < lines.length; i += CHUNK)
      await query(`INSERT INTO ${q(t)} (${cols}) SELECT ${cols} FROM json_populate_recordset(NULL::${q(t)}, $1::text::json)`, [`[${lines.slice(i, i + CHUNK).join(',')}]`]);
  }
  for (const [t, s] of Object.entries(m.seq))
    await query(`SELECT setval(pg_get_serial_sequence($1, $2), GREATEST(COALESCE((SELECT MAX(${q(s.col)}) FROM ${q(t)}), 0), $3::bigint) + 1, false)`, [t, s.col, s.last]);
  const bad = [];
  for (const [t, x] of Object.entries(m.tables)) {
    const st = await tableStat(query, { t, cols: x.cols, pk: [] });
    const same = st.rows === x.rows && st.md5 === x.md5;
    log(`${same ? '같음' : '다름'}  ${t.padEnd(14)} ${String(st.rows).padStart(7)}줄`);
    if (!same) bad.push(t);
  }
  if (bad.length) throw new Error(`되살린 내용이 백업과 다르다: ${bad.join(', ')}`);
}

/** 빈 DB 에 복원해 본다(이 PC 메모리, 운영 DB 는 안 건드림) */
export async function checkBackup(m, read, log) {
  const { PGlite } = await import('@electric-sql/pglite');
  const pg = new PGlite();
  await pg.exec(readFileSync(join(ROOT, 'scripts/db/schema.pg.sql'), 'utf8'));
  await pg.transaction((tx) => restoreInto(async (text, params) => (await tx.query(text, params)).rows, m, read, log));
  await pg.close();
}

async function download(key) {
  const file = join(DIR, ...key.split('/'));
  mkdirSync(dirname(file), { recursive: true });
  const bin = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  await promisify(execFile)(process.execPath, [bin, 'r2', 'object', 'get', `${BUCKET}/${key}`, '--file', file, '--remote'], { cwd: ROOT, windowsHide: true, timeout: 120_000 });
  return readFileSync(file);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd !== 'check' && cmd !== 'restore') {
    console.error('쓰는 법: node scripts/db/r2-backup.mjs <check | restore> [--run daily/<시각>]');
    process.exit(2);
  }
  const run = rest[rest.indexOf('--run') + 1];
  const m = JSON.parse((await download(rest.includes('--run') ? `${run}/manifest.json` : LATEST)).toString('utf8'));
  console.log(`백업 ${m.at} · 표 ${Object.keys(m.tables).length}개`);
  // 네 개씩 받아 둔다. 이미 받은 파일은 지문이 맞으면 다시 받지 않는다
  const files = new Map();
  const queue = Object.values(m.tables);
  const sum = (b) => createHash('sha256').update(b).digest('hex');
  const work = async () => {
    for (let x; (x = queue.shift()); ) {
      const have = join(DIR, ...x.key.split('/'));
      files.set(x.key, existsSync(have) && sum(readFileSync(have)) === x.sha256 ? readFileSync(have) : await download(x.key));
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  const read = async (key) => files.get(key);
  if (cmd === 'check') await checkBackup(m, read, console.log);
  else {
    const { openPg } = await import('./pg.mjs');
    const sql = await openPg();
    try {
      const [{ sp }] = await sql`SELECT current_setting('search_path') AS sp`;
      if (!/^"?worty"?$/.test(sp.trim())) throw new Error('검색 경로가 worty 가 아니다 — ALTER ROLE worty_app SET search_path = worty 뒤 다시');
      await sql.unsafe(readFileSync(join(ROOT, 'scripts/db/schema.pg.sql'), 'utf8'));
      await sql.begin((tx) => restoreInto((text, params) => tx.unsafe(text, params), m, read, console.log));
    } finally {
      await sql.end();
    }
  }
  console.log(cmd === 'check' ? '복원 시험 통과: 모든 표의 줄 수와 내용이 같음' : '되살림 끝: 모든 표의 줄 수와 내용이 같음');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
