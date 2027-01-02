import XCTest

/**
 * A push as the person sees it: simulator.test.ts sends it to the Simulator between these tests, while the app is closed. TITLE and
 * BODY are what the screen has to say.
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
      tap(yes, to: allowed)
    }
    appears(allowed)
    XCTAssertEqual(allowed.label, "On")
    stop()
  }

  /** The newest push in the list of iOS, which is pulled down over whatever is there. */
  private func notice() throws -> XCUIElement {
    let notice = ios.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'NotificationShortLookView' AND label CONTAINS %@", try given("BODY"))).firstMatch
    XCUIDevice.shared.press(.home)
    // As a banner it goes by itself, maybe right before it is tapped, and it takes the finger that pulls the list down.
    XCTAssertTrue(notice.waitForNonExistence(timeout: 30))
    ios.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0)).press(forDuration: 0.1, thenDragTo: ios.coordinate(withNormalizedOffset: CGVector(dx: 0.3, dy: 0.8)))
    XCTAssertTrue(notice.waitForExistence(timeout: 20), ios.debugDescription)
    return notice
  }

  /**
   * Opens the app by it, as a person does in that list: a swipe to the right. To a press iOS 27 only shows there how to swipe, and only
   * a banner opens by one. Again when nothing happened: while the list still slides iOS hears nothing.
   */
  private func open(_ notice: XCUIElement) {
    for _ in 0..<4 {
      if notice.exists { notice.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.5)).press(forDuration: 0.05, thenDragTo: notice.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.5))) }
      if app.wait(for: .runningForeground, timeout: 10) { return }
    }
    XCTFail("The app did not open. \(ios.debugDescription)")
  }

  func testAPushOpensTheThingItIsAbout() throws {
    XCTAssertNotEqual(app.state, .runningForeground)
    let notice = try notice()
    XCTAssertTrue(notice.label.contains(try given("TITLE")), notice.label)
    try shot("push", screen: true)
    open(notice)
    // Like any other page of a thing: which one of those that wait it is, and the way to the next one.
    appears(app.navigationBars["1 of 2"], 60)
    try appears(app.staticTexts[given("BODY")])
    try shot("push-pressed")
    app.navigationBars.buttons["Next"].tap()
    appears(app.navigationBars["2 of 2"])
    stop()
  }

  /** The page of another computer, over that of the computers, over the other tab. */
  private func openLink() {
    start()
    openProjects()
    appears(app.navigationBars["Projects"])
    press("Computers")
    press("Link another computer")
    appears(app.textFields["address"])
  }

  func testAPushLeadsFromAnotherPageToTheThing() throws {
    openLink()
    try open(notice())
    appears(app.navigationBars["1 of 2"], 60)
    // It lies over Overview, and nothing of the way before is left.
    app.navigationBars.buttons["Back"].tap()
    appears(app.navigationBars["Overview"])
    XCTAssertTrue(element("tab-overview").isSelected)
    stop()
  }

  func testAPushTakesNobodyFromWhatTheyType() throws {
    openLink()
    type("192.0.2.77:1", into: "address")
    try open(notice())
    XCTAssertFalse(app.navigationBars["1 of 2"].waitForExistence(timeout: 5))
    XCTAssertEqual(app.textFields["address"].value as? String, "192.0.2.77:1")
    stop()
  }

  func testAPushThatDidNotOpenLeadsToOverview() throws {
    XCTAssertNotEqual(app.state, .runningForeground)
    let notice = try notice()
    try shot("push-general", screen: true)
    open(notice)
    appears(app.navigationBars["Overview"], 60)
    XCTAssertTrue(element("tab-overview").isSelected)
    stop()
  }
}
