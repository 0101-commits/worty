// 화면 게이트: 목업 자료(VITE_MOCK=1)로 빌드 → vite preview → 모든 경로를 390·1280, light·dark 로 연다.
// 검사: 가로 넘침 0 · 화면보다 넓은 요소 0 · 콘솔 오류 0 · body 바탕 흰색 #FFFFFF(다크 선호에서도) · 세션 카드 오른쪽 밀기 1번에 진행 수 증가 · 세션 끝까지.
// 사용: npm run gate   (Playwright 는 economic-site 에 설치된 것을 빌려 쓴다)
// 여러 작업 폴더(worktree)에서 같이 돌리면 GATE_PORT=4174 처럼 포트를 나눈다(같은 포트면 남의 미리보기를 검사하게 된다)
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { measureA11y } from './a11y.mjs'
import { measureButtons, measureCard } from './frame.mjs'

// 빌려 쓸 playwright 가 든 폴더의 package.json(기본: 홈 폴더의 economic-site, GATE_PLAYWRIGHT 로 바꾼다)
const { chromium } = createRequire(process.env.GATE_PLAYWRIGHT || join(homedir(), 'economic-site', 'package.json'))('playwright')
const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const OUT = 'dist-mock'
const SHOTS = join(ROOT, 'scripts/gates/shots')
const PORT = Number(process.env.GATE_PORT) || 4173
const BASE = `http://localhost:${PORT}/`
const VITE = join(ROOT, 'node_modules/vite/bin/vite.js')

const ROUTES = ['/onboarding', '/today', '/session', '/session?more=1', '/deck', '/practice?mode=cloze&scope=week&n=10', '/practice?mode=match&scope=week&n=10', '/practice?mode=meaning&scope=all&n=10', '/practice?mode=meaning_rev&scope=all&n=10', '/words', '/word/w004', '/stats', '/inbox', '/settings', '/setup', '/drill?scope=week&n=10', '/artikel', '/game?g=rail', '/game?g=listen', '/game?g=cars', '/changes', '/words?add=Ermittlung&url=https%3A%2F%2Fwww.dw.com%2Fde%2Fx', '/read', '/article/1', '/expressions',
  // v15: 영어 화면. 접두 en: = 기기 언어를 영어로, en0: = 영어 단어 0개(첫 사용 빈 화면). 언어는 localStorage 라 gate 가 설정하고 다시 불러온다. 꼭 맨 뒤(다시 불러오면 목업 상태가 처음으로 돌아감)
  'en:/today', 'en0:/today', 'en:/words', 'en:/session', 'en:/practice?mode=meaning&scope=all&n=10', 'en:/read', 'en:/expressions', 'en:/stats', 'en:/settings', 'en:/word/e005',
  // 12-08: 이 기기 알림 꺼짐 배너(알림 받기, 닫기)와 처음 묻는 시트(알림 받기, 나중에). 목업은 알림을 안 그리므로 localStorage 'worty.mock.push' 로 띄운다
  'push:/today', 'pushdenied:/today', 'pushsheet:/today']
const VIEWPORTS = [
  { name: '390', width: 390, height: 844 },
  { name: '1280', width: 1280, height: 800 },
]
const SCHEMES = ['light', 'dark']

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const failures = []
const fail = (msg) => failures.push(msg)
// 읽기 쉬움 기준 3개(판 4 과제 6). GATE_A11Y=report 면 실패로 치지 않고 목록만 낸다
const A11Y_MODE = process.env.GATE_A11Y === 'report' ? 'report' : 'fail'
const a11yRows = []
const a11ySkip = { srOnly: 0, disabled: 0, inlineLink: 0, inBigTarget: 0 }
async function checkA11y(page, tag) {
  const r = await page.evaluate(measureA11y)
  for (const k of Object.keys(a11ySkip)) a11ySkip[k] += r.skipped[k]
  const probs = []
  if (r.small.length) probs.push('13px 미만 ' + r.small.length + ': ' + r.small.slice(0, 8).join(' | '))
  if (r.lowContrast.length) probs.push('대비 부족 ' + r.lowContrast.length + ': ' + r.lowContrast.slice(0, 8).join(' | '))
  if (r.smallTap.length) probs.push('44 미만 ' + r.smallTap.length + ': ' + r.smallTap.slice(0, 8).join(' | '))
  a11yRows.push({ tag, small: r.small.length, low: r.lowContrast.length, tap: r.smallTap.length })
  if (!probs.length) return
  if (A11Y_MODE === 'fail') probs.forEach((x) => fail(tag + ': ' + x))
  else probs.forEach((x) => console.log('  [읽기 쉬움] ' + tag + ': ' + x))
}

/**
 * 세션 한 단계를 알맞게 조작한다: 소개 → 다음 · 뒤집기 → O(→ 키) · 고르기·관사 → 첫 보기 · 쓰기 → 틀린 답 · 짝 → 차례로 맞춤.
 * 단계 꼴마다 첫 화면을 찍는다. 조작한 단계 꼴(없으면 null)을 돌려준다
 */
