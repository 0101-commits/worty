// 매일 아침 PC 에서 한 번 도는 스크립트(작업 스케줄러 → scripts/register-task.ps1).
// 하는 일 둘:
//   1) 글 채우기 — 다가오는 단어(학습 순서 앞쪽) 가운데 한국어 뜻·예문·장면이 빈 것을 AI(Gemini)로 채운다.
//   2) 그림 만들기 — Worker 의 POST /api/admin/draw(Cloudflare Workers AI FLUX.2 klein 4b, 무료 하루 10,000 뉴런 ≈ 100장)로
//      장면이 있는 단어의 그림을 만들어 올린다. 무료 몫을 다 쓰면 429(quota) → 그날은 멈춤.
//      그림 검사 AI(Gemini Flash)가 막히면 그린 그림을 버리지 않고 Worker 의 「검사 대기」(KV pending/<id>.webp)에 맡기고,
//      다음 실행이 맨 먼저 검사해 올린다(scripts/pending.mjs). 대기가 80장이면 그리기를 멈춘다. 탈락 그림은 .data/rejected/ 에 남긴다.
//      매일 이어서 그리다가 그릴 단어가 하나도 안 남으면 「전부 완료」 알림을 한 번 보낸다(새 단어가 들어오면 다시 그림).
// Worker 관리 API 만 쓴다(그림은 wrangler 불필요). 준비물: .env(APP_URL · API_TOKEN), GEMINI_API_KEY(.env 또는 비밀값).
// 되풀이해도 안전하다 — 이미 채워진 단어·그림은 다시 하지 않는다.

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { homedir } from 'node:os';
import sharp from 'sharp';
import { REF_FILE, imagePrompt } from './style.mjs';
import { checkFile } from './imgcheck.mjs';
import { askJson } from './ai.mjs';
import { judgeImages, setJudgeLedger, setDistractorPool } from './judge.mjs';
import { FEEDBACK_FILE, SCENES_FILE, SCENE_MAX, SCENE_RULE_SHORT, addFeedback, bannedIn, classifyWord, fewShotBlock, findDuplicateScene, isObjectScene, isPinned, isTwoPanel, readJsonFile, roleHint, sceneRulesBlock, sceneShapeOk, stripPin, writeJsonFile } from './scene.mjs';
import { dhash, loadHashes, nearDuplicate, saveHashes } from './imghash.mjs';
import { KLEIN4, SCHNELL, DEV, SIZE, ledgerConfig, loadLedger, saveLedger, neuronEstimate, pickModel, hardCandidates, hardSlot, recordDraw, recordAuto, recordJudge, spentToday, dayRec, seedFloor, applyManualDecisions, sentButFailed, startJournal, markHard, setDrawnBy, dropFail } from './ledger.mjs';
import { processPending, sortByVerdict } from './pending.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(path.join(ROOT, '.env'));

const APP_URL = (process.env.APP_URL || '').replace(/\/$/, '');
const TOKEN = process.env.API_TOKEN || '';
const TEXT_AHEAD = Number(process.env.DAILY_TEXT_AHEAD || 60); // 글을 미리 채워 둘 단어 수
// 하루 그림 상한. 10,000 뉴런 ÷ (그림 78 + 참고 그림 입력) — 뜻 검사 탈락 다시 그리기 몫을 남김. 넘치면 429 로 멈출 뿐
const IMAGE_MAX = Number(process.env.DAILY_IMAGE_MAX || 100);
// 하루 그리기 횟수 상한(검사·뜻 탈락 다시 그리기 포함). 계산상 한 번 ≈ 83 뉴런이었는데 대시보드 실측은 ≈ 109
// (10-16·10-17 110번 = 12k, 어림 9,174) → 110번은 무료 10,000 을 넘겼고 10-18·10-19 는 하루 종일 4006 으로 0장.
// 80번 ≈ 8,700(87%). 몫을 끝까지 쓰면 안 된다 — 다 쓴 다음 날도 막힌 적이 있다(10-15, 문서는 「UTC 0시 초기화」)
// 2026-10-30 뉴런 장부(scripts/ledger.mjs)가 하루 예산(10,000 − 여유)을 모델별로 지킨다 → 횟수 상한은 안전망으로만 120(schnell 이 싸서 80번을 넘길 수 있음)
const DRAW_MAX = Number(process.env.DAILY_DRAW_MAX) || 120; // 숫자가 아니면(NaN) 상한이 꺼지지 않게 기본값
// 위 상한은 실행마다가 아니라 하루(UTC = Workers AI 무료 몫 기준)마다. 예전엔 daily.yml guard 가 「오늘 성공한 실행이 있으면」
// 예약 실행을 통째로 건너뛰어, 몫이 막혀 0장 그린 손 실행(다시 검사)만 있던 10-19 저녁에도 그리지 않았다
const DRAW_DAY_FILE = path.join(ROOT, '.data', 'draw-day.json');
// 하루 몫 장부 — 모델별 뉴런 · 모델별 통과 수 · 검사 AI 사용량 · 그림별 그린 모델(ledger.mjs). daily.yml 이 draw-day.json 과 같이 되올린다
const LEDGER_FILE = path.join(ROOT, '.data', 'ledger.json');
// 그리기·그림 검사 한 묶음. 25장이던 10-20 첫 실행은 Gemini Flash 가 5분 시간 초과 3번 → 그린 19장을 못 올리고 멈췄다.
// 묶음이 작으면 판정이 가볍고, 검사 AI 가 막혀도 헛그림이 묶음 하나뿐. Flash 무료 몫(하루 ≈20번) 안: 80 ÷ 10 = 8번 + 다시 그린 것 판정
const BATCH = 10;
// 검사 대기(검사 AI 가 막혀 못 올린 그림) 상한. 이만큼 쌓이면 그리기를 멈춘다 — 검사 AI 가 며칠 막혀도 무한히 쌓이지 않게. 하루 그리기 상한과 같은 80
const PENDING_MAX = Number(process.env.DAILY_PENDING_MAX) || 80;
// 어려운 단어 후보를 하루에 몇 개까지 확인할지(지워진 단어·그림 있는 단어를 건너뛰는 데 드는 앱 요청 상한)
const HARD_SCAN_MAX = 30;
// 자동 검사·판정에서 떨어진 그림(근거용, 장당 수십 KB). 깃허브 실행이면 daily.yml 이 artifact 로 올린다. .data 는 git 제외
const REJECT_DIR = path.join(ROOT, '.data', 'rejected');
const DRY = process.argv.includes('--dry');
const NO_IMAGE = process.argv.includes('--no-image');
const NO_TEXT = process.argv.includes('--no-text');
const NO_JUDGE = process.argv.includes('--no-judge');
// 이미 올라간 그림을 전부 다시 검사(손 실행, daily.yml 의 recheck) — 탈락은 다시 그리기 목록 맨 앞에
const RECHECK = process.argv.includes('--recheck');

const REDO = (process.argv.find((a) => a.startsWith('--redo=')) || '').slice(7).split(',').filter(Boolean);
// 그림체를 바꾼 뒤 예전 그림 id 목록(PC 에만, git 제외). 그림 없는 새 단어보다 먼저 다시 그리고, 다 그리면 빈다
const RESTYLE_FILE = path.join(ROOT, '.data', 'restyle.json');
// 그릴 단어가 다 떨어져 「전부 완료」 알림을 보낸 표시(새 단어가 생기면 지움 → 다시 끝나면 또 알림)
const DONE_FILE = path.join(ROOT, '.data', 'images-done.json');
// 검사용 원본(올리기 전)·뜻 검사 모음 그림. git 제외 폴더
const TMP_DIR = path.join(ROOT, '.data', 'img-tmp');
// v11(2026-11-02): 겹치는 장면 검사용 장면 색인 · 그림 지각 해시 · 사람 결정(few-shot). 전부 .data/ — daily.yml 이 main 에 되올린다
const scenesIdx = readJsonFile(SCENES_FILE, {});
let feedback = readJsonFile(FEEDBACK_FILE, []);
const hashes = loadHashes();
const persistState = () => {
  if (DRY) return;
  writeJsonFile(SCENES_FILE, scenesIdx);
  saveHashes(hashes);
};
const rememberScene = (id, scene) => {
  if (scene) scenesIdx[id] = stripPin(scene).slice(0, SCENE_MAX);
};
const log = { day: kstDay(), started: new Date().toISOString(), text: 0, images: [], failed: [], quota: null, pending: { before: 0, sent: 0, uploaded: 0, rejected: 0, dropped: 0, left: 0 }, rejected_saved: 0 };

