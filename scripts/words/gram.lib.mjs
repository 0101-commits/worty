// 판 4 과제 7~9: 위키낱말사전(kaikki) 항목에서 독일어 문법 칸을 뽑는다. AI 를 쓰지 않는다.
// gram(JSON, words.gram) = 동사 { k:'v', p3, pret, pp, aux:'h'|'s'|'hs', pres:[ich,du,er,wir,ihr,sie], sep?, insep?, strong? }
//                         명사 { k:'n', gen? }
// forms(words.forms) = 검색용 활용형 '|nimmt zu|nimmt|nahm zu|nahm|zugenommen|…|' (소문자). 「nahm」으로 zunehmen 을 찾는다.
// 같은 (낱말, 품사)에 항목이 여럿이고 세 기본형이 갈리면(umfahren 류) 고르지 않고 비운다.

const INSEP = ['miss', 'wider', 'hinter', 'über', 'unter', 'voll', 'emp', 'ent', 'ver', 'zer', 'be', 'er', 'ge'];
const has = (f, ...t) => t.every((x) => f.tags?.includes(x));
const clean = (s) => (typeof s === 'string' ? s.replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim() : '');

/** 머리 활용형(표 아닌 것): 꼬리표가 정확히 맞는 첫 꼴 */
function head(o, pred) {
  for (const f of o.forms ?? []) if (!f.source && pred(f) && clean(f.form)) return clean(f.form);
  return null;
}

/** 동사 한 항목 → gram 또는 null */
export function verbGram(o) {
  const p3 = head(o, (f) => has(f, 'present', 'third-person', 'singular') && !f.tags.includes('subjunctive'));
  const pret = head(o, (f) => f.tags?.length === 1 && f.tags[0] === 'past');
  const pp = head(o, (f) => has(f, 'participle', 'past'));
  if (!p3 || !pret || !pp) return null;
  const auxSet = new Set((o.forms ?? []).filter((f) => !f.source && f.tags?.length === 1 && f.tags[0] === 'auxiliary').map((f) => clean(f.form)));
  const aux = auxSet.has('haben') && auxSet.has('sein') ? 'hs' : auxSet.has('sein') ? 's' : auxSet.has('haben') ? 'h' : null;
  const slots = [
    ['first-person', 'singular'], ['second-person', 'singular'], ['third-person', 'singular'],
    ['first-person', 'plural'], ['second-person', 'plural'], ['third-person', 'plural'],
  ];
  const pres = slots.map(([p, n]) => {
    const f = (o.forms ?? []).find((x) => x.source === 'conjugation' && has(x, 'indicative', 'present', p, n) && !x.tags.includes('subordinate-clause'));
    return f ? clean(f.form) : null;
  });
  const exp = o.head_templates?.[0]?.expansion ?? '';
  const g = { k: 'v', p3, pret, pp };
  if (aux) g.aux = aux;
  if (pres.every(Boolean)) g.pres = pres;
  // 떨어지는 앞말: 3인칭 현재가 두 조각(nimmt zu)이면 뒤 조각
  // 재귀 「bewirbt sich」의 sich 는 앞말이 아니다
  const last = p3.split(' ').pop();
  if (/\s/.test(p3) && last !== 'sich') g.sep = last;
  else {
    // 안 떨어지는 앞말: 과거분사에 ge- 가 없고 낱말이 그 앞말로 시작
    const lemma = String(o.word ?? '').replace(/^sich\s+/, '');
    const pre = INSEP.find((x) => lemma.startsWith(x) && lemma.length > x.length + 3);
    if (pre && !pp.startsWith('ge') && !/ieren$/.test(lemma)) g.insep = pre;
  }
  if (/\b(strong|preterite-present)\b/.test(exp.slice(0, exp.indexOf(',') > 0 ? exp.indexOf(',') : exp.length))) g.strong = 1;
  return g;
}

// 2격 꼴 중 덜 쓰는 꼴 꼬리표(Bauer: 표준 Bauern, 구어 Bauers → Bauern)
const RARE_TAGS = ['informal', 'colloquial', 'archaic', 'dated', 'rare', 'obsolete', 'uncommon', 'nonstandard', 'proscribed'];

/**
 * 명사 한 항목 → gram(2격) 또는 null.
 * 2격이 -es, -s 두 꼴이면(Antrages, Antrags) freq(뉴스 말뭉치 빈도 Map, 꼴 → 수)에서 더 자주 쓰는 꼴,
 * 빈도가 없거나 같으면 짧은 -s 꼴(판 4 마무리, 사용자 「2격 짧은 꼴」). 그 밖(April, Aprils)은 원본 첫 꼴
 */
export function nounGram(o, freq) {
  const gens = [];
  for (const f of o.forms ?? []) {
    if (f.source || !has(f, 'genitive') || f.tags.includes('plural') || f.tags.some((t) => RARE_TAGS.includes(t))) continue;
    for (const a of clean(f.form).split(/ or /)) {
      const s = a.trim();
      if (s && !gens.includes(s)) gens.push(s);
    }
  }
  if (!gens.length) return null;
  const es = gens.find((g) => g.endsWith('es') && gens.includes(g.slice(0, -2) + 's'));
  if (!es) return { k: 'n', gen: gens[0] };
  const short = es.slice(0, -2) + 's';
  const n = (x) => Number(freq?.get(x) ?? 0);
  return { k: 'n', gen: n(es) > n(short) ? es : short };
}

