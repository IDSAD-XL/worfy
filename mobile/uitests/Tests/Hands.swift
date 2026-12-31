import XCTest

/** What every UI test of the app needs. simulator.test.ts starts them; it gives the values in the environment. */
class Hands: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: ProcessInfo.processInfo.environment["BUNDLE_ID"] ?? "com.example.worfy")

  override func setUp() { continueAfterFailure = false }

  func given(_ name: String) throws -> String { try XCTUnwrap(ProcessInfo.processInfo.environment[name], "\(name) is not given") }

  /** A picture of the screen in the folder SHOTS; without the folder none is taken. */
  func shot(_ name: String) throws {
    guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
    try app.screenshot().pngRepresentation.write(to: URL(filePath: "\(folder)/\(name).png"))
  }

  func element(_ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }

  /** What the page says now, for a test that failed on a machine nobody looks at. Only the made-up computer and the one of the test are on it. */
  private var page: String {
    let words = app.staticTexts.allElementsBoundByIndex.map(\.label)
    let fields = app.textFields.allElementsBoundByIndex.map { "\($0.identifier)=\($0.value ?? "")" }
    let buttons = app.buttons.allElementsBoundByIndex.map { "\($0.label)\($0.isEnabled ? "" : " (off)")" }
    return "The page: \(words) \(fields) \(buttons)"
  }

  func appears(_ element: XCUIElement, _ seconds: TimeInterval = 20) {
    if !element.waitForExistence(timeout: seconds) { XCTFail("\(element) did not appear. \(page)") }
  }

  /** Taps a button once it can be tapped: the page of a slow machine hears the last letter after the test has typed it. */
  func press(_ title: String) {
    let button = app.buttons[title]
    let ready = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND isEnabled == true AND isHittable == true"), object: button)
    if XCTWaiter().wait(for: [ready], timeout: 20) != .completed { XCTFail("\(title) cannot be tapped. \(page)") }
    button.tap()
  }

  func type(_ text: String, into name: String) {
    let field = app.textFields[name]
    appears(field)
    field.tap()
    if let old = field.value as? String, old != field.placeholderValue { field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count)) }
    field.typeText(text)
    let typed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", text), object: field)
    if XCTWaiter().wait(for: [typed], timeout: 20) != .completed { XCTFail("\(name) does not hold what was typed. \(page)") }
  }
}
