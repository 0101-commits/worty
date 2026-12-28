// 오늘 몫 한 세션(기획 v11 5절): #/session — 진행 막대 하나, 카드 상태에 맞는 연습을 섞어 낸다(session.ts planStep).
// 채점은 쌓았다가 판 끝(또는 앱을 내릴 때) 한 번에 보낸다(sendReviews — 못 보내면 기기에 적어 두고 다음에 열 때 다시).
// 「섞어서」(#/session?more=1&scope=week&n=10 — 끝 화면 「+10개」 · 오늘 › 연습 맨 위)는 배운 단어로 같은 세션을 돌리고
// 결과는 연습 기록(/api/practice)에 적는다 — 틀린 단어는 서버가 「다시」로. 끝 화면에 「틀린 단어만 다시」.
import { useWide } from '../hooks.ts'
import { Pics } from '../pics.tsx'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import { BottomSheet, Button, IconButton, ProgressBar, Skeleton, TextField } from '../k/index.tsx'
import { IconClose, IconFlipBackward, IconMore } from '../k/icons.tsx'
import type { DeckItem, PoolWord, PracticeResultsRequest, PracticeScope, Rating } from '../../shared/api.ts'
import { api, errorText, sendReviews } from '../api.ts'
import { StudySettings } from '../StudySheet.tsx'
import { deckReducer, initDeck, remaining } from '../deck.ts'
import { useAsync } from '../hooks.ts'
import { linkTo, navigate, useRoute } from '../router.ts'
import { MORE_N, autoGrade, limitFor, mergePool, SHORT_N, orderToday, oxCount, planStep, practiceMode, isHard, type Kind, type Step } from '../session.ts'
import { CardFace, SwipeDeck } from '../SwipeDeck.tsx'
import { T } from '../text.ts'
import { ErrorBox, Lemma, useToaster } from '../ui.tsx'
import { ArtikelView, ChoiceView, MatchView, WriteView, type AnswerMeta } from './Quiz.tsx'
import { TripEnd } from '../trip.tsx'
import { HardIntro } from './HardIntro.tsx'
import './session.css'

interface Loaded {
  mode: 'today' | 'more'
  /** 처음 줄 */
  queue: DeckItem[]
  pool: PoolWord[]
  /** 오늘 학습일 끝(오늘 몫만). 채점 뒤 이보다 앞에 다시 볼 카드는 같은 판 뒤로 */
  dayEnd: string | null
  key: string
  /** 짧은 공부(10장)인데 오늘 카드가 더 남아 있음 */
  short?: boolean
}

async function loadToday(first: string | null, short: boolean): Promise<Loaded> {
  // 보기(오답) 재료는 연습 재료 요청에 딸려 온다. 못 받으면 오늘 카드 단어로만
  // 판 4 과제 16: 저장한 표현은 단어 표의 표현 카드가 되어 오늘 몫 안에 섞여 온다(따로 잇던 표현 복습 단계 없앰)
  const [t, p] = await Promise.all([api.today(), api.practice('all', 1).catch(() => null)])
  const all = orderToday(t, first)
  const queue = short ? all.slice(0, SHORT_N) : all
  return { mode: 'today', short: queue.length < all.length, queue, pool: mergePool(p?.pool ?? [], queue), dayEnd: t.day_end, key: t.date + t.settings.review_only_day + (first ?? '') }
}

const MORE_SCOPES: PracticeScope[] = ['today', 'week', 'all', 'wrong']
const MORE_SIZES = [10, 20, 30]

