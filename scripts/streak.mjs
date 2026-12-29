// 이어지는 실패를 세어 알릴 날을 고른다(2026-12-29). 예문 낱말 작업이 21일 가운데 20일 실패하는 동안
// 날마다 비슷한 알림이 와서 묻혔다. 첫날, 3일째, 그 뒤 7일마다만 알리고 며칠째인지와 할 일을 적는다.
import path from 'node:path';

const kst = (t) => new Date(Date.parse(t) + 9 * 3600 * 1000).toISOString().slice(0, 10);
const md = (day) => day.slice(5);

/** 알리는 날인가: 1, 3, 10, 17, … */
export const tellOn = (n) => n === 1 || (n >= 3 && (n - 3) % 7 === 0);

/**
 * 지금 도는 스크립트의 단계가 며칠째 이어서 실패했나(오늘 포함) → { n, since } · 못 세면 null(그때는 늘 알린다).
 * 단계 이름이 스크립트 이름으로 시작하는 것만 센다(words.yml 「hits.mjs (예문 속 낱말)」) — 실행 전체의 결과로 세면
 * 다른 단계가 며칠째 실패하는 동안 새로 난 실패가 가려진다.
 */
export async function failStreak({ env = process.env, script = process.argv[1], get = github(env), now = new Date().toISOString() } = {}) {
  const who = path.basename(script || '');
  const file = (env.GITHUB_WORKFLOW_REF || '').split('@')[0].split('/').pop();
  if (!env.GITHUB_TOKEN || !file || !who) return null;
  const today = kst(now);
  const days = new Map(); // 날짜 → 그날 실행 번호들. 목록이 늦은 것부터라 날짜도 늦은 날부터다
  for (const r of (await get(`actions/workflows/${file}/runs?status=completed&per_page=60`)).workflow_runs || []) {
    const d = kst(r.run_started_at);
    if (d < today) days.set(d, [...(days.get(d) || []), r.id]);
  }
  const out = { n: 1, since: today };
  for (const [d, ids] of days) {
    const steps = [];
    for (const id of ids) steps.push((await get(`actions/runs/${id}/jobs`)).jobs?.flatMap((j) => j.steps || []).find((s) => s.name.startsWith(who))?.conclusion);
    if (out.n === 1 && steps.every((c) => c === undefined)) return null;
    if (steps.includes('success') || !steps.includes('failure')) break; // 하루에 한 번이라도 됐거나 건너뛴 날에서 끊긴다
    out.n += 1;
    out.since = d;
  }
  return out;
}

/** 알림 끝에 붙일 줄: 언제부터인지, 할 일, 3일째부터는 열려 있는 병합 요청(고친 코드가 묵고 있을 수 있다) */
export async function failLines(s, { env = process.env, get = github(env), now = new Date().toISOString() } = {}) {
  if (!env.GITHUB_RUN_ID) return [];
  const lines = s?.n > 1 ? [`${md(s.since)}부터 이어서 실패함. 다음 알림은 ${s.n < 3 ? 3 : s.n + 7}일째`] : [];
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
    const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/${p}`, { headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(15_000) });
    if (!r.ok) throw new Error(`GitHub ${r.status}`);
    return r.json();
  };
}
