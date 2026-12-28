// 여행(개편 4단계, 주소는 옛 기록 그대로 /stats): 기억할 단어 → 이번 주 → 엽서 → 아래 옛 기록.
// 기록(v11): 이번 주 한 줄 요약 → 이달 달력 → 복습 예정 → 진도. 자주 틀린 단어는 단어 화면으로 옮김(사용자 12-07)
import { Button, Card, ProgressBar, Skeleton } from '../k/index.tsx'
import type { DeckItem, RecordsResponse } from '../../shared/api.ts'
import { api, errorText } from '../api.ts'
import { fmtDay, num } from '../format.ts'
import { useAsync } from '../hooks.ts'
import { ErrorBox, ErrorText, LEVELS, LevelBadge, Top } from '../ui.tsx'
import { LANG_NAME, useLang } from '../lang.ts'
import { Postcards, Week, left, useTrip } from '../trip.tsx'
import type { TripResponse } from '../../shared/trip.ts'
import { useEffect, useState } from 'react'
import { Pics } from '../pics.tsx'
import './stats.css'

export default function Stats() {
  const lang = useLang()
  const r = useAsync(() => api.records(), [lang])
  const d = r.data
  const trip = useTrip([])
  return (
    <>
      <Top title="그림책" actions lang />
      <main className="page st-page">
        {r.error ? (
          <ErrorBox error={r.error} onRetry={r.reload} />
        ) : !d ? (
          <>
            <Skeleton variant="text" width="70%" height={28} />
            <Skeleton variant="rectangle" width="100%" height={200} radius={12} />
            <Skeleton variant="rectangle" width="100%" height={160} radius={12} />
          </>
        ) : (
          <Body d={d} trip={trip.data} tripError={trip.error} onTrip={trip.reload} />
        )}
      </main>
    </>
  )
}

function summary(w: RecordsResponse['week'], lang: 'de' | 'en'): string {
  // 공부한 날 수는 두 언어 합이라, 이 언어 기록이 없으면 날 수만 남지 않게 말을 바꾼다
  if (w.reviews === 0) return w.days > 0 ? `이번 주 ${LANG_NAME[lang]}는 아직 기록이 없어요` : '이번 주는 아직 기록이 없어요'
  return `이번 주 ${w.days}일, ${num(w.reviews)}장, 정답률 ${Math.round((w.correct / w.reviews) * 100)}%`
}

function Body({ d, trip, tripError, onTrip }: { d: RecordsResponse; trip: TripResponse | undefined; tripError: string | undefined; onTrip: () => void }) {
  const lang = useLang()
  const monthNo = Number(d.month.month.slice(5))
  return (
    <>
      <BookPage key={lang} trip={trip} />
      {trip ? <Postcards t={trip} /> : tripError ? <ErrorBox error={tripError} onRetry={onTrip} /> : null}
      {d.memory && <Memory m={d.memory} />}

      <Card>
        <h2>이번 주</h2>
        {trip && <Week t={trip} />}
        <p className="tr-note">{summary(d.week, lang)}</p>
      </Card>
      <h2 className="st-h">달력과 복습 예정</h2>

      <Card>
        <div className="st-row-h">
          <h2>{monthNo}월</h2>
          <span className="small muted">{num(d.month.days.reduce((a, x) => a + x.count, 0))}장</span>
        </div>
        <Calendar days={d.month.days} />
      </Card>

      <Card>
        <h2>복습 예정</h2>
        <Forecast days={d.forecast} />
      </Card>

      <Card>
        <h2>진도</h2>
        <div className="st-prog">
          {/* 단어가 없는 레벨 줄은 감춘다(영어도 12-07부터 레벨이 있다) */}
          {LEVELS.filter((lv) => d.progress[lv].total > 0).map((lv) => {
            const p = d.progress[lv]
            return (
              <div className="st-prog-row" key={lv}>
                <LevelBadge level={lv} />
                <ProgressBar value={p.total ? p.learned / p.total : 0} label={`${lv} 진도`} />
                <span className="st-prog-n num">{num(p.learned)} / {num(p.total)}</span>
              </div>
            )
          })}
        </div>
      </Card>
    </>
  )
}

/** 그림책의 지금 쪽: 배운 단어의 그림이 모이고, 다음 쪽까지 남은 칸을 적는다 */
function BookPage({ trip }: { trip: TripResponse | undefined }) {
  const lang = useLang()
  const [gender, setGender] = useState('all')
  const { items, total, done, error, retry, end } = useBookPictures(lang)
  const count = (g: string) => items.filter((it) => it.word.gender === g).length
  const shown = gender === 'all' ? items : items.filter((it) => it.word.gender === gender)
  return (
    <section className="st-book" aria-label="그림책">
      {lang === 'de' && items.length > 0 && (
        <div className="st-chips" role="radiogroup" aria-label="관사">
          {['all', 'der', 'die', 'das'].map((g) => (
            <button type="button" role="radio" aria-checked={gender === g} className={'st-chip g-' + g} key={g} onClick={() => setGender(g)}>
              {/* 관사별 수는 다 받은 뒤에만(받는 중에 적으면 틀린 수) */}
              {g === 'all' ? `전체 ${total}` : done ? `${g} ${count(g)}` : g}
            </button>
          ))}
        </div>
      )}
      {trip && (
        <p className="st-next">
          다음 쪽까지 {left(trip)}칸
        </p>
      )}
      <Pics items={shown} label="배운 단어 그림" />
      {done && shown.length === 0 && <p className="muted">아직 칠한 그림이 없어요</p>}
      {error ? (
        <div className="st-more" role="alert">
          <ErrorText error={error} className="muted" />
          <Button variant="outlined" color="assistive" onClick={retry}>
            다시 받기
          </Button>
        </div>
      ) : !done ? (
        <div className="st-more" ref={end} role="status">
          <span className="k-spin" aria-hidden />
          <span className="muted">그림을 받는 중</span>
        </div>
      ) : null}
    </section>
  )
}

