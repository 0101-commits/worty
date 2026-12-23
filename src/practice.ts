// 학습 방식 틀(기획 v8 과제 4): 재료(배운 카드 + 보기 재료) → 문제 만들기 → 결과.
// 새 방식을 넣을 때는 여기 MODES 에 한 줄 + 문제 만들기 한 개, 화면은 screens/Quiz.tsx 에 문제 꼴 하나(세션 · 연습 공용).
// React 없음(시험에서 바로 부른다).
import type { DeckItem, PoolWord, PracticeMode } from '../shared/api.ts'
import { tl } from './lang.ts'
import { findWord } from '../shared/cloze.ts'
import { isWeak, shuffle } from './deck.ts'
import { MODE_NAME } from './text.ts'
import { articleWhy, articleWhyText, endingRule } from '../shared/gender.ts'
import { partsLine } from '../shared/gram.ts'

export interface ModeInfo {
  title: string
  desc: string
  /** 목록 아이콘 칸 글자 */
  short: string
}
export const MODES: Record<PracticeMode, ModeInfo> = {
  cloze: { title: MODE_NAME.cloze, desc: '예문 빈칸에 맞는 단어를 4개 중에서 고르기', short: '빈칸' },
  match: { title: MODE_NAME.match, get desc() { return tl('독일어 5개와 뜻 5개를 짝지어 누르기') }, short: '짝' },
  meaning: { title: MODE_NAME.meaning, get desc() { return tl('독일어를 보고 뜻 고르기') }, short: '뜻' },
  meaning_rev: { title: MODE_NAME.meaning, get desc() { return tl('뜻을 보고 독일어 고르기') }, short: '뜻' },
  write: { title: MODE_NAME.write, get desc() { return tl('뜻을 보고 독일어 쓰기') }, short: '쓰기' },
  // v14 L3: 소리만 듣고 뜻 고르기(기기 내장 독일어 음성, src/tts.ts). 답한 뒤에 글자가 보인다
  listen: { title: MODE_NAME.listen, desc: '소리를 듣고 뜻 고르기', short: '듣기' },
}

/** 보기 하나. id = 단어 id(정답 판정), text = 보이는 글, word = 그 보기 단어(답한 뒤 뜻·독일어를 보여 준다) */
export interface Choice {
  id: string
  text: string
  word: PoolWord
}
/** 4지선다(예문 빈칸 · 뜻 고르기 · 독일어 고르기) */
export interface ChoiceQ {
  mode: 'cloze' | 'meaning' | 'meaning_rev' | 'listen'
  item: DeckItem
  choices: Choice[]
  /** 예문 빈칸: 빈칸 앞 · 예문 속 실제 꼴 · 빈칸 뒤 */
  cloze?: { before: string; hit: string; after: string }
  /** 판 4: 보기가 예문 꼴(기본형 아님) */
  form?: true
}
/** 짝 맞추기: 단어 3~5개, 왼쪽 독일어 · 오른쪽 뜻(따로 섞음). 짝 판정은 id 로 */
export interface MatchQ {
  mode: 'match'
  items: DeckItem[]
  left: Choice[]
  right: Choice[]
}
/** 독일어 쓰기: 뜻을 보고 직접 입력. 보기는 없음 */
export interface WriteQ {
  mode: 'write'
  item: DeckItem
}
export type Question = ChoiceQ | MatchQ | WriteQ

/** 짝 맞추기 한 판의 단어 수(마지막 판은 MATCH_MIN 까지 적을 수 있음) */
export const MATCH_SIZE = 5
const MATCH_MIN = 3

/** 움라우트·ß 를 풀어 소문자로(worker/notify.ts 와 같은 규칙) */
const fold = (s: string) => s.toLowerCase().replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u').replace(/ß/g, 'ss')
const bare = (lemma: string) => lemma.replace(/^sich\s+/i, '')

/**
 * 예문을 빈칸 앞 · 실제 꼴 · 뒤로. 못 찾거나 빈칸 밖에 같은 낱말·어간이 남아 정답이 보이면 null
 * (아침 알림 빈칸 문제 pickCloze 와 같은 거르기).
 */
export function clozeParts(de: string, lemma: string, hit?: string | null): ChoiceQ['cloze'] | null {
  const at = findWord(de, lemma, hit)
  if (!at) return null
  const before = de.slice(0, at[0])
  const after = de.slice(at[1])
  const base = fold(bare(lemma))
  const rest = fold(before + ' ' + after)
  if (rest.includes(base)) return null
  const stem = base.length >= 5 ? base.slice(0, 5) : null
  if (stem && (rest.match(/[a-z]+/g) ?? ([] as string[])).some((t) => t.startsWith(stem))) return null
  return { before, hit: de.slice(at[0], at[1]), after }
}

