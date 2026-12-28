// VITE_MOCK=1 일 때 Worker 대신 답하는 고정 자료. 게이트(scripts/gates/ui.mjs)와 Worker 없는 로컬 개발용.
import { TRIP_START, partsOf, tripOf, type TripResponse } from '../shared/trip.ts'
import type {
  Lang,
  Card,
  ChangeItem,
  DeckItem,
  InboxItem,
  PendingReviewItem,
  Rating,
  ReviewsRequest,
  Settings,
  RecordsResponse,
  StatsResponse,
  TodayResponse,
  Word,
  WordRequestItem,
  WordsResponse,
} from '../shared/api.ts'
import { foldDe, formKey, formTerm, searchTerm } from '../shared/search.ts'

const DAY = 86_400_000
const now = () => new Date()
const iso = (d: Date) => d.toISOString()
const ago = (days: number) => iso(new Date(Date.now() - days * DAY))
const later = (days: number) => iso(new Date(Date.now() + days * DAY))

type Seed = [
  lemma: string,
  pos: Word['pos'],
  gender: string | null,
  plural: string | null,
  ipa: string,
  ko: string,
  en: string,
  de: string,
  deKo: string,
  level: Word['level'],
]
const SEED: Seed[] = [
  ['Bewerbung', 'noun', 'die', 'Bewerbungen', '[bəˈvɛʁbʊŋ]', '지원(서)', 'application', 'Ich habe meine Bewerbung gestern abgeschickt.', '어제 지원서를 보냈어요.', 'B1'],
  ['Umzug', 'noun', 'der', 'Umzüge', '[ˈʊmtsuːk]', '이사', 'move, relocation', 'Der Umzug nach Hamburg war anstrengend.', '함부르크로의 이사는 힘들었어요.', 'B1'],
  ['Verspätung', 'noun', 'die', 'Verspätungen', '[fɛɐ̯ˈʃpɛːtʊŋ]', '연착, 지각', 'delay', 'Der Zug hat zwanzig Minuten Verspätung.', '기차가 20분 연착이에요.', 'B1'],
  ['Entscheidung', 'noun', 'die', 'Entscheidungen', '[ɛntˈʃaɪ̯dʊŋ]', '결정', 'decision', 'Das war keine leichte Entscheidung.', '쉬운 결정이 아니었어요.', 'B1'],
  ['Vertrag', 'noun', 'der', 'Verträge', '[fɛɐ̯ˈtʁaːk]', '계약(서)', 'contract', 'Hast du den Vertrag schon unterschrieben?', '계약서에 벌써 서명했어?', 'B1'],
  ['Umwelt', 'noun', 'die', null, '[ˈʊmvɛlt]', '환경', 'environment', 'Wir müssen die Umwelt schützen.', '우리는 환경을 지켜야 해요.', 'B1'],
  ['Gewohnheit', 'noun', 'die', 'Gewohnheiten', '[ɡəˈvoːnhaɪ̯t]', '습관', 'habit', 'Kaffee am Morgen ist eine Gewohnheit.', '아침 커피는 습관이에요.', 'B1'],
  ['Gebäude', 'noun', 'das', 'Gebäude', '[ɡəˈbɔʏ̯də]', '건물', 'building', 'Das Gebäude wurde 1920 gebaut.', '그 건물은 1920년에 지어졌어요.', 'B1'],
  ['Erfahrung', 'noun', 'die', 'Erfahrungen', '[ɛɐ̯ˈfaːʁʊŋ]', '경험', 'experience', 'Sie hat viel Erfahrung in diesem Bereich.', '그녀는 이 분야에 경험이 많아요.', 'B1'],
  ['verschieben', 'verb', null, null, '[fɛɐ̯ˈʃiːbn̩]', '미루다, 옮기다', 'to postpone', 'Können wir den Termin verschieben?', '약속을 미룰 수 있을까요?', 'B1'],
  ['sich beschweren', 'verb', null, null, '[bəˈʃveːʁən]', '불평하다', 'to complain', 'Er hat sich über das Essen beschwert.', '그는 음식에 대해 불평했어요.', 'B1'],
  ['zuverlässig', 'adj', null, null, '[ˈtsuːfɛɐ̯lɛsɪç]', '믿을 만한', 'reliable', 'Sie ist eine zuverlässige Kollegin.', '그녀는 믿을 만한 동료예요.', 'B1'],
  ['allerdings', 'adv', null, null, '[ˈalɐdɪŋs]', '하지만, 물론', 'however', 'Das stimmt, allerdings nur zum Teil.', '맞아요, 하지만 부분적으로만요.', 'B1'],
  ['Voraussetzung', 'noun', 'die', 'Voraussetzungen', '[foˈʁaʊ̯szɛt͡sʊŋ]', '전제 조건', 'prerequisite', 'Deutschkenntnisse sind Voraussetzung.', '독일어 능력이 전제 조건이에요.', 'B2'],
  ['Auseinandersetzung', 'noun', 'die', 'Auseinandersetzungen', '[aʊ̯sʔaɪ̯ˈnandɐzɛt͡sʊŋ]', '논쟁, 대립', 'dispute', 'Es kam zu einer heftigen Auseinandersetzung.', '격렬한 논쟁이 벌어졌어요.', 'B2'],
  ['nachvollziehen', 'verb', null, null, '[ˈnaːxfɔlt͡siːən]', '이해하다, 따라가다', 'to comprehend', 'Ich kann deine Entscheidung nachvollziehen.', '네 결정을 이해할 수 있어.', 'B2'],
  ['Nachhaltigkeit', 'noun', 'die', null, '[ˈnaːxhaltɪçkaɪ̯t]', '지속 가능성', 'sustainability', 'Nachhaltigkeit spielt eine große Rolle.', '지속 가능성이 큰 역할을 해요.', 'B2'],
  ['gelegentlich', 'adj', null, null, '[ɡəˈleːɡn̩tlɪç]', '가끔의', 'occasional', 'Wir treffen uns gelegentlich.', '우리는 가끔 만나요.', 'B2'],
  ['Herausforderung', 'noun', 'die', 'Herausforderungen', '[hɛˈʁaʊ̯sfɔʁdəʁʊŋ]', '도전, 과제', 'challenge', 'Das Projekt ist eine große Herausforderung.', '그 프로젝트는 큰 도전이에요.', 'B2'],
  ['Rücksicht', 'noun', 'die', null, '[ˈʁʏkzɪçt]', '배려', 'consideration', 'Bitte nimm Rücksicht auf die Nachbarn.', '이웃을 배려해 주세요.', 'B1'],
  ['Ausbildung', 'noun', 'die', 'Ausbildungen', '[ˈaʊ̯sbɪldʊŋ]', '직업 교육', 'vocational training', 'Er macht eine Ausbildung zum Koch.', '그는 요리사 직업 교육을 받고 있어요.', 'B1'],
  ['Unterlagen', 'noun', 'die', null, '[ˈʊntɐlaːɡn̩]', '서류', 'documents', 'Bitte bringen Sie alle Unterlagen mit.', '서류를 모두 가져오세요.', 'B1'],
  ['beantragen', 'verb', null, null, '[bəˈʔantʁaːɡn̩]', '신청하다', 'to apply for', 'Ich habe ein Visum beantragt.', '비자를 신청했어요.', 'B1'],
  ['Mitteilung', 'noun', 'die', 'Mitteilungen', '[ˈmɪttaɪ̯lʊŋ]', '통지, 알림', 'notice', 'Haben Sie die Mitteilung bekommen?', '통지를 받으셨나요?', 'B1'],
  ['Gegebenheit', 'noun', 'die', 'Gegebenheiten', '[ɡəˈɡeːbn̩haɪ̯t]', '여건, 사정', 'circumstance', 'Wir müssen uns an die Gegebenheiten anpassen.', '우리는 여건에 맞춰야 해요.', 'C1'],
  ['Beeinträchtigung', 'noun', 'die', 'Beeinträchtigungen', '[bəˈʔaɪ̯ntʁɛçtɪɡʊŋ]', '지장, 손상', 'impairment', 'Die Bauarbeiten führen zu Beeinträchtigungen im Verkehr.', '공사로 교통에 지장이 생겨요.', 'C1'],
  ['erheblich', 'adj', null, null, '[ɛɐ̯ˈheːplɪç]', '상당한', 'considerable', 'Die Kosten sind erheblich gestiegen.', '비용이 상당히 올랐어요.', 'C1'],
  ['Nachweis', 'noun', 'der', 'Nachweise', '[ˈnaːxvaɪ̯s]', '증명(서)', 'proof', 'Bitte legen Sie einen Nachweis vor.', '증명서를 내 주세요.', 'C1'],
  ['bewältigen', 'verb', null, null, '[bəˈvɛltɪɡn̩]', '해내다, 극복하다', 'to cope with', 'Sie hat die Aufgabe gut bewältigt.', '그녀는 그 일을 잘 해냈어요.', 'C1'],
  // 판 4(12-07): 긴 낱말 넘침 점검(과제 24)과 동사 문법 칸(과제 12) 견본. 꼴과 예문은 앱 단어장, 위키낱말사전 그대로
  ['Leistungsbilanzüberschuss', 'noun', 'der', 'Leistungsbilanzüberschüsse', '', '경상수지 흑자', 'current account surplus', 'Das Institut wies auf den großen Leistungsbilanzüberschuss hin.', '연구소는 큰 경상수지 흑자를 지적했어요.', 'B2'],
  ['zunehmen', 'verb', null, null, '[ˈt͡suːˌneːmən]', '늘다, 살찌다', 'to increase, to gain weight', 'Ich habe im Urlaub zugenommen.', '휴가 중에 살이 쪘어요.', 'B1'],
  ['Verantwortungsbewusstsein', 'noun', 'das', null, '', '책임감', 'sense of responsibility', 'Sie zeigt großes Verantwortungsbewusstsein.', '그녀는 큰 책임감을 보여요.', 'C1'],
  ['Staatsanwaltschaft', 'noun', 'die', 'Staatsanwaltschaften', '', '검찰', "public prosecutor's office", 'Die Staatsanwaltschaft ermittelt gegen den Manager.', '검찰이 그 관리자를 수사하고 있어요.', 'C1'],
  // 판 4 과제 17: 독일어 표현 탭 견본(품사 표현)
  ['in Kraft treten', 'phrase', null, null, '', '발효되다, 시행되다', 'come into force', 'Das Gesetz tritt im Januar in Kraft.', '그 법은 1월에 시행돼요.', 'B2'],
  ['auf etwas hinweisen', 'phrase', null, null, '', '~을 가리키다, 지적하다', 'point to', 'Die Ministerin wies auf die Risiken hin.', '장관은 위험을 지적했어요.', 'C1'],
  // 12-07 긴 글자 점검: 덱에서 가장 긴 표현(46자)과 36자 합성 명사. 오늘 복습, 자주 틀림에 들어오게(아래 cards)
  ['jemandem oder etwas als Risikofaktor einstufen', 'phrase', null, null, '', '누군가나 무언가를 위험 요인으로 분류하다', 'classify someone or something as a risk factor', 'Die Behörde hat das Medikament als Risikofaktor eingestuft.', '당국은 그 약을 위험 요인으로 분류했어요.', 'C1'],
  ['Kraftfahrzeughaftpflichtversicherung', 'noun', 'die', 'Kraftfahrzeughaftpflichtversicherungen', '', '자동차 책임 보험', 'motor vehicle liability insurance', 'Die Kraftfahrzeughaftpflichtversicherung ist in Deutschland Pflicht.', '독일에서는 자동차 책임 보험이 의무예요.', 'B2'],
]

