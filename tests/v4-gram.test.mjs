// 판 4 2단계: 문법 칸(gram, forms), 관사 끝말 규칙, 사물 장면(과제 7~9, 22)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeD1, addWord } from './d1.mjs';
import { patchWords } from '../worker/words.ts';
import { ITEM_SELECT, parseGram, rowToItem } from '../worker/deck.ts';
import { articleWhy, articleWhyText, endingRule, guessArticle, lastPart, soleArticle } from '../shared/gender.ts';
import { formsCell, formsOf, gramFor, nounGram, verbGram } from '../scripts/words/gram.lib.mjs';
import { isObjectScene, sceneShapeOk } from '../scripts/scene.mjs';
import { imagePrompt, BORTI } from '../scripts/style.mjs';

// kaikki 항목 꼴(실제 zunehmen 항목에서 줄임)
const zunehmen = {
  word: 'zunehmen',
  pos: 'verb',
  head_templates: [{ args: { 1: 'zu.nehmen<nimmt#nahm,genommen,nähme>' }, expansion: 'zunehmen (class 4 strong, third-person singular present nimmt zu, past tense nahm zu, past participle zugenommen, auxiliary haben)' }],
  forms: [
    { form: 'strong', tags: ['table-tags'] },
    { form: 'nimmt zu', tags: ['present', 'singular', 'third-person'] },
    { form: 'nahm zu', tags: ['past'] },
    { form: 'zugenommen', tags: ['participle', 'past'] },
    { form: 'nähme zu', tags: ['subjunctive-ii'] },
    { form: 'haben', tags: ['auxiliary'] },
    ...[['nehme zu', 'first-person', 'singular'], ['nimmst zu', 'second-person', 'singular'], ['nimmt zu', 'third-person', 'singular'], ['nehmen zu', 'first-person', 'plural'], ['nehmt zu', 'second-person', 'plural'], ['nehmen zu', 'third-person', 'plural']]
      .map(([form, p, n]) => ({ form, source: 'conjugation', tags: ['indicative', 'present', p, n] })),
    { form: 'zunehmend', tags: ['participle', 'present'] },
  ],
};

test('gram.lib: 동사 세 기본형, 조동사, 현재 6칸, 떨어지는 앞말, 강변화', () => {
  const g = verbGram(zunehmen);
  assert.deepEqual(g, { k: 'v', p3: 'nimmt zu', pret: 'nahm zu', pp: 'zugenommen', aux: 'h', pres: ['nehme zu', 'nimmst zu', 'nimmt zu', 'nehmen zu', 'nehmt zu', 'nehmen zu'], sep: 'zu', strong: 1 });
  const forms = formsOf(zunehmen, 'zunehmen');
  assert.ok(forms.includes('nahm') && forms.includes('nahm zu') && forms.includes('zugenommen'));
  assert.ok(!forms.includes('zunehmen') && !forms.includes('nähme zu') && !forms.includes('haben'));
  assert.equal(formsCell(['nahm', 'zugenommen']), '|nahm|zugenommen|');
  assert.equal(formsCell([]), null);
});

test('gram.lib: 안 떨어지는 앞말, 항목이 갈리면 비움, 명사 2격', () => {
  const bekommen = {
    word: 'bekommen', pos: 'verb', head_templates: [{ expansion: 'bekommen (class 4 strong, ...' }],
    forms: [{ form: 'bekommt', tags: ['present', 'singular', 'third-person'] }, { form: 'bekam', tags: ['past'] }, { form: 'bekommen', tags: ['participle', 'past'] }, { form: 'haben', tags: ['auxiliary'] }],
  };
  assert.equal(verbGram(bekommen).insep, 'be');
  assert.equal(verbGram(bekommen).sep, undefined);
  const umA = { word: 'umfahren', pos: 'verb', forms: [{ form: 'fährt um', tags: ['present', 'singular', 'third-person'] }, { form: 'fuhr um', tags: ['past'] }, { form: 'umgefahren', tags: ['participle', 'past'] }] };
  const umB = { word: 'umfahren', pos: 'verb', forms: [{ form: 'umfährt', tags: ['present', 'singular', 'third-person'] }, { form: 'umfuhr', tags: ['past'] }, { form: 'umfahren', tags: ['participle', 'past'] }] };
  assert.equal(gramFor([umA, umB], 'umfahren', 'verb'), null);
  assert.equal(gramFor([umA], 'umfahren', 'verb').gram.sep, 'um');
  const plan = { word: 'Plan', pos: 'noun', forms: [{ form: 'Planes', tags: ['genitive'] }, { form: 'Pläne', tags: ['nominative', 'plural'] }] };
  assert.deepEqual(nounGram(plan), { k: 'n', gen: 'Planes' });
  const r = gramFor([plan], 'Plan', 'noun');
  assert.ok(r.forms.includes('pläne'));
  assert.equal(gramFor([plan], 'Plan', 'adj'), null);
});

