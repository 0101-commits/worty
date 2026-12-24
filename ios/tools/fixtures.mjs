// 웹앱의 견본 자료(src/mock.ts)를 그대로 받아 Swift 견본 JSON 으로 적는다. 서버 계약(shared/api.ts)이 바뀌면 다시 돌린다.
// 저장소 맨 위에서: node ios/tools/fixtures.mjs
import fs from 'node:fs'
globalThis.localStorage ??= { getItem: () => null, setItem() {}, removeItem() {} }
const { mockHandle } = await import('../../src/mock.ts')
const out = new URL('../Core/Sources/WortyCore/Fixtures/', import.meta.url)
const list = { today: '/api/today', words: '/api/words?page=1&size=30', records: '/api/stats/records', settings: '/api/settings' }
for (const [name, path] of Object.entries(list)) {
  try {
    const v = await mockHandle('GET', path)
    fs.writeFileSync(new URL(name + '.json', out), JSON.stringify(v, null, 1) + '\n')
    if (name === 'words') fs.writeFileSync(new URL('word.json', out), JSON.stringify(await mockHandle('GET', '/api/word/' + v.items[0].word.id), null, 1) + '\n')
  } catch (e) { console.error(name, e.message); process.exitCode = 1 }
}