/** 관사 붙인 독일어(명사) */
export const withArticle = (w: Pick<PoolWord, 'lemma' | 'gender' | 'pos'>) =>
  w.pos === 'noun' && w.gender && ['der', 'die', 'das'].includes(w.gender) ? `${w.gender} ${w.lemma}` : w.lemma

/** 뜻 조각(「, 」로 나뉜 것) — 보기끼리 뜻이 겹치면 정답이 둘이 된다 */
const glossParts = (g: string | null) => new Set((g ?? '').split(/[,·;/]/).map((x) => x.trim()).filter(Boolean))
const overlaps = (a: Set<string>, b: Set<string>) => [...a].some((g) => b.has(g))

/** 카드 단어 → 보기 재료 꼴 */
export const poolOf = (w: DeckItem['word']): PoolWord => ({ id: w.id, lemma: w.lemma, pos: w.pos, gender: w.gender, gloss_ko: w.gloss_ko, lang: w.lang, gram: w.gram ?? null, plural: w.plural })

/**
 * 오답 3개: 같은 품사 먼저, 모자라면 다른 품사. 정답과 표제어 · 뜻 조각이 겹치는 것, 서로 같은 글은 뺀다.
 * text = 보이는 글(빈칸 = 기본형, 뜻 고르기 = 뜻, 독일어 고르기 = 관사 붙인 독일어). 3개를 못 채우면 null
 */
export function distractors(
  item: DeckItem,
  pool: PoolWord[],
  text: (w: PoolWord) => string | null,
  rand: () => number = Math.random,
  prefer: (p: PoolWord) => boolean = () => false,
): Choice[] | null {
  const w = item.word
  const ans = glossParts(w.gloss_ko)
  const answerText = text(w)
  if (!answerText) return null
  const ok = (p: PoolWord) => p.id !== w.id && fold(bare(p.lemma)) !== fold(bare(w.lemma)) && !overlaps(glossParts(p.gloss_ko), ans)
  // 판 4 과제 13: 앞말만 다른 동사, 같은 끝말 명사를 먼저(섞은 뒤 앞으로 모음)
  const mixed = shuffle(pool.filter((p) => p.pos === w.pos && ok(p)), rand)
  const same = [...mixed.filter(prefer), ...mixed.filter((p) => !prefer(p))]
  const other = shuffle(pool.filter((p) => p.pos !== w.pos && ok(p)), rand)
  const seen = new Set([answerText])
  const out: Choice[] = []
  for (const p of [...same, ...other]) {
    const t = text(p)
    if (!t || seen.has(t)) continue
    seen.add(t)
    out.push({ id: p.id, text: t, word: p })
    if (out.length === 3) return out
  }
  return null
}

/** 4지선다 문제 하나. 못 만들면 null(예문 없음 · 예문에서 단어를 못 찾음 · 보기 모자람) */
export function makeQuestion(mode: ChoiceQ['mode'], item: DeckItem, pool: PoolWord[], rand: () => number = Math.random): ChoiceQ | null {
  const w = item.word
  if (mode === 'cloze') {
    if (!w.example_de) return null
    const cloze = clozeParts(w.example_de, w.lemma, w.example_hit)
    if (!cloze) return null
    const prefer = preferFor(w)
    // 판 4 과제 13: 예문 꼴(zugenommen)이면 보기 넷을 같은 꼴로. 하나라도 그 꼴이 없으면 기본형 보기로
    const slot = cloze.hit.toLowerCase() !== bare(w.lemma).toLowerCase() ? slotOf(w, cloze.hit) : null
    const right = slot ? formAt(w, slot) : null
    if (slot && right) {
      const asForm = distractors(item, pool, (p) => formAt(p, slot), rand, prefer)
      if (asForm) return { mode, item, cloze, form: true, choices: shuffle([{ id: w.id, text: right, word: poolOf(w) }, ...asForm], rand) }
    }
    const wrong = distractors(item, pool, (p) => p.lemma, rand, prefer)
    return wrong ? { mode, item, cloze, choices: shuffle([{ id: w.id, text: w.lemma, word: poolOf(w) }, ...wrong], rand) } : null
  }
  if (!w.gloss_ko) return null
  const text = mode === 'meaning' || mode === 'listen' ? (p: PoolWord) => p.gloss_ko : (p: PoolWord) => withArticle(p)
  const wrong = distractors(item, pool, text, rand)
  const right = text(w)
  return wrong && right ? { mode, item, choices: shuffle([{ id: w.id, text: right, word: poolOf(w) }, ...wrong], rand) } : null
}

