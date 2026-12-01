// Kaggle 거두기에서 그림 한 장의 갈래 정하기(v14 G9). kaggle.mjs 는 불러오면 명령을 실행해서 시험할 수 있게 따로 둔다.
// 입력: 판정 결과 · 자동 검사 · 1년 치 단어인지 · 그림 고르기 남은 자리 · 지금까지 v14 다시 그리기 탈락 수(redo) · 상한
// 출력: kind(ok · object · guess · body · nojudge) · toPending(그림 고르기로) · uncounted(이번 판 안 셈) · redoFail(다시 그리기 1회 씀) · toText(글 카드 확정)
export function routeDraw({ judged, judgeOk, autoOk, verdict = {}, year, room, redo = 0, redoMax = 2 }) {
  const kind = judgeOk && autoOk ? 'ok' : !judged ? 'nojudge' : !autoOk || verdict.body_ok === false || verdict.text_ok === false ? 'body' : verdict.key_visible === false ? 'object' : 'guess';
  const toPending = kind === 'guess' && year && room > 0;
  // 맞히기만 실패했는데 그림 고르기 자리가 없으면 세지 않는다(사람이 못 본 채 글 카드가 되지 않게)
  const uncounted = kind === 'guess' && year && !toPending;
  const redoFail = year && judged && !judgeOk && !uncounted;
  // 그림 고르기로 보낸 그림은 사람이 정한다(버리면 다음 pick 이 다시 그리기 횟수를 보고 글 카드로)
  const toText = redoFail && !toPending && redo + 1 >= redoMax;
  return { kind, toPending, uncounted, redoFail, toText };
}
