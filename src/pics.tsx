// 그림책의 그림 칸: 기억이 옅어진 단어는 색이 바래고, 새 단어는 아직 안 칠한 선 그림, 그림이 없으면 단어 글자를 크게.
import { useState } from 'react'
import type { Card, Word } from '../shared/api.ts'
import { makeScheduler } from '../shared/fsrs.ts'
import { api, imgSrc } from './api.ts'
import { useAsync } from './hooks.ts'
import { useLang } from './lang.ts'
import { linkTo } from './router.ts'
import { Lemma } from './ui.tsx'
import './pics.css'

const scheduler = makeScheduler()
export type Fade = 'new' | 'f2' | 'f1' | ''

/** 지금 기억이 남은 정도(FSRS 회상 확률)를 색의 바램 단계로 */
export function fadeOf(card: Card, now = new Date()): Fade {
  if (card.state === 0 || !card.last_review) return 'new'
  const r = scheduler.get_retrievability(
    { ...card, due: new Date(card.due), last_review: new Date(card.last_review) } as never,
    now,
    false,
  ) as unknown as number
  return r <= 0.92 ? 'f2' : r < 0.97 ? 'f1' : ''
}

/** 그림 하나(링크 아님). 그림이 없거나 못 받으면 단어 글자 */
export function Pic({ word, fade = '' }: { word: Word; fade?: Fade }) {
  const [broken, setBroken] = useState(false)
  if (word.image && !broken)
    return <img className={'pic ' + fade} src={imgSrc(word.id)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
  return (
    <span className="pic pic-word">
      <Lemma word={word} className={'g-' + (word.gender ?? '')} />
    </span>
  )
}

/** 칸막이 선 없이 이어 붙는 그림들. 누르면 단어 상세 */
export function Pics({ items, label, painted = false, done }: { items: Array<{ word: Word; card: Card }>; label: string; painted?: boolean; done?: Set<string> }) {
  if (!items.length) return null
  return (
    <ul className="pics" aria-label={label}>
      {items.map(({ word, card }) => {
        const fade = painted || done?.has(word.id) ? '' : fadeOf(card)
        const state = fade === 'new' ? ', 새 단어' : fade ? ', 바랜 그림' : ''
        return (
          <li key={word.id}>
            <a {...linkTo('/word/' + word.id)} aria-label={word.lemma + state}>
              <Pic word={word} fade={fade} />
            </a>
          </li>
        )
      })}
    </ul>
  )
}

/** 오늘 색칠한 그림(단어 연습의 오늘 범위를 그대로 쓴다) */
export function DonePics() {
  const lang = useLang()
  const r = useAsync(() => api.drill('today', 50), [lang])
  return <Pics items={r.data?.items ?? []} label="오늘 색칠한 그림" painted />
}