/** 섞어서 연습 재료. 범위를 안 정했으면(끝 화면 「+10개」) 최근 7일 → 모자라면 전체. only = 「틀린 단어만 다시」 */
async function loadMore(scope: PracticeScope | null, n: number, only: DeckItem[] | null): Promise<Loaded> {
  const usable = (items: DeckItem[]) => items.filter((it) => it.word.gloss_ko)
  if (only) {
    const p = await api.practice('all', 1).catch(() => null)
    return { mode: 'more', queue: only, pool: mergePool(p?.pool ?? [], only), dayEnd: null, key: 'more' + Date.now() }
  }
  let r = await api.practice(scope ?? 'week', n)
  if (!scope && usable(r.items).length < 4) r = await api.practice('all', n)
  const queue = usable(r.items).slice(0, n)
  return { mode: 'more', queue, pool: mergePool(r.pool, queue), dayEnd: null, key: 'more' + Date.now() }
}

export default function Session() {
  const q = useRoute().query
  const more = q.get('more') === '1'
  const first = q.get('first')
  const scope = MORE_SCOPES.find((x) => x === q.get('scope')) ?? null
  const n = MORE_SIZES.includes(Number(q.get('n'))) ? Number(q.get('n')) : MORE_N
  const short = !more && q.get('short') === '1'
  const [round, setRound] = useState(0)
  const [only, setOnly] = useState<DeckItem[] | null>(null)
  const data = useAsync(() => (more ? loadMore(scope, n, only) : loadToday(first, short)), [more, first, round, scope, n, only, short])
  const again = () => {
    setOnly(null)
    if (more) setRound((k) => k + 1)
    else navigate('/session?more=1')
  }
  const retryWrong = (items: DeckItem[]) => {
    setOnly(items)
    setRound((k) => k + 1)
  }
  if (data.data && !data.loading) return <Run key={data.data.key} d={data.data} onMore={again} onRetry={retryWrong} />
  return (
    <div className="ss">
      <SessionHead value={0} count="" />
      <main className="page ss-page">
        {data.error ? (
          <ErrorBox error={data.error} onRetry={data.reload} />
        ) : (
          <>
            <Skeleton variant="rectangle" width="100%" height={268} radius={16} />
            <Skeleton variant="text" width="50%" height={28} />
          </>
        )}
      </main>
    </div>
  )
}

function SessionHead({ value, count, pos, onUndo, onMenu, settings }: { value: number; count: string; pos?: number; onUndo?: () => void; onMenu?: () => void; settings?: 'card' | 'quiz' }) {
  return (
    <header className="ss-head">
      <IconButton aria-label={T.sessionClose} onClick={() => navigate('/today')}>
        <IconClose />
      </IconButton>
      <ProgressBar value={value} label={T.progress} />
      {/* data-pos = 지금까지 넘긴 장 수 + 1(점검 스크립트용 — 보이는 글은 「남은 N」) */}
      <span className="ss-count num" data-testid="progress" data-pos={pos} aria-live="polite">
        {count}
      </span>
      {onUndo && (
        <IconButton aria-label={T.undo} onClick={onUndo}>
          <IconFlipBackward />
        </IconButton>
      )}
      {settings && <StudySettings where={settings} auto={false} />}
      {onMenu && (
        <IconButton aria-label={T.menu} onClick={onMenu}>
          <IconMore />
        </IconButton>
      )}
    </header>
  )
}

/** 지금 단계에서 답한 결과(「다음」을 누르면 줄에 반영) */
interface Answered {
  kind: Kind
  grades: Array<{ word_id: string; rating: Rating; at: string }>
}

