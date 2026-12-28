// fetch 감싸기 + 접속 키. VITE_MOCK=1 이면 src/mock.ts 가 대신 답한다.
import type {
  AddRequestResponse,
  ChangesResponse,
  DeckListResponse,
  DrillScope,
  InboxResponse,
  PendingReviewResponse,
  AppKeyState,
  PushDevice,
  PracticeResponse,
  PracticeResultsRequest,
  PracticeSaveResponse,
  PracticeScope,
  RecordsResponse,
  ReportRequest,
  ReviewsRequest,
  ReviewsResponse,
  Settings,
  StatsResponse,
  TodayResponse,
  WordDetailResponse,
  WordRequestsResponse,
  StudyTodayResponse,
  LookupResponse,
  FillInfoResponse,
  FillResponse,
  WordsCountsResponse,
  WordsKind,
  WordsQuery,
  WordsResponse,
  DictEntry,
  DictKoEntry,
  DictSearchResponse,
  DictWordResponse,
} from '../shared/api.ts'
import type { TripCardResponse, TripResponse } from '../shared/trip.ts'
import { splitReviews } from './deck.ts'
import { resendAll } from './resend.ts'
import { getLang } from './lang.ts'
import { serverErrorText } from './errors.ts'

export const MOCK = import.meta.env.VITE_MOCK === '1'
const TOKEN_KEY = 'worty.token'
const UNSENT_KEY = 'worty.unsent'
const PRACTICE_KEY = 'worty.unsentPractice'

