// 단어 하나(v11 · D2 2026-12-03 모카 단어 상세): 가운데 정렬 — 큰 그림 · 단어 · 회색 한 줄(발음, 품사, 레벨, 복수) · 뜻 · 가는 줄 · 예문 · 번역 ·
// 회색 기록 한 줄(다음 복습, 맞음, 틀림). 아래 도구 줄 = 듣기 · 오늘 공부에 넣기(+). 제외 · 수정 요청은 위 ⋯ 바텀시트
import { useCallback, useState } from 'react'
import { BottomSheet, Button, Skeleton, TopNavigationButton } from '../k/index.tsx'
import { IconMore, IconPlus, IconSpeaker } from '../k/icons.tsx'
import { api, errorText, imgSrc } from '../api.ts'
import { articleApi } from '../articles.ts'
import { linkTo, navigate } from '../router.ts'
import { article, fmtDay } from '../format.ts'
import { useAsync } from '../hooks.ts'
import { ReportButton } from '../Report.tsx'
import { Example, ErrorBox, Lemma, Top, posText, useToaster } from '../ui.tsx'
import { hyphenate } from '../hyphen.ts'
import type { WordDetailResponse } from '../../shared/api.ts'
import './word-detail.css'

import { speak } from '../tts.ts'
import { LANG_NAME } from '../lang.ts'
import { PartsLine } from '../SwipeDeck.tsx'
import { GramLine, PresTable } from '../Gram.tsx'
import { DictPanel } from '../Dict.tsx'

/** 「다음 복습 12/3, 맞음 6, 틀림 1」 — 내부 용어(안정도 · 난이도) 없이 날짜와 맞음 · 틀림 수만 */
function myRecord(d: WordDetailResponse): string {
  const next = d.card.suspended ? '제외함' : d.card.state === 0 ? '아직 안 봄' : `다음 복습 ${fmtDay(d.card.due)}`
  return `${next}, 알아요 ${d.ox.o}, 다시 ${d.ox.x}`
}

export default function WordDetail({ id }: { id: string }) {
  const r = useAsync(() => api.word(id), [id])
  const d = r.data
  const [menu, setMenu] = useState(false)
  const closeMenu = useCallback(() => setMenu(false), [])
  return (
    <>
      <Top
        title="단어"
        back="/words"
        extra={
          d && (
            <TopNavigationButton aria-label="더 보기" aria-haspopup="dialog" onClick={() => setMenu(true)}>
              <IconMore />
            </TopNavigationButton>
          )
        }
      />
      <main className="page wdt-page">
        {r.error ? (
          <>
            <ErrorBox error={r.error} onRetry={r.reload} />
            <Button fullWidth size="large" onClick={() => navigate('/words')}>단어 목록으로</Button>
          </>
        ) : !d ? (
          <>
            <Skeleton variant="rectangle" width="100%" height={220} radius={16} />
            <Skeleton variant="text" width="50%" height={28} />
            <Skeleton variant="text" width="80%" height={18} />
          </>
        ) : (
          <Body key={d.word.id} d={d} reload={r.reload} menu={menu} onMenuClose={closeMenu} />
        )}
      </main>
    </>
  )
}

