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