/** 한 판에 같이 두면 짝이 둘이 되는 두 단어: 표제어 · 보이는 독일어 · 뜻(조각)이 겹침 */
export const clash = (a: DeckItem['word'], b: DeckItem['word']) =>
  fold(bare(a.lemma)) === fold(bare(b.lemma)) || withArticle(a) === withArticle(b) || overlaps(glossParts(a.gloss_ko), glossParts(b.gloss_ko))

/**
 * 짝 맞추기 판들: 뜻 있는 카드를 섞어 단어 n 개까지, 판 크기는 고르게(7개 → 4 + 3). 한 판 안에는 서로 겹치는 단어를 안 넣는다.
 * 겹쳐서 못 넣은 판이 MATCH_MIN 보다 적으면 버린다.
 */
export function makeMatches(items: DeckItem[], n: number, rand: () => number = Math.random): MatchQ[] {
  const cands = shuffleWeakFirst(items.filter((it) => it.word.gloss_ko), n, rand)
  const take = Math.min(n, cands.length)
  if (take < MATCH_MIN) return []
  const k = Math.ceil(take / MATCH_SIZE)
  const cap = Math.ceil(take / k)
  const groups: DeckItem[][] = Array.from({ length: k }, () => [])
  for (const it of cands) {
    const g = groups.find((g) => g.length < cap && g.every((o) => !clash(o.word, it.word)))
    if (g) g.push(it)
    if (groups.every((g) => g.length >= cap)) break
  }
  return groups
    .filter((g) => g.length >= MATCH_MIN)
    .map((g) => {
      const pairs = g.map((it) => ({ it, word: poolOf(it.word) }))
      return {
        mode: 'match' as const,
        items: g,
        left: shuffle(pairs.map((p) => ({ id: p.word.id, text: withArticle(p.word), word: p.word })), rand),
        right: shuffle(pairs.map((p) => ({ id: p.word.id, text: p.word.gloss_ko!, word: p.word })), rand),
      }
    })
}

/** 정해 둔 단어들로 짝 맞추기 한 판(세션용: 다시 나누지 않는다 — 단어마다 채점 하나가 꼭 나오게). 서로 겹치는 단어는 부르는 쪽이 거른다 */
export function matchOf(items: DeckItem[], rand: () => number = Math.random): MatchQ {
  const pairs = items.map((it) => poolOf(it.word))
  return {
    mode: 'match',
    items,
    left: shuffle(pairs.map((w) => ({ id: w.id, text: withArticle(w), word: w })), rand),
    right: shuffle(pairs.map((w) => ({ id: w.id, text: w.gloss_ko ?? '', word: w })), rand),
  }
}

/** 섞은 뒤 약한 단어(잊은 4번 이상)를 앞으로 — 단, 앞에 서는 약한 단어는 문제 수 n 의 절반(올림)까지. 나머지 약한 단어는 일반 단어 뒤로 */
const shuffleWeakFirst = (items: DeckItem[], n: number, rand: () => number) => {
  const all = shuffle(items, rand)
  const weak = all.filter((it) => isWeak(it.card))
  const cap = Math.ceil(n / 2)
  return [...weak.slice(0, cap), ...all.filter((it) => !isWeak(it.card)), ...weak.slice(cap)]
}

/** 재료에서 문제 n 개(만들 수 있는 것만, 순서는 섞어서, 약한 단어 먼저). 짝 맞추기는 n = 단어 수 */
export function makeQuestions(mode: PracticeMode, items: DeckItem[], pool: PoolWord[], n: number, rand: () => number = Math.random): Question[] {
  if (mode === 'match') return makeMatches(items, n, rand)
  if (mode === 'write') {
    const out: WriteQ[] = []
    for (const it of shuffleWeakFirst(items, n, rand)) {
      if (!it.word.gloss_ko) continue
      out.push({ mode, item: it })
      if (out.length >= n) break
    }
    return out
  }
  const out: ChoiceQ[] = []
  for (const it of shuffleWeakFirst(items, n, rand)) {
    const q = makeQuestion(mode as ChoiceQ['mode'], it, pool, rand)
    if (q) out.push(q)
    if (out.length >= n) break
  }
  return out
}

/** 문제에 든 단어 수(짝 맞추기는 판마다 여러 개) */
export const wordsIn = (q: Question) => (q.mode === 'match' ? q.items.length : 1)

