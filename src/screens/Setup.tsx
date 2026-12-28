// 연결 설정: 폰에서 열기(QR) · 디스코드 웹후크. 사용자가 할 일은 찍기·붙여넣기·누르기뿐.
import { useEffect, useMemo, useState } from 'react'
import { create } from 'qrcode'
import { Button, ContentBadge, Skeleton, TextField } from '../k/index.tsx'
import { IconSend } from '../k/icons.tsx'
import { ApiError, MOCK, api, errorText, hasAppKey, type WebhookSaveResponse } from '../api.ts'
import { useAsync } from '../hooks.ts'
import { navigate } from '../router.ts'
import { Emoji, ErrorText, Top, useToaster } from '../ui.tsx'

export default function Setup() {
  return (
    <>
      <Top title="연결 설정" back="/settings" />
      <main className="page">
        <Emoji name="hello" size={96} className="hero" />
        <PhoneCard />
        <section className="box wh pad">
          <h2>디스코드 알림</h2>
          <DiscordConnect />
        </section>
        <Button fullWidth size="large" onClick={() => navigate('/today')}>
          오늘 카드로 가기
        </Button>
      </main>
    </>
  )
}

/** 폰에서 열기(v14 E1): 앱키 대신 5분짜리 한 번용 번호만 QR 에 싣는다. 찍으면 그 기기가 번호를 앱키로 바꿔 저장한다(api.ts joinWithCode). */
function PhoneCard() {
  return (
    <section className="box wh pad phone">
      <h2>폰에서 열기</h2>
      <PairQR />
    </section>
  )
}