try {
  if (!APP_URL || !TOKEN) throw new Error('.env 에 APP_URL · API_TOKEN 이 없다');

  // 1) 글 채우기
  if (!NO_TEXT) {
    const runway = await api(`/api/admin/runway?text=${TEXT_AHEAD}&image=0`);
    if (runway.need_text.length) {
      // AI 가 실패해도(무료 몫 429 등) 그림은 그린다 — 예전에는 여기서 그날 작업 전체가 멈췄다
      try {
        const items = await writeText(runway.need_text);
        if (items.length && !DRY) {
          const r = await api('/api/admin/words', { method: 'POST', body: { items } });
          log.text = r.updated;
        } else log.text = items.length;
        console.log(`글 채움 ${items.length}/${runway.need_text.length}`);
      } catch (e) {
        log.text_error = String(e.message || e).slice(0, 300);
        console.error(`글 채우기 실패 — 그림은 계속: ${log.text_error}`);
        await notify('error', 'Worty 글 채우기 실패', log.text_error);
      }
    } else console.log('글 채울 단어 없음');
  }

  // 2) 그림 만들기
  if (!NO_IMAGE) {
    const budget = IMAGE_MAX;
    const cfg = ledgerConfig();
    // 변경 목록을 켠다 — daily.yml 이 되올릴 때 최신 main 장부에 이번 실행이 한 일만 다시 적용한다(scripts/ledger-replay.mjs).
    // 그래서 장부는 ledger.mjs 함수로만 고친다(직접 ledger.fails[…] = … 은 목록에 안 남아 되올릴 때 빠진다)
    const ledger = startJournal(loadLedger(LEDGER_FILE));
    const utcNow = () => new Date().toISOString().slice(0, 10);
    const saveL = () => {
      if (DRY) return;
      mkdirSync(path.dirname(LEDGER_FILE), { recursive: true });
      saveLedger(LEDGER_FILE, ledger);
    };
    // 검사 AI 사용량을 장부에 적고, 손 실행(workflow_dispatch · 로컬)은 예약 실행 몫을 건드리기 전에 멈춘다(judge.mjs)
    // 장부가 없거나 깨졌으면 「0 뉴런」으로 믿지 않는다 — 오늘 이미 그린 횟수(draw-day.json)로 바닥을 깐다(ledger.mjs seedFloor)
    try {
      const dd = JSON.parse(readFileSync(DRAW_DAY_FILE, 'utf8'));
      const floor = seedFloor(ledger, utcNow(), dd.day === utcNow() ? Number(dd.drawn) || 0 : 0, cfg);
      if (floor) console.log(`장부 없음/깨짐 — 오늘 그린 ${dd.drawn}번으로 뉴런 바닥 ${Math.round(floor)} 적용`);
    } catch { delete ledger.recovered; /* draw-day 도 없으면 정말 첫 실행 */ }
    setJudgeLedger({ ledger, cfg, day: utcNow, save: saveL });
    // 눈가림 객관식(judge.mjs)의 보기 낱말 = 그림이 올라간 단어들(같은 품사·등급을 앞세움). 못 받으면 흔한 낱말로 채운다
    if (!NO_JUDGE) {
      try {
        setDistractorPool((await api('/api/admin/images')).items.map((w) => ({ id: w.id, word: `${w.gender ? w.gender + ' ' : ''}${w.lemma}`, meaning_ko: w.gloss_ko, pos: w.pos, level: w.level })));
      } catch (e) {
        console.error(`보기 낱말 목록 못 받음 — 흔한 낱말로: ${String(e.message || e).slice(0, 120)}`);
      }
    }
    console.log(`장부: 오늘(UTC) 뉴런 ${Math.round(spentToday(ledger, utcNow()))}/${cfg.budget} · ${cfg.manual ? '손 실행(예약 실행 몫 ' + Math.round(cfg.reserve * 100) + '% 남김)' : '예약 실행'}`);
    let quotaOut = false; // 무료 하루 몫을 다 씀(429)
    // 그릴 차례(기획안 v7 C4). --redo 면 그것만. 아니면
    //   ① 예전 그림체 목록 .data/restyle.json
    //   ② 그림 없는 단어(공부 중인 카드 먼저, 그다음 학습 순서 = 오늘 덱의 새 카드가 맨 앞)
    // 오늘 덱을 따로 앞세우던 단계는 뺐다 — ②와 같은 순서인데 검사 탈락(failed) 단어까지 매일 다시 그렸다
    const restyle = existsSync(RESTYLE_FILE) ? JSON.parse(readFileSync(RESTYLE_FILE, 'utf8')) : [];
    const saveRestyle = () => writeFileSync(RESTYLE_FILE, JSON.stringify(restyle));
    // 2026-10-19 사용자 「강아지 다리 5개 같은 오류」 — 판정에 몸 구조를 넣기 전에 올라간 그림을 같은 판정으로 다시 본다.
    // 탈락은 곧바로 그림을 내리고(failed = 머리글자 칸, 결함 그림을 보이지 않게) restyle 맨 앞 → 오늘(몫이 남으면)·다음 날 먼저 다시 그린다.
    // 다시 그려도 두 번 탈락하면 머리글자 칸으로 남는다. 판정이 준 고친 장면(단순한 자세)은 fix 에 두었다가 그날 첫 그리기에 쓴다
    const fix = new Map();
    // 그림 검사 AI(Flash 무료 몫)를 못 씀 → 검사 없이는 올리지 않는다. 그래도 그날 몫까지는 그리고, 자동 검사를 통과한 그림은 「검사 대기」로 맡겨 다음 실행이 먼저 검사한다
    let judgeDown = false;
    // 앱(그림 확인 화면)에서 내린 결정 반영 — 승인은 검사 통과처럼(다시 그리기 목록에서 빼 올라간 그림을 덮어쓰지 않음), 다시 그리기는 검사 탈락 1회.
    // 반영한 기록은 Worker 에서 지운다(못 지우면 다음 실행이 또 반영 — 승인은 되풀이해도 안전, 탈락은 한 번 더 셀 수 있어 지우기 실패는 알린다)
    try {
      const rl = (await api('/api/admin/review-log')).items;
      if (rl.length) {
        const ids = applyManualDecisions(ledger, rl, [restyle, fix]);
        // G7: 사람 결정을 장면과 함께 남긴다(다음 장면 쓰기의 좋은·나쁜 예). 다시 그리기로 정한 단어는 그림이 이미 올라가 있어도 다시 그릴 목록에 넣는다
        for (const x of rl) {
          if (!x.ok && !restyle.includes(x.id)) restyle.push(x.id);
          try {
            const dw = await api(`/api/word/${x.id}`);
            feedback = addFeedback(feedback, { id: x.id, lemma: dw.word.lemma, pos: dw.word.pos, scene: dw.scene_en, ok: x.ok === true });
          } catch { /* 단어를 못 읽으면 그 결정은 예시에서만 빠진다 */ }
        }
        if (!DRY) writeJsonFile(FEEDBACK_FILE, feedback);
        if (!DRY) {
          saveRestyle();
          saveL();
          for (const id of ids) await api(`/api/admin/review-log/${id}`, { method: 'DELETE' }).catch((e) => console.error(`결정 기록 지우기 실패 ${id}: ${String(e.message).slice(0, 120)}`));
        }
        log.manual = { approved: rl.filter((x) => x.ok).length, rejected: rl.filter((x) => !x.ok).length };
        console.log(`앱 결정 반영: 승인 ${log.manual.approved} · 다시 그리기 ${log.manual.rejected}`);
      }
    } catch (e) {
      if (!/→ 404/.test(String(e.message))) console.error(`앱 결정 읽기 실패: ${String(e.message).slice(0, 200)}`); // 404 = 옛 Worker
    }
    if (RECHECK && !REDO.length) {
      // 질의 한 번. /api/words 를 43쪽 넘기던 때는 한 번에 D1 행 읽기 ≈130만 → 하루 무료 5M 을 넘겼다(2026-10-19)
      const have = (await api('/api/admin/images')).items;
      const bad = [];
      let judged = 0;
      for (let i = 0; i < have.length; i += BATCH) {
        const items = [];
        for (const w of have.slice(i, i + BATCH)) {
          try {
            const res = await fetch(`${APP_URL}/img/${w.id}.webp`);
            if (res.ok) items.push({ id: w.id, word: `${w.gender ? w.gender + ' ' : ''}${w.lemma}`, meaning_ko: w.gloss_ko, png: Buffer.from(await res.arrayBuffer()) });
          } catch { /* 한 장 못 받으면 그 장만 건너뜀 */ }
        }
        const v = await judgeImages(items);
        if (!v) {
          judgeDown = true; // 그리기 첫 묶음을 그린 뒤에야 알면 그 묶음 그림 몫을 헛쓴다
          console.log('다시 검사 멈춤 — 그림 검사 AI 를 못 씀(남은 그림은 다음에, 오늘 그린 그림은 판정 없이 검사 대기로)');
          break;
        }
        judged += v.size;
        for (const it of items) {
          const x = v.get(it.id);
          if (x?.ok !== false) continue;
          bad.push(it.id);
          if (x.scene) fix.set(it.id, x.scene);
          console.log(`다시 검사 탈락 ${it.id} ${it.word}: ${x.why}`);
          if (!DRY) await saveRejected(it.id, 'recheck', x.why, it.png);
          if (!DRY) await api(`/api/admin/image/${it.id}?status=failed`, { method: 'PUT' }).catch((e) => console.error(String(e.message).slice(0, 200)));
        }
      }
      for (const id of bad.reverse()) if (!restyle.includes(id)) restyle.unshift(id);
      if (!DRY) saveRestyle();
      log.recheck = { images: have.length, judged, bad: bad.length };
      console.log(`다시 검사 ${judged}/${have.length}장 · 탈락 ${bad.length}장 → 다시 그리기 목록 맨 앞`);
    }
    // 검사 대기 그림부터(2026-10-26 기획 G1) — 어제 검사 AI 가 막혀 맡긴 그림. 통과면 올리고, 탈락이면 고친 장면으로 오늘 첫 그리기
    const pend = await processPending({
      api,
      judge: NO_JUDGE ? async (items) => new Map(items.map((it) => [it.id, { ok: true }])) : judgeImages,
      batch: BATCH,
      wantsNew: (id) => REDO.includes(id) || restyle.includes(id),
      saveRejected: (...a) => (DRY ? undefined : saveRejected(...a)),
      dry: DRY,
    });
    const holdOk = !pend.unavailable; // 대기 길이 안 열리면(Worker 가 옛 판) 예전처럼 검사 못 한 그림은 올리지 않고 내일 다시
    let pendingTotal = pend.left.size; // 대기에 남은 장수(오늘 맡긴 것도 더한다)
    let pendingSentToday = 0; // 오늘 이 실행이 대기에 맡긴 장수 — 어제 대기는 그리기 제한에서 뺀다(2026-10-29 데드락 수정)
    let inflight = 0; // 이번 묶음에서 그렸고 곧 대기로 갈 장수(검사 AI 가 막힌 줄 알 때만) — 상한을 묶음 중간에도 지키려고
    if (pend.judgeDown) judgeDown = true;
    // 대기에서 판정 난 그림도 그린 모델에 붙인다(drawn_by)
    for (const id of pend.uploaded) recordJudge(ledger, id, ledger.drawn_by[id], true);
    for (const id of pend.rejected) recordJudge(ledger, id, ledger.drawn_by[id], false);
    saveL();
    for (const [id, sc] of pend.fix) fix.set(id, sc);
    for (const id of pend.uploaded) if (restyle.includes(id)) restyle.splice(restyle.indexOf(id), 1);
    for (const id of pend.gaveUp) {
      // 고친 장면 없이 탈락 — 다시 그리기 탈락과 같은 규칙: 새 단어만 실패 표시, 예전 그림체 목록이면 예전 그림을 두고 목록에서 뺌
      if (!REDO.includes(id) && !restyle.includes(id)) await api(`/api/admin/image/${id}?status=failed`, { method: 'PUT' }).catch((e) => console.error(String(e.message).slice(0, 200)));
      if (restyle.includes(id)) {
        restyle.splice(restyle.indexOf(id), 1);
        (log.restyle_gave_up ??= []).push(id);
      }
    }
    if (!DRY) saveRestyle();
    Object.assign(log.pending, { before: pend.total, uploaded: pend.uploaded.length, rejected: pend.rejected.length, dropped: pend.dropped.length });
    const redo = new Set(REDO.length ? REDO : restyle);
    const ids = [];
    const hard = new Set();
    // 대기에 있는 단어는 다시 그리지 않는다(그리기 몫 이중 사용)
    const add = (list) => {
      for (const id of list) if (ids.length < budget && !ids.includes(id) && !pend.left.has(id)) ids.push(id);
    };
    if (REDO.length) add(REDO);
    else if (budget > 0) {
      add(pend.front);
      add(restyle);
      // 검사 두 번 탈락한 어려운 단어 — 참고 그림 있는 큰 모델로 하루 hardMax 개까지(G3). 맨 앞에 둔다
      // 지워진 단어(404)·그사이 그림이 생긴 단어는 장부에서 빼고 다음 후보로 넘어간다.
      // 빼지 않으면 날마다 같은 맨 앞 단어에서 몫이 사라진다(11-09~11-15 w0009 에 막혀 큰 모델 0장)
      const hardList = [];
      let hardScanned = 0;
      // v13 G3: 배우는 카드 중 그림 실패(글 카드)로 남은 단어도 큰 모델 후보로 — 장부(fails)에 없는 옛 실패가 많다(76장).
      // 큰 모델로 한 번 그린 단어(hard_tried)는 빼서 날마다 같은 단어에 몫이 가지 않게
      const failedLearning = (await api('/api/admin/runway?text=0&scope=learning&status=failed&image=60').catch(() => ({ need_image: [] }))).need_image
        .map((w) => w.id)
        .filter((id) => !ledger.hard_tried[id]);
      for (const id of [...new Set([...failedLearning, ...hardCandidates(ledger, cfg)])]) {
        // 배우는 카드를 앞세우려고 hardMax 의 세 배까지 훑은 뒤 골라 자른다(아래)
        if (hardList.length >= cfg.hardMax * 3 || hardScanned >= HARD_SCAN_MAX) break;
        if (pend.left.has(id) || ids.includes(id)) continue;
        hardScanned++;
        let d;
        try {
          d = await api(`/api/word/${id}`);
        } catch (e) {
          if (!/→ 404/.test(String(e.message))) throw e;
        }
        if (!d || d.word.image) {
          dropFail(ledger, id);
          (log.hard_dropped ??= []).push(id);
          continue;
        }
        hardList.push({ id, learning: !(d.card.state === 0 && !d.card.introduced_at) });
      }
      // v13 G3: 배우는 카드를 먼저(검사 두 번 떨어져 글 카드로 남은 배운 카드 90장)
      hardList.sort((a, b) => Number(b.learning) - Number(a.learning));
      hardList.splice(0, hardList.length, ...hardList.map((x) => x.id));
      hardList.length = Math.min(hardList.length, cfg.hardMax);
      if (log.hard_dropped) console.log(`어려운 단어 목록에서 뺌(지워졌거나 그림 있음) ${log.hard_dropped.length}개: ${log.hard_dropped.join(',')}`);
      for (const id of hardList) hard.add(id);
      ids.unshift(...hardList.filter((id) => !pend.left.has(id) && !ids.includes(id)));
      // 결정 D2(v13): 서버 그림은 배우는 카드 · 다음 30일(150개) 안 단어만 — 나머지는 Kaggle(그림의 90%)이 그린다
      if (budget > ids.length) add((await api(`/api/admin/runway?text=0&scope=learning&ahead=150&image=${budget - ids.length + 5 + pend.left.size}`)).need_image.map((w) => w.id));
    }
    if (DRY) console.log(`[dry] 그릴 차례(다시 그리기 ${ids.filter((id) => redo.has(id)).length}): ${ids.join(',')}`);
    const need = [];
    for (const id of ids) {
      let d;
      try {
        d = await api(`/api/word/${id}`);
      } catch (e) {
        if (/→ 404/.test(String(e.message))) continue; // 카드 행이 없는 단어는 건너뜀
        throw e;
      }
      if (hard.has(id) && d.word.image) continue; // 그사이 그림이 생긴 어려운 단어
      need.push({ ...d.word, scene_en: d.scene_en, hard: hard.has(id) }); // 새 장면을 못 쓰면 이 장면으로
    }
    console.log(`오늘 그림 ${need.length}장(상한 ${budget})`);
    mkdirSync(TMP_DIR, { recursive: true });
    // 참고 그림(보르티 생김새 고정). Worker 가 못 받으면 그날은 없이 그린다
    let ref = existsSync(REF_FILE) ? readFileSync(REF_FILE).toString('base64') : null;
    let refWorked = false; // 오늘 참고 그림으로 한 장이라도 그려졌나(끊긴 뒤 그린 그림을 다시 그릴지 가름)
    // model = 장부가 고른 모델(ledger.mjs). 돌려주는 model 은 Worker 가 알려 준 실제 모델(x-draw-model, 옛 Worker 는 헤더가 없어 klein-4b) — 장부는 그것으로 적는다
    // schnell 은 참고 그림 입력이 없다 → 보르티 생김새를 글로 더 강하게 적고, 정사각 그림은 흰 바탕에 4:3 으로 앉힌다
    // 요청을 보낼 때마다(재시도 포함) 그 순간의 UTC 날짜로 예산을 다시 확인하고, 보냈다면 성공·실패와 상관없이 어림 뉴런을 장부에 적는다
    // (시간 초과·5xx 는 서버가 이미 그렸을 수 있다 · 그린 뒤 sharp 가 실패해도 뉴런은 나갔다). 4xx(요청 오류·429 몫 소진)는 그리지 않았으니 안 적는다
    const gate = (model, withRef) => {
      if (stopped()) throw Object.assign(new Error('stopped'), { gate: true });
      if (neuronEstimate(model, cfg, { ref: withRef }) > cfg.budget - spentToday(ledger, utcNow())) {
        budgetOut = true;
        log.quota = 'budget';
        throw Object.assign(new Error('budget'), { gate: true });
      }
    };
    const charge = (day, model, withRef) => {
      recordDraw(ledger, day, model, neuronEstimate(model, cfg, { ref: withRef }));
      saveL();
      checked++;
      drawnDay[day] = (drawnDay[day] ?? 0) + 1;
      saveDrawDay(day);
    };
    const drawOnce = async (scene, model) => {
      const gen = async () => {
        const useRef = !!ref && model !== SCHNELL && !isObjectScene(scene); // 판 4 과제 22: 사물 장면은 보르티 참고 그림 없이
        gate(model, useRef);
        const day = utcNow();
        const [width, height] = SIZE[model];
        const steps = model === SCHNELL ? cfg.schnellSteps : model === DEV ? cfg.devSteps : undefined;
        let r;
        try {
          r = await api('/api/admin/draw', { method: 'POST', body: { prompt: imagePrompt(scene, useRef, model === SCHNELL), width, height, model, ...(steps ? { steps } : {}), ...(useRef ? { ref } : {}) }, bin: 'meta' });
        } catch (e) {
          if (sentButFailed(e)) charge(day, model, useRef); // 보낸 뒤 시간 초과·5xx
          throw e;
        }
        charge(day, r.model, useRef && r.model !== SCHNELL);
        if (useRef) refWorked = true;
        let png = r.buf;
        if (r.model === SCHNELL) png = await sharp(png).resize(1024, 768, { fit: 'contain', background: '#fff' }).jpeg({ quality: 92 }).toBuffer();
        return { png, model: r.model, ref: useRef && r.model !== SCHNELL };
      };
      try {
        return await gen();
      } catch (e) {
        // 생성 실패면 5초 뒤 한 번 더. 무료 몫을 다 쓰면(429) 다시 요청하지 않고 그대로 던진다
        if (e.gate || /→ 429/.test(String(e.message))) throw e;
        console.error(`다시 요청: ${String(e.message || e).slice(0, 120)}`);
        await new Promise((r) => setTimeout(r, 5000));
        try {
          return await gen();
        } catch (e2) {
          if (e2.gate || !ref || model === SCHNELL || /→ 429/.test(String(e2.message))) throw e2;
          log.ref_error = String(e2.message || e2).slice(0, 200);
          console.error(`참고 그림 없이 다시: ${log.ref_error}`);
          ref = null;
          return gen();
        }
      }
    };
    let checked = 0;
    let drawnBefore = 0; // 이 실행이 시작할 때 오늘 앞선 실행이 그린 횟수
    try {
      const d = JSON.parse(readFileSync(DRAW_DAY_FILE, 'utf8'));
      if (d.day === utcNow()) drawnBefore = Number(d.drawn) || 0;
    } catch { /* 없으면 0 */ }
    // 날짜(UTC)별 그린 횟수 — 그릴 때마다 그 순간의 날짜로 센다(자정을 넘기면 새 날 몫 0 부터)
    const drawnDay = { [utcNow()]: drawnBefore };
    // 한 번 그릴 때마다 적어 둔다 — 도중에 죽어도 다음 실행이 쓴 몫을 안다
    const saveDrawDay = (day) => { if (!DRY) writeFileSync(DRAW_DAY_FILE, JSON.stringify({ day, drawn: drawnDay[day] })); };
    if (drawnBefore) console.log(`오늘(UTC) 앞선 실행이 ${drawnBefore}번 그림 — 남은 몫 ${Math.max(0, DRAW_MAX - drawnBefore)}번`);
    let ocrSkipped = 0;
    let budgetOut = false; // 오늘 뉴런 예산(장부)을 다 씀
    let errStreak = 0; // 단어 탓이 아닌 오류(용량 부족·서버 오류)가 잇따르면 그날은 멈춤
    // 그리기 상한에 닿으면 남은 단어·뜻 탈락 다시 그리기는 내일로(실패 표시 안 함)
    // UTC 자정을 넘겨도 멈추지 않는다 — 그림마다 그 순간의 날짜로 횟수·뉴런을 적고 예산도 그 날 몫으로 다시 본다
    // 검사 AI 가 막혔어도(judgeDown) 그리기는 계속한다 — 대기가 상한(PENDING_MAX)에 닿거나 대기 길이 없을 때만 멈춤
    const stopped = () => quotaOut || budgetOut || (judgeDown && !holdOk) || pendingSentToday + inflight >= PENDING_MAX || errStreak >= 3 || (drawnDay[utcNow()] ?? 0) >= DRAW_MAX;
    // 한 단어 그리기 + 자동 검사(C5). 탈락이면 한 번만 다시. → {png, check, why} · 그리기 오류면 null(실패 표시 안 함, 내일 다시)
    const drawChecked = async (w, scene) => {
      let png = null, check = null, why = [], used = null;
      // 어려운 단어는 큰 모델(참고 그림 있음)로 한 번만 — 몫이 없으면 보통 단어처럼
      const hardCost = w.hard ? hardSlot(ledger, utcNow(), cfg) : null;
      try {
        for (let attempt = 1; attempt <= (hardCost ? 1 : 2) && !png; attempt++) {
          const pick = hardCost ? { model: cfg.hardModel } : pickModel(ledger, utcNow(), cfg);
          if (!pick) { budgetOut = true; log.quota = 'budget'; return null; } // 오늘 뉴런 예산 소진 → 멈춤(내일 다시)
          if (hardCost) markHard(ledger, w.id, utcNow());
          const r = await drawOnce(scene, pick.model);
          const p = r.png;
          used = r.model;
          // 실측: 가끔 새까만 그림이 온다(w0010, 편차 0)
          const { channels } = await sharp(p).stats();
          if (channels.every((c) => c.stdev < 4)) { why = ['blank_image']; continue; }
          const tmp = path.join(TMP_DIR, `${w.id}-${attempt}.jpg`);
          writeFileSync(tmp, p);
          check = await checkFile(tmp, p);
          try { unlinkSync(tmp); } catch { /* 지우기 실패는 무시 */ }
          if (check.chars === null) ocrSkipped++;
          // G5(b): 다른 단어의 그림과 거의 같은 그림이면 탈락(지각 해시). 통과하면 해시를 적어 둔다
          if (check.ok) {
            const h = await dhash(p);
            const near = nearDuplicate(w.id, h, hashes);
            if (near) { check.ok = false; check.why = [`dup_image ${near.id} d=${near.dist}`]; } else hashes[w.id] = h;
          }
          if (check.ok) {
            png = p;
            recordAuto(ledger, used, true);
            setDrawnBy(ledger, w.id, used);
          } else {
            why = check.why;
            console.log(`그림 ${w.id} ${w.lemma} 검사 탈락(${why.join(', ')})${attempt === 1 ? ' → 한 번 더' : ''}`);
            await saveRejected(w.id, 'check', why.join('+'), p);
          }
        }
      } catch (e) {
        if (e.gate) return null; // 예산·상한에 막혀 보내지 않음 — 단어 탓이 아니니 내일 다시
        quotaOut = /→ 429/.test(String(e.message));
        if (quotaOut) { log.quota = 'out'; return null; }
        log.failed.push({ id: w.id, error: String(e.message || e).slice(0, 300) });
        errStreak++;
        return null;
      }
      errStreak = 0;
      return { png, check, why, model: used };
    };
    const toJudge = (d) => ({ id: d.w.id, word: `${d.w.gender ? d.w.gender + ' ' : ''}${d.w.lemma}`, meaning_ko: d.w.gloss_ko, pos: d.w.pos, level: d.w.level, scene: d.scene, png: d.png });
    log.meaning = { judged: 0, retried: 0, failed: 0 };

    // BATCH 단어씩: 장면 쓰기(AI) → 그리기 → 뜻 검사(AI) → 탈락은 고친 장면으로 한 번 더 → 올리기.
    // 장면은 그리기 직전에 묶음마다 — 무료 몫이 바닥이면 헛쓰는 장면이 한 묶음뿐
    for (let i = 0; i < need.length && !stopped(); i += BATCH) {
      const batch = need.slice(i, i + BATCH);
      // --dry 도 장면은 써 본다(저장·그리기는 안 함) → 장면 규칙 점검용
      const briefs = await writeScenes(batch);
      for (const w of batch) if (fix.has(w.id)) briefs.set(w.id, fix.get(w.id)); // 다시 검사가 준 몸 구조용 장면이 먼저
      if (briefs.size && !DRY) await api('/api/admin/words', { method: 'POST', body: { items: [...briefs].map(([id, scene_en]) => ({ id, scene_en })) } });
      for (const [id, sc] of briefs) rememberScene(id, sc);
      persistState();
      console.log(`새 장면 ${briefs.size}/${batch.length}`);
      const done = [];
      for (const w of batch) {
        if (stopped()) break;
        const scene = briefs.get(w.id) || w.scene_en;
        if (!scene) continue;
        if (DRY) { console.log(`[dry] ${w.id} ${w.lemma}: ${scene}`); continue; }
        const t0 = Date.now();
        const r = await drawChecked(w, scene);
        if (r) done.push({ w, scene, t0, ...r });
        if (judgeDown && !NO_JUDGE) inflight = done.filter((d) => d.png).length;
      }
      // 그림 검사 = 뜻(2026-10-14 사용자 「그림이 단어 뜻과 안 이어진다」) + 몸 구조(2026-10-19 「다리 5개」).
      // AI 가 판정을 못 하면(null) 예전엔 통과였다 → 검사 없이 올리면 안 되니 그 그림은 「검사 대기」로 맡긴다(다음 실행이 먼저 검사).
      // 판정은 왔는데 그 그림만 빠진 것(모델이 n 을 빠뜨림)도 검사 안 된 그림이라 같다. 막혔다는 걸 안 뒤로는 판정을 부르지 않고(헛 호출·재시도 대기) 자동 검사 통과분을 곧장 대기로
      // 대기 길이 없으면(holdOk 아님) 예전처럼 올리지 않고 내일 다시(defer) + 그날 그리기도 멈춤
      const hold = (list) => {
        if (!list.length) return;
        for (const d of list) {
          if (holdOk) d.hold = true;
          else { d.png = null; d.defer = true; }
        }
        log.meaning.unjudged = (log.meaning.unjudged ?? 0) + list.length;
        console.log(`그림 검사 못 받음 — ${list.length}장은 ${holdOk ? '검사 대기로 맡김' : '올리지 않고 내일 다시'}`);
      };
      if (!NO_JUDGE) {
        const first = done.filter((d) => d.png);
        let again = [];
        if (judgeDown) hold(first);
        else {
          const v1 = await judgeImages(first.map(toJudge));
          const s1 = sortByVerdict(first, v1);
          if (s1.down) judgeDown = true;
          hold(s1.hold);
          log.meaning.judged += v1?.size ?? 0;
          for (const d of first) if (v1?.get(d.w.id)) recordJudge(ledger, d.w.id, d.model, v1.get(d.w.id).ok !== false);
          again = s1.reject;
          for (const d of again) {
            const v = v1.get(d.w.id);
            console.log(`그림 ${d.w.id} ${d.w.lemma} 뜻 탈락(${v.why}) → 고친 장면으로 한 번 더`);
            await saveRejected(d.w.id, 'meaning', v.why, d.png);
            d.png = null;
            d.why = [`meaning: ${v.why}`];
            // 몫 소진·서버 오류로 다시 그리지 못하면 단어 탓이 아니니 내일 다시(실패 표시 안 함)
            if (stopped()) { d.defer = true; continue; }
            const newScene = v.scene || (await writeScenes([{ ...d.w, scene_en: d.scene }], { why: v.why })).get(d.w.id);
            if (!newScene) continue;
            v.scene = newScene;
            log.meaning.retried++;
            const r = await drawChecked(d.w, v.scene);
            if (!r) d.defer = true;
            else if (r.png) Object.assign(d, { png: r.png, check: r.check, scene: v.scene, rescene: true, pending: true, model: r.model });
          }
        }
        const redrawn = again.filter((d) => d.pending);
        if (judgeDown) hold(redrawn);
        else if (redrawn.length) {
          const v2 = await judgeImages(redrawn.map(toJudge));
          const s2 = sortByVerdict(redrawn, v2);
          if (s2.down) judgeDown = true;
          hold(s2.hold);
          for (const d of redrawn) if (v2?.get(d.w.id)) recordJudge(ledger, d.w.id, d.model, v2.get(d.w.id).ok !== false);
          saveL();
          for (const d of s2.reject) {
            const v = v2.get(d.w.id);
            await saveRejected(d.w.id, 'meaning', v.why, d.png);
            d.png = null;
            d.why = [`meaning: ${v.why}`];
          }
        }
        for (const d of redrawn) d.pending = false;
      }
      // 검사 대기로 맡길 그림(고친 장면으로 다시 그린 것이면 장면도 그것으로 — 그림·장면이 같은 것을 가리키게)
      for (const d of done.filter((x) => x.hold && x.png)) {
        const { w } = d;
        try {
          await api(`/api/admin/pending/${w.id}`, { method: 'PUT', raw: await toWebp(d.png), headers: { 'content-type': 'image/webp' } });
        } catch (e) {
          log.failed.push({ id: w.id, error: `pending: ${String(e.message || e).slice(0, 200)}` });
          d.png = null; d.defer = true; d.hold = false; // 맡기지 못한 그림은 버림 — 내일 다시
          continue;
        }
        pendingTotal++;
        pendingSentToday++;
        log.pending.sent++;
        if (d.rescene) rememberScene(w.id, d.scene);
        if (d.rescene) await api('/api/admin/words', { method: 'POST', body: { items: [{ id: w.id, scene_en: d.scene }] } }).catch((e) => console.error(String(e.message).slice(0, 200)));
        console.log(`그림 ${w.id} ${w.lemma} 검사 대기로 맡김(대기 ${pendingTotal}장)`);
      }
      inflight = 0;
      for (const d of done) {
        const { w } = d;
        if (d.hold && d.png) continue; // 위에서 검사 대기로 맡김
        if (!d.png) {
          if (d.defer) continue;
          if (d.why?.[0]?.startsWith('meaning')) log.meaning.failed++;
          log.failed.push({ id: w.id, error: d.why?.join(', ') || 'no_image', check: d.check });
          // 다시 그리기면 있던 그림을 지킨다. 새 단어만 실패 표시(머리글자 칸)
          // G2: 두 칸 장면이 세 번 탈락(장부 fails ≥ 3)하면 그림 없는 단어(status=text → 예문 카드)로 — 다시 그리지 않는다
          const textOnly = isTwoPanel(d.scene || w.scene_en) && (ledger.fails[w.id] ?? 0) >= 3;
          if (textOnly) (log.text_only ??= []).push(w.id);
          if (!redo.has(w.id) || textOnly) await api(`/api/admin/image/${w.id}?status=${textOnly ? 'text' : 'failed'}`, { method: 'PUT' }).catch((e) => console.error(String(e.message).slice(0, 200)));
          // 예전 그림체 목록에서 탈락하면 예전 그림을 두고 목록에서 뺀다 — 같은 단어에 매일 그리기 몫을 쓰지 않게
          if (restyle.includes(w.id)) {
            restyle.splice(restyle.indexOf(w.id), 1);
            saveRestyle();
            (log.restyle_gave_up ??= []).push(w.id);
          }
          continue;
        }
        const webp = await toWebp(d.png);
        try {
          await api(`/api/admin/image/${w.id}`, { method: 'PUT', raw: webp, headers: { 'content-type': 'image/webp' } });
        } catch (e) {
          // 올리기 하나가 실패해도 나머지는 계속
          log.failed.push({ id: w.id, error: `upload: ${String(e.message || e).slice(0, 200)}` });
          continue;
        }
        // 뜻 검사가 고친 장면으로 그렸으면 장면도 그것으로(그림·장면이 같은 것을 가리키게). 실패해도 그림은 올라갔으니 계속
        if (d.rescene) rememberScene(w.id, d.scene);
        if (d.rescene) await api('/api/admin/words', { method: 'POST', body: { items: [{ id: w.id, scene_en: d.scene }] } }).catch((e) => console.error(String(e.message).slice(0, 200)));
        if (restyle.includes(w.id)) restyle.splice(restyle.indexOf(w.id), 1);
        // 참고 그림이 중간에 끊긴 뒤 그린 그림은 생김새가 다를 수 있어 나중에 다시 그리게 목록에 둔다.
        // 처음부터 안 먹힌 날은 넣지 않는다(매일 같은 단어만 다시 그리며 새 단어가 막히지 않게)
        if (!ref && refWorked) restyle.push(w.id);
        saveRestyle();
        const { edgeWhite, top4, black, chars } = d.check;
        log.images.push({ id: w.id, lemma: w.lemma, kb: +(webp.length / 1024).toFixed(1), sec: +((Date.now() - d.t0) / 1000).toFixed(1), rescene: !!d.rescene, check: { edgeWhite, top4, black, chars } });
        console.log(`그림 ${w.id} ${w.lemma} ${(webp.length / 1024).toFixed(1)}KB ${((Date.now() - d.t0) / 1000).toFixed(0)}초${d.rescene ? ' (고친 장면)' : ''}`);
      }
    }
    persistState();
    // G15: 검사 통과율(생성 1번 = 1건)
    log.checks = { drawn: checked, drawn_before: drawnBefore, draw_max: DRAW_MAX, passed: log.images.length, rate: checked ? +(log.images.length / checked).toFixed(2) : null, ocr_skipped: ocrSkipped, ref: !!ref };
    // 뉴런 어림 — 대시보드 실측 한 장 ≈ 109(계산 83.4 의 1.3배, 2026-10-19). 실패 요청은 안 셈
    log.neurons_est = Math.round(spentToday(ledger, utcNow()));
    log.ledger = { day: utcNow(), budget: cfg.budget, ...dayRec(ledger, utcNow()), stats: ledger.stats, hard_pending: hardCandidates(ledger, cfg).length };
    saveL();

    // 진행률 · 전부 완료 알림(그릴 단어가 하나도 안 남은 첫날 한 번)
    // 남은 것 = 그림 없는 단어 + 글(장면)이 아직 빈 단어 + 예전 그림체 목록. 이 블록이 실패해도 백업은 한다
    if (!DRY && !REDO.length) {
      try {
        const st = await api('/api/stats');
        const rw = await api('/api/admin/runway?text=1&image=1');
        const left = rw.need_image.length + rw.need_text.length + restyle.length;
        log.progress = { images: st.images, words: st.total_words, left_any: left > 0 };
        console.log(`그림 진행 ${st.images}/${st.total_words}`);
        if (left === 0 && !existsSync(DONE_FILE)) {
          const sent = await notify('done', 'Worty 카드 그림 전부 완료', `그림 ${st.images}/${st.total_words}장(나머지는 검사 탈락 표시). 새 단어가 들어오면 매일 작업이 이어서 그린다.`);
          if (sent) writeFileSync(DONE_FILE, JSON.stringify({ day: log.day, images: st.images, words: st.total_words }));
        } else if (left > 0 && existsSync(DONE_FILE)) unlinkSync(DONE_FILE);
      } catch (e) {
        log.progress_error = String(e.message || e).slice(0, 200);
      }
    }

    // 막힘 알림(2026-10-26 G3) — 한 실행에 한 통. 검사 못 해 대기로 맡긴 그림이 생겼거나, 대기에서 검사 AI 가 계속 막혔거나,
    // 그림을 그렸는데 올린 그림이 0장이면. 예전엔 0장 올린 날도 Actions 는 success 에 알림도 없었다(10-21~25 나흘)
    log.pending.left = pendingTotal;
    console.log(`검사 대기 ${pendingTotal}장(이번에 맡김 ${log.pending.sent} · 대기에서 올림 ${log.pending.uploaded} · 탈락 ${log.pending.rejected} · 정리 ${log.pending.dropped})`);
    const uploadedToday = log.images.length + log.pending.uploaded;
    const blocked = log.pending.sent > 0 || (judgeDown && pendingTotal > 0);
    // 결정 D2(v13) 뒤 서버는 하루 몇 장(배우는 카드 · 어려운 단어)만 그려 0장인 날이 흔하다 → 6번 넘게 그리고도 0장일 때만
    if (!DRY && (blocked || (checked >= 6 && uploadedToday === 0))) {
      const head = `대기 ${pendingTotal}장 · 오늘 올림 ${uploadedToday}장`;
      await notify('error', blocked ? 'Worty 그림 검사 막힘' : 'Worty 오늘 올린 그림 0장', blocked ? `${head} · 다음 실행에서 먼저 검사` : `${head} · 그린 ${checked}번 모두 검사 탈락·실패(Actions 의 rejected 그림 확인)`);
    }
  }

  // 3) DB 백업 — backup/ 에 30개 보관(공개 저장소엔 올리지 않음). 앱 DB 가 Supabase(DB_BACKEND=pg, 10-30~)면 PC 의
  //    ~/.secrets/worty-supabase.env 로 읽어 D1 내보내기와 같은 꼴로 쓴다(scripts/db/pg.mjs). d1 이면 예전처럼 wrangler 로 내려받는다
  if (!DRY && !process.argv.includes('--no-backup')) {
    try {
      const dir = path.join(ROOT, 'backup');
      mkdirSync(dir, { recursive: true });
      const sql = path.join(dir, `${log.day}.sql`);
      const pgdb = await import('./db/pg.mjs');
      const be = pgdb.backend();
      if (be === 'pg') {
        const { TABLES } = await import('./db/d1-to-pg.mjs');
        log.backup_rows = await pgdb.dumpPg(sql, Object.keys(TABLES));
      }
      const args = [path.join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js'), 'd1', 'export', 'worty', '--remote', `--output=${sql}`];
      // 로그인 토큰이 만료돼 이 실행 안에서 갱신되면 갓 받은 토큰이 바로 안 먹혀 「Authentication error [code: 10000]」 (10-15 12:00, 3분 뒤 같은 명령은 됨) → 15초 뒤 1번 더
      for (let i = 0; be === 'd1'; i++) {
        try {
          execFileSync(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 5 * 60 * 1000, windowsHide: true });
          break;
        } catch (e) {
          // wrangler 오류 = 「✘ [ERROR] …」 줄 + 다음 줄 코드
          const lines = String(e.stderr || e.message).replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
          const at = lines.findIndex((s) => s.includes('[ERROR]'));
          const why = (at < 0 ? lines.slice(-2) : lines.slice(at, at + 2)).join(' / ');
          if (i) throw new Error(why);
          console.error(`백업 재시도: ${why}`);
          await new Promise((r) => setTimeout(r, 15000));
        }
      }
      writeFileSync(`${sql}.gz`, gzipSync(readFileSync(sql)));
      unlinkSync(sql);
      const old = readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}\.sql\.gz$/.test(f)).sort().slice(0, -30);
      for (const f of old) unlinkSync(path.join(dir, f));
      log.backup = `${log.day}.sql.gz`;
      console.log(`백업 backup/${log.backup}`);
      // 못 알려도 백업은 된 것이다 — 다음 백업이 다시 알린다
      await api('/api/admin/backup-done', { method: 'POST' }).catch((e) => console.error(`백업 시각 알리기 실패: ${e.message}`));
    } catch (e) {
      log.backup_error = String(e.message || e).slice(0, 300);
      await notify('error', 'Worty 백업 실패', `${log.backup_error}\n→ PC 에서 ~/.secrets/worty-supabase.env(pg) 또는 npx wrangler login(d1) 확인`);
    }
  }
} catch (e) {
  log.error = String(e.stack || e);
  console.error(log.error);
  await notify('error', `Worty 매일 작업 실패`, String(e.message || e).slice(0, 500));
  process.exitCode = 1;
} finally {
  log.finished = new Date().toISOString();
  const dir = path.join(ROOT, 'backup', 'daily');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, `${log.day}.json`), JSON.stringify(log, null, 2));
  console.log(JSON.stringify({ text: log.text, images: log.images.length, failed: log.failed.length, quota: log.quota, meaning: log.meaning, pending: log.pending, progress: log.progress, neurons_est: log.neurons_est }));
}

