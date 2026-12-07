// 판 4 과제 16: 표현 맞추기 열쇠. 「etwas in Kraft treten」과 「in Kraft treten」, 「jemanden zu etwas verpflichten」과
// 「jdn. zu etw. verpflichten」을 같은 표현으로 본다(자리 말 etwas, jemanden, jdn … 와 문장부호를 뺀 소문자).
// 기사에서 표현을 저장할 때 단어 표의 같은 표현을 찾고, 기사 화면의 「저장됨」 표시를 맞출 때 쓴다.

const SLOT = /\(sich\)|\b(etwas|jemanden|jemandem|jemandes|jemand|etw|jdn|jdm|jds|sth|sb|so|one's)\.?(?=\s|$)/g
const PUNCT = /[.,;:!?()"'„“”‚‘’…/-]/g

export function exprKey(s: unknown): string {
  return String(s ?? '')
    .toLowerCase()
    .replace(SLOT, ' ')
    .replace(PUNCT, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
