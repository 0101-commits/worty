// 개편 2단계(2026-12-23): 기억 기간별 단어 수, 세 번 잊은 단어의 방법 바꾸기, 기사 속 배운 단어
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1, addWord } from './d1.mjs';
import { records } from '../worker/stats.ts';
import { knownInText } from '../worker/articles.ts';
import { clearMemo } from '../worker/memo.ts';
import { HARD_LAPSES } from '../shared/fsrs.ts';
import { isHard, planStep } from '../src/session.ts';
import { editDistance, lookalike } from '../src/practice.ts';

const get = async (db, lang = 'de') => (await records({ env: { DB: db }, url: new URL(`https://x.test/api/stats/records?lang=${lang}`), req: null, params: [] })).json();

test('기억 기간: 경계 7일과 30일, 안 배운 카드 제외, 이번 주에 넘긴 단어만 늘어난 수', async () => {
  const db = fakeD1();
  clearMemo(db);
  const at = new Date().toISOString();
  const st = { a: 30, b: 29.9, c: 7, d: 6.9, e: 80, f: 40, n: 0 };
  let i = 0;
  for (const [id, s] of Object.entries(st)) {
    addWord(db, { id, lemma: 'Wort' + id, seq: ++i, state: id === 'n' ? 0 : 2, due: '2099-01-01T00:00:00.000Z', introduced_at: id === 'n' ? null : '2026-10-20T00:00:00.000Z' });
    db.raw.prepare('UPDATE cards SET stability = ? WHERE word_id = ?').run(s, id);
  }
  const rev = db.raw.prepare('INSERT INTO reviews(word_id, rating, reviewed_at, prev_json, undone) VALUES (?, 3, ?, ?, ?)');
  rev.run('a', at, JSON.stringify({ stability: 12 }), 0); // 넘김
  rev.run('a', at, JSON.stringify({ stability: 31 }), 0); // 같은 단어 두 번째는 안 봄
  rev.run('e', at, JSON.stringify({ stability: 50 }), 0); // 전부터 한 달
  rev.run('f', at, JSON.stringify({ stability: 10 }), 1); // 되돌린 채점
  rev.run('b', at, JSON.stringify({ stability: 3 }), 0); // 아직 한 달 밑
  assert.deepEqual((await get(db)).memory, { month: 3, week: 2, short: 1, gained: 1 });
  assert.deepEqual((await get(db, 'en')).memory, { month: 0, week: 0, short: 0, gained: 0 });
});

test('기사 속 배운 단어: 기본형, 활용형, 형용사 어미만. 낱말 일부와 표현은 안 잡는다', () => {
  const w = (id, lemma, pos, forms = null) => ({ id, lemma, pos, forms });
  const k = knownInText('Er nahm die neuen Pläne an. Anlass war das Planungsamt. Sie freuten sich.', [
    w('1', 'nehmen', 'verb', '|nahm|genommen|'), w('2', 'Plan', 'noun', '|pläne|'), w('3', 'neu', 'adj'), w('4', 'sich freuen', 'verb', '|freuten|'), w('5', 'in Kraft treten', 'phrase'), w('6', 'Amt', 'noun'),
  ]);
  assert.deepEqual(Object.fromEntries(Object.entries(k).map(([f, x]) => [f, x.id])), { nahm: '1', neuen: '3', pläne: '2', freuten: '4' });
});

const word = (id, lemma, o = {}) => ({ id, lemma, pos: 'noun', gender: 'die', plural: null, gloss_ko: '뜻' + id, example_de: `Hier steht ${lemma} im Satz.`, example_ko: null, example_hit: null, level: 'B1', image: false, seq: 1, ...o });
const card = (o = {}) => ({ word_id: 'x', state: 2, due: '', stability: 5, difficulty: 5, elapsed_days: 0, scheduled_days: 5, learning_steps: 0, reps: 9, lapses: 0, last_review: '2026-12-01T00:00:00Z', introduced_at: '2026-10-01T00:00:00Z', suspended: 0, ...o });

test('세 번 잊은 단어: 채점 횟수에 따라 묻는 꼴이 바뀌고, 두 번까지는 그대로', () => {
  const pool = ['Reise', 'Lampe', 'Straße', 'Küche', 'Decke', 'Tasche'].map((l, i) => word('p' + i, l));
  const kinds = (lapses) => [9, 10, 11].map((reps) => planStep([{ word: word('x', 'Bewältigung'), card: card({ lapses, reps }) }], 0, { pool, rand: () => 0.3 }).kind);
  assert.deepEqual(kinds(HARD_LAPSES - 1), ['flip', 'flip', 'flip']);
  assert.deepEqual(kinds(HARD_LAPSES), ['cloze', 'meaning', 'flip']);
  assert.ok(isHard({ lapses: 3 }) && !isHard({ lapses: 2 }));
  const again = planStep([{ word: word('x', 'Bewältigung'), card: card({ lapses: 3, state: 3 }) }], 0, { pool, rand: () => 0.3 });
  assert.equal(again.intro, true, '틀린 뒤에는 다르게 외우기 화면이 먼저');
});

test('헷갈리는 단어: 앞말만 다른 동사가 먼저, 다음은 두 글자 안 차이. 뜻이 같거나 짧은 단어는 빼기', () => {
  const v = (id, lemma) => word(id, lemma, { pos: 'verb', gender: null });
  assert.equal(lookalike(v('1', 'zunehmen'), [v('2', 'zulassen'), v('3', 'annehmen')]).lemma, 'annehmen');
  assert.equal(lookalike(word('1', 'Bewältigung'), [word('2', 'Verwaltung'), word('3', 'Bewilligung')]).lemma, 'Bewilligung');
  assert.equal(lookalike(word('1', 'Kirche'), [word('2', 'Kirsche'), word('3', 'Lampe')]).lemma, 'Kirsche');
  assert.equal(lookalike(word('1', 'Kirche'), [word('2', 'Kirsche', { gloss_ko: '뜻1' })]), null);
  assert.equal(lookalike(word('1', 'Hut'), [word('2', 'Hit')]), null);
  assert.deepEqual([editDistance('abc', 'abc'), editDistance('abc', 'abd'), editDistance('abc', 'xyzab')], [0, 1, 3]);
});
