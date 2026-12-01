// 자동 작업 깨우기(v14 S1, 2026-12-01). 깃허브 예약(cron)이 4~10시간씩 늦게 돌아(아침 요약이 낮 12~16시)
// 정시에 울리는 Durable Object 알람이 깃허브 작업을 직접 시작한다(workflow_dispatch).
// - 공부 알림 시계(alarm.ts Scheduler)와 따로 둔다: 여기서 무엇이 실패해도 공부 알림은 그대로.
// - 깃허브 열쇠(GH_DISPATCH_TOKEN, 이 저장소 Actions 권한만)가 없으면 아무것도 안 하고 기록만 남긴다 — 그동안은 예전 예약(cron)이 돈다.
// - 같은 칸(날짜 + 시각)은 한 번만 보낸다. 알람이 늦게 울려도 지난 칸을 2시간 안이면 보낸다(그보다 늦으면 다음 날로).
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';
import { webhookUrl } from './notify.ts';
import { opsPayload, send } from './discord.ts';

const REPO = '0101-commits/worty';
const KST = 9 * 3_600_000;
const LATE_OK_MS = 2 * 3_600_000;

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
}

export async function dispatchWorkflow(token: string, job: Job): Promise<string> {
  const res = await fetch(`https://api.github.com/repos/${REPO}/actions/workflows/${job.file}/dispatches`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'worty-alarm',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main', ...(job.inputs ? { inputs: job.inputs } : {}) }),
    signal: AbortSignal.timeout(15_000),
  });
  return res.status === 204 ? 'sent' : `failed:${res.status} ${(await res.text()).slice(0, 120)}`;
}

export class Dispatcher extends DurableObject<Env & { GH_DISPATCH_TOKEN?: string }> {
  private async sentKeys(): Promise<Set<string>> {
    return new Set((await this.ctx.storage.get<string[]>('sent')) ?? []);
  }

  private async arm(now = Date.now()): Promise<number> {
    const { at } = nextSlots(now + 1000);
    await this.ctx.storage.setAlarm(at);
    return at;
  }

  /** 알람이 없거나 지난 시각에 걸려 있으면 다시 맞춘다. 지금 상태를 돌려준다 */
  async ensure(): Promise<{ next: string; token: boolean; log: DispatchMark[] }> {
    const now = Date.now();
    let at = await this.ctx.storage.getAlarm();
    if (at === null || at < now - 15 * 60_000) at = await this.arm(now);
    return { next: new Date(at).toISOString(), token: Boolean(this.env.GH_DISPATCH_TOKEN), log: (await this.ctx.storage.get<DispatchMark[]>('log')) ?? [] };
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
    try {
      const sent = await this.sentKeys();
      const due = dueSlots(now, sent);
      const log = (await this.ctx.storage.get<DispatchMark[]>('log')) ?? [];
      const fails: string[] = [];
      for (const { job, key } of due) {
        let result = 'no_token';
        if (this.env.GH_DISPATCH_TOKEN) {
          try {
            result = await dispatchWorkflow(this.env.GH_DISPATCH_TOKEN, job);
          } catch (e) {
            result = `error:${String(e).slice(0, 120)}`;
          }
        }
        sent.add(key);
        log.push({ key, at: new Date().toISOString(), result });
        if (result !== 'sent' && result !== 'no_token') fails.push(`${key} → ${result}`);
      }
      // 기록은 최근 40칸 · 보낸 칸은 사흘 치만
      await this.ctx.storage.put({ sent: [...sent].slice(-60), log: log.slice(-40) });
      if (fails.length) {
        const hook = await webhookUrl(this.env).catch(() => null);
        if (hook) await send(hook, opsPayload('Worty 자동 작업 깨우기 실패', fails.join('\n'))).catch(() => undefined);
      }
    } finally {
      await this.arm(now);
    }
  }
}