/** 검색용 활용형 모음(소문자, 기본형 자신은 뺌) */
export function formsOf(o, lemma) {
  const out = new Set();
  const base = lemma.toLowerCase().replace(/^sich\s+/, '');
  for (const f of o.forms ?? []) {
    if (!f.tags?.length || f.tags.some((t) => t === 'table-tags' || t === 'inflection-template' || t === 'class' || t === 'auxiliary')) continue;
    if (f.tags.includes('subjunctive') || f.tags.includes('subjunctive-ii') || f.tags.includes('imperative')) continue;
    for (const alt of clean(f.form).split(/ or /)) {
      const s = alt.toLowerCase().trim()
      if (!s || s === base || !/^[a-zäöüß -]+$/.test(s)) continue
      out.add(s)
      if (s.includes(' ')) out.add(s.split(' ')[0])
    }
  }
  return [...out]
}

const same = (a, b) => a.p3 === b.p3 && a.pret === b.pret && a.pp === b.pp;

/** 같은 (낱말, 품사) 항목들의 gram 을 하나로. 동사 세 기본형이 갈리면 null, 조동사는 합침. 명사 2격이 갈리면 { k:'n' } */
export function mergeGrams(gs, pos) {
  const xs = gs.filter(Boolean);
  if (!xs.length) return null;
  if (pos === 'verb') {
    if (xs.some((g) => !same(g, xs[0]))) return null;
    const g = { ...xs[0] };
    const auxes = new Set(xs.flatMap((x) => (x.aux ? x.aux.split('') : [])));
    if (auxes.size) g.aux = auxes.has('h') && auxes.has('s') ? 'hs' : [...auxes][0];
    return g;
  }
  const gens = new Set(xs.map((g) => g.gen));
  return gens.size === 1 ? xs[0] : { k: 'n' };
}

/**
 * 한 낱말의 kaikki 항목들 → { gram, forms } 또는 null.
 * pos = 앱 품사(verb · noun). 항목 여럿이 갈리면 null(비움). freq = 뉴스 말뭉치 빈도(명사 2격 꼴 고르기, 없어도 됨)
 */
export function gramFor(entries, lemma, pos, freq) {
  const want = pos === 'verb' ? 'verb' : pos === 'noun' ? 'noun' : null;
  if (!want) return null;
  const word = lemma.replace(/^sich\s+/, '');
  const es = entries.filter((o) => o?.word === word && o?.pos === want);
  if (!es.length) return null;
  const forms = [...new Set(es.flatMap((o) => formsOf(o, lemma)))];
  if (want === 'verb') {
    const g = mergeGrams(es.map(verbGram), 'verb');
    return g ? { gram: g, forms } : null;
  }
  const g = mergeGrams(es.map((o) => nounGram(o, freq)), 'noun');
  if (!g && !forms.length) return null;
  return { gram: g ?? { k: 'n' }, forms };
}

/**
 * 색인 facts(gm = gram, pl = 복수) → 새 단어 넣기 칸 { gram, forms }. 매일 단어 작업(news.mjs)이 쓴다.
 * forms 는 gram 의 꼴과 복수형만(전체 활용형은 gram.mjs 가 원본에서 채움). 없으면 빈 객체
 */
export function gramOfFacts(f, pos) {
  const g = f?.gm;
  if (!g || (pos === 'verb' && g.k !== 'v') || (pos === 'noun' && g.k !== 'n') || (pos !== 'verb' && pos !== 'noun')) return {};
  const out = new Set();
  const add = (x) => {
    const v = typeof x === 'string' ? x.toLowerCase().trim() : '';
    if (!v || !/^[a-zäöüß -]+$/.test(v)) return;
    out.add(v);
    if (v.includes(' ')) out.add(v.split(' ')[0]);
  };
  if (g.k === 'v') [g.p3, g.pret, g.pp, ...(g.pres ?? [])].forEach(add);
  else [g.gen, f.pl].forEach(add);
  const forms = formsCell([...out]);
  return { ...(!gramOk(g) || (g.k === 'n' && !g.gen) ? {} : { gram: g }), ...(forms ? { forms } : {}) };
}

/** 서버 gramCell 과 같은 검사(맞지 않는 gram 은 넣기 묶음 전체를 400 으로 만든다 → 행마다 미리 거른다) */
export function gramOk(g) {
  const w = (x, max = 40) => x === undefined || (typeof x === 'string' && x.length <= max && /^[A-Za-zÄÖÜäöüß' -]*$/.test(x));
  const s = (x) => typeof x === 'string' && w(x);
  if (g?.k === 'v') return s(g.p3) && s(g.pret) && s(g.pp) && [undefined, 'h', 's', 'hs'].includes(g.aux) && (g.pres === undefined || (Array.isArray(g.pres) && g.pres.length === 6 && g.pres.every(s))) && w(g.sep, 20) && w(g.insep, 20);
  return g?.k === 'n' && (g.gen == null || w(g.gen));
}

/** DB 칸 꼴: forms 는 앞뒤 | 로 감싼 한 줄(LIKE '%|nahm|%' 로 찾는다). 너무 길면 자른다 */
export function formsCell(forms) {
  if (!forms?.length) return null;
  let s = '|';
  for (const f of forms) {
    if (s.length + f.length + 1 > 1500) break;
    s += f + '|';
  }
  return s;
}
