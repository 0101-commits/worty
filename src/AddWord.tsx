// 「단어 추가」(단어 화면 ＋): 판 4 과제 10 — 모카 「단어 추가」 짜임의 전체 화면.
// 위 막대(닫기, 제목, 저장) · 줄 칸(단어, 뜻, 링크) · 설명 여러 줄 · 아래 최근 추가한 단어.
// 친 꼴이 활용형(nahm), 두 조각(nimmt … zu), 관사째(die Pläne), 소문자여도 단어장에서 기본형을 찾아 보여 주고 그 기본형으로 넣는다.
// 단어장에 없으면 새벽 작업이 사전 문법과 뜻(비우면 AI)으로 카드를 만든다. 띄어쓰기가 있으면 표현으로 넣는다.
// 영어(12-07): 새벽 작업을 기다리지 않고 저장하면 바로 카드가 된다(AI 열쇠가 있으면 예문, 레벨, 빈 뜻도 그때 채움). 변화형 찾기는 없다.
import { useEffect, useRef, useState } from 'react'
import { Button, IconButton } from './k/index.tsx'
import { IconClose } from './k/icons.tsx'
import type { LookupItem, RequestStatus, WordRequestItem } from '../shared/api.ts'
import { REQ_TEXT } from '../shared/request.ts'
import { stripArticle } from '../shared/search.ts'
import { genLine, partsLine } from '../shared/gram.ts'
import { ApiError, api, errorText } from './api.ts'
import { linkTo } from './router.ts'
import { useToaster } from './ui.tsx'
import { useLang } from './lang.ts'

const STATUS: Record<RequestStatus, string> = { queued: '내일 아침 전', added: '카드 만듦', exists: '이미 있음, 맨 앞으로', rejected: '제외' }
const PLACEHOLDER = { de: '예: Ermittlung, nahm, die Pläne', en: '예: resilience, take off' }

/**
 * 찾은 것 중 기본형으로 바꿔 추가할 단어 하나. 표제어로 맞으면 그것, 활용형으로만 맞으면 하나일 때만
 * (「nahm」 은 annehmen, zunehmen … 모두의 활용형이라 고르지 않고 후보만 보여 준다)
 */
function pickBase(items: LookupItem[]): { item: LookupItem | null; many?: string[] } {
  const first = items[0]
  if (!first) return { item: null }
  if (!first.via) return { item: first }
  const byForm = items.filter((x) => x.via)
  return byForm.length === 1 ? { item: first } : { item: null, many: byForm.map((x) => x.lemma) }
}

/** 단어 칸 글 → 찾을 꼴(관사 떼고 두 조각 이음) */
const lookForm = (w: string) => stripArticle(w.replace(/\s*(?:…|\.{2,})\s*/g, ' ')).trim()

// 판 4 ✦: Worker 에 Gemini 열쇠가 있나(한 번 물어 기억). 없거나 못 물으면 단추를 숨긴다
let fillOn: boolean | null = null
const FILL_ERR: Record<string, string> = {
  no_key: '지금은 AI로 채울 수 없어요. 직접 써 주세요.',
  ai_busy: '지금 AI가 바빠요. 잠시 뒤 다시 눌러 주세요.',
  ai_failed: 'AI가 답을 못 줬어요. 직접 써 주세요.',
  meaning_required: '뜻을 써 주세요.',
}

