// kaggle-draw 런 48846101599(12-11): pick 이 단어 정보를 수백 번 차례로 묻다 한 번의 ECONNRESET 로 회차 전체가 죽었다.
// scripts/kaggle.mjs 의 api() 는 재시도가 없었다. 다시 보내도 결과가 같은 요청(GET · PUT)만 끊김 · 앱 서버까지 못 간 5xx 에 다시 보낸다.
// POST 는 서버가 이미 처리했을 수 있어(두 번 적힘) 다시 보내지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fetchRetry, platformError } from '../scripts/retry.mjs';

const reset = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
const json = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
function fake(seq) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push(init?.method ?? 'GET');
    const x = seq.shift();
    if (x instanceof Error) throw x;
    return x;
  };
  return { calls, impl };
}
const opts = (impl) => ({ fetchImpl: impl, sleep: async () => {}, log: () => {} });

test('fetchRetry: GET 은 끊김(ECONNRESET) 뒤 다시 보내 성공', async () => {
  const f = fake([reset(), json(200, { ok: 1 })]);
  const res = await fetchRetry('https://x.test/api/word/w0001', {}, opts(f.impl));
  assert.equal(res.status, 200);
  assert.deepEqual(f.calls, ['GET', 'GET']);
});

test('fetchRetry: PUT(같은 그림 · 같은 상태를 덮어씀)도 다시 · 앱 서버까지 못 간 5xx(HTML 쪽지 · 502 · 503 · 504)도 다시', async () => {
  const f = fake([json(502, '<html>bad gateway</html>'), reset(), json(200, { ok: true })]);
  const res = await fetchRetry('https://x.test/api/admin/image/w0001?status=text', { method: 'PUT' }, opts(f.impl));
  assert.equal(res.status, 200);
  assert.deepEqual(f.calls, ['PUT', 'PUT', 'PUT']);
});

test('fetchRetry: 횟수 상한(세 번) — 계속 끊기면 마지막 오류를 던짐', async () => {
  const f = fake([reset(), reset(), reset(), reset()]);
  await assert.rejects(() => fetchRetry('https://x.test/a', {}, opts(f.impl)), /fetch failed/);
  assert.equal(f.calls.length, 3);
});

test('fetchRetry: POST 는 다시 보내지 않음 · 처리기가 낸 JSON 500 · 4xx 도 다시 보내지 않음', async () => {
  const p = fake([reset(), json(200, {})]);
  await assert.rejects(() => fetchRetry('https://x.test/api/admin/draw', { method: 'POST' }, opts(p.impl)), /fetch failed/);
  assert.deepEqual(p.calls, ['POST']);
  const e = fake([json(500, { error: 'internal' })]);
  assert.equal((await fetchRetry('https://x.test/a', {}, opts(e.impl))).status, 500);
  const n = fake([json(404, { error: 'not_found' })]);
  assert.equal((await fetchRetry('https://x.test/a', {}, opts(n.impl))).status, 404);
  assert.equal(platformError(500, '{"error":"internal"}'), false);
  assert.equal(platformError(500, '<!DOCTYPE html>'), true);
  assert.equal(platformError(503, '{"error":"db_connect"}'), true);
});

test('scripts/kaggle.mjs api() 는 fetchRetry 를 거친다', () => {
  const src = readFileSync('scripts/kaggle.mjs', 'utf8');
  const body = src.slice(src.indexOf('async function api('), src.indexOf('const readJson'));
  assert.match(body, /fetchRetry\(/);
  assert.doesNotMatch(body, /\bawait fetch\(/);
});
