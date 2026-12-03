// 기기에 든 음성으로 읽기(v11 D6 결정: 기기 내장 음성, 무료·오프라인). 단어 언어(독일어 de-DE · 영어 en-US)에 맞는 음성만 쓴다. 음성이 없으면 false
import type { Lang } from '../shared/api.ts'
import { VOICE_TAG } from './lang.ts'

export function speak(text: string, lang: Lang = 'de', rate = 0.9): boolean {
  const s = typeof window !== 'undefined' ? window.speechSynthesis : undefined
  if (!s || !text) return false
  s.cancel()
  const tag = VOICE_TAG[lang]
  const base = tag.slice(0, 2)
  const u = new SpeechSynthesisUtterance(text)
  u.lang = tag
  u.rate = rate
  const voices = s.getVoices()
  const v = voices.find((x) => x.lang?.toLowerCase().replace('_', '-') === tag.toLowerCase()) ?? voices.find((x) => x.lang?.toLowerCase().startsWith(base))
  // 목록이 왔는데 그 언어 음성이 없으면 다른 언어 음성이 읽게 된다 → 읽지 않고 false(부른 쪽이 안내)
  if (voices.length && !v) return false
  if (v) u.voice = v
  s.speak(u)
  return true
}
export const stopSpeak = () => {
  if (typeof window !== 'undefined') window.speechSynthesis?.cancel()
}
