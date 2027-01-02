// 바텀시트 점검: 실제 터치 흉내(CDP Input.dispatchTouchEvent)로 끌어 닫기, 제자리, 본문 스크롤, 버튼 누르기를 확인한다.
// 사용: VITE_MOCK=1 npx vite --port 5191 을 띄운 뒤 npm run gate:sheet (다른 주소는 SHEET_BASE). Playwright 는 ui.mjs 처럼 빌려 쓴다
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'

const { chromium } = createRequire(process.env.GATE_PLAYWRIGHT || join(homedir(), 'economic-site', 'package.json'))('playwright')
const BASE = process.env.SHEET_BASE || 'http://localhost:5191/'
const browser = await chromium.launch()
let failed = 0

async function run(name, fn, { height = 844, reducedMotion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height }, isMobile: true, hasTouch: true, reducedMotion, locale: 'ko-KR', serviceWorkers: 'block' })
  const page = await ctx.newPage()
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(String(e)))
  try {
    const cdp = await ctx.newCDPSession(page)
    await fn(page, touch(page, cdp))
    if (errors.length) throw new Error('콘솔 오류: ' + errors.join(' | '))
    console.log('통과', name)
  } catch (e) {
    failed++
    console.log('실패', name, '-', e.message.split('\n')[0])
  }
  await ctx.close()
}

/** 손가락 하나: from 에서 dy 만큼 steps 번에 끌고, hold ms 멈췄다가 뗀다 */
function touch(page, cdp) {
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points })
  return async ([x, y], dy, { steps = 10, gap = 16, hold = 150 } = {}) => {
    await send('touchStart', [{ x, y }])
    for (let i = 1; i <= steps; i++) {
      await page.waitForTimeout(gap)
      await send('touchMove', [{ x, y: y + (dy * i) / steps }])
    }
    if (hold) await page.waitForTimeout(hold)
    await send('touchEnd', [])
  }
}

