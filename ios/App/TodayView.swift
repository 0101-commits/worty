import SwiftUI
import WortyCore

struct TodayView: View {
    @Environment(Store.self) private var store
    @Environment(\.scenePhase) private var phase
    @State private var today: Today?
    @State private var error: String?
    @State private var adding = false
    @State private var playing: Today?
    @State private var showAll = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let error { ErrorBox(message: error, retry: load) }
                    if let t = today {
                        summary(t)
                        words(t)
                    } else if error == nil {
                        ProgressView().frame(maxWidth: .infinity, minHeight: 240)
                    }
                }
                .padding(20)
            }
            .background(Theme.bg)
            .navigationTitle("오늘")
            .refreshable { await load() }
            .navigationDestination(for: Word.self) { WordView(id: $0.id, word: $0) }
        }
        // 열 때와 앱으로 돌아올 때 받는다. 새벽 4시를 넘겼거나 다른 기기에서 공부했을 수 있다
        .task(id: phase) { if phase == .active, playing == nil { await load() } }
        .fullScreenCover(item: $playing, onDismiss: { Task { await load() } }) { t in
            SessionView(today: t) { left in today = today?.keeping(left) }
        }
    }

    private func summary(_ t: Today) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            if t.left.isEmpty {
                Text(t.plan.total > 0 ? "오늘 몫을 끝냈어요" : "오늘 볼 카드가 없어요").font(.title2.bold())
                if t.plan.total > 0 {
                    Text("맞힌 카드 \(t.ratings.good)장, 다시 볼 카드 \(t.ratings.again)장").foregroundStyle(Theme.ink2)
                }
                if t.plan.extra < t.plan.extra_max {
                    Button(action: more) { if adding { ProgressView().tint(.white) } else { Text("새 단어 5개 더 받기") } }
                        .buttonStyle(BigButton()).disabled(adding)
                }
            } else {
                Text("남은 카드 \(t.left.count)장").font(.title2.bold())
                Text("복습 \(t.due.count)장, 새 단어 \(t.fresh.count)개, 약 \(t.minutes)분").foregroundStyle(Theme.ink2)
                ProgressView(value: Double(t.plan.done), total: Double(max(1, t.plan.total)))
                    .tint(Theme.progress)
                    .accessibilityLabel("오늘 몫 \(t.plan.total)장 가운데 \(t.plan.done)장 끝냄")
                Button(t.plan.done > 0 ? "이어서 하기" : "시작") { playing = t }.buttonStyle(BigButton())
            }
        }
        .foregroundStyle(Theme.ink)
        .card()
    }

    @ViewBuilder private func words(_ t: Today) -> some View {
        if !t.left.isEmpty {
            let rows = showAll ? t.left : Array(t.left.prefix(6))
            VStack(spacing: 0) {
                ForEach(rows) { WordRow(item: $0); Divider() }
                if t.left.count > 6 {
                    Button(showAll ? "접기" : "모두 보기") { showAll.toggle() }.frame(maxWidth: .infinity, minHeight: 48)
                }
            }
            .card(padding: 12)
        }
    }

    private func load() async {
        today = today?.hiding(store.outbox.entries)
        // 못 보낸 채점이 있으면 먼저 보낸다. 보내기만 안 되는 때(서버 쓰기 한도 등)에도 목록은 받는다.
        var unsent: String?
        do { _ = try await store.flush() } catch { unsent = store.explain(error) }
        guard store.signedIn, !Task.isCancelled else { return }
        do {
            let t = try await store.api.today().hiding(store.outbox.entries)
            today = t
            error = unsent
            if Launch.screen == "session", playing == nil { playing = t }
        } catch { self.error = store.explain(error) ?? self.error }
    }

    private func more() {
        adding = true
        Task {
            defer { adding = false }
            do { today = try await store.api.todayMore().hiding(store.outbox.entries); error = nil } catch { self.error = store.explain(error) }
        }
    }
}

extension Today: @retroactive Identifiable { public var id: String { date } }

/// 단어 한 줄: 관사 색 표제어, 뜻, 듣기. 누르면 단어 화면
struct WordRow: View {
    let item: DeckItem
    var body: some View {
        HStack(spacing: 4) {
            NavigationLink(value: item.word) {
                VStack(alignment: .leading, spacing: 2) {
                    Lemma(item.word, font: .body.bold())
                    Text(item.word.gloss_ko ?? "뜻 준비 중").font(.subheadline).foregroundStyle(Theme.ink2)
                }
                .multilineTextAlignment(.leading)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            SpeakButton(word: item.word)
        }
        .padding(.vertical, 8)
        .padding(.leading, 8)
    }
}
