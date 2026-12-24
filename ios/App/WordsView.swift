import SwiftUI
import WortyCore

struct WordsView: View {
    @Environment(Store.self) private var store
    @State private var q = ""
    /// 지금 보이는 목록의 검색어
    @State private var shown = ""
    @State private var items: [DeckItem] = []
    @State private var total = 0
    @State private var page = 0
    @State private var loading = false
    @State private var error: String?
    @State private var path: [Word] = []

    var body: some View {
        NavigationStack(path: $path) {
            List {
                if let error { ErrorBox(message: error, retry: { await load(reset: true) }).listRowInsets(EdgeInsets()).listRowBackground(Color.clear) }
                ForEach(items) { item in
                    WordRow(item: item)
                        .listRowInsets(EdgeInsets(top: 0, leading: 12, bottom: 0, trailing: 8))
                        .onAppear { if item.id == items.last?.id { Task { await load(reset: false) } } }
                }
                if loading { ProgressView().frame(maxWidth: .infinity) }
                if !loading && error == nil && items.isEmpty { Text("찾은 단어가 없어요").foregroundStyle(Theme.ink3) }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("단어")
            .searchable(text: $q, prompt: "독일어나 뜻으로 찾기")
            .autocorrectionDisabled()
            .navigationDestination(for: Word.self) { WordView(id: $0.id, word: $0) }
            .refreshable { await load(reset: true) }
        }
        // 글자를 칠 때마다 부르지 않고 0.3초 쉬면 찾는다
        .task(id: q) {
            if !q.isEmpty { try? await Task.sleep(for: .milliseconds(300)) }
            guard !Task.isCancelled else { return }
            await load(reset: true)
            if Launch.screen == "word", path.isEmpty, let w = items.first?.word { path = [w] }
        }
    }

    private func load(reset: Bool) async {
        if !reset && (loading || items.count >= total) { return }
        let query = q
        let next = reset ? 1 : page + 1
        loading = true
        defer { loading = false }
        do {
            let r = try await store.api.words(q: query, page: next)
            guard query == q else { return }
            let have = reset ? [] : Set(items.map(\.id))
            items = (reset ? [] : items) + r.items.filter { !have.contains($0.id) }
            total = r.total
            page = next
            shown = query
            error = nil
        } catch {
            guard let m = store.explain(error), query == q else { return }
            self.error = m
            // 앞 검색어의 결과를 새 검색 결과로 보이지 않게 비운다
            if query != shown { items = []; total = 0 }
        }
    }
}

struct WordView: View {
    @Environment(Store.self) private var store
    let id: String
    let word: Word
    @State private var detail: WordDetail?
    @State private var error: String?

    var body: some View {
        let w = detail?.word ?? word
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                VStack(alignment: .leading, spacing: 10) {
                    if let url = store.api.imageURL(w) {
                        AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { Color.clear.frame(height: 200) }
                            .clipShape(RoundedRectangle(cornerRadius: Theme.radius))
                            .accessibilityHidden(true)
                    }
                    HStack { Lemma(w, font: .title.bold()); Spacer(); SpeakButton(word: w) }
                    Text(w.gloss_ko ?? "뜻 준비 중").font(.title3)
                    Text([w.level, w.posName, w.plural.map { "복수 \($0)" }].compactMap { $0 }.joined(separator: ", "))
                        .font(.subheadline).foregroundStyle(Theme.ink3)
                    if let ipa = w.ipa, !ipa.isEmpty { Text(ipa).font(.subheadline).foregroundStyle(Theme.ink3) }
                }
                .card()
                if let de = w.example_de {
                    VStack(alignment: .leading, spacing: 6) {
                        HStack(alignment: .top) {
                            Text(de).font(.title3)
                            Spacer()
                            Button { Speaker.shared.say(de, english: w.isEnglish) } label: { Image(systemName: "speaker.wave.2").frame(width: 48, height: 48) }
                                .foregroundStyle(Theme.ink3).accessibilityLabel("예문 듣기")
                        }
                        if let ko = w.example_ko { Text(ko).foregroundStyle(Theme.ink2) }
                    }
                    .card()
                }
                if let d = detail {
                    VStack(alignment: .leading, spacing: 8) {
                        Text("공부 기록").font(.headline)
                        Text("맞힘 \(d.ox.o)번, 틀림 \(d.ox.x)번").foregroundStyle(Theme.ink2)
                        if d.card.suspended == 1 {
                            Text("여러 번 틀려서 잠시 쉬고 있어요").foregroundStyle(Theme.ink2)
                        } else if d.card.state != 0, let due = ISO.date(d.card.due) {
                            Text("다음 복습 \(due.formatted(.dateTime.month().day().locale(Locale(identifier: "ko_KR"))))").foregroundStyle(Theme.ink2)
                        }
                        if let memo = d.memo, !memo.isEmpty { Text(memo) }
                    }
                    .card()
                }
                if let error { ErrorBox(message: error, retry: load) }
            }
            .foregroundStyle(Theme.ink)
            .padding(20)
        }
        .background(Theme.bg)
        .navigationTitle(w.lemma)
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
    }

    private func load() async {
        do { detail = try await store.api.word(id); error = nil } catch { self.error = store.explain(error) }
    }
}
