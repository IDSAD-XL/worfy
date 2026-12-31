import XCTest

/** The app with the made-up computers of src/demo/: no worfy and no network. */
class DemoHands: Hands {
  func open(_ scene: String) {
    app.terminate()
    app.launchEnvironment["WORFY_DEMO"] = scene
    app.launch()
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
      if thing.exists && thing.isHittable { return }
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
    let button = app.buttons.matching(NSPredicate(format: "label == %@", title)).allElementsBoundByIndex.last { $0.isHittable }
    if button == nil { XCTFail("\(title) is not on the sheet") }
    button?.tap()
    XCTAssertTrue(element("autopilot-words").waitForNonExistence(timeout: 20))
  }

  func tap(_ words: String) {
    reach(row(words))
    row(words).tap()
  }
}
