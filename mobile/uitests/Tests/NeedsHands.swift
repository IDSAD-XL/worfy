import XCTest

/** What a test of the page of one waiting thing does there: it chooses, writes, and reads what became of its answer. */
class NeedsHands: DemoHands {
  func option(_ words: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'option' AND label BEGINSWITH %@", words)).firstMatch }
  func choose(_ words: String) {
    reach(option(words))
    option(words).tap()
  }
  func write(_ words: String, into name: String) {
    let field = app.textViews[name]
    reach(field)
    field.tap()
    field.typeText(words)
  }
  func replies(_ words: String) {
    says(words)
    reach(element("reply"))
  }
  /** The same without scrolling to it, for what the page says only for some seconds. */
  func says(_ words: String) {
    let said = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", words), object: element("reply"))
    if XCTWaiter().wait(for: [said], timeout: 30) != .completed { XCTFail("It says \(element("reply").exists ? element("reply").label : "nothing") and not \(words)") }
  }
  /** What can be pressed on the page, without the way back, the one to the chat and the one to the next thing. */
  var answers: [String] {
    app.scrollViews.firstMatch.buttons.allElementsBoundByIndex.map(\.label).filter { !$0.hasPrefix("Open the chat") && !$0.hasPrefix("Next") }
  }
}
