// daily.yml 이 장부(.data/ledger.json)를 되올릴 때 도는 사이 kaggle-draw 가 main 에 올린 고침을 되돌리던 문제(12-06 · 12-09 · 12-10:
// redo · why · fails · drawn_by · stats 수십 건이 이전 값으로 돌아감). 이번 실행이 장부에 한 일을 변경 목록(ops)으로 적어 두고
// 최신 main 장부에 다시 적용한다 — 최대값 · 합집합 병합이 아니라 kaggle-commit.sh 와 같은 「다시 적용」(지운 키는 지운 채로).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import path from 'node:path'
import {
  KLEIN4, KLEIN9, emptyLedger, loadLedger, saveLedger, recordDraw, recordAuto, recordJudge, recordJudgeUsage, seedFloor,
  applyManualDecisions, startJournal, replayOps, markHard, setDrawnBy, dropFail, ledgerConfig, neuronEstimate, spentToday,
} from '../scripts/ledger.mjs'

const DAY = '2026-12-10'
const KAGGLE = 'kaggle-klein4b'
const cfg = ledgerConfig({})
const clone = (x) => JSON.parse(JSON.stringify(x))

/** 두 갈래가 같이 보는 바탕(daily 가 시작할 때 체크아웃한 main) */
function base() {
  const l = emptyLedger()
  recordDraw(l, '2026-12-09', KLEIN4, 100)
  l.fails = { w0001: 1, w0002: 1, w0003: 1 }
  l.drawn_by = { w0001: KLEIN4, w0002: KAGGLE, w0003: KAGGLE }
  l.hard_tried = { w0009: '2026-12-01' }
  l.why = { w0002: 'object' }
  l.redo = { w0002: 1 }
  return l
}

/** daily.mjs 가 하는 일(그 사이 main 은 모름) */
function dailyRun(l) {
  recordDraw(l, DAY, KLEIN4, 108.6)
  recordDraw(l, DAY, KLEIN9, 1800)
  recordAuto(l, KLEIN4, true)
  setDrawnBy(l, 'w0010', KLEIN4)
  markHard(l, 'w0011', DAY)
  recordJudge(l, 'w0001', l.drawn_by.w0001, true) // 통과 → fails 지움
  recordJudge(l, 'w0010', KLEIN4, false)
  dropFail(l, 'w0003') // 지워진 단어 · 그사이 그림이 생긴 단어
  recordJudgeUsage(l, DAY, 'groq', 7000)
  applyManualDecisions(l, [{ id: 'w0009', ok: true }], [])
}

/** kaggle collect 가 같은 시간에 main 에 올린 것(scripts/kaggle.mjs applyOps 와 같은 꼴) */
function kaggleRun(l) {
  for (let i = 0; i < 3; i++) recordDraw(l, DAY, KAGGLE, 0)
  recordJudge(l, 'w0002', KAGGLE, false) // 2번째 탈락
  l.redo.w0002 = (l.redo.w0002 ?? 0) + 1
  l.why.w0002 = 'guess'
  l.drawn_by.w0020 = KAGGLE
  recordJudge(l, 'w0021', KAGGLE, false)
  l.why.w0021 = 'body'
}

test('변경 목록 다시 적용: kaggle 이 먼저 올린 main 장부 위에 daily 변경만 얹는다(지운 키는 지운 채)', () => {
  const run = startJournal(base())
  dailyRun(run)
  const main = base()
  kaggleRun(main)
  const out = clone(main)
  replayOps(out, clone(run.journal))
  // kaggle 이 올린 것이 남는다(예전엔 daily 사본으로 덮여 되돌아감)
  assert.equal(out.fails.w0002, 2)
  assert.equal(out.redo.w0002, 2)
  assert.equal(out.why.w0002, 'guess')
  assert.equal(out.drawn_by.w0020, KAGGLE)
  assert.equal(out.fails.w0021, 1)
  assert.equal(out.days[DAY].drawn[KAGGLE], 3)
  assert.equal(out.stats[KAGGLE].judge_fail, 2)
  // daily 가 한 것도 남는다 — 지운 키는 되살리지 않는다
  assert.equal(out.fails.w0001, undefined, 'daily 에서 통과한 단어의 탈락 횟수는 지운 채')
  assert.equal(out.fails.w0003, undefined, 'daily 가 장부에서 뺀 단어도 지운 채')
  assert.equal(out.fails.w0010, 1)
  assert.equal(out.drawn_by.w0010, KLEIN4)
  assert.equal(out.hard_tried.w0011, DAY)
  assert.equal(out.hard_tried.w0009, undefined, '앱에서 승인 → 큰 모델 기록 지움')
  assert.equal(out.days[DAY].drawn[KLEIN4], 1)
  assert.equal(out.days[DAY].neurons[KLEIN9], 1800)
  assert.equal(out.days[DAY].judge.groq.tokens, 7000)
  assert.equal(out.stats[KLEIN4].auto_pass, 1)
  // 같은 일을 처음부터 최신 main 에서 했을 때와 똑같다
  const direct = clone(main)
  dailyRun(direct)
  assert.deepEqual(out, direct)
})