// ── AI(Gemini)로 글 채우기 ──────────────────────────────────────────────
async function writeText(words) {
  const list = words.map((w) => ({ id: w.id, lemma: w.lemma, pos: w.pos, gender: w.gender, level: w.level, gloss_en: w.gloss_en, class_hint: classifyWord(w), ...(roleHint(w.lemma) ? { role_hint: roleHint(w.lemma) } : {}) }));
  const prompt = `You write Korean learning content for German vocabulary (learner: Korean speaker, level B1~B2). For EACH item below return one object:
{"id": "<same id>", "gloss_ko": "짧은 한국어 뜻 1~3개, 쉼표 구분, 20자 이내(명사는 관사 없이 명사형, 동사는 ~하다 형)", "example_de": "B1~B2 수준의 자연스러운 독일어 예문 1문장, 70자 이내, 표제어(활용형 가능) 포함", "example_ko": "예문의 자연스러운 한국어 번역, 40자 이내, ~해요체", "scene_en": "${SCENE_RULE_SHORT}"}
Output ONLY a JSON array (no prose, no code fence) with exactly ${list.length} objects in the same order.
Items: ${JSON.stringify(list)}`;
  const arr = await askJson(prompt);
  const ids = new Set(list.map((w) => w.id));
  const items = [];
  for (const o of arr) {
    if (!o || !ids.has(o.id)) continue;
    const it = { id: o.id };
    if (typeof o.gloss_ko === 'string' && o.gloss_ko.trim()) it.gloss_ko = o.gloss_ko.trim().slice(0, 40);
    if (typeof o.example_de === 'string' && o.example_de.trim() && o.example_de.length <= 90) {
      it.example_de = o.example_de.trim();
      if (typeof o.example_ko === 'string' && o.example_ko.trim()) it.example_ko = o.example_ko.trim().slice(0, 80);
    }
    if (typeof o.scene_en === 'string' && sceneShapeOk(o.scene_en) && !bannedIn(o.scene_en).length) it.scene_en = o.scene_en.trim().slice(0, SCENE_MAX);
    if (Object.keys(it).length > 1) items.push(it);
  }
  return items;
}