const ARTICLES = ['der', 'die', 'das']
/** 쓰기 비교용: fold 에 더해 ae·oe·ue 도 ä·ö·ü 와 같게(ä→a 로 풀어 쓴 것과 ae 로 쓴 것 모두 맞으로) */
const normWrite = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')
const UML: Record<string, string> = { ä: '(?:ä|ae)', ö: '(?:ö|oe)', ü: '(?:ü|ue)', ß: '(?:ß|ss)' }
/**
 * 쓰기 비교: 정답에 ä·ö·ü·ß 가 있는 자리만 ae·oe·ue·ss 로 써도 맞음.
 * 움라우트를 a·o·u 로 빼먹거나(Mutter ≠ Mütter) 정답에 없는 ae·ue 로 쓰면(Feur ≠ Feuer) 틀림
 */
const sameWrite = (target: string, input: string) =>
  new RegExp(`^${normWrite(target).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[äöüß]/g, (c) => UML[c])}$`).test(normWrite(input))

/**
 * 쓰기 정답 판정: 표제어(sich 는 빼고 봐준다) · 복수형(데이터에 있으면)을 관사 있이/없이, 대소문자·앞뒤 공백 무시,
 * ä/ae · ö/oe · ü/ue · ß/ss 같게(정답 자리만). 관사를 썼는데 단어의 관사와 다르면 틀림(복수는 die)
 */
export function checkWrite(item: DeckItem, input: string): boolean {
  const w = item.word
  const words = input.trim().split(/\s+/)
  const art = ARTICLES.includes(words[0]?.toLowerCase()) && words.length > 1 ? words.shift()!.toLowerCase() : null
  const got = words.join(' ')
  if (!normWrite(got)) return false
  // 표제어 자체가 관사로 시작하는 낱말은 통째로도 비교
  if (sameWrite(bare(w.lemma), bare(input))) return true
  const genders = w.pos === 'noun' && w.gender ? w.gender.toLowerCase().split(/[/,\s]+/).filter((g) => ARTICLES.includes(g)) : []
  if (sameWrite(bare(w.lemma), got) && (!art || !genders.length || genders.includes(art))) return true
  const plurals = w.plural ? w.plural.split(/[,/;]/).map((p) => p.replace(/^\s*(der|die|das)\s+/i, '')).filter((p) => p.trim()) : []
  return plurals.some((p) => sameWrite(p, got)) && (!art || art === 'die')
}

// ── 판 4 과제 13~15: 보기를 예문 꼴로, 오답 순서, 「왜」 한 줄, 쓰기에서 활용형 받기 ──

/** 예문 속 꼴이 문법 칸의 어느 자리인지(동사 세 기본형, 현재 칸, 명사 2격, 복수) */
export type Slot = { k: 'p3' | 'pret' | 'pp' | 'gen' | 'pl' } | { k: 'pres'; i: number }
const SLOT_KO: Record<Slot['k'], string> = { p3: '3인칭 현재', pret: '과거', pp: '과거분사', pres: '현재', gen: '2격', pl: '복수' }
const PRES_KO = ['ich', 'du', 'er/sie/es', 'wir', 'ihr', 'sie/Sie']
const low = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()

export function slotOf(w: Pick<PoolWord, 'gram' | 'plural' | 'pos'>, hit: string): Slot | null {
  const h = low(hit)
  const g = w.gram
  if (!h || !g) return null
  if (g.k === 'v') {
    // 두 조각(nimmt … zu)으로 갈린 예문은 앞 조각만 빈칸이라 앞말만 다른 보기와 같아진다 → 한 낱말 꼴만
    if (low(g.pp) === h) return { k: 'pp' }
    if (!g.sep && low(g.p3) === h) return { k: 'p3' }
    if (!g.sep && low(g.pret) === h) return { k: 'pret' }
    const i = g.sep ? -1 : (g.pres ?? []).findIndex((x) => low(x) === h)
    return i >= 0 ? { k: 'pres', i } : null
  }
  if (low(g.gen) === h && low(w.plural) !== h) return { k: 'gen' }
  if (w.pos === 'noun' && low(w.plural) === h) return { k: 'pl' }
  return null
}

/** 그 자리의 꼴(없으면 null) */
export function formAt(w: Pick<PoolWord, 'gram' | 'plural'>, s: Slot): string | null {
  const g = w.gram
  if (s.k === 'pl') return w.plural?.split(/[,/;]/)[0].trim() || null
  if (!g) return null
  if (g.k === 'n') return s.k === 'gen' ? g.gen ?? null : null
  if (s.k === 'pres') return g.sep ? null : g.pres?.[s.i] ?? null
  if (s.k === 'gen') return null
  const f = g[s.k]
  return f && !(g.sep && s.k !== 'pp') ? f : null
}