function Run({ d, onMore, onRetry }: { d: Loaded; onMore: () => void; onRetry: (items: DeckItem[]) => void }) {
  const toast = useToaster()
  const today = d.mode === 'today'
  // 오늘 몫: 「다시」만 판 뒤로 + 오늘 학습일 안에 다시 볼 카드는 판 뒤로(F2). +10개: 판 뒤로 안 보냄(한 번씩)
  const [s, dispatch] = useReducer(deckReducer, d, (x) => initDeck(x.queue, today ? 1 : (0 as Rating), x.dayEnd))
  const [sid] = useState(() => Date.now().toString(36) + Math.random().toString(36).slice(2, 8))
  const [lastKind, setLastKind] = useState<Kind | null>(null)
  const [undoable, setUndoable] = useState(false)
  // 지금 문제에 답했고 아직 「다음」을 안 눌렀음 → 되돌리면 같은 문제를 처음부터(retry 로 다시 그림)
  const [ans, setAns] = useState(false)
  const [retry, setRetry] = useState(0)
  const prevKind = useRef<Kind | null>(null)
  const [menu, setMenu] = useState(false)
  const closeMenu = useCallback(() => setMenu(false), [])
  const [skipped, setSkipped] = useState(0)
  const total = s.queue.length
  const wide = useWide()
  // 진행 표시 = 남은 낱말(소개 뒤 퀴즈·다시 보기로 줄이 늘어도 늘지 않음, v13 U2)
  const left0 = remaining(s)
  const answered = useRef<Answered | null>(null)
  // +10개: 채점 하나(단어|시각) → 퀴즈 꼴(연습 기록 방식)
  const kinds = useRef(new Map<string, Kind>())

  const step = useMemo(
    () => planStep(s.queue, s.index, { pool: d.pool, seen: s.reshows, introduced: s.introduced, lastKind, practice: !today }),
    // 줄 · 자리가 바뀔 때만 새로 정한다(보기 섞기가 다시 그릴 때마다 바뀌지 않게). lastKind 는 채점과 같은 때 바뀐다
    [s.queue, s.index],
  )

  // 보내기: 아직 안 보낸 채점만. 이벤트 처리기에서 최신 상태를 읽으려고 ref 에 둔다.
  const latest = useRef(s)
  useEffect(() => {
    latest.current = s
  }, [s])
  const flush = useCallback(
    (keepalive: boolean): Promise<unknown> | null => {
      const st = latest.current
      const list = st.pending.slice(st.sentCount)
      if (!list.length) return null
      latest.current = { ...st, sentCount: st.pending.length }
      dispatch({ type: 'flush' })
      if (today) return sendReviews({ session_id: sid, reviews: list }, keepalive)
      const byMode = new Map<PracticeResultsRequest['mode'], PracticeResultsRequest['results']>()
      for (const r of list) {
        const k = kinds.current.get(`${r.word_id}|${r.reviewed_at}`)
        const m = k ? practiceMode(k) : null
        if (!m) continue
        byMode.set(m, [...(byMode.get(m) ?? []), { word_id: r.word_id, correct: r.rating >= 2, at: r.reviewed_at }])
      }
      return Promise.all([...byMode].map(([mode, results]) => api.savePractice({ mode, results }, keepalive)))
    },
    [sid, today],
  )

  // 판 끝 → 한 번 전송(끝 화면은 바로). 실패해도 채점은 기기에 남아 다음에 열 때 다시 보낸다
  useEffect(() => {
    if (!s.finished) return
    flush(false)?.catch((e) => toast((today ? T.sendFail : T.saveFail)(errorText(e)), 'negative'))
  }, [s.finished, flush, toast, today])

  // 앱을 내리거나 다른 화면으로 가면 그때까지의 채점을 보낸다
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush(true)?.catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      flush(false)?.catch(() => undefined)
    }
  }, [flush])

  // 답 하나 적기(퀴즈). 짝 맞추기는 단어마다 한 번씩 불린다
  const record = (kind: Kind, word_id: string, rating: Rating) => {
    const at = new Date().toISOString()
    answered.current = { kind, grades: [...(answered.current?.grades ?? []), { word_id, rating, at }] }
    setAns(true)
  }
  const onAnswer = (kind: Kind) => (correct: boolean, id: string, meta: AnswerMeta) => record(kind, id, autoGrade({ correct, ...meta }, limitFor(kind)))
  // 「다음」: 답한 결과를 줄에 반영(카드마다 채점 하나)
  const advance = () => {
    const a = answered.current
    answered.current = null
    if (!a?.grades.length) return
    for (const g of a.grades) kinds.current.set(`${g.word_id}|${g.at}`, a.kind)
    if (a.grades.length === 1) dispatch({ type: 'grade', rating: a.grades[0].rating, at: a.grades[0].at })
    else dispatch({ type: 'gradeMany', grades: a.grades }) // 짝은 맞춘 차례로 적힌다 — 리듀서가 줄 차례로 놓는다
    prevKind.current = lastKind
    setLastKind(a.kind)
    setAns(false)
    setUndoable(true) // 보내기 전까지 1단계
  }
  // 잘못 누른 답: 「다음」 전이면 같은 문제를 처음부터
  const undoAnswer = () => {
    answered.current = null
    setAns(false)
    setRetry((k) => k + 1)
  }
  // 카드 뒤집기: X · O 를 누르거나 밀면 바로 채점
  const gradeFlip = (rating: Rating) => {
    const at = new Date().toISOString()
    kinds.current.set(`${s.queue[s.index]?.word.id}|${at}`, 'flip')
    answered.current = null
    dispatch({ type: 'grade', rating, at })
    prevKind.current = lastKind
    setLastKind('flip')
    setUndoable(true) // 보내기 전까지 1단계(채점은 판 끝에 보낸다)
  }
  const undo = () => {
    answered.current = null
    dispatch({ type: 'undo' })
    setUndoable(false)
    setAns(false)
    setLastKind(prevKind.current)
  }
  // 소개 카드 「다음」: 채점 없이 몇 장 뒤로 — 그때 퀴즈로(방금 본 뜻을 바로 묻지 않게)
  const introduce = () => {
    answered.current = null
    setAns(false)
    dispatch({ type: 'introduce' })
    setUndoable(false)
  }
  // v14 L6 이미 아는 낱말: 서버가 일주일 뒤 복습으로 보내고 오늘 새 단어 몫을 다음 후보로 채운다 → 이 판에서는 뺀다
  const known = async (id: string) => {
    try {
      await api.knownWord(id)
      answered.current = null
      setAns(false)
      dispatch({ type: 'skip' })
      setUndoable(false)
      toast('일주일 뒤 복습으로 보냈어요', 'positive')
    } catch (e) {
      toast(errorText(e), 'negative')
    }
  }
  const skip = () => {
    answered.current = null
    setAns(false)
    setMenu(false)
    dispatch({ type: 'skip' })
    setSkipped((n) => n + 1)
    setUndoable(false)
  }

  if (s.finished) {
    const c = oxCount(s.pending)
    // 섞어서 연습에서 틀린 카드(한 장씩만 나온다)
    const wrongIds = new Set(s.pending.filter((p) => p.rating === 1).map((p) => p.word_id))
    const wrong = [...new Map(s.queue.filter((it) => wrongIds.has(it.word.id)).map((it) => [it.word.id, it] as const)).values()]
    const ox = c
    const seen = new Set(s.pending.map((p) => p.word_id)).size
    return (
      <div className="ss">
        <SessionHead value={1} count="" />
        <main className="page ss-page">
          <section className="ss-end">
            {today && s.pending.length > 0 ? <TripEnd fallback={null} /> : null}
            <h1>{total === 0 ? (today ? T.planEmpty : T.moreEmpty) : d.short ? T.shortDone(seen) : today ? T.planDone : T.sessionMore}</h1>
            {/* 판 4 과제 19(산타 참고): 수를 카드로 나눈다 — 맞힘, 틀림, 본 단어 */}
            {s.pending.length > 0 && (
              <>
                <p className="small muted center ss-result">
                  {T.oxCount(ox.o, ox.x)}, 본 단어 {seen}개
                </p>
                {today && <Pics items={s.queue.filter((it, i) => s.pending.some((p) => p.word_id === it.word.id && p.rating > 1) && s.queue.findIndex((q) => q.word.id === it.word.id) === i)} label="오늘 색칠한 그림" painted />}
              </>
            )}
            {skipped > 0 && today && <p className="small muted center">{T.sessionLeft(skipped)}</p>}
            {wrong.length > 0 && (
              <div className="pgloss">
                <p className="small muted">
                  틀린 단어 {wrong.length}개. {today ? '곧 다시 나와요.' : T.practiceNote}
                </p>
                {wrong.map((it) => (
                  <a key={it.word.id} className="kv" {...linkTo('/word/' + it.word.id)}>
                    <Lemma word={it.word} />
                    <span className="small muted">{it.word.gloss_ko}</span>
                  </a>
                ))}
              </div>
            )}
            {!today && wrong.length > 0 && (
              <Button fullWidth size="large" onClick={() => onRetry(wrong)}>
                틀린 단어만 다시
              </Button>
            )}
            {d.short ? (
              <Button fullWidth size="large" onClick={() => navigate('/today')}>
                {T.backToday}
              </Button>
            ) : (
              <Button fullWidth size="large" variant={!today && wrong.length > 0 ? 'outlined' : 'solid'} color={!today && wrong.length > 0 ? 'assistive' : 'primary'} onClick={onMore}>
                {T.more10}
              </Button>
            )}
            <div className="ss-end-links">
              <a className="ss-link" {...linkTo('/stats')}>
                {T.record} ›
              </a>
              {!d.short && (
                <a className="ss-link" {...linkTo('/today')}>
                  {T.backToday}
                </a>
              )}
            </div>
          </section>
        </main>
      </div>
    )
  }

  if (!step) return null
  const item = step.items[0]
  const stepKey = `${s.index}|${s.pending.length}|${skipped}|${retry}`
  const single = step.items.length === 1
  return (
    <div className="ss">
      <SessionHead
        value={(left0.total - left0.left) / Math.max(1, left0.total)}
        count={T.left(left0.left)}
        pos={s.index + 1}
        onUndo={ans ? undoAnswer : undoable && s.history ? undo : undefined}
        onMenu={single ? () => setMenu(true) : undefined}
        settings={step.kind === 'flip' ? 'card' : 'quiz'}
      />
      {/* 뒤집기 카드와 소개 카드는 같은 틀(ss-flip = 머리 막대와 아래 막대 사이를 꽉 채운 카드 한 장) */}
      <main className={'page ss-page' + (step.kind === 'flip' || step.intro ? ' ss-flip' : '')} data-step={step.kind}>
        <h1 className="sr-only">공부</h1>
        {step.kind === 'flip' ? (
          <SwipeDeck key={stepKey} cards={[{ key: stepKey, item }]} onGrade={gradeFlip} onUndo={undoable ? undo : undefined} />
        ) : (
          <StepView key={stepKey} step={step} pool={d.pool} onAnswer={onAnswer(step.kind)} onNext={advance} onIntro={introduce} onKnown={known} />
        )}
      </main>
        {wide && today && (
          <aside className="ss-side" aria-label="오늘 그림 목록">
            <Pics items={s.queue} label="오늘 그림" done={new Set(s.pending.filter((p) => p.rating > 1).map((p) => p.word_id))} />
          </aside>
        )}
      <MoreMenu open={menu} item={item} onClose={closeMenu} onSkip={skip} />
    </div>
  )
}

