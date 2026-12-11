// 판 4 과제 12: 카드와 상세의 문법 줄. 앞말 보라(--prefix), 어간 굵게, 어미 회색, 바뀐 모음 밑줄.
// 카드 뒷면 = 세 기본형 한 줄(J5), 상세 = 세 기본형 + 현재 6칸. 명사는 2격 한 줄. words.gram 이 없으면 아무것도 안 그린다.
import type { Word } from '../shared/api.ts'
import { PERSONS, auxWord, changedVowels, genLine, isVerbGram, splitForm } from '../shared/gram.ts'

type VerbGram = Extract<NonNullable<Word['gram']>, { k: 'v' }>

/** 어간 글자 중 바뀐 모음만 밑줄 */
function Stem({ stem, base, g }: { stem: string; base: string; g: VerbGram }) {
  const ch = new Set(changedVowels(stem, base, g))
  if (!ch.size) return <b className="gm-stem">{stem}</b>
  return (
    <b className="gm-stem">
      {[...stem].map((c, i) => (ch.has(i) ? <u key={i}>{c}</u> : c))}
    </b>
  )
}

/** 동사 꼴 하나를 앞말, (ge), 어간, 어미로 칠한다 */
export function GramForm({ form, g, lemma }: { form: string; g: VerbGram; lemma: string }) {
  let rest = form.trim()
  let pre = ''
  let ge = ''
  let tail = ''
  let base = lemma.replace(/^sich\s+/, '')
  if (g.insep && base.startsWith(g.insep)) base = base.slice(g.insep.length)
  if (g.sep && base.startsWith(g.sep)) base = base.slice(g.sep.length)
  if (g.sep && rest.endsWith(' ' + g.sep)) {
    tail = g.sep
    rest = rest.slice(0, -(g.sep.length + 1))
  } else if (g.sep && rest.startsWith(g.sep) && !rest.includes(' ')) {
    pre = g.sep
    rest = rest.slice(g.sep.length)
  }
  if (g.insep && rest.startsWith(g.insep)) {
    pre += g.insep
    rest = rest.slice(g.insep.length)
  } else if (form === g.pp && rest.startsWith('ge') && rest.length > 4) {
    ge = 'ge'
    rest = rest.slice(2)
  }
  const { stem, end } = splitForm(rest, { ...g, sep: undefined })
  return (
    <span className="gm-form" lang="de">
      {pre && <span className="gm-pre">{pre}</span>}
      {ge && <span className="gm-end">{ge}</span>}
      <Stem stem={stem} base={base} g={{ ...g, sep: undefined }} />
      {end && <span className="gm-end">{end}</span>}
      {tail && (
        <>
          {' '}
          <span className="gm-pre">{tail}</span>
        </>
      )}
    </span>
  )
}

/** 세 기본형 한 줄(카드 뒷면, 상세) 또는 명사 2격 */
export function GramLine({ word, className = 'gm-line' }: { word: Pick<Word, 'lemma' | 'gender' | 'gram' | 'lang'>; className?: string }) {
  const g = word.gram
  if (!g || word.lang === 'en') return null
  if (!isVerbGram(g)) {
    const gen = genLine(g, word.gender)
    return gen ? (
      <p className={className} data-gram-line>
        <span className="gm-k">2격</span> <span lang="de">{gen}</span>
      </p>
    ) : null
  }
  const aux = auxWord(g.aux)
  return (
    <p className={className} data-gram-line aria-label={`동사 3기본형 ${g.p3}, ${g.pret}, ${aux} ${g.pp}`}>
      <GramForm form={g.p3} g={g} lemma={word.lemma} />
      {', '}
      <GramForm form={g.pret} g={g} lemma={word.lemma} />
      {', '}
      {aux && <span className="gm-aux" lang="de">{aux} </span>}
      <GramForm form={g.pp} g={g} lemma={word.lemma} />
    </p>
  )
}

/** 현재 6칸(상세만) */
export function PresTable({ word }: { word: Pick<Word, 'lemma' | 'gram' | 'lang'> }) {
  const g = word.gram
  if (!isVerbGram(g) || !g.pres || word.lang === 'en') return null
  return (
    <table className="gm-pres" aria-label="현재형">
      <tbody>
        {[0, 1, 2].map((r) => (
          <tr key={r}>
            {[r, r + 3].map((i) => (
              <td key={i}>
                <span className="gm-person" lang="de">{PERSONS[i]}</span> <GramForm form={g.pres![i]} g={g} lemma={word.lemma} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
