import Foundation

// 서버 계약. 원본은 shared/api.ts 다. 한쪽을 고치면 다른 쪽도 고친다.
// 모르는 값이 와도 앱이 멈추지 않게 품사, 레벨은 글자 그대로 둔다.

public struct Word: Codable, Identifiable, Hashable, Sendable {
    public var id: String
    public var lang: String?
    public var lemma: String
    public var pos: String
    public var gender: String?
    public var plural: String?
    public var ipa: String?
    public var level: String
    public var gloss_ko: String?
    public var example_de: String?
    public var example_ko: String?
    public var image: Bool

    public var isEnglish: Bool { lang == "en" }
    public var posName: String {
        ["noun": "명사", "verb": "동사", "adj": "형용사", "adv": "부사", "prep": "전치사", "conj": "접속사", "pron": "대명사", "num": "수사", "phrase": "표현"][pos] ?? "기타"
    }
}

public struct Card: Codable, Hashable, Sendable {
    public var word_id: String
    /// 0 새 카드, 1 배우는 중, 2 복습, 3 다시 배우는 중
    public var state: Int
    public var due: String
    public var stability: Double
    public var scheduled_days: Double
    public var reps: Int
    public var lapses: Int
    public var suspended: Int
}

public struct DeckItem: Codable, Identifiable, Hashable, Sendable {
    public var word: Word
    public var card: Card
    public var id: String { word.id }
}

public struct Settings: Codable, Hashable, Sendable {
    public var new_per_day: Int
    public var level: String
    public var vacation_until: String
    public var review_only_day: String
}

public struct Today: Codable, Sendable {
    public struct Plan: Codable, Sendable {
        public var total: Int
        public var done: Int
        public var fresh_total: Int
        public var extra: Int
        public var extra_max: Int
        public var deferred: Int?
    }
    public struct Ratings: Codable, Sendable { public var good: Int; public var again: Int }
    public var date: String
    public var day_end: String
    public var due: [DeckItem]
    public var fresh: [DeckItem]
    public var plan: Plan
    public var ratings: Ratings
    public var settings: Settings
    public var sec_per_card: Double?

    public var left: [DeckItem] { due + fresh }
    /// 남은 카드에 걸릴 시간(분). 자료가 적으면 장당 6초로 센다.
    public var minutes: Int { max(1, Int((Double(left.count) * (sec_per_card ?? 6) / 60).rounded())) }
}

public struct WordsPage: Codable, Sendable {
    public var total: Int
    public var page: Int
    public var size: Int
    public var items: [DeckItem]
}

public struct WordDetail: Codable, Sendable {
    public struct OX: Codable, Sendable { public var o: Int; public var x: Int }
    public var word: Word
    public var card: Card
    public var memo: String?
    public var ox: OX
}

public struct Records: Codable, Sendable {
    public struct Week: Codable, Sendable { public var days: Int; public var reviews: Int; public var correct: Int }
    public struct Day: Codable, Identifiable, Sendable { public var day: String; public var count: Int; public var id: String { day } }
    public struct Month: Codable, Sendable { public var month: String; public var days: [Day] }
    public struct Weak: Codable, Identifiable, Sendable {
        public var id: String
        public var lemma: String
        public var gender: String?
        public var gloss_ko: String?
        public var x: Int
    }
    public struct Memory: Codable, Sendable { public var month: Int; public var week: Int; public var short: Int; public var gained: Int }
    public struct Progress: Codable, Sendable { public var learned: Int; public var total: Int }
    public var week: Week
    public var month: Month
    public var weak: [Weak]
    public var forecast: [Day]
    public var memory: Memory
    public var progress: [String: Progress]
}

public struct Review: Codable, Hashable, Sendable {
    public var word_id: String
    /// 1 다시, 2 어려움, 3 좋음, 4 쉬움
    public var rating: Int
    public var reviewed_at: String
}
struct ReviewsRequest: Codable { var session_id: String; var reviews: [Review] }
struct ReviewsResponse: Codable { var applied: Int; var cards: [Card] }

public enum ISO {
    /// 서버와 같은 꼴(2026-12-24T01:45:07.519Z)
    public static func string(_ d: Date) -> String { formatter().string(from: d) }
    public static func date(_ s: String) -> Date? {
        if let d = formatter().date(from: s) { return d }
        let f = ISO8601DateFormatter()
        return f.date(from: s)
    }
    private static func formatter() -> ISO8601DateFormatter {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }
}
