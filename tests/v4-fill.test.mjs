// 판 4 과제 20 ✦: 단어 추가 「뜻, 예문 채우기」(worker/fill.ts). 진짜 Gemini 는 부르지 않는다(fetch 바꿔 끼움)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { fakeD1 } from './d1.mjs';
import { createPgDb } from '../worker/db.ts';

register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }', shortCircuit: true };
  return next(spec, ctx);
}`));
crypto.subtle.timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));
const { default: worker } = await import('../worker/index.ts');
const { parseFill, fillPrompt, FILL_MODEL } = await import('../worker/fill.ts');

const env = (extra = {}) => ({ DB: fakeD1(), IMG: { get: async () => null, put: async () => undefined }, API_TOKEN: 't', APP_URL: 'https://x.test', SCHED: { idFromName: () => 'x', get: () => ({ ensure: async () => ({}) }) }, ...extra });
async function call(e, method, path, body) {
  const init = { method, headers: { authorization: 'Bearer t', 'content-type': 'application/json' } };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await worker.fetch(new Request('https://x.test' + path, init), e, { waitUntil() {} });
  return { status: res.status, body: await res.json() };
}
async function pgDb() {
  const pg = new PGlite();
  await pg.exec(readFileSync(new URL('../scripts/db/schema.pg.sql', import.meta.url), 'utf8'));
  const wrap = (q) => async (text, params) => {
    const r = await q.query(text, params, { parsers: { 20: Number, 1700: Number } });
    return Object.assign(r.rows, { count: r.affectedRows ?? 0 });
  };
  return createPgDb({ exec: wrap(pg), begin: (fn) => pg.transaction((tx) => fn(wrap(tx))) }, {});
}
const gem = (obj) => ({ candidates: [{ content: { parts: [{ text: typeof obj === 'string' ? obj : JSON.stringify(obj) }] } }] });

/** fetch 를 잠시 바꿔 끼운다(부른 주소, 헤더를 적는다) */
async function withFetch(reply, fn) {
  const real = globalThis.fetch;
  const seen = [];
  globalThis.fetch = async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers ?? {}, body: init?.body ? JSON.parse(init.body) : null });
    return reply();
  };
  try {
    await fn(seen);
  } finally {
    globalThis.fetch = real;
  }
}

test('✦ 열쇠 없음: enabled false, 채우기는 503 no_key(바깥 부르지 않음)', async () => {
  const e = env();
  assert.deepEqual((await call(e, 'GET', '/api/fill')).body, { enabled: false });
  await withFetch(() => new Response('{}'), async (seen) => {
    const r = await call(e, 'POST', '/api/fill', { text: 'Ermittlung' });
    assert.equal(r.status, 503);
    assert.equal(r.body.error, 'no_key');
    assert.equal(seen.length, 0);
  });
});

test('✦ 접속 키 없이는 못 부른다, 글 규칙 어기면 400', async () => {
  const e = env({ GEMINI_API_KEY: 'k-test' });
  const res = await worker.fetch(new Request('https://x.test/api/fill', { method: 'POST', body: '{"text":"Plan"}' }), e, { waitUntil() {} });
  assert.equal(res.status, 401);
  assert.equal((await call(e, 'POST', '/api/fill', { text: 'https://tagesschau.de' })).status, 400);
  assert.equal((await call(e, 'POST', '/api/fill', { text: '' })).status, 400);
});

test('✦ 열쇠 있음: 헤더로 열쇠, 뜻, 예문, 외울 거리', async () => {
  const e = env({ GEMINI_API_KEY: 'k-test' });
  assert.deepEqual((await call(e, 'GET', '/api/fill')).body, { enabled: true });
  const reply = gem({ meaning: '수사, 조사', example: 'Die Ermittlung dauert noch an.', example_ko: '수사가 아직 이어지고 있다.', memo: 'ermitteln(알아내다) + -ung' });
  await withFetch(() => Response.json(reply), async (seen) => {
    const r = await call(e, 'POST', '/api/fill', { text: 'Ermittlung' });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { meaning: '수사, 조사', example: 'Die Ermittlung dauert noch an.', example_ko: '수사가 아직 이어지고 있다.', memo: 'ermitteln(알아내다) + -ung' });
    assert.equal(seen.length, 1);
    assert.ok(seen[0].url.includes(FILL_MODEL) && !seen[0].url.includes('k-test'), '열쇠는 주소에 넣지 않는다');
    assert.equal(seen[0].headers['x-goog-api-key'], 'k-test');
    assert.ok(seen[0].body.contents[0].parts[0].text.includes('낱말: Ermittlung'));
  });
});

test('✦ 바깥 오류: 429 → ai_busy, 그 밖 → 502 ai_failed, 깨진 답도 502(바깥 문구 안 넘김)', async () => {
  const e = env({ GEMINI_API_KEY: 'k-test' });
  await withFetch(() => Response.json({ error: { message: 'quota k-test' } }, { status: 429 }), async () => {
    const r = await call(e, 'POST', '/api/fill', { text: 'Plan' });
    assert.equal(r.status, 429);
    assert.equal(r.body.error, 'ai_busy');
    assert.ok(!JSON.stringify(r.body).includes('k-test'));
  });
  await withFetch(() => Response.json({ error: { message: 'bad key' } }, { status: 400 }), async () => {
    const r = await call(e, 'POST', '/api/fill', { text: 'Plan' });
    assert.equal(r.status, 502);
    assert.equal(r.body.error, 'ai_failed');
  });
  await withFetch(() => Response.json(gem('모르겠어요')), async () => {
    assert.equal((await call(e, 'POST', '/api/fill', { text: 'Plan' })).status, 502);
  });
  await withFetch(() => {
    throw new Error('network');
  }, async () => {
    assert.equal((await call(e, 'POST', '/api/fill', { text: 'Plan' })).status, 502);
  });
});

test('✦ parseFill: 울타리, 배열, 길이 자르기, 뜻 없으면 null', () => {
  assert.deepEqual(parseFill(gem('```json\n{"meaning":"계획","example":"","example_ko":"","memo":""}\n```')), { meaning: '계획', example: '', example_ko: '', memo: '' });
  assert.equal(parseFill(gem([{ meaning: '계획', memo: 3 }])).memo, '');
  assert.equal(parseFill(gem({ meaning: 'x'.repeat(200) })).meaning.length, 80);
  assert.equal(parseFill(gem({ meaning: '  ', example: 'a' })), null);
  assert.equal(parseFill(null), null);
  assert.equal(parseFill({ candidates: [{ content: { parts: [{ text: '{"meaning":"생각","x":1}', thought: true }, { text: '{"meaning":"계획"}' }] } }] }).meaning, '계획');
  assert.ok(fillPrompt('in Kraft treten').endsWith('낱말: in Kraft treten'));
});

test('✦ 하루 100번까지: 채우기와 영어 단어 넣기가 같이 세고, 다음 날 다시 1 부터', async () => {
  for (const db of [fakeD1(), await pgDb()]) {
    const e = env({ GEMINI_API_KEY: 'k-test', DB: db });
    await withFetch(() => Response.json(gem({ meaning: '계획', example: '', example_ko: '', memo: '' })), async (seen) => {
      assert.equal((await call(e, 'POST', '/api/fill', { text: 'Plan' })).status, 200);
      const row = () => db.prepare("SELECT value FROM settings WHERE key = 'fill_day'").first();
      const first = (await row()).value;
      assert.match(first, /^\d{4}-\d\d-\d\d 1$/);
      await db.prepare("UPDATE settings SET value = ? WHERE key = 'fill_day'").bind(`${first.slice(0, 10)} 98`).run();
      assert.equal((await call(e, 'POST', '/api/requests?lang=en', { text: 'thorough' })).status, 200);
      assert.equal((await call(e, 'POST', '/api/fill', { text: 'Plan' })).status, 200);
      assert.equal(seen.length, 3);
      for (const [path, body] of [['/api/fill', { text: 'Plan' }], ['/api/requests?lang=en', { text: 'deadline' }]]) {
        const r = await call(e, 'POST', path, body);
        assert.deepEqual([r.status, r.body.error], [429, 'ai_busy'], path);
      }
      assert.equal(seen.length, 3, '상한 뒤에는 AI 를 부르지 않는다');
      // 뜻을 직접 적은 단어는 AI 없이도 들어간다
      assert.equal((await call(e, 'POST', '/api/requests?lang=en', { text: 'deadline', meaning: '마감' })).status, 200);
      await db.prepare("UPDATE settings SET value = '2020-01-01 500' WHERE key = 'fill_day'").run();
      assert.equal((await call(e, 'POST', '/api/fill', { text: 'Plan' })).status, 200);
      assert.equal((await row()).value, first);
      assert.equal((await call(e, 'GET', '/api/settings')).status, 200);
    });
  }
});
