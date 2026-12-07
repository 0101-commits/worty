// 판 4 과제 1, 7, 8: 독일어 문법 칸(words.gram, words.forms)을 위키낱말사전(kaikki) 원본에서 채운다. AI 를 쓰지 않는다.
// 사용: node scripts/words/gram.mjs [--file=.data/kaikki/kaikki-de.jsonl.gz] [--leipzig=…-words.txt] [--dry] [--out=보고.json]
//   --leipzig = 뉴스 말뭉치 낱말 빈도(명사 2격 -es/-s 중 자주 쓰는 꼴). 없으면 .data/leipzig/*/…-words.txt 를 찾고, 그것도 없으면 짧은 꼴
//   --dry = 서버에 안 쓰고 덮는 정도(과제 1)만 센다. 원본이 없으면 KAIKKI_URL 에서 받는다(약 100MB).
// 동사, 명사만. 같은 (낱말, 품사)에 항목이 여럿이고 세 기본형이 갈리면 비운다(gram.lib.mjs gramFor).
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { api, requireEnv, ROOT } from '../admin.mjs';
import { KAIKKI_URL, parseLeipzig } from './sources.mjs';
import { formsCell, gramFor, gramOk } from './gram.lib.mjs';

const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3);
const DRY = process.argv.includes('--dry');
const FILE = arg('file') || path.join(ROOT, '.data', 'kaikki', 'kaikki-de.jsonl.gz');
const OUT = arg('out');
const BATCH = 50;

/** 뉴스 말뭉치 빈도 파일: --leipzig 또는 .data/leipzig 아래 가장 새 *-words.txt */
function leipzigFile() {
  if (arg('leipzig')) return arg('leipzig');
  const dir = path.join(ROOT, '.data', 'leipzig');
  if (!existsSync(dir)) return null;
  const names = readdirSync(dir).filter((d) => existsSync(path.join(dir, d, `${d}-words.txt`))).sort();
  return names.length ? path.join(dir, names.at(-1), `${names.at(-1)}-words.txt`) : null;
}
const LEIPZIG = leipzigFile();
const freq = LEIPZIG ? parseLeipzig(readFileSync(LEIPZIG, 'utf8')) : null;
console.log(LEIPZIG ? `빈도 ${path.basename(LEIPZIG)} 낱말 ${freq.size}` : '빈도 없음 → 2격은 짧은 꼴');

requireEnv();
const keys = (await api('/api/admin/keys')).items;
const want = keys.filter((w) => w.pos === 'verb' || w.pos === 'noun');
const byWord = new Map();
for (const w of want) {
  const k = w.lemma.replace(/^sich\s+/, '');
  if (!byWord.has(k)) byWord.set(k, []);
}

if (!existsSync(FILE)) {
  mkdirSync(path.dirname(FILE), { recursive: true });
  console.log('원본 받기 →', FILE);
  const res = await fetch(KAIKKI_URL, { headers: { 'user-agent': 'worty-words (personal vocabulary app)' } });
  if (!res.ok) throw new Error(`${res.status} ${KAIKKI_URL}`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(FILE));
}

// 원본 훑기: 덱 낱말의 동사, 명사 항목만 모은다(줄마다 word 를 먼저 싸게 본다)
const lines = createInterface({ input: createReadStream(FILE).pipe(createGunzip()), crlfDelay: Infinity });
let n = 0;
for await (const line of lines) {
  n++;
  // "word" 는 줄 안 파생어 목록에도 나와 첫 일치를 믿을 수 없다 → 동사, 명사 줄은 풀어서 본다
  if (!/"pos": "(verb|noun)"/.test(line)) continue;
  try {
    const o = JSON.parse(line);
    if ((o.pos === 'verb' || o.pos === 'noun') && byWord.has(o.word)) byWord.get(o.word).push(o);
  } catch {
    /* 깨진 줄은 건너뜀 */
  }
}

const rep = { lines: n, verbs: 0, verbGram: 0, verbPres: 0, verbAux: 0, sep: 0, insep: 0, nouns: 0, nounGen: 0, nounForms: 0, noEntry: [], split: [], sample: {} };
const items = [];
for (const w of want) {
  const es = byWord.get(w.lemma.replace(/^sich\s+/, '')) ?? [];
  const r = gramFor(es, w.lemma, w.pos, freq);
  if (w.pos === 'verb') rep.verbs++;
  else rep.nouns++;
  if (!es.some((o) => o.pos === w.pos)) {
    if (rep.noEntry.length < 400) rep.noEntry.push(`${w.lemma}|${w.pos}`);
    continue;
  }
  if (!r) {
    if (rep.split.length < 200) rep.split.push(`${w.lemma}|${w.pos}`);
    continue;
  }
  if (r.gram.k === 'v') {
    rep.verbGram++;
    if (r.gram.pres) rep.verbPres++;
    if (r.gram.aux) rep.verbAux++;
    if (r.gram.sep) rep.sep++;
    if (r.gram.insep) rep.insep++;
  } else {
    if (r.gram.gen) rep.nounGen++;
    if (r.forms.length) rep.nounForms++;
  }
  if (['zunehmen', 'bewerben', 'sich bewerben', 'verlassen', 'Entscheidung', 'Haushaltsplan', 'annehmen'].includes(w.lemma)) rep.sample[w.lemma] = r;
  if (!gramOk(r.gram)) continue;
  items.push({ id: w.id, gram: r.gram.k === 'n' && !r.gram.gen ? null : r.gram, forms: formsCell(r.forms) });
}

console.log(`원본 ${n}줄 · 동사 ${rep.verbs} 중 세 기본형 ${rep.verbGram}(현재 6칸 ${rep.verbPres}, 조동사 ${rep.verbAux}, 떨어지는 앞말 ${rep.sep}, 안 떨어지는 ${rep.insep}) · 명사 ${rep.nouns} 중 2격 ${rep.nounGen}, 활용형 ${rep.nounForms} · 원본에 없음 ${rep.noEntry.length} · 갈림 ${rep.split.length}`);
if (OUT) writeFileSync(OUT, JSON.stringify(rep, null, 2));

if (!DRY) {
  let saved = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    const r = await api('/api/admin/words', { method: 'POST', body: { items: items.slice(i, i + BATCH) } });
    saved += r.updated ?? 0;
    if ((i / BATCH) % 20 === 0) console.log(`  저장 ${saved}/${items.length}`);
  }
  console.log(`저장 끝 ${saved}/${items.length}`);
}
