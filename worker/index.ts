// Worty Worker: 정적 자산(dist) 앞에서 /api/* 와 /img/* 만 받는다 + cron 두 개.
import { ARTICLE_ROUTES } from './articles.ts';
import { STUDY_ROUTES } from './study.ts';
import { FILL_ROUTES, askFillCounted } from './fill.ts';
import type { Env } from './env.ts';
import type {
  AdminWordsRequest,
  Card,
  DeckListResponse,
  InboxItem,
  Lang,
  Level,
  PracticeResultsRequest,
  ReviewInput,
  ReviewsRequest,
  ReviewsResponse,
  RunwayResponse,
  Settings,
  StatsResponse,
  TodayResponse,
  WordDetailResponse,
  WordsResponse,
} from '../shared/api.ts';
import { ITEM_SELECT, addExtra, buildToday, dropPlan, loadSettings, replaceFresh, rowToItem, secPerCard } from './deck.ts';
import { practiceItems, savePractice } from './practice.ts';
import { applyRating } from './fsrs.ts';
import { HARD_LAPSES } from '../shared/fsrs.ts';
import { DAY_START_H, addDays, studyDay, studyDayStartUtc } from './time.ts';
import { summarize } from './discord.ts';
import type { Payload } from './discord.ts';
import { LATER_MS, WEBHOOK_KEY, WEBHOOK_RE, laterAllowed, sendTest, webhookUrl } from './notify.ts';
import { MAX_SUBS, liveSubs, pushUrl, subId, writeSubs } from './push.ts';
import { BULK_MAX, HttpError, PUBLIC_MAX, bad, readJson } from './http.ts';
import { appKeyState, createPair, joinPair, roleOf, rotateKey } from './appkey.ts';
import type { Role } from './appkey.ts';
import { memo, memoDone, clearMemo } from './memo.ts';
import { BACKUP_KEY, PC_BACKUP_KEY } from './backup-clock.ts';
import { dictClear, dictEntries, dictForWord, dictKo, dictLink, dictLinkWord, dictSearch, dictStatus, dictTable, dictUpsert } from './dict.ts';
import { meterDb, isBulkPath, overBudget, recordReads } from './budget.ts';
import { drawSteps } from './draw-steps.ts';
import { ciLike, crossJoin, dayOf, isPg, withDb } from './db.ts';
import { foldDe, foldSql, formTerm, searchTerm } from '../shared/search.ts';
import { noteTrip, tripCardHandler, tripHandler } from './trip.ts';
import { POS_SET, WEAK_MIN, langOf, records, suspendWord, wordsCounts } from './stats.ts';
import { MAX_IMAGE_BYTES, approvePending, deletePending, getPending, listPending, putPending, rejectPending, reviewPending, listReviewLog, deleteReviewLog } from './pending.ts';
import {
  LIST_ORDER, wordsExport, addEnglish, addReport, addRequest, enFillWords, exampleWords, getNews, imageWords, insertWords, listChanges, listRequests, patchWords, putNews, putSkips,
  reseq, revertChange, reviewQueue, reviewStats, settleRequest, wordKeys, partsQueue,
} from './words.ts';

const json = (data: unknown, status = 200) => Response.json(data, { status });

const intParam = (v: string | null, def: number) => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : def;
};
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const sqlRows = (r: D1Result) => r.results as Record<string, unknown>[];
const count = (r: D1Result) => (r.results[0] as { n: number }).n;

interface Ctx {
  req: Request;
  env: Env;
  url: URL;
  params: string[];
  /** 무엇으로 들어왔나(관리 열쇠 · 앱키). 공개 길이면 null 일 수 있다 */
  role?: Role;
}
type Handler = (c: Ctx) => Promise<Response>;
/** [메서드, 경로 정규식, 처리기, 공개 여부] */
type Route = [string, RegExp, Handler, boolean?];

// ---------- 처리기 ----------

const health: Handler = async () => json({ ok: true, time: new Date().toISOString() });

const today: Handler = async ({ env, url }) => {
  const lang = langOf(url);
  const settings = await loadSettings(env.DB, lang);
  const [t, sec] = await Promise.all([buildToday(env.DB, settings, new Date(), lang), secPerCard(env.DB)]);
  // 영어는 단어 수도 알려 준다(0 이면 앱이 첫 사용 빈 화면을 보임)
  const langWords = lang === 'en' ? { lang_words: count(await env.DB.prepare("SELECT count(*) AS n FROM words WHERE lang = 'en'").all()) } : {};
  return json({ ...t, settings, sec_per_card: sec, ...langWords } satisfies TodayResponse);
};

/** 「새 단어 5개 더 받기」(D3) → 바뀐 오늘 몫. 하루 20개까지(넘으면 400 extra_max) */
const todayMore: Handler = async ({ env, url }) => {
  const lang = langOf(url);
  const settings = await loadSettings(env.DB, lang);
  await addExtra(env.DB, settings, new Date(), lang);
  clearMemo(env.DB);
  const t = await buildToday(env.DB, settings, new Date(), lang);
  return json({ ...t, settings } satisfies TodayResponse);
};

