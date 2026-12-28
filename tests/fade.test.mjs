import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boardFade, fadeOf } from '../src/fade.ts';

const now = Date.parse('2026-12-28T00:00:00Z');
const card = (o) => ({ state: 2, last_review: '2026-12-27T23:00:00Z', due: '2027-01-10T00:00:00Z', ...o });

test('오늘 복습 몫은 기억이 남아 있어도 바래 보이고, 칠을 마치면 색이 돌아온다', () => {
  assert.equal(fadeOf(card(), now), '');
  assert.equal(boardFade(card(), { due: true }, now), 'f2');
  assert.equal(boardFade(card(), { due: true, done: true }, now), '');
  assert.equal(boardFade(card({ state: 0, last_review: null }), {}, now), 'new');
});

test('새 카드를 막 칠하면 10분 뒤 복습이어도 색이고, 12시간이 지나면 바랜다', () => {
  const just = card({ state: 1, last_review: '2026-12-27T23:59:00Z', due: '2026-12-28T00:09:00Z' });
  assert.equal(fadeOf(just, now), '');
  assert.equal(boardFade(just, {}, now), '');
  assert.equal(boardFade(just, { due: true }, now), 'f2');
  assert.equal(fadeOf(just, now + 12 * 3600_000), 'f2');
});
