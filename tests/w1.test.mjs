// 기획 v8 W1: 예문 속 표제어 낱말(example_hit) — 찾기 규칙으로 못 찾는 꼴(불규칙 · 분리동사)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clozeOf, findAll, findWord, hitSpans } from '../shared/cloze.ts';
import { acceptHits, hitMisses, hitsPrompt } from '../scripts/words/lib.mjs';
import { clozeParts } from '../src/practice.ts';
import { fakeD1, addWord } from './d1.mjs';
import { exampleWords, patchWords, revertChange, listChanges } from '../worker/words.ts';

const DE = 'Ich gebe nicht auf, auch wenn es schwer ist.';

test('findWord: 규칙으로 못 찾으면 hit 의 첫 낱말 · findAll 은 분리동사 두 조각 · 규칙으로 찾으면 hit 안 씀', () => {
  assert.equal(findWord(DE, 'aufgeben'), null);
  assert.deepEqual(findWord(DE, 'aufgeben', 'gebe|auf'), [4, 8]);
  assert.deepEqual(findAll(DE, 'aufgeben', 'gebe|auf').map(([s, e]) => DE.slice(s, e)), ['gebe', 'auf']);
  assert.deepEqual(findAll(DE, 'aufgeben', '-'), []);
  assert.equal(clozeOf('Der Feuerwehrmann hat die Katze gerettet.', 'retten', 'gerettet'), 'Der Feuerwehrmann hat die Katze ＿＿＿.');
  // 규칙으로 찾는 단어는 hit 가 틀려도 규칙대로
  assert.deepEqual(findWord('Wir müssen die Umwelt schützen.', 'Umwelt', 'xyz'), [15, 21]);
  // 예문에 없는 낱말은 건너뜀
  assert.deepEqual(hitSpans(DE, 'nimmt|auf'), [[15, 18]]);
});

test('더 공부하기: 분리동사 빈칸은 앞 조각', () => {
  assert.deepEqual(clozeParts(DE, 'aufgeben', 'gebe|auf'), { before: 'Ich ', hit: 'gebe', after: ' nicht auf, auch wenn es schwer ist.' });
});

test('hits: 규칙으로 못 찾는 것만 묻고, 예문에 정말 있는 낱말만 적음(없으면 -) · 재귀대명사 뺌', () => {
  const list = [
    { id: 'a', lemma: 'aufgeben', example_de: DE },
    { id: 'b', lemma: 'Umwelt', example_de: 'Wir müssen die Umwelt schützen.' },
    { id: 'c', lemma: 'sich irren', example_de: 'Da irrst du dich, der Bus fährt um acht.' },
    { id: 'd', lemma: 'werfen', example_de: 'Wirf mir bitte den Ball zu!' },
  ];
  assert.deepEqual(hitMisses(list).map((w) => w.id), ['a', 'c', 'd']);
  assert.ok(hitsPrompt(hitMisses(list)).includes('"lemma":"aufgeben"'));
  const got = acceptHits(
    [
      { id: 'a', forms: ['gebe', 'auf'] },
      { id: 'c', forms: ['irrst', 'dich'] }, // 재귀대명사는 뺌
      { id: 'd', forms: ['wirft'] }, // 예문에 없음(지어냄) → 안 적음(내일 다시)
      { id: 'zzz', forms: ['x'] },
    ],
    hitMisses(list),
  );
  assert.deepEqual([...got], [['a', 'gebe|auf'], ['c', 'irrst']]);
  const miss = hitMisses(list);
  const one = (forms) => acceptHits([{ id: 'a', forms }], miss).get('a');
  assert.equal(one([]), '-', '「없음」이라고 답했을 때만 -');
  assert.equal(one(['gebe auf']), 'gebe|auf', '한 칸에 두 낱말이면 쪼갬');
  assert.equal(one(['„gebe', 'auf,']), 'gebe|auf', '앞뒤 문장부호 뗌');
  assert.equal(one(['auf', 'gebe']), undefined, '순서 뒤집힘 → 내일 다시');
  assert.equal(one(['gebe', 'nicht auf']), undefined, '딸려 온 nicht → 일부만 받지 않음');
  assert.equal(one(['ich']), undefined, '관사·대명사가 첫 낱말이면 안 받음');
  assert.equal(one(["geht's"]), undefined);
});

