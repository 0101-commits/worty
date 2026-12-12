// 기기에 남은 채점 · 연습 결과 다시 보내기의 차례 규칙(src/api.ts retryUnsent). 순수 함수 — 시험: tests/reviews-order.test.mjs
//
// 예전엔 첫 실패에서 멈췄다. 서버가 한 묶음만 계속 거절하면(12-11: 마지막 채점보다 이른 채점 → 500) 그 묶음이 맨 앞에 남아
// 뒤에 쌓인 채점과 연습 결과까지 영영 못 나갔다. 이제 서버가 답한 오류(상태 번호가 있는 오류)는 그 묶음만 남겨 두고 다음으로 넘어간다.
// 연결이 안 되거나(fetch 실패 — 상태 번호 없음) 앱키가 풀렸으면(401) 나머지도 안 되니 멈추고 다음에 다시.

/** 이 오류면 남은 것도 보내지 않고 멈춘다 */
export function stopsResend(e: unknown): boolean {
  const status = (e as { status?: unknown } | null)?.status
  return typeof status !== 'number' || status === 401
}

/** list 를 차례로 send. 보낸 것(sent)과 멈췄는지(stopped)를 돌려준다. 실패한 것은 부르는 쪽이 기기에 남겨 둔다 */
export async function resendAll<T>(list: T[], send: (x: T) => Promise<unknown>): Promise<{ sent: T[]; stopped: boolean }> {
  const sent: T[] = []
  for (const x of list) {
    try {
      await send(x)
      sent.push(x)
    } catch (e) {
      if (stopsResend(e)) return { sent, stopped: true }
    }
  }
  return { sent, stopped: false }
}
