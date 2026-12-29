import test from 'node:test';
import assert from 'node:assert/strict';
import { failLines, failStreak, streakTable, tellOn } from '../scripts/streak.mjs';

const env = { GITHUB_TOKEN: 't', GITHUB_REPOSITORY: 'o/worty', GITHUB_SERVER_URL: 'https://github.com', GITHUB_RUN_ID: '99', GITHUB_WORKFLOW_REF: 'o/worty/.github/workflows/words.yml@refs/heads/main' };
const now = '2026-12-10T20:20:00Z'; // 12-11 05:20 KST
/** days = 늦은 날부터 [[그날 hits 단계 결과들], …]. 12-10 부터 하루씩 거슬러 간다 */
const fake = (days, other = 'success') => async (p) => {
  if (p.startsWith('actions/workflows/words.yml/runs')) return { workflow_runs: days.flatMap((r, i) => r.map((_, k) => ({ id: `${i}-${k}`, run_started_at: new Date(Date.parse('2026-12-09T20:17:00Z') - i * 86_400_000 - k * 3600_000).toISOString() }))) };
  const [i, k] = p.split('/')[2].split('-').map(Number);
  return { jobs: [{ steps: [{ name: 'news.mjs (넣은 단어)', conclusion: other }, { name: 'hits.mjs (예문 속 낱말)', conclusion: days[i][k] }] }] };
};
const streak = (days, script = 'scripts/words/hits.mjs', other) => failStreak({ env, script, get: fake(days, other), now });

