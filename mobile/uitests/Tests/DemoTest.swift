import XCTest

/** The app with the made-up computers of src/demo/: no worfy and no network. Each scene is a state of the table in the spec. */
final class DemoTest: Hands {
  private func open(_ scene: String) {
    stop()
    app.launchEnvironment["WORFY_DEMO"] = scene
    app.launch()
  }

  /**
   * Ends the app. A slow Simulator sometimes says after a minute that it "failed to terminate" an app that is gone by then
   * (CI run 52941163277, 2026-12-31): that alone is no fault of the app. One that still runs is.
   */
  private func stop() {
    let slow = XCTExpectedFailure.Options()
    slow.isStrict = false
    slow.issueMatcher = { $0.compactDescription.contains("Failed to terminate") }
    XCTExpectFailure("The Simulator was slow to say that the app has ended", options: slow) { app.terminate() }
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 20), "The app still runs")
  }

  /** The row of a computer on the first page, by the beginning of its words. */
  private func row(_ words: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch }
  /** A text on the page, by the beginning of its words. */
  private func text(_ words: String) -> XCUIElement { app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch }

  /** With large letters a button may be below the edge: scrolls to it, as a person does. */
  override func press(_ title: String) {
    let button = app.buttons[title]
    appears(button)
    // From just under the middle: on the sheet, which begins there, and over the keyboard, which ends there; in the
    // margin, where no field takes the drag for its caret.
    for _ in 0..<8 where !button.isHittable {
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.57)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.3)))
    }
    super.press(title)
  }

  func testEachStateOfTheLinkIsSaid() throws {
    let states: [(scene: String, row: String, page: String)] = [
      ("1", "Studio Mac, Connected", "Connected"),
      ("off", "Studio Mac, Access is off", "Access is off. On Studio Mac: Settings \u{2192} Machines"),
      ("read", "Studio Mac, Connected, read only", "Read only. Full access is set on Studio Mac"),
      ("connecting", "Studio Mac, Connecting", "Connecting"),
      ("away", "Studio Mac, Not reachable, last seen ", "Studio Mac is not reachable, last seen "),
      ("sleeps", "Studio Mac, Sleeps", "Studio Mac sleeps"),
      ("newer", "Studio Mac, Update the app", "Update the app: Studio Mac has a newer worfy than this app knows"),
      ("older", "Studio Mac, Update worfy on Studio Mac", "Update worfy on Studio Mac: it is older than this app"),
      ("stranger", "Studio Mac, Something else answers", "Something else answers at the address of Studio Mac"),
    ]
    for state in states {
      open(state.scene)
      appears(row(state.row))
      try shot("\(state.scene)-list")
      row(state.row).tap()
      appears(text(state.page))
      if ["away", "stranger"].contains(state.scene) { appears(app.buttons["Try again"]) }
      try shot("\(state.scene)-page")
    }
  }

  func testTwoComputersAreAList() throws {
    open("two")
    appears(row("Attic PC, Not reachable, last seen "))
    appears(row("Studio Mac, Connected, read only"))
    try shot("two-list")
    press("Link another computer")
    appears(app.textFields["address"])
    app.navigationBars.buttons["Computers"].tap()
    appears(row("Studio Mac, Connected, read only"))
  }

  func testAComputerThatRemovedThePhoneIsNamedUntilItIsRead() throws {
    open("removed")
    appears(text("Studio Mac removed this phone"))
    appears(app.textFields["address"])
    try shot("removed")
    press("OK")
    XCTAssertTrue(text("Studio Mac removed this phone").waitForNonExistence(timeout: 20))
  }

  func testLinksThatOutlivedTheAppAreAsked() throws {
    open("found")
    appears(element("found"))
    appears(text("Attic PC"))
    try shot("found")
    press("Go on with them")
    appears(row("Studio Mac, Connected"))
    open("found")
    press("Delete them and link anew")
    appears(app.textFields["address"])
  }

  func testAKeychainThatCannotBeReadIsNotAPhoneWithoutLinks() throws {
    open("locked")
    appears(element("unread"))
    XCTAssertFalse(app.textFields["address"].exists)
    try shot("locked")
  }

  func testForgetAsksFirst() throws {
    open("1")
    appears(row("Studio Mac, Connected"))
    row("Studio Mac, Connected").tap()
    press("Forget this computer")
    appears(element("forget-words"))
    try shot("forget")
    press("Cancel")
    press("Forget this computer")
    press("Forget")
    appears(app.textFields["address"])

    XCTAssertFalse(element("forgotten-title").exists)

    // One that is not there cannot be told: the phone says what stays in its list, until that has been read.
    open("away")
    appears(row("Studio Mac, Not reachable"))
    row("Studio Mac, Not reachable").tap()
    press("Forget this computer")
    appears(element("forget-words"))
    try shot("forget-away")
    press("Forget")
    appears(element("forgotten-title"))
    XCTAssertEqual(element("forgotten-title").label, "Studio Mac is forgotten")
    XCTAssertEqual(element("forgotten-note").label, "Studio Mac was not told. It keeps this phone in its list until you remove it there: Settings \u{2192} Machines.")
    appears(app.textFields["address"])
    try shot("forgotten")
    press("OK")
    XCTAssertTrue(element("forgotten-title").waitForNonExistence(timeout: 20))
  }

  func testAnAddressIsChangedByHand() throws {
    open("away")
    appears(row("Studio Mac, Not reachable"))
    row("Studio Mac, Not reachable").tap()
    press("Change address")
    type("192.0.2.77:1", into: "new-address")
    press("Save address")
    appears(element("address-problem"))
    XCTAssertEqual(element("address-problem").label, "Nothing answers at 192.0.2.77:1")
    try shot("address")

    // Opened again, the form is as new.
    press("Cancel")
    press("Change address")
    appears(app.textFields["new-address"])
    XCTAssertFalse(element("address-problem").exists)
    XCTAssertEqual(app.textFields["new-address"].value as? String, "192.0.2.20:51234")
  }

  /** XCUITest types 60 letters a second: with half a second lost after the first one the rest waits, as on a slow phone. */
  func testNoLetterIsLostWhileTheAppIsBusy() throws {
    app.launchEnvironment["WORFY_HITCH"] = "1"
    open("new")
    type("192.0.2.20:51234", into: "address")
    type("123456", into: "code")
  }

  func testAWrongCodeIsNamedAndTheRightOneLinks() throws {
    open("new")
    appears(row("Studio Mac, 192.0.2.20:51234"))
    try shot("link")
    row("Studio Mac, 192.0.2.20:51234").tap()
    type("000000", into: "code")
    press("Link")
    appears(element("problem"))
    XCTAssertEqual(element("problem").label, "Wrong code, or somebody stands between this phone and the computer. Nothing was linked. The computer shows a new code")
    try shot("wrong-code")

    type("123456", into: "code")
    let began = Date()
    press("Link")
    appears(row("Studio Mac, Connected"))
    // Both sides of the pairing run in this app, and the test itself looks about once in a second: a pairing with a computer is shorter.
    // Printed and not required: on a busy Mac it is the time of the Mac.
    print("PAIRING \(String(format: "%.1f", Date().timeIntervalSince(began))) s")
  }
}
