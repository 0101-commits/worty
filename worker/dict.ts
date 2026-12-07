// 프라임 독한/한독 사전 표(프라임 사전 기획 A2·A3, 2026-12-07). 표 모양 = migrations/0019_dict.sql · scripts/db/schema.pg.sql.
// 글은 저장소에 없다 — PC 의 정제본(scripts/dict/refine.py)을 scripts/dict/load.mjs 가 아래 관리 길로 나눠 싣는다.
// 응답에는 수만 싣는다(사전 글을 기록·Actions 에 남기지 않게).
import { isPg, jsonEach } from './db.ts';
import { bad } from './http.ts';
import type { DictEntry, DictHit, DictKoEntry, DictKoHit, DictSearchResponse, DictWordResponse } from '../shared/api.ts';

/** 표마다 칸(싣는 차례)과 기본 키 */
export const DICT_TABLES = {
  dict_entry: {
    cols: ['id', 'lemma', 'fold', 'head', 'homonym', 'pos', 'pos_all', 'gender', 'plural', 'decl', 'ipa', 'star', 'parent_id', 'strong', 'aux'],
    pk: ['id'],
    sum: 'lemma',
  },
  dict_sense: {
    cols: ['entry_id', 'seq', 'grp', 'pos_label', 'no', 'frame', 'domain', 'note', 'gloss', 'see'],
    pk: ['entry_id', 'seq'],
    sum: 'gloss',
  },
  dict_example: { cols: ['entry_id', 'seq', 'sense_seq', 'label', 'de', 'ko', 'sentence'], pk: ['entry_id', 'seq'], sum: 'de' },
  dict_ko: { cols: ['id', 'head', 'hanja', 'kind', 'body'], pk: ['id'], sum: 'body' },
  dict_form: { cols: ['form', 'entry_id', 'kind'], pk: ['form', 'entry_id', 'kind'], sum: 'form' },
} as const;
export type DictTable = keyof typeof DICT_TABLES;

const MAX_ROWS = 1000;

export function dictTable(name: string): DictTable {
  if (!Object.hasOwn(DICT_TABLES, name)) throw bad('bad_table');
  return name as DictTable;
}

/** 줄 묶음 하나를 기본 키로 덮어 싣는다(몇 번 보내도 같다). rows = 칸 차례의 값 배열들 */
export async function dictUpsert(db: D1Database, table: DictTable, rows: unknown): Promise<{ table: string; rows: number }> {
  const { cols, pk } = DICT_TABLES[table];
  if (!Array.isArray(rows) || rows.length === 0) throw bad('no_rows');
  if (rows.length > MAX_ROWS) throw bad('too_many_rows');
  const objs = rows.map((r) => {
    if (!Array.isArray(r) || r.length !== cols.length) throw bad('bad_row');
    return Object.fromEntries(cols.map((c, i) => [c, r[i] ?? null]));
  });
  const list = cols.join(', ');
  const set = cols.filter((c) => !(pk as readonly string[]).includes(c)).map((c) => `${c} = excluded.${c}`).join(', ');
  const conflict = `ON CONFLICT (${pk.join(', ')}) DO ${set ? `UPDATE SET ${set}` : 'NOTHING'}`;
  const sql = isPg(db)
    ? `INSERT INTO ${table} (${list}) SELECT ${list} FROM json_populate_recordset(NULL::${table}, CAST(CAST(? AS TEXT) AS json)) ${conflict}`
    : `INSERT INTO ${table} (${list}) SELECT ${cols.map((c) => `json_extract(j.value, '$.${c}')`).join(', ')} FROM ${jsonEach(db, 'j')} WHERE true ${conflict}`;
  await db.prepare(sql).bind(JSON.stringify(objs)).run();
  return { table, rows: objs.length };
}

/** 표 하나 비우기(정제 규칙을 바꿔 다시 실을 때) */
export async function dictClear(db: D1Database, table: DictTable): Promise<{ table: string; cleared: true }> {
  await db.prepare(`DELETE FROM ${table}`).run();
  return { table, cleared: true };
}

