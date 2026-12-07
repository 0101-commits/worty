// 프라임 사전 정제본(PC 파일) → 앱 DB 사전 표 5개 싣기 + 단어 짝(A2 · A3, 2026-12-07).
// 글은 PC 파일에서 읽어 관리 길(/api/admin/dict/*)로만 보낸다. 화면·기록에는 수만 찍는다(사전 글을 Actions·로그에 남기지 않게).
//
//   node scripts/dict/load.mjs <dict_refined.sqlite>                 표 5개 싣기(기본 키로 덮어씀 — 끊기면 같은 명령으로 다시)
//   node scripts/dict/load.mjs <파일> --only dict_sense --from 40000  표 하나, 몇째 줄부터
//   node scripts/dict/load.mjs <파일> --reset                         싣기 전에 표 비우기(정제 규칙을 바꿨을 때)
//   node scripts/dict/load.mjs <파일> --check                         앱 DB 수 ↔ 파일 수 맞춰 보기만
//   node scripts/dict/load.mjs <파일> --link [--dry]                  단어 ↔ 사전 짝 계산 → words.dict_id
import { DatabaseSync } from 'node:sqlite';
import { api, requireEnv } from '../admin.mjs';

const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--') && !/^\d+$/.test(a) && !/^dict_/.test(a));
const opt = (k) => args.includes(`--${k}`);
const val = (k) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : undefined);
if (!file) {
  console.error('usage: node scripts/dict/load.mjs <dict_refined.sqlite> [--only 표] [--from 줄] [--batch 500] [--reset] [--check] [--link [--dry]]');
  process.exit(2);
}
requireEnv();
const db = new DatabaseSync(file, { readOnly: true });

// worker/dict.ts DICT_TABLES 와 같은 칸 차례 · 맞춰 보는 칸
const TABLES = {
  dict_entry: { cols: 'id, lemma, fold, head, homonym, pos, pos_all, gender, plural, decl, ipa, star, parent_id, strong, aux', order: 'id', sum: 'lemma' },
  dict_sense: { cols: 'entry_id, seq, grp, pos_label, no, frame, domain, note, gloss, see', order: 'entry_id, seq', sum: 'gloss' },
  dict_example: { cols: 'entry_id, seq, sense_seq, label, de, ko, sentence', order: 'entry_id, seq', sum: 'de' },
  dict_ko: { cols: 'id, head, hanja, kind, body', order: 'id', sum: 'body' },
  dict_form: { cols: 'form, entry_id, kind', order: 'form, entry_id, kind', sum: 'form' },
};

function localCounts() {
  const out = {};
  for (const [t, { sum }] of Object.entries(TABLES)) {
    const r = db.prepare(`SELECT count(*) AS n, coalesce(sum(length(${sum})), 0) AS c FROM ${t}`).get();
    out[t] = { rows: Number(r.n), chars: Number(r.c) };
  }
  return out;
}

async function check() {
  const remote = await api('/api/admin/dict/status');
  const local = localCounts();
  let ok = true;
  for (const t of Object.keys(TABLES)) {
    const same = remote[t]?.rows === local[t].rows && remote[t]?.chars === local[t].chars;
    ok &&= same;
    console.log(`${same ? '같음' : '다름'} ${t}: 앱 ${remote[t]?.rows}줄 ${remote[t]?.chars}자 · 파일 ${local[t].rows}줄 ${local[t].chars}자`);
  }
  console.log(`단어 짝 ${remote.words_linked?.rows ?? 0}`);
  return ok;
}

async function load() {
  const only = val('only');
  const from = Number(val('from') ?? 0);
  const size = Number(val('batch') ?? 500);
  for (const [t, { cols, order }] of Object.entries(TABLES)) {
    if (only && t !== only) continue;
    if (opt('reset') && !from) {
      await api(`/api/admin/dict/${t}`, { method: 'DELETE' });
      console.log(`${t} 비움`);
    }
    const total = Number(db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n);
    const stmt = db.prepare(`SELECT ${cols} FROM ${t} ORDER BY ${order} LIMIT ? OFFSET ?`);
    const t0 = Date.now();
    for (let off = only ? from : 0; off < total; off += size) {
      const rows = stmt.all(size, off).map((r) => Object.values(r));
      await api(`/api/admin/dict/${t}`, { method: 'POST', body: { rows } });
      if ((off / size) % 20 === 0 || off + size >= total)
        console.log(`${t} ${Math.min(off + size, total)}/${total} (${Math.round((Date.now() - t0) / 1000)}초) — 끊기면 --only ${t} --from ${off}`);
    }
  }
}

