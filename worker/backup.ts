// DB 백업(2026-12-29): 앱 서버가 매일 04:30(한국)에 모든 표를 R2(worty-backup, 비공개)에 저장한다.
// Supabase 무료 요금제에는 자동 백업이 없고, 그전에는 회사 PC 가 켜져 있어야만 백업이 됐다.
// - 한 거래(REPEATABLE READ, 읽기 전용)에서 읽어 표 사이가 어긋나지 않는다.
// - 줄 → JSON 글은 Postgres 가 만들고 여기서는 압축만 한다(서버 처리 시간 아끼기).
// 자리: daily/<시각>/<표>.jsonl.gz + 맨 끝에 manifest.json(이것이 있어야 끝난 백업) · 최신 목록 사본 latest.json
//       사전 표(dict_*, 약 29만 줄)는 내용이 바뀐 때만 dict/<표>-<지문>.jsonl.gz 로 — 매일 받으면 Supabase 무료 전송량을 크게 쓴다.
// 시계(언제 도는지)는 worker/backup-clock.ts, 받기와 복원은 scripts/db/r2-backup.mjs. 이 파일은 PC 스크립트도 읽으므로 cloudflare: 모듈을 쓰지 않는다.
import type { PgConn } from './db.ts';

type Exec = PgConn['exec'];

/** 백업하지 않는 표: 몇 분짜리 기기 연결 코드(worker/appkey.ts) */
export const SKIP_TABLES = new Set(['pair_codes']);
/** 한 번에 읽는 줄 수. 가장 긴 표(words)에서 2MB 남짓 */
const PAGE = 2000;

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;
const list = (names: string[]) => names.map(q).join(', ');

export interface TableInfo {
  t: string;
  /** 이름 순. 칸이 만들어진 순서는 DB 마다 달라 내용 지문이 어긋난다 */
  cols: string[];
  /** 기본 키 전체. 일부로만 줄을 세우면 나눠 읽을 때 겹치거나 빠진다 */
  pk: string[];
}

/** 지금 스키마의 표 전부. 목록을 코드에 적어 두면 새 표가 백업에서 빠진다 */
export async function listTables(exec: Exec): Promise<TableInfo[]> {
  const rows = await exec(
    `SELECT c.relname AS t,
       (SELECT string_agg(a.attname, ',' ORDER BY a.attname COLLATE "C") FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS cols,
       (SELECT string_agg(a.attname, ',' ORDER BY k.n) FROM pg_index i CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(num, n)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.num WHERE i.indrelid = c.oid AND i.indisprimary) AS pk
     FROM pg_class c WHERE c.relnamespace = to_regnamespace(current_schema()) AND c.relkind = 'r' ORDER BY c.relname`,
    [],
  );
  return rows
    .map((r) => ({ t: String(r.t), cols: String(r.cols).split(','), pk: r.pk ? String(r.pk).split(',') : [] }))
    .filter((x) => !SKIP_TABLES.has(x.t));
}

/** 줄 수와 내용 지문을 DB 가 계산한다. 복원한 DB 에서 같은 식을 돌려 맞춰 본다(scripts/db/r2-backup.mjs) */
export async function tableStat(exec: Exec, x: TableInfo): Promise<{ rows: number; md5: string }> {
  const [r] = await exec(
    `SELECT count(*) AS n, md5(coalesce(string_agg(h, '' ORDER BY h COLLATE "C"), '')) AS md5
     FROM (SELECT md5(row_to_json(x)::text) AS h FROM (SELECT ${list(x.cols)} FROM ${q(x.t)}) x) y`,
    [],
  );
  return { rows: Number(r.n), md5: String(r.md5) };
}

/** 표 하나를 한 줄에 한 행(JSON)으로 읽어 gzip 으로 묶는다 */
export async function dumpTable(exec: Exec, x: TableInfo): Promise<{ rows: number; raw: number; gz: ArrayBuffer }> {
  const stream = new CompressionStream('gzip');
  const out = new Response(stream.readable).arrayBuffer();
  const w = stream.writable.getWriter();
  const enc = new TextEncoder();
  const order = list(x.pk.length ? x.pk : x.cols);
  let rows = 0;
  let raw = 0;
  for (let at = 0; ; at += PAGE) {
    const [r] = await exec(
      `SELECT count(*) AS n, string_agg(row_to_json(x)::text, chr(10)) AS body
       FROM (SELECT ${list(x.cols)} FROM ${q(x.t)} ORDER BY ${order} LIMIT ${PAGE} OFFSET ${at}) x`,
      [],
    );
    const n = Number(r.n);
    if (n) {
      const bytes = enc.encode(`${String(r.body)}\n`);
      raw += bytes.length;
      rows += n;
      await w.write(bytes);
    }
    if (n < PAGE) break;
  }
  await w.close();
  return { rows, raw, gz: await out };
}

export interface TableEntry {
  rows: number;
  /** DB 가 계산한 내용 지문(tableStat) */
  md5: string;
  cols: string[];
  key: string;
  bytes: number;
  /** 저장한 파일의 지문 */
  sha256: string;
}
export interface Manifest {
  v: 1;
  at: string;
  run: string;
  tables: Record<string, TableEntry>;
  /** 자동 증가 번호의 마지막 값. 지운 번호를 되살린 DB 가 다시 쓰지 않게 */
  seq: Record<string, { col: string; last: number }>;
}
export type Bucket = Pick<R2Bucket, 'put' | 'head' | 'get' | 'list' | 'delete'>;