/** 소개 카드(새 단어 · 잊은 단어)는 채점하지 않고 몇 장 뒤로 보낸다(onIntro) — 그 카드가 다시 오면 퀴즈 */
function StepView({ step, pool, onAnswer, onNext, onIntro, onKnown }: { step: Step; pool: PoolWord[]; onAnswer: (correct: boolean, id: string, meta: AnswerMeta) => void; onNext: () => void; onIntro: () => void; onKnown: (id: string) => Promise<void> }) {
  if (step.intro && isHard(step.items[0].card)) return <HardIntro item={step.items[0]} pool={pool} onDone={onIntro} />
  if (step.intro) return <Intro item={step.items[0]} onDone={onIntro} onKnown={onKnown} />
  const q = step.q
  if (step.kind === 'artikel') return <ArtikelView item={step.items[0]} onAnswer={onAnswer} onNext={onNext} />
  if (q?.mode === 'match') return <MatchView q={q} onAnswer={onAnswer} onNext={onNext} />
  if (q?.mode === 'write') return <WriteView q={q} onAnswer={onAnswer} onNext={onNext} />
  if (q) return <ChoiceView q={q} onAnswer={onAnswer} onNext={onNext} />
  return null
}

/** 소개 카드: 그림 · 단어 · 뜻 · 예문(단어 강조) · 번역 → 「다음」(Enter) */
function Intro({ item, onDone, onKnown }: { item: DeckItem; onDone: () => void; onKnown: (id: string) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const fresh = item.card.state === 0 // 새 단어에만(잊은 단어 다시 소개에는 안 붙임)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key === 'Enter' || e.key === ' ') && !e.repeat && !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault()
        onDone()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onDone])
  return (
    <>
      <div className="fc intro" data-testid="intro">
        <CardFace item={item} back />
      </div>
      {/* 12-08: 한 줄 두 칸(뒤집기 카드 「다시, 알아요」와 같은 높이) — 두 줄이면 이 단계만 카드가 짧아졌다 */}
      <div className="ss-bar">
        <div className="ss-bar-in k-btns">
          {fresh && (
            <Button
              size="large"
              variant="outlined"
              color="assistive"
              loading={busy}
              onClick={async () => {
                setBusy(true)
                await onKnown(item.word.id)
                setBusy(false)
              }}
            >
              {T.alreadyKnown}
            </Button>
          )}
          <Button size="large" onClick={onDone} autoFocus>
            {T.next}
          </Button>
        </div>
      </div>
    </>
  )
}