test('관사 끝말 규칙: 사전 관사가 먼저, 다르면 예외', () => {
  assert.equal(endingRule('Entscheidung').art, 'die');
  assert.equal(endingRule('Mädchen').art, 'das');
  assert.equal(endingRule('Journalist').art, 'der');
  assert.equal(endingRule('Ursprung'), null);
  assert.equal(endingRule('Aufschwung'), null);
  assert.equal(endingRule('Tor'), null);
  assert.equal(soleArticle('der/das'), null);
  assert.equal(soleArticle('die'), 'die');
  const ok = articleWhy({ lemma: 'Entscheidung', gender: 'die', pos: 'noun' });
  assert.deepEqual(ok, { kind: 'ending', end: 'ung', art: 'die', ok: true });
  assert.equal(articleWhyText(ok, 'die'), '-ung로 끝나는 명사는 대개 die');
  const ex = articleWhy({ lemma: 'Moment', gender: 'der', pos: 'noun' });
  assert.equal(ex.ok, false);
  assert.match(articleWhyText(ex, 'der'), /예외/);
  assert.equal(articleWhy({ lemma: 'Haus', gender: 'das', pos: 'noun' }), null);
  assert.equal(articleWhy({ lemma: 'zunehmen', gender: null, pos: 'verb' }), null);
});

test('합성어 마지막 조각 규칙: 덱 안 관사 먼저, 없으면 끝말', () => {
  const parts = [{ p: 'Leistungs' }, { p: 'bilanz' }, { p: 'überschuss' }];
  assert.equal(lastPart(parts), 'Überschuss');
  assert.equal(lastPart([{ p: 'Haus' }]), null);
  assert.equal(lastPart([{ p: 'Arbeit' }, { p: 's', link: true }, { p: 'zeit' }]), 'Zeit');
  const look = (l) => ({ Überschuss: 'der', Schwung: 'der' })[l] ?? null;
  const w = articleWhy({ lemma: 'Leistungsbilanzüberschuss', gender: 'der', pos: 'noun', parts }, look);
  assert.deepEqual(w, { kind: 'compound', last: 'Überschuss', art: 'der', ok: true });
  assert.equal(articleWhyText(w, 'der'), '합성어는 마지막 조각을 따른다: der Überschuss');
  assert.equal(articleWhy({ lemma: 'Leistungsbilanzüberschuss', gender: 'der', pos: 'noun', parts }), null);
  const auf = articleWhy({ lemma: 'Aufschwung', gender: 'der', pos: 'noun', parts: [{ p: 'Auf' }, { p: 'schwung' }] }, look);
  assert.equal(auf.ok, true);
  const az = articleWhy({ lemma: 'Arbeitszeit', gender: 'die', pos: 'noun', parts: [{ p: 'Arbeit' }, { p: 's', link: true }, { p: 'zeit' }] }, () => null);
  assert.equal(az, null);
  const vb = articleWhy({ lemma: 'Verantwortungsbewusstsein', gender: 'das', pos: 'noun', parts: [{ p: 'Verantwortung' }, { p: 's', link: true }, { p: 'bewusstsein' }] }, () => 'das');
  assert.equal(vb.ok, true);
  assert.equal(guessArticle('Staatsanwaltschaft'), 'die');
  assert.equal(guessArticle('Staatsanwaltschaft', 'der'), 'der');
});