/** 표마다 줄 수와 대표 칸 글자 수 합(PC 정제본과 맞춰 보는 값). 글은 내보내지 않는다 */
export async function dictStatus(db: D1Database): Promise<Record<string, { rows: number; chars: number }>> {
  const out: Record<string, { rows: number; chars: number }> = {};
  for (const [t, { sum }] of Object.entries(DICT_TABLES)) {
    const r = await db.prepare(`SELECT count(*) AS n, coalesce(sum(length(${sum})), 0) AS c FROM ${t}`).first<{ n: number; c: number }>();
    out[t] = { rows: Number(r?.n ?? 0), chars: Number(r?.c ?? 0) };
  }
  const w = await db.prepare(`SELECT count(*) AS n FROM words WHERE dict_id IS NOT NULL`).first<{ n: number }>();
  out.words_linked = { rows: Number(w?.n ?? 0), chars: 0 };
  return out;
}

/** 단어 ↔ 사전 짝 쓰기(A3). items = [[word_id, dict_id | null], …]. 고침 기록(word_changes)은 남기지 않는다 — 단어 칸이 아니라 짝 표라서 */
export async function dictLink(db: D1Database, items: unknown): Promise<{ linked: number }> {
  if (!Array.isArray(items) || items.length === 0) throw bad('no_items');
  if (items.length > MAX_ROWS) throw bad('too_many_items');
  const objs = items.map((x) => {
    if (!Array.isArray(x) || typeof x[0] !== 'string' || !(x[1] === null || Number.isInteger(x[1]))) throw bad('bad_item');
    return { w: x[0], d: x[1] };
  });
  const sql = isPg(db)
    ? `UPDATE words SET dict_id = CAST(j.value->>'d' AS BIGINT)
         FROM json_array_elements(CAST(CAST(? AS TEXT) AS json)) j(value) WHERE words.id = j.value->>'w'`
    : `UPDATE words SET dict_id = (SELECT json_extract(j.value, '$.d') FROM json_each(?1) j WHERE json_extract(j.value, '$.w') = words.id)
         WHERE id IN (SELECT json_extract(j.value, '$.w') FROM json_each(?1) j)`;
  const r = await db.prepare(sql).bind(JSON.stringify(objs)).run();
  return { linked: Number(r.meta?.changes ?? 0) };
}

// ---------- 읽기(B1 상세 사전 칸 · B2 찾기). 사전 표가 비어 있어도(d1 되돌리기 길) 빈 결과 ----------

/** 찾기 열쇠 — scripts/dict/refine.py fold 와 같은 규칙(소문자, 결합 부호 · 움라우트 풀기, ß → ss, 분철점 빼기) */
export const dictFold = (s: string) =>
  s.normalize('NFC').replace(/[·‖|]/g, '').trim().toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');

const MAX_EX_PER_SENSE = 6;
const MAX_SUBS = 40;

