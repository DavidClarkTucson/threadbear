import XCTest

/// The list beside the open thread on an iPhone Duo that's open, and folding
/// and unfolding it (issue 194), on the sample threads. Run by
/// ios/scripts/ui-tests.sh, which gives these an iPhone Duo of their own.
final class DuoTests: XCTestCase {
    @MainActor private lazy var app = XCUIApplication()

    /// Launched open, as its first screen, unless `folded`.
    @MainActor private func open(folded: Bool = false, _ args: String...) throws {
        continueAfterFailure = false
        guard let hinge = XCUIDevice.shared.hinge else { throw XCTSkip("These need an iPhone Duo") }
        XCUIDevice.shared.orientation = .portrait
        hinge.angle = folded ? 0 : .pi
        app.launchArguments = ["-ThreadbearFake"] + args
        app.launch()
        waitForLayout(folded: folded)
    }

    @MainActor private func fold() {
        XCUIDevice.shared.hinge?.angle = 0
        waitForLayout(folded: true)
    }

    @MainActor private func unfold() {
        XCUIDevice.shared.hinge?.angle = .pi
        waitForLayout(folded: false)
    }

    @MainActor private func waitForLayout(folded: Bool) {
        let done = expectation(for: NSPredicate { [app] _, _ in
            MainActor.assumeIsolated { (min(app.frame.width, app.frame.height) < 600) == folded }
        }, evaluatedWith: nil)
        wait(for: [done], timeout: 20)
        // The displays swap over, then the layout settles.
        Thread.sleep(forTimeInterval: 1.5)
    }

