// 매일 단어 작업 3/3(words.yml, review.mjs 다음): 예문 속 표제어 낱말 적기(기획 v8 W1). 독일어 다음 영어(12-07).
// 찾기 규칙(shared/cloze.ts findWord)으로 못 찾는 예문 — 불규칙 과거분사(gerettet) · 분리동사(gebe … auf) · 모음 바뀜(wirf) — 만
// AI(Flash-Lite)에 묻고, 답한 낱말이 예문에 정말 있을 때만 words.example_hit 에 적는다. 더 공부하기 빈칸 · 짚기와 아침 알림 빈칸이 쓴다.
// 옵션: --dry(서버에 안 씀, 앞 10건을 보여 줌) · --max=N(하루 물을 카드 수, 기본 400 — 처음 한 번 ≈850장이 밀려 있어 사흘쯤)
import { askJson } from '../ai.mjs';
import { api, kstDay, notify, requireEnv } from '../admin.mjs';
import { acceptHits, hitMisses, hitsPrompt } from './lib.mjs';

const DRY = process.argv.includes('--dry');
const MAX = Number((process.argv.find((a) => a.startsWith('--max=')) || '').slice(6)) || 400;
const BATCH = 40;

const log = { day: kstDay(), dry: DRY, waiting: 0, misses: 0, asked: 0, found: 0, none: 0, skipped: 0, failedBatches: 0, quotaOut: false, errors: [] };
const sample = [];

try {
  requireEnv();
  // 영어(12-07)도 같은 길: 불규칙 꼴(rose ← rise), 갈라진 표현(took … off)
  for (const lang of ['de', 'en']) {
  if (log.quotaOut) break;
  const items = (await api(`/api/admin/examples${lang === 'en' ? '?lang=en' : ''}`)).items;
  log.waiting += items.length;
  const misses = hitMisses(items);
  log.misses += misses.length;
  let fails = 0;
  for (const batch of chunks(misses.slice(0, MAX), BATCH)) {
    let got;
    try {
      got = acceptHits(await askJson(hitsPrompt(batch, lang)), batch);
      fails = 0;
    } catch (e) {
      // 하루 몫 소진(429 PerDay)은 정상 흐름 — 오류로 세지 않고 남은 묶음은 내일(카드 검토가 같은 몫을 먼저 쓴다)
      if (/PerDay|quota/i.test(String(e.message))) {
        log.quotaOut = true;
        break;
      }
      // AI 가 붐빔(503 · overloaded)은 실패로 치지 않는다(v14 W1) — 그 묶음은 내일 다시
      if (/\b503\b|overload|UNAVAILABLE|high demand/i.test(String(e.message))) {
        log.busy = (log.busy ?? 0) + 1;
        if (log.busy >= 3) break;
        continue;
      }
      log.failedBatches++;
      log.errors.push(String(e.message || e).slice(0, 150));
      if (++fails >= 3) break;
      continue;
    }
    log.asked += batch.length;
    log.skipped += batch.length - got.size; // 꼴이 이상한 답 → 내일 다시
    for (const v of got.values()) v === '-' ? log.none++ : log.found++;
    // 한 묶음에서 하나도 못 받으면(답 꼴이 통째로 틀림) 실패로 센다 — 매일 조용히 헛돌지 않게
    if (!got.size) {
      log.failedBatches++;
      if (++fails >= 3) {
        log.errors.push('3묶음 연속 받을 답 없음 — 오늘 그만');
        break;
      }
      continue;
    }
    if (DRY) {
      for (const w of batch) if (got.has(w.id) && sample.length < 10) sample.push(`${w.lemma}: ${got.get(w.id)} ← ${w.example_de}`);
      continue;
    }
    if (got.size) {
      try {
        const r = await api('/api/admin/words', { method: 'POST', body: { items: [...got].map(([id, hit]) => ({ id, example_hit: hit })) } });
        // 꼴이 틀린 항목만 서버가 돌려준다(나머지는 저장됨). 상한을 shared/cloze.ts 로 같이 쓰므로 생기면 계약이 어긋난 것 — 알린다
        if (r?.rejected?.length) {
          log.rejected = (log.rejected ?? 0) + r.rejected.length;
          log.errors.push(`저장 거절 ${r.rejected.length}건(${r.rejected.slice(0, 3).map((x) => `${x.id}: ${x.error}`).join(', ')})`);
        }
      } catch (e) {
        log.failedBatches++;
        log.errors.push(`저장: ${String(e.message || e).slice(0, 150)}`);
      }
    }
  }
  }
} catch (e) {
  log.errors.push(String(e.message || e).slice(0, 300));
}
console.log(JSON.stringify(log));
if (DRY) for (const x of sample) console.log(`· ${x}`);
if (log.errors.length) {
  if (!DRY) await notify('error', 'Worty 예문 낱말 작업 오류', log.errors.slice(0, 5).join('\n'));
  process.exitCode = 1;
}

function* chunks(list, n) {
  for (let i = 0; i < list.length; i += n) yield list.slice(i, i + n);
}