// 영어 견본 단어(v15, 공개 일반 단어). 영어는 기본 덱 없이 넣은 단어만 있다
const EN_SEED: Array<[lemma: string, pos: Word['pos'], ipa: string, ko: string, example: string, exampleKo: string]> = [
  ['thorough', 'adj', '[ˈθʌrə]', '철저한', 'She gave the report a thorough check.', '그녀는 보고서를 철저히 확인했어요.'],
  ['reluctant', 'adj', '[rɪˈlʌktənt]', '내키지 않는', 'He was reluctant to ask for help.', '그는 도움을 청하기를 망설였어요.'],
  ['deadline', 'noun', '[ˈdedlaɪn]', '마감 기한', 'The deadline is next Friday.', '마감은 다음 주 금요일이에요.'],
  ['outcome', 'noun', '[ˈaʊtkʌm]', '결과', 'Nobody expected such an outcome.', '아무도 그런 결과를 예상하지 못했어요.'],
  ['perk', 'noun', '', '특전, 혜택, 복지 혜택(회사가 직원에게 주는 부가 이익)', 'One perk of the job is free lunch.', '이 일의 좋은 점은 무료 점심이에요.'],
  ['look forward to', 'phrase', '', '~을 기대하다, 기다리다', 'I look forward to meeting you.', '만나 뵙기를 기대하고 있어요.'],
]

