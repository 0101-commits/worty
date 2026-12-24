// 개편 4단계(2026-12-23): 기차 여행. 칸 이동 규칙, 도착한 날, 엽서 단어
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1, addWord } from './d1.mjs';
import { CITIES, TRIP_START, cardRange, cityAt, partsOf, tripOf } from '../shared/trip.ts';
import { loadCard, loadTrip } from '../worker/trip.ts';
import { addDays } from '../worker/time.ts';

const at = (day, h = 3) => new Date(`${day}T0${h}:00:00Z`);
let rid = 0;
const grade = (db, id, day, o = {}) =>
  db.raw.prepare('INSERT INTO reviews(word_id, rating, reviewed_at, session_id, undone) VALUES (?, ?, ?, ?, ?)').run(id, o.rating ?? 3, new Date(at(day).getTime() + ++rid * 1000).toISOString(), o.session ?? 's', o.undone ?? 0);
/** 배운 카드 n 장(다음 볼 때는 아주 뒤). 그림 있음 */
function words(db, n, o = {}) {
  for (let i = 1; i <= n; i++) {
    const id = (o.p ?? 'w') + i;
    addWord(db, { id, lemma: 'Wort' + id, seq: i + (o.seq ?? 0), state: 2, due: o.due ?? '2099-01-01T00:00:00.000Z', introduced_at: o.intro ?? '2026-11-01T00:00:00.000Z' });
    db.raw.prepare("UPDATE words SET image_status = 'ok', lang = ? WHERE id = ?").run(o.lang ?? 'de', id);
  }
}
const D = (n) => addDays(TRIP_START, n);

test('칸 이동: 10장마다 3분의 1, 많아야 한 칸, 몫을 끝낸 날은 한 칸, 쉰 날은 그대로', () => {
  assert.deepEqual([0, 9, 10, 19, 20, 29, 30, 90].map((n) => partsOf(n, false)), [0, 0, 1, 1, 2, 2, 3, 3]);
  assert.deepEqual([partsOf(12, true), partsOf(0, true)], [3, 0]);
  const t = tripOf([{ day: D(0), n: 30 }, { day: D(1), n: 10 }, { day: D(5), n: 12 }], new Set([D(5)]));
  assert.deepEqual([t.total, t.stop, t.steps, t.part], [7, 0, 2, 1]);
});

test('여섯 칸이면 도착, 남은 조각은 다음 구간으로, 열두 도시 뒤에는 처음으로', () => {
  const days = Array.from({ length: 7 }, (_, i) => ({ day: D(i), n: i === 0 ? 10 : 30 }));
  const t = tripOf(days, new Set());
  assert.deepEqual([t.stop, t.steps, t.part], [1, 0, 1]);
  assert.deepEqual(t.arrivals, [{ stop: 0, day: D(0) }, { stop: 1, day: D(6) }]);
  assert.equal(cityAt(1).name, '쾰른');
  assert.equal(cityAt(CITIES.length).k, CITIES[0].k);
  assert.equal(tripOf([{ day: D(-3), n: 30 }], new Set()).total, 0, '여행 전 공부는 칸으로 세지 않음');
  assert.deepEqual(cardRange(t.arrivals, 0, addDays), { from: null, to: D(-1) });
  assert.deepEqual(cardRange(t.arrivals, 1, addDays), { from: D(0), to: D(6) });
  assert.equal(cardRange(t.arrivals, 2, addDays), null);
});

test('서버: 같은 단어는 하루 한 번, 연습과 되돌린 채점은 빼고, 두 언어를 합친다', async () => {
  const db = fakeD1();
  words(db, 25, { due: '2026-12-01T00:00:00.000Z' });
  words(db, 5, { p: 'e', lang: 'en', seq: 100 });
  for (let i = 1; i <= 6; i++) { grade(db, 'w' + i, D(0)); grade(db, 'w' + i, D(0)); }
  for (let i = 1; i <= 4; i++) grade(db, 'e' + i, D(0));
  grade(db, 'w20', D(0), { session: 'practice' });
  grade(db, 'w21', D(0), { undone: 1 });
  const t = await loadTrip(db, at(D(0), 5));
  assert.deepEqual([t.today.n, t.today.parts, t.total], [10, 1, 1]);
  assert.deepEqual(t.week, [D(0)]);
});

