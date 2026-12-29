// Worker 관리 API · 디스코드 알림 · 날짜 — words.yml 의 news.mjs · review.mjs 가 같이 쓴다.
// 알림은 daily.mjs · update.mjs 도 여기 것을 쓴다. .env 가 있으면 읽고, Actions 에서는 비밀값 환경변수.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { homedir } from 'node:os';
import { platformError } from './retry.mjs';
import { failLines, failStreak, tellOn } from './streak.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(path.join(ROOT, '.env'));
const APP_URL = (process.env.APP_URL || '').replace(/\/$/, '');
const TOKEN = process.env.API_TOKEN || '';

export function requireEnv() {
  if (!APP_URL || !TOKEN) throw new Error('APP_URL · API_TOKEN 이 없다(.env 또는 Actions 비밀값)');
}

/** 관리 API. AI 를 기다리는 사이 묵은 연결이 끊기면 한 번 다시 · 앱 서버까지 못 간 5xx 는 3초 · 10초 뒤 두 번 더(v14 W1) */
export async function api(p, { method = 'GET', body } = {}, retries = 2) {
  const init = {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  };
  let res;
  try {
    res = await fetch(APP_URL + p, init);
  } catch (e) {
    console.error(`재시도 ${method} ${p}: ${e.cause?.code || e.message}`);
    await new Promise((r) => setTimeout(r, 2000));
    res = await fetch(APP_URL + p, init);
  }
  const text = await res.text();
  if (!res.ok && retries > 0 && platformError(res.status, text)) {
    console.error(`재시도 ${method} ${p}: ${res.status}`);
    await new Promise((r) => setTimeout(r, retries === 2 ? 3000 : 10000));
    return api(p, { method, body }, retries - 1);
  }
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${/^\s*</.test(text) ? '(HTML 오류 쪽지)' : text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/**
 * 디스코드 알림. 웹훅 주소가 있으면 그쪽(이름 「Worty 운영」), 없으면 이 PC 의 AI_CLI 알리미. 보냈으면 true.
 * 오류는 같은 단계가 이어서 실패하면 1 · 3 · 10 · 17일째에만(두 달 넘으면 월요일마다) 보내고 며칠째인지와 할 일을 적는다(streak.mjs). 못 세면 늘 보낸다.
 */
export async function notify(type, title, desc) {
  const s = type === 'error' ? await failStreak().catch(() => null) : null;
  if (s && !tellOn(s)) {
    console.log(`디스코드 알림 건너뜀(${s.n}일째 이어진 실패): ${title}`);
    return true;
  }
  const more = type === 'error' ? await failLines(s).catch(() => []) : [];
  // v13 G2: 보낸 결과를 실행 기록에 한 줄(주소·본문은 안 찍음) — 「조용함」이 정상인지 알림 빠짐인지 가리려고
  const ok = await sendNotify(type, s?.n > 1 ? `${title}, ${s.over ? `${s.n - 1}일 넘음` : `${s.n}일째`}` : title, [String(desc).slice(0, 1200), ...more].join('\n')).catch(() => false);
  console.log(`디스코드 알림 ${ok ? '보냄' : '실패'}: ${title}`);
  return ok;
}
async function sendNotify(type, title, desc) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) {
    const notifier = path.join(homedir(), 'AI_CLI/scripts/discord-notify.js');
    if (!existsSync(notifier)) return false;
    const r = spawnSync(process.execPath, [notifier, 'send'], { input: JSON.stringify({ type, title, desc, cli: 'claude' }), encoding: 'utf8', windowsHide: true, timeout: 20000 });
    return r.status === 0;
  }
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'Worty 운영', content: `**${title}**\n${desc}`.slice(0, 1900), allowed_mentions: { parse: [] } }) });
  return res.ok;
}

export const kstDay = (d = new Date()) => new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

/** GitHub Actions 단계 출력(steps.<id>.outputs.<name>). Actions 밖이면 아무것도 안 함 */
export function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}
