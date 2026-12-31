import XCTest

/**
 * A push as the person sees it: simulator.test.ts sends it to the Simulator between these tests, while the app is closed. TITLE and
 * BODY are what the screen has to say, SEALED a part of what it must not say.
 */
final class PushTest: Hands {
  private let ios = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  func testNotificationsAreAllowedByAPress() throws {
    start()
    appears(app.buttons["Computers"], 40)
    press("Computers")
    let allowed = app.staticTexts["notifications-note"]
    let ask = app.buttons["Allow notifications"]
    let there = XCTNSPredicateExpectation(predicate: NSPredicate { _, _ in allowed.exists || ask.exists }, object: nil)
    XCTAssertEqual(XCTWaiter().wait(for: [there], timeout: 20), .completed)
    // A Simulator that was used before has been asked already.
    if ask.exists {
      XCTAssertFalse(ios.alerts.firstMatch.exists, "iOS asked before the person pressed")
      press("Allow notifications")
      let yes = ios.alerts.buttons["Allow"]
      XCTAssertTrue(yes.waitForExistence(timeout: 20))
      yes.tap()
    }
    appears(allowed)
    XCTAssertEqual(allowed.label, "On")
    stop()
  }

  /** The newest push in the list of iOS, which is pulled down over whatever is there. */
  private func notice() throws -> XCUIElement {
    XCUIDevice.shared.press(.home)
    ios.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0)).press(forDuration: 0.1, thenDragTo: ios.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.8)))
    let notice = ios.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'NotificationShortLookView' AND label CONTAINS %@", try given("BODY"))).firstMatch
    XCTAssertTrue(notice.waitForExistence(timeout: 20), ios.debugDescription)
    return notice
  }

  func testAPushOpensTheThingItIsAbout() throws {
    XCTAssertNotEqual(app.state, .runningForeground)
    let notice = try notice()
    XCTAssertTrue(notice.label.contains(try given("TITLE")), notice.label)
    try shot("push")
    notice.tap()
    appears(app.navigationBars["Waits for you"], 60)
    try appears(app.staticTexts[given("BODY")])
    try shot("push-pressed")
    stop()
  }

  func testAPushThatDoesNotOpenSaysOneLineAndOpensTheApp() throws {
    let notice = try notice()
    XCTAssertFalse(notice.label.contains(try given("SEALED")), notice.label)
    try shot("push-general")
    notice.tap()
    appears(app.buttons["Computers"], 60)
    XCTAssertFalse(app.navigationBars["Waits for you"].exists)
    stop()
  }
}
