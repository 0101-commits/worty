// 오늘 화면(D2 홈 A 「단어장 첫 화면」, 2026-12-03): 큰 제목 「독일어 ▾」(언어 시트) → 요약 두 줄 → 오늘 볼 단어 줄 → 아래 고정 「시작」 하나 →
// 그 밖(복습만 · 이번 주 · 오늘의 기사 · 표현 복습 · +10개 · 연습)은 목록 아래 줄로.
// 오늘 몫 = 오늘 학습일(04:00 경계)이 끝나기 전에 마감되는 복습 + 아침에 정한 새 단어 — 세션은 #/session 에서 한 번에.
import { useCallback, useEffect, useState } from 'react'
import { BottomSheet, Button, Chip, SegmentedControl, SegmentedControlItem, Skeleton, Switch } from '../k/index.tsx'
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconFlame } from '../k/icons.tsx'
import type { DeckItem, PracticeMode, Settings, TodayResponse } from '../../shared/api.ts'
import { api, errorText } from '../api.ts'
import { fmtDay, studyDay } from '../format.ts'
import { useAsync } from '../hooks.ts'
import { MODES } from '../practice.ts'
import { linkTo, navigate, useRoute } from '../router.ts'
import { EXPR_PER_DAY, minutesFor, orderToday, todayCounts } from '../session.ts'
import { MODE_NAME, T } from '../text.ts'
import { CountUp, Emoji, ErrorBox, LangSheet, LangSwitch, Lemma, SpeakIcon, Top, useToaster } from '../ui.tsx'
import { LANG_NAME, getLang, tl, useLang } from '../lang.ts'
import { articleApi } from '../articles.ts'
import { statusText } from './Read.tsx'
import './read.css'
import './today.css'
import PushAsk from './PushAsk.tsx'

/** 처음에 보이는 오늘 단어 줄 수(나머지는 「나머지 N개 보기」) */

export default function Today({ onSettings }: { onSettings: (p: Partial<Settings>) => Promise<void> }) {
  // 알림의 빈칸 문제 링크(?first=)는 세션으로 바로
  const first = useRoute().query.get('first')
  useEffect(() => {
    if (first) navigate(`/session?first=${encodeURIComponent(first)}`, true)
  }, [first])
  const lang = useLang()
  // 세션으로 바로 갈 거면 여기서 받지 않는다(미리 받은 오늘 몫은 세션이 쓴다)
  const today = useAsync(async () => ({ lang, t: await (first ? new Promise<TodayResponse>(() => {}) : api.today()) }), [lang])
  const [sheet, setSheet] = useState(false)
  const closeSheet = useCallback(() => setSheet(false), [])
  const [langOpen, setLangOpen] = useState(false)
  const closeLang = useCallback(() => setLangOpen(false), [])
  // 언어를 바꾼 직후엔 옛 언어 몫을 감춘다
  const d = today.data?.lang === lang ? today.data.t : undefined
  // 영어 단어가 하나도 없으면 첫 사용 빈 화면(넣는 길은 2단계)
  const noWords = lang === 'en' && d?.lang_words === 0
  return (
    <>
      <Top title="" actions />
      <main className="page td">
        <h1 className="k-ltitle">
          <button type="button" className="k-ltitle-btn" data-lang-title aria-haspopup="dialog" aria-label={`공부할 언어, ${LANG_NAME[lang]}`} onClick={() => setLangOpen(true)}>
            {LANG_NAME[lang]}
            <IconChevronDown size={24} />
          </button>
        </h1>
        <PushAsk />
        {/* M1 말해보카 홈(F3): 연속 학습 카드 → 오늘 공부 큰 카드 → 기사, 더 하기 줄 */}
        <StreakCard doneToday={(d?.plan.done ?? 0) > 0} />
        {noWords ? (
          <div className="empty">
            <Emoji name="study" size={120} />
            <h2>영어 단어가 아직 없어요</h2>
            <p>넣은 단어만 공부해요</p>
          </div>
        ) : d ? (
          <Plan key={d.date + lang} d={d} onSettings={onSettings} onChanged={today.reload} />
        ) : today.error ? (
          <ErrorBox error={today.error} onRetry={today.reload} />
        ) : (
          <Skeleton variant="rectangle" width="100%" height={184} radius={12} />
        )}
        <ul className="k-list td-more">
          {/* 오늘의 기사 · 표현은 독일어 기사에서 온 것 */}
          {lang === 'de' && <ArticleSlot />}
          {!noWords && (
            <>
              <li>
                <button type="button" className="k-row td-link" onClick={() => navigate('/session?more=1')}>
                  <span className="k-row-main">{T.more10}</span>
                  <IconChevronRight className="k-row-end" size={20} aria-hidden />
                </button>
              </li>
              <li>
                <button type="button" className="k-row td-link" onClick={() => setSheet(true)}>
                  <span className="k-row-main">{T.practice}</span>
                  <IconChevronRight className="k-row-end" size={20} aria-hidden />
                </button>
              </li>
            </>
          )}
        </ul>
      </main>
      <LangSheet open={langOpen} onClose={closeLang} />
      <PracticeSheet open={sheet} studiedToday={(d?.plan.done ?? 0) > 0} onClose={closeSheet} />
    </>
  )
}