// ── AI(Gemini)로 그림 장면 쓰기 ─────────────────────────────────────────────
// 2026-10-14 실측(35장 검토): 장면에 장소 + 소품 3개 + 조연까지 넣으면 4b 모델이 소품을 빼먹고 보르티만 크게 그려
// 뜻 단서가 사라졌다(los 의 기차 · verschwinden 의 빈 열쇠걸이 · einzig 의 무리 · Entscheidung 의 갈림길). → 짧게, 뜻을 맡은 물건 하나를 맨 앞에.
// 2026-10-16 사용자 「그림이 예문 장면이 됨 — 단어 자체를 그려야」 → 예문은 넘기지 않고 단어·품사·뜻만으로 장면을 쓴다.
// 2026-11-02 v11(G1·G2·G3·G5·G7): 낱말 종류별 규칙(scene.mjs) · 추상어는 두 칸 장면 · 금지 소품/기호 · 겹치는 장면 거절(색인 .data/scenes.json) · 사람 결정 예시(few-shot).
// [pin] 으로 시작하는 장면(사람이 쓴 것, redraw_v11.sql)은 다시 쓰지 않는다. opts.why = 이 단어 그림이 탈락한 까닭(다시 쓸 때 AI 에게 알림)
async function writeScenes(words, { why = null } = {}) {
  const out = new Map();
  const todo = words.filter((w) => !isPinned(w.scene_en));
  if (!todo.length) return out;
  const list = todo.map((w) => ({
    id: w.id,
    word: `${w.gender ? w.gender + ' ' : ''}${w.lemma}`,
    pos: w.pos,
    meaning_ko: w.gloss_ko,
    class_hint: classifyWord(w),
    ...(roleHint(w.lemma) ? { role_hint: roleHint(w.lemma) } : {}),
    ...(why ? { old_scene: stripPin(w.scene_en ?? ''), rejected_because: why } : {}),
  }));
  const shots = fewShotBlock(feedback, [...new Set(list.map((x) => x.class_hint))]);
  const ask = async (items, notes = '') => {
    const prompt = `You write image scenes for German vocabulary flashcards. Each card shows the German word, its Korean meaning and a simple doodle. The doodle illustrates the WORD ITSELF — its core dictionary meaning, the way a picture dictionary would — never a particular sentence or story.
${sceneRulesBlock()}
${shots}${notes}Output ONLY a JSON array [{"id": "...", "class": "concrete|person|action|state|abstract", "scene_en": "..."}] with exactly ${items.length} items in the same order. No prose, no code fence.
Items: ${JSON.stringify(items)}`;
    return askJson(prompt);
  };
  // 한 장면 검사 → 거절 까닭(없으면 null). 사랑·애정 낱말은 하트 허용
  const problem = (id, sc, w) => {
    if (!sceneShapeOk(sc)) return 'must start with "Borti", "Object:" or "Two panels:"';
    if (/^\s*Two\s+panel/i.test(sc) && !isTwoPanel(sc)) return 'a two-panel scene must read "Two panels: left — …; right — …"';
    const bad = bannedIn(sc, { allowHeart: /\b(love|affection|lieb)/i.test(`${w?.gloss_en ?? ''} ${w?.lemma ?? ''}`) });
    if (bad.length) return `uses forbidden props or symbols: ${bad.join(', ')}`;
    const dup = findDuplicateScene(id, sc, scenesIdx);
    if (dup) return `too similar to the scene of another word (${Math.round(dup.overlap * 100)}% shared words): "${dup.scene}" — draw something clearly different`;
    return null;
  };
  const take = (arr, items, rejected) => {
    const ids = new Set(items.map((x) => x.id));
    for (const o of Array.isArray(arr) ? arr : []) {
      if (!ids.has(o?.id) || typeof o.scene_en !== 'string') continue;
      const sc = o.scene_en.trim().slice(0, SCENE_MAX);
      const pr = problem(o.id, sc, todo.find((x) => x.id === o.id));
      if (pr) rejected.set(o.id, pr);
      else {
        out.set(o.id, sc);
        scenesIdx[o.id] = sc; // 같은 묶음 안의 겹침도 잡는다
      }
    }
  };
  try {
    const rejected = new Map();
    take(await ask(list), list, rejected);
    // 거절된 것(금지 소품 · 겹침 · 꼴)은 까닭을 알려 한 번 다시 받는다
    const again = list.filter((x) => rejected.has(x.id));
    if (again.length) {
      console.error(`장면 거절 ${again.length}개 → 한 번 다시: ${again.map((x) => `${x.id}(${rejected.get(x.id).slice(0, 50)})`).join(' ')}`);
      const notes = 'Your previous scenes for these ids were rejected, each for the reason in "rejected_because". Write a different scene that obeys every rule.\n';
      const retry = again.map((x) => ({ ...x, rejected_because: rejected.get(x.id) }));
      const rej2 = new Map();
      take(await ask(retry, notes), retry, rej2);
      for (const [id, pr] of rej2) console.error(`장면 두 번 거절 ${id}: ${pr.slice(0, 80)} — 예전 장면으로`);
    }
    if (out.size < list.length) console.error(`장면 ${list.length}개 중 ${out.size}개만 받음(나머지는 예전 장면)`);
  } catch (e) {
    console.error(`장면 쓰기 실패 — 예전 장면으로 그림: ${String(e.message || e).slice(0, 200)}`);
  }
  return out;
}

