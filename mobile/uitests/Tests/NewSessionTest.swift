import XCTest

/** A chat is begun from the phone, and the menu of one changes its model and interrupts it (src/demo/new-session.ts). */
final class NewSessionTest: DemoHands {
  private var message: XCUIElement { app.textViews["first-message"] }
  private func pick(_ name: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'pick' AND label == %@", name)).firstMatch }

  private func openNew(_ scene: String) {
    open(scene)
    tap("returns-shop, ")
    appears(element("gist"))
    app.navigationBars.buttons["New Session"].tap()
    appears(element("new-where"))
  }
  private func write(_ words: String) {
    appears(message)
    message.tap()
    message.typeText(words)
    holds(words)
  }
  private func holds(_ words: String) {
    let there = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", words), object: message)
    if XCTWaiter().wait(for: [there], timeout: 20) != .completed { XCTFail("The field holds \(message.value ?? "nothing") and not \(words)") }
  }
  private func says(_ id: String, _ words: String) {
    let said = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label BEGINSWITH %@", words), object: element(id))
    if XCTWaiter().wait(for: [said], timeout: 30) != .completed { XCTFail("\(id) says \(element(id).exists ? element(id).label : "nothing") and not \(words)") }
  }
  private func own(_ words: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'own' AND label BEGINSWITH %@", "You, \(words)")).firstMatch }
  private func openMenu(_ scene: String) {
    open(scene)
    tap("returns-shop, ")
    appears(element("gist"))
    tap("The list of returns, ")
    appears(element("chat-title"))
    app.navigationBars.buttons["Menu of the chat"].tap()
    appears(element("menu-project"))
  }

  func testAChatIsBegunOnTheModelThatWasChosen() throws {
    openNew("1")
    appears(pick("Sonnet"))
    XCTAssertFalse(app.buttons["Start"].isEnabled)
    try shot("new")
    write("Count the returns of the week")
    try shot("new-written")
    reach(pick("Sonnet"))
    pick("Sonnet").tap()
    try shot("new-model")
    // What is written and chosen stays when the page is left.
    app.navigationBars.buttons.firstMatch.tap()
    appears(element("gist"))
    app.navigationBars.buttons["New Session"].tap()
    holds("Count the returns of the week")
    press("Start")
    appears(own("Count the returns of the week"))
    XCTAssertEqual(element("chat-title").label, "Count the returns of the week")
    try shot("new-chat")
    app.navigationBars.buttons["Menu of the chat"].tap()
    appears(element("menu-model"))
    XCTAssertTrue(element("menu-model").label.contains("Sonnet"))
  }

  func testWhatIsRefusedKeepsTheTextAndGoesOnWithTheSameChat() throws {
    openNew("stumbles")
    write("Count the returns of the week")
    reach(pick("Opus"))
    pick("Opus").tap()
    press("Start")
    says("new-problem", "Claude Code is not signed in")
    holds("Count the returns of the week")
    try shot("new-refused")
    press("Start")
    says("new-problem", "The chat is made, and its model was not set")
    holds("Count the returns of the week")
    try shot("new-model-refused")
    press("Start")
    appears(own("Count the returns of the week"))
    app.navigationBars.buttons.firstMatch.tap()
    appears(element("gist"))
    reach(row("A new chat"))
    XCTAssertEqual(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'A new chat'")).count, 1)
  }

  func testWithoutAnAnswerNobodyMakesASecondOne() throws {
    openNew("maybe")
    write("Count the returns of the week")
    press("Start")
    says("new-problem", "The connection was lost. The chat may have been made")
    holds("Count the returns of the week")
    XCTAssertFalse(app.buttons["Start"].exists)
    try shot("new-unknown")
    press("Look in returns-shop")
    appears(element("gist"))
    app.navigationBars.buttons["New Session"].tap()
    says("new-problem", "The connection was lost")
    press("There is none: make a new chat")
    appears(own("Count the returns of the week"))
  }

  func testAnOlderWorfyAndReadOnly() throws {
    openNew("plain")
    write("Count the returns of the week")
    XCTAssertFalse(app.staticTexts["Model"].exists)
    try shot("new-older")
    press("Start")
    appears(own("Count the returns of the week"))

    open("read")
    tap("returns-shop, ")
    appears(element("gist"))
    XCTAssertFalse(app.navigationBars.buttons["New Session"].exists)
    tap("The list of returns, ")
    appears(element("chat-title"))
    app.navigationBars.buttons["Menu of the chat"].tap()
    appears(element("menu-project"))
    says("menu-why", "Read only")
    XCTAssertFalse(element("menu-model").exists)
    XCTAssertFalse(element("menu-interrupt").exists)
    try shot("menu-read")
  }

  func testTheMenuChangesTheModelAndLeadsToTheProject() throws {
    openMenu("1")
    appears(element("menu-model"))
    appears(element("menu-interrupt"))
    try shot("menu")
    element("menu-model").tap()
    reach(pick("Opus"))
    pick("Opus").tap()
    reach(element("chip"))
    app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'chip' AND label == 'Effort: high'")).firstMatch.tap()
    try shot("menu-model")
    press("Done")
    app.navigationBars.buttons["Menu of the chat"].tap()
    says("menu-model", "Model and effort, Opus, high")
    element("menu-project").tap()
    appears(element("gist"))
  }

  func testInterruptNamesWhatEndsToo() throws {
    openMenu("1")
    appears(element("menu-interrupt"))
    element("menu-interrupt").tap()
    says("interrupt-words", "1 agent and 1 command work in the background. Interrupt stops them too")
    try shot("interrupt")
    press("Keep working")
    XCTAssertTrue(element("interrupt-words").waitForNonExistence(timeout: 20))
    XCTAssertTrue(element("chat-state").label.hasPrefix("Works"))
    app.navigationBars.buttons["Menu of the chat"].tap()
    appears(element("menu-interrupt"))
    element("menu-interrupt").tap()
    appears(element("interrupt-words"))
    press("Interrupt")
    XCTAssertTrue(element("interrupt-words").waitForNonExistence(timeout: 20))
    let still = XCTNSPredicateExpectation(predicate: NSPredicate(format: "NOT (label BEGINSWITH 'Works')"), object: element("chat-state"))
    if XCTWaiter().wait(for: [still], timeout: 20) != .completed { XCTFail("The chat says \(element("chat-state").label)") }
    try shot("interrupted")
  }
}