// 판 4 문법 칸 견본(scripts/words/gram.mjs 가 원본에서 채우는 꼴). forms 는 검색(과제 11)용
export const MOCK_GRAM: Record<string, { gram: NonNullable<Word['gram']>; forms: string }> = {
  "zunehmen": { gram: {"k":"v","p3":"nimmt zu","pret":"nahm zu","pp":"zugenommen","aux":"h","pres":["nehme zu","nimmst zu","nimmt zu","nehmen zu","nehmt zu","nehmen zu"],"sep":"zu","strong":1}, forms: "|nimmt zu|nimmt|nahm zu|nahm|zugenommen|nehme zu|nehme|nimmst zu|nimmst|nehmen zu|nehmen|nehmt zu|nehmt|" },
  "verschieben": { gram: {"k":"v","p3":"verschiebt","pret":"verschob","pp":"verschoben","aux":"h","pres":["verschiebe","verschiebst","verschiebt","verschieben","verschiebt","verschieben"],"insep":"ver","strong":1}, forms: "|verschiebt|verschob|verschoben|verschiebe|verschiebst|verschoben|" },
  "nachvollziehen": { gram: {"k":"v","p3":"vollzieht nach","pret":"vollzog nach","pp":"nachvollzogen","aux":"h","pres":["vollziehe nach","vollziehst nach","vollzieht nach","vollziehen nach","vollzieht nach","vollziehen nach"],"sep":"nach","strong":1}, forms: "|vollzieht nach|vollzieht|vollzog nach|vollzog|nachvollzogen|" },
  "beantragen": { gram: {"k":"v","p3":"beantragt","pret":"beantragte","pp":"beantragt","aux":"h","pres":["beantrage","beantragst","beantragt","beantragen","beantragt","beantragen"],"insep":"be"}, forms: "|beantragt|beantragte|beantrage|beantragst|" },
  "sich beschweren": { gram: {"k":"v","p3":"beschwert","pret":"beschwerte","pp":"beschwert","aux":"h","pres":["beschwere","beschwerst","beschwert","beschweren","beschwert","beschweren"],"insep":"be"}, forms: "|beschwert|beschwerte|beschwere|beschwerst|" },
  "bewältigen": { gram: {"k":"v","p3":"bewältigt","pret":"bewältigte","pp":"bewältigt","aux":"h","insep":"be"}, forms: "|bewältigt|bewältigte|" },
  "Leistungsbilanzüberschuss": { gram: {"k":"n","gen":"Leistungsbilanzüberschusses"}, forms: "|leistungsbilanzüberschusses|leistungsbilanzüberschüsse|" },
  "Vertrag": { gram: {"k":"n","gen":"Vertrags"}, forms: "|vertrags|vertrages|verträge|verträgen|" },
  "Entscheidung": { gram: {"k":"n","gen":"Entscheidung"}, forms: "|entscheidungen|" },
}

// 그림 있는 카드 점검(게이트 전용): localStorage 'worty.mock.img' = all 이면 모든 독일어 낱말에 그림(없는 것은 _default.webp, 640x480)
const allImages = (() => {
  try {
    return localStorage.getItem('worty.mock.img') === 'all'
  } catch {
    return false
  }
})()
const words: Word[] = SEED.map(([lemma, pos, gender, plural, ipa, ko, en, de, deKo, level], i) => ({
  id: `w${String(i + 1).padStart(3, '0')}`,
  lang: 'de' as const,
  lemma,
  pos,
  gender,
  plural,
  ipa,
  level,
  gloss_en: en,
  gloss_ko: ko,
  example_de: de,
  example_ko: deKo,
  example_hit: null,
  image: allImages || (i >= 1 && i <= 4), // public/mascot 에 있는 4장만(api.ts imgSrc). 없는 그림은 404 콘솔 오류
  seq: i + 1,
  ...(lemma === 'allerdings' ? { parts: [{ p: 'all', ko: '모든' }, { p: 'er' }, { p: 'dings', ko: '것' }] } : {}),
  ...(lemma === 'Verantwortungsbewusstsein' ? { parts: [{ p: 'Verantwortung', ko: '책임' }, { p: 's', link: true }, { p: 'bewusstsein', ko: '의식' }] } : {}),
  ...(lemma === 'Leistungsbilanzüberschuss' ? { parts: [{ p: 'Leistungs', ko: '성과' }, { p: 'bilanz', ko: '수지' }, { p: 'überschuss', ko: '흑자' }] } : {}),
  ...(lemma === 'Kraftfahrzeughaftpflichtversicherung' ? { parts: [{ p: 'Kraftfahrzeug', ko: '자동차' }, { p: 'haftpflicht', ko: '배상 책임' }, { p: 'versicherung', ko: '보험' }] } : {}),
  ...(lemma === 'zunehmen' ? { example_hit: 'zugenommen' } : {}),
  gram: MOCK_GRAM[lemma]?.gram ?? null,
}))

words.push(
  ...EN_SEED.map(([lemma, , ipa, ko, example, exampleKo], i): Word => ({
    id: `e${String(i + 1).padStart(3, '0')}`,
    lang: 'en',
    lemma,
    // 실제 모카 가져오기 값처럼: 품사는 모르는 「기타」, 레벨은 자리표시 B2(scripts/import-moca.mjs enRow)
    pos: /\s/.test(lemma) ? 'phrase' : 'other',
    gender: null,
    plural: null,
    ipa,
    level: 'B2',
    gloss_en: null,
    gloss_ko: ko,
    example_de: example,
    example_ko: exampleKo,
    example_hit: null,
    image: false,
    seq: 100 + i,
  })),
)

