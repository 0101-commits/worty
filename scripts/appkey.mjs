// 앱키 만들기 · 새로 만들기(v14 E1). PC 에서 관리 열쇠(.env API_TOKEN)로 부른다 — 앱키를 잃었을 때 되찾는 길.
// 새 앱키를 화면에 한 번 보여 주고 .env 의 APP_KEY= 에 적는다(바탕화면 「Worty 설정.html」 이 쓴다). 다른 기기는 다시 들어와야 한다.
// 실행: node scripts/appkey.mjs            → 상태만(값 없음)
//       node scripts/appkey.mjs --new      → 새로 만들기
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, api, requireEnv } from './admin.mjs';

requireEnv();
if (!process.argv.includes('--new')) {
  const s = await api('/api/appkey');
  console.log(s.set ? `앱키 있음 · 끝 4자 ${s.hint} · ${s.created_at}` : '앱키 없음 — node scripts/appkey.mjs --new');
  process.exit(0);
}
const r = await api('/api/appkey', { method: 'POST' });
const file = path.join(ROOT, '.env');
const lines = existsSync(file) ? readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => !/^\s*APP_KEY\s*=/.test(l)) : [];
while (lines.length && lines[lines.length - 1] === '') lines.pop();
lines.push(`APP_KEY=${r.key}`, '');
writeFileSync(file, lines.join('\n'), 'utf8');
console.log(`새 앱키: ${r.key}`);
console.log('.env 의 APP_KEY 에 적었어요. 폰 · 다른 기기는 처음 뜨는 화면에 이 앱키를 넣어 주세요.');
