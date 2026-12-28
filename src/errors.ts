// 서버 오류 코드({error}) → 화면 문구. 모르는 코드는 우리말 문장을 먼저 쓰고 번호와 코드는 괄호로 뒤에
const TEXT: Record<string, string> = {
  changed_since: '그 뒤에 카드가 또 바뀌어서 되돌릴 수 없어요.',
  not_revertible: '되돌릴 수 없는 항목이에요.',
  not_found: '찾을 수 없어요.',
  bad_text: '글자로 된 단어 하나(60자 이내)만 넣어 주세요.',
  bad_url: '링크는 https://로 시작하는 주소만 넣을 수 있어요.',
  'bad kind': '수정할 항목을 하나 골라 주세요.',
  bad_webhook_url: '디스코드 웹후크 주소가 아니에요. 「웹후크 URL 복사」로 받은 주소를 붙여 넣어 주세요.',
  db_quota: '오늘 쓸 수 있는 양을 다 썼어요. 한국 시간 오전 9시에 다시 열려요.',
}

export function serverErrorText(status: number, code?: string): string {
  // 번호와 코드는 폰에서 원인을 짚으려고 남긴다. 덩어리 자리(ErrorText)는 괄호를 아랫줄로 내리고 토스트는 그대로 한 줄
  return (code && TEXT[code]) || `서버에 문제가 생겼어요. 잠시 뒤에 다시 해 주세요. (오류 ${status}${code ? `, ${code}` : ''})`
}
