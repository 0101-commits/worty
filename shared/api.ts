// Worker ↔ 앱이 함께 쓰는 자료 모양. 키를 바꾸면 양쪽 빌드가 깨진다(G2).

export type Level = 'B1' | 'B2' | 'C1';
export type Pos = 'noun' | 'verb' | 'adj' | 'adv' | 'prep' | 'conj' | 'pron' | 'num' | 'phrase' | 'other';
export type Rating = 1 | 2 | 3 | 4; // again hard good easy
/** ts-fsrs State: 0 New · 1 Learning · 2 Review · 3 Relearning */
export type CardState = 0 | 1 | 2 | 3;

/** 합성어 풀이 조각(v13 L4): p = 조각 글자 · ko = 뜻 · link = 이음 글자(-s- · -n- …). 이어 붙이면 lemma 와 같다 */
export interface WordPart {
  p: string;
  ko?: string;
  link?: boolean;
}

/** 단어 언어(v15 L1): de = 독일어, en = 영어 */
export type Lang = 'de' | 'en';

export interface Word {
  id: string;
  /** 없으면 독일어 */
  lang?: Lang;
  lemma: string;
  pos: Pos;
  gender: string | null;
  plural: string | null;
  ipa: string | null;
  level: Level;
  gloss_en: string | null;
  gloss_ko: string | null;
  example_de: string | null;
  example_ko: string | null;
  /** 예문 속 표제어 낱말(찾기 규칙으로 못 찾는 꼴만, 'gebe|auf' · '-' = 없음). shared/cloze.ts findWord 의 hit */
  example_hit: string | null;
  /** true 면 /img/{id}.webp 가 있다 */
  image: boolean;
  seq: number;
  /** 합성어 풀이(v13 L4, 아직 없거나 합성어가 아니면 null). 카드 줄바꿈 자리 · 뒷면 풀이 줄 · 단어 상세 */
  parts?: WordPart[] | null;
  /** 독일어 문법 칸(판 4, 위키낱말사전에서). 없으면 null */
  gram?: WordGram | null;
}

/** 동사: 3인칭 현재 · 과거 · 과거분사 · 완료 조동사(h = haben, s = sein, hs = 둘 다) · 현재 6칸(ich, du, er, wir, ihr, sie) · 떨어지는 앞말 · 안 떨어지는 앞말 · 강변화. 명사: 2격 */
export type WordGram =
  | { k: 'v'; p3: string; pret: string; pp: string; aux?: 'h' | 's' | 'hs'; pres?: string[]; sep?: string; insep?: string; strong?: 1 }
  | { k: 'n'; gen?: string };

export interface Card {
  word_id: string;
  state: CardState;
  due: string;
  stability: number;
  difficulty: number;
  elapsed_days: number;
  scheduled_days: number;
  learning_steps: number;
  reps: number;
  lapses: number;
  last_review: string | null;
  introduced_at: string | null;
  suspended: 0 | 1;
  /** 쉬기 시작한 시각(8번 잊음). 30일 뒤 저절로 깨운다. 앱은 안 쓴다 */
  suspended_at?: string | null;
}

export interface DeckItem {
  word: Word;
  card: Card;
  /** 빠른 확인(밀린 날, 아직 기억하는 카드): 쓰기나 관사 대신 카드 뒤집기 한 번으로 */
  quick?: true;
}

export interface Settings {
  new_per_day: number;
  session_max: number;
  level: Level;
  vacation_until: string;
  swipe_mode: 2 | 4;
  onboarded: boolean;
  /** 저녁 알림 조건: none_today = 오늘(학습일) 한 장도 안 했을 때만 · any_left = 남은 카드가 있으면 */
  evening_mode: 'none_today' | 'any_left';
  /** 저녁 알림을 보낼 남은 카드 최소 수 */
  evening_min: number;
  /** 이 학습일(YYYY-MM-DD)은 복습만 — 새 카드 0. 다음 학습일엔 저절로 꺼진 셈 */
  review_only_day: string;
  /**
   * 디스코드로도 알림. false 면 기기 알림(웹 푸시)이 한 대라도 가면 디스코드는 안 보낸다 — 기기가 없거나 다 실패하면 디스코드로.
   * 「이 기기로 받기」를 켜면 앱이 끈다.
   */
  discord_on: boolean;
}

