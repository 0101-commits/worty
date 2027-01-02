// 아침 요약 한 통(v13 G2 · 깨우기 시계가 매일 08:30 KST 에 시작, summary.yml cron 은 예비 — 결정 10: 예비 런은 그날 보낸 기록이 없을 때만 보냄).
// 「조용함 = 정상」인지 「알림 빠짐」인지 구분하려고 문제 없는 날도 보낸다(결정 D8).
// 1) 알림 시계 상태 확인 = 앱 밖에서 한 번 더 고치기(멈췄으면 Worker 가 다시 맞추고 healed 를 돌려줌)
// 2) 단어·그림 수와 하루 전 기준값, 마지막 자동 배포 결과 3) 지난 24시간 깃허브 작업 성공/실패 4) 최근 공부 알림 행
// 실행 기록이 공개라 웹후크 주소·글 본문은 찍지 않는다(보냄/실패와 상태 코드만).
// 쓰기: node scripts/summary.mjs [--dry]   필요: APP_URL · API_TOKEN · DISCORD_WEBHOOK_URL · GITHUB_TOKEN · GITHUB_REPOSITORY
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const DRY = process.argv.includes('--dry');
if (existsSync('.env')) {
  for (const line of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const BASE = (process.env.APP_URL ?? '').replace(/\/$/, '');
const AUTH = { authorization: `Bearer ${process.env.API_TOKEN}` };

async function app(path, method = 'GET') {
  try {
    const r = await fetch(BASE + path, { method, headers: AUTH });
    if (!r.ok) return { error: `${r.status}` };
    return await r.json();
  } catch (e) {
    return { error: String(e).slice(0, 80) };
  }
}

const kst = (iso) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(t) ? '-' : new Date(t + 9 * 3_600_000).toISOString().slice(5, 16).replace('T', ' ');
};
const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '-');
const sign = (n) => (n > 0 ? `+${n}` : `${n}`);

/** 지난 24시간 깃허브 작업: 작업 이름 → 성공·실패·도는 중 */
export function jobLines(runs, self = 'summary') {
  const by = new Map();
  for (const r of runs) {
    const name =
      String(r.path ?? r.name ?? '')
        .replace(/^.*\//, '')
        .replace(/\.ya?ml$/, '') || r.name;
    if (name === self) continue;
    const e = by.get(name) ?? { ok: 0, bad: 0, run: 0, badUrl: '' };
    if (r.status !== 'completed') e.run++;
    else if (r.conclusion === 'success' || r.conclusion === 'skipped') e.ok++;
    else if (r.conclusion === 'cancelled') continue;
    else {
      e.bad++;
      e.badUrl ||= r.html_url;
    }
    by.set(name, e);
  }
  return [...by.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([n, e]) => `${e.bad ? '✗' : '✓'} ${n} ${e.ok}${e.bad ? ` · 실패 ${e.bad} ${e.badUrl}` : ''}${e.run ? ` · 도는 중 ${e.run}` : ''}`);
}

/** 깃허브 읽기. 못 읽으면 null */
async function github(path) {
  const repo = process.env.GITHUB_REPOSITORY;
  const tok = process.env.GITHUB_TOKEN;
  if (!repo || !tok) return null;
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      headers: {
        authorization: `Bearer ${tok}`,
        accept: 'application/vnd.github+json',
      },
    });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

async function githubRuns() {
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const r = await github(`actions/runs?per_page=100&created=%3E%3D${since}`);
  return r && (r.workflow_runs ?? []);
}

/**
 * main 의 마지막 자동 배포 결과(커밋의 검사 「Workers Builds: worty」) → 검사 하나 · 못 찾으면 null.
 * 배포와 상관없는 변경에는 검사가 없고 새 병합에 밀린 것은 취소로 끝나므로, 성공이나 실패로 끝난 것을 최근 커밋부터 거슬러 찾는다.
 */