// 지금 볼 언어의 단어. 영어 첫 사용 빈 화면은 localStorage 'worty.mock.en0' = 1 로 본다(게이트 전용)
const noEnglish = () => {
  try {
    return localStorage.getItem('worty.mock.en0') === '1'
  } catch {
    return false
  }
}
const langOf = (q: URLSearchParams): Lang => (q.get('lang') === 'en' ? 'en' : 'de')
const visible = (lang: Lang) => words.filter((w) => (w.lang ?? 'de') === lang && !(lang === 'en' && noEnglish()))

// 상태 섞기: 앞 8개 복습(오늘 만기), 다음 4개 학습 중, 나머지 새 단어
// 새 계정(모두 안 배운 카드)은 localStorage 'worty.mock.fresh' = 1
const fresh = (() => {
  try {
    return localStorage.getItem('worty.mock.fresh') === '1'
  } catch {
    return false
  }
})()
const cards: Card[] = words.map((w, i) => {
  const base: Card = {
    word_id: w.id,
    state: 0,
    due: later(0),
    stability: 0,
    difficulty: 0,
    elapsed_days: 0,
    scheduled_days: 0,
    learning_steps: 0,
    reps: 0,
    lapses: 0,
    last_review: null,
    introduced_at: null,
    suspended: 0,
  }
  if (fresh) return base
  if (w.lang === 'en') return w.id <= 'e002' ? { ...base, state: 2, due: ago(0.2), stability: 9, difficulty: 5, scheduled_days: 9, reps: 3, last_review: ago(9), introduced_at: ago(12) } : base
  if (i < 8) return { ...base, state: 2, due: ago(0.2), stability: 6 + i * 5, difficulty: 5, scheduled_days: 6 + i * 5, reps: 4 + i, lapses: i % 4, last_review: ago(6 + i * 5), introduced_at: ago(40) }
  if (i === 11) return { ...base, state: 1, due: later(10 / 1440), stability: 2.3, difficulty: 5, learning_steps: 1, reps: 1, last_review: ago(0.001), introduced_at: ago(0.001) }
  if (i < 12) return { ...base, state: 1, due: ago(0.1), stability: 1.2, difficulty: 6, learning_steps: 1, reps: 1, last_review: ago(0.5), introduced_at: ago(1) }
  // 판 4 견본: 긴 낱말과 동사 견본은 오늘 복습에 들어오게(학습 카드, 오늘 목록, 문제에서 넘침을 본다)
  if (w.lemma === 'Leistungsbilanzüberschuss' || w.lemma === 'zunehmen') return { ...base, state: 2, due: ago(0.2), stability: 12, difficulty: 5, scheduled_days: 12, reps: 5, last_review: ago(12), introduced_at: ago(30) }
  // 12-07 긴 글자 견본: 오늘 복습 + 자주 틀림(단어 화면 자주 틀린 단어 · 표현 칸 맨 위)
  if (w.lemma === 'Kraftfahrzeughaftpflichtversicherung' || w.lemma.startsWith('jemandem oder etwas')) return { ...base, state: 2, due: ago(0.2), stability: 8, difficulty: 7, scheduled_days: 8, reps: 9, lapses: 4, last_review: ago(8), introduced_at: ago(50) }
  if (i < 14) return { ...base, state: 2, due: later(3), stability: 44, difficulty: 4, scheduled_days: 44, reps: 9, last_review: ago(41), introduced_at: ago(120) }
  return base
})

let settings: Settings = {
  new_per_day: fresh ? 10 : 5,
  session_max: 30,
  level: 'B1',
  vacation_until: '',
  swipe_mode: 4,
  onboarded: true,
  evening_mode: 'none_today',
  evening_min: 1,
  review_only_day: '',
  discord_on: true,
}

let webhook: { set: boolean; source: 'secret' | 'app' | null } = { set: false, source: null }

const inbox: InboxItem[] = [
  { id: 3, kind: 'morning', day: ago(0).slice(0, 10), sent_at: ago(0.3), opened_at: ago(0.29), status: 'sent', title: '오늘 카드 5, 10/13', body: 'Der ＿＿＿ nach Hamburg war anstrengend. (이사)\n답은 첫 카드에서, 나머지 4장', image: '/mascot/umzug.webp', link: '#/today?first=w002&n=3' },
  { id: 2, kind: 'evening', day: ago(1).slice(0, 10), sent_at: ago(0.6), opened_at: null, status: 'failed', title: '카드 4장 남았어요', body: '약 2분이면 끝나요.', image: null, link: '#/today?n=2' },
  { id: 1, kind: 'morning', day: ago(1).slice(0, 10), sent_at: ago(1.3), opened_at: null, status: 'sent', title: '오늘 카드 5, 10/12', body: 'die Umwelt, die Gewohnheit, das Gebäude\ndie Erfahrung, verschieben', image: null, link: '#/today?n=1' },
]

const reviewsLog: Record<string, Array<{ id: number; rating: Rating; reviewed_at: string; scheduled_days: number }>> = {
  w004: [
    { id: 11, rating: 3, reviewed_at: ago(11), scheduled_days: 11 },
    { id: 7, rating: 3, reviewed_at: ago(16), scheduled_days: 5 },
    { id: 3, rating: 1, reviewed_at: ago(18), scheduled_days: 0 },
  ],
}

const item = (w: Word): DeckItem => ({ word: w, card: cards.find((c) => c.word_id === w.id)! })

const norm = foldDe

