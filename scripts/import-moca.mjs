// 모카(Moca) 앱 백업(backup.json) → Worty 단어. PC 에서 손으로 한 번씩 돌린다(관리 API · .env 의 APP_URL · API_TOKEN).
//
//   node scripts/import-moca.mjs <backup.json 경로> [--de=B2] [--en=eng] [--out=미리보기.json] [--apply]
//
// - 기본은 미리보기만(아무것도 안 씀). --apply 일 때만 서버에 쓴다. 다시 돌려도 같은 단어는 건너뛴다.
// - --de=묶음 이름: 독일어 묶음. 기본 덱에 이미 있는 기본형은 새로 넣지 않고 pinned = 1(새 카드 맨 앞)만 켠다.
//   없는 것은 넣는다(source csv · level_src mine · gloss_status mine · pinned 1).
// - --en=묶음 이름: 영어 묶음. 영어는 기본 덱이 없어 모두 넣는다(lang en).
// - 모카 자료는 저장소에 올리지 않는다(이 파일엔 읽는 법만). 미리보기 파일도 저장소 밖에 쓴다.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { api, requireEnv } from './admin.mjs';

const GEN = { r: 'der', e: 'die', s: 'das' };
const ADJ = /(ig|lich|isch|bar|sam|haft|los|voll|reich|end|ent|iv|al|ell|os|är|abel|ibel|wert|würdig|bedürftig)$/;
const clean = (s) => (typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '');
const hasHangul = (s) => /[가-힣]/.test(s);

/** 모카 설명 칸(독일어 묶음) 읽기: 'r, die Tische; 메모' · 'e, -n' · 's' · 'Sg.' · 'holte ab - hat abgeholt' · 예문 */
export function parseDeDesc(lemma, desc) {
  const out = { gender: null, plural: null, noun: false, verbForms: false, example: null, dropped: null };
  const d = clean(desc);
  if (!d) return out;
  const [head, ...rest] = d.split(';').map(clean);
  const g = head.match(/^(r|e|s)(?:\s*,\s*(.+))?$/);
  let note = rest.join('; ');
  if (g) {
    out.noun = true;
    out.gender = GEN[g[1]];
    const pl = clean(g[2]);
    if (pl === '-') out.plural = lemma;
    else if (/^-[a-zäöüß]+$/.test(pl)) out.plural = lemma + pl.slice(1);
    else if (/^die\s+\S+$/.test(pl)) out.plural = pl.slice(4);
  } else if (/^Sg\.?$/.test(head)) {
    out.noun = true;
  } else {
    note = d;
  }
  if (!note) return out;
  if (/\S\s+-\s+(hat |ist |hat\/ist )?\S+/.test(note) && !/[.!?]$/.test(note) && note.split(' ').length <= 6) out.verbForms = true;
  else if (!hasHangul(note) && /[.!?]$/.test(note) && note.split(' ').length >= 4) out.example = note;
  else out.dropped = note;
  return out;
}

/** 독일어 한 줄 → 넣을 단어(기본형 · 품사 · 관사 · 복수 · 예문) */
export function deRow(item) {
  let lemma = clean(item.title);
  let gender = null;
  const art = lemma.match(/^(der|die|das)\s+(\S+)$/i);
  if (art) {
    gender = art[1].toLowerCase();
    lemma = art[2];
  }
  const p = parseDeDesc(lemma, item.desc_text);
  gender ??= p.gender;
  const single = !/\s/.test(lemma);
  let pos;
  if (!single) pos = 'phrase';
  else if (p.noun || gender || /^[A-ZÄÖÜ]/.test(lemma)) pos = 'noun';
  else if (/(weise|maßen|falls|dings|wärts)$/.test(lemma)) pos = 'adv';
  else if (p.verbForms || (/(en|ern|eln)$/.test(lemma) && (/^unter/.test(lemma) || !/^un/.test(lemma)) && !ADJ.test(lemma))) pos = 'verb';
  else if (ADJ.test(lemma) || /^un/.test(lemma)) pos = 'adj';
  else pos = 'other';
  return {
    row: {
      lemma, pos, gender: pos === 'noun' ? gender : null, plural: pos === 'noun' ? p.plural : null,
      level: 'B2', level_src: 'mine', lang: 'de', source: 'csv', pinned: 1,
      gloss_ko: clean(item.sub_title) || null, gloss_status: clean(item.sub_title) ? 'mine' : undefined,
      example_de: p.example, example_src: p.example ? 'moca' : null,
    },
    dropped: p.dropped,
    // 덱 대조 열쇠: 그대로 · 재귀 sich 뗀 것
    keys: [...new Set([lemma, lemma.replace(/^\(?sich\)?\s+/, '')])],
  };
}

/** 영어 한 줄. 모카 영어 묶음의 「발음」 칸은 실제로는 영어 동의어라 gloss_en 에 둔다 */
export function enRow(item) {
  const lemma = clean(item.title);
  const ex = clean(item.desc_text);
  const [exEn, exKo] = ex.split('/@mo/').map(clean);
  return {
    lemma, pos: /\s/.test(lemma) ? 'phrase' : 'other',
    level: 'B2', level_src: 'mine', lang: 'en', source: 'csv', pinned: 1,
    gloss_ko: clean(item.sub_title) || null, gloss_status: clean(item.sub_title) ? 'mine' : undefined,
    gloss_en: clean(item.pronunciation) || null,
    example_de: exEn || null, example_ko: exKo && hasHangul(exKo) ? exKo : null, example_src: exEn ? 'moca' : null,
  };
}