export async function lastDeploy(get = github) {
  for (const c of (await get('commits?sha=main&per_page=25')) ?? []) {
    const runs = (await get(`commits/${c.sha}/check-runs?check_name=${encodeURIComponent('Workers Builds: worty')}`))?.check_runs ?? [];
    const end = runs.find((r) => r.status === 'completed' && !['cancelled', 'skipped', 'neutral'].includes(r.conclusion));
    if (end) return end;
  }
  return null;
}

/** 자동 배포 한 줄. 실패하면 병합한 코드가 운영에 없거나(시험 · 빌드) 고장 난 채 떠 있다(배포 뒤 점검) — CLAUDE.md 「배포」 */
export function deployLine(run) {
  if (!run) return '? 자동 배포 결과를 못 읽음';
  return run.conclusion === 'success' ? `✓ 자동 배포 ${kst(run.completed_at)}` : `✗ 자동 배포 실패 ${kst(run.completed_at)} · 운영이 main 과 다를 수 있음 <${run.html_url}>`;
}

// ── 하루 한 통(결정 10) ──────────────────────────────────────────────────
// 이 작업은 깨우기 시계(worker/dispatch.ts JOBS, 08:30 KST workflow_dispatch)가 시작하고, cron 은 그 시계가 멈췄을 때 되살리는 예비 런이다.
// 예전엔 둘 다 요약을 보내 하루 두 통이 왔다(cron 은 4~12시간 늦어 저녁에 「아침 요약」). 예비 런은 감시(시계 다시 맞추기)는 늘 하고
// 요약은 그날(KST) 보낸 기록이 없을 때만 보낸다. 시계를 되살렸으면(healed) 보낸다.
/** 깨우기 시계의 요약 칸(worker/dispatch.ts JOBS 의 summary.yml 과 같아야 한다 — tests/summary-once.test.mjs) */
export const SUMMARY_HM = '08:30';
const KST_MS = 9 * 3_600_000;
const kstDay = (t) => new Date(t + KST_MS).toISOString().slice(0, 10);
/** 그 KST 날짜의 요약 칸 시각(ms) */
const slotAt = (day) => {
  const [h, m] = SUMMARY_HM.split(':').map(Number);
  return Date.parse(`${day}T00:00:00Z`) + (h * 60 + m) * 60_000 - KST_MS;
};
const isSummaryRun = (r) => /(^|\/)summary\.ya?ml$/.test(String(r.path ?? '')) || r.name === 'summary';

/**
 * 예비(cron) 런이 디스코드 요약을 보낼지. {send, why, wait?}
 * - 알림 시계를 되살림(healed) · 깨우기 시계를 못 씀(앱 응답 없음 · 열쇠 없음) → 보냄
 * - 오늘(KST) workflow_dispatch 로 돈 요약 런이 성공 → 안 보냄 / 도는 중 → 기다림(wait)
 * - 깃허브 기록을 못 읽으면 깨우기 칸 기록(오늘 요약 칸이 sent)으로 판단
 * - 깨우기 시계가 오늘 요약 칸에 걸려 있고 아직 15분 안이면 곧 보내니 안 보냄(cron 이 정시에 먼저 돈 날)
 * - 깨우기가 일시 오류로 그 칸을 다시 깨울 참이면(disp.retrying) 안 보냄 — 다 쓰고도 실패하면 Dispatcher 가 깨우기 실패 알림을 디스코드로 보낸다
 */
