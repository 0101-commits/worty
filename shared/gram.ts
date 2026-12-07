// 판 4 문법 줄 글(앱 카드, 상세, 넣기 화면, 해설이 같이 쓴다). words.gram(scripts/words/gram.lib.mjs) 을 읽기만 한다.
import type { WordGram } from './api.ts'

type VerbGram = Extract<WordGram, { k: 'v' }>

export const isVerbGram = (g: WordGram | null | undefined): g is VerbGram => g?.k === 'v'

/** 완료 조동사: h = hat, s = ist, hs = hat/ist */
export const auxWord = (aux: VerbGram['aux']) => (aux === 's' ? 'ist' : aux === 'hs' ? 'hat/ist' : aux === 'h' ? 'hat' : '')

/** 세 기본형 한 줄: 「nimmt zu, nahm zu, hat zugenommen」 */
export function partsLine(g: WordGram | null | undefined): string | null {
  if (!isVerbGram(g)) return null
  const aux = auxWord(g.aux)
  return `${g.p3}, ${g.pret}, ${aux ? aux + ' ' : ''}${g.pp}`
}

/** 명사 2격 한 줄: 「des Plans」(관사는 사전 성으로) */
export function genLine(g: WordGram | null | undefined, gender: string | null | undefined): string | null {
  if (g?.k !== 'n' || !g.gen) return null
  const art = gender === 'die' ? 'der' : gender === 'der' || gender === 'das' ? 'des' : ''
  return art ? `${art} ${g.gen}` : g.gen
}

export const PERSONS = ['ich', 'du', 'er/sie/es', 'wir', 'ihr', 'sie/Sie'] as const

/**
 * 현재형 한 칸을 앞말, 어간, 어미로 나눈다(상세 6칸, 카드 줄 색).
 * 떨어지는 앞말은 뒤 조각(「nimmt zu」 → 어간 nimm, 어미 t, 앞말 zu). 어미는 -e, -st, -t, -en, -n 중 가장 긴 것
 */
export function splitForm(form: string, g: VerbGram): { stem: string; end: string; sep: string } {
  let w = form.trim()
  let sep = ''
  if (g.sep && w.endsWith(' ' + g.sep)) {
    sep = g.sep
    w = w.slice(0, -(g.sep.length + 1))
  }
  const end = ['est', 'st', 'en', 'et', 'e', 't', 'n'].find((e) => w.length > e.length + 1 && w.endsWith(e)) ?? ''
  return { stem: end ? w.slice(0, -end.length) : w, end, sep }
}

/**
 * 기본형과 비교해 바뀐 모음(nehmen → nimmt 의 i). 어간 안 위치를 돌려준다(밑줄용). 못 찾으면 []
 * 기본형 어간 = 앞말과 -en/-n 을 뗀 것. 같은 자리 글자가 모음이고 다르면 바뀐 것으로 본다
 */
export function changedVowels(stem: string, lemma: string, g: VerbGram): number[] {
  let base = lemma.replace(/^sich\s+/, '')
  const pre = g.sep ?? ''
  if (pre && base.startsWith(pre)) base = base.slice(pre.length)
  base = base.replace(/e?n$/, '')
  const out: number[] = []
  const V = /[aeiouäöü]/i
  for (let i = 0; i < Math.min(stem.length, base.length); i++) {
    if (V.test(stem[i]) && stem[i] !== base[i]) out.push(i)
  }
  return out
}