/** 채점 묶음 적용. reviewed_at 순으로 처리하고 한 batch 로 원자적으로 쓴다. 같은 (word_id, reviewed_at, session_id) 는 건너뛴다. */
const postReviews: Handler = async ({ req, env }) => {
  const body = await readJson<ReviewsRequest>(req);
  if (!body || typeof body.session_id !== 'string' || !Array.isArray(body.reviews)) throw bad('bad_request');
  if (body.reviews.length > 200) throw bad('too_many_reviews');
  for (const r of body.reviews as ReviewInput[]) {
    if (typeof r?.word_id !== 'string' || !Number.isInteger(r.rating) || r.rating < 1 || r.rating > 4)
      throw bad('bad_review');
    if (Number.isNaN(Date.parse(r.reviewed_at))) throw bad('bad_reviewed_at');
  }
  if (body.reviews.length === 0) return json({ applied: 0, cards: [] } satisfies ReviewsResponse);
  // 시각은 한 꼴(toISOString)로 — 학습일 셈이 ISO 글자 비교라 꼴이 다르면 어긋난다.
  // 지금 시각으로 고치지는 않는다(다시 보낼 때 다른 값이 되면 같은 채점을 두 번 적는다 — 검토 반영)
  const reviews = (body.reviews as ReviewInput[])
    .map((r) => ({ ...r, reviewed_at: new Date(r.reviewed_at).toISOString() }))
    .sort((a, b) => a.reviewed_at.localeCompare(b.reviewed_at));
  const ids = [...new Set(reviews.map((r) => r.word_id))];

  // 카드 불러오기(바인딩 100개 상한이라 100개씩) + 이미 적힌 채점(멱등)
  const cards = new Map<string, Card>();
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const { results } = await env.DB.prepare(
      `SELECT * FROM cards WHERE word_id IN (${chunk.map(() => '?').join(',')})`,
    )
      .bind(...chunk)
      .all();
    for (const row of results) cards.set(String(row.word_id), row as unknown as Card);
  }
  // 없는 단어(지운 카드)의 채점은 건너뛴다 — 404 로 묶음 전체를 거절하면 기기에 남은 채점이 영영 못 나간다
  const known = reviews.filter((r) => cards.has(r.word_id));
  if (!known.length) return json({ applied: 0, cards: [] } satisfies ReviewsResponse);
  reviews.splice(0, reviews.length, ...known);
  const first = reviews[0].reviewed_at;
  const last = reviews[reviews.length - 1].reviewed_at;
  const { results: existing } = await env.DB.prepare(
    'SELECT word_id, reviewed_at FROM reviews WHERE reviewed_at BETWEEN ? AND ? AND session_id = ?',
  )
    .bind(first, last, body.session_id)
    .all<{ word_id: string; reviewed_at: string }>();
  const seen = new Set(existing.map((r) => `${r.word_id}|${r.reviewed_at}`));

  const stmts: D1PreparedStatement[] = [];
  const touched = new Set<string>();
  let applied = 0;
  for (const r of reviews) {
    const key = `${r.word_id}|${r.reviewed_at}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const prev = cards.get(r.word_id)!;
    // 다른 기기에서 늦게 온 묶음(하루 넘게 오프라인)은 마지막 채점보다 이르다 → ts-fsrs 가 「Invalid delta_t」로 던져 묶음 전체가 500 이었다(12-11 검수).
    // 계산에 넘기는 시각만 마지막 채점으로 당긴다(worker/practice.ts 와 같은 규칙). 저장하는 reviewed_at 과 멱등 키(seen)는 원래 값 —
    // 서버 상태에 따라 키가 바뀌면 다시 보낸 같은 채점을 두 번 적는다
    const at = new Date(Math.max(Date.parse(r.reviewed_at), prev.last_review ? Date.parse(prev.last_review) : 0));
    const { nextRow, log } = applyRating(prev, r.rating, at);
    // elapsed_days = 지난 채점 뒤 며칠, scheduled_days = 이번 채점이 정한 다음 간격
    stmts.push(
      env.DB.prepare(
        'INSERT INTO reviews(word_id, rating, reviewed_at, elapsed_days, scheduled_days, session_id, prev_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      ).bind(r.word_id, r.rating, r.reviewed_at, log.elapsed_days, nextRow.scheduled_days, body.session_id, JSON.stringify(prev)),
    );
    cards.set(r.word_id, nextRow);
    touched.add(r.word_id);
    applied++;
  }
  for (const id of touched) {
    const c = cards.get(id)!;
    stmts.push(
      env.DB.prepare(
        `UPDATE cards SET state = ?, due = ?, stability = ?, difficulty = ?, elapsed_days = ?, scheduled_days = ?,
         learning_steps = ?, reps = ?, lapses = ?, last_review = ?, introduced_at = ?, suspended = ?, suspended_at = ? WHERE word_id = ?`,
      ).bind(
        c.state, c.due, c.stability, c.difficulty, c.elapsed_days, c.scheduled_days,
        c.learning_steps, c.reps, c.lapses, c.last_review, c.introduced_at, c.suspended, c.suspended_at ?? null, id,
      ),
    );
  }
  if (stmts.length) await env.DB.batch(stmts);
  clearMemo(env.DB);
  return json({ applied, cards: [...touched].map((id) => cards.get(id)!) } satisfies ReviewsResponse);
};

/**
 * 단어 목록. state 뜻: new = 0, learning = 1|3, review = 2(만기 여부 무관), done = 2 이고 안정도 30일 이상.
 * q 는 lemma / gloss_ko / gloss_en 부분 일치(LIKE, 영문은 대소문자 무시).
 */
const words: Handler = async ({ env, url }) => {
  const q = url.searchParams.get('q')?.trim();
  const level = url.searchParams.get('level') ?? 'all';
  const state = url.searchParams.get('state') ?? 'all';
  const page = Math.max(1, intParam(url.searchParams.get('page'), 1));
  const size = clamp(intParam(url.searchParams.get('size'), 50), 1, 200);
  const where: string[] = ['w.lang = ?'];
  const binds: unknown[] = [langOf(url)];
  if (q) {
    // 표제어는 움라우트를 푼 글자로(ae = ä · ss = ß), 앞의 der/die/das/sich 는 뗀다(shared/search.ts). 뜻은 그대로 부분 일치
    const esc = (t: string) => `%${t.replace(/[\\%_]/g, '\\$&')}%`;
    const lk = ciLike(env.DB);
    // 판 4 과제 11: 활용형으로도 찾는다(nahm → zunehmen, Pläne → Plan). forms 칸은 '|nahm|zugenommen|' 꼴이라 낱말 통째로만 맞춘다
    where.push(`(${foldSql('w.lemma')} LIKE ? ESCAPE '\\' OR w.gloss_ko ${lk} ? ESCAPE '\\' OR w.gloss_en ${lk} ? ESCAPE '\\' OR ${foldSql('w.forms')} LIKE ? ESCAPE '\\')`);
    binds.push(esc(searchTerm(q)), esc(q), esc(q), esc(`|${formTerm(q)}|`));
  }
  const pos = url.searchParams.get('pos');
  if (pos && POS_SET.has(pos)) {
    where.push('w.pos = ?');
    binds.push(pos);
  }
  // 판 4 과제 17: 단어 탭은 표현(품사 phrase)을 빼고, 표현 탭은 표현만. 없으면 가르지 않는다(연습 등 옛 부름)
  const kind = url.searchParams.get('kind');
  if (kind === 'word') where.push("w.pos <> 'phrase'");
  else if (kind === 'expr') where.push("w.pos = 'phrase'");
  const image = url.searchParams.get('image');
  if (image === 'yes') where.push("w.image_status = 'ok'");
  else if (image === 'no') where.push("w.image_status <> 'ok'");
  if (url.searchParams.get('weak') === '1') where.push(`c.lapses >= ${WEAK_MIN}`);
  if (url.searchParams.get('week') === '1') {
    where.push('c.introduced_at >= ?');
    binds.push(studyDayStartUtc(addDays(studyDay(), -6)));
  }
  if (level === 'B1' || level === 'B2' || level === 'C1') {
    where.push('w.level = ?');
    binds.push(level);
  }
  if (state === 'new') where.push('c.state = 0');
  else if (state === 'learning') where.push('c.state IN (1, 3)');
  else if (state === 'review') where.push('c.state = 2'); // 오늘 만기 복습도 포함
  else if (state === 'done') where.push('c.state = 2 AND c.stability >= 30');
  else if (state === 'suspended') where.push('c.suspended = 1');
  // 정렬(B3): 배운 날짜 = 첫 채점 시각(introduced_at) 최근 순, 가나다 = sich 뺀 표제어
  const sort = url.searchParams.get('sort');
  if (sort === 'learned') where.push('c.introduced_at IS NOT NULL');
  const order =
    sort === 'learned'
      ? 'c.introduced_at DESC, w.seq'
      : sort === 'weak'
        ? 'c.lapses DESC, w.seq'
        : sort === 'alpha'
        ? `${ALPHA_KEY}, w.seq`
        : LIST_ORDER;
  const cond = (extra: string[]) => (where.length || extra.length ? ' WHERE ' + [...where, ...extra].join(' AND ') : '');
  const from = `FROM words w JOIN cards c ON c.word_id = w.id${cond([])}`;
  // 쪽 질의를 먼저. 총수는 따로 세지 않는다 —
  //  꽉 차지 않은 쪽이면 offset + 줄 수가 곧 총수, 꽉 찼으면 120초 기억한 count(*) (옛: 쪽마다 count(*) 로 행 ≈1.7만씩 더 읽음)
  //  no_total=1(목록 연습처럼 총수를 안 쓰는 쪽)이면 세지 않고 지금까지 본 수만 돌려준다
  const offset = (page - 1) * size;
  let got: ReturnType<typeof rowToItem>[];
  if (order === LIST_ORDER) {
    // 학습 순서는 「배운 카드 → 안 배운 카드」 두 토막. 한 질의로 하면 조인 전체를 정렬해 쪽마다 2.4만 행을 읽었다(2026-10-30).
    //  배운 토막: cards_introduced · cards_state 색인으로 배운 카드만 모아 정렬(수백 장)
    //  안 배운 토막: words_seq 색인을 앞에서부터 걸어 쪽만큼만 읽는다(LIMIT 에서 멈춤)
    //  state=배움·복습·끝 거르기는 안 배운 카드(state 0)가 못 맞으니 앞 토막만 본다
    // CROSS JOIN 은 조인 순서를 못 박는 말 — 0010 의 cards_state 색인이 생기면 계획기가 cards 부터(8천 장 전부) 걷는 쪽을 골랐다
    // Postgres 는 INDEXED BY 가 없고 CROSS JOIN 에 ON 을 못 붙인다(worker/db.ts) — 거기선 계획기에 맡긴다
    const cj = crossJoin(env.DB);
    const learnedSql = `SELECT ${ITEM_SELECT}
      FROM (SELECT word_id FROM cards WHERE state IN (1, 2, 3) UNION SELECT word_id FROM cards${isPg(env.DB) ? '' : ' INDEXED BY cards_introduced'} WHERE introduced_at IS NOT NULL) l
      ${cj} cards c ON c.word_id = l.word_id ${cj} words w ON w.id = l.word_id${cond([])}`;
    const freshSql = `SELECT ${ITEM_SELECT} FROM words w ${cj} cards c ON c.word_id = w.id${cond(['c.state = 0 AND c.introduced_at IS NULL'])}`;
    const onlyLearned = ['learning', 'review', 'done'].includes(state); // 모르는 state 는 필터 없음(옛 동작)
    const r = await env.DB.prepare(`${learnedSql} ORDER BY w.seq, w.lemma LIMIT ? OFFSET ?`).bind(...binds, size, offset).all();
    got = sqlRows(r).map(rowToItem);
    if (!onlyLearned && got.length < size) {
      // 앞 토막이 바닥났다: 쪽이 앞 토막 끝에서 시작했으면 offset + 줄 수가 앞 토막 크기, 아예 넘어왔으면(줄 0) 따로 센다
      const nLearned = got.length > 0 || offset === 0
        ? offset + got.length
        : count(await env.DB.prepare(`SELECT count(*) AS n FROM (${learnedSql}) t`).bind(...binds).all());
      const f = await env.DB.prepare(`${freshSql} ORDER BY w.seq, w.lemma LIMIT ? OFFSET ?`)
        .bind(...binds, size - got.length, Math.max(0, offset - nLearned))
        .all();
      got.push(...sqlRows(f).map(rowToItem));
    }
  } else {
    const rows = await env.DB.prepare(`SELECT ${ITEM_SELECT} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...binds, size, offset).all();
    got = sqlRows(rows).map(rowToItem);
  }
  let total: number;
  if (got.length < size && (got.length > 0 || offset === 0)) total = offset + got.length;
  else if (url.searchParams.get('no_total') === '1') total = offset + got.length;
  else {
    const key = `words-count|${from}|${JSON.stringify(binds)}`;
    total = await memo(env.DB, key, 120_000, async () => count(await env.DB.prepare(`SELECT count(*) AS n ${from}`).bind(...binds).all()));
  }
  if (q && got.length) await markFormHits(env.DB, got, q);
  return json({ total, page, size, items: got } satisfies WordsResponse);
};