async function playStep(page, seen, shot, frames) {
  const main = page.locator('main[data-step]')
  if (!(await main.count())) return null
  const kind = await main.getAttribute('data-step')
  const snap = async (name) => {
    if (shot.has(name)) return
    shot.add(name)
    await page.screenshot({ path: join(SHOTS, `session-${name}-390.png`), fullPage: true })
    await checkA11y(page, '세션 ' + name)
  }
  // 세 번 이상 잊은 단어는 소개 카드 대신 「다르게 외우기」
  if (await page.getByTestId('hard-intro').count()) {
    seen.add('hard')
    await snap('hard')
    await page.locator('.ss-bar').getByRole('button', { name: '다음' }).click()
    await sleep(150)
    return 'hard'
  }
  if (await page.getByTestId('intro').count()) {
    seen.add('intro')
    if (frames) frames.push(await page.evaluate(measureCard))
    await snap('intro')
    await page.locator('.ss-bar').getByRole('button', { name: '다음' }).click()
    await sleep(150)
    return 'intro'
  }
  seen.add(kind)
  await snap(kind)
  // 오늘 몫 끝의 저장한 표현(v11 4단계): 「표현 보기」 → O
  if (kind === 'expr') {
    await page.locator('.ss-bar').getByRole('button', { name: '표현 보기' }).click()
    await sleep(120)
    await page.getByRole('button', { name: '맞힘' }).click()
    await sleep(200)
    return kind
  }
  if (kind === 'flip') {
    if (frames) {
      // 앞면 → 탭으로 뒤집어 뒷면도 잰다(카드 틀과 그림 칸은 앞뒤가 같아야 한다)
      frames.push(await page.evaluate(measureCard))
      await page.getByTestId('deck-top').click({ position: { x: 60, y: 30 } })
      await sleep(250)
      frames.push(await page.evaluate(measureCard))
    }
    await page.keyboard.press('ArrowRight')
    await sleep(450)
    return kind
  }
  if (kind === 'match') {
    const leftN = await page.locator('.pmatch-col').first().locator('.popt').count()
    for (let a = 0; a < leftN; a++) {
      const left = page.locator('.pmatch-col').first().locator('.popt:not(:disabled)').first()
      const rights = page.locator('.pmatch-col').nth(1).locator('.popt:not(:disabled)')
      const rn = await rights.count()
      for (let b = 0; b < rn; b++) {
        await left.click()
        await rights.nth(b).click()
        await sleep(120)
        if (await page.locator('.pmatch .popt.ng').count()) {
          await sleep(750)
          continue
        }
        break
      }
    }
  } else if (kind === 'write') {
    await page.getByLabel('독일어 입력').fill('xyz')
    await page.getByRole('button', { name: '확인' }).click()
  } else if (kind === 'artikel') {
    await page.locator('.q-art-btn:not(:disabled)').first().click()
  } else {
    await page.locator('.popt:not(:disabled)').first().click()
  }
  await sleep(120)
  await snap(kind + '-a')
  await page.locator('.q-next').getByRole('button', { name: '다음' }).click()
  await sleep(150)
  return kind
}

/**
 * 12-08 카드 틀: 뒤집기(앞뒤) · 소개 카드가 모두 같은 바깥 상자와 같은 그림 칸(4:3)인지, 글이 잘린 채 남지 않았는지.
 * 전에는 그림 칸이 글 길이에 따라 줄어 비율이 1.1~2.5 로 흔들리고, 소개 카드는 내용 높이를 따라 장마다 크기가 달랐다
 */
function checkFrames(frames, name, table) {
  const list = frames.filter(Boolean)
  const key = (f) => `${f.card.w}x${f.card.h} 그림 ${f.pic?.w}x${f.pic?.h}`
  const kinds = [...new Set(list.map(key))]
  const ratioBad = list.filter((f) => !f.pic || Math.abs(f.pic.w / f.pic.h - 4 / 3) > 0.02).map((f) => `${f.word} ${f.pic?.w}x${f.pic?.h}`)
  const clipped = list.filter((f) => f.clipped).map((f) => f.word + (f.back ? '(뒤)' : ''))
  const intro = list.filter((f) => f.intro).length
  const back = list.filter((f) => f.back && !f.intro).length
  const ok = list.length >= 6 && intro > 0 && back > 0 && kinds.length === 1 && !ratioBad.length && !clipped.length
  if (!ok) fail(`${name}: 잰 카드 ${list.length}(소개 ${intro}, 뒷면 ${back}) · 틀 ${kinds.length}종 ${kinds.slice(0, 4).join(' / ')} · 4:3 아님 ${ratioBad.slice(0, 4).join(', ')} · 잘림 ${clipped.slice(0, 4).join(', ')}`)
  table.push({ route: name, vp: name.split(' ').pop(), light: ok ? 'ok' : 'FAIL', dark: '-', sw: `${list.length}장 · ${kinds.join(' / ')} · 글 줄임 3단계 ${list.filter((f) => f.fit === 3).length}장` })
}

// 1) 목업 빌드(환경 변수는 셸 문법 대신 env 로 넘긴다)
console.log('· 목업 빌드 → ' + OUT)
const built = spawnSync(process.execPath, [VITE, 'build', '--outDir', OUT, '--emptyOutDir', '--logLevel', 'warn'], {
  cwd: ROOT,
  env: { ...process.env, VITE_MOCK: '1' },
  stdio: 'inherit',
})
if (built.status !== 0) {
  console.error('목업 빌드 실패')
  process.exit(1)
}

// 2) 미리보기 서버
const server = spawn(process.execPath, [VITE, 'preview', '--outDir', OUT, '--port', String(PORT), '--strictPort'], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe'],
})
let serverLog = ''
let serverExit = null
server.stdout.on('data', (d) => (serverLog += d))
server.stderr.on('data', (d) => (serverLog += d))
server.on('exit', (code) => (serverExit = code))

