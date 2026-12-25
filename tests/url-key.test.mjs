// 주소로 들어온 앱키(src/api.ts takeTokenFromUrl): 꼴이 맞을 때만, 다른 앱키가 있으면 먼저 묻기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

// 화면 코드의 import.meta.env(vite)를 빈 값으로
register('data:text/javascript,' + encodeURIComponent(`
export async function load(url, ctx, next) {
  const r = await next(url, ctx);
  return url.endsWith('/src/api.ts') ? { ...r, source: String(r.source).replaceAll('import.meta.env', '({})') } : r;
}`));
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, String(v)), removeItem: (k) => void store.delete(k) };
const { takeTokenFromUrl } = await import('../src/api.ts');

const A = 'WORTY-7K3M-92QF-PX4A';
const B = 'WORTY-0000-1111-2222';
const LEGACY = 'admin-token-32-chars-long-xxxxxxx';
/** 저장된 키 saved 로 그 주소를 열기 → 돌려준 값 · 저장된 키 · 남은 주소 */
function open(saved, url) {
  store.clear();
  if (saved) store.set('worty.token', saved);
  const u = new URL(url, 'https://worty.pages.dev');
  let left = u.pathname + u.search + u.hash;
  globalThis.location = u;
  globalThis.history = { replaceState: (_s, _t, next) => (left = next) };
  return { r: takeTokenFromUrl(), key: store.get('worty.token') ?? null, left };
}

test('꼴이 틀린 키는 저장하지 않고 주소에서만 지운다', () => {
  for (const url of ['/?k=x', '/#/today?k=x', '/?k=' + LEGACY]) {
    const o = open(A, url);
    assert.equal(o.key, A, url);
    assert.deepEqual(o.r, { joinCode: null, askKey: null }, url);
    assert.ok(!o.left.includes('k='), url);
    assert.equal(open(null, url).key, null, url);
  }
});

test('다른 앱키가 저장돼 있으면 그대로 두고 askKey 로 돌려준다', () => {
  for (const saved of [A, LEGACY]) {
    const o = open(saved, '/#/settings?k=' + B);
    assert.equal(o.key, saved);
    assert.deepEqual(o.r, { joinCode: null, askKey: B });
    assert.equal(o.left, '/#/settings');
  }
});

test('바탕화면 바로가기: 저장된 키가 없거나 같은 키면 묻지 않고 바로 들어간다', () => {
  for (const saved of [null, A]) {
    const o = open(saved, '/#/settings?k=' + encodeURIComponent(A));
    assert.equal(o.key, A);
    assert.deepEqual(o.r, { joinCode: null, askKey: null });
    assert.equal(o.left, '/#/settings');
  }
  assert.deepEqual(open(A, '/?c=ABCD').r, { joinCode: 'ABCD', askKey: null });
  assert.deepEqual(open(A, '/#/today').r, { joinCode: null, askKey: null });
});

test('묻는 화면: 동의했을 때만 저장한다 · 바깥 링크는 https 만 새 창으로 · 나갈 때 주소를 넘기지 않는다', () => {
  const src = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8').replace(/\r/g, '');
  assert.match(src('src/main.tsx'), /const \{ joinCode, askKey \} = takeTokenFromUrl\(\)[\s\S]*askKey=\{askKey\}/);
  assert.equal(src('src/App.tsx').split('setToken(newKey)').length, 2);
  assert.match(src('src/screens/Inbox.tsx'), /else if \(u\.protocol === 'https:'\) window\.open/);
  assert.match(src('public/_headers'), /^\/\*\n(?: {2}.*\n)*? {2}Referrer-Policy: same-origin$/m);
});
