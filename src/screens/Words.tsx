// 단어(v11 · D2 2026-12-03 모카 단어 목록): 큰 제목 「단어 독일어, N개 ▾」 · 회색 검색 칸 · 글자 탭 단어 | 표현 · 줄 목록.
// 거르기(상태 · 레벨 · 품사 · 그림) · 정렬 · 바로가기(자주 틀림 · 이번 주)는 위 ⋯ 바텀시트로. 줄에는 그림 · 배지 없이 회색 한 줄.
// 검색은 움라우트를 푼 글자로 맞고(ae = ä), 앞의 der/die/das 는 무시, 한국어 뜻도 찾는다(서버 /api/words).
// 판 4 과제 17(J2): 표현 탭(/expressions)도 이 화면이다(kind=expr: 품사가 표현인 단어만). 단어 탭은 표현을 뺀다.
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BottomSheet, Button, SearchField, Skeleton, TopNavigationButton, SegmentedControl, SegmentedControlItem } from '../k/index.tsx'
import { IconCheck, IconChevronRight, IconEye, IconEyeOff, IconMore, IconPlus } from '../k/icons.tsx'
import type { DeckItem, WordsCountsResponse, WordsKind, WordsResponse } from '../../shared/api.ts'
import { api, errorText } from '../api.ts'
import { num } from '../format.ts'
import { useDebounced } from '../hooks.ts'
import { linkTo, navigate } from '../router.ts'
import { AddWord } from '../AddWord.tsx'
import { dayDiff } from '../format.ts'
import { EMPTY_FILTER, practiceParams, toQuery, withGroups, type SortKey, type WordsFilter } from '../wordsFilter.ts'
import { Emoji, ErrorBox, Lemma, POS_LABEL, SpeakIcon, posText, Top } from '../ui.tsx'
import { LANG_NAME, useLang } from '../lang.ts'
import { setPrefs, usePrefs } from '../studyPrefs.ts'
import { hyphenate } from '../hyphen.ts'
import { DictResults } from '../Dict.tsx'
import './words.css'

const SIZE = 30
/** 연습 한 판 최대 장 수 */
const PRACTICE_MAX = 50

type Opt<T extends string> = Array<[T, string]>
const STATE_OPTS: Opt<WordsFilter['state']> = [['all', '전체'], ['new', '새 단어'], ['learning', '학습 중'], ['review', '복습'], ['suspended', '제외한 단어']]
const LEVEL_OPTS: Opt<WordsFilter['level']> = [['all', '전체'], ['B1', 'B1'], ['B2', 'B2'], ['C1', 'C1']]
const POS_OPTS: Opt<WordsFilter['pos']> = [['all', '전체'], ...(Object.entries(POS_LABEL) as Array<[WordsFilter['pos'], string]>)]
const IMAGE_OPTS: Opt<WordsFilter['image']> = [['all', '전체'], ['yes', '그림 있는 단어'], ['no', '그림 없는 단어']]
const SORT_OPTS: Opt<SortKey> = [['seq', '순서'], ['learned', '날짜'], ['alpha', '알파벳순']]

type SheetKey = 'state' | 'level' | 'pos' | 'image' | 'sort'
const TAGS: Array<{ key: Exclude<SheetKey, 'sort'>; name: string; opts: Opt<never> }> = [
  { key: 'state', name: '상태', opts: STATE_OPTS as Opt<never> },
  { key: 'level', name: '레벨', opts: LEVEL_OPTS as Opt<never> },
  { key: 'pos', name: '품사', opts: POS_OPTS as Opt<never> },
  { key: 'image', name: '그림', opts: IMAGE_OPTS as Opt<never> },
]
const OPTS: Record<SheetKey, Opt<never>> = { state: STATE_OPTS as Opt<never>, level: LEVEL_OPTS as Opt<never>, pos: POS_OPTS as Opt<never>, image: IMAGE_OPTS as Opt<never>, sort: SORT_OPTS as Opt<never> }
const SHEET_TITLE: Record<SheetKey, string> = { state: '상태', level: '레벨', pos: '품사', image: '그림', sort: '정렬' }

// 상세에 갔다 와도 거르기를 기억한다(탭마다 따로)
const remembered: Record<WordsKind, WordsFilter> = { word: EMPTY_FILTER, expr: EMPTY_FILTER }

