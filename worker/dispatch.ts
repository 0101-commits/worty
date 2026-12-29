// 자동 작업 깨우기(v14 S1, 2026-12-01). 깃허브 예약(cron)이 4~10시간씩 늦게 돌아(아침 요약이 낮 12~16시)
// 정시에 울리는 Durable Object 알람이 깃허브 작업을 직접 시작한다(workflow_dispatch).
// - 공부 알림 시계(alarm.ts Scheduler)와 따로 둔다: 여기서 무엇이 실패해도 공부 알림은 그대로.
// - 깃허브 열쇠(GH_DISPATCH_TOKEN, 이 저장소 Actions 권한만)가 없으면 아무것도 안 하고 기록만 남긴다 — 그동안은 예전 예약(cron)이 돈다.
// - 같은 칸(날짜 + 시각)은 한 번만 보낸다. 알람이 늦게 울려도 지난 칸을 2시간 안이면 보낸다(그보다 늦으면 다음 날로).
// - 깨우기가 일시 오류(5xx · 429 · 연결 오류)로 실패하면 그 칸은 「보냄」으로 적지 않고 RETRY_MS 뒤 알람을 따로 맞춰 다시(MAX_TRIES 까지).
//   예전엔 실패도 보냄으로 적어 다음 칸(몇 시간 뒤)까지 다시 깨우지 않았다(12-11 검수). 영구 오류(401 · 404 …)는 같은 요청을 되풀이하지 않고 바로 그만둔다.
//   5xx · 시간 초과는 깃허브가 이미 받아 런을 만들었을 수 있어, 다시 보내기 전에 앞 시도 뒤 시작된 런이 있는지 본다(startedSince — 같은 작업이 두 번 돌지 않게).
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';
import { webhookUrl } from './notify.ts';
import { opsPayload, send } from './discord.ts';

const REPO = '0101-commits/worty';
const KST = 9 * 3_600_000;
const LATE_OK_MS = 2 * 3_600_000;
/** 실패한 칸을 다시 깨우기까지 기다림 · 한 칸에 시도하는 횟수 상한 */
export const RETRY_MS = 5 * 60_000;
export const MAX_TRIES = 3;

/** 몇 분 뒤 다시 보내 볼 실패인가: 연결 오류 · 깃허브 쪽 일시 오류(5xx · 429 · 408). 401 · 403 · 404 · 422 는 다시 보내도 같다 */
export function retryable(result: string): boolean {
  if (result.startsWith('error:')) return true;
  const code = Number(/^failed:(\d{3})/.exec(result)?.[1]);
  return code >= 500 || code === 429 || code === 408;
}

export interface Job {
  file: string;
  /** 한국 시각 HH:MM */
  hm: string;
  /** 한국 요일(0 = 일요일). 없으면 매일 */
  days?: number[];
  inputs?: Record<string, string>;
}

// 예전 cron 과 같은 일(시각만 정시로). level-audit(매달)은 늦어도 상관없어 cron 그대로
export const JOBS: Job[] = [
  { file: 'kaggle-draw.yml', hm: '03:20', inputs: { mode: 'auto', n: '250' } },
  { file: 'words.yml', hm: '05:15' },
  { file: 'summary.yml', hm: '08:30' },
  { file: 'article.yml', hm: '11:05', days: [1, 2, 3, 4, 5], inputs: { slot: 'morning' } },
  { file: 'daily.yml', hm: '12:15' },
  { file: 'kaggle-draw.yml', hm: '12:50', inputs: { mode: 'collect', n: '250' } },
  { file: 'kaggle-draw.yml', hm: '16:50', inputs: { mode: 'collect', n: '250' } },
  { file: 'article.yml', hm: '17:35', days: [1, 2, 3, 4, 5], inputs: { slot: 'afternoon' } },
  { file: 'kaggle-draw.yml', hm: '20:50', inputs: { mode: 'collect', n: '250' } },
];

/** 칸 이름(같은 칸은 한 번만): 한국 날짜 + 시각 + 파일 */
export const slotKey = (j: Job, at: number) => `${new Date(at + KST).toISOString().slice(0, 10)} ${j.hm} ${j.file}`;

