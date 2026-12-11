// 판 4 과제 9: 관사 끝말 규칙과 합성어 마지막 조각 규칙.
// 사전 관사(words.gender)가 늘 먼저다. 이 표는 해설 「왜」 한 줄과 힌트에만 쓰고 정답을 바꾸지 않는다.
// 규칙과 사전이 다르면 「예외」로 보여 준다(der Moment, die Firma 처럼).
import type { WordPart } from './api.ts'

export type Art = 'der' | 'die' | 'das'

export interface EndingRule {
  end: string
  art: Art
}

// 긴 끝말부터 맞춘다(-schaft 가 -aft 보다 먼저). 예외가 흔한 끝말(-nis, -ent, -um, -el, -er)은 넣지 않는다.
export const ENDING_RULES: EndingRule[] = [
  { end: 'schaft', art: 'die' },
  { end: 'ismus', art: 'der' },
  { end: 'heit', art: 'die' },
  { end: 'keit', art: 'die' },
  { end: 'tion', art: 'die' },
  { end: 'sion', art: 'die' },
  { end: 'chen', art: 'das' },
  { end: 'lein', art: 'das' },
  { end: 'ment', art: 'das' },
  { end: 'erei', art: 'die' },
  { end: 'itis', art: 'die' },
  { end: 'ling', art: 'der' },
  { end: 'ung', art: 'die' },
  { end: 'tät', art: 'die' },
  { end: 'enz', art: 'die' },
  { end: 'anz', art: 'die' },
  { end: 'ium', art: 'das' },
  { end: 'tum', art: 'das' },
  { end: 'ist', art: 'der' },
  { end: 'ant', art: 'der' },
  { end: 'eur', art: 'der' },
  { end: 'age', art: 'die' },
  { end: 'ik', art: 'die' },
  { end: 'ie', art: 'die' },
  { end: 'ur', art: 'die' },
  { end: 'or', art: 'der' },
  { end: 'är', art: 'der' },
  { end: 'ig', art: 'der' },
  { end: 'ma', art: 'das' },
]

// 끝 글자가 맞아도 뒷말이 아니라 어간인 낱말(der Sprung, der Schwung, die Frist 와 그 합성어)
const STEMS = ['sprung', 'schwung', 'frist']

const lower = (s: string) => s.toLocaleLowerCase('de')

/** 사전 관사 칸('der', 'die/das' …) → 하나일 때만 그 관사 */
export function soleArticle(gender: string | null | undefined): Art | null {
  const gs = String(gender ?? '')
    .toLowerCase()
    .split(/[/,\s]+/)
    .filter((g): g is Art => g === 'der' || g === 'die' || g === 'das')
  return new Set(gs).size === 1 ? gs[0] : null
}

/** 낱말 하나의 끝말 규칙(없으면 null). 짧은 낱말과 어간이 같은 꼴은 건너뛴다 */
export function endingRule(lemma: string): EndingRule | null {
  const w = lower(lemma.trim())
  if (!w || /\s/.test(w)) return null
  if (STEMS.some((x) => w.endsWith(x))) return null
  for (const r of ENDING_RULES) {
    if (!w.endsWith(r.end)) continue
    return w.length < r.end.length + 2 ? null : r
  }
  return null
}

/** 합성어 마지막 조각(이음 글자는 뺌). 조각이 둘 미만이면 null */
export function lastPart(parts: WordPart[] | null | undefined): string | null {
  const real = (parts ?? []).filter((p) => !p.link && p.p?.trim())
  if (real.length < 2) return null
  const p = real[real.length - 1].p.trim()
  return p ? p.charAt(0).toLocaleUpperCase('de') + p.slice(1) : null
}

export type ArticleWhy =
  | { kind: 'ending'; end: string; art: Art; ok: boolean }
  | { kind: 'compound'; last: string; art: Art; ok: boolean; end?: string }

/**
 * 관사가 왜 그런지(해설 한 줄 재료). 사전 관사가 하나가 아니면 null.
 * lookup(낱말) = 덱 안 다른 단어의 사전 관사(없으면 null). 합성어는 마지막 조각을 먼저 본다.
 */
export function articleWhy(
  w: { lemma: string; gender: string | null; pos?: string; parts?: WordPart[] | null },
  lookup?: (lemma: string) => string | null | undefined,
): ArticleWhy | null {
  if (w.pos && w.pos !== 'noun') return null
  const actual = soleArticle(w.gender)
  if (!actual) return null
  const last = lastPart(w.parts)
  if (last) {
    const known = soleArticle(lookup?.(last))
    if (known) return { kind: 'compound', last, art: known, ok: known === actual }
    const r = endingRule(last)
    if (r) return { kind: 'compound', last, art: r.art, ok: r.art === actual, end: r.end }
  }
  const r = endingRule(w.lemma)
  if (!r) return null
  return { kind: 'ending', end: r.end, art: r.art, ok: r.art === actual }
}

/** 해설 한 줄(한국어). 맞는 규칙이면 규칙을, 다르면 예외라고 적는다 */
export function articleWhyText(why: ArticleWhy | null, actual?: string | null): string | null {
  if (!why) return null
  const a = soleArticle(actual ?? null)
  if (why.kind === 'ending') {
    return why.ok ? `-${why.end}로 끝나는 명사는 대개 ${why.art}` : `-${why.end}로 끝나면 대개 ${why.art}지만 이 단어는 ${a ?? '다른 관사'}(예외)`
  }
  return why.ok
    ? `합성어는 마지막 조각을 따른다: ${why.art} ${why.last}`
    : `합성어는 대개 마지막 조각(${why.art} ${why.last})을 따르지만 이 단어는 ${a ?? '다른 관사'}(예외)`
}

/** 사전 관사가 없을 때만 쓰는 짐작(넣기 화면 기본값). 사전 관사가 있으면 그것을 돌려준다 */
export function guessArticle(lemma: string, gender?: string | null, parts?: WordPart[] | null, lookup?: (l: string) => string | null | undefined): Art | null {
  const dict = soleArticle(gender)
  if (dict) return dict
  const last = lastPart(parts)
  if (last) {
    const known = soleArticle(lookup?.(last))
    if (known) return known
  }
  return endingRule(last ?? lemma)?.art ?? null
}
