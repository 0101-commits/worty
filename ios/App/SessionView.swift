import SwiftUI
import WortyCore

/// 오늘 몫 한 판: 새 단어는 뜻부터 보고, 나머지는 떠올린 뒤 뒤집어서 「다시」나 「알아요」로 채점한다.
/// 카드를 왼쪽(다시), 오른쪽(알아요)으로 밀어도 된다.
struct SessionView: View {
    @Environment(Store.self) private var store
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var deck: Deck
    @State private var flipped = false
    @State private var drag: CGFloat = 0
    @State private var sending = false
    @State private var offline: String?
    /// 바로 앞 장으로 되돌리기: 그 채점을 아직 안 보냈을 때만
    @State private var undo: (deck: Deck, entry: Outbox.Entry)?
    @State private var good = 0
    @State private var again = 0
    /// 부모 화면이 다시 그려져도 바뀌지 않게 State 로 둔다
    @State private var session = UUID().uuidString
    private let onClose: (Set<String>) -> Void
    private static let commit: CGFloat = 80

    /// onClose: 닫을 때 아직 남은 낱말을 알려 준다
    init(today: Today, onClose: @escaping (Set<String>) -> Void) {
        _deck = State(initialValue: Deck(today.left, dayEnd: today.day_end))
        self.onClose = onClose
    }

    var body: some View {
        VStack(spacing: 16) {
            head
            if let item = deck.current {
                Spacer(minLength: 0)
                face(item)
                    .offset(x: drag)
                    .rotationEffect(.degrees(max(-15, min(15, drag / 18))))
                    .gesture(swipe)
                    .id("\(item.id)-\(deck.index)")
                Spacer(minLength: 0)
                if let offline { Text(offline).font(.footnote).foregroundStyle(Theme.bad) }
                buttons
            } else { ending }
        }
        .padding(20)
        .background(LinearGradient(colors: [Color(hex: 0xDDEEF3), Theme.bg], startPoint: .top, endPoint: .center).ignoresSafeArea())
        .onChange(of: phase) { _, p in if p == .background { Task { await send() } } }
    }

    private var head: some View {
        HStack(spacing: 8) {
            Button { Task { await send(); close() } } label: { Image(systemName: "xmark").frame(width: 48, height: 48) }
                .accessibilityLabel("닫기")
            ProgressView(value: Double(deck.total - deck.left), total: Double(max(1, deck.total))).tint(Theme.progress)
            Text("남은 \(deck.left)").font(.subheadline.monospacedDigit()).foregroundStyle(Theme.ink2)
            Button(action: goBack) { Image(systemName: "arrow.uturn.backward").frame(width: 48, height: 48) }
                .accessibilityLabel("되돌리기")
                .disabled(undo == nil)
        }
    }

    private func face(_ item: DeckItem) -> some View {
        let w = item.word
        let open = flipped || deck.needsIntro
        return VStack(spacing: 14) {
            if deck.needsIntro { Text("새 단어").font(.footnote.bold()).foregroundStyle(Theme.progress) }
            if open, let url = store.api.imageURL(w) {
                AsyncImage(url: url) { $0.resizable().scaledToFit() } placeholder: { Color.clear }
                    .frame(maxHeight: 200)
                    .clipShape(RoundedRectangle(cornerRadius: Theme.radius))
                    .accessibilityHidden(true)
            }
            Lemma(w, font: .largeTitle.bold()).minimumScaleFactor(0.5).multilineTextAlignment(.center)
            HStack(spacing: 6) {
                Text([w.posName, w.plural.map { "복수 \($0)" }].compactMap { $0 }.joined(separator: ", "))
                    .font(.subheadline).foregroundStyle(Theme.ink3)
                SpeakButton(word: w)
            }
            if open {
                Divider()
                Text(w.gloss_ko ?? "뜻 준비 중").font(.title2.bold()).multilineTextAlignment(.center)
                if let de = w.example_de {
                    VStack(spacing: 4) {
                        Text(de)
                        if let ko = w.example_ko { Text(ko).font(.subheadline).foregroundStyle(Theme.ink2) }
                    }
                    .multilineTextAlignment(.center)
                    .padding(.top, 4)
                }
            }
        }
        .foregroundStyle(Theme.ink)
        .frame(maxWidth: .infinity, minHeight: 320)
        .card(padding: 24)
        .overlay(alignment: drag > 0 ? .topLeading : .topTrailing) {
            Text(drag > 0 ? "알아요" : "다시")
                .font(.headline)
                .foregroundStyle(drag > 0 ? Theme.ok : Theme.bad)
                .padding(20)
                .opacity(min(1, abs(drag) / Self.commit))
        }
        .contentShape(Rectangle())
        .onTapGesture { if !open { flipped = true } }
    }

