// 판 4 과제 2: 표현이 두 곳(저장한 표현 표 expressions, 단어 표의 품사 phrase)에 나뉘어 있다.
// 겹침을 세고 5단계(과제 16) 옮길 목록을 만든다. 읽기만 한다(서버에 쓰지 않음).
// 사용: node scripts/words/expr-overlap.mjs [--out=보고.json]
import { writeFileSync } from 'node:fs';
import { api, requireEnv } from '../admin.mjs';

const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3);
const OUT = arg('out');

/** 비교용 꼴: 소문자, 자리 낱말(etw., jdn. …)과 문장 부호를 빼고 빈칸 하나로 */
export const exprKey = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/\(sich\)|\b(etwas|jemanden|jemandem|jemandes|jemand|etw|jdn|jdm|jds|sth|sb|so|one's)\.?(?=\s|$)/g, ' ')
    .replace(/[.,;:!?()"'„“”‚‘’…/-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

async function phrases(lang) {
  const out = [];
  for (let page = 1; page < 100; page++) {
    const r = await api(`/api/words?lang=${lang}&pos=phrase&size=200&page=${page}&no_total=1`);
    const items = r.items ?? [];
    out.push(...items.map((it) => ({ id: it.word.id, lemma: it.word.lemma, reps: it.card?.reps ?? 0, gloss_ko: it.word.gloss_ko })));
    if (items.length < 200) break;
  }
  return out;
}

requireEnv();
const rep = {};
for (const lang of ['de', 'en']) {
  const words = await phrases(lang);
  const saved = ((await api(`/api/expressions?lang=${lang}`)).items ?? []).map((e) => ({ id: e.id, base: e.base, reps: e.reps ?? 0, meaning_ko: e.meaning_ko }));
  const byKey = new Map(words.map((w) => [exprKey(w.lemma), w]));
  const both = [];
  const onlySaved = [];
  for (const e of saved) {
    const w = byKey.get(exprKey(e.base));
    if (w) both.push({ expr: e.id, base: e.base, word: w.id, lemma: w.lemma, keep: e.reps > w.reps ? 'expr' : 'word' });
    else onlySaved.push({ expr: e.id, base: e.base, meaning_ko: e.meaning_ko });
  }
  rep[lang] = { words: words.length, saved: saved.length, both: both.length, move: onlySaved.length, bothList: both, moveList: onlySaved };
  console.log(`${lang}: 단어 표 표현 ${words.length}, 저장한 표현 ${saved.length}, 겹침 ${both.length}, 옮길 것 ${onlySaved.length}`);
}
if (OUT) writeFileSync(OUT, JSON.stringify(rep, null, 2));
