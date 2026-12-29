// v14 1단계: 앱키 입장(E1) · 알림 받는 기기(N1) · DB 연결 실패 JSON 503(W1). D1(node:sqlite 흉내)와 Postgres(PGlite) 두 DB 에서 같은 결과
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { PGlite } from '@electric-sql/pglite';
import { fakeD1 } from './d1.mjs';
import { createPgDb } from '../worker/db.ts';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }', shortCircuit: true };
  return next(spec, ctx);
}`));
crypto.subtle.timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));
const { default: worker } = await import('../worker/index.ts');
const { normalizeKey, KEY_RE, clearKeyCache } = await import('../worker/appkey.ts');
const { pushAll } = await import('../worker/push.ts');

const SCHEMA = readFileSync(new URL('../scripts/db/schema.pg.sql', import.meta.url), 'utf8');
async function pgDb() {
  const pg = new PGlite();
  await pg.exec(SCHEMA);
  const wrap = (q) => async (text, params) => {
    const r = await q.query(text, params, { parsers: { 20: Number, 1700: Number } });
    return Object.assign(r.rows, { count: r.affectedRows ?? 0 });
  };
  return createPgDb({ exec: wrap(pg), begin: (fn) => pg.transaction((tx) => fn(wrap(tx))) }, {});
}
const kv = () => {
  const m = new Map();
  return {
    m,
    get: async (k, type) => (m.has(k) ? (type === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null),
    put: async (k, v) => void m.set(k, v),
    delete: async (k) => void m.delete(k),
    list: async ({ prefix = '' } = {}) => ({ keys: [...m.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true, cursor: '' }),
  };
};
const mkEnv = (db) => ({ DB: db, IMG: kv(), API_TOKEN: 'admin-token-32-chars-long-xxxxxxx', APP_URL: 'https://x.test', SCHED: { idFromName: () => 'x', get: () => ({ ensure: async () => ({}) }) } });
async function call(env, method, path, { token = env.API_TOKEN, body, host = 'x.test' } = {}) {
  const init = { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await worker.fetch(new Request(`https://${host}${path}`, init), env, { waitUntil() {} });
  return { status: res.status, body: await res.json().catch(() => null) };
}

test('normalizeKey: 꼴 · 소문자 · 헷갈리는 글자 · 줄표 없이', () => {
  assert.equal(normalizeKey('WORTY-7K3M-92QF-PX4A'), 'WORTY-7K3M-92QF-PX4A');
  assert.equal(normalizeKey(' worty 7k3m 92qf px4a '), 'WORTY-7K3M-92QF-PX4A');
  assert.equal(normalizeKey('WORTY-7K3M-92QF-PX4O'), 'WORTY-7K3M-92QF-PX40'); // O → 0
  assert.equal(normalizeKey('wortY7K3M92QFPXIA'), 'WORTY-7K3M-92QF-PX1A'); // I → 1
  assert.equal(normalizeKey('WORTY-7K3M-92QF'), null);
  assert.equal(normalizeKey('admin-token-32-chars-long-xxxxxxx'), null);
});

