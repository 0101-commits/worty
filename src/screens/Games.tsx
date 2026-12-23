// 놀이 셋(개편 5단계): 선로 고르기(관사) · 안내 방송(듣기) · 객차 잇기(합성어). 다섯 문제, 시간 제한 없음.
// 복습 일정도 기차도 움직이지 않는다. 안내 방송만 듣기 연습 기록에 적는다(다른 연습과 같은 길)
import { useEffect, useState } from 'react'
import type { DeckItem, PoolWord, WordPart } from '../../shared/api.ts'
import { articleWhy, articleWhyText, soleArticle, type Art } from '../../shared/gender.ts'
import { api } from '../api.ts'
import { shuffle } from '../deck.ts'
import { useAsync } from '../hooks.ts'
import { hyphenate } from '../hyphen.ts'
import { IconSpeaker } from '../k/icons.tsx'
import { Button, Skeleton } from '../k/index.tsx'
import { lookalike } from '../practice.ts'
import { linkTo, navigate } from '../router.ts'
import { T } from '../text.ts'
import { speak } from '../tts.ts'
import { Emoji, ErrorBox, Lemma, Top } from '../ui.tsx'
import './games.css'
import './session.css'

export const GAMES = [
  { k: 'rail', name: '선로 고르기', desc: '단어를 맞는 관사 선로로 보내요' },
  { k: 'listen', name: '안내 방송', desc: '듣고 어떤 단어인지 골라요' },
  { k: 'cars', name: '객차 잇기', desc: '조각을 이어 긴 단어를 만들어요' },
] as const
type Key = (typeof GAMES)[number]['k']
const N = 5
const ARTS = ['der', 'die', 'das'] as const

/** 객차 잇기에 쓸 수 있는 단어: 뜻 있는 조각이 둘 이상이고 마지막 조각에도 뜻이 있음 */
const joints = (parts: WordPart[] | null | undefined) => (parts ?? []).filter((p) => !p.link)
export const carOk = (it: DeckItem) => {
  const ps = joints(it.word.parts)
  return it.word.pos === 'noun' && ps.length >= 2 && !!ps[ps.length - 1].ko && !!it.word.gloss_ko && it.word.parts![it.word.parts!.length - 1] === ps[ps.length - 1]
}

interface Round {
  items: DeckItem[]
  pool: PoolWord[]
}
async function load(g: Key): Promise<Round> {
  if (g === 'rail') {
    const [r, p] = await Promise.all([api.artikel(20), api.practice('all', 1).catch(() => null)])
    return { items: shuffle(r.items.filter((it) => soleArticle(it.word.gender))).slice(0, N), pool: p?.pool ?? [] }
  }
  // 합성어는 드물어 여러 장을 받아 고른다
  const r = await api.practice('all', 50)
  if (g === 'cars') return { items: r.items.filter(carOk).slice(0, N), pool: r.pool }
  return { items: shuffle(r.items.filter((it) => it.word.gloss_ko && !/\s/.test(it.word.lemma))).slice(0, N), pool: r.pool }
}

export default function Games({ g }: { g: string }) {
  const game = GAMES.find((x) => x.k === g) ?? GAMES[0]
  const [round, setRound] = useState(0)
  const r = useAsync(() => load(game.k), [game.k, round])
  const min = game.k === 'cars' ? 3 : 1
  return (
    <>
      <Top title={game.name} back="/today" />
      <main className="page q-page gm">
        {r.error ? (
          <ErrorBox error={r.error} onRetry={r.reload} />
        ) : !r.data || r.loading ? (
          <Skeleton variant="rectangle" width="100%" height={360} radius={20} />
        ) : r.data.items.length < min ? (
          <section className="empty">
            <Emoji name="think" size={140} />
            <h2>{game.k === 'cars' ? '이을 단어가 아직 모자라요' : '배운 단어가 아직 모자라요'}</h2>
            <p>{game.k === 'cars' ? '조각 풀이가 있는 단어를 세 개 넘게 배우면 열려요' : '오늘 공부를 먼저 하고 다시 와 주세요'}</p>
          </section>
        ) : (
          <Play key={round} g={game.k} d={r.data} onAgain={() => setRound((n) => n + 1)} />
        )}
      </main>
    </>
  )
}