/** 표제어로는 안 맞고 활용형으로 맞은 줄에 그 꼴을 적는다(목록이 「nahm → zunehmen」을 보여 주게). 쪽 크기(≤200)만큼만 읽는다 */
async function markFormHits(db: D1Database, items: WordsResponse['items'], q: string) {
  const term = formTerm(q);
  const need = items.filter((it) => it.word.lang !== 'en' && !foldDe(it.word.lemma).includes(searchTerm(q)));
  if (!term || !need.length) return;
  const r = await db
    .prepare(`SELECT id, forms FROM words WHERE id IN (${need.map(() => '?').join(', ')})`)
    .bind(...need.map((it) => it.word.id))
    .all<{ id: string; forms: string | null }>();
  const forms = new Map(r.results.map((x) => [x.id, x.forms]));
  for (const it of need) {
    const hit = (forms.get(it.word.id) ?? '').split('|').find((f) => f && foldDe(f) === term);
    if (hit) it.form_hit = hit;
  }
}

/** 가나다 정렬 열쇠: sich 빼고, 움라우트·ß 를 풀고, 소문자(lower 는 ASCII 만이라 Ä 등은 직접) */
const ALPHA_KEY = (() => {
  let e = "CASE WHEN lower(w.lemma) LIKE 'sich %' THEN substr(w.lemma, 6) ELSE w.lemma END";
  for (const [a, b] of [['Ä', 'a'], ['Ö', 'o'], ['Ü', 'u'], ['ä', 'a'], ['ö', 'o'], ['ü', 'u'], ['ß', 'ss']]) e = `replace(${e}, '${a}', '${b}')`;
  return `lower(${e})`;
})();

/** 추가 연습 묶음(B4): 범위 안 배운 카드에서 무작위 n장. today = 오늘 학습일에 본 카드 · week = 최근 7학습일 · all = 배운 카드 전체 */
const drill: Handler = async ({ env, url }) => {
  const scope = url.searchParams.get('scope');
  const n = clamp(intParam(url.searchParams.get('n'), 10), 1, 50);
  const day = studyDay();
  const since = scope === 'today' ? studyDayStartUtc(day) : scope === 'week' ? studyDayStartUtc(addDays(day, -6)) : null;
  const r = await env.DB.prepare(
    `SELECT ${ITEM_SELECT} FROM words w JOIN cards c ON c.word_id = w.id
     WHERE c.state IN (1, 2, 3) AND c.suspended = 0 AND w.lang = ?${since ? ' AND c.last_review >= ?' : ''} ORDER BY random() LIMIT ?`,
  )
    .bind(...(since ? [langOf(url), since, n] : [langOf(url), n]))
    .all();
  return json({ items: sqlRows(r).map(rowToItem) } satisfies DeckListResponse);
};

// ---------- 더 공부하기(기획 v8 과제 4, worker/practice.ts) ----------

const practice: Handler = async ({ env, url }) =>
  json(
    await practiceItems(env.DB, await loadSettings(env.DB, langOf(url)), url.searchParams.get('scope'), clamp(intParam(url.searchParams.get('n'), 10), 1, 50), new Date(), langOf(url)),
  );
const postPractice: Handler = async ({ req, env }) => json(await savePractice(env.DB, await readJson<PracticeResultsRequest>(req)));

/** 관사 1분(B5): 배운 명사(관사 있는 것) 무작위 n개. 모자라면 아직 안 배운 명사를 학습 순서대로 채운다 */
const artikel: Handler = async ({ env, url }) => {
  const n = clamp(intParam(url.searchParams.get('n'), 20), 1, 50);
  const noun = "w.lang = 'de' AND w.pos = 'noun' AND w.gender IN ('der', 'die', 'das')";
  const seen = await env.DB.prepare(
    `SELECT ${ITEM_SELECT} FROM words w JOIN cards c ON c.word_id = w.id WHERE ${noun} AND c.state IN (1, 2, 3) AND c.suspended = 0 ORDER BY random() LIMIT ?`,
  )
    .bind(n)
    .all();
  const items = sqlRows(seen).map(rowToItem);
  if (items.length < n) {
    const more = await env.DB.prepare(
      `SELECT ${ITEM_SELECT} FROM words w JOIN cards c ON c.word_id = w.id WHERE ${noun} AND c.state = 0 ORDER BY w.seq, w.lemma LIMIT ?`,
    )
      .bind(n - items.length)
      .all();
    items.push(...sqlRows(more).map(rowToItem));
  }
  return json({ items } satisfies DeckListResponse);
};

const wordDetail: Handler = async ({ env, params: [id] }) => {
  const [row, revs, ox] = await env.DB.batch([
    env.DB.prepare(`SELECT ${ITEM_SELECT}, w.scene_en, w.memo FROM words w JOIN cards c ON c.word_id = w.id WHERE w.id = ?`).bind(id),
    env.DB.prepare(
      'SELECT id, rating, reviewed_at, scheduled_days FROM reviews WHERE word_id = ? ORDER BY reviewed_at DESC LIMIT 20',
    ).bind(id),
    env.DB.prepare(
      'SELECT count(*) AS n, sum(CASE WHEN rating = 1 THEN 1 ELSE 0 END) AS x FROM reviews WHERE word_id = ? AND undone = 0',
    ).bind(id),
  ]);
  const oxRow = (ox.results[0] ?? {}) as { n?: number; x?: number | null };
  const x = Number(oxRow.x ?? 0);
  const r = row.results[0];
  if (!r) throw new HttpError(404, 'not_found');
  const item = rowToItem(r as Record<string, unknown>);
  const memo = ((r as Record<string, unknown>).memo as string | null) ?? null;
  return json({ ...item, scene_en: ((r as Record<string, unknown>).scene_en as string | null) ?? null, ...(memo ? { memo } : {}), reviews: revs.results, ox: { o: Number(oxRow.n ?? 0) - x, x } } as WordDetailResponse);
};

const stats: Handler = async ({ env, url }) => {
  const lang = langOf(url);
  const todayDay = studyDay();
  // ponytail: 열기 지도와 연속일을 한 질의(최근 400일)로. 400일 넘는 연속은 400 으로 보인다.
  const windowStart = studyDayStartUtc(addDays(todayDay, -399));
  // 전체 수·등급별·상태별·그림 수는 천천히 변한다 → 120초 기억(채점·단어 추가 때 비움). 옛: 질의 4개 ≈ 4.4만 행/번
  const counts0 = await memo(env.DB, `stats-counts|${lang}`, 120_000, async () => {
    const [bl, bs, imgOk] = await env.DB.batch([
      env.DB.prepare('SELECT level, count(*) AS n FROM words WHERE lang = ? GROUP BY level').bind(lang),
      env.DB.prepare('SELECT c.state AS state, count(*) AS n FROM cards c JOIN words w ON w.id = c.word_id WHERE w.lang = ? GROUP BY c.state').bind(lang),
      // 그림 ok 만 담은 부분 색인(words_image_ok, 0011)을 훑어 센다(ok 가 늘수록 비용도 늘지만 120초 기억)
      env.DB.prepare("SELECT count(*) AS n FROM words WHERE lang = ? AND image_status = 'ok'").bind(lang),
    ]);
    return { bl: bl.results as Array<{ level: Level; n: number }>, bs: bs.results as Array<{ state: number; n: number }>, imgOk: count(imgOk) };
  });
  const [days, dt] = await env.DB.batch([
    env.DB.prepare(
      // 학습일 = 한국 시각 − 4시간의 날짜 → UTC 에 (9 − 4) 시간 더한 날짜
      `SELECT ${dayOf(env.DB, 'reviewed_at', 9 - DAY_START_H)} AS day, count(*) AS n
       FROM reviews WHERE reviewed_at >= ? AND undone = 0 GROUP BY day ORDER BY day`,
    ).bind(windowStart),
    // 내일 학습일이 끝날 때까지(= 모레 04:00 KST 전) 올 카드
    env.DB.prepare('SELECT count(*) AS n FROM cards c JOIN words w ON w.id = c.word_id WHERE w.lang = ? AND c.state IN (1, 2, 3) AND c.due < ?').bind(
      lang,
      studyDayStartUtc(addDays(todayDay, 2)),
    ),
  ]);
  const totalWords = counts0.bl.reduce((a, r) => a + r.n, 0);
  const byLevel = { B1: 0, B2: 0, C1: 0 } as Record<Level, number>;
  for (const r of counts0.bl) if (r.level in byLevel) byLevel[r.level] = r.n;
  const stateName = ['new', 'learning', 'review', 'relearning'] as const;
  const byState = { new: 0, learning: 0, review: 0, relearning: 0 };
  for (const r of counts0.bs) {
    const k = stateName[r.state];
    if (k) byState[k] = r.n;
  }
  const dayRows = days.results as Array<{ day: string; n: number }>;
  const counts = new Map(dayRows.map((r) => [r.day, r.n]));
  const heat: StatsResponse['heat'] = [];
  for (let i = 83; i >= 0; i--) {
    const day = addDays(todayDay, -i);
    heat.push({ day, count: counts.get(day) ?? 0 });
  }
  // 오늘 또는 어제부터 거슬러 올라가며 끊기지 않는 날 수
  let streak = 0;
  let cursor = counts.has(todayDay) ? todayDay : addDays(todayDay, -1);
  while (counts.has(cursor)) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  return json({
    total_words: totalWords,
    by_level: byLevel,
    by_state: byState,
    images: counts0.imgOk,
    heat,
    streak_days: streak,
    due_tomorrow: count(dt),
  } satisfies StatsResponse);
};

