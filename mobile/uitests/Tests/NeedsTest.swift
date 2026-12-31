import XCTest

/** The page of one thing that waits, and its answer (src/demo/needs.ts). The made-up computer takes an answer once: a second one would be told that it is answered. */
final class NeedsTest: DemoHands {
  private let always = "Always allow this command, for the rest of this Session"

  private let hidden = "Some of it is still hidden. Show all of it before you allow it."

  private func openNeed(_ scene: String, _ words: String) {
    open(scene)
    tap("returns-shop, ")
    appears(element("gist"))
    tap(words)
    appears(element("need-word"))
  }
  private func openLabel(_ scene: String) {
    openNeed(scene, "Print the return label, Permission, Bash: npm install")
    appears(element("need-code"))
  }

  private func option(_ words: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'option' AND label BEGINSWITH %@", words)).firstMatch }
  private func choose(_ words: String) {
    reach(option(words))
    option(words).tap()
  }
  private func write(_ words: String, into name: String) {
    let field = app.textViews[name]
    reach(field)
    field.tap()
    field.typeText(words)
  }
  private func replies(_ words: String) {
    let said = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", words), object: element("reply"))
    if XCTWaiter().wait(for: [said], timeout: 30) != .completed { XCTFail("It says \(element("reply").exists ? element("reply").label : "nothing") and not \(words)") }
    reach(element("reply"))
  }
  /** Down a page of many screens, which `reach` is too slow for; with the largest letters the long command has over forty. */
  private func hurry(to thing: XCUIElement) {
    for _ in 0..<60 where !(thing.exists && thing.isHittable) { app.swipeUp(velocity: .fast) }
    XCTAssertTrue(thing.isHittable, "The page does not come to it")
  }
  /** Nobody finds a button in four seconds that they have to scroll to. */
  private func undoIsInSight() {
    let seen = XCTNSPredicateExpectation(predicate: NSPredicate(format: "exists == true AND isHittable == true"), object: app.buttons["Undo"])
    if XCTWaiter().wait(for: [seen], timeout: 20) != .completed { XCTFail("Undo is not in sight") }
    XCTAssertLessThan(app.buttons["Undo"].frame.maxY, app.frame.maxY)
  }
  /** What can be pressed on the page, without the way back and the one to the chat. */
  private var answers: [String] {
    app.scrollViews.firstMatch.buttons.allElementsBoundByIndex.map(\.label).filter { !$0.hasPrefix("Open the chat") }
  }

  func testAPermissionHasItsCommandWholeAndItsOwnButtons() throws {
    openLabel("asks")
    XCTAssertEqual(element("need-title").label, "Run this command?")
    XCTAssertEqual(element("need-code").label, "npm install label-printer@4")
    appears(app.buttons["Allow"])
    XCTAssertEqual(answers, ["Allow", always, "Deny"])
    try shot("permission")
    reach(app.buttons["Deny"])
    try shot("permission-end")
    press(always)
    replies("Sending: Always allow this command")
    replies("You answered: Always allow this command")
    try shot("permission-sent")
    XCTAssertEqual(answers, [])

    // The second request of the same chat is another page, and still waits.
    openNeed("asks", "Print the return label, Permission, Bash: cat")
    appears(element("need-code"))
    try shot("long")
    let more = row("Show the other ")
    hurry(to: more)
    try shot("long-more")
    // What is hidden is said, and nobody allows it: only a refusal can be pressed.
    hurry(to: app.buttons["Deny"])
    XCTAssertEqual(element("need-hidden").label, hidden)
    XCTAssertFalse(app.buttons["Allow"].isEnabled)
    XCTAssertFalse(app.buttons[always].isEnabled)
    XCTAssertTrue(app.buttons["Deny"].isEnabled)
    try shot("long-hidden")
    for _ in 0..<12 where !(more.exists && more.isHittable) { app.swipeDown() }
    more.tap()
    let last = app.staticTexts.matching(NSPredicate(format: "label ENDSWITH %@", "npm run labels -- --from labels/table.csv --delete-old")).firstMatch
    appears(last)
    hurry(to: app.buttons["Deny"])
    XCTAssertFalse(element("need-hidden").exists)
    XCTAssertTrue(app.buttons["Allow"].isEnabled)
    XCTAssertTrue(app.buttons[always].isEnabled)
    try shot("long-end")
    press("Deny")
    replies("You answered: Deny")
  }

  func testAChangeOfManyFilesNamesEachUnderAShortTitle() throws {
    openNeed("asks", "The shelves have new numbers, Permission, Codex wants to change files")
    appears(element("need-code"))
    XCTAssertEqual(element("need-title").label, "Codex wants to change files")
    XCTAssertTrue(element("need-code").label.hasPrefix("labels/shelf-01/small.csv\nlabels/shelf-01/middle.csv"))
    XCTAssertEqual(element("need-note").label, "Deletes: labels/shelf-14/small.csv, labels/shelf-14/middle.csv, labels/shelf-14/large.csv")
    try shot("change")
    hurry(to: app.buttons["Decline and stop the turn"])
    XCTAssertEqual(answers, ["Accept", "Accept for this Session, for the rest of this Session", "Decline", "Decline and stop the turn"])
    XCTAssertTrue(app.buttons["Accept"].isEnabled)
    try shot("change-end")
  }

  func testAChatThatEndedWhileItsPageIsOpenSaysSo() throws {
    openLabel("closed")
    replies("This chat is closed")
    XCTAssertEqual(answers, [])
    XCTAssertFalse(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "live-label")).firstMatch.exists)
    try shot("closed")
  }

  func testUndoTakesAnAnswerBackAndLeavingTheAppSendsItOnce() throws {
    openLabel("held")
    press("Allow")
    undoIsInSight()
    replies("Sending: Allow")
    try shot("undo")
    press("Undo")
    appears(app.buttons["Allow"])
    XCTAssertEqual(answers, ["Allow", always, "Deny"])

    // Held for ten minutes here: it can only have gone because the app was left.
    press("Deny")
    replies("Sending: Deny")
    app.navigationBars.buttons.firstMatch.tap()
    reach(row("Print the return label, Sending, Bash: npm install"))
    try shot("project-sending")
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 20) || app.state == .runningBackgroundSuspended)
    app.activate()
    // The list has it no more, or says so until then.
    XCTAssertTrue(row("Print the return label, Sending, Bash: npm install").waitForNonExistence(timeout: 20))
    XCTAssertTrue(row("Print the return label, Answered, Bash: npm install").waitForNonExistence(timeout: 20))
    XCTAssertFalse(row("Print the return label, Already answered").exists)
    XCTAssertTrue(row("Print the return label, Permission, Bash: cat").exists)

    // The same with the page in front: it says how it ended.
    openNeed("held", "Words of the refund mail, Question, ")
    choose("The short one")
    undoIsInSight()
    try shot("question-undo")
    replies("Sending: The short one")
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 20) || app.state == .runningBackgroundSuspended)
    app.activate()
    replies("You answered: The short one")
  }

  func testAQuestionIsAnsweredWithAnOptionOrInOwnWords() throws {
    openNeed("asks", "Words of the refund mail, Question, ")
    reach(option("The one with the day, It names the day"))
    try shot("question")
    reach(app.buttons["Decline, The agent goes on without an answer"])
    try shot("question-end")
    XCTAssertFalse(app.buttons["Send"].isEnabled)
    write("Neither: ask the shop", into: "own-1")
    try shot("question-own")
    press("Send")
    replies("You answered: Neither: ask the shop")
    try shot("question-sent")

    openNeed("asks", "Words of the refund mail, Question, ")
    press("Decline, The agent goes on without an answer")
    replies("You answered: Decline")
  }

  func testSeveralQuestionsAreSentTogether() throws {
    openNeed("asks", "A return is undone by the customer, Question, ")
    choose("For 14 days")
    try shot("questions")
    choose("The customer")
    choose("The shop")
    choose("The warehouse, It stops the parcel")
    // Pressed again, it is not chosen any more.
    choose("The shop")
    write("the driver", into: "own-2")
    try shot("questions-own")
    press("Send")
    replies("You answered: Limit: For 14 days; Mail: The customer, The warehouse, the driver")
  }

  func testAPhoneThatMayOnlyReadSeesWhatWaitsAndHasNoButtons() throws {
    openLabel("read")
    appears(text("Read only. Full access is set on Studio Mac"))
    XCTAssertEqual(answers, [])
    try shot("permission-read")
    openNeed("read", "Words of the refund mail, Question, ")
    appears(text("The one with the day"))
    XCTAssertEqual(answers, [])
    XCTAssertFalse(element("own-1").exists)
    try shot("question-read")
  }

  func testAnAnswerThatDidNotCountSaysWhy() throws {
    openLabel("taken")
    press("Allow")
    replies("Already answered")
    try shot("taken")
    openLabel("broken")
    press("Allow")
    replies("Your answer: Allow")
    appears(text("The connection was lost while your answer was on its way."))
    XCTAssertEqual(answers, [])
    try shot("broken")
    openLabel("refuses")
    press("Allow")
    appears(element("need-problem"))
    XCTAssertEqual(element("need-problem").label, "Not sent: worfy closes and takes no answers")
    XCTAssertEqual(answers, ["Allow", always, "Deny"])
    reach(app.buttons["Deny"])
    try shot("refused")
  }

  func testWhatIsNotAnsweredHereSaysWhere() throws {
    openNeed("asks", "The basket keeps its goods, Permission, ")
    replies("Already answered")
    try shot("over")
    openNeed("asks", "The form takes a photo, Permission, Signs the build")
    appears(element("on-the-computer-title"))
    XCTAssertEqual(answers, [])
    try shot("unknown")
    openNeed("asks", "The list of returns, Permission, Profile change proposed")
    XCTAssertEqual(element("need-proposed").label, "\"npm test -- --run\"")
    XCTAssertEqual(answers, ["Accept", "Decline"])
    try shot("proposal")
    // A poll has no request: it is answered in its chat.
    open("asks")
    tap("returns-shop, ")
    appears(element("orchestrator-asks"))
    element("orchestrator-asks").tap()
    appears(element("need-text"))
    appears(element("open-chat"))
    XCTAssertFalse(element("on-the-computer-title").exists)
    try shot("poll")
    openNeed("away", "Print the return label, Permission, ")
    appears(element("old-list"))
    XCTAssertEqual(answers, [])
    try shot("permission-away")
  }
}