    @ViewBuilder private var buttons: some View {
        if deck.needsIntro {
            Button("다음") { undo = nil; deck.introduce(); flipped = false }.buttonStyle(BigButton())
        } else if flipped {
            HStack(spacing: 12) {
                Button("다시") { grade(1) }.buttonStyle(BigButton(fill: Theme.badBg, ink: Theme.bad))
                Button("알아요") { grade(3) }.buttonStyle(BigButton(fill: Theme.okBg, ink: Theme.ok))
            }
        } else {
            Button("뜻 보기") { flipped = true }.buttonStyle(BigButton())
        }
    }

    private var ending: some View {
        VStack(spacing: 16) {
            Spacer()
            if sending {
                ProgressView("저장하고 있어요")
            } else {
                Text("오늘 몫을 끝냈어요").font(.title.bold())
                Text("알아요 \(good)번, 다시 \(again)번").foregroundStyle(Theme.ink2)
                if let offline { Text(offline).font(.footnote).foregroundStyle(Theme.bad).multilineTextAlignment(.center) }
            }
            Spacer()
            Button("닫기", action: close).buttonStyle(BigButton()).disabled(sending)
        }
        .foregroundStyle(Theme.ink)
    }

    private var swipe: some Gesture {
        DragGesture(minimumDistance: 12)
            .onChanged { if flipped && !deck.needsIntro { drag = $0.translation.width } }
            .onEnded { v in
                guard flipped, !deck.needsIntro, abs(v.translation.width) >= Self.commit else { return withAnimation(.easeOut(duration: 0.2)) { drag = 0 } }
                grade(v.translation.width > 0 ? 3 : 1)
            }
    }

    private func close() {
        onClose(deck.leftIDs)
        dismiss()
    }

    private func grade(_ rating: Int) {
        // 앞 채점을 먼저 떼어 보낸다. 지금 채점은 되돌릴 수 있게 다음 장까지 들고 있는다.
        let before = store.outbox.entries
        let old = deck
        guard let r = deck.grade(rating) else { return }
        store.outbox.add(r, session: session)
        undo = (old, Outbox.Entry(session: session, review: r))
        if rating == 1 { again += 1 } else { good += 1 }
        flipped = false
        drag = 0
        if deck.finished { Task { await send() } } else if !before.isEmpty { Task { await send(only: before) } }
    }

    private func goBack() {
        guard let u = undo, store.outbox.entries.contains(u.entry) else { undo = nil; return }
        store.outbox.remove([u.entry])
        if u.entry.review.rating == 1 { again -= 1 } else { good -= 1 }
        deck = u.deck
        flipped = true
        undo = nil
    }

    /// only 가 없으면 모두 보낸다. 못 보낸 것은 기기에 남아 다음에 다시 간다.
    private func send(only: [Outbox.Entry]? = nil) async {
        let entries = only ?? store.outbox.entries
        guard !entries.isEmpty else { return }
        if only == nil { undo = nil; sending = true }
        defer { if only == nil { sending = false } }
        do {
            for card in try await store.flush(only: entries) {
                deck.apply(card)
                undo?.deck.apply(card)
            }
            offline = nil
        } catch {
            offline = "아직 저장하지 못했어요. 연결되면 자동으로 저장해요."
            // 「다시」 한 뒤 「알아요」 한 카드는 돌려보내지 않는다
            let last = store.outbox.entries.filter { $0.session == session }.latest
            for e in entries where e.session == session && last[e.review.word_id]?.rating == 1 {
                deck.again(e.review.word_id)
                undo?.deck.again(e.review.word_id)
            }
        }
    }
}
