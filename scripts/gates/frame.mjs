// 화면 틀 점검(12-08): 페이지 안에서 돌리는 측정 함수 둘. ui.mjs 가 page.evaluate 로 부른다.
// 1) measureButtons: 나란히 놓인 단추(같은 줄, 또는 같은 크기로 위아래 쌓인 것)의 보이는 높이(입체 턱 포함)와 폭이 같은지
// 2) measureCard: 세션 카드(뒤집기, 소개) 바깥 상자와 그림 칸 크기 — 단계마다, 앞뒤로 같아야 한다

/** 크기가 다른 나란한 단추 짝 목록(없으면 빈 배열) */
export function measureButtons() {
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return false
    const cs = getComputedStyle(el)
    return cs.visibility !== 'hidden' && cs.display !== 'none' && !el.closest('[aria-hidden="true"]')
  }
  // 입체 턱(box-shadow 의 아래로 내린 값). 그림자가 없으면 0
  const ledge = (el) => {
    const m = /(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px/.exec(getComputedStyle(el).boxShadow)
    return m && parseFloat(m[3]) === 0 ? Math.max(0, parseFloat(m[2])) : 0
  }
  const size = (el) => [...el.classList].find((c) => /^k-btn-(xsmall|small|medium|large)$/.test(c)) ?? (el.parentElement?.classList.contains('k-ox') ? 'k-ox' : '')
  const label = (el) => (el.textContent || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 14)
  const btns = [...document.querySelectorAll('.k-btn:not(.k-btn-text), .k-ox > button')].filter(visible)
  const groups = new Map()
  for (const b of btns) {
    const p = b.parentElement
    if (!groups.has(p)) groups.set(p, [])
    groups.get(p).push(b)
  }
  const bad = []
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const x = list[i]
        const y = list[j]
        const a = x.getBoundingClientRect()
        const b = y.getBoundingClientRect()
        const sameRow = Math.abs(a.top - b.top) < 2
        // 위아래로 쌓인 같은 크기 단추(끝 화면 「틀린 단어만 다시」, 「+10개」 같은 것)도 높이가 같아야 한다
        const stacked = !sameRow && size(x) === size(y) && Math.abs(a.left - b.left) < 2 && Math.abs(a.width - b.width) < 1.5
        if (!sameRow && !stacked) continue
        const ha = a.height + ledge(x)
        const hb = b.height + ledge(y)
        const issues = []
        if (Math.abs(ha - hb) > 1) issues.push(`높이 ${Math.round(ha)}≠${Math.round(hb)}`)
        if (sameRow && Math.abs(a.width - b.width) > 1) issues.push(`폭 ${Math.round(a.width)}≠${Math.round(b.width)}`)
        if (issues.length) bad.push(`「${label(x)}」「${label(y)}」 ${issues.join(' ')}`)
      }
    }
  }
  return bad
}

/** 지금 세션 단계의 카드 틀(뒤집기, 소개, 자동 듣기 카드). 없으면 null */
export function measureCard() {
  const card = document.querySelector('.sd-stage > .fc.top, main > .fc.intro, .ap > .fc.ap-card')
  if (!card) return null
  const r = (el) => {
    if (!el) return null
    const b = el.getBoundingClientRect()
    return { w: Math.round(b.width), h: Math.round(b.height) }
  }
  const body = card.querySelector('.fc-body')
  const inner = card.querySelector('.fc-body-in')
  const speak = card.querySelector('.fc-speak')?.getBoundingClientRect()
  const cardBox = card.getBoundingClientRect()
  return {
    intro: card.classList.contains('intro'),
    back: !!card.querySelector('.fc-mean'),
    card: r(card),
    pic: r(card.querySelector('.fc-pic')),
    // 글이 넘쳐 잘린 채로 남았는지(맞춤 3단계는 흐림 처리라 넘침을 허용) · 듣기 단추는 어느 단계에서도 카드 안에 다 보여야 한다
    clipped: (inner ? inner.scrollHeight > inner.clientHeight + 1 && !body.classList.contains('t3') : false) || (speak ? speak.bottom > cardBox.bottom + 0.5 || speak.bottom > body.getBoundingClientRect().bottom + 0.5 : true),
    fit: body ? ['t1', 't2', 't3'].filter((c) => body.classList.contains(c)).length : 0,
    word: card.querySelector('.fc-word')?.textContent?.replace(/­/g, '').slice(0, 30) ?? '',
  }
}
