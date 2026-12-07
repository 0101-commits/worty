// 영어도 독일어와 같은 기능(12-07, 읽기, 그림, 사전, 문법 빼고): 영어 단어 넣기(바로 카드), 영어 레벨, 영어 점검과 빈 칸 채우기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { fakeD1, addWord } from './d1.mjs';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }', shortCircuit: true };
  return next(spec, ctx);
}`));
crypto.subtle.timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));
const { default: worker } = await import('../worker/index.ts');
const { buildToday, loadSettings } = await import('../worker/deck.ts');
const { addEnglish, enFillWords, reviewQueue, listRequests } = await import('../worker/words.ts');
const { parseFill, cefr3 } = await import('../worker/fill.ts');
const lib = await import('../scripts/words/lib.mjs');

const NOW = new Date('2026-12-07T03:00:00Z');
const env = (db, extra = {}) => ({ DB: db, IMG: { get: async () => null, put: async () => undefined }, API_TOKEN: 't', APP_URL: 'https://x.test', SCHED: { idFromName: () => 'x', get: () => ({ ensure: async () => ({}), later: async () => ({ ok: true }) }) }, ...extra });
async function call(db, method, path, body) {
  const init = { method, headers: { authorization: 'Bearer t', 'content-type': 'application/json' } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await worker.fetch(new Request('https://x.test' + path, init), env(db), { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}
const row = (db, id) => db.raw.prepare('SELECT * FROM words WHERE id = ?').get(id);

function seed() {
  const db = fakeD1();
  addWord(db, { id: 'w0001', lemma: 'Haus', seq: 1 });
  // 모카에서 옮긴 영어 단어처럼: source csv, pinned 1, 레벨 자리표시 B2(level_src mine)
  addWord(db, { id: 'w0002', lemma: 'deadline', seq: 2, lang: 'en', source: 'csv', pinned: 1, level: 'B2', level_src: 'mine', example_de: 'The deadline is Friday.' });
  addWord(db, { id: 'w0003', lemma: 'perk', seq: 3, lang: 'en', source: 'csv', pinned: 1, level: 'C1', level_src: 'ai', example_de: 'A nice perk.', example_ko: '좋은 혜택이에요.' });
  addWord(db, { id: 'w0004', lemma: 'ubiquitous', seq: 4, lang: 'en', source: 'csv', pinned: 1, level: 'C1', level_src: 'ai', example_de: 'Phones are ubiquitous.', example_ko: '폰은 어디에나 있어요.' });
  return db;
}

test('영어 넣기: 뜻을 쓰면 바로 카드(맨 앞, 내 단어), 대기열에는 안 남는다', async () => {
  const db = seed();
  const r = await call(db, 'POST', '/api/requests?lang=en', { text: ' resilience ', meaning: '회복력', memo: '기사에서', url: 'https://example.com/a' });
  assert.equal(r.status, 200);
  assert.equal(r.body.status, 'added');
  const w = row(db, r.body.word_id);
  assert.equal(w.lang, 'en');
  assert.equal(w.lemma, 'resilience');
  assert.equal(w.pos, 'other');
  assert.equal(w.source, 'mine');
  assert.equal(w.pinned, 1);
  assert.equal(w.gloss_ko, '회복력');
  assert.equal(w.gloss_status, 'mine', '내가 쓴 뜻은 점검이 안 덮는다');
  assert.equal(w.level_src, 'mine', 'AI 열쇠가 없으면 레벨은 새벽 en-fill 이 매긴다');
  assert.equal(w.memo, '기사에서');
  assert.ok(db.raw.prepare('SELECT 1 FROM cards WHERE word_id = ?').get(w.id), '카드도 같이');
  // 새벽 news.mjs 가 읽는 대기열(독일어 카드 만들기)에 없다
  assert.deepEqual(await listRequests(db, 'queued', 50), []);
  // 앱 목록은 언어별
  const en = await call(db, 'GET', '/api/requests?lang=en');
  assert.deepEqual(en.body.items.map((x) => [x.text, x.status, x.lemma]), [['resilience', 'added', 'resilience']]);
  assert.deepEqual((await call(db, 'GET', '/api/requests')).body.items, []);
  // 표현은 phrase
  const p = await call(db, 'POST', '/api/requests?lang=en', { text: 'take off', meaning: '이륙하다' });
  assert.equal(row(db, p.body.word_id).pos, 'phrase');
});

test('영어 넣기: 같은 표제어(대소문자 무시)면 새로 안 만들고 맨 앞으로 · 뜻이 없고 AI 도 없으면 400', async () => {
  const db = seed();
  db.raw.prepare('UPDATE words SET pinned = 0 WHERE id = ?').run('w0002');
  const r = await call(db, 'POST', '/api/requests?lang=en', { text: 'Deadline' });
  assert.equal(r.body.status, 'exists');
  assert.equal(r.body.word_id, 'w0002');
  assert.equal(row(db, 'w0002').pinned, 1);
  assert.equal(row(db, 'w0002').source, 'mine', '다시 넣은 모카 단어는 레벨과 상관없이 나온다');
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM words WHERE lang = 'en'").get().n, 3);
  const bad = await call(db, 'POST', '/api/requests?lang=en', { text: 'serendipity' });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'meaning_required');
  // 독일어 넣기는 예전처럼 대기열
  const de = await call(db, 'POST', '/api/requests', { text: 'Ermittlung' });
  assert.equal(de.body.status, undefined);
  assert.equal((await listRequests(db, 'queued', 50)).length, 1);
});

test('영어 넣기: AI 가 있으면 빈 뜻, 예문, 번역, 레벨을 채우고 AI 가 실패해도 뜻이 있으면 넣는다', async () => {
  const db = seed();
  const ai = async (t) => ({ meaning: '우연한 발견', example: `What ${t}!`, example_ko: '정말 우연이에요!', memo: '', level: 'C1' });
  const a = await addEnglish(db, { text: 'serendipity' }, ai, NOW);
  const w = row(db, a.word_id);
  assert.deepEqual([w.gloss_ko, w.gloss_status, w.level, w.level_src, w.example_de, w.example_ko, w.example_src], ['우연한 발견', 'generated', 'C1', 'ai', 'What serendipity!', '정말 우연이에요!', 'ai']);
  const b = await addEnglish(db, { text: 'brittle', meaning: '부서지기 쉬운' }, async () => { throw new Error('ai_failed'); }, NOW);
  assert.equal(row(db, b.word_id).gloss_ko, '부서지기 쉬운');
  assert.equal(row(db, b.word_id).level_src, 'mine');
  await assert.rejects(addEnglish(db, { text: 'quixotic' }, async () => { throw new Error('ai_busy'); }, NOW), /ai_busy/);
});

test('영어 찾기(단어 추가의 「단어장에 있어요」): 표제어 그대로, 대소문자 무시, 독일어와 안 섞임', async () => {
  const db = seed();
  assert.deepEqual((await call(db, 'GET', '/api/lookup?form=DEADLINE&lang=en')).body.items.map((x) => x.id), ['w0002']);
  assert.deepEqual((await call(db, 'GET', '/api/lookup?form=Haus&lang=en')).body.items, []);
  assert.deepEqual((await call(db, 'GET', '/api/lookup?form=deadline')).body.items, []);
});

test('영어 레벨: en.level 키(기본 C1 = 전부), 모카 단어는 레벨을 따르고 여기서 넣은 단어는 레벨과 상관없이', async () => {
  const db = seed();
  assert.equal((await loadSettings(db, 'en')).level, 'C1');
  assert.equal((await loadSettings(db)).level, 'B1');
  const put = await call(db, 'PUT', '/api/settings?lang=en', { level: 'B2' });
  assert.equal(put.status, 200);
  assert.equal((await loadSettings(db, 'en')).level, 'B2');
  assert.equal((await loadSettings(db)).level, 'B1', '독일어 레벨은 그대로');
  await call(db, 'POST', '/api/requests?lang=en', { text: 'zeitgeist', meaning: '시대정신' }); // source mine, 레벨 B2 자리표시
  db.raw.prepare("UPDATE words SET level = 'C1' WHERE lemma = 'zeitgeist'").run();
  const s = await loadSettings(db, 'en');
  const t = await buildToday(db, { ...s, new_per_day: 10 }, NOW, 'en');
  const fresh = t.fresh.map((i) => i.word.lemma).sort();
  assert.deepEqual(fresh, ['deadline', 'zeitgeist'], 'C1 모카 단어(perk, ubiquitous)는 빠지고 내가 넣은 C1 단어는 들어온다');
  // 연습 보기 재료도 영어 레벨을 따른다(독일어 레벨 B1 이어도 영어 B2 단어가 나온다)
  db.raw.prepare("UPDATE words SET gloss_ko = '마감' WHERE id = 'w0002'").run();
  const pr = await call(db, 'GET', '/api/practice?scope=all&n=10&lang=en');
  assert.equal(pr.status, 200);
  assert.ok(pr.body.pool.some((x) => x.id === 'w0002'), 'B2 영어 단어가 보기 재료에 있다');
});

test('영어 빈 칸 채우기 목록과 점검 대기열(언어별)', async () => {
  const db = seed();
  const items = (await enFillWords(db, 50)).items;
  assert.deepEqual(items.map((x) => x.id), ['w0002'], '레벨 안 매김 또는 번역 없음만');
  const q = await reviewQueue(db, 50, NOW, 'en');
  assert.ok(q.length && q.every((x) => x.lang === 'en'));
  assert.ok((await reviewQueue(db, 50, NOW)).every((x) => x.id === 'w0001'));
  const r = await call(db, 'GET', '/api/admin/review-queue?lang=en&limit=5');
  assert.ok(r.body.items.every((x) => x.lang === 'en'));
  assert.deepEqual((await call(db, 'GET', '/api/admin/en-fill?limit=5')).body.items.map((x) => x.id), ['w0002']);
  // 관리 길로 레벨 출처 ai 를 적을 수 있다(모르는 값은 400)
  assert.equal((await call(db, 'POST', '/api/admin/words', { items: [{ id: 'w0002', level: 'B1', level_src: 'ai', example_ko: '마감은 금요일이에요.' }] })).status, 200);
  assert.deepEqual((await enFillWords(db, 50)).items, []);
  assert.equal((await call(db, 'POST', '/api/admin/words', { items: [{ id: 'w0002', level_src: 'xx' }] })).status, 400);
  // 예문 속 낱말 후보(hits.mjs): 언어별
  assert.deepEqual((await call(db, 'GET', '/api/admin/examples?lang=en')).body.items.map((x) => x.id).sort(), ['w0002', 'w0003', 'w0004']);
  assert.deepEqual((await call(db, 'GET', '/api/admin/examples')).body.items, []);
  assert.match(lib.hitsPrompt([{ id: 'a', lemma: 'rise', example_de: 'Prices rose.' }], 'en'), /English example sentence/);
});

test('fill: 영어 레벨은 CEFR 6단 → 3단, 독일어 답에는 level 이 없다', () => {
  assert.deepEqual([cefr3('a2'), cefr3('B1'), cefr3('B2'), cefr3('C2'), cefr3('x')], ['B1', 'B1', 'B2', 'C1', null]);
  const j = (o) => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(o) }] } }] });
  assert.equal(parseFill(j({ meaning: '뜻', example: 'e', example_ko: 'k', memo: '', level: 'C2' })).level, 'C1');
  assert.equal(parseFill(j({ meaning: '뜻', example: 'e', example_ko: 'k', memo: '' })).level, undefined);
});

test('lib 영어: 예문 속 표제어, 빈 칸만 채우기, 점검 답 옮기기, 내가 넣은 예문 보호', () => {
  assert.equal(lib.enHasWord('She was reluctantly agreeing.', 'reluctant'), true);
  assert.equal(lib.enHasWord('Prices are rising.', 'rise'), true);
  assert.equal(lib.enHasWord('He left.', 'arrive'), false);
  assert.equal(lib.enHasWord('Let me put it in a nutshell.', '(put s.th) in a nutshell'), true);
  const items = [
    { id: 'a', lemma: 'deadline', gloss_ko: '마감', example_de: 'The deadline is Friday.', example_ko: null, level_src: 'mine' },
    { id: 'b', lemma: 'perk', gloss_ko: null, example_de: null, example_ko: null, level_src: 'ai' },
  ];
  const prompt = lib.enFillPrompt(items);
  assert.match(prompt, /"need":\["example_ko","level"\]/);
  assert.match(prompt, /"need":\["gloss_ko","example","example_ko"\]/);
  const got = lib.acceptEnFill([
    { id: 'a', example_ko: '마감은 금요일이에요.', level: 'A2', gloss_ko: '덮으면 안 됨', example: 'x' },
    { id: 'b', gloss_ko: '특전', example: 'A perk of the job.', example_ko: '일의 특전이에요.', level: 'B2' },
    { id: 'zz', gloss_ko: '모르는 id' },
  ], items);
  assert.deepEqual(got, [
    { id: 'a', example_ko: '마감은 금요일이에요.', level: 'B1', level_src: 'ai' },
    { id: 'b', gloss_ko: '특전', example_de: 'A perk of the job.', example_ko: '일의 특전이에요.', example_src: 'ai' },
  ]);
  // 점검 답의 example → example_de
  const v = lib.acceptVerdictsEn([{ id: 'a', ok: false, fix: { example: 'New deadline.', example_ko: '새 마감이에요.' }, why: 'x' }], ['a']);
  assert.equal(v.get('a').fix.example_de, 'New deadline.');
  // 내가 넣은 예문(모카)은 안 바꾸고 「확인 필요」, AI 예문은 바꾼다 · 레벨은 en-fill 몫
  const w = { id: 'a', lang: 'en', lemma: 'deadline', gloss_ko: '마감', gloss_status: 'mine', example_de: 'The deadline is Friday.', example_ko: '마감은 금요일.', example_src: null, level: 'B2', level_src: 'ai' };
  const d1 = lib.decide(w, lib.factsForEn(w), v.get('a'));
  assert.deepEqual(d1.patch, {});
  assert.match(d1.changes[0].why, /내가 넣은 예문/);
  const d2 = lib.decide({ ...w, example_src: 'ai' }, lib.factsForEn(w), v.get('a'));
  assert.equal(d2.patch.example_de, 'New deadline.');
  const d3 = lib.decide(w, lib.factsForEn(w), { ok: false, fix: { level: 'C1' }, why: 'x' });
  assert.deepEqual(d3.patch, {});
});