export function AddWord({ open, onClose, initialWord = '', initialUrl = '' }: { open: boolean; onClose: () => void; initialWord?: string; initialUrl?: string }) {
  const lang = useLang()
  const [word, setWord] = useState(initialWord)
  const [meaning, setMeaning] = useState('')
  const [url, setUrl] = useState(initialUrl)
  const [memo, setMemo] = useState('')
  const [busy, setBusy] = useState(false)
  const [aiOn, setAiOn] = useState(fillOn === true)
  const [filling, setFilling] = useState(false)
  const [list, setList] = useState<WordRequestItem[] | null>(null)
  const [match, setMatch] = useState<{ form: string; item: LookupItem | null; many?: string[] } | null>(null)
  const toast = useToaster()
  const first = useRef<HTMLInputElement>(null)
  const load = () => api.requests().then((r) => setList(r.items), () => setList([]))
  useEffect(() => {
    if (open && list === null) load()
  }, [open, list])
  // 「최근 추가한 단어」는 언어별 → 언어를 바꾸면 다시 읽는다
  useEffect(() => setList(null), [lang])
  useEffect(() => {
    if (!open || fillOn !== null) return
    api.fillInfo().then(
      (r) => {
        fillOn = r.enabled
        setAiOn(r.enabled)
      },
      () => setAiOn(false),
    )
  }, [open])
  useEffect(() => {
    if (!open) return
    first.current?.focus()
    const k = (e: KeyboardEvent) => escRef.current(e)
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [open])
  // Escape 는 아무것도 안 썼을 때만 닫는다(쓴 뜻, 설명을 날리지 않게)
  const typed = Boolean(word.trim() || meaning.trim() || memo.trim() || url.trim())
  const escRef = useRef((e: KeyboardEvent) => void e)
  escRef.current = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !typed) onClose()
  }
  // 「nimmt … zu」의 말줄임표는 점 셋으로(단어 글 규칙 REQ_TEXT 가 받는 꼴)
  const w = word.trim().replace(/…/g, '...')
  const ok = REQ_TEXT.test(w)
  const bad = Boolean(w) && !ok
  const en = lang === 'en'
  // 영어는 관사 떼기를 하지 않는다(「die out」의 die 를 떼지 않게)
  const form = en ? w : lookForm(w)
  // 영어는 뜻이 꼭 있어야 카드가 된다 → AI 가 없으면 뜻을 써야 저장
  const needMeaning = en && !aiOn && !meaning.trim()
  // 친 꼴로 단어장 찾기(0.3초 쉬면). 활용형이면 via 에 그 꼴이 온다(영어는 표제어 그대로만)
  useEffect(() => {
    if (!open || !ok || form.length < 2) return
    let live = true
    const t = setTimeout(() => {
      api.lookup(form).then(
        (r) => live && setMatch({ form, ...pickBase(r.items) }),
        () => live && setMatch({ form, item: null }),
      )
    }, 300)
    return () => {
      live = false
      clearTimeout(t)
    }
  }, [open, ok, form, lang])
  const hit = match && match.form === form ? match.item : null
  const many = match && match.form === form ? match.many : undefined
  const phrase = !hit && /\s/.test(form)
  const send = async () => {
    setBusy(true)
    try {
      // 단어장에 있으면 기본형으로 넣는다(활용형, 관사째, 소문자 → zunehmen, Plan). 찾기가 아직이면 지금 찾는다
      // 영어는 서버가 같은 표제어(대소문자 무시)를 찾아 맨 앞으로 올리거나 바로 카드를 만든다
      const base = en ? null : hit ?? (match?.form === form ? null : form.length >= 2 ? await api.lookup(form).then((x) => pickBase(x.items).item, () => null) : null)
      const r = await api.addRequest(base ? base.lemma : w, url.trim(), meaning.trim(), memo.trim())
      toast(
        r.status === 'added' ? '카드를 만들었어요. 다음 새 카드 맨 앞에 나와요.'
        : r.status === 'exists' || hit ? '단어장에 있는 단어예요. 새 카드 맨 앞으로 올렸어요.'
        : r.duplicate ? '이미 추가한 단어예요.'
        : '추가했어요. 내일 아침 전에 카드로 만들어요.',
        'positive',
      )
      setWord('')
      setMeaning('')
      setUrl('')
      setMemo('')
      setMatch(null)
      load()
    } catch (e) {
      toast((e instanceof ApiError && e.code && FILL_ERR[e.code]) || errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  // ✦: 빈 칸(뜻, 설명)만 채운다. 써 둔 글은 그대로. 저장은 사용자가
  const fill = async () => {
    setFilling(true)
    try {
      const x = await api.fill(w)
      const ex = x.example ? x.example + (x.example_ko ? ` (${x.example_ko})` : '') : ''
      const note = [ex, x.memo].filter(Boolean).join('\n').slice(0, 500)
      const putMeaning = !meaning.trim() && x.meaning
      const putMemo = !memo.trim() && note
      if (putMeaning) setMeaning(x.meaning.slice(0, 80))
      if (putMemo) setMemo(note)
      toast(putMeaning || putMemo ? '채웠어요. 확인하고 저장해 주세요.' : '써 둔 칸은 그대로 뒀어요.', 'positive')
    } catch (e) {
      toast((e instanceof ApiError && e.code && FILL_ERR[e.code]) || errorText(e), 'negative')
    } finally {
      setFilling(false)
    }
  }
  if (!open) return null
  const head = (
    <div className="aw-top">
      <IconButton aria-label="닫기" onClick={onClose}>
        <IconClose />
      </IconButton>
      <h2 id="aw-title">단어 추가</h2>
      <Button size="small" variant="text" disabled={!ok || busy || needMeaning} loading={busy} onClick={send}>
        저장
      </Button>
    </div>
  )
  const parts = hit ? partsLine(hit.gram) ?? genLine(hit.gram, hit.gender) : null
  return (
    <div className="aw-page" role="dialog" aria-modal="true" aria-labelledby="aw-title">
      {head}
      <div className="aw-body">
        <div className="aw-form">
          <label className={'aw-row' + (bad ? ' bad' : '')}>
            <span className="aw-k">단어</span>
            <input ref={first} className="aw-v aw-word" placeholder={PLACEHOLDER[lang]} aria-label="추가할 단어" aria-invalid={bad || undefined} lang={lang} autoCapitalize="none" value={word} onChange={(e) => setWord(e.target.value)} />
          </label>
          <label className="aw-row">
            <span className="aw-k">뜻</span>
            <input className="aw-v" placeholder={hit?.gloss_ko ?? (!en ? '비우면 내일 아침에 채워요' : aiOn ? '비우면 AI가 채워요' : '뜻을 써 주세요')} aria-label="뜻" maxLength={80} value={meaning} onChange={(e) => setMeaning(e.target.value)} />
          </label>
          <label className="aw-row">
            <span className="aw-k">링크</span>
            <input className="aw-v" type="url" inputMode="url" placeholder="기사 링크(선택)" aria-label="기사 링크" value={url} onChange={(e) => setUrl(e.target.value)} />
          </label>
          <label className="aw-row aw-row-memo">
            <span className="aw-k">설명</span>
            <textarea className="aw-v aw-memo" rows={3} maxLength={500} placeholder="외울 거리, 함께 쓰는 말(선택)" aria-label="설명" value={memo} onChange={(e) => setMemo(e.target.value)} />
          </label>
        </div>
        {/* 단어장에 이미 있는 단어는 뜻, 예문이 있다 → ✦ 안 보임(넣을 때 쓴 뜻은 새 단어에만 쓰인다) */}
        {aiOn && ok && !hit && (
          <Button className="aw-fill" variant="outlined" size="medium" fullWidth disabled={filling || busy} loading={filling} onClick={fill}>
            ✦ 뜻, 예문 채우기
          </Button>
        )}
        {bad && <p className="aw-err">글자로 된 단어 하나(60자 이내)만 넣어 주세요.</p>}
        {ok && (
          <div className="aw-base" aria-live="polite" data-aw-base>
            {hit ? (
              <>
                <p>
                  <span className="aw-base-k">기본형</span>{' '}
                  <a lang={lang} {...linkTo('/word/' + hit.id)}>
                    {hit.gender && hit.pos === 'noun' ? `${hit.gender} ${hit.lemma}` : hit.lemma}
                  </a>
                  {hit.via && <span className="aw-via"> ({hit.via}의 기본형)</span>}
                </p>
                {parts && (
                  <p className="aw-gram" lang="de">
                    {parts}
                  </p>
                )}
                <p className="aw-note">{hit.learned ? '이미 배우는 단어예요.' : `단어장에 있어요. 저장하면 ${en ? '' : '내일 '}새 카드 맨 앞으로 올려요.`}</p>
              </>
            ) : many ? (
              <p className="aw-note">
                여러 단어의 활용형이에요: <span lang="de">{many.join(', ')}</span>. 추가할 단어의 기본형을 입력해 주세요.
              </p>
            ) : en ? (
              <p className="aw-note">
                {phrase ? '띄어쓰기가 있어 표현으로 추가해요. ' : '새 단어예요. '}
                {aiOn ? '저장하면 바로 카드를 만들고 예문과 레벨은 AI가 채워요.' : '저장하면 바로 카드를 만들어요. 예문과 레벨은 내일 아침에 채워요.'}
              </p>
            ) : phrase ? (
              <p className="aw-note">띄어쓰기가 있어 표현으로 추가해요.</p>
            ) : (
              <p className="aw-note">새 단어예요. 문법은 사전에서 채우고, 뜻을 비우면 뜻도 내일 아침에 채워요.</p>
            )}
          </div>
        )}
        {list && list.length > 0 && (
          <>
            <h3 className="aw-h">최근 추가한 단어</h3>
            <ul className="k-list aw-reqs" aria-label="최근 추가한 단어">
              {list.map((r) => (
                <li key={r.id} className="k-row aw-req">
                  {r.word_id ? (
                    <a className="k-row-main" {...linkTo('/word/' + r.word_id)} lang={lang}>
                      {r.lemma ?? r.text}
                    </a>
                  ) : (
                    <span className="k-row-main" lang={lang}>
                      {r.text}
                    </span>
                  )}
                  <span className="k-row-end">{r.status === 'exists' && r.learned ? '이미 배우는 단어' : STATUS[r.status]}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  )
}
