// v11 단어 · 기록 화면용 질의: 기록 요약(이번 주 · 달력 · 자주 틀린 단어 · 복습 예정 · 진도), 단어 바로가기 숫자, 카드 제외.
// SQL 은 D1(SQLite)·Postgres 공용 꼴 — 다른 곳만 db.ts 도우미. 시험: tests/v11-phase3.test.mjs · tests/pg-backend.test.mjs.
import type { Lang, Level, Pos, RecordsResponse, WordsCountsResponse } from '../shared/api.ts';
import type { Env } from './env.ts';
import { DAY_START_H, addDays, studyDay, studyDayStartUtc } from './time.ts';
import { dayOf } from './db.ts';
import { HttpError, bad } from './http.ts';
import { clearMemo, memo } from './memo.ts';
import { MONTH_DAYS, WEEK_DAYS } from '../shared/fsrs.ts';

interface Ctx {
  req: Request;
  env: Env;
  url: URL;
  params: string[];
}

/** 요청의 ?lang=de|en(없거나 모르는 값이면 독일어) */
export const langOf = (url: URL): Lang => (url.searchParams.get('lang') === 'en' ? 'en' : 'de');

/** 자주 틀림 = 잊은 횟수 2 이상 */
export const WEAK_MIN = 2;
export const POS_SET = new Set(['noun', 'verb', 'adj', 'adv', 'prep', 'conj', 'pron', 'num', 'phrase', 'other']);
const LEVELS: Level[] = ['B1', 'B2', 'C1'];
const num = (v: unknown) => Number(v ?? 0);
const rows = (r: D1Result) => r.results as Record<string, unknown>[];

/** 월요일(학습일) — day 가 속한 주의 시작 */
export function weekStart(day: string): string {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); // 0 = 일요일
  return addDays(day, -((dow + 6) % 7));
}

/** GET /api/words/counts — 바로가기 칩 숫자(자주 틀림 · 이번 주). 120초 기억 */
export async function wordsCounts({ env, url }: Ctx): Promise<Response> {
  const day = studyDay();
  const lang = langOf(url);
  // 판 4 과제 17: 단어 탭(kind=word)은 표현을 빼고 세고, 표현 탭(kind=expr)은 표현만
  const k = url.searchParams.get('kind');
  const kind = k === 'word' ? " AND w.pos <> 'phrase'" : k === 'expr' ? " AND w.pos = 'phrase'" : '';
  const out = await memo(env.DB, `words-counts|${day}|${lang}|${k === 'word' || k === 'expr' ? k : ''}`, 120_000, async () => {
    const [weak, week, learning, npd] = await env.DB.batch([
      env.DB.prepare(`SELECT count(*) AS n FROM cards c JOIN words w ON w.id = c.word_id WHERE w.lang = ? AND c.lapses >= ${WEAK_MIN}${kind}`).bind(lang),
      env.DB.prepare(`SELECT count(*) AS n FROM cards c JOIN words w ON w.id = c.word_id WHERE w.lang = ? AND c.introduced_at >= ?${kind}`).bind(lang, studyDayStartUtc(addDays(day, -6))),
      // 단어 목록 묶음 머리(v13 U5): 배우는 중 = 목록 「순서」의 앞쪽(LIST_ORDER 와 같은 가름)
      env.DB.prepare(`SELECT count(*) AS n FROM cards c JOIN words w ON w.id = c.word_id WHERE w.lang = ? AND NOT (c.state = 0 AND c.introduced_at IS NULL)${kind}`).bind(lang),
      env.DB.prepare('SELECT value AS n FROM settings WHERE key = ?').bind(lang === 'en' ? 'en.new_per_day' : 'new_per_day'),
    ]);
    return {
      weak: num(rows(weak)[0]?.n),
      week: num(rows(week)[0]?.n),
      learning: num(rows(learning)[0]?.n),
      new_per_day: num(rows(npd)[0]?.n) || 5,
    } satisfies WordsCountsResponse;
  });
  return Response.json(out);
}

