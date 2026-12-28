// 프라임 독한/한독 사전(프라임 사전 기획 B1 · B2 · B5, 2026-12-07).
// - DictPanel: 단어 상세 아래 「사전」 칸. 기본은 접힘, 펴면 읽어 온다. 짝이 없으면 후보 + 「이 표제어로 잇기」
// - DictEntryView: 표제어 하나(머리 = 분철점 · 강세 표시 그대로, 묶음별 번호 뜻, 전문어 꼬리표, 쓰임 틀, 사전 예문, 하위 표제어)
// - DictResults: 단어 화면 찾기 아래 사전 결과(독일어 = 표제어 · 다른 형태, 한국어 = 한독)
// 카드 뜻은 바꾸지 않는다(E2). 사전 예문은 이 칸에만(E3).
import { useState } from 'react'
import { api, errorText } from './api.ts'
import { linkTo } from './router.ts'
import { useAsync } from './hooks.ts'
import { ErrorText, posText, useToaster } from './ui.tsx'
import type { DictEntry, DictHit, Pos } from '../shared/api.ts'
import './dict.css'

const STAR = ['', '기본', '중요 기본', '고교 기본']
const VIA: Record<string, string> = { pl: '복수', vf: '과거형', alt: '다른 형태', var: '다른 철자' }

/** 강세 표시(밑줄 = 긴 강세 모음, 아래 점 = 짧은 강세 모음)를 글자 꾸밈으로. 분철점은 그대로 */
export function DictHead({ head }: { head: string }) {
  const out: React.ReactNode[] = []
  // 글자 + 뒤따르는 결합 부호 묶음 단위로(Mạ̈nner 의 a 는 아래 점과 움라우트를 함께 단다)
  const clusters: string[] = head.normalize('NFD').match(/\P{M}\p{M}*/gu) ?? []
  let buf = ''
  clusters.forEach((c, i) => {
    const long = c.includes('̱')
    const short = c.includes('̣')
    const plain = c.replace(/[̱̣]/g, '').normalize('NFC')
    if (long || short) {
      if (buf) out.push(buf)
      buf = ''
      out.push(
        <span key={i} className={long ? 'dict-long' : 'dict-short'}>
          {plain}
        </span>,
      )
    } else buf += plain
  })
  if (buf) out.push(buf)
  return (
    <span className="dict-head" lang="de">
      {out}
    </span>
  )
}

const posName = (p: string | null) => (p ? posText({ pos: p as Pos }) : '')

export function DictEntryView({ e }: { e: DictEntry }) {
  const sub = [
    e.gender,
    e.pos_all
      ?.split(',')
      .map(posName)
      .filter(Boolean)
      .join(', '),
    e.decl,
    e.aux ? `완료 ${e.aux.split(',').map((a) => (a === 's' ? 'sein' : 'haben')).join(', ')}` : '',
    e.strong ? '강변화' : '',
  ].filter(Boolean)
  let lastGrp = -1
  return (
    <div className="dict-entry">
      <p className="dict-top">
        <DictHead head={e.head} />
        {e.homonym ? <sup>{e.homonym}</sup> : null}
        {e.ipa && <span className="dict-ipa">{e.ipa}</span>}
        {e.star > 0 && <span className="dict-star">{STAR[e.star]}</span>}
      </p>
      {sub.length > 0 && <p className="dict-sub">{sub.join(', ')}</p>}
      {e.parent && (
        <p className="dict-sub">
          <a {...linkTo(`/dict/${e.parent.id}`)} lang="de">
            {e.parent.lemma}
          </a>{' '}
          아래 표제어
        </p>
      )}
      <ol className="dict-senses">
        {e.senses.map((s) => {
          const head = s.grp !== lastGrp && (s.frame || e.senses.some((x) => x.grp !== s.grp))
          lastGrp = s.grp
          return (
            <li key={s.seq} className="dict-sense">
              {head && (
                <p className="dict-frame">
                  {[s.pos_label, s.frame].filter(Boolean).join(' ')}
                </p>
              )}
              <p className="dict-gloss">
                {s.no && <b className="dict-no">{s.no}</b>}
                {s.domain && <span className="dict-tag">{s.domain}</span>}
                {s.note && <span className="dict-note">{s.note}</span>}
                {s.gloss}
                {s.see && (
                  <>
                    {' '}
                    → <span lang="de">{s.see}</span>
                  </>
                )}
              </p>
              {s.examples.map((x, i) => (
                <p key={i} className="dict-ex">
                  <span lang="de">{x.de}</span>
                  <span className="ko">{x.ko}</span>
                </p>
              ))}
            </li>
          )
        })}
      </ol>
      {e.subs.length > 0 && (
        <div className="dict-subs">
          <p className="dict-frame">하위 표제어</p>
          {e.subs.map((x) => (
            <a key={x.id} className="dict-subrow" {...linkTo(`/dict/${x.id}`)}>
              <span lang="de">{x.lemma}</span>
              {x.gloss && <small>{x.gloss}</small>}
            </a>
          ))}
        </div>
      )}
    </div>
  )
}

