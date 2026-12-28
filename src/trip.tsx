// 기차 여행 화면 부품(개편 3, 4단계): 창밖 풍경 · 칸 표시 · 도시 그림 · 엽서 · 세션 끝의 이동.
// 규칙은 shared/trip.ts, 값은 GET /api/trip. 그림은 모두 이 파일의 평면 도형(내려받는 파일 없음)
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { PARTS, STEPS_PER_CITY, cityAt, type TripCardResponse, type TripResponse } from '../shared/trip.ts'
import { api, imgSrc } from './api.ts'
import { fmtDay, num } from './format.ts'
import { useAsync } from './hooks.ts'
import { BottomSheet, Button, Skeleton } from './k/index.tsx'
import { linkTo, navigate } from './router.ts'
import { ErrorBox, Lemma } from './ui.tsx'
import './trip.css'

/** 도시 윤곽: 100×60 칸, 땅이 y = 60 */
const ART: Record<string, ReactNode> = {
  frankfurt: <path d="M8 60V26h9v34zM21 60V12h8v48zM33 60V20l6-6 6 6v40zM49 60V6h7v54zM60 60V24h11v36zM75 60V32h12v28zM52 6v-7h1.500v7z" />,
  koeln: <path d="M26 60V30L33 2l7 28v30zM44 60V30L51 2l7 28v30zM40 36h4v24h-4zM58 60V38h22l6 8v14zM4 60V44h16v16z" />,
  hamburg: <path d="M10 60V30h34v30zM10 30q5-14 11-4 6-16 12-3 5-10 11 0v9zM58 60l5-34h3l5 34h-4l-2-12h-3l-2 12zM54 26h34v4H54zM84 30h2v12h-2z" />,
  berlin: <path d="M28 60h6V24h-2a8 8 0 1 1-2 0h-2zM30 10h2V-6h-2zM46 60V34h44v26h-6V42h-4v18h-6V42h-4v18h-6V42h-4v18h-6V42h-3v18zM44 28h48v5H44z" />,
  dresden: <path d="M20 60V34h8V28q0-20 16-22V0h2v6q16 2 16 22v6h8v26zM76 60V38h14v22zM4 60V42h10v18z" />,
  nuernberg: <path d="M12 60V22l8-10 8 10v38zM30 60V36h26v24zM58 60V28h12v32zM56 28l8-12 8 12zM74 60V42h18v18zM30 36l13-9 13 9z" />,
  muenchen: <path d="M28 60V18q0-9 7-11 7 2 7 11v42zM50 60V18q0-9 7-11 7 2 7 11v42zM42 32h8v28h-8zM64 40h20v20H64zM10 60V44h14v16z" />,
  heidelberg: <path d="M20 60V34h10V24h12v10h16V20h10v14h14v26zM42 24l-6-8-6 8zM68 20l-5-8-5 8zM6 60V46h10v14z" />,
  zuerich: <path d="M20 60V22q0-8 6-10V4h2v8q6 2 6 10v38zM38 60V22q0-8 6-10V4h2v8q6 2 6 10v38zM34 40h4v20h-4zM62 60V26L68 2l6 24v34zM76 60V42h16v18zM4 60V44h12v16z" />,
  bern: <path d="M40 60V22l4-6 5-20 5 20 4 6v38zM8 60V40h30v20zM60 60V40h32v20zM8 40l15-9 15 9zM60 40l16-9 16 9z" />,
  salzburg: <path d="M16 38q14-14 34-14t34 14l10 22H4zM26 26V12h10v12zM38 24V6h14v18zM54 24V12h18v13zM38 6l7-6 7 6z" />,
  wien: <path d="M34 60V24l3-4 5-28 5 28 3 4v36zM50 60V36h34v24zM50 36l8-14h20l6 14zM12 60V44h18v16zM12 44l9-8 9 8z" />,
}
export function CityArt({ k, className }: { k: string; className?: string }) {
  return (
    <svg className={'tr-city ' + (className ?? '')} viewBox="0 -8 100 68" aria-hidden="true">
      <g fill="currentColor">{ART[k]}</g>
    </svg>
  )
}