export function backupDecision({ now = Date.now(), sched, disp, runs }) {
  if (sched?.healed) return { send: true, why: '알림 시계를 다시 맞춤' };
  if (!disp || disp.error) return { send: true, why: '깨우기 시계 응답 없음' };
  if (!disp.token) return { send: true, why: '깨우기 시계 열쇠 없음(예비 런이 맡음)' };
  const day = kstDay(now);
  const slot = slotAt(day);
  const key = `${day} ${SUMMARY_HM} summary.yml`;
  const mark = (disp.log ?? []).filter((m) => m.key === key).at(-1);
  if (runs) {
    const today = runs.filter((r) => isSummaryRun(r) && r.event === 'workflow_dispatch' && kstDay(Date.parse(r.created_at)) === day);
    if (today.some((r) => r.status === 'completed' && r.conclusion === 'success')) return { send: false, why: '오늘 요약은 이미 보냄' };
    if (today.some((r) => r.status !== 'completed')) return { send: false, wait: true, why: '오늘 요약 런이 도는 중' };
  } else if (mark?.result === 'sent') return { send: false, why: '깨우기 칸 기록상 오늘 요약을 보냄(깃허브 기록 못 읽음)' };
  if (!mark && Date.parse(disp.next) === slot && now - slot <= 15 * 60_000) return { send: false, why: '깨우기 시계가 곧 오늘 요약을 보냄' };
  if ((disp.retrying ?? []).includes(key)) return { send: false, why: '깨우기 시계가 오늘 요약 칸을 몇 분 뒤 다시 깨움' };
  return { send: true, why: '오늘 보낸 요약 없음' };
}

/** DB 백업 한 줄(worker/backup-clock.ts 상태). 매일 04:30 에 도므로 26시간 넘게 묵으면 알림 */
export function backupLine(b, now = Date.now()) {
  if (!b || b.error) return `✗ DB 백업 상태를 못 읽음 ${b?.error ?? ''}`.trim();
  if (!b.on) return '✗ DB 백업이 꺼져 있음(wrangler.jsonc 의 BACKUP)';
  const why = b.fail ? ` · ${b.fail.why}` : '';
  if (!b.last) return `✗ DB 백업 기록이 한 번도 없음${why}`;
  const hours = (now - Date.parse(b.last.at)) / 3_600_000;
  if (hours > 26) return `✗ DB 백업이 ${Math.floor(hours)}시간째 없음(마지막 ${kst(b.last.at)})${why}`;
  const size = `표 ${b.last.tables}개 · ${b.last.rows.toLocaleString()}줄 · ${(b.last.bytes / 1e6).toFixed(1)}MB`;
  return b.last.prune_error ? `✗ DB 백업 ${kst(b.last.at)} · 오래된 백업을 못 지움 ${b.last.prune_error}` : `✓ DB 백업 ${kst(b.last.at)} · ${size}`;
}

/** 회사 PC 의 두 번째 사본. PC 를 안 켠 날도 있어 경고(✗)로 치지 않고 묵은 것만 적는다 */
export function pcBackupLine(at, now = Date.now()) {
  const days = Math.floor((now - Date.parse(at)) / 86_400_000);
  if (!at) return '  PC 사본: 기록 없음';
  return days > 4 ? `  PC 사본: ${days}일째 없음(회사 PC 의 작업 「Worty Backup」 확인)` : `  PC 사본: ${kst(at)}`;
}

/** 공부 알림 한 줄: 알림 시계 상태 + 최근 행 */
export function alarmLines(sched, rows) {
  const out = [];
  if (sched?.error) out.push(`✗ 알림 시계 확인 실패 ${sched.error}`);
  else if (sched) {
    if (sched.healed) out.push(`✗ 알림 시계 멈춤(${kst(sched.healed)}) → 다시 맞춤`);
    const last = sched.last ? `${sched.last.kind} ${kst(sched.last.at)} ${sched.last.result}` : '기록 없음';
    const bad = /^(error|failed)/.test(sched.last?.result ?? '');
    out.push(`${bad ? '✗' : '✓'} 마지막 울림: ${last} · 다음 ${kst(sched.next)}`);
  }
  const recent = (rows ?? []).slice(0, 2).map((r) => `${r.kind} ${r.day} ${r.status}`);
  if (recent.length) out.push(`  보낸 알림: ${recent.join(' · ')}`);
  return out;
}