let browser
const table = []
try {
  for (let i = 0; ; i++) {
    // 포트가 이미 쓰이면 우리 서버는 --strictPort 로 바로 끝난다 → 남의 서버를 검사하지 않게 멈춘다
    if (serverExit !== null) throw new Error(`미리보기 서버가 끝남(포트 ${PORT} 사용 중? GATE_PORT 로 바꾸기)\n` + serverLog)
    try {
      // 우리 서버가 주소를 알린 뒤에만 응답을 믿는다
      if (serverLog.replace(/\x1b\[[0-9;]*m/g, '').includes(`:${PORT}/`) && (await fetch(BASE)).ok) break
    } catch {
      /* 아직 안 뜸 */
    }
    if (i > 100) throw new Error('미리보기 서버가 뜨지 않음\n' + serverLog)
    await sleep(100)
  }
  rmSync(SHOTS, { recursive: true, force: true })
  mkdirSync(SHOTS, { recursive: true })
  // GATE_CHROME = 브라우저 실행 파일(빌려 쓰는 playwright 판과 받은 브라우저 판이 어긋날 때)
  browser = await chromium.launch(process.env.GATE_CHROME ? { executablePath: process.env.GATE_CHROME } : {})

  for (const vp of VIEWPORTS) {
    for (const scheme of SCHEMES) {
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, colorScheme: scheme, locale: 'ko-KR' })
      const page = await ctx.newPage()
      let errors = []
      page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
      page.on('pageerror', (e) => errors.push(String(e)))

      for (const route of ROUTES) {
        errors = []
        const langSpec = /^(en0?):(.+)$/.exec(route)
        const pushSpec = /^(push|pushdenied|pushsheet):(.+)$/.exec(route)
        if (pushSpec) {
          await page.goto(BASE, { waitUntil: 'networkidle' })
          await page.evaluate((k) => localStorage.setItem('worty.mock.push', k === 'push' ? 'banner' : k === 'pushdenied' ? 'denied' : 'sheet'), pushSpec[1])
          await page.reload({ waitUntil: 'networkidle' })
        }
        if (langSpec) {
          await page.goto(BASE, { waitUntil: 'networkidle' })
          await page.evaluate((k) => {
            localStorage.setItem('worty.lang', 'en')
            if (k === 'en0') localStorage.setItem('worty.mock.en0', '1')
          }, langSpec[1])
          await page.reload({ waitUntil: 'networkidle' })
        }
        await page.goto(BASE + '#' + (langSpec ? langSpec[2] : pushSpec ? pushSpec[2] : route), { waitUntil: 'networkidle' })
        await page.waitForSelector('main.page')
        await sleep(1000) // 목업 지연 120ms + 숫자 굴림 0.8s
        const m = await page.evaluate(() => {
          const de = document.documentElement
          const vw = de.clientWidth
          const wide = []
          for (const el of document.body.querySelectorAll('*')) {
            const r = el.getBoundingClientRect()
            if (r.width === 0 || r.height === 0) continue
            if (el.parentElement?.closest('[data-hscroll]')) continue // 가로 스크롤 줄 안(줄 자체는 검사한다)
            if (r.width > vw + 0.5 || r.right > vw + 0.5 || r.left < -0.5) {
              wide.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 40)} ${Math.round(r.left)}..${Math.round(r.right)}`)
            }
          }
          // iOS 는 16px 미만 입력칸에서 확대한다 · 보르티 그림이 실제로 그려졌는지
          const smallInputs = [...document.querySelectorAll('input, textarea, select')]
            .filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16)
            .map((el) => `${el.tagName.toLowerCase()}[${el.getAttribute('aria-label') ?? el.type}] ${getComputedStyle(el).fontSize}`)
          const brokenEmoji = [...document.querySelectorAll('img.emoji')].filter((i) => !i.complete || i.naturalWidth === 0).map((i) => i.getAttribute('src'))
          return {
            sw: de.scrollWidth,
            cw: de.clientWidth,
            wide: wide.slice(0, 5),
            bg: getComputedStyle(document.body).backgroundColor,
            smallInputs,
            brokenEmoji,
            emoji: document.querySelectorAll('img.emoji').length,
          }
        })
        const tag = `${route} @${vp.name} ${scheme}`
        const problems = []
        if (m.sw > m.cw) problems.push(`가로 넘침 ${m.sw}>${m.cw}`)
        if (m.wide.length) problems.push('넓은 요소 ' + m.wide.join(' | '))
        if (m.bg !== 'rgb(255, 255, 255)') problems.push('body 바탕 ' + m.bg) // M1: 연회색 바탕(#FFFFFF), 다크 선호에서도 같은 밝은 바탕
        if (errors.length) problems.push('콘솔 오류 ' + errors.join(' | '))
        if (m.smallInputs.length) problems.push('16px 미만 입력칸 ' + m.smallInputs.join(' | '))
        if (m.brokenEmoji.length) problems.push('안 그려진 이모티콘 ' + m.brokenEmoji.join(' | '))
        // 12-08: 나란한 단추는 크기가 같아야 한다(알림 받기 · 닫기가 달랐다)
        const btnBad = await page.evaluate(measureButtons)
        if (btnBad.length) problems.push('나란한 단추 크기 다름 ' + btnBad.slice(0, 6).join(' | '))
        if (pushSpec) {
          // 배너는 「알림 받기」 + 「닫기」 두 단추(막힘이면 닫기 하나), 시트는 「알림 받기」 + 「나중에」
          const want = { push: ['.push-banner', 2], pushdenied: ['.push-banner', 1], pushsheet: ['.push-ask', 2] }[pushSpec[1]]
          const n = await page.locator(want[0] + ' .k-btn').count()
          if (n !== want[1]) problems.push(`알림 묻기 단추 ${n}개(기대 ${want[1]})`)
        }
        if (langSpec) {
          // 영어 화면 내용 검사: 언어 고르기에서 영어가 골라져 있고, 독일어 전용(관사 색 · 오늘의 기사)이 없다
          const en = await page.evaluate(() => ({
            // D2: 언어 고르기는 큰 제목 ▾(data-lang-title) — 시트가 닫혀 있으면 radio 가 없다
            on: [...document.querySelectorAll('[role=radio][aria-checked=true], [data-lang-title]')].map((e) => e.textContent).join('|'),
            art: document.querySelectorAll('.td-article, .fc-art, .art.der, .art.die, .art.das').length,
            empty: document.querySelector('.empty h2')?.textContent ?? '',
            emptyP: document.querySelector('.empty p')?.textContent ?? '',
            body: document.body.innerText,
          }))
          if (/today|words/.test(route) && !en.on.includes('영어')) problems.push('언어 고르기가 영어가 아님: ' + en.on)
          if (en.art) problems.push('영어 화면에 독일어 전용 요소 ' + en.art)
          if (route.startsWith('en0:') && (en.empty !== '영어 단어가 아직 없어요' || en.emptyP !== '직접 추가한 단어만 공부해요')) problems.push('빈 화면 문구: ' + en.empty + ' / ' + en.emptyP)
          if (route === 'en:/today' && !/thorough|reluctant|deadline|outcome/.test(en.body) && !/\d+분/.test(en.body)) problems.push('영어 오늘 몫이 안 보임')
          if (route === 'en:/words' && !/thorough/.test(en.body)) problems.push('영어 단어 목록에 견본 단어가 없음')
          if (/독일어/.test(en.body.replace(/독일어/, '')) && /words/.test(route)) problems.push('영어 단어 화면에 「독일어」 문구가 남음')
        }
        problems.forEach((p) => fail(`${tag}: ${p}`))
        if (vp.name === '390' && scheme === 'light') await checkA11y(page, route)
        await page.screenshot({ path: join(SHOTS, `${(langSpec || pushSpec ? route : route.slice(1)).replace(/\W+/g, '_')}-${vp.name}-${scheme}.png`), fullPage: true })
        let row = table.find((t) => t.route === route && t.vp === vp.name)
        if (!row) table.push((row = { route, vp: vp.name, light: '', dark: '', sw: '' }))
        row[scheme] = problems.length ? 'FAIL' : 'ok'
        row.sw = `${m.sw}/${m.cw}` + (m.emoji ? ` · 보르티 ${m.emoji}` : '')
        if (langSpec || pushSpec) {
          await page.evaluate(() => {
            localStorage.removeItem('worty.lang')
            localStorage.removeItem('worty.mock.en0')
            localStorage.removeItem('worty.mock.push')
          })
          await page.reload({ waitUntil: 'networkidle' })
        }
      }

      // 판 4 J1: 네 탭(오늘, 읽기, 단어, 기록) 위 막대 언어 토글 — 누르면 바로 바뀌고(시트 없음) 기기에 저장된다
      if (vp.name === '390' && scheme === 'light') {
        errors = []
        const got = []
        for (const r of ['/today', '/read', '/words', '/stats']) {
          await page.goto(BASE + '#' + r, { waitUntil: 'networkidle' })
          await page.waitForSelector('[data-lang-toggle]')
          await page.locator('[data-lang-toggle]').getByRole('radio', { name: '영어' }).click()
          await sleep(400)
          const on = await page.locator('[data-lang-toggle] [aria-checked="true"]').textContent()
          const saved = await page.evaluate(() => localStorage.getItem('worty.lang'))
          const sheet = await page.locator('[aria-modal="true"]').count()
          const box = await page.locator('[data-lang-toggle] button').first().boundingBox()
          got.push(`${r} ${on}/${saved}/${sheet}/${Math.round(box?.height ?? 0)}`)
          await page.locator('[data-lang-toggle]').getByRole('radio', { name: '독일어' }).click()
          await sleep(200)
        }
        await page.evaluate(() => localStorage.removeItem('worty.lang'))
        const tok = got.every((g) => / 영어\/en\/0\/44$/.test(g)) && errors.length === 0
        if (!tok) fail(`언어 토글: ${got.join(' · ')}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '네 탭 언어 토글', vp: '390', light: tok ? 'ok' : 'FAIL', dark: '-', sw: got.join(' · ') })
      }

      // 판 4 과제 10, 11: 단어 추가 전체 화면(활용형 → 기본형, 문법 줄)과 활용형 검색(「nahm의 기본형」)
      if (vp.name === '390' && scheme === 'light') {
        errors = []
        await page.goto(BASE + '#/words', { waitUntil: 'networkidle' })
        await page.getByRole('button', { name: '단어 추가' }).click()
        await page.waitForSelector('.aw-page')
        const pg = await page.locator('.aw-page').boundingBox()
        await page.getByLabel('추가할 단어').fill('nahm')
        const base = await page.locator('[data-aw-base]').filter({ hasText: 'zunehmen' }).waitFor({ timeout: 3000 }).then(() => true, () => false)
        const baseText = (await page.locator('[data-aw-base]').textContent().catch(() => '')) ?? ''
        await checkA11y(page, '단어 추가')
        await page.screenshot({ path: join(SHOTS, 'addword-390.png'), fullPage: false })
        await page.getByLabel('닫기').click()
        await page.getByLabel('단어 검색').fill('nahm')
        const hit = await page.locator('.wd-hit').filter({ hasText: 'nahm' }).waitFor({ timeout: 3000 }).then(() => true, () => false)
        await page.screenshot({ path: join(SHOTS, 'words-formhit-390.png'), fullPage: false })
        const full = Math.round(pg?.height ?? 0) === 844 || Math.round(pg?.height ?? 0) >= 800
        const aok = full && base && /nahm의 기본형/.test(baseText) && /nimmt zu, nahm zu, hat zugenommen/.test(baseText) && hit && errors.length === 0
        if (!aok) fail(`단어 추가: 전체 화면 ${full} · 기본형 ${base} (${baseText.slice(0, 80)}) · 검색 표시 ${hit}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '단어 추가, 활용형 검색', vp: '390', light: aok ? 'ok' : 'FAIL', dark: '-', sw: `${Math.round(pg?.height ?? 0)}px · ${base ? '기본형' : '-'} · ${hit ? 'nahm의 기본형' : '-'}` })
      }

      // 연결 설정: QR 이 그려지고, 웹후크를 붙여 넣고 저장하면 토스트 + 「연결됨」
      if (vp.name === '390' && scheme === 'light') {
        errors = []
        await page.goto(BASE + '#/setup', { waitUntil: 'networkidle' })
        await page.getByLabel('디스코드 웹후크 주소').fill('https://discord.com/api/webhooks/123/abc-DEF')
        await page.getByRole('button', { name: '저장하고 테스트 알림 보내기' }).click()
        const toasted = await page.getByText('디스코드로 테스트 알림을 보냈어요').waitFor({ timeout: 3000 }).then(() => true, () => false)
        await sleep(300)
        const linked = await page.getByText('연결됨', { exact: true }).count()
        await page.getByRole('button', { name: 'QR 띄우기' }).click().catch(() => undefined) // v14 E1: QR 은 누르면 뜬다
        await sleep(400)
        const qr = await page.locator('svg.qr path').count()
        await page.screenshot({ path: join(SHOTS, 'setup-saved-390.png'), fullPage: true })
        const wok = toasted && linked === 1 && qr === 1 && errors.length === 0
        if (!wok) fail(`연결 설정: 토스트 ${toasted} · 연결됨 ${linked} · QR ${qr}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '웹후크 저장', vp: '390', light: wok ? 'ok' : 'FAIL', dark: '-', sw: toasted ? '토스트 · 연결됨' : '실패' })

        // 온보딩 O2 도 같은 웹후크 부품
        await page.goto(BASE + '#/onboarding', { waitUntil: 'networkidle' })
        await page.reload({ waitUntil: 'networkidle' }) // 해시만 바뀌면 문서가 그대로라 목업이 방금 저장한 웹후크를 기억한다
        await page.getByRole('button', { name: '다음' }).click()
        await page.getByLabel('디스코드 웹후크 주소').waitFor({ timeout: 3000 }).catch(() => undefined)
        const o2 = await page.getByLabel('디스코드 웹후크 주소').count()
        const o2sw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        await page.screenshot({ path: join(SHOTS, 'onboarding-o2-390.png'), fullPage: true })
        const ook = o2 === 1 && o2sw <= 0 && errors.length === 0
        if (!ook) fail(`온보딩 O2: 웹후크 칸 ${o2} · 넘침 ${o2sw}`)
        table.push({ route: '온보딩 O2', vp: '390', light: ook ? 'ok' : 'FAIL', dark: '-', sw: o2 ? '웹후크 칸 있음' : '없음' })
      }

      // 단어(v11): 꼬리표 4개 · 레벨 시트에서 C1 · 검색(ae = ä, 앞 관사 무시) · 자주 틀림 바로가기 · 「N개 연습」
      // D2: 거르기 · 정렬 · 바로가기는 위 ⋯(「거르기와 정렬」) 바텀시트 안 — 먼저 시트를 연다
      if (vp.name === '390' && scheme === 'light') {
        errors = []
        const openMenu = async () => {
          await page.getByRole('button', { name: '필터와 정렬' }).click()
          await page.waitForSelector('[aria-modal="true"] .wd-tags')
        }
        await page.goto(BASE + '#/words', { waitUntil: 'networkidle' })
        await page.reload({ waitUntil: 'networkidle' })
        await page.waitForSelector('.wd-row')
        const all = await page.locator('.wd-row').count()
        await openMenu()
        const tags = await page.locator('.wd-tags').evaluate((el) => ({ n: el.children.length, sw: el.scrollWidth, cw: el.clientWidth }))
        await page.screenshot({ path: join(SHOTS, 'words-menu-390.png') })
        await page.locator('.wd-tags button').nth(1).click()
        await page.getByRole('radio', { name: 'C1' }).click()
        await page.waitForFunction((n) => !document.querySelector('.wd-list[aria-busy]') && document.querySelectorAll('.wd-row').length > 0 && document.querySelectorAll('.wd-row').length < n, all, { timeout: 3000 }).catch(() => undefined)
        const c1 = await page.locator('.wd-row').count()
        await openMenu()
        await page.locator('.wd-tags button').nth(1).click()
        await page.getByRole('radio', { name: '전체' }).click()
        await page.getByLabel('단어 검색').fill('die gebaeude')
        await page.waitForFunction(() => !document.querySelector('.wd-list[aria-busy]') && document.querySelectorAll('.wd-row').length === 1, null, { timeout: 3000 }).catch(() => undefined)
        const found = await page.locator('.wd-row').allTextContents()
        await page.getByLabel('단어 검색').fill('')
        await openMenu()
        await page.getByRole('button', { name: /^자주 틀림/ }).click()
        await page.waitForFunction((n) => !document.querySelector('.wd-list[aria-busy]') && document.querySelectorAll('.wd-row').length > 0 && document.querySelectorAll('.wd-row').length < n, all, { timeout: 3000 }).catch(() => undefined)
        const weak = await page.locator('.wd-row').count()
        const cta = await page.getByRole('button', { name: /개 연습$/ }).count()
        const psw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        await page.screenshot({ path: join(SHOTS, 'words-filter-390.png'), fullPage: true })
        const cok = tags.n === 4 && c1 > 0 && c1 < all && found.length === 1 && /Gebäude/.test(found[0]) && weak > 0 && weak < all && cta === 1 && psw <= 0 && errors.length === 0
        if (!cok) fail(`단어 거르기: 꼬리표 ${tags.n} · 전체 ${all} · C1 ${c1} · 검색 ${found.join('|')} · 자주 틀림 ${weak} · 연습 버튼 ${cta} · 넘침 ${psw}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '단어 거르기', vp: '390', light: cok ? 'ok' : 'FAIL', dark: '-', sw: `꼬리표 ${tags.n} · 전체 ${all} → C1 ${c1} · 자주 틀림 ${weak}` })
      }

      // 세션(기획 v11 2단계): 390 · light. 첫 단계 = 카드 뒤집기 → 오른쪽으로 한 번 밀면 진행 수 +1
      if (vp.name === '390' && scheme === 'light') {
        errors = []
        await page.goto(BASE + '#/session', { waitUntil: 'networkidle' })
        await page.reload({ waitUntil: 'networkidle' }) // 목업 상태(채점)를 처음으로
        const progress = page.getByTestId('progress')
        await page.waitForSelector('main[data-step="flip"]')
        const before = (await progress.getAttribute('data-pos'))
        await page.screenshot({ path: join(SHOTS, 'session-flip-390.png'), fullPage: true })
        const box = await page.getByTestId('deck-top').boundingBox()
        const cx = box.x + box.width / 2
        const cy = box.y + box.height / 2
        await page.mouse.move(cx, cy)
        await page.mouse.down()
        for (let i = 1; i <= 12; i++) {
          await page.mouse.move(cx + i * 18, cy + i, { steps: 1 })
          await sleep(16)
        }
        await page.screenshot({ path: join(SHOTS, 'session-swiping-390.png') })
        await page.mouse.up()
        await sleep(700)
        const after = (await progress.getAttribute('data-pos'))
        const n = (s) => Number(s) // data-pos(v13 U2: 보이는 글은 「남은 N」)
        // 다음 카드가 기울거나 밀린 채 남으면 안 된다(이전 카드의 이동값이 새는 결함)
        const tilt = (await page.getByTestId('deck-top').count()) ? await page.getByTestId('deck-top').evaluate((el) => getComputedStyle(el).transform) : 'none'
        const flat = tilt === 'none' || /^matrix\(1, 0, 0, 1, 0, 0\)$/.test(tilt)
        const ok = n(after) === n(before) + 1 && flat && errors.length === 0
        if (!ok) fail(`세션 밀기: 진행 수 ${before} → ${after} · 다음 카드 transform ${tilt}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '세션 밀기 →', vp: '390', light: ok ? 'ok' : 'FAIL', dark: '-', sw: `${before} → ${after}` })

        // 키보드: Z 되돌리기 → → O, 탭 = 뒤집기(뜻 · X O 막대)
        await page.keyboard.press('z')
        await sleep(150)
        const undone = (await progress.getAttribute('data-pos'))
        await page.keyboard.press('ArrowRight')
        await sleep(600)
        const keyed = (await progress.getAttribute('data-pos'))
        await page.getByTestId('deck-top').click()
        await sleep(300)
        const flipped = await page.getByTestId('deck-top').locator('.fc-mean').count()
        const ox = await page.getByRole('button', { name: '알아요' }).count() // 판 4 과제 20: 넘겨 보기 단추 = 다시 / 알아요
        await page.screenshot({ path: join(SHOTS, 'session-back-390.png'), fullPage: true })
        const kok = undone === before && n(keyed) === n(before) + 1 && flipped === 1 && ox === 1 && errors.length === 0
        if (!kok) fail(`세션 키보드·탭: Z → ${undone}, → → ${keyed}, 뒤집힘 ${flipped}, O 버튼 ${ox}`)
        table.push({ route: '세션 Z · → · 탭', vp: '390', light: kok ? 'ok' : 'FAIL', dark: '-', sw: `${undone} → ${keyed} · 뒤 ${flipped} · O ${ox}` })

        // ⋯ 메뉴(바텀시트)가 열려 있으면 화살표·스페이스가 뒤 카드를 채점·뒤집지 않는다 · 넘기기 = 채점 없이 다음
        await page.getByRole('button', { name: '더 보기' }).click()
        await sleep(200)
        const beforeMenu = (await progress.getAttribute('data-pos'))
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press(' ')
        await sleep(600)
        const afterMenu = (await progress.getAttribute('data-pos'))
        const sheetOpen = await page.locator('[aria-modal="true"]').count()
        const items = await page.locator('[aria-modal="true"] .ss-menu button').allTextContents()
        await page.screenshot({ path: join(SHOTS, 'session-menu-390.png') })
        await page.getByRole('button', { name: '넘기기' }).click()
        await sleep(300)
        const skipped = (await progress.getAttribute('data-pos'))
        const closed = (await page.locator('[aria-modal="true"]').count()) === 0
        const menuOk = afterMenu === beforeMenu && sheetOpen === 1 && items.join(',') === '그림 이상,뜻 수정,넘기기' && n(skipped) === n(beforeMenu) + 1 && closed && errors.length === 0
        if (!menuOk) fail(`세션 ⋯ 메뉴: 진행 ${beforeMenu} → ${afterMenu} · 시트 ${sheetOpen} · 항목 ${items.join(',')} · 넘기기 → ${skipped} · 닫힘 ${closed}`)
        table.push({ route: '세션 ⋯ 메뉴 · 넘기기', vp: '390', light: menuOk ? 'ok' : 'FAIL', dark: '-', sw: `${beforeMenu} → ${afterMenu} · 넘기기 → ${skipped}` })

        // 끝까지: 단계마다 알맞은 조작 → 「오늘 몫 끝」(O · X · +10개 · 기록)
        const seen = new Set()
        const shot = new Set()
        const frames = []
        for (let i = 0; i < 150 && !(await page.getByText('오늘 카드 끝').count()); i++) {
          if (!(await playStep(page, seen, shot, frames))) await sleep(200)
        }
        checkFrames(frames, '세션 카드 틀 390x844', table)
        await sleep(300)
        const done = await page.getByText('오늘 카드 끝').count()
        const oxLine = await page.locator('.ss-result').count() // 새 디자인: 「알아요 n, 다시 n, 본 단어 n개」 한 줄(큰 숫자 상자 없음)
        const more = await page.getByRole('button', { name: '배운 단어 10개 더' }).count()
        const rec = await page.getByRole('link', { name: /그림책/ }).count()
        const dsw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        await page.screenshot({ path: join(SHOTS, 'session-done-390.png'), fullPage: true })
        const need = ['flip', 'meaning', 'cloze', 'artikel']
        const dok = done === 1 && oxLine === 1 && more === 1 && rec === 1 && dsw <= 0 && need.every((k) => seen.has(k)) && errors.length === 0
        if (!dok) fail(`세션 끝까지: 끝 ${done} · O/X ${oxLine} · +10개 ${more} · 기록 ${rec} · 넘침 ${dsw} · 단계 ${[...seen].join(',')}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '세션 끝까지', vp: '390', light: dok ? 'ok' : 'FAIL', dark: '-', sw: `단계 ${[...seen].join(' ')}` })

        // +10개: 배운 단어로 퀴즈만(뒤집기 · 관사 없음) → 「연습 끝」
        errors = []
        await page.getByRole('button', { name: '배운 단어 10개 더' }).click()
        await page.waitForSelector('main[data-step]')
        const moreSeen = new Set()
        for (let i = 0; i < 80 && !(await page.getByText('연습 끝').count()); i++) {
          if (!(await playStep(page, moreSeen, shot))) await sleep(200)
        }
        await sleep(300)
        const moreDone = await page.getByText('연습 끝').count()
        await page.screenshot({ path: join(SHOTS, 'session-more-done-390.png'), fullPage: true })
        const pok10 = moreDone === 1 && moreSeen.size > 0 && !moreSeen.has('flip') && !moreSeen.has('artikel') && page.url().includes('more=1') && errors.length === 0
        if (!pok10) fail(`+10개: 끝 ${moreDone} · 단계 ${[...moreSeen].join(',')}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '+10개', vp: '390', light: pok10 ? 'ok' : 'FAIL', dark: '-', sw: `단계 ${[...moreSeen].join(' ')}` })

        // 오늘 → 연습 › 바텀시트 → 빈칸 → 시작 → 퀴즈 … → 결과
        errors = []
        await page.goto(BASE + '#/today', { waitUntil: 'networkidle' })
        await page.getByRole('button', { name: /^골라서 연습/ }).click()
        await sleep(300)
        const pSheet = await page.locator('[aria-modal="true"]').count()
        const modes = await page.locator('[aria-modal="true"] .td-mode b').allTextContents()
        await page.screenshot({ path: join(SHOTS, 'today-sheet-390.png') })
        await page.locator('[aria-modal="true"] .td-mode', { hasText: '빈칸' }).click()
        await sleep(200)
        await page.locator('[aria-modal="true"]').getByRole('button', { name: '시작' }).click()
        await page.waitForSelector('.pcard')
        await sleep(400)
        const atPractice = page.url().includes('#/practice?mode=cloze')
        await page.screenshot({ path: join(SHOTS, 'practice-cloze-q-390.png') })
        let answered = 0
        let wrongShown = 0 // 오답을 고르면 결과 줄 「X 정답 …」 + 그 단어 뜻 줄(「고른 답」)이 보인다
        let wrongSeen = 0
        for (let i = 0; i < 12 && (await page.locator('.popt').count()); i++) {
          await page.locator('.popt:not(:disabled)').first().click()
          await sleep(150)
          if (i === 0) await page.screenshot({ path: join(SHOTS, 'practice-cloze-a-390.png') })
          answered += (await page.locator('.popt.ok').count()) === 1 ? 1 : 0
          if (await page.locator('.popt.ng').count()) {
            wrongSeen++
            const tag = await page.locator('.pgloss .ptag', { hasText: '고른 답' }).count()
            const subs = await page.locator('.popt .popt-sub').count()
            const verdict = await page.locator('.q-verdict.ng').count()
            if (tag === 1 && subs === 4 && verdict === 1) wrongShown++
            if (wrongSeen === 1) {
              await page.screenshot({ path: join(SHOTS, 'practice-cloze-wrong-390.png') })
              await checkA11y(page, '연습 빈칸 오답')
            }
          }
          await page.getByRole('button', { name: '다음' }).click()
          await sleep(150)
        }
        await sleep(400)
        const result = await page.getByTestId('practice-result').count()
        const psw2 = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        await page.screenshot({ path: join(SHOTS, 'practice-result-390.png'), fullPage: true })
        const qok = pSheet === 1 && modes.join(',') === '섞어서,빈칸,짝,뜻,쓰기,듣기,관사,넘겨 보기' && atPractice && answered > 0 && result === 1 && psw2 <= 0 && wrongSeen > 0 && wrongShown === wrongSeen && errors.length === 0
        if (!qok)
          fail(`연습 빈칸: 시트 ${pSheet} · 목록 ${modes.join(',')} · 이동 ${atPractice} · 정답 표시 ${answered} · 결과 ${result} · 넘침 ${psw2} · 오답 뜻 ${wrongShown}/${wrongSeen}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '연습 › 빈칸', vp: '390', light: qok ? 'ok' : 'FAIL', dark: '-', sw: `정답 표시 ${answered}문제 · 결과 ${result} · 오답 뜻 ${wrongShown}/${wrongSeen}` })

        // 짝 맞추기(2026-10-27, 예문 속 단어 짚기를 바꿈): 왼쪽 하나 → 오른쪽을 차례로 눌러 짝을 찾는다(틀린 짝은 잠깐 빨강)
        errors = []
        await page.goto(BASE + '#/practice?mode=match&scope=week&n=10', { waitUntil: 'networkidle' })
        // 빈칸(범위 today)에서 주소만 바뀌면 week 재료를 다시 받는 동안 로딩 칸이 뜬다(목업 지연) → 새로 열어 한 번만 받게
        await page.reload({ waitUntil: 'networkidle' })
        await page.waitForSelector('.pmatch .popt')
        const leftN = await page.locator('.pmatch-col').first().locator('.popt').count()
        let wrongFlash = 0
        for (let a = 0; a < leftN; a++) {
          const left = page.locator('.pmatch-col').first().locator('.popt:not(:disabled)').first()
          const rights = page.locator('.pmatch-col').nth(1).locator('.popt:not(:disabled)')
          const rn = await rights.count()
          for (let b = 0; b < rn; b++) {
            await left.click()
            await rights.nth(b).click()
            await sleep(120)
            if (await page.locator('.pmatch .popt.ng').count()) {
              wrongFlash++
              if (wrongFlash === 1) await page.screenshot({ path: join(SHOTS, 'practice-match-wrong-390.png') })
              await sleep(750)
              continue
            }
            break
          }
        }
        const matched = await page.locator('.pmatch .popt.ok').count()
        const lines = await page.locator('.pgloss .pline').count()
        const msw = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        await page.screenshot({ path: join(SHOTS, 'practice-match-done-390.png'), fullPage: true })
        const mok = leftN >= 3 && matched === leftN * 2 && lines === leftN && msw <= 0 && errors.length === 0
        if (!mok) fail(`짝 맞추기: 왼쪽 ${leftN} · 맞춘 칸 ${matched} · 정리 줄 ${lines} · 넘침 ${msw}${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
        table.push({ route: '더 공부하기 짝 맞추기', vp: '390', light: mok ? 'ok' : 'FAIL', dark: '-', sw: `짝 ${leftN} · 틀린 짝 ${wrongFlash}` })
      }
      await ctx.close()
    }
  }

  // 12-08 카드 틀(좁은 높이): 사파리 주소창이 있는 아이폰 13(390x664) + 모든 낱말에 그림 + 큰 글씨, 문법 줄 — 긴 낱말에서도 카드 · 그림 칸이 그대로인지
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, locale: 'ko-KR' })
    await ctx.addInitScript(() => {
      localStorage.setItem('worty.mock.img', 'all')
      localStorage.setItem('worty.studyPrefs', JSON.stringify({ hideMeaning: false, bigText: true, autoPlay: false, gap: 1, rate: 1, showGram: true, quizSound: false }))
    })
    const page = await ctx.newPage()
    const errors = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.goto(BASE + '#/session', { waitUntil: 'networkidle' })
    await page.waitForSelector('main[data-step]')
    const frames = []
    const noShot = { has: () => true, add: () => undefined }
    for (let i = 0; i < 60 && !(await page.getByText('오늘 카드 끝').count()); i++) {
      if (!(await playStep(page, new Set(), noShot, frames))) await sleep(200)
    }
    await page.screenshot({ path: join(SHOTS, 'session-frame-664.png') })
    checkFrames(frames, '세션 카드 틀 그림, 큰 글씨 390x664', table)
    if (errors.length) fail('세션 카드 틀 390x664: 콘솔 오류 ' + errors.join(' | '))
    await ctx.close()
  }

  // 12-28 중간에 돌아온 오늘 판: 카드 5장 칠하고 X → 마친 수만큼 색칠한 그림이 앞에, 겹침 없음, 새로고침해도 같음
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR' })
    await ctx.addInitScript(() => localStorage.setItem('worty.mock.keep', '1'))
    const page = await ctx.newPage()
    const errors = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.goto(BASE + '#/session', { waitUntil: 'networkidle' })
    for (let i = 0, cards = 0; i < 60 && cards < 5; i++) {
      const next = page.getByRole('button', { name: '다음', exact: true })
      const flip = page.getByRole('button', { name: '뜻 보기', exact: true })
      if (await next.count()) await next.click()
      else if (await flip.count()) {
        await flip.click()
        await page.locator('.ss-bar').getByRole('button', { name: '알아요', exact: true }).click()
        cards++
      } else {
        const c = page.locator('main button:not(.q-hint):not(.listen-btn):not([disabled])')
        const k = await c.count()
        if (k) await c.nth(i % k).click()
      }
      await sleep(600)
    }
    await page.getByRole('button', { name: '오늘 화면으로' }).click()
    const board = async (when) => {
      await page.waitForSelector('.td-hero .pics a[aria-label$="오늘 색칠함"]', { timeout: 8000 }).catch(() => undefined)
      const r = await page.evaluate(() => {
        const a = [...document.querySelectorAll('.td-hero .pics a')]
        const painted = a.map((x) => x.getAttribute('aria-label').endsWith('오늘 색칠함'))
        const k = painted.filter(Boolean).length
        const done = Number(/(\d+)장 마침/.exec(document.querySelector('.td-hero').textContent)?.[1])
        return { n: k, done, front: painted.slice(0, k).every(Boolean), dup: a.length - new Set(a.map((x) => x.getAttribute('href'))).size, blank: document.querySelectorAll('.pics-blank').length }
      })
      if (r.n < 3 || r.n !== r.done || !r.front || r.dup || r.blank) fail(`중간에 돌아온 오늘 판(${when}): ` + JSON.stringify(r))
    }
    await board('X 뒤')
    await page.screenshot({ path: join(SHOTS, 'today-midway.png') })
    await page.reload({ waitUntil: 'networkidle' })
    await board('새로고침 뒤')
    if (errors.length) fail('중간에 돌아온 오늘 판: 콘솔 오류 ' + errors.join(' | '))
    await ctx.close()
  }

  // 폰 흉내(터치·확대 막기): 손가락 하나로 밀면 채점되고, 화면 배율은 1 그대로
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, locale: 'ko-KR' })
    const page = await ctx.newPage()
    const errors = []
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', (e) => errors.push(String(e)))
    await page.goto(BASE + '#/session', { waitUntil: 'networkidle' })
    const progress = page.getByTestId('progress')
    await progress.waitFor()
    const before = (await progress.getAttribute('data-pos'))
    const box = await page.getByTestId('deck-top').boundingBox()
    const cx = Math.round(box.x + box.width / 2)
    const cy = Math.round(box.y + box.height / 2)
    const cdp = await ctx.newCDPSession(page)
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts })
    await touch('touchStart', [{ x: cx, y: cy }])
    for (let i = 1; i <= 12; i++) {
      await touch('touchMove', [{ x: cx + i * 18, y: cy + i }])
      await sleep(16)
    }
    await touch('touchEnd', [])
    await sleep(700)
    const after = (await progress.getAttribute('data-pos'))
    // 손가락 두 개로 벌리기 → 배율이 1 이어야 한다
    await touch('touchStart', [{ x: 150, y: 300, id: 1 }, { x: 240, y: 300, id: 2 }])
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', [{ x: 150 - i * 12, y: 300, id: 1 }, { x: 240 + i * 12, y: 300, id: 2 }])
      await sleep(16)
    }
    await touch('touchEnd', [])
    await sleep(300)
    const scale = await page.evaluate(() => window.visualViewport?.scale ?? 1)
    const viewportMeta = await page.evaluate(() => document.querySelector('meta[name=viewport]')?.getAttribute('content') ?? '')
    const n = (s) => Number(s) // data-pos(v13 U2: 보이는 글은 「남은 N」)
    const ok = n(after) === n(before) + 1 && scale === 1 && /user-scalable=no/.test(viewportMeta) && errors.length === 0
    if (!ok) fail(`터치 밀기: ${before} → ${after} · 배율 ${scale} · viewport "${viewportMeta}"${errors.length ? ' · 콘솔 오류 ' + errors.join(' | ') : ''}`)
    table.push({ route: '터치 밀기 · 확대 막기', vp: '390 폰', light: ok ? 'ok' : 'FAIL', dark: '-', sw: `${before} → ${after} · 배율 ${scale}` })
    await page.screenshot({ path: join(SHOTS, 'today-touch-390.png') })
    await ctx.close()
  }
} catch (e) {
  fail('게이트 실행 오류: ' + (e?.stack ?? e))
} finally {
  await browser?.close()
  server.kill()
  rmSync(join(ROOT, OUT), { recursive: true, force: true })
}

