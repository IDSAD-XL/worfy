import XCTest

/** The app with the made-up computer of src/demo/: no worfy and no network. */
final class DemoTest: Hands {
  private func launchDemo() {
    app.launchEnvironment["WORFY_DEMO"] = "1"
    app.launch()
  }

  func testTheComputerItsSheetAndTheFirstPage() throws {
    launchDemo()
    let row = app.buttons["Studio Mac, Connected"]
    appears(row)
    try shot("computer")

    row.tap()
    let forget = app.buttons["Forget this computer"]
    appears(forget)
    appears(app.staticTexts["1.4.0+demo"], 5)
    try shot("sheet")

    forget.tap()
    appears(app.textFields["address"])
    try shot("link")
  }

  /** XCUITest types 60 letters a second: with half a second lost after the first one the rest waits, as on a slow phone. */
  func testNoLetterIsLostWhileTheAppIsBusy() throws {
    app.launchEnvironment["WORFY_HITCH"] = "1"
    launchDemo()
    appears(app.buttons["Studio Mac, Connected"])
    app.buttons["Studio Mac, Connected"].tap()
    appears(app.buttons["Forget this computer"])
    app.buttons["Forget this computer"].tap()
    type("192.0.2.20:51234", into: "address")
    type("123456", into: "code")
  }

  func testAWrongCodeIsNamedAndTheRightOneLinks() throws {
    launchDemo()
    appears(app.buttons["Studio Mac, Connected"])
    app.buttons["Studio Mac, Connected"].tap()
    appears(app.buttons["Forget this computer"])
    app.buttons["Forget this computer"].tap()

    type("192.0.2.20:51234", into: "address")
    type("000000", into: "code")
    press("Link")
    appears(element("problem"))
    XCTAssertEqual(element("problem").label, "Wrong code, or somebody stands between this phone and the computer. Nothing was linked. The computer shows a new code")
    try shot("wrong-code")

    type("123456", into: "code")
    press("Link")
    appears(app.buttons["Studio Mac, Connected"])
  }
}