test('worker: example_hit 저장 · 형식 검사 · 예문이 바뀌거나 되돌리면 지움 · 후보 목록', async () => {
  const db = fakeD1();
  addWord(db, { id: 'w1', lemma: 'aufgeben', pos: 'verb', example_de: DE, example_ko: '포기 안 해요' });
  addWord(db, { id: 'w2', lemma: 'Umwelt', example_de: 'Wir müssen die Umwelt schützen.' });
  assert.equal((await exampleWords(db)).items.length, 2);
  await patchWords(db, [{ id: 'w1', example_hit: 'gebe|auf' }]);
  const hit = () => db.raw.prepare("SELECT example_hit AS h FROM words WHERE id = 'w1'").get().h;
  assert.equal(hit(), 'gebe|auf');
  assert.deepEqual((await exampleWords(db)).items.map((w) => w.id), ['w2'], '적힌 단어는 후보에서 빠짐');
  assert.deepEqual((await patchWords(db, [{ id: 'w1', example_hit: 'a b' }])).rejected, [{ id: 'w1', error: 'bad example_hit' }]);
  // 조각 수 상한(6)을 넘는 답은 묶음째가 아니라 그 항목만 거절(아래 시험)
  assert.deepEqual((await patchWords(db, [{ id: 'w1', example_hit: 'a|b|c|d|e|f|g' }])).rejected, [{ id: 'w1', error: 'bad example_hit' }]);
  assert.equal(hit(), 'gebe|auf', '거절된 값은 저장 안 함');
  // 검토가 예문을 바꾸면 지움
  await patchWords(db, [{ id: 'w1', example_de: 'Gib nicht auf!', changes: [{ field: 'example_de', old: DE, new: 'Gib nicht auf!', applied: 1 }] }]);
  assert.equal(hit(), null);
  await patchWords(db, [{ id: 'w1', example_hit: 'Gib|auf' }]);
  // 사용자가 예문을 되돌려도 지움
  await revertChange(db, (await listChanges(db, 1))[0].id);
  assert.equal(hit(), null);
});

// 12-07~12-11 words.yml 다섯 번 연속 실패: 수집기(acceptHits)는 표현을 6조각까지 받는데 Worker 저장 검사는 4조각까지라
// 「400 bad example_hit」로 40개 묶음이 통째로 버려졌다. 상한은 shared/cloze.ts 한 곳 — 수집기가 받은 답은 저장도 된다.
test('example_hit 조각 상한: 수집기가 받은 표현 답은 Worker 가 저장함(4 · 5 · 6조각), 7조각은 그 항목만 거절', async () => {
  const { HIT_MAX_PHRASE, HIT_MAX_WORD, hitShapeOk } = await import('../shared/cloze.ts');
  assert.equal(HIT_MAX_WORD, 4);
  assert.equal(HIT_MAX_PHRASE, 6);
  const list = [
    { id: 'p4', lemma: '(put s.th) in a nutshell', example_de: 'Gen Z put it in a nutshell.' },
    { id: 'p5', lemma: 'auf jemanden Rücksicht nehmen', example_de: 'Er nahm auf die Kinder Rücksicht.' },
    { id: 'v2', lemma: 'aufgeben', example_de: DE },
  ];
  const got = acceptHits(
    [
      { id: 'p4', forms: ['put', 'in', 'a', 'nutshell'] },
      { id: 'p5', forms: ['nahm', 'auf', 'die', 'Kinder', 'Rücksicht'] },
      { id: 'v2', forms: ['gebe', 'auf'] },
    ],
    list,
  );
  assert.equal(got.get('p5'), 'nahm|auf|die|Kinder|Rücksicht', '수집기는 표현 5조각을 받음');
  for (const v of got.values()) assert.ok(hitShapeOk(v), `수집기가 받은 ${v} 는 저장 꼴에도 맞음`);
  const db = fakeD1();
  for (const w of list) addWord(db, { id: w.id, lemma: w.lemma, example_de: w.example_de });
  addWord(db, { id: 'p6', lemma: 'x', example_de: 'a b c d e f g' });
  addWord(db, { id: 'p7', lemma: 'y', example_de: 'a b c d e f g' });
  const r = await patchWords(db, [
    ...[...got].map(([id, example_hit]) => ({ id, example_hit })),
    { id: 'p6', example_hit: 'a|b|c|d|e|f' },
    { id: 'p7', example_hit: 'a|b|c|d|e|f|g' },
  ]);
  const hitOf = (id) => db.raw.prepare('SELECT example_hit AS h FROM words WHERE id = ?').get(id).h;
  assert.equal(hitOf('p4'), 'put|in|a|nutshell');
  assert.equal(hitOf('p5'), 'nahm|auf|die|Kinder|Rücksicht');
  assert.equal(hitOf('v2'), 'gebe|auf');
  assert.equal(hitOf('p6'), 'a|b|c|d|e|f', '6조각까지 저장');
  assert.equal(hitOf('p7'), null, '7조각은 저장 안 함');
  assert.equal(r.updated, 4, '거절된 한 항목이 같은 묶음의 다른 항목을 막지 않음');
  assert.deepEqual(r.rejected, [{ id: 'p7', error: 'bad example_hit' }]);
  // 거절이 없으면 응답 꼴은 예전 그대로
  assert.deepEqual(await patchWords(db, [{ id: 'v2', example_hit: 'gebe|auf' }]), { updated: 1, changes: 0 });
});