/** now 뒤(같거나 늦은) 가장 가까운 칸들의 시각과 일 목록 */
export function nextSlots(now: number, jobs = JOBS): { at: number; jobs: Job[] } {
  let best = Infinity;
  let list: Job[] = [];
  for (const j of jobs) {
    const [h, m] = j.hm.split(':').map(Number);
    for (let d = 0; d < 8; d++) {
      const k = new Date(now + KST);
      const at = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + d, h, m) - KST;
      const dow = new Date(at + KST).getUTCDay();
      if (at < now || (j.days && !j.days.includes(dow))) continue;
      if (at < best) [best, list] = [at, [j]];
      else if (at === best) list.push(j);
      break;
    }
  }
  return { at: best, jobs: list };
}

/** now 기준으로 보낼 칸: 시각이 지났고 LATE_OK 안이며 아직 안 보낸 것 */
export function dueSlots(now: number, sent: Set<string>, jobs = JOBS): Array<{ job: Job; key: string }> {
  const out: Array<{ job: Job; key: string }> = [];
  for (const j of jobs) {
    const [h, m] = j.hm.split(':').map(Number);
    const k = new Date(now + KST);
    for (const d of [0, -1]) {
      const at = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate() + d, h, m) - KST;
      const dow = new Date(at + KST).getUTCDay();
      if (at > now || now - at > LATE_OK_MS || (j.days && !j.days.includes(dow))) continue;
      const key = slotKey(j, at);
      if (!sent.has(key)) out.push({ job: j, key });
    }
  }
  return out;
}

export interface DispatchMark {
  key: string;
  at: string;
  result: string;
  /** 다시 깨우기 전에 보니 앞 시도로 이미 런이 시작돼 있었음(다시 보내지 않음) */
  found?: true;
}

/** 다시 깨울 칸: 시도 횟수 · 첫 시도 시각(ms) */
type Tries = Record<string, { n: number; at: number }>;

const ghHeaders = (token: string) => ({
  authorization: `Bearer ${token}`,
  accept: 'application/vnd.github+json',
  'x-github-api-version': '2022-11-28',
  'user-agent': 'worty-alarm',
});

/**
 * since(ms) 뒤에 workflow_dispatch 로 시작된 이 작업의 런이 있는가. 앞 깨우기가 5xx · 시간 초과로 실패했어도 깃허브가 받았을 수 있다
 * (응답만 못 받음) — 그때 다시 보내면 같은 작업이 두 번 돈다. 목록을 못 읽으면 false(예전처럼 다시 보냄)
 */
export async function startedSince(token: string, job: Job, since: number): Promise<boolean> {
  try {
    const q = new URLSearchParams({ event: 'workflow_dispatch', per_page: '20', created: `>=${new Date(since).toISOString()}` });
    const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${job.file}/runs?${q}`, {
      headers: ghHeaders(token),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return false;
    const j = (await res.json()) as { workflow_runs?: Array<{ created_at?: string; event?: string }> };
    return (j.workflow_runs ?? []).some((r) => r.event === 'workflow_dispatch' && Date.parse(r.created_at ?? '') >= since);
  } catch {
    return false;
  }
}

export async function dispatchWorkflow(token: string, job: Job): Promise<string> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${job.file}/dispatches`, {
    method: 'POST',
    headers: { ...ghHeaders(token), 'content-type': 'application/json' },
    body: JSON.stringify({ ref: 'main', ...(job.inputs ? { inputs: job.inputs } : {}) }),
    signal: AbortSignal.timeout(15_000),
  });
  return res.status === 204 ? 'sent' : `failed:${res.status} ${(await res.text()).slice(0, 120)}`;
}

export class Dispatcher extends DurableObject<Env & { GH_DISPATCH_TOKEN?: string }> {
  private async sentKeys(): Promise<Set<string>> {
    return new Set((await this.ctx.storage.get<string[]>('sent')) ?? []);
  }

  /** 다음 칸에 알람. soon(실패한 칸 다시 깨우기)이 더 이르면 그때 */
  private async arm(now = Date.now(), soon?: number): Promise<number> {
    const { at: next } = nextSlots(now + 1000);
    const at = soon !== undefined && soon < next ? soon : next;
    await this.ctx.storage.setAlarm(at);
    return at;
  }

