import XCTest

/** A round of questions in its chat (the scene `polls` of src/demo/chats.ts). */
final class PollTest: NeedsHands {
  /** To the chat as a person gets there: from what waits. */
  private func openRound(_ chat: String, scene: String = "polls") {
    open(scene)
    tap("returns-shop, ")
    tap(chat)
    reach(element("open-chat"))
    element("open-chat").tap()
    appears(element("chat-title"))
  }

  private func polls(_ words: String) {
    let said = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", words), object: element("poll"))
    if XCTWaiter().wait(for: [said], timeout: 30) != .completed { XCTFail("The round says \(element("poll").exists ? element("poll").label : "nothing") and not \(words)") }
  }
  /** The words of the button that sends say how many of the questions have an answer. */
  private func sends(_ count: String) -> XCUIElement { app.buttons["Send answers, \(count) answered"] }

  private func isChosen(_ words: String, _ on: Bool = true) {
    let chosen = XCTNSPredicateExpectation(predicate: NSPredicate { [self] _, _ in option(words).exists && (option(words).value as? String == "checkbox, checked" || option(words).isSelected || (option(words).value as? String)?.hasPrefix("1") == true) == on }, object: nil)
    if XCTWaiter().wait(for: [chosen], timeout: 20) != .completed { XCTFail("\(words): \(option(words).value ?? "no value"), selected \(option(words).isSelected)") }
  }

  func testARoundIsFilledInLeftAndSent() throws {
    openRound("The page of the refund, ")
    polls("5 questions wait for you")
    // The page opened at the round and not at its end.
    XCTAssertTrue(element("poll").isHittable)
    try shot("poll-round")
    XCTAssertFalse(sends("0 of 5").isEnabled)
    choose("c, The buyer chooses")
    isChosen("c, The buyer chooses")
    write("Only when it takes longer than a day", into: "poll-own-2")
    // The field is between the head of the page and the keyboard.
    let field = app.textViews["poll-own-2"]
    XCTAssertGreaterThan(field.frame.minY, element("chat-title").frame.maxY)
    XCTAssertLessThanOrEqual(field.frame.maxY, app.textViews["message"].frame.minY)
    try shot("poll-own-words")

    // What is filled in outlives the page.
    app.navigationBars.buttons.firstMatch.tap()
    appears(element("open-chat"))
    element("open-chat").tap()
    polls("5 questions wait for you")
    isChosen("c, The buyer chooses")
    reach(field)
    XCTAssertEqual(field.value as? String, "Only when it takes longer than a day")
    reach(sends("2 of 5"))
    try shot("poll-filled-in")
    press("Yes to all advice, Where there is no answer yet")
    appears(sends("5 of 5"))
    sends("5 of 5").tap()
    polls("Answered")
    appears(text("Thank you. I write it down and go on."))
    XCTAssertFalse(element("chat-need").exists)
    try shot("poll-answered")
  }

  func testOneAnsweredAtTheComputerMeanwhileGetsNothing() throws {
    openRound("The label at home, ")
    polls("2 questions wait for you")
    choose("a, A6")
    reach(sends("1 of 2"))
    sends("1 of 2").tap()
    polls("Already answered")
    appears(app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'poll-answer' AND label == 'The paper: A5'")).firstMatch)
    appears(app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'poll-unsent' AND label == 'The paper: A6'")).firstMatch)
    try shot("poll-already")
  }

  func testARoundFurtherUpIsFoundByItself() throws {
    openRound("The export at night, ")
    polls("1 question waits for you")
    let seen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: element("poll"))
    XCTAssertEqual(XCTWaiter().wait(for: [seen], timeout: 30), .completed)
    try shot("poll-far")
  }

  func testAPersonWhoOnlyReadsSeesTheQuestions() throws {
    openRound("The page of the refund, ", scene: "polls-read")
    polls("5 questions wait for you")
    appears(element("poll-option"))
    XCTAssertFalse(element("option").exists)
    XCTAssertFalse(app.textViews["poll-own-1"].exists)
    try shot("poll-read-only")
    reach(element("poll-why"))
    XCTAssertEqual(element("poll-why").label, "Read only. Full access is set on Studio Mac")
  }
}
