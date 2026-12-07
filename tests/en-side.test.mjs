// 영어 쪽 화면 오류 막기(12-04): 기사 · 저장한 표현은 독일어뿐(lang=en 이면 비어 있음), 기록은 언어별 장 수, 영어 단어에는 기사 속 문장을 안 붙임.
// D1(node:sqlite 흉내)와 Postgres(PGlite)에서 같은 결과.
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
const { kstDay } = await import('../worker/time.ts');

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
const env = (db) => ({ DB: db, IMG: { get: async () => null, put: async () => undefined }, API_TOKEN: 't', APP_URL: 'https://x.test', SCHED: { idFromName: () => 'x', get: () => ({ ensure: async () => ({}) }) } });
async function call(db, method, path, body) {
  const init = { method, headers: { authorization: 'Bearer t', 'content-type': 'application/json' } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await worker.fetch(new Request('https://x.test' + path, init), env(db), { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}

const LESSON = {
  summary_ko: ['가'], key: ['k'], sentences: [{ de: 'Die Behörden haben eine Prüfung eingeleitet.', ko: '당국이 점검을 시작했다.' }],
  glossary: [{ form: 'Behörden', lemma: 'Behörde', pos: 'noun', gloss_ko: '당국', level: 'B1' }],
  expressions: [], quiz: [],
};

async function run(db) {
  const day = kstDay();
  const now = Date.now();
  // 독일어 단어 + 철자가 같은 영어 단어(상세에 기사 속 문장이 붙으면 안 됨) + 영어 단어 하나 더
  await db.prepare(`INSERT INTO words(id, lemma, pos, level, level_src, gloss_status, seq, created_at, lang, source) VALUES ('w0001', 'Behörde', 'noun', 'B1', 'goethe', 'checked', 1, '2026-11-01 00:00:00', 'de', 'deck')`).run();
  await db.prepare(`INSERT INTO words(id, lemma, pos, level, level_src, gloss_status, seq, created_at, lang, source) VALUES ('w0002', 'Behörde', 'other', 'B2', 'mine', 'mine', 2, '2026-11-01 00:00:00', 'en', 'csv')`).run();
  await db.prepare(`INSERT INTO words(id, lemma, pos, level, level_src, gloss_status, seq, created_at, lang, source) VALUES ('w0003', 'perk', 'other', 'B2', 'mine', 'mine', 3, '2026-11-01 00:00:00', 'en', 'csv')`).run();
  for (const id of ['w0001', 'w0002', 'w0003']) await db.prepare(`INSERT INTO cards(word_id, state, due, reps) VALUES (?, 2, '2026-11-10T00:00:00.000Z', 3)`).bind(id).run();
  const art = (n, role) => ({ source: 'kbs', ext_id: String(n), url: `https://k/${n}`, title: `A${n}`, category: 'Wirtschaft', published_at: day + 'T01:00:00Z', day, role, body: 'x', words: 130, score: 1, lesson: LESSON });
  await call(db, 'POST', '/api/admin/articles', { items: [art(1, 'main'), art(2, 'extra')] });
  const a = (await call(db, 'GET', '/api/articles/today')).body;
  await call(db, 'POST', '/api/expressions', { article_id: a.article.id, items: [{ base: 'auf etwas hinweisen', meaning_ko: '~을 가리키다' }] });
  // 독일어 3 + 영어 1 채점(영어는 w0003) — 기록은 영어 쪽 장 수만 영어로
  const ins = db.prepare(`INSERT INTO reviews(word_id, rating, reviewed_at, session_id, undone) VALUES (?, ?, ?, 's', 0)`);
  for (const [id, r, k] of [['w0001', 3, 0], ['w0001', 1, 1], ['w0001', 3, 2], ['w0003', 3, 3]]) await ins.bind(id, r, new Date(now - k * 1000).toISOString()).run();

  const out = {};
  const g = async (p) => (await call(db, 'GET', p)).body;
  out.deToday = { title: (await g('/api/articles/today')).article?.title, more: (await g('/api/articles/today')).more_left };
  out.enToday = await g('/api/articles/today?lang=en');
  out.deList = (await g('/api/articles')).items.length;
  out.enList = (await g('/api/articles?lang=en')).items;
  out.enMore = (await call(db, 'POST', '/api/articles/more?lang=en')).body;
  out.deExpr = (await g('/api/expressions')).items.map((x) => x.base);
  out.enExpr = (await g('/api/expressions?lang=en')).items;
  out.deDue = (await g('/api/expressions/due?limit=5')).items.length;
  out.enDue = (await g('/api/expressions/due?limit=5&lang=en')).items;
  out.deWordArt = (await g('/api/word/w0001/articles')).items.length;
  out.enWordArt = (await g('/api/word/w0002/articles')).items;
  const rd = await g('/api/stats/records');
  const re = await g('/api/stats/records?lang=en');
  out.rec = { de: rd.week, en: re.week, deMonth: rd.month.days.reduce((s, x) => s + x.count, 0), enMonth: re.month.days.reduce((s, x) => s + x.count, 0) };
  out.progress = { de: rd.progress, en: re.progress };
  return out;
}

test('영어 쪽: 기사 · 표현은 비고, 기록은 언어별 장 수, 독일어는 그대로', async () => {
  const a = await run(fakeD1());
  const b = await run(await pgDb());
  assert.deepEqual(a, b);
  // 독일어는 예전 그대로
  assert.deepEqual(a.deToday, { title: 'A1', more: 1 });
  assert.equal(a.deList, 1);
  assert.deepEqual(a.deExpr, ['auf etwas hinweisen']);
  assert.equal(a.deDue, 0, '판 4 과제 16: 표현 복습은 오늘 카드에 섞여 와 옛 길은 빈 목록');
  assert.equal(a.deWordArt, 2, "두 기사 모두");
  // 영어에는 독일어 기사 · 표현이 하나도 안 나온다
  assert.deepEqual(a.enToday, { day: a.enToday.day, article: null, is_today: false, more_left: 0 });
  assert.deepEqual(a.enList, []);
  assert.deepEqual(a.enMore, { article: null, reason: 'none' });
  assert.deepEqual(a.enExpr, []);
  assert.deepEqual(a.enDue, []);
  assert.deepEqual(a.enWordArt, [], '철자가 같은 영어 단어에 독일어 기사 문장을 안 붙인다');
  // 기록: 공부한 날은 두 언어 합(이어 공부한 날), 장 수 · 정답은 언어별
  assert.deepEqual(a.rec.de, { days: 1, reviews: 3, correct: 2 });
  assert.deepEqual(a.rec.en, { days: 1, reviews: 1, correct: 1 });
  assert.equal(a.rec.deMonth, 3);
  assert.equal(a.rec.enMonth, 1);
  assert.deepEqual(a.progress.en.B2, { learned: 2, total: 2 });
  assert.deepEqual(a.progress.de.B1, { learned: 1, total: 1 });
});
