// DB 백업 시계(worker/backup.ts 를 매일 한 번 부른다). 공부 알림(alarm.ts), 작업 깨우기(dispatch.ts)와 따로 둔다 — 여기서 무엇이 실패해도 번지지 않게.
// - 04:30(한국): 학습일이 바뀐 뒤(04:00), 단어 작업(05:15)이 자료를 고치기 전.
// - 실패하면 10분 뒤 다시, 세 번까지. 그래도 안 되면 디스코드로 알리고 다음 날로 넘긴다. 아침 요약(scripts/summary.mjs)도 하루 넘게 묵으면 알린다.
// - 끄기: wrangler.jsonc 의 BACKUP 을 "off" 로 두고 배포. 이 클래스를 더한 배포 앞 버전으로는 rollback 이 안 된다(Cloudflare 제한).
import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env.ts';
import { prune, takeBackup, totalBytes } from './backup.ts';
import { withSnapshot } from './db.ts';
import { opsPayload, send } from './discord.ts';
import { webhookUrl } from './notify.ts';
import { alarmStuck } from './time.ts';

const KST = 9 * 3_600_000;
const DAY = 86_400_000;
export const RETRY_MS = 10 * 60_000;
export const MAX_TRIES = 3;
/** 마지막 백업이 이보다 묵었으면 밀린 것 */
export const OVERDUE_MS = 26 * 3_600_000;
/** 회사 PC 백업(두 번째 사본)이 끝난 시각(KV). 서버 백업 기록은 이 시계 안(last)에만 둔다 — 한쪽이 다른 쪽의 실패를 가리지 않게 */
export const PC_BACKUP_KEY = '_backup:pc';

export interface BackupMark {
  at: string;
  run: string;
  tables: number;
  rows: number;
  bytes: number;
  /** 오래된 백업을 못 지웠으면 그 까닭(백업은 된 것) */
  prune_error?: string;
}
export interface BackupState {
  on: boolean;
  next: string | null;
  last: BackupMark | null;
  fail: { at: string; why: string; tries: number } | null;
}

/** now 뒤 첫 04:30(한국) */
export function nextBackupAt(now: number): number {
  const k = new Date(now + KST);
  const at = Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), 4, 30) - KST;
  return at > now ? at : at + DAY;
}

export class BackupClock extends DurableObject<Env> {
  private get on(): boolean {
    return this.env.BACKUP === 'on';
  }

  /** 알람이 없거나 지난 시각에 걸려 있으면 다시 맞춘다. 마지막 백업이 없거나 묵었으면 곧바로 한 번 돈다 */
  async ensure(): Promise<BackupState> {
    const now = Date.now();
    const last = (await this.ctx.storage.get<BackupMark>('last')) ?? null;
    let at = await this.ctx.storage.getAlarm();
    if (this.on && (at === null || alarmStuck(at, now))) {
      at = !last || now - Date.parse(last.at) > OVERDUE_MS ? now + 5_000 : nextBackupAt(now);
      await this.ctx.storage.setAlarm(at);
    }
    const fail = (await this.ctx.storage.get<BackupState['fail']>('fail')) ?? null;
    return { on: this.on, next: at === null ? null : new Date(at).toISOString(), last, fail };
  }

  /** 지금 한 번(관리 길 ?run=1) */
  async runNow(): Promise<BackupState> {
    if (this.on) {
      await this.ctx.storage.put('tries', 0);
      await this.ctx.storage.setAlarm(Date.now() + 1_000);
    }
    return this.ensure();
  }

  async alarm(): Promise<void> {
    if (!this.on) return void (await this.ctx.storage.delete('tries'));
    const now = Date.now();
    // 처리 시간이나 메모리 한도로 죽으면 아래 catch 도 안 돈다 → 시도 횟수를 일하기 전에 적어 둔다(다시 불린 알람이 끝없이 되풀이하지 않게)
    const tries = ((await this.ctx.storage.get<number>('tries')) ?? 0) + 1;
    await this.ctx.storage.put('tries', tries);
    // 도는 중에는 getAlarm() 이 null 이라 ensure() 가 내일로 새로 맞출 수 있다 → 다시 시도할 시각을 먼저 걸어 둔다(끊기면 이 알람이 이어받고, 끝나면 아래에서 덮는다)
    await this.ctx.storage.setAlarm(now + RETRY_MS);
    try {
      if (tries > MAX_TRIES) throw new Error('앞 시도가 기록도 남기지 못하고 끊겼다(처리 시간이나 메모리 한도)');
      const m = await withSnapshot(this.env, (exec) => takeBackup(exec, this.env.BACKUP_R2, now));
      const rows = Object.values(m.tables).reduce((n, x) => n + x.rows, 0);
      const mark: BackupMark = { at: m.at, run: m.run, tables: Object.keys(m.tables).length, rows, bytes: totalBytes(m) };
      await prune(this.env.BACKUP_R2, m, now).catch((e) => {
        mark.prune_error = String(e).slice(0, 200);
      });
      await this.ctx.storage.put({ last: mark, tries: 0 });
      await this.ctx.storage.delete('fail');
      await this.ctx.storage.setAlarm(nextBackupAt(Date.now()));
      console.log('backup', JSON.stringify(mark));
    } catch (e) {
      const why = String(e).slice(0, 200);
      const again = tries < MAX_TRIES;
      console.error('backup failed', tries, why);
      await this.ctx.storage.put({ fail: { at: new Date(now).toISOString(), why, tries }, tries: again ? tries : 0 });
      await this.ctx.storage.setAlarm(again ? Date.now() + RETRY_MS : nextBackupAt(Date.now()));
      if (!again) await this.ops(why);
    }
  }

  private async ops(why: string): Promise<void> {
    try {
      const hook = await webhookUrl(this.env);
      if (hook) await send(hook, opsPayload('Worty DB 백업 실패', `${why}\n${MAX_TRIES}번 시도함. 내일 04:30 에 다시 시도함.`));
    } catch (e) {
      console.error('ops alert failed', String(e));
    }
  }
}
