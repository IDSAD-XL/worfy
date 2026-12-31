import XCTest

/**
 * The app against a real worfy: simulator.test.ts and window.spec.ts start these tests one by one and look at the computer between
 * them. ADDRESS and CODE are what the computer shows, NAME is its name, WORDS what the row of the computer says when it is there.
 */
final class LinkTest: Hands {
  private func row() throws -> XCUIElement { try app.buttons["\(given("NAME")), \(given("WORDS"))"] }
  /** The computers stand one page behind the Projects. */
  private func openComputers() throws {
    appears(app.buttons["Computers"], 40)
    press("Computers")
    try appears(row(), 40)
  }

  /** A Simulator keeps the Keychain of the run before, also when the app was deleted meanwhile. */
  private func startEmpty() {
    app.launch()
    let first = app.textFields["address"]
    let found = app.buttons["Delete them and link anew"]
    let computers = app.buttons["Computers"]
    let computer = app.buttons.matching(identifier: "computer").firstMatch
    for _ in 0..<20 where !first.exists {
      if found.exists { found.tap() } else if computers.waitForExistence(timeout: 2) {
        computers.tap()
        appears(computer)
        computer.tap()
        press("Forget this computer")
        press("Forget")
        if app.buttons["OK"].waitForExistence(timeout: 5) { app.buttons["OK"].tap() }
      }
    }
    appears(first)
  }

  func testTheAppIsLinkedAndFindsTheComputerAgain() throws {
    startEmpty()
    try type(given("ADDRESS"), into: "address")
    try type(given("CODE"), into: "code")
    press("Link")
    try openComputers()
    try shot("real-worfy")

    // The link is kept: the app finds the computer again by itself, also after it was away from the front.
    app.terminate()
    app.launch()
    try openComputers()
    XCUIDevice.shared.press(.home)
    app.activate()
    try appears(row(), 40)
  }

  /** The app was deleted and installed again since the test above. */
  func testTheLinkOutlivesTheApp() throws {
    app.launch()
    appears(element("found"), 40)
    appears(app.staticTexts[try given("NAME")])
    try shot("real-found")
    press("Go on with them")
    try openComputers()
  }

  /** The person at the computer changed what the phone may do. */
  func testTheComputerIsShownAsItIs() throws {
    app.launch()
    try openComputers()
    try shot("real-\(given("WORDS"))")
  }

  /** ROW: how the row of a Project begins. The app is started anew, so without its computer it shows what it wrote down. */
  func testAProjectIsListed() throws {
    app.launch()
    let words = try given("ROW")
    appears(app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch, 40)
    try shot("real-\(words)")
    // The app writes the list down when it leaves the front.
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 20) || app.state == .runningBackgroundSuspended)
    sleep(2)
  }

  func testForgetEndsTheLink() throws {
    app.launch()
    try openComputers()
    try row().tap()
    press("Forget this computer")
    press("Forget")
    // The computer was told, so nothing is left to say.
    appears(app.textFields["address"], 40)
  }

  /** The person at the computer pressed Remove. */
  func testTheComputerRemovedThePhone() throws {
    app.launch()
    appears(app.staticTexts["\(try given("NAME")) removed this phone"], 40)
    appears(app.textFields["address"])
  }
}
