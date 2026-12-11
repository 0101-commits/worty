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
  // 판 4 마무리: 2격 -es, -s 두 꼴 → 빈도 없으면 짧은 꼴, 빈도 있으면 자주 쓰는 꼴, 구어 꼴은 뺌, 짝 아닌 두 꼴은 첫 꼴
  const antrag = { word: 'Antrag', pos: 'noun', forms: [{ form: 'Antrages', tags: ['genitive'] }, { form: 'Antrags', tags: ['genitive'] }, { form: 'Antrages', tags: ['genitive', 'singular'], source: 'declension' }] };
  assert.deepEqual(nounGram(antrag), { k: 'n', gen: 'Antrags' });
  const tag = { word: 'Tag', pos: 'noun', forms: [{ form: 'Tages', tags: ['genitive'] }, { form: 'Tags', tags: ['genitive'] }] };
  assert.equal(nounGram(tag, new Map([['Tages', 900], ['Tags', 40]])).gen, 'Tages');
  assert.equal(nounGram(tag, new Map([['Tages', 5], ['Tags', 5]])).gen, 'Tags');
  assert.equal(gramFor([tag], 'Tag', 'noun', new Map([['Tages', 9]])).gram.gen, 'Tages');
  const bauer = { word: 'Bauer', pos: 'noun', forms: [{ form: 'Bauern', tags: ['genitive', 'standard'] }, { form: 'Bauers', tags: ['genitive', 'informal'] }] };
  assert.equal(nounGram(bauer).gen, 'Bauern');
  const april = { word: 'April', pos: 'noun', forms: [{ form: 'April', tags: ['genitive'] }, { form: 'Aprils', tags: ['genitive'] }] };
  assert.equal(nounGram(april).gen, 'April');
  assert.equal(nounGram({ word: 'X', pos: 'noun', forms: [{ form: 'Xes or Xs', tags: ['genitive'] }] }).gen, 'Xs');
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
  assert.equal(articleWhyText(w, 'der'), '합성어는 마지막 단어를 따라요: der Überschuss');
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

test('과제 11: 활용형으로 찾고 맞은 꼴을 적는다', async () => {
  const { register } = await import('node:module');
  register('data:text/javascript,' + encodeURIComponent(`
export async function resolve(spec, ctx, next) {
  if (spec === 'cloudflare:workers') return { url: 'data:text/javascript,export class DurableObject { constructor(s, e) { this.ctx = s; this.env = e; } }', shortCircuit: true };
  return next(spec, ctx);
}`));
  crypto.subtle.timingSafeEqual ??= (a, b) => Buffer.from(a).equals(Buffer.from(b));
  const { default: worker } = await import('../worker/index.ts');
  const { formTerm } = await import('../shared/search.ts');
  assert.equal(formTerm('nimmt … zu'), 'nimmt zu');
  assert.equal(formTerm('die Pläne'), 'plaene');
  const db = fakeD1();
  addWord(db, { id: 'w0001', lemma: 'zunehmen', pos: 'verb' });
  addWord(db, { id: 'w0002', lemma: 'Plan', pos: 'noun' });
  addWord(db, { id: 'w0003', lemma: 'nehmen', pos: 'verb' });
  await patchWords(db, [{ id: 'w0001', forms: '|nimmt zu|nimmt|nahm zu|nahm|zugenommen|' }, { id: 'w0002', forms: '|planes|pläne|' }]);
  const env = { DB: db, IMG: { get: async () => null }, API_TOKEN: 't', SCHED: { idFromName: () => 'x', get: () => ({ ensure: async () => ({}) }) } };
  const get = async (q) => {
    const res = await worker.fetch(new Request('https://x.test/api/words?q=' + encodeURIComponent(q), { headers: { authorization: 'Bearer t' } }), env, { waitUntil() {} });
    return (await res.json()).items.map((it) => [it.word.lemma, it.form_hit ?? null]);
  };
  assert.deepEqual(await get('nahm'), [['zunehmen', 'nahm']]);
  assert.deepEqual(await get('nimmt … zu'), [['zunehmen', 'nimmt zu']]);
  assert.deepEqual(await get('Pläne'), [['Plan', 'pläne']]);
  assert.deepEqual(await get('Plaene'), [['Plan', 'pläne']]);
  assert.deepEqual((await get('nehmen')).map((x) => x[0]).sort(), ['nehmen', 'zunehmen'], 'zunehmen 은 표제어 일부로 맞음(form_hit 없음)');
  assert.deepEqual(await get('nah'), [], '활용형은 낱말 통째로만');
});