    /// A thread's row, which says more after its title, unlike its page's title.
    @MainActor private func row(_ title: String) -> XCUIElement {
        app.buttons.matching(NSPredicate(format: "label CONTAINS %@", title + ",")).firstMatch
    }
    /// A slow drag up or down the window, of which the app's own frame is no
    /// guide: it says it's upright when it isn't.
    @MainActor private func drag(x: Double, from: Double, to: Double) {
        let window = app.windows.firstMatch
        window.coordinate(withNormalizedOffset: CGVector(dx: x, dy: from))
            .press(forDuration: 0.05, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: x, dy: to)),
                   withVelocity: 600, thenHoldForDuration: 0.1)
    }
    @MainActor private func text(_ words: String) -> XCUIElement { app.staticTexts[words].firstMatch }
    @MainActor private func says(_ words: String) -> XCUIElement {
        app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", words)).firstMatch
    }
    @MainActor private var box: XCUIElement { app.textViews.firstMatch }
    @MainActor private var typed: String { box.value as? String ?? "" }

    @MainActor private func shoot(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    private let datePicker = "Date picker on small screens"
    private let flags = "Tidy up old feature flags"

    @MainActor func testChoosingInTheListSwapsTheThreadBesideIt() throws {
        try open()
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 20))
        shoot("none-open")
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertFalse(text("No thread open").exists)
        XCTAssertFalse(app.buttons["Back"].exists, "Nothing's under it to go back to")
        shoot("beside")
        let place = row(flags).frame
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertFalse(row(datePicker).isSelected)
        XCTAssertEqual(row(flags).frame.minY, place.minY, accuracy: 1)
        XCTAssertTrue(row(datePicker).isHittable)
        // Nor does a swipe back leave it.
        let window = app.windows.firstMatch
        window.coordinate(withNormalizedOffset: CGVector(dx: 0.45, dy: 0.5))
            .press(forDuration: 0.02, thenDragTo: window.coordinate(withNormalizedOffset: CGVector(dx: 0.85, dy: 0.5)))
        Thread.sleep(forTimeInterval: 1)
        XCTAssertTrue(row(flags).isSelected)
    }

    @MainActor func testFoldingKeepsWhatsBeingTyped() throws {
        try open()
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        shoot("typing-open")
        box.typeText("Half a ")
        fold()
        shoot("typing-folded")
        XCTAssertEqual(typed, "Half a ")
        XCTAssertFalse(row(flags).isHittable, "The thread's over the list")
        app.typeText("sentence")
        XCTAssertEqual(typed, "Half a sentence")
        unfold()
        XCTAssertEqual(typed, "Half a sentence")
        XCTAssertTrue(row(datePicker).isSelected)
        app.typeText(", finished")
        XCTAssertEqual(typed, "Half a sentence, finished")
        XCTAssertFalse(text("Half a sentence").exists, "Nothing was sent")
    }

    @MainActor func testChoosingAnotherKeepsWhatsTyped() throws {
        try open()
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        box.typeText("Not sent yet")
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertNotEqual(typed, "Not sent yet")
        row(datePicker).tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertTrue(app.textViews.matching(NSPredicate(format: "value == 'Not sent yet'")).firstMatch.waitForExistence(timeout: 5))
        app.buttons["Send"].firstMatch.tap()
        XCTAssertTrue(says("Not sent yet").waitForExistence(timeout: 10))
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 5))
        row(datePicker).tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        Thread.sleep(forTimeInterval: 1)
        XCTAssertNotEqual(typed, "Not sent yet", "Sent, so not there to be sent again")
    }

    /// Reading back through a long one, the same step stays on screen.
    @MainActor func testFoldingKeepsThePlaceInAThread() throws {
        try open("-ThreadbearLong", "-ThreadbearOpen", "long")
        XCTAssertTrue(box.waitForExistence(timeout: 20))
        for _ in 0..<3 { drag(x: 0.65, from: 0.3, to: 0.7) }
        XCTAssertFalse(app.buttons["Archive"].firstMatch.isHittable, "The end of it is off the screen")
        let steps = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Step '"))
        let reading = try XCTUnwrap(steps.allElementsBoundByIndex.first { $0.isHittable && $0.frame.minY > 90 })
        let step = text(reading.label), was = step.frame.minY
        shoot("reading-open")
        fold()
        shoot("reading-folded")
        XCTAssertTrue(step.isHittable)
        XCTAssertEqual(step.frame.minY, was, accuracy: 120)
        unfold()
        XCTAssertTrue(step.isHittable)
        XCTAssertEqual(step.frame.minY, was, accuracy: 60)
    }

    @MainActor func testFoldingAtTheEndStaysThere() throws {
        try open(folded: true, "-ThreadbearLong", "-ThreadbearOpen", "long")
        XCTAssertTrue(app.buttons["Archive"].firstMatch.waitForExistence(timeout: 20))
        unfold()
        XCTAssertTrue(app.buttons["Archive"].firstMatch.isHittable, "The done card is the end of it")
        fold()
        XCTAssertTrue(app.buttons["Archive"].firstMatch.isHittable)
    }

    @MainActor func testASheetStaysUpWithWhatsInIt() throws {
        try open()
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        app.buttons["New"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForExistence(timeout: 10))
        box.tap()
        box.typeText("A new one")
        fold()
        shoot("sheet-folded")
        XCTAssertEqual(typed, "A new one")
        unfold()
        shoot("sheet-open")
        XCTAssertEqual(typed, "A new one")
        app.buttons["Start"].firstMatch.tap()
        // It opens beside the list, over nothing.
        XCTAssertTrue(app.buttons["Start"].firstMatch.waitForNonExistence(timeout: 10))
        XCTAssertTrue(text("No thread open").waitForNonExistence(timeout: 15))
        XCTAssertTrue(row("A new one").wait(for: \.isSelected, toEqual: true, timeout: 10))
    }

    /// The turn goes on, and its end shows, however often it's folded meanwhile.
    @MainActor func testFoldingMidTurn() throws {
        try open("-ThreadbearFinishSoon", "-ThreadbearOpen", "a5")
        XCTAssertTrue(app.buttons["Stop"].firstMatch.waitForExistence(timeout: 20))
        fold()
        XCTAssertTrue(app.buttons["Stop"].firstMatch.exists)
        unfold()
        XCTAssertTrue(app.buttons["Stop"].firstMatch.waitForNonExistence(timeout: 30))
        XCTAssertTrue(box.exists)
        shoot("turn-finished")
    }

    @MainActor func testArchivingTheOpenOneFromTheListClosesIt() throws {
        try open()
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 10))
        row(flags).swipeLeft()
        app.buttons["Archive"].firstMatch.tap()
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["Undo"].firstMatch.waitForExistence(timeout: 5))
        shoot("archived")
        // Another one put away leaves the open one be.
        row(datePicker).tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        row("Where should the settings live?").swipeLeft()
        app.buttons["Archive"].firstMatch.tap()
        XCTAssertTrue(row("Where should the settings live?").waitForNonExistence(timeout: 5))
        XCTAssertTrue(row(datePicker).isSelected)
        XCTAssertTrue(box.exists)
    }

    @MainActor func testHibernatingTheOpenOneFromTheListClosesIt() throws {
        try open()
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 10))
        row(flags).swipeRight()
        app.buttons["Hibernate"].firstMatch.tap()
        app.buttons["1 hour"].firstMatch.tap()
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 5))
        XCTAssertTrue(row(flags).waitForNonExistence(timeout: 5))
    }

    @MainActor func testArchivingFromTheThreadClosesIt() throws {
        try open("-ThreadbearOpen", "a4")
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 20))
        // The done card's own button, on the right.
        let archive = app.buttons.matching(identifier: "Archive").allElementsBoundByIndex.first { $0.isHittable && $0.frame.minX > 360 }
        try XCTUnwrap(archive).tap()
        XCTAssertTrue(text("No thread open").waitForExistence(timeout: 5))
        XCTAssertTrue(row(flags).waitForNonExistence(timeout: 5))
    }

    /// Tasks goes over the open thread, and Back comes back to it as it was.
    @MainActor func testAPageGoesOverTheThreadAndBack() throws {
        try open("-ThreadbearTaskWorkspace")
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        box.tap()
        box.typeText("Still here")
        app.buttons["Tasks"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 10))
        shoot("tasks-beside")
        XCTAssertFalse(row(datePicker).isSelected)
        fold()
        shoot("tasks-folded")
        unfold()
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertEqual(typed, "Still here")
        // And with the page up, choosing a thread puts the page away.
        app.buttons["Tasks"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 10))
        row(flags).tap()
        XCTAssertTrue(row(flags).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertTrue(box.isHittable)
        shoot("chosen-over-tasks")
    }

    /// One opened folded, over the list, is on the right unfolded, and choosing
    /// a thread puts it away too.
    @MainActor func testAPageOpenedFoldedGoesBesideTheList() throws {
        try open(folded: true, "-ThreadbearTaskWorkspace")
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        app.buttons["Tasks"].firstMatch.tap()
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForExistence(timeout: 10))
        unfold()
        shoot("tasks-unfolded")
        XCTAssertTrue(app.buttons["Back"].firstMatch.exists)
        row(datePicker).tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isSelected, toEqual: true, timeout: 5))
        XCTAssertTrue(app.buttons["Back"].firstMatch.waitForNonExistence(timeout: 5))
        XCTAssertTrue(box.isHittable)
    }

    @MainActor func testTheListKeepsItsPlace() throws {
        try open("-ThreadbearManyThreads")
        let threads = app.buttons.matching(NSPredicate(format: "label CONTAINS 'ago' OR label CONTAINS ','"))
        XCTAssertTrue(threads.firstMatch.waitForExistence(timeout: 20))
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        for _ in 0..<2 { drag(x: 0.2, from: 0.75, to: 0.3) }
        XCTAssertFalse(row(datePicker).exists && row(datePicker).isHittable, "It's off the top")
        let seen = try XCTUnwrap(threads.allElementsBoundByIndex.first { $0.isHittable && $0.frame.minY > 200 && $0.frame.maxX < 360 })
        let label = seen.label, was = seen.frame.minY, one = app.buttons[label].firstMatch
        one.tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        XCTAssertEqual(one.frame.minY, was, accuracy: 1)
        shoot("list-scrolled")
        fold()
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(one.waitForExistence(timeout: 5))
        XCTAssertTrue(one.isHittable)
        shoot("list-scrolled-folded")
        unfold()
        XCTAssertTrue(one.isHittable)
    }

    /// A search result opens beside the results, at its message, and another
    /// tap on it goes back to the message.
    @MainActor func testASearchOpensBesideItsResults() throws {
        try open("-ThreadbearHarbour", "-ThreadbearSearch", "lighthouse", "-ThreadbearOpenFound")
        let found = app.descendants(matching: .any)["The message you searched for"].firstMatch
        XCTAssertTrue(found.waitForExistence(timeout: 20))
        XCTAssertTrue(found.isHittable)
        XCTAssertTrue(text("Inside threads").exists || says("lighthouse").exists)
        shoot("search-beside")
        fold()
        XCTAssertTrue(found.isHittable)
        unfold()
        XCTAssertTrue(found.isHittable)
    }

    /// Folded, it's the iPhone it always was.
    @MainActor func testFoldedTheThreadIsOverTheList() throws {
        try open(folded: true)
        XCTAssertTrue(row(datePicker).waitForExistence(timeout: 20))
        XCTAssertFalse(text("No thread open").exists)
        shoot("folded-inbox")
        row(datePicker).tap()
        XCTAssertTrue(box.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["New"].firstMatch.isHittable)
        shoot("folded-thread")
        app.buttons["Back"].firstMatch.tap()
        XCTAssertTrue(row(datePicker).wait(for: \.isHittable, toEqual: true, timeout: 5))
        XCTAssertFalse(row(datePicker).isSelected)
    }
}
