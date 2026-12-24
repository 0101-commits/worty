// 설정: 고치면 바로 저장(PUT /api/settings). D2(2026-12-03): iOS 묶음 목록 — 묶음 제목 · 줄 · 오른쪽 회색 값 · ›, 줄 안 단추는 시트로
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { BottomSheet, SegmentedControl, SegmentedControlItem, Switch } from '../k/index.tsx'
import { IconCheck, IconChevronRight, IconSend } from '../k/icons.tsx'
import type { AppKeyState, Settings } from '../../shared/api.ts'
import { MOCK, api, errorText, type TestNotificationResponse } from '../api.ts'
import { fmtDay, num, studyDay } from '../format.ts'
import { useAsync } from '../hooks.ts'
import { disablePush, enablePush, pushSupported, pushSync } from '../push.ts'
import { linkTo } from '../router.ts'
import { LEVELS, LEVEL_HINT, Stepper, Top, useToaster } from '../ui.tsx'
import { useLang } from '../lang.ts'
import { AppKeyBox, DeviceList, PairBox } from './Access.tsx'
import './settings.css'

/** 시험 통 결과를 채널별로: 「디스코드 ○ · 기기 1대 ○」 */
function channelsText({ discord, push }: Required<Pick<TestNotificationResponse, 'discord' | 'push'>>) {
  const d = discord.ok ? '○' : discord.error === 'no_webhook' ? '없음' : discord.error === 'off' ? '꺼짐' : '×'
  const p = push.sent ? `${push.sent}대 ○` : push.error === 'no_subscription' ? '없음' : '×'
  return `디스코드 ${d}, 기기 ${p}`
}

/** 시험 통 보내기 → 토스트. 온보딩과 같이 쓴다. */
export function useTestNotification() {
  const toast = useToaster()
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const r = await api.testNotification()
      if (r.error === 'no_channel')
        toast('아직 받을 곳이 없어요. 디스코드 웹후크를 넣거나 「이 기기로 받기」를 켜 주세요.', 'cautionary')
      else if (r.discord && r.push) {
        const partial =
          (!r.discord.ok && r.discord.error !== 'no_webhook' && r.discord.error !== 'off') || (!r.push.ok && r.push.error !== 'no_subscription')
        toast(channelsText({ discord: r.discord, push: r.push }), !r.ok ? 'negative' : partial ? 'cautionary' : 'positive')
      } else toast(`보내지 못했어요, ${r.error ?? r.status ?? ''}`, 'negative')
    } catch (e) {
      toast(errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  return { busy, run }
}

type SheetKey = 'devices' | 'key' | 'qr' | 'perday' | 'level' | 'evening' | 'evmin'
const SHEET_TITLE: Record<SheetKey, string> = {
  devices: '알림 받는 기기',
  key: '앱키',
  qr: 'QR로 다른 기기 연결하기',
  perday: '하루 새 단어',
  level: '레벨',
  evening: '저녁 알림 21:00',
  evmin: '저녁 알림 기준(남은 카드)',
}
const EVENING_LABEL: Record<Settings['evening_mode'], string> = { none_today: '한 장도 안 했을 때만', any_left: '오늘 카드 남으면' }

/** 설정 한 줄(D2 iOS 묶음 목록): 이름 · (회색 설명) · 오른쪽 회색 값 · ›. onClick 이면 시트, href 면 다른 화면 */
function NavRow({ label, value, meta, onClick, href }: { label: string; value?: ReactNode; meta?: ReactNode; onClick?: () => void; href?: string }) {
  const inner = (
    <>
      <span className="k-row-main">
        <span>{label}</span>
        {meta ? <span className="k-row-meta">{meta}</span> : null}
      </span>
      <span className="k-row-end">
        {value}
        <IconChevronRight size={20} aria-hidden />
      </span>
    </>
  )
  return (
    <li>
      {href ? (
        <a className="k-row st-row" {...linkTo(href)}>
          {inner}
        </a>
      ) : (
        <button type="button" className="k-row st-row" aria-haspopup="dialog" onClick={onClick}>
          {inner}
        </button>
      )}
    </li>
  )
}

/** 값만 보이는 줄(누를 것 없음) */
function ValueRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <li className="k-row st-row">
      <span className="k-row-main">{label}</span>
      <span className="k-row-end st-val">{value}</span>
    </li>
  )
}

