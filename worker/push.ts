// 웹 푸시: 기기 구독 목록(KV `_push`)과 발송. D1 에 두지 않는다 — 매일 D1 내보내기와 섞이지 않게(웹훅 `_webhook` 과 같은 규칙).
import { buildPushPayload } from '@block65/webcrypto-web-push';
import type { Env } from './env.ts';

export const PUSH_KEY = '_push';
/** 기기 상한. 넘치면 오래된 것부터 뺀다 */
export const MAX_SUBS = 10;

export interface Sub {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  added: string;
  /** v14 N1: 화면이 보낸 기기 이름(아이폰 홈 화면 앱 · PC 크롬 …) */
  label?: string;
  /** 등록한 주소(worty.pages.dev · 옛 wortling.e-hcg.workers.dev) */
  origin?: string;
  /** 마지막으로 앱을 열어 다시 올린 때 */
  seen?: string;
  /** 마지막으로 푸시 서비스가 받아 간 때 · 마지막 실패(상태 코드) */
  last_ok?: string;
  last_err?: string;
}

/** 기기 id = 구독 주소 SHA-256 앞 16자(화면도 같은 방법으로 「이 기기」를 찾는다) */
export async function subId(endpoint: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return [...new Uint8Array(d)].slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('');
}
/** sw.js 가 받는 모양(type 이라야 라이브러리의 JSON 형에 맞는다) */
export type PushMsg = {
  title: string;
  body: string;
  image: string | null;
  url: string;
  tag: string;
  /** 알림 아래 누름 버튼(안드로이드·PC 크롬). later = 1시간 뒤 다시(A2) */
  actions?: Array<{ action: 'open' | 'later'; title: string }>;
  /** notifications.id 와 그 행의 action_key — 서비스 워커가 「1시간 뒤」를 보낼 때 쓴다(접속 키가 없어서) */
  nid?: number;
  key?: string;
};
export interface PushResult {
  ok: boolean;
  /** 푸시 서비스가 받아 간 기기 수(폰 화면에 떴는지까지는 모름) */
  sent: number;
  failed: number;
  /** 404·410 이라 목록에서 지운 수 */
  gone: number;
  error?: string;
}

/** 목록이 깨져 있으면(손으로 고친 KV 등) 빈 목록 — 등록 주소가 500 으로 막히지 않게 */
export async function readSubs(env: Env): Promise<Sub[]> {
  try {
    const v = await env.IMG.get<unknown>(PUSH_KEY, 'json');
    return Array.isArray(v) ? (v as Sub[]) : [];
  } catch {
    return [];
  }
}
export async function writeSubs(env: Env, subs: Sub[]): Promise<void> {
  if (subs.length) await env.IMG.put(PUSH_KEY, JSON.stringify(subs));
  else await env.IMG.delete(PUSH_KEY);
}

/** 브라우저가 실제로 쓰는 푸시 서비스만 받는다 — 아무 주소나 받으면 Worker 가 남의 서버로 요청을 보내게 된다 */
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;
export const pushUrl = (s: unknown): boolean => {
  try {
    const u = new URL(String(s));
    return u.protocol === 'https:' && !u.port && !u.username && !u.password && PUSH_HOSTS.test(u.hostname);
  } catch {
    return false;
  }
};

/**
 * 지금 앱키로 쓰는 기기만: 앱키를 새로 만든 뒤(app_keys.created_at) 다시 올리지 않은 기기와 푸시 서비스가 아닌 주소는 뺀다.
 * KV 는 잠깐 옛 목록을 줄 수 있어 목록을 지우는 대신 DB 시각으로 가른다 — 목록을 읽는 곳은 모두 이 함수를 쓴다.
 */
export async function liveSubs(env: Env): Promise<Sub[]> {
  const [subs, row] = await Promise.all([
    readSubs(env),
    env.DB.prepare('SELECT created_at FROM app_keys WHERE name = ?').bind('app').first<{ created_at: string }>(),
  ]);
  const cut = Date.parse(row?.created_at ?? '');
  return subs.filter((s) => pushUrl(s?.endpoint) && (Number.isNaN(cut) || Date.parse(s.seen ?? s.added) >= cut));
}

/** summarize(payload) → 폰 알림. 본문 300자까지, 링크 없으면 오늘 카드, tag = 종류(같은 종류는 폰에서 하나로 겹침) */
export function pushMessage(
  s: { title: string; body: string; image: string | null; link: string | null },
  kind: string,
  appUrl: string,
  row?: { nid: number; key: string },
): PushMsg {
  const body = s.body.length > 300 ? s.body.slice(0, 299) + '…' : s.body;
  const msg: PushMsg = { title: s.title, body, image: s.image, url: s.link ?? `${appUrl}/#/today`, tag: kind };
  // 저녁 알림만 「1시간 뒤」(하루 한 번 — 미룬 알림 evening_later 에는 안 붙임)
  if (kind === 'evening' && row) Object.assign(msg, { actions: [{ action: 'open', title: '지금 하기' }, { action: 'later', title: '1시간 뒤' }], ...row });
  return msg;
}

/** 모든 기기로 보내기. 404·410 기기는 목록에서 지운다. 하나라도 가면 ok. */
export async function pushAll(env: Env, msg: PushMsg): Promise<PushResult> {
  const subs = await liveSubs(env);
  if (!subs.length) return { ok: false, sent: 0, failed: 0, gone: 0, error: 'no_subscription' };
  if (!env.VAPID_PRIVATE_KEY) return { ok: false, sent: 0, failed: subs.length, gone: 0, error: 'no_vapid' };
  const vapid = { subject: env.VAPID_SUBJECT, publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY };
  const errors: string[] = [];
  const gone = new Set<string>();
  const okAt = new Map<string, string>();
  const errAt = new Map<string, string>();
  let sent = 0;
  await Promise.all(
    subs.map(async (s) => {
      try {
        const p = await buildPushPayload(
          { data: msg, options: { ttl: 12 * 3600, urgency: 'high' } },
          { endpoint: s.endpoint, expirationTime: null, keys: s.keys },
          vapid,
        );
        const res = await fetch(s.endpoint, { ...p, signal: AbortSignal.timeout(10_000) }); // 멈춘 푸시 서비스가 기록을 붙잡지 않게
        if (res.ok) {
          okAt.set(s.endpoint, new Date().toISOString());
          return void sent++;
        }
        if (res.status === 404 || res.status === 410) gone.add(s.endpoint);
        errAt.set(s.endpoint, `${new Date().toISOString()} ${res.status}`);
        errors.push(`${res.status} ${(await res.text()).slice(0, 200)}`.trim());
      } catch (e) {
        errAt.set(s.endpoint, `${new Date().toISOString()} ${String(e).slice(0, 60)}`);
        errors.push(String(e));
      }
    }),
  );
  // 보내는 사이 새로 붙은 기기를 지우지 않게 다시 읽고 거른다 + 기기마다 마지막 성공 · 실패(v14 N1). KV 쓰기는 알림 한 통에 한 번
  const now = await liveSubs(env);
  await writeSubs(
    env,
    now
      .filter((s) => !gone.has(s.endpoint))
      .map((s) => ({ ...s, ...(okAt.has(s.endpoint) ? { last_ok: okAt.get(s.endpoint) } : {}), ...(errAt.has(s.endpoint) ? { last_err: errAt.get(s.endpoint) } : {}) })),
  );
  const failed = subs.length - sent;
  return { ok: sent > 0, sent, failed, gone: gone.size, ...(failed ? { error: errors.join('; ').slice(0, 300) } : {}) };
}