for (const [name, make] of [['d1', async () => fakeD1()], ['pg', pgDb]]) {
  test(`${name}: 앱키 만들기 → 앱키로 들어옴 · 관리 길은 막힘 · 그림 고르기는 됨`, async () => {
    clearKeyCache();
    const env = mkEnv(await make());
    // 앱키가 없으면 아무 앱키 꼴도 401
    assert.equal((await call(env, 'GET', '/api/settings', { token: 'WORTY-0000-0000-0000' })).status, 401);
    assert.deepEqual((await call(env, 'GET', '/api/appkey')).body, { set: false, hint: null, created_at: null, role: 'admin' });
    const made = await call(env, 'POST', '/api/appkey');
    assert.equal(made.status, 200);
    assert.match(made.body.key, KEY_RE);
    const key = made.body.key;
    assert.equal((await call(env, 'GET', '/api/settings', { token: key })).status, 200);
    assert.equal((await call(env, 'GET', '/api/settings', { token: key.toLowerCase().replace(/-/g, ' ') })).status, 200);
    const st = await call(env, 'GET', '/api/appkey', { token: key });
    assert.equal(st.body.role, 'app');
    assert.equal(st.body.hint, key.slice(-4));
    // 관리 길: 앱키는 403, 관리 열쇠는 됨 · 앱이 쓰는 그림 고르기는 앱키로도
    assert.equal((await call(env, 'GET', '/api/admin/summary', { token: key })).status, 403);
    assert.equal((await call(env, 'POST', '/api/admin/schedule', { token: key })).status, 403);
    assert.equal((await call(env, 'GET', '/api/admin/pending-review', { token: key })).status, 200);
    // DB 에는 앱키 값이 없다
    const raw = await env.DB.prepare("SELECT hash, hint FROM app_keys WHERE name = 'app'").first();
    assert.notEqual(raw.hash, key);
    assert.ok(!raw.hash.includes(key.slice(6, 10)));
    // 새로 만들면 옛 앱키는 바로 못 씀(같은 격리)
    const again = await call(env, 'POST', '/api/appkey', { token: key });
    assert.equal(again.status, 200);
    assert.equal((await call(env, 'GET', '/api/settings', { token: key })).status, 401);
    assert.equal((await call(env, 'GET', '/api/settings', { token: again.body.key })).status, 200);
    // 앱키 없이 만들기는 안 됨
    assert.equal((await call(env, 'POST', '/api/appkey', { token: '' })).status, 401);
  });

  test(`${name}: QR 한 번용 번호 — 앱키 기기만 · 한 번만 · 틀린 꼴`, async () => {
    clearKeyCache();
    const env = mkEnv(await make());
    const key = (await call(env, 'POST', '/api/appkey')).body.key;
    assert.equal((await call(env, 'POST', '/api/pair')).status, 403); // 관리 열쇠는 잠글 앱키가 없다
    const p = await call(env, 'POST', '/api/pair', { token: key });
    assert.equal(p.status, 200);
    assert.match(p.body.code, /^[0-9A-HJKMNP-TV-Z]{16}$/);
    // 번호 자체는 DB 에 없다(해시만)
    const row = await env.DB.prepare('SELECT code_hash, sealed FROM pair_codes').first();
    assert.notEqual(row.code_hash, p.body.code);
    assert.ok(!row.sealed.includes(key));
    const j = await call(env, 'POST', '/api/join', { token: '', body: { code: p.body.code.toLowerCase() } });
    assert.equal(j.status, 200);
    assert.equal(j.body.key, key);
    assert.equal((await call(env, 'POST', '/api/join', { token: '', body: { code: p.body.code } })).status, 404);
    assert.equal((await call(env, 'POST', '/api/join', { token: '', body: { code: 'short' } })).status, 400);
    // 지난 번호는 못 씀
    const p2 = await call(env, 'POST', '/api/pair', { token: key });
    await env.DB.prepare('UPDATE pair_codes SET expires_at = ?').bind('2000-01-01T00:00:00.000Z').run();
    assert.equal((await call(env, 'POST', '/api/join', { token: '', body: { code: p2.body.code } })).status, 404);
  });

  test(`${name}: 알림 받는 기기 — 이름 · 등록 주소 · 끊기 · 받은편지함 칸`, async () => {
    clearKeyCache();
    const env = mkEnv(await make());
    const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) } };
    assert.equal((await call(env, 'POST', '/api/push/subscribe', { body: { ...sub, label: '아이폰 홈 화면 앱' }, host: 'worty.pages.dev' })).status, 200);
    await call(env, 'POST', '/api/push/subscribe', { body: { ...sub, endpoint: 'https://fcm.googleapis.com/fcm/send/old' }, host: 'wortling.e-hcg.workers.dev' });
    // 푸시 서비스가 아닌 주소는 거절(Worker 가 남의 서버를 부르지 않게)
    for (const endpoint of ['https://push.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x'])
      assert.equal((await call(env, 'POST', '/api/push/subscribe', { body: { ...sub, endpoint } })).status, 400);
    const list = (await call(env, 'GET', '/api/push/devices')).body.items;
    assert.equal(list.length, 2);
    assert.equal(list[0].label, '아이폰 홈 화면 앱');
    assert.equal(list[0].origin, 'worty.pages.dev');
    assert.equal(list[1].origin, 'wortling.e-hcg.workers.dev');
    assert.match(list[0].id, /^[0-9a-f]{16}$/);
    assert.ok(!JSON.stringify(list).includes('fcm.googleapis.com')); // 구독 주소는 안 돌려줌
    // 다시 올려도(이름 없이) 이름 · 처음 등록일은 그대로
    await call(env, 'POST', '/api/push/subscribe', { body: sub, host: 'worty.pages.dev' });
    const again = (await call(env, 'GET', '/api/push/devices')).body.items.find((d) => d.id === list[0].id);
    assert.equal(again.label, '아이폰 홈 화면 앱');
    assert.equal(again.added, list[0].added);
    assert.equal((await call(env, 'DELETE', `/api/push/devices/${list[1].id}`)).status, 200);
    assert.equal((await call(env, 'GET', '/api/push/devices')).body.items.length, 1);
    assert.equal((await call(env, 'DELETE', `/api/push/devices/${list[1].id}`)).status, 404);
    const inbox = await call(env, 'GET', '/api/inbox');
    assert.equal(inbox.status, 200);
  });

  test(`${name}: 앱키를 새로 만들면 전에 이어 둔 알림 기기 · 디스코드 주소도 끊긴다`, async () => {
    clearKeyCache();
    const env = mkEnv(await make());
    const sub = (id) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, keys: { p256dh: 'B'.repeat(87), auth: 'A'.repeat(22) }, label: id });
    const old = (await call(env, 'POST', '/api/appkey')).body.key;
    await new Promise((ok) => setTimeout(ok, 5));
    assert.equal((await call(env, 'POST', '/api/push/subscribe', { token: old, body: sub('old') })).status, 200);
    await env.IMG.put('_webhook', 'https://discord.com/api/webhooks/1/abc');
    const labels = async (token) => (await call(env, 'GET', '/api/push/devices', { token })).body.items.map((d) => d.label);
    assert.deepEqual(await labels(old), ['old'], '앱키를 만든 뒤 올린 기기는 그대로');
    const before = env.IMG.m.get('_push');
    await new Promise((ok) => setTimeout(ok, 5));
    const key = (await call(env, 'POST', '/api/appkey', { token: old })).body.key;
    assert.match(key, KEY_RE);
    assert.deepEqual(await labels(key), []);
    assert.deepEqual((await call(env, 'GET', '/api/webhook', { token: key })).body, { set: false, source: null });
    // 보내기도 안 한다
    const real = globalThis.fetch;
    const sent = [];
    globalThis.fetch = async (u) => (sent.push(String(u)), new Response('', { status: 201 }));
    try {
      const vapid = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
      const raw = new Uint8Array(await crypto.subtle.exportKey('raw', vapid.publicKey));
      const r = await pushAll({ ...env, VAPID_SUBJECT: 'mailto:a@b.c', VAPID_PUBLIC_KEY: Buffer.from(raw).toString('base64url'), VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey('jwk', vapid.privateKey)).d }, { title: 't', body: 'b', image: null, url: 'u', tag: 'test' });
      assert.equal(r.error, 'no_subscription');
      assert.deepEqual(sent, []);
    } finally {
      globalThis.fetch = real;
    }
    // KV 가 잠깐 옛 목록을 돌려줘도 새 기기를 올릴 때 옛 기기가 되살아나지 않는다
    env.IMG.m.set('_push', before);
    assert.equal((await call(env, 'POST', '/api/push/subscribe', { token: key, body: sub('new') })).body.count, 1);
    assert.deepEqual(await labels(key), ['new']);
  });

  test(`${name}: 공개 길의 큰 본문은 다 읽지 않고 413`, async () => {
    const env = mkEnv(await make());
    for (const path of ['/api/join', '/api/notify/later']) {
      assert.equal((await call(env, 'POST', path, { token: '', body: { code: 'x'.repeat(3000) } })).status, 413, path);
      // 길이 표시가 없는 요청도 상한에서 멈춘다
      let pulled = 0;
      const body = new ReadableStream({ pull: (c) => (++pulled > 1000 ? c.close() : c.enqueue(new Uint8Array(1024))) });
      const res = await worker.fetch(new Request(`https://x.test${path}`, { method: 'POST', body, duplex: 'half' }), env, { waitUntil() {} });
      assert.equal(res.status, 413, path);
      assert.ok(pulled < 10, `${path} ${pulled}`);
    }
    assert.equal((await call(env, 'POST', '/api/join', { token: '', body: { code: 'short' } })).status, 400);
    const res = await worker.fetch(new Request('https://x.test/api/join', { method: 'POST' }), env, { waitUntil() {} });
    assert.equal(res.status, 400, '빈 본문');
  });

  test(`${name}: 공개 미리 보기는 한 시간에 한 번만 DB 를 읽는다`, async () => {
    const db = await make();
    await db.prepare("INSERT INTO words(id, lemma, pos, gender, level, level_src, gloss_ko, gloss_status, seq, image_status) SELECT 'w' || n, 'Haus' || n, 'noun', 'das', 'B1', 'goethe', '집', 'generated', n, 'ok' FROM (WITH RECURSIVE c(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM c WHERE n < 300) SELECT n FROM c) t").run();
    let n = 0;
    const counted = new Proxy(db, { get: (t, p) => (p === 'prepare' ? (sql) => (/FROM words/.test(sql) && n++, t.prepare(sql)) : typeof t[p] === 'function' ? t[p].bind(t) : t[p]) });
    const env = mkEnv(counted);
    const a = await call(env, 'GET', '/api/preview', { token: '' });
    const b = await call(env, 'GET', '/api/preview', { token: '' });
    assert.match(a.body.lemma, /^Haus/);
    assert.deepEqual(b.body, a.body);
    assert.equal(n, 1);
  });

  test(`${name}: 상태 주소는 DB 까지 보고 30초 기억 · 고장이면 200 이 아니고 이유는 답에 안 적음`, async () => {
    const health = (env) => call(env, 'GET', '/api/health', { token: '' });
    const db = await make();
    let n = 0;
    const counted = new Proxy(db, { get: (t, p) => (p === 'prepare' ? (sql) => (/FROM words/.test(sql) && n++, t.prepare(sql)) : typeof t[p] === 'function' ? t[p].bind(t) : t[p]) });
    const env = mkEnv(counted);
    assert.deepEqual([(await health(env)).status, (await health(env)).body.ok, n], [200, true, 1]);
    assert.deepEqual(await health({ ...env, API_TOKEN: '' }), { status: 503, body: { error: 'not_ready' } });
    const old = await make(); // 새 코드가 쓰는 칸이 아직 없는 DB
    await old.prepare('ALTER TABLE words DROP COLUMN gram').run();
    const err = console.error;
    console.error = () => {};
    try {
      assert.deepEqual(await health(mkEnv(old)), { status: 500, body: { error: 'internal' } });
      await old.prepare("ALTER TABLE words ADD COLUMN gram TEXT").run();
      assert.equal((await health(mkEnv(old))).status, 200); // 실패는 기억하지 않는다
    } finally {
      console.error = err;
    }
  });

  test(`${name}: 공개 미리 보기는 열쇠 없이 · 단어 없으면 null`, async () => {
    const env = mkEnv(await make());
    const r = await call(env, 'GET', '/api/preview', { token: '' });
    assert.equal(r.status, 200);
    assert.equal(r.body, null);
  });
}

