// 최종 검토에서 미뤄 둔 사소한 문제 12건(2026-10-15) — 순수 함수 쪽 시험
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fromShare } from '../src/share.ts';
import { serverErrorText } from '../src/errors.ts';
import { REQ_TEXT } from '../shared/request.ts';
import { buildIndex } from '../scripts/words/sources.mjs';
import { newsItems, newsProblems } from '../scripts/words/lib.mjs';

test('공유하기: 주소와 같이 온 글은 3낱말 이하만 단어 칸으로, 둘레 따옴표는 뗀다', () => {
  const q = (o) => new URLSearchParams(o);
  assert.deepEqual(fromShare(q({ text: 'Polizei ermittelt in Hamburg', url: 'https://www.ndr.de/a' })), { word: '', url: 'https://www.ndr.de/a' });
  assert.deepEqual(fromShare(q({ text: '„Ermittlung“', url: 'https://www.dw.com/de/x' })), { word: 'Ermittlung', url: 'https://www.dw.com/de/x' });
  assert.deepEqual(fromShare(q({ text: 'die Daumen drücken https://x.de/a' })), { word: 'die Daumen drücken', url: 'https://x.de/a' });
  // 주소 없이 온 글은 예전처럼(단어 꼴이면 그대로)
  assert.deepEqual(fromShare(q({ text: 'Polizei ermittelt in Hamburg' })), { word: 'Polizei ermittelt in Hamburg', url: '' });
});

test('서버 오류 문구: 알려진 코드는 우리말, 모르는 코드는 상태 번호 + 코드', () => {
  assert.equal(serverErrorText(409, 'changed_since'), '그 뒤에 카드가 또 바뀌어서 되돌릴 수 없어요.');
  assert.equal(serverErrorText(409, 'not_revertible'), '되돌릴 수 없는 항목이에요.');
  assert.equal(serverErrorText(400, 'bad_text'), '글자로 된 단어 하나(60자 이내)만 넣어 주세요.');
  assert.equal(serverErrorText(400, 'bad_url'), '링크는 https://로 시작하는 주소만 넣을 수 있어요.');
  assert.equal(serverErrorText(500, 'internal'), '서버 오류 500 · internal');
  assert.equal(serverErrorText(502), '서버 오류 502');
});

test('단어 넣기 규칙: 「tagesschau.de」 같은 주소 꼴은 안 됨, 「z. B.」·「usw.」는 됨', () => {
  for (const ok of ['Ermittlung', 'z. B.', 'usw.', 'die Daumen drücken', "Kopf-an-Kopf-Rennen"]) assert.ok(REQ_TEXT.test(ok), ok);
  for (const no of ['tagesschau.de', 'www.dw.com', 'ndr.de/a']) assert.equal(REQ_TEXT.test(no), false, no);
});

test('색인: 동음 표제어의 복수형이 서로 다르면 「모름」(Bank: Banken / Bänke)', async () => {
  const kaikki = [
    { word: 'Bank', pos: 'noun', forms: [{ form: 'Banken', tags: ['plural'] }], senses: [{ glosses: ['bank (money)'], tags: ['feminine'] }] },
    { word: 'Bank', pos: 'noun', forms: [{ form: 'Bänke', tags: ['plural'] }], senses: [{ glosses: ['bench'], tags: ['feminine'] }] },
    { word: 'Haus', pos: 'noun', forms: [{ form: 'Häuser', tags: ['plural'] }], senses: [{ glosses: ['house'], tags: ['neuter'] }] },
    { word: 'Haus', pos: 'noun', forms: [{ form: 'Häuser', tags: ['plural'] }], senses: [{ glosses: ['household'], tags: ['neuter'] }] },
  ].map((o) => JSON.stringify(o));
  const ix = await buildIndex({ kaikkiLines: kaikki, daflexText: '"word"\t"tag"\n', leipzigText: '1\tBank\t9\n2\tHaus\t9\n', month: '2026-10' });
  assert.deepEqual(ix.facts['Bank|noun'], { g: ['die'], en: 'bank (money)' }, '복수 칸 없음 = 모름');
  assert.deepEqual(ix.facts['Haus|noun'], { g: ['das'], pl: 'Häuser', en: 'house' });
});

test('뉴스 받기: 두 곳 다 실패면 오류로(알림), 한 곳만 실패면 오류 아님', () => {
  assert.deepEqual(newsProblems({ tagesschau: 452, ndr: 12 }), []);
  assert.deepEqual(newsProblems({ tagesschau: '실패 503', ndr: 12 }), []);
  assert.deepEqual(newsProblems({ tagesschau: '실패 503', ndr: '실패 timeout' }), ['뉴스 못 받음 — tagesschau 실패 503 · ndr 실패 timeout']);
  assert.deepEqual(newsProblems({ tagesschau: 0, ndr: 0 }), ['뉴스 못 받음 — tagesschau 0 · ndr 0']);
});

