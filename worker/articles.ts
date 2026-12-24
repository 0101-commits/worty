// 오늘의 기사 · 저장한 표현(v11 4단계, 2026-11-02 · 판 4 과제 16 표현은 단어 표로). 길은 ARTICLE_ROUTES 로 index.ts 에 붙는다.
// 기사는 평일 11:05 KST 작업(scripts/articles/run.mjs)이 골라 공부 자료(lesson JSON)와 함께 /api/admin/articles 로 넣는다.
// SQL 은 D1·Postgres 공용 꼴(upsert = ON CONFLICT … DO UPDATE, excluded.* 는 두 DB 모두 됨).
import { exprKey } from '../shared/expr.ts';
import { insertWords } from './words.ts';
import type { Env } from './env.ts';
import { bad, HttpError } from './http.ts';
import { kstDay } from './time.ts';
import { langOf } from './stats.ts';

interface Ctx { req: Request; env: Env; url: URL; params: string[] }
type Handler = (c: Ctx) => Promise<Response>;
const json = (data: unknown, status = 200) => Response.json(data, { status });

/** 하루에 여는 「한 편 더」 한도(v10 결정 D3) */
export const MORE_PER_DAY = 3;
/** 본문 보관 일수(D1 안전장치) */
export const BODY_DAYS = 30;

type ArticleRow = {
  id: number; source: string; ext_id: string; url: string; title: string; category: string | null; published_at: string;
  day: string; role: string; body: string | null; words: number; score: number | null; lesson: string | null;
  status: string; opened_at: string | null; done_at: string | null; quiz_score: number | null; created_at: string;
};

const LIST_COLS = 'id, source, url, title, category, published_at, day, role, words, status, opened_at, done_at, quiz_score';

