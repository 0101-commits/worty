// 매일 단어 작업(news.mjs · review.mjs)과 update.mjs 가 같이 쓰는 순수 함수 — 네트워크·파일 없음.
// 시험: tests/words-lib.test.mjs · 설계: docs/superpowers/specs/2026-10-15-word-review-news-design.md
import { HIT_MAX_PHRASE, HIT_MAX_WORD, HIT_NONE, findWord, hitShapeOk, hitSpans } from '../../shared/cloze.ts';
import { REQ_TEXT } from '../../shared/request.ts';
import { SCENE_MAX, SCENE_RULE_SHORT, bannedIn, classifyWord, roleHint, sceneShapeOk } from '../scene.mjs';

/** JSON 에서 읽은 객체의 자기 칸만(constructor·__proto__ 같은 이름이 낱말로 와도 안전) */
export const own = (o, k) => (o && Object.hasOwn(o, k) ? o[k] : undefined);

/** 열쇠 = 기본형|품사, 앞의 sich 는 뺀다(대소문자 그대로). worker/words.ts KEY_SQL 과 같은 규칙 */
export const wordKey = (lemma, pos) => `${String(lemma).replace(/^sich\s+/i, '').trim()}|${pos}`;

const WORD_RE = /[A-Za-zÄÖÜäöüß]+(?:-[A-Za-zÄÖÜäöüß]+)*/g;
/** 글 → 3자 이상 낱말(글자·붙임표만) */
export const tokens = (text) => [...String(text ?? '').matchAll(WORD_RE)].map((m) => m[0]).filter((t) => t.length >= 3);

/** 낱말 → 기본형 열쇠들. 색인 forms 는 대소문자 그대로라 문장 첫 낱말만 첫 글자를 소문자로도 찾는다 */
export function lemmatize(tok, index, first = false) {
  const hit = own(index.forms, tok);
  if (hit) return hit;
  if (first && tok) return own(index.forms, tok[0].toLowerCase() + tok.slice(1)) ?? [];
  return [];
}

/**
 * 기사 묶음 → Map(열쇠 → {n: 나온 기사 수, url: 마지막 기사 링크}). 한 기사 안에서 같은 열쇠는 1번.
 * 기능어 글꼴(einen·auf)은 안 세고, 여러 기본형에 걸친 활용형은 Leipzig 순위가 가장 높은 하나에만 센다
 * (양쪽에 다 셌더니 hatte 가 haten 을, auf 가 형용사 auf 를 「뉴스 단어」로 만들었다 — 10-15 실측)
 */
export function countNews(articles, index) {
  const fn = new Set(index.fn ?? []);
  const rank = (k) => own(index.leipzig, k) ?? Infinity;
  const out = new Map();
  for (const a of articles) {
    const seen = new Set();
    for (const part of [a.title, a.text]) {
      tokens(part).forEach((t, i) => {
        if (fn.has(t) || (i === 0 && fn.has(t[0].toLowerCase() + t.slice(1)))) return;
        const ks = lemmatize(t, index, i === 0);
        if (ks.length) seen.add(ks.reduce((a2, b) => (rank(b) < rank(a2) ? b : a2)));
      });
    }
    for (const k of seen) {
      const o = out.get(k) ?? { n: 0, url: null };
      o.n++;
      if (a.url) o.url = a.url;
      out.set(k, o);
    }
  }
  return out;
}

