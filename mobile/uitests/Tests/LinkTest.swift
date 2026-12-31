import XCTest

/**
 * The app against a real worfy: simulator.test.ts and window.spec.ts start these tests one by one and look at the computer between
 * them. ADDRESS and CODE are what the computer shows, NAME is its name, WORDS what the row of the computer says when it is there.
 */
final class LinkTest: Hands {
  private func row() throws -> XCUIElement { try app.buttons["\(given("NAME")), \(given("WORDS"))"] }

  /** A Simulator keeps the Keychain of the run before, also when the app was deleted meanwhile. */
  private func startEmpty() {
    app.launch()
    let first = app.textFields["address"]
    let found = app.buttons["Delete them and link anew"]
    let computer = app.buttons.matching(identifier: "computer").firstMatch
    for _ in 0..<20 where !first.exists {
      if found.exists { found.tap() } else if computer.waitForExistence(timeout: 2) {
        computer.tap()
        press("Forget this computer")
        press("Forget")
        if app.buttons["Done"].waitForExistence(timeout: 5) { app.buttons["Done"].tap() }
      }
    }
    appears(first)
  }

  func testTheAppIsLinkedAndFindsTheComputerAgain() throws {
    startEmpty()
    try type(given("ADDRESS"), into: "address")
    try type(given("CODE"), into: "code")
    press("Link")
    try appears(row(), 40)
    try shot("real-worfy")

    // The link is kept: the app finds the computer again by itself, also after it was away from the front.
    app.terminate()
    app.launch()
    try appears(row(), 40)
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
    try appears(row(), 40)
  }

  /** The person at the computer changed what the phone may do. */
  func testTheComputerIsShownAsItIs() throws {
    app.launch()
    try appears(row(), 40)
    try shot("real-\(given("WORDS"))")
  }

  func testForgetEndsTheLink() throws {
    app.launch()
    try appears(row(), 40)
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
