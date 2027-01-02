// 배포 점검(2026-10-30: Pages 를 dist 로 잘못 올려 /api/* 가 index.html 을 200 으로 돌려준 사고 뒤).
// 주소마다 「상태 200 + 내용 종류」를 본다 — 상태만 보면 HTML 이 API 자리에 와도 지나간다. 읽기 요청만.
// 쓰기: node scripts/verify-deploy.mjs              앱 주소(worty.pages.dev)
//       node scripts/verify-deploy.mjs --app        APP_URL 하나만(Actions 용). 고장이면 디스코드 알림 한 번 + exit 1
//       node scripts/verify-deploy.mjs <주소> …      주소 지정
//       … --wait                                   배포 직후용(아래 verifyDeployed)
// 열쇠(API_TOKEN)가 없으면 로그인이 필요한 경로는 「거절(401) + JSON」을 정상으로 본다 — 자동 배포는 열쇠 없이 점검한다.
// 그때 DB 연결, 칸, 관리 열쇠가 멀쩡한지는 /api/health 가 답한다(worker/index.ts health).
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { notify } from './admin.mjs'; // .env 를 읽는다(APP_URL · API_TOKEN)

export const BASES = ['https://worty.pages.dev']; // 서버 주소(workers.dev)는 2026-12-29 에 닫음(wrangler.jsonc workers_dev)
// [경로, 내용 종류에 들어 있어야 할 글, 열쇠가 필요한지]
export const CHECKS = [
  ['/', 'text/html'],
  ['/api/health', 'application/json'],
  ['/api/today', 'application/json', true],
  ['/api/admin/keys', 'application/json', true],
  ['/img/w0075.webp', 'image/webp'], // w0001(los)은 10-30 레벨 정리로 지움
  ['/sw.js', 'javascript'],
];

// 매일 작업 첫 점검(--app)은 그림 경로를 빼고 본다 — 그림 하나가 바뀌어도 하루 작업이 통째로 멈추지 않게
export const APP_CHECKS = CHECKS.filter(([p]) => !p.startsWith('/img/'));

// 열쇠는 앱 주소(기본 + APP_URL)에만 보낸다
const tokenHosts = () => new Set([...BASES, process.env.APP_URL || ''].filter(Boolean).map((u) => new URL(u).host));

/** 주소 하나 점검 → [{path, want, status, type, ok}] */
export async function verifyBase(base, token = process.env.API_TOKEN || '', checks = CHECKS) {
  const rows = [];
  const auth = token && tokenHosts().has(new URL(base).host) ? { authorization: `Bearer ${token}` } : {};
  for (const [p, want, locked] of checks) {
    let status = 0;
    let type = '';
    try {
      const res = await fetch(base.replace(/\/$/, '') + p, { headers: auth, signal: AbortSignal.timeout(15_000) });
      status = res.status;
      type = (res.headers.get('content-type') || '').toLowerCase();
      await res.body?.cancel();
    } catch (e) {
      type = `연결 실패(${e.cause?.code || e.message})`;
    }
    rows.push({ path: p, want, status, type, ok: status === (locked && !auth.authorization ? 401 : 200) && type.includes(want) });
  }
  return rows;
}

const show = (base, rows) => {
  console.log(`\n${base}`);
  for (const r of rows) console.log(`  ${r.ok ? 'OK  ' : 'FAIL'} ${r.path.padEnd(18)} ${String(r.status || '-').padEnd(4)} ${r.type.slice(0, 40) || '-'}${r.ok ? '' : `  (기대 ${r.want})`}`);
};

/** 여러 주소를 점검해 표로 찍고, 전부 맞으면 true. 주소마다 재시도 없음 — 부르는 쪽이 필요하면 다시 */
export async function verify(bases, token, checks = CHECKS) {
  let all = true;
  const bad = [];
  for (const b of bases) {
    const rows = await verifyBase(b, token, checks);
    show(b, rows);
    for (const r of rows) if (!r.ok) (all = false), bad.push(`${b}${r.path} → ${r.status || '-'} ${r.type.slice(0, 30)}`);
  }
  return { ok: all, bad };
}

/**
 * 배포 직후 점검. 새 버전이 퍼지기 전에는 옛 버전이 답하므로 15초 뒤에 보고, 10초 간격으로 두 번 이어서 맞아야 통과.
 * 6번까지 보고, 여섯 번째에 처음 맞았으면 한 번 더 본다. look = 한 번 점검, sleep = 초
 */
export async function verifyDeployed(look, sleep = (s) => new Promise((ok) => setTimeout(ok, s * 1000))) {
  await sleep(15);
  let r = await look();
  for (let n = 1, good = Number(r.ok); good < 2 && (n < 6 || good); n++) {
    await sleep(10);
    r = await look();
    good = r.ok ? good + 1 : 0;
  }
  return r;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const app = args.includes('--app');
  const urls = args.filter((a) => !a.startsWith('--'));
  const bases = app ? [(process.env.APP_URL || '').replace(/\/$/, '')] : urls.length ? urls : BASES;
  if (bases.some((b) => !b)) {
    console.error('APP_URL 이 없다(.env 또는 Actions 비밀값)');
    process.exit(1);
  }
  // --app 은 잠깐의 연결 끊김·깨어나는 지연으로 오보를 내지 않게 20초 간격 3번까지
  let { ok, bad } = args.includes('--wait') ? await verifyDeployed(() => verify(bases)) : await verify(bases, undefined, app ? APP_CHECKS : CHECKS);
  for (let i = 1; app && !ok && i < 3; i++) {
    console.error(`\n점검 실패 — 20초 뒤 다시(${i + 1}/3)`);
    await new Promise((r) => setTimeout(r, 20_000));
    ({ ok, bad } = await verify(bases, undefined, APP_CHECKS));
  }
  if (!ok) {
    console.error(`\n배포 점검 실패 ${bad.length}건`);
    if (app) await notify('error', '앱 주소 고장 — 배포 확인 필요', `${bases[0]} 점검 실패 ${bad.length}건 (첫째: ${bad[0]}). 오늘 작업은 건너뜀. 커밋의 검사 「Workers Builds: worty」를 볼 것`);
    process.exit(1);
  }
  console.log('\n배포 점검 통과');
}