  /** 알람이 없거나 지난 시각에 걸려 있으면 다시 맞춘다. 지금 상태를 돌려준다 */
  // retrying = 일시 오류로 RETRY_MS 뒤 다시 깨울 칸 — 예비 런(scripts/summary.mjs)은 이 칸의 일을 따로 하지 않는다
  async ensure(): Promise<{ next: string; token: boolean; log: DispatchMark[]; retrying: string[] }> {
    const now = Date.now();
    let at = await this.ctx.storage.getAlarm();
    if (at === null || at < now - 15 * 60_000) at = await this.arm(now);
    const retrying = Object.keys((await this.ctx.storage.get<Tries>('tries')) ?? {});
    return { next: new Date(at).toISOString(), token: Boolean(this.env.GH_DISPATCH_TOKEN), log: (await this.ctx.storage.get<DispatchMark[]>('log')) ?? [], retrying };
  }

  /** 점검용: 지금 한 작업 바로 보내기(칸 기록 없이) */
  async runNow(file: string): Promise<string> {
    const job = JOBS.find((j) => j.file === file);
    if (!job) return 'unknown_job';
    if (!this.env.GH_DISPATCH_TOKEN) return 'no_token';
    return dispatchWorkflow(this.env.GH_DISPATCH_TOKEN, job);
  }

  async alarm(): Promise<void> {
    const now = Date.now();
    let retryLater = false;
    try {
      const sent = await this.sentKeys();
      const due = dueSlots(now, sent);
      const log = (await this.ctx.storage.get<DispatchMark[]>('log')) ?? [];
      // 칸마다 지금까지 시도한 횟수 · 첫 시도 시각(다시 깨우기 상한 · 이미 시작된 런 찾기). 창(2시간)을 벗어난 칸은 지운다
      const tries = (await this.ctx.storage.get<Tries>('tries')) ?? {};
      const fails: string[] = [];
      for (const { job, key } of due) {
        let result = 'no_token';
        let found = false;
        const prev = tries[key];
        const token = this.env.GH_DISPATCH_TOKEN;
        if (token) {
          // 다시 깨우기: 앞 시도(첫 시도 1분 전부터 — 시계 차이)로 이미 런이 시작됐으면 다시 보내지 않는다
          if (prev && (await startedSince(token, job, prev.at - 60_000))) {
            result = 'sent';
            found = true;
          } else {
            try {
              result = await dispatchWorkflow(token, job);
            } catch (e) {
              result = `error:${String(e).slice(0, 120)}`;
            }
          }
        }
        log.push({ key, at: new Date().toISOString(), result, ...(found ? { found: true as const } : {}) });
        const n = (prev?.n ?? 0) + 1;
        if (result !== 'sent' && result !== 'no_token' && retryable(result) && n < MAX_TRIES) {
          tries[key] = { n, at: prev?.at ?? now }; // 보냄으로 적지 않는다 → RETRY_MS 뒤 알람에서 다시(dueSlots 가 또 고른다)
          retryLater = true;
          continue;
        }
        sent.add(key);
        delete tries[key];
        if (result !== 'sent' && result !== 'no_token') fails.push(`${key} → ${result}${n > 1 ? ` (${n}번 시도)` : ''}`);
      }
      for (const k of Object.keys(tries)) if (!due.some((d) => d.key === k)) delete tries[k];
      // 기록은 최근 40칸 · 보낸 칸은 사흘 치만
      await this.ctx.storage.put({ sent: [...sent].slice(-60), log: log.slice(-40), tries });
      if (fails.length) {
        const hook = await webhookUrl(this.env).catch(() => null);
        if (hook) await send(hook, opsPayload('Worty 자동 작업 깨우기 실패', fails.join('\n'))).catch(() => undefined);
      }
    } finally {
      await this.arm(now, retryLater ? now + RETRY_MS : undefined);
      // 하루 아홉 번 도는 김에 백업 시계가 멈췄는지도 본다(시험 env 에는 없을 수 있음). 여기 실패가 작업 깨우기에 번지지 않게 삼킨다
      if (this.env.BACKUP_CLOCK) await this.env.BACKUP_CLOCK.get(this.env.BACKUP_CLOCK.idFromName('main')).ensure().catch((e: unknown) => console.error('backup ensure', String(e)));
    }
  }
}
