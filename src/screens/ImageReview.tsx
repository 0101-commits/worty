// 그림 고르기(v14 G7): 판정이 못 정했거나 「물체는 있는데 낱말 맞히기만 실패」한 1년 치 단어의 그림을 한 장씩 보고
// 「이 그림 쓰기」(바로 카드에) · 「버림」(다시 그림 → 세 번 떨어지면 글 카드)
import { useEffect, useRef, useState } from 'react'
import { Button, Skeleton } from '../k/index.tsx'
import type { PendingReviewItem } from '../../shared/api.ts'
import { ApiError, api, errorText, pendingImageUrl } from '../api.ts'
import { useAsync } from '../hooks.ts'
import { navigate } from '../router.ts'
import { Emoji, ErrorBox, ErrorText, Top, useToaster } from '../ui.tsx'

export default function ImageReview() {
  const r = useAsync(() => api.pendingReview(), [])
  return (
    <>
      <Top title="그림 확인" back="/settings" />
      <main className="page">
        {r.error ? (
          <ErrorBox error={r.error} onRetry={r.reload} />
        ) : !r.data ? (
          <Skeleton variant="rectangle" width="100%" height={300} radius={20} />
        ) : (
          <Reviewer first={r.data.items} />
        )}
      </main>
    </>
  )
}

/** 판정 꼬리표(scripts/judge-why.mjs) → 읽는 말 */
function whyText(why: string): string {
  const out: string[] = []
  if (/알아맞히기✗|객관식/.test(why)) out.push('그림만 보고는 단어를 못 맞힘')
  if (/핵심 물체✗/.test(why)) out.push('핵심 물체가 안 보임')
  if (/몸✗/.test(why)) out.push('몸 모양이 이상함')
  if (/글자·틀✗/.test(why)) out.push('글자나 틀이 섞임')
  return out.length ? out.join(', ') : '자동 점검이 정하지 못함'
}

function Reviewer({ first }: { first: PendingReviewItem[] }) {
  const toast = useToaster()
  const total = first.length
  const [items, setItems] = useState(first)
  const [busy, setBusy] = useState(false)
  const lock = useRef(false) // 동기 잠금 — busy 상태는 다음 렌더에야 반영돼 연타가 두 번 결정을 보낸다
  const cur = items[0]
  const [img, setImg] = useState<{ id: string; src?: string; error?: string } | null>(null)

  // 지금 장의 그림을 받는다(토큰 길이라 blob 주소로). 장이 바뀌거나 화면을 떠나면 주소를 돌려준다
  useEffect(() => {
    if (!cur) return
    let live = true
    let url = ''
    pendingImageUrl(cur.id).then(
      (u) => {
        url = u
        if (live) setImg({ id: cur.id, src: u })
        else if (u.startsWith('blob:')) URL.revokeObjectURL(u)
      },
      (e) => live && setImg({ id: cur.id, error: errorText(e) }),
    )
    return () => {
      live = false
      if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    }
  }, [cur?.id])

  if (!cur)
    return (
      <div className="empty">
        <Emoji name="party" size={120} />
        <p>{total ? '모두 확인했어요' : '확인할 그림이 없어요'}</p>
        <Button variant="outlined" color="assistive" size="small" onClick={() => navigate('/settings', true)}>
          설정으로
        </Button>
      </div>
    )

  const decide = async (ok: boolean) => {
    if (lock.current) return
    lock.current = true
    const id = cur.id // 결정한 장 — 응답 뒤엔 맨 앞 장이 달라졌을 수 있어 id 로 뺀다
    setBusy(true)
    try {
      await (ok ? api.approvePending(id) : api.rejectPending(id))
      toast(ok ? `${cur.lemma} 카드에 이 그림을 써요` : `${cur.lemma} 그림은 다시 그릴게요. 세 번 다시 그리게 되면 그림 없는 카드가 돼요`, 'positive')
      setItems((l) => l.filter((x) => x.id !== id))
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setItems((l) => l.filter((x) => x.id !== id)) // 그사이 매일 작업이 처리함
      toast(errorText(e), 'negative')
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const shown = img?.id === cur.id ? img : null
  const done = total - items.length

  return (
    <>
      <div className="rv-head">
        <span>남은 그림 <b className="num">{items.length}</b>장</span>
        <span className="muted num">{done + 1} / {total}</span>
      </div>
      <div className="rv-prog" aria-hidden>
        <i style={{ width: `${(done / total) * 100}%` }} />
      </div>
      <div className="rv-pic">
        {shown?.src ? <img src={shown.src} alt={`${cur.lemma} 그림`} draggable={false} /> : shown?.error ? <ErrorText error={shown.error} className="small muted" /> : <Skeleton variant="rectangle" width="100%" height="100%" radius={20} />}
      </div>
      <div className="rv-word" lang="de">
        {cur.gender ? cur.gender + ' ' : ''}
        <b>{cur.lemma}</b>
        {cur.gloss_ko && <small lang="ko">{cur.gloss_ko}</small>}
      </div>
      <div className="box wh rv-chk">
        {cur.why ? (
          <>
            <b>자동 점검에서 걸린 이유</b>
            <span>{whyText(cur.why)}</span>
          </>
        ) : (
          <>
            <b>보면서 확인할 것</b>
            <span>뜻이 보이나요? 몸이 이상하거나 글자가 섞이지 않았나요?</span>
          </>
        )}
        {cur.days >= 3 && <span className="muted">{cur.days}일째 기다리는 중</span>}
      </div>
      {cur.example_de && (
        <div className="box wh rv-chk">
          <b>예문</b>
          <span lang="de">{cur.example_de}</span>
          {cur.example_ko && <span className="muted">{cur.example_ko}</span>}
        </div>
      )}
      <div className="rv-btns">
        <Button fullWidth size="large" variant="outlined" color="assistive" disabled={busy} onClick={() => decide(false)}>
          다시 그리기
        </Button>
        <Button fullWidth size="large" color="primary" loading={busy} disabled={!shown?.src} onClick={() => decide(true)}>
          이 그림 쓰기
        </Button>
      </div>
    </>
  )
}
