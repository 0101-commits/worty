// 보르티의 기차 여행(개편 4단계). 새로 적는 진행 값이 없다: 채점 기록에서 날마다 다시 센다.
//   하루에 서로 다른 단어 10장마다 3분의 1칸, 많아야 한 칸. 30장보다 적은 날도 그날 몫을 끝내면 한 칸(full)
//   여섯 칸에 도시 하나. 쉰 날에는 그 자리에 선다(뒤로 가지 않는다)
export interface City {
  k: string;
  name: string;
  land: 'de' | 'at' | 'ch';
}
/** 독일 여덟 도시 → 한 바퀴를 마치면 오스트리아와 스위스. 끝까지 가면 처음 도시로 */
export const CITIES: City[] = [
  { k: 'frankfurt', name: '프랑크푸르트', land: 'de' },
  { k: 'koeln', name: '쾰른', land: 'de' },
  { k: 'hamburg', name: '함부르크', land: 'de' },
  { k: 'berlin', name: '베를린', land: 'de' },
  { k: 'dresden', name: '드레스덴', land: 'de' },
  { k: 'nuernberg', name: '뉘른베르크', land: 'de' },
  { k: 'muenchen', name: '뮌헨', land: 'de' },
  { k: 'heidelberg', name: '하이델베르크', land: 'de' },
  { k: 'zuerich', name: '취리히', land: 'ch' },
  { k: 'bern', name: '베른', land: 'ch' },
  { k: 'salzburg', name: '잘츠부르크', land: 'at' },
  { k: 'wien', name: '빈', land: 'at' },
];
export const cityAt = (stop: number): City => CITIES[((stop % CITIES.length) + CITIES.length) % CITIES.length];

/** 여행을 시작한 학습일. 이날 전에 공부한 단어는 출발한 도시의 엽서에 담는다 */
export const TRIP_START = '2026-12-23';
export const STEPS_PER_CITY = 6;
/** 한 칸 = 세 조각. 조각 하나 = 서로 다른 단어 10장 */
export const PARTS = 3;
export const WORDS_PER_PART = 10;
const PER_CITY = STEPS_PER_CITY * PARTS;

export interface TripDay {
  day: string;
  /** 그날 채점한 서로 다른 단어 수(연습 빼고, 두 언어 합) */
  n: number;
}
export const partsOf = (n: number, full: boolean) => (n > 0 && full ? PARTS : Math.min(PARTS, Math.floor(n / WORDS_PER_PART)));

export interface TripState {
  /** 지금까지 온 조각 수 */
  total: number;
  /** 마지막으로 닿은 도시 차례(0 = 출발한 도시) */
  stop: number;
  /** 다음 도시까지 온 칸(0~5)과 칸 안의 조각(0~2) */
  steps: number;
  part: number;
  /** 도착한 날. arrivals[0] = 출발한 도시 */
  arrivals: Array<{ stop: number; day: string }>;
}

/** days 는 날짜 차례 */
export function tripOf(days: TripDay[], full: ReadonlySet<string>): TripState {
  let total = 0;
  const arrivals = [{ stop: 0, day: TRIP_START }];
  for (const d of days) {
    if (d.day < TRIP_START) continue;
    total += partsOf(d.n, full.has(d.day));
    const stop = Math.floor(total / PER_CITY);
    if (stop > arrivals[arrivals.length - 1].stop) arrivals.push({ stop, day: d.day });
  }
  const rest = total % PER_CITY;
  return { total, stop: Math.floor(total / PER_CITY), steps: Math.floor(rest / PARTS), part: rest % PARTS, arrivals };
}

/** 엽서 한 장에 담을 학습일 범위 [from, to] (둘 다 포함, null = 끝없음). 도착한 날은 그 엽서에, 이튿날부터 다음 엽서 */
export function cardRange(arrivals: TripState['arrivals'], stop: number, addDay: (d: string, n: number) => string): { from: string | null; to: string } | null {
  const i = arrivals.findIndex((a) => a.stop === stop);
  if (i < 0) return null;
  if (i === 0) return { from: null, to: addDay(TRIP_START, -1) };
  return { from: i === 1 ? TRIP_START : addDay(arrivals[i - 1].day, 1), to: arrivals[i].day };
}

export interface TripResponse extends TripState {
  /** 오늘 학습일 */
  day: string;
  /** 오늘 채점한 서로 다른 단어 수와 오늘 온 조각(0~3) */
  today: { n: number; parts: number };
  /** 이번 주(월요일부터) 공부한 학습일 */
  week: string[];
}
export interface TripCardWord {
  id: string;
  lemma: string;
  pos: string;
  gender: string | null;
  gloss_ko: string | null;
}
/** GET /api/trip/card/:stop */
export interface TripCardResponse {
  stop: number;
  day: string;
  words: TripCardWord[];
}
