import SwiftUI

struct LoginView: View {
    @Environment(Store.self) private var store
    @State private var key = ""
    @State private var error: String?
    @State private var busy = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Text("Worty").font(.largeTitle.bold()).foregroundStyle(Theme.primary)
                Text("매일 조금씩 외우는 독일어 단어장").foregroundStyle(Theme.ink2)
                VStack(alignment: .leading, spacing: 12) {
                    Text("앱키").font(.headline)
                    TextField("WORTY-XXXX-XXXX-XXXX", text: $key)
                        .font(.body.monospaced())
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .onSubmit(go)
                        .padding(14)
                        .background(Theme.bg, in: RoundedRectangle(cornerRadius: Theme.radius))
                    if let error { Text(error).font(.subheadline).foregroundStyle(Theme.bad) }
                    Button(action: go) { if busy { ProgressView().tint(.white) } else { Text("들어가기") } }
                        .buttonStyle(BigButton())
                        .disabled(busy || key.isEmpty)
                    Text("앱키는 이미 들어가 있는 기기의 설정, 접속과 알림에서 볼 수 있어요.")
                        .font(.footnote).foregroundStyle(Theme.ink3)
                }
                .card()
            }
            .padding(20)
            .padding(.top, 60)
        }
        .background(Theme.bg)
    }

    private func go() {
        guard !busy else { return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await store.signIn(key) } catch { self.error = error.localizedDescription }
        }
    }
}
