// 프라임 독한/한독 사전 표(프라임 사전 기획 A2·A3, 2026-12-07). 표 모양 = migrations/0019_dict.sql · scripts/db/schema.pg.sql.
// 글은 저장소에 없다 — PC 의 정제본(scripts/dict/refine.py)을 scripts/dict/load.mjs 가 아래 관리 길로 나눠 싣는다.
// 응답에는 수만 싣는다(사전 글을 기록·Actions 에 남기지 않게).
import { isPg, jsonEach } from './db.ts';
import { bad } from './http.ts';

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
