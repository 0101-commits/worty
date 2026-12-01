// 매일 단어 작업 4/4(words.yml, hits.mjs 다음): 합성어 풀이(v13 L4).
// 10자 넘는 낱말을 AI(Flash-Lite)에 물어 조각 · 뜻 · 이음 글자를 words.parts 에 적는다. 이어 붙여 표제어와 같은 답만 받는다.
// 카드 줄바꿈 자리(src/hyphen.ts) · 뒷면 풀이 줄 · 단어 상세가 쓴다. 배우는 카드 → 아주 긴 낱말 → 배울 순서로 하루 MAX 개.
// 옵션: --dry(서버에 안 씀, 앞 12건을 보여 줌) · --max=N(하루 물을 낱말 수, 기본 250)
import { askJson } from '../ai.mjs';
import { api, kstDay, notify, requireEnv } from '../admin.mjs';
import { acceptParts, partsPrompt } from './lib.mjs';

const DRY = process.argv.includes('--dry');
const MAX = Number((process.argv.find((a) => a.startsWith('--max=')) || '').slice(6)) || 250;
const BATCH = 20; // v14 W1: 저장 한 번에 20개(11-23 · 11-26 저장 500)

const log = { day: kstDay(), dry: DRY, waiting: 0, asked: 0, compound: 0, none: 0, rejected: 0, skipped: 0, failedBatches: 0, busyBatches: 0, quotaOut: false, errors: [] };
const sample = [];

try {
  requireEnv();
  const items = (await api(`/api/admin/parts?limit=${MAX}`)).items;
  log.waiting = items.length;
  let fails = 0;
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    let got;
    try {
      const ans = await askJson(partsPrompt(batch));
      got = acceptParts(ans, batch);
      // 답은 왔는데 검사에서 떨어진 낱말은 [](합성어 풀이 없음)로 적는다 — NULL 로 두면 다음 날 같은 자리에 다시 와
      // 대기열 앞을 막는다(묶음마다 0개 → 「3묶음 연속」으로 날마다 멈춤). 카드는 음절 끊기로 충분하다
      const answered = new Set((Array.isArray(ans) ? ans : []).map((o) => o?.id));
      for (const w of batch) if (answered.has(w.id) && !got.has(w.id)) (got.set(w.id, []), log.rejected++);
    } catch (e) {
      // 하루 몫 소진은 정상 흐름(카드 검토 · 예문 낱말이 같은 몫을 먼저 쓴다) — 남은 것은 내일
      if (/PerDay|quota/i.test(String(e.message))) {
        log.quotaOut = true;
        break;
      }
      // AI 가 붐빔(503 · 429 · overloaded · UNAVAILABLE)은 실패로 치지 않는다(v14 W1, 11-29) — 그 묶음은 NULL 로 남아 내일 다시 온다
      if (/\b(503|429)\b|overload|UNAVAILABLE|high demand/i.test(String(e.message))) {
        log.busyBatches++;
        if (log.busyBatches >= 3) break;
        continue;
      }
      log.failedBatches++;
      log.errors.push(String(e.message || e).slice(0, 150));
      if (++fails >= 3) break;
      continue;
    }
    log.asked += batch.length;
    log.skipped += batch.length - got.size;
    for (const v of got.values()) v.length ? log.compound++ : log.none++;
    if (!got.size) {
      log.failedBatches++;
      if (++fails >= 3) {
        log.errors.push('3묶음 연속 받을 답 없음 — 오늘 그만');
        break;
      }
      continue;
    }
    fails = 0;
    if (DRY) {
      for (const w of batch) if (got.has(w.id) && sample.length < 12) sample.push(`${w.lemma}: ${got.get(w.id).map((x) => (x.link ? `+${x.p}` : `${x.p}(${x.ko ?? ''})`)).join(' ') || '합성어 아님'}`);
      continue;
    }
    try {
      await api('/api/admin/words', { method: 'POST', body: { items: [...got].map(([id, parts]) => ({ id, parts })) } });
    } catch (e) {
      log.failedBatches++;
      log.errors.push(`저장: ${String(e.message || e).slice(0, 150)}`);
    }
  }
} catch (e) {
  log.errors.push(String(e.message || e).slice(0, 300));
}
console.log(JSON.stringify(log));
if (DRY) for (const x of sample) console.log(`· ${x}`);
if (log.errors.length) {
  if (!DRY) await notify('error', 'Worty 합성어 풀이 작업 오류', log.errors.slice(0, 5).join('\n'));
  process.exitCode = 1;
}