export const LATEST = 'latest.json';
const isDict = (t: string) => t.startsWith('dict_');
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
/** 백업 폴더 이름. 글자 순서 = 시간 순서 */
const runName = (ms: number) => `${new Date(ms).toISOString().slice(0, 19).replace(/:/g, '-')}Z`;

async function sequences(exec: Exec): Promise<Manifest['seq']> {
  const rows = await exec(
    `SELECT c.relname AS t, a.attname AS col, s.last_value AS last
     FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
     JOIN pg_sequences s ON format('%I.%I', s.schemaname, s.sequencename) = pg_get_serial_sequence(format('%I.%I', n.nspname, c.relname), a.attname)
     WHERE n.nspname = current_schema() AND c.relkind = 'r' AND a.attidentity <> ''`,
    [],
  );
  return Object.fromEntries(rows.filter((r) => !SKIP_TABLES.has(String(r.t))).map((r) => [String(r.t), { col: String(r.col), last: Number(r.last ?? 0) }]));
}

/** 백업 한 번. exec 는 한 시점을 보는 거래여야 한다(worker/db.ts withSnapshot). 목록은 모든 표를 저장한 뒤에만 쓴다 */
export async function takeBackup(exec: Exec, bucket: Bucket, now: number): Promise<Manifest> {
  const run = `daily/${runName(now)}`;
  const tables: Manifest['tables'] = {};
  for (const x of await listTables(exec)) {
    const st = await tableStat(exec, x);
    const key = isDict(x.t) ? `dict/${x.t}-${st.md5}.jsonl.gz` : `${run}/${x.t}.jsonl.gz`;
    const have = isDict(x.t) ? await bucket.head(key) : null;
    if (have?.checksums.sha256) {
      tables[x.t] = { ...st, cols: x.cols, key, bytes: have.size, sha256: hex(have.checksums.sha256) };
      continue;
    }
    const d = await dumpTable(exec, x);
    if (d.rows !== st.rows) throw new Error(`${x.t}: 읽은 줄 ${d.rows} ≠ DB 의 줄 ${st.rows}`);
    const sha256 = hex(await crypto.subtle.digest('SHA-256', d.gz));
    await bucket.put(key, d.gz, { sha256 });
    tables[x.t] = { ...st, cols: x.cols, key, bytes: d.gz.byteLength, sha256 };
  }
  if (!tables.words?.rows) throw new Error('words 표가 비었거나 없다 — 빈 DB 를 백업으로 남기지 않는다');
  const m: Manifest = { v: 1, at: new Date(now).toISOString(), run, tables, seq: await sequences(exec) };
  const text = JSON.stringify(m);
  await bucket.put(`${run}/manifest.json`, text);
  await bucket.put(LATEST, text);
  return m;
}

/** 이만큼 지난 백업을 지운다. 단, 끝난 백업 KEEP_MIN 개는 날짜와 상관없이 남긴다(백업이 오래 멈춰도 마지막 것이 사라지지 않게) */
export const KEEP_DAYS = 30;
export const KEEP_MIN = 7;

async function listAll(bucket: Bucket, prefix: string): Promise<R2Object[]> {
  const out: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const r: R2Objects = await bucket.list({ prefix, cursor });
    out.push(...r.objects);
    cursor = r.truncated ? r.cursor : undefined;
  } while (cursor);
  return out;
}

/** 오래된 백업 지우기. 새 백업이 끝난 뒤에만 부른다. 지운 파일 수를 돌려준다 */
export async function prune(bucket: Bucket, latest: Manifest, now: number): Promise<number> {
  const cutoff = now - KEEP_DAYS * 86_400_000;
  const runs = new Map<string, string[]>();
  for (const o of await listAll(bucket, 'daily/')) {
    const run = o.key.split('/')[1];
    runs.set(run, [...(runs.get(run) ?? []), o.key]);
  }
  const done = [...runs].filter(([, keys]) => keys.some((k) => k.endsWith('/manifest.json'))).map(([r]) => r).sort().reverse();
  const keep = new Set(done.slice(0, KEEP_MIN));
  const drop: string[] = [];
  const left: string[] = [];
  for (const [run, keys] of runs) {
    if (!keep.has(run) && run < runName(cutoff)) drop.push(...keys);
    else if (done.includes(run)) left.push(`daily/${run}/manifest.json`);
  }
  // 사전 파일은 남은 백업 가운데 하나라도 가리키면 둔다(안 바뀐 사전은 사본이 하나뿐이다)
  const used = new Set(Object.values(latest.tables).map((x) => x.key));
  const loose = (await listAll(bucket, 'dict/')).filter((o) => !used.has(o.key) && o.uploaded.getTime() < cutoff);
  if (loose.length) {
    for (const key of left) {
      const m = await (await bucket.get(key))?.json<Manifest>();
      if (!m) throw new Error(`${key} 를 못 읽어 사전 파일을 지우지 않는다`);
      for (const x of Object.values(m.tables)) used.add(x.key);
    }
    drop.push(...loose.filter((o) => !used.has(o.key)).map((o) => o.key));
  }
  for (let i = 0; i < drop.length; i += 1000) await bucket.delete(drop.slice(i, i + 1000));
  return drop.length;
}

export const totalBytes = (m: Manifest) => Object.values(m.tables).reduce((n, x) => n + x.bytes, 0);