test('응답 머리글: API 는 저장 금지 · 내용 종류 짐작 금지, 공개 미리 보기와 그림은 제 저장 규칙', async () => {
  const env = mkEnv(fakeD1());
  await env.IMG.put('w0001.webp', 'x');
  const head = async (path, token) => {
    const res = await worker.fetch(new Request('https://x.test' + path, { headers: token ? { authorization: `Bearer ${token}` } : {} }), env, { waitUntil() {} });
    return [res.status, res.headers.get('cache-control'), res.headers.get('x-content-type-options')];
  };
  const T = env.API_TOKEN;
  // 다른 파일의 처리기(trip · stats · fill)까지 모두
  for (const p of ['/api/settings', '/api/today', '/api/trip', '/api/words/counts', '/api/fill', '/api/stats']) assert.deepEqual(await head(p, T), [200, 'no-store', 'nosniff'], p);
  assert.deepEqual(await head('/api/settings'), [401, 'no-store', 'nosniff']);
  assert.deepEqual(await head('/api/preview'), [200, 'public, max-age=3600', 'nosniff']);
  assert.deepEqual(await head('/img/w0001.webp'), [200, 'public, max-age=86400', 'nosniff']);
});

test('DB 연결이 안 되면 HTML 500 대신 JSON 503 db_connect', async () => {
  const env = { ...mkEnv(fakeD1()), DB: undefined, HYPERDRIVE: undefined };
  const r = await call(env, 'GET', '/api/settings');
  assert.equal(r.status, 503);
  assert.deepEqual(r.body, { error: 'db_connect' });
});

