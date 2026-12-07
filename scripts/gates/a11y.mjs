// 화면 게이트의 읽기 쉬움 기준 3개(기획 판 4 과제 6): 글자 13px 미만 0 · 대비 4.5:1 미만 0(18.66px 이상 굵은 글자와 24px 이상은 3:1) · 누르는 곳 44 미만 0.
// page.evaluate(measureA11y) 로 브라우저 안에서 돈다 — 바깥 변수를 쓰지 않는다.
// 빼는 것(수와 함께 결과에 적는다):
//   - 스크린 리더용 숨김 글자(.sr-only, 1px 잘라 낸 글자) · 화면 밖 · 투명(opacity 0) · aria-hidden 꾸밈
//   - 못 쓰는(disabled) 단추와 그 안 글자(WCAG 대비 기준도 비활성 부품은 뺀다)
//   - 본문 글 속 링크(문장 안 a) · 보기만 하는 칸
//   - 더 큰 누르는 곳(줄 전체 label, 버튼) 안에 든 작은 부품(스위치 등) — 줄 전체가 44 이상이면 통과
export function measureA11y() {
  const vw = document.documentElement.clientWidth
  const vh = document.documentElement.clientHeight
  const skipped = { srOnly: 0, disabled: 0, inlineLink: 0, inBigTarget: 0 }
  const parse = (c) => {
    const m = /rgba?\(([^)]+)\)/.exec(c || '')
    if (!m) return null
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number)
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }
  }
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
    }
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
  }
  const ratio = (a, b) => {
    const x = lum(a)
    const y = lum(b)
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
  }
  const over = (top, under) => {
    const a = top.a
    return { r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 }
  }
  // 그라데이션 바탕은 정지점 색 가운데 글자와 대비가 가장 낮은 색으로 본다(학습 화면 하늘 바탕 = #CFE4FB 쪽)
  const gradStops = (img) => [...img.matchAll(/rgba?\([^)]+\)|#[0-9a-f]{6}\b/gi)].map((m) => {
    const s = m[0]
    if (s[0] === '#') return { r: parseInt(s.slice(1, 3), 16), g: parseInt(s.slice(3, 5), 16), b: parseInt(s.slice(5, 7), 16), a: 1 }
    return parse(s)
  }).filter(Boolean)
  /** 글자 뒤 바탕 후보들(가장 가까운 칠한 조상부터 섞어 올라감). 그라데이션이면 여러 개 */
  const backs = (el) => {
    const layers = []
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e)
      const img = cs.backgroundImage
      if (img && img !== 'none' && /gradient/.test(img)) {
        const st = gradStops(img).filter((c) => c.a > 0.5)
        if (st.length) {
          layers.push({ multi: st })
          break
        }
      }
      const c = parse(cs.backgroundColor)
      if (c && c.a > 0) {
        layers.push({ one: c })
        if (c.a >= 1) break
      }
    }
    let base = [{ r: 255, g: 255, b: 255, a: 1 }]
    for (let i = layers.length - 1; i >= 0; i--) {
      const L = layers[i]
      if (L.multi) base = L.multi.map((c) => (c.a < 1 ? over(c, base[0]) : c))
      else base = base.map((b) => over(L.one, b))
    }
    return base
  }
  const srOnly = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (e.classList.contains('sr-only')) return true
      const cs = getComputedStyle(e)
      if (cs.clip && cs.clip !== 'auto' && /rect\(0/.test(cs.clip)) return true
      if (cs.clipPath && /inset\(50%/.test(cs.clipPath)) return true
    }
    return false
  }
  const hiddenish = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const cs = getComputedStyle(e)
      if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) return true
      if (e.getAttribute('aria-hidden') === 'true') return true
    }
    return false
  }
  const disabledish = (el) => Boolean(el.closest('button:disabled, [aria-disabled="true"], fieldset:disabled, input:disabled'))
  const inView = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.left < vw && r.top < vh * 6
  const name = (el) => {
    const t = (el.getAttribute('aria-label') || el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 24)
    const cls = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).split(/\s+/).filter(Boolean)[0] || ''
    return `${el.tagName.toLowerCase()}${cls ? '.' + cls : ''}「${t}」`
  }

  // 1) 글자: 보이는 글자 마디의 부모 요소마다
  const small = []
  const lowContrast = []
  const seen = new Set()
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue.trim()) continue
    const el = n.parentElement
    if (!el || seen.has(el)) continue
    seen.add(el)
    if (/^(SCRIPT|STYLE|NOSCRIPT|TITLE|OPTION)$/.test(el.tagName)) continue
    const range = document.createRange()
    range.selectNodeContents(n)
    const r = range.getBoundingClientRect()
    if (!inView(r)) continue
    if (srOnly(el)) {
      skipped.srOnly++
      continue
    }
    if (hiddenish(el)) continue
    if (disabledish(el)) {
      skipped.disabled++
      continue
    }
    const cs = getComputedStyle(el)
    const fs = parseFloat(cs.fontSize)
    if (fs < 12.95) small.push(`${name(el)} ${fs.toFixed(1)}px`)
    const fg = parse(cs.color)
    if (!fg) continue
    const bgs = backs(el)
    // 조상의 opacity 를 글자 색 알파로 곱한다
    let op = 1
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) op *= Number(getComputedStyle(e).opacity)
    const worst = Math.min(...bgs.map((b) => ratio(over({ ...fg, a: fg.a * op }, b), b)))
    const bold = Number(cs.fontWeight) >= 700
    const need = fs >= 24 || (bold && fs >= 18.66) ? 3 : 4.5
    if (worst < need - 0.005) lowContrast.push(`${name(el)} ${worst.toFixed(2)}:1 (${cs.color} ${fs.toFixed(0)}px)`)
  }

  // 2) 누르는 곳
  const smallTap = []
  const targets = document.querySelectorAll('button, a[href], [role=button], [role=radio], [role=switch], [role=tab], [role=checkbox], input:not([type=hidden]), select, textarea, summary')
  for (const el of targets) {
    const r = el.getBoundingClientRect()
    if (!inView(r)) continue
    if (hiddenish(el)) continue
    if (srOnly(el)) {
      skipped.srOnly++
      continue
    }
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
      skipped.disabled++
      continue
    }
    if (r.width >= 43.5 && r.height >= 43.5) continue
    // 문장 속 링크(앞뒤에 글자가 있는 a)
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') {
      skipped.inlineLink++
      continue
    }
    // 더 큰 누르는 곳 안(줄 전체 label · 버튼)
    const big = el.parentElement?.closest('label, button, a[href], [role=button], [data-tap-row]')
    if (big) {
      const br = big.getBoundingClientRect()
      if (br.width >= 43.5 && br.height >= 43.5) {
        skipped.inBigTarget++
        continue
      }
    }
    smallTap.push(`${name(el)} ${Math.round(r.width)}×${Math.round(r.height)}`)
  }
  return { small, lowContrast, smallTap, skipped }
}