export class ApiError extends Error {
  status: number
  /** Worker 가 준 {error} 값(예: bad_webhook_url) */
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

// localStorage 는 막혀 있을 수 있다(사생활 모드 등) → 조용히 빈 값
function load(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
function save(key: string, v: string | null) {
  try {
    if (v === null) localStorage.removeItem(key)
    else localStorage.setItem(key, v)
  } catch {
    /* 저장 못 해도 화면은 돈다 */
  }
}

// v14 E3: 옛 이름(wortling.*)으로 저장한 열쇠 · 못 보낸 채점 · 못 보낸 연습 결과를 새 이름으로 옮긴다(그냥 바꾸면 로그인이 풀리고 기록이 사라짐)
for (const k of [TOKEN_KEY, UNSENT_KEY, PRACTICE_KEY]) {
  const old = 'wortling.' + k.slice('worty.'.length)
  const v = load(old)
  if (v !== null) {
    if (load(k) === null) save(k, v)
    save(old, null)
  }
}

export const getToken = () => load(TOKEN_KEY) ?? ''
export const setToken = (t: string) => save(TOKEN_KEY, t.trim() || null)

const APPKEY_RE = /^WORTY-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/
/** 손으로 친 앱키를 바른 꼴로(worker/appkey.ts normalizeKey 와 같은 규칙). 아니면 null */
export function normalizeAppKey(raw: string): string | null {
  const s = raw.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  const m = s.match(/^W0RTY([0-9A-HJKMNP-TV-Z]{12})$/)
  return m ? `WORTY-${m[1].slice(0, 4)}-${m[1].slice(4, 8)}-${m[1].slice(8)}` : null
}
/** 이 기기가 앱키로 들어와 있나(아니면 예전 32자 관리 열쇠) */
export const hasAppKey = () => APPKEY_RE.test(getToken())

/** 주소의 ?k=… 또는 #/today?k=… 를 읽고 주소에서 지운다(바탕화면 바로가기 scripts/make-shortcut.mjs).
 *  앱키 꼴만 받는다. 이 기기에 다른 앱키가 있으면 저장하지 않고 askKey 로 돌려줘 화면이 먼저 묻는다 */
export function takeTokenFromUrl(): { joinCode: string | null; askKey: string | null } {
  const search = new URLSearchParams(location.search)
  const [hashPath, hashQuery = ''] = location.hash.replace(/^#/, '').split('?')
  const hq = new URLSearchParams(hashQuery)
  const k = search.get('k') ?? hq.get('k')
  const c = search.get('c') ?? hq.get('c')
  if (!k && !c) return { joinCode: null, askKey: null }
  const key = k ? normalizeAppKey(k) : null
  const old = getToken()
  const askKey = key && old && normalizeAppKey(old) !== key ? key : null
  if (key && !askKey) setToken(key)
  search.delete('k')
  hq.delete('k')
  search.delete('c')
  hq.delete('c')
  const s = search.toString()
  const h = hashPath ? '#' + hashPath + (hq.toString() ? '?' + hq.toString() : '') : ''
  history.replaceState(null, '', location.pathname + (s ? '?' + s : '') + h)
  return { joinCode: c, askKey }
}

/** QR 한 번용 번호 → 앱키를 받아 저장(v14 E1). 번호가 지났으면 ApiError(404 code_expired) */
export async function joinWithCode(code: string): Promise<void> {
  const r = await request<{ key: string }>('POST', '/api/join', { code })
  setToken(r.key)
}

let onUnauthorized: (() => void) | null = null
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn
}

export async function request<T>(method: string, path: string, body?: unknown, keepalive = false, retry = 1): Promise<T> {
  if (MOCK) return (await import('./mock.ts')).mockHandle(method, path, body) as Promise<T>
  const res = await fetch(path, {
    method,
    keepalive,
    headers: {
      Authorization: `Bearer ${getToken()}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (res.status === 401) {
    onUnauthorized?.()
    throw new ApiError(401, '앱키가 없거나 맞지 않아요')
  }
  if (!res.ok) {
    const j = (await res.json().catch(() => null)) as { error?: string } | null
    // DB 연결이 안 된 503 은 처리기에 닿기 전이라 어떤 요청이든 한 번 더 보내도 안전(v14 W1)
    // 클라우드플레어 오류 쪽지(HTML 5xx, 앱 서버가 중간에 멈춤)는 읽기만 한 번 더 — 11-30 단어 탭 「서버 오류 500」 다시 하면 정상
    if (retry > 0 && ((res.status === 503 && j?.error === 'db_connect') || (res.status >= 500 && j === null && method === 'GET'))) {
      await new Promise((r) => setTimeout(r, 1500))
      return request<T>(method, path, body, keepalive, retry - 1)
    }
    throw new ApiError(res.status, serverErrorText(res.status, j?.error), j?.error)
  }
  return res.json() as Promise<T>
}

function qs(q: Record<string, string | number | undefined>) {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p.set(k, String(v))
  return p.toString()
}

/** POST /api/test-notification 응답(Worker 가 정한 모양, shared 계약 밖). 채널별 결과는 건너뛴 경우(skipped) 없다 */
export interface TestNotificationResponse {
  ok: boolean
  status?: number | string
  error?: string
  discord?: { ok: boolean; error?: string }
  /** sent = 알림이 간 기기 수, error = no_subscription · no_vapid · 응답 사유 */
  push?: { ok: boolean; sent: number; failed: number; gone: number; error?: string }
}

/** GET /api/webhook · PUT /api/webhook (주소 자체는 돌려주지 않는다) */
export interface WebhookStatus {
  set: boolean
  source: 'secret' | 'app' | null
}
export interface WebhookSaveResponse {
  ok: boolean
  status: string // sent · failed · skipped · secret_in_use
  error?: string
}

// 채점 전송이 끝나기 전에 오늘 덱을 다시 받으면 방금 채점한 카드가 또 나온다 → 전송을 기다린다
let inflight: Promise<unknown> = Promise.resolve()

// 앱을 열 때 오늘 덱을 설정과 동시에 미리 받아 둔다(왕복 한 번 ≈ 0.4초 줄임 — 한국 접속이 미국 LA 를 거침).
// 오늘 화면이 곧 열리면 그대로 쓰고, 15초가 지나면 버린다(다른 화면을 보다 돌아오면 새로 받음).
/** 영어일 때만 ?lang=en 을 붙인다(독일어 요청은 예전과 같은 주소) */
export const withLang = (path: string) => (getLang() === 'en' ? path + (path.includes('?') ? '&' : '?') + 'lang=en' : path)
let todayPrefetch: { at: number; lang: string; p: Promise<TodayResponse> } | null = null
export function prefetchToday() {
  const lang = getLang()
  const p = inflight.then(() => request<TodayResponse>('GET', withLang('/api/today')))
  p.catch(() => undefined) // 안 쓰고 버려도 처리 안 된 실패로 남지 않게
  todayPrefetch = { at: Date.now(), lang, p }
}

/** 못 보낸 채점이 기기에 남아 있으면 먼저 보낸다(오늘 몫 요청이 그 뒤로 줄 선다).
 *  덱 끝 전송이 실패한 채 오늘 화면으로 오면, 다시 받은 오늘 몫에 방금 채점한 카드가 또 나와 두 번 채점됐다(검토 반영) */
const sendUnsentFirst = () => {
  if (readUnsent().length || readPractice().length) retryUnsent()
}

export const api = {
  today: () => {
    const pre = todayPrefetch
    todayPrefetch = null
    if (pre && pre.lang === getLang() && Date.now() - pre.at < 15_000) return pre.p
    sendUnsentFirst()
    return inflight.then(() => request<TodayResponse>('GET', withLang('/api/today')))
  },
  /** 「새 단어 5개 더 받기」(D3) → 바뀐 오늘 몫 */
  todayMore: () => {
    todayPrefetch = null
    sendUnsentFirst()
    return inflight.then(() => request<TodayResponse>('POST', withLang('/api/today/more')))
  },
  /** 더 공부하기 재료(배운 카드 + 보기 재료) */
  practice: (scope: PracticeScope | 'parts', n: number) => request<PracticeResponse>('GET', withLang('/api/practice?' + qs({ scope, n }))),
  /** 연습 결과. 틀린 배운 단어는 서버가 「다시」 채점(오늘 몫 복습에 다시) → 오늘 몫 요청이 이 전송 뒤로 줄 선다 */
  savePractice: (body: PracticeResultsRequest, keepalive = false) => {
    todayPrefetch = null
    // 못 보내면 기기에 남겼다가 다음에 열 때 다시(서버는 같은 단어·시각을 두 번 적지 않는다)
    const id = practiceId(body)
    writePractice([...readPractice().filter((u) => u.id !== id), { id, body }])
    practiceFlying.add(id) // 보내는 중에는 다시 보내기(retryUnsent)가 같은 것을 또 보내지 않게
    const p = request<PracticeSaveResponse>('POST', '/api/practice', body, keepalive)
      .then((r) => {
        writePractice(readPractice().filter((u) => u.id !== id))
        return r
      })
      .finally(() => practiceFlying.delete(id))
    inflight = inflight.then(() => p).catch(() => undefined)
    return p
  },
  words: (q: WordsQuery) => request<WordsResponse>('GET', withLang('/api/words?' + qs({ ...q }))),
  word: (id: string) => request<WordDetailResponse>('GET', `/api/word/${encodeURIComponent(id)}`),
  /** 프라임 사전(B1 · B2) */
  dictWord: (id: string) => request<DictWordResponse>('GET', `/api/dict/word/${encodeURIComponent(id)}`),
  dictLinkWord: (id: string, dictId: number | null) => request<{ ok: true }>('POST', `/api/word/${encodeURIComponent(id)}/dict`, { dict_id: dictId }),
  dictEntry: (id: number) => request<DictEntry>('GET', `/api/dict/entry/${id}`),
  dictKo: (id: number) => request<DictKoEntry>('GET', `/api/dict/ko/${id}`),
  dictSearch: (q: string) => request<DictSearchResponse>('GET', '/api/dict/search?' + qs({ q })),
  /** 추가 연습 묶음(B4) — 일정은 안 바뀐다 */
  drill: (scope: DrillScope, n: number) => request<DeckListResponse>('GET', withLang('/api/drill?' + qs({ scope, n }))),
  /** 관사 1분(B5) */
  artikel: (n: number) => request<DeckListResponse>('GET', '/api/artikel?' + qs({ n })),
  stats: () => inflight.then(() => request<StatsResponse>('GET', withLang('/api/stats'))),
  /** 기록 화면(v11): 이번 주 · 달력 · 자주 틀린 단어 · 복습 예정 · 진도 */
  records: () => inflight.then(() => request<RecordsResponse>('GET', withLang('/api/stats/records'))),
  /** 기차 여행: 지금 자리와 엽서(shared/trip.ts) */
  trip: () => inflight.then(() => request<TripResponse>('GET', '/api/trip')),
  tripCard: (stop: number) => request<TripCardResponse>('GET', `/api/trip/card/${stop}`),
  /** 단어 화면 바로가기 칩 숫자 */
  wordsCounts: (kind?: WordsKind) => request<WordsCountsResponse>('GET', withLang('/api/words/counts' + (kind ? '?kind=' + kind : ''))),
  /** 단어 「제외」(카드 쉬게 하기) · 되돌리기 */
  suspend: (id: string, suspended: boolean) => request<{ ok: boolean; suspended: boolean }>('POST', `/api/word/${encodeURIComponent(id)}/suspend`, { suspended }),
  inbox: () => request<InboxResponse>('GET', '/api/inbox'),
  /** 알림 링크(?n=)로 열었을 때 한 번(A4) */
  markOpened: (n: number) => request<{ ok: boolean }>('POST', `/api/notifications/${n}/open`),
  // 영어는 하루 새 단어 수가 따로(en.new_per_day) → 고른 언어를 같이 보낸다(안 보내면 영어 화면의 설정이 독일어 값을 읽고 쓴다)
  settings: () => request<Settings>('GET', withLang('/api/settings')),
  saveSettings: (patch: Partial<Settings>) => {
    todayPrefetch = null // 하루 새 단어·레벨이 바뀌면 미리 받은 덱은 옛 설정 기준
    return request<Settings>('PUT', withLang('/api/settings'), patch)
  },
  testNotification: () => request<TestNotificationResponse>('POST', '/api/test-notification'),
  webhook: () => request<WebhookStatus>('GET', '/api/webhook'),
  saveWebhook: (url: string) => request<WebhookSaveResponse>('PUT', '/api/webhook', { url }),
  pushKey: () => request<{ publicKey: string }>('GET', '/api/push/key'),
  pushSubscribe: (sub: PushSubscriptionJSON, label?: string) =>
    request<{ ok: boolean; count: number }>('POST', '/api/push/subscribe', { ...sub, ...(label ? { label } : {}) }),
  pushUnsubscribe: (endpoint: string) => request<{ ok: boolean; count: number }>('DELETE', '/api/push/subscribe', { endpoint }),
  /** 「이상해요」 → 다음 검토 때 먼저 */
  report: (id: string, body: ReportRequest) => request<{ ok: boolean }>('POST', `/api/words/${encodeURIComponent(id)}/report`, body),
  requests: () => request<WordRequestsResponse>('GET', withLang('/api/requests')),
  /** 오늘 공부에 넣기: 새 단어 = 오늘 새 단어 맨 앞 · 배운 단어 = 오늘 복습으로 */
  studyToday: (id: string) => {
    todayPrefetch = null
    return request<StudyTodayResponse>('POST', `/api/word/${encodeURIComponent(id)}/today`)
  },
  /** 본문 낱말(활용형)로 단어장 찾기 */
  lookup: (form: string) => request<LookupResponse>('GET', withLang('/api/lookup?' + qs({ form }))),
  fillInfo: () => request<FillInfoResponse>('GET', '/api/fill'),
  fill: (text: string) => request<FillResponse>('POST', withLang('/api/fill'), { text }),
  addRequest: (text: string, url?: string, meaning?: string, memo?: string) =>
    request<AddRequestResponse>('POST', withLang('/api/requests'), { text, ...(url ? { url } : {}), ...(meaning ? { meaning } : {}), ...(memo ? { memo } : {}) }),
  /** 100개씩, before(번호)를 주면 그보다 앞의 것 */
  changes: (before?: number) => request<ChangesResponse>('GET', '/api/changes' + (before ? `?before=${before}` : '')),
  revertChange: (id: number) => request<{ ok: boolean }>('POST', `/api/changes/${id}/revert`),
  /** 그림 확인: AI 검사가 못 정한 그림(오래된 것 먼저) · 좋아요(공개 그림으로) · 다시 그리기(버림) */
  pendingReview: () => request<PendingReviewResponse>('GET', '/api/admin/pending-review'),
  /** v14 L6 이미 아는 낱말: 새 단어를 일주일 뒤 복습으로 · 오늘 새 단어 몫은 다음 후보로 채움 */
  knownWord: (id: string) => request<{ ok: boolean; due: string; added: string | null }>('POST', `/api/word/${encodeURIComponent(id)}/known`),
  /** v14 E1 앱키: 상태(값 없음) · 새로 만들기(값은 이 응답에만) · QR 한 번용 번호 */
  appKey: () => request<AppKeyState>('GET', '/api/appkey'),
  rotateAppKey: () => request<{ key: string; hint: string; created_at: string }>('POST', '/api/appkey'),
  pairCode: () => request<{ code: string; expires_at: string }>('POST', '/api/pair'),
  /** v14 N1 알림 받는 기기 */
  pushDevices: () => request<{ items: PushDevice[] }>('GET', '/api/push/devices'),
  deletePushDevice: (id: string) => request<{ ok: boolean }>('DELETE', `/api/push/devices/${id}`),
  approvePending: (id: string) => request<{ ok: boolean }>('POST', `/api/admin/pending/${encodeURIComponent(id)}/approve`),
  rejectPending: (id: string) => request<{ ok: boolean }>('POST', `/api/admin/pending/${encodeURIComponent(id)}/reject`),
}

/** 대기 그림 한 장 → <img src>. 토큰이 필요한 길이라 <img> 가 직접 못 받는다 → 받아서 blob 주소로(다 쓰면 URL.revokeObjectURL) */
export async function pendingImageUrl(id: string): Promise<string> {
  if (MOCK) return `/mascot/${MOCK_IMG[id] ?? '_default'}.webp`
  const res = await fetch(`/api/admin/pending/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${getToken()}` } })
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? '이 카드에는 이미 그림이 없어요' : serverErrorText(res.status))
  return URL.createObjectURL(await res.blob())
}

// ── 채점 전송: 먼저 기기에 적어 두고 보낸 뒤 지운다. 탭이 닫혀도 다음에 열 때 다시 보낸다(서버는 같은 채점을 건너뜀). ──
interface Unsent {
  id: string
  req: ReviewsRequest
}
const readUnsent = (): Unsent[] => {
  try {
    return JSON.parse(load(UNSENT_KEY) ?? '[]') as Unsent[]
  } catch {
    return []
  }
}
const writeUnsent = (list: Unsent[]) => save(UNSENT_KEY, list.length ? JSON.stringify(list) : null)

// 연습 결과(+10개 · 연습) — 채점과 같은 방식으로 기기에 남긴다
type UnsentPractice = { id: string; body: PracticeResultsRequest }
const readPractice = (): UnsentPractice[] => {
  try {
    return JSON.parse(load(PRACTICE_KEY) ?? '[]') as UnsentPractice[]
  } catch {
    return []
  }
}
const writePractice = (list: UnsentPractice[]) => save(PRACTICE_KEY, list.length ? JSON.stringify(list) : null)
const practiceFlying = new Set<string>()
const practiceId = (b: PracticeResultsRequest) => `${b.mode}:${b.results[0]?.at}:${b.results.length}`

const unsentId = (req: ReviewsRequest) => `${req.session_id}:${req.reviews[0]?.reviewed_at}:${req.reviews.length}`

/** 200개가 넘으면 나눠 차례로 보낸다(splitReviews). 묶음마다 따로 적어 두고, 보낸 묶음만 지운다 */
export function sendReviews(req: ReviewsRequest, keepalive = false): Promise<ReviewsResponse> {
  const whole = unsentId(req)
  const parts = splitReviews(req).map((r) => ({ id: unsentId(r), req: r }))
  const ids = new Set([whole, ...parts.map((x) => x.id)])
  writeUnsent([...readUnsent().filter((u) => !ids.has(u.id)), ...parts])
  const p = (async () => {
    const out: ReviewsResponse = { applied: 0, cards: [] }
    for (const part of parts) {
      const r = await request<ReviewsResponse>('POST', '/api/reviews', part.req, keepalive)
      writeUnsent(readUnsent().filter((u) => u.id !== part.id))
      out.applied += r.applied
      out.cards.push(...r.cards)
    }
    return out
  })()
  inflight = inflight.then(() => p).catch(() => undefined)
  return p
}

/** 앱을 열 때 지난번에 못 보낸 채점을 보낸다. 보낸 개수를 돌려준다. */
// 묶음이 여럿이면 둘째부터는 await 뒤에 보내져 그 사이 오늘 덱 요청이 먼저 나갈 수 있었다 → 다시 보내기 전체를 inflight 에 건다.
// 차례 규칙은 src/resend.ts — 서버가 한 묶음만 거절하면 그 묶음은 남겨 두고 다음 묶음 · 연습 결과를 계속 보낸다(예전엔 첫 실패에서 멈춰
// 맨 앞 묶음 하나가 뒤에 쌓인 것을 전부 막았다). 연결이 안 되거나 앱키가 풀렸으면 멈추고 다음에
export function retryUnsent(): Promise<number> {
  const run = (async () => {
    const reviews = await resendAll(readUnsent(), (u) => sendReviews(u.req))
    const sent = reviews.sent.reduce((n, u) => n + u.req.reviews.length, 0)
    if (reviews.stopped) return sent
    await resendAll(
      readPractice().filter((u) => !practiceFlying.has(u.id)),
      async (u) => {
        practiceFlying.add(u.id)
        try {
          await request<PracticeSaveResponse>('POST', '/api/practice', u.body)
          writePractice(readPractice().filter((x) => x.id !== u.id))
        } finally {
          practiceFlying.delete(u.id)
        }
      },
    )
    return sent
  })()
  inflight = inflight.then(() => run).catch(() => undefined)
  return run
}

// 목업 그림: public/mascot 에 있는 파일만 쓴다(없는 그림 404 = 콘솔 오류)
const MOCK_IMG: Record<string, string> = { w002: 'umzug', w003: 'verspaetung', w004: 'entscheidung', w005: 'vertrag' }
/** 그림을 다시 그리면 올린다 → 폰에 남은 예전 그림 대신 새 주소로 받는다.
 *  3 부터는 서버 캐시가 하루라 매일 조금씩 다시 그려도 올릴 필요 없음(2 까지 받은 그림은 1년 캐시라 한 번 올림) */
export const IMG_VERSION = 3
export const imgSrc = (id: string) =>
  (MOCK ? `/mascot/${MOCK_IMG[id] ?? '_default'}.webp` : `/img/${id}.webp`) + `?v=${IMG_VERSION}`

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message === 'Failed to fetch' ? '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.' : e.message
  return '문제가 생겼어요. 잠시 뒤 다시 해 보세요.'
}
