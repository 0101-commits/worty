// 날짜·상태 표기 도우미
import type { Card, CardState, DeckItem, Word } from '../shared/api.ts'

export const STATE_LABEL: Record<CardState, string> = { 0: '새 단어', 1: '학습 중', 2: '복습', 3: '다시 학습' }

export function article(w: Pick<Word, 'pos' | 'gender' | 'lang'>): string {
  return w.lang !== 'en' && w.pos === 'noun' && w.gender ? w.gender : '' // 영어에는 관사 색이 없다
}

export function articleClass(w: Word): string {
  const a = article(w)
  return a === 'der' || a === 'die' || a === 'das' ? a : ''
}

/** 학습일 YYYY-MM-DD — 한국 시간 새벽 4시에 바뀐다(worker/time.ts studyDay 와 같은 규칙) */
export function studyDay(now = new Date()): string {
  return new Date(now.getTime() + (9 - 4) * 3_600_000).toISOString().slice(0, 10)
}

/** iso 시각의 학습일 − 오늘 학습일(일) */
export function dayDiff(iso: string, now = new Date()): number {
  const a = Date.parse(studyDay(now) + 'T00:00:00Z')
  const b = Date.parse(studyDay(new Date(iso)) + 'T00:00:00Z')
  return Math.round((b - a) / 86_400_000)
}

/**
 * 카드 앞면 표지(B2): 마지막으로 본 게 언제인지 사람 말로. tone = 색(new 청록 · again 주황 · plain 회색)
 * 새 단어 · 다시 익히는 중(잊었다 다시) · 오늘 또 · 어제 본 단어 · N일 만에 다시 · N개월 만에 다시
 */
export function seenLabel(card: Card, now = new Date()): { text: string; tone: 'new' | 'again' | 'plain' } {
  if (card.state === 0 || !card.last_review) return { text: '새 단어', tone: 'new' }
  if (card.state === 3) return { text: '다시 학습', tone: 'again' }
  const d = -dayDiff(card.last_review, now)
  if (d <= 0) return { text: '오늘 또', tone: 'plain' }
  if (d === 1) return { text: '어제 본 단어', tone: 'plain' }
  if (d >= 30) return { text: `${Math.floor(d / 30)}개월 만에 다시`, tone: 'again' }
  return { text: `${d}일 만에 다시`, tone: d >= 7 ? 'again' : 'plain' }
}

/** 목록 오른쪽 작은 글자 */
export function dueText(item: DeckItem, now = new Date()): string {
  const { card } = item
  if (card.state === 0) return '아직'
  const d = dayDiff(card.due, now)
  if (d <= 0) return '오늘'
  if (d === 1) return '내일'
  if (card.state === 2 && card.stability >= 30) return `기억 유지 ${Math.round(card.stability)}일`
  return `${d}일 뒤`
}

// 날짜 글자는 기기 시간대를 쓰지 않는다 — 예전엔 getMonth · getDate 라 한국 밖(독일 · 미국)에서 하루 어긋났다(12-11 검수).
// 날짜만 있는 값('YYYY-MM-DD', 학습일 · 휴가 끝 날)은 글자 그대로, 시각(ISO)은 날짜면 서버 학습일 규칙(studyDay), 시:분이 붙으면 한국 시계.
const KST_MS = 9 * 3_600_000
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/
/** 'YYYY-MM-DD' → 'M/D' */
const md = (day: string) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`
/** 한국 시계로 본 시각: 'YYYY-MM-DDTHH:MM' (못 읽으면 null) */
const kstClock = (iso: string): string | null => {
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : new Date(t + KST_MS).toISOString().slice(0, 16)
}

/** 'M/D HH:MM'(한국 시계). 보낸 시각 · 고친 시각처럼 시:분까지 보일 때 */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const k = kstClock(iso)
  return k ? `${md(k)} ${k.slice(11, 16)}` : iso
}

/** 'M/D'(한국 날짜, 자정에 바뀜). fmtDate 의 날짜 부분과 같다 — 줄마다 fmtDate 를 적는 목록을 날짜별로 묶을 때 */
export function fmtKstDay(iso: string): string {
  const k = kstClock(iso)
  return k ? md(k) : iso
}

/** 'HH:MM'(한국 시계) */
export function fmtTime(iso: string): string {
  return kstClock(iso)?.slice(11, 16) ?? ''
}

/** 'M/D'. 'YYYY-MM-DD' 는 그대로, 시각은 그 시각의 학습일(한국 새벽 4시에 바뀜 — 복습 만기가 서버와 같은 날로 보이게) */
export function fmtDay(iso: string): string {
  if (DAY_RE.test(iso)) return md(iso)
  const t = Date.parse(iso)
  return Number.isNaN(t) ? iso : md(studyDay(new Date(t)))
}

/** 이 시각이 한국 날짜로 오늘인가 */
export function kstToday(iso: string, now = new Date()): boolean {
  const k = kstClock(iso)
  return k !== null && k.slice(0, 10) === new Date(now.getTime() + KST_MS).toISOString().slice(0, 10)
}

export function num(n: number): string {
  return n.toLocaleString('ko-KR')
}
