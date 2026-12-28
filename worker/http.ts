// HTTP 오류 하나: 처리기·DB 함수가 던지면 index.ts 가 {error} 와 상태 코드로 돌려준다.
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const bad = (msg: string) => new HttpError(400, msg);

/** 요청 본문 상한(바이트). 열쇠 없는 길은 PUBLIC_MAX, 관리 작업의 단어 · 사전 묶음(500줄)은 BULK_MAX */
export const JSON_MAX = 1_000_000;
export const PUBLIC_MAX = 2_000;
export const BULK_MAX = 10_000_000;

/** JSON 본문 읽기. max 를 넘으면 끝까지 읽지 않고 413(길이 표시가 없거나 틀려도 받은 만큼 센다) */
export async function readJson<T>(req: Request, max = JSON_MAX): Promise<T> {
  const tooLarge = new HttpError(413, 'too_large');
  if (Number(req.headers.get('content-length') ?? 0) > max) throw tooLarge;
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = (req.body as ReadableStream<Uint8Array> | null)?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge;
    }
    parts.push(value);
  }
  const buf = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    buf.set(p, at);
    at += p.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(buf)) as T;
  } catch {
    throw bad('invalid_json');
  }
}
