// 판 4 과제 20(해커스 1차): 학습 설정. 카드와 문제 화면의 톱니 → 바텀시트에서 바꾸고 이 기기에 둔다(서버 설정과 따로).
// 뜻 가리기(단어, 표현 목록), 자동 넘기기 듣기(넘겨 보기), 재생 간격, 배속, 글자 크기, 세 기본형 보이기, 문제 소리.
import { useSyncExternalStore } from 'react'

export interface StudyPrefs {
  /** 단어, 표현 목록에서 뜻을 회색 막대로 가린다(누르면 그 줄만 보임) */
  hideMeaning: boolean
  /** 넘겨 보기: 채점 없이 카드를 저절로 넘기며 읽어 준다 */
  autoPlay: boolean
  /** 자동 넘기기 카드 사이 쉼(초) */
  gap: 1 | 2 | 3
  /** 읽기 빠르기 */
  rate: 0.8 | 1 | 1.2
  /** 카드 글자 크게 */
  bigText: boolean
  /** 카드 뒷면 세 기본형, 2격 줄 */
  showGram: boolean
  /** 문제에서 답한 뒤 읽어 주기 */
  quizSound: boolean
}

export const DEFAULT_PREFS: StudyPrefs = { hideMeaning: false, autoPlay: false, gap: 1, rate: 1, bigText: false, showGram: true, quizSound: false }
const KEY = 'worty.studyPrefs'
const subs = new Set<() => void>()
let cache: StudyPrefs | null = null

function read(): StudyPrefs {
  if (cache) return cache
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<StudyPrefs>
    cache = { ...DEFAULT_PREFS, ...raw }
  } catch {
    cache = { ...DEFAULT_PREFS }
  }
  return cache
}

export function getPrefs(): StudyPrefs {
  return read()
}

export function setPrefs(p: Partial<StudyPrefs>) {
  cache = { ...read(), ...p }
  try {
    localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    // 저장 못 해도(사생활 보호 창 등) 이 화면에서는 바뀐 값으로 산다
  }
  document.documentElement.classList.toggle('big-text', cache.bigText)
  for (const f of subs) f()
}

export function usePrefs(): StudyPrefs {
  return useSyncExternalStore(
    (f) => {
      subs.add(f)
      return () => subs.delete(f)
    },
    read,
    () => DEFAULT_PREFS,
  )
}

/** 앱 시작 때 글자 크기 반영 */
export function applyPrefs() {
  if (typeof document !== 'undefined') document.documentElement.classList.toggle('big-text', read().bigText)
}