const month = () => new Date().getMonth() + 1
const hour = () => new Date().getHours()
/** 12월부터 2월은 눈 덮인 들판, 저녁 다섯 시부터 아침 여섯 시까지는 노을빛 하늘 */
const LAND = () => ([12, 1, 2].includes(month()) ? ['#C3DBE0', '#DCEBEC', '#EEF5F5', '#FFFFFF', '#7FA7A0'] : ['#A9CFCB', '#8DBE9B', '#6FA882', '#5B9372', '#4F8A68'])
export const skyOf = () => (hour() >= 17 || hour() < 6 ? '#F9DCC4' : '#CDE8F3')

/** 창밖 풍경. near = 다음 도시에 얼마나 다가갔나(0~1): 가까울수록 도시가 커진다 */
export function Scene({ stop, near = 0, band = false }: { stop: number; near?: number; band?: boolean }) {
  const [far, mid, close, ground, tree] = LAND()
  const s = 0.75 + near * 0.75
  // 공부 화면 머리: 버튼 뒤라 하늘과 먼 산, 작은 도시만
  if (band)
    return (
      <svg className="tr-scene" viewBox="0 0 300 44" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
        <rect width="300" height="44" fill={skyOf()} />
        <path d="M0 30q50-22 104-9t94-10 102 9v30H0z" fill={far} />
        <g transform="translate(118 20) scale(.36)" fill="#93B7BE">
          {ART[cityAt(stop).k]}
        </g>
        <path d="M0 42q80-8 160-3t140-3v10H0z" fill={mid} />
      </svg>
    )
  return (
    <svg className="tr-scene" viewBox="0 0 300 300" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <rect width="300" height="300" fill={skyOf()} />
      <circle cx="248" cy="104" r="20" fill="#FFF7E6" />
      <path d="M0 196q50-46 104-20t94-24 102 18v130H0z" fill={far} />
      <g transform={`translate(${200 - 50 * s} ${230 - 60 * s}) scale(${s})`} fill="#5F8E98">
        {ART[cityAt(stop).k]}
      </g>
      <path d="M0 222q70-34 150-8t150-14v100H0z" fill={mid} />
      <path d="M0 252q90-24 170-6t130-8v62H0z" fill={close} />
      <g fill={tree}>
        <path d="M30 262l10-26 10 26zM52 266l7-19 7 19zM258 256l9-24 9 24z" />
      </g>
      <path d="M0 278h300v22H0z" fill={ground} />
      <path d="M0 283h300M0 291h300" stroke="#7C929B" strokeWidth="2" />
    </svg>
  )
}

/** 다음 도시까지 여섯 칸. 반쯤 온 칸은 조각만큼 채운다 */
export function Steps({ t }: { t: Pick<TripResponse, 'steps' | 'part'> }) {
  const label = `여섯 칸 가운데 ${t.steps}칸${t.part ? `과 3분의 ${t.part}칸` : ''} 옴`
  return (
    <div className="tr-steps" role="img" aria-label={label}>
      {Array.from({ length: STEPS_PER_CITY }, (_, i) => (
        <i key={i}>
          <b style={{ width: `${i < t.steps ? 100 : i === t.steps ? (t.part / PARTS) * 100 : 0}%` }} />
        </i>
      ))}
    </div>
  )
}

export const left = (t: Pick<TripResponse, 'steps'>) => STEPS_PER_CITY - t.steps
const near = (t: Pick<TripResponse, 'steps' | 'part'>) => (t.steps + t.part / PARTS) / STEPS_PER_CITY

const STOP_KEY = 'worty.trip'
/** 마지막으로 본 위치(공부 화면 머리의 풍경은 서버를 다시 부르지 않고 이것을 쓴다) */
export function lastSeen(): { stop: number; near: number } {
  try {
    const v = JSON.parse(localStorage.getItem(STOP_KEY) ?? '') as { stop?: unknown; near?: unknown }
    return { stop: Number(v.stop) || 0, near: Math.min(1, Math.max(0, Number(v.near) || 0)) }
  } catch {
    return { stop: 0, near: 0 }
  }
}
export function useTrip(deps: unknown[] = [], wait = 0) {
  return useAsync(async () => {
    // 세션 끝: 채점 보내기가 먼저 줄을 서게 한 박자 쉬고 부른다(api.trip 은 보내는 채점이 끝나기를 기다린다)
    if (wait) await new Promise((r) => setTimeout(r, wait))
    const t = await api.trip()
    try {
      localStorage.setItem(STOP_KEY, JSON.stringify({ stop: t.stop, near: near(t) }))
    } catch {
      /* 저장 못 해도 그린다 */
    }
    return t
  }, deps)
}

