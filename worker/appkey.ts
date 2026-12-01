// 앱키 입장(v14 E1, 2026-12-01). 폰·PC 가 들어올 때 쓰는 열쇠를 자동 작업용 관리 열쇠(API_TOKEN)와 나눈다.
// - 앱키 꼴: WORTY-XXXX-XXXX-XXXX(Crockford base32 12자 = 60비트). 서버에는 HMAC(API_TOKEN, 앱키) 와 끝 4자만 둔다(app_keys).
// - 관리 열쇠는 모든 길, 앱키는 /api/admin/* 를 뺀 길 + 앱이 쓰는 그림 고르기 길만(index.ts APP_ADMIN).
// - QR 로 들어오기: 앱키를 가진 기기가 5분짜리 한 번용 번호를 받는다. 번호로 잠근 앱키만 pair_codes 에 두고, 쓰면 DELETE … RETURNING 으로 그 자리에서 지운다.
import type { Env } from './env.ts';
import { HttpError, bad } from './http.ts';

export type Role = 'admin' | 'app' | null;

const ALPHA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford base32(I · L · O · U 없음)
export const KEY_RE = /^WORTY-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
export const PAIR_TTL_MS = 5 * 60_000;
const enc = new TextEncoder();

function randomBase32(n: number): string {
  const b = crypto.getRandomValues(new Uint8Array(n));
  let s = '';
  for (const x of b) s += ALPHA[x & 31]; // 256 은 32 의 배수라 치우침 없음
  return s;
}

export function newKey(): string {
  const r = randomBase32(12);
  return `WORTY-${r.slice(0, 4)}-${r.slice(4, 8)}-${r.slice(8)}`;
}

/** 손으로 친 앱키를 바른 꼴로: 대문자 · 띄어쓰기와 줄표 무시 · 헷갈리는 글자(O→0, I·L→1). 앱키 꼴이 아니면 null */
export function normalizeKey(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  const m = s.match(/^W0RTY([0-9A-HJKMNP-TV-Z]{12})$/) ?? s.match(/^WORTY([0-9A-HJKMNP-TV-Z]{12})$/);
  if (!m) return null;
  return `WORTY-${m[1].slice(0, 4)}-${m[1].slice(4, 8)}-${m[1].slice(8)}`;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function keyHash(env: Env, key: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', enc.encode(env.API_TOKEN), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(key)));
}
const sha256Hex = async (s: string) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** 같은 시간 비교(길이가 달라도 해시 뒤 비교) */
async function same(a: string, b: string): Promise<boolean> {
  const [x, y] = await Promise.all([a, b].map((s) => crypto.subtle.digest('SHA-256', enc.encode(s))));
  return crypto.subtle.timingSafeEqual(x, y);
}

// 요청마다 DB 를 묻지 않게 30초 기억(새로 만들면 바로 지움). 격리 단위라 다른 격리는 최대 30초 늦게 앎
let cache: { hash: string | null; at: number } | null = null;
const CACHE_MS = 30_000;
export const clearKeyCache = () => void (cache = null);

async function storedHash(env: Env, fresh = false): Promise<string | null> {
  if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.hash;
  const row = await env.DB.prepare("SELECT hash FROM app_keys WHERE name = 'app'").first<{ hash: string }>();
  cache = { hash: row?.hash ?? null, at: Date.now() };
  return cache.hash;
}

/** Authorization: Bearer … → 관리 열쇠 · 앱키 · 없음 */
export async function roleOf(req: Request, env: Env): Promise<Role> {
  if (!env.API_TOKEN) return null;
  const h = req.headers.get('authorization') ?? '';
  if (!h.startsWith('Bearer ')) return null;
  const got = h.slice(7).trim();
  if (await same(got, env.API_TOKEN)) return 'admin';
  const key = normalizeKey(got);
  if (!key) return null;
  // 쓰기 요청(앱키 새로 만들기 · QR 번호 · 설정 · 채점)은 기억값 없이 DB 를 다시 본다 — 새로 만든 뒤 다른 격리에서 옛 앱키가 30초 동안 쓰기를 못 하게
  const want = await storedHash(env, req.method !== 'GET' && req.method !== 'HEAD');
  if (!want) return null;
  return (await same(await keyHash(env, key), want)) ? 'app' : null;
}

export interface AppKeyState {
  set: boolean;
  hint: string | null;
  created_at: string | null;
  /** 이 요청이 무엇으로 들어왔나 — admin 이면 화면이 「앱키로 바꾸기」를 보여 준다 */
  role: Role;
}

export async function appKeyState(env: Env, role: Role): Promise<AppKeyState> {
  const row = await env.DB.prepare("SELECT hint, created_at FROM app_keys WHERE name = 'app'").first<{ hint: string; created_at: string }>();
  return { set: Boolean(row), hint: row?.hint ?? null, created_at: row?.created_at ?? null, role };
}

/** 새 앱키(처음 만들기 · 새로 만들기). 옛 앱키 · 남은 한 번용 번호는 바로 못 쓰게 된다. 앱키 값은 이 응답에만 실린다 */
export async function rotateKey(env: Env, role: Role, now = new Date()): Promise<{ key: string; hint: string; created_at: string }> {
  // 처음 만들기는 관리 열쇠로만(앱키가 없으면 앱키로 들어올 수도 없다). 있으면 앱키 가진 기기도 새로 만들 수 있다
  if (role !== 'admin' && role !== 'app') throw new HttpError(401, 'unauthorized');
  const key = newKey();
  const hint = key.slice(-4);
  const at = now.toISOString();
  const hash = await keyHash(env, key);
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO app_keys(name, hash, hint, created_at) VALUES ('app', ?, ?, ?) ON CONFLICT(name) DO UPDATE SET hash = excluded.hash, hint = excluded.hint, created_at = excluded.created_at",
    ).bind(hash, hint, at),
    env.DB.prepare('DELETE FROM pair_codes'),
  ]);
  clearKeyCache();
  return { key, hint, created_at: at };
}

