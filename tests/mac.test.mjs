// 맥에서 갈리는 곳: python 이름, 그림 글자 검사 안내, AI_CLI 알리미 위치, 평일 12:00 백업 등록(scripts/register-task.sh).
// process.platform 만 darwin 으로 바꾸고 가짜 HOME · 가짜 launchctl 로 돌린다(윈도에서는 건너뜀: bash · 심볼릭 링크 필요).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { estimate } from '../scripts/db/remote-sql.mjs';
import { ocrChars } from '../scripts/imgcheck.mjs';

const skip = process.platform === 'win32';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const temp = () => mkdtempSync(join(tmpdir(), 'worty-mac-'));
const which = (name) => execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim();

async function asMac(fn) {
  const real = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...real, value: 'darwin' });
  try {
    return await fn();
  } finally {
    Object.defineProperty(process, 'platform', real);
  }
}

test('맥: SQL 읽기량 어림은 python3 로 돈다(python 이 없어도)', { skip }, async () => {
  const dir = temp();
  const path = process.env.PATH;
  try {
    const copy = join(dir, 'c.sqlite');
    const db = new DatabaseSync(copy);
    db.exec('CREATE TABLE t (id INTEGER)');
    db.close();
    const python = execFileSync('python3', ['-I', '-c', 'import sys; print(sys.executable)'], { encoding: 'utf8' }).trim();
    symlinkSync(python, join(dir, 'python3'));
    process.env.PATH = dir;
    await asMac(() => assert.equal(estimate('INSERT INTO t VALUES (1)', { copy }).writes, 1));
  } finally {
    process.env.PATH = path;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('맥: 그림 글자 검사는 건너뛰고 한 번만 알린다', { skip }, async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  await asMac(() => {
    assert.deepEqual(ocrChars(['a.png']), [null]);
    assert.deepEqual(ocrChars(['b.png']), [null]);
  });
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /맥.*건너뜀/);
});

test('맥: 알림은 홈 폴더의 AI_CLI 알리미로 보낸다', { skip }, () => {
  const home = temp();
  try {
    const sent = join(home, 'sent.json');
    mkdirSync(join(home, 'AI_CLI/scripts'), { recursive: true });
    writeFileSync(join(home, 'AI_CLI/scripts/discord-notify.js'), `require('fs').writeFileSync(${JSON.stringify(sent)}, require('fs').readFileSync(0))`);
    const code = `Object.defineProperty(process, 'platform', { value: 'darwin' });
      const { notify } = await import(${JSON.stringify(new URL('../scripts/admin.mjs', import.meta.url).href)});
      await notify('done', '제목', '본문');`;
    execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, HOME: home, DISCORD_WEBHOOK_URL: '' } });
    assert.equal(JSON.parse(readFileSync(sent, 'utf8')).title, '제목');
    // 웹훅 주소를 적어 두었으면 그쪽으로 보낸다(설정 안 된 AI_CLI 는 쌓아만 두고도 0 으로 끝난다)
    rmSync(sent);
    const hook = `globalThis.fetch = async (url) => (process.stdout.write('fetch ' + url), { ok: true });\n${code}`;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', hook], { env: { ...process.env, HOME: home, DISCORD_WEBHOOK_URL: 'http://hook.invalid' }, encoding: 'utf8' });
    assert.match(out, /fetch http:\/\/hook\.invalid/);
    assert.ok(!existsSync(sent));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

// 백업(daily), 새 단어(words/update)는 불러오기만 해도 일이 돌아가서 글로만 본다. 윈도에서도 돈다
test('매일 작업과 새 단어는 admin.mjs 의 알림을 쓴다(따로 만들지 않음)', () => {
  for (const [file, from] of [['daily.mjs', './admin.mjs'], ['words/update.mjs', '../admin.mjs']]) {
    const text = readFileSync(join(ROOT, 'scripts', file), 'utf8');
    const names = text.match(new RegExp(`import \\{([^}]+)\\} from '${from.replaceAll('.', '\\.')}'`));
    assert.ok(names && /\bnotify\b/.test(names[1]), `${file} 가 ${from} 의 notify 를 불러오지 않음`);
    assert.ok(!text.includes('discord-notify.js'), `${file} 에 따로 만든 알림이 있음`);
  }
});

test('맥: register-task.sh 는 평일 LaunchAgent 를 만들고 지운다(빈칸 · 한글 · & 경로)', { skip }, () => {
  const dir = temp();
  try {
    const repo = join(dir, '내 폴더 & worty');
    const home = join(dir, '홈 폴더');
    const bin = join(dir, 'bin');
    const log = join(dir, 'launchctl.log');
    for (const d of [join(repo, 'scripts'), home, bin]) mkdirSync(d, { recursive: true });
    copyFileSync(join(ROOT, 'scripts/register-task.sh'), join(repo, 'scripts/register-task.sh'));
    // bootout 은 처음엔 실패한다(아직 안 올라가 있음) — 그래도 bootstrap 까지 가야 한다
    writeFileSync(join(bin, 'launchctl'), '#!/bin/sh\necho "$@" >> "$LAUNCHCTL_LOG"\n[ "$1" != bootout ]\n');
    chmodSync(join(bin, 'launchctl'), 0o755);
    symlinkSync(process.execPath, join(bin, 'node'));
    const env = { HOME: home, LAUNCHCTL_LOG: log, PATH: [bin, dirname(which('sed')), '/bin'].join(delimiter) };
    const run = (...args) => execFileSync(which('bash'), [join(repo, 'scripts/register-task.sh'), ...args], { env, encoding: 'utf8' });
    const plist = join(home, 'Library/LaunchAgents/com.worty.daily.plist');
    const load = () => JSON.parse(execFileSync('python3', ['-I', '-c', 'import json, plistlib, sys; print(json.dumps(plistlib.load(open(sys.argv[1], "rb"))))', plist], { encoding: 'utf8' }));

    assert.match(run(), /weekdays at 12:00/);
    const p = load();
    assert.equal(p.Label, 'com.worty.daily');
    assert.deepEqual(p.ProgramArguments, [join(bin, 'node'), 'scripts/daily.mjs', '--no-text', '--no-image']);
    assert.equal(p.WorkingDirectory, repo);
    assert.equal(p.EnvironmentVariables.PATH, `${bin}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`);
    assert.deepEqual(p.StartCalendarInterval, [1, 2, 3, 4, 5].map((d) => ({ Weekday: d, Hour: 12, Minute: 0 })));
    assert.equal(p.StandardOutPath, join(home, 'Library/Logs/worty-daily.log'));
    assert.equal(p.StandardErrorPath, p.StandardOutPath);
    const uid = process.getuid();
    assert.deepEqual(readFileSync(log, 'utf8').trim().split('\n'), [`bootout gui/${uid}/com.worty.daily`, `bootstrap gui/${uid} ${plist}`]);

    run('--at', '08:05');
    assert.deepEqual(load().StartCalendarInterval[0], { Weekday: 1, Hour: 8, Minute: 5 });
    assert.throws(() => run('--at', '25:00'), { status: 1 });

    run('--remove');
    assert.equal(existsSync(plist), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
