// 판 4 과제 20 ✦(해커스 1차 「AI 뜻 채우기」): 단어 추가에서 ✦ 를 누르면 Gemini 가 뜻, 예문, 외울 거리를 채워 준다.
//   GET  /api/fill        — {enabled}: Worker 에 GEMINI_API_KEY 가 있을 때만 true(없으면 화면이 ✦ 를 숨긴다)
//   POST /api/fill {text} — {meaning, example, example_ko, memo}(?lang=en 이면 영어 프롬프트, level 도). 열쇠가 없으면 503 no_key, AI 실패면 502 ai_failed
// 넣지는 않는다: 채운 값은 입력칸에 들어가고, 사용자가 고친 뒤 저장(/api/requests)한다. 열쇠는 헤더로(URL 에 넣으면 오류 문구에 찍힌다).
// 시험: tests/v4-fill.test.mjs
import type { Env } from './env.ts';
import { HttpError, bad, readJson } from './http.ts';
import { REQ_TEXT } from '../shared/request.ts';
import type { FillInfoResponse, FillResponse, Lang, Level } from '../shared/api.ts';
import { langOf } from './stats.ts';
import { studyDay } from './time.ts';

interface Ctx {
  req: Request;
  env: Env;
  url: URL;
  params: string[];
}

export const FILL_MODEL = 'gemini-flash-lite-latest';
const TIMEOUT_MS = 20_000;

/** 프롬프트(독일어 단어 → 한국어 학습 카드 거리). JSON 객체 하나만 받는다 */
export function fillPrompt(text: string): string {
  return [
    '독일어 학습 카드를 채운다. 아래 낱말(또는 표현)에 대해 JSON 객체 하나만 답하라.',
    '{"meaning": 한국어 뜻(가장 흔한 뜻 1~3개, 쉼표로, 40자 이내),',
    ' "example": 이 낱말이 들어간 B1~B2 수준 독일어 예문 한 문장(15단어 이내),',
    ' "example_ko": 그 예문의 자연스러운 한국어 번역,',
    ' "memo": 외울 거리 한두 줄(어원, 구성, 함께 쓰는 말 중 확실한 것만, 80자 이내, 모르면 빈 문자열)}',
    '활용형이면 기본형 기준으로 뜻을 쓴다. 지어내지 말 것.',
    `낱말: ${text}`,
  ].join('\n');
}

/** 영어 프롬프트: 뜻, 예문, 외울 거리 + CEFR 레벨(영어 카드는 넣을 때 바로 만들어져 레벨도 같이 받는다) */
export function fillPromptEn(text: string): string {
  return [
    '영어 학습 카드를 채운다(학습자 = 한국어 화자, B1~C1). 아래 낱말(또는 표현)에 대해 JSON 객체 하나만 답하라.',
    '{"meaning": 한국어 뜻(가장 흔한 뜻 1~3개, 쉼표로, 40자 이내),',
    ' "example": 이 낱말이 들어간 자연스러운 영어 예문 한 문장(20단어 이내),',
    ' "example_ko": 그 예문의 자연스러운 한국어 번역(~해요체),',
    ' "memo": 외울 거리 한두 줄(어원, 함께 쓰는 말, 헷갈리는 낱말 중 확실한 것만, 80자 이내, 모르면 빈 문자열),',
    ' "level": 이 뜻의 CEFR 레벨(A1|A2|B1|B2|C1|C2)}',
    '변화형이면 기본형 기준으로 뜻을 쓴다. 지어내지 말 것.',
    `낱말: ${text}`,
  ].join('\n');
}