function Play({ g, d, onAgain }: { g: Key; d: Round; onAgain: () => void }) {
  const [i, setI] = useState(0)
  const [wrong, setWrong] = useState<DeckItem[]>([])
  const it = d.items[i]
  const done = (ok: boolean) => {
    if (!ok) setWrong((w) => [...w, it])
    if (g === 'listen') void api.savePractice({ mode: 'listen', results: [{ word_id: it.word.id, correct: ok, at: new Date().toISOString() }] }).catch(() => undefined)
  }
  if (!it) {
    const right = d.items.length - wrong.length
    return (
      <section className="ss-end">
        <Emoji name={wrong.length <= 1 ? 'party' : 'study'} size={104} />
        <h1>
          {d.items.length}개 가운데 {right}개 맞힘
        </h1>
        {wrong.length > 0 && (
          <div className="pgloss">
            <p className="small muted">헷갈린 단어</p>
            {wrong.map((x) => (
              <a key={x.word.id} className="kv" {...linkTo('/word/' + x.word.id)}>
                <Lemma word={x.word} />
                <span className="small muted">{x.word.gloss_ko}</span>
              </a>
            ))}
          </div>
        )}
        <Button fullWidth size="large" onClick={onAgain}>
          한 판 더
        </Button>
        <Button fullWidth size="large" variant="outlined" color="assistive" onClick={() => navigate('/today')}>
          {T.backToday}
        </Button>
      </section>
    )
  }
  const View = g === 'rail' ? Rail : g === 'listen' ? Listen : Cars
  return (
    <>
      <p className="gm-n num" aria-live="polite">
        {i + 1} / {d.items.length}
      </p>
      <View key={it.word.id} it={it} pool={d.pool} onAnswer={done} onNext={() => setI((n) => n + 1)} />
    </>
  )
}

interface ViewProps {
  it: DeckItem
  pool: PoolWord[]
  onAnswer: (ok: boolean) => void
  onNext: () => void
}
/** 답한 뒤 아래에 이유와 「다음」. 답하기 전에도 자리는 비워 둔다(버튼이 움직이지 않게) */
function After({ ok, text, onNext }: { ok: boolean | null; text: string; onNext: () => void }) {
  return (
    <div className="gm-after" role="status">
      {ok !== null && (
        <>
          <p className={ok ? 'ok' : 'ng'}>
            <b>{ok ? '맞았어요' : '아니에요'}</b> {text}
          </p>
          <Button fullWidth size="large" onClick={onNext} autoFocus>
            {T.next}
          </Button>
        </>
      )}
    </div>
  )
}