const BOOK_SIZE = 60

/** 배운 단어(처음 「알아요」 한 학습 중 카드까지) 그림을 최근에 배운 순으로 한 쪽씩 이어 받는다. 아래 끝이 화면에 닿기 600px 전에 다음 쪽(서버 읽기 한도: 한꺼번에 받지 않는다) */
function useBookPictures(lang: string) {
  const [got, setGot] = useState<{ items: DeckItem[]; total: number; page: number; done: boolean }>({ items: [], total: 0, page: 0, done: false })
  const [error, setError] = useState<string>()
  const [wanted, setWanted] = useState(1)
  const [node, end] = useState<HTMLDivElement | null>(null)

  useEffect(() => {
    if (wanted <= got.page || error) return
    let live = true
    api.words({ sort: 'learned', page: wanted, size: BOOK_SIZE }).then(
      (r) => {
        if (!live) return
        setGot((prev) => {
          const seen = new Set(prev.items.map((it) => it.word.id))
          const items = [...prev.items, ...r.items.filter((it) => !seen.has(it.word.id))]
          return { items, total: r.total, page: wanted, done: r.items.length === 0 || wanted * r.size >= r.total }
        })
      },
      (e) => live && setError(errorText(e)),
    )
    return () => {
      live = false
    }
  }, [lang, wanted, got.page, error])

  useEffect(() => {
    if (!node || got.done) return
    const io = new IntersectionObserver(([x]) => x.isIntersecting && setWanted(got.page + 1), { rootMargin: '600px' })
    io.observe(node)
    return () => io.disconnect()
  }, [node, got.page, got.done])

  return { items: got.items, total: got.total, done: got.done, error, retry: () => setError(undefined), end }
}

/** 기억 기간별 단어 수. 막대 하나를 세 칸으로 나누고 아래에 수를 적는다 */
export function Memory({ m }: { m: RecordsResponse['memory'] }) {
  const all = m.month + m.week + m.short
  if (!all) return null
  const rows = [
    { k: 'm', label: '한 달 넘게', n: m.month },
    { k: 'w', label: '1주에서 한 달', n: m.week },
    { k: 's', label: '1주 안', n: m.short },
  ]
  return (
    <Card>
      <h2>기억할 단어</h2>
      <p className="st-mem-t">
        배운 단어 {num(all)}개 가운데 <b className="num">{num(m.month)}개</b>는 한 달 넘게 기억해요
        {m.gained > 0 && <span className="st-mem-up">이번 주에 {num(m.gained)}개 늘었어요</span>}
      </p>
      <div className="st-mem-bar" aria-hidden="true">
        {rows.filter((r) => r.n > 0).map((r) => <i key={r.k} className={r.k} style={{ flexGrow: r.n }} />)}
      </div>
      <ul className="st-mem">
        {rows.map((r) => (
          <li key={r.k}>
            <i className={r.k} aria-hidden="true" />
            <span>{r.label}</span>
            <b className="num">{num(r.n)}</b>
          </li>
        ))}
      </ul>
    </Card>
  )
}

const DOW = ['월', '화', '수', '목', '금', '토', '일']

/** 이번 달 달력(월요일 시작). 칸 색은 이달 최댓값 대비 4단계 민트 */
function Calendar({ days }: { days: RecordsResponse['month']['days'] }) {
  if (!days.length) return null
  const max = Math.max(1, ...days.map((x) => x.count))
  const pad = (new Date(days[0].day + 'T00:00:00Z').getUTCDay() + 6) % 7
  const lv = (c: number) => (c === 0 ? '' : c <= max * 0.25 ? 'l1' : c <= max * 0.5 ? 'l2' : c <= max * 0.75 ? 'l3' : 'l4')
  return (
    <div className="st-cal" role="img" aria-label="이번 달 학습 기록">
      {DOW.map((x) => <span key={x} className="st-dow">{x}</span>)}
      {Array.from({ length: pad }, (_, i) => <i key={'p' + i} className="st-pad" />)}
      {days.map((x) => (
        <i key={x.day} className={lv(x.count)} title={`${fmtDay(x.day)}, ${x.count}장`}>{Number(x.day.slice(8))}</i>
      ))}
    </div>
  )
}

/** 앞으로 7일 막대. 오늘 · 내일 · 모레 · 그 뒤는 날짜 */
function Forecast({ days }: { days: RecordsResponse['forecast'] }) {
  const max = Math.max(1, ...days.map((x) => x.count))
  const name = (i: number, day: string) => (i === 0 ? '오늘' : i === 1 ? '내일' : i === 2 ? '모레' : fmtDay(day))
  return (
    <div className="st-fc" role="img" aria-label={days.map((x, i) => `${name(i, x.day)} ${x.count}장`).join(', ')}>
      {days.map((x, i) => (
        <div className="st-fc-col" key={x.day}>
          <b className="num">{x.count}</b>
          <span className="st-fc-bar">{x.count > 0 && <i style={{ height: `${(x.count / max) * 100}%` }} />}</span>
          <span className="st-fc-d">{name(i, x.day)}</span>
        </div>
      ))}
    </div>
  )
}