export function parseLesson(s: string | null): unknown {
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

/** 공부 자료 낱말 → 단어장에 있는지(id · 레벨 · 배웠는지). 60개까지 한 질의 */
async function deckStatus(db: D1Database, lesson: unknown) {
  const g = (lesson as { glossary?: Array<{ lemma?: string }> } | null)?.glossary ?? [];
  const lemmas = [...new Set(g.map((x) => String(x?.lemma ?? '')).filter(Boolean))].slice(0, 60);
  if (!lemmas.length) return {};
  const r = await db
    .prepare(`SELECT w.id, w.lemma, w.level, c.reps FROM words w LEFT JOIN cards c ON c.word_id = w.id WHERE w.lang = 'de' AND w.lemma IN (${lemmas.map(() => '?').join(',')})`)
    .bind(...lemmas)
    .all<{ id: string; lemma: string; level: string; reps: number | null }>();
  return Object.fromEntries(r.results.map((x) => [x.lemma, { id: x.id, level: x.level, learned: Number(x.reps ?? 0) > 0 }]));
}

const TOKEN_RE = /[A-Za-zÄÖÜäöüß]+/g;
/** 본문 낱말 가운데 이미 배운 단어: 본문에 나온 꼴(소문자) → 단어. 기본형, 활용형(forms 칸), 형용사 어미(-e, -en …)까지 본다 */
export function knownInText(text: string, words: Array<{ id: string; lemma: string; pos: string; forms: string | null }>): Record<string, { id: string; lemma: string }> {
  const at = new Map<string, { id: string; lemma: string }>();
  const put = (f: string, w: { id: string; lemma: string }) => {
    const k = f.toLocaleLowerCase('de');
    if (k && !at.has(k)) at.set(k, { id: w.id, lemma: w.lemma });
  };
  const plain = words.filter((w) => !/\s/.test(w.lemma.replace(/^sich\s+/i, '')));
  for (const w of plain) put(w.lemma.replace(/^sich\s+/i, ''), w); // 기본형이 다른 단어의 활용형보다 먼저
  for (const w of plain) {
    for (const f of (w.forms ?? '').split('|')) if (f && !/\s/.test(f)) put(f, w);
    if (w.pos === 'adj') for (const e of ['e', 'en', 'er', 'em', 'es']) put(w.lemma + e, w);
  }
  const out: Record<string, { id: string; lemma: string }> = {};
  for (const t of text.match(TOKEN_RE) ?? []) {
    const k = t.toLocaleLowerCase('de');
    const w = at.get(k);
    if (w) out[k] = w;
  }
  return out;
}

async function knownWords(db: D1Database, lesson: unknown) {
  const text = ((lesson as { sentences?: Array<{ de?: string }> } | null)?.sentences ?? []).map((s) => s?.de ?? '').join(' ');
  if (!text) return {};
  const r = await db
    .prepare("SELECT w.id, w.lemma, w.pos, w.forms FROM cards c JOIN words w ON w.id = c.word_id WHERE c.state IN (1, 2, 3) AND w.lang = 'de' AND w.pos <> 'phrase' ORDER BY w.seq")
    .all<{ id: string; lemma: string; pos: string; forms: string | null }>();
  return knownInText(text, r.results);
}

async function full(db: D1Database, row: ArticleRow) {
  const lesson = parseLesson(row.lesson);
  // 저장 표시: 이 기사에서 저장한 표현 단어와 공부 자료 표현을 exprKey 로 맞춘다(「etwas in Kraft treten」 = 단어 「in Kraft treten」)
  const savedKeys = new Set((await db.prepare('SELECT lemma FROM words WHERE article_id = ?').bind(row.id).all<{ lemma: string }>()).results.map((x) => exprKey(x.lemma)));
  const lessonExprs = ((lesson as { expressions?: Array<{ base?: string }> } | null)?.expressions ?? []).map((e) => String(e?.base ?? ''));
  return {
    id: row.id, url: row.url, title: row.title, category: row.category, published_at: row.published_at, day: row.day, role: row.role,
    words: row.words, status: row.status, quiz_score: row.quiz_score, has_body: Boolean(row.body),
    lesson, deck: await deckStatus(db, lesson), known: await knownWords(db, lesson), saved: lessonExprs.filter((x) => savedKeys.has(exprKey(x))),
  };
}

/** 오늘 기사: 오늘(KST) main → 없으면(주말·11시 전) 가장 최근 main. 남은 「한 편 더」 수 함께 */
const today: Handler = async ({ env, url }) => {
  const day = kstDay();
  // 기사는 독일어 기사뿐 — 영어에는 기사가 없다(v15 후속, 12-04)
  if (langOf(url) === 'en') return json({ day, article: null, is_today: false, more_left: 0 });
  const row = await env.DB.prepare(`SELECT * FROM articles WHERE role = 'main' AND day <= ? ORDER BY day DESC, id DESC LIMIT 1`).bind(day).first<ArticleRow>();
  const opened = await env.DB.prepare(`SELECT COUNT(*) AS n FROM articles WHERE role = 'extra' AND day = ? AND status <> 'ready'`).bind(day).first<{ n: number }>();
  const ready = await env.DB.prepare(`SELECT COUNT(*) AS n FROM articles WHERE role = 'extra' AND day = ? AND status = 'ready'`).bind(day).first<{ n: number }>();
  const left = Math.max(0, Math.min(MORE_PER_DAY - Number(opened?.n ?? 0), Number(ready?.n ?? 0)));
  return json({ day, article: row ? await full(env.DB, row) : null, is_today: row?.day === day, more_left: left });
};

const list: Handler = async ({ env, url }) => {
  if (langOf(url) === 'en') return json({ items: [] });
  const limit = Math.min(60, Math.max(1, Number(url.searchParams.get('limit')) || 30));
  const r = await env.DB.prepare(
    `SELECT ${LIST_COLS}, (SELECT COUNT(*) FROM words w WHERE w.article_id = articles.id) AS saved
     FROM articles WHERE status <> 'ready' OR role = 'main' ORDER BY day DESC, id DESC LIMIT ?`,
  ).bind(limit).all();
  return json({ items: r.results });
};

const one: Handler = async ({ env, params }) => {
  const row = await env.DB.prepare('SELECT * FROM articles WHERE id = ?').bind(Number(params[0])).first<ArticleRow>();
  if (!row) throw new HttpError(404, 'no_article');
  return json(await full(env.DB, row));
};

/** 진행 적기: { opened?: true, done?: true, quiz_score?: 0~4 } */
const progress: Handler = async ({ env, req, params }) => {
  const b = (await req.json().catch(() => ({}))) as { opened?: boolean; done?: boolean; quiz_score?: number };
  const id = Number(params[0]);
  const now = new Date().toISOString();
  // 아직 안 연 extra 는 「한 편 더」로만 연다(한도 우회 막기, 11-02 검토)
  const row = await env.DB.prepare('SELECT role, status FROM articles WHERE id = ?').bind(id).first<{ role: string; status: string }>();
  if (!row) throw new HttpError(404, 'no_article');
  if (row.role === 'extra' && row.status === 'ready') throw new HttpError(409, 'use_more');
  if (b.opened) await env.DB.prepare(`UPDATE articles SET opened_at = COALESCE(opened_at, ?), status = CASE WHEN status = 'ready' THEN 'opened' ELSE status END WHERE id = ?`).bind(now, id).run();
  if (b.done) {
    const q = Number.isInteger(b.quiz_score) ? Math.max(0, Math.min(4, Number(b.quiz_score))) : null;
    await env.DB.prepare(`UPDATE articles SET done_at = ?, status = 'done', quiz_score = COALESCE(?, quiz_score), opened_at = COALESCE(opened_at, ?) WHERE id = ?`).bind(now, q, now, id).run();
  }
  return json({ ok: true });
};

/** 「한 편 더」: 오늘 준비된 extra 중 점수 높은 것 하나를 연다(하루 MORE_PER_DAY 편) */
const more: Handler = async ({ env, url }) => {
  if (langOf(url) === 'en') return json({ article: null, reason: 'none' });
  const day = kstDay();
  const opened = await env.DB.prepare(`SELECT COUNT(*) AS n FROM articles WHERE role = 'extra' AND day = ? AND status <> 'ready'`).bind(day).first<{ n: number }>();
  if (Number(opened?.n ?? 0) >= MORE_PER_DAY) return json({ article: null, reason: 'limit' });
  const row = await env.DB.prepare(`SELECT * FROM articles WHERE role = 'extra' AND day = ? AND status = 'ready' ORDER BY score DESC, id LIMIT 1`).bind(day).first<ArticleRow>();
  if (!row) return json({ article: null, reason: 'none' });
  const u = await env.DB.prepare(`UPDATE articles SET status = 'opened', opened_at = ? WHERE id = ? AND status = 'ready'`).bind(new Date().toISOString(), row.id).run();
  if (!Number(u.meta?.changes ?? 0)) return json({ article: null, reason: 'none' });
  return json({ article: await full(env.DB, { ...row, status: 'opened' }) });
};

// ---------- 저장한 표현 ----------

// 판 4 과제 16(J2, 12-07): 표현은 단어 표 하나에 모은다. 기사에서 저장한 표현 = 품사 phrase 단어(article_id = 기사),
// 복습은 다른 카드와 같은 학습 흐름에서. 옛 expressions 표는 되돌리기용으로만 남고(옮기기 = /api/admin/expressions/move),
// 옛 길(due · grade · delete)은 캐시된 옛 화면이 불러도 해가 없게 빈 응답만 돌려준다.
type ExprRow = {
  id: number; article_id: number | null; base: string; meaning_ko: string; sentence: string | null; created_at: string;
  state: number; due: string; stability: number; difficulty: number; elapsed_days: number; scheduled_days: number;
  learning_steps: number; reps: number; lapses: number; last_review: string | null;
};
type PhraseRow = { id: string; lemma: string; article_id: number | null; reps: number | null };

/** 독일어 표현 단어 → exprKey 로 찾는 표(같은 열쇠면 먼저 것). 표현 단어는 수백 개라 한 번에 읽는다 */
async function phraseIndex(db: D1Database): Promise<Map<string, PhraseRow>> {
  const r = await db
    .prepare(`SELECT w.id, w.lemma, w.article_id, c.reps FROM words w LEFT JOIN cards c ON c.word_id = w.id WHERE w.lang = 'de' AND w.pos = 'phrase' ORDER BY w.id`)
    .all<PhraseRow>();
  const m = new Map<string, PhraseRow>();
  for (const x of r.results) if (!m.has(exprKey(x.lemma))) m.set(exprKey(x.lemma), x);
  return m;
}

/** 기사에서 저장한 표현(출처 기사가 있는 표현 단어). 읽기 화면의 「저장한 표현 N개」 */
const exprList: Handler = async ({ env, url }) => {
  if (langOf(url) === 'en') return json({ items: [] });
  const r = await env.DB.prepare(
    `SELECT w.id, w.lemma AS base, w.gloss_ko AS meaning_ko, w.example_de AS sentence, w.article_id, w.created_at, c.state, c.due, c.reps, c.lapses, c.last_review
     FROM words w LEFT JOIN cards c ON c.word_id = w.id WHERE w.lang = 'de' AND w.article_id IS NOT NULL ORDER BY w.created_at DESC, w.id DESC LIMIT 500`,
  ).all();
  return json({ items: r.results });
};

/**
 * { article_id, items: [{ base, meaning_ko, sentence }] } → 표현 단어. 단어 표에 같은 표현(exprKey)이 있으면 그 단어를
 * 새 카드 맨 앞(pinned)으로 올리고 출처 기사만 채운다. 없으면 기사 낱말 넣기(addFromArticle)와 같은 꼴로 새로 넣는다.
 */
const exprSave: Handler = async ({ env, req }) => {
  const b = (await req.json().catch(() => null)) as { article_id?: number; items?: Array<{ base?: string; meaning_ko?: string; sentence?: string }> } | null;
  const items = (b?.items ?? []).filter((x) => typeof x?.base === 'string' && x.base.trim() && typeof x?.meaning_ko === 'string' && x.meaning_ko.trim()).slice(0, 20);
  if (!items.length) throw bad('no items');
  const db = env.DB;
  // 없는 기사 번호는 null(Postgres 는 외래키 오류, D1 은 그냥 들어가 두 DB 가 갈리던 것, 11-02 검토)
  const art = Number.isInteger(b?.article_id) ? await db.prepare('SELECT id, url FROM articles WHERE id = ?').bind(b!.article_id).first<{ id: number; url: string }>() : null;
  const aid = art?.id ?? null;
  const idx = await phraseIndex(db);
  const fresh: Array<Record<string, unknown>> = [];
  const stmts: D1PreparedStatement[] = [];
  const seen = new Set<string>();
  for (const x of items) {
    const base = String(x.base).trim().slice(0, 120);
    const k = exprKey(base);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const hit = idx.get(k);
    if (hit) {
      stmts.push(db.prepare('UPDATE words SET pinned = 1, article_id = COALESCE(article_id, ?) WHERE id = ?').bind(aid, hit.id));
      continue;
    }
    fresh.push({
      lemma: base, pos: 'phrase', level: 'B2', level_src: 'mine', lang: 'de', source: 'mine',
      gloss_ko: String(x.meaning_ko).trim().slice(0, 80), gloss_status: 'generated',
      example_de: x.sentence ? String(x.sentence).slice(0, 400) : null, example_src: aid ? `article:${aid}` : null,
      pinned: 1, article_id: aid,
    });
  }
  if (fresh.length) await insertWords(db, fresh);
  if (fresh.length && art) {
    // 「내가 넣은 단어」 목록에도 남긴다(넣은 날 · 출처 기사) — 기사 낱말 넣기와 같은 꼴
    const after = await phraseIndex(db);
    const now = new Date().toISOString();
    for (const f of fresh) {
      const w = after.get(exprKey(f.lemma));
      if (w)
        stmts.push(
          db.prepare("INSERT INTO word_requests(text, url, created_at, status, word_id, note) VALUES (?, ?, ?, 'added', ?, ?)")
            .bind(String(f.lemma), art.url.startsWith('https://') ? art.url : null, now, w.id, '기사 표현'),
        );
    }
  }
  if (stmts.length) await db.batch(stmts);
  return json({ saved: seen.size });
};

// 옛 길: 표현 복습은 이제 오늘 학습 흐름 안에서 한다 → 캐시된 옛 화면에는 「복습할 표현 없음」, 채점 · 지우기는 아무것도 안 바꾼다
const exprDue: Handler = async () => json({ items: [] });
const exprNoop: Handler = async () => json({ ok: true });

/** 옮기기 전 백업: 옛 표현 표 전부(복습 기록 칸 포함) */
const exprBackup: Handler = async ({ env }) => json({ items: (await env.DB.prepare('SELECT * FROM expressions ORDER BY id').all<ExprRow>()).results });

/**
 * 옛 표현 표 → 단어 표(한 번, 다시 돌려도 같은 결과). 같은 표현 단어가 있으면 그 단어 id 를 두고 출처 기사만 채우며,
 * 표현 쪽 복습이 더 많을 때만 카드 상태를 가져온다. 없으면 새 표현 단어 + 표현의 복습 상태 카드. 복습 기록(reviews)은 지어내지 않는다.
 */
export async function moveExpressions(db: D1Database) {
  const rows = (await db.prepare('SELECT * FROM expressions ORDER BY id').all<ExprRow>()).results;
  const idx = await phraseIndex(db);
  const fresh: Array<Record<string, unknown>> = [];
  const report: Array<{ expr: number; base: string; word?: string; how: 'merge' | 'new'; card: 'expr' | 'word' }> = [];
  const stmts: D1PreparedStatement[] = [];
  const cardFrom = (e: ExprRow, wordId: string) =>
    db
      .prepare(
        `UPDATE cards SET state = ?, due = ?, stability = ?, difficulty = ?, elapsed_days = ?, scheduled_days = ?, learning_steps = ?, reps = ?, lapses = ?,
         last_review = ?, introduced_at = COALESCE(introduced_at, ?) WHERE word_id = ?`,
      )
      .bind(e.state, e.due, e.stability, e.difficulty, e.elapsed_days, e.scheduled_days, e.learning_steps, e.reps, e.lapses, e.last_review, e.created_at, wordId);
  for (const e of rows) {
    const hit = idx.get(exprKey(e.base));
    if (hit) {
      const take = Number(e.reps) > Number(hit.reps ?? 0);
      stmts.push(db.prepare('UPDATE words SET article_id = COALESCE(article_id, ?) WHERE id = ?').bind(e.article_id, hit.id));
      if (take) stmts.push(cardFrom(e, hit.id));
      report.push({ expr: e.id, base: e.base, word: hit.id, how: 'merge', card: take ? 'expr' : 'word' });
    } else {
      fresh.push({
        lemma: e.base, pos: 'phrase', level: 'B2', level_src: 'mine', lang: 'de', source: 'mine',
        gloss_ko: e.meaning_ko, gloss_status: 'generated', example_de: e.sentence, example_src: e.article_id ? `article:${e.article_id}` : null,
        pinned: 1, article_id: e.article_id,
      });
      report.push({ expr: e.id, base: e.base, how: 'new', card: Number(e.reps) > 0 ? 'expr' : 'word' });
    }
  }
  if (fresh.length) {
    await insertWords(db, fresh);
    const after = await phraseIndex(db);
    for (const r of report.filter((x) => x.how === 'new')) {
      const w = after.get(exprKey(r.base));
      if (!w) continue;
      r.word = w.id;
      const e = rows.find((x) => x.id === r.expr)!;
      if (Number(e.reps) > 0) stmts.push(cardFrom(e, w.id));
    }
  }
  if (stmts.length) await db.batch(stmts);
  return { total: rows.length, merged: report.filter((r) => r.how === 'merge').length, added: report.filter((r) => r.how === 'new').length, items: report };
}
const exprMove: Handler = async ({ env }) => json(await moveExpressions(env.DB));

/** 단어 상세 「기사 속 문장」: 공부 자료 낱말 목록에 이 단어(기본형)가 있는 기사에서 그 꼴이 든 문장, 최근 3개 */
const wordArticles: Handler = async ({ env, params }) => {
  const w = await env.DB.prepare('SELECT lemma, lang FROM words WHERE id = ?').bind(params[0]).first<{ lemma: string; lang: string }>();
  if (!w) throw new HttpError(404, 'no_word');
  if (w.lang !== 'de') return json({ items: [] }); // 기사는 독일어뿐 — 철자가 같은 영어 단어에 엉뚱한 문장을 붙이지 않는다
  const lemma = w.lemma.replace(/^sich\s+/i, '');
  const r = await env.DB.prepare(`SELECT id, day, title, lesson FROM articles WHERE lesson LIKE ? ORDER BY day DESC, id DESC LIMIT 10`)
    .bind(`%"lemma":${JSON.stringify(lemma).replace(/[%_]/g, '')}%`)
    .all<{ id: number; day: string; title: string; lesson: string }>();
  const items: Array<{ article_id: number; day: string; title: string; de: string; ko: string; form: string }> = [];
  for (const row of r.results) {
    const l = parseLesson(row.lesson) as { glossary?: Array<{ form: string; lemma: string }>; sentences?: Array<{ de: string; ko: string }> } | null;
    const forms = (l?.glossary ?? []).filter((g) => g.lemma === lemma).map((g) => g.form);
    const s = (l?.sentences ?? []).find((x) => forms.some((f) => x.de.includes(f)));
    if (s) items.push({ article_id: row.id, day: row.day, title: row.title, de: s.de, ko: s.ko, form: forms.find((f) => s.de.includes(f)) ?? lemma });
    if (items.length >= 3) break;
  }
  return json({ items });
};

// ---------- 관리(작업) ----------

type InArticle = Partial<ArticleRow> & { lesson?: unknown };

/** 작업이 고른 기사 넣기/고치기. 같은 (source, ext_id)면 공부 자료·점수만 바꾼다 */
const adminPut: Handler = async ({ env, req }) => {
  const b = (await req.json().catch(() => null)) as { items?: InArticle[] } | null;
  const items = (b?.items ?? []).filter((x) => x?.source && x?.ext_id && /^https:\/\//.test(String(x?.url ?? '')) && x?.title && x?.day).slice(0, 10);
  if (!items.length) throw bad('no items');
  const now = new Date().toISOString();
  const stmt = env.DB.prepare(
    `INSERT INTO articles(source, ext_id, url, title, category, published_at, day, role, body, words, score, lesson, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (source, ext_id) DO UPDATE SET lesson = excluded.lesson, score = excluded.score, words = excluded.words`,
  );
  await env.DB.batch(items.map((x) => stmt.bind(
    x.source, String(x.ext_id), x.url, String(x.title).slice(0, 300), x.category ?? null, x.published_at ?? now, x.day,
    x.role === 'main' ? 'main' : 'extra', x.body ?? null, Number(x.words) || 0, x.score ?? null,
    x.lesson == null ? null : typeof x.lesson === 'string' ? x.lesson : JSON.stringify(x.lesson), now,
  )));
  return json({ saved: items.length });
};

/** 작업용: 이미 넣은 기사 번호 + 최근 main 분야(겹침 피하기) */
const adminKnown: Handler = async ({ env, url }) => {
  const since = url.searchParams.get('since') ?? '0000-00-00';
  const r = await env.DB.prepare(`SELECT source, ext_id, day, role, category, title FROM articles WHERE day >= ? ORDER BY day DESC, id DESC LIMIT 400`).bind(since).all<{ source: string; ext_id: string; day: string; role: string; category: string | null; title: string }>();
  return json({ items: r.results });
};

/** 본문 지우기(BODY_DAYS 일 지난 것) */
const adminPurge: Handler = async ({ env }) => {
  const before = new Date(Date.now() - BODY_DAYS * 86400_000).toISOString();
  const r = await env.DB.prepare('UPDATE articles SET body = NULL WHERE body IS NOT NULL AND created_at < ?').bind(before).run();
  return json({ purged: r.meta?.changes ?? 0 });
};

export const ARTICLE_ROUTES: Array<[string, RegExp, Handler, boolean?]> = [
  ['GET', /^\/api\/articles\/today$/, today],
  ['POST', /^\/api\/articles\/more$/, more],
  ['GET', /^\/api\/articles$/, list],
  ['GET', /^\/api\/articles\/(\d+)$/, one],
  ['POST', /^\/api\/articles\/(\d+)\/progress$/, progress],
  ['GET', /^\/api\/expressions$/, exprList],
  ['POST', /^\/api\/expressions$/, exprSave],
  ['GET', /^\/api\/expressions\/due$/, exprDue],
  ['DELETE', /^\/api\/expressions\/(\w+)$/, exprNoop],
  ['POST', /^\/api\/expressions\/(\w+)\/grade$/, exprNoop],
  ['GET', /^\/api\/admin\/expressions\/backup$/, exprBackup],
  ['POST', /^\/api\/admin\/expressions\/move$/, exprMove],
  ['GET', /^\/api\/word\/([\w-]+)\/articles$/, wordArticles],
  ['POST', /^\/api\/admin\/articles$/, adminPut],
  ['GET', /^\/api\/admin\/articles\/known$/, adminKnown],
  ['POST', /^\/api\/admin\/articles\/purge$/, adminPurge],
];