export default function SettingsScreen({ settings, onChange }: { settings: Settings; onChange: (p: Partial<Settings>) => void }) {
  const lang = useLang()
  const test = useTestNotification()
  const today = studyDay()
  const away = settings.vacation_until !== '' && settings.vacation_until >= today
  const [devTick, setDevTick] = useState(0) // 이 기기로 받기를 켜고 끄면 기기 목록을 다시 받는다
  // 그림 확인 대기 수(못 읽어도 설정 화면은 그대로 — 없는 것처럼)
  const pending = useAsync(() => api.pendingReview().then((r) => r.items.length, () => 0), [])
  const waiting = pending.data ?? 0
  const counts = useAsync(() => api.stats(), []) // 관리: 그림 있는 단어 수(기록 화면에서 옮김)
  const plusDays = (n: number) => studyDay(new Date(Date.now() + n * 86_400_000))
  const [sheet, setSheet] = useState<SheetKey | null>(null)
  const closeSheet = useCallback(() => setSheet(null), [])
  // 줄 오른쪽 값: 알림 받는 기기 수 · 가린 앱키(시트 안 부품이 따로 받아 고친다 — 시트를 닫으면 다시 받는다)
  const devices = useAsync(() => (MOCK ? Promise.resolve(0) : api.pushDevices().then((r) => r.items.length)), [devTick, sheet === 'devices'])
  const key = useAsync(() => (MOCK ? Promise.resolve<AppKeyState>({ set: true, hint: 'PX4A', created_at: null, role: 'app' }) : api.appKey()), [sheet === 'key'])
  const keyValue = key.data ? (key.data.set ? `WORTY-••••-${key.data.hint ?? '••••'}` : '없음') : ''

  return (
    <>
      <Top title="" back="/today" />
      <main className="page st-page">
        <h1 className="k-ltitle">설정</h1>
        {/* v14 U11: 계정과 알림을 맨 위로 — 알림 받기가 꺼져 있는 것을 바로 보게 */}
        <h3 className="k-group-title">계정과 알림</h3>
        <ul className="k-list">
          {!MOCK && <PushRow discordOn={settings.discord_on} onDiscordOff={() => onChange({ discord_on: false })} onToggle={() => setDevTick((n) => n + 1)} />}
          <NavRow label="알림 받는 기기" value={devices.data !== undefined ? `${devices.data}대` : ''} onClick={() => setSheet('devices')} />
          <NavRow label="앱키" value={<span className="num">{keyValue}</span>} onClick={() => setSheet('key')} />
          <NavRow label="QR로 다른 기기 연결하기" onClick={() => setSheet('qr')} />
          <NavRow label="디스코드 연결" href="/setup" />
        </ul>

        <h3 className="k-group-title">공부</h3>
        <ul className="k-list">
          <NavRow label="하루 새 단어" value={<span className="num">{settings.new_per_day}</span>} onClick={() => setSheet('perday')} />
          <NavRow label="레벨" value={settings.level} onClick={() => setSheet('level')} />
        </ul>

        <h3 className="k-group-title">알림</h3>
        <ul className="k-list">
          <ValueRow label="아침 알림" value={<span className="num">07:30</span>} />
          <NavRow label="저녁 알림 21:00" value={EVENING_LABEL[settings.evening_mode]} onClick={() => setSheet('evening')} />
          <NavRow label="저녁 알림 기준(남은 카드)" value={<span className="num">{settings.evening_min}장</span>} onClick={() => setSheet('evmin')} />
          <li className="k-row st-row">
            <span className="k-row-main">
              <span>휴가 모드</span>
              <span className="k-row-meta">{away ? `${fmtDay(settings.vacation_until)}까지 알림을 쉬어요` : '켜면 그날까지 알림을 보내지 않아요'}</span>
            </span>
            <Switch aria-label="휴가 모드" checked={away} onCheckedChange={(on) => onChange({ vacation_until: on ? plusDays(7) : '' })} />
          </li>
          {away && (
            <li className="k-row st-row">
              <label className="k-row-main" htmlFor="vac">
                휴가 마지막 날
              </label>
              <input
                id="vac"
                className="date"
                type="date"
                min={today}
                value={settings.vacation_until}
                onChange={(e) => e.target.value && onChange({ vacation_until: e.target.value })}
              />
            </li>
          )}
          <li className="k-row st-row">
            <span className="k-row-main">
              <span>디스코드로도 받기</span>
              <span className="k-row-meta">{settings.discord_on ? '기기 알림과 함께 디스코드로도 와요' : '기기로 못 받을 때만 디스코드로 와요'}</span>
            </span>
            <Switch aria-label="디스코드로도 받기" checked={settings.discord_on} onCheckedChange={(on) => onChange({ discord_on: on })} />
          </li>
          <li>
            <button type="button" className="k-row st-row" disabled={test.busy} aria-busy={test.busy || undefined} onClick={test.run}>
              <span className="k-row-main">테스트 알림 보내기</span>
              <span className="k-row-end">
                디스코드, 기기
                {test.busy ? <span className="k-spin" aria-hidden /> : <IconSend size={20} aria-hidden />}
              </span>
            </button>
          </li>
        </ul>

        <h3 className="k-group-title">자료</h3>
        <ul className="k-list">
          <NavRow label="자동 점검으로 수정한 카드" href="/changes" />
          {waiting > 0 && <NavRow label="그림 확인" value={<span className="num">{waiting}</span>} href="/image-review" />}
          <ValueRow label="그림 있는 단어" value={<span className="num">{counts.data ? `${num(counts.data.images)} / ${num(counts.data.total_words)}` : '…'}</span>} />
        </ul>

        <h3 className="k-group-title">앱 정보</h3>
        <ul className="k-list">
          <ValueRow label="앱 주소" value={<span className="st-url">{location.host}</span>} />
          <ValueRow label="버전" value={<span className="num">{__APP_VERSION__}</span>} />
        </ul>
      </main>

      {/* 줄 안에 있던 단추 · 고르기는 시트 안으로(D2) */}
      <BottomSheet open={sheet !== null} onClose={closeSheet} title={sheet ? SHEET_TITLE[sheet] : ''}>
        {sheet === 'devices' && <DeviceList refresh={devTick} />}
        {sheet === 'key' && <AppKeyBox />}
        {sheet === 'qr' && <PairBox />}
        {sheet === 'perday' && (
          <div className="st-sheet-row">
            <span>하루 새 단어</span>
            <Stepper label="하루 새 단어" value={settings.new_per_day} min={3} max={50} onChange={(v) => onChange({ new_per_day: v })} />
          </div>
        )}
        {sheet === 'level' && (
          <>
            <p className="st-note">{lang === 'en' ? '고른 레벨까지의 단어가 나와요. 직접 추가한 단어는 레벨과 상관없이 나와요' : LEVEL_HINT}</p>
            <ul className="k-list" role="radiogroup" aria-label="레벨">
              {LEVELS.map((lv) => (
                <li key={lv}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={settings.level === lv}
                    className={'k-row st-row st-opt' + (settings.level === lv ? ' on' : '')}
                    onClick={() => {
                      onChange({ level: lv })
                      closeSheet()
                    }}
                  >
                    <span className="k-row-main">{lv}</span>
                    {settings.level === lv && <IconCheck className="k-row-end" size={20} aria-hidden />}
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {sheet === 'evening' && (
          <>
            <SegmentedControl
              size="small"
              value={settings.evening_mode}
              onValueChange={(v) => onChange({ evening_mode: v === 'any_left' ? 'any_left' : 'none_today' })}
              aria-label="저녁 알림"
            >
              <SegmentedControlItem value="none_today">{EVENING_LABEL.none_today}</SegmentedControlItem>
              <SegmentedControlItem value="any_left">{EVENING_LABEL.any_left}</SegmentedControlItem>
            </SegmentedControl>
            <p className="st-note">
              {settings.evening_mode === 'none_today'
                ? `오늘 한 장도 안 했고 남은 카드가 ${settings.evening_min}장 이상일 때만 보내요. 기기 알림에서 「1시간 뒤」로 미룰 수 있어요.`
                : `남은 카드가 ${settings.evening_min}장 이상일 때만 보내요. 다 끝냈으면 오지 않아요. 기기 알림에서 「1시간 뒤」로 미룰 수 있어요.`}
            </p>
          </>
        )}
        {sheet === 'evmin' && (
          <div className="st-sheet-row">
            <span>저녁 알림 기준(남은 카드)</span>
            <Stepper label="저녁 알림 기준(남은 카드)" value={settings.evening_min} min={1} max={30} onChange={(v) => onChange({ evening_min: v })} />
          </div>
        )}
      </BottomSheet>
    </>
  )
}

/**
 * 이 기기로 받기(웹 푸시). 못 받는 브라우저면 그 한 줄, 권한이 막혔으면 그 사실을 한 줄로.
 * 켜면 디스코드 알림을 끈다(같은 알림이 두 번 오지 않게, 2026-10-27 사용자 지시) — 기기로 못 받으면 서버가 디스코드로 보낸다.
 */
function PushRow({ discordOn, onDiscordOff, onToggle }: { discordOn: boolean; onDiscordOff: () => void; onToggle?: () => void }) {
  const toast = useToaster()
  const supported = pushSupported()
  const [on, setOn] = useState<boolean | null>(null) // null = 확인 중
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (supported) pushSync().then(setOn, () => setOn(false))
  }, [supported])

  if (!supported)
    return (
      <li className="k-row st-row">
        <span className="k-row-main">
          <span>이 기기로 받기</span>
          <span className="k-row-meta">이 브라우저는 알림을 못 받아요</span>
        </span>
      </li>
    )
  const denied = Notification.permission === 'denied'
  const toggle = async (next: boolean) => {
    setBusy(true)
    try {
      await (next ? enablePush() : disablePush())
      setOn(next)
      onToggle?.()
      if (next && discordOn) onDiscordOff()
      toast(next ? (discordOn ? '이 기기로 알림이 와요. 디스코드 알림은 껐어요' : '이 기기로 알림이 와요') : '이 기기 알림을 껐어요', 'positive')
    } catch (e) {
      toast(e instanceof Error && e.message === 'denied' ? '알림이 차단돼 있어요. 브라우저 설정에서 이 사이트 알림을 허용해 주세요' : errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  return (
    <li className="k-row st-row">
      <span className="k-row-main">
        <span>이 기기로 받기</span>
        <span className="k-row-meta">
          {denied ? '알림이 차단돼 있어요. 브라우저 설정에서 이 사이트 알림을 허용해 주세요.' : on ? '이 기기로 알림이 와요' : '켜면 이 기기로 알림이 오고 디스코드 알림은 꺼져요'}
        </span>
      </span>
      <Switch aria-label="이 기기로 받기" checked={Boolean(on)} disabled={on === null || busy || (denied && !on)} onCheckedChange={toggle} />
    </li>
  )
}
