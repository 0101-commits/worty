// 앱 틀: 접속 키 → 설정 불러오기 → 해시 경로별 화면 + 하단 메뉴
import { Fragment, useEffect, useState } from 'react'
import { BottomNavigation, BottomNavigationItem, Button, Skeleton, TextField } from './k/index.tsx'
import { IconList, IconListFill, IconPicture, IconPictureFill, IconPencil, IconPencilFill, IconRead, IconReadFill } from './k/icons.tsx'
import type { Settings } from '../shared/api.ts'
import { ApiError, MOCK, api, errorText, getToken, joinWithCode, normalizeAppKey, prefetchToday, retryUnsent, setToken, setUnauthorizedHandler } from './api.ts'
import { navigate, useRoute } from './router.ts'
import Article from './screens/Article.tsx'
import Games from './screens/Games.tsx'
import Artikel from './screens/Artikel.tsx'
import Read from './screens/Read.tsx'
import Deck from './screens/Deck.tsx'
import Drill from './screens/Drill.tsx'
import Inbox from './screens/Inbox.tsx'
import Onboarding from './screens/Onboarding.tsx'
import Practice from './screens/Practice.tsx'
import Session from './screens/Session.tsx'
import SettingsScreen from './screens/Settings.tsx'
import Setup from './screens/Setup.tsx'
import Stats from './screens/Stats.tsx'
import Changes from './screens/Changes.tsx'
import ImageReview from './screens/ImageReview.tsx'
import Today from './screens/Today.tsx'
import WordDetail from './screens/WordDetail.tsx'
import DictScreen from './screens/DictScreen.tsx'
import Words from './screens/Words.tsx'
import { Emoji, ErrorBox, Top, useToaster } from './ui.tsx'
import { useLang } from './lang.ts'
import { useWide } from './hooks.ts'

const TABS = [
  { value: 'today', label: '오늘', icon: IconPencil, on: IconPencilFill },
  { value: 'read', label: '읽기', icon: IconRead, on: IconReadFill },
  { value: 'words', label: '단어', icon: IconList, on: IconListFill },
  { value: 'stats', label: '그림책', icon: IconPicture, on: IconPictureFill },
]