/** CEFR 6단 → 앱 3단(A1~B1 → B1, C2 → C1). 모르는 값은 null */
export function cefr3(v: unknown): Level | null {
  const x = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return x === 'A1' || x === 'A2' || x === 'B1' ? 'B1' : x === 'B2' ? 'B2' : x === 'C1' || x === 'C2' ? 'C1' : null;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Gemini 응답 본문 → FillResponse. 뜻이 비면 null */
export function parseFill(j: unknown): FillResponse | null {
  const c = (j as { candidates?: Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }> })?.candidates?.[0];
  const text = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('').trim();
  const body = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  let v: unknown;
  try {
    v = JSON.parse(body);
  } catch {
    const m = body.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      v = JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
  const o = (Array.isArray(v) ? v[0] : v) as Record<string, unknown> | null;
  if (!o || typeof o !== 'object') return null;
  const lv = cefr3(o.level);
  const out: FillResponse = { meaning: str(o.meaning, 80), example: str(o.example, 200), example_ko: str(o.example_ko, 200), memo: str(o.memo, 200), ...(lv ? { level: lv } : {}) };
  return out.meaning ? out : null;
}

async function fillInfo({ env }: Ctx): Promise<Response> {
  return Response.json({ enabled: Boolean(env.GEMINI_API_KEY) } satisfies FillInfoResponse);
}

/** Gemini 에 한 번 묻는다. 열쇠가 없으면 503 no_key, 붐비면 429 ai_busy, 그 밖 실패는 502 ai_failed */
export async function askFill(text: string, lang: Lang, key: string | undefined): Promise<FillResponse> {
  if (!key) throw new HttpError(503, 'no_key');
  let res: Response;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${FILL_MODEL}:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: lang === 'en' ? fillPromptEn(text) : fillPrompt(text) }] }],
        generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new HttpError(502, 'ai_failed');
  }
  // 열쇠, 몫 같은 바깥 오류 문구는 화면에 넘기지 않는다(상태 번호만 로그에)
  if (!res.ok) {
    console.error(`fill: gemini ${res.status}`);
    throw new HttpError(res.status === 429 ? 429 : 502, res.status === 429 ? 'ai_busy' : 'ai_failed');
  }
  const out = parseFill(await res.json().catch(() => null));
  if (!out) throw new HttpError(502, 'ai_failed');
  return out;
}

/** 하루(학습일) AI 채우기 상한. 앱에서 부르는 두 길(✦ 채우기, 영어 단어 바로 넣기)이 같이 쓴다 — 매일 작업의 AI 몫을 남긴다 */
export const FILL_DAY_MAX = 100;
const FILL_KEY = 'fill_day'; // settings 한 줄 'YYYY-MM-DD 횟수'(날이 바뀌면 1 부터)

/** 오늘 횟수를 하나 올리고(한 문장이라 겹쳐 불러도 맞게 셈) 상한을 넘었으면 429 ai_busy, 아니면 Gemini 에 묻는다 */
export async function askFillCounted(db: D1Database, text: string, lang: Lang, key: string | undefined): Promise<FillResponse> {
  if (!key) throw new HttpError(503, 'no_key');
  const day = studyDay();
  const row = await db
    .prepare(
      `INSERT INTO settings(key, value) VALUES ('${FILL_KEY}', ?) ON CONFLICT(key) DO UPDATE SET value =
         CASE WHEN substr(settings.value, 1, 10) = substr(excluded.value, 1, 10)
           THEN substr(settings.value, 1, 11) || CAST(CAST(substr(settings.value, 12) AS INTEGER) + 1 AS TEXT) ELSE excluded.value END
       RETURNING value`,
    )
    .bind(`${day} 1`)
    .first<{ value: string }>();
  if (!(Number(row?.value.slice(11)) <= FILL_DAY_MAX)) throw new HttpError(429, 'ai_busy');
  return askFill(text, lang, key);
}

async function postFill({ req, env, url }: Ctx): Promise<Response> {
  const body = await readJson<{ text?: unknown }>(req);
  const text = typeof body?.text === 'string' ? body.text.trim().replace(/…/g, '...') : '';
  if (!REQ_TEXT.test(text)) throw bad('text must be one word or phrase');
  return Response.json((await askFillCounted(env.DB, text, langOf(url), env.GEMINI_API_KEY)) satisfies FillResponse);
}

export const FILL_ROUTES: Array<[string, RegExp, (c: Ctx) => Promise<Response>]> = [
  ['GET', /^\/api\/fill$/, fillInfo],
  ['POST', /^\/api\/fill$/, postFill],
];
