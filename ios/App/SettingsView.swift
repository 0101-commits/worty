import SwiftUI
import WortyCore

struct SettingsView: View {
    @Environment(Store.self) private var store
    @State private var perDay: Int?
    @State private var saved: Int?
    @State private var error: String?
    @State private var leaving = false

    var body: some View {
        NavigationStack {
            Form {
                Section("공부") {
                    if let n = perDay {
                        Stepper("하루 새 단어 \(n)개", value: Binding(get: { n }, set: { perDay = $0 }), in: 1...50)
                    } else { ProgressView() }
                }
                Section {
                    LabeledContent("못 보낸 채점", value: "\(store.outbox.entries.count)개")
                    Link("웹 Worty 열기", destination: WortyAPI.site)
                } header: { Text("연결") } footer: { Text("알림, 언어, 휴가 설정은 아직 웹에서 바꿔요.") }
                Section { Button("이 기기에서 나가기", role: .destructive) { leaving = true } }
                if let error { Text(error).foregroundStyle(Theme.bad) }
            }
            .scrollContentBackground(.hidden)
            .background(Theme.bg)
            .navigationTitle("설정")
            .confirmationDialog("나가면 앱키를 다시 넣어야 해요", isPresented: $leaving, titleVisibility: .visible) {
                Button("나가기", role: .destructive) { store.signOut() }
            }
        }
        .task {
            do { let n = try await store.api.settings().new_per_day; saved = n; perDay = n } catch { self.error = store.explain(error) }
        }
        // 숫자를 다 고른 뒤 한 번만 저장한다
        .task(id: perDay) {
            guard let n = perDay, n != saved else { return }
            try? await Task.sleep(for: .milliseconds(600))
            guard !Task.isCancelled else { return }
            do { try await store.api.setNewPerDay(n); saved = n; error = nil } catch {
                if let m = store.explain(error) { self.error = m; perDay = saved }
            }
        }
    }
}