function wordsList(q: URLSearchParams): WordsResponse {
  const lang = langOf(q)
  const raw = q.get('q') ?? ''
  const text = searchTerm(raw)
  const level = q.get('level') ?? 'all'
  const state = q.get('state') ?? 'all'
  const page = Number(q.get('page') ?? 1)
  const size = Number(q.get('size') ?? 30)
  const all = visible(lang)
    .map(item)
    .filter((it) => level === 'all' || it.word.level === level)
    .filter((it) => {
      if (state === 'all') return true
      if (state === 'new') return it.card.state === 0
      if (state === 'learning') return it.card.state === 1 || it.card.state === 3
      if (state === 'review') return it.card.state === 2
      if (state === 'suspended') return it.card.suspended === 1
      return it.card.state === 2 && it.card.stability >= 30
    })
    .filter((it) => !q.get('pos') || q.get('pos') === 'all' || it.word.pos === q.get('pos'))
    // 판 4 과제 17: 단어 탭은 표현 빼고, 표현 탭은 표현만
    .filter((it) => (q.get('kind') === 'word' ? it.word.pos !== 'phrase' : q.get('kind') === 'expr' ? it.word.pos === 'phrase' : true))
    .filter((it) => !q.get('image') || (q.get('image') === 'yes') === it.word.image)
    .filter((it) => q.get('weak') !== '1' || it.card.lapses >= 2)
    .filter((it) => q.get('week') !== '1' || (it.card.introduced_at ?? '') > ago(7))
    .filter((it) => !text || norm(it.word.lemma).includes(text) || (it.word.gloss_ko ?? '').includes(raw.trim()) || formHit(it.word.lemma, raw) !== undefined)
    .filter((it) => q.get('sort') !== 'learned' || it.card.introduced_at)
  const sort = q.get('sort')
  if (sort === 'learned') all.sort((a, b) => (b.card.introduced_at ?? '').localeCompare(a.card.introduced_at ?? ''))
  if (sort === 'weak') all.sort((a, b) => b.card.lapses - a.card.lapses)
  if (sort === 'alpha') all.sort((a, b) => a.word.lemma.replace(/^sich /, '').toLowerCase().localeCompare(b.word.lemma.replace(/^sich /, '').toLowerCase()))
  const items = all.slice((page - 1) * size, page * size).map((it) => {
    const hit = text && !norm(it.word.lemma).includes(text) ? formHit(it.word.lemma, raw) : undefined
    return hit ? { ...it, form_hit: hit } : it
  })
  return { total: all.length, page, size, items }
}

/** 활용형으로 맞은 꼴(서버 markFormHits 와 같은 규칙) */
const formHit = (lemma: string, raw: string) => {
  const t = formTerm(raw)
  return t ? (MOCK_GRAM[lemma]?.forms ?? '').split('|').find((f) => f && norm(f) === t) : undefined
}

function records(lang: Lang = 'de'): RecordsResponse {
  const t = new Date(Date.now() + 5 * 3_600_000)
  const todayStr = t.toISOString().slice(0, 10)
  const days: Array<{ day: string; count: number }> = []
  for (let d = 1; d <= t.getUTCDate(); d++) {
    const day = todayStr.slice(0, 8) + String(d).padStart(2, '0')
    days.push({ day, count: d % 7 === 3 ? 0 : d === t.getUTCDate() ? 9 : 4 + ((d * 7) % 15) })
  }
  const weak = visible(lang).map(item).filter((it) => it.card.lapses >= 2).sort((a, b) => b.card.lapses - a.card.lapses)
  const forecast = [12, 7, 16, 9, 5, 11, 4].map((count, i) => ({ day: new Date(t.getTime() + i * DAY).toISOString().slice(0, 10), count }))
  return {
    // 영어: 공부한 날은 두 언어 합, 장 수는 영어만(아직 영어로 채점한 적 없음)
    week: lang === 'en' ? { days: 5, reviews: 0, correct: 0 } : { days: 5, reviews: 84, correct: 76 },
    month: { month: todayStr.slice(0, 7), days },
    weak: weak.map((it) => ({ id: it.word.id, lemma: it.word.lemma, pos: it.word.pos, gender: it.word.gender, level: it.word.level, gloss_ko: it.word.gloss_ko, x: it.card.lapses })),
    forecast,
    memory: lang === 'en' ? { month: 0, week: 0, short: 2, gained: 0 } : { month: 136, week: 98, short: 55, gained: 7 },
    progress: lang === 'en' ? { B1: { learned: 0, total: 0 }, B2: { learned: 2, total: 728 }, C1: { learned: 0, total: 0 } } : { B1: { learned: 1120, total: 2400 }, B2: { learned: 322, total: 2800 }, C1: { learned: 40, total: 2700 } },
  }
}

function stats(): StatsResponse {
  const heat: StatsResponse['heat'] = []
  for (let i = 83; i >= 0; i--) {
    const d = new Date(Date.now() - i * DAY)
    const count = i % 7 === 3 ? 0 : 4 + ((i * 7) % 15)
    heat.push({ day: d.toISOString().slice(0, 10), count })
  }
  return {
    total_words: 2482,
    by_level: { B1: 1120, B2: 722, C1: 640 },
    by_state: { new: 1230, learning: 318, review: 276, relearning: 18 },
    images: 412,
    heat,
    streak_days: 12,
    due_tomorrow: 10,
  }
}

// 오늘 몫(기획 v8): 오늘 학습일 끝(다음 날 04:00 KST)까지 마감되는 복습 + 오늘 새 단어(+ 더 받은 것)
let extra = 0
const gradedToday = new Set<string>()
const rated = { good: 0, again: 0 }
function today(lang: Lang = 'de'): TodayResponse {
  const t = Date.now()
  const date = new Date(t + 5 * 3_600_000).toISOString().slice(0, 10) // 학습일(04시 경계)
  const dayEnd = new Date(Date.parse(`${date}T04:00:00+09:00`) + DAY).toISOString()
  const end = Date.parse(dayEnd)
  const due = visible(lang).map(item).filter((it) => it.card.state > 0 && new Date(it.card.due).getTime() < end)
  const fresh = visible(lang).map(item).filter((it) => it.card.state === 0).slice(0, Math.max(0, settings.new_per_day + extra - gradedNew()))
  const shown = settings.review_only_day === date ? [] : fresh
  const done = [...gradedToday].filter((id) => !due.some((d) => d.word.id === id)).length
  return {
    date,
    day_end: dayEnd,
    due: due.map((it, i) => (i % 3 === 2 && it.card.state === 2 ? { ...it, quick: true as const } : it)),
    fresh: shown,
    new_done_today: gradedNew(),
    reviewed_today: rated.good + rated.again,
    plan: { total: done + due.length + shown.length, done, fresh_total: settings.review_only_day === date ? 0 : settings.new_per_day + extra, extra, extra_max: 20 },
    ratings: rated,
    settings,
    ...(lang === 'en' ? { lang_words: visible('en').length } : {}),
  }
}
/** 목업 여행: 지난날까지 온 조각(기본 7) + 오늘 채점. 도착 화면은 localStorage 'worty.mock.trip' 에 조각 수를 넣어 본다 */
function mockTrip(): TripResponse {
  let past = 7
  try {
    past = Number(localStorage.getItem('worty.mock.trip') ?? 7)
  } catch {
    /* 기본값 */
  }
  const add = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10)
  const day = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10)
  const n = gradedToday.size
  const days = Array.from({ length: past }, (_, i) => ({ day: add(TRIP_START, i), n: 10 }))
  const st = tripOf([...days, { day: add(TRIP_START, past), n }], new Set())
  const monday = add(day, -((new Date(day + 'T00:00:00Z').getUTCDay() + 6) % 7))
  const arrivals = st.arrivals.map((a) => (a.day === add(TRIP_START, past) ? { ...a, day } : a))
  return { ...st, arrivals, day, today: { n, parts: partsOf(n, false) }, week: [...new Set([monday, ...(n ? [day] : [])])] }
}
const newGraded = new Set<string>()
const gradedNew = () => newGraded.size

