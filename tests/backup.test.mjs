// DB 백업(worker/backup.ts · backup-clock.ts)과 복원(scripts/db/r2-backup.mjs): 백업 → 빈 DB 복원 → 줄 수와 내용이 같은지,
// 오래된 백업을 지울 때 남겨야 할 것을 남기는지, 실패했을 때 다시 시도하고 알리는지.
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { gunzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { KEEP_MIN, listTables, prune, tableStat, takeBackup } from '../worker/backup.ts';
import { parentsFirst, restoreInto } from '../scripts/db/r2-backup.mjs';
import { backupLine, pcBackupLine } from '../scripts/summary.mjs';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }', shortCircuit: true };
  return next(spec, ctx);
}`));
crypto.subtle.timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));
const { BackupClock, MAX_TRIES, RETRY_MS, nextBackupAt } = await import('../worker/backup-clock.ts');
const { default: worker } = await import('../worker/index.ts');

const SCHEMA = readFileSync(new URL('../scripts/db/schema.pg.sql', import.meta.url), 'utf8');
const DAY = 86_400_000;
const NOW = Date.parse('2026-12-29T19:30:00Z');

async function pgDb(schema = SCHEMA) {
  const pg = new PGlite();
  await pg.exec(schema);
  return { pg, exec: async (text, params) => (await pg.query(text, params)).rows };
}

/** R2 흉내. locked 에 든 키는 잠금 규칙처럼 덮기와 지우기를 거절한다 */
function fakeR2(at = () => NOW) {
  const m = new Map();
  const obj = (key) => {
    const o = m.get(key);
    return o && { key, size: o.body.length, uploaded: new Date(o.at), checksums: { sha256: o.sha }, json: async () => JSON.parse(o.body.toString('utf8')) };
  };
  return {
    m,
    puts: [],
    async put(key, body, opt) {
      const b = Buffer.from(body);
      const sha = createHash('sha256').update(b).digest();
      if (opt?.sha256) assert.equal(opt.sha256, sha.toString('hex'), '올릴 때 준 파일 지문이 맞아야 한다');
      m.set(key, { body: b, at: at(), sha: opt?.sha256 ? new Uint8Array(sha).buffer : undefined });
      this.puts.push(key);
    },
    head: async (key) => obj(key) ?? null,
    get: async (key) => obj(key) ?? null,
    async list({ prefix, cursor }) {
      const all = [...m.keys()].filter((k) => k.startsWith(prefix)).sort();
      const from = Number(cursor ?? 0); // 쪽 넘김까지 보려고 다섯 개씩
      return { objects: all.slice(from, from + 5).map(obj), truncated: from + 5 < all.length, cursor: String(from + 5) };
    },
    async delete(keys) {
      for (const k of [keys].flat()) m.delete(k);
    },
  };
}
const reader = (r2) => async (key) => r2.m.get(key).body;

/** 옮기다 깨지기 쉬운 값들: 따옴표, 줄바꿈, 역슬래시, 이모지, 빈 글, NULL, 80억 넘는 수, 긴 소수 */
async function seed(exec) {
  for (let i = 0; i < 4501; i++) // 한 번에 읽는 2,000줄을 넘겨 쪽 나눔을 지난다
    await exec('INSERT INTO news_days(day, key, n, url) VALUES ($1, $2, $3, NULL)', [`2026-12-${String(1 + (i % 20)).padStart(2, '0')}`, `k${i}`, i]);
  const text = `der "Käse" 'groß' \\ 줄1\n줄2\t😀`;
  await exec("INSERT INTO words(id, lemma, pos, level, level_src, gloss_ko, seq) VALUES ('w1', $1, 'noun', 'B1', 'goethe', '', 8000000001), ('w2', 'zwei', 'noun', 'B1', 'goethe', NULL, 2)", [text]);
  await exec("INSERT INTO cards(word_id, due, stability) VALUES ('w1', '2026-10-01', 0.1234567890123456), ('w2', '2026-10-01', 1e-7)", []);
  await exec("INSERT INTO reviews(word_id, rating, reviewed_at) VALUES ('w1', 3, 'a'), ('w2', 1, 'b'), ('w2', 2, 'c')", []);
  await exec('DELETE FROM reviews WHERE id = 3', []); // 지운 번호 3 은 되살린 뒤에도 다시 쓰이면 안 된다
  await exec("UPDATE settings SET value = '9' WHERE key = 'new_per_day'", []);
  await exec("INSERT INTO dict_ko(id, head, body) VALUES (1, '가', '본문')", []);
  await exec("INSERT INTO pair_codes(code_hash, sealed, expires_at) VALUES ('h', 's', 'e')", []);
}

test('백업을 빈 DB 에 되살리면 줄 수와 내용이 같고, 번호는 이어진다', async () => {
  const a = await pgDb();
  await seed(a.exec);
  const r2 = fakeR2();
  const m = await takeBackup(a.exec, r2, NOW);
  assert.equal(m.run, 'daily/2026-12-29T19-30-00Z');
  assert.equal(m.tables.news_days.rows, 4501);
  assert.ok(!('pair_codes' in m.tables), '몇 분짜리 연결 코드는 백업하지 않는다');
  assert.equal(r2.puts.at(-1), 'latest.json');
  assert.equal(r2.puts.at(-2), `${m.run}/manifest.json`, '목록은 모든 표를 저장한 뒤에만');

  const b = await pgDb();
  await b.pg.transaction((tx) => restoreInto(async (t, p) => (await tx.query(t, p)).rows, m, reader(r2)));
  const pick = async (d) => [(await d.exec("SELECT lemma, gloss_ko, seq FROM words ORDER BY id", [])), (await d.exec('SELECT stability FROM cards ORDER BY word_id', [])), (await d.exec("SELECT value FROM settings WHERE key = 'new_per_day'", []))];
  assert.deepEqual(await pick(b), await pick(a));
  const [{ id }] = await b.exec("INSERT INTO reviews(word_id, rating, reviewed_at) VALUES ('w1', 3, 'd') RETURNING id", []);
  assert.equal(Number(id), 4);
  await assert.rejects(restoreInto(b.exec, m, reader(r2)), /이미 \d+줄/, '자료가 있는 DB 에는 되살리지 않는다');
  const c = await pgDb();
  await c.exec("INSERT INTO news_days(day, key, n) VALUES ('2026-12-01', 'k', 1)", []);
  await assert.rejects(restoreInto(c.exec, m, reader(r2)), /news_days 에 이미 1줄/, '단어가 없어도 다른 자료가 있으면 멈춘다');
});

test('파일이 바뀌었거나 내용이 다르면 복원 시험이 실패한다', async () => {
  const a = await pgDb();
  await seed(a.exec);
  const r2 = fakeR2();
  const m = await takeBackup(a.exec, r2, NOW);
  const b = await pgDb();
  const flip = async (key) => (key.includes('/cards') ? r2.m.get(m.tables.words.key).body : r2.m.get(key).body);
  await assert.rejects(b.pg.transaction((tx) => restoreInto(async (t, p) => (await tx.query(t, p)).rows, m, flip)), /파일이 백업 때와 다르다/);
  const wrong = structuredClone(m);
  wrong.tables.cards.md5 = '0'.repeat(32);
  await assert.rejects(b.pg.transaction((tx) => restoreInto(async (t, p) => (await tx.query(t, p)).rows, wrong, reader(r2))), /백업과 다르다: cards/);
});

test('칸을 만든 순서가 달라도 내용 지문은 같고, 새 표도 저절로 백업된다', async () => {
  const one = await pgDb('CREATE TABLE t (id int primary key, a text, b text); CREATE TABLE neu (x int, y int, primary key (y, x));');
  const two = await pgDb('CREATE TABLE t (b text, id int primary key, a text);');
  for (const d of [one, two]) await d.exec("INSERT INTO t(id, a, b) VALUES (1, 'x', NULL), (2, 'y', 'z')", []);
  const stat = async (d) => tableStat(d.exec, (await listTables(d.exec)).find((x) => x.t === 't'));
  assert.deepEqual(await stat(one), await stat(two));
  assert.deepEqual((await listTables(one.exec)).map((x) => [x.t, x.pk]), [['neu', ['y', 'x']], ['t', ['id']]], '기본 키는 전체를 순서대로');
});

test('빈 DB 는 백업으로 남기지 않는다', async () => {
  const a = await pgDb();
  const r2 = fakeR2();
  await assert.rejects(takeBackup(a.exec, r2, NOW), /words 표가 비었거나/);
  assert.ok(![...r2.m.keys()].some((k) => k.endsWith('.json')), '끝난 백업 표시(목록)가 없어야 한다');
});

test('사전 표는 내용이 바뀐 때만 다시 저장한다', async () => {
  const a = await pgDb();
  await seed(a.exec);
  const r2 = fakeR2();
  const m1 = await takeBackup(a.exec, r2, NOW);
  r2.puts.length = 0;
  const m2 = await takeBackup(a.exec, r2, NOW + DAY);
  assert.ok(!r2.puts.some((k) => k.startsWith('dict/')), '그대로면 올리지 않는다');
  assert.deepEqual(m2.tables.dict_ko, m1.tables.dict_ko);
  await a.exec("UPDATE dict_ko SET body = '고침'", []);
  const m3 = await takeBackup(a.exec, r2, NOW + 2 * DAY);
  assert.deepEqual(r2.puts.filter((k) => k.startsWith('dict/')), [m3.tables.dict_ko.key]);
});

test('지우기: 30일 지난 것만, 끝난 백업 7개와 쓰는 사전은 남긴다', async () => {
  const r2 = fakeR2();
  const add = (days, { done = true, dict } = {}) => {
    const at = NOW - days * DAY;
    const run = `daily/${new Date(at).toISOString().slice(0, 19).replace(/:/g, '-')}Z`;
    const put = (key, body) => r2.m.set(key, { body: Buffer.from(body), at });
    put(`${run}/words.jsonl.gz`, 'x');
    const m = { run, tables: { words: { key: `${run}/words.jsonl.gz` }, ...(dict ? { dict_ko: { key: dict } } : {}) } };
    if (done) put(`${run}/manifest.json`, JSON.stringify(m));
    return m;
  };
  const dict = (name, days) => r2.m.set(`dict/${name}`, { body: Buffer.from('x'), at: NOW - days * DAY });
  dict('now', 200);
  dict('used', 200);
  dict('gone', 200);
  dict('fresh', 2);
  const latest = add(0, { dict: 'dict/now' });
  add(29, { dict: 'dict/used' });
  add(31, { dict: 'dict/gone' });
  add(3, { done: false });
  add(40, { done: false });
  for (let d = 1; d <= 5; d++) add(d);
  const n = await prune(r2, latest, NOW);
  const left = [...r2.m.keys()];
  const has = (days) => left.some((k) => k.startsWith(`daily/${new Date(NOW - days * DAY).toISOString().slice(0, 10)}`));
  assert.ok(has(0) && has(29) && has(3) && !has(31) && !has(40));
  assert.deepEqual(left.filter((k) => k.startsWith('dict/')).sort(), ['dict/fresh', 'dict/now', 'dict/used']);
  assert.equal(n, 4, '31일 두 파일, 40일 조각 하나, 안 쓰는 사전 하나');

  // 백업이 오래 멈췄다가 다시 돌아도 앞서 끝난 백업은 남는다
  const old = fakeR2();
  r2.m.clear();
  let last;
  for (const d of [100, 99, 98, 97, 96, 95, 94, 93, 92, 0]) last = add(d);
  for (const [k, v] of r2.m) old.m.set(k, v);
  await prune(old, last, NOW);
  assert.equal([...old.m.keys()].filter((k) => k.endsWith('/manifest.json')).length, KEEP_MIN);
  assert.ok([...old.m.keys()].some((k) => k.startsWith(last.run)));
});

test('외래 키 순서: 부모 표 먼저, 서로 물리면 멈춘다', () => {
  assert.deepEqual(parentsFirst(['cards', 'words', 'x'], [{ child: 'cards', parent: 'words' }]), ['words', 'cards', 'x']);
  assert.throws(() => parentsFirst(['a', 'b'], [{ child: 'a', parent: 'b' }, { child: 'b', parent: 'a' }]), /서로 물림/);
});

/** 시계 시험용 DO: 저장소와 알람 흉내. HYPERDRIVE 가 없으면 withSnapshot 이 던진다(= DB 연결 실패) */
function clock({ on = 'on', store = {}, alarm = null } = {}) {
  const s = new Map(Object.entries(store));
  const kv = new Map([['_webhook', 'https://discord.com/api/webhooks/1/x']]);
  const st = {
    alarmAt: alarm,
    get: async (k) => s.get(k),
    put: async (k, v) => void (typeof k === 'string' ? s.set(k, v) : Object.entries(k).forEach(([a, b]) => s.set(a, b))),
    delete: async (k) => s.delete(k),
    getAlarm: async () => st.alarmAt,
    setAlarm: async (t) => void (st.alarmAt = t),
  };
  const c = new BackupClock({ storage: st }, { BACKUP: on, IMG: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v) } });
  return { c, s, st, kv };
}

test('시계: 04:30(한국), 기록이 없거나 묵었으면 바로, 멈춘 알람은 다시', async (t) => {
  assert.equal(new Date(nextBackupAt(Date.parse('2026-12-29T07:00:00Z'))).toISOString(), '2026-12-29T19:30:00.000Z');
  assert.equal(new Date(nextBackupAt(Date.parse('2026-12-29T19:30:00Z'))).toISOString(), '2026-12-30T19:30:00.000Z');
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const first = clock();
  assert.equal(Date.parse((await first.c.ensure()).next), NOW + 5000);
  const fresh = clock({ store: { last: { at: new Date(NOW - DAY / 2).toISOString() } } });
  assert.equal(Date.parse((await fresh.c.ensure()).next), nextBackupAt(NOW));
  const stuck = clock({ store: { last: { at: new Date(NOW - 3 * DAY).toISOString() } }, alarm: NOW - DAY });
  assert.equal(Date.parse((await stuck.c.ensure()).next), NOW + 5000);
  const waiting = clock({ alarm: NOW + 60_000 });
  assert.equal(Date.parse((await waiting.c.ensure()).next), NOW + 60_000, '맞춰 둔 알람은 건드리지 않는다');
  const off = clock({ on: 'off' });
  assert.deepEqual(await off.c.ensure(), { on: false, next: null, last: null, fail: null });
  off.s.set('tries', 2);
  await off.c.alarm();
  assert.equal(off.s.size, 0, '꺼져 있으면 아무 일도 안 하고, 다시 켰을 때 세 번을 새로 센다');
});

test('시계: 실패하면 10분 뒤 다시, 세 번째에 알리고 다음 날로. 기록도 못 남기고 죽은 시도도 센다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: NOW });
  const sent = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => (sent.push(String(init?.body)), new Response('{"id":"1"}', { status: 200 })));
  t.mock.method(console, 'error', () => {});
  const { c, s, st } = clock();
  // 도는 중 알람은 비어 있다. 일을 시작하기 전에 다시 시도할 시각이 걸려 있어야 그사이 ensure() 가 내일로 미루지 않는다
  let during;
  c.env.HYPERDRIVE = { get connectionString() { during ??= st.alarmAt; throw new Error('연결 실패'); } };
  for (let i = 1; i < MAX_TRIES; i++) {
    st.alarmAt = null;
    await c.alarm();
    assert.equal(during, NOW + RETRY_MS);
    assert.equal(st.alarmAt, NOW + RETRY_MS);
    assert.equal(sent.length, 0);
  }
  await c.alarm();
  assert.equal(sent.length, 1);
  assert.match(sent[0], /백업 실패/);
  assert.equal(st.alarmAt, nextBackupAt(NOW));
  assert.equal(s.get('tries'), 0);
  assert.ok(!s.has('last'), '실패한 백업은 끝난 기록을 남기지 않는다');

  const dead = clock({ store: { tries: MAX_TRIES } });
  await dead.c.alarm();
  assert.match(dead.s.get('fail').why, /기록도 남기지 못하고/);
  assert.equal(dead.st.alarmAt, nextBackupAt(NOW));
  assert.equal(sent.length, 2);
});

test('관리 길: PC 백업 시각은 서버 백업 칸을 건드리지 않고, 백업 상태는 관리 열쇠만 본다', async () => {
  const kv = new Map();
  const ran = [];
  const stub = { ensure: async () => (ran.push('ensure'), { on: true }), runNow: async () => (ran.push('run'), { on: true }) };
  const env = { DB: {}, IMG: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => void kv.set(k, v) }, API_TOKEN: 't', BACKUP_CLOCK: { idFromName: () => 'x', get: () => stub } };
  const call = (method, path, key = 't') => worker.fetch(new Request('https://x.test' + path, { method, headers: { authorization: `Bearer ${key}` } }), env, { waitUntil() {} });
  assert.equal((await call('POST', '/api/admin/backup-done')).status, 200);
  assert.deepEqual([...kv.keys()], ['_backup:pc']);
  assert.equal((await call('POST', '/api/admin/backup', 'wrong')).status, 401);
  assert.equal(ran.length, 0);
  await call('POST', '/api/admin/backup');
  await call('GET', '/api/admin/backup?run=1');
  await call('POST', '/api/admin/backup?run=1');
  assert.deepEqual(ran, ['ensure', 'ensure', 'run'], '읽기 요청으로는 돌리지 않는다');
});

test('아침 요약 백업 줄: 하루 넘게 묵거나, 꺼졌거나, 못 읽으면 ✗', () => {
  const now = Date.parse('2026-12-30T23:30:00Z');
  const last = { at: '2026-12-30T19:30:00Z', tables: 20, rows: 379332, bytes: 13_200_000 };
  assert.match(backupLine({ on: true, last }, now), /^✓ DB 백업 12-31 04:30 · 표 20개 · 379,332줄 · 13\.2MB$/);
  assert.match(backupLine({ on: true, last: { ...last, at: '2026-12-29T19:30:00Z' }, fail: { why: '연결 실패' } }, now), /^✗ .*28시간째.*연결 실패/);
  assert.match(backupLine({ on: true, last: null }, now), /^✗ .*한 번도 없음/);
  assert.match(backupLine({ on: false, last }, now), /^✗ .*꺼져/);
  assert.match(backupLine({ error: '404' }, now), /^✗ .*404/);
  assert.match(backupLine({ on: true, last: { ...last, prune_error: '잠김' } }, now), /^✗ .*못 지움/);
  // PC 사본은 알리기만 한다(✗ 를 붙이면 회사 PC 를 안 켠 날마다 요약 제목이 경고가 된다)
  assert.equal(pcBackupLine(null, now), '  PC 사본: 기록 없음');
  assert.match(pcBackupLine('2026-12-30T03:05:00Z', now), /^ {2}PC 사본: 12-30 12:05$/);
  assert.match(pcBackupLine('2026-12-20T03:05:00Z', now), /^ {2}PC 사본: 10일째 없음/);
});
