// 배포 점검(scripts/verify-deploy.mjs): 자동 배포는 열쇠 없이 점검한다(빌드 서버에 비밀값을 두지 않음).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { verifyBase } from '../scripts/verify-deploy.mjs';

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
