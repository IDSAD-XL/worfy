import XCTest

/** The app against the real Link of worfy: ADDRESS and CODE are what the computer shows, NAME is its name. */
final class LinkTest: Hands {
  private func row(_ words: String) throws -> XCUIElement { try app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "\(given("NAME")), \(words)")).firstMatch }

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
    appears(try row("Connected"), 40)
    try shot("real-worfy")

    // The link is kept: the app finds the computer again by itself, also after it was away from the front.
    app.terminate()
    app.launch()
    appears(try row("Connected"), 40)
    XCUIDevice.shared.press(.home)
    app.activate()
    appears(try row("Connected"), 40)
  }

  /** The app was deleted and installed again since the test above. */
  func testTheLinkOutlivesTheAppAndForgetEndsIt() throws {
    app.launch()
    appears(element("found"), 40)
    appears(app.staticTexts[try given("NAME")])
    try shot("real-found")
    press("Go on with them")
    appears(try row("Connected"), 40)
    try row("Connected").tap()
    press("Forget this computer")
    press("Forget")
    // Told, so nothing is left to say.
    appears(app.textFields["address"], 40)
  }
}
