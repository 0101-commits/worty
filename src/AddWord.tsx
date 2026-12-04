// 「단어 넣기」(단어 화면 ＋ → 바텀시트): 기사에서 만난 단어(활용형도 됨) + 링크 → 다음 새벽 작업이 카드로 만들어 맨 앞에. 최근 넣은 10개 상태.
// D2(2026-12-03): 모카 단어 추가처럼 칸이 줄 — 왼쪽 회색 이름 칸 · 오른쪽 값 · 줄 사이 가는 선 · 아래 채운 단추 하나. 상태는 배지 대신 회색 글자
import { useEffect, useState } from 'react'
import { BottomSheet, Button } from './k/index.tsx'
import type { RequestStatus, WordRequestItem } from '../shared/api.ts'
import { REQ_TEXT } from '../shared/request.ts'
import { api, errorText } from './api.ts'
import { linkTo } from './router.ts'
import { useToaster } from './ui.tsx'
import { setLang, useLang } from './lang.ts'

const STATUS: Record<RequestStatus, string> = { queued: '내일 아침 전', added: '카드 만듦', exists: '이미 있음, 앞으로', rejected: '제외' }

export function AddWord({ open, onClose, initialWord = '', initialUrl = '' }: { open: boolean; onClose: () => void; initialWord?: string; initialUrl?: string }) {
  const lang = useLang()
  const [word, setWord] = useState(initialWord)
  const [url, setUrl] = useState(initialUrl)
  const [busy, setBusy] = useState(false)
  const [list, setList] = useState<WordRequestItem[] | null>(null)
  const toast = useToaster()
  const load = () => api.requests().then((r) => setList(r.items), () => setList([]))
  useEffect(() => {
    if (open && list === null) load()
  }, [open, list])
  const w = word.trim()
  const ok = REQ_TEXT.test(w)
  const bad = Boolean(w) && !ok
  const send = async () => {
    setBusy(true)
    try {
      const r = await api.addRequest(w, url.trim())
      toast(r.duplicate ? '이미 넣어 둔 단어예요.' : '넣었어요. 내일 아침 전에 카드로 만들어요.', 'positive')
      setWord('')
      setUrl('')
      load()
    } catch (e) {
      toast(errorText(e), 'negative')
    } finally {
      setBusy(false)
    }
  }
  // 넣은 단어는 독일어 카드 만들기 작업이 처리한다 → 영어에서 넣으면 영어 단어가 독일어 단어로 들어간다. 영어에선 막는다
  if (lang === 'en')
    return (
      <BottomSheet open={open} onClose={onClose} title="단어 넣기">
        <p className="small muted">영어 단어는 아직 여기서 넣을 수 없어요. 기사에서 만난 단어 넣기는 독일어에서만 쓸 수 있어요.</p>
        <Button fullWidth size="large" onClick={() => { setLang('de'); onClose() }}>독일어로 바꾸기</Button>
      </BottomSheet>
    )
  return (
    <BottomSheet open={open} onClose={onClose} title="기사에서 만난 단어 넣기">
      <div className="aw-form">
        <label className={'aw-row' + (bad ? ' bad' : '')}>
          <span className="aw-k">단어</span>
          <input className="aw-v aw-word" placeholder="예: Ermittlung, ermittelte" aria-label="넣을 단어" aria-invalid={bad || undefined} lang="de" value={word} onChange={(e) => setWord(e.target.value)} />
        </label>
        <label className="aw-row">
          <span className="aw-k">링크</span>
          <input className="aw-v" type="url" inputMode="url" placeholder="기사 링크(선택)" aria-label="기사 링크" value={url} onChange={(e) => setUrl(e.target.value)} />
        </label>
      </div>
      {bad && <p className="aw-err">글자로 된 단어 하나(60자 이내)만 넣어 주세요.</p>}
      <Button fullWidth size="large" loading={busy} disabled={!ok} onClick={send}>
        넣기
      </Button>
      {list && list.length > 0 && (
        <ul className="k-list aw-reqs" aria-label="최근 넣은 단어">
          {list.map((r) => (
            <li key={r.id} className="k-row aw-req">
              {r.word_id ? (
                <a className="k-row-main" {...linkTo('/word/' + r.word_id)} lang="de">
                  {r.lemma ?? r.text}
                </a>
              ) : (
                <span className="k-row-main" lang="de">
                  {r.text}
                </span>
              )}
              <span className="k-row-end">{r.status === 'exists' && r.learned ? '이미 배우는 단어' : STATUS[r.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </BottomSheet>
  )
}