const inbox: Handler = async ({ env }) => {
  const { results } = await env.DB.prepare(
    'SELECT id, kind, day, sent_at, opened_at, status, payload_json, push_sent, push_total FROM notifications ORDER BY id DESC LIMIT 30',
  ).all<{
    id: number;
    kind: InboxItem['kind'];
    day: string;
    sent_at: string | null;
    opened_at: string | null;
    status: InboxItem['status'];
    payload_json: string;
    push_sent: number | null;
    push_total: number | null;
  }>();
  const items: InboxItem[] = results.map(({ payload_json, ...r }) => ({
    ...r,
    ...summarize(JSON.parse(payload_json) as Payload),
  }));
  return json({ items });
};

/** 알림을 눌러 앱을 열었다(A4): 링크의 ?n= 을 앱이 보낸다. 처음 한 번만 적는다 */
const openedNotification: Handler = async ({ env, params: [id] }) => {
  const r = await env.DB.prepare(
    'UPDATE notifications SET opened_at = ? WHERE id = ? AND opened_at IS NULL',
  )
    .bind(new Date().toISOString(), Number(id))
    .run();
  return json({ ok: true, updated: r.meta.changes ?? 0 });
};

/**
 * 공개: 폰 알림의 「1시간 뒤」(A2). 서비스 워커는 접속 키가 없어 알림 행의 action_key 로 확인한다.
 * 그날(학습일) 저녁 통이고, 미룬 통이 아직 없고, 1시간 뒤가 23:30 KST 이전일 때만 받는다.
 */
const notifyLater: Handler = async ({ req, env }) => {
  const b = await readJson<{ id?: unknown; key?: unknown }>(req, PUBLIC_MAX);
  if (!Number.isInteger(b?.id) || typeof b?.key !== 'string') throw bad('bad_request');
  const row = await env.DB.prepare('SELECT kind, day, status, action_key FROM notifications WHERE id = ?')
    .bind(b.id)
    .first<{ kind: string; day: string; status: string; action_key: string | null }>();
  if (!row || !row.action_key || row.action_key !== b.key) throw new HttpError(403, 'forbidden');
  const now = new Date();
  if (row.kind !== 'evening' || row.status !== 'sent' || row.day !== studyDay(now)) return json({ ok: false, error: 'not_tonight' });
  const dup = await env.DB.prepare("SELECT id FROM notifications WHERE kind = 'evening_later' AND day = ?").bind(row.day).first();
  if (dup) return json({ ok: false, error: 'already' });
  if (!laterAllowed(now)) return json({ ok: false, error: 'too_late' });
  const at = now.getTime() + LATER_MS;
  return json(await scheduler(env).later(at));
};

const getSettings: Handler = async ({ env, url }) => json(await loadSettings(env.DB, langOf(url)));

const putSettings: Handler = async ({ req, env, url }) => {
  const lang = langOf(url);
  const body = await readJson<Partial<Settings>>(req);
  if (!body || typeof body !== 'object') throw bad('bad_request');
  const updates: Array<[string, string]> = [];
  const intIn = (k: 'new_per_day' | 'session_max' | 'evening_min', lo: number, hi: number) => {
    if (!(k in body)) return;
    const v = body[k];
    if (!Number.isInteger(v) || (v as number) < lo || (v as number) > hi) throw bad(`${k} must be ${lo}..${hi}`);
    // 영어 하루 새 단어 수는 'en.' 접두 키(v15)
    updates.push([lang === 'en' && k === 'new_per_day' ? 'en.new_per_day' : k, String(v)]);
  };
  intIn('new_per_day', 1, 50);
  intIn('session_max', 5, 100);
  // 레벨: 영어는 'en.level' 키(독일어 값을 바꾸지 않게)
  if ('level' in body) {
    if (body.level !== 'B1' && body.level !== 'B2' && body.level !== 'C1') throw bad('level must be B1|B2|C1');
    updates.push([lang === 'en' ? 'en.level' : 'level', body.level]);
  }
  if ('swipe_mode' in body) {
    if (body.swipe_mode !== 2 && body.swipe_mode !== 4) throw bad('swipe_mode must be 2|4');
    updates.push(['swipe_mode', String(body.swipe_mode)]);
  }
  if ('vacation_until' in body) {
    const v = body.vacation_until;
    if (typeof v !== 'string' || (v !== '' && Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ) || (v !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(v)))
      throw bad('vacation_until must be YYYY-MM-DD or empty');
    updates.push(['vacation_until', v]);
  }
  if ('onboarded' in body) {
    if (typeof body.onboarded !== 'boolean') throw bad('onboarded must be boolean');
    updates.push(['onboarded', body.onboarded ? '1' : '0']);
  }
  if ('discord_on' in body) {
    if (typeof body.discord_on !== 'boolean') throw bad('discord_on must be boolean');
    updates.push(['discord_on', body.discord_on ? '1' : '0']);
  }
  if ('evening_mode' in body) {
    if (body.evening_mode !== 'none_today' && body.evening_mode !== 'any_left') throw bad('evening_mode must be none_today|any_left');
    updates.push(['evening_mode', body.evening_mode]);
  }
  intIn('evening_min', 1, 30);
  if ('review_only_day' in body) {
    const v = body.review_only_day;
    if (typeof v !== 'string' || (v !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(v))) throw bad('review_only_day must be YYYY-MM-DD or empty');
    updates.push(['review_only_day', v]);
  }
  if (updates.length === 0) throw bad('nothing_to_update');
  const at = new Date().toISOString().replace('T', ' ').slice(0, 19); // datetime('now') 꼴(UTC) — 두 DB 공용으로 여기서 만든다
  await env.DB.batch([
    ...updates.map(([k, v]) =>
      env.DB.prepare(
        'INSERT INTO settings(key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      ).bind(k, v, at),
    ),
    // 하루 새 단어 수·레벨이 바뀌면 오늘 새 단어 목록을 버린다 → 다음에 열 때 새 설정으로 다시 정함
    ...(updates.some(([k]) => k === 'new_per_day' || k === 'en.new_per_day') ? [dropPlan(env.DB, new Date(), lang)] : []),
    ...(updates.some(([k]) => k === 'level') ? [dropPlan(env.DB)] : []),
    ...(updates.some(([k]) => k === 'en.level') ? [dropPlan(env.DB, new Date(), 'en')] : []),
  ]);
  return json(await loadSettings(env.DB, lang));
};

const testNotification: Handler = async ({ env }) => {
  const r = await sendTest(env);
  if ('skipped' in r) return json({ ok: false, status: 'skipped', error: r.skipped });
  return json({ ok: r.ok, status: r.status, error: r.error, discord: r.discord, push: r.push });
};

/** 웹훅 상태(주소는 돌려주지 않음) */
const getWebhook: Handler = async ({ env }) =>
  json({ set: Boolean(await webhookUrl(env)), source: env.DISCORD_WEBHOOK ? 'secret' : (await env.IMG.get(WEBHOOK_KEY)) ? 'app' : null });

/** 설정 화면에서 붙여 넣은 웹훅 저장 → 바로 시험 통. 실패하면 저장한 것을 되돌린다. */
const putWebhook: Handler = async ({ req, env }) => {
  const body = (await req.json().catch(() => null)) as { url?: unknown } | null;
  const url = typeof body?.url === 'string' ? body.url.trim() : '';
  if (!WEBHOOK_RE.test(url)) throw bad('bad_webhook_url');
  const before = await env.IMG.get(WEBHOOK_KEY);
  await env.IMG.put(WEBHOOK_KEY, url);
  const r = env.DISCORD_WEBHOOK ? null : await sendTest(env, new Date(), { discord: 'always' });
  // 시험 통은 기기로도 가지만, 웹훅을 남길지는 디스코드 쪽 결과로만 정한다
  const ok = r !== null && 'discord' in r && r.discord.ok;
  if (r !== null && !ok) {
    if (before) await env.IMG.put(WEBHOOK_KEY, before);
    else await env.IMG.delete(WEBHOOK_KEY);
  }
  return json({
    ok,
    status: r === null ? 'secret_in_use' : 'skipped' in r ? 'skipped' : ok ? 'sent' : 'failed',
    error: r && 'discord' in r ? r.discord.error : undefined,
  });
};

// ---------- 웹 푸시 기기 등록(worker/push.ts) ----------

// 구독 열쇠 길이: p256dh = P-256 공개점 65바이트 → 87자, auth = 16바이트 → 22자(base64url)
const P256DH = /^[\w-]{87}=?$/;
const AUTH = /^[\w-]{22}(==)?$/;

const pushKey: Handler = async ({ env }) => json({ publicKey: env.VAPID_PUBLIC_KEY });

/** body = PushSubscription.toJSON(). 같은 endpoint 면 덮어쓰고, 10대를 넘으면 오래된 것부터 뺀다 */
const pushSubscribe: Handler = async ({ req, env, url }) => {
  const b = await readJson<{ endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown }; label?: unknown }>(req);
  const endpoint = b?.endpoint;
  const { p256dh, auth } = b?.keys ?? {};
  if (typeof endpoint !== 'string' || endpoint.length > 1000 || !pushUrl(endpoint)) throw bad('bad_endpoint');
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || !P256DH.test(p256dh) || !AUTH.test(auth)) throw bad('bad_keys');
  const all = await liveSubs(env);
  const prev = all.find((s) => s.endpoint === endpoint);
  const subs = all.filter((s) => s.endpoint !== endpoint);
  // v14 N1: 기기 이름(화면이 보냄) · 등록한 주소 · 마지막으로 받아 간 때(같은 기기를 다시 올려도 이어 둠)
  const label = typeof b?.label === 'string' ? b.label.slice(0, 40) : prev?.label;
  subs.push({ ...prev, endpoint, keys: { p256dh, auth }, added: prev?.added ?? new Date().toISOString(), seen: new Date().toISOString(), origin: url.host, ...(label ? { label } : {}) });
  const kept = subs.slice(-MAX_SUBS);
  await writeSubs(env, kept);
  return json({ ok: true, count: kept.length });
};