function Rail({ it, pool, onAnswer, onNext }: ViewProps) {
  const [pick, setPick] = useState<Art | null>(null)
  const w = it.word
  const ans = soleArticle(w.gender)!
  const go = (a: Art) => {
    if (pick) return
    setPick(a)
    onAnswer(a === ans)
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = Number(e.key)
      if (k >= 1 && k <= 3 && !e.ctrlKey && !e.metaKey && !e.altKey) go(ARTS[k - 1])
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  const why = articleWhyText(articleWhy({ lemma: w.lemma, gender: w.gender, pos: 'noun', parts: w.parts }, (l) => pool.find((p) => p.lemma === l)?.gender), w.gender)
  return (
    <>
      <div className="gm-yard">
        <svg viewBox="0 0 300 250" preserveAspectRatio="none" aria-hidden="true">
          <g fill="none" stroke="#CFC6B6" strokeWidth="16" strokeLinecap="round">
            <path d="M150 250V190L50 20V0M150 250V0M150 250V190L250 20V0" />
          </g>
          <g fill="none" stroke="#fff" strokeWidth="4" strokeDasharray="3 9">
            <path d="M150 250V190L50 20V0M150 250V0M150 250V190L250 20V0" />
          </g>
        </svg>
        {/* 틀려도 기차는 맞는 선로로 들어간다 */}
        <div className={'gm-car' + (pick ? ' at-' + ans : '')} lang="de">
          {hyphenate(w.lemma)}
        </div>
      </div>
      <div className="gm-tracks">
        {ARTS.map((a) => (
          <button key={a} type="button" lang="de" disabled={!!pick} className={pick ? (a === ans ? 'ok' : a === pick ? 'ng' : 'off') : ''} onClick={() => go(a)}>
            {a}
          </button>
        ))}
      </div>
      <After ok={pick ? pick === ans : null} text={`${ans} ${w.lemma}, ${w.gloss_ko ?? ''}.${why ? ` ${why}` : ''}`} onNext={onNext} />
    </>
  )
}

function Listen({ it, pool, onAnswer, onNext }: ViewProps) {
  const w = it.word
  const [pick, setPick] = useState<string | null>(null)
  const [mute, setMute] = useState(false)
  // 보기: 소리가 비슷한 단어 하나 + 같은 품사 둘
  const [opts] = useState(() => {
    const twin = lookalike(w, pool)
    const rest = shuffle(pool.filter((p) => p.id !== w.id && p.id !== twin?.id && p.lemma !== w.lemma && !/\s/.test(p.lemma)))
    const same = [...rest.filter((p) => p.pos === w.pos), ...rest.filter((p) => p.pos !== w.pos)]
    return shuffle([w, ...(twin ? [twin] : []), ...same].slice(0, 4).map((p) => ({ id: p.id, lemma: p.lemma })))
  })
  const say = () => setMute(!speak(w.lemma, 'de'))
  useEffect(() => {
    say()
    // 문제가 바뀔 때 한 번만 읽는다
  }, [])
  return (
    <>
      <button type="button" className="gm-say" onClick={say}>
        <IconSpeaker size={56} aria-hidden />
        <span>{mute ? '이 기기에 독일어 음성이 없어요' : '다시 듣기'}</span>
      </button>
      {mute && <p className="tr-note">뜻: {w.gloss_ko}</p>}
      <div className="gm-opts">
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            lang="de"
            disabled={!!pick}
            className={pick ? (o.id === w.id ? 'ok' : o.id === pick ? 'ng' : 'off') : ''}
            onClick={() => {
              setPick(o.id)
              onAnswer(o.id === w.id)
            }}
          >
            {hyphenate(o.lemma)}
          </button>
        ))}
      </div>
      <After ok={pick ? pick === w.id : null} text={`${w.lemma}, ${w.gloss_ko ?? ''}`} onNext={onNext} />
    </>
  )
}

/** 객차 잇기에서 모자란 보기를 채우는 흔한 뒷말 */
const TAILS: WordPart[] = [{ p: 'plan', ko: '계획' }, { p: 'zeit', ko: '시간' }, { p: 'recht', ko: '권리' }, { p: 'stelle', ko: '자리' }, { p: 'kraft', ko: '힘' }, { p: 'gebiet', ko: '지역' }]
function Cars({ it, onAnswer, onNext }: ViewProps) {
  const w = it.word
  const parts = w.parts!
  const last = parts[parts.length - 1]
  const [pick, setPick] = useState<string | null>(null)
  const [opts] = useState(() => shuffle([last, ...shuffle(TAILS.filter((t) => t.p !== last.p.toLowerCase() && t.ko !== last.ko)).slice(0, 3)]))
  const low = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
  return (
    <>
      <p className="gm-q">객차를 이어 「{w.gloss_ko}」 만들기</p>
      <div className="gm-train" lang="de">
        {parts.slice(0, -1).map((p, i) =>
          p.link ? (
            <em key={i}>{p.p}</em>
          ) : (
            <span key={i}>
              {p.p}
              {p.ko && <small lang="ko">{p.ko}</small>}
            </span>
          ),
        )}
        <span className={pick ? '' : 'none'}>{pick ? low(last.p) : '?'}{pick && <small lang="ko">{last.ko}</small>}</span>
      </div>
      <div className="gm-opts">
        {opts.map((o) => (
          <button
            key={o.p}
            type="button"
            lang="de"
            disabled={!!pick}
            className={pick ? (o === last ? 'ok' : o.p === pick ? 'ng' : 'off') : ''}
            onClick={() => {
              setPick(o.p)
              onAnswer(o === last)
            }}
          >
            {low(o.p)}
            <small lang="ko">{o.ko}</small>
          </button>
        ))}
      </div>
      <After ok={pick ? pick === last.p : null} text={`${w.gender ? w.gender + ' ' : ''}${w.lemma}, ${w.gloss_ko ?? ''}`} onNext={onNext} />
    </>
  )
}
