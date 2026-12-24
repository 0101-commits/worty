import Foundation

public enum AppKey {
    /// 손으로 친 앱키를 바른 꼴로(worker/appkey.ts normalizeKey 와 같은 규칙). 아니면 nil
    public static func normalize(_ raw: String) -> String? {
        var s = raw.uppercased().filter { !$0.isWhitespace && $0 != "-" }
        s = s.replacingOccurrences(of: "O", with: "0").replacingOccurrences(of: "I", with: "1").replacingOccurrences(of: "L", with: "1")
        guard s.hasPrefix("W0RTY") else { return nil }
        let k = Array(s.dropFirst(5))
        let ok = Set("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
        guard k.count == 12, k.allSatisfy(ok.contains) else { return nil }
        return "WORTY-" + [k[0..<4], k[4..<8], k[8..<12]].map { String($0) }.joined(separator: "-")
    }
}

/// worty 서버(worker/index.ts). 채점 간격은 서버가 정한다. 앱에서 다시 계산하지 않는다.
public final class WortyAPI: @unchecked Sendable {
    public static let site = URL(string: "https://worty.pages.dev")!
    public let http: HTTP
    private let keyLock = NSLock()
    private var _key: String?

    /// 앱키가 담긴 요청이 기기의 웹 캐시 파일에 남지 않게 저장하지 않는 연결을 쓴다
    public init(http: HTTP = HTTP(base: WortyAPI.site, session: URLSession(configuration: .ephemeral)), key: String? = nil) {
        self.http = http
        _key = key
        http.headers = { [weak self] in self?.key.map { ["Authorization": "Bearer \($0)"] } ?? [:] }
        http.texts = [
            "401": "앱키가 없거나 맞지 않아요",
            "db_quota": "오늘 쓸 수 있는 양을 다 썼어요. 한국 시간 오전 9시에 다시 열려요.",
            "db_connect": "서버가 잠시 바빠요. 조금 뒤 다시 시도해 주세요.",
            "not_found": "찾을 수 없어요.",
        ]
    }

    public var key: String? {
        get { keyLock.withLock { _key } }
        set { keyLock.withLock { _key = newValue } }
    }

    /// 견본 자료로 답하는 API(화면 촬영, 미리 보기)
    public static func demo() -> WortyAPI {
        let a = WortyAPI(key: "demo")
        a.http.demo = { method, path in
            switch (method, path) {
            case (_, "api/today"), (_, "api/today/more"): return Fixture.data("today")
            case ("GET", "api/words"): return Fixture.data("words")
            case ("GET", "api/stats/records"): return Fixture.data("records")
            case (_, "api/settings"): return Fixture.data("settings")
            case ("POST", "api/reviews"): return Data(#"{"applied":1,"cards":[]}"#.utf8)
            case ("GET", _) where path.hasPrefix("api/word/"): return Fixture.data("word")
            default: return nil
            }
        }
        return a
    }

    public func imageURL(_ w: Word) -> URL? { w.image ? http.base.appendingPathComponent("img/\(w.id).webp") : nil }

    public func today() async throws -> Today { try await http.get("api/today") }
    /// 새 단어 5개 더 받기
    public func todayMore() async throws -> Today { try HTTP.decode(try await http.request("POST", "api/today/more")) }
    public func words(q: String, page: Int, size: Int = 30) async throws -> WordsPage {
        var query = ["page": String(page), "size": String(size)]
        if !q.isEmpty { query["q"] = q }
        return try await http.get("api/words", query)
    }
    public func word(_ id: String) async throws -> WordDetail { try await http.get("api/word/\(id)") }
    public func records() async throws -> Records { try await http.get("api/stats/records") }
    public func settings() async throws -> Settings { try await http.get("api/settings") }
    public func setNewPerDay(_ n: Int) async throws {
        _ = try await http.request("PUT", "api/settings", body: try JSONEncoder().encode(["new_per_day": n]))
    }
    public func sendReviews(session: String, _ reviews: [Review]) async throws -> [Card] {
        try await http.send("POST", "api/reviews", ReviewsRequest(session_id: session, reviews: reviews), as: ReviewsResponse.self).cards
    }
}
