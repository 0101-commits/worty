// daily.yml 「그림 상태 되올리기」: 최신 main 의 장부 파일에 이번 daily 실행의 변경 목록(ledger.mjs startJournal 이 적은 ledger-ops.json)을
// 다시 적용해 저장한다. 사본을 통째로 올리면 도는 사이 kaggle-draw 가 main 에 올린 고침이 되돌아갔다(12-06 · 12-09 · 12-10).
// 쓰기: node scripts/ledger-replay.mjs <main 장부 파일> <변경 목록 파일>  — 장부 파일이 없으면 빈 장부에서 시작
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadLedger, replayOps, saveLedger } from './ledger.mjs';

const [file, opsFile] = process.argv.slice(2);
if (!file || !opsFile) {
  console.error('사용: node scripts/ledger-replay.mjs <장부.json> <변경목록.json>');
  process.exit(2);
}
const ops = JSON.parse(readFileSync(opsFile, 'utf8')); // 목록이 깨졌으면 멈춘다(main 장부를 잘못 고치지 않게)
if (!Array.isArray(ops)) throw new Error(`변경 목록이 배열이 아님: ${opsFile}`);
const l = loadLedger(file);
// main 장부가 깨졌으면 kaggle.mjs apply 처럼 빈 장부에서(멈추면 같은 단계의 그림 상태 파일까지 못 올린다)
if (l.recovered && existsSync(file)) console.warn(`main 장부가 깨짐 — 빈 장부에 다시 적용: ${file}`);
delete l.recovered;
replayOps(l, ops);
mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
saveLedger(file, l);
console.log(`장부 다시 적용: 변경 ${ops.length}건`);