/** GET /api/today · POST /api/today/more — 오늘 몫(기획 v8 F1): 오늘 학습일이 끝나기 전에 마감되는 복습 + 오늘 정한 새 단어 */
export interface TodayResponse {
  date: string; // YYYY-MM-DD KST 학습일
  /** 오늘 학습일이 끝나는 시각(다음 날 04:00 KST, ISO). 채점 뒤 이보다 앞에 다시 볼 카드는 같은 판 뒤로(F2) */
  day_end: string;
  due: DeckItem[];
  fresh: DeckItem[];
  new_done_today: number;
  reviewed_today: number;
  plan: {
    /** 오늘 몫 전체 = 끝낸 카드 + 남은 카드(due + fresh) */
    total: number;
    /** 오늘 채점해서 오늘 안에는 다시 안 나오는 카드 */
    done: number;
    /** 오늘 목록의 새 단어 수(복습만이면 0) */
    fresh_total: number;
    /** 「새 단어 더 받기」로 더한 수 · 하루 상한 */
    extra: number;
    extra_max: number;
    /** 하루 상한(30장)으로 내일 이후로 미룬 복습 수(없으면 빠짐) */
    deferred?: number;
  };
  /** 오늘 채점 수: good = O(어려움·좋음·쉬움) / again = X(다시). v11 부터 어려움 = 늦게 맞힘 */
  ratings: { good: number; again: number };
  settings: Settings;
  /** 영어 오늘 화면에서만: 영어 단어 수(0 이면 첫 사용 빈 화면) */
  lang_words?: number;
  /** 장당 걸린 초(v13 U3, 최근 14일 채점 간격 가운데값). 자료가 적으면 null → 6초로 셈 */
  sec_per_card?: number | null;
}

/** POST /api/reviews */
export interface ReviewInput {
  word_id: string;
  rating: Rating;
  reviewed_at: string; // ISO
}
export interface ReviewsRequest {
  session_id: string;
  reviews: ReviewInput[];
}
export interface ReviewsResponse {
  applied: number;
  cards: Card[];
}

/** GET /api/words */
export interface WordsQuery {
  q?: string;
  level?: Level | 'all';
  state?: 'all' | 'new' | 'learning' | 'review' | 'done' | 'suspended';
  /** 품사 */
  pos?: Pos | 'all';
  /** yes = 그림 있는 단어 · no = 없는 단어 */
  image?: 'yes' | 'no';
  /** 1 = 자주 틀림(잊은 횟수 2 이상) */
  weak?: 1;
  /** 1 = 이번 주(최근 7학습일)에 처음 본 단어 */
  week?: 1;
  /** seq = 학습 순서(기본) · learned = 배운 날짜 최근 순(아직 안 배운 단어 빠짐) · alpha = 가나다(sich 뺀 표제어) */
  sort?: 'seq' | 'learned' | 'alpha' | 'weak';
  page?: number;
  size?: number;
  /** 1 = 총수를 안 센다(꽉 찬 쪽이면 total 은 지금까지 본 수). 목록 연습처럼 total 을 안 쓰는 호출용 */
  no_total?: 1;
  /** 판 4 과제 17: word = 표현(품사 phrase) 빼고 · expr = 표현만. 없으면 가르지 않음 */
  kind?: WordsKind;
}

export type WordsKind = 'word' | 'expr';

/** GET /api/drill?scope=&n= (B4 추가 연습) · GET /api/artikel?n= (B5 관사 1분). 일정(FSRS)은 안 바꾼다 */
export type DrillScope = 'today' | 'week' | 'all';

/**
 * 더 공부하기(기획 v8 과제 4). 결과는 practice 표에 — 틀린 배운 카드는 「다시」 채점(아직 잘 모르는 단어 → 오늘 몫 복습).
 * match = 짝 맞추기(독일어 ↔ 뜻 5쌍, 2026-10-27 「예문 속 단어 짚기」를 바꿈)
 */
export type PracticeMode = 'cloze' | 'match' | 'meaning' | 'meaning_rev' | 'write' | 'listen';
/** wrong = 연습에서 마지막으로 틀린 단어(최근 30일) */
export type PracticeScope = DrillScope | 'wrong';
/** 보기(오답) 재료 — 배운 단어 위주, 모자라면 안 배운 같은 레벨 단어 */
export type PoolWord = Pick<Word, 'id' | 'lemma' | 'pos' | 'gender' | 'gloss_ko' | 'lang'> & Partial<Pick<Word, 'gram' | 'plural'>>;
/** GET /api/practice?scope=&n= */
export interface PracticeResponse {
  items: DeckItem[];
  pool: PoolWord[];
}
/** POST /api/practice */
export interface PracticeResultsRequest {
  /** flip = 넘겨 보기(카드 뒤집기 X · O). 문제를 만들지 않는 기록 전용 방식 */
  mode: PracticeMode | 'flip';
  results: Array<{ word_id: string; correct: boolean; at: string }>;
}
export interface PracticeSaveResponse {
  ok: true;
  count: number;
  /** 이번에 「아직 잘 모르는 단어」로 바꾼 단어 id(오늘 몫 복습에 다시 나옴) */
  relearn: string[];
}
export interface DeckListResponse {
  items: DeckItem[];
}
export interface WordsResponse {
  total: number;
  page: number;
  size: number;
  /** form_hit = 표제어가 아니라 활용형으로 맞았을 때 그 꼴(판 4 과제 11, 「nahm」 → zunehmen) */
  items: Array<DeckItem & { form_hit?: string }>;
}