const CHUNK = 50; // 묶음 하나 = 문장 100개 + 표 전체 읽기. Worker CPU 한도에 걸린 적이 있어 작게
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function main() {
  const args = process.argv.slice(2);
  const opt = (k) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
  const FILE = args.find((a) => !a.startsWith('--'));
  const APPLY = args.includes('--apply');
  const DE = opt('de');
  const EN = opt('en');
  const OUT = opt('out');
  if (!FILE || (!DE && !EN)) {
    console.error('쓰는 법: node scripts/import-moca.mjs <backup.json> [--de=B2] [--en=eng] [--out=미리보기.json] [--apply]');
    process.exit(2);
  }
  const backup = JSON.parse(readFileSync(FILE, 'utf8'));
  const group = (title) => {
    const g = backup.groups.find((x) => x.title === title);
    if (!g) throw new Error(`묶음 「${title}」 이 없다. 있는 묶음: ${backup.groups.map((x) => x.title).join(', ')}`);
    return backup.items.filter((i) => i.group_code === g.group_code && clean(i.title));
  };
  if (APPLY) requireEnv();
  if (APPLY && !OUT) throw new Error('--apply 에는 --out=기록.json 이 있어야 한다(되돌릴 때 쓸 id 기록, 저장소 밖에)');
  const report = { file: FILE, apply: APPLY, at: new Date().toISOString(), de: null, en: null };
  // 묶음마다 기록을 다시 쓴다 — 중간에 멈춰도 넣은 id 범위가 남는다
  const save = () => OUT && writeFileSync(OUT, JSON.stringify(report, null, 1));
  const insertAll = async (items, ranges) => {
    let n = 0;
    for (const c of chunks(items, CHUNK)) {
      const r = await api('/api/admin/words/insert', { method: 'POST', body: { items: c } });
      n += r.inserted;
      ranges.push({ sent: c.length, inserted: r.inserted, first_id: r.first_id, last_id: r.last_id });
      save();
    }
    return n;
  };

  if (DE) {
    const rows = group(DE).map(deRow);
    let have = null;
    try {
      requireEnv();
      have = new Map();
      for (const w of (await api('/api/admin/words-export')).items) if (!have.has(w.lemma)) have.set(w.lemma, w);
    } catch (e) {
      if (APPLY) throw e;
      console.error(`덱 대조 못 함(${e.message}) — 미리보기는 모두 「새로 넣음」으로 센다`);
    }
    const pin = [];
    const add = [];
    const seen = new Set();
    for (const r of rows) {
      const hit = have && r.keys.map((k) => have.get(k)).find(Boolean);
      if (hit) {
        if (!seen.has(hit.id)) pin.push({ id: hit.id, lemma: hit.lemma, moca: r.row.lemma, state: hit.state });
        seen.add(hit.id);
      } else if (!seen.has(`${r.row.lemma}|${r.row.pos}`)) {
        seen.add(`${r.row.lemma}|${r.row.pos}`);
        add.push(r);
      }
    }
    const byPos = add.reduce((m, r) => ({ ...m, [r.row.pos]: (m[r.row.pos] ?? 0) + 1 }), {});
    report.de = {
      group: DE, total: rows.length, compared: Boolean(have), pin: pin.length, pinAlreadyLearned: pin.filter((p) => p.state > 0).length,
      add: add.length, addByPos: byPos, withGender: add.filter((r) => r.row.gender).length, withPlural: add.filter((r) => r.row.plural).length,
      withExample: add.filter((r) => r.row.example_de).length, droppedNotes: rows.filter((r) => r.dropped).length,
      pinItems: pin, addItems: add.map((r) => r.row), dropped: rows.filter((r) => r.dropped).map((r) => [r.row.lemma, r.dropped]),
    };
    if (APPLY) {
      // 옛 Worker 는 pinned 를 모르고 200 · updated 0 을 돌려준다 → 센 값이 안 맞으면 멈춘다
      let pinned = 0;
      for (const c of chunks(pin.map((p) => ({ id: p.id, pinned: 1 })), CHUNK)) pinned += (await api('/api/admin/words', { method: 'POST', body: { items: c } })).updated;
      report.de.pinned = pinned;
      save();
      if (pinned !== pin.length) throw new Error(`고정 표시 ${pinned}/${pin.length} — Worker 가 pinned 를 받는 판인지 확인`);
      report.de.inserted = await insertAll(add.map((r) => r.row), (report.de.ranges = []));
    }
  }

  if (EN) {
    const rows = group(EN).map(enRow);
    report.en = {
      group: EN, total: rows.length, phrases: rows.filter((r) => r.pos === 'phrase').length,
      withExample: rows.filter((r) => r.example_de).length, withGlossEn: rows.filter((r) => r.gloss_en).length,
      dupInFile: rows.length - new Set(rows.map((r) => `${r.lemma}|${r.pos}`)).size,
      dupItems: rows.filter((r, i) => rows.findIndex((x) => x.lemma === r.lemma && x.pos === r.pos) !== i),
      addItems: rows,
    };
    if (APPLY) report.en.inserted = await insertAll(rows, (report.en.ranges = []));
  }

  save();
  const brief = (x) => x && Object.fromEntries(Object.entries(x).filter(([k]) => !/Items$|^dropped$/.test(k)));
  console.log(JSON.stringify({ apply: APPLY, de: brief(report.de), en: brief(report.en) }, null, 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => {
    console.error(`실패: ${e.message}`);
    process.exit(1);
  });
}
