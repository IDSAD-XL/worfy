import XCTest

/** The page of a chat: what stands there, what is written to it, and where its list stays (src/demo/chats.ts). */
final class ChatTest: DemoHands {
  private var field: XCUIElement { app.textViews["message"] }
  private var send: XCUIElement { app.buttons["send"] }

  private func openChat(_ row: String, scene: String) {
    open(scene)
    tap("returns-shop, ")
    appears(element("gist"))
    tap(row)
    // A chat that waits for the person leads to what it waits for, and from there on.
    if element("open-chat").waitForExistence(timeout: 2) { reach(element("open-chat")); element("open-chat").tap() }
    appears(element("chat-title"))
  }

  /** What the person said, by the beginning of it. */
  private func own(_ words: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'own' AND label BEGINSWITH %@", "You, \(words)")).firstMatch }

  private func holds(_ element: XCUIElement, _ words: String) {
    let there = XCTNSPredicateExpectation(predicate: NSPredicate(format: "value == %@", words), object: element)
    if XCTWaiter().wait(for: [there], timeout: 20) != .completed { XCTFail("The field holds \(element.value ?? "nothing") and not \(words)") }
  }

  private func write(_ words: String) {
    appears(field)
    field.tap()
    field.typeText(words)
    holds(field, words)
  }

  /** The end of the list is in sight: `last` stands over the field, whole. */
  private func isOverTheField(_ last: XCUIElement) {
    appears(last)
    let seen = XCTNSPredicateExpectation(predicate: NSPredicate { [field] _, _ in last.exists && last.frame.maxY <= field.frame.minY && last.frame.maxY > 100 }, object: nil)
    if XCTWaiter().wait(for: [seen], timeout: 20) != .completed { XCTFail("The end is at \(last.frame), the field at \(field.frame)") }
  }

  func testAChatIsReadFromItsEnd() throws {
    openChat("The list of returns, ", scene: "1")
    XCTAssertEqual(element("chat-title").label, "The list of returns")
    XCTAssertEqual(element("chat-state").label, "Works, 2 background tasks, returns-shop")
    appears(element("chat-now"))
    // React Native has its own reader of addresses.
    XCTAssertEqual(element("chat-now").label, "Reading shop.example.com:8443")
    isOverTheField(element("chat-now"))
    try shot("chat")

    // The line of steps opens to a list, and closes again.
    let steps = app.buttons.matching(NSPredicate(format: "identifier == 'steps' AND label CONTAINS '1 failed'")).firstMatch
    reachUp(steps)
    steps.tap()
    appears(element("step-list"))
    try shot("chat-steps")
    steps.tap()
    XCTAssertTrue(element("step-list").waitForNonExistence(timeout: 20))

    reachUp(element("answered-title"))
    XCTAssertEqual(element("answered-title").label, "The newest first")
    try shot("chat-answered")
    reachUp(element("table"))
    try shot("chat-table")
    reachUp(own("The list of returns needs a filter"))
    try shot("chat-beginning")
  }

  /** A finger that goes down over the list, in the margin. */
  private func up(_ distance: CGFloat = 0.3) {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.35)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.98, dy: 0.35 + distance)), withVelocity: .default, thenHoldForDuration: 0.1)
  }
  private func reachUp(_ thing: XCUIElement) {
    for _ in 0..<16 {
      if thing.exists && thing.isHittable && thing.frame.minY > 180 { return }
      up()
    }
    appears(thing)
  }

  func testAMessageGoesAndItsAnswerComes() throws {
    openChat("Words of the refund mail, ", scene: "1")
    // The question that waits stands under the last line, with its answers.
    let last = app.buttons["Decline, The agent goes on without an answer"]
    appears(element("need-title"))
    XCTAssertFalse(send.isEnabled)
    write("The one that names the day")
    // The list went up with the keyboard.
    isOverTheField(last)
    try shot("chat-written")
    send.tap()
    appears(own("The one that names the day"))
    holds(field, "")
    XCTAssertFalse(send.isEnabled)
    appears(text("I look at it now, and say here what I find."))
    isOverTheField(last)
    try shot("chat-answer")

    // Several lines, and the end still stands over the field.
    write("One\nTwo\nThree\nFour\nFive\nSix")
    isOverTheField(last)
    try shot("chat-lines")
  }

  func testAQuestionIsAnsweredInItsChat() throws {
    openChat("Words of the refund mail, ", scene: "held")
    let option = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'option' AND label BEGINSWITH 'The short one'")).firstMatch
    reach(option)
    option.tap()
    // What was pressed can be taken back, and the card is the one of its own page.
    reach(app.buttons["Undo"])
    try shot("chat-question-held")
    app.buttons["Undo"].tap()
    appears(option)
    XCTAssertTrue(app.buttons["Undo"].waitForNonExistence(timeout: 20))
  }

  /** As DemoTest does it for a field of one line. */
  func testNoLetterIsLostWhileTheAppIsBusy() throws {
    app.launchEnvironment["WORFY_HITCH"] = "1"
    openChat("Words of the refund mail, ", scene: "1")
    write("The one that names the day, please")
  }

  func testAMessageThatDidNotGoIsNotLost() throws {
    openChat("Words of the refund mail, ", scene: "1")
    write("Refuse this")
    send.tap()
    appears(element("chat-words"))
    XCTAssertEqual(element("chat-words").label, "The queue is full")
    holds(field, "Refuse this")
    try shot("chat-refused")

    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 11))
    write("Lose this")
    send.tap()
    let words = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == 'May have been sent: check the chat'"), object: element("chat-words"))
    XCTAssertEqual(XCTWaiter().wait(for: [words], timeout: 40), .completed)
    // Nothing goes until the person has said what became of it.
    XCTAssertFalse(send.isEnabled)
    try shot("chat-unknown")
    press("Put it back")
    holds(field, "Lose this")
    XCTAssertTrue(own("Lose this").waitForNonExistence(timeout: 20))
  }

  func testAClosedChatGoesOnAfterContinue() throws {
    openChat("The basket keeps its goods, ", scene: "1")
    appears(element("chat-words"))
    XCTAssertEqual(element("chat-words").label, "This chat is closed")
    XCTAssertFalse(field.exists)
    try shot("chat-closed")
    super.press("Continue")
    write("And after the order is paid?")
    send.tap()
    appears(own("And after the order is paid?"))
    appears(text("I look at it now, and say here what I find."))
  }

  func testAPersonWhoOnlyReadsHasNoField() throws {
    openChat("Words of the refund mail, ", scene: "read")
    appears(element("chat-words"))
    XCTAssertEqual(element("chat-words").label, "Read only. Full access is set on Studio Mac")
    XCTAssertFalse(field.exists)
    try shot("chat-read-only")
  }

  func testATextStaysWhenTheComputerIsGone() throws {
    openChat("Words of the refund mail, ", scene: "leaves")
    write("The short one")
    let words = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == 'Not connected. Your text stays here'"), object: element("chat-words"))
    XCTAssertEqual(XCTWaiter().wait(for: [words], timeout: 60), .completed)
    XCTAssertFalse(send.isEnabled)
    holds(field, "The short one")
    appears(element("old-list"))
    try shot("chat-away")
  }

  func testTheOrchestratorHasAPageOfItsOwnColour() throws {
    open("1")
    tap("returns-shop, ")
    appears(element("orchestrator"))
    element("orchestrator").tap()
    appears(element("chat-title"))
    XCTAssertEqual(element("chat-title").label, "Orchestrator")
    appears(field)
    XCTAssertEqual(field.label, "Message to the Orchestrator")
    try shot("chat-orchestrator")
    // Its questions stand further up than its last lines: the row under them leads there.
    element("chat-need").tap()
    appears(element("poll"))
    let seen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: element("poll"))
    XCTAssertEqual(XCTWaiter().wait(for: [seen], timeout: 20), .completed)
  }

  /** Messages come by themselves, three in a second. */
  func testTheListStaysWhereThePersonIs() throws {
    openChat("The list of returns, ", scene: "talks")
    let message = { (n: Int) in self.text("Message \(n) of the agent") }
    appears(message(6), 60)
    // What stands under the last message: with large letters a message itself is gone in a second.
    isOverTheField(element("chat-now"))
    field.tap()
    sleep(4)
    isOverTheField(element("chat-now"))
    XCTAssertFalse(message(6).exists && message(6).isHittable, "The list did not go on")
    try shot("chat-talks")

    // Up: from now on nothing moves, whatever comes below.
    up(0.45)
    up(0.45)
    let seen = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Message '")).allElementsBoundByIndex.filter(\.isHittable)
    let mine = try XCTUnwrap(seen.first)
    let (words, place) = (mine.label, mine.frame.minY)
    sleep(5)
    let same = text(words)
    XCTAssertTrue(same.exists, "\(words) is not there any more")
    XCTAssertEqual(same.frame.minY, place, accuracy: 1)
  }

  /** The file of this chat has 1 MB. The times are printed and not required: they are those of the machine. */
  func testALongChatBeginsAtItsEnd() throws {
    app.launchEnvironment["WORFY_MEASURE"] = "1"
    openChat("The list of returns, ", scene: "long")
    appears(element("measured"), 60)
    print("MEASURED \(element("measured").label)")
    let answers = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Answer number '"))
    appears(answers.firstMatch)
    try shot("chat-long")
    let load = app.buttons["Load earlier"]
    // A finger that throws the list: it is long. iOS calls the button hittable while it is still above the edge of the list: so on
    // to the very top. Without the check a tap would jump there by itself. With the largest letters the way has some three hundred of these:
    // there testTheBeginningIsReachedInOneJump is the one that looks.
    for _ in 0..<100 where !load.isHittable { app.swipeDown(velocity: .fast) }
    XCTAssertTrue(load.isHittable, "The beginning did not come")
    for _ in 0..<3 { app.swipeDown(velocity: .fast) }
    // The list comes to rest.
    sleep(3)
    let edge = element("chat-state").frame.maxY
    let first = try XCTUnwrap(answers.allElementsBoundByIndex.first(where: { $0.frame.minY > edge }))
    let (words, place) = (first.label, first.frame.minY)
    try shot("chat-long-beginning")
    load.tap()
    XCTAssertTrue(load.waitForNonExistence(timeout: 60))
    // What was read stands above; the lines the person looks at are where they were. The first of them has got a time over it.
    sleep(2)
    try shot("chat-earlier")
    XCTAssertEqual(text(words).frame.minY, place, accuracy: 25)
  }

  /** The list draws one line into the place of another that is out of sight. */
  func testATableBeginsAtItsLeftWhateverWasDoneToAnother() throws {
    openChat("The list of returns, ", scene: "long")
    let tables = app.descendants(matching: .any).matching(NSPredicate(format: "label == 'Table: Order, Now, With the filter'"))
    let answers = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Answer number '"))
    appears(answers.firstMatch)
    let bottom = field.frame.minY - 40
    /** The table on the page, and the words over it: which one it is. */
    func inSight() -> (table: XCUIElement, answer: String)? {
      guard let table = tables.allElementsBoundByIndex.first(where: { $0.frame.minY > 260 && $0.frame.maxY < bottom }) else { return nil }
      let top = table.frame.minY
      guard let answer = answers.allElementsBoundByIndex.filter({ $0.frame.minY < top }).max(by: { $0.frame.minY < $1.frame.minY }) else { return nil }
      return (table, answer.label)
    }
    var left: CGFloat?
    var seen = Set<String>()
    // Each one that comes is moved to the side: so whichever place the list draws the next one into, a finger was there.
    for _ in 0..<160 where seen.count < 10 {
      guard let next = inSight(), !seen.contains(next.answer) else { up(); continue }
      let place = next.table.frame.minX
      XCTAssertEqual(place, left ?? place, accuracy: 1, "The table of \(next.answer), after \(seen.count) others")
      left = place
      seen.insert(next.answer)
      next.table.swipeLeft()
      sleep(1)
      XCTAssertLessThan(try XCTUnwrap(inSight()).table.frame.minX, place - 20, "The table does not go to the side")
      if seen.count == 1 { try shot("chat-table-side") }
    }
    XCTAssertEqual(seen.count, 10, "Other tables did not come")
  }

  /** What the person pasted and a file in the answer have 5,000 lines each. */
  func testATextOfThousandsOfLinesIsReadToItsEnd() throws {
    openChat("The list of returns, ", scene: "lines")
    // VoiceOver reaches a link that stands in a cell.
    let link = app.links["The log"]
    appears(link)
    XCTAssertTrue(link.isHittable)
    let file = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Show the other 387,'")).firstMatch
    reachUp(file)
    try shot("chat-lines-code")
    file.tap()
    XCTAssertTrue(file.waitForNonExistence(timeout: 20))
    sleep(2)
    // The person reads on where they are.
    try shot("chat-lines-code-open")
    XCTAssertFalse(link.isHittable, "The list went to its end")
    // Down to the end of it: what a person says takes the list there. The file is there to its last line.
    write("Thanks")
    send.tap()
    appears(own("Thanks"))
    appears(text("I look at it now, and say here what I find."))
    let line = app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", "next(5000, 'a word at the end of a line that is long')")).firstMatch
    reachUp(line)
    try shot("chat-lines-code-end")
  }

  func testAPastedTextOfThousandsOfLinesIsReadToItsEnd() throws {
    openChat("The list of returns, ", scene: "lines")
    let rest = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Show the other 93,'")).firstMatch
    for _ in 0..<40 where !(rest.exists && rest.isHittable) { app.swipeDown(velocity: .fast) }
    try shot("chat-lines-own")
    rest.tap()
    XCTAssertTrue(rest.waitForNonExistence(timeout: 20))
    sleep(2)
    try shot("chat-lines-own-open")
  }

  /** The way of a person who hears the page: the button is reached in one jump, over rows that were never made. */
  func testTheBeginningIsReachedInOneJump() throws {
    openChat("The list of returns, ", scene: "long")
    let answers = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Answer number '"))
    appears(answers.firstMatch)
    app.buttons["Load earlier"].tap()
    sleep(4)
    try shot("chat-jump")
    let edge = element("chat-state").frame.maxY
    XCTAssertNotNil(answers.allElementsBoundByIndex.first(where: { $0.frame.minY > edge && $0.frame.minY < field.frame.minY }), "No answer is in sight")
  }
}
