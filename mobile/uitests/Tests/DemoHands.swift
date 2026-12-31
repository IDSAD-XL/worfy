import XCTest

/** The app with the made-up computers of src/demo/: no worfy and no network. */
class DemoHands: Hands {
  func open(_ scene: String) {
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

  /** A row, by the beginning of its words. */
  func row(_ words: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch }
  /** A text on the page, by the beginning of its words. */
  func text(_ words: String) -> XCUIElement { app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", words)).firstMatch }

  /** With large letters a thing may be below the edge: scrolls to it, as a person does. */
  func reach(_ thing: XCUIElement) {
    // A long list makes only what is near the screen, so a thing far down may not be there at all yet: then a page that is
    // still coming is waited for first.
    if !thing.exists { _ = thing.waitForExistence(timeout: 5) }
    // From just under the middle: on the sheet, which begins there, and over the keyboard, which ends there; in the
    // margin, where no field takes the drag for its caret.
    for _ in 0..<12 {
      // At the very bottom iOS waits whether the finger wants to leave the app, and a tap there does nothing.
      if thing.exists && thing.isHittable && thing.frame.midY < app.frame.maxY - 40 { return }
      app.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.57)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.3)))
    }
    appears(thing)
  }

  override func press(_ title: String) {
    appears(app.buttons[title].firstMatch)
    reach(app.buttons[title].firstMatch)
    super.press(title)
  }

  /** Presses a button of the sheet: the page under it may have one of the same name. */
  func confirm(_ title: String) {
    appears(element("autopilot-words"))
    // That one stands at the top of its page: the one of the sheet is always lower, also while it is below the edge.
    guard let button = app.buttons.matching(NSPredicate(format: "label == %@", title)).allElementsBoundByIndex.max(by: { $0.frame.minY < $1.frame.minY }) else { return XCTFail("\(title) is not on the sheet") }
    reach(button)
    button.tap()
    XCTAssertTrue(element("autopilot-words").waitForNonExistence(timeout: 20))
  }

  func tap(_ words: String) {
    reach(row(words))
    row(words).tap()
  }
}