/** 오늘 몫 고리(M1, 말해보카 「0/17」): 끝낸 장 / 오늘 몫 */
function Ring({ done, total }: { done: number; total: number }) {
  const pct = Math.round((done / Math.max(1, total)) * 100)
  return (
    <div className="td-ring" style={{ ['--pct' as string]: `${pct}%` }} role="img" aria-label={T.planProgress(done, total)}>
      <i className="num">{done}/{total}</i>
    </div>
  )
}

const WEEKDAYS = ['월', '화', '수', '목', '금', '토', '일']
const addDay = (day: string, n: number) => new Date(Date.parse(day + 'T00:00:00Z') + n * 86_400_000).toISOString().slice(0, 10)

/** 연속 학습 카드(M1, 말해보카 홈 맨 위): 불꽃 + 「연속 학습 N일」 + 월~일 동그라미, 공부한 날은 노랑.
 *  기록은 /api/stats 의 heat(학습일별 채점 수)와 streak_days */
function StreakCard({ doneToday }: { doneToday: boolean }) {
  const lang = useLang()
  const st = useAsync(() => api.stats(), [lang])
  const today = studyDay()
  const monday = addDay(today, -((new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7))
  const heat = new Map((st.data?.heat ?? []).map((h) => [h.day, h.count]))
  const studied = (day: string) => (heat.get(day) ?? 0) > 0 || (day === today && doneToday)
  const days = WEEKDAYS.map((w, i) => ({ w, day: addDay(monday, i) }))
  const thisWeek = days.filter((x) => studied(x.day)).length
  const lastWeek = Array.from({ length: 7 }, (_, i) => addDay(monday, i - 7)).filter(studied).length
  const label = thisWeek > 0 ? `이번 주 ${thisWeek}일 공부` : `지난주 ${lastWeek}일 공부, 이번 주는 오늘부터`
  const streak = Math.max(st.data?.streak_days ?? 0, doneToday ? 1 : 0)
  return (
    <section className="k-card td-streak" aria-label="이번 주">
      <IconFlame className="td-flame" size={30} aria-hidden />
      <div className="td-streak-main">
        <p className="td-streak-t">{streak > 0 ? <>연속 학습 <b className="num">{streak}</b>일</> : st.data || doneToday ? label : '이번 주'}</p>
        {streak > 0 && <p className="td-sub">{label}</p>}
        <ol className="td-days">
          {days.map(({ w, day }) => (
            <li key={day} className={(studied(day) ? 'on ' : '') + (day === today ? 'now ' : '') + (day > today ? 'future' : '')}>
              <span aria-hidden>{w}</span>
              <span className="sr-only">{w}{studied(day) ? ' 공부함' : day > today ? '' : ' 안 함'}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  )
}

/** 오늘의 기사 줄 + 표현 복습 줄(v11 4단계). 기사가 없으면(평일 11시 전 첫 주 등) 아무것도 안 그린다 */
function ArticleSlot() {
  const [t, setT] = useState<Awaited<ReturnType<typeof articleApi.today>> | null>(null)
  const [due, setDue] = useState(0)
  useEffect(() => {
    let live = true
    articleApi.today().then((x) => live && setT(x), () => undefined)
    articleApi.exprDue(10).then((x) => live && setDue(x.items.length), () => undefined)
    return () => {
      live = false
    }
  }, [])
  const a = t?.article
  return (
    <>
      {a ? (
        <li>
          <button type="button" className="k-row td-article" onClick={() => navigate(`/article/${a.id}`)}>
            <span className="k-row-main">
              <b className="td-art-t" lang="de">{a.title}</b>
              <span className="k-row-meta">
                {t?.is_today ? '오늘의 기사' : '지난 평일 기사'}, 약 {Math.max(2, Math.round(a.words / 35))}분, {statusText(a)}
              </span>
            </span>
            <IconChevronRight className="k-row-end" size={20} aria-hidden />
          </button>
        </li>
      ) : null}
      {due ? (
        <li>
          <button type="button" className="k-row" onClick={() => navigate('/expressions')}>
            <span className="k-row-main">
              <span>표현 복습 {due >= 10 ? '10개+' : `${due}개`}</span>
              <span className="k-row-meta">기사에서 저장한 표현</span>
            </span>
            <IconChevronRight className="k-row-end" size={20} aria-hidden />
          </button>
        </li>
      ) : null}
    </>
  )
}

/** 오늘 단어 한 줄: 관사 색 단어 · 뜻 · 예문 한 줄(회색) · 듣기. 줄을 누르면 단어 상세 */
function WordRow({ it }: { it: DeckItem }) {
  const w = it.word
  return (
    <li className="k-row td-w">
      <a className="k-row-main td-w-main" {...linkTo('/word/' + w.id)}>
        <Lemma word={w} className="td-lemma" />
        <span className="td-mean">{w.gloss_ko ?? T.meaningPending}</span>
        {w.example_de && (
          <span className="k-row-meta td-ex" lang={w.lang === 'en' ? 'en' : 'de'}>
            {w.example_de}
          </span>
        )}
      </a>
      <SpeakIcon word={w} />
    </li>
  )
}

/** 오늘 몫: 요약 두 줄 · 오늘 단어 줄 · 아래 고정 「시작」 · 복습만 · (끝났으면) O X · 새 단어 +5 */
function Plan({ d, onSettings, onChanged }: { d: TodayResponse; onSettings: (p: Partial<Settings>) => Promise<void>; onChanged: () => void }) {
  const toast = useToaster()
  const [busy, setBusy] = useState(false)
  const [all, setAll] = useState(false)
  const left = d.due.length + d.fresh.length
  const { total, done, extra, extra_max } = d.plan
  const reviewOnly = d.settings.review_only_day === d.date
  const away = d.settings.vacation_until && d.settings.vacation_until >= d.date ? d.settings.vacation_until : ''
  const c = todayCounts(d)
  // 오늘 몫 끝에 이어 보는 저장한 표현 수(세션과 같은 하루 3개)
  const [exprN, setExprN] = useState(0)
  useEffect(() => {
    let live = true
    if (getLang() === 'de') articleApi.exprDue(EXPR_PER_DAY).then((x) => live && setExprN(x.items.length), () => undefined)
    return () => {
      live = false
    }
  }, [])

  // 복습만(B6): 이 학습일만 새 카드 0. 다음 학습일엔 저절로 풀린다
  const setReviewOnly = async (on: boolean) => {
    await onSettings({ review_only_day: on ? d.date : '' })
    onChanged()
  }
  // 새 단어 +5(D3): 오늘 목록 뒤에 5개. 하루 상한까지
  const more = async () => {
    setBusy(true)
    try {
      const t = await api.todayMore()
      if (t.plan.extra === extra) toast(T.newPlusNone, 'cautionary')
      onChanged()
    } catch (e) {
      toast(`${T.newPlusFail}, ${errorText(e)}`, 'negative')
    } finally {
      setBusy(false)
    }
  }
  const reviewOnlyRow = (
    <ul className="k-list">
      <li className="k-row td-switch">
        <span className="k-row-main">{T.reviewOnly}</span>
        <Switch aria-label={T.reviewOnly} checked={reviewOnly} onCheckedChange={(on) => void setReviewOnly(on)} />
      </li>
    </ul>
  )
  const awayNote = away && <p className="td-sub">{T.away(fmtDay(away))}</p>

  // 남은 카드가 있음 → 오늘 단어 줄 · 시작(이어서)
  if (left > 0) {
    const steps = [
      c.review > 0 && `${T.stepReview} ${c.review}`,
      c.fresh > 0 && `${T.stepNew} ${c.fresh}`,
      c.quiz > 0 && `${T.stepQuiz} ${c.quiz}`,
      exprN > 0 && `표현 ${exprN}`,
    ].filter(Boolean)
    const items = orderToday(d)
    const shown = all ? items : []
    return (
      <>
        {/* M1 오늘 공부 큰 카드: 보르티 + 제목과 단계 + 오른쪽 고리(끝낸 장 / 오늘 몫) + 입체 시작 단추 */}
        <section className="k-card td-hero" aria-label={T.plan}>
          <Emoji name="study" size={112} className="td-hero-pic" />
          <div className="td-hero-row">
            <div className="td-sum">
              <h2 className="td-hero-t">오늘 공부</h2>
              {steps.length > 0 && <p className="td-sub">{steps.join(', ')}</p>}
              <p className="td-sub">{T.planCount(left, minutesFor(left, d.sec_per_card))}</p>
            </div>
            <Ring done={done} total={total} />
          </div>
          {/* 쉰 다음 날 복습 상한(v13 L2) */}
          {d.plan.deferred ? <p className="td-sub">쉰 다음 날이라 복습은 40장까지, 나머지 {d.plan.deferred}장은 내일부터</p> : null}
          {awayNote}
          <Button fullWidth size="large" onClick={() => navigate('/session')}>
            {done > 0 ? T.resume : T.start}
          </Button>
        </section>
        {/* 오늘 볼 단어는 접힌 줄 하나(F3: 홈은 말해보카 짜임, 단어 목록은 단어 탭) */}
        <ul className="k-list td-words" aria-label="오늘 볼 단어">
          <li>
            <button type="button" className="k-row td-all" aria-expanded={all} onClick={() => setAll(!all)}>
              <span className="k-row-main">오늘 볼 단어 {items.length}개</span>
              <IconChevronDown className={'k-row-end td-chev' + (all ? ' up' : '')} size={20} aria-hidden />
            </button>
          </li>
          {shown.map((it) => (
            <WordRow key={it.word.id} it={it} />
          ))}
        </ul>
        {(d.fresh.length > 0 || reviewOnly) && reviewOnlyRow}
      </>
    )
  }

  // 오늘 몫 끝(또는 처음부터 없음) → O · X · 내일 복습 · 표현 복습 · 새 단어 +5
  const ended = total > 0
  return (
    <>
      <section className="k-card td-hero" aria-label={T.plan}>
        <Emoji name={ended ? 'party' : 'happy'} size={112} className="td-hero-pic" />
        <h2 className="td-hero-t">{ended ? T.planDone : T.planEmpty}</h2>
        {ended ? (
          <p className="td-sub td-ox">
            {T.o} <b className="num">{d.ratings.good}</b>, {T.x} <b className="num">{d.ratings.again}</b>, <Tomorrow />
          </p>
        ) : (
          <p className="td-sub">{reviewOnly ? T.planEmptyReviewOnly : T.planEmptyDesc}</p>
        )}
        {awayNote}
        {exprN > 0 && (
          // 카드는 끝났어도 오늘 표현 복습이 남았으면 세션으로(카드가 없으면 표현부터)
          <Button fullWidth size="large" onClick={() => navigate('/session')}>
            표현 복습 {exprN}개
          </Button>
        )}
      </section>
      {reviewOnly
        ? reviewOnlyRow
        : extra < extra_max && (
            <ul className="k-list">
              <li>
                <button type="button" className="k-row" disabled={busy} aria-busy={busy || undefined} onClick={more}>
                  <span className="k-row-main">
                    <span>{T.newPlus}</span>
                    <span className="k-row-meta">{T.newPlusNote(extra, extra_max)}</span>
                  </span>
                  {busy ? <span className="k-spin k-row-end" aria-hidden /> : <IconChevronRight className="k-row-end" size={20} aria-hidden />}
                </button>
              </li>
            </ul>
          )}
    </>
  )
}

/** 내일 복습 수(오늘 몫을 끝냈을 때만 부른다) */
function Tomorrow() {
  const lang = useLang()
  const st = useAsync(() => api.stats(), [lang])
  return <>{T.tomorrow('')}{st.data ? <CountUp value={st.data.due_tomorrow} /> : <span className="num">…</span>}</>
}

/** 연습 목록(6절: 빈칸 · 짝 · 뜻 · 쓰기 · 관사 · 넘겨 보기). 방식을 늘리면 여기 한 줄(문제 꼴은 practice.ts · Quiz.tsx) */
interface Entry {
  key: keyof typeof MODE_NAME
  desc: string
  mode?: PracticeMode
}
const ENTRIES: Entry[] = [
  { key: 'mix', desc: '카드에 맞는 문제를 섞어서(오늘 몫과 같은 방식) · 끝 화면 「+10개」와 같아요' },
  { key: 'cloze', desc: MODES.cloze.desc, mode: 'cloze' },
  { key: 'match', desc: MODES.match.desc, mode: 'match' },
  { key: 'meaning', desc: '독일어 → 뜻, 뜻 → 독일어', mode: 'meaning' }, // 보일 때 tl()
  { key: 'write', desc: MODES.write.desc, mode: 'write' },
  { key: 'listen', desc: MODES.listen.desc, mode: 'listen' },
  { key: 'artikel', desc: 'der · die · das 1분' },
  { key: 'swipe', desc: '배운 카드를 넘기며 뜻 확인' },
]
const SCOPES: Array<[string, string]> = [
  ['today', T.scopeToday],
  ['week', T.scopeWeek],
  ['all', T.scopeAll],
  ['wrong', T.scopeWrong],
]

/** 「연습 ›」 바텀시트: 목록 → (범위 × 분량 · 뜻은 방향) → 시작. 관사는 바로 */
function PracticeSheet({ open, studiedToday, onClose }: { open: boolean; studiedToday: boolean; onClose: () => void }) {
  const lang = useLang()
  const [entry, setEntry] = useState<Entry | null>(null)
  const [scope, setScope] = useState('today')
  const [n, setN] = useState('10')
  const [dir, setDir] = useState<'meaning' | 'meaning_rev'>('meaning')
  const swipe = entry?.key === 'swipe'
  // 고정 함수: BottomSheet 가 onClose 가 바뀔 때마다 시트에 초점을 다시 옮긴다
  const close = useCallback(() => {
    setEntry(null)
    onClose()
  }, [onClose])
  const pick = (e: Entry) => {
    if (e.key === 'artikel') {
      close()
      navigate('/artikel')
      return
    }
    // 오늘 아직 안 했으면 「최근 7일」부터
    setScope(studiedToday ? 'today' : 'week')
    setN('10')
    setEntry(e)
  }
  const start = () => {
    if (!entry) return
    const path = swipe
      ? `/drill?scope=${scope}&n=${n}`
      : entry.key === 'mix'
        ? `/session?more=1&scope=${scope}&n=${n}`
        : `/practice?mode=${entry.mode === 'meaning' ? dir : entry.mode}&scope=${scope}&n=${n}`
    close()
    navigate(path)
  }
  const scopes = swipe ? SCOPES.slice(0, 3) : SCOPES
  const sizes = swipe ? ['10', '30', '50'] : ['10', '20', '30']
  return (
    <BottomSheet open={open} onClose={close} title={entry ? MODE_NAME[entry.key] : T.practiceTitle}>
      {!entry ? (
        <>
        <LangSwitch />
        <ul className="td-modes">
          {/* 관사 연습은 독일어 전용 */}
          {ENTRIES.filter((e) => lang === 'de' || e.key !== 'artikel').map((e) => (
            <li key={e.key}>
              <button type="button" className="td-mode" onClick={() => pick(e)}>
                <b>{MODE_NAME[e.key]}</b>
                <span className="small muted">{tl(e.desc)}</span>
                <IconChevronRight className="td-chev" size={20} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
        </>
      ) : (
        <div className="td-opts">
          <p className="small muted">{tl(entry.desc)}</p>
          {entry.mode === 'meaning' && (
            <>
              <p className="td-l">{T.dirLabel}</p>
              <SegmentedControl size="small" value={dir} onValueChange={(v) => setDir(v as typeof dir)}>
                <SegmentedControlItem value="meaning">{T.dirMeaning}</SegmentedControlItem>
                <SegmentedControlItem value="meaning_rev">{T.dirRev}</SegmentedControlItem>
              </SegmentedControl>
            </>
          )}
          <p className="td-l">{T.scopeLabel}</p>
          <div className="td-scopes" role="radiogroup" aria-label={T.scopeLabel}>
            {scopes.map(([v, l]) => (
              <Chip key={v} role="radio" aria-checked={scope === v} active={scope === v} onClick={() => setScope(v)}>
                {l}
              </Chip>
            ))}
          </div>
          <p className="td-l">{T.sizeLabel}</p>
          <SegmentedControl size="small" value={n} onValueChange={setN}>
            {sizes.map((v) => (
              <SegmentedControlItem key={v} value={v}>
                {v}
              </SegmentedControlItem>
            ))}
          </SegmentedControl>
          <p className="small muted">{swipe ? T.swipeNote : T.practiceNote}</p>
          <div className="td-act">
            <Button variant="outlined" color="assistive" leadingContent={<IconChevronLeft size={18} aria-hidden />} onClick={() => setEntry(null)}>
              {T.practiceBack}
            </Button>
            <Button onClick={start}>{T.start}</Button>
          </div>
        </div>
      )}
    </BottomSheet>
  )
}