/** 표제어 여럿을 한 번에(뜻 · 예문 · 하위 표제어 · 본 표제어 이름) */
export async function dictEntries(db: D1Database, ids: number[]): Promise<DictEntry[]> {
  if (!ids.length) return [];
  const list = JSON.stringify(ids);
  const inIds = `IN (SELECT CAST(j.value AS BIGINT) FROM ${jsonEach(db, 'j')})`;
  const [ents, senses, exs, subs] = await db.batch([
    db.prepare(`SELECT e.*, p.lemma AS parent_lemma FROM dict_entry e LEFT JOIN dict_entry p ON p.id = e.parent_id WHERE e.id ${inIds}`).bind(list),
    db.prepare(`SELECT entry_id, seq, grp, pos_label, no, frame, domain, note, gloss, see FROM dict_sense WHERE entry_id ${inIds} ORDER BY entry_id, seq`).bind(list),
    db.prepare(`SELECT entry_id, sense_seq, de, ko FROM dict_example WHERE entry_id ${inIds} ORDER BY entry_id, seq`).bind(list),
    db
      .prepare(
        `SELECT e.parent_id, e.id, e.lemma, (SELECT s.gloss FROM dict_sense s WHERE s.entry_id = e.id AND s.gloss <> '' ORDER BY s.seq LIMIT 1) AS gloss
         FROM dict_entry e WHERE e.parent_id ${inIds} ORDER BY e.parent_id, e.id`,
      )
      .bind(list),
  ]);
  type Row = Record<string, unknown>;
  const byId = new Map<number, DictEntry>();
  for (const r of ents.results as Row[]) {
    byId.set(Number(r.id), {
      id: Number(r.id), lemma: String(r.lemma), head: String(r.head), homonym: r.homonym == null ? null : Number(r.homonym),
      pos: (r.pos as string) ?? null, pos_all: (r.pos_all as string) ?? null, gender: (r.gender as string) ?? null,
      plural: (r.plural as string) ?? null, decl: (r.decl as string) ?? null, ipa: (r.ipa as string) ?? null,
      star: Number(r.star ?? 0), strong: Number(r.strong ?? 0), aux: (r.aux as string) ?? null,
      parent: r.parent_id == null ? null : { id: Number(r.parent_id), lemma: String(r.parent_lemma ?? '') },
      senses: [], subs: [],
    });
  }
  for (const s of senses.results as Row[]) {
    byId.get(Number(s.entry_id))?.senses.push({
      seq: Number(s.seq), grp: Number(s.grp), pos_label: (s.pos_label as string) ?? null, no: (s.no as string) ?? null,
      frame: (s.frame as string) ?? null, domain: (s.domain as string) ?? null, note: (s.note as string) ?? null,
      gloss: String(s.gloss ?? ''), see: (s.see as string) ?? null, examples: [],
    });
  }
  for (const x of exs.results as Row[]) {
    const sense = byId.get(Number(x.entry_id))?.senses.find((s) => s.seq === Number(x.sense_seq));
    if (sense && sense.examples.length < MAX_EX_PER_SENSE) sense.examples.push({ de: String(x.de), ko: String(x.ko) });
  }
  for (const s of subs.results as Row[]) {
    const e = byId.get(Number(s.parent_id));
    if (e && e.subs.length < MAX_SUBS) e.subs.push({ id: Number(s.id), lemma: String(s.lemma), gloss: (s.gloss as string) ?? null });
  }
  return ids.map((id) => byId.get(id)).filter((e): e is DictEntry => !!e);
}

const HIT_COLS = `e.id, e.lemma, e.homonym, e.pos, e.gender, e.star, e.parent_id,
  (SELECT s.gloss FROM dict_sense s WHERE s.entry_id = e.id AND s.gloss <> '' ORDER BY s.seq LIMIT 1) AS gloss`;
const toHit = (r: Record<string, unknown>, via?: string): DictHit => ({
  id: Number(r.id), lemma: String(r.lemma), homonym: r.homonym == null ? null : Number(r.homonym), pos: (r.pos as string) ?? null,
  gender: (r.gender as string) ?? null, star: Number(r.star ?? 0), sub: r.parent_id != null, gloss: (r.gloss as string) ?? null,
  ...(via ? { via } : {}),
});

