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
