import Foundation

/// 서버가 거절했거나 닿지 못했을 때. message 는 화면에 그대로 보여 주는 말이다.
public struct APIError: LocalizedError, Equatable {
    public let status: Int
    public let code: String?
    public let message: String
    public var errorDescription: String? { message }
    public init(status: Int, code: String? = nil, message: String) {
        self.status = status
        self.code = code
        self.message = message
    }
    public var isUnauthorized: Bool { status == 401 }
}

/// 서버 요청 하나를 보내고 JSON 을 푼다. 견본 모드에서는 Fixtures 의 자료로 답한다.
public final class HTTP: @unchecked Sendable {
    public let base: URL
    private let session: URLSession
    /// 요청마다 붙이는 머리글(열쇠 등)
    public var headers: () -> [String: String] = { [:] }
    /// 서버 오류 코드 → 화면 문구
    public var texts: [String: String] = [:]
    /// 견본 모드: (방식, 주소) → 답. nil 이면 진짜 서버로 보낸다.
    public var demo: ((String, String) -> Data?)?

    public init(base: URL, session: URLSession = .shared) {
        self.base = base
        self.session = session
    }

    public func request(_ method: String, _ path: String, query: [String: String] = [:], body: Data? = nil) async throws -> Data {
        if let demo {
            guard let d = demo(method, path) else { throw APIError(status: 404, message: "견본 자료가 없습니다: \(method) \(path)") }
            return d
        }
        guard var parts = URLComponents(url: base.appendingPathComponent(path), resolvingAgainstBaseURL: false) else {
            throw APIError(status: 0, message: "주소가 잘못됐습니다")
        }
        if !query.isEmpty { parts.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        var req = URLRequest(url: parts.url!, timeoutInterval: 20)
        req.httpMethod = method
        for (k, v) in headers() { req.setValue(v, forHTTPHeaderField: k) }
        if let body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        let data: Data, res: URLResponse
        do {
            (data, res) = try await session.data(for: req)
        } catch let e as URLError where e.code == .cancelled {
            throw CancellationError()
        } catch {
            throw APIError(status: 0, message: "서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.")
        }
        let status = (res as? HTTPURLResponse)?.statusCode ?? 0
        guard (200..<300).contains(status) else { throw failure(status, data) }
        return data
    }

    func failure(_ status: Int, _ data: Data) -> APIError {
        let code = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
        let message = code.flatMap { texts[$0] } ?? texts[String(status)] ?? "서버 오류 \(status)" + (code.map { "(\($0))" } ?? "")
        return APIError(status: status, code: code, message: message)
    }

    public func get<T: Decodable>(_ path: String, _ query: [String: String] = [:], as: T.Type = T.self) async throws -> T {
        try Self.decode(try await request("GET", path, query: query))
    }

    public func send<B: Encodable, T: Decodable>(_ method: String, _ path: String, _ body: B, query: [String: String] = [:], as: T.Type = T.self) async throws -> T {
        try Self.decode(try await request(method, path, query: query, body: try JSONEncoder().encode(body)))
    }

    public static func decode<T: Decodable>(_ data: Data) throws -> T {
        do { return try JSONDecoder().decode(T.self, from: data) } catch {
            #if DEBUG
            print("JSON 풀기 실패", T.self, error)
            #endif
            throw APIError(status: 0, code: "decode", message: "서버 답을 읽지 못했습니다. 앱을 새로 빌드해야 할 수 있습니다.")
        }
    }
}

/// 견본 자료(Core/Sources/WortyCore/Fixtures/*.json). 화면 촬영, 미리 보기, 시험이 함께 쓴다.
public enum Fixture {
    public static func data(_ name: String) -> Data? {
        guard let u = Bundle.module.url(forResource: name, withExtension: "json", subdirectory: "Fixtures") else { return nil }
        return try? Data(contentsOf: u)
    }
}