test('과제 10: 넣기 뜻과 설명, 활용형으로 기본형 찾기', async () => {
  const { addRequest, listRequests } = await import('../worker/words.ts');
  const { lookup } = await import('../worker/study.ts');
  const db = fakeD1();
  addWord(db, { id: 'w0001', lemma: 'zunehmen', pos: 'verb' });
  addWord(db, { id: 'w0002', lemma: 'Plan', pos: 'noun', gender: 'der' });
  await patchWords(db, [{ id: 'w0001', gram: verbGram(zunehmen), forms: '|nimmt zu|nimmt|nahm zu|nahm|zugenommen|' }, { id: 'w0002', gram: { k: 'n', gen: 'Plans' }, forms: '|plans|pläne|' }]);
  const nahm = await lookup(db, 'nahm');
  assert.equal(nahm.items[0].lemma, 'zunehmen');
  assert.equal(nahm.items[0].via, 'nahm');
  assert.equal(nahm.items[0].gram.pp, 'zugenommen');
  assert.equal((await lookup(db, 'nimmt … zu')).items[0]?.lemma, 'zunehmen');
  const pl = await lookup(db, 'Pläne');
  assert.equal(pl.items[0].lemma, 'Plan');
  const plan = await lookup(db, 'plan');
  assert.equal(plan.items[0].lemma, 'Plan');
  assert.equal(plan.items[0].via, undefined, '표제어로 맞으면 via 없음');
  await addRequest(db, { text: 'Ermittlung', meaning: '  수사 ', memo: '경찰이 하는 것\r\n\r\n\r\n기사에서' });
  await addRequest(db, { text: 'Ermittlung', memo: '덧붙임' });
  const [r] = await listRequests(db, 'queued', 5);
  assert.equal(r.meaning, '수사');
  assert.equal(r.memo, '덧붙임');
  await assert.rejects(addRequest(db, { text: 'Wort', meaning: '<b>x</b>' }), /bad_text/);
  await assert.rejects(addRequest(db, { text: 'Wort', memo: 'x'.repeat(501) }), /bad_text/);
});

test('shared/gram: 세 기본형 줄, 2격 줄, 현재형 나누기, 바뀐 모음', async () => {
  const { partsLine, genLine, splitForm, changedVowels } = await import('../shared/gram.ts');
  const g = verbGram(zunehmen);
  assert.equal(partsLine(g), 'nimmt zu, nahm zu, hat zugenommen');
  assert.equal(partsLine({ k: 'n', gen: 'Plans' }), null);
  assert.equal(genLine({ k: 'n', gen: 'Plans' }, 'der'), 'des Plans');
  assert.equal(genLine({ k: 'n', gen: 'Entscheidung' }, 'die'), 'der Entscheidung');
  assert.deepEqual(splitForm('nimmt zu', g), { stem: 'nimm', end: 't', sep: 'zu' });
  assert.deepEqual(splitForm('nehmen zu', g), { stem: 'nehm', end: 'en', sep: 'zu' });
  assert.deepEqual(changedVowels('nimm', 'zunehmen', g), [1]);
  assert.deepEqual(changedVowels('nehm', 'zunehmen', g), []);
  assert.equal(partsLine({ k: 'v', p3: 'geht', pret: 'ging', pp: 'gegangen', aux: 's' }), 'geht, ging, ist gegangen');
});