/** 탈락 그림을 .data/rejected/<단어 id>_<어디서>_<사유>.webp 로 남긴다(작게). 저장 실패는 무시 — 근거 남기기가 매일 작업을 막으면 안 된다 */
async function saveRejected(id, kind, why, buf) {
  try {
    mkdirSync(REJECT_DIR, { recursive: true });
    const slug = String(why).replace(/[^\p{L}\p{N}.+_-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'x';
    let n = 0;
    let file;
    do file = path.join(REJECT_DIR, `${id}_${kind}_${slug}${n ? `_${n}` : ''}.webp`); while (existsSync(file) && ++n);
    writeFileSync(file, await toWebp(buf));
    log.rejected_saved++;
  } catch (e) {
    console.error(`탈락 그림 저장 실패 ${id}: ${String(e.message || e).slice(0, 120)}`);
  }
}

async function toWebp(png) {
  for (const quality of [82, 70, 60, 50]) {
    const buf = await sharp(png).resize(640, 480, { fit: 'cover' }).webp({ quality }).toBuffer();
    if (buf.length <= 60 * 1024) return buf; // 게이트 G8′: webp ≤ 60KB
  }
  return sharp(png).resize(640, 480, { fit: 'cover' }).webp({ quality: 45 }).toBuffer();
}

// ── Worker 관리 API ──────────────────────────────────────────────────────
async function api(p, { method = 'GET', body, raw, headers = {}, bin = false } = {}) {
  const init = {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, ...(body ? { 'content-type': 'application/json' } : {}), ...headers },
    body: raw ?? (body ? JSON.stringify(body) : undefined),
  };
  let res;
  try {
    res = await fetch(APP_URL + p, init);
  } catch (e) {
    // AI 를 기다리는 사이 서버가 묵은 연결을 닫으면 「fetch failed」 → 한 번 다시
    console.error(`재시도 ${method} ${p}: ${e.cause?.code || e.message}`);
    await new Promise((r) => setTimeout(r, 2000));
    res = await fetch(APP_URL + p, init);
  }
  if (bin && res.ok) {
    const buf = Buffer.from(await res.arrayBuffer());
    return bin === 'meta' ? { buf, model: res.headers.get('x-draw-model') || KLEIN4 } : buf;
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${p} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

// ── 잡동사니 ──────────────────────────────────────────────────────────────
function loadEnv(file) {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
function kstDay(d = new Date()) {
  return new Date(d.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
/** 디스코드 알림. PC 면 AI_CLI 알리미, 깃허브 서버면 DISCORD_WEBHOOK_URL 로 바로. 보냈으면 true */
async function notify(type, title, desc) {
  // v13 G2: 보낸 결과를 실행 기록에 한 줄(주소·본문은 안 찍음) — 「조용함」이 정상인지 알림 빠짐인지 가리려고
  const ok = await sendNotify(type, title, desc).catch(() => false);
  console.log(`디스코드 알림 ${ok ? '보냄' : '실패'}: ${title}`);
  return ok;
}
async function sendNotify(type, title, desc) {
  const notifier = process.platform === 'win32' ? 'C:/Users/cgpar/AI_CLI/scripts/discord-notify.js' : path.join(homedir(), 'AI_CLI/scripts/discord-notify.js');
  // 맥에서 웹훅 주소를 적어 두었으면 그쪽이 먼저 — 설정 안 된 AI_CLI 알리미는 쌓아만 두고 0 으로 끝난다
  if (existsSync(notifier) && (process.platform === 'win32' || !process.env.DISCORD_WEBHOOK_URL)) {
    const r = spawnSync(process.execPath, [notifier, 'send'], { input: JSON.stringify({ type, title, desc, cli: 'claude' }), encoding: 'utf8', windowsHide: true, timeout: 20000 });
    return r.status === 0;
  }
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return false;
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ content: `**${title}**\n${desc}`.slice(0, 1900), allowed_mentions: { parse: [] } }) });
    return res.ok;
  } catch {
    return false;
  }
}