/** v14 N1: 알림 받는 기기 목록(주소 자체는 안 돌려줌 — id = 주소 해시 앞 16자, 화면이 제 주소로 같은 값을 만들어 「이 기기」를 찾는다) */
const pushDevices: Handler = async ({ env }) => {
  const subs = await liveSubs(env);
  return json({ items: await Promise.all(subs.map(async (s) => ({ id: await subId(s.endpoint), label: s.label ?? null, origin: s.origin ?? null, added: s.added, seen: s.seen ?? null, last_ok: s.last_ok ?? null, last_err: s.last_err ?? null }))) });
};
const deletePushDevice: Handler = async ({ env, params }) => {
  const subs = await liveSubs(env);
  const ids = await Promise.all(subs.map((s) => subId(s.endpoint)));
  const kept = subs.filter((_, i) => ids[i] !== params[0]);
  if (kept.length === subs.length) throw new HttpError(404, 'not_found');
  await writeSubs(env, kept);
  return json({ ok: true, count: kept.length });
};

// ---------- 이미 아는 낱말(v14 L6) ----------
/** 새 단어를 바로 일주일 뒤 복습으로(독독독 「원래 알던 단어」). 오늘 새 단어 몫은 다음 후보 하나로 채운다 */
const knownWord: Handler = async ({ env, params: [id] }) => {
  const now = new Date();
  const at = now.toISOString();
  const due = new Date(now.getTime() + 7 * 86_400_000).toISOString();
  const lang: Lang = (await env.DB.prepare('SELECT lang FROM words WHERE id = ?').bind(id).first<{ lang: string }>())?.lang === 'en' ? 'en' : 'de';
  const r = await env.DB.prepare(
    `UPDATE cards SET state = 2, due = ?, stability = 7, difficulty = CASE WHEN difficulty > 0 THEN difficulty ELSE 3 END,
       scheduled_days = 7, elapsed_days = 0, learning_steps = 0, reps = reps + 1, last_review = ?, introduced_at = coalesce(introduced_at, ?)
     WHERE word_id = ? AND state = 0`,
  )
    .bind(due, at, at, id)
    .run();
  if (!r.meta.changes) throw new HttpError(409, 'not_new');
  const { added } = await replaceFresh(env.DB, await loadSettings(env.DB, lang), id, now, lang);
  clearMemo(env.DB);
  return json({ ok: true, due, added });
};

// ---------- 처음 뜨는 화면 미리 보기(v14 E2, 공개) ----------
/** 열쇠 없이 보는 카드 한 장: 그림 있는 쉬운 낱말 300개 중 날마다 하나. 단어장 내용(배운 것 · 기록)은 안 실린다 */
const preview: Handler = async ({ env }) => {
  const off = Math.floor(Date.now() / 86_400_000) % 300;
  // 누구나 부르는 길이라 한 시간에 한 번만 DB 를 읽는다(결과는 하루에 한 번 바뀐다)
  const w = await memoDone(env.DB, `preview|${off}`, 3_600_000, () =>
    env.DB.prepare(
      "SELECT id, lemma, gender, pos, gloss_ko FROM words WHERE lang = 'de' AND image_status = 'ok' AND gloss_ko IS NOT NULL AND gloss_ko <> '' ORDER BY seq LIMIT 1 OFFSET ?",
    )
      .bind(off)
      .first<{ id: string; lemma: string; gender: string | null; pos: string; gloss_ko: string }>(),
  );
  return Response.json(w ? { ...w, image: `/img/${w.id}.webp` } : null, { headers: { 'cache-control': 'public, max-age=3600' } });
};

// ---------- 앱키(worker/appkey.ts, v14 E1) ----------
const getAppKey: Handler = async ({ env, role }) => json(await appKeyState(env, role ?? null));
/** 새 앱키 = 옛 앱키로 이어 둔 것도 끊는다: 알림 받는 기기는 liveSubs 가 시각으로 거르고, 앱에서 넣은 디스코드 주소는 여기서 지운다 */
const postAppKey: Handler = async ({ env, role }) => {
  const made = await rotateKey(env, role ?? null);
  // 새 앱키는 이 응답에만 실리므로 지우기가 실패해도 응답은 준다(같은 KV 키 쓰기는 1초에 한 번이라 한 번 더 해 본다)
  await env.IMG.delete(WEBHOOK_KEY)
    .catch(async () => {
      await new Promise((ok) => setTimeout(ok, 1100));
      await env.IMG.delete(WEBHOOK_KEY);
    })
    .catch((e) => console.error('webhook clear', String(e)));
  return json(made);
};
const postPair: Handler = async ({ req, env, role }) => json(await createPair(req, env, role ?? null));
const postJoin: Handler = async ({ req, env }) => json(await joinPair(env, (await readJson<{ code?: unknown }>(req, PUBLIC_MAX))?.code));

const pushUnsubscribe: Handler = async ({ req, env }) => {
  const b = await readJson<{ endpoint?: unknown }>(req);
  if (typeof b?.endpoint !== 'string') throw bad('bad_endpoint');
  const subs = await liveSubs(env);
  const kept = subs.filter((s) => s.endpoint !== b.endpoint);
  if (kept.length !== subs.length) await writeSubs(env, kept);
  return json({ ok: true, count: kept.length });
};

// ---------- 단어 관리(worker/words.ts) ----------

const adminKeys: Handler = async ({ env }) => json(await wordKeys(env.DB));
const adminImages: Handler = async ({ env }) => json(await imageWords(env.DB));
/** 스크립트용 단어 전부(질의 한 번) — /api/words 를 쪽마다 넘기지 않게 */
const adminWordsExport: Handler = async ({ env }) => json(await wordsExport(env.DB));
const adminExamples: Handler = async ({ env, url }) => json(await exampleWords(env.DB, langOf(url)));
const adminInsert: Handler = async ({ req, env }) => {
  const out = await insertWords(env.DB, (await readJson<{ items?: Array<Record<string, unknown>> }>(req, BULK_MAX))?.items);
  clearMemo(env.DB);
  return json(out);
};
/** 단어 칸 고치기 + 고침 기록(scripts/words/review.mjs) · 글 채우기(daily.mjs) */
const adminWords: Handler = async ({ req, env }) => {
  const out = await patchWords(env.DB, (await readJson<AdminWordsRequest>(req, BULK_MAX))?.items);
  clearMemo(env.DB);
  return json(out);
};
// ---------- 사전 읽기(B1 · B2) ----------
const dictWord: Handler = async ({ env, params: [id] }) => json(await dictForWord(env.DB, id));
const dictEntry: Handler = async ({ env, params: [id] }) => {
  const [e] = await dictEntries(env.DB, [Number(id)]);
  if (!e) throw new HttpError(404, 'not_found');
  return json(e);
};
const dictKoEntry: Handler = async ({ env, params: [id] }) => {
  const e = await dictKo(env.DB, Number(id));
  if (!e) throw new HttpError(404, 'not_found');
  return json(e);
};
const dictFind: Handler = async ({ env, url }) => json(await dictSearch(env.DB, url.searchParams.get('q') ?? ''));
const dictLinkOne: Handler = async ({ req, env, params: [id] }) =>
  json(await dictLinkWord(env.DB, id, (await readJson<{ dict_id?: unknown }>(req))?.dict_id ?? null));
// ---------- 사전 표 싣기(worker/dict.ts · scripts/dict/load.mjs) — 응답은 수만 ----------
const adminDictPut: Handler = async ({ req, env, params: [t] }) =>
  json(await dictUpsert(env.DB, dictTable(t), (await readJson<{ rows?: unknown }>(req, BULK_MAX))?.rows));
const adminDictClear: Handler = async ({ env, params: [t] }) => json(await dictClear(env.DB, dictTable(t)));
const adminDictStatus: Handler = async ({ env }) => json(await dictStatus(env.DB));
const adminDictLink: Handler = async ({ req, env }) => {
  const out = await dictLink(env.DB, (await readJson<{ items?: unknown }>(req))?.items);
  clearMemo(env.DB);
  return json(out);
};
const adminReviewQueue: Handler = async ({ env, url }) =>
  json({ items: await reviewQueue(env.DB, clamp(intParam(url.searchParams.get('limit'), 250), 1, 500), new Date(), langOf(url)) });