/** GET /api/word/:id */
export interface WordDetailResponse extends DeckItem {
  /** 그림 장면(영어 한 줄). 매일 작업이 새 장면을 못 쓰면 이것으로 그린다 */
  scene_en: string | null;
  /** 판 4 과제 10: 넣을 때 쓴 설명(여러 줄) */
  memo?: string;
  reviews:Array<{ id: number; rating: Rating; reviewed_at: string; scheduled_days: number }>;
  /** 채점 횟수: X = 다시(틀림) · O = 그 밖(맞힘). 되돌린 채점은 뺀다 */
  ox: { o: number; x: number };
}

/** GET /api/stats */
export interface StatsResponse {
  total_words: number;
  by_level: Record<Level, number>;
  by_state: Record<'new' | 'learning' | 'review' | 'relearning', number>;
  images: number;
  /** 최근 12주, day → 채점 수 */
  heat: Array<{ day: string; count: number }>;
  streak_days: number;
  due_tomorrow: number;
}

/** GET /api/words/counts — 단어 화면 바로가기 칩의 숫자 */
export interface WordsCountsResponse {
  weak: number;
  week: number;
  /** 배우는 중(소개했거나 채점한 카드) 수 — 단어 목록 묶음 머리(v13 U5) */
  learning?: number;
  /** 하루 새 단어 수(설정) — 「다음 30일」 묶음 = 이 수 × 30 */
  new_per_day?: number;
}

/** GET /api/stats/records — 기록 화면(v11) */
export interface RecordsWeakWord {
  id: string;
  lemma: string;
  pos: Pos;
  gender: string | null;
  level: Level;
  gloss_ko: string | null;
  /** 잊은(X) 횟수 */
  x: number;
}
export interface RecordsResponse {
  /** 이번 주(월요일부터 오늘까지, 학습일 기준) */
  week: { days: number; reviews: number; correct: number };
  /** 이번 달 달력: 학습일 → 채점 수(1일부터 오늘까지) */
  month: { month: string; days: Array<{ day: string; count: number }> };
  weak: RecordsWeakWord[];
  /** 앞으로 7일(오늘부터) 복습할 카드 수. 밀린 카드는 오늘에 넣는다 */
  forecast: Array<{ day: string; count: number }>;
  /** 기억 기간별 단어 수(카드 stability). gained = 이번 주 복습으로 새로 한 달을 넘긴 단어 */
  memory: { month: number; week: number; short: number; gained: number };
  /** 레벨별 배운 수 / 전체 */
  progress: Record<Level, { learned: number; total: number }>;
}

/** GET /api/inbox */
export interface InboxItem {
  id: number;
  kind: 'morning' | 'evening' | 'evening_later' | 'test';
  day: string;
  sent_at: string | null;
  /** 알림을 눌러 앱을 연 시각(웹 푸시 누름 · 디스코드 링크 ?n=) */
  opened_at: string | null;
  status: 'queued' | 'sent' | 'failed';
  title: string;
  body: string;
  image: string | null;
  link: string | null;
  /** v14 N1: 푸시 서비스가 받아 간 기기 수 / 등록된 기기 수(0015 전 알림은 null) */
  push_sent?: number | null;
  push_total?: number | null;
}
export interface InboxResponse {
  items: InboxItem[];
}

/** v14 E1 앱키 상태(값은 안 실림) */
export interface AppKeyState {
  set: boolean;
  hint: string | null;
  created_at: string | null;
  role: 'admin' | 'app' | null;
}
/** v14 N1 알림 받는 기기 */
export interface PushDevice {
  id: string;
  label: string | null;
  origin: string | null;
  added: string;
  seen: string | null;
  last_ok: string | null;
  last_err: string | null;
}

