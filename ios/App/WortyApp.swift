import SwiftUI
import WortyCore

@main
struct WortyApp: App {
    @State private var store = Store()

    var body: some Scene {
        WindowGroup {
            Group {
                if store.signedIn { MainTabs() } else { LoginView() }
            }
            .environment(store)
            .tint(Theme.primary)
            .preferredColorScheme(.light)
        }
    }
}

enum Tab: String { case today, words, records, settings }

struct MainTabs: View {
    @State private var tab: Tab = Launch.screen.flatMap(Tab.init) ?? (Launch.screen == "word" ? .words : .today)

    var body: some View {
        TabView(selection: $tab) {
            TodayView().tabItem { Label("오늘", systemImage: "sun.max") }.tag(Tab.today)
            WordsView().tabItem { Label("단어", systemImage: "character.book.closed") }.tag(Tab.words)
            RecordsView().tabItem { Label("기록", systemImage: "chart.bar") }.tag(Tab.records)
            SettingsView().tabItem { Label("설정", systemImage: "gearshape") }.tag(Tab.settings)
        }
    }
}

/// 실행 값. `-demo YES -screen session` 이면 견본 자료로 그 화면을 바로 연다(tools/shots.sh).
enum Launch {
    static let demo = UserDefaults.standard.bool(forKey: "demo")
    static let screen: String? = demo ? UserDefaults.standard.string(forKey: "screen") : nil
}

/// 앱 전체가 함께 쓰는 상태: 앱키, 서버, 못 보낸 채점.
@MainActor @Observable
final class Store {
    private(set) var signedIn: Bool
    let api: WortyAPI
    let outbox: Outbox
    @ObservationIgnored private var lastFlush: Task<[Card], Error>?

    init() {
        if Launch.demo {
            api = .demo()
            outbox = Outbox(store: UserDefaults(suiteName: "worty.demo") ?? .standard)
            signedIn = Launch.screen != "login"
        } else {
            let key = Keychain.get("appkey")
            api = WortyAPI(key: key)
            outbox = Outbox()
            signedIn = key != nil
        }
    }

    /// 앱키로 들어가기. 서버가 받아 준 앱키만 저장한다.
    func signIn(_ raw: String) async throws {
        guard let key = AppKey.normalize(raw) else {
            throw APIError(status: 0, message: "앱키는 WORTY로 시작하는 16자예요")
        }
        api.key = key
        do { _ = try await api.settings() } catch {
            api.key = nil
            throw error
        }
        guard Keychain.set("appkey", key) else {
            api.key = nil
            throw APIError(status: 0, message: "앱키를 기기에 저장하지 못했어요")
        }
        signedIn = true
    }

    func signOut() {
        guard !Launch.demo else { return }
        Keychain.set("appkey", nil)
        api.key = nil
        signedIn = false
    }

    /// 못 보낸 채점을 보낸다. 한 번에 하나씩만 돌아 같은 채점이 겹쳐 가지 않는다.
    func flush(only: [Outbox.Entry]? = nil) async throws -> [Card] {
        let before = lastFlush
        let task = Task { [api, outbox] in
            _ = try? await before?.value
            let left = Set(outbox.entries)
            return try await outbox.flush(api, only: only?.filter(left.contains))
        }
        lastFlush = task
        return try await task.value
    }

    /// 서버가 앱키를 거절하면 처음 화면으로 보낸다. 화면에 보일 문구를 돌려준다.
    func explain(_ error: Error) -> String? {
        if error is CancellationError { return nil }
        if let e = error as? APIError, e.isUnauthorized { signOut() }
        return error.localizedDescription
    }
}