/** 독일어 찾기: 접힌 꼴 같음 → 앞부분 같음 → 다른 꼴(복수 · 과거형 · 옛 철자). 한국어면 한독 표제어 */
export async function dictSearch(db: D1Database, q: string, limit = 20): Promise<DictSearchResponse> {
  const text = q.normalize('NFC').trim().slice(0, 60);
  if (!text) return { de: [], ko: [] };
  if (/[가-힣]/.test(text)) {
    const word = text.replace(/[%_\\]/g, '');
    const rows = await db
      .prepare(`SELECT id, head, hanja, kind, body FROM dict_ko WHERE head = ? OR head LIKE ? ORDER BY (head = ?) DESC, length(head), head, id LIMIT ?`)
      .bind(word, word + '%', word, limit)
      .all<Record<string, unknown>>();
    const ko: DictKoHit[] = rows.results.map((r) => ({
      id: Number(r.id), head: String(r.head), hanja: (r.hanja as string) ?? null, kind: (r.kind as string) ?? null,
      lines: String(r.body ?? '').split('\n').filter(Boolean).slice(0, 2),
    }));
    return { de: [], ko };
  }
  const f = dictFold(text.replace(/^(der|die|das)\s+/i, '')).replace(/[^a-z0-9 -]/g, '');
  if (!f) return { de: [], ko: [] };
  const [direct, forms] = await db.batch([
    db
      .prepare(
        `SELECT ${HIT_COLS} FROM dict_entry e WHERE e.fold = ? OR e.fold LIKE ?
         ORDER BY (e.fold = ?) DESC, (e.parent_id IS NOT NULL), e.star DESC, length(e.fold), e.fold, e.id LIMIT ?`,
      )
      .bind(f, f + '%', f, limit),
    db.prepare(`SELECT f.kind AS via, ${HIT_COLS} FROM dict_form f JOIN dict_entry e ON e.id = f.entry_id WHERE f.form = ? ORDER BY e.id LIMIT 10`).bind(f),
  ]);
  const seen = new Set<number>();
  const de: DictHit[] = [];
  const rowsD = direct.results as Record<string, unknown>[];
  const exact = rowsD.filter((r) => dictFold(String(r.lemma)) === f);
  for (const r of exact) (seen.add(Number(r.id)), de.push(toHit(r)));
  for (const r of forms.results as Record<string, unknown>[]) if (!seen.has(Number(r.id))) (seen.add(Number(r.id)), de.push(toHit(r, String(r.via))));
  for (const r of rowsD) if (!seen.has(Number(r.id))) (seen.add(Number(r.id)), de.push(toHit(r)));
  return { de: de.slice(0, limit), ko: [] };
}

/** 단어 상세의 사전 칸: 짝(dict_id) + 같은 표제어 · 같은 품사의 다른 동형어. 짝이 없으면 후보 */
export async function dictForWord(db: D1Database, wordId: string): Promise<DictWordResponse> {
  const w = await db.prepare('SELECT lemma, pos, dict_id FROM words WHERE id = ?').bind(wordId).first<{ lemma: string; pos: string; dict_id: number | null }>();
  if (!w) return { linked: false, entries: [], candidates: [] };
  if (w.dict_id != null) {
    const sib = await db
      .prepare('SELECT id, pos_all FROM dict_entry WHERE lemma = ? AND parent_id IS NULL AND id <> ? ORDER BY homonym, id LIMIT 5')
      .bind(w.lemma, w.dict_id)
      .all<{ id: number; pos_all: string | null }>();
    const ids = [Number(w.dict_id), ...sib.results.filter((r) => String(r.pos_all ?? '').split(',').includes(w.pos)).map((r) => Number(r.id))];
    return { linked: true, entries: await dictEntries(db, ids), candidates: [] };
  }
  if (w.pos === 'phrase') return { linked: false, entries: [], candidates: [] };
  return { linked: false, entries: [], candidates: (await dictSearch(db, w.lemma, 6)).de };
}

/** 사용자가 고른 사전 표제어로 단어 짝 잇기(확인 대기 처리). null = 짝 끊기 */
export async function dictLinkWord(db: D1Database, wordId: string, dictId: unknown): Promise<{ ok: true }> {
  if (!(dictId === null || Number.isInteger(dictId))) throw bad('bad_dict_id');
  if (dictId !== null && !(await db.prepare('SELECT id FROM dict_entry WHERE id = ?').bind(dictId).first())) throw bad('no_dict_entry');
  const r = await db.prepare('UPDATE words SET dict_id = ? WHERE id = ?').bind(dictId, wordId).run();
  if (!Number(r.meta?.changes ?? 0)) throw bad('no_word');
  return { ok: true };
}

export async function dictKo(db: D1Database, id: number): Promise<DictKoEntry | null> {
  const r = await db.prepare('SELECT id, head, hanja, kind, body FROM dict_ko WHERE id = ?').bind(id).first<Record<string, unknown>>();
  return r ? { id: Number(r.id), head: String(r.head), hanja: (r.hanja as string) ?? null, kind: (r.kind as string) ?? null, body: String(r.body) } : null;
}