/** 「⋯」: 그림 이상 · 뜻 수정 · 넘기기(예전 「이상해요」 자리). 알림은 다음 새벽 검토가 맨 먼저 본다 */
function MoreMenu({ open, item, onClose, onSkip }: { open: boolean; item: DeckItem | undefined; onClose: () => void; onSkip: () => void }) {
  const toast = useToaster()
  const [form, setForm] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const close = useCallback(() => {
    setForm(false)
    setNote('')
    onClose()
  }, [onClose])
  if (!item) return null
  const send = async (kind: 'image' | 'meaning') => {
    setBusy(true)
    try {
      await api.report(item.word.id, { kind, ...(note.trim() ? { note: note.trim() } : {}) })
      close()
      toast(T.reportThanks, 'positive')
    } catch (e) {
      toast(T.reportFail(errorText(e)), 'negative')
    } finally {
      setBusy(false)
    }
  }
  return (
    <BottomSheet open={open} onClose={close} title={<Lemma word={item.word} />}>
      {form ? (
        <div className="ss-menu-form">
          <TextField placeholder={T.menuNote} aria-label={T.menuNote} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} autoFocus />
          <div className="ss-menu-act k-btns">
            <Button variant="outlined" color="assistive" onClick={() => setForm(false)}>
              {T.close}
            </Button>
            <Button loading={busy} onClick={() => send('meaning')}>
              {T.menuSend}
            </Button>
          </div>
        </div>
      ) : (
        <ul className="ss-menu">
          <li>
            <button type="button" disabled={busy} onClick={() => send('image')}>
              {T.menuImage}
            </button>
          </li>
          <li>
            <button type="button" onClick={() => setForm(true)}>
              {T.menuMeaning}
            </button>
          </li>
          <li>
            <button type="button" onClick={onSkip}>
              {T.menuSkip}
            </button>
          </li>
        </ul>
      )}
    </BottomSheet>
  )
}