/** 영어 빈 칸(뜻, 예문, 번역, 레벨) 채울 단어 — scripts/words/en-fill.mjs */
const adminEnFill: Handler = async ({ env, url }) => json(await enFillWords(env.DB, clamp(intParam(url.searchParams.get('limit'), 150), 1, 500)));
const adminReseq: Handler = async ({ env }) => json(await reseq(env.DB));
const adminNewsGet: Handler = async ({ env, url }) => json({ items: await getNews(env.DB, url.searchParams.get('since') ?? '') });
const adminNewsPut: Handler = async ({ req, env }) => {
  const b = await readJson<{ day?: unknown; items?: Array<{ key?: unknown; n?: unknown; url?: unknown }> }>(req);
  return json(await putNews(env.DB, b?.day, b?.items));
};
const adminSkips: Handler = async ({ req, env }) =>
  json(await putSkips(env.DB, (await readJson<{ items?: Array<{ key?: unknown; reason?: unknown }> }>(req))?.items));
const adminRequests: Handler = async ({ env, url }) =>
  json({ items: await listRequests(env.DB, url.searchParams.get('status') ?? undefined, 50) });
const adminSettle: Handler = async ({ req, env, params: [id] }) =>
  json(await settleRequest(env.DB, Number(id), await readJson<Record<string, unknown>>(req)));
const adminReviewStats: Handler = async ({ env }) => json(await reviewStats(env.DB));
const postReport: Handler = async ({ req, env, params: [id] }) => json(await addReport(env.DB, id, await readJson<Record<string, unknown>>(req)));
const getRequests: Handler = async ({ env, url }) => json({ items: await listRequests(env.DB, undefined, 10, langOf(url)) });
// 영어(?lang=en)는 바로 카드로(새벽 작업은 독일어 전용). 열쇠가 있으면 AI 가 뜻, 예문, 레벨을 채운다
const postRequest: Handler = async ({ req, env, url }) => {
  const body = await readJson<Record<string, unknown>>(req);
  if (langOf(url) !== 'en') return json(await addRequest(env.DB, body));
  const key = env.GEMINI_API_KEY;
  const out = await addEnglish(env.DB, body, key ? (t) => askFillCounted(env.DB, t, 'en', key) : null);
  clearMemo(env.DB);
  return json(out);
};
/** 고친 카드 100개씩, ?before=<번호> 로 더 보기 */
const getChanges: Handler = async ({ env, url }) =>
  json({ items: await listChanges(env.DB, 100, intParam(url.searchParams.get('before'), 0) || undefined) });
const postRevert: Handler = async ({ env, params: [id] }) => json(await revertChange(env.DB, Number(id)));

/** 매일 스크립트가 채울 거리: 글이 비는 단어 / 그림이 없는 단어. 공부 중인 카드 먼저, 그다음 seq. */
/** 합성어 풀이를 물을 긴 낱말(v13 L4, scripts/words/parts.mjs) */
const adminParts: Handler = async ({ env, url }) => json(await partsQueue(env.DB, Number(url.searchParams.get('limit') ?? 250)));

/**
 * 아침 요약(scripts/summary.mjs · summary.yml, v13 G2): 단어·그림 수 + 하루 전 기준값 + 최근 공부 알림 행.
 * 기준값은 부를 때마다 그날 키(KV `_snap:YYYY-MM-DD`, 14일)에 덮어써 다음 날 「어제 대비」로 쓴다.
 */
/** PC 백업(scripts/daily.mjs, 두 번째 사본)이 끝난 시각. 서버 백업(worker/backup-clock.ts)과 칸을 나눠 서버 백업이 멈춘 것을 가리지 않게 한다 */
const adminBackupDone: Handler = async ({ env }) => {
  const at = new Date().toISOString();
  await env.IMG.put(PC_BACKUP_KEY, at);
  return json({ at });
};

const adminSummary: Handler = async ({ env }) => {
  const day = studyDay();
  const [w, img, nt] = await env.DB.batch([
    env.DB.prepare("SELECT count(*) AS n FROM words WHERE lang = 'de'"),
    env.DB.prepare("SELECT count(*) AS n FROM words WHERE lang = 'de' AND image_status = 'ok'"),
    env.DB.prepare("SELECT kind, day, status, sent_at FROM notifications WHERE kind <> 'test' ORDER BY id DESC LIMIT 4"),
  ]);
  const now = { day, words: count(w), images: count(img) };
  const prev = (await env.IMG.get(`_snap:${addDays(day, -1)}`, 'json')) as { words: number; images: number } | null;
  await env.IMG.put(`_snap:${day}`, JSON.stringify(now), { expirationTtl: 14 * 86_400 });
  return json({ ...now, prev, notifications: nt.results, backup_at: await env.IMG.get(BACKUP_KEY), backup_pc_at: await env.IMG.get(PC_BACKUP_KEY) });
};

const runway: Handler = async ({ env, url }) => {
  const text = clamp(intParam(url.searchParams.get('text'), 60), 0, 500);
  // 그림 상한 2000: kaggle.mjs 가 검사 두 번 떨어진 단어(수백 개)를 건너뛰고도 250개를 고를 수 있게. 정렬 때문에 읽는 행 수는 상한과 거의 무관
  const image = clamp(intParam(url.searchParams.get('image'), 13), 0, 2000);
  // 세 번 이상 잊은 단어의 그림을 맨 먼저(방법 바꾸기)
  const order = `ORDER BY CASE WHEN c.lapses >= ${HARD_LAPSES} THEN 0 WHEN coalesce(c.state, 0) != 0 THEN 1 ELSE 2 END, w.seq LIMIT ?`;
  // scope=learning(v13 D2 · 서버 그림 전용): 배우는 카드 + 아직 안 배운 카드 중 배울 순서 앞 ahead 개만(기본 150 = 하루 5개 × 30일)
  const learning = url.searchParams.get('scope') === 'learning';
  const ahead = clamp(intParam(url.searchParams.get('ahead'), 150), 0, 2000);
  // status=failed(v13 G3): 그림이 검사에서 거듭 떨어져 글 카드로 남은 단어 — 서버의 큰 모델이 배우는 카드부터 다시 그림
  const failed = url.searchParams.get('status') === 'failed';
  // status=redo(v14 G6): 그림 없는 단어 전부(none · failed) — Kaggle 이 1년 치 단어를 다시 그릴 때
  const redo = url.searchParams.get('status') === 'redo';
  const inScope = learning
    ? `AND w.id IN (SELECT word_id FROM cards WHERE NOT (state = 0 AND introduced_at IS NULL)
         UNION ALL SELECT x.id FROM (SELECT w2.id FROM words w2 JOIN cards c2 ON c2.word_id = w2.id
           WHERE w2.lang = 'de' AND c2.state = 0 AND c2.introduced_at IS NULL ORDER BY w2.seq LIMIT ${ahead}) x)`
    : '';
  const [t, i] = await env.DB.batch([
    env.DB.prepare(
      `SELECT w.id, w.lemma, w.pos, w.gender, w.level, w.gloss_en FROM words w LEFT JOIN cards c ON c.word_id = w.id
       WHERE w.lang = 'de' AND (w.gloss_ko IS NULL OR w.example_de IS NULL OR w.scene_en IS NULL) ${order}`,
    ).bind(text),
    env.DB.prepare(
      `SELECT w.id, w.lemma, w.pos, w.gender, w.level, w.scene_en FROM words w LEFT JOIN cards c ON c.word_id = w.id
       WHERE w.lang = 'de' AND ${redo ? "w.image_status IN ('none', 'failed')" : `w.image_status = ${failed ? "'failed'" : "'none'"}`} AND w.scene_en IS NOT NULL ${inScope} ${order}`,
    ).bind(image),
  ]);
  return json({ need_text: t.results, need_image: i.results } as RunwayResponse);
};

/** 그림 올리기(webp 200KB 이하) 또는 ?status=failed 로 실패 표시 */
const putImage: Handler = async ({ req, env, url, params: [id] }) => {
  const word = await env.DB.prepare("SELECT id FROM words WHERE id = ? AND lang = 'de'").bind(id).first();
  if (!word) throw new HttpError(404, 'not_found');
  if (url.searchParams.get('status') === 'failed') {
    await env.DB.prepare("UPDATE words SET image_status = 'failed' WHERE id = ?").bind(id).run();
    return json({ ok: true, status: 'failed' });
  }
  // v11 G2: 두 칸 그림이 세 번 탈락한 추상어 = 그림 없는 단어(예문 카드). 'failed' 와 같이 다시 그리지 않지만 이유를 가른다(이미지 칸은 비움)
  if (url.searchParams.get('status') === 'text') {
    await env.DB.prepare("UPDATE words SET image_status = 'text', image_id = NULL WHERE id = ?").bind(id).run();
    clearMemo(env.DB);
    return json({ ok: true, status: 'text' });
  }
  if (!(req.headers.get('content-type') ?? '').startsWith('image/webp')) throw new HttpError(415, 'image/webp only');
  const bytes = await req.arrayBuffer();
  if (bytes.byteLength === 0) throw bad('empty_body');
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new HttpError(413, 'too_large');
  const key = `${id}.webp`;
  await env.IMG.put(key, bytes);
  await env.DB.prepare("UPDATE words SET image_status = 'ok', image_id = ? WHERE id = ?").bind(key, id).run();
  clearMemo(env.DB);
  return json({ ok: true, status: 'ok', image_id: key });
};

