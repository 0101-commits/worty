// 카드 정기 검토 · 뉴스 단어 · 신고 · 내가 넣은 단어 — DB 함수(설계 docs/superpowers/specs/2026-10-15-word-review-news-design.md).
// index.ts 처리기는 요청을 풀어 여기로 넘기기만 한다. 시험: tests/words-db.test.mjs(node:sqlite D1 흉내).
import type { AddRequestResponse, AdminWordsRequest, ChangeItem, FillResponse, Lang, ReviewQueueItem, ReviewStats, WordRequestItem } from '../shared/api.ts';
import { WEAK_LAPSES } from '../shared/fsrs.ts';
import { REQ_TEXT } from '../shared/request.ts';
import { hitShapeOk } from '../shared/cloze.ts';
import { levelWhere, levelsFor, loadSettings } from './deck.ts';
import { HttpError, bad } from './http.ts';
import { addDays, kstDay } from './time.ts';
import { concatDistinct, crossJoin, jsonEach } from './db.ts';

const DAY = 86_400_000;
const LEVELS = new Set(['B1', 'B2', 'C1']);
const GENDERS = new Set(['der', 'die', 'das']);
const GLOSS_STATUS = new Set(['generated', 'checked', 'mine']);
// list = 보강 목록(scripts/words/backlog.json, 기능어 · 숙어 · 빈도 높은 낱말)
const LEVEL_SRC = new Set(['goethe', 'wordhoard', 'news', 'mine', 'list', 'ai']);
const TEXT_FIELDS = ['gloss_ko', 'example_de', 'example_ko', 'scene_en', 'gloss_status', 'example_src', 'gender', 'plural', 'level', 'level_src'] as const;
const CHANGE_FIELDS = new Set(['gloss_ko', 'example_de', 'example_ko', 'gender', 'plural', 'level', 'note']);
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** 열쇠 = 기본형|품사, 앞의 sich 는 뺀다(대소문자 그대로). scripts/words/lib.mjs 의 wordKey 와 같은 규칙.
 *  sich 판정은 옛 「LIKE 'sich %'」(SQLite: ASCII 대소문자 무시)를 두 DB 공용으로 — Postgres LIKE 는 대소문자를 가린다 */
export const KEY_SQL = "(CASE WHEN lower(substr(w.lemma, 1, 5)) = 'sich ' THEN substr(w.lemma, 6) ELSE w.lemma END) || '|' || w.pos";
/** BIGINT: Postgres 는 정수 × 10억이 32비트를 넘으면 멈춘다(SQLite 정수는 64비트) */
const LEVEL_ORDER = "CAST(CASE w.level WHEN 'B1' THEN 1 WHEN 'B2' THEN 2 ELSE 3 END AS BIGINT)";
/** SQLite 두 인자 min(x, cap) 을 두 DB 공용으로. x 가 NULL 이면 cap(옛 coalesce(min(x, cap), cap) 과 같음) */
const least = (x: string, cap: number) => `CASE WHEN ${x} < ${cap} THEN ${x} ELSE ${cap} END`;
/**
 * 안 배운 카드의 순서 열쇠 = 그 단어 자신의 값만으로 만든 수(넣은 단어 → 레벨 → 뉴스 2회 이상 → news_rank → freq_rank).
 * 순번(row_number)으로 매겼더니 새 단어 하나가 끼면 뒤 카드 수천 장의 seq 가 한 칸씩 밀려 매일 수천 줄을 썼다(최종 검토 반영).
 * 같은 열쇠는 고르는 쪽에서 lemma 로 가른다. 배운 카드의 seq 는 안 바꾼다 — 안 배운 카드끼리의 순서일 뿐이라
 * 배운 카드를 앞에 두려면 목록 쪽에서 상태로 먼저 가른다(LIST_ORDER).
 */
/** 단어 목록 「학습 순서」: 배운 카드 → 안 배운 카드(열쇠 순). 배포 뒤 배운 카드는 큰 열쇠를 그대로 가져 섞였다(검토 반영) */
export const LIST_ORDER = '(c.state = 0 AND c.introduced_at IS NULL), w.seq, w.lemma';
const SEQ_KEY = `(1 - w.pinned) * 4000000000 + ${LEVEL_ORDER} * 1000000000
  + CASE WHEN w.news_hits30 >= 2 THEN 0 ELSE 500000000 END
  + CASE WHEN w.news_rank IS NOT NULL THEN ${least('w.news_rank', 399999999)} ELSE 400000000 + ${least('w.freq_rank', 99999999)} END`;
/** D1·node:sqlite 줄 → 보통 객체 */
const plain = (r: unknown) => ({ ...(r as Record<string, unknown>) });
const str = (x: unknown, max: number) => (x == null ? null : String(x).slice(0, max));

// ---------- 고치기(기록 포함) ----------

/**
 * 칸 고치기. 검토(review.mjs) · 글 채우기(daily.mjs) · 순위(news.mjs)가 같이 쓴다. 준 칸만 바꾼다.
 * example_hit(hits.mjs) 꼴이 틀린 항목만은 묶음째 400 이 아니라 그 항목을 통째로 건너뛰고 rejected 로 돌려준다 —
 * 한 항목 때문에 40개 묶음이 날마다 버려졌다(12-07~12-11). 다른 칸의 꼴 오류는 예전처럼 400(호출부가 멈춰 알아챈다).
 */