async function main() {
  const sched = await app('/api/admin/schedule', 'POST');
  // v14 S1: 작업 깨우기 시계도 살핀다(멈췄으면 다시 맞춤). 이 작업의 cron 은 깨우기 시계가 멈춰도 하루 한 번은 도는 감시용으로 남긴다
  const disp = await app('/api/admin/dispatch', 'POST');
  // DB 백업 시계도 멈췄으면 다시 맞춘다
  const backup = await app('/api/admin/backup', 'POST');
  let runs = await githubRuns();
  // 예비(cron) 런: 위 감시까지만 늘 하고, 요약은 그날 보낸 기록이 없을 때만(결정 10)
  if (process.env.GITHUB_EVENT_NAME === 'schedule') {
    let d = backupDecision({ sched, disp, runs });
    // 깨우기 런이 도는 중이면 끝날 때까지 조금 기다린다(요약 작업은 1분 안쪽, 상한 5분). 그래도 안 끝나면 그쪽이 보낸다고 본다
    for (let i = 0; d.wait && i < 6; i++) {
      await new Promise((r) => setTimeout(r, 20_000));
      runs = (await githubRuns()) ?? runs;
      d = backupDecision({ sched, disp, runs });
    }
    if (!d.send) {
      console.log(`디스코드 요약 건너뜀(예비 런 · 감시만): ${d.why}`);
      return;
    }
    console.log(`예비 런이 요약을 보냄: ${d.why}`);
  }
  const sum = await app('/api/admin/summary');

  const lines = [];
  if (disp && !disp.error) {
    // 칸마다 마지막 결과만 본다 — 깨우기는 일시 오류를 몇 분 뒤 다시 보내므로(worker/dispatch.ts) 앞 실패 뒤 성공한 칸은 실패가 아니다
    const lastByKey = new Map((disp.log ?? []).map((m) => [m.key, m]));
    const fails = [...lastByKey.values()].filter((m) => m.result !== 'sent' && m.result !== 'no_token').slice(-3);
    lines.push(`작업 깨우기: ${disp.token ? '켜짐' : '열쇠 없음(예약 cron 이 돎)'} · 다음 ${String(disp.next).slice(5, 16).replace('T', ' ')}Z${fails.length ? ` · 실패 ${fails.map((m) => m.key).join(', ')}` : ''}`);
  }
  if (sum.error) lines.push(`✗ 앱 응답 ${sum.error}`);
  else {
    const dImg = sum.prev ? sign(sum.images - sum.prev.images) : '?';
    const dWords = sum.prev ? sign(sum.words - sum.prev.words) : '?';
    lines.push(`그림 ${dImg} · 단어 ${dWords} (그림 있는 단어 ${sum.images.toLocaleString()}/${sum.words.toLocaleString()} · ${pct(sum.images, sum.words)})`);
  }
  // 뒤쪽은 1,900자에서 잘릴 수 있어 배포와 백업 줄은 앞에 둔다
  lines.push(deployLine(await lastDeploy()), backupLine(backup), ...(sum.error ? [] : [pcBackupLine(sum.backup_pc_at)]));
  lines.push('', '**작업(24시간)**', ...(runs ? jobLines(runs) : ['? 깃허브 기록을 못 읽음']));
  lines.push('', '**공부 알림**', ...alarmLines(sched, sum.notifications));
  const bad = lines.some((l) => l.startsWith('✗'));
  const title = `${bad ? '⚠️ ' : ''}Worty 아침 요약 ${sum.day ?? ''}`;
  const content = `**${title}**\n${lines.join('\n')}`.slice(0, 1900);

  if (DRY) {
    console.log(content);
  } else {
    const hook = process.env.DISCORD_WEBHOOK_URL;
    if (!hook) {
      console.log('디스코드 요약 못 보냄: 웹후크 없음');
    } else {
      const r = await fetch(hook, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'Worty 운영', content, allowed_mentions: { parse: [] } }),
      }).catch((e) => ({ ok: false, status: String(e).slice(0, 60) }));
      console.log(`디스코드 요약 ${r.ok ? '보냄' : '실패'} ${r.status} · 문제 ${bad ? '있음' : '없음'}`);
      if (!r.ok) process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
