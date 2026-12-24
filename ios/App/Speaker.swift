import AVFoundation
import SwiftUI
import WortyCore

/// 기기에 든 음성으로 읽기(무료, 인터넷 없이)
@MainActor
final class Speaker {
    static let shared = Speaker()
    private let synth = AVSpeechSynthesizer()

    func say(_ text: String, english: Bool = false) {
        guard !text.isEmpty, let voice = AVSpeechSynthesisVoice(language: english ? "en-US" : "de-DE") else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, options: .duckOthers)
        synth.stopSpeaking(at: .immediate)
        let u = AVSpeechUtterance(string: text)
        u.voice = voice
        u.rate = AVSpeechUtteranceDefaultSpeechRate * 0.9
        synth.speak(u)
    }
}

struct SpeakButton: View {
    let word: Word
    var body: some View {
        Button {
            Speaker.shared.say(word.gender.map { "\($0) \(word.lemma)" } ?? word.lemma, english: word.isEnglish)
        } label: {
            Image(systemName: "speaker.wave.2").frame(width: 48, height: 48).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .foregroundStyle(Theme.ink3)
        .accessibilityLabel("\(word.lemma) 듣기")
    }
}