/** tagesschau api2u/news 응답 → [{title, text, url}]. 모양이 다르면 빈 목록. 윗줄(topline)은 지역명이 대부분이라 뺀다 */
export function parseTagesschau(j) {
  const news = Array.isArray(j?.news) ? j.news : [];
  return news
    .filter((n) => n && typeof n.title === 'string')
    .map((n) => ({
      title: n.title,
      text: typeof n.firstSentence === 'string' ? n.firstSentence : '',
      url: typeof n.shareURL === 'string' && n.shareURL.startsWith('https://') ? n.shareURL : null,
    }));
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function entity(m, e) {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  try {
    return String.fromCodePoint(code);
  } catch {
    return ' '; // 범위 밖 번호
  }
}
/** XML 글 → 맨 글(CDATA 풀기 → 엔티티 풀기 → 태그 빼기) */
function unxml(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, entity)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
/** RSS 2.0 → [{title, text, url}]. item 이 없으면 빈 목록 */
export function parseRss(xml) {
  const out = [];
  for (const m of String(xml ?? '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)) {
    const get = (tag) => {
      const r = m[1].match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`));
      return r ? unxml(r[1]) : '';
    };
    const title = get('title');
    if (!title) continue;
    const link = get('link');
    out.push({ title, text: get('description'), url: link.startsWith('https://') ? link : null });
  }
  return out;
}

/**
 * DAFlex 첫 단계(A1…C2) → 우리 레벨. B1 → B1, B2 → B2, C1·C2 → C1. A1·A2 는 앱 범위(B1~C1) 밖이라 null(모르는 단어와 같은 null — 부르는 쪽이 건너뜀).
 * C2 → C1 은 DAFlex C2 만으로는 못 믿어서(AI 가 대부분 B2 로 봄) 그대로 둔다 — 진짜 C2 는 새 단어 AI 등급 검사(acceptContent)가 거른다
 */
export const cefr3 = (d) => (d === 'B1' ? 'B1' : d === 'B2' ? 'B2' : d === 'C1' || d === 'C2' ? 'C1' : null);

/**
 * 뉴스 빈도 순위 → 어림 레벨(11-02). 예전엔 DAFlex 에 없으면 무조건 C1 이라 뉴스 단어 B2 가 C1 로 들어왔다(v10 검사).
 * 3,000위 안 = B1 · 10,000위 안 = B2 · 그 밖 = C1. 순위 없으면 null
 */
export const rankLevel = (rank) => (rank == null ? null : rank <= 3000 ? 'B1' : rank <= 10000 ? 'B2' : 'C1');

/**
 * 레벨 투표(11-02 v11 W5): [교재 등급표, 뉴스 순위, AI] 중 둘이 같으면 그 값. 모두 다르면 AI(B1~C1 일 때) → 있는 값 첫째 → C1
 */
export function levelVote(votes) {
  const ok = votes.map((v) => cefr3(v)).filter(Boolean);
  for (const v of ok) if (ok.filter((x) => x === v).length >= 2) return v;
  return cefr3(votes[2]) ?? ok[0] ?? 'C1';
}

const deUmlaut = (s) => s.replace('ä', 'a').replace('ö', 'o').replace('ü', 'u').replace('Ä', 'A').replace('Ö', 'O').replace('Ü', 'U');

/** 「-in」 여성형이고 남성형 명사가 사전에 있으면 true(Mörderin → Mörder, Ärztin → Arzt). 남성형 카드에 함께 적는다 */
export function feminineOf(lemma, facts, index) {
  if (!/in$/.test(lemma) || lemma.length < 6 || !(facts?.g ?? []).includes('die')) return false;
  const base = lemma.slice(0, -2);
  return [base, deUmlaut(base)].some((b) => (own(index.facts, `${b}|noun`)?.g ?? []).includes('der'));
}

/**
 * 뻔한 합성어: 두 부분이 모두 흔한(뉴스 3,000위 안) 아는 낱말(덱에 있거나 DAFlex A1·A2)이면 true — Montagabend = Montag + Abend.
 * 이음 글자(-s- · -es- · -n- · -en- · -e-)는 떼어 본다. 앞부분은 명사나 형용사
 */
export function plainCompound(lemma, index, have) {
  const known = (k) => have.has(k.toLowerCase()) || ['A1', 'A2'].includes(own(index.daflex, k.split('|')[0].toLowerCase()));
  const common = (k) => (own(index.leipzig, k) ?? Infinity) <= 3000;
  const ok = (k) => Boolean(own(index.facts, k)) && known(k) && common(k);
  for (let i = 3; i <= lemma.length - 3; i++) {
    const tk = `${lemma[i].toUpperCase()}${lemma.slice(i + 1)}|noun`;
    if (!ok(tk)) continue;
    const head = lemma.slice(0, i);
    for (const h of new Set([head, head.replace(/(es|en|s|n|e)$/, '')])) {
      if (h.length >= 3 && (ok(`${h}|noun`) || ok(`${h.toLowerCase()}|adj`))) return true;
    }
  }
  return false;
}

/**
 * 새 단어 후보: 덱에 없고 · 뺀 적 없고 · 위키낱말사전 표제어이고 · A1/A2 아니고 · 약어 아니고 ·
 * (Leipzig 순위 ≤ rankMax 또는 최근 30일 뉴스 2회 이상). 순서 = 뉴스 2회 이상 → 뉴스 수 → Leipzig 순위.
 * have = 덱 열쇠 소문자 Set, skips = 뺀 열쇠 Set, hits = Map(열쇠 → {n})
 */
export function pickCandidates({ index, have, skips, hits, max = 30, rankMax = 20000 }) {
  const fn = new Set(index.fn ?? []);
  const out = [];
  for (const key of new Set([...Object.keys(index.leipzig), ...hits.keys()])) {
    const rank = own(index.leipzig, key) ?? null;
    const n = hits.get(key)?.n ?? 0;
    if (!(n >= 2 || (rank !== null && rank <= rankMax))) continue;
    const facts = own(index.facts, key);
    if (have.has(key.toLowerCase()) || skips.has(key) || !facts) continue;
    const [lemma, pos] = key.split('|');
    if (lemma.length < 3 || /^[A-ZÄÖÜ]{2,}$/.test(lemma)) continue; // 약어(EU·SPD)
    // 동음이의: 표제어가 기능어(einen = 관사)이거나 다른 기본형의 활용형(schönen = schön)이면 빈도가 그쪽 몫이라 뺀다
    if (fn.has(lemma) || (own(index.forms, lemma) ?? []).some((k) => k !== key)) continue;
    const d = own(index.daflex, lemma.toLowerCase());
    if (d === 'A1' || d === 'A2') continue; // 이미 아는 단계
    // 11-02 v10 검사로 넣은 거르기: 지역어·옛말·속어·약어·영어 그대로 빌린 말 · 여성형 중복 · 뻔한 합성어
    if (facts.fl?.length) continue;
    if (pos === 'noun' && (feminineOf(lemma, facts, index) || plainCompound(lemma, index, have))) continue;
    out.push({ key, lemma, pos, rank, hits: n, level: cefr3(d) ?? rankLevel(rank) ?? 'C1', dl: cefr3(d), rl: rankLevel(rank) });
  }
  out.sort((a, b) => Number(b.hits >= 2) - Number(a.hits >= 2) || b.hits - a.hits || (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.lemma.localeCompare(b.lemma, 'de'));
  return out.slice(0, max);
}

/**
 * 보강 목록(scripts/words/backlog.json, 2026-10-27 빈틈 검토): 덱에 없는 B1~C1 기능어 · 숙어 · 빈도 높은 낱말을 앞에서부터 max 개.
 * 이미 있는 단어 · 뺀 후보(word_skips)는 건너뛴다. 레벨 = 목록에 적힌 값(기능어 · 숙어) → DAFlex(A1·A2 는 건너뜀) → C1
 */
export function pickBacklog({ backlog, index, have, skips, max = 50 }) {
  const out = [];
  for (const { k, lv } of backlog) {
    const at = k.lastIndexOf('|');
    const lemma = k.slice(0, at);
    const pos = k.slice(at + 1);
    const key = wordKey(lemma, pos);
    if (have.has(key.toLowerCase()) || skips.has(key)) continue;
    const d = own(index?.daflex, lemma.toLowerCase());
    if (!lv && (d === 'A1' || d === 'A2')) continue; // 범위 밖(B1 미만) — 목록에 등급을 적은 것만 예외
    const level = lv ?? cefr3(d) ?? 'C1';
    out.push({ key, lemma, pos, level, rank: own(index?.leipzig, key) ?? null });
    if (out.length >= max) break;
  }
  return out;
}

// ---------- Claude 프롬프트 · 답 검사 ----------

const s = (v) => (typeof v === 'string' ? v.trim() : '');
/** 프롬프트 항목에 낱말 종류 힌트(class_hint)와 직업 명사 힌트(role_hint)를 붙인다(G1) */
const withSceneHint = (w) => {
  const lemma = w.lemma ?? w.word ?? '';
  const pos = w.pos ?? null;
  const hint = pos ? { class_hint: classifyWord({ lemma, pos, gender: w.gender }), ...(roleHint(lemma) ? { role_hint: roleHint(lemma) } : {}) } : {};
  return { ...w, ...hint };
};
const POS = new Set(['noun', 'verb', 'adj', 'adv', 'prep', 'conj', 'pron', 'num', 'phrase', 'other']);
const RULES = [
  '  · gloss_ko: 짧은 한국어 뜻 1~3개, 쉼표 구분, 20자 이내(명사는 관사 없이 명사형, 동사는 ~하다/되다 형, 형용사는 ~한/~적인 형, 부사는 ~게/~히 형). 오스트리아·스위스 어휘는 뜻에 (오) (스) 표기.',
  "  · example_de: natural German sentence at the item's level, ≤70 chars, contains the headword (inflected/separated forms fine), everyday/work/news context.",
  '  · example_ko: 자연스러운 한국어 번역, 40자 이내, ~해요체.',
  `  · scene_en: ${SCENE_RULE_SHORT}`,
].join('\n');

/** 카드 글 쓰기(keep 판정 포함). update.mjs 의 예전 writeContent 프롬프트와 같은 규칙 */
export function contentPrompt(list, source = 'a subtitle-frequency source') {
  return `You write Korean learning content for German vocabulary (personal flashcard app "Worty"; learner = Korean speaker moving from B1 to B2 and C1). Each item has its CEFR level. The list comes from ${source}, so some entries are not useful.
Return exactly one object per input item, same order, key copied unchanged.
- Useful word → {"key", "keep": true, "cefr", "gloss_ko", "example_de", "example_ko", "scene_en"}
  · cefr: your own CEFR estimate of the word for a German learner: A1|A2|B1|B2|C1|C2 (be honest — everyday basic words are A1/A2, rare literary words C2).
${RULES}
- Not useful → {"key", "keep": false, "reason": "짧은 사유"}. Use false for: vulgar/sexual/slang words, proper names and nationality/ethnic labels, English loan slang typical of dubbed films (Bingo, Amigo), archaic words, very narrow jargon, words that only make sense in film dialogue (Samurai, Satan, Pirat). News/daily/work vocabulary is keep:true even if it is about crime or conflict (Mörder, Verhör, Haftbefehl). When unsure → true. Words you rate A1, A2 or C2 are outside this app's B1–C1 range: the code rejects them.
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects.
Items: ${JSON.stringify(list.map(withSceneHint))}`;
}

const CEFR6 = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const OUT_OF_RANGE = new Set(['A1', 'A2', 'C2']);

/** contentPrompt 답 → 통과한 것만(묶음 작업과 같은 조건). 나머지는 다음 실행 때 다시 */
export function acceptContent(arr, list) {
  const keys = new Set(list.map((w) => w.key));
  const res = [];
  for (const o of Array.isArray(arr) ? arr : []) {
    if (!o || !keys.has(o.key) || typeof o.keep !== 'boolean') continue;
    if (!o.keep) {
      res.push({ key: o.key, keep: false, reason: s(o.reason).slice(0, 60) || '(사유 없음)' });
      continue;
    }
    // 앱 범위(B1~C1) 밖 — AI 등급 A1·A2·C2 는 뺀다(DAFlex 가 B1+ 라 해도). 등급이 없거나 이상하면 다음 실행 때 다시
    if (!CEFR6.includes(o.cefr)) continue;
    if (OUT_OF_RANGE.has(o.cefr)) {
      res.push({ key: o.key, keep: false, reason: `AI 등급 ${o.cefr}(B1~C1 밖)` });
      continue;
    }
    const c = { key: o.key, keep: true, cefr: o.cefr, gloss_ko: s(o.gloss_ko).slice(0, 40), example_de: s(o.example_de), example_ko: s(o.example_ko).slice(0, 80), scene_en: s(o.scene_en).slice(0, SCENE_MAX) };
    // 11-02 v11: 장면은 「Borti …」 또는 두 칸(「Two panels: …」) 꼴이고 금지 소품·기호가 없어야 한다 — 어기면 글만 받고 장면은 비움(그림 직전 daily.mjs 가 새로 씀)
    if (!(sceneShapeOk(c.scene_en) && !bannedIn(c.scene_en).length)) c.scene_en = null;
    if (c.gloss_ko && c.example_de && c.example_de.length <= 70 && c.example_ko) res.push(c);
  }
  return res;
}

/** 내가 넣은 단어(활용형·오타 가능) → 기본형·품사 + 카드 글 */
export function requestPrompt(list) {
  return `You turn words that a Korean learner of German (B1 → C1) met while reading news into flashcards (personal app "Worty"). Each item is exactly what the learner typed: it may be inflected ("ermittelte"), part of a separable verb, or misspelled.
If an item has meaning_ko, the learner chose that sense: pick the lemma, example and scene for that sense.
Return exactly one object per input item, same order, id copied unchanged.
- A real German word or fixed expression → {"id", "keep": true, "lemma", "pos", "gender", "plural", "level", "gloss_ko", "example_de", "example_ko", "scene_en"}
  · lemma: dictionary form (nouns capitalized without article, verbs infinitive, adjectives base form).
  · pos: one of noun verb adj adv prep conj pron num phrase other.
  · gender: der|die|das for nouns, otherwise null. plural: the noun plural, otherwise null.
  · level: your CEFR estimate B1|B2|C1 (B1 for anything easier).
${RULES}
- Not usable (gibberish, a person or place name, not German) → {"id", "keep": false, "reason": "짧은 사유"}.
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects.
Items: ${JSON.stringify(list.map(withSceneHint))}`;
}

/** requestPrompt 답 → Map(id → 값). 모양이 틀린 줄은 버린다(다음 날 다시) */
export function acceptRequests(arr, ids) {
  const want = new Set(ids);
  const out = new Map();
  for (const o of Array.isArray(arr) ? arr : []) {
    if (!o || !want.has(o.id) || typeof o.keep !== 'boolean' || out.has(o.id)) continue;
    if (!o.keep) {
      out.set(o.id, { keep: false, reason: s(o.reason).slice(0, 60) || '(사유 없음)' });
      continue;
    }
    const c = {
      keep: true, lemma: s(o.lemma), pos: s(o.pos),
      gender: ['der', 'die', 'das'].includes(o.gender) ? o.gender : null,
      plural: s(o.plural) || null,
      level: ['B1', 'B2', 'C1'].includes(o.level) ? o.level : 'B2',
      gloss_ko: s(o.gloss_ko).slice(0, 40), example_de: s(o.example_de), example_ko: s(o.example_ko).slice(0, 80), scene_en: s(o.scene_en).slice(0, 300),
    };
    if (REQ_TEXT.test(c.lemma) && POS.has(c.pos) && c.gloss_ko && c.example_de && c.example_de.length <= 70 && c.example_ko) out.set(o.id, c);
  }
  return out;
}

// ---------- 검토 ----------

/** 예문에 표제어(활용형)가 있나 — 카드 굵게 표시 규칙(findWord) 또는 색인 활용형 */
export function exampleHasWord(de, w, index) {
  if (findWord(de, w.lemma)) return true;
  if (!index) return false;
  const key = wordKey(w.lemma, w.pos);
  return tokens(de).some((t, i) => lemmatize(t, index, i === 0).includes(key) || (own(index.sep, t) ?? []).includes(key));
}

/** 검토 근거. 색인이 없으면 모름 → 관사·복수·레벨은 자동으로 「확인 필요」 */
export function factsFor(w, index) {
  const f = index ? own(index.facts, wordKey(w.lemma, w.pos)) : undefined;
  const raw = index ? (own(index.daflex, w.lemma.toLowerCase()) ?? null) : null;
  return {
    genders: f?.g?.length ? f.g : null,
    plural: f ? (f.pl ?? null) : undefined,
    daflexRaw: raw,
    daflex: cefr3(raw),
    hasForm: (de) => exampleHasWord(de, w, index),
  };
}

export function reviewPrompt(items, factsOf) {
  const list = items.map((w) => {
    const f = factsOf(w);
    return {
      id: w.id, lemma: w.lemma, pos: w.pos, gender: w.gender, plural: w.plural, level: w.level,
      gloss_ko: w.gloss_ko, example_de: w.example_de, example_ko: w.example_ko,
      facts: {
        wiktionary_genders: f.genders ?? 'unknown',
        wiktionary_plural: f.plural === undefined ? 'unknown' : f.plural,
        daflex_first_level: f.daflexRaw ?? 'unknown',
        example_contains_headword: w.example_de ? f.hasForm(w.example_de) : null,
      },
      ...(w.report ? { learner_report: w.report } : {}),
    };
  });
  return `You review Korean learning content on German flashcards (personal app "Worty"; learner = Korean speaker moving from B1 to B2 and C1). For each item check:
1. gloss_ko — the main, common Korean meaning(s) of the headword for its part of speech; 1~3 meanings, 쉼표 구분, 40자 이내 (명사 명사형 · 동사 ~하다/되다 · 형용사 ~한/~적인 · 부사 ~게/~히).
2. example_de — natural, grammatical German, ≤70 chars, uses the headword (inflected or separated forms fine) in the meaning of gloss_ko.
3. example_ko — faithful, natural Korean translation of example_de in ~해요체, ≤80자.
4. gender / plural (nouns) — compare with facts.wiktionary_* (from Wiktionary).
5. level — CEFR level for this learner (B1|B2|C1); facts.daflex_first_level = first textbook level where the word appears (A1/A2 are below this learner's range; never propose A1/A2).
If learner_report is present, the learner flagged this card — check that part especially carefully.
Return exactly one object per item, same order, id copied:
- Everything fine → {"id", "ok": true}
- Clear error → {"id", "ok": false, "fix": {only the corrected fields among gloss_ko, example_de, example_ko, gender, plural, level}, "meaning_changed": true only if the corrected gloss_ko is a different meaning (not just wording), "why": "한국어 한 줄 사유"}
Be conservative: fix clear mistakes only, not style preferences. If you change example_de, also give the matching example_ko.
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects.
Items: ${JSON.stringify(list)}`;
}

export const FIX_FIELDS = ['gloss_ko', 'example_de', 'example_ko', 'gender', 'plural', 'level'];

// ---------- 영어(12-07: 그림, 사전, 문법 빼고 독일어와 같은 기능) ----------

/** 영어 예문에 표제어가 있나(대소문자 무시, 어미 변화 어림: 끝 1~2자 뺀 앞부분으로). 표현(띄어쓰기)은 낱말마다 */
export function enHasWord(sentence, lemma) {
  const toks = String(sentence ?? '').toLowerCase().match(/[a-z']+/g) ?? [];
  const parts = String(lemma ?? '').toLowerCase().replace(/\([^)]*\)/g, ' ').match(/[a-z']+/g) ?? [];
  const words = parts.filter((p) => p.length >= 3 && !['the', 'and', 'one', 'sth', 'someone', 'something'].includes(p));
  if (!words.length) return true;
  const stem = (p) => (p.length <= 3 ? p : p.replace(/(ie|e|y)$/, ''));
  return words.every((p) => toks.some((t) => t.startsWith(stem(p))));
}

/** 영어 검토 근거: 위키낱말사전, DAFlex 같은 근거가 없다 → 관사, 복수, 레벨은 고치지 않는다 */
export const factsForEn = (w) => ({ genders: null, plural: undefined, daflexRaw: null, daflex: null, hasForm: (s) => enHasWord(s, w.lemma) });

export function reviewPromptEn(items) {
  const list = items.map((w) => ({
    id: w.id, lemma: w.lemma, gloss_ko: w.gloss_ko, example: w.example_de, example_ko: w.example_ko,
    ...(w.report ? { learner_report: w.report } : {}),
  }));
  return `You review Korean learning content on English flashcards (personal app "Worty"; learner = Korean speaker, B1~C1). For each item check:
1. gloss_ko — the main, common Korean meaning(s) of the headword (or phrase); 1~3 meanings, 쉼표 구분, 40자 이내.
2. example — natural, grammatical English that uses the headword in the meaning of gloss_ko. Real news sentences are fine even if long.
3. example_ko — faithful, natural Korean translation of example in ~해요체.
If learner_report is present, the learner flagged this card — check that part especially carefully.
Return exactly one object per item, same order, id copied:
- Everything fine → {"id", "ok": true}
- Clear error → {"id", "ok": false, "fix": {only the corrected fields among gloss_ko, example, example_ko}, "meaning_changed": true only if the corrected gloss_ko is a different meaning (not just wording), "why": "한국어 한 줄 사유"}
Be conservative: fix clear mistakes only, not style preferences. If you change example, also give the matching example_ko.
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects.
Items: ${JSON.stringify(list)}`;
}

/** reviewPromptEn 답: fix.example → example_de(표 칸 이름) 로 옮긴 뒤 acceptVerdicts */
export function acceptVerdictsEn(arr, ids) {
  const moved = (Array.isArray(arr) ? arr : []).map((o) => {
    if (!o || typeof o !== 'object' || !o.fix || typeof o.fix !== 'object' || !Object.hasOwn(o.fix, 'example')) return o;
    const { example, ...rest } = o.fix;
    return { ...o, fix: { ...rest, example_de: example } };
  });
  return acceptVerdicts(moved, ids);
}

/**
 * 영어 빈 칸 채우기 프롬프트(en-fill.mjs). 단어마다 빈 칸만 묻는다: 뜻이 없으면 뜻, 예문이 없으면 예문,
 * 예문 번역이 없으면 번역, 레벨을 안 매겼으면(level_src mine) CEFR 레벨
 */
export function enFillPrompt(items) {
  const list = items.map((w) => {
    const need = [];
    if (!w.gloss_ko) need.push('gloss_ko');
    if (!w.example_de) need.push('example', 'example_ko');
    else if (!w.example_ko) need.push('example_ko');
    if (w.level_src === 'mine') need.push('level');
    return { id: w.id, lemma: w.lemma, ...(w.gloss_ko ? { gloss_ko: w.gloss_ko } : {}), ...(w.example_de ? { example: w.example_de } : {}), need };
  });
  return `You fill missing fields on English flashcards for a Korean learner (B1~C1, personal app "Worty"). For each item return ONLY the fields listed in "need":
- gloss_ko: the main, common Korean meaning(s) of the headword or phrase; 1~3 meanings, 쉼표 구분, 40자 이내.
- example: one natural English sentence (≤ 20 words) using the headword in the meaning of gloss_ko.
- example_ko: natural Korean translation (~해요체) of the item's example (the given one, or the one you write).
- level: CEFR level (A1|A2|B1|B2|C1|C2) of the headword in the meaning of gloss_ko, for a learner of English.
Never invent obscure meanings. Copy id.
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects like {"id", ...fields}.
Items: ${JSON.stringify(list)}`;
}

/** enFillPrompt 답 → POST /api/admin/words 줄. 빈 칸만 채우고(내가 쓴 뜻, 예문은 그대로) 레벨은 level_src ai */
export function acceptEnFill(arr, items) {
  const byId = new Map(items.map((w) => [w.id, w]));
  const seen = new Set();
  const out = [];
  const str = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max ? v.trim() : null);
  for (const o of Array.isArray(arr) ? arr : []) {
    const w = o && typeof o === 'object' ? byId.get(o.id) : undefined;
    if (!w || seen.has(w.id)) continue;
    seen.add(w.id);
    const p = {};
    const gloss = !w.gloss_ko ? str(o.gloss_ko, 40) : null;
    if (gloss) p.gloss_ko = gloss;
    if (!w.example_de) {
      const ex = str(o.example, 200);
      const ko = str(o.example_ko, 200);
      if (ex && ko && enHasWord(ex, w.lemma)) Object.assign(p, { example_de: ex, example_ko: ko, example_src: 'ai' });
    } else if (!w.example_ko) {
      const ko = str(o.example_ko, 300);
      if (ko) p.example_ko = ko;
    }
    const lv = w.level_src === 'mine' ? cefr3(String(o.level ?? '').trim().toUpperCase()) ?? (/^A[12]$/i.test(String(o.level ?? '').trim()) ? 'B1' : null) : null;
    if (lv) Object.assign(p, { level: lv, level_src: 'ai' });
    if (Object.keys(p).length) out.push({ id: w.id, ...p });
  }
  return out;
}

/** reviewPrompt 답 → Map(id → 판정). 모르는·겹친 id, 타입이 틀린 칸은 버린다 */
export function acceptVerdicts(arr, ids) {
  const want = new Set(ids);
  const out = new Map();
  for (const o of Array.isArray(arr) ? arr : []) {
    if (!o || typeof o !== 'object' || !want.has(o.id) || typeof o.ok !== 'boolean' || out.has(o.id)) continue;
    if (o.ok) {
      out.set(o.id, { ok: true });
      continue;
    }
    const src = o.fix && typeof o.fix === 'object' ? o.fix : {};
    const fix = {};
    for (const k of FIX_FIELDS) {
      if (!Object.hasOwn(src, k)) continue;
      if (typeof src[k] === 'string' || (k === 'plural' && src[k] === null)) fix[k] = src[k];
    }
    out.set(o.id, { ok: false, fix, meaning_changed: o.meaning_changed === true, why: typeof o.why === 'string' ? o.why.slice(0, 200) : '' });
  }
  return out;
}

const GENDERS = ['der', 'die', 'das'];
const LEVELS = ['B1', 'B2', 'C1'];

/**
 * 판정 하나 → 바꿀 칸(patch)과 기록(changes). 규칙 = 설계 「2. 검토 규칙」 표:
 * 뜻·예문·번역 = Claude 값 + 형식 검사 / 관사·복수 = 위키낱말사전과 같을 때만 / 레벨 = DAFlex 와 같을 때만 /
 * 되돌린 칸·내가 쓴 뜻(mine) = 안 바꿈. 안 바꾼 것은 applied 0(「확인 필요」)으로 남긴다.
 * w = ReviewQueueItem, facts = factsFor(), v = acceptVerdicts 값, reverted = 되돌린 칸 Set
 */
export function decide(w, facts, v, reverted = new Set()) {
  const patch = {};
  const changes = [];
  const why = v.why || '검토 판정';
  const note = (text) => changes.push({ field: 'note', old: null, new: null, why: text, applied: 0 });
  if (v.ok) {
    if (w.report) note(`신고(${w.report.kind}${w.report.note ? ': ' + w.report.note : ''})됐지만 검토 결과 맞음`);
    return { patch, changes, meaningChanged: false };
  }
  const apply = (field, value) => {
    patch[field] = value;
    changes.push({ field, old: w[field] ?? null, new: value, why, applied: 1 });
  };
  const tryField = (field, value, check) => {
    if (value === (w[field] ?? null)) return; // 그대로
    const no = reverted.has(field) ? '되돌린 적 있는 칸' : check(value);
    if (no) changes.push({ field, old: w[field] ?? null, new: value ?? null, why: `${why} · 안 바꿈: ${no}`, applied: 0 });
    else apply(field, value);
  };
  const fix = v.fix ?? {};
  const t = (x) => (typeof x === 'string' ? x.trim() : x);

  if (fix.gloss_ko !== undefined)
    tryField('gloss_ko', t(fix.gloss_ko), (g) => (w.gloss_status === 'mine' ? '내가 쓴 뜻' : !g || g.length > 40 ? '형식(40자 이내)' : null));

  const de = t(fix.example_de);
  const ko = fix.example_ko === undefined ? undefined : t(fix.example_ko);
  // 영어 예문은 기사 문장이 많아 길다 · 내가 넣은 예문(모카, 기사)은 자동으로 안 바꾼다(AI 가 만든 예문만)
  const en = w.lang === 'en';
  const [exMax, koMax] = en ? [160, 160] : [70, 80];
  if (fix.example_de !== undefined && de !== (w.example_de ?? null)) {
    tryField('example_de', de, (x) =>
      reverted.has('example_ko') ? '되돌린 적 있는 칸(번역)'
      : en && w.example_de && w.example_src !== 'ai' ? '내가 넣은 예문'
      : ko === undefined ? '번역 없이 예문만 옴'
        : !x || x.length > exMax ? `형식(${exMax}자 이내)`
          : !facts.hasForm(x) ? '예문에 표제어가 없음'
            : !ko || ko.length > koMax ? `번역 형식(${koMax}자 이내)`
              : null);
    if (patch.example_de !== undefined && ko !== (w.example_ko ?? null)) apply('example_ko', ko);
  } else if (ko !== undefined) {
    tryField('example_ko', ko, (x) => (!x || x.length > koMax ? `번역 형식(${koMax}자 이내)` : null));
  }

  if (fix.gender !== undefined)
    tryField('gender', t(fix.gender), (g) => (!GENDERS.includes(g) ? '형식' : !facts.genders?.includes(g) ? `위키낱말사전: ${facts.genders?.join('/') ?? '모름'}` : null));
  if (fix.plural !== undefined)
    tryField('plural', t(fix.plural), (p) => (facts.plural === undefined ? '위키낱말사전에 없음' : p !== facts.plural ? `위키낱말사전: ${facts.plural ?? '복수 없음'}` : null));
  if (fix.level !== undefined)
    tryField('level', t(fix.level), (lv) =>
      // Goethe B1 공식 목록 단어는 레벨을 자동으로 안 바꾼다 — 바뀌면 B1 공부 줄에서 빠진다(최종 검토 반영)
      w.level_src === 'goethe' ? 'Goethe 공식 목록 단어'
      : en ? '영어 레벨은 en-fill 이 매김'
      : !LEVELS.includes(lv) ? '형식'
      : facts.daflex !== lv ? `DAFlex: ${facts.daflexRaw ?? '모름'}`
      : null);

  if (!changes.length) note(`${why} · 고칠 값 없음`);
  return { patch, changes, meaningChanged: v.meaning_changed === true && patch.gloss_ko !== undefined };
}

/**
 * 판정 결과 → POST /api/admin/words 한 줄. 검토했으면 checked, mine 이 아니면 gloss_status checked,
 * 뜻이 바뀌었거나 「그림」 신고면 그림 다시 그리기(Claude 는 그림을 못 보니 신고를 믿는다), 신고는 닫는다.
 */
export function adminItem(w, d) {
  return {
    id: w.id,
    ...d.patch,
    ...(w.gloss_status === 'mine' ? {} : { gloss_status: 'checked' }),
    checked: true,
    image_reset: d.meaningChanged || w.report?.kind === 'image',
    close_reports: Boolean(w.report),
    changes: d.changes.map((c) => ({ ...c, source: w.report ? 'report' : 'review' })),
  };
}

/** 색인이 정상 크기인가(10-15 실측: forms 79k · facts 50k · leipzig 41k). 거의 빈 색인으로 덱 순위를 덮지 않게 */
export function indexLooksSane(ix) {
  const n = (o) => (o && typeof o === 'object' ? Object.keys(o).length : 0);
  return Boolean(ix) && n(ix.forms) >= 30000 && n(ix.facts) >= 20000 && n(ix.leipzig) >= 20000 && n(ix.daflex) >= 20000;
}

/** 일요일 디스코드 요약 */
export function summaryText(st) {
  const pct = st.total ? Math.round((st.checked / st.total) * 100) : 0;
  return `검토한 카드 ${st.checked}/${st.total} (${pct}%)\n이번 주: 고침 ${st.week.applied} · 확인 필요 ${st.week.flagged} · 새 단어(뉴스) ${st.week.news} · 내가 넣은 ${st.week.mine}\n앱 설정 → 고친 카드에서 보고 되돌릴 수 있어요.`;
}

/** 뉴스 받기 결과({곳: 기사 수 | '실패 …'}) → 오류로 알릴 것. 한 곳만 실패면 조용히(다른 곳으로 셈), 다 0·실패면 알림 */
export function newsProblems(stats) {
  const v = Object.entries(stats);
  if (!v.length || v.some(([, x]) => typeof x === 'number' && x > 0)) return [];
  return [`뉴스 못 받음 — ${v.map(([k, x]) => `${k} ${x}`).join(' · ')}`];
}

const NEWS_KEY = /^[^|]{1,60}\|[a-z]+$/; // worker/words.ts putNews 와 같은 규칙
/** countNews 결과 → POST /api/admin/news 줄. 서버가 거절할 줄(60자 넘는 기본형 등)은 미리 빼서 묶음 하나가 통째로 400 나지 않게 */
export function newsItems(counts) {
  return [...counts]
    .filter(([key]) => NEWS_KEY.test(key))
    .map(([key, v]) => ({ key, n: v.n, url: typeof v.url === 'string' && v.url.startsWith('https://') && v.url.length <= 500 ? v.url : null }));
}

// ---------- 예문 속 표제어 낱말(기획 v8 W1, hits.mjs) ----------

/** 찾기 규칙(findWord)으로 예문에서 표제어를 못 찾는 카드만 — AI 에 물을 것 */
export function hitMisses(items) {
  return items.filter((w) => typeof w.example_de === 'string' && w.example_de && !findWord(w.example_de, w.lemma));
}

export function hitsPrompt(list, lang = 'de') {
  if (lang === 'en')
    return `For each English example sentence, list the word(s) in the sentence that are a form of the given lemma: inflected verb (including irregular forms, "rise" in "Prices rose." → ["rose"]), plural, comparative, or every word of a phrasal verb or multi-word expression in sentence order ("take off" in "They took the cover off." → ["took", "off"]; "(put s.th) in a nutshell" in "Gen Z in a nutshell" → ["in", "a", "nutshell"]). Copy each word exactly as written in the sentence, without punctuation. Leave out words that only fill placeholders like s.th, someone, something. If no form of the lemma appears, return [].
Return exactly one object per item, same order, id copied unchanged: {"id": "...", "forms": ["..."]}.
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects.
Items: ${JSON.stringify(list.map((w) => ({ id: w.id, lemma: w.lemma, sentence: w.example_de })))}`;
  return `For each German example sentence, list the word(s) in the sentence that are a form of the given lemma: conjugated verb, participle, inflected noun/adjective, or both parts of a separable verb in sentence order (lemma "aufgeben" in "Ich gebe nicht auf." → ["gebe", "auf"]). Copy each word exactly as written in the sentence, without punctuation. Do not include reflexive pronouns (sich, mich, dich …), articles or auxiliaries. For a multi-word expression (lemma with spaces, e.g. "auf etwas hinweisen" in "Sie wies auf die Risiken hin." → ["wies", "auf", "hin"]), list every word of the expression that appears in the sentence in sentence order, including its own articles and prepositions, but not the words that fill placeholders like etwas or jemanden. If no form of the lemma appears, return [].
Return exactly one object per item, same order, id copied unchanged: {"id": "...", "forms": ["..."]}.
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects.
Items: ${JSON.stringify(list.map((w) => ({ id: w.id, lemma: w.lemma, sentence: w.example_de })))}`;
}

const REFLEXIVE = new Set(['sich', 'mich', 'dich', 'uns', 'euch', 'mir', 'dir']);
/** 첫 낱말로는 안 받는 기능어(관사 · 인칭대명사) — 표제어와 상관없는 낱말을 잘못 적는 일 막기. 분리동사 뒤 조각(auf · an …)은 둘째부터라 괜찮다 */
const NOT_FIRST = new Set(['der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines',
  'ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'ihn', 'ihm', 'ihnen', 'man', 'und', 'oder', 'aber', 'nicht']);
const NEVER = new Set(['nicht', 'kein', 'und', 'oder', 'aber', 'auch', 'noch', 'schon', 'sehr']);
const PUNCT = /^[.,!?;:»«„“"'()\[\]]+|[.,!?;:»«„“"'()\[\]]+$/gu;

/**
 * hitsPrompt 답 → Map(id → 'gebe|auf' 또는 '-'). 낱말은 예문에 정말 있는 것만(앞에서부터 차례로).
 * '-'(다시 안 물음)는 AI 가 「없음」([])이라고 답했을 때만. 꼴이 이상한 답(받을 수 없는 낱말이 섞임 · 예문에 없음 · 순서가 뒤집힘)은
 * 아예 적지 않아 다음 날 다시 묻는다 — 일부만 받아 분리동사 뒤 조각이 조용히 빠지거나 '-' 가 잘못 박히지 않게(검토 반영).
 */
export function acceptHits(arr, list) {
  const byId = new Map(list.map((w) => [w.id, w]));
  const out = new Map();
  for (const o of Array.isArray(arr) ? arr : []) {
    const w = byId.get(o?.id);
    if (!w || out.has(o.id) || !Array.isArray(o.forms)) continue;
    if (o.forms.length === 0) {
      out.set(o.id, HIT_NONE);
      continue;
    }
    // 「gebe auf」처럼 한 칸에 두 낱말이면 쪼갠다
    const raw = o.forms.flatMap((f) => (typeof f === 'string' ? f.trim().split(/\s+/) : [null]));
    const forms = raw.map((f) => (f === null ? null : f.replace(PUNCT, ''))).filter((f) => f === null || !REFLEXIVE.has(f.toLowerCase()));
    // 판 4 과제 18: 표현(띄어쓰기 있는 표제어)은 조각이 더 많고, 표현 자체의 관사 · 대명사로 시작해도 된다(eine Rolle spielen)
    // 조각 수 · 낱자 꼴은 Worker 저장 검사와 같은 함수(shared/cloze.ts hitShapeOk) — 받은 답이 저장에서 거절되지 않게
    const phrase = /\s/.test(w.lemma.trim());
    const lemmaWords = new Set(w.lemma.toLowerCase().split(/\s+/));
    const ok =
      forms.length > 0 &&
      forms.every((f) => f !== null) &&
      hitShapeOk(forms.join('|'), phrase ? HIT_MAX_PHRASE : HIT_MAX_WORD) &&
      (!NOT_FIRST.has(forms[0].toLowerCase()) || (phrase && lemmaWords.has(forms[0].toLowerCase()))) &&
      // 「nicht auf」 같은 답에서 딸려 온 부정어·접속사는 표제어 조각이 아니다
      !forms.some((f) => NEVER.has(f.toLowerCase()) && !w.lemma.toLowerCase().includes(f.toLowerCase())) &&
      hitSpans(w.example_de, forms.join('|')).length === forms.length;
    if (ok) out.set(o.id, forms.join('|'));
  }
  return out;
}

// ---------- 합성어 풀이(v13 L4) ----------

/** 합성어 풀이를 묻는 글(Flash-Lite). 조각 = 표기 그대로 잘라 이어 붙이면 표제어와 같아야 함 · 이음 글자는 따로 link */
export function partsPrompt(list) {
  return `Split each German word into its compound components, for Korean learners.
Rules:
- Cut the word itself: the parts concatenated (ignoring upper/lower case) must equal the word exactly. Do not restore dropped letters or change spelling.
- Linking elements (Fugenelemente) such as "s", "es", "n", "en", "er", "e" between components are their own part with "link": true.
- Write noun components with a capital first letter (as in a dictionary). Prefixes like ver-, be-, ge-, un- and suffixes like -ung, -keit, -lich are NOT components — do not split them off.
- Give each non-link part a short Korean meaning ("ko", max 8 Korean characters).
- If the word is not a compound of at least two independent words, return "parts": [].
Example: Geschwindigkeitsbeschränkung → [{"p":"Geschwindigkeit","ko":"속도"},{"p":"s","link":true},{"p":"Beschränkung","ko":"제한"}]
Return exactly one object per item, same order, id copied unchanged: {"id": "...", "parts": [...]}.
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects.
Items: ${JSON.stringify(list.map((w) => ({ id: w.id, word: w.lemma, meaning_ko: w.gloss_ko ?? undefined })))}`;
}

const PART_RE = /^[A-Za-zÄÖÜäöüß]{1,40}$/;
const LINKS = new Set(['s', 'es', 'n', 'en', 'er', 'e', 'ns', 'ens']);

/**
 * partsPrompt 답 → Map(id → 조각 배열 | []). 받는 것: 이어 붙이면 표제어(대소문자 무시) · 낱자만 · 이음 글자는 짧은 것만 ·
 * 진짜 조각(이음 아님) 둘 이상. [] 는 AI 가 「합성어 아님」이라 답했을 때만(다시 안 물음).
 * 꼴이 이상한 답은 적지 않아 다음 날 다시 묻는다. 띄어쓰기 있는 낱말(숙어)은 받지 않는다.
 */
export function acceptParts(arr, list) {
  const byId = new Map(list.map((w) => [w.id, w]));
  const out = new Map();
  for (const o of Array.isArray(arr) ? arr : []) {
    const w = byId.get(o?.id);
    if (!w || out.has(o.id) || !Array.isArray(o.parts) || /\s/.test(w.lemma)) continue;
    if (o.parts.length === 0) {
      out.set(o.id, []);
      continue;
    }
    const parts = o.parts.map((x) => ({
      p: typeof x?.p === 'string' ? x.p.trim() : '',
      ko: typeof x?.ko === 'string' ? x.ko.trim().slice(0, 30) : undefined,
      link: x?.link === true,
    }));
    if (parts.length > 8 || parts.some((x) => !PART_RE.test(x.p))) continue;
    if (parts.map((x) => x.p).join('').toLowerCase() !== w.lemma.toLowerCase()) continue;
    if (parts.some((x) => x.link && !LINKS.has(x.p.toLowerCase()))) continue;
    const real = parts.filter((x) => !x.link);
    if (real.length < 2 || parts[0].link || parts[parts.length - 1].link) continue;
    out.set(
      o.id,
      parts.map((x) => (x.link ? { p: x.p, link: true } : { p: x.p, ...(x.ko ? { ko: x.ko } : {}) })),
    );
  }
  return out;
}