export async function patchWords(db: D1Database, items: AdminWordsRequest['items'] | undefined, now = new Date()) {
  if (!Array.isArray(items) || items.length > 500) throw bad('bad_request');
  const at = now.toISOString();
  const stmts: D1PreparedStatement[] = [];
  const wordStmt = new Set<number>();
  const rejected: Array<{ id: string; error: string }> = [];
  let changes = 0;
  for (const it of items) {
    if (typeof it?.id !== 'string') throw bad('bad_item');
    // 예문 속 표제어 낱말(W1): 'gebe|auf' · '-'. 상한은 shared/cloze.ts 한 곳(수집기 acceptHits 와 같은 값)
    if (it.example_hit !== undefined && it.example_hit !== null && !hitShapeOk(it.example_hit)) {
      rejected.push({ id: it.id, error: 'bad example_hit' });
      continue;
    }
    const sets: string[] = [];
    const binds: unknown[] = [];
    const put = (k: string, v: unknown) => {
      sets.push(`${k} = ?`);
      binds.push(v);
    };
    for (const k of TEXT_FIELDS) {
      const v = it[k];
      if (v === undefined) continue;
      // 관사·복수 「없음」 = null (검토가 「복수 없음」으로 고칠 때. 400 이면 그날 검토가 통째로 멈췄다 — 최종 검토 반영)
      if (v === null && (k === 'gender' || k === 'plural')) {
        put(k, null);
        continue;
      }
      if (typeof v !== 'string') throw bad(`${k} must be string`);
      if (k === 'gloss_status' && !GLOSS_STATUS.has(v)) throw bad('bad gloss_status');
      if (k === 'gender' && v !== '' && !GENDERS.has(v)) throw bad('bad gender');
      if (k === 'level' && !LEVELS.has(v)) throw bad('bad level');
      if (k === 'level_src' && !LEVEL_SRC.has(v)) throw bad('bad level_src');
      put(k, (k === 'gender' || k === 'plural') && v === '' ? null : v);
    }
    // 예전 규칙(daily.mjs): 뜻이 오면 generated, 예문이 오면 gen
    if (it.gloss_ko !== undefined && it.gloss_status === undefined) put('gloss_status', 'generated');
    if (it.example_de !== undefined && it.example_src === undefined) put('example_src', 'gen');
    if (it.news_rank !== undefined) {
      if (it.news_rank !== null && !(Number.isInteger(it.news_rank) && it.news_rank > 0)) throw bad('bad news_rank');
      put('news_rank', it.news_rank);
    }
    // 새 카드 맨 앞(1) · 보통 순서(0). 모카 가져오기가 덱에 이미 있는 단어를 앞으로 당길 때 쓴다
    if (it.pinned !== undefined) {
      if (it.pinned !== 0 && it.pinned !== 1) throw bad('bad pinned');
      put('pinned', it.pinned);
    }
    // 예문 속 표제어 낱말(W1, 꼴은 위에서 봄). 예문이 바뀌면(이번에 안 줬으면) 지운다 — 옛 예문의 낱말이 남지 않게
    if (it.example_hit !== undefined) put('example_hit', it.example_hit);
    else if (it.example_de !== undefined) put('example_hit', null);
    // 합성어 풀이(v13 L4): 조각 8개까지 · 낱자만 · 뜻 30자. [] = 합성어 아님(다시 묻지 않게)
    if (it.parts !== undefined) {
      const ok =
        Array.isArray(it.parts) &&
        it.parts.length <= 8 &&
        it.parts.every(
          (x) =>
            x &&
            typeof x.p === 'string' &&
            /^[A-Za-zÄÖÜäöüß]{1,40}$/.test(x.p) &&
            (x.ko === undefined || (typeof x.ko === 'string' && x.ko.length <= 30)) &&
            (x.link === undefined || typeof x.link === 'boolean'),
        );
      if (!ok) throw bad('bad parts');
      put('parts', JSON.stringify(it.parts.map((x) => ({ p: x.p, ...(x.ko ? { ko: x.ko } : {}), ...(x.link ? { link: true } : {}) }))));
    }
    // 판 4 문법 칸(scripts/words/gram.mjs): 동사 세 기본형 · 명사 2격. 글자만 짧게 받는다
    if (it.gram !== undefined) put('gram', gramCell(it.gram));
    if (it.forms !== undefined) put('forms', formsCellOk(it.forms));
    if (it.memo !== undefined) {
      if (it.memo !== null && (typeof it.memo !== 'string' || it.memo.length > 500)) throw bad('bad memo');
      put('memo', it.memo);
    }
    if (it.checked) put('checked_at', at);
    if (it.image_reset) sets.push("image_status = 'none'");
    if (sets.length) {
      wordStmt.add(stmts.length);
      stmts.push(db.prepare(`UPDATE words SET ${sets.join(', ')} WHERE id = ?`).bind(...binds, it.id));
    }
    if (it.close_reports) stmts.push(db.prepare('UPDATE word_reports SET closed_at = ? WHERE word_id = ? AND closed_at IS NULL').bind(at, it.id));
    for (const c of it.changes ?? []) {
      if (!c || !CHANGE_FIELDS.has(c.field) || (c.applied !== 0 && c.applied !== 1)) throw bad('bad change');
      stmts.push(
        db.prepare('INSERT INTO word_changes(word_id, field, old, new, why, source, applied, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(it.id, c.field, str(c.old, 300), str(c.new, 300), str(c.why, 300), c.source === 'report' ? 'report' : 'review', c.applied, at),
      );
      changes++;
    }
  }
  const results = stmts.length ? await db.batch(stmts) : [];
  const updated = results.reduce((n, r, i) => n + (wordStmt.has(i) ? (r.meta.changes ?? 0) : 0), 0);
  return rejected.length ? { updated, changes, rejected } : { updated, changes };
}

// ---------- 넣기 · 열쇠 · 뺀 후보 ----------

/** 판 4 문법 칸 검사: 맞으면 DB 에 넣을 JSON 글(null = 지움), 아니면 400 */
export function gramCell(v: unknown): string | null {
  if (v === null) return null;
  const g = v as Record<string, unknown>;
  const w = (x: unknown, max = 40) => x === undefined || (typeof x === 'string' && x.length <= max && /^[A-Za-zÄÖÜäöüß' -]*$/.test(x));
  const str = (x: unknown) => typeof x === 'string' && w(x);
  const ok =
    (g?.k === 'v' && str(g.p3) && str(g.pret) && str(g.pp) &&
      (g.aux === undefined || g.aux === 'h' || g.aux === 's' || g.aux === 'hs') &&
      (g.pres === undefined || (Array.isArray(g.pres) && g.pres.length === 6 && g.pres.every(str))) &&
      w(g.sep, 20) && w(g.insep, 20) && (g.strong === undefined || g.strong === 1 || g.strong === true)) ||
    (g?.k === 'n' && (g.gen == null || w(g.gen)));
  if (!ok) throw bad('bad gram');
  // 아는 칸만 옮겨 담는다(모르는 칸, 큰 값이 그대로 저장되지 않게)
  const out: Record<string, unknown> = { k: g.k };
  if (g.k === 'v') {
    Object.assign(out, { p3: g.p3, pret: g.pret, pp: g.pp });
    for (const key of ['aux', 'pres', 'sep', 'insep'] as const) if (g[key] !== undefined) out[key] = g[key];
    if (g.strong) out.strong = 1;
  } else if (typeof g.gen === 'string') out.gen = g.gen;
  return JSON.stringify(out);
}

/** 검색용 활용형 칸 검사('|nahm|zugenommen|' 소문자, 1500자까지) */
export function formsCellOk(v: unknown): string | null {
  if (v === null) return null;
  if (typeof v !== 'string' || v.length > 1500 || !/^\|([a-zäöüß' -]+\|)+$/.test(v)) throw bad('bad forms');
  return v;
}

const INSERT_COLS = ['lemma', 'pos', 'gender', 'plural', 'ipa', 'level', 'level_src', 'gloss_en', 'gloss_ko', 'gloss_status',
  'example_de', 'example_ko', 'example_src', 'scene_en', 'freq_rank', 'news_rank', 'pinned', 'lang', 'source', 'gram', 'forms', 'memo', 'article_id'] as const;
const LANGS = new Set(['de', 'en']);
const SOURCES = new Set(['deck', 'mine', 'csv']);

/** 새 단어 넣기: id·seq 는 지금 끝 번호에서 이어 매기고 카드(state 0)도 같이 만든다. 같은 (lang,lemma,pos) 는 건너뜀(lang 기본 de, source 기본 deck). */
export async function insertWords(db: D1Database, items: Array<Record<string, unknown>> | undefined) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) throw bad('items 1..200');
  for (const it of items) {
    if (typeof it.lemma !== 'string' || !it.lemma.trim() || typeof it.pos !== 'string') throw bad('lemma/pos required');
    if (!LEVELS.has(String(it.level))) throw bad('level must be B1|B2|C1');
    if (!LEVEL_SRC.has(String(it.level_src))) throw bad('bad level_src');
    if (it.lang !== undefined && !LANGS.has(String(it.lang))) throw bad('bad lang');
    if (it.source !== undefined && !SOURCES.has(String(it.source))) throw bad('bad source');
    if (it.gram !== undefined) it.gram = gramCell(it.gram);
    if (it.forms !== undefined) it.forms = formsCellOk(it.forms);
    if (it.memo !== undefined && it.memo !== null && (typeof it.memo !== 'string' || it.memo.length > 500)) throw bad('bad memo');
    // 판 4 과제 16: 표현을 저장한 기사 번호(출처 기사)
    if (it.article_id !== undefined && it.article_id !== null && !(Number.isInteger(it.article_id) && Number(it.article_id) > 0)) throw bad('bad article_id');
  }
  const top = await db.prepare('SELECT max(CAST(substr(id, 2) AS INTEGER)) AS n, max(seq) AS s FROM words').first<{ n: number | null; s: number | null }>();
  let n = top?.n ?? 0;
  let seq = top?.s ?? 0;
  const have = new Set((await db.prepare('SELECT lang, lemma, pos FROM words').all<{ lang: string; lemma: string; pos: string }>()).results.map((r) => `${r.lang}|${r.lemma}|${r.pos}`));
  const now = new Date().toISOString();
  const stmts: D1PreparedStatement[] = [];
  let first: string | null = null;
  let last: string | null = null;
  for (const it of items) {
    const k = `${it.lang ?? 'de'}|${it.lemma}|${it.pos}`;
    if (have.has(k)) continue;
    have.add(k);
    n += 1;
    seq += 1;
    const id = `w${String(n).padStart(4, '0')}`;
    first ??= id;
    last = id;
    const vals: unknown[] = INSERT_COLS.map((c) => (it[c] === undefined || it[c] === '' ? null : it[c]));
    vals[INSERT_COLS.indexOf('gloss_status')] ??= it.gloss_ko ? 'generated' : 'missing';
    vals[INSERT_COLS.indexOf('pinned')] = it.pinned ? 1 : 0;
    vals[INSERT_COLS.indexOf('lang')] ??= 'de';
    vals[INSERT_COLS.indexOf('source')] ??= 'deck';
    stmts.push(
      db.prepare(`INSERT INTO words(id, seq, image_status, ${INSERT_COLS.join(', ')}) VALUES (?, ?, 'none', ${INSERT_COLS.map(() => '?').join(', ')})`).bind(id, seq, ...vals),
      db.prepare('INSERT INTO cards(word_id, state, due) VALUES (?, 0, ?)').bind(id, now),
    );
  }
  if (stmts.length) await db.batch(stmts);
  return { inserted: stmts.length / 2, first_id: first, last_id: last };
}

/** 그림 다시 검사용(daily.mjs --recheck): 그림이 올라간 단어. 질의 한 번 —
 *  /api/words 를 쪽마다 넘기면 쪽마다 count(*)·정렬로 표 전체를 읽어 하루 무료 행 읽기(5M)를 넘겼다(2026-10-19, 11.5M) */
export async function imageWords(db: D1Database) {
  const r = await db.prepare("SELECT id, lemma, gender, gloss_ko, pos, level FROM words WHERE lang = 'de' AND image_status = 'ok' ORDER BY id").all();
  return { items: r.results.map(plain) };
}

/** 스크립트용 단어 전부 한 질의(≈ 단어 수 × 2 행). 등급 감사 같은 일괄 읽기는 /api/words 대신 이걸 쓴다 */
export async function wordsExport(db: D1Database) {
  const r = await db.prepare(
    `SELECT w.id, w.lemma, w.pos, w.gender, w.level, w.level_src, w.freq_rank, w.gloss_ko, w.image_status, w.seq, w.created_at,
            c.state, c.reps, c.introduced_at
     FROM words w LEFT JOIN cards c ON c.word_id = w.id WHERE w.lang = 'de' ORDER BY w.id`,
  ).all();
  return { total: r.results.length, items: r.results.map(plain) };
}

/** 정기 작업용: 있는 단어 열쇠(+ 뉴스 순위) · 후보에서 뺀 기본형 */
export async function wordKeys(db: D1Database) {
  const [w, s] = await db.batch([db.prepare("SELECT id, lemma, pos, news_rank FROM words WHERE lang = 'de' ORDER BY id"), db.prepare('SELECT key FROM word_skips ORDER BY key')]);
  return { items: w.results.map(plain), skips: (s.results as Array<{ key: string }>).map((r) => r.key) };
}

export async function putSkips(db: D1Database, items: Array<{ key?: unknown; reason?: unknown }> | undefined, now = new Date()) {
  if (!Array.isArray(items) || items.length > 400) throw bad('bad_request');
  const stmts = items.map((it) => {
    if (typeof it?.key !== 'string' || !/^[^|]{1,60}\|[a-z]+$/.test(it.key)) throw bad('bad item');
    return db.prepare('INSERT INTO word_skips(key, reason, at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING').bind(it.key, str(it.reason, 100), now.toISOString());
  });
  if (stmts.length) await db.batch(stmts);
  return { ok: true as const, count: stmts.length };
}

// ---------- 검토할 줄 ----------

const reviewCols = (db: D1Database) => `w.id, w.lang, w.lemma, w.pos, w.gender, w.plural, w.level, w.level_src, w.gloss_ko, w.gloss_status, w.example_de, w.example_ko, w.example_src, w.checked_at,
  (SELECT ${concatDistinct(db, 'x.field')} FROM word_changes x WHERE x.word_id = w.id AND x.reverted_at IS NOT NULL) AS reverted`;

/** 검토할 단어: 열린 신고 → 약한 단어(잊은 4번 이상, 7일 안 검토 제외 — 예문을 먼저 고친다) → 앞으로 14일 안 새 카드 → 3일 안 복습 → 안 본 것(seq) → 180일 지난 것. 최근 검토는 빠진다. */
export async function reviewQueue(db: D1Database, limit: number, now = new Date(), lang: Lang = 'de'): Promise<ReviewQueueItem[]> {
  const s = await loadSettings(db, lang);
  const L = lang === 'en' ? "'en'" : "'de'"; // 두 값 중 하나라 글로 넣는다
  const REVIEW_COLS = reviewCols(db);
  const lv = levelsFor(s.level);
  const inLevel = levelWhere(lang, lv).sql;
  const stale = new Date(now.getTime() - 180 * DAY).toISOString();
  const soon = new Date(now.getTime() + 3 * DAY).toISOString();
  const week = new Date(now.getTime() - 7 * DAY).toISOString();
  const notFresh = '(w.checked_at IS NULL OR w.checked_at < ?)';
  // 1단계: 무리마다 id 만(긴 칸·되돌린 칸 부질의는 고른 줄에만 — 6무리 × limit 줄을 통째로 읽으면 Worker 무료 CPU 를 넘어 500, 11-01·11-03 실측)
  const ID = 'w.id AS id';
  const parts = await db.batch([
    db.prepare(`SELECT ${ID}, r.kind AS report_kind, r.note AS report_note
      FROM word_reports r JOIN words w ON w.id = r.word_id WHERE w.lang = ${L} AND r.closed_at IS NULL ORDER BY r.created_at LIMIT ?`).bind(limit),
    // 약한 단어(L6): 많이 잊은 순. 예문이 단어를 못 붙들었을 수 있어 신고 다음으로 먼저 본다
    db.prepare(`SELECT ${ID} FROM words w JOIN cards c ON c.word_id = w.id
      WHERE w.lang = ${L} AND c.lapses >= ? AND (w.checked_at IS NULL OR w.checked_at < ?) ORDER BY c.lapses DESC, w.seq LIMIT ?`).bind(WEAK_LAPSES, week, limit),
    db.prepare(`SELECT ${ID} FROM (
        SELECT w.id, w.checked_at FROM words w JOIN cards c ON c.word_id = w.id
        WHERE w.lang = ${L} AND c.state = 0 AND c.suspended = 0 AND ${inLevel} ORDER BY w.pinned DESC, w.seq, w.lemma LIMIT ?
      ) w WHERE ${notFresh}`).bind(...lv, 14 * s.new_per_day, stale),
    db.prepare(`SELECT ${ID} FROM words w JOIN cards c ON c.word_id = w.id
      WHERE w.lang = ${L} AND c.state IN (1, 2, 3) AND c.suspended = 0 AND c.due < ? AND ${notFresh} ORDER BY c.due LIMIT ?`).bind(soon, stale, limit),
    db.prepare(`SELECT ${ID} FROM words w WHERE w.lang = ${L} AND w.checked_at IS NULL ORDER BY w.seq, w.lemma LIMIT ?`).bind(limit),
    db.prepare(`SELECT ${ID} FROM words w WHERE w.lang = ${L} AND w.checked_at < ? ORDER BY w.checked_at LIMIT ?`).bind(stale, limit),
  ]);
  const picked: Array<{ id: string; kind: unknown; note: unknown }> = [];
  const seen = new Set<string>();
  const weakCap = Math.ceil(limit / 2); // 약한 단어가 큐를 다 채우지 않게(L6)
  let weak = 0;
  pick: for (const [i, part] of parts.entries()) {
    for (const r of part.results as Array<Record<string, unknown>>) {
      if (picked.length >= limit) break pick;
      if (i === 1 && weak >= weakCap) break;
      const id = String(r.id);
      if (seen.has(id)) continue;
      seen.add(id);
      if (i === 1) weak++;
      picked.push({ id, kind: r.report_kind, note: r.report_note });
    }
  }
  if (!picked.length) return [];
  // 2단계: 고른 줄만 긴 칸까지(한 질의)
  const full = await db
    .prepare(`SELECT ${REVIEW_COLS} FROM ${jsonEach(db, 'j')} ${crossJoin(db)} words w ON w.id = j.value`)
    .bind(JSON.stringify(picked.map((p) => p.id)))
    .all();
  const byId = new Map((full.results as Array<Record<string, unknown>>).map((r) => [String(r.id), r]));
  const out: ReviewQueueItem[] = [];
  for (const p of picked) {
    const r = byId.get(p.id);
    if (!r) continue;
    const t = (k: string) => (r[k] == null ? null : String(r[k]));
    out.push({
      id: p.id,
      lemma: String(r.lemma),
      pos: r.pos as ReviewQueueItem['pos'],
      gender: t('gender'),
      plural: t('plural'),
      level: r.level as ReviewQueueItem['level'],
      level_src: String(r.level_src),
      gloss_ko: t('gloss_ko'),
      gloss_status: String(r.gloss_status),
      example_de: t('example_de'),
      example_ko: t('example_ko'),
      lang: r.lang === 'en' ? 'en' : 'de',
      example_src: t('example_src'),
      checked_at: t('checked_at'),
      reverted: r.reverted ? String(r.reverted).split(',') : [],
      report: p.kind ? { kind: String(p.kind), note: p.note == null ? null : String(p.note) } : null,
    });
  }
  return out;
}

// ---------- 영어 빈 칸 채우기(scripts/words/en-fill.mjs) ----------

/** 영어 단어 중 뜻, 예문, 예문 번역이 비었거나 레벨을 아직 안 매긴(level_src mine) 것. 그림은 영어에 없다(사용자 결정 12-07) */
export async function enFillWords(db: D1Database, limit: number) {
  const r = await db
    .prepare(`SELECT id, lemma, pos, gloss_ko, gloss_status, example_de, example_ko, example_src, level, level_src FROM words
      WHERE lang = 'en' AND (gloss_ko IS NULL OR gloss_ko = '' OR example_de IS NULL OR example_ko IS NULL OR level_src = 'mine')
      ORDER BY pinned DESC, seq, id LIMIT ?`)
    .bind(limit)
    .all();
  return { items: r.results.map(plain) };
}

// ---------- 예문 속 표제어 낱말(기획 v8 W1) ----------

/** 예문이 있고 example_hit 이 아직 없는 단어. scripts/words/hits.mjs 가 찾기 규칙으로 못 찾는 것만 골라 AI 에 묻는다(하루 한 번, ≈9천 행 읽기) */
export async function exampleWords(db: D1Database, lang: Lang = 'de') {
  const r = await db.prepare(`SELECT id, lemma, example_de FROM words WHERE lang = ${lang === 'en' ? "'en'" : "'de'"} AND example_de IS NOT NULL AND example_hit IS NULL ORDER BY id`).all();
  return { items: r.results.map(plain) as Array<{ id: string; lemma: string; example_de: string }> };
}

// ---------- 합성어 풀이(v13 L4) ----------

/**
 * 풀이를 아직 안 물어본 긴 낱말(10자 넘는 한 낱말 — 숙어 · 하이픈 낱말은 빼고, 음절 끊기로 충분) — 배우는 카드 먼저, 그다음 아주 긴 것(16자+), 그다음 배울 순서.
 * scripts/words/parts.mjs 가 하루 몇백 개씩 AI 에 묻는다.
 */
export async function partsQueue(db: D1Database, limit: number) {
  const r = await db
    .prepare(
      `SELECT w.id, w.lemma, w.pos, w.gloss_ko FROM words w JOIN cards c ON c.word_id = w.id
       WHERE w.lang = 'de' AND w.parts IS NULL AND length(w.lemma) >= 10 AND w.lemma NOT LIKE '% %' AND w.lemma NOT LIKE '%-%'
       ORDER BY (c.state = 0 AND c.introduced_at IS NULL), (length(w.lemma) < 16), w.seq LIMIT ?`,
    )
    .bind(Math.min(Math.max(1, limit), 1000))
    .all();
  return { items: r.results.map(plain) as Array<{ id: string; lemma: string; pos: string; gloss_ko: string | null }> };
}

// ---------- 학습 순서 ----------

/** 최근 30일 뉴스 수를 다시 세고, 아직 안 배운 카드의 seq 를 다시 매긴다. 배운 카드는 건드리지 않는다. */
export async function reseq(db: D1Database, now = new Date()) {
  const since = addDays(kstDay(now), -29); // 오늘 포함 30일
  const [h, m] = await db.batch([
    // 뉴스 수를 열쇠별로 먼저 한 번 모은 뒤 붙인다(단어마다 news_days 를 다시 훑던 상관 부질의는 Postgres 에서 시간 초과, 11-01·11-03)
    db.prepare(`UPDATE words SET news_hits30 = x.h FROM (
        SELECT w.id, coalesce(a.h, 0) AS h FROM words w
        LEFT JOIN (SELECT d.key, sum(d.n) AS h FROM news_days d WHERE d.day >= ? GROUP BY d.key) a ON a.key = ${KEY_SQL}
        WHERE w.lang = 'de'
      ) x WHERE words.id = x.id AND words.news_hits30 != x.h`).bind(since),
    db.prepare(`UPDATE words SET seq = x.k FROM (
        SELECT w.id, ${SEQ_KEY} AS k
        FROM words w JOIN cards c ON c.word_id = w.id WHERE w.lang = 'de' AND c.state = 0 AND c.introduced_at IS NULL
      ) x WHERE words.id = x.id AND words.seq != x.k`),
  ]);
  return { hits: h.meta.changes ?? 0, moved: m.meta.changes ?? 0 };
}

// ---------- 뉴스 수 ----------

/** 그날 기본형별 기사 수(같은 날·열쇠면 덮어씀) + 60일 지난 줄 지우기. 글은 받지 않는다. */
export async function putNews(db: D1Database, day: unknown, items: Array<{ key?: unknown; n?: unknown; url?: unknown }> | undefined) {
  if (typeof day !== 'string' || !DAY_RE.test(day)) throw bad('bad day');
  if (!Array.isArray(items) || items.length > 400) throw bad('bad_request');
  const stmts: D1PreparedStatement[] = [];
  for (const it of items) {
    const okUrl = it?.url == null || (typeof it.url === 'string' && it.url.length <= 500 && it.url.startsWith('https://'));
    if (typeof it?.key !== 'string' || !/^[^|]{1,60}\|[a-z]+$/.test(it.key) || !Number.isInteger(it.n) || (it.n as number) < 1 || !okUrl) throw bad('bad item');
    stmts.push(
      db.prepare('INSERT INTO news_days(day, key, n, url) VALUES (?, ?, ?, ?) ON CONFLICT(day, key) DO UPDATE SET n = excluded.n, url = excluded.url')
        .bind(day, it.key, it.n, (it.url as string | null | undefined) ?? null),
    );
  }
  stmts.push(db.prepare('DELETE FROM news_days WHERE day < ?').bind(addDays(day, -60)));
  await db.batch(stmts);
  return { ok: true as const, count: items.length };
}

/** since 부터 기본형별 합 + 가장 최근 링크 */
export async function getNews(db: D1Database, since: string) {
  if (!DAY_RE.test(since)) throw bad('bad since');
  const r = await db.prepare(`SELECT d.key, sum(d.n) AS n,
      (SELECT d2.url FROM news_days d2 WHERE d2.key = d.key AND d2.url IS NOT NULL ORDER BY d2.day DESC LIMIT 1) AS url
    FROM news_days d WHERE d.day >= ? GROUP BY d.key ORDER BY n DESC, d.key`).bind(since).all<{ key: string; n: number; url: string | null }>();
  return r.results.map((x) => ({ key: x.key, n: Number(x.n), url: x.url ?? null }));
}

// ---------- 앱: 신고 · 단어 넣기 · 고친 카드 ----------

const REPORT_KINDS = new Set(['meaning', 'example', 'gender', 'level', 'image', 'other']);
const REQUEST_DONE = new Set(['added', 'exists', 'rejected']);
const REVERTIBLE = new Set(['gloss_ko', 'example_de', 'example_ko', 'gender', 'plural', 'level']);

/** 「이상해요」 — 다음 검토 때 맨 먼저 본다 */
export async function addReport(db: D1Database, wordId: string, body: { kind?: unknown; note?: unknown } | null, now = new Date()) {
  const kind = String(body?.kind ?? '');
  if (!REPORT_KINDS.has(kind)) throw bad('bad kind');
  const note = body?.note == null ? null : String(body.note).trim().slice(0, 200) || null;
  if (!(await db.prepare('SELECT id FROM words WHERE id = ?').bind(wordId).first())) throw new HttpError(404, 'not_found');
  // RETURNING id: meta.last_row_id 는 D1 에만 있다(Postgres 어댑터 공용)
  const r = await db.prepare('INSERT INTO word_reports(word_id, kind, note, created_at) VALUES (?, ?, ?, ?) RETURNING id').bind(wordId, kind, note, now.toISOString()).first<{ id: number }>();
  return { ok: true as const, id: Number(r?.id) };
}

/** 넣기 글 칸 검사(독일어 대기, 영어 바로 넣기 공용): 단어 글 · 기사 주소(https) · 뜻(한 줄 80자) · 설명(여러 줄 500자) */
function requestFields(body: { text?: unknown; url?: unknown; meaning?: unknown; memo?: unknown } | null) {
  const text = typeof body?.text === 'string' ? body.text.trim().replace(/\s+/g, ' ') : '';
  if (!REQ_TEXT.test(text)) throw bad('bad_text');
  let url: string | null = null;
  if (body?.url != null && body.url !== '') {
    if (typeof body.url !== 'string' || body.url.length > 500 || !body.url.startsWith('https://')) throw bad('bad_url');
    try {
      new URL(body.url);
    } catch {
      throw bad('bad_url');
    }
    url = body.url;
  }
  // 판 4 과제 10: 뜻(한 줄 80자)과 설명(여러 줄 500자). 비우면 새벽 작업이(영어는 넣을 때 AI 가) 뜻을 채운다
  const opt = (v: unknown, max: number, multi: boolean) => {
    if (v == null || v === '') return null;
    if (typeof v !== 'string') throw bad('bad_text');
    const t = (multi ? v.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n') : v.replace(/\s+/g, ' ')).trim();
    if (t.length > max || /[<>]/.test(t)) throw bad('bad_text');
    return t || null;
  };
  return { text, url, meaning: opt(body?.meaning, 80, false), memo: opt(body?.memo, 500, true) };
}

/** 「단어 넣기」 — 다음 새벽 작업(news.mjs)이 카드로 만든다. 같은 글이 대기 중이면 그 번호 */
export async function addRequest(db: D1Database, body: { text?: unknown; url?: unknown; meaning?: unknown; memo?: unknown } | null, now = new Date()): Promise<AddRequestResponse> {
  const { text, url, meaning, memo } = requestFields(body);
  const dup = await db.prepare("SELECT id FROM word_requests WHERE status = 'queued' AND text = ?").bind(text).first<{ id: number }>();
  if (dup) {
    if (meaning || memo) await db.prepare('UPDATE word_requests SET meaning = coalesce(?, meaning), memo = coalesce(?, memo) WHERE id = ?').bind(meaning, memo, dup.id).run();
    return { ok: true as const, id: Number(dup.id), duplicate: true };
  }
  const r = await db
    .prepare('INSERT INTO word_requests(text, url, created_at, meaning, memo) VALUES (?, ?, ?, ?, ?) RETURNING id')
    .bind(text, url, now.toISOString(), meaning, memo)
    .first<{ id: number }>();
  return { ok: true as const, id: Number(r?.id), duplicate: false };
}

/** 영어 단어 찾기: 대소문자 무시, 품사 상관없이 같은 표제어 */
const enWord = (db: D1Database, lemma: string) =>
  db.prepare("SELECT id FROM words WHERE lang = 'en' AND lower(lemma) = lower(?) ORDER BY id LIMIT 1").bind(lemma).first<{ id: string }>();

/**
 * 영어 「단어 넣기」 — 독일어처럼 새벽 작업을 기다리지 않고 바로 카드를 만든다(새벽 작업은 독일어 전용이라 대기열에 넣으면 독일어 카드가 된다).
 * ai(열쇠가 있을 때): 뜻을 비웠으면 뜻까지, 아니면 예문, 번역, 레벨만 받는다. AI 가 실패해도 뜻이 있으면 넣고, 빈 칸은 새벽 en-fill 이 채운다.
 * 이미 있는 단어(대소문자 무시)면 새 카드 맨 앞(pinned)으로만. 「최근 넣은 단어」에는 added/exists 로 남긴다(queued 로 남기지 않는다).
 */
export async function addEnglish(
  db: D1Database,
  body: { text?: unknown; url?: unknown; meaning?: unknown; memo?: unknown } | null,
  ai: ((text: string) => Promise<FillResponse>) | null,
  now = new Date(),
): Promise<AddRequestResponse> {
  const { text, url, meaning, memo } = requestFields(body);
  const log = (status: 'added' | 'exists', wordId: string, note: string) =>
    db
      .prepare('INSERT INTO word_requests(text, url, created_at, status, word_id, note, meaning, memo) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id')
      .bind(text, url, now.toISOString(), status, wordId, note, meaning, memo)
      .first<{ id: number }>();
  const have = await enWord(db, text);
  if (have) {
    // 모카에서 옮긴 단어(csv)는 레벨을 따른다 → 다시 넣으면 「여기서 넣은 단어」(mine)로 바꿔 레벨과 상관없이 맨 앞에 나오게
    await db.prepare("UPDATE words SET pinned = 1, source = CASE WHEN source = 'csv' THEN 'mine' ELSE source END, memo = coalesce(memo, ?) WHERE id = ?").bind(memo, have.id).run();
    const r = await log('exists', have.id, '이미 있음');
    return { ok: true, id: Number(r?.id), duplicate: false, status: 'exists', word_id: have.id };
  }
  let x: FillResponse | null = null;
  if (ai) {
    try {
      x = await ai(text);
    } catch (e) {
      if (!meaning) throw e; // 뜻을 못 얻었다 → 화면이 AI 오류 문구를 보여 준다
    }
  }
  const gloss = meaning ?? x?.meaning ?? null;
  if (!gloss) throw bad('meaning_required');
  const row = {
    lemma: text, pos: /\s/.test(text) ? 'phrase' : 'other',
    level: x?.level ?? 'B2', level_src: x?.level ? 'ai' : 'mine', lang: 'en', source: 'mine',
    gloss_ko: gloss, gloss_status: meaning ? 'mine' : 'generated',
    example_de: x?.example || null, example_ko: x?.example ? x.example_ko || null : null, example_src: x?.example ? 'ai' : null,
    memo, pinned: 1,
  };
  try {
    await insertWords(db, [row]);
  } catch (e) {
    // 두 번 눌러 같은 번호를 잡았으면(기본키 충돌) 먼저 들어간 단어를 쓴다
    if (!(await enWord(db, text))) throw e;
  }
  const made = await enWord(db, text);
  if (!made) throw new HttpError(500, 'insert_failed');
  const r = await log('added', made.id, '바로 넣음');
  return { ok: true, id: Number(r?.id), duplicate: false, status: 'added', word_id: made.id };
}

/** status 를 주면 그 상태만 오래된 순(작업용), 안 주면 최근 순(앱) */
export async function listRequests(db: D1Database, status: string | undefined, limit: number, lang: Lang = 'de'): Promise<WordRequestItem[]> {
  // 앱 목록(status 없음)은 언어별: 영어 = 영어 단어가 된 줄 · 독일어 = 대기 중(아직 단어 없음)이거나 독일어 단어가 된 줄
  const byLang = lang === 'en' ? "w.lang = 'en'" : "(q.word_id IS NULL OR w.lang IS NULL OR w.lang = 'de')";
  const r = await db.prepare(`SELECT q.id, q.text, q.url, q.created_at, q.status, q.word_id, w.lemma, q.note, q.meaning, q.memo,
        CASE WHEN c.state IS NOT NULL AND (c.state != 0 OR c.introduced_at IS NOT NULL) THEN 1 ELSE 0 END AS learned
      FROM word_requests q LEFT JOIN words w ON w.id = q.word_id LEFT JOIN cards c ON c.word_id = q.word_id
      WHERE ${status ? 'q.status = ?' : byLang} ORDER BY q.id ${status ? 'ASC' : 'DESC'} LIMIT ?`)
    .bind(...(status ? [status, limit] : [limit]))
    .all();
  return r.results.map((x) => ({ ...plain(x), learned: Boolean((x as { learned: number }).learned) }) as unknown as WordRequestItem);
}

/** 넣은 단어 처리 결과. added·exists 면 그 단어를 새 카드 맨 앞(pinned)으로 */
export async function settleRequest(db: D1Database, id: number, body: { status?: unknown; word_id?: unknown; note?: unknown } | null) {
  const status = String(body?.status ?? '');
  if (!REQUEST_DONE.has(status)) throw bad('bad status');
  const wordId = typeof body?.word_id === 'string' ? body.word_id : null;
  if (status !== 'rejected' && !wordId) throw bad('word_id required');
  const cur = await db.prepare('SELECT status FROM word_requests WHERE id = ?').bind(id).first<{ status: string }>();
  if (!cur) throw new HttpError(404, 'not_found');
  if (cur.status !== 'queued') throw new HttpError(409, 'not_queued');
  const stmts = [db.prepare('UPDATE word_requests SET status = ?, word_id = ?, note = ? WHERE id = ?').bind(status, wordId, str(body?.note, 100), id)];
  if (wordId) stmts.push(db.prepare('UPDATE words SET pinned = 1 WHERE id = ?').bind(wordId));
  await db.batch(stmts);
  return { ok: true as const };
}

/** 고친 카드(최근 순) — 「확인 필요」(applied 0)도 같이. before(번호)를 주면 그보다 앞의 것(더 보기) */
export async function listChanges(db: D1Database, limit: number, before?: number): Promise<ChangeItem[]> {
  const r = await db.prepare(`SELECT x.id, x.word_id, w.lemma, x.field, x.old, x.new, x.why, x.source, x.applied, x.reverted_at, x.at
      FROM word_changes x JOIN words w ON w.id = x.word_id ${before ? 'WHERE x.id < ?' : ''} ORDER BY x.id DESC LIMIT ?`)
    .bind(...(before ? [before, limit] : [limit]))
    .all();
  return r.results.map((x) => plain(x) as unknown as ChangeItem);
}

type ChangeRow = { id: number; word_id: string; field: string; old: string | null; new: string | null; applied: number; reverted_at: string | null; at: string };
// 예문과 번역은 한 판정에서 같이 고쳐진다 → 되돌릴 때도 같이(독일어만 되돌리면 옛 예문에 새 번역이 붙었다 — 최종 검토 반영)
const PAIR: Record<string, string> = { example_de: 'example_ko', example_ko: 'example_de' };

/** 되돌리기: 지금 값이 그 고침의 새 값일 때만(그 뒤 또 바뀌었으면 409). 예문·번역 짝은 같이 */
export async function revertChange(db: D1Database, id: number, now = new Date()) {
  const c = await db.prepare('SELECT id, word_id, field, old, new, applied, reverted_at, at FROM word_changes WHERE id = ?').bind(id).first<ChangeRow>();
  if (!c) throw new HttpError(404, 'not_found');
  if (!c.applied || c.reverted_at || !REVERTIBLE.has(c.field)) throw new HttpError(409, 'not_revertible');
  // field 는 REVERTIBLE 안의 이름이라 SQL 에 넣어도 안전
  const current = async (x: ChangeRow) =>
    (await db.prepare(`SELECT ${x.field} AS v FROM words WHERE id = ?`).bind(x.word_id).first<{ v: string | null }>())?.v ?? null;
  if ((await current(c)) !== (c.new ?? null)) throw new HttpError(409, 'changed_since');
  const all = [c];
  if (PAIR[c.field]) {
    const mate = await db.prepare('SELECT id, word_id, field, old, new, applied, reverted_at, at FROM word_changes WHERE word_id = ? AND at = ? AND field = ? AND applied = 1 AND reverted_at IS NULL')
      .bind(c.word_id, c.at, PAIR[c.field]).first<ChangeRow>();
    if (mate && (await current(mate)) === (mate.new ?? null)) all.push(mate);
  }
  const at = now.toISOString();
  await db.batch(all.flatMap((x) => [
    db.prepare(`UPDATE words SET ${x.field} = ? WHERE id = ?`).bind(x.old, x.word_id),
    db.prepare('UPDATE word_changes SET reverted_at = ? WHERE id = ?').bind(at, x.id),
    // 뜻을 되돌리면 그 뜻은 사용자가 고른 것(mine — 검토가 다시 안 바꿈), 새 뜻으로 그린 그림은 다시 그린다
    ...(x.field === 'gloss_ko' ? [db.prepare("UPDATE words SET gloss_status = 'mine', image_status = 'none' WHERE id = ?").bind(x.word_id)] : []),
    // 예문을 되돌리면 예문 속 낱말(W1)은 옛 예문 것이 아니다 → 다음 단어 작업이 다시 적는다
    ...(x.field === 'example_de' ? [db.prepare('UPDATE words SET example_hit = NULL WHERE id = ?').bind(x.word_id)] : []),
  ]));
  return { ok: true as const };
}

/** 주간 요약(일요일 디스코드) */
export async function reviewStats(db: D1Database, now = new Date()): Promise<ReviewStats> {
  const since = new Date(now.getTime() - 7 * DAY).toISOString();
  const [t, c, ch, add, req] = await db.batch([
    db.prepare("SELECT count(*) AS n FROM words WHERE lang = 'de'"),
    db.prepare("SELECT count(*) AS n FROM words WHERE lang = 'de' AND checked_at IS NOT NULL"),
    db.prepare('SELECT applied, count(*) AS n FROM word_changes WHERE at >= ? GROUP BY applied').bind(since),
    // words.created_at 은 datetime('now') 꼴(공백) → ISO 를 같은 꼴로 맞춰 비교(옛 datetime(?) 을 두 DB 공용으로 여기서)
    db.prepare("SELECT level_src, count(*) AS n FROM words WHERE lang = 'de' AND created_at >= ? AND level_src IN ('news', 'mine') GROUP BY level_src").bind(since.replace('T', ' ').slice(0, 19)),
    db.prepare('SELECT count(*) AS n FROM word_requests WHERE created_at >= ?').bind(since),
  ]);
  const n = (r: D1Result) => Number((r.results[0] as { n: number }).n);
  const by = (r: D1Result, k: string) => Object.fromEntries((r.results as Array<Record<string, unknown>>).map((x) => [String(x[k]), Number(x.n)]));
  const chg = by(ch, 'applied');
  const ad = by(add, 'level_src');
  return { total: n(t), checked: n(c), week: { applied: chg['1'] ?? 0, flagged: chg['0'] ?? 0, news: ad.news ?? 0, mine: ad.mine ?? 0, requests: n(req) } };
}