export default function App({ joinCode, askKey }: { joinCode?: string | null; askKey?: string | null }) {
  const route = useRoute()
  const lang = useLang()
  const wide = useWide()
  // PC 단어 화면: 고르기 전에는 목록 첫 단어를 오른쪽에 펼친다(주소는 그대로)
  const [firstWord, setFirstWord] = useState('')
  const toast = useToaster()
  const [joining, setJoining] = useState(() => !MOCK && Boolean(joinCode))
  const [joinError, setJoinError] = useState<string>()
  const [needKey, setNeedKey] = useState(() => !MOCK && !joinCode && !getToken())
  const [wrongKey, setWrongKey] = useState(false)
  // 주소로 들어온 다른 앱키: 바꿀지 먼저 묻는다(api.ts takeTokenFromUrl)
  const [newKey, setNewKey] = useState(() => (MOCK ? null : (askKey ?? null)))

  // QR 로 들어오기(v14 E1): 주소의 한 번용 번호를 앱키로 바꿔 저장
  useEffect(() => {
    if (!joining || !joinCode) return
    joinWithCode(joinCode).then(
      () => {
        setJoining(false)
        toast('로그인했어요', 'positive')
        setBoot((b) => b + 1)
      },
      (e) => {
        setJoining(false)
        setJoinError(e instanceof ApiError && e.code === 'code_expired' ? 'QR 코드 유효 시간이 지났거나 이미 썼어요. 다른 기기에서 QR 코드를 다시 띄워 주세요.' : errorText(e))
        if (!getToken()) setNeedKey(true)
      },
    )
  }, [joining, joinCode, toast])
  const [settings, setSettings] = useState<Settings | null>(null)
  const [bootError, setBootError] = useState<string>()
  const [boot, setBoot] = useState(0)

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setWrongKey(getToken() !== '')
      setNeedKey(true)
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  useEffect(() => {
    if (needKey || joining) return
    let live = true
    setBootError(undefined)
    // 못 보낸 채점을 먼저 보내고(오늘 덱 요청이 그 전송을 기다림) 오늘 화면이면 덱을 설정과 동시에 받는다
    const unsent = retryUnsent()
    if (!MOCK && ['today', 'deck', 'session'].includes(route.parts[0] ?? 'today')) prefetchToday()
    api.settings().then(
      (s) => {
        if (!live) return
        setSettings(s)
        unsent.then((n) => live && n > 0 && toast(`지난번에 못 보낸 채점 ${n}개를 보냈어요`, 'positive'))
      },
      (e) => live && !(e instanceof ApiError && e.status === 401) && setBootError(errorText(e)),
    )
    return () => {
      live = false
    }
  }, [needKey, joining, boot, toast, lang])

  const page = route.parts[0] ?? 'today'
  // 처음 온 사람은 시작하기로
  useEffect(() => {
    if (settings && !settings.onboarded && page !== 'onboarding' && page !== 'setup') navigate('/onboarding', true)
  }, [settings, page])

  // 알림 링크(…?n=알림번호)로 열었으면 열림을 한 번 적고(A4) 주소에서 n 을 지운다.
  // 알림 링크는 오늘 · 덱으로만 온다 — 추가 연습 · 더 공부하기의 n(문제 수)을 알림 번호로 읽지 않게
  const openedN = page === 'today' || page === 'deck' || page === 'session' ? route.query.get('n') : null
  useEffect(() => {
    if (!settings || !openedN || !/^\d+$/.test(openedN)) return
    api.markOpened(Number(openedN)).catch(() => undefined)
    const q = new URLSearchParams(route.query)
    q.delete('n')
    navigate(route.path + (q.toString() ? '?' + q.toString() : ''), true)
  }, [settings, openedN, route.path, route.query])

  const save = async (patch: Partial<Settings>) => {
    const prev = settings
    setSettings((s) => s && { ...s, ...patch })
    try {
      // 서버 응답으로 덮지 않는다: 빠르게 여러 번 누르면 응답 순서가 뒤바뀔 수 있다
      await api.saveSettings(patch)
    } catch (e) {
      setSettings(prev)
      toast(`저장하지 못했어요, ${errorText(e)}`, 'negative')
    }
  }

  if (newKey)
    return (
      <div className="app">
        <main className="page bare landing">
          <Emoji name="hello" size={88} className="hero" />
          <h1 className="landing-t">이 기기의 앱키를 바꿀까요?</h1>
          <p className="sub">방금 연 주소에 지금 쓰는 것과 다른 앱키(끝자리 {newKey.slice(-4)})가 들어 있어요. 직접 만든 바로가기가 아니면 그대로 두세요.</p>
          <Button fullWidth size="large" onClick={() => setNewKey(null)}>
            그대로 두기
          </Button>
          <Button
            variant="outlined"
            color="assistive"
            fullWidth
            size="large"
            onClick={() => {
              setToken(newKey)
              setNewKey(null)
              setNeedKey(false)
              setBoot((b) => b + 1)
            }}
          >
            앱키 바꾸기
          </Button>
        </main>
      </div>
    )

  if (needKey)
    return (
      <div className="app">
        <KeyEntry
          wrong={wrongKey}
          joinError={joinError}
          onDone={() => {
            setJoinError(undefined)
            setNeedKey(false)
            setBoot((b) => b + 1)
          }}
        />
      </div>
    )

  if (!settings)
    return (
      <div className="app">
        <Top title="Worty" />
        <main className="page">
          {bootError ? (
            <ErrorBox error={bootError} onRetry={() => setBoot((b) => b + 1)} />
          ) : (
            <Skeleton variant="rectangle" width="100%" height={420} radius={20} />
          )}
        </main>
      </div>
    )

  let screen
  switch (page) {
    case 'onboarding':
      screen = (
        <Onboarding
          settings={settings}
          onDone={async (p) => {
            await save(p)
            navigate('/today', true)
          }}
        />
      )
      break
    case 'words': {
      const list = <Words key="word" add={route.query.get('add') ?? ''} url={route.query.get('url') ?? ''} open={route.query.get('open') === '1'} onFirst={setFirstWord} />
      // PC 는 두 주소 모두 같은 틀이라 단어를 눌러도 목록(검색, 스크롤)이 남는다
      screen = wide ? (
        <div className="split">
          <div>{list}</div>
          <div className="split-first" key={firstWord}>
            {firstWord && <WordDetail id={firstWord} />}
          </div>
        </div>
      ) : (
        list
      )
      break
    }
    case 'changes':
      screen = <Changes />
      break
    case 'image-review':
      screen = <ImageReview />
      break
    case 'word':
      screen = wide ? (
        <div className="split">
          <div><Words key="word" add="" url="" open={false} /></div>
          <div key={route.parts[1]}>
            <WordDetail id={route.parts[1] ?? ''} />
          </div>
        </div>
      ) : (
        <WordDetail id={route.parts[1] ?? ''} />
      )
      break
    case 'dict':
      screen = <DictScreen ko={route.parts[1] === 'ko'} id={Number(route.parts[route.parts[1] === 'ko' ? 2 : 1]) || 0} />
      break
    case 'stats':
      screen = <Stats />
      break
    case 'read':
      screen = <Read />
      break
    case 'article':
      screen = <Article id={Number(route.parts[1]) || 0} />
      break
    case 'expressions':
      // 판 4 과제 17: 표현 탭 = 품사가 표현인 단어 목록(단어 탭과 같은 짜임)
      screen = <Words key="expr" kind="expr" />
      break
    case 'inbox':
      screen = <Inbox />
      break
    case 'settings':
      screen = <SettingsScreen settings={settings} onChange={save} />
      break
    case 'setup':
      screen = <Setup />
      break
    case 'drill':
      screen = <Drill />
      break
    case 'artikel':
      screen = <Artikel />
      break
    case 'game':
      screen = <Games key={route.query.get('g') ?? ''} g={route.query.get('g') ?? 'rail'} />
      break
    case 'deck':
      screen = <Deck />
      break
    case 'session':
      screen = <Session />
      break
    case 'practice':
      screen = <Practice />
      break
    default:
      screen = <Today onSettings={save} />
  }
  const tab = page === 'word' || page === 'expressions' ? 'words' : page === 'article' ? 'read' : TABS.some((t) => t.value === page) ? page : ['onboarding', 'inbox', 'settings', 'setup', 'changes', 'image-review'].includes(page) ? '' : 'today'

  return (
    <div className="app">
      {/* 언어를 바꾸면 그 화면은 새로 불러온다(오늘 화면은 연습 시트가 열린 채여서 스스로 다시 부른다) */}
      <Fragment key={page === 'today' ? 'today' : lang}>{screen}</Fragment>
      {/* 세션, 넘겨 보기, 연습, 관사 문제는 탭을 숨긴다(✕ 또는 뒤로로 나감) */}
      {!['onboarding', 'session', 'drill', 'practice', 'artikel', 'game'].includes(page) && (
        <nav className="tabbar" aria-label="하단 메뉴">
          <BottomNavigation value={tab} onValueChange={(v) => '/' + v !== route.path && navigate('/' + v)}>
            {TABS.map(({ value, label, icon: I, on: On }) => (
              <BottomNavigationItem key={value} value={value} label={label} icon={tab === value ? <On /> : <I />} />
            ))}
          </BottomNavigation>
        </nav>
      )}
    </div>
  )
}

