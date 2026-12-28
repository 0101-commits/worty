import SwiftUI
import WortyCore

/// 색과 모양. 값의 원본은 웹의 src/k/tokens.css 다.
enum Theme {
    static let bg = Color(hex: 0xF3F6F6)
    static let primary = Color(hex: 0x24414D)
    static let progress = Color(hex: 0xC9431C)
    static let ink = Color(hex: 0x1E2124)
    static let ink2 = Color(hex: 0x464C53)
    static let ink3 = Color(hex: 0x5E6478)
    static let line = Color(hex: 0xE6E8EA)
    static let ok = Color(hex: 0x1B7030)
    static let okBg = Color(hex: 0xEAF6EC)
    static let bad = Color(hex: 0xB42A0E)
    static let badBg = Color(hex: 0xFDEFEC)
    static let cardRadius: CGFloat = 22
    static let radius: CGFloat = 14

    /// 관사 색: der 파랑, die 빨강, das 초록
    static func gender(_ g: String?) -> Color {
        switch g {
        case "der": Color(hex: 0x1E56C8)
        case "die": Color(hex: 0xB8291A)
        case "das": Color(hex: 0x18692D)
        default: ink
        }
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(.sRGB, red: Double(hex >> 16 & 0xFF) / 255, green: Double(hex >> 8 & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
}

struct CardBox: ViewModifier {
    var padding: CGFloat = 20
    func body(content: Content) -> some View {
        content
            .padding(padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(.white, in: RoundedRectangle(cornerRadius: Theme.cardRadius))
            .shadow(color: Theme.primary.opacity(0.08), radius: 3, y: 1)
    }
}
extension View {
    func card(padding: CGFloat = 20) -> some View { modifier(CardBox(padding: padding)) }
}

struct BigButton: ButtonStyle {
    var fill = Theme.primary
    var ink = Color.white
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.body.weight(.semibold))
            .foregroundStyle(ink)
            .frame(maxWidth: .infinity, minHeight: 56)
            .background(fill, in: RoundedRectangle(cornerRadius: Theme.radius))
            .opacity(enabled ? (configuration.isPressed ? 0.8 : 1) : 0.4)
    }
}

/// 관사 색을 입힌 표제어
struct Lemma: View {
    let gender: String?
    let lemma: String
    var font: Font = .title3.bold()
    init(_ w: Word, font: Font = .title3.bold()) { gender = w.gender; lemma = w.lemma; self.font = font }
    init(gender: String?, lemma: String, font: Font = .title3.bold()) { self.gender = gender; self.lemma = lemma; self.font = font }
    var body: some View {
        Text(gender.map { "\($0) \(lemma)" } ?? lemma)
            .font(font)
            .foregroundStyle(Theme.gender(gender))
    }
}

struct ErrorBox: View {
    let message: String
    let retry: () async -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(message).foregroundStyle(Theme.ink2)
            Button("다시 시도") { Task { await retry() } }.fontWeight(.semibold)
        }
        .card()
    }
}
