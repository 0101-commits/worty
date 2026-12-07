// 사전 표제어 화면(프라임 사전 기획 B2): /dict/:id = 독한 표제어, /dict/ko/:id = 한독 표제어.
// 단어 화면 찾기의 「사전」 결과 · 상세 사전 칸의 하위 표제어에서 온다. 독한 표제어는 「단어장에 넣기」 한 번.
import { api } from '../api.ts'
import { navigate } from '../router.ts'
import { useAsync } from '../hooks.ts'
import { Button, Skeleton } from '../k/index.tsx'
import { ErrorBox, Top } from '../ui.tsx'
import { DictEntryView } from '../Dict.tsx'
import '../dict.css'

export default function DictScreen({ id, ko }: { id: number; ko: boolean }) {
  return (
    <>
      <Top title="사전" back="/words" />
      <main className="page">{ko ? <KoBody id={id} /> : <DeBody id={id} />}</main>
    </>
  )
}

function DeBody({ id }: { id: number }) {
  const r = useAsync(() => api.dictEntry(id), [id])
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />
  if (!r.data) return <Skeleton variant="text" width="60%" height={28} />
  const e = r.data
  return (
    <>
      <DictEntryView e={e} />
      <Button size="medium" className="k-btn-wrap" onClick={() => navigate('/words?add=' + encodeURIComponent(e.lemma) + '&open=1')}>
        「{e.lemma}」 단어장에 넣기
      </Button>
    </>
  )
}

function KoBody({ id }: { id: number }) {
  const r = useAsync(() => api.dictKo(id), [id])
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} />
  if (!r.data) return <Skeleton variant="text" width="60%" height={28} />
  const k = r.data
  return (
    <div className="dict-entry">
      <p className="dict-top">
        {k.head}
        {k.hanja && <span className="dict-ipa">{k.hanja}</span>}
      </p>
      <p className="dict-ko-body" lang="de">
        {k.body}
      </p>
    </div>
  )
}