/**
 * 관리: 그림 한 장 그리기 → jpeg 바이트. 매일 작업(scripts/daily.mjs)·이모티콘(scripts/make-emoji.mjs)이 부른다.
 * Workers AI FLUX.2 klein 4b — 무료 하루 10,000 뉴런, 1024×768 = 출력 3칸 × 26.05 ≈ 78 뉴런 → 하루 ≈ 120장.
 * 2026-10-14 같은 장면으로 비교: Leonardo Phoenix 는 글자·회색 바탕, Lucid Origin 은 장당 ≈ 2,000 뉴런, FLUX.1 schnell 은 정사각만.
 */
const DRAW_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
// 2026-10-30 모델 섞기: body.model 로 고른다(scripts/ledger.mjs). schnell 은 글자만(JSON {prompt, steps}, 크기·참고 그림 입력 없음),
// 나머지 FLUX.2 는 multipart(input_image_0 · width · height, dev 만 steps). 어느 모델이 그렸는지 x-draw-model 로 돌려준다
const DRAW_MODELS = new Set([DRAW_MODEL, '@cf/black-forest-labs/flux-1-schnell', '@cf/black-forest-labs/flux-2-klein-9b', '@cf/black-forest-labs/flux-2-dev']);
const draw: Handler = async ({ req, env }) => {
  const b = await readJson<{ prompt?: unknown; width?: unknown; height?: unknown; ref?: unknown; model?: unknown; steps?: unknown }>(req);
  if (!b || typeof b.prompt !== 'string' || !b.prompt.trim() || b.prompt.length > 2000) throw bad('prompt');
  // ref = 참고 그림(png base64, 512² 이하) → input_image_0. 보르티 생김새·그림체를 장마다 같게 묶는다
  if (b.ref !== undefined && (typeof b.ref !== 'string' || b.ref.length > 400_000)) throw bad('ref');
  const model = b.model === undefined ? DRAW_MODEL : typeof b.model === 'string' && DRAW_MODELS.has(b.model) ? b.model : null;
  if (!model) throw bad('model');
  const steps = drawSteps(model, b.steps);
  // 16 의 배수, 256~1536
  const side = (v: unknown, d: number) => Math.min(1536, Math.max(256, Math.round((Number(v) || d) / 16) * 16));
  const schnell = model.endsWith('flux-1-schnell');
  const form = new FormData();
  if (!schnell && typeof b.ref === 'string') {
    const s = atob(b.ref);
    const ref = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) ref[i] = s.charCodeAt(i);
    form.append('input_image_0', new Blob([ref], { type: 'image/png' }));
  }
  form.append('prompt', b.prompt);
  form.append('width', String(side(b.width, 1024)));
  form.append('height', String(side(b.height, 768)));
  if (model.endsWith('flux-2-dev') && steps) form.append('steps', String(steps));
  const body = new Response(form);
  let out: { image?: string } | null;
  try {
    out = (await env.AI.run(model, schnell ? { prompt: b.prompt, ...(steps ? { steps } : {}) } : { multipart: { body: body.body, contentType: body.headers.get('content-type') } })) as { image?: string } | null;
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    // 무료 하루 몫을 다 쓰면 4006(daily free allocation) → 429 로 돌려 매일 작업이 멈추게
    if (/\b4006\b|free allocation/i.test(msg)) throw new HttpError(429, 'quota');
    throw new HttpError(502, msg.slice(0, 300));
  }
  if (!out?.image) throw new HttpError(502, 'no_image');
  // 콜백 없는 반복문 — Uint8Array.from(…, cb) 는 300KB 에 ≈ 17ms 라 무료 플랜 CPU 10ms 를 넘을 수 있음
  const s = atob(out.image);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new Response(bytes, { headers: { 'content-type': 'image/jpeg', 'x-draw-model': model } });
};

/** 공개: KV 그림. _default.webp 도 같은 길. */
const getImage: Handler = async ({ env, params: [name] }) => {
  // cacheTtl: 같은 그림을 엣지에 1시간 붙잡아 KV 읽기를 줄인다
  const body = await env.IMG.get(`${name}.webp`, { type: 'stream', cacheTtl: 3600 });
  if (!body) return new Response('not found', { status: 404 });
  return new Response(body, {
    headers: {
      'content-type': 'image/webp',
      // 하루만: 그림은 같은 주소에서 다시 그려진다(그림체 바꾸기 · --redo). 1년 immutable 이면 폰에 예전 그림이 남음
      'cache-control': 'public, max-age=86400',
    },
  });
};

// ---------- 길 찾기 ----------

const routes: Route[] = [
  ...ARTICLE_ROUTES,
  ...STUDY_ROUTES,
  ...FILL_ROUTES,
  ['GET', /^\/api\/health$/, health, true],
  ['GET', /^\/img\/([\w-]+)\.webp$/, getImage, true],
  ['GET', /^\/api\/today$/, today],
  ['POST', /^\/api\/today\/more$/, todayMore],
  ['GET', /^\/api\/practice$/, practice],
  ['POST', /^\/api\/practice$/, postPractice],
  [
    'POST',
    /^\/api\/reviews$/,
    async (c) => {
      const res = await postReviews(c);
      if (res.ok) await noteTrip(c.env.DB);
      return res;
    },
  ],
  ['GET', /^\/api\/words$/, words],
  ['GET', /^\/api\/drill$/, drill],
  ['GET', /^\/api\/artikel$/, artikel],
  ['GET', /^\/api\/word\/([\w-]+)$/, wordDetail],
  ['GET', /^\/api\/dict\/word\/([\w-]+)$/, dictWord],
  ['POST', /^\/api\/word\/([\w-]+)\/dict$/, dictLinkOne],
  ['GET', /^\/api\/dict\/entry\/(\d+)$/, dictEntry],
  ['GET', /^\/api\/dict\/ko\/(\d+)$/, dictKoEntry],
  ['GET', /^\/api\/dict\/search$/, dictFind],
  ['POST', /^\/api\/words\/([\w-]+)\/report$/, postReport],
  ['GET', /^\/api\/requests$/, getRequests],
  ['POST', /^\/api\/requests$/, postRequest],
  ['GET', /^\/api\/changes$/, getChanges],
  ['POST', /^\/api\/changes\/(\d+)\/revert$/, postRevert],
  ['GET', /^\/api\/stats$/, stats],
  ['GET', /^\/api\/stats\/records$/, records],
  ['GET', /^\/api\/trip$/, tripHandler],
  ['GET', /^\/api\/trip\/card\/(\d{1,4})$/, tripCardHandler],
  ['GET', /^\/api\/words\/counts$/, wordsCounts],
  ['POST', /^\/api\/word\/([\w-]+)\/suspend$/, suspendWord],
  ['GET', /^\/api\/inbox$/, inbox],
  ['POST', /^\/api\/notifications\/(\d+)\/open$/, openedNotification],
  ['POST', /^\/api\/notify\/later$/, notifyLater, true],
  ['GET', /^\/api\/settings$/, getSettings],
  ['PUT', /^\/api\/settings$/, putSettings],
  ['POST', /^\/api\/test-notification$/, testNotification],
  ['GET', /^\/api\/webhook$/, getWebhook],
  ['PUT', /^\/api\/webhook$/, putWebhook],
  ['GET', /^\/api\/push\/key$/, pushKey],
  ['POST', /^\/api\/push\/subscribe$/, pushSubscribe],
  ['DELETE', /^\/api\/push\/subscribe$/, pushUnsubscribe],
  ['GET', /^\/api\/push\/devices$/, pushDevices],
  ['DELETE', /^\/api\/push\/devices\/([0-9a-f]{16})$/, deletePushDevice],
  ['GET', /^\/api\/appkey$/, getAppKey],
  ['POST', /^\/api\/appkey$/, postAppKey],
  ['POST', /^\/api\/pair$/, postPair],
  ['POST', /^\/api\/join$/, postJoin, true],
  ['GET', /^\/api\/preview$/, preview, true],
  ['POST', /^\/api\/word\/([\w-]+)\/known$/, knownWord],
  ['GET', /^\/api\/admin\/runway$/, runway],
  ['POST', /^\/api\/admin\/words$/, adminWords],
  ['GET', /^\/api\/admin\/dict\/status$/, adminDictStatus],
  ['POST', /^\/api\/admin\/dict\/(dict_[a-z]+)$/, adminDictPut],
  ['DELETE', /^\/api\/admin\/dict\/(dict_[a-z]+)$/, adminDictClear],
  ['POST', /^\/api\/admin\/dict-link$/, adminDictLink],
  ['PUT', /^\/api\/admin\/image\/([\w-]+)$/, putImage],
  ['POST', /^\/api\/admin\/draw$/, draw],
  ['GET', /^\/api\/admin\/pending$/, listPending],
  ['GET', /^\/api\/admin\/pending-review$/, reviewPending],
  ['POST', /^\/api\/admin\/pending\/([\w-]+)\/approve$/, approvePending],
  ['POST', /^\/api\/admin\/pending\/([\w-]+)\/reject$/, rejectPending],
  ['GET', /^\/api\/admin\/review-log$/, listReviewLog],
  ['DELETE', /^\/api\/admin\/review-log\/([\w-]+)$/, deleteReviewLog],
  ['PUT', /^\/api\/admin\/pending\/([\w-]+)$/, putPending],
  ['GET', /^\/api\/admin\/pending\/([\w-]+)$/, getPending],
  ['DELETE', /^\/api\/admin\/pending\/([\w-]+)$/, deletePending],
  ['GET', /^\/api\/admin\/review-queue$/, adminReviewQueue],
  ['GET', /^\/api\/admin\/en-fill$/, adminEnFill],
  ['POST', /^\/api\/admin\/reseq$/, adminReseq],
  ['GET', /^\/api\/admin\/news$/, adminNewsGet],
  ['POST', /^\/api\/admin\/news$/, adminNewsPut],
  ['POST', /^\/api\/admin\/skips$/, adminSkips],
  ['GET', /^\/api\/admin\/requests$/, adminRequests],
  ['POST', /^\/api\/admin\/requests\/(\d+)$/, adminSettle],
  ['GET', /^\/api\/admin\/review-stats$/, adminReviewStats],
  ['GET', /^\/api\/admin\/keys$/, adminKeys],
  ['GET', /^\/api\/admin\/summary$/, adminSummary],
  ['POST', /^\/api\/admin\/backup-done$/, adminBackupDone],
  ['GET', /^\/api\/admin\/images$/, adminImages],
  ['GET', /^\/api\/admin\/examples$/, adminExamples],
  ['GET', /^\/api\/admin\/parts$/, adminParts],
  ['GET', /^\/api\/admin\/words-export$/, adminWordsExport],
  ['POST', /^\/api\/admin\/words\/insert$/, adminInsert],
];