/** 관리(매일 스크립트) */
export interface RunwayResponse {
  need_text: Array<Pick<Word, 'id' | 'lemma' | 'pos' | 'gender' | 'level' | 'gloss_en'>>;
  need_image: Array<Pick<Word, 'id' | 'lemma' | 'pos' | 'gender' | 'level'> & { scene_en: string | null }>;
}
export interface AdminWordChange {
  field: 'gloss_ko' | 'example_de' | 'example_ko' | 'gender' | 'plural' | 'level' | 'note';
  old: string | null;
  new: string | null;
  why?: string;
  /** 1 = 바꿈, 0 = 확인 필요(안 바꿈) */
  applied: 0 | 1;
  source?: 'review' | 'report';
}
export interface AdminWordsRequest {
  items: Array<{
    id: string;
    gloss_ko?: string;
    example_de?: string;
    example_ko?: string;
    /** 예문 속 표제어 낱말(scripts/words/hits.mjs). null = 지움 */
    example_hit?: string | null;
    /** 합성어 풀이(v13 L4): 조각 배열, [] = 합성어 아님. 이어 붙여 lemma 와 같은지는 scripts/words/lib.mjs acceptParts 가 본다 */
    parts?: WordPart[];
    /** 판 4 문법 칸(scripts/words/gram.mjs). null = 지움 */
    gram?: WordGram | null;
    /** 검색용 활용형 '|nimmt|nahm|…|'. null = 지움 */
    forms?: string | null;
    /** 판 4 과제 10: 넣을 때 쓴 설명 */
    memo?: string | null;
    scene_en?: string;
    gloss_status?: 'generated' | 'checked' | 'mine';
    example_src?: string;
    gender?: string | null;
    plural?: string | null;
    level?: Level;
    /** 레벨 출처. ai = 영어 단어에 AI 가 매긴 레벨(scripts/words/en-fill.mjs, 영어 넣기) */
    level_src?: string;
    news_rank?: number | null;
    /** 1 = 새 카드 맨 앞 · 0 = 보통 순서 */
    pinned?: 0 | 1;
    /** 검토함 → checked_at = 지금 */
    checked?: boolean;
    /** 뜻이 바뀜 → 그림 다시 그리기(image_status = 'none') */
    image_reset?: boolean;
    /** 이 단어의 열린 신고 닫기 */
    close_reports?: boolean;
    changes?: AdminWordChange[];
  }>;
}
/** GET /api/admin/review-queue 한 줄 */
export interface ReviewQueueItem {
  id: string;
  lemma: string;
  pos: Pos;
  gender: string | null;
  plural: string | null;
  level: Level;
  /** goethe 면 레벨은 자동으로 안 바꾼다(공식 목록) */
  level_src: string;
  gloss_ko: string | null;
  gloss_status: string;
  example_de: string | null;
  example_ko: string | null;
  /** 영어 점검(12-07): 언어와 예문 출처(ai 가 아니면 내가 넣은 예문이라 자동으로 안 바꾼다) */
  lang?: Lang;
  example_src?: string | null;
  checked_at: string | null;
  /** 사용자가 되돌린 칸 */
  reverted: string[];
  report: { kind: string; note: string | null } | null;
}
export type ReportKind = 'meaning' | 'example' | 'gender' | 'level' | 'image' | 'other';
export interface ReportRequest {
  kind: ReportKind;
  note?: string;
}
export type RequestStatus = 'queued' | 'added' | 'exists' | 'rejected';
export interface WordRequestItem {
  id: number;
  text: string;
  url: string | null;
  created_at: string;
  status: RequestStatus;
  word_id: string | null;
  /** 카드가 된 단어의 표제어 */
  lemma: string | null;
  note: string | null;
  /** 판 4 과제 10: 사용자가 친 뜻(있으면 그 뜻으로 카드를 만든다)과 설명 */
  meaning?: string | null;
  memo?: string | null;
  /** 그 단어를 이미 배우는 중(새 카드 아님) */
  learned: boolean;
}
export interface WordRequestsResponse {
  items: WordRequestItem[];
}
/** 「오늘 공부에 넣기」 결과: new = 오늘 새 단어 목록 맨 앞 · review = 오늘 복습으로 · already = 이미 오늘 몫에 있음 */
export interface StudyTodayResponse {
  ok: true;
  mode: 'new' | 'review' | 'already';
}
/** 기사 낱말 바로 넣기 결과(created = 이번에 새로 만든 단어) */
export interface AddFromArticleResponse extends StudyTodayResponse {
  id: string;
  created: boolean;
}
/** 본문 낱말(활용형)로 찾은 단어장 단어 */
export interface LookupItem {
  id: string;
  lemma: string;
  pos: string;
  gender: string | null;
  gloss_ko: string | null;
  level: string;
  learned: boolean;
  suspended: boolean;
  /** 판 4: 문법 칸과, 활용형(forms)으로 맞았으면 그 꼴 */
  gram?: WordGram | null;
  via?: string;
}
export interface LookupResponse {
  items: LookupItem[];
}
/** 판 4 ✦: Worker 에 Gemini 열쇠가 있나(없으면 화면이 ✦ 를 숨긴다) */
export interface FillInfoResponse {
  enabled: boolean;
}
/** 판 4 ✦: AI 가 채운 뜻, 예문, 외울 거리(넣지 않음 — 입력칸에만) */
export interface FillResponse {
  meaning: string;
  example: string;
  example_ko: string;
  memo: string;
  /** 영어(?lang=en)만: 이 뜻의 레벨(CEFR 6단을 앱 3단으로) */
  level?: Level;
}
/** POST /api/requests 답. 영어는 바로 카드가 된다(status added = 새 카드, exists = 이미 있는 단어를 맨 앞으로, word_id = 그 단어) */
export interface AddRequestResponse {
  ok: boolean;
  id: number;
  duplicate: boolean;
  status?: 'added' | 'exists';
  word_id?: string;
}
export interface ChangeItem {
  id: number;
  word_id: string;
  lemma: string;
  field: string;
  old: string | null;
  new: string | null;
  why: string | null;
  source: 'review' | 'report';
  applied: 0 | 1;
  reverted_at: string | null;
  at: string;
}
export interface ChangesResponse {
  items: ChangeItem[];
}
export interface ReviewStats {
  total: number;
  checked: number;
  week: { applied: number; flagged: number; news: number; mine: number; requests: number };
}

