// 매일 단어 작업(words.yml, review.mjs 다음): 영어 빈 칸 채우기(12-07, 영어도 독일어와 같은 기능 — 그림, 사전, 문법은 빼기로 함).
// 뜻, 예문, 예문 번역이 비었거나 레벨을 안 매긴(level_src mine) 영어 단어를 서버에서 받아 → AI 40개씩 → 빈 칸만 채움(레벨은 level_src ai).
// 내가 쓴 뜻과 예문(모카, 넣기)은 그대로 둔다. 독일어의 새벽 글 채우기(daily.mjs writeText)와 같은 일의 영어판.
// 옵션: --dry(서버에 안 씀, 앞 5건을 보여 줌) · --max=N(하루 수, 기본 300)
import { askJson } from '../ai.mjs';
import { api, kstDay, notify, requireEnv } from '../admin.mjs';
import { acceptEnFill, enFillPrompt } from './lib.mjs';

const DRY = process.argv.includes('--dry');
const MAX = Number((process.argv.find((a) => a.startsWith('--max=')) || '').slice(6)) || 300;
const BATCH = 40;

const log = { day: kstDay(), dry: DRY, queued: 0, asked: 0, filled: 0, level: 0, example: 0, example_ko: 0, gloss: 0, failedBatches: 0, errors: [] };
const sample = [];

try {
  requireEnv();
  const queue = (await api(`/api/admin/en-fill?limit=${MAX}`)).items;
  log.queued = queue.length;
  let fails = 0;
  for (let i = 0; i < queue.length; i += BATCH) {
    const batch = queue.slice(i, i + BATCH);
    let items;
    try {
      items = acceptEnFill(await askJson(enFillPrompt(batch)), batch);
      fails = 0;
    } catch (e) {
      log.failedBatches++;
      log.errors.push(`묶음 ${i / BATCH + 1}: ${String(e.message || e).slice(0, 150)}`);
      if (++fails >= 3) {
        log.errors.push('3묶음 연속 실패 — 오늘 멈춤');
        break;
      }
      continue;
    }
    log.asked += batch.length;
    for (const it of items) {
      log.filled++;
      if (it.level) log.level++;
      if (it.example_de) log.example++;
      if (it.example_ko) log.example_ko++;
      if (it.gloss_ko) log.gloss++;
    }
    if (DRY) {
      sample.push(...items.slice(0, 5 - sample.length).map((it) => ({ ...it, lemma: batch.find((w) => w.id === it.id)?.lemma })));
      continue;
    }
    if (!items.length) continue;
    try {
      await api('/api/admin/words', { method: 'POST', body: { items } });
    } catch (e) {
      log.failedBatches++;
      log.errors.push(`묶음 ${i / BATCH + 1} 저장: ${String(e.message || e).slice(0, 150)}`);
    }
  }
} catch (e) {
  log.errors.push(String(e.message || e).slice(0, 300));
}
console.log(JSON.stringify(log));
if (DRY) for (const x of sample) console.log(JSON.stringify(x));
if (log.errors.length) {
  if (!DRY) await notify('error', 'Worty 영어 빈 칸 채우기 오류', log.errors.slice(0, 5).join('\n'));
  process.exitCode = 1;
}