type Preview = { id: string; lemma: string; gender: string | null; pos: string; gloss_ko: string; image: string } | null

/**
 * 처음 뜨는 화면(v14 E1 · E2). 401 이거나 키가 없을 때.
 * 보르티 · 한 줄 소개 · 오늘 카드 한 장(열쇠 없이 보는 공개 미리 보기) · 앱키 칸. 앱키 칸은 앱키 꼴만 받는다.
 * 예전 32자 관리 열쇠도 받되(잃어버렸을 때 PC 에서 되찾는 길) 안내하지 않는다.
 */
function KeyEntry({ wrong, joinError, onDone }: { wrong: boolean; joinError?: string; onDone: () => void }) {
  const [key, setKey] = useState('')
  const [touched, setTouched] = useState(false)
  const [qrHelp, setQrHelp] = useState(false)
  const [card, setCard] = useState<Preview>(null)
  useEffect(() => {
    fetch('/api/preview')
      .then((r) => (r.ok ? r.json() : null))
      .then(setCard, () => setCard(null))
  }, [])
  const appKey = normalizeAppKey(key)
  const legacy = /^[A-Za-z0-9_-]{24,}$/.test(key.trim()) && !appKey
  const shapeBad = touched && key.trim() !== '' && !appKey && !legacy
  const art = card && card.pos === 'noun' && card.gender ? card.gender : ''
  return (
    <main className="page bare landing">
      <header className="landing-head">
        <b className="brand">Worty</b>
        <span className="sub">독일어 단어</span>
      </header>
      <Emoji name="hello" size={88} className="hero" />
      <h1 className="landing-t">하루 7분, 그림으로 외우는 독일어</h1>
      {card && (
        <figure className="preview">
          <figcaption className="small sub">오늘 카드 미리보기</figcaption>
          <img src={card.image} alt="" width={320} height={240} />
          <p className="lemma">
            {art && <span className={'art ' + art}>{art} </span>}
            {card.lemma}
          </p>
          <p className="sub">{card.gloss_ko}</p>
        </figure>
      )}
      <form
        className="keyform"
        onSubmit={(e) => {
          e.preventDefault()
          setTouched(true)
          if (!appKey && !legacy) return
          setToken(appKey ?? key.trim())
          onDone()
        }}
      >
        {joinError && <p className="small bad" role="alert">{joinError}</p>}
        {wrong && !key && <p className="small bad" role="alert">저장된 앱키가 맞지 않아요. 다시 넣어 주세요.</p>}
        <TextField
          status={shapeBad || (wrong && !key) ? 'negative' : 'normal'}
          autoComplete="current-password"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="WORTY-XXXX-XXXX-XXXX"
          aria-label="앱키"
          aria-describedby="key-help"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          onBlur={() => setTouched(true)}
        />
        {shapeBad && <p className="small bad">앱키는 WORTY로 시작하는 16자예요</p>}
        <Button type="submit" fullWidth size="large" disabled={!key.trim()}>
          로그인
        </Button>
        <p id="key-help" className="small sub">앱키는 다른 기기의 설정 › 계정과 알림에서 볼 수 있어요</p>
      </form>
      <button type="button" className="textbtn" aria-expanded={qrHelp} onClick={() => setQrHelp((v) => !v)}>
        QR로 로그인
      </button>
      {qrHelp && (
        <p className="small sub">
          로그인된 기기에서 설정 › 계정과 알림 › 「QR 띄우기」를 누르고, 이 기기 카메라로 찍으면 바로 로그인돼요. 5분 안에 한 번만 쓸 수 있어요.
          홈 화면에 추가한 앱은 카메라 주소가 사파리로 열려서, 앱키를 직접 입력해 주세요.
        </p>
      )}
    </main>
  )
}