/** GET /api/admin/pending-review — 그림 확인 화면(AI 검사가 못 정한 그림, 오래된 것 먼저) */
export interface PendingReviewItem {
  id: string;
  at: string | null;
  /** 대기에 든 지 며칠 */
  days: number;
  lemma: string;
  gender: string | null;
  gloss_ko: string | null;
  /** v14 G7 · G9: 판정이 떨어뜨린 이유 · 예문(그림 고르기 화면) */
  why?: string | null;
  example_de?: string | null;
  example_ko?: string | null;
}
export interface PendingReviewResponse {
  items: PendingReviewItem[];
}

// ---------- 프라임 독한/한독 사전(프라임 사전 기획 B1·B2, 2026-12-07) ----------
export interface DictExample { de: string; ko: string }
export interface DictSense {
  seq: number;
  grp: number;
  pos_label: string | null;
  no: string | null;
  frame: string | null;
  domain: string | null;
  note: string | null;
  gloss: string;
  see: string | null;
  examples: DictExample[];
}
/** 사전 표제어 하나(뜻 · 예문 · 하위 표제어). head = 분철점 · 강세 표시가 든 꼴 */
export interface DictEntry {
  id: number;
  lemma: string;
  head: string;
  homonym: number | null;
  pos: string | null;
  pos_all: string | null;
  gender: string | null;
  plural: string | null;
  decl: string | null;
  ipa: string | null;
  star: number;
  strong: number;
  aux: string | null;
  parent: { id: number; lemma: string } | null;
  senses: DictSense[];
  subs: Array<{ id: number; lemma: string; gloss: string | null }>;
}
/** 찾기 결과 한 줄(독일어). via = 표제어가 아니라 다른 꼴(pl 복수 · vf 과거형 · alt · var)로 걸렸을 때 */
export interface DictHit {
  id: number;
  lemma: string;
  homonym: number | null;
  pos: string | null;
  gender: string | null;
  star: number;
  sub: boolean;
  gloss: string | null;
  via?: string;
}
/** 한독 결과 한 줄 */
export interface DictKoHit { id: number; head: string; hanja: string | null; kind: string | null; lines: string[] }
/** GET /api/dict/search?q= */
export interface DictSearchResponse { de: DictHit[]; ko: DictKoHit[] }
/** GET /api/dict/word/:id — 짝이 있으면 entries, 없으면 후보(candidates) */
export interface DictWordResponse { linked: boolean; entries: DictEntry[]; candidates: DictHit[] }
/** GET /api/dict/ko/:id */
export interface DictKoEntry { id: number; head: string; hanja: string | null; kind: string | null; body: string }