/** QR 띄우기 → 남은 시간 → 지나면 다시 띄우기. 설정 「계정과 알림」 과 같이 쓴다 */
export function PairQR() {
  const toast = useToaster()
  const [pair, setPair] = useState<{ code: string; expires_at: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [left, setLeft] = useState(0)
  useEffect(() => {
    if (!pair) return
    const tick = () => {
      const s = Math.max(0, Math.round((Date.parse(pair.expires_at) - Date.now()) / 1000))
      setLeft(s)
      if (!s) setPair(null)
    }
    tick()
    const t = setInterval(tick, 1000)
    return () => clearInterval(t)
  }, [pair])
  if (!MOCK && !hasAppKey()) return <p className="small sub">앱키로 로그인한 기기에서만 QR 코드를 띄울 수 있어요. 설정 › 계정과 알림에서 앱키를 먼저 만들거나 넣어 주세요.</p>
  const show = async () => {
    setBusy(true)
    try {
      setPair(MOCK ? { code: 'MOCKMOCKMOCKMOCK', expires_at: new Date(Date.now() + 300_000).toISOString() } : await api.pairCode())
    } catch (e) {
      toast(errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  if (!pair)
    return (
      <Button variant="outlined" color="assistive" fullWidth loading={busy} onClick={show}>
        QR 띄우기
      </Button>
    )
  return (
    <>
      <QR text={`${location.origin}/#/today?c=${pair.code}`} />
      <p className="small center">
        다른 기기 카메라로 찍으면 바로 로그인돼요. {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} 안에 한 번만 쓸 수 있어요.
      </p>
    </>
  )
}

/** QR 을 SVG 경로 하나로(바깥 여백 4칸). 글자를 HTML 로 넣지 않으므로 안전하다. */
function QR({ text }: { text: string }) {
  const { size, d } = useMemo(() => {
    const { modules } = create(text, { errorCorrectionLevel: 'M' })
    let path = ''
    for (let r = 0; r < modules.size; r++)
      for (let c = 0; c < modules.size; c++) if (modules.get(r, c)) path += `M${c} ${r}h1v1h-1z`
    return { size: modules.size, d: path }
  }, [text])
  return (
    <svg className="qr" viewBox={`-4 -4 ${size + 8} ${size + 8}`} role="img" aria-label="폰에서 열 QR 코드" shapeRendering="crispEdges">
      <rect x={-4} y={-4} width={size + 8} height={size + 8} fill="#fff" />
      <path d={d} fill="#171719" />
    </svg>
  )
}

/** 디스코드 연결 상태 + 웹후크 넣기. 설정 화면과 온보딩 O2 가 같이 쓴다. */
export function DiscordConnect() {
  const status = useAsync(() => api.webhook(), [])
  const [open, setOpen] = useState(false)
  const s = status.data

  if (status.error) return <ErrorText error={status.error} className="small bad" />
  if (!s) return <Skeleton variant="rectangle" width="100%" height={120} radius={12} />

  const chip = s.set ? (
    <ContentBadge size="small" variant="solid" color="accent" accentColor="semantic.foreground.positive.primary">연결됨</ContentBadge>
  ) : (
    <ContentBadge size="small" variant="outlined" color="neutral">연결 안 됨</ContentBadge>
  )

  if (s.source === 'secret')
    return (
      <div className="hook">
        <div className="row-g">{chip}<span className="small">서버에 저장된 주소로 연결됨</span></div>
      </div>
    )

  return (
    <div className="hook">
      <div className="row-g">
        {chip}
        <span className="small">{s.set ? '아침 07:30, 저녁 21:00에 이 채널로 보내요.' : '알림 받을 채널의 웹후크 주소가 필요해요.'}</span>
      </div>
      {s.set && !open ? (
        <Button variant="outlined" color="assistive" size="small" onClick={() => setOpen(true)}>
          다시 넣기
        </Button>
      ) : (
        <>
          <ol className="steps">
            <li><b>①</b>디스코드에서 알림 받을 채널 옆 톱니 → 연동 → 웹후크 → 새 웹후크</li>
            <li><b>②</b>「웹후크 URL 복사」</li>
            <li><b>③</b>아래에 붙여 넣고 저장</li>
          </ol>
          <WebhookForm
            onSaved={() => {
              setOpen(false)
              status.reload()
            }}
          />
        </>
      )}
    </div>
  )
}

/** 실패 사유를 짧게 */
function failText(r: WebhookSaveResponse): string {
  const e = r.error ?? ''
  if (r.status === 'secret_in_use') return '서버에 저장된 주소가 이미 쓰이고 있어요.'
  if (/^(401|403|404)\b/.test(e)) return '디스코드가 이 웹후크를 몰라요. 새로 복사해 주세요.'
  if (/^429\b/.test(e)) return '디스코드가 잠시 막았어요. 조금 뒤에 다시 해 주세요.'
  return `테스트 알림이 안 갔어요, ${(e || r.status).slice(0, 60)}`
}

function WebhookForm({ onSaved }: { onSaved: () => void }) {
  const toast = useToaster()
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async () => {
    // 실제로 있었던 실수: 서버 초대 링크(discord.gg/…)를 넣음 → 보내기 전에 바로 알려 준다
    if (/discord\.gg\/|discord\.com\/invite\//i.test(url)) {
      toast('이건 서버 초대 링크예요. 채널 설정 → 연동 → 웹후크에서 「웹후크 URL 복사」로 받은 https://discord.com/api/webhooks/… 주소가 필요해요.', 'negative')
      return
    }
    setBusy(true)
    try {
      const r = await api.saveWebhook(url.trim())
      if (r.ok) {
        toast('디스코드로 테스트 알림을 보냈어요', 'positive', 'mail')
        setUrl('')
        onSaved()
      } else toast(failText(r), 'negative')
    } catch (e) {
      toast(
        e instanceof ApiError && e.code === 'bad_webhook_url'
          ? '웹후크 주소 형식이 아니에요. 「웹후크 URL 복사」로 받은 주소를 붙여 넣어 주세요.'
          : errorText(e),
        'negative',
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      className="keyform"
      onSubmit={(e) => {
        e.preventDefault()
        if (url.trim() && !busy) save()
      }}
    >
      <TextField
        type="url"
        inputMode="url"
        autoComplete="off"
        placeholder="https://discord.com/api/webhooks/…"
        aria-label="디스코드 웹후크 주소"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <Button type="submit" fullWidth loading={busy} disabled={!url.trim()} leadingContent={<IconSend />}>
        저장하고 테스트 알림 보내기
      </Button>
    </form>
  )
}
