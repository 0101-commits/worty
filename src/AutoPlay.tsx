// 판 4 과제 20(해커스 1차 「자동 넘기기 듣기」): 넘겨 보기에서 학습 설정 「자동 넘기기 듣기」를 켜면 이 화면.
// 카드 뒷면(단어, 뜻)을 보여 주며 단어를 읽고, 「재생 간격」만큼 쉬었다가 다음 카드로. 채점하지 않는다(연습 기록, 복습 일정 그대로).
// 멈춤, 화면 떠남, 앱 내림이면 소리를 끈다(해커스 리뷰 불만: 소리가 안 꺼짐).
import { useEffect, useRef, useState } from 'react'
import type { DeckItem } from '../shared/api.ts'
import { Button } from './k/index.tsx'
import { CardFace } from './SwipeDeck.tsx'
import { speak, stopSpeak } from './tts.ts'
import { usePrefs } from './studyPrefs.ts'

const withArt = (it: DeckItem) => (it.word.gender && it.word.pos === 'noun' ? `${it.word.gender} ${it.word.lemma}` : it.word.lemma)

export function AutoPlay({ items, onDone }: { items: DeckItem[]; onDone: () => void }) {
  const prefs = usePrefs()
  const [i, setI] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [ended, setEnded] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  // 부모가 다시 그려져 onDone 이 새로 와도 지금 단어를 다시 읽지 않게 ref 로
  const done = useRef(onDone)
  done.current = onDone
  const it = items[i]
  useEffect(() => {
    if (!playing || !it) return
    speak(withArt(it), it.word.lang === 'en' ? 'en' : 'de', 0.9 * prefs.rate)
    // 읽는 시간 어림(글자당 80ms, 빠르기 반영) + 재생 간격
    const ms = Math.max(1200, (withArt(it).length * 80) / prefs.rate) + prefs.gap * 1000
    timer.current = setTimeout(() => {
      if (i + 1 < items.length) return setI(i + 1)
      setPlaying(false)
      setEnded(true)
      done.current()
    }, ms)
    return () => clearTimeout(timer.current)
  }, [i, playing, it, items.length, prefs.gap, prefs.rate])
  // 떠나거나 앱을 내리면 소리 끔
  useEffect(() => {
    const hide = () => {
      if (document.visibilityState === 'hidden') {
        stopSpeak()
        setPlaying(false)
      }
    }
    document.addEventListener('visibilitychange', hide)
    return () => {
      document.removeEventListener('visibilitychange', hide)
      stopSpeak()
    }
  }, [])
  if (!it) return null
  return (
    <div className="ap" data-autoplay>
      <div className="fc ap-card">
        <CardFace item={it} back />
      </div>
      <div className="ss-bar">
        <div className="ss-bar-in ap-bar">
          <span className="num ap-pos" aria-live="polite">
            {i + 1} / {items.length}
          </span>
          <span className="ap-meta">
            간격 {prefs.gap}초, {prefs.rate.toFixed(1)}x
          </span>
          <Button
            size="large"
            onClick={() => {
              if (playing) {
                stopSpeak()
                setPlaying(false)
                return
              }
              // 끝까지 갔으면 처음부터
              if (ended) {
                setI(0)
                setEnded(false)
              }
              setPlaying(true)
            }}
          >
            {playing ? '멈춤' : ended ? '처음부터' : '재생'}
          </Button>
        </div>
      </div>
    </div>
  )
}