// 새로고침 점검(게이트 전용): localStorage 'worty.mock.keep' = 1 이면 채점을 남겨 두고 다음에 열 때 다시 반영
const keeping = (() => {
  try {
    return localStorage.getItem('worty.mock.keep') === '1'
  } catch {
    return false
  }
})()

function applyReviews(body: ReviewsRequest, replay = false) {
  if (keeping && !replay) localStorage.setItem('worty.mock.kept', JSON.stringify([...JSON.parse(localStorage.getItem('worty.mock.kept') ?? '[]'), ...body.reviews]))
  const touched: Card[] = []
  for (const r of body.reviews) {
    const c = cards.find((x) => x.word_id === r.word_id)
    if (!c) continue
    const days = r.rating === 1 ? 0 : r.rating === 2 ? 1 : r.rating === 3 ? 3 : 8
    if (c.state === 0) newGraded.add(c.word_id)
    gradedToday.add(c.word_id)
    if (r.rating >= 2) rated.good++
    else rated.again++
    // 서버(FSRS)처럼: 새 카드는 「아주 쉬움」이 아니면 학습 중(state 1, 10분 뒤), 처음 채점한 때가 배운 날
    const first = c.state === 0 && r.rating < 4
    c.introduced_at ??= r.reviewed_at
    Object.assign(c, { state: first ? 1 : r.rating === 1 ? 3 : 2, due: later(first ? 10 / 1440 : days || 0.01), reps: c.reps + 1, lapses: c.lapses + (r.rating === 1 ? 1 : 0), last_review: r.reviewed_at, scheduled_days: days })
    if (!touched.includes(c)) touched.push(c)
  }
  return { applied: body.reviews.length, cards: touched }
}

if (keeping) applyReviews({ session_id: 'kept', reviews: JSON.parse(localStorage.getItem('worty.mock.kept') ?? '[]') }, true)

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

const requests: WordRequestItem[] = [
  { id: 2, text: 'ermittelte', url: 'https://www.dw.com/de/x', created_at: ago(0), status: 'queued', word_id: null, lemma: null, note: null, learned: false },
  { id: 1, text: 'Umzug', url: null, created_at: ago(1), status: 'exists', word_id: 'w002', lemma: 'Umzug', note: null, learned: true },
]
// 그림 확인 목록(오래된 것 먼저). 그림은 public/mascot 에 있는 4장(api.ts MOCK_IMG)
const pendingReview: PendingReviewItem[] = [
  ['w004', 'Entscheidung', 'die', '결정', 5],
  ['w002', 'Umzug', 'der', '이사', 3],
  ['w003', 'Verspätung', 'die', '연착, 지각', 1],
  ['w005', 'Vertrag', 'der', '계약(서)', 0],
].map(([id, lemma, gender, gloss_ko, days]) => ({ id: String(id), at: ago(Number(days)), days: Number(days), lemma: String(lemma), gender: String(gender), gloss_ko: String(gloss_ko) }))
const changes: ChangeItem[] = [
  { id: 2, word_id: 'w004', lemma: 'Entscheidung', field: 'level', old: 'B1', new: 'B2', why: '검토 판정 · 안 바꿈: DAFlex: B1', source: 'review', applied: 0, reverted_at: null, at: ago(0) },
  { id: 1, word_id: 'w002', lemma: 'Umzug', field: 'gloss_ko', old: '이동', new: '이사', why: '주된 뜻은 이사', source: 'report', applied: 1, reverted_at: null, at: ago(0) },
]

/** 견본 사전 표제어 — 지어낸 글(사전 글 아님) */
const MOCK_DICT = {
  id: 9001, lemma: 'Umzug', head: 'U̱m·zug', homonym: null, pos: 'noun', pos_all: 'noun', gender: 'der', plural: 'Umzüge', decl: '-(e)s, Umzüge',
  ipa: '/ˈʊmtsuːk/', star: 2, strong: 0, aux: null, parent: null,
  senses: [
    { seq: 0, grp: 0, pos_label: 'm.', no: '1', frame: null, domain: null, note: null, gloss: '이사, 집 옮기기', see: null,
      examples: [{ de: 'Der Umzug in die neue Wohnung dauerte zwei Tage.', ko: '새 집으로 이사하는 데 이틀이 걸렸다' }] },
    { seq: 1, grp: 0, pos_label: 'm.', no: '2', frame: null, domain: '행사', note: '거리에서', gloss: '행렬, 퍼레이드', see: null, examples: [] },
  ],
  subs: [{ id: 9002, lemma: 'Umzugskarton', gloss: '이삿짐 상자' }],
}
const MOCK_HIT = { id: 9001, lemma: 'Umzug', homonym: null, pos: 'noun', gender: 'der', star: 2, sub: false, gloss: '이사, 집 옮기기' }

