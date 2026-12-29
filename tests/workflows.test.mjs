// 깃허브 작업(.github/workflows)의 열쇠 다루기 규칙과 디스코드 알림 꼴
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, ROOT), 'utf8').replace(/\r/g, '');
const flows = readdirSync(new URL('.github/workflows/', ROOT)).filter((f) => f.endsWith('.yml')).map((f) => [f, read('.github/workflows/' + f)]);
/** 작업의 단계들(「      - 」 로 시작하는 덩이). 덩이 끝의 주석은 뺀다 */
const stepsOf = (yml) => yml.split(/\n(?= {6}- )/).slice(1).map((s) => s.replace(/^\s*#.*$/gm, ''));

test('꾸러미를 설치하는 작업은 비밀값을 작업 전체 env 에 두지 않고, 설치 단계도 비밀값을 안 받는다', () => {
  let seen = 0;
  for (const [f, yml] of flows) {
    const install = stepsOf(yml).filter((s) => /\bnpm ci\b|\bpip install\b/.test(s));
    if (!install.length) continue;
    seen++;
    for (const s of install) assert.doesNotMatch(s, /secrets\.|github\.token/, f);
    const jobEnv = [...yml.matchAll(/^ {4}env:\n((?: {6}.*\n)+)/gm)].map((m) => m[1]).join('');
    assert.doesNotMatch(jobEnv, /secrets\./, f);
    assert.doesNotMatch(yml, /(KEY|TOKEN)=.*GITHUB_ENV/, f);
  }
  assert.ok(seen >= 2);
});

test('저장소에 쓰는 작업은 checkout 이 자격을 남기지 않고, 되올리는 단계만 토큰을 받는다', () => {
  for (const [f, yml] of flows) {
    if (!/^ {2}contents: write/m.test(yml)) continue;
    const steps = stepsOf(yml);
    for (const s of steps.filter((s) => /uses: actions\/checkout@/.test(s))) assert.match(s, /persist-credentials: false/, f);
    const push = steps.filter((s) => /git push|kaggle-commit\.sh|kaggle-collect\.sh/.test(s));
    assert.ok(push.length, f);
    for (const s of steps) assert.equal(/GH_TOKEN: \$\{\{ github\.token \}\}/.test(s), push.includes(s), `${f}\n${s.slice(0, 200)}`);
    // 실패 날수를 세는 단계만 읽을 몫으로 토큰을 더 받는다
    for (const s of steps.filter((s) => /GITHUB_TOKEN: /.test(s))) assert.match(s, /run: node scripts\/streak\.mjs /, f);
  }
});

test('오류를 알리는 단계는 며칠째 실패인지 셀 수 있다: 이름이 스크립트 이름으로 시작하고, 세는 토큰이나 센 표를 받는다', () => {
  let seen = 0;
  for (const [f, yml] of flows) {
    const reads = /^ {6}GITHUB_TOKEN: \$\{\{ github\.token \}\}/m.test(yml) && /^ {2}actions: read/m.test(yml);
    for (const s of stepsOf(yml)) {
      const js = [...s.matchAll(/node (scripts\/[\w/-]+\.mjs)/g)].map((m) => m[1]).find((p) => /notify\('error'/.test(read(p)));
      if (!js) continue;
      seen++;
      assert.ok(s.includes(`name: ${js.split('/').pop()}`), `${f}: 단계 이름이 ${js} 로 시작하지 않는다`);
      assert.ok(reads || /FAIL_STREAK: \$\{\{ steps\.streak\.outputs\.days \}\}/.test(s), `${f}: ${js} 가 며칠째인지 모른다`);
    }
  }
  assert.ok(seen >= 8, String(seen));
});

test('kaggle: 부르는 명령마다 필요한 열쇠가 그 단계에 있다', () => {
  const steps = stepsOf(flows.find(([f]) => f === 'kaggle-draw.yml')[1]);
  const run = steps.filter((s) => /\brun:/.test(s));
  const from = { APP_URL: 'vars' }; // 앱 주소는 비밀이 아니라 일반 설정(2026-12-29)
  const need = (re, ...keys) => {
    const hit = run.filter((s) => re.test(s));
    assert.ok(hit.length, String(re));
    for (const s of hit) for (const k of keys) assert.match(s, new RegExp(`^ {10}${k}: \\$\\{\\{ .*${from[k] ?? 'secrets'}\\.`, 'm'), `${k} ← ${s.slice(0, 120)}`);
  };
  need(/kaggle kernels |kaggle-collect\.sh/, 'KAGGLE_KEY', 'KAGGLE_API_TOKEN');
  need(/kaggle\.mjs (pick|collect|calibrate|revert)|kaggle-collect\.sh/, 'APP_URL', 'API_TOKEN');
  // 그 밖의 단계에는 없다
  for (const s of run.filter((s) => !/kaggle\.mjs|kaggle-collect\.sh|admin\/keys/.test(s))) assert.doesNotMatch(s, /secrets\.API_TOKEN/, s.slice(0, 120));
});

test('kaggle 도구는 딸린 꾸러미까지 해시로 고정한다', () => {
  assert.match(read('.github/workflows/kaggle-draw.yml'), /pip install .*--require-hashes .*-r scripts\/requirements\/kaggle\.txt/);
  const lock = read('scripts/requirements/kaggle.txt');
  const pins = lock.match(/^[a-z0-9][\w.-]*==[\w.]+ .*(?:\\\n +--hash=sha256:[0-9a-f]{64} ?)+/gm) ?? [];
  assert.equal(pins.length, (lock.match(/^[a-z0-9]/gm) ?? []).length);
  assert.ok(pins.length > 20 && /^kaggle==2\.2\.6 /m.test(lock));
});

test('level-audit: 결과 파일 셋만 14일', () => {
  const up = stepsOf(read('.github/workflows/level-audit.yml')).find((s) => /upload-artifact/.test(s));
  assert.match(up, /retention-days: 14/);
  assert.deepEqual([...up.matchAll(/out\/level-audit\/(\S*)/g)].map((m) => m[1]), ['words.json', 'summary.json', 'ai-cache.jsonl']);
});

test('셸 스크립트는 윈도 서버에서도 LF 로 받는다', () => {
  assert.match(read('.gitattributes'), /^\*\.sh text eol=lf$/m);
});

test('git-auth.sh: GH_TOKEN 이 있을 때만 그 단계의 git 에 자격을 준다', { skip: process.platform === 'win32' }, () => {
  const run = (env) =>
    execFileSync('bash', ['-c', '. scripts/git-auth.sh; git config --get http.https://github.com/.extraheader || echo none'], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env } }).trim();
  assert.equal(run({}), 'none');
  assert.equal(run({ GH_TOKEN: 't-1' }), `AUTHORIZATION: basic ${Buffer.from('x-access-token:t-1').toString('base64')}`);
});

test('디스코드로 보내는 스크립트는 모두 멘션을 막는다', async () => {
  for (const f of ['admin', 'summary']) {   // daily · update 는 admin.mjs 의 notify 를 쓴다
    const posts = read(`scripts/${f}.mjs`).match(/JSON\.stringify\(\{ (?:username: '[^']*', )?content.*/g) ?? [];
    for (const p of posts) assert.match(p, /username: 'Worty 운영', content/, f);
    assert.ok(posts.length, f);
    for (const p of posts) assert.match(p, /allowed_mentions: \{ parse: \[\] \}/, f);
  }
  assert.match(read('.github/workflows/kaggle-draw.yml'), /JSON\.stringify\(\{username: 'Worty 운영', content: /);
  const real = globalThis.fetch;
  const before = process.env.DISCORD_WEBHOOK_URL;
  let body;
  globalThis.fetch = async (_u, init) => ((body = JSON.parse(init.body)), new Response('{}'));
  process.env.DISCORD_WEBHOOK_URL = 'https://discord.example/x';
  try {
    const { notify } = await import('../scripts/admin.mjs');
    assert.equal(await notify('error', '제목', '@everyone 오류'), true);
  } finally {
    globalThis.fetch = real;
    if (before === undefined) delete process.env.DISCORD_WEBHOOK_URL;
    else process.env.DISCORD_WEBHOOK_URL = before;
  }
  assert.deepEqual(body.allowed_mentions, { parse: [] });
});
