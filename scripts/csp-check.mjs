// 빌드한 index.html 의 인라인 스크립트가 _headers 의 허용 목록(script-src)에 있는지 본다. 없으면 화면이 안 뜨므로 빌드를 멈춘다.
// 바깥 주소를 새로 쓰면(스크립트, 글꼴, 요청) public/_headers 의 Content-Security-Policy 에도 더해야 한다.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const dist = process.argv[2] || 'dist'
const policy = /^\s+Content-Security-Policy:\s*(.+)$/im.exec(readFileSync(`${dist}/_headers`, 'utf8'))?.[1] || ''
const allow = /script-src ([^;]+)/.exec(policy)?.[1]
if (!allow) throw new Error('CSP: _headers 에 막는 방식의 script-src 가 없다')
const html = readFileSync(`${dist}/index.html`, 'utf8')
const missing = []
for (const [, attrs, body] of html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
  const src = /\ssrc=["']?([^"'\s>]+)/.exec(attrs)?.[1]
  if (src) {
    if (/^(https?:)?\/\//.test(src) && !allow.includes(new URL(src, 'https://x').host)) missing.push(src)
    continue
  }
  if (/type=["']application\/(ld\+)?json/.test(attrs)) continue
  const hash = `'sha256-${createHash('sha256').update(body).digest('base64')}'`
  if (!allow.includes(hash)) missing.push(`인라인 스크립트 → ${hash} 를 script-src 에 더할 것`)
}
if (/\son[a-z]+=["']/.test(html.replace(/<script[\s\S]*?<\/script>/g, ''))) missing.push('on…= 속성은 막힌다 → 스크립트 파일로 옮길 것')
if (missing.length) { console.error('CSP 에 막히는 것:\n- ' + missing.join('\n- ')); process.exit(1) }
console.log('CSP 확인: 막히는 스크립트 없음')
