// 아침 요약이 하루 두 번 왔다(12-11: 08:30 깨우기 시계 런 + 4~12시간 늦게 도는 cron 런, 둘 다 「디스코드 요약 보냄 204」).
// 결정 10: cron 은 깨우기 시계가 멈췄을 때 되살리는 감시자라 남긴다 — 감시(알림 시계 · 깨우기 시계 다시 맞추기)는 늘 하고,
// 디스코드 요약은 그날(KST) 보낸 기록이 없을 때만 보낸다. 시계를 되살렸으면(healed) 보낸다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { SUMMARY_HM, backupDecision, deployLine, lastDeploy } from '../scripts/summary.mjs';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }', shortCircuit: true };
  return next(spec, ctx);
}`));

// 2026-12-11 KST. 깨우기 시계 런 23:30Z(12-10) = 12-11 08:30 KST, 늦은 cron 12:09Z = 12-11 21:09 KST
const NOW = Date.parse('2026-12-11T12:09:00Z');
const run = (o) => ({ path: '.github/workflows/summary.yml', name: 'summary', event: 'workflow_dispatch', status: 'completed', conclusion: 'success', created_at: '2026-12-10T23:30:05Z', id: 1, ...o });
const disp = (o = {}) => ({ token: true, next: '2026-12-11T07:50:00.000Z', log: [{ key: '2026-12-11 08:30 summary.yml', at: '2026-12-10T23:30:01Z', result: 'sent' }], ...o });
const sched = { next: '2026-12-11T12:00:00.000Z', last: null };

test('예비 cron 런: 오늘 깨우기 시계 런이 요약을 보냈으면 감시만(디스코드 안 보냄)', () => {
  const d = backupDecision({ now: NOW, sched, disp: disp(), runs: [run()] });
  assert.equal(d.send, false, d.why);
});

test('예비 cron 런: 그날 보낸 기록이 없으면 보냄 — 깨우기 런 실패 · 깨우기 칸 실패 · 어제 것만 있음', () => {
  assert.equal(backupDecision({ now: NOW, sched, disp: disp(), runs: [run({ conclusion: 'failure' })] }).send, true);
  assert.equal(backupDecision({ now: NOW, sched, disp: disp({ log: [{ key: '2026-12-11 08:30 summary.yml', at: 'x', result: 'failed:404 x' }] }), runs: [] }).send, true);
  assert.equal(backupDecision({ now: NOW, sched, disp: disp(), runs: [run({ created_at: '2026-12-10T12:00:00Z' })] }).send, true, '어제(KST) 런은 오늘 기록이 아님');
  assert.equal(backupDecision({ now: NOW, sched, disp: disp(), runs: [run({ event: 'schedule' })] }).send, true, '예비 런끼리는 기록으로 안 셈');
});

test('예비 cron 런: 시계를 되살렸거나(healed) 깨우기 시계가 없으면(열쇠 없음 · 앱 응답 없음) 보냄', () => {
  assert.equal(backupDecision({ now: NOW, sched: { ...sched, healed: '2026-12-10T22:30:00Z' }, disp: disp(), runs: [run()] }).send, true);
  assert.equal(backupDecision({ now: NOW, sched, disp: disp({ token: false }), runs: [run()] }).send, true);
  assert.equal(backupDecision({ now: NOW, sched, disp: { error: '502' }, runs: [run()] }).send, true);
});

test('예비 cron 런: 깨우기 런이 도는 중이면 기다림 · 깃허브 기록을 못 읽으면 깨우기 칸 기록으로 판단', () => {
  const d = backupDecision({ now: NOW, sched, disp: disp(), runs: [run({ status: 'in_progress', conclusion: null })] });
  assert.equal(d.send, false);
  assert.equal(d.wait, true);
  assert.equal(backupDecision({ now: NOW, sched, disp: disp(), runs: null }).send, false, '칸이 sent 면 보낸 것으로');
  assert.equal(backupDecision({ now: NOW, sched, disp: disp({ log: [] }), runs: null }).send, true);
});

test('예비 cron 런이 정시에 먼저 돌아도: 깨우기 시계가 오늘 요약 칸에 걸려 있으면(곧 보냄) 감시만', () => {
  const early = Date.parse('2026-12-10T23:31:00Z'); // 12-11 08:31 KST, 깨우기 칸 아직 안 울림
  const pending = disp({ next: '2026-12-10T23:30:00.000Z', log: [] });
  assert.equal(backupDecision({ now: early, sched, disp: pending, runs: [] }).send, false);
  // 걸린 시각이 15분 넘게 지났으면(멈춤) 기다리지 않는다
  assert.equal(backupDecision({ now: Date.parse('2026-12-11T00:00:00Z'), sched, disp: pending, runs: [] }).send, true);
});

test('요약 칸 시각은 깨우기 시계(worker/dispatch.ts JOBS)와 같고, summary.yml 은 cron 감시를 남김', async () => {
  const { JOBS } = await import('../worker/dispatch.ts');
  assert.equal(JOBS.find((j) => j.file === 'summary.yml')?.hm, SUMMARY_HM);
  const y = readFileSync('.github/workflows/summary.yml', 'utf8');
  assert.match(y, /schedule:\s*\n\s*- cron:/);
});

test('예비 cron 런: 깨우기 시계가 오늘 요약 칸을 일시 오류로 다시 보낼 참이면(retrying) 보내지 않음 — 둘 다 보내 두 통이 되지 않게', () => {
  const at = Date.parse('2026-12-10T23:32:00Z'); // 08:32 KST — 08:30 깨우기가 503 으로 실패하고 08:35 다시 깨우기 전
  const key = '2026-12-11 08:30 summary.yml';
  const failed = { key, at: '2026-12-10T23:30:01Z', result: 'failed:503 x' };
  const d = backupDecision({ now: at, sched, disp: disp({ next: '2026-12-10T23:35:00.000Z', log: [failed], retrying: [key] }), runs: [] });
  assert.equal(d.send, false, d.why);
  // 다시 깨우기를 다 썼으면(retrying 에 없음) 예비 런이 보낸다
  assert.equal(backupDecision({ now: at, sched, disp: disp({ log: [failed], retrying: [] }), runs: [] }).send, true);
});

test('마지막 자동 배포: 검사가 없는 커밋과 취소된 것은 지나치고, 실패면 문제로 적는다', async () => {
  const at = '2026-12-29T08:28:03Z';
  const checks = { c1: [], c2: [{ status: 'in_progress', conclusion: null }], c3: [{ status: 'completed', conclusion: 'cancelled' }], c4: [{ status: 'completed', conclusion: 'failure', completed_at: at, html_url: 'https://x.test/runs/1' }], c5: [{ status: 'completed', conclusion: 'success', completed_at: at }] };
  const get = async (p) => (p.startsWith('commits?sha=main') ? Object.keys(checks).map((sha) => ({ sha })) : { check_runs: checks[p.match(/^commits\/(\w+)\/check-runs\?check_name=Workers%20Builds%3A%20worty$/)[1]] });
  assert.equal(deployLine(await lastDeploy(get)), '✗ 자동 배포 실패 12-29 17:28 · 운영이 main 과 다를 수 있음 <https://x.test/runs/1>');
  delete checks.c4;
  assert.equal(deployLine(await lastDeploy(get)), '✓ 자동 배포 12-29 17:28');
  assert.equal(deployLine(await lastDeploy(async () => null)), '? 자동 배포 결과를 못 읽음');
  assert.match(readFileSync('.github/workflows/summary.yml', 'utf8'), /^ {2}checks: read/m);
});