test('과제 13~15: 예문 꼴 보기, 오답 순서, 왜 한 줄, 쓰기 활용형', async () => {
  const { makeQuestion, slotOf, formAt, preferFor, verbRoot, whyLine, writeForm, checkWrite } = await import('../src/practice.ts');
  const g = verbGram(zunehmen);
  const W = (id, lemma, pos, gram, extra = {}) => ({ id, lemma, pos, gender: null, gloss_ko: '뜻' + id, lang: 'de', gram, plural: null, ...extra });
  const zu = W('a', 'zunehmen', 'verb', g, { example_de: 'Ich habe im Urlaub zugenommen.', example_hit: 'zugenommen', example_ko: 'x', level: 'B1', ipa: null, image: false, seq: 1, parts: null, gloss_en: null });
  assert.deepEqual(slotOf(zu, 'zugenommen'), { k: 'pp' });
  assert.equal(slotOf(zu, 'nimmt'), null, '두 조각 동사의 앞 조각은 자리 없음');
  assert.equal(verbRoot('annehmen'), 'nehmen');
  const vg = (p3, pret, pp, extra = {}) => ({ k: 'v', p3, pret, pp, aux: 'h', ...extra });
  const pool = [
    W('b', 'annehmen', 'verb', vg('nimmt an', 'nahm an', 'angenommen', { sep: 'an' })),
    W('c', 'abnehmen', 'verb', vg('nimmt ab', 'nahm ab', 'abgenommen', { sep: 'ab' })),
    W('d', 'verschieben', 'verb', vg('verschiebt', 'verschob', 'verschoben', { insep: 'ver' })),
    W('e', 'beantragen', 'verb', vg('beantragt', 'beantragte', 'beantragt', { insep: 'be' })),
    W('f', 'laufen', 'verb', null),
  ];
  assert.equal(preferFor(zu)(pool[0]), true);
  assert.equal(preferFor(zu)(pool[2]), false);
  const q = makeQuestion('cloze', { word: zu, card: {} }, pool, () => 0.3);
  assert.equal(q.form, true);
  const texts = q.choices.map((c) => c.text).sort();
  assert.ok(texts.includes('zugenommen') && texts.includes('angenommen') && texts.includes('abgenommen'), texts.join());
  const q2 = makeQuestion('cloze', { word: zu, card: {} }, pool.slice(2), () => 0.3);
  assert.equal(q2.form, undefined, '예문 꼴 보기가 모자라면(laufen 문법 없음) 기본형 보기');
  assert.ok(q2.choices.some((c) => c.text === 'zunehmen'));
  assert.equal(formAt(pool[2], { k: 'pp' }), 'verschoben');
  assert.equal(whyLine(zu, 'zugenommen'), 'zugenommen = zunehmen의 과거분사 (nimmt zu, nahm zu, hat zugenommen)');
  assert.equal(whyLine({ lemma: 'Entscheidung', pos: 'noun', gender: 'die', gram: null, plural: null }), '-ung로 끝나는 명사는 대개 die');
  assert.equal(writeForm({ word: zu }, 'nahm zu'), 'nahm zu');
  assert.equal(writeForm({ word: zu }, 'zugenommen'), 'zugenommen');
  assert.equal(writeForm({ word: zu }, 'nehmen'), null);
  assert.equal(checkWrite({ word: zu }, 'zugenommen'), false, '기본형 판정은 그대로');
});

test('검토 반영: gram 은 아는 칸만, gramOk 로 행마다 거름, 재귀 sich 는 앞말 아님', async () => {
  const { gramCell } = await import('../worker/words.ts');
  const { gramOk } = await import('../scripts/words/gram.lib.mjs');
  assert.equal(gramCell({ k: 'v', p3: 'a', pret: 'b', pp: 'c', evil: 'x'.repeat(5000), strong: true }), '{"k":"v","p3":"a","pret":"b","pp":"c","strong":1}');
  assert.equal(gramCell({ k: 'n', gen: null }), '{"k":"n"}');
  assert.equal(gramCell({ k: 'v', p3: 'a', pret: 'b', pp: 'c', sep: 'durcheinander' }).includes('durcheinander'), true);
  assert.equal(gramOk({ k: 'v', p3: 'a', pret: 'b', pp: 'c(x)' }), false);
  assert.equal(gramOk(verbGram(zunehmen)), true);
  const refl = { word: 'bewerben', pos: 'verb', forms: [{ form: 'bewirbt sich', tags: ['present', 'singular', 'third-person'] }, { form: 'bewarb sich', tags: ['past'] }, { form: 'beworben', tags: ['participle', 'past'] }] };
  assert.equal(verbGram(refl).sep, undefined);
});

test('과제 18: 표현도 예문 속 조각을 받는다(최대 6, 표현 자체 관사로 시작 가능), 한 낱말 규칙은 그대로', async () => {
  const { acceptHits, hitsPrompt } = await import('../scripts/words/lib.mjs');
  const list = [
    { id: 'a', lemma: 'auf etwas hinweisen', example_de: 'Die Ministerin wies auf die Risiken hin.' },
    { id: 'b', lemma: 'eine Rolle spielen', example_de: 'Das Geld spielt eine große Rolle.' },
    { id: 'c', lemma: 'geben', example_de: 'Die Mutter gibt.' },
  ];
  const m = acceptHits([{ id: 'a', forms: ['wies', 'auf', 'hin'] }, { id: 'b', forms: ['spielt', 'eine', 'Rolle'] }, { id: 'c', forms: ['Die', 'gibt'] }], list);
  assert.equal(m.get('a'), 'wies|auf|hin');
  assert.equal(m.get('b'), 'spielt|eine|Rolle');
  assert.equal(m.has('c'), false, '한 낱말은 관사로 시작하면 안 받음');
  assert.match(hitsPrompt(list), /multi-word expression/);
});