/** 오늘 화면 위쪽 창 */
export function TripWindow({ t, children }: { t: TripResponse | undefined; children?: ReactNode }) {
  const next = cityAt((t?.stop ?? 0) + 1)
  return (
    <section className="tr-win" aria-label="기차 여행">
      <Scene stop={(t?.stop ?? 0) + 1} near={t ? near(t) : 0} />
      <div className="tr-sky">
        {t ? (
          <>
            <p>{cityAt(t.stop).name}에서 출발</p>
            <h2>
              {next.name}까지
              <br />
              {left(t)}칸 남음
            </h2>
          </>
        ) : null}
      </div>
      {children}
    </section>
  )
}

function CardWords({ stop }: { stop: number }) {
  const r = useAsync(() => api.tripCard(stop), [stop])
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />
  if (!r.data) return <Skeleton variant="rectangle" width="100%" height={180} radius={14} />
  return <SixWords d={r.data} />
}
function SixWords({ d }: { d: TripCardResponse }) {
  if (!d.words.length) return <p className="tr-note">이 구간에는 그림이 있는 단어가 없었어요</p>
  return (
    <ul className="tr-six">
      {d.words.map((w) => (
        <li key={w.id}>
          <a {...linkTo('/word/' + w.id)}>
            <img src={imgSrc(w.id)} alt="" loading="lazy" draggable={false} />
            <Lemma word={{ lemma: w.lemma, pos: w.pos as 'noun', gender: w.gender }} />
            <small>{w.gloss_ko}</small>
          </a>
        </li>
      ))}
    </ul>
  )
}

const TINT = ['#F4D58B', '#F0B49E', '#A9D3DE', '#BFD8B0', '#E3C3DC', '#F2C4A0', '#B9CBEA', '#D5CDA6', '#A8D8CB', '#EBB8B0', '#C6D6E4', '#E6D3A3']
/** 엽서첩: 닿은 도시는 색 있는 엽서, 아직이면 회색. 누르면 그 구간의 단어 여섯 */
export function Postcards({ t }: { t: TripResponse }) {
  const [open, setOpen] = useState<number | null>(null)
  const close = useCallback(() => setOpen(null), [])
  // 독일 여덟 도시를 먼저 보이고, 하이델베르크에 닿으면 다음 노선 네 도시도. 두 바퀴째부터는 새 줄로 이어진다
  const lap = Math.floor(t.stop / 12) * 12
  const show = Math.max(8, t.stop % 12 >= 7 ? 12 : 8)
  const at = new Map(t.arrivals.map((a) => [a.stop, a.day]))
  // 다 칠한 쪽만 보인다(빈 칸을 늘어놓지 않는다)
  const slots = Array.from({ length: lap + show }, (_, i) => i).filter((i) => at.has(i))
  return (
    <>
      <ul className="tr-cards">
        {slots.map((i) => {
          const c = cityAt(i)
          const day = at.get(i)
          return (
            <li key={i}>
              <button type="button" className={'tr-card' + (day ? '' : ' no')} style={day ? { background: TINT[i % 12] } : undefined} disabled={!day} onClick={() => setOpen(i)}>
                <CityArt k={c.k} />
                <span>{c.name}</span>
                <small>{i === 0 ? '출발' : day ? fmtDay(day) : i === t.stop + 1 ? `${left(t)}칸 남음` : '아직'}</small>
              </button>
            </li>
          )
        })}
      </ul>
      <BottomSheet open={open !== null} onClose={close} title={open !== null ? `${cityAt(open).name} 엽서` : null}>
        {open !== null && (
          <div className="tr-sheet">
            <div className="tr-post" style={{ background: TINT[open % 12] }}>
              <CityArt k={cityAt(open).k} />
            </div>
            <p className="tr-note">{open === 0 ? '여행을 떠나기 전에 익힌 단어예요' : `${cityAt(open - 1).name}에서 오는 길에 익힌 단어예요`}</p>
            <CardWords stop={open} />
          </div>
        )}
      </BottomSheet>
    </>
  )
}

