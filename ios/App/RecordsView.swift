import Charts
import SwiftUI
import WortyCore

struct RecordsView: View {
    @Environment(Store.self) private var store
    @State private var r: Records?
    @State private var error: String?

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if let error { ErrorBox(message: error, retry: load) }
                    if let r {
                        week(r)
                        forecast(r)
                        progress(r)
                        weak(r)
                    } else if error == nil { ProgressView().frame(maxWidth: .infinity, minHeight: 240) }
                }
                .foregroundStyle(Theme.ink)
                .padding(20)
            }
            .background(Theme.bg)
            .navigationTitle("기록")
            .refreshable { await load() }
        }
        .task { await load() }
    }

    private func week(_ r: Records) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("이번 주").font(.headline)
            Text("\(r.week.days)일 동안 \(r.week.reviews)장을 봤어요").font(.title3.bold())
            if r.week.reviews > 0 {
                Text("맞힌 비율 \(Int((Double(r.week.correct) / Double(r.week.reviews) * 100).rounded()))%").foregroundStyle(Theme.ink2)
            }
            Text("한 달 넘게 기억하는 단어 \(r.memory.month)개, 이번 주에 \(r.memory.gained)개 늘었어요").font(.subheadline).foregroundStyle(Theme.ink2)
        }
        .card()
    }

    private func forecast(_ r: Records) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("앞으로 7일 복습").font(.headline)
            Chart(r.forecast) { d in
                BarMark(x: .value("날", String(d.day.suffix(2))), y: .value("카드", d.count), width: .fixed(18))
                    .foregroundStyle(d.day == r.forecast.first?.day ? Theme.progress : Theme.primary)
                    .cornerRadius(4)
                    .annotation { Text("\(d.count)").font(.caption).foregroundStyle(Theme.ink2) }
            }
            .chartYAxis(.hidden)
            .frame(height: 140)
        }
        .card()
    }

    private func progress(_ r: Records) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("레벨별로 배운 단어").font(.headline)
            ForEach(r.progress.keys.sorted(), id: \.self) { lv in
                if let p = r.progress[lv] {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack { Text(lv).bold(); Spacer(); Text("\(p.learned) / \(p.total)").monospacedDigit().foregroundStyle(Theme.ink2) }
                        ProgressView(value: Double(min(p.learned, p.total)), total: Double(max(1, p.total))).tint(Theme.primary)
                    }
                    .font(.subheadline)
                }
            }
        }
        .card()
    }

    @ViewBuilder private func weak(_ r: Records) -> some View {
        if !r.weak.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                Text("자주 틀린 단어").font(.headline)
                ForEach(r.weak) { w in
                    HStack {
                        VStack(alignment: .leading) {
                            Lemma(gender: w.gender, lemma: w.lemma, font: .body.bold())
                            Text(w.gloss_ko ?? "").font(.subheadline).foregroundStyle(Theme.ink2)
                        }
                        Spacer()
                        Text("\(w.x)번").font(.subheadline).foregroundStyle(Theme.ink3)
                    }
                }
            }
            .card()
        }
    }

    private func load() async {
        do { r = try await store.api.records(); error = nil } catch { self.error = store.explain(error) ?? self.error }
    }
}
