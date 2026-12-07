// 매일 단어 작업 2/2(words.yml, news.mjs 다음): 카드 검토 — 고르기(서버) → 기계 근거(색인) → AI 25개씩 → decide → 고치기·기록.
// 설계 docs/superpowers/specs/2026-10-15-word-review-news-design.md 「2. 검토 규칙」
// 옵션: --dry(서버에 안 씀, 앞 10건 판정을 보여 줌) · --max=N(하루 검토 수, 기본 250) · --max-en=N(영어, 기본 100)
// 영어(12-07): 같은 길로 따로 한 번 더(?lang=en). 근거 색인이 없어 뜻, 예문, 번역만 보고, 내가 넣은 예문과 레벨은 자동으로 안 바꾼다
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { askJson } from '../ai.mjs';
import { ROOT, api, kstDay, notify, requireEnv } from '../admin.mjs';
import { acceptVerdicts, acceptVerdictsEn, adminItem, decide, factsFor, factsForEn, reviewPrompt, reviewPromptEn, summaryText } from './lib.mjs';

const DRY = process.argv.includes('--dry');
const MAX = Number((process.argv.find((a) => a.startsWith('--max=')) || '').slice(6)) || 250;
const MAX_EN = Number((process.argv.find((a) => a.startsWith('--max-en=')) || '').slice(9)) || 100;
const BATCH = 25;
const INDEX_FILE = path.join(ROOT, '.data', 'words-src', 'index.json');

const log = { day: kstDay(), dry: DRY, queued: 0, checked: 0, applied: 0, flagged: 0, failedBatches: 0, errors: [], notes: [], en: null };
const sample = [];

try {
  requireEnv();
  let index = null;
  try {
    index = existsSync(INDEX_FILE) ? JSON.parse(readFileSync(INDEX_FILE, 'utf8')) : null;
  } catch {
    index = null;
  }
  if (!index) log.notes.push('색인 없음 — 관사·복수·레벨은 고치지 않고 확인 필요로');
  await reviewLang('de', MAX, index);
  // 영어는 독일어가 끝난 뒤(독일어 오류로 멈추지 않게 따로 잡는다)
  try {
    await reviewLang('en', MAX_EN, null);
  } catch (e) {
    log.errors.push(`영어: ${String(e.message || e).slice(0, 200)}`);
  }
  // 일요일(KST)엔 주간 요약
  if (!DRY && new Date(Date.now() + 9 * 3600 * 1000).getUTCDay() === 0) {
    await notify('done', 'Worty 단어 주간 요약', summaryText(await api('/api/admin/review-stats')));
  }
} catch (e) {
  log.errors.push(String(e.message || e).slice(0, 300));
}
console.log(JSON.stringify(log));
if (DRY) for (const x of sample) console.log(`· ${x.lemma}: ${x.changes.map((c) => `${c.field} ${c.applied ? '바꿈' : '확인 필요'} ${c.old ?? ''} → ${c.new ?? ''} (${c.why})`).join(' | ')}`);
if (log.errors.length) {
  if (!DRY) await notify('error', 'Worty 카드 검토 오류', log.errors.slice(0, 5).join('\n'));
  process.exitCode = 1;
}

/** 한 언어 검토. index = 독일어 색인(영어는 null) */
async function reviewLang(lang, max, index) {
  const en = lang === 'en';
  const queue = (await api(`/api/admin/review-queue?limit=${max}${en ? '&lang=en' : ''}`)).items;
  const tally = en ? (log.en = { queued: queue.length, checked: 0, applied: 0, flagged: 0 }) : log;
  if (!en) log.queued = queue.length;
  let fails = 0;
  for (let i = 0; i < queue.length; i += BATCH) {
    const batch = queue.slice(i, i + BATCH);
    const facts = new Map(batch.map((w) => [w.id, en ? factsForEn(w) : factsFor(w, index)]));
    let verdicts;
    try {
      const ids = batch.map((w) => w.id);
      verdicts = en ? acceptVerdictsEn(await askJson(reviewPromptEn(batch)), ids) : acceptVerdicts(await askJson(reviewPrompt(batch, (w) => facts.get(w.id))), ids);
      fails = 0;
    } catch (e) {
      // AI 가 붐빔(503 · overloaded)은 실패로 치지 않는다(v14 W1, 11-29) — 답이 없으면 checked 가 안 되어 다음에 다시 온다
      if (/\b503\b|overload|UNAVAILABLE|high demand/i.test(String(e.message))) {
        log.busy = (log.busy ?? 0) + 1;
        if (log.busy >= 3) break;
        continue;
      }
      log.failedBatches++;
      log.errors.push(`${en ? '영어 ' : ''}묶음 ${i / BATCH + 1}: ${String(e.message || e).slice(0, 150)}`);
      if (++fails >= 3) {
        log.errors.push('3묶음 연속 실패 — 오늘 검토 멈춤');
        break;
      }
      continue;
    }
    const items = [];
    for (const w of batch) {
      const v = verdicts.get(w.id);
      if (!v) continue; // 답이 없으면 checked 안 됨 → 다음에 다시
      const d = decide(w, facts.get(w.id), v, new Set(w.reverted));
      tally.checked++;
      tally.applied += d.changes.filter((c) => c.applied).length;
      tally.flagged += d.changes.filter((c) => !c.applied).length;
      if (DRY && d.changes.length && sample.length < 10) sample.push({ lemma: w.lemma, changes: d.changes });
      items.push(adminItem(w, d));
    }
    // 서버 쓰기 실패도 그 묶음만 — 바깥에서 잡았더니 남은 묶음을 다 건너뛰었다(최종 검토 반영)
    if (!DRY && items.length) {
      try {
        await api('/api/admin/words', { method: 'POST', body: { items } });
      } catch (e) {
        log.failedBatches++;
        log.errors.push(`${en ? '영어 ' : ''}묶음 ${i / BATCH + 1} 저장: ${String(e.message || e).slice(0, 150)}`);
      }
    }
  }
}
