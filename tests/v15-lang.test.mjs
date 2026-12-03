// v15 1단계 「언어 틀」: 단어마다 언어(de/en), 언어별 오늘 몫과 day_plans 열쇠, 독일어 전용 조회, 알림 문구 불변.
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
const { buildToday, loadSettings, planKey } = await import('../worker/deck.ts');
const { insertWords, imageWords, wordKeys, wordsExport, partsQueue, reviewQueue } = await import('../worker/words.ts');
const { practiceItems } = await import('../worker/practice.ts');
const { runMorning } = await import('../worker/notify.ts');
const { morningPayload, eveningPayload } = await import('../worker/discord.ts');
const { studyDay } = await import('../worker/time.ts');

const NOW = new Date('2026-12-03T03:00:00Z');
const env = (db) => ({ DB: db, IMG: { get: async () => null, put: async () => undefined }, API_TOKEN: 't', APP_URL: 'https://x.test', SCHED: { idFromName: () => 'x', get: () => ({ ensure: async () => ({}), later: async () => ({ ok: true }) }) } });
async function call(db, method, path, body) {
  const init = { method, headers: { authorization: 'Bearer t', 'content-type': 'application/json' } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await worker.fetch(new Request('https://x.test' + path, init), env(db), { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}

/** 독일어 새 단어 3개 + 영어 새 단어 3개(하나는 독일어와 같은 철자·품사) */
function seed() {
  const db = fakeD1();
  addWord(db, { id: 'w0001', lemma: 'Haus', seq: 1, image_status: 'ok' });
  addWord(db, { id: 'w0002', lemma: 'Garten', seq: 2 });
  addWord(db, { id: 'w0003', lemma: 'Fenstertürrahmen', seq: 3 });
  addWord(db, { id: 'w0004', lemma: 'Haus', seq: 4, lang: 'en', source: 'mine' }); // 같은 철자·같은 품사, 다른 언어
  addWord(db, { id: 'w0005', lemma: 'thorough', seq: 5, lang: 'en', source: 'mine', pos: 'adj', image_status: 'none' });
  addWord(db, { id: 'w0006', lemma: 'deadline', seq: 6, lang: 'en', source: 'mine' });
  return db;
}

test('마이그레이션: 같은 철자·품사라도 언어가 다르면 둘 다 들어가고, 같은 언어면 막는다', () => {
  const db = seed();
  const n = db.raw.prepare("SELECT count(*) AS n FROM words WHERE lemma = 'Haus'").get().n;
  assert.equal(n, 2);
  assert.throws(() => addWord(db, { id: 'w0099', lemma: 'Haus', seq: 9, lang: 'en' }), /UNIQUE/i);
  assert.throws(() => addWord(db, { id: 'w0098', lemma: 'Haus', seq: 9 }), /UNIQUE/i);
  const idx = db.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'words_%lemma_pos'").all().map((r) => r.name);
  assert.deepEqual(idx, ['words_lang_lemma_pos']);
  // 옛 Worker 가 칸을 모르고 넣어도 독일어, 기본 덱으로 채워진다
  db.raw.prepare("INSERT INTO words(id, lemma, pos, level, level_src, seq) VALUES ('w0100', 'Alt', 'noun', 'B1', 'goethe', 100)").run();
  assert.deepEqual({ ...db.raw.prepare("SELECT lang, source FROM words WHERE id = 'w0100'").get() }, { lang: 'de', source: 'deck' });
});

test('insertWords: lang 을 같이 보고 중복을 건너뛴다(기본 de)', async () => {
  const db = seed();
  const row = (extra) => ({ lemma: 'Haus', pos: 'noun', level: 'B1', level_src: 'mine', ...extra });
  assert.equal((await insertWords(db, [row({})])).inserted, 0); // 독일어 Haus 는 이미 있음
  assert.equal((await insertWords(db, [row({ lang: 'en', source: 'mine' })])).inserted, 0); // 영어 Haus 도 이미 있음
  assert.equal((await insertWords(db, [row({ lemma: 'also', lang: 'en', source: 'csv' })])).inserted, 1);
  assert.equal((await insertWords(db, [row({ lemma: 'also' })])).inserted, 1); // 같은 철자, 독일어 쪽은 새로
  await assert.rejects(() => insertWords(db, [row({ lang: 'fr' })]), /lang/);
  const got = db.raw.prepare("SELECT lang, source FROM words WHERE lemma = 'also' ORDER BY lang").all().map((r) => ({ ...r }));
  assert.deepEqual(got, [{ lang: 'de', source: 'deck' }, { lang: 'en', source: 'csv' }]);
});

test('day_plans 열쇠: 독일어는 날짜 그대로, 영어는 날짜:en, 서로 안 섞인다', async () => {
  const db = seed();
  const day = studyDay(NOW);
  assert.equal(planKey(day), day);
  assert.equal(planKey(day, 'en'), `${day}:en`);
  const de = await buildToday(db, await loadSettings(db), NOW);
  const en = await buildToday(db, await loadSettings(db, 'en'), NOW, 'en');
  assert.deepEqual(de.fresh.map((i) => i.word.id).sort(), ['w0001', 'w0002', 'w0003']);
  assert.deepEqual(en.fresh.map((i) => i.word.id).sort(), ['w0004', 'w0005', 'w0006']);
  assert.ok(de.fresh.every((i) => i.word.lang === 'de') && en.fresh.every((i) => i.word.lang === 'en'));
  const keys = db.raw.prepare('SELECT day FROM day_plans ORDER BY day').all().map((r) => r.day);
  assert.deepEqual(keys, [day, `${day}:en`]);
});

test('영어 하루 새 단어 수는 en.new_per_day 키(기본 5), 독일어 키는 그대로', async () => {
  const db = seed();
  assert.equal((await loadSettings(db, 'en')).new_per_day, 5);
  const r = await call(db, 'PUT', '/api/settings?lang=en', { new_per_day: 2 });
  assert.equal(r.status, 200);
  assert.equal(r.body.new_per_day, 2);
  const keys = db.raw.prepare('SELECT key, value FROM settings ORDER BY key').all().map((x) => `${x.key}=${x.value}`);
  assert.ok(keys.includes('en.new_per_day=2'));
  assert.ok(!keys.includes('new_per_day=2'));
  assert.equal((await loadSettings(db)).new_per_day, 5); // 독일어는 그대로
  const t = await call(db, 'GET', '/api/today?lang=en');
  assert.equal(t.body.fresh.length, 2);
});

test('lang 거르기: 영어 단어가 독일어 오늘 몫, 목록, 연습, 매일 작업 후보에 안 섞인다', async () => {
  const db = seed();
  // 영어 단어를 배운 카드로 하나 만든다(연습 후보)
  addWord(db, { id: 'w0007', lemma: 'reluctant', seq: 7, lang: 'en', source: 'mine', state: 2, due: '2026-12-02T00:00:00.000Z', introduced_at: '2026-12-01T00:00:00.000Z', gloss_ko: '내키지 않는', scene_en: 's', example_de: 'x', image_status: 'ok' });
  const ids = (b) => b.items.map((i) => i.word.id);
  const deToday = await call(db, 'GET', '/api/today');
  assert.ok([...deToday.body.due, ...deToday.body.fresh].every((i) => i.word.lang === 'de'));
  const enToday = await call(db, 'GET', '/api/today?lang=en');
  assert.deepEqual(enToday.body.due.map((i) => i.word.id), ['w0007']);
  const wDe = await call(db, 'GET', '/api/words?size=50');
  assert.deepEqual(ids(wDe.body).sort(), ['w0001', 'w0002', 'w0003']);
  assert.equal(wDe.body.total, 3);
  const wEn = await call(db, 'GET', '/api/words?size=50&lang=en');
  assert.deepEqual(ids(wEn.body).sort(), ['w0004', 'w0005', 'w0006', 'w0007']);
  assert.deepEqual(ids((await call(db, 'GET', '/api/words?lang=en&q=thorough')).body), ['w0005']);
  assert.deepEqual(ids((await call(db, 'GET', '/api/words?q=thorough')).body), []);
  // 연습·드릴
  const pEn = await practiceItems(db, await loadSettings(db), 'all', 10, NOW, 'en');
  assert.deepEqual(pEn.items.map((i) => i.word.id), ['w0007']);
  assert.ok(pEn.pool.every((p) => ['w0007', 'w0004', 'w0005', 'w0006'].includes(p.id)));
  const pDe = await practiceItems(db, await loadSettings(db), 'all', 10, NOW);
  assert.deepEqual(pDe.items, []);
  assert.ok(pDe.pool.every((p) => ['w0001', 'w0002', 'w0003'].includes(p.id)), '독일어 보기 재료에 영어 단어가 없다');
  assert.deepEqual((await call(db, 'GET', '/api/drill?scope=all&n=10')).body.items, []);
  assert.deepEqual(ids((await call(db, 'GET', '/api/drill?scope=all&n=10&lang=en')).body), ['w0007']);
  assert.equal((await call(db, 'GET', '/api/artikel?n=10')).body.items.every((i) => i.word.lang === 'de'), true);
  // 통계(단어 수는 언어별), 모르는 lang 값은 독일어
  assert.equal((await call(db, 'GET', '/api/stats')).body.total_words, 3);
  assert.equal((await call(db, 'GET', '/api/stats?lang=en')).body.total_words, 4);
  assert.equal((await call(db, 'GET', '/api/stats?lang=xx')).body.total_words, 3);
  // 매일 작업 후보(독일어만)
  assert.deepEqual((await imageWords(db)).items.map((r) => r.id), ['w0001']);
  assert.ok((await wordKeys(db)).items.every((r) => ['w0001', 'w0002', 'w0003'].includes(r.id)));
  assert.equal((await wordsExport(db)).total, 3);
  assert.deepEqual((await partsQueue(db, 50)).items.map((r) => r.id), ['w0003']);
  assert.ok((await reviewQueue(db, 50, NOW)).every((r) => ['w0001', 'w0002', 'w0003'].includes(r.id)));
  const rw = await call(db, 'GET', '/api/admin/runway?text=50&image=50');
  assert.ok(rw.body.need_text.every((r) => /^w000[123]$/.test(r.id)));
  assert.ok(rw.body.need_image.every((r) => /^w000[123]$/.test(r.id)));
  const ex = await call(db, 'GET', '/api/admin/examples');
  assert.ok(ex.body.items.every((r) => /^w000[123]$/.test(r.id)), '예문 속 낱말 찾기 후보에 영어 단어가 없다');
  // 영어 단어에는 그림을 올릴 수 없다
  assert.equal((await call(db, 'PUT', '/api/admin/image/w0005?status=failed')).status, 404);
});

test('알림: 영어 카드가 없으면 지금 문구와 완전히 같고, 있으면 영어 줄만 덧붙는다', async () => {
  const items = [{ word: { id: 'w1', lemma: 'Haus', gender: 'das', gloss_ko: '집', image: false }, card: {} }];
  const base = morningPayload({ day: '2026-12-03', items, total: 1, appUrl: 'https://x.test', imageUrl: null });
  assert.deepEqual(morningPayload({ day: '2026-12-03', items, total: 1, appUrl: 'https://x.test', imageUrl: null, en: 0 }), base);
  const withEn = morningPayload({ day: '2026-12-03', items, total: 1, appUrl: 'https://x.test', imageUrl: null, en: 4 });
  assert.match(JSON.stringify(withEn), /영어 카드 4장/);
  assert.equal(JSON.stringify(withEn).replace('\\n영어 카드 4장', ''), JSON.stringify(base));
  const ev = eveningPayload({ remaining: 3, minutes: 1, appUrl: 'https://x.test' });
  assert.deepEqual(eveningPayload({ remaining: 3, minutes: 1, appUrl: 'https://x.test', en: 0 }), ev);
  assert.match(JSON.stringify(eveningPayload({ remaining: 3, minutes: 1, appUrl: 'https://x.test', en: 2 })), /영어 카드 2장/);

  // 실제 길(runMorning · runEvening): 영어 단어가 없으면 영어 줄도 day_plans 영어 줄도 없다
  const noEn = fakeD1();
  addWord(noEn, { id: 'w0001', lemma: 'Haus', seq: 1, gloss_ko: '집', example_de: 'Das Haus ist groß.', example_ko: '집은 크다.' });
  const noRun = await runMorning(env(noEn), NOW);
  assert.ok(!('skipped' in noRun), JSON.stringify(noRun)); // 채널이 없어 failed 여도 글은 남는다
  const payloadOf = (db) => db.raw.prepare("SELECT payload_json FROM notifications WHERE kind = 'morning'").get().payload_json;
  assert.doesNotMatch(payloadOf(noEn), /영어/);
  assert.equal(noEn.raw.prepare("SELECT count(*) AS n FROM day_plans WHERE day LIKE '%:en'").get().n, 0);

  const withEnglish = fakeD1();
  addWord(withEnglish, { id: 'w0001', lemma: 'Haus', seq: 1, gloss_ko: '집', example_de: 'Das Haus ist groß.', example_ko: '집은 크다.' });
  addWord(withEnglish, { id: 'w0002', lemma: 'deadline', seq: 2, lang: 'en', source: 'mine' });
  addWord(withEnglish, { id: 'w0003', lemma: 'thorough', seq: 3, lang: 'en', source: 'mine' });
  const run = await runMorning(env(withEnglish), NOW);
  assert.ok(!('skipped' in run), JSON.stringify(run));
  assert.match(payloadOf(withEnglish), /영어 카드 2장/);
  // 영어 줄을 뺀 나머지는 영어 단어가 없을 때와 같다(알림 번호 n 만 다를 수 있어 글만 비교)
  assert.equal(payloadOf(withEnglish).replace('\\n영어 카드 2장', '').replace(/n=\d+/g, ''), payloadOf(noEn).replace(/n=\d+/g, ''));
});
