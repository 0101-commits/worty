// 그림책의 그림 칸: 기억이 옅어진 단어는 색이 바래고, 새 단어는 아직 안 칠한 선 그림, 그림이 없으면 단어 글자를 크게.
import { useState } from 'react'
import type { Card, Word } from '../shared/api.ts'
import { api, imgSrc } from './api.ts'
import { useAsync } from './hooks.ts'
import { useLang } from './lang.ts'
import { linkTo } from './router.ts'
import { Lemma } from './ui.tsx'
import { boardFade, type Fade } from './fade.ts'
import './pics.css'

/** 그림 하나(링크 아님). 그림이 없거나 못 받으면 단어 글자 */
export function Pic({ word, fade = '' }: { word: Word; fade?: Fade }) {
  const [broken, setBroken] = useState(false)
  if (word.image && !broken)
    return <img className={'pic ' + fade} src={imgSrc(word.id)} alt="" loading="lazy" draggable={false} onError={() => setBroken(true)} />
  return (
    <span className={fade ? 'pic pic-word dim' : 'pic pic-word'}>
      <Lemma word={word} className={'g-' + (word.gender ?? '')} tile />
    </span>
  )
}

/** 칸막이 선 없이 이어 붙는 그림들. 누르면 단어 상세 */
export function Pics({ items, label, painted = false, done, due, today = [], blanks = 0 }: { items: Array<{ word: Word; card: Card }>; label: string; painted?: boolean; done?: Set<string>; due?: Set<string>; today?: Array<{ word: Word; card: Card }>; blanks?: number }) {
  if (!items.length) return null
  return (
    <ul className={today.length || blanks ? 'pics mixed' : 'pics'} aria-label={label}>
      {/* 오늘 색칠한 그림이 남은 그림 앞에. 받는 동안은 그 수만큼 빈 칸(판이 밀리지 않게) */}
      {Array.from({ length: blanks }, (_, i) => (
        <li key={'blank' + i} className="pics-blank" aria-hidden />
      ))}
      {today.map(({ word }) => (
        <li key={word.id}>
          <a {...linkTo('/word/' + word.id)} aria-label={word.lemma + ', 오늘 색칠함'}>
            <Pic word={word} />
          </a>
        </li>
      ))}
      {items.map(({ word, card }) => {
        const fade = boardFade(card, { done: painted || done?.has(word.id), due: due?.has(word.id) })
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
