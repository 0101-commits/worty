// 기차 여행(개편 4단계): GET /api/trip · GET /api/trip/card/:stop. 규칙은 shared/trip.ts.
// 진행은 reviews 에서 센다. settings 의 trip 칸에는 「30장이 안 되지만 그날 몫을 끝낸 날」만 적는다(지난 날의 몫은 나중에 다시 셀 수 없어서)
import type { Lang } from '../shared/api.ts';
import { PARTS, TRIP_START, WORDS_PER_PART, cardRange, partsOf, tripOf, type TripCardResponse, type TripCardWord, type TripDay, type TripResponse } from '../shared/trip.ts';
import { dayOf } from './db.ts';
import { buildToday, loadSettings } from './deck.ts';
import type { Env } from './env.ts';
import { HttpError } from './http.ts';
import { weekStart } from './stats.ts';
import { DAY_START_H, addDays, studyDay, studyDayStartUtc } from './time.ts';

const KEY = 'trip';
const NOT_PRACTICE = "(r.session_id IS NULL OR r.session_id != 'practice')";

async function readFull(db: D1Database): Promise<string[]> {
  const v = (await db.prepare('SELECT value FROM settings WHERE key = ?').bind(KEY).first<{ value: string }>())?.value;
  try {
    const a = v ? (JSON.parse(v) as { full?: unknown }).full : [];
    return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function studied(db: D1Database, from: string): Promise<Array<TripDay & { lang: Lang }>> {
  const r = await db
    .prepare(
      `SELECT ${dayOf(db, 'r.reviewed_at', 9 - DAY_START_H)} AS day, w.lang AS lang, count(DISTINCT r.word_id) AS n
       FROM reviews r JOIN words w ON w.id = r.word_id
       WHERE r.reviewed_at >= ? AND r.undone = 0 AND ${NOT_PRACTICE} GROUP BY day, w.lang ORDER BY day`,
    )
    .bind(studyDayStartUtc(from))
    .all<{ day: string; lang: Lang; n: number }>();
  return r.results.map((x) => ({ day: String(x.day), lang: x.lang, n: Number(x.n) }));
}

export async function loadTrip(db: D1Database, now: Date = new Date()): Promise<TripResponse> {
  const day = studyDay(now);
  const monday = weekStart(day);
  const [rows, saved] = await Promise.all([studied(db, monday < TRIP_START ? monday : TRIP_START), readFull(db)]);
  const sum = new Map<string, number>();
  for (const r of rows) sum.set(r.day, (sum.get(r.day) ?? 0) + r.n);
  const full = new Set(saved);
  const n = sum.get(day) ?? 0;
  // 몫이 30장보다 적은 날: 독일어 몫이 남지 않았으면 한 칸(영어 한 장으로 한 칸을 가는 일이 없게 독일어로 본다)
  if (n > 0 && n < PARTS * WORDS_PER_PART && !full.has(day)) {
    const t = await buildToday(db, await loadSettings(db, 'de'), now, 'de');
    if (t.due.length + t.fresh.length === 0) {
      full.add(day);
      await db
        .prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .bind(KEY, JSON.stringify({ full: [...full].sort() }))
        .run();
    }
  }
  const state = tripOf([...sum].map(([d, k]) => ({ day: d, n: k })), full);
  return { ...state, day, today: { n, parts: partsOf(n, full.has(day)) }, week: [...sum.keys()].filter((d) => d >= monday && d <= day) };
}

/** 엽서 한 장의 단어 여섯: 그 구간에서 맞힌 그림 있는 단어. 그 구간에 처음 배운 단어가 먼저, 다음은 채점한 차례 */
export async function loadCard(db: D1Database, stop: number, now: Date = new Date()): Promise<TripCardResponse> {
  const trip = await loadTrip(db, now);
  const range = cardRange(trip.arrivals, stop, addDays);
  if (!range) throw new HttpError(404, 'not_arrived');
  const from = range.from ? studyDayStartUtc(range.from) : '';
  const to = studyDayStartUtc(addDays(range.to, 1));
  const r = await db
    .prepare(
      `SELECT w.id, w.lemma, w.pos, w.gender, w.gloss_ko FROM words w JOIN cards c ON c.word_id = w.id
       JOIN (SELECT r.word_id AS wid, min(r.id) AS f FROM reviews r
             WHERE r.reviewed_at >= ? AND r.reviewed_at < ? AND r.undone = 0 AND r.rating >= 2 AND ${NOT_PRACTICE} GROUP BY r.word_id) x ON x.wid = w.id
       WHERE w.image_status = 'ok'
       ORDER BY CASE WHEN c.introduced_at >= ? AND c.introduced_at < ? THEN 0 ELSE 1 END, x.f LIMIT 6`,
    )
    .bind(from, to, from, to)
    .all<TripCardWord>();
  return { stop, day: range.to, words: r.results };
}

/** 채점을 저장한 바로 뒤: 끝낸 몫을 그날 안에 적어 둔다(세션 끝 화면을 못 보고 앱을 닫아도 한 칸이 남게). 실패해도 채점 저장은 성공 */
export async function noteTrip(db: D1Database): Promise<void> {
  try {
    await loadTrip(db);
  } catch (e) {
    console.error('trip note', String(e));
  }
}

export const tripHandler = async ({ env }: { env: Env }) => Response.json(await loadTrip(env.DB));
export const tripCardHandler = async ({ env, params }: { env: Env; params: string[] }) => Response.json(await loadCard(env.DB, Number(params[0])));
