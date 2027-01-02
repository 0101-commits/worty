// 배포 점검(scripts/verify-deploy.mjs): 자동 배포는 열쇠 없이 점검한다(빌드 서버에 비밀값을 두지 않음).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { register } from 'node:module';
import { fakeD1 } from './d1.mjs';
import { verifyBase, verifyDeployed } from '../scripts/verify-deploy.mjs';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject {}', shortCircuit: true };
  return next(spec, ctx);
}`));
crypto.subtle.timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));
const { default: worker } = await import('../worker/index.ts');

const TYPES = { '/': 'text/html', '/img/w0075.webp': 'image/webp', '/sw.js': 'text/javascript' };
/** 가짜 앱. over 로 경로마다 응답을 바꾼다 */
async function app(over, run) {
  const srv = http.createServer((q, r) => {
    const locked = ['/api/today', '/api/admin/keys'].includes(q.url) && !q.headers.authorization;
    const [status, type] = over[q.url] ?? [locked ? 401 : 200, TYPES[q.url] ?? 'application/json'];
    r.writeHead(status, { 'content-type': type }).end('x');
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  try { return await run(`http://127.0.0.1:${srv.address().port}`); } finally { srv.close(); }
}
const bad = (rows) => rows.filter((r) => !r.ok).map((r) => r.path);

test('열쇠가 없으면 로그인이 필요한 경로는 「거절(401) + JSON」이 정상이다', async () => {
  assert.deepEqual(await app({}, async (b) => bad(await verifyBase(b, ''))), []);
});
test('열쇠 없이 자료가 열리면(200) 실패로 본다', async () => {
  assert.deepEqual(await app({ '/api/today': [200, 'application/json'] }, async (b) => bad(await verifyBase(b, ''))), ['/api/today']);
});
test('API 자리에 화면(HTML)이 오면 실패로 본다', async () => {
  assert.deepEqual(await app({ '/api/health': [200, 'text/html'], '/api/today': [401, 'text/html'] }, async (b) => bad(await verifyBase(b, ''))), ['/api/health', '/api/today']);
});
test('열쇠가 있으면 401 은 실패다', async () => {
  const keep = process.env.APP_URL;
  try {
    const rows = await app({ '/api/today': [401, 'application/json'], '/api/admin/keys': [200, 'application/json'] }, async (b) => { process.env.APP_URL = b; return verifyBase(b, 'k'); });
    assert.deepEqual(bad(rows), ['/api/today']);
  } finally { if (keep === undefined) delete process.env.APP_URL; else process.env.APP_URL = keep; }
});

/** 진짜 서버 코드를 시험용 DB 위에 띄우고 자동 배포와 똑같이 열쇠 없이 점검한다 → 틀린 경로들 */
async function realServer(over = {}, breakDb = () => {}) {
  const DB = fakeD1();
  breakDb(DB);
  const env = { DB, IMG: { get: async () => 'x' }, API_TOKEN: 'admin-token-32-chars-long-xxxxxxx', ...over };
  const srv = http.createServer(async (q, r) => {
    const page = !q.url.startsWith('/api/') && !q.url.startsWith('/img/'); // 화면 파일은 Cloudflare 가 직접 준다
    const res = page ? new Response('x', { headers: { 'content-type': TYPES[q.url] } }) : await worker.fetch(new Request(`https://x.test${q.url}`, { headers: q.headers }), env, { waitUntil() {} });
    r.writeHead(res.status, Object.fromEntries(res.headers)).end(Buffer.from(await res.arrayBuffer()));
  });
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const err = console.error;
  console.error = () => {}; // 서버가 남기는 오류 기록
  try { return bad(await verifyBase(`http://127.0.0.1:${srv.address().port}`, '')); } finally { console.error = err; srv.close(); }
}

test('진짜 서버: 정상이면 열쇠 없는 점검을 통과한다', async () => {
  assert.deepEqual(await realServer(), []);
});
test('진짜 서버: DB 가 끊겼거나, 오늘 화면이 쓰는 칸이 DB 에 없거나, 관리 열쇠가 빠졌으면 열쇠 없이도 잡는다', async () => {
  assert.deepEqual(await realServer({}, (db) => { db.prepare = () => { throw new Error('connection refused'); }; }), ['/api/health']);
  assert.deepEqual(await realServer({}, (db) => db.raw.exec('ALTER TABLE words DROP COLUMN gram')), ['/api/health']);
  assert.deepEqual(await realServer({ API_TOKEN: '' }), ['/api/health']);
});

/** 볼 때마다 results 를 차례로 답하는 점검(마지막 것은 계속) → [통과했나, 본 횟수, 기다린 초] */
async function watch(...results) {
  let n = 0, waited = 0;
  const r = await verifyDeployed(async () => ({ ok: results[Math.min(n++, results.length - 1)], bad: [] }), async (s) => void (waited += s));
  return [r.ok, n, waited];
}
test('배포 직후 점검: 기다렸다 보고, 두 번 이어서 맞아야 통과한다(첫 답은 옛 버전일 수 있다)', async () => {
  assert.deepEqual(await watch(true), [true, 2, 25]);
  assert.deepEqual(await watch(false, true), [true, 3, 35]);
  assert.deepEqual(await watch(true, false), [false, 6, 65]); // 옛 버전은 맞고 새 버전은 고장
  assert.deepEqual(await watch(false, false, false, false, false, true), [true, 7, 75]); // 여섯 번째에 처음 맞으면 한 번 더
  assert.equal((await watch(true, false, true, false, true, false))[0], false);
});
