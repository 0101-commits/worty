// 프라임 사전 표(worker/dict.ts) — 싣기 · 다시 싣기 · 수 세기 · 단어 짝을 D1 흉내와 PGlite 에 똑같이 돌린다.
// 사전 글은 쓰지 않는다: 아래 줄은 모두 지어낸 값이다.
// 유출 검사: 저장소에 올라가는 글 파일에 사전 기호가 없어야 한다(사전 글은 PC 정제본에만).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { PGlite } from '@electric-sql/pglite';
import { fakeD1, addWord } from './d1.mjs';
import { createPgDb } from '../worker/db.ts';
import { dictUpsert, dictStatus, dictLink, dictClear, dictTable, DICT_TABLES } from '../worker/dict.ts';

const SCHEMA = readFileSync(new URL('../scripts/db/schema.pg.sql', import.meta.url), 'utf8');
const PARSERS = { 20: Number, 1700: Number };

async function pgDb() {
  const pg = new PGlite();
  await pg.exec(SCHEMA);
  const wrap = (q) => async (text, params) => {
    const r = await q.query(text, params, { parsers: PARSERS });
    return Object.assign(r.rows, { count: r.affectedRows ?? 0 });
  };
  return createPgDb({ exec: wrap(pg), begin: (fn) => pg.transaction((tx) => fn(wrap(tx))) }, {});
}

const ENTRY = [
  [1, 'Testwort', 'testwort', 'Tẹst·wort', null, 'noun', 'noun', 'das', 'Testwörter', '-(e)s, Testwörter', '/ˈtɛstvɔʁt/', 2, null, 0, null],
  [2, 'probieren', 'probieren', 'pro·bi̱e̱·ren', 1, 'verb', 'verb', null, null, null, null, 1, null, 0, 'h'],
  [3, 'Probe', 'probe', 'Pro̱·be', null, 'noun', 'noun', 'die', 'Proben', '-n', null, 0, 1, 0, null],
];
const SENSE = [
  [1, 0, 0, 'n.', '1', null, '시험', null, '시험 낱말', null],
  [1, 1, 0, 'n.', '2', null, null, '복수로', '', null],
  [2, 0, 0, 't.', null, '4격과 함께', null, null, '해 보다', null],
];
const EXAMPLE = [[1, 0, 0, null, 'Das ist ein Testwort.', '이것은 시험 낱말이다', 1]];
const KO = [[10, '시험', '試驗', '표제어', 'Probe f. -n']];
const FORM = [['testworter', 1, 'pl']];

for (const [name, make] of [['d1', async () => fakeD1()], ['pg', pgDb]]) {
  test(`dict 싣기 · 다시 싣기 · 수 (${name})`, async () => {
    const db = await make();
    await dictUpsert(db, 'dict_entry', ENTRY);
    await dictUpsert(db, 'dict_sense', SENSE);
    await dictUpsert(db, 'dict_example', EXAMPLE);
    await dictUpsert(db, 'dict_ko', KO);
    await dictUpsert(db, 'dict_form', FORM);
    // 같은 줄을 한 번 더(이어 싣기) + 한 칸 바꿔서 → 줄 수 그대로, 값은 새 것
    await dictUpsert(db, 'dict_entry', ENTRY.map((r) => (r[0] === 2 ? r.map((v, i) => (i === 11 ? 3 : v)) : r)));
    await dictUpsert(db, 'dict_form', FORM);
    const st = await dictStatus(db);
    assert.deepEqual(st.dict_entry, { rows: 3, chars: 'Testwort'.length + 'probieren'.length + 'Probe'.length });
    assert.equal(st.dict_sense.rows, 3);
    assert.equal(st.dict_sense.chars, '시험 낱말'.length + '해 보다'.length);
    assert.equal(st.dict_example.rows, 1);
    assert.equal(st.dict_ko.rows, 1);
    assert.equal(st.dict_form.rows, 1);
    assert.equal((await db.prepare('SELECT star FROM dict_entry WHERE id = ?').bind(2).first()).star, 3);
    assert.equal((await db.prepare('SELECT sentence FROM dict_example WHERE entry_id = 1').first()).sentence, 1);
    await dictClear(db, 'dict_form');
    assert.equal((await dictStatus(db)).dict_form.rows, 0);
  });

  test(`dict 짝 쓰기 — 고침 기록 없음 (${name})`, async () => {
    const db = await make();
    if (name === 'd1') {
      addWord(db, { id: 'a1', lemma: 'Testwort', seq: 1 });
      addWord(db, { id: 'a2', lemma: 'probieren', pos: 'verb', seq: 2 });
    } else {
      for (const [id, lemma, pos, seq] of [['a1', 'Testwort', 'noun', 1], ['a2', 'probieren', 'verb', 2]])
        await db
          .prepare(`INSERT INTO words(id, lemma, pos, level, level_src, gloss_status, seq) VALUES (?, ?, ?, 'B1', 'goethe', 'generated', ?)`)
          .bind(id, lemma, pos, seq)
          .run();
    }
    const out = await dictLink(db, [['a1', 1], ['a2', 2], ['nope', 3]]);
    assert.equal(out.linked, 2);
    await dictLink(db, [['a2', null]]);
    const rows = (await db.prepare('SELECT id, dict_id FROM words ORDER BY id').all()).results;
    assert.deepEqual(rows.map((r) => [r.id, r.dict_id]), [['a1', 1], ['a2', null]]);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM word_changes').first()).n, 0);
    assert.equal((await dictStatus(db)).words_linked.rows, 1);
  });
}

test('dict 잘못된 요청은 400', async () => {
  const db = fakeD1();
  assert.throws(() => dictTable('words'), /bad_table/);
  await assert.rejects(dictUpsert(db, 'dict_entry', []), /no_rows/);
  await assert.rejects(dictUpsert(db, 'dict_entry', [[1, 'x']]), /bad_row/);
  await assert.rejects(dictUpsert(db, 'dict_form', Array(1001).fill(['a', 1, 'pl'])), /too_many_rows/);
  await assert.rejects(dictLink(db, [[1, 2]]), /bad_item/);
  assert.deepEqual(Object.keys(DICT_TABLES), ['dict_entry', 'dict_sense', 'dict_example', 'dict_ko', 'dict_form']);
});

test('저장소 글 파일에 사전 기호가 없다(사전 글 유출 검사)', () => {
  const marks = [0x2e28, 0x2e29, 0x2985, 0x2986, 0x3018, 0x3019, 0x00b6, 0x21c0].map((c) => String.fromCodePoint(c));
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: new URL('..', import.meta.url), encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && !/\.(png|jpe?g|webp|gif|ico|woff2?|ttf|otf|gz|zip|pdf|mp3|wav|sqlite|db)$/i.test(f));
  const hits = [];
  for (const f of files) {
    let s;
    try {
      s = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    } catch {
      continue;
    }
    const m = marks.find((c) => s.includes(c));
    if (m) hits.push(`${f} (U+${m.codePointAt(0).toString(16)})`);
  }
  assert.deepEqual(hits, []);
});
