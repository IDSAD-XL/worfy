import XCTest

/**
 * The way back from every page. iOS 27.3 draws a back button with words twice: once with the page that goes, and once more, from
 * nothing, when it is gone (worfy-mobile ticket 28). One without words it draws once, so none has any. The list of the computer
 * changes all the time meanwhile.
 */
final class BackTest: DemoHands {
  private var button: XCUIElement { app.navigationBars.buttons.firstMatch }

  /** The button of a page that stands: a sign alone, which VoiceOver calls Back. */
  private func isASign() {
    let stands = XCTNSPredicateExpectation(predicate: NSPredicate(format: "isHittable == true AND label == 'Back'"), object: button)
    if XCTWaiter().wait(for: [stands], timeout: 20) != .completed { XCTFail("The way back is \(button.exists ? button.label : "not there")") }
    // The sign is 44 points wide, the shortest title over 100.
    XCTAssertLessThan(button.frame.width, 60, "The way back has words")
  }
  private func back() {
    isASign()
    button.tap()
  }

  func testTheWayBackIsASignWithoutWords() throws {
    open("lively")
    tap("returns-shop, ")
    appears(element("gist"))
    tap("Print the return label, ")
    appears(element("need-word"))
    back()
    appears(element("gist"))
    tap("The list of returns, ")
    appears(element("on-the-computer-title"))
    try shot("back")
    back()
    appears(element("gist"))
    back()
    press("Computers")
    tap("Studio Mac, ")
    appears(app.buttons["Forget this computer"])
    back()
    press("Link another computer")
    appears(app.textFields["address"])
    back()
    appears(row("Studio Mac, "))
    back()
    appears(row("returns-shop, "))
    // And of the other tab, whose bar the first page of the app does not show.
    element("tab-overview").tap()
    tap("Print the return label, ")
    appears(element("need-word"))
    back()
    tap("returns-shop, 2 to review")
    appears(element("gist"))
    back()
    appears(row("Print the return label, "))
  }

  func testAPageGoesBackWithTheFingerFromTheEdge() throws {
    open("lively")
    tap("returns-shop, ")
    appears(element("gist"))
    tap("Print the return label, ")
    appears(element("need-word"))
    isASign()
    app.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)))
    XCTAssertTrue(element("need-word").waitForNonExistence(timeout: 20))
    appears(element("gist"))
    isASign()
  }
}