// ---------- v14 S1: 자동 작업 깨우기 칸 계산 ----------
const { nextSlots, dueSlots, slotKey, JOBS } = await import('../worker/dispatch.ts');
const kst = (s) => Date.parse(s + '+09:00');

test('깨우기: 다음 칸 · 평일만 · 같은 시각 묶음', () => {
  // 월요일 2026-11-30 10:00 KST → 11:05 기사(평일)
  let n = nextSlots(kst('2026-11-30T10:00:00'));
  assert.equal(n.at, kst('2026-11-30T11:05:00'));
  assert.deepEqual(n.jobs.map((j) => j.file), ['article.yml']);
  // 토요일 2026-12-05 10:00 → 기사 건너뛰고 12:15 daily
  n = nextSlots(kst('2026-12-05T10:00:00'));
  assert.equal(n.at, kst('2026-12-05T12:15:00'));
  // 21:00 → 다음 날 03:20 Kaggle
  n = nextSlots(kst('2026-11-30T21:00:00'));
  assert.equal(n.at, kst('2026-12-01T03:20:00'));
  assert.deepEqual(n.jobs[0].inputs, { mode: 'auto', n: '250' });
});

test('깨우기: 지난 칸은 2시간 안이면 한 번만, 넘으면 건너뜀', () => {
  const sum = JOBS.find((j) => j.file === 'summary.yml');
  const at = kst('2026-12-01T08:30:00');
  let due = dueSlots(at + 60_000, new Set());
  assert.deepEqual(due.map((d) => d.job.file), ['summary.yml']);
  assert.equal(due[0].key, slotKey(sum, at));
  assert.equal(dueSlots(at + 60_000, new Set([due[0].key])).length, 0); // 이미 보냄
  assert.equal(dueSlots(at + 3 * 3_600_000, new Set()).filter((d) => d.job.file === 'summary.yml').length, 0); // 3시간 늦음
  // 자정 넘어 늦게 울린 03:20 은 같은 날 칸으로 본다
  due = dueSlots(kst('2026-12-01T04:00:00'), new Set());
  assert.ok(due.some((d) => d.key === '2026-12-01 03:20 kaggle-draw.yml'));
});

