// 이 기기로 알림 받기: 서비스 워커(public/sw.js) 등록 → 권한 → 구독 → 서버에 알림(/api/push/*)
import { api } from './api.ts'

export const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

/** 기기 이름(설정 「들어와 있는 기기」 · v14 N1). 브라우저가 알려 주는 만큼만 */
export function deviceLabel(): string {
  const ua = navigator.userAgent
  const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true
  const dev = /iPhone/.test(ua) ? '아이폰' : /iPad|Macintosh.*Mobile/.test(ua) ? '아이패드' : /Android/.test(ua) ? '안드로이드' : /Mac/.test(ua) ? '맥' : 'PC'
  const app = standalone ? '홈 화면 앱' : /Edg\//.test(ua) ? '엣지' : /CriOS|Chrome\//.test(ua) ? '크롬' : /Firefox|FxiOS/.test(ua) ? '파이어폭스' : /Safari/.test(ua) ? '사파리' : '브라우저'
  return `${dev} ${app}`
}

/** 이 기기의 구독 id(서버 /api/push/devices 의 id 와 같은 방법: 주소 SHA-256 앞 16자). 구독이 없으면 null */
export async function currentDeviceId(): Promise<string | null> {
  if (!pushSupported()) return null
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return null
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sub.endpoint))
  return [...new Uint8Array(d)].slice(0, 8).map((x) => x.toString(16).padStart(2, '0')).join('')
}

/** 이 기기가 지금 구독 중인가. 구독 중이면 서버 목록에도 다시 올린다 — 등록이 중간에 실패했거나
 *  서버가 목록에서 뺐어도(상한 10대 등) 화면이 「켜짐」인 채 알림이 안 오는 일이 없게(같은 주소면 덮어씀) */
export async function pushSync(): Promise<boolean> {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return false
  await api.pushSubscribe(sub.toJSON(), deviceLabel()).catch(() => undefined)
  return true
}

/** 켜기. 권한을 거절하면 Error('denied') */
export async function enablePush(): Promise<void> {
  // 권한부터 — 다른 await 뒤에 물으면 Safari·Firefox 가 누른 동작이 지났다고 창을 안 띄울 수 있다
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('denied')
  await navigator.serviceWorker.register('/sw.js')
  const { publicKey } = await api.pushKey()
  // base64url → 바이트(문자열 그대로는 받지 않는 브라우저가 있다)
  const key = Uint8Array.from(atob(publicKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  const reg = await navigator.serviceWorker.ready // 구독은 워커가 활성일 때만 된다
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })
  try {
    await api.pushSubscribe(sub.toJSON(), deviceLabel())
  } catch (e) {
    await sub.unsubscribe().catch(() => undefined) // 서버가 모르는 구독을 남기면 다음에 「켜짐」으로 보인다
    throw e
  }
}

/** 끄기. 서버 목록에서 못 지워도 다음 발송 때 410 으로 빠진다 */
export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await sub.unsubscribe()
  await api.pushUnsubscribe(sub.endpoint).catch(() => undefined)
}
