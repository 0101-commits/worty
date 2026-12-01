// 옛 앱 서버 주소 wortling.e-hcg.workers.dev → 새 주소 worty.pages.dev 로 넘기기만 한다(v14 D3, 2026-12-01).
// 앱 서버는 이름이 worty 로 바뀌었다(v14 D2). 이 Worker 는 옛 주소로 들어온 기기(옛 홈 화면 앱 · 북마크)를 새 주소로 모으는 일만 한다.
// 308 = 메서드와 본문을 그대로 넘김. 데이터 · 열쇠는 없다.
export default {
  fetch(request) {
    const u = new URL(request.url)
    return Response.redirect('https://worty.pages.dev' + u.pathname + u.search, 308)
  },
}
