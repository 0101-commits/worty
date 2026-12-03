// 지금 공부하는 언어(v15 L2). 기기 localStorage 'worty.lang' 에 둔다(기본 독일어). 바꾸면 구독한 화면이 다시 그린다.
import { useSyncExternalStore } from 'react'
import type { Lang } from '../shared/api.ts'

const KEY = 'worty.lang'
export const LANG_NAME: Record<Lang, string> = { de: '독일어', en: '영어' }
/** 기기 음성 언어 태그 */
export const VOICE_TAG: Record<Lang, string> = { de: 'de-DE', en: 'en-US' }

function read(): Lang {
  try {
    return localStorage.getItem(KEY) === 'en' ? 'en' : 'de'
  } catch {
    return 'de'
  }
}

let current: Lang = read()
const subs = new Set<() => void>()

export const getLang = (): Lang => current

export function setLang(l: Lang) {
  if (l === current) return
  current = l
  try {
    localStorage.setItem(KEY, l)
  } catch {
    /* 저장 못 해도 이번 접속은 바뀐다 */
  }
  subs.forEach((f) => f())
}

const subscribe = (cb: () => void) => {
  subs.add(cb)
  return () => {
    subs.delete(cb)
  }
}

export const useLang = (): Lang => useSyncExternalStore(subscribe, getLang)

/** 문구 속 「독일어」를 고른 언어 이름으로 */
export const tl = (s: string): string => s.replace(/독일어/g, LANG_NAME[current])
