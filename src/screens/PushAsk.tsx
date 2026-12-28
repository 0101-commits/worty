// 알림 받기 묻기(v14 N1 · E2 ② · U13): 이 기기가 알림을 안 받을 때만.
// - 처음 한 번: 바텀시트로 「아침 7:30 에 오늘 카드를 보내 드릴까요?」(알림 받기 · 나중에, 같은 크기)
// - 그 뒤: 오늘 화면 위 한 줄 배너. 닫으면 7일 동안 안 뜬다(끝없는 권유 금지)
import { useEffect, useState } from 'react'
import { BottomSheet, Button } from '../k/index.tsx'
import { MOCK, errorText } from '../api.ts'
import { enablePush, pushSupported, pushSync } from '../push.ts'
import { Emoji, useToaster } from '../ui.tsx'

const ASKED = 'worty.pushAsked'
const HIDE_UNTIL = 'worty.pushBannerUntil'
const get = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const set = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* 저장 못 하면 다음에 다시 물을 뿐 */
  }
}

export default function PushAsk() {
  const toast = useToaster()
  const [off, setOff] = useState(false) // 이 기기가 알림을 안 받는 중
  const [sheet, setSheet] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    // 목업 점검(게이트 전용): localStorage 'worty.mock.push' = banner | denied | sheet 이면 알림 꺼진 기기처럼 띄운다
    if (MOCK) {
      const m = get('worty.mock.push')
      if (m === 'banner' || m === 'denied' || m === 'sheet') {
        setOff(true)
        setSheet(m === 'sheet')
      }
      return
    }
    if (!pushSupported()) return
    pushSync().then(
      (on) => {
        if (on) return
        setOff(true)
        if (!get(ASKED) && Notification.permission === 'default') setSheet(true)
      },
      () => undefined,
    )
  }, [])
  if (!off) return null
  // 목업은 브라우저 권한 대신 스위치를 따른다(헤드리스 브라우저는 늘 denied 라 「알림 받기」 단추를 못 본다)
  const denied = MOCK ? get('worty.mock.push') === 'denied' : Notification.permission === 'denied'
  const hidden = Number(get(HIDE_UNTIL) ?? 0) > Date.now()

  const turnOn = async () => {
    setBusy(true)
    try {
      await enablePush()
      set(ASKED, '1')
      setSheet(false)
      setOff(false)
      toast('이 기기로 알림이 와요', 'positive')
    } catch (e) {
      toast(e instanceof Error && e.message === 'denied' ? '알림이 차단돼 있어요. 브라우저 설정에서 이 사이트 알림을 허용해 주세요' : errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  const later = () => {
    set(ASKED, '1')
    setSheet(false)
  }
  const close = () => {
    set(HIDE_UNTIL, String(Date.now() + 7 * 86_400_000))
    setOff(false)
  }

  return (
    <>
      {!sheet && !hidden && (
        <div className="push-banner" role="status">
          <p>{denied ? '이 기기는 알림이 차단돼 있어요. 브라우저 설정에서 이 사이트 알림을 허용해 주세요.' : '이 기기는 알림이 꺼져 있어요'}</p>
          <div className="k-btns">
            {!denied && (
              <Button size="small" loading={busy} onClick={turnOn}>
                알림 받기
              </Button>
            )}
            <Button size="small" variant="outlined" color="assistive" onClick={close}>
              닫기
            </Button>
          </div>
        </div>
      )}
      <BottomSheet open={sheet} onClose={later} title="아침 7:30에 오늘 카드를 보내 드릴까요?">
        <div className="push-ask">
          <Emoji name="mail" size={88} className="hero" />
          <p className="sub">이 기기로 알림이 와요. 설정에서 언제든 끌 수 있어요.</p>
          <div className="k-btns push-ask-btns">
            <Button size="large" loading={busy} onClick={turnOn}>
              알림 받기
            </Button>
            <Button size="large" variant="outlined" color="assistive" onClick={later}>
              나중에
            </Button>
          </div>
        </div>
      </BottomSheet>
    </>
  )
}