/** 줄의 회색 한 줄: 「명사, B1, 6일 뒤 복습」 · 「자주 틀림」 · 「제외」 */
function metaLine({ word, card }: DeckItem, kind: WordsKind): string {
  let status: string
  if (card.suspended) status = '제외'
  else if (card.lapses >= 2) status = '자주 틀림'
  else if (card.state === 0) status = '새 단어'
  else {
    const d = dayDiff(card.due)
    status = d <= 0 ? '오늘 복습' : d === 1 ? '내일 복습' : d < 14 ? `${d}일 뒤 복습` : d < 60 ? `${Math.round(d / 7)}주 뒤 복습` : `${Math.round(d / 30)}개월 뒤 복습`
  }
  return [kind === 'expr' ? '' : posText(word), word.level, status].filter(Boolean).join(', ')
}

export default function Words({ add = '', url = '', open = false, kind = 'word', onFirst }: { add?: string; url?: string; open?: boolean; kind?: WordsKind; onFirst?: (id: string) => void }) {
  const lang = useLang()
  const expr = kind === 'expr'
  // 판 4 과제 20(해커스 1차): 뜻 가리기 — 뜻 자리를 회색 막대로, 누르면 그 줄만 보인다
  const prefs = usePrefs()
  const [shownIds, setShownIds] = useState<Set<string>>(() => new Set())
  const [f, setF] = useState<WordsFilter>(remembered[kind])
  // ⋯ 시트: menu = 열림, sheet = 고르는 중인 항목(없으면 항목 목록)
  const [menu, setMenu] = useState(false)
  const [sheet, setSheet] = useState<SheetKey | null>(null)
  const closeMenu = useCallback(() => {
    setMenu(false)
    setSheet(null)
  }, [])
  const [addOpen, setAddOpen] = useState(open || Boolean(add || url))
  const closeAdd = useCallback(() => setAddOpen(false), [])
  const [addText, setAddText] = useState(add)
  const dq = useDebounced(f.q.trim(), 300)
  const q = { ...f, q: dq }
  const key = JSON.stringify(toQuery(q))
  const [pager, setPager] = useState({ key, page: 1 })
  const page = pager.key === key ? pager.page : 1
  const [list, setList] = useState<{ key: string; items: WordsResponse['items']; total: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()
  const [tick, setTick] = useState(0)
  const [counts, setCounts] = useState<WordsCountsResponse | null>(null)
  // 큰 제목의 「N개」 = 거르기 없는 목록의 전체 수(거르는 중엔 마지막으로 본 수)
  const allTotal = useRef<number | null>(null)
  const set = (p: Partial<WordsFilter>) => setF((x) => ({ ...x, ...p }))
  // 영어 단어는 품사를 모른 채 들어와 있다(레벨은 AI 가 매김) → 품사 거르기를 빼고, 독일어에서 켜 둔 품사가 남지 않게 푼다
  // 표현 탭은 품사가 하나(표현)뿐이라 품사 거르기를 뺀다
  const tags = lang === 'en' || expr ? TAGS.filter((t) => t.key !== 'pos') : TAGS
  useEffect(() => {
    if (lang === 'en') setF((x) => (x.pos === 'all' ? x : { ...x, pos: 'all' }))
  }, [lang])

  useEffect(() => {
    remembered[kind] = f
  }, [f])
  useEffect(() => {
    api.wordsCounts(kind).then(setCounts, () => setCounts(null))
  }, [kind])
  // 자주 틀린 단어 위 3개(잊은 횟수 많은 순)
  const [weakTop, setWeakTop] = useState<DeckItem[] | null>(null)
  useEffect(() => {
    if (!counts?.weak) return setWeakTop(null)
    let live = true
    api.words({ weak: 1, sort: 'weak', kind, size: 3, no_total: 1 }).then(
      (r) => live && setWeakTop(r.items),
      () => live && setWeakTop(null),
    )
    return () => {
      live = false
    }
  }, [counts?.weak, kind])

  useEffect(() => {
    let live = true
    setLoading(true)
    setError(undefined)
    api.words({ ...toQuery(q), kind, page, size: SIZE }).then(
      (r) => {
        if (!live) return
        if (key === '{}') allTotal.current = r.total
        setList((prev) => ({ key, total: r.total, items: page > 1 && prev?.key === key ? [...prev.items, ...r.items] : r.items }))
        setLoading(false)
      },
      (e) => {
        if (!live) return
        setError(errorText(e))
        setLoading(false)
      },
    )
    return () => {
      live = false
    }
    // key 가 q·거르기 전부를 담는다
  }, [key, page, tick])

  const fresh = list?.key === key ? list : null // 거르기를 바꾼 직후엔 옛 목록을 감춘다
  const firstId = fresh ? (fresh.items[0]?.word.id ?? '') : null
  useEffect(() => {
    if (firstId !== null) onFirst?.(firstId)
  }, [firstId, onFirst])
  const filtered = JSON.stringify(toQuery(q)) !== '{}'
  const n = fresh ? Math.min(fresh.total, PRACTICE_MAX) : 0
  // v14 U7: 연습 단추는 목록 머리 줄 안에(묶음이 있으면 첫 묶음 머리, 거르는 중이면 「N개」 줄). D2: 채운 단추 대신 글자 단추
  const grouped = !filtered
  const practice = () =>
    n > 0 && (
      <Button variant="text" size="medium" className="wd-practice" onClick={() => navigate('/drill?' + practiceParams(q, n, kind))}>
        {num(n)}개 연습
      </Button>
    )
  const optLabel = (k: SheetKey) => OPTS[k].find(([o]) => o === (f[k] as string))?.[1] ?? ''
  // 거르는 중인 것 요약(「C1, 자주 틀림」)
  const summary = [
    ...tags.filter((t) => f[t.key] !== 'all').map((t) => optLabel(t.key)),
    f.weak && '자주 틀림',
    f.week && '이번 주',
    f.sort !== 'seq' && optLabel('sort'),
  ]
    .filter(Boolean)
    .join(', ')
  const pickShortcut = (p: Partial<WordsFilter>) => {
    set(p)
    closeMenu()
  }

  return (
    <>
      <Top
        title=""
        actions
        lang
        extra={
          <>
            <TopNavigationButton aria-label="단어 추가" onClick={() => setAddOpen(true)}>
              <IconPlus />
            </TopNavigationButton>
            <TopNavigationButton aria-label="필터와 정렬" aria-haspopup="dialog" onClick={() => setMenu(true)}>
              <IconMore />
            </TopNavigationButton>
          </>
        }
      />
      <main className="page wd-page">
        <h1 className="k-ltitle">
          {expr ? '표현' : '단어'}
          {allTotal.current !== null && <small className="num">{num(allTotal.current)}개</small>}
        </h1>
        <SearchField
          size="medium"
          placeholder={expr ? '표현, 뜻 검색' : lang === 'en' ? '영어, 뜻 검색' : '독일어, 뜻 검색 (ae = ä)'}
          value={f.q}
          onChange={(e) => set({ q: e.target.value })}
          onReset={() => set({ q: '' })}
          aria-label={expr ? '표현 검색' : '단어 검색'}
        />
        {/* 판 4 과제 17: 단어 | 표현 글자 탭. 표현 = 기사에서 저장한 표현 + 띄어쓰기가 있는 단어(품사 표현) */}
        <div className="wd-tabsrow">
          <SegmentedControl size="small" value={expr ? 'expr' : 'words'} onValueChange={(v) => navigate(v === 'expr' ? '/expressions' : '/words')} aria-label="단어, 표현">
            <SegmentedControlItem value="words">단어</SegmentedControlItem>
            <SegmentedControlItem value="expr">표현</SegmentedControlItem>
          </SegmentedControl>
          {/* 뜻 가리기(12-07 다시 그림): 스위치 대신 눈 아이콘 알약 단추. 켜지면 눈 가림 아이콘 + 보라 칠. 이름은 늘 같고 상태는 aria-pressed */}
          <button
            type="button"
            className={'wd-hide' + (prefs.hideMeaning ? ' on' : '')}
            aria-pressed={prefs.hideMeaning}
            onClick={() => {
              setPrefs({ hideMeaning: !prefs.hideMeaning })
              setShownIds(new Set())
            }}
          >
            <span className="wd-hide-pill">
              {prefs.hideMeaning ? <IconEyeOff size={18} /> : <IconEye size={18} />}
              뜻 가리기
            </span>
          </button>
        </div>
        {/* 자주 틀린 단어(기록에서 옮김, 사용자 12-07): 잊은 횟수 많은 3개 + 모두 보기 + 모아서 연습. 거르거나 찾는 중엔 숨김 */}
        {!filtered && counts && counts.weak > 0 && weakTop && weakTop.length > 0 && (
          <section className="wd-weak" aria-labelledby="wd-weak-h">
            <div className="wd-weak-head">
              <h2 id="wd-weak-h">
                자주 틀린 {expr ? '표현' : '단어'} <span className="num">{num(counts.weak)}</span>
              </h2>
              <button type="button" className="wd-weak-all" onClick={() => set({ weak: true })}>
                모두 보기
              </button>
            </div>
            <ul className="wd-weak-list">
              {weakTop.map((it) => (
                <li key={it.word.id}>
                  <a className="wd-weak-row" {...linkTo('/word/' + it.word.id)}>
                    <span className="wd-weak-w">
                      <Lemma word={it.word} />
                      {!prefs.hideMeaning && <span className="wd-weak-m">{it.word.gloss_ko}</span>}
                    </span>
                    <b className="wd-weak-x num">다시 {it.card.lapses}</b>
                  </a>
                </li>
              ))}
            </ul>
            <Button variant="outlined" color="primary" fullWidth onClick={() => navigate('/drill?' + practiceParams({ ...EMPTY_FILTER, weak: true }, Math.min(counts.weak, PRACTICE_MAX), kind))}>
              모아서 연습
            </Button>
          </section>
        )}
        {fresh && filtered && (
          <div className="wd-bar">
            <span className="wd-bar-t">
              {num(fresh.total)}개{summary && `, ${summary}`}
            </span>
            <button type="button" className="wd-reset" onClick={() => set({ ...EMPTY_FILTER, sort: f.sort })}>
              필터 해제
            </button>
            {practice()}
          </div>
        )}

        {error && !loading ? (
          <ErrorBox error={error} onRetry={() => setTick((t) => t + 1)} />
        ) : !fresh ? (
          <div className="wd-list" aria-busy>
            {Array.from({ length: 6 }, (_, i) => (
              <div className="wd-sk" key={i}>
                <Skeleton variant="text" width="55%" height={18} />
                <Skeleton variant="text" width="35%" height={14} />
              </div>
            ))}
          </div>
        ) : fresh.items.length === 0 ? (
          <div className="empty">
            <Emoji name="study" size={120} />
            <h2>{filtered ? (expr ? '찾는 표현이 없어요' : '찾는 단어가 없어요') : expr ? '표현이 아직 없어요' : '단어가 아직 없어요'}</h2>
            <p>
              {filtered
                ? `철자를 바꾸거나 필터를 해제해 보세요. ${LANG_NAME[lang]}와 뜻 모두 찾아요.`
                : expr
                  ? '기사 「표현」 단계에서 고른 표현과 띄어쓰기가 있는 단어가 여기 모여요.'
                  : '첫 단어를 추가해 보세요.'}
            </p>
            {filtered && dq && (
              <Button
                size="small"
                className="k-btn-wrap"
                onClick={() => {
                  setAddText(dq)
                  setAddOpen(true)
                }}
              >
                「{lang === 'en' ? dq : hyphenate(dq)}」 단어장에 추가
              </Button>
            )}
            {filtered && (
              <Button variant="outlined" color="assistive" size="small" onClick={() => set({ ...EMPTY_FILTER, sort: f.sort })}>
                필터 해제
              </Button>
            )}
          </div>
        ) : (
          <>
            <ul className="wd-list">
              {withGroups(fresh.items, grouped, counts).map(({ it, head }, idx) => (
                <Fragment key={it.word.id}>
                  {head && (
                    <li className="wd-group">
                      <h3>{head}</h3>
                      {idx === 0 && practice()}
                    </li>
                  )}
                  <li className="wd-li">
                    <a className="wd-row" {...linkTo('/word/' + it.word.id)}>
                      <Lemma word={it.word} className="wd-w" />
                      {it.form_hit && (
                        <span className="wd-hit">
                          <b lang="de">{it.form_hit}</b>의 기본형
                        </span>
                      )}
                      {(!prefs.hideMeaning || shownIds.has(it.word.id)) && <span className="wd-m">{it.word.gloss_ko ?? '뜻 준비 중'}</span>}
                      <span className="wd-meta">{metaLine(it, kind)}</span>
                    </a>
                    {prefs.hideMeaning && !shownIds.has(it.word.id) && (
                      <button type="button" className="wd-cover" aria-label={`${it.word.lemma} 뜻 보기`} onClick={() => setShownIds((x) => new Set(x).add(it.word.id))} />
                    )}
                    <SpeakIcon word={it.word} />
                  </li>
                </Fragment>
              ))}
            </ul>
            {fresh.items.length < fresh.total && (
              <Button variant="outlined" color="assistive" fullWidth loading={loading} onClick={() => setPager({ key, page: page + 1 })}>
                더 보기, {num(fresh.total - fresh.items.length)}개 남음
              </Button>
            )}
          </>
        )}
        {lang === 'de' && !expr && dq && <DictResults q={dq} />}
      </main>

      {/* ⋯ 거르기와 정렬: 항목 줄 → 누르면 같은 시트에서 고르기 줄 → 고르면 닫힘 */}
      <BottomSheet open={menu} onClose={closeMenu} title={sheet ? SHEET_TITLE[sheet] : '필터와 정렬'}>
        {sheet ? (
          <ul className="wd-opts" role="radiogroup" aria-label={SHEET_TITLE[sheet]}>
            {OPTS[sheet].map(([v, label]) => {
              const on = (f[sheet] as string) === v
              return (
                <li key={v}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={on}
                    className={'wd-opt' + (on ? ' on' : '')}
                    onClick={() => {
                      set({ [sheet]: v } as Partial<WordsFilter>)
                      closeMenu()
                    }}
                  >
                    {label as ReactNode}
                  </button>
                </li>
              )
            })}
          </ul>
        ) : (
          <>
            <ul className="k-list wd-tags" role="group" aria-label="필터">
              {tags.map((t) => (
                <li key={t.key}>
                  <button type="button" className="k-row wd-menu-row" aria-haspopup="true" onClick={() => setSheet(t.key)}>
                    <span className="k-row-main">{t.name}</span>
                    <span className="k-row-end">
                      {optLabel(t.key)}
                      <IconChevronRight size={20} aria-hidden />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <ul className="k-list" role="group" aria-label="바로가기와 정렬">
              <li>
                <button type="button" className="k-row wd-menu-row" aria-pressed={f.weak} onClick={() => pickShortcut({ weak: !f.weak })}>
                  <span className="k-row-main">자주 틀림{counts ? ` ${num(counts.weak)}` : ''}</span>
                  {f.weak && <IconCheck className="k-row-end wd-on" size={20} aria-hidden />}
                </button>
              </li>
              <li>
                <button type="button" className="k-row wd-menu-row" aria-pressed={f.week} onClick={() => pickShortcut({ week: !f.week })}>
                  <span className="k-row-main">이번 주{counts ? ` ${num(counts.week)}` : ''}</span>
                  {f.week && <IconCheck className="k-row-end wd-on" size={20} aria-hidden />}
                </button>
              </li>
              <li>
                <button type="button" className="k-row wd-menu-row" aria-haspopup="true" onClick={() => setSheet('sort')}>
                  <span className="k-row-main">정렬</span>
                  <span className="k-row-end">
                    {optLabel('sort')}
                    <IconChevronRight size={20} aria-hidden />
                  </span>
                </button>
              </li>
              {filtered && (
                <li>
                  <button type="button" className="k-row wd-menu-row wd-reset-row" onClick={() => pickShortcut({ ...EMPTY_FILTER, sort: f.sort })}>
                    <span className="k-row-main">필터 해제</span>
                  </button>
                </li>
              )}
            </ul>
          </>
        )}
      </BottomSheet>
      <AddWord key={addText + '|' + url} open={addOpen} onClose={closeAdd} initialWord={addText} initialUrl={url} />
    </>
  )
}