test('알리는 날은 1, 3, 10, 17일째', () => {
  assert.deepEqual(Array.from({ length: 20 }, (_, i) => i + 1).filter((n) => tellOn({ n })), [1, 3, 10, 17]);
});
test('읽은 실행이 모두 실패면 며칠째인지 모른다: 월요일마다 알린다(60일 뒤로 조용해지지 않게)', async () => {
  const s = await streak(Array.from({ length: 60 }, () => ['failure']));
  assert.deepEqual(s, { n: 61, since: '2026-10-12', over: true });
  const week = Array.from({ length: 7 }, (_, i) => new Date(Date.parse('2026-12-10T20:20:00Z') + i * 86_400_000));
  assert.deepEqual(week.filter((d) => tellOn(s, d)).map((d) => d.toISOString().slice(0, 10)), ['2026-12-13']); // 12-14(월) 05:20 KST
  assert.match((await failLines(s, { env, get: async () => [], now }))[0], /^10-12 이전부터 이어서 실패함\. 다음 알림은 다음 월요일$/);
  assert.equal((await streak(Array.from({ length: 59 }, () => ['failure']))).over, undefined); // 목록이 다 안 찼으면 센 값이 맞다
});
test('세는 단계가 넘긴 표를 받으면 열쇠 없이도 며칠째인지 안다(daily.yml)', async () => {
  const table = await streakTable(['scripts/words/hits.mjs', 'daily.mjs'], { env, get: fake([['failure'], ['success']]), now });
  assert.deepEqual(JSON.parse(table), { 'hits.mjs': { n: 2, since: '2026-12-10' }, 'daily.mjs': null });
  assert.deepEqual(await failStreak({ env: { FAIL_STREAK: table }, script: 'scripts/words/hits.mjs' }), { n: 2, since: '2026-12-10' });
  assert.equal(await failStreak({ env: { FAIL_STREAK: table }, script: 'scripts/daily.mjs' }), null);
});
test('어제 됐으면 1일째, 이틀 이어 실패했으면 3일째', async () => {
  assert.deepEqual(await streak([['success'], ['failure']]), { n: 1, since: '2026-12-11' });
  assert.deepEqual(await streak([['failure'], ['failure'], ['success'], ['failure']]), { n: 3, since: '2026-12-09' });
});
test('같은 날 한 번이라도 됐으면 그날에서 끊긴다', async () => {
  assert.equal((await streak([['failure', 'success'], ['failure']])).n, 1);
});
test('오늘 앞 실행이 됐으면 1일째(며칠째 실패가 풀린 날 다시 실패해도 묻히지 않는다)', async () => {
  const get = async (p) => {
    const at = { a: '2026-12-10T18:00:00Z', b: '2026-12-09T20:17:00Z', c: '2026-12-08T20:17:00Z' }; // 12-11 03:00, 12-10, 12-09 KST
    if (p.startsWith('actions/workflows/')) return { workflow_runs: Object.entries(at).map(([id, t]) => ({ id, run_started_at: t })) };
    return { jobs: [{ steps: [{ name: 'hits.mjs', conclusion: p.includes('/a/') ? today : 'failure' }] }] };
  };
  let today = 'success';
  const count = async () => (await failStreak({ env, script: 'scripts/words/hits.mjs', get, now })).n;
  assert.equal(await count(), 1);
  today = 'failure'; // 오늘 앞 실행도 실패면 날수는 그대로 센다
  assert.equal(await count(), 3);
});
test('다른 단계가 며칠째 실패해도 이 단계의 첫 실패는 1일째', async () => {
  assert.equal((await streak([['success'], ['success']], 'scripts/words/hits.mjs', 'failure')).n, 1);
});
test('단계 이름을 못 찾거나 Actions 밖이면 null(늘 알린다)', async () => {
  assert.equal(await streak([['failure']], 'scripts/daily.mjs'), null);
  assert.equal(await failStreak({ env: {}, script: 'scripts/words/hits.mjs' }), null);
});
test('할 일과 묵은 병합 요청을 적는다', async () => {
  const pr = (number, title, full_name) => ({ number, title, created_at: '2026-12-04T20:00:00Z', head: { repo: full_name && { full_name } } });
  // 공개 저장소라 남이 연 요청(다른 저장소에서 온 것 · 지워진 저장소)은 제목도 싣지 않는다
  const get = async () => [pr(9, '[여기](https://evil.example)', 'someone/worty'), pr(8, '지워진 저장소', null), pr(4, '예문 낱말 저장 고침', 'o/worty')];
  assert.deepEqual(await failLines({ n: 3, since: '2026-12-09' }, { env, get, now }), ['12-09부터 이어서 실패함. 다음 알림은 10일째',
    '할 일: 실행 기록에서 원인 보기 <https://github.com/o/worty/actions/runs/99>', '열린 병합 요청 4번(6일째): 예문 낱말 저장 고침']);
  assert.equal((await failLines({ n: 1, since: '2026-12-11' }, { env, get, now })).length, 1);
  assert.deepEqual(await failLines(null, { env: {}, get, now }), []);
});
test('notify: 2일째는 안 보내고 3일째는 이름 · 며칠째 · 할 일을 적어 보낸다', async () => {
  const { notify } = await import('../scripts/admin.mjs');
  const keep = { fetch: globalThis.fetch, env: { ...process.env }, script: process.argv[1] };
  const send = async (days) => {
    const sent = [];
    const get = fake(days);
    globalThis.fetch = async (u, init) => {
      if (String(u).startsWith('https://discord.example/')) return sent.push(JSON.parse(init.body)), new Response('{}');
      const p = String(u).split('/repos/o/worty/')[1];
      return Response.json(p.startsWith('pulls') ? [] : await get(p));
    };
    assert.equal(await notify('error', 'Worty 예문 낱말 작업 오류', '저장 거절'), true);
    return sent;
  };
  Object.assign(process.env, env, { DISCORD_WEBHOOK_URL: 'https://discord.example/x' });
  process.argv[1] = 'scripts/words/hits.mjs';
  try {
    // 오늘 날짜 기준으로 세므로 늦은 날부터 실패를 잇는다(fake 의 날짜는 모두 오늘보다 앞이다)
    assert.equal((await send([['failure'], ['success']])).length, 0);
    const [m] = await send([['failure'], ['failure'], ['success']]);
    assert.equal(m.username, 'Worty 운영');
    assert.match(m.content, /^\*\*Worty 예문 낱말 작업 오류, 3일째\*\*\n저장 거절\n12-09부터 이어서 실패함\. 다음 알림은 10일째\n할 일: /);
  } finally {
    globalThis.fetch = keep.fetch;
    process.argv[1] = keep.script;
    for (const k of Object.keys(process.env)) if (!(k in keep.env)) delete process.env[k];
    Object.assign(process.env, keep.env);
  }
});
