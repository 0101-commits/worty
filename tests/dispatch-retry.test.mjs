// 작업 깨우기(worker/dispatch.ts Dispatcher): 깃허브 workflow_dispatch 가 실패해도 그 칸을 「보냄」으로 적어 다시 시도하지 않았다.
// 알람은 다음 칸(몇 시간 뒤)에만 맞춰져 2시간 창 안에서도 다시 깨우지 않았다(12-11 검수 worty-07).
// 고침: 일시 오류(5xx · 429 · 연결 오류)는 몇 분 뒤 알람을 따로 맞춰 다시(횟수 상한), 영구 오류(401 · 404 …)는 바로 그만두고 알림.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }', shortCircuit: true };
  return next(spec, ctx);
}`));
const { Dispatcher, RETRY_MS, MAX_TRIES, retryable } = await import('../worker/dispatch.ts');

const kst = (s) => Date.parse(s + '+09:00');
const SUMMARY = kst('2026-12-11T08:30:00');
const KEY = '2026-12-11 08:30 summary.yml';

function fakeCtx() {
  const m = new Map();
  let alarm = null;
  return {
    m,
    get alarm() { return alarm; },
    storage: {
      get: async (k) => structuredClone(m.get(k)),
      put: async (k, v) => {
        if (typeof k === 'object') for (const [a, b] of Object.entries(k)) m.set(a, structuredClone(b));
        else m.set(k, structuredClone(v));
      },
      getAlarm: async () => alarm,
      setAlarm: async (t) => { alarm = t; },
      deleteAlarm: async () => { alarm = null; },
    },
  };
}

/** 깃허브 · 디스코드 흉내. gh = 깨우기(POST) 응답 차례(숫자 = 상태 번호, Error = 연결 오류) · runs = 런 목록(GET)이 돌려줄 런의 created_at */
function net(gh, runs = []) {
  const calls = { gh: 0, list: [], discord: [] };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.github.com/') && (init?.method ?? 'GET') === 'GET') {
      calls.list.push(String(url));
      return Response.json({ total_count: runs.length, workflow_runs: runs.map((created_at) => ({ created_at, event: 'workflow_dispatch' })) });
    }
    if (String(url).startsWith('https://api.github.com/')) {
      calls.gh++;
      const x = gh.shift();
      if (x instanceof Error) throw x;
      return new Response(x === 204 ? null : 'nope', { status: x });
    }
    calls.discord.push(JSON.parse(init.body));
    return Response.json({ id: '1' }); // ?wait=true 는 보낸 글을 돌려준다
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

async function fireAt(d, ctx, t) {
  const real = Date.now;
  Date.now = () => t;
  try {
    await d.alarm();
  } finally {
    Date.now = real;
  }
}
const env = { GH_DISPATCH_TOKEN: 'gh', DISCORD_WEBHOOK: 'https://discord.test/hook', IMG: { get: async () => null } };

test('일시 오류(502)면 칸을 보냄으로 적지 않고 몇 분 뒤 알람을 따로 맞춰 다시 → 성공하면 보냄', async () => {
  const ctx = fakeCtx();
  const d = new Dispatcher(ctx, env);
  const n = net([502, 204]);
  try {
    await fireAt(d, ctx, SUMMARY + 1000);
    assert.equal((ctx.m.get('sent') ?? []).includes(KEY), false, '실패한 칸은 보냄이 아님');
    assert.equal(ctx.alarm, SUMMARY + 1000 + RETRY_MS, '다음 칸(몇 시간 뒤)이 아니라 몇 분 뒤');
    assert.equal(n.calls.discord.length, 0, '다시 시도할 거라 아직 알리지 않음');
    await fireAt(d, ctx, ctx.alarm);
    assert.equal(n.calls.gh, 2);
    assert.ok(ctx.m.get('sent').includes(KEY));
    assert.ok(ctx.alarm > SUMMARY + 3_600_000, '보낸 뒤엔 다음 칸');
    assert.deepEqual(ctx.m.get('log').map((x) => x.result.slice(0, 10)), ['failed:502', 'sent']);
  } finally {
    n.restore();
  }
});

test('계속 실패하면 횟수 상한에서 그만두고 디스코드 한 줄 · 영구 오류(404)는 바로 그만둠', async () => {
  const ctx = fakeCtx();
  const d = new Dispatcher(ctx, env);
  const n = net(Array.from({ length: MAX_TRIES }, () => new TypeError('network')));
  try {
    let t = SUMMARY + 1000;
    for (let i = 0; i < MAX_TRIES; i++) {
      await fireAt(d, ctx, t);
      t = ctx.alarm;
    }
    assert.equal(n.calls.gh, MAX_TRIES);
    assert.ok(ctx.m.get('sent').includes(KEY), '상한을 다 쓰면 그 칸은 끝');
    assert.equal(n.calls.discord.length, 1);
    assert.match(JSON.stringify(n.calls.discord[0]), /3번 시도/);
    assert.ok(ctx.alarm > SUMMARY + 3_600_000);
  } finally {
    n.restore();
  }
  const ctx2 = fakeCtx();
  const n2 = net([404]);
  try {
    await fireAt(new Dispatcher(ctx2, env), ctx2, SUMMARY + 1000);
    assert.equal(n2.calls.gh, 1);
    assert.ok(ctx2.m.get('sent').includes(KEY), '404 는 다시 보내도 같다');
    assert.equal(n2.calls.discord.length, 1);
    assert.ok(ctx2.alarm > SUMMARY + 3_600_000);
  } finally {
    n2.restore();
  }
});

test('retryable: 5xx · 429 · 408 · 연결 오류만 다시', () => {
  for (const r of ['failed:500 x', 'failed:502 x', 'failed:503 x', 'failed:429 x', 'failed:408 x', 'error:TimeoutError']) assert.equal(retryable(r), true, r);
  for (const r of ['sent', 'no_token', 'failed:401 x', 'failed:403 x', 'failed:404 x', 'failed:422 x']) assert.equal(retryable(r), false, r);
});

// 같은 검수(worty-07)의 곁가지: 시험 통(testIn)이 kind · slot_at 을 덮어써, 시험 시각 전에 오는 실제 알림 칸이 빠질 수 있었다(관리 도구 한정).
// 시험 시각보다 실제 칸이 먼저 오면 시험을 맡지 않고 실제 칸을 그대로 둔다.
const { Scheduler } = await import('../worker/alarm.ts');
test('testIn: 시험 시각 전에 실제 알림 칸이 오면 맡지 않음(실제 칸을 덮지 않음) · 멀면 시험 통을 건다', async () => {
  const morning = Date.parse('2026-12-11T22:30:00Z'); // 12-12 07:30 KST 아침 칸
  const real = Date.now;
  try {
    const ctx = fakeCtx();
    await ctx.storage.put({ kind: 'morning', slot_at: morning });
    await ctx.storage.setAlarm(morning);
    const s = new Scheduler(ctx, env);
    Date.now = () => morning - 5 * 60_000; // 5분 전에 10분 뒤 시험
    const r = await s.testIn(600);
    assert.equal(r.refused, 'slot_before_test');
    assert.equal(ctx.m.get('kind'), 'morning');
    assert.equal(ctx.m.get('slot_at'), morning);
    assert.equal(ctx.alarm, morning);
    Date.now = () => morning - 3 * 3_600_000; // 세 시간 전이면 시험 통
    const ok = await s.testIn(60);
    assert.equal(ok.refused, undefined);
    assert.equal(ctx.m.get('kind'), 'test');
    assert.equal(ctx.alarm, morning - 3 * 3_600_000 + 60_000);
  } finally {
    Date.now = real;
  }
});

test('ensure: 다시 깨울 칸(retrying)을 알려 준다 — 예비 런(summary.mjs)이 같은 요약을 또 보내지 않게', async () => {
  const ctx = fakeCtx();
  await ctx.storage.put({ tries: { '2026-12-11 08:30 summary.yml': { n: 1, at: SUMMARY } } });
  await ctx.storage.setAlarm(Date.now() + 60_000);
  const d = new Dispatcher(ctx, { ...env, GH_DISPATCH_TOKEN: 'x' });
  const r = await d.ensure();
  assert.deepEqual(r.retrying, ['2026-12-11 08:30 summary.yml']);
});

// 다시 깨우기의 곁가지: 5xx · 시간 초과는 깃허브가 요청을 이미 받아 런을 만들었을 수 있다(응답만 못 받음).
// 그대로 다시 보내면 같은 작업이 두 번 돈다(요약 두 통 · 그림 몫 두 번) → 다시 보내기 전에 그사이 시작된 런이 있는지 본다.
test('다시 깨우기 전에 앞 시도로 이미 시작된 런이 있으면 다시 보내지 않고 보냄으로 적음', async () => {
  const ctx = fakeCtx();
  const d = new Dispatcher(ctx, env);
  const first = SUMMARY + 1000;
  const n = net([504], [new Date(first + 3000).toISOString()]);
  try {
    await fireAt(d, ctx, first);
    assert.equal(n.calls.list.length, 0, '첫 시도는 목록을 안 봄');
    await fireAt(d, ctx, ctx.alarm);
    assert.equal(n.calls.gh, 1, '런이 이미 있으니 다시 보내지 않음');
    assert.equal(n.calls.list.length, 1);
    assert.match(n.calls.list[0], /\/actions\/workflows\/summary\.yml\/runs\?/);
    assert.match(n.calls.list[0], /event=workflow_dispatch/);
    assert.ok(ctx.m.get('sent').includes(KEY));
    assert.equal(n.calls.discord.length, 0, '실패 알림 없음');
    assert.deepEqual(ctx.m.get('log').map((x) => x.result.slice(0, 10)), ['failed:504', 'sent']);
    assert.equal(ctx.m.get('log').at(-1).found, true, '기록에 「이미 시작됨」 표시');
    assert.ok(ctx.alarm > SUMMARY + 3_600_000);
  } finally {
    n.restore();
  }
  // 앞 시도보다 이른 런(어제 것 · 다른 칸)은 이번 칸의 런이 아니다 → 다시 보냄
  const ctx2 = fakeCtx();
  const d2 = new Dispatcher(ctx2, env);
  const n2 = net([502, 204], [new Date(first - 3_600_000).toISOString()]);
  try {
    await fireAt(d2, ctx2, first);
    await fireAt(d2, ctx2, ctx2.alarm);
    assert.equal(n2.calls.gh, 2);
    assert.equal(ctx2.m.get('log').at(-1).found, undefined);
  } finally {
    n2.restore();
  }
});