test('뉴스 수 보내기: 서버가 안 받는 열쇠(60자 넘는 기본형 등)는 미리 뺀다', () => {
  const counts = new Map([
    ['Vorfall|noun', { n: 2, url: 'https://a' }],
    [`${'X'.repeat(61)}|noun`, { n: 1, url: null }],
    ['Kopf|Noun', { n: 1, url: null }],
    ['Haus|noun', { n: 1, url: 'http://kein-https' }],
  ]);
  assert.deepEqual(newsItems(counts), [{ key: 'Vorfall|noun', n: 2, url: 'https://a' }, { key: 'Haus|noun', n: 1, url: null }]);
});

import { indexFresh, INDEX_VERSION } from '../scripts/words/sources.mjs';
test('색인 다시 만들기: 달이 같아도 만드는 규칙(판)이 바뀌었으면 새로', () => {
  assert.equal(indexFresh({ month: '2026-10', v: INDEX_VERSION }, '2026-10'), true);
  assert.equal(indexFresh({ month: '2026-10' }, '2026-10'), false, '판 번호 없는 예전 색인');
  assert.equal(indexFresh({ month: '2026-09', v: INDEX_VERSION }, '2026-10'), false);
  assert.equal(indexFresh(null, '2026-10'), false);
});

// 2027-01-02: 달이 바뀐 날 라이프치히 서버가 멎어, 앱은 12월 색인으로 잘 도는데 단어 작업은 날마다 실패로 남게 됐다
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { ensureIndex } from '../scripts/words/sources.mjs';
const DEC = { month: '2026-12', v: INDEX_VERSION, built: '2026-12-07T20:28:00Z' };
const noAnswer = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }); };
/** 있는지(HEAD)는 답하고, 받을 때는 get 이 답하는 서버 */
const onGet = (get) => (init) => (init.method === 'HEAD' ? new Response(null) : get());
/** 바깥 서버가 answer 로 답하는 날 색인 만들기 → { index, rebuilt, errors, notes, asked: 물어본 주소 } */
async function rebuildOn(t, old, day, answer = noAnswer) {
  const asked = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    asked.push(String(url));
    return answer(init);
  });
  const dir = mkdtempSync(path.join(tmpdir(), 'words-src-'));
  try {
    writeFileSync(path.join(dir, 'index.json'), JSON.stringify(old));
    const log = { errors: [], notes: [] };
    return { ...(await ensureIndex({ dir, deckKeys: [], log, now: new Date(day) })), ...log, asked };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test('색인 다시 만들기: 바깥 서버가 멎어도 지난 색인이 60일 안이면 그것을 쓰고 참고로만 남긴다', async (t) => {
  for (const answer of [noAnswer, () => new Response(null, { status: 503 })]) {
    const r = await rebuildOn(t, DEC, '2027-01-02', answer);
    assert.deepEqual([r.index, r.rebuilt, r.errors, r.notes.length], [DEC, false, [], 1]);
  }
});
test('색인 다시 만들기: 지난 색인이 60일을 넘었거나, 만드는 규칙이 바뀌었거나, 없으면 오류로 알린다', async (t) => {
  for (const [old, day] of [[DEC, '2027-02-10'], [{ ...DEC, v: INDEX_VERSION - 1 }, '2027-01-02'], [null, '2027-01-02']]) {
    const r = await rebuildOn(t, old, day);
    assert.deepEqual([r.errors.length, r.notes], [1, []], JSON.stringify(old));
  }
});
test('색인 다시 만들기: 주소가 없어졌거나(404) 받은 자료의 형식이 바뀌었으면 기다려도 안 풀리므로 지난 색인이 있어도 오류로 알린다', async (t) => {
  for (const answer of [() => new Response(null, { status: 404 }), onGet(() => new Response('묶음 파일이 아님'))]) {
    const r = await rebuildOn(t, DEC, '2027-01-02', answer);
    assert.deepEqual([r.index, r.errors.length, r.notes], [DEC, 1, []]);
  }
});
test('색인 다시 만들기: 못 받은 이유를 적고, 말뭉치 서버가 멎은 날 큰 사전(99MB)은 받지 않는다', async (t) => {
  const r = await rebuildOn(t, DEC, '2027-01-02');
  assert.match([...r.errors, ...r.notes][0], /Leipzig.*2026 UND_ERR_CONNECT_TIMEOUT.*2025 UND_ERR_CONNECT_TIMEOUT/);
  assert.deepEqual(r.asked.filter((u) => !u.includes('wortschatz-leipzig.de')), []);
});
test('색인 다시 만들기: 받다가 끊기면 어느 주소가 왜 끊겼는지 적는다', async (t) => {
  const half = () => new Response(new ReadableStream({ start(c) { c.error(Object.assign(new TypeError('terminated'), { cause: { code: 'UND_ERR_SOCKET' } })); } }));
  for (const [get, code] of [[noAnswer, 'UND_ERR_CONNECT_TIMEOUT'], [half, 'UND_ERR_SOCKET']]) {
    const r = await rebuildOn(t, DEC, '2027-01-02', onGet(get));
    assert.match([...r.errors, ...r.notes][0], new RegExp(`${code} https://downloads\\.wortschatz-leipzig\\.de/corpora/deu_news_2026`));
  }
});