function HitRow({ h, onLink, busy }: { h: DictHit; onLink?: (h: DictHit) => void; busy?: boolean }) {
  return (
    <div className="dict-hit">
      <a className="dict-hit-main" {...linkTo(`/dict/${h.id}`)}>
        <span lang="de">
          {h.gender ? h.gender + ' ' : ''}
          {h.lemma}
          {h.homonym ? <sup>{h.homonym}</sup> : null}
        </span>
        <small>
          {[posName(h.pos), h.via ? `${VIA[h.via] ?? h.via}로 찾음` : '', h.sub ? '하위' : ''].filter(Boolean).join(', ')}
          {h.gloss ? `, ${h.gloss}` : ''}
        </small>
      </a>
      {onLink && (
        <button type="button" className="dict-link-btn" disabled={busy} onClick={() => onLink(h)}>
          이 단어로 연결하기
        </button>
      )}
    </div>
  )
}

/** 단어 상세 「사전」 칸 — 접힘이 기본 */
export function DictPanel({ wordId }: { wordId: string }) {
  const [open, setOpen] = useState(false)
  return (
    <section className="dict-panel">
      <button type="button" className="dict-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span>사전</span>
        <small>프라임 독한</small>
        <span aria-hidden className="dict-caret">
          {open ? '▴' : '▾'}
        </span>
      </button>
      {open && <DictPanelBody wordId={wordId} />}
    </section>
  )
}

function DictPanelBody({ wordId }: { wordId: string }) {
  const r = useAsync(() => api.dictWord(wordId), [wordId])
  const toast = useToaster()
  const [busy, setBusy] = useState(false)
  if (r.error) return <ErrorText error={errorText(r.error)} className="dict-empty" />
  if (!r.data) return <p className="dict-empty">사전 찾는 중…</p>
  const d = r.data
  const link = async (h: DictHit) => {
    setBusy(true)
    try {
      await api.dictLinkWord(wordId, h.id)
      toast(`사전 ${h.lemma}에 연결했어요`, 'positive')
      r.reload()
    } catch (e) {
      toast(errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  if (d.linked) return <>{d.entries.map((e) => <DictEntryView key={e.id} e={e} />)}</>
  if (!d.candidates.length) return <p className="dict-empty">사전에 이 단어가 없어요.</p>
  return (
    <div className="dict-cands">
      <p className="dict-empty">아직 사전과 연결되지 않았어요. 맞는 단어를 고르면 다음부터 바로 보여요.</p>
      {d.candidates.map((h) => (
        <HitRow key={h.id} h={h} onLink={link} busy={busy} />
      ))}
    </div>
  )
}

/** 단어 화면 찾기 아래 사전 결과 */
export function DictResults({ q }: { q: string }) {
  const r = useAsync(() => (q ? api.dictSearch(q) : Promise.resolve({ de: [], ko: [] })), [q])
  const d = r.data
  if (!q || !d || (!d.de.length && !d.ko.length)) return null
  return (
    <section className="dict-results">
      <h3 className="k-group-title">사전</h3>
      {d.de.slice(0, 8).map((h) => (
        <HitRow key={h.id} h={h} />
      ))}
      {d.ko.slice(0, 8).map((k) => (
        <a key={k.id} className="dict-hit dict-hit-main" {...linkTo(`/dict/ko/${k.id}`)}>
          <span>
            {k.head}
            {k.hanja ? ` ${k.hanja}` : ''}
          </span>
          <small lang="de">{k.lines.join(', ')}</small>
        </a>
      ))}
    </section>
  )
}
