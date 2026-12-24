// 다르게 외우기: 세 번 이상 잊은 단어를 다시 틀렸을 때 소개 카드 대신 보여 준다.
// 조각 풀이 · 관사 이유나 세 기본형 · 헷갈리는 단어와 비교 · 기사에서 만난 새 문장. 있는 재료만 그린다. 채점하지 않는다
import { useEffect, useState } from 'react'
import type { DeckItem, PoolWord } from '../../shared/api.ts'
import { imgSrc } from '../api.ts'
import { articleApi } from '../articles.ts'
import { useAsync } from '../hooks.ts'
import { Button } from '../k/index.tsx'
import { lookalike, whyLine } from '../practice.ts'
import { PartsLine, SpeakButton } from '../SwipeDeck.tsx'
import { article } from '../format.ts'
import { T } from '../text.ts'
import { Example, Lemma } from '../ui.tsx'

export function HardIntro({ item: { word: w, card }, pool, onDone }: { item: DeckItem; pool: PoolWord[]; onDone: () => void }) {
  const [broken, setBroken] = useState(false)
  const art = useAsync(() => (w.lang === 'en' ? Promise.resolve({ items: [] }) : articleApi.wordArticles(w.id)), [w.id])
  const fresh = art.data?.items[0]
  const twin = lookalike(w, pool)
  const why = whyLine(w, null, pool)
  const parts = w.parts && w.parts.length > 1 && w.parts.some((p) => p.ko)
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
  const a = article(w)
  return (
    <>
      <div className="fc hard" data-testid="hard-intro">
        <p className="hard-t">{card.lapses}번 잊은 단어예요. 이번에는 다르게 외워 봐요.</p>
        <div className="hard-top">
          {w.image && !broken && <img src={imgSrc(w.id)} alt="" draggable={false} onError={() => setBroken(true)} />}
          <div>
            <Lemma word={w} className="hard-w" />
            <p className="hard-m">{w.gloss_ko ?? T.meaningPending}</p>
          </div>
          <SpeakButton text={(a ? a + ' ' : '') + w.lemma} lang={w.lang} />
        </div>
        {parts && (
          <section>
            <h3>나눠서 보기</h3>
            <PartsLine parts={w.parts} className="hard-p" />
          </section>
        )}
        {why && (
          <section>
            <h3>{w.pos === 'noun' ? '관사 규칙' : '세 기본형'}</h3>
            <p lang={w.pos === 'noun' ? undefined : 'de'}>{why}</p>
          </section>
        )}
        {twin && (
          <section>
            <h3>헷갈리는 단어와 비교</h3>
            <p className="hard-cmp">
              <Lemma word={w} /> <span>{w.gloss_ko}</span>
            </p>
            <p className="hard-cmp">
              <Lemma word={twin} /> <span>{twin.gloss_ko}</span>
            </p>
          </section>
        )}
        {fresh ? (
          <section>
            <h3>기사에서 만난 문장</h3>
            <p lang="de">{fresh.de}</p>
            <p className="ko">{fresh.ko}</p>
          </section>
        ) : w.example_de ? (
          <section>
            <h3>예문</h3>
            <p lang={w.lang ?? 'de'}>
              <Example de={w.example_de} lemma={w.lemma} hit={w.example_hit} />
            </p>
            {w.example_ko && <p className="ko">{w.example_ko}</p>}
          </section>
        ) : null}
      </div>
      <div className="ss-bar">
        <div className="ss-bar-in k-btns">
          <Button size="large" onClick={onDone} autoFocus>
            {T.next}
          </Button>
        </div>
      </div>
    </>
  )
}
