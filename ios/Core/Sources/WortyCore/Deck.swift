import Foundation

/// 오늘 몫 한 판의 줄. 웹의 src/deck.ts 와 같은 규칙이지만, 다음 복습 시각은 서버 답(Card.due)을 쓴다.
public struct Deck: Sendable {
    /// 다시 볼 카드를 몇 장 뒤에 끼우나
    static let gap = 5
    static let maxReshow = 3

    public private(set) var queue: [DeckItem]
    public private(set) var index = 0
    public private(set) var introduced: Set<String> = []
    private var reshows: [String: Int] = [:]
    private let dayEnd: Date?

    public init(_ items: [DeckItem], dayEnd: String) {
        queue = items
        self.dayEnd = ISO.date(dayEnd)
    }

    public var current: DeckItem? { index < queue.count ? queue[index] : nil }
    public var finished: Bool { index >= queue.count }
    /// 남은 낱말 수(같은 낱말이 줄에 또 있어도 하나)
    public var left: Int { Set(queue[min(index, queue.count)...].map(\.id)).count }
    public var total: Int { Set(queue.map(\.id)).count }
    /// 새 단어는 문제를 내기 전에 뜻부터 보여 준다
    public var needsIntro: Bool { current.map { $0.card.state == 0 && !introduced.contains($0.id) } ?? false }

    private mutating func reinsert(_ item: DeckItem) {
        queue.insert(item, at: min(queue.count, index + Self.gap))
    }

    public mutating func introduce() {
        guard let item = current else { return }
        introduced.insert(item.id)
        index += 1
        reinsert(item)
    }

    /// 채점하고 다음 장으로. 서버로 보낼 채점을 돌려준다.
    public mutating func grade(_ rating: Int, at: Date = Date()) -> Review? {
        guard let item = current else { return nil }
        index += 1
        return Review(word_id: item.id, rating: rating, reviewed_at: ISO.string(at))
    }

    /// 서버가 돌려준 카드. 오늘 안에 다시 볼 카드면 줄 뒤에 다시 끼운다.
    public mutating func apply(_ card: Card) {
        guard let last = queue.lastIndex(where: { $0.id == card.word_id }) else { return }
        for i in queue.indices where queue[i].id == card.word_id { queue[i].card = card }
        guard last < index, card.suspended == 0, let end = dayEnd, let due = ISO.date(card.due), due < end else { return }
        again(card.word_id)
    }

    /// 서버에 못 보냈을 때: 「다시」 카드만 기기에서 뒤로 보낸다
    public mutating func again(_ id: String) {
        guard let item = queue.last(where: { $0.id == id }), !queue[min(index, queue.count)...].contains(where: { $0.id == id }) else { return }
        let seen = reshows[id] ?? 0
        guard seen < Self.maxReshow else { return }
        reshows[id] = seen + 1
        reinsert(item)
    }
}

/// 아직 서버에 닿지 않은 채점. 채점하자마자 기기에 적고 서버가 받으면 지운다. 앱이 꺼져도 남는다.
/// 서버는 같은 판, 같은 단어, 같은 시각을 두 번 적지 않으므로 다시 보내도 안전하다.
public final class Outbox: @unchecked Sendable {
    public struct Entry: Codable, Hashable, Sendable {
        public var session: String
        public var review: Review
        public init(session: String, review: Review) {
            self.session = session
            self.review = review
        }
    }
    private let store: UserDefaults
    private let name = "worty.outbox"
    private let lock = NSLock()

    public init(store: UserDefaults = .standard) { self.store = store }

    public var entries: [Entry] {
        lock.withLock { read() }
    }
    private func read() -> [Entry] {
        store.data(forKey: name).flatMap { try? JSONDecoder().decode([Entry].self, from: $0) } ?? []
    }
    private func write(_ e: [Entry]) { store.set(try? JSONEncoder().encode(e), forKey: name) }

    public func add(_ review: Review, session: String) {
        lock.withLock { write(read() + [Entry(session: session, review: review)]) }
    }
    public func remove(_ gone: [Entry]) {
        let s = Set(gone)
        lock.withLock { write(read().filter { !s.contains($0) }) }
    }

    /// 남은 채점(only 를 주면 그것만)을 판마다 시각 순으로 보낸다. 서버가 새로 정한 카드를 돌려준다.
    @discardableResult
    public func flush(_ api: WortyAPI, only: [Entry]? = nil) async throws -> [Card] {
        var cards: [Card] = []
        for (session, group) in Dictionary(grouping: only ?? entries, by: \.session) {
            let sorted = group.sorted { $0.review.reviewed_at < $1.review.reviewed_at }
            for start in stride(from: 0, to: sorted.count, by: 200) {
                let part = Array(sorted[start..<min(start + 200, sorted.count)])
                cards += try await api.sendReviews(session: session, part.map(\.review))
                remove(part)
            }
        }
        return cards
    }
}
