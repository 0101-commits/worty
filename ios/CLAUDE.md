# Worty 아이폰 앱, 이어 만드는 규칙

- 화면은 모두 Swift(SwiftUI, iOS 17 이상)로 만든다. 웹 화면을 띄우지 않는다(2026-12-24 사용자 결정).
- `Core/` = 서버 연결, 자료 모양, 규칙(화면 없음). `App/` = 화면. 규칙을 새로 넣으면 Core 에 두고 시험을 붙인다.
- `.xcodeproj` 는 저장소에 없다. 파일을 더하거나 `project.yml` 을 고치면 `./setup.sh` 를 다시 한다.
- 확인: `(cd Core && swift test)` → `tools/shots.sh` (견본 자료로 화면마다 촬영) → `shots/*.png` 를 눈으로 본다. 화면을 더하면 `Tab` 이나 `Launch.screen` 과 `tools/shots.sh` 의 목록에도 더한다.
- GitHub 의 iOS 검사도 같은 일을 한다. 촬영한 화면은 작업 결과 `ios-shots` 에 있다.
- 무료 Apple ID 로 서명한다. 푸시 알림(aps-environment), Associated Domains 는 넣지 않는다. 넣으면 설치가 안 된다.
- 화면 글은 우리말, 나열은 쉼표(가운뎃점 안 씀), 바탕은 밝게만.

## Worty 규칙

- 서버 계약의 원본은 `../shared/api.ts`, 길은 `../worker/index.ts`. 한쪽을 고치면 `Core/Sources/WortyCore/Models.swift` 도 고치고 `node ios/tools/fixtures.mjs` 로 견본을 다시 뽑는다.
- 복습 간격은 서버가 정한다. 앱에서 FSRS 를 다시 만들지 않고 답으로 온 `Card.due` 를 쓴다.
- 채점은 누르자마자 `Outbox` 에 적고 다음 장에서 보낸다(그래서 한 장 되돌리기가 된다). 보내기는 `Store.flush` 한 길로만 한다. 두 길로 나누면 같은 채점이 두 번 적힐 수 있다.
- 오늘 목록은 서버 답을 그대로 쓰지 않고 `Today.hiding`(못 보낸 「알아요」 카드 빼기)을 거친다. 판을 닫을 때는 `Today.keeping` 으로 끝낸 카드를 바로 뺀다. 빠뜨리면 전파가 끊겼을 때 같은 카드를 또 풀게 된다.
- 앱키는 키체인에만 둔다. 화면이나 기록에 남기지 않는다.
- 이 저장소의 main 은 자동 작업이 매일 커밋한다. 올리기 전에 `git pull --rebase` 를 한다.

## 화면

| 웹 원본(../src) | 상태 | Swift |
|---|---|---|
| screens/Access.tsx, Setup.tsx | 앱키로 들어가기만 됨. QR 로 들어오기 남음 | LoginView |
| screens/Today.tsx | 남은 수, 시작, 단어 줄, 새 단어 더 받기 됨. 기차 창 그림, 복습만, 휴가 남음 | TodayView |
| screens/Session.tsx, SwipeDeck.tsx, HardIntro.tsx | 소개, 뒤집기, 밀기, 되돌리기 됨. 문제를 섞어 내는 규칙(session.ts planStep) 남음 | SessionView, Core/Deck |
| screens/Quiz.tsx, practice.ts | 남음: 뜻 고르기, 빈칸, 짝 맞추기, 쓰기, 듣기, 관사 | |
| screens/Words.tsx, wordsFilter.ts | 목록과 찾기 됨. 거르기, 정렬, 묶음 남음 | WordsView |
| 단어 상세, Gram.tsx, Report.tsx | 뜻, 예문, 듣기, 기록 됨. 문법 칸, 합성어 풀이, 신고 남음 | WordView |
| 기록 | 이번 주, 7일 예상, 레벨, 자주 틀린 단어 됨. 달력 남음 | RecordsView |
| screens/Settings.tsx | 하루 새 단어 수만 됨 | SettingsView |
| screens/Practice.tsx, Drill.tsx, Artikel.tsx, Games.tsx | 남음 | |
| screens/Article.tsx, Read.tsx, articles.ts | 남음 | |
| screens/DictScreen.tsx, Dict.tsx | 남음 | |
| AddWord.tsx, lang.ts(영어) | 남음. 지금은 독일어만 | |
| screens/Inbox.tsx, Changes.tsx, ImageReview.tsx | 남음 | |

다음 차례: 1) 문제 섞기(Quiz) 2) 단어 거르기와 문법 칸 3) 기사 4) 사전 5) 단어 넣기와 영어. 그 뒤 알림은 기기 안 예약 알림(UNUserNotificationCenter, 무료 계정도 됨)으로 아침 07:30, 저녁 21:00 을 만들 수 있다.