async function pairKey(code: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode(`worty-pair:${code}`));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** QR 한 번용 번호(16자 = 80비트, 5분). 앱키로 들어온 기기만 — 번호 뒤에 잠글 앱키 값이 그 요청에 있어야 한다 */
export async function createPair(req: Request, env: Env, role: Role, now = new Date()): Promise<{ code: string; expires_at: string }> {
  if (role !== 'app') throw new HttpError(403, 'need_app_key');
  const key = normalizeKey((req.headers.get('authorization') ?? '').slice(7))!;
  const code = randomBase32(16);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await pairKey(code), enc.encode(key)));
  const sealed = b64u(new Uint8Array([...iv, ...ct]));
  const at = now.toISOString();
  const expires = new Date(now.getTime() + PAIR_TTL_MS).toISOString();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM pair_codes WHERE expires_at < ?').bind(at),
    env.DB.prepare('INSERT INTO pair_codes(code_hash, sealed, expires_at) VALUES (?, ?, ?)').bind(await sha256Hex(code), sealed, expires),
  ]);
  return { code, expires_at: expires };
}

/** 번호 → 앱키. 한 번 쓰면 지워진다(같은 번호로 두 기기가 동시에 와도 하나만 받음) */
export async function joinPair(env: Env, rawCode: unknown, now = new Date()): Promise<{ key: string }> {
  const code = typeof rawCode === 'string' ? rawCode.toUpperCase().replace(/[\s-]/g, '') : '';
  if (!/^[0-9A-HJKMNP-TV-Z]{16}$/.test(code)) throw bad('bad_code');
  const row = await env.DB.prepare('DELETE FROM pair_codes WHERE code_hash = ? AND expires_at > ? RETURNING sealed')
    .bind(await sha256Hex(code), now.toISOString())
    .first<{ sealed: string }>();
  if (!row) throw new HttpError(404, 'code_expired');
  const b = unb64u(row.sealed);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12) }, await pairKey(code), b.slice(12));
  return { key: new TextDecoder().decode(pt) };
}
