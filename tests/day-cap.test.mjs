// 개편 1단계(2026-12-23): 하루 30장 상한, 빠른 확인, 짧은 공부, 쉬고 온 날의 분 수
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1, addWord, lem } from './d1.mjs';
import { DAY_CAP, QUICK_R, buildToday, loadSettings, pickDue, secPerCard } from '../worker/deck.ts';
import { retrievability } from '../worker/fsrs.ts';
import { planStep } from '../src/session.ts';

const DAY = 86_400_000;
const set = async (db, lang) => ({ ...(await loadSettings(db, lang)), new_per_day: 3 });
/** 오늘 받은 카드를 모두 맞힌 것으로: 다음 볼 때는 한 달 뒤 */
function gradeAll(db, items, at) {
  for (const it of items) {
    db.raw.prepare('UPDATE cards SET state = 2, due = ?, last_review = ?, stability = 40, introduced_at = coalesce(introduced_at, ?) WHERE word_id = ?')
      .run(new Date(at.getTime() + 30 * DAY).toISOString(), at.toISOString(), at.toISOString(), it.word.id);
    db.raw.prepare('INSERT INTO reviews(word_id, rating, reviewed_at) VALUES (?, 3, ?)').run(it.word.id, at.toISOString());
  }
}

test('쉬고 돌아온 날과 이튿날: 243장이 밀려도 날마다 30장(12-08 → 12-09 사례)', async () => {
  const db = fakeD1();
  for (let i = 1; i <= 6; i++) addWord(db, { id: `n${i}`, lemma: lem(i), seq: i });
  const start = new Date('2027-01-04T03:00:00Z');
  for (let i = 1; i <= 243; i++) {
    addWord(db, { id: `r${i}`, lemma: `Alt${i}`, seq: 100 + i, state: 2, due: '2026-12-20T00:00:00.000Z', introduced_at: '2026-10-20T00:00:00.000Z' });
    // 셋 중 둘은 아직 기억하는 카드(안정도 큼)
    db.raw.prepare('UPDATE cards SET last_review = ?, stability = ? WHERE word_id = ?').run('2026-12-08T03:00:00.000Z', i % 3 ? 60 : 4, `r${i}`);
  }
  db.raw.prepare("INSERT INTO reviews(word_id, rating, reviewed_at) VALUES ('r1', 3, '2026-12-08T03:00:00.000Z')").run();
  for (let d = 0; d < 8; d++) {
    const now = new Date(start.getTime() + d * DAY);
    const t = await buildToday(db, await set(db), now);
    assert.equal(t.plan.total, DAY_CAP, `${d + 1}일째`);
    assert.equal(t.fresh.length, 0, '밀린 동안 새 단어 0');
    // 절반만 하고 다시 받아도 하루 합은 그대로
    gradeAll(db, t.due.slice(0, 15), now);
    const half = await buildToday(db, await set(db), new Date(now.getTime() + 60_000));
    assert.deepEqual([half.plan.done, half.due.length], [15, 15]);
    gradeAll(db, half.due, now);
    const end = await buildToday(db, await set(db), new Date(now.getTime() + 120_000));
    assert.deepEqual([end.due.length, end.fresh.length, end.plan.done], [0, 0, DAY_CAP], '끝낸 뒤 다시 차지 않는다');
  }
});

test('빠른 확인: 밀린 날만, 셋 중 하나, 기억률 0.8 이상인 복습 카드에만', async () => {
  const now = new Date('2027-01-04T03:00:00Z');
  const db = fakeD1();
  for (let i = 1; i <= 90; i++) {
    addWord(db, { id: `r${i}`, lemma: `Alt${i}`, seq: i, state: 2, due: '2026-12-20T00:00:00.000Z', introduced_at: '2026-10-20T00:00:00.000Z' });
    db.raw.prepare('UPDATE cards SET last_review = ?, stability = ? WHERE word_id = ?').run('2026-12-08T03:00:00.000Z', i % 2 ? 60 : 4, `r${i}`);
  }
  const t = await buildToday(db, await set(db), now);
  const quick = t.due.filter((it) => it.quick);
  assert.equal(quick.length, 10);
  for (const it of quick) assert.ok(retrievability(it.card, now) >= QUICK_R);
  assert.deepEqual(t.due.slice(0, 3).map((it) => !!it.quick), [false, false, true], '둘 건너 하나');
  db.raw.prepare("DELETE FROM cards WHERE CAST(substr(word_id, 2) AS INTEGER) > 30").run();
  assert.ok((await buildToday(db, await set(db), now)).due.every((it) => !it.quick), '안 밀린 날엔 없음');
});

test('pickDue: 한쪽이 모자라면 다른 쪽으로 채워 늘 room 장, 겹침 없음', () => {
  const mk = (lo, hi) => [...Array(lo)].map((_, i) => ({ it: `l${i}`, r: 0.3, quickOk: true })).concat([...Array(hi)].map((_, i) => ({ it: `h${i}`, r: 0.9, quickOk: true })));
  for (const [lo, hi] of [[100, 100], [5, 100], [100, 4], [0, 50], [50, 0]]) for (const room of [1, 2, 7, 30]) {
    const got = pickDue(mk(lo, hi), room);
    assert.equal(got.length, room, `${lo}/${hi}/${room}`);
    assert.equal(new Set(got.map((x) => x.it)).size, room);
    assert.ok(got.filter((x) => x.quick).length <= Math.round(room / 3));
  }
  assert.deepEqual(pickDue(mk(3, 3), 0), []);
  assert.deepEqual(pickDue(mk(3, 3), -2), []);
});