test('장부를 잃은 날의 바닥(seedFloor)도 다시 적용 — main 에 그날 뉴런이 이미 있으면 덧깔지 않음', () => {
  const lost = startJournal({ ...emptyLedger(), recovered: true })
  const floor = seedFloor(lost, DAY, 10, cfg)
  assert.ok(floor > 0)
  const empty = emptyLedger()
  replayOps(empty, clone(lost.journal))
  assert.equal(spentToday(empty, DAY), 10 * neuronEstimate(KLEIN4, cfg))
  const busy = emptyLedger()
  recordDraw(busy, DAY, KLEIN4, 500)
  replayOps(busy, clone(lost.journal))
  assert.equal(spentToday(busy, DAY), 500)
})

test('saveLedger: 변경 목록을 켠 장부만 ledger-ops.json 을 같이 쓴다 · 모르는 작업은 건너뜀', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'led-ops-'))
  try {
    const f = path.join(dir, 'ledger.json')
    const plain = emptyLedger()
    recordDraw(plain, DAY, KLEIN4, 1)
    saveLedger(f, plain)
    assert.deepEqual(readdirSync(dir), ['ledger.json'], '변경 목록을 안 켜면(kaggle apply · 시험) 목록 파일 없음')
    const l = startJournal(loadLedger(f))
    recordDraw(l, DAY, KLEIN4, 2)
    saveLedger(f, l)
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).journal, undefined, '변경 목록은 장부에 안 들어감')
    const ops = JSON.parse(readFileSync(path.join(dir, 'ledger-ops.json'), 'utf8'))
    assert.deepEqual(ops, [['draw', DAY, KLEIN4, 2]])
    const x = emptyLedger()
    replayOps(x, [['nope', 1], 'bad', null, ['draw', DAY, KLEIN4, 3]])
    assert.equal(spentToday(x, DAY), 3)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('scripts/ledger-replay.mjs: main 장부 파일에 변경 목록을 적용해 저장(main 에 장부가 없으면 빈 장부에서)', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'led-cli-'))
  try {
    const f = path.join(dir, 'ledger.json')
    const opsFile = path.join(dir, 'ledger-ops.json')
    const run = startJournal(base())
    dailyRun(run)
    writeFileSync(opsFile, JSON.stringify(run.journal))
    const main = base()
    kaggleRun(main)
    saveLedger(f, clone(main))
    execFileSync(process.execPath, ['scripts/ledger-replay.mjs', f, opsFile])
    const direct = clone(main)
    dailyRun(direct)
    saveLedger(path.join(dir, 'direct.json'), direct)
    assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), JSON.parse(readFileSync(path.join(dir, 'direct.json'), 'utf8')))
    rmSync(f)
    execFileSync(process.execPath, ['scripts/ledger-replay.mjs', f, opsFile])
    assert.ok(existsSync(f))
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).drawn_by.w0010, KLEIN4)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('daily.yml 되올리기: 장부는 이번 실행 사본을 그대로 올리지 않고 최신 main 장부에 변경 목록을 다시 적용', () => {
  const y = readFileSync('.github/workflows/daily.yml', 'utf8')
  const step = y.slice(y.indexOf('- name: 그림 상태 되올리기'))
  assert.match(step, /git show "\$main:\.data\/ledger\.json" > \.data\/ledger\.json/)
  assert.match(step, /node scripts\/ledger-replay\.mjs \.data\/ledger\.json \.data\/ledger-ops\.json/)
  // main 장부를 받아 두는 일이 reset 앞(작업 사본을 덮기 전에 다시 적용까지 끝냄)
  assert.ok(step.indexOf('ledger-replay.mjs') < step.indexOf('git reset -q "$main"'))
})

test('daily.mjs 는 장부를 ledger.mjs 함수로만 고친다(직접 쓰면 변경 목록에 안 남아 되올릴 때 빠짐)', () => {
  const src = readFileSync('scripts/daily.mjs', 'utf8')
  assert.match(src, /startJournal\(loadLedger\(LEDGER_FILE\)\)/)
  // recovered 는 이번 실행 표시일 뿐 저장하지 않는 칸(saveLedger 가 뺀다)
  const code = src.split(/\r?\n/).map((line) => line.replace(/\/\/.*$|\/\*.*?\*\//g, '')).filter((line) => !/ledger\.recovered/.test(line))
  const direct = code.filter((line) => /(delete\s+ledger\.|ledger\.\w+(\[[^\]]*\]|\.\w+)\s*(=[^=]|\+\+|--|\+=|-=)|ledger\.\w+\s*\?\?=)/.test(line))
  assert.deepEqual(direct, [])
})