test('patchWords: gram, forms 저장과 검사, 덱 항목에 gram 이 실린다', async () => {
  const db = fakeD1();
  addWord(db, { id: 'w0001', lemma: 'zunehmen', pos: 'verb' });
  const g = verbGram(zunehmen);
  await patchWords(db, [{ id: 'w0001', gram: g, forms: '|nimmt zu|nahm|zugenommen|' }]);
  const row = await db.prepare(`SELECT ${ITEM_SELECT}, w.forms FROM words w LEFT JOIN cards c ON c.word_id = w.id WHERE w.id = ?`).bind('w0001').first();
  assert.equal(row.forms, '|nimmt zu|nahm|zugenommen|');
  assert.deepEqual(rowToItem(row).word.gram, g);
  await assert.rejects(patchWords(db, [{ id: 'w0001', gram: { k: 'v', p3: '<b>', pret: 'x', pp: 'y' } }]), /bad gram/);
  await assert.rejects(patchWords(db, [{ id: 'w0001', gram: { k: 'x' } }]), /bad gram/);
  await assert.rejects(patchWords(db, [{ id: 'w0001', forms: 'nahm' }]), /bad forms/);
  await assert.rejects(patchWords(db, [{ id: 'w0001', forms: '|NAHM|' }]), /bad forms/);
  await patchWords(db, [{ id: 'w0001', gram: null, forms: null }]);
  const r2 = await db.prepare(`SELECT ${ITEM_SELECT} FROM words w LEFT JOIN cards c ON c.word_id = w.id WHERE w.id = ?`).bind('w0001').first();
  assert.equal(rowToItem(r2).word.gram, null);
  assert.equal(parseGram('{"k":"v"}'), null);
  assert.equal(parseGram('not json'), null);
  assert.deepEqual(parseGram('{"k":"n","gen":"Planes"}'), { k: 'n', gen: 'Planes' });
});

test('과제 22: 사물 장면은 보르티 없이, 참고 그림은 그림체만', () => {
  const s = 'Object: a big balance scale; the left pan holds a pile of export boxes, higher than the import side.';
  assert.equal(isObjectScene(s), true);
  assert.equal(isObjectScene('[pin] Object: coins'), true);
  assert.equal(isObjectScene('Borti holds a box.'), false);
  assert.equal(sceneShapeOk(s), true);
  const p = imagePrompt(s, true);
  assert.ok(!p.includes(BORTI), 'BORTI 설명이 빠진다');
  assert.match(p, /do NOT draw the puppy/);
  assert.match(p, /No animals, no people/);
  assert.ok(!/Object\s*:/i.test(p), '「Object:」 머리말은 지운다');
  assert.ok(imagePrompt('Borti holds a box.', true).includes(BORTI));
});

test('색인 v4: facts.gm 에 문법, 새 단어 넣기가 gram 과 forms 를 싣는다', async () => {
  const { buildIndex, INDEX_VERSION } = await import('../scripts/words/sources.mjs');
  const { gramOfFacts } = await import('../scripts/words/gram.lib.mjs');
  const { insertWords } = await import('../worker/words.ts');
  assert.equal(INDEX_VERSION, 4);
  const plan = { word: 'Plan', pos: 'noun', senses: [{ tags: ['masculine'], glosses: ['plan'] }], forms: [{ form: 'Planes', tags: ['genitive'] }, { form: 'Pläne', tags: ['plural'] }] };
  async function* lines() {
    yield JSON.stringify(zunehmen);
    yield JSON.stringify(plan);
  }
  const ix = await buildIndex({ kaikkiLines: lines(), daflexText: '"word"\t"tag"\n', leipzigText: '1\tnimmt\t9\n2\tPlan\t9\n3\tzunehmen\t9\n', deckKeys: ['zunehmen|verb'], month: '2026-12' });
  assert.equal(ix.facts['zunehmen|verb'].gm.p3, 'nimmt zu');
  assert.deepEqual(ix.facts['Plan|noun'].gm, { k: 'n', gen: 'Planes' });
  const v = gramOfFacts(ix.facts['zunehmen|verb'], 'verb');
  assert.equal(v.gram.pp, 'zugenommen');
  assert.ok(v.forms.includes('|nahm|'));
  const n = gramOfFacts(ix.facts['Plan|noun'], 'noun');
  assert.equal(n.forms, '|planes|pläne|');
  assert.deepEqual(gramOfFacts(ix.facts['Plan|noun'], 'verb'), {});
  assert.deepEqual(gramOfFacts(undefined, 'verb'), {});
  const db = fakeD1();
  addWord(db, { id: 'w0001', lemma: 'Haus', pos: 'noun' });
  await insertWords(db, [{ lemma: 'Plan', pos: 'noun', level: 'B1', level_src: 'news', ...n }]);
  const row = await db.prepare("SELECT gram, forms FROM words WHERE lemma = 'Plan'").first();
  assert.equal(row.forms, '|planes|pläne|');
  assert.deepEqual(JSON.parse(row.gram), { k: 'n', gen: 'Planes' });
  await assert.rejects(insertWords(db, [{ lemma: 'X', pos: 'noun', level: 'B1', level_src: 'news', forms: 'bad' }]), /bad forms/);
});