test('두 언어를 합쳐 30장: 영어를 10장 하면 독일어는 20장까지', async () => {
  const now = new Date('2027-01-04T03:00:00Z');
  const db = fakeD1();
  for (let i = 1; i <= 50; i++) {
    addWord(db, { id: `r${i}`, lemma: `Alt${i}`, seq: i, state: 2, due: '2026-12-20T00:00:00.000Z', introduced_at: '2026-10-20T00:00:00.000Z' });
    addWord(db, { id: `e${i}`, lemma: `word${i}`, seq: i, state: 2, due: '2026-12-20T00:00:00.000Z', introduced_at: '2026-10-20T00:00:00.000Z' });
  }
  db.raw.prepare("UPDATE words SET lang = 'en' WHERE id LIKE 'e%'").run();
  db.raw.prepare("UPDATE cards SET last_review = '2026-12-08T03:00:00.000Z', stability = 5").run();
  const en = await buildToday(db, await set(db, 'en'), now, 'en');
  gradeAll(db, en.due.slice(0, 10), now);
  assert.equal((await buildToday(db, await set(db), now)).due.length, 20);
  gradeAll(db, en.due.slice(10), now);
  const de = await buildToday(db, await set(db), now);
  assert.deepEqual([de.due.length, de.fresh.length, de.plan.total], [0, 0, 0]);
  assert.equal(de.plan.deferred, 50);
});

test('빠른 확인 카드는 간격이 길어도 뒤집기, 틀린 뒤에는 보통 단계로', () => {
  const card = { word_id: 'a', state: 2, due: '', stability: 40, difficulty: 5, elapsed_days: 0, scheduled_days: 40, learning_steps: 0, reps: 5, lapses: 0, last_review: '2026-12-01T00:00:00Z', introduced_at: '2026-10-01T00:00:00Z', suspended: 0 };
  const word = { id: 'a', lang: 'de', lemma: 'Turm', pos: 'noun', gender: 'der', gloss_ko: '탑', example_de: null, level: 'B1' };
  assert.equal(planStep([{ word, card }], 0, { pool: [] }).kind, 'artikel');
  assert.equal(planStep([{ word, card, quick: true }], 0, { pool: [] }).kind, 'flip');
  assert.notEqual(planStep([{ word, card: { ...card, state: 3 }, quick: true }], 0, { pool: [] }).intro, undefined);
});

test('장당 초: 14일 넘게 쉬었으면 마지막 채점 기록으로', async () => {
  const db = fakeD1();
  const t0 = Date.parse('2026-12-08T03:00:00Z');
  for (let i = 0; i < 30; i++) {
    addWord(db, { id: `r${i}`, lemma: `Alt${i}`, seq: i });
    db.raw.prepare('INSERT INTO reviews(word_id, rating, reviewed_at) VALUES (?, 3, ?)').run(`r${i}`, new Date(t0 + i * 13_000).toISOString());
  }
  assert.equal(await secPerCard(db, new Date('2026-12-09T03:00:00Z')), 12.6);
  assert.equal(await secPerCard(db, new Date('2027-01-04T03:00:00Z')), 12.6);
  assert.equal(await secPerCard(fakeD1(), new Date()), null);
});

test('밀린 카드가 300장을 넘어도 오늘 틀린 카드는 모두 남고 다른 카드로 차지 않는다', async () => {
  const now = new Date('2027-01-04T03:00:00Z');
  const db = fakeD1();
  for (let i = 1; i <= 320; i++) addWord(db, { id: `r${i}`, lemma: `Alt${i}`, seq: i, state: 2, due: '2026-12-20T00:00:00.000Z', introduced_at: '2026-10-20T00:00:00.000Z' });
  db.raw.prepare("UPDATE cards SET last_review = '2026-12-08T03:00:00.000Z', stability = 5").run();
  const first = (await buildToday(db, await set(db), now)).due.map((it) => it.word.id).sort();
  for (const id of first) {
    db.raw.prepare("UPDATE cards SET state = 3, due = '2027-01-04T03:10:00.000Z', last_review = ?, stability = 0.5 WHERE word_id = ?").run(now.toISOString(), id);
    db.raw.prepare('INSERT INTO reviews(word_id, rating, reviewed_at) VALUES (?, 1, ?)').run(id, now.toISOString());
  }
  const t = await buildToday(db, await set(db), new Date(now.getTime() + 60_000));
  assert.deepEqual(t.due.map((it) => it.word.id).sort(), first);
  assert.equal(t.plan.total, DAY_CAP);
});

test('다른 언어에서 더 받은 새 단어는 이 언어 상한을 줄이지 않는다', async () => {
  const now = new Date('2027-01-04T03:00:00Z');
  const db = fakeD1();
  for (let i = 1; i <= 50; i++) addWord(db, { id: `r${i}`, lemma: `Alt${i}`, seq: i, state: 2, due: '2026-12-20T00:00:00.000Z', introduced_at: '2026-10-20T00:00:00.000Z' });
  for (let i = 1; i <= 8; i++) addWord(db, { id: `e${i}`, lemma: `word${i}`, seq: i });
  db.raw.prepare("UPDATE words SET lang = 'en' WHERE id LIKE 'e%'").run();
  db.raw.prepare("INSERT INTO day_plans(day, fresh, extra, created_at) VALUES ('2027-01-04:en', ?, 5, '')").run(JSON.stringify([1, 2, 3, 4, 5, 6, 7, 8].map((i) => `e${i}`)));
  gradeAll(db, [1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ word: { id: `e${i}` } })), now);
  assert.equal((await buildToday(db, await set(db), now)).due.length, DAY_CAP - 3, '새 단어 8개 가운데 더 받은 5개는 뺀 3개만 센다');
});