const dialog = (p) => p.locator('[role=dialog]')
const grip = async (p) => {
  const b = await p.locator('.k-sheet-grip').boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
const center = async (l) => {
  const b = await l.boundingBox()
  return [b.x + b.width / 2, b.y + b.height / 2]
}
async function open(page, path, button) {
  await page.goto(BASE + '#' + path)
  await page.getByRole('button', { name: button }).first().click()
  await dialog(page).waitFor()
  await page.waitForTimeout(350) // 올라오는 움직임
}
const level = (p) => open(p, '/settings', /^레벨/)
const filter = (p) => open(p, '/words', '필터와 정렬')
const stays = async (p, why) => {
  await p.waitForTimeout(500)
  if (!(await dialog(p).count())) throw new Error(why + ': 시트가 닫힘')
}
const closed = (p, why) => dialog(p).waitFor({ state: 'detached', timeout: 2000 }).catch(() => { throw new Error(why + ': 안 닫힘') })
const moved = (p) => p.evaluate(() => {
  const t = getComputedStyle(document.querySelector('[role=dialog]')).transform
  return t === 'none' ? 0 : Math.round(new DOMMatrix(t).m42)
})

await run('닫기 버튼(44px, 이름 「닫기」)', async (p) => {
  await level(p)
  const x = dialog(p).getByRole('button', { name: '닫기', exact: true })
  const b = await x.boundingBox()
  if (b.width < 44 || b.height < 44) throw new Error(`크기 ${b.width}x${b.height}`)
  await x.tap()
  await closed(p, '닫기 버튼')
})
await run('바깥 누르기와 Esc', async (p) => {
  await level(p)
  await p.touchscreen.tap(195, 40)
  await closed(p, '바깥')
  await level(p)
  await p.keyboard.press('Escape')
  await closed(p, 'Esc')
})
await run('손잡이를 끄는 동안 따라 내려오고, 조금 끌다 놓으면 제자리', async (p, drag) => {
  await filter(p)
  const at = await grip(p)
  let mid = 0
  const done = drag(at, 60, { hold: 400 })
  await p.waitForTimeout(450)
  mid = await moved(p)
  await done
  if (mid < 40) throw new Error(`끄는 중 ${mid}px`)
  await stays(p, '60px')
  if (await moved(p)) throw new Error('제자리로 안 옴')
})
await run('4분의 1 넘게 끌어 닫기(움직임 있음: 잠깐 남았다가 닫힘)', async (p, drag) => {
  await filter(p)
  await drag(await grip(p), 220)
  if (!(await dialog(p).count())) throw new Error('내려가는 움직임 없이 바로 없어짐')
  await closed(p, '220px')
})
await run('움직임 줄이기: 애니메이션 없이 바로 닫힘', async (p, drag) => {
  await filter(p)
  await drag(await grip(p), 220)
  if (await dialog(p).count()) throw new Error('놓은 직후에도 남아 있음')
}, { reducedMotion: 'reduce' })
await run('빠르게 튕기면 짧아도 닫힘', async (p, drag) => {
  await filter(p)
  await drag(await grip(p), 100, { steps: 2, gap: 0, hold: 0 }) // 100px 는 높이의 4분의 1 아래라 빠르기로만 닫힌다
  await closed(p, '튕기기')
})
await run('머리 줄(제목)을 끌어 닫기', async (p, drag) => {
  await filter(p)
  await drag(await center(p.locator('.k-sheet-title')), 220)
  await closed(p, '제목')
})
await run('본문: 내려 읽는 중에는 스크롤만, 맨 위에서 당기면 닫힘', async (p, drag) => {
  await filter(p)
  const body = p.locator('.k-sheet-body')
  const max = await body.evaluate((e) => e.scrollHeight - e.clientHeight)
  if (max < 40) throw new Error(`본문이 안 넘침(${max})`)
  const at = await center(body)
  await drag(at, -150)
  await p.waitForTimeout(500)
  if ((await body.evaluate((e) => e.scrollTop)) < 20) throw new Error('본문이 안 스크롤됨')
  await body.evaluate((e) => (e.scrollTop = e.scrollHeight))
  await drag(at, 30)
  await stays(p, '내려 읽는 중')
  await body.evaluate((e) => (e.scrollTop = 0))
  await drag(at, 200)
  await closed(p, '맨 위에서 당기기')
}, { height: 500 })
await run('시트 안 버튼: 9px 흔들려도 눌림', async (p, drag) => {
  await level(p)
  await drag(await center(dialog(p).getByRole('radio', { name: 'C1' })), 9, { steps: 3 })
  await closed(p, '고르면 닫혀야 함')
  await p.getByRole('button', { name: /^레벨.*C1/ }).waitFor()
})
await run('시트 안 버튼에서 40px 끌면 눌리지 않고 제자리', async (p, drag) => {
  await level(p)
  const label = () => p.getByRole('button', { name: /^레벨/ }).first().innerText()
  const before = await label()
  await drag(await center(dialog(p).getByRole('radio', { name: 'C1' })), 40)
  await stays(p, '40px')
  if ((await label()) !== before) throw new Error('버튼이 눌림')
})

// 실제 손가락은 1~3px 씩 움직인다. 첫 움직임이 slop 안이라 브라우저가 손짓을 가져갈 틈이 있다
const slow = { steps: 100, gap: 0, hold: 150 }
const row = (p) => dialog(p).locator('.k-sheet-body button').first()
for (const [name, path, button] of [['설정 레벨', '/settings', /^레벨/], ['단어 필터', '/words', '필터와 정렬'], ['연습', '/today', /^연습$/]]) {
  for (const [from, at] of [['본문 버튼', async (p) => center(row(p))], ['손잡이', grip], ['본문 빈 자리', async (p) => {
    const b = await p.locator('.k-sheet-body').boundingBox()
    return [6, b.y + b.height / 2]
  }]]) {
    await run(`2px 씩 200px: ${name}, ${from}에서 닫힘`, async (p, drag) => {
      await open(p, path, button)
      await drag(await at(p), 200, slow)
      await closed(p, from)
    })
  }
}
await run('2px 씩 8px 흔들어도 버튼이 눌림', async (p, drag) => {
  await level(p)
  await drag(await center(dialog(p).getByRole('radio', { name: 'C1' })), 8, { steps: 4, gap: 0, hold: 0 })
  await closed(p, '고르면 닫혀야 함')
  await p.getByRole('button', { name: /^레벨.*C1/ }).waitFor()
})

// ───── 검토 뒤 더한 것: 시트 안의 창, 적던 글, 사파리의 pointercancel, 두 손가락 ─────
const inner = (p) => p.locator('dialog.report-dlg')
const memo = (p) => inner(p).getByLabel('메모')
async function report(p) {
  await open(p, '/word/w036', '더 보기')
  await dialog(p).getByRole('button', { name: '수정 요청' }).click()
  await memo(p).fill('뜻이 어색해요')
}
const innerStays = async (p, why) => {
  await p.waitForTimeout(500)
  if (!(await p.locator('.k-sheet').count())) throw new Error(why + ': 시트가 사라짐')
  if (!(await inner(p).evaluate((d) => d.open))) throw new Error(why + ': 창이 닫힘')
  if ((await memo(p).inputValue()) !== '뜻이 어색해요') throw new Error(why + ': 메모가 사라짐')
}
for (const [name, at] of [
  ['창 제목', (p) => center(inner(p).locator('h2'))],
  ['창 닫기', (p) => center(inner(p).getByRole('button', { name: '닫기' }))],
  ['창 바깥 배경', async () => [195, 40]],
]) {
  await run(`시트 안의 창: ${name}을 아래로 끌어도 그대로`, async (p, drag) => {
    await report(p)
    await drag(await at(p), 300)
    await innerStays(p, name)
  })
}
await run('시트 안의 창: Esc 는 창만 닫고 시트는 남음', async (p) => {
  await report(p)
  await p.keyboard.press('Escape')
  await p.waitForTimeout(400)
  if (await inner(p).evaluate((d) => d.open).catch(() => false)) throw new Error('창이 안 닫힘')
  if (!(await p.locator('.k-sheet').count())) throw new Error('시트까지 닫힘')
})
await run('시트 안의 창: 닫기와 바깥 누르기는 창만 닫음', async (p) => {
  await report(p)
  await inner(p).getByRole('button', { name: '닫기' }).tap()
  await p.waitForTimeout(300)
  if (!(await p.locator('.k-sheet').count())) throw new Error('닫기: 시트까지 닫힘')
  await dialog(p).getByRole('button', { name: '수정 요청' }).click()
  await p.touchscreen.tap(195, 40)
  await p.waitForTimeout(300)
  if (await inner(p).evaluate((d) => d.open)) throw new Error('바깥: 창이 안 닫힘')
  if (!(await p.locator('.k-sheet').count())) throw new Error('바깥: 시트까지 닫힘')
})

async function note(p, text) {
  await open(p, '/session', '더 보기')
  await dialog(p).getByRole('button', { name: '뜻 수정' }).click()
  if (text) await dialog(p).locator('input').fill(text)
}
const kept = async (p, why) => {
  await stays(p, why)
  if ((await dialog(p).locator('input').inputValue()) !== '메모') throw new Error(why + ': 메모가 사라짐')
  if (await moved(p)) throw new Error(why + ': 제자리로 안 옴')
}
await run('적던 글: 끌어도, 튕겨도, 바깥을 눌러도 남음', async (p, drag) => {
  await note(p, '메모')
  await drag(await grip(p), 250)
  await kept(p, '끌기')
  await drag(await grip(p), 100, { steps: 2, gap: 0, hold: 0 })
  await kept(p, '튕기기')
  await p.touchscreen.tap(195, 40)
  await kept(p, '바깥')
})
await run('적던 글: 닫기 단추와 Esc 로는 닫힘', async (p) => {
  await note(p, '메모')
  await dialog(p).locator('.k-sheet-close').tap()
  await closed(p, '닫기 단추')
  await note(p, '메모')
  await p.keyboard.press('Escape')
  await closed(p, 'Esc')
})
await run('빈 칸이면 평소처럼 끌어 닫힘', async (p, drag) => {
  await note(p, '')
  await drag(await grip(p), 250)
  await closed(p, '빈 칸')
})

// 아이폰 사파리: 첫 움직임에서 스크롤을 정해 버려 pointercancel 이 온다. 합성 신호로 흉내
const cancelled = (p, dy, { scroll = 0 } = {}) => p.evaluate(({ dy, scroll }) => {
  const body = document.querySelector('.k-sheet-body')
  body.scrollTop = scroll
  const el = body.querySelector('button')
  const r = el.getBoundingClientRect()
  const x = r.x + r.width / 2
  const y = r.y + r.height / 2
  const pointer = (type, cy) => el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, isPrimary: true, button: 0, pointerType: 'touch', clientX: x, clientY: cy }))
  const end = new Touch({ identifier: 7, target: el, clientX: x, clientY: y + dy })
  pointer('pointerdown', y)
  pointer('pointercancel', y)
  el.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [end] }))
}, { dy, scroll })
await run('pointercancel 뒤에도 맨 위에서 48px 넘게 당기면 닫힘', async (p) => {
  await filter(p)
  await cancelled(p, 30)
  await stays(p, '30px')
  await cancelled(p, 120)
  await closed(p, '120px')
})
await run('pointercancel: 내려 읽는 중이면 안 닫힘', async (p) => {
  await filter(p)
  await cancelled(p, 120, { scroll: 60 })
  await stays(p, '내려 읽는 중')
}, { height: 500 })

await run('손가락이 둘이면 끌기를 그만두고 제자리', async (p) => {
  await filter(p)
  const cdp = await p.context().newCDPSession(p)
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints })
  const [x, y] = await grip(p)
  const one = (dy) => ({ x, y: y + dy, id: 0 })
  const two = (dy) => ({ x: x + 60, y: y + 40 + dy, id: 1 })
  await send('touchStart', [one(0)])
  for (let d = 20; d <= 160; d += 20) await send('touchMove', [one(d)])
  await send('touchStart', [one(160), two(0)])
  for (let d = 180; d <= 260; d += 20) await send('touchMove', [one(d), two(d - 160)])
  await send('touchEnd', [])
  await stays(p, '두 손가락')
  if (await moved(p)) throw new Error('제자리로 안 옴')
})

await browser.close()
console.log(failed ? `실패 ${failed}` : '모두 통과')
process.exit(failed ? 1 : 0)