/** GET /api/stats/records */
export async function records({ env, url }: Ctx): Promise<Response> {
  const lang = langOf(url);
  const today = studyDay();
  const monday = weekStart(today);
  const monthStart = `${today.slice(0, 8)}01`;
  const since = monday < monthStart ? monday : monthStart;
  const forecastEnd = addDays(today, 7);
  const [days, due, weak, mem, moved] = await env.DB.batch([
    // 날짜별 채점 수와 X(다시) 수. 학습일 = 한국 시각 − 4시간의 날짜.
    // 장 수(n)·X 는 고른 언어만, 공부한 날(total > 0)은 두 언어 합(이어 공부한 날은 언어를 가리지 않는다, 사용자 결정)
    env.DB.prepare(
      `SELECT ${dayOf(env.DB, 'r.reviewed_at', 9 - DAY_START_H)} AS day, count(*) AS total,
         sum(CASE WHEN w.lang = ? THEN 1 ELSE 0 END) AS n, sum(CASE WHEN w.lang = ? AND r.rating = 1 THEN 1 ELSE 0 END) AS x
       FROM reviews r JOIN words w ON w.id = r.word_id
       WHERE r.reviewed_at >= ? AND r.undone = 0 AND (r.session_id IS NULL OR r.session_id != 'practice') GROUP BY day ORDER BY day`,
    ).bind(lang, lang, studyDayStartUtc(since)),
    // 앞으로 7학습일 안에 올 카드(밀린 카드 포함) — 날짜별
    env.DB.prepare(
      `SELECT ${dayOf(env.DB, 'c.due', 9 - DAY_START_H)} AS day, count(*) AS n
       FROM cards c JOIN words w ON w.id = c.word_id WHERE w.lang = ? AND c.state IN (1, 2, 3) AND c.suspended = 0 AND c.due < ? GROUP BY day ORDER BY day`,
    ).bind(lang, studyDayStartUtc(forecastEnd)),
    // 자주 틀린 단어: 잊은 횟수 많은 순, 같으면 최근에 본 것 먼저
    env.DB.prepare(
      `SELECT w.id, w.lemma, w.pos, w.gender, w.level, w.gloss_ko, c.lapses AS x
       FROM cards c JOIN words w ON w.id = c.word_id
       WHERE w.lang = ? AND c.lapses >= ${WEAK_MIN} ORDER BY c.lapses DESC, c.last_review DESC, w.seq LIMIT 8`,
    ).bind(lang),
    // 기억 기간별 단어 수: 배운 카드(1, 2, 3)를 stability 로 가른다
    env.DB.prepare(
      `SELECT sum(CASE WHEN c.stability >= ${MONTH_DAYS} THEN 1 ELSE 0 END) AS month,
         sum(CASE WHEN c.stability >= ${WEEK_DAYS} AND c.stability < ${MONTH_DAYS} THEN 1 ELSE 0 END) AS week,
         sum(CASE WHEN c.stability < ${WEEK_DAYS} THEN 1 ELSE 0 END) AS short
       FROM cards c JOIN words w ON w.id = c.word_id WHERE w.lang = ? AND c.state IN (1, 2, 3)`,
    ).bind(lang),
    // 지금 한 달을 넘긴 단어의 이번 주 채점: 첫 채점 앞 상태(prev_json)가 한 달 밑이면 이번 주에 넘긴 것
    env.DB.prepare(
      `SELECT r.word_id AS id, r.prev_json AS prev FROM reviews r JOIN words w ON w.id = r.word_id JOIN cards c ON c.word_id = r.word_id
       WHERE r.reviewed_at >= ? AND r.undone = 0 AND w.lang = ? AND c.stability >= ${MONTH_DAYS} AND c.state IN (1, 2, 3) ORDER BY r.reviewed_at, r.id`,
    ).bind(studyDayStartUtc(monday), lang),
  ]);
  const perDay = new Map(rows(days).map((r) => [String(r.day), { total: num(r.total), n: num(r.n), x: num(r.x) }]));

  let weekDays = 0;
  let weekReviews = 0;
  let weekX = 0;
  for (const [d, v] of perDay) {
    if (d < monday || d > today) continue;
    if (v.total > 0) weekDays++;
    weekReviews += v.n;
    weekX += v.x;
  }
  const month: Array<{ day: string; count: number }> = [];
  for (let d = monthStart; d <= today; d = addDays(d, 1)) month.push({ day: d, count: perDay.get(d)?.n ?? 0 });

  const dueBy = new Map<string, number>();
  for (const r of rows(due)) {
    const d = String(r.day) < today ? today : String(r.day); // 밀린 카드는 오늘에
    dueBy.set(d, (dueBy.get(d) ?? 0) + num(r.n));
  }
  const forecast = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i);
    return { day, count: dueBy.get(day) ?? 0 };
  });

  const level = await memo(env.DB, `records-progress|${lang}`, 120_000, async () =>
    rows(
      await env.DB.prepare(
        `SELECT w.level AS level, count(*) AS total, sum(CASE WHEN c.state <> 0 THEN 1 ELSE 0 END) AS learned
         FROM words w JOIN cards c ON c.word_id = w.id WHERE w.lang = ? GROUP BY w.level`,
      ).bind(lang).all(),
    ),
  );
  const progress = { B1: { learned: 0, total: 0 }, B2: { learned: 0, total: 0 }, C1: { learned: 0, total: 0 } } as RecordsResponse['progress'];
  for (const r of level) {
    const lv = String(r.level) as Level;
    if (LEVELS.includes(lv)) progress[lv] = { learned: num(r.learned), total: num(r.total) };
  }

  const before = new Map<string, number>();
  for (const r of rows(moved)) {
    const id = String(r.id);
    if (before.has(id) || r.prev == null) continue;
    try {
      before.set(id, num((JSON.parse(String(r.prev)) as { stability?: number }).stability));
    } catch {
      /* 깨진 기록은 세지 않는다 */
    }
  }
  const m = rows(mem)[0];
  const memory = { month: num(m?.month), week: num(m?.week), short: num(m?.short), gained: [...before.values()].filter((v) => v < MONTH_DAYS).length };

  return Response.json({
    memory,
    week: { days: weekDays, reviews: weekReviews, correct: weekReviews - weekX },
    month: { month: today.slice(0, 7), days: month },
    weak: rows(weak).map((r) => ({
      id: String(r.id),
      lemma: String(r.lemma),
      pos: String(r.pos) as Pos,
      gender: r.gender == null ? null : String(r.gender),
      level: String(r.level) as Level,
      gloss_ko: r.gloss_ko == null ? null : String(r.gloss_ko),
      x: num(r.x),
    })),
    forecast,
    progress,
  } satisfies RecordsResponse);
}

/** POST /api/word/:id/suspend {suspended: boolean} — 단어 「제외」(카드 쉬게 하기) · 되돌리기. suspended_at 은 비워 30일 뒤 저절로 깨우지 않는다(내가 정한 제외) */
export async function suspendWord({ req, env, params: [id] }: Ctx): Promise<Response> {
  let body: { suspended?: unknown };
  try {
    body = (await req.json()) as { suspended?: unknown };
  } catch {
    throw bad('invalid_json');
  }
  if (typeof body?.suspended !== 'boolean') throw bad('suspended must be boolean');
  const r = await env.DB.prepare('UPDATE cards SET suspended = ?, suspended_at = NULL WHERE word_id = ?')
    .bind(body.suspended ? 1 : 0, id)
    .run();
  if (!(r.meta.changes ?? 0)) throw new HttpError(404, 'not_found');
  clearMemo(env.DB);
  return Response.json({ ok: true, suspended: body.suspended });
}
