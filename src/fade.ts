// 그림 바램 규칙(화면 부품과 시험이 같이 쓴다)
import type { Card } from '../shared/api.ts'

export type Fade = 'new' | 'f2' | ''

/** 새 단어는 안 칠한 선, 복습 때가 된(FSRS 가 정한 날, 반나절 안) 단어는 바램, 그 밖은 색 */
export function fadeOf(card: Card, now = Date.now()): Fade {
  if (card.state === 0 || !card.last_review) return 'new'
  return new Date(card.due).getTime() <= now + 12 * 3600_000 ? 'f2' : ''
}

/** 그림 판 한 칸: 칠을 마친 그림은 색, 오늘 복습 몫(due)은 머리말 수와 맞게 늘 바램(「다시」로 곧 다시 볼 카드 포함) */
export function boardFade(card: Card, { done = false, due = false } = {}, now = Date.now()): Fade {
  if (done) return ''
  if (due && card.state !== 0) return 'f2'
  return fadeOf(card, now)
}
