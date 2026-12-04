import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDeDesc, deRow, enRow } from '../scripts/import-moca.mjs';

// 예시 단어는 일반 낱말로 지어 쓴다(실제 모카 자료를 저장소에 넣지 않음)
test('모카 독일어 설명: 관사 · 복수 꼴', () => {
  assert.deepEqual(
    [parseDeDesc('Tisch', 'r, die Tische; Esstisch: 식탁'), parseDeDesc('Lampe', 'e, -n'), parseDeDesc('Lehrer', 'r, -'), parseDeDesc('Kind', 's')].map((p) => [p.gender, p.plural]),
    [['der', 'Tische'], ['die', 'Lampen'], ['der', 'Lehrer'], ['das', null]],
  );
  assert.equal(parseDeDesc('Tisch', 'r, die Tische; Esstisch: 식탁').dropped, 'Esstisch: 식탁');
  assert.equal(parseDeDesc('Ruhe', 'Sg.').noun, true);
  assert.equal(parseDeDesc('Gast', 'r, ¨-e').plural, null);
});

test('모카 독일어 한 줄: 품사 어림 · 예문 · 메모', () => {
  assert.equal(deRow({ title: 'abholen', sub_title: '데리러 가다', desc_text: 'holte ab - hat abgeholt' }).row.pos, 'verb');
  assert.equal(deRow({ title: 'gemütlich', sub_title: '아늑한' }).row.pos, 'adj');
  assert.equal(deRow({ title: 'unbekannt', sub_title: '알려지지 않은' }).row.pos, 'adj');
  assert.equal(deRow({ title: 'unterschreiben', sub_title: '서명하다' }).row.pos, 'verb');
  assert.equal(deRow({ title: 'glücklicherweise', sub_title: '다행히' }).row.pos, 'adv');
  assert.equal(deRow({ title: 'ab und zu', sub_title: '가끔', desc_text: 'manchmal' }).row.pos, 'phrase');
  const n = deRow({ title: 'Gast', sub_title: '손님', desc_text: 'r, die Gäste' }).row;
  assert.deepEqual([n.pos, n.gender, n.plural, n.gloss_status, n.lang, n.source, n.pinned], ['noun', 'der', 'Gäste', 'mine', 'de', 'csv', 1]);
  const ex = deRow({ title: 'warten', sub_title: '기다리다', desc_text: 'Ich warte auf den Bus.' }).row;
  assert.equal(ex.example_de, 'Ich warte auf den Bus.');
  assert.deepEqual(deRow({ title: 'sich setzen', sub_title: '앉다' }).keys, ['sich setzen', 'setzen']);
});

test('모카 영어 한 줄: 뜻 · 예문 · 동의어 → gloss_en', () => {
  const r = enRow({ title: 'swift', sub_title: '빠른', desc_text: 'The reply was swift.', pronunciation: 'quick' });
  assert.deepEqual([r.lemma, r.pos, r.lang, r.gloss_ko, r.gloss_en, r.example_de, r.example_src], ['swift', 'other', 'en', '빠른', 'quick', 'The reply was swift.', 'moca']);
  assert.equal(enRow({ title: 'piece of cake', sub_title: '아주 쉬운 일' }).pos, 'phrase');
  const mo = enRow({ title: 'calm', sub_title: '차분한', desc_text: 'Stay calm./@mo/침착해라./@mo/어원' });
  assert.deepEqual([mo.example_de, mo.example_ko], ['Stay calm.', '침착해라.']);
});