/** 앱키로도 되는 관리 길 — 앱의 「그림 고르기」 화면이 쓴다. 나머지 /api/admin/* 는 관리 열쇠만(v14 E1) */
const APP_ADMIN: Array<[string, RegExp]> = [
  ['GET', /^\/api\/admin\/pending-review$/],
  ['GET', /^\/api\/admin\/pending\/[\w-]+$/],
  ['POST', /^\/api\/admin\/pending\/[\w-]+\/(approve|reject)$/],
];
const adminOnly = (method: string, path: string) =>
  path.startsWith('/api/admin/') && !APP_ADMIN.some(([m, re]) => m === method && re.test(path));

export { Scheduler } from './alarm.ts';
export { Dispatcher } from './dispatch.ts';
export { BackupClock } from './backup-clock.ts';

/** DB 백업 시계 하나. 시험 env 에는 없을 수 있다 */
function backupClock(env: Env) {
  return env.BACKUP_CLOCK.get(env.BACKUP_CLOCK.idFromName('main'));
}

/** 자동 작업 깨우기 시계 하나(v14 S1) */
function dispatcher(env: Env) {
  return env.DISPATCH.get(env.DISPATCH.idFromName('main'));
}

/** 알림 시계 하나(이름 고정). 알람이 비어 있으면 다시 채운다 */
function scheduler(env: Env) {
  return env.SCHED.get(env.SCHED.idFromName('main'));
}

const app = {
  async fetch(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }): Promise<Response> {
    const url = new URL(req.url);
    const role = await roleOf(req, env);
    const ok = role !== null;
    // 앱을 열 때마다 알림 시계가 살아 있는지 확인(비어 있을 때만 예약, 이미 있으면 그대로).
    // 토큰 맞을 때만 — 모르는 사람이 /api/today 를 두드려 DO 몫을 쓰지 못하게
    if (url.pathname === '/api/today' && ok) {
      ctx.waitUntil(scheduler(env).ensure().then(() => undefined));
      // 깨우기 시계는 따로 — 실패해도 공부 알림 쪽에 번지지 않게 삼킨다(시험 env 에는 없을 수 있음)
      if (env.DISPATCH) ctx.waitUntil(dispatcher(env).ensure().then(() => undefined, (e) => console.error('dispatch ensure', String(e))));
    }
    try {
      if (url.pathname === '/api/admin/schedule' && req.method === 'POST') {
        if (role !== 'admin') throw new HttpError(ok ? 403 : 401, ok ? 'admin_only' : 'unauthorized');
        // test_in=초 → 시험 통(폰으로 감) · probe=morning|evening → 보내지 않고 같은 길 미리 보기 · 없으면 상태 확인(멈췄으면 다시 맞춤)
        const t = Number(url.searchParams.get('test_in') ?? 0);
        const probe = url.searchParams.get('probe');
        if (probe === 'morning' || probe === 'evening') return json(await scheduler(env).probe(probe));
        return json(t > 0 ? await scheduler(env).testIn(Math.min(t, 600)) : await scheduler(env).ensure());
      }
      // v14 S1: 깨우기 상태 · 다시 맞추기(POST) · ?run=파일 이면 그 작업을 지금 한 번
      if (url.pathname === '/api/admin/dispatch' && (req.method === 'GET' || req.method === 'POST')) {
        if (role !== 'admin') throw new HttpError(ok ? 403 : 401, ok ? 'admin_only' : 'unauthorized');
        const run = url.searchParams.get('run');
        if (req.method === 'POST' && run) return json({ result: await dispatcher(env).runNow(run) });
        return json(await dispatcher(env).ensure());
      }
      // DB 백업 상태 · 멈췄으면 다시 맞추기(POST) · ?run=1 이면 지금 한 번. 백업 내용은 어느 길로도 내보내지 않는다
      if (url.pathname === '/api/admin/backup' && (req.method === 'GET' || req.method === 'POST')) {
        if (role !== 'admin') throw new HttpError(ok ? 403 : 401, ok ? 'admin_only' : 'unauthorized');
        return json(await (req.method === 'POST' && url.searchParams.get('run') === '1' ? backupClock(env).runNow() : backupClock(env).ensure()));
      }
      let pathMatched = false;
      for (const [method, re, handler, isPublic] of routes) {
        const m = url.pathname.match(re);
        if (!m) continue;
        pathMatched = true;
        if (req.method !== method) continue;
        if (!isPublic && !ok) throw new HttpError(401, 'unauthorized');
        if (role !== 'admin' && adminOnly(method, url.pathname)) throw new HttpError(ok ? 403 : 401, ok ? 'admin_only' : 'unauthorized');
        // Postgres(DB_BACKEND=pg)는 D1 무료 읽기 한도와 상관없어 지킴이를 끈다(D1 의 meta.rows_read 도 없다)
        if (isPg(env.DB)) return await handler({ req, env, url, params: m.slice(1), role });
        // 읽기 지킴이: 오늘 D1 읽기가 BLOCK_AT 을 넘으면 관리·일괄 길만 막는다(학습 길은 계속). 표가 없으면 안 막음
        if (isBulkPath(url.pathname) && (await overBudget(env))) throw new HttpError(429, 'read_budget');
        const acc = { rows: 0 };
        try {
          return await handler({ req, env: { ...env, DB: meterDb(env.DB, acc) }, url, params: m.slice(1), role });
        } finally {
          ctx.waitUntil(recordReads(env, acc.rows));
        }
      }
      throw new HttpError(pathMatched ? 405 : 404, pathMatched ? 'method_not_allowed' : 'not_found');
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      // 계정 D1 하루 무료 한도(행 읽기 5M) 초과 = UTC 0시(한국 9시)까지 모든 질의가 막힌다(2026-10-19). 500 대신 원인이 보이게
      if (/free tier daily row/i.test(String(e))) return json({ error: 'db_quota' }, 503);
      console.error('unhandled', e);
      // 오류 원문은 토큰 가진 쪽에만(공개 길에서 내부 사정이 새지 않게)
      return json(ok ? { error: 'internal', detail: String(e) } : { error: 'internal' }, 500);
    }
  },
};

/** Worker 가 직접 내는 응답의 머리글: 내용 종류 짐작 금지, 저장 규칙을 따로 안 적은 API 응답은 저장 금지(공개 미리 보기 · 그림은 제 규칙) */
function sealed(req: Request, res: Response): Response {
  const h = new Headers(res.headers);
  h.set('x-content-type-options', 'nosniff');
  if (!h.has('cache-control') && new URL(req.url).pathname.startsWith('/api/')) h.set('cache-control', 'no-store');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

export default {
  // DB_BACKEND=pg 이면 요청마다 env.DB 를 Postgres 어댑터로 바꿔 끼운다(worker/db.ts). d1 이면 그대로
  // DB 연결이 안 되면(Hyperdrive 연결 실패 등) 예외가 밖으로 새어 클라우드플레어 HTML 500 이 나갔다(v14 W1 · 간헐 500 추정 원인).
  // JSON 503 db_connect 로 돌려 화면 · 작업 스크립트가 다시 시도하게 한다
  fetch: async (req, env, ctx) => {
    try {
      return sealed(req, await withDb(env, ctx, (e, c) => app.fetch(req, e, c)));
    } catch (e) {
      console.error('db_connect', e);
      return sealed(req, Response.json({ error: 'db_connect' }, { status: 503, headers: { 'retry-after': '2' } }));
    }
  },
} satisfies ExportedHandler<Env>;
