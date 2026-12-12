// 날짜 표기가 기기 시간대를 써 한국 밖(독일 · 미국)에서 하루 어긋났다(12-11 검수: fmtDay('2026-12-12') 가 베를린 · 뉴욕에서 12/11).
// 날짜만 있는 값('YYYY-MM-DD')은 글자 그대로, 시각(ISO)은 서버 학습일 규칙(studyDay, 한국 새벽 4시에 바뀜)으로 날짜를 만든다.
// 시:분이 붙는 표기(fmtDate · fmtTime)는 한국 시계로.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ZONES = ['Asia/Seoul', 'Europe/Berlin', 'America/New_York', 'Pacific/Kiritimati', 'UTC'];
const saved = process.env.TZ;

test('fmtDay · fmtDate · fmtTime · kstToday: 기기 시간대와 상관없이 같은 글자', async () => {
  const { fmtDay, fmtDate, fmtTime, kstToday, studyDay } = await import('../src/format.ts');
  try {
    for (const tz of ZONES) {
      process.env.TZ = tz;
      // 시간대 바꾸기가 정말 먹었는지(안 먹으면 이 시험은 아무것도 못 잡는다)
      if (tz === 'Europe/Berlin') assert.equal(new Date('2026-12-12T00:00:00Z').getTimezoneOffset(), -60);
      if (tz === 'America/New_York') assert.equal(new Date('2026-12-12T00:00:00Z').getTimezoneOffset(), 300);
      assert.equal(fmtDay('2026-12-12'), '12/12', `${tz}: 날짜 글자 그대로`);
      assert.equal(fmtDay('2027-01-01'), '1/1', tz);
      // 12-12 02:30 KST 만기 = 학습일 12-11(새벽 4시 전), 05:00 KST = 학습일 12-12
      assert.equal(fmtDay('2026-12-11T17:30:00.000Z'), '12/11', `${tz}: 새벽 4시 전은 전날 학습일`);
      assert.equal(fmtDay('2026-12-11T20:00:00.000Z'), '12/12', tz);
      assert.equal(fmtDay('2026-12-11T20:00:00.000Z'), fmtDay(studyDay(new Date('2026-12-11T20:00:00.000Z'))), tz);
      assert.equal(fmtDate('2026-12-11T17:30:00.000Z'), '12/12 02:30', `${tz}: 한국 시계`);
      assert.equal(fmtDate('2026-12-31T15:05:00.000Z'), '1/1 00:05', tz);
      assert.equal(fmtTime('2026-12-11T17:30:00.000Z'), '02:30', tz);
      assert.equal(fmtDate(null), '—');
      assert.equal(fmtDate('엉터리'), '엉터리');
      const now = new Date('2026-12-12T01:00:00.000Z'); // 12-12 10:00 KST
      assert.equal(kstToday('2026-12-11T17:30:00.000Z', now), true, `${tz}: 한국 날짜로 오늘`);
      assert.equal(kstToday('2026-12-11T14:30:00.000Z', now), false, `${tz}: 한국 12-11 23:30 은 어제`);
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
});

// 고친 카드 화면은 날짜별로 접고 줄마다 「M/D HH:MM」(fmtDate, 한국 시계)을 적는다. 묶음 이름을 학습일(fmtDay, 새벽 4시 경계)로 만들면
// 한국 새벽 0~4시에 고친 줄이 「12/11」 묶음 안에서 「12/12 02:30」으로 보였다 → 묶음 이름도 한국 날짜(fmtKstDay)
test('fmtKstDay: 한국 날짜(자정 경계) — 고친 카드 묶음 이름이 줄의 날짜와 같음', async () => {
  const { fmtKstDay, fmtDate } = await import('../src/format.ts');
  try {
    for (const tz of ZONES) {
      process.env.TZ = tz;
      assert.equal(fmtKstDay('2026-12-11T17:30:00.000Z'), '12/12', `${tz}: 한국 02:30 은 그날`);
      assert.equal(fmtKstDay('2026-12-11T17:30:00.000Z'), fmtDate('2026-12-11T17:30:00.000Z').split(' ')[0], tz);
      assert.equal(fmtKstDay('2026-12-11T14:30:00.000Z'), '12/11', tz);
      assert.equal(fmtKstDay('엉터리'), '엉터리');
    }
  } finally {
    if (saved === undefined) delete process.env.TZ;
    else process.env.TZ = saved;
  }
  const src = readFileSync('src/screens/Changes.tsx', 'utf8');
  assert.match(src, /byDay\.set\(fmtKstDay\(c\.at\)/, '고친 카드는 한국 날짜로 묶음');
  assert.doesNotMatch(src, /fmtDay\(c\.at\)/);
});

test('화면은 기기 시간대 날짜 함수를 쓰지 않는다(src/format.ts 도우미로)', () => {
  for (const f of ['src/format.ts', 'src/screens/Access.tsx']) {
    const src = readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /\.get(Month|Date|Hours|Minutes|Day|FullYear)\(\)|toLocale(Date|Time)String|toDateString\(\)/, f);
  }
});