console.log('\n| 경로 | 폭 | light | dark | scrollWidth/clientWidth |')
console.log('|---|---|---|---|---|')
for (const r of table) console.log(`| ${r.route} | ${r.vp} | ${r.light} | ${r.dark} | ${r.sw} |`)
console.log(`\n스크린샷: scripts/gates/shots/`)
const a11ySum = a11yRows.reduce((a, r) => ({ small: a.small + r.small, low: a.low + r.low, tap: a.tap + r.tap }), { small: 0, low: 0, tap: 0 })
console.log(`\n읽기 쉬움(${A11Y_MODE === 'fail' ? '실패로 침' : '보고만'}): 화면 ${a11yRows.length} · 13px 미만 ${a11ySum.small} · 대비 부족 ${a11ySum.low} · 44 미만 ${a11ySum.tap} · 뺀 것: 숨김 글자 ${a11ySkip.srOnly}, 못 쓰는 단추 ${a11ySkip.disabled}, 문장 속 링크 ${a11ySkip.inlineLink}, 큰 누르는 곳 안 ${a11ySkip.inBigTarget}`)
if (failures.length) {
  console.error(`\n실패 ${failures.length}건`)
  for (const f of failures) console.error(' - ' + f)
  process.exit(1)
}
console.log('\n게이트 통과')
