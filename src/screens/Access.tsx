// 설정 맨 위 「접속과 알림」(v14 E1 · N1 · U11): 앱키 · QR 로 다른 기기 들어오기 · 들어와 있는 기기와 알림 받는 기기
import { useEffect, useState } from 'react'
import { pushSupported, pushSync } from '../push.ts'
import { Button, ContentBadge, TextField } from '../k/index.tsx'
import type { AppKeyState, PushDevice } from '../../shared/api.ts'
import { MOCK, api, errorText, getToken, hasAppKey, normalizeAppKey, setToken } from '../api.ts'
import { currentDeviceId } from '../push.ts'
import { useToaster } from '../ui.tsx'
import { PairQR } from './Setup.tsx'

const md = (iso: string | null) => (iso ? `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}` : '')
const hm = (iso: string) => new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false })
const isToday = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()

/** 앱키 줄: 가린 값 · 보기 · 복사 · 새로 만들기. 관리 열쇠로 들어온 기기는 앱키 만들기 · 넣기 */
export function AppKeyBox() {
  const toast = useToaster()
  const [state, setState] = useState<AppKeyState | null>(null)
  const [reveal, setReveal] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [input, setInput] = useState('')
  const load = () => (MOCK ? Promise.resolve(setState({ set: true, hint: 'PX4A', created_at: null, role: 'app' })) : api.appKey().then(setState, () => setState(null)))
  useEffect(() => void load(), [])

  const rotate = async () => {
    setBusy(true)
    try {
      const r = await api.rotateAppKey()
      setToken(r.key) // 만든 기기는 바로 새 앱키로 — 예전 32자 관리 열쇠도 여기서 빠진다
      if (pushSupported()) await pushSync().catch(() => undefined) // 새 앱키를 만든 뒤 다시 올려야 이 기기가 알림을 계속 받는다
      setConfirm(false)
      setReveal(true)
      toast(state?.set ? '새 앱키를 만들었어요. 다른 기기는 다시 로그인해야 해요.' : '앱키를 만들었어요. 이 기기는 앱키로 바뀌었어요.', 'positive')
      await load()
    } catch (e) {
      toast(errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(getToken())
      toast('앱키를 복사했어요', 'positive')
    } catch {
      setReveal(true)
      toast('자동 복사가 차단돼 있어요. 보이는 앱키를 직접 적어 주세요.', 'cautionary')
    }
  }
  const applyInput = () => {
    const k = normalizeAppKey(input)
    if (!k) return toast('앱키는 WORTY로 시작하는 16자예요', 'cautionary')
    setToken(k)
    location.reload() // 틀렸으면 처음 뜨는 화면으로 돌아간다
  }

  if (!state) return <div className="kv"><span>앱키</span><b className="num">…</b></div>
  const mine = MOCK || hasAppKey()
  return (
    <>
      <div className="kv col">
        <span>
          앱키
          <small className="sub">
            {mine
              ? '다른 기기에서 처음 뜨는 화면에 이 앱키를 입력하면 로그인돼요'
              : state.set
                ? '이 기기는 예전 방식으로 로그인돼 있어요. 다른 기기 설정의 앱키를 입력해 주세요.'
                : '이 기기는 예전 방식으로 로그인돼 있어요. 앱키를 만들면 이 기기는 앱키로 바뀌어요.'}
          </small>
        </span>
        {mine && (
          <b className="num keyval">{reveal && !MOCK ? getToken() : `WORTY-••••-••••-${state.hint ?? '••••'}`}</b>
        )}
        <div className="row-g wrap">
          {mine && (
            <>
              <Button variant="outlined" color="assistive" size="small" onClick={() => setReveal((v) => !v)}>
                {reveal ? '가리기' : '보기'}
              </Button>
              <Button variant="outlined" color="assistive" size="small" onClick={copy}>
                복사
              </Button>
            </>
          )}
          {(mine || !state.set) && !confirm && (
            <Button variant="outlined" color="assistive" size="small" loading={busy} onClick={() => (state.set ? setConfirm(true) : rotate())}>
              {state.set ? '새로 만들기' : '앱키 만들기'}
            </Button>
          )}
        </div>
        {confirm && (
          <div className="confirm">
            <p className="small">앱키를 새로 만들면 다른 기기는 다시 로그인해야 해요. 그때까지 그 기기는 알림도 받지 않아요. 앱에 넣은 디스코드 주소도 지워져요.</p>
            <div className="row-g">
              <Button size="small" loading={busy} onClick={rotate}>
                새로 만들기
              </Button>
              <Button variant="outlined" color="assistive" size="small" onClick={() => setConfirm(false)}>
                취소
              </Button>
            </div>
          </div>
        )}
        {!mine && state.set && (
          <form
            className="row-g"
            onSubmit={(e) => {
              e.preventDefault()
              applyInput()
            }}
          >
            <TextField autoCapitalize="characters" spellCheck={false} placeholder="WORTY-XXXX-XXXX-XXXX" aria-label="앱키 입력" value={input} onChange={(e) => setInput(e.target.value)} />
            <Button type="submit" size="small" disabled={!input.trim()}>
              입력
            </Button>
          </form>
        )}
      </div>
    </>
  )
}

/** QR 로 다른 기기 들어오기(D2: 설정에서 앱키와 따로 한 줄 → 시트) */
export function PairBox() {
  return (
    <div className="kv col">
      <span>
        QR로 다른 기기 연결하기
        <small className="sub">QR 코드에는 앱키 대신 5분짜리 일회용 번호만 실려요</small>
      </span>
      <PairQR />
    </div>
  )
}

/** 들어와 있는 기기(알림 받는 기기). 서버가 알림을 보낼 때마다 기기별 마지막 성공 · 실패를 적는다 */
export function DeviceList({ refresh }: { refresh: number }) {
  const toast = useToaster()
  const [items, setItems] = useState<PushDevice[] | null>(null)
  const [me, setMe] = useState<string | null>(null)
  const load = () => {
    if (MOCK) return setItems([])
    api.pushDevices().then((r) => setItems(r.items), () => setItems([]))
    currentDeviceId().then(setMe, () => setMe(null))
  }
  useEffect(load, [refresh])
  if (!items) return null
  const drop = async (id: string) => {
    try {
      await api.deletePushDevice(id)
      toast('그 기기로는 알림이 안 가요', 'positive')
      load()
    } catch (e) {
      toast(errorText(e), 'negative')
    }
  }
  return (
    <div className="kv col">
      <span>
        알림 받는 기기 {items.length}대
        <small className="sub">{items.length ? null : '아직 없어요. 아래 「이 기기로 받기」를 켜 주세요.'}</small>
      </span>
      {items.length > 0 && (
        <ul className="devices">
          {items.map((d) => {
            const oldHost = d.origin !== null && d.origin !== location.host
            const ok = d.last_ok && (!d.last_err || d.last_err.slice(0, 24) < d.last_ok)
            return (
              <li key={d.id}>
                <span>
                  <b>
                    {d.label ?? '이름 모르는 기기'}
                    {d.id === me && (
                      <ContentBadge size="small" variant="solid" color="accent" accentColor="semantic.foreground.brand.primary">
                        이 기기
                      </ContentBadge>
                    )}
                  </b>
                  <small className="sub">
                    {oldHost ? `옛 주소로 등록 · ${md(d.added)}` : `${md(d.added)} 등록`}
                    {d.last_ok ? ` · ${isToday(d.last_ok) ? `오늘 ${hm(d.last_ok)}` : md(d.last_ok)} 받음` : ' · 아직 받은 알림 없음'}
                    {!ok && d.last_err ? ` · 마지막 실패 ${md(d.last_err)}` : ''}
                  </small>
                </span>
                {d.id !== me && (
                  <Button variant="outlined" color="assistive" size="small" onClick={() => drop(d.id)}>
                    연결 끊기
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