// ---------- v14 L6: 이미 아는 낱말 ----------
for (const [name, make] of [['d1', async () => fakeD1()], ['pg', pgDb]]) {
  test(`${name}: 이미 아는 낱말 → 7일 뒤 복습 · 오늘 목록은 다음 후보로 · 새 카드 아니면 409`, async () => {
    clearKeyCache();
    const env = mkEnv(await make());
    for (const [i, lemma] of ['Behörde', 'Prüfung', 'Ergebnis', 'Zeitung'].entries()) {
      await env.DB.prepare(`INSERT INTO words(id, lemma, pos, level, level_src, gloss_ko, gloss_status, seq, created_at) VALUES (?, ?, 'noun', 'B1', 'goethe', '뜻', 'checked', ?, '2026-11-01 00:00:00')`).bind(`w000${i + 1}`, lemma, i + 1).run();
      await env.DB.prepare(`INSERT INTO cards(word_id, state, due) VALUES (?, 0, '2026-11-01T00:00:00.000Z')`).bind(`w000${i + 1}`).run();
    }
    await env.DB.prepare("INSERT INTO settings(key, value) VALUES ('new_per_day', '2') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    const t = await call(env, 'GET', '/api/today');
    assert.equal(t.status, 200);
    const fresh0 = JSON.parse((await env.DB.prepare('SELECT fresh FROM day_plans').first()).fresh);
    assert.equal(fresh0.length, 2);
    const id = fresh0[0];
    const r = await call(env, 'POST', `/api/word/${id}/known`);
    assert.equal(r.status, 200);
    const c = await env.DB.prepare('SELECT state, due, scheduled_days FROM cards WHERE word_id = ?').bind(id).first();
    assert.equal(c.state, 2);
    assert.equal(c.scheduled_days, 7);
    const days = (Date.parse(c.due) - Date.now()) / 86_400_000;
    assert.ok(days > 6.9 && days < 7.1);
    const fresh1 = JSON.parse((await env.DB.prepare('SELECT fresh FROM day_plans').first()).fresh);
    assert.equal(fresh1.length, 2);
    assert.ok(!fresh1.includes(id));
    assert.equal(r.body.added, fresh1[1]);
    assert.equal((await call(env, 'POST', `/api/word/${id}/known`)).status, 409);
  });
}

// ---------- v14 G9: 그림 한 장의 갈래(scripts/kaggle-route.mjs) ----------
const { routeDraw } = await import('../scripts/kaggle-route.mjs');
test('갈래: 예전에 두 번 탈락한 단어도 v14 첫 판은 글 카드가 아니다 · 둘째 판에서 확정', () => {
  const objectFail = { judged: true, judgeOk: false, autoOk: true, verdict: { key_visible: false }, year: true, room: 20 };
  let r = routeDraw({ ...objectFail, redo: 0 }); // 예전 fails 가 2든 7이든 redo 는 0 에서 시작
  assert.deepEqual([r.kind, r.redoFail, r.toText, r.toPending], ['object', true, false, false]);
  r = routeDraw({ ...objectFail, redo: 1 });
  assert.equal(r.toText, true);
});
test('갈래: 맞히기만 실패 → 그림 고르기, 자리 없으면 세지 않음 · 먼 단어는 예전대로', () => {
  const guess = { judged: true, judgeOk: false, autoOk: true, verdict: { key_visible: true, guessable: false }, year: true };
  assert.deepEqual(routeDraw({ ...guess, room: 3, redo: 1 }), { kind: 'guess', toPending: true, uncounted: false, redoFail: true, toText: false });
  assert.deepEqual(routeDraw({ ...guess, room: 0, redo: 1 }), { kind: 'guess', toPending: false, uncounted: true, redoFail: false, toText: false });
  const far = routeDraw({ ...guess, year: false, room: 3 });
  assert.deepEqual([far.toPending, far.uncounted, far.redoFail, far.toText], [false, false, false, false]);
  assert.equal(routeDraw({ judged: false, judgeOk: false, autoOk: true, year: true, room: 3 }).redoFail, false); // 판정 못 받음
  assert.equal(routeDraw({ judged: true, judgeOk: true, autoOk: true, year: true, room: 3 }).kind, 'ok');
  assert.equal(routeDraw({ judged: true, judgeOk: true, autoOk: false, year: true, room: 3 }).kind, 'body');
});
