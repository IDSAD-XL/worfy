import XCTest

/** The app against the real Link of worfy: ADDRESS and CODE are what the computer shows, NAME is its name. */
final class LinkTest: Hands {
  func testTheAppIsLinkedAndShowsTheNameOfTheComputer() throws {
    app.launch()
    // A Simulator keeps the Keychain of the run before.
    let old = app.buttons["Forget this computer"]
    let row = app.buttons.matching(identifier: "computer").firstMatch
    if row.waitForExistence(timeout: 3) {
      row.tap()
      appears(old)
      old.tap()
    }

    try type(given("ADDRESS"), into: "address")
    try type(given("CODE"), into: "code")
    app.buttons["Link"].tap()
    // "Connected" stands there only once the computer has answered link.ping.
    try appears(app.buttons["\(given("NAME")), Connected"], 40)
    try shot("real-worfy")

    // The link is kept: the app finds the computer again by itself.
    app.terminate()
    app.launch()
    try appears(app.buttons["\(given("NAME")), Connected"], 40)
  }
}
