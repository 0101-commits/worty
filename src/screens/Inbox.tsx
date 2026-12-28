// 받은편지함 = 디스코드로 보낸 통의 사본(최근 30통)
import { Button, ContentBadge, Skeleton } from '../k/index.tsx'
import type { InboxItem } from '../../shared/api.ts'
import { api } from '../api.ts'
import { fmtDate } from '../format.ts'
import { useAsync } from '../hooks.ts'
import { navigate } from '../router.ts'
import { Emoji, ErrorBox, Top } from '../ui.tsx'

const KIND: Record<InboxItem['kind'], string> = { morning: '아침', evening: '저녁', evening_later: '저녁, 1시간 뒤', test: '테스트' }

/** 앱 주소(#/…)면 앱 안에서, 아니면 새 창으로. 받은편지함에서 연 것은 알림 열림이 아니므로 n 을 뗀다 */
function open(link: string) {
  const u = new URL(link, location.href)
  if (u.origin === location.origin && u.hash.startsWith('#/')) navigate(u.hash.slice(1).replace(/([?&])n=\d+&?/, '$1').replace(/[?&]$/, ''))
  else if (u.protocol === 'https:') window.open(u.href, '_blank', 'noopener')
}

/** v14 N1: 푸시 서비스가 받아 간 기기 수(0015 전 알림은 모름) */
const devText = (it: InboxItem) =>
  it.push_total == null ? '' : it.push_sent ? `, 기기 ${it.push_sent}대에 보냄` : it.status === 'sent' ? ', 기기에는 못 보내고 디스코드로 보냄' : ', 기기에 못 보냄'

function Item({ it }: { it: InboxItem }) {
  return (
    <article className={'inbox' + (it.status === 'failed' ? ' failed' : '')}>
      {it.image && <img className="im" src={it.image} alt="" loading="lazy" />}
      <div className="tx">
        <div className="tt">
          <b>{it.title || '(제목 없음)'}</b>
          {it.status === 'failed' && <ContentBadge size="xsmall" variant="solid" color="accent" accentColor="semantic.foreground.negative.primary">실패</ContentBadge>}
          {it.status === 'queued' && <ContentBadge size="xsmall" variant="outlined" color="neutral">대기</ContentBadge>}
        </div>
        {it.body && <p className="bd">{it.body}</p>}
        <time className="small muted" dateTime={it.sent_at ?? it.day}>
          {KIND[it.kind]}, {it.sent_at ? fmtDate(it.sent_at) : it.day}
          {devText(it)}
        </time>
        {/* 「안 읽음」은 기기로 실제 보낸 통에만(U9) — 기기가 없던 날은 열 수도 없었다 */}
        {it.kind !== 'test' && it.status === 'sent' && (it.opened_at || (it.push_sent ?? 0) > 0) && (
          <ContentBadge size="xsmall" variant="outlined" color={it.opened_at ? 'accent' : 'neutral'} className="opened">
            {it.opened_at ? `읽음 ${fmtDate(it.opened_at).split(' ')[1]}` : '안 읽음'}
          </ContentBadge>
        )}
      </div>
      {it.link && (
        <div className="go">
          <Button variant="outlined" color="assistive" size="small" fullWidth onClick={() => open(it.link!)}>
            카드 열기
          </Button>
        </div>
      )}
    </article>
  )
}

const RECENT = 7

export default function Inbox() {
  const r = useAsync(() => api.inbox(), [])
  return (
    <>
      <Top title="보낸 알림" back="/today" />
      <main className="page">
        {r.error ? (
          <ErrorBox error={r.error} onRetry={r.reload} />
        ) : !r.data ? (
          [0, 1, 2].map((i) => <Skeleton key={i} variant="rectangle" width="100%" height={110} radius={16} />)
        ) : r.data.items.length === 0 ? (
          <div className="empty">
            <Emoji name="mail" size={120} />
            <h2>아직 보낸 알림이 없어요</h2>
            <p>아침 07:30, 저녁 21:00에 보낸 디스코드 알림이 여기에도 남아요.</p>
          </div>
        ) : (
          <>
            {r.data.items.slice(0, RECENT).map((it) => (
              <Item key={it.id} it={it} />
            ))}
            {r.data.items.length > RECENT && (
              <details className="fold">
                <summary>지난 알림 {r.data.items.length - RECENT}건 보기</summary>
                {r.data.items.slice(RECENT).map((it) => (
                  <Item key={it.id} it={it} />
                ))}
              </details>
            )}
            <p className="small muted center">디스코드로 보낸 알림의 사본, 최근 30건</p>
          </>
        )}
      </main>
    </>
  )
}