const VPRE = ['zurück', 'zusammen', 'weiter', 'durch', 'über', 'unter', 'nach', 'fest', 'fort', 'hin', 'her', 'los', 'mit', 'vor', 'weg', 'auf', 'aus', 'bei', 'ein', 'an', 'ab', 'um', 'zu', 'miss', 'emp', 'ent', 'ver', 'zer', 'be', 'er', 'ge']
/** 앞말을 뗀 동사 뿌리(zunehmen, annehmen → nehmen) */
export const verbRoot = (lemma: string) => {
  const b = bare(lemma).toLowerCase()
  const p = VPRE.find((x) => b.startsWith(x) && b.length - x.length >= 4)
  return p ? b.slice(p.length) : b
}

/** 먼저 고를 오답: 앞말만 다른 동사, 같은 끝말 명사(-ung, -heit …) */
export function preferFor(w: Pick<PoolWord, 'lemma' | 'pos'>): (p: PoolWord) => boolean {
  if (w.pos === 'verb') {
    const r = verbRoot(w.lemma)
    return (p) => p.pos === 'verb' && verbRoot(p.lemma) === r
  }
  if (w.pos === 'noun') {
    const e = endingRule(w.lemma)?.end
    return (p) => Boolean(e) && p.pos === 'noun' && endingRule(p.lemma)?.end === e
  }
  return () => false
}

/** 글자 몇 개를 바꾸면 같아지나(limit 을 넘으면 limit + 1) */
export function editDistance(a: string, b: string, limit = 2): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = row
  }
  return Math.min(prev[b.length], limit + 1)
}

/** 헷갈리기 쉬운 단어 하나: 앞말만 다른 동사 → 글자가 한둘만 다른 단어. 없으면 null */
export function lookalike(w: Pick<PoolWord, 'id' | 'lemma' | 'pos' | 'gloss_ko'>, pool: PoolWord[]): PoolWord | null {
  const me = low(bare(w.lemma))
  const others = pool.filter((p) => p.id !== w.id && p.gloss_ko && p.gloss_ko !== w.gloss_ko && !/\s/.test(bare(p.lemma)) && low(bare(p.lemma)) !== me)
  if (/\s/.test(me)) return null
  if (w.pos === 'verb') {
    const r = verbRoot(w.lemma)
    const v = others.find((p) => p.pos === 'verb' && verbRoot(p.lemma) === r)
    if (v) return v
  }
  if (me.length < 5) return null
  const near = others.map((p) => ({ p, d: editDistance(me, low(bare(p.lemma))) })).filter((x) => x.d <= 2 && low(bare(x.p.lemma)).length >= 5)
  return near.sort((a, b) => a.d - b.d || (a.p.lemma < b.p.lemma ? -1 : 1))[0]?.p ?? null
}

/** 「왜」 한 줄: 예문 꼴이면 무슨 꼴인지, 명사는 관사 규칙, 동사는 세 기본형 */
export function whyLine(w: Pick<PoolWord, 'lemma' | 'pos' | 'gender' | 'gram' | 'plural'> & { parts?: DeckItem['word']['parts'] }, hit?: string | null, pool: PoolWord[] = []): string | null {
  const s = hit ? slotOf(w, hit) : null
  const lookup = (l: string) => pool.find((p) => p.lemma === l)?.gender ?? null
  if (s) {
    const name = s.k === 'pres' ? `${PRES_KO[s.i]} 현재` : SLOT_KO[s.k]
    const tail = w.pos === 'verb' ? partsLine(w.gram) : null
    return `${low(hit) === low(formAt(w, s)) ? formAt(w, s) : hit} = ${bare(w.lemma)}의 ${name}${tail ? ` (${tail})` : ''}`
  }
  if (w.pos === 'noun') return articleWhyText(articleWhy({ lemma: w.lemma, gender: w.gender, pos: 'noun', parts: w.parts }, lookup), w.gender)
  return partsLine(w.gram)
}

/** 쓰기: 기본형 대신 활용형(nahm, zugenommen, Pläne)으로 쓴 꼴이면 그 꼴. 아니면 null */
export function writeForm(item: DeckItem, input: string): string | null {
  const w = item.word
  const g = w.gram
  // 명사 2격, 복수는 정답으로 치지 않는다(복수는 checkWrite 가 관사 규칙과 함께 본다) → 동사만
  if (!g || g.k !== 'v') return null
  const got = input.trim()
  const cands = [g.p3, g.pret, g.pp, ...(g.pres ?? [])]
  return cands.find((f) => f && sameWrite(f, got)) ?? null
}
