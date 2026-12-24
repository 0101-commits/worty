import XCTest
@testable import WortyCore

final class CoreTests: XCTestCase {
    private func today() throws -> Today { try HTTP.decode(XCTUnwrap(Fixture.data("today"))) }

    func testFixturesDecode() async throws {
        let api = WortyAPI.demo()
        let t = try await api.today()
        XCTAssertFalse(t.left.isEmpty)
        let w = try await api.words(q: "", page: 1)
        XCTAssertFalse(w.items.isEmpty)
        _ = try await api.records()
        _ = try await api.settings()
        _ = try await api.word(w.items[0].id)
    }

    func testAppKey() {
        XCTAssertEqual(AppKey.normalize(" worty-px4a-0oil-9k2m "), "WORTY-PX4A-0011-9K2M")
        XCTAssertNil(AppKey.normalize("WORTY-PX4A-0011"))
        XCTAssertNil(AppKey.normalize("WORTY-PX4U-0011-9K2M"))
    }

    func testAgainComesBackFiveCardsLater() throws {
        let t = try today()
        var item = t.left[0]
        let items = (0..<8).map { i -> DeckItem in item.word.id = "w\(i)"; item.card.word_id = "w\(i)"; item.card.state = 2; return item }
        var d = Deck(items, dayEnd: t.day_end)
        let r = try XCTUnwrap(d.grade(1))
        XCTAssertEqual(r.word_id, "w0")
        var c = items[0].card
        c.due = ISO.string(try XCTUnwrap(ISO.date(t.day_end)).addingTimeInterval(-60))
        d.apply(c)
        XCTAssertEqual(d.queue.map(\.id), ["w0", "w1", "w2", "w3", "w4", "w5", "w0", "w6", "w7"])
        XCTAssertEqual(d.total, 8)
        // 내일 볼 카드는 돌아오지 않는다
        _ = d.grade(3)
        var next = items[1].card
        next.due = ISO.string(try XCTUnwrap(ISO.date(t.day_end)).addingTimeInterval(60))
        d.apply(next)
        XCTAssertEqual(d.queue.count, 9)
    }

    func testLastCardReopensDeck() throws {
        let t = try today()
        var d = Deck([t.left[0]], dayEnd: t.day_end)
        _ = d.grade(1)
        XCTAssertTrue(d.finished)
        d.again(t.left[0].id)
        XCTAssertFalse(d.finished)
    }

    func testIntroThenQuiz() throws {
        let t = try today()
        var item = t.left[0]
        item.card.state = 0
        var d = Deck([item], dayEnd: t.day_end)
        XCTAssertTrue(d.needsIntro)
        d.introduce()
        XCTAssertEqual(d.current?.id, item.id)
        XCTAssertFalse(d.needsIntro)
    }

    private func entry(_ word: String, _ rating: Int, _ time: String, _ session: String = "s") -> Outbox.Entry {
        .init(session: session, review: Review(word_id: word, rating: rating, reviewed_at: "2026-12-24T\(time).000Z"))
    }

    func testUnsentGradesLeaveTodayList() throws {
        let t = try today()
        let known = t.left[0].id, again = t.left[1].id
        let unsent = [entry(known, 1, "01:00:00"), entry(known, 3, "01:01:00"), entry(again, 3, "01:00:00"), entry(again, 1, "01:02:00")]
        XCTAssertEqual(unsent.latest[known]?.rating, 3)
        let h = t.hiding(unsent)
        XCTAssertEqual(h.left.count, t.left.count - 1)
        XCTAssertFalse(h.left.contains { $0.id == known })
        XCTAssertTrue(h.left.contains { $0.id == again })
        XCTAssertEqual(h.plan.done, t.plan.done + 1)
        // 두 번 해도 더 줄지 않는다
        XCTAssertEqual(h.hiding(unsent).plan.done, h.plan.done)
    }

    func testClosedDeckLeavesOnlyRemainingCards() throws {
        let t = try today()
        var d = Deck(t.left, dayEnd: t.day_end)
        while d.needsIntro { d.introduce() }
        let first = try XCTUnwrap(d.current?.id)
        _ = d.grade(3)
        XCTAssertFalse(d.leftIDs.contains(first))
        XCTAssertEqual(t.keeping(d.leftIDs).left.count, t.left.count - 1)
    }

    func testOutboxSendsOldestSessionFirst() async throws {
        let store = try XCTUnwrap(UserDefaults(suiteName: "worty.test.order"))
        store.removePersistentDomain(forName: "worty.test.order")
        let box = Outbox(store: store)
        // 판 이름의 글자 순서와 시각 순서를 어긋나게 둔다
        for (i, s) in ["d", "a", "c", "b"].enumerated() {
            let e = entry("w", 3, "0\(i + 1):00:00", s)
            box.add(e.review, session: e.session)
        }
        let api = WortyAPI(key: "x")
        var left: [[String]] = []
        api.http.demo = { _, _ in
            left.append(box.entries.map(\.session))
            return Data(#"{"applied":1,"cards":[]}"#.utf8)
        }
        try await box.flush(api)
        XCTAssertEqual(left, [["d", "a", "c", "b"], ["a", "c", "b"], ["c", "b"], ["b"]])
    }

    func testOutboxKeepsUnsentAndClearsSent() async throws {
        let store = try XCTUnwrap(UserDefaults(suiteName: "worty.test"))
        store.removePersistentDomain(forName: "worty.test")
        let box = Outbox(store: store)
        box.add(Review(word_id: "w1", rating: 3, reviewed_at: "2026-12-24T01:00:00.000Z"), session: "s")
        let bad = WortyAPI(key: "x")
        bad.http.demo = { _, _ in nil }
        do { try await box.flush(bad); XCTFail("실패해야 한다") } catch {}
        XCTAssertEqual(Outbox(store: store).entries.count, 1)
        try await box.flush(.demo())
        XCTAssertTrue(box.entries.isEmpty)
    }
}
