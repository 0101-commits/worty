// 바텀시트 끌기 판정(맛핀 ListPanel 의 규칙). 화면 코드는 index.tsx 의 BottomSheet

/** 이만큼(px) 움직이기 전에는 누르는 것인지 끄는 것인지 정하지 않는다 */
export const SLOP = 4
/** 버튼 위에서는 손끝이 흔들려도 눌려야 한다 */
export const TAP_SLOP = 10
/** pointercancel 뒤에 뗄 때, 이만큼(px) 당겼으면 닫는다 */
export const PULL = 48
/** 손을 뗄 때 이보다 빠르면(px/ms) 튕긴 것이다 */
const FLICK = 0.3

/** 시트가 이 손짓을 가져갈지. 아래로 당길 때만이고, 본문에서는 맨 위일 때만(atTop) */
export function takes(dx: number, dy: number, slop: number, atTop: boolean): 'wait' | 'drag' | 'leave' {
  if (Math.hypot(dx, dy) <= slop) return 'wait'
  return Math.abs(dx) > Math.abs(dy) || dy < 0 || !atTop ? 'leave' : 'drag'
}

/** 마지막 0.1초의 빠르기(px/ms). 아래가 양수 */
export function speedOf(trail: { y: number; t: number }[], y: number, t: number): number {
  const from = trail.find((s) => t - s.t < 100)
  return from ? (y - from.y) / Math.max(1, t - from.t) : 0
}

/** 놓았을 때 닫을지. 튕기면 그 방향, 아니면 높이의 4분의 1 이상 내렸는지 */
export function closes(offset: number, speed: number, height: number): boolean {
  if (speed > FLICK) return offset > 0
  if (speed < -FLICK) return false
  return offset >= height / 4
}