// ---- A3 짝: (표제어, 품사) → 사전 표제어. 기획 때 대조(scratchpad match2.py)와 같은 규칙
const nfc = (s) => String(s ?? '').normalize('NFC').trim();
const fold = (s) =>
  nfc(s).replace(/[·‖|]/g, '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss');

async function link() {
  const entries = new Map();
  const byLemma = new Map();
  const push = (m, k, id) => (m.get(k) ?? m.set(k, []).get(k)).push(id);
  for (const e of db.prepare('SELECT id, lemma, homonym, pos_all, parent_id FROM dict_entry ORDER BY id').all()) {
    entries.set(e.id, { ...e, pos: new Set(String(e.pos_all ?? '').split(',').filter(Boolean)) });
    const keys = new Set([nfc(e.lemma)]);
    const m = nfc(e.lemma).match(/^(.*)\((\w+)\)$/); // Rasen(eisen)erz 꼴은 앞부분 · 괄호 넣은 꼴로도
    if (m) keys.add(m[1]).add(m[1] + m[2]);
    for (const k of keys) push(byLemma, k, e.id);
  }
  const byForm = new Map();
  for (const f of db.prepare(`SELECT form, entry_id FROM dict_form WHERE kind IN ('alt', 'var')`).all()) push(byForm, f.form, f.entry_id);

  const ex = await api('/api/admin/words-export');
  const words = (Array.isArray(ex) ? ex : ex.items).filter((w) => (w.lang ?? 'de') === 'de');
  const count = { one: 0, homonyms: 0, sub: 0, pos_differs: 0, none: 0, phrase: 0, via_form: 0 };
  const pairs = [];
  const queue = [];
  for (const w of words) {
    if (w.pos === 'phrase') {
      count.phrase++;
      continue;
    }
    const cands = byLemma.get(nfc(w.lemma)) ?? [];
    // 표제어가 없고 다른 꼴로만 걸리면(옛 철자 · 함께 적힌 동의어 · 여성형) 자동 짝 대신 확인 대기 — 표제어·성이 다를 수 있다
    if (!cands.length && (byForm.get(fold(w.lemma)) ?? []).some((id) => entries.get(id).pos.has(w.pos))) {
      count.via_form++;
      queue.push(w.id);
      continue;
    }
    const main = cands.filter((id) => entries.get(id).parent_id == null);
    const sub = cands.filter((id) => entries.get(id).parent_id != null);
    const hit = main.filter((id) => entries.get(id).pos.has(w.pos));
    const hitSub = sub.filter((id) => entries.get(id).pos.has(w.pos));
    let id = null;
    if (hit.length === 1) (count.one++, (id = hit[0]));
    else if (hit.length > 1) (count.homonyms++, (id = hit.sort((a, b) => (entries.get(a).homonym ?? 0) - (entries.get(b).homonym ?? 0))[0]));
    else if (hitSub.length) (count.sub++, (id = hitSub[0]));
    else if (cands.length) (count.pos_differs++, queue.push(w.id));
    else count.none++;
    if (id != null) pairs.push([w.id, id]);
  }
  console.log(`단어 ${words.length}: 바로 짝 ${count.one} · 동형어 ${count.homonyms} · 하위 ${count.sub} · 품사 다름 ${count.pos_differs} · 못 찾음 ${count.none} · 표현 ${count.phrase} · 다른 꼴로만 걸림 ${count.via_form}`);
  if (opt('dry')) return;
  let linked = 0;
  for (let i = 0; i < pairs.length; i += 500) linked += (await api('/api/admin/dict-link', { method: 'POST', body: { items: pairs.slice(i, i + 500) } })).linked;
  console.log(`짝 씀 ${linked} · 품사 다름 확인 대기 ${queue.length}`);
}

if (opt('check')) process.exit((await check()) ? 0 : 1);
else if (opt('link')) await link();
else {
  await load();
  process.exit((await check()) ? 0 : 1);
}
