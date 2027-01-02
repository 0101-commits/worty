// 바텀시트 끌기 판정. 화면에서의 확인은 scripts/gates/sheet.mjs(실제 터치 흉내)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SLOP, TAP_SLOP, closes, speedOf, takes } from '../src/k/sheetDrag.ts'

test('끌기 시작: slop 안에서는 아직 정하지 않고, 버튼 위에서는 10px까지 누르기', () => {
  assert.equal(takes(0, 3, SLOP, true), 'wait')
  assert.equal(takes(0, 5, SLOP, true), 'drag')
  assert.equal(takes(0, 10, TAP_SLOP, true), 'wait')
  assert.equal(takes(6, 8, TAP_SLOP, true), 'wait')
  assert.equal(takes(0, 11, TAP_SLOP, true), 'drag')
})

test('끌기 시작: 위로 밀기, 옆으로 밀기, 본문을 내려 읽는 중이면 놓아준다', () => {
  assert.equal(takes(0, -20, SLOP, true), 'leave')
  assert.equal(takes(30, 20, SLOP, true), 'leave')
  assert.equal(takes(0, 20, SLOP, false), 'leave')
})

test('놓을 때: 높이의 4분의 1 이상 내렸으면 닫고, 아니면 제자리', () => {
  assert.equal(closes(99, 0, 400), false)
  assert.equal(closes(100, 0, 400), true)
})

test('놓을 때: 아래로 튕기면 짧아도 닫고, 위로 튕기면 많이 내렸어도 남는다', () => {
  assert.equal(closes(30, 0.5, 400), true)
  assert.equal(closes(0, 0.5, 400), false)
  assert.equal(closes(200, -0.5, 400), false)
})

test('빠르기: 마지막 0.1초만 본다(멈췄다 떼면 0)', () => {
  const trail = [{ y: 100, t: 0 }, { y: 140, t: 40 }]
  assert.equal(speedOf(trail, 180, 80), 1)
  assert.equal(speedOf(trail, 140, 300), 0)
})
