// 이어지는 실패를 세어 알릴 날을 고른다(2026-12-29). 예문 낱말 작업이 21일 가운데 20일 실패하는 동안
// 날마다 비슷한 알림이 와서 묻혔다. 첫날, 3일째, 그 뒤 7일마다만 알리고 며칠째인지와 할 일을 적는다.
// 저장소에 쓰는 작업(daily.yml)은 토큰을 세는 단계에만 준다: node scripts/streak.mjs 스크립트이름 … → steps.streak.outputs.days,
// 알리는 단계는 그 표를 FAIL_STREAK 로 받는다.
import { appendFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const kst = (t) => new Date(new Date(t).getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
const md = (day) => day.slice(5);
const LIST = 60; // 거슬러 읽는 실행 수

/** 알리는 날인가: 1, 3, 10, 17, … 읽은 실행이 모두 실패라 며칠째인지 모르면(over) 월요일마다 */
export const tellOn = ({ n, over }, now = new Date()) => (over ? new Date(kst(now)).getUTCDay() === 1 : n === 1 || (n >= 3 && (n - 3) % 7 === 0));

/**
 * 지금 도는 스크립트의 단계가 며칠째 이어서 실패했나(오늘 포함) → { n, since, over } · 못 세면 null(그때는 늘 알린다).
 * 단계 이름이 스크립트 이름으로 시작하는 것만 센다(words.yml 「hits.mjs (예문 속 낱말)」) — 실행 전체의 결과로 세면
 * 다른 단계가 며칠째 실패하는 동안 새로 난 실패가 가려진다.
 */
export async function failStreak({ env = process.env, script = process.argv[1], get = github(env), now = new Date().toISOString() } = {}) {
  const who = path.basename(script || '');
  if (env.FAIL_STREAK) return JSON.parse(env.FAIL_STREAK)[who] ?? null;
  const file = (env.GITHUB_WORKFLOW_REF || '').split('@')[0].split('/').pop();
  if (!env.GITHUB_TOKEN || !file || !who) return null;
  const today = kst(now);
  const days = new Map(); // 날짜 → 그날 실행 번호들. 목록이 늦은 것부터라 날짜도 늦은 날부터다
  const runs = (await get(`actions/workflows/${file}/runs?status=completed&per_page=${LIST}`)).workflow_runs || [];
  for (const r of runs) {
    const d = kst(r.run_started_at);
    days.set(d, [...(days.get(d) || []), r.id]);
  }
  const out = { n: 1, since: today };
  for (const [d, ids] of days) {
    const steps = [];
    for (const id of ids) steps.push((await get(`actions/runs/${id}/jobs`)).jobs?.flatMap((j) => j.steps || []).find((s) => s.name.startsWith(who))?.conclusion);
    if (out.n === 1 && steps.every((c) => c === undefined)) return null;
    if (steps.includes('success')) return out; // 하루에 한 번이라도 됐으면 거기서 끊긴다(오늘 앞 실행이 된 것도)
    if (d === today) continue; // 오늘은 이미 1일째로 셌다
    if (!steps.includes('failure')) return out; // 건너뛴 날
    out.n += 1;
    out.since = d;
  }
  return runs.length < LIST ? out : { ...out, over: true };
}

/** 스크립트 이름들 → { 이름: 며칠째 } 표(JSON 한 줄) */
export async function streakTable(names, opts) {
  const out = {};
  for (const n of names) out[path.basename(n)] = await failStreak({ ...opts, script: n }).catch(() => null);
  return JSON.stringify(out);
}

/** 알림 끝에 붙일 줄: 언제부터인지, 할 일, 3일째부터는 열려 있는 병합 요청(고친 코드가 묵고 있을 수 있다) */
export async function failLines(s, { env = process.env, get = github(env), now = new Date().toISOString() } = {}) {
  if (!env.GITHUB_RUN_ID) return [];
  const lines = s?.over ? [`${md(s.since)} 이전부터 이어서 실패함. 다음 알림은 다음 월요일`]
    : s?.n > 1 ? [`${md(s.since)}부터 이어서 실패함. 다음 알림은 ${s.n < 3 ? 3 : s.n + 7}일째`] : [];
  lines.push(`할 일: 실행 기록에서 원인 보기 <${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}>`);
  if (s?.n >= 3) {
    // 공개 저장소라 누구나 요청을 열 수 있다 — 이 저장소 가지에서 연 것만 싣는다(남이 쓴 제목이 디스코드로 나가지 않게)
    const open = (await get('pulls?state=open&per_page=30').catch(() => [])).filter((p) => p.head?.repo?.full_name === env.GITHUB_REPOSITORY);
    for (const p of open.slice(0, 5)) lines.push(`열린 병합 요청 ${p.number}번(${Math.floor((Date.parse(now) - Date.parse(p.created_at)) / 86_400_000)}일째): ${p.title.slice(0, 80)}`);
  }
  return lines;
}

function github(env) {
  return async (p) => {
    const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/${p}`, { headers: { ...(env.GITHUB_TOKEN && { authorization: `Bearer ${env.GITHUB_TOKEN}` }), accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    return r.json();
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const days = await streakTable(process.argv.slice(2));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `days=${days}\n`);
  console.log(days);
}
