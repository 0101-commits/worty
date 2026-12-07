// 판 4 과제 20(해커스 1차 「학습 설정」을 산타 줄 모양으로): 카드와 문제 화면 아래 톱니 → 화면을 떠나지 않고 바텀시트.
// 줄 높이 52 전체를 누를 수 있게 해서 스위치 자체가 작아도 누르는 곳 44를 넘긴다. 값은 이 기기에(studyPrefs.ts).
import { useState } from 'react'
import { BottomSheet, IconButton, Switch } from './k/index.tsx'
import { IconSetting } from './k/icons.tsx'
import { setPrefs, usePrefs, type StudyPrefs } from './studyPrefs.ts'

type BoolKey = { [K in keyof StudyPrefs]: StudyPrefs[K] extends boolean ? K : never }[keyof StudyPrefs]

function Row({ k, label, sub }: { k: BoolKey; label: string; sub?: string }) {
  const p = usePrefs()
  return (
    <li>
      <label className="k-row st-row">
        <span className="k-row-main">
          <span>{label}</span>
          {sub && <span className="k-row-meta">{sub}</span>}
        </span>
        <Switch checked={p[k]} onCheckedChange={(on) => setPrefs({ [k]: on } as Partial<StudyPrefs>)} aria-label={label} />
      </label>
    </li>
  )
}

function Pick<K extends 'gap' | 'rate'>({ k, label, opts, fmt }: { k: K; label: string; opts: Array<StudyPrefs[K]>; fmt: (v: StudyPrefs[K]) => string }) {
  const p = usePrefs()
  return (
    <li className="k-row st-row st-pick">
      <span className="k-row-main">{label}</span>
      <span className="st-opts" role="radiogroup" aria-label={label}>
        {opts.map((v) => (
          <button key={String(v)} type="button" role="radio" aria-checked={p[k] === v} className={'st-opt' + (p[k] === v ? ' on' : '')} onClick={() => setPrefs({ [k]: v } as Partial<StudyPrefs>)}>
            {fmt(v)}
          </button>
        ))}
      </span>
    </li>
  )
}

/** 톱니 단추 + 학습 설정 시트. where = card(카드: 듣기, 글자, 문법) · quiz(문제: 소리, 글자).
 *  auto = 「자동 넘기기 듣기」 줄(넘겨 보기만 — 채점하는 오늘 공부 카드에서는 끔) */
export function StudySettings({ where, auto = where === 'card' }: { where: 'card' | 'quiz'; auto?: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <IconButton className="st-gear" aria-label="학습 설정" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <IconSetting />
      </IconButton>
      <BottomSheet open={open} onClose={() => setOpen(false)} title="학습 설정">
        <ul className="k-list st-list">
          {where === 'card' ? (
            <>
              {auto && (
                <>
                  <Row k="autoPlay" label="자동 넘기기 듣기" sub="채점 없이 카드를 넘기며 읽어 줘요" />
                  <Pick k="gap" label="재생 간격" opts={[1, 2, 3]} fmt={(v) => `${v}초`} />
                  <Pick k="rate" label="배속" opts={[0.8, 1, 1.2]} fmt={(v) => `${v.toFixed(1)}x`} />
                </>
              )}
              <Row k="showGram" label="세 기본형 보이기" sub="카드 뒷면 동사 세 기본형, 명사 2격" />
            </>
          ) : (
            <Row k="quizSound" label="소리" sub="답한 뒤 단어를 읽어 줘요" />
          )}
          <Row k="bigText" label="글자 크게" />
          <Row k="hideMeaning" label="목록에서 뜻 가리기" sub="단어, 표현 목록의 뜻을 막대로 가려요" />
        </ul>
      </BottomSheet>
    </>
  )
}