test('서버: 독일어 몫이 남아 있으면 영어 한 장으로 한 칸을 가지 않는다', async () => {
  const db = fakeD1();
  words(db, 12, { due: '2026-12-01T00:00:00.000Z' });
  words(db, 1, { p: 'e', lang: 'en', seq: 100 });
  grade(db, 'e1', D(0));
  assert.deepEqual((await loadTrip(db, at(D(0), 5))).today, { n: 1, parts: 0 });
});

test('서버: 12장뿐인 날도 몫을 끝내면 한 칸이고, 이튿날에도 그 값이 남는다', async () => {
  const db = fakeD1();
  db.raw.prepare("INSERT INTO settings(key, value) VALUES ('new_per_day', '0') ON CONFLICT(key) DO UPDATE SET value = '0'").run();
  words(db, 12, { due: '2026-12-01T00:00:00.000Z' });
  for (let i = 1; i <= 11; i++) { grade(db, 'w' + i, D(1)); db.raw.prepare("UPDATE cards SET due = '2099-01-01T00:00:00.000Z' WHERE word_id = ?").run('w' + i); }
  assert.equal((await loadTrip(db, at(D(1), 5))).today.parts, 1, '한 장 남음');
  grade(db, 'w12', D(1));
  db.raw.prepare("UPDATE cards SET due = '2099-01-01T00:00:00.000Z' WHERE word_id = 'w12'").run();
  assert.equal((await loadTrip(db, at(D(1), 5))).today.parts, 3);
  db.raw.prepare("UPDATE cards SET due = '2026-12-01T00:00:00.000Z'").run();
  const next = await loadTrip(db, at(D(2), 5));
  assert.deepEqual([next.total, next.today.parts, next.steps], [3, 0, 1]);
});

test('엽서: 그 구간에서 맞힌 그림 있는 단어 여섯, 그 구간에 처음 배운 단어가 먼저', async () => {
  const db = fakeD1();
  words(db, 40);
  for (let d = 0; d < 6; d++) for (let i = 1; i <= 30; i++) grade(db, 'w' + i, D(d), { rating: i === 1 ? 1 : 3 });
  db.raw.prepare("UPDATE words SET image_status = 'none' WHERE id = 'w2'").run();
  db.raw.prepare('UPDATE cards SET introduced_at = ? WHERE word_id = ?').run(at(D(2)).toISOString(), 'w30');
  grade(db, 'w40', D(-2));
  const now = at(D(5), 5);
  assert.equal((await loadTrip(db, now)).stop, 1);
  const c = await loadCard(db, 1, now);
  assert.deepEqual([c.day, c.words.map((w) => w.id)], [D(5), ['w30', 'w3', 'w4', 'w5', 'w6', 'w7']]);
  assert.deepEqual((await loadCard(db, 0, now)).words.map((w) => w.id), ['w40']);
  await assert.rejects(loadCard(db, 2, now), /not_arrived/);
});

test('아침 제목: 이틀 이어 온 날에는 날짜 대신 남은 칸을 적고, 쉰 날 문구는 그대로', async () => {
  const { morningTitle } = await import('../shared/copy.ts');
  const p = { n: 24, md: '12/24', returning: false, seed: 1, trip: '쾰른까지 4칸' };
  assert.equal(morningTitle({ ...p, rest: 0 }), '오늘 카드 24장, 쾰른까지 4칸');
  assert.equal(morningTitle({ ...p, rest: 0, trip: undefined }), '오늘 카드 24장, 12/24');
  assert.ok(!morningTitle({ ...p, rest: 1 }).includes('쾰른'));
});