/** 오늘 이동을 한 문장으로 */
export function movedText(t: TripResponse): string {
  if (t.today.parts >= PARTS) return '오늘 한 칸을 다 왔어요'
  if (t.today.parts > 0) return `오늘 3분의 ${t.today.parts}칸 왔어요`
  return `${Math.max(1, 10 - (t.today.n % 10))}장을 더 하면 기차가 움직여요`
}

/** 세션 끝(오늘 몫): 도착했으면 도착 화면, 아니면 창밖 풍경과 칸. 못 받으면 fallback */
export function TripEnd({ fallback }: { fallback: ReactNode }) {
  const r = useTrip([], 60)
  const t = r.data
  const [go, setGo] = useState(false)
  // 도착 화면은 도시마다 한 번. 이 화면이 떠 있는 동안은 바뀌지 않게 처음 값을 쥔다
  const seen = useRef<boolean | null>(null)
  if (t && seen.current === null) seen.current = arrivedSeen(t.arrivals[t.arrivals.length - 1].stop)
  useEffect(() => {
    if (t) requestAnimationFrame(() => setGo(true))
  }, [t])
  if (r.error) return fallback
  if (!t) return <Skeleton variant="rectangle" width="100%" height={210} radius={22} />
  const last = t.arrivals[t.arrivals.length - 1]
  const arrived = last.stop > 0 && last.day === t.day && !seen.current
  if (arrived) return <Arrived stop={last.stop} />
  // 처음에는 오늘 오기 전 자리, 바로 지금 자리로(칸이 차오르는 것이 보이게)
  const before = Math.max(0, t.steps * PARTS + t.part - t.today.parts)
  const shown = go ? t : { steps: Math.floor(before / PARTS), part: before % PARTS }
  return (
    <section className="tr-end" aria-label="기차 여행">
      <div className="tr-end-pic">
        <Scene stop={t.stop + 1} near={near(t)} />
      </div>
      <Steps t={shown} />
      <p className="tr-end-t">
        {movedText(t)}. {cityAt(t.stop + 1).name}까지 {left(t)}칸
      </p>
    </section>
  )
}

const ARR_KEY = 'worty.arrived'
function arrivedSeen(stop: number): boolean {
  try {
    return localStorage.getItem(ARR_KEY) === String(stop)
  } catch {
    return false
  }
}

function Arrived({ stop }: { stop: number }) {
  useEffect(() => {
    try {
      localStorage.setItem(ARR_KEY, String(stop))
    } catch {
      /* 저장 못 하면 다시 보일 뿐 */
    }
  }, [stop])
  const c = useAsync(() => api.tripCard(stop), [stop])
  const m = useAsync(() => api.records(), [])
  return (
    <section className="tr-end tr-arr" data-testid="arrived" aria-label={`${cityAt(stop).name} 도착`}>
      <div className="tr-end-pic">
        <Scene stop={stop} near={1} />
        <h2>{cityAt(stop).name} 도착</h2>
      </div>
      <p className="tr-note">이 구간에서 익힌 단어</p>
      {c.data ? <SixWords d={c.data} /> : c.error ? null : <Skeleton variant="rectangle" width="100%" height={180} radius={14} />}
      {m.data?.memory && m.data.memory.month > 0 && (
        <p className="tr-end-t">
          한 달 넘게 기억할 단어 {num(m.data.memory.month)}개{m.data.memory.gained > 0 ? `, 이번 주에 ${num(m.data.memory.gained)}개 늘었어요` : ''}
        </p>
      )}
      <Button fullWidth size="large" variant="outlined" onClick={() => navigate('/stats')}>
        엽서 보기
      </Button>
    </section>
  )
}

const DOW = ['월', '화', '수', '목', '금', '토', '일']
/** 이번 주 공부한 날(월요일부터) */
export function Week({ t }: { t: TripResponse }) {
  const today = (new Date(t.day + 'T00:00:00Z').getUTCDay() + 6) % 7
  const on = new Set(t.week.map((d) => (new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7))
  return (
    <ol className="tr-week">
      {DOW.map((d, i) => (
        <li key={d} className={(on.has(i) ? 'on' : '') + (i === today ? ' now' : '')}>
          <span aria-hidden>{d}</span>
          <span className="sr-only">{d + (on.has(i) ? ' 공부함' : i > today ? '' : ' 안 함')}</span>
        </li>
      ))}
    </ol>
  )
}
