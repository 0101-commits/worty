// 마지막 채점보다 이른 채점(다른 기기에서 늦게 보낸 묶음 · 하루 넘게 오프라인)이 오면 ts-fsrs 가 「Invalid delta_t "-1"」을 던져
// POST /api/reviews 가 500 이었고, 같은 묶음의 다른 단어도 저장되지 않았다. 기기는 그 묶음을 맨 앞에 남겨 두고 매번 실패해
// 뒤에 쌓인 채점 · 연습 결과까지 영영 못 보냈다(12-11 검수).
// 고침: 계산에 넘기는 시각만 마지막 채점으로 당긴다(worker/practice.ts 와 같은 규칙). 저장하는 reviewed_at 과 멱등 키는 원래 값.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeD1, addWord } from './d1.mjs';
import { resendAll } from '../src/resend.ts';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }', shortCircuit: true };
  return next(spec, ctx);
}`));
crypto.subtle.timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));
const { default: worker } = await import('../worker/index.ts');

const env = (db) => ({ DB: db, IMG: { get: async () => null, put: async () => undefined }, API_TOKEN: 't', APP_URL: 'https://x.test', SCHED: { idFromName: () => 'x', get: () => ({ ensure: async () => ({}) }) } });
async function post(db, body) {
  const res = await worker.fetch(
    new Request('https://x.test/api/reviews', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    env(db),
    { waitUntil() {} },
  );
  return { status: res.status, body: await res.json() };
}

test('POST /api/reviews: 마지막 채점보다 하루 이른 채점도 받는다 · 같은 묶음의 다른 단어도 저장 · 저장 시각과 멱등 키는 원래 값', async () => {
  const db = fakeD1();
  addWord(db, { id: 'w1', lemma: 'Haus' });
  addWord(db, { id: 'w2', lemma: 'Baum', seq: 2 });
  // 기기 B 가 w1 을 12-10 에 채점
  const b = await post(db, { session_id: 'sB', reviews: [{ word_id: 'w1', rating: 3, reviewed_at: '2026-12-10T10:00:00.000Z' }] });
  assert.equal(b.status, 200);
  const lastB = db.raw.prepare("SELECT last_review FROM cards WHERE word_id = 'w1'").get().last_review;
  // 하루 넘게 오프라인이던 기기 A 의 12-09 묶음이 뒤늦게 도착(w2 와 w1)
  const lateA = { session_id: 'sA', reviews: [
    { word_id: 'w2', rating: 3, reviewed_at: '2026-12-09T09:00:00.000Z' },
    { word_id: 'w1', rating: 1, reviewed_at: '2026-12-09T11:00:00.000Z' },
  ] };
  const a = await post(db, lateA);
  assert.equal(a.status, 200, JSON.stringify(a.body));
  assert.equal(a.body.applied, 2);
  const rows = db.raw.prepare('SELECT word_id, reviewed_at, session_id FROM reviews ORDER BY word_id, reviewed_at').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [
    { word_id: 'w1', reviewed_at: '2026-12-09T11:00:00.000Z', session_id: 'sA' },
    { word_id: 'w1', reviewed_at: '2026-12-10T10:00:00.000Z', session_id: 'sB' },
    { word_id: 'w2', reviewed_at: '2026-12-09T09:00:00.000Z', session_id: 'sA' },
  ], '저장하는 reviewed_at 은 기기가 보낸 값 그대로');
  const c1 = db.raw.prepare("SELECT last_review, lapses FROM cards WHERE word_id = 'w1'").get();
  assert.ok(c1.last_review >= lastB, '마지막 채점 시각이 뒤로 가지 않음');
  // 다시 보내도(기기가 응답을 못 받음) 같은 채점을 두 번 적지 않는다 — 멱등 키가 원래 시각이라서
  const again = await post(db, lateA);
  assert.equal(again.status, 200);
  assert.equal(again.body.applied, 0);
  assert.equal(db.raw.prepare('SELECT count(*) AS n FROM reviews').get().n, 3);
});

test('POST /api/reviews: 같은 날 조금 이른 채점 · 묶음 안의 같은 단어 두 번도 그대로', async () => {
  const db = fakeD1();
  addWord(db, { id: 'w1', lemma: 'Haus' });
  assert.equal((await post(db, { session_id: 's1', reviews: [{ word_id: 'w1', rating: 3, reviewed_at: '2026-12-10T10:00:00.000Z' }] })).status, 200);
  const r = await post(db, { session_id: 's2', reviews: [
    { word_id: 'w1', rating: 3, reviewed_at: '2026-12-08T09:00:00.000Z' },
    { word_id: 'w1', rating: 2, reviewed_at: '2026-12-08T09:05:00.000Z' },
    { word_id: 'w1', rating: 3, reviewed_at: '2026-12-10T09:00:00.000Z' },
  ] });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.applied, 3);
});

// 기기 쪽: 한 묶음이 서버에서 실패해도(오류 응답) 남겨 두고 다음 묶음 · 연습 결과를 계속 보낸다. 연결이 안 되면(fetch 실패 · 401) 멈춘다
test('resendAll: 서버가 한 묶음만 거절하면 그 묶음은 남기고 다음 것을 보냄 · 연결 끊김이나 401 이면 멈춤', async () => {
  const http = (status) => Object.assign(new Error(`HTTP ${status}`), { status });
  const tried = [];
  const r1 = await resendAll(['a', 'b', 'c'], async (x) => {
    tried.push(x);
    if (x === 'a') throw http(500);
  });
  assert.deepEqual(tried, ['a', 'b', 'c']);
  assert.deepEqual(r1, { sent: ['b', 'c'], stopped: false });
  const t2 = [];
  const r2 = await resendAll(['a', 'b'], async (x) => {
    t2.push(x);
    throw new TypeError('Failed to fetch');
  });
  assert.deepEqual(t2, ['a'], '연결이 안 되면 나머지도 안 됨 — 다음에');
  assert.deepEqual(r2, { sent: [], stopped: true });
  const r3 = await resendAll(['a', 'b'], async () => {
    throw http(401);
  });
  assert.deepEqual(r3, { sent: [], stopped: true }, '앱키가 풀렸으면 멈춤');
});