function Body({ d, reload, menu, onMenuClose }: { d: WordDetailResponse; reload: () => void; menu: boolean; onMenuClose: () => void }) {
  const toast = useToaster()
  const [busy, setBusy] = useState(false)
  const [imgBroken, setImgBroken] = useState(false)
  const w = d.word
  const [today, setToday] = useState<string | null>(null)
  const studyToday = async () => {
    setBusy(true)
    try {
      const r = await api.studyToday(w.id)
      const msg = r.mode === 'new' ? '오늘 새 단어 맨 앞에 넣었어요' : r.mode === 'review' ? '오늘 복습에 넣었어요' : '이미 오늘 공부에 있어요'
      setToday(msg)
      toast(msg, 'positive')
      if (d.card.suspended) reload()
    } catch (e) {
      toast(errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  const toggleSuspend = async () => {
    setBusy(true)
    try {
      await api.suspend(w.id, !d.card.suspended)
      toast(d.card.suspended ? '다시 복습에 넣었어요.' : '복습에서 제외했어요.', 'positive')
      onMenuClose()
      reload()
    } catch (e) {
      toast(errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  const a = article(w)
  const listen = () => speak((a ? a + ' ' : '') + w.lemma, w.lang ?? 'de') || toast(`이 기기에 ${LANG_NAME[w.lang ?? 'de']} 음성이 없어요`)
  // 칩 대신 회색 한 줄: 「[ɛntˈʃaɪ̯dʊŋ], 명사, B1, 복수 Entscheidungen」
  const sub = [w.ipa, posText(w), w.level].filter(Boolean).join(', ')
  return (
    <>
      <article className="wdt">
        {w.image && !imgBroken && <img className="wdt-img" src={imgSrc(w.id)} alt="" draggable={false} onError={() => setImgBroken(true)} />}
        <Lemma word={w} className="wdt-lemma" />
        <p className="wdt-sub">
          {sub}
          {w.plural && (
            <>
              , <span lang="de">복수 {hyphenate(w.plural)}</span>
            </>
          )}
        </p>
        <p className="wdt-mean">{w.gloss_ko ?? '뜻 준비 중'}</p>
        <PartsLine parts={w.parts} className="wdt-parts" />
        <GramLine word={w} className="gm-line wdt-gram" />
        <PresTable word={w} />
        {d.memo && <p className="wdt-memo">{d.memo}</p>}
        {w.example_de && (
          <>
            <hr className="wdt-hr" />
            <p className="wdt-ex">
              <span lang={w.lang === 'en' ? 'en' : 'de'}>
                <Example de={w.example_de} lemma={w.lemma} hit={w.example_hit} />
              </span>
              {w.example_ko && <span className="ko">{w.example_ko}</span>}
            </p>
          </>
        )}
        <p className="wdt-rec">{myRecord(d)}</p>
      </article>

      {(w.lang ?? 'de') === 'de' && <DictPanel wordId={w.id} />}

      <InArticles id={w.id} />

      <div className="k-dock wdt-tool" role="toolbar" aria-label="단어 도구">
        <button type="button" className="wdt-tool-btn" aria-label={`${w.lemma} 듣기`} onClick={listen}>
          <IconSpeaker />
          <span aria-hidden>듣기</span>
        </button>
        <button type="button" className="wdt-tool-btn" disabled={busy || !!today} aria-busy={busy || undefined} onClick={studyToday}>
          <IconPlus />
          <span>{today ?? '오늘 공부에 넣기'}</span>
        </button>
      </div>

      {/* ⋯: 제외(풀기) · 수정 요청. 수정 요청 창(dialog)은 시트 안에 있어 시트를 연 채로 뜬다 */}
      <BottomSheet open={menu} onClose={onMenuClose} title={<Lemma word={w} />}>
        <ul className="k-list">
          <li>
            <button type="button" className="k-row wdt-menu-row" disabled={busy} onClick={toggleSuspend}>
              <span className="k-row-main">{d.card.suspended ? '제외 해제' : '제외'}</span>
            </button>
          </li>
          <li>
            <ReportButton wordId={w.id} lemma={w.lemma} className="k-row wdt-menu-row">
              <span className="k-row-main">수정 요청</span>
            </ReportButton>
          </li>
        </ul>
      </BottomSheet>
    </>
  )
}

/** 문장에서 그 꼴만 굵게(낱말 경계 — 「an」이 「Anlass」 속에서 굵어지지 않게) */
function boldWord(de: string, form: string) {
  const esc = form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const parts = de.split(new RegExp(`(?<![A-Za-zÄÖÜäöüß])(${esc})(?![A-Za-zÄÖÜäöüß])`))
  return parts.map((p, i) => (i % 2 === 1 ? <b key={i}>{p}</b> : p))
}

/** 기사 속 문장(v11 4단계): 오늘의 기사에서 이 단어가 나온 문장, 최근 3개. 없으면 안 그린다 */
function InArticles({ id }: { id: string }) {
  const r = useAsync(() => articleApi.wordArticles(id), [id])
  const items = r.data?.items ?? []
  if (!items.length) return null
  return (
    <section className="wdt-arts">
      <h3 className="k-group-title">기사 속 문장</h3>
      {items.map((x) => (
        <a key={x.article_id} className="wdt-art" {...linkTo(`/article/${x.article_id}`)}>
          <span lang="de">{boldWord(x.de, x.form)}</span>
          <span className="ko">{x.ko}</span>
          <small>{x.day.slice(5).replace('-', '/')}, {x.title}</small>
        </a>
      ))}
    </section>
  )
}