export async function mockHandle(method: string, path: string, body?: unknown): Promise<unknown> {
  await wait(120)
  const url = new URL(path, 'http://mock')
  const p = url.pathname
  // 화면 점검용 상태: localStorage 'worty.mock.state' = done(오늘 몫 끝) · fail(서버 500) · offline(인터넷 끊김) · words-fail(단어 둘째 쪽부터 끊김)
  const state = (() => {
    try {
      return localStorage.getItem('worty.mock.state')
    } catch {
      return null
    }
  })()
  if (state === 'offline' || (state === 'words-fail' && p === '/api/words' && Number(url.searchParams.get('page')) > 1)) throw new TypeError('Failed to fetch')
  if (state === 'fail') {
    const { ApiError } = await import('./api.ts')
    const { serverErrorText } = await import('./errors.ts')
    throw new ApiError(500, serverErrorText(500, 'internal'), 'internal')
  }
  if (p === '/api/today' && state === 'done') {
    const t = today(langOf(url.searchParams))
    return { ...t, due: [], fresh: [], reviewed_today: 21, plan: { ...t.plan, total: 21, done: 21 }, ratings: { good: 18, again: 3 } }
  }
  if (p === '/api/today') return today(langOf(url.searchParams))
  if (p === '/api/today/more' && method === 'POST') {
    extra = Math.min(20, extra + 5)
    return today(langOf(url.searchParams))
  }
  if (p === '/api/practice' && method === 'GET') {
    const n = Number(url.searchParams.get('n') ?? 10)
    const lw = visible(langOf(url.searchParams))
    const learned = lw.map(item).filter((it) => it.card.state !== 0)
    const cars = lw.map(item).filter((it) => it.word.parts?.length)
    return { items: url.searchParams.get('scope') === 'parts' ? cars : learned.slice(0, n * 2), pool: lw.map(({ id, lemma, pos, gender, gloss_ko }) => ({ id, lemma, pos, gender, gloss_ko })) }
  }
  if (p === '/api/practice' && method === 'POST') {
    const rs = (body as { results: Array<{ word_id: string; correct: boolean }> }).results
    return { ok: true, count: rs.length, relearn: [...new Set(rs.filter((r) => !r.correct).map((r) => r.word_id))] }
  }
  if (p === '/api/reviews' && method === 'POST') return applyReviews(body as ReviewsRequest)
  if (p === '/api/words') return wordsList(url.searchParams)
  if (p === '/api/words/counts') return { weak: cards.filter((c) => c.lapses >= 2).length, week: cards.filter((c) => (c.introduced_at ?? '') > ago(7)).length, learning: 14, new_per_day: 5 }
  if (p === '/api/trip') return mockTrip()
  if (/^\/api\/trip\/card\/\d+$/.test(p)) {
    const pics = visible('de').filter((w) => w.image).slice(0, 6)
    return { stop: Number(p.split('/').pop()), day: ago(1).slice(0, 10), words: pics.map((w) => ({ id: w.id, lemma: w.lemma, pos: w.pos, gender: w.gender, gloss_ko: w.gloss_ko })) }
  }
  if (p === '/api/stats/records') return records(langOf(url.searchParams))
  if (method === 'POST' && /^\/api\/word\/[\w-]+\/known$/.test(p)) return { ok: true, due: iso(new Date(now().getTime() + 7 * 86_400_000)), added: null }
  if (/^\/api\/word\/[\w-]+\/today$/.test(p) && method === 'POST') {
    const c = cards.find((x) => x.word_id === p.split('/')[3])
    if (!c) return { ok: true, mode: 'review' } // 목업 기사 낱말(w0100 등)은 카드 목록에 없다
    c.suspended = 0
    return { ok: true, mode: c.state === 0 ? 'new' : 'review' }
  }
  if (p === '/api/lookup' && langOf(url.searchParams) === 'en') {
    const f = (url.searchParams.get('form') ?? '').trim().toLowerCase()
    const hit = visible('en').filter((w) => w.lemma.toLowerCase() === f)
    return { items: hit.map((w) => ({ id: w.id, lemma: w.lemma, pos: w.pos, gender: null, gloss_ko: w.gloss_ko, level: w.level, learned: (cards.find((c) => c.word_id === w.id)?.reps ?? 0) > 0, suspended: false })) }
  }
  if (p === '/api/lookup') {
    const f = (url.searchParams.get('form') ?? '').toLowerCase()
    const fk = formKey(f)
    const base = (w: Word) => w.lemma.toLowerCase().replace(/^sich /, '')
    const byLemma = words.filter((w) => w.lang === 'de' && f && (base(w) === f || f.startsWith(base(w).slice(0, Math.max(4, base(w).length - 2)))))
    const byForm = words.filter((w) => fk && !byLemma.includes(w) && (MOCK_GRAM[w.lemma]?.forms ?? '').includes(`|${fk}|`))
    return { items: [...byLemma, ...byForm].slice(0, 3).map((w) => ({ id: w.id, lemma: w.lemma, pos: w.pos, gender: w.gender, gloss_ko: w.gloss_ko, level: w.level, learned: (cards.find((c) => c.word_id === w.id)?.reps ?? 0) > 0, suspended: false, gram: w.gram ?? null, ...(byForm.includes(w) ? { via: fk } : {}) })) }
  }
  // 판 4 ✦: 목업은 열쇠가 있는 척(단추가 보이게), 채운 값은 고정 글
  if (p === '/api/fill' && method === 'GET') return { enabled: true }
  if (p === '/api/fill' && method === 'POST') {
    const t = String((body as { text?: string })?.text ?? '')
    if (langOf(url.searchParams) === 'en') return { meaning: '목업 뜻', example: `Here is ${t} in a sentence.`, example_ko: '여기 문장에 그 낱말이 있어요.', memo: '목업 외울 거리', level: 'C1' }
    return { meaning: '목업 뜻', example: `Hier steht ${t} im Satz.`, example_ko: '여기 문장에 그 낱말이 있다.', memo: '목업 외울 거리' }
  }
  if (/^\/api\/articles\/\d+\/add-word$/.test(p) && method === 'POST') return { ok: true, mode: 'new', id: 'w900', created: true }
  if (/^\/api\/word\/[\w-]+\/suspend$/.test(p) && method === 'POST') {
    const c = cards.find((x) => x.word_id === p.split('/')[3])
    if (c) c.suspended = (body as { suspended: boolean }).suspended ? 1 : 0
    return { ok: true, suspended: Boolean((body as { suspended: boolean }).suspended) }
  }
  // 프라임 사전: 견본에는 사전 글을 두지 않는다(저장소 공개) — 빈 결과만
  // 화면 확인용 지어낸 표제어 하나(w002 Umzug 만 짝, 나머지는 짝 없음)
  if (p.startsWith('/api/dict/word/'))
    return p.endsWith('/w002') ? { linked: true, entries: [MOCK_DICT], candidates: [] } : { linked: false, entries: [], candidates: [MOCK_HIT] }
  if (p === '/api/dict/entry/' + MOCK_DICT.id) return MOCK_DICT
  if (p === '/api/dict/search') return url.searchParams.get('q') ? { de: [MOCK_HIT], ko: [] } : { de: [], ko: [] }
  if (/^\/api\/word\/[\w-]+\/dict$/.test(p) && method === 'POST') return { ok: true }
  if (p.startsWith('/api/dict/')) throw new Error('없는 사전 표제어')
  if (p.startsWith('/api/word/')) {
    const w = words.find((x) => x.id === decodeURIComponent(p.slice('/api/word/'.length)))
    if (!w) throw new Error('없는 단어')
    const revs = reviewsLog[w.id] ?? []
    const x = revs.filter((r) => r.rating === 1).length
    return { ...item(w), reviews: revs, ox: { o: Math.max(revs.length, item(w).card.reps) - x, x } }
  }
  if (p === '/api/stats') return stats()
  if (p === '/api/drill') {
    const n = Number(url.searchParams.get('n') ?? 10)
    // 오늘 범위는 서버처럼 오늘 채점한 단어. 채점이 없으면(화면 점검) 배운 단어 전부
    const graded = url.searchParams.get('scope') === 'today' && gradedToday.size > 0
    return { items: visible(langOf(url.searchParams)).map(item).filter((it) => (graded ? gradedToday.has(it.word.id) : it.card.state !== 0)).slice(0, n) }
  }
  if (p === '/api/artikel') {
    const nouns = words.map(item).filter((it) => it.word.pos === 'noun' && it.word.gender)
    return { items: nouns.slice(0, Number(url.searchParams.get('n') ?? 20)) }
  }
  if (/^\/api\/words\/[\w-]+\/report$/.test(p) && method === 'POST') {
    // 게이트가 보내기 실패 안내를 보려고 쓰는 메모
    if ((body as { note?: string })?.note === '실패시험') throw new Error('서버 오류 500')
    return { ok: true, id: 1 }
  }
  if (p === '/api/requests' && method === 'GET') {
    const en = langOf(url.searchParams) === 'en'
    return { items: requests.filter((r) => (r.word_id?.startsWith('e') ?? false) === en) }
  }
  if (p === '/api/requests' && method === 'POST' && langOf(url.searchParams) === 'en') {
    // 영어는 바로 카드(서버 addEnglish 흉내): 같은 표제어면 맨 앞으로, 아니면 새 단어
    const b = body as { text: string; url?: string; meaning?: string; memo?: string }
    const have = visible('en').find((w) => w.lemma.toLowerCase() === b.text.toLowerCase())
    const id = have?.id ?? `e${String(900 + requests.length)}`
    if (!have) {
      words.push({ ...visible('en')[0], id, lemma: b.text, pos: /\s/.test(b.text) ? 'phrase' : 'other', ipa: null, level: 'C1', gloss_ko: b.meaning || '목업 뜻', example_de: `Here is ${b.text} in a sentence.`, example_ko: '여기 문장에 그 낱말이 있어요.' })
      cards.push({ ...cards.find((c) => c.word_id === visible('en')[0].id)!, word_id: id, state: 0, reps: 0, lapses: 0, introduced_at: null })
    }
    const status = have ? 'exists' : 'added'
    requests.unshift({ id: requests.length + 1, text: b.text, url: b.url ?? null, created_at: iso(now()), status, word_id: id, lemma: have?.lemma ?? b.text, note: null, meaning: b.meaning ?? null, memo: b.memo ?? null, learned: false })
    return { ok: true, id: requests.length, duplicate: false, status, word_id: id }
  }
  if (p === '/api/requests' && method === 'POST') {
    const b = body as { text: string; url?: string; meaning?: string; memo?: string }
    requests.unshift({ id: requests.length + 1, text: b.text, url: b.url ?? null, created_at: iso(now()), status: 'queued', word_id: null, lemma: null, note: null, meaning: b.meaning ?? null, memo: b.memo ?? null, learned: false })
    return { ok: true, id: requests.length, duplicate: false }
  }
  if (p === '/api/admin/pending-review') return { items: pendingReview }
  if (/^\/api\/admin\/pending\/[\w-]+\/(approve|reject)$/.test(p) && method === 'POST') {
    const i = pendingReview.findIndex((x) => x.id === p.split('/')[4])
    if (i >= 0) pendingReview.splice(i, 1)
    return { ok: true }
  }
  if (p === '/api/changes') return { items: changes }
  if (/^\/api\/changes\/\d+\/revert$/.test(p) && method === 'POST') {
    const c = changes.find((x) => x.id === Number(p.split('/')[3]))
    if (c) c.reverted_at = iso(now())
    return { ok: true }
  }
  if (p === '/api/inbox') return { items: inbox }
  if (/^\/api\/notifications\/\d+\/open$/.test(p) && method === 'POST') {
    const it = inbox.find((x) => x.id === Number(p.split('/')[3]))
    if (it && !it.opened_at) it.opened_at = iso(now())
    return { ok: true }
  }
  if (p === '/api/webhook' && method === 'GET') return webhook
  if (p === '/api/webhook' && method === 'PUT') {
    webhook = { set: true, source: 'app' }
    return { ok: true, status: 'sent' }
  }
  if (p === '/api/settings' && method === 'GET') return settings
  if (p === '/api/settings' && method === 'PUT') {
    settings = { ...settings, ...(body as Partial<Settings>) }
    return settings
  }
  if (p === '/api/test-notification' && method === 'POST') {
    inbox.unshift({ id: inbox.length + 1, kind: 'test', day: iso(now()).slice(0, 10), sent_at: iso(now()), opened_at: null, status: 'sent', title: '시험 통', body: 'Worty 와 디스코드가 연결됐어요.', image: null, link: null })
    return { ok: true, status: 'sent', discord: { ok: true }, push: { ok: false, sent: 0, failed: 0, gone: 0, error: 'no_subscription' } }
  }
  throw new Error(`mock: ${method} ${path}`)
}
