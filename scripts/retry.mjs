// 앱 관리 API 를 다시 보낼 때의 규칙 — scripts/admin.mjs api() · scripts/kaggle.mjs api() 가 같이 쓴다.
// kaggle-draw 런 48846101599(12-11)는 pick 이 단어 정보를 수백 번 묻다 ECONNRESET 한 번에 회차 전체가 죽었다(kaggle.mjs 만 재시도가 없었음).

/** 앱 서버까지 못 간 오류인가: DB 연결 실패(JSON 503 db_connect) · 클라우드플레어 오류 쪽지(HTML 500/502/503/504).
 *  처리기가 낸 JSON 500(internal)은 다시 보내지 않는다(같은 오류가 또 난다) */
export const platformError = (status, text) => status === 503 || status === 502 || status === 504 || (status >= 500 && /^\s*</.test(text));

/** 다시 보내도 결과가 같은 요청만 — GET(읽기) · PUT(같은 그림 · 같은 상태를 덮어씀). POST 는 서버가 이미 처리했으면 두 번 적힌다 */
const SAFE = new Set(['GET', 'HEAD', 'PUT']);

/**
 * fetch + 다시 보내기: 안전한 요청(SAFE)만, 연결 끊김(fetch 예외) · platformError 면 waits 만큼 기다렸다 다시(기본 2 · 6초, 모두 세 번).
 * 그 밖의 응답(4xx · 처리기 JSON 500)은 그대로 돌려준다 — 판단은 부르는 쪽
 */
export async function fetchRetry(url, init = {}, { waits = [2000, 6000], fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = console.error } = {}) {
  const method = String(init.method || 'GET').toUpperCase();
  const safe = SAFE.has(method);
  for (let i = 0; ; i++) {
    const last = !safe || i >= waits.length;
    let res;
    try {
      res = await fetchImpl(url, init);
    } catch (e) {
      if (last) throw e;
      log(`재시도 ${method} ${new URL(url).pathname}: ${e.cause?.code || e.message}`);
      await sleep(waits[i]);
      continue;
    }
    if (!res.ok && !last && platformError(res.status, await res.clone().text())) {
      log(`재시도 ${method} ${new URL(url).pathname}: ${res.status}`);
      await sleep(waits[i]);
      continue;
    }
    return res;
  }
}
