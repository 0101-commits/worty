// 원격 앱 DB(Supabase, 스키마 worty)에 일괄 SQL 을 보내는 유일한 길. ~/.secrets/worty-supabase.env 로 붙어 한 거래로 실행한다(Postgres 방언).
//   node scripts/db/remote-sql.mjs <파일.sql>
//   node scripts/db/remote-sql.mjs --command "UPDATE ..."
//   --dry     보내지 않고 인자만 확인한다
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openPg } from './pg.mjs';

export function parseArgs(argv) {
  const o = { dry: false, file: null, command: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry') o.dry = true;
    else if (a === '--command') o.command = argv[++i];
    else if (a.startsWith('--')) throw new Error(`모르는 옵션 ${a}`);
    else o.file = a;
  }
  if (!o.file === !o.command) throw new Error('파일 하나 또는 --command 하나를 주세요');
  return o;
}

/** 한 거래로 보낸다 — 하나라도 실패하면 전부 되돌린다 */
async function sendPg(sql, dry) {
  if (dry) return console.error('--dry: 보내지 않음');
  const pg = await openPg();
  try {
    const res = await pg.begin((tx) => tx.unsafe(sql));
    // 문장이 여럿이면 결과 배열의 배열, 하나면 결과 하나
    const list = res.length && Array.isArray(res[0]) ? res : [res];
    for (const r of list) console.error(`${r.command} ${r.count ?? r.length}`);
    const last = list[list.length - 1];
    if (last.length) console.log(JSON.stringify(last.slice(0, 50), null, 1));
  } finally {
    await pg.end();
  }
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  return sendPg(o.command ?? readFileSync(resolve(o.file), 'utf8'), o.dry);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(String(e.message || e));
    process.exit(1);
  });
}
