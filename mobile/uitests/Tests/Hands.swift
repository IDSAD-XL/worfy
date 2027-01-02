import XCTest

/** What every UI test of the app needs. simulator.test.ts starts them; it gives the values in the environment. */
class Hands: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: ProcessInfo.processInfo.environment["BUNDLE_ID"] ?? "com.example.worfy")

  override func setUp() { continueAfterFailure = false }

  /** Starts the app anew. Not by launch() alone: that ends an app that still runs in its own way, and fails where stop() waits. */
  func start() {
    stop()
    app.launch()
  }

  /**
   * Ends the app. A slow Simulator sometimes says after a minute that it "failed to terminate" an app that is gone by then
   * (CI runs 52941163277 and 52952503570, 2026-12-31): that alone is no fault of the app. One that still runs is.
   */
  func stop() {
    let slow = XCTExpectedFailure.Options()
    slow.isStrict = false
    slow.issueMatcher = { $0.compactDescription.contains("Failed to terminate") }
    // Also an expected failure ends a test that does not go on after one, and then the test counts as passed with nothing looked at
    // (CI runs 53232043266 and 53256536909, 2027-01-02: the computer had heard nothing of a phone whose test had passed).
    continueAfterFailure = true
    XCTExpectFailure("The Simulator was slow to say that the app has ended", options: slow) { app.terminate() }
    continueAfterFailure = false
    XCTAssertTrue(app.wait(for: .notRunning, timeout: 20), "The app still runs")
  }

  func given(_ name: String) throws -> String { try XCTUnwrap(ProcessInfo.processInfo.environment[name], "\(name) is not given") }

  /** A picture of the app in the folder SHOTS, or of the whole `screen` while the app is closed; without the folder none is taken. */
  func shot(_ name: String, screen: Bool = false) throws {
    guard let folder = ProcessInfo.processInfo.environment["SHOTS"] else { return }
    try (screen ? XCUIScreen.main.screenshot() : app.screenshot()).pngRepresentation.write(to: URL(filePath: "\(folder)/\(name).png"))
  }

  /** Goes to the tab Projects. A phone without a computer has no tabs, and stays where it is. */
  func openProjects() {
    let tab = element("tab-projects")
    let others = [app.textFields["address"], element("found"), element("unread")]
    let until = Date().addingTimeInterval(40)
    while Date() < until && !tab.exists && !others.contains(where: \.exists) { usleep(200_000) }
    if tab.exists { tab.tap() }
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

  /**
   * Taps `thing`, which leads to `next`. A slow Simulator loses a tap now and then while the page is still coming (CI run 53249266431,
   * 2027-01-02): one that led nowhere, with the thing still there to be tapped, is done once more.
   */
  func tap(_ thing: XCUIElement, to next: XCUIElement) {
    thing.tap()
    if !next.waitForExistence(timeout: 20) && thing.exists && thing.isHittable { thing.tap() }
    appears(next)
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
