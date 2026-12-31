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

  func appears(_ element: XCUIElement, _ seconds: TimeInterval = 20) { XCTAssertTrue(element.waitForExistence(timeout: seconds), "\(element) did not appear") }

  func type(_ text: String, into field: String) {
    let field = app.textFields[field]
    appears(field)
    field.tap()
    if let old = field.value as? String, old != field.placeholderValue { field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: old.count)) }
    field.typeText(text)
  }
}
