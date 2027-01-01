import XCTest

/**
 * The tab Overview: everything that waits on all computers, one after another (src/demo/tickets.ts). The oldest stands first: the shelf
 * (30 hours), the parcels from abroad, the mail, the boats of the other computer, the printer, the permission; the colour is sent.
 */
final class OverviewTest: NeedsHands {
  private func openNeed(_ scene: String, _ words: String) {
    open(scene, staying: true)
    tap(words)
    appears(element("need-word"))
  }
  private func title(_ words: String) { appears(app.navigationBars[words]) }
  private func note(_ words: String) {
    appears(element("reply-note"))
    XCTAssertEqual(element("reply-note").label, words)
  }
  /** Next in the bar: also before an answer. */
  private func skip() {
    let next = app.navigationBars.buttons["Next"]
    appears(next)
    next.tap()
  }

  func testTheFirstAnswerIsTwoPressesFromTheStart() throws {
    open("queue", staying: true)
    let first = row("A place for the parcels, Question, returns-shop on Studio Mac")
    appears(first)
    try shot("overview")
    // One.
    first.tap()
    let door = option("The shelf at the door")
    appears(door)
    title("1 of 6")
    // Whole: the list has only its first 300 letters.
    XCTAssertTrue(element("need-title").label.hasSuffix("Say which shelf, and whether the driver gets a key."))
    // With the largest letters it is under the edge: then the person scrolls.
    reach(door)
    try shot("ticket")
    // Two.
    door.tap()
    replies("Sending: The shelf at the door")
    reach(app.buttons["Undo"])
    try shot("ticket-undo")
    replies("You answered: The shelf at the door")
    note("The Orchestrator records it in the Ticket.")
    // The page stays until the person goes on.
    title("returns-shop")
    try shot("ticket-sent")
    press("Next, 5 more wait")
    title("1 of 5")
    XCTAssertEqual(element("need-title").label, "Do we take returns from abroad?")
  }

  func testOneAfterAnotherOverTwoComputers() throws {
    open("queue", staying: true)
    appears(element("tab-overview"))
    let number = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == %@", "Overview, 8 wait for you"), object: element("tab-overview"))
    if XCTWaiter().wait(for: [number], timeout: 20) != .completed { XCTFail("The tab says \(element("tab-overview").label)") }
    let order = ["A place for the parcels, Question, returns-shop on Studio Mac", "Parcels from abroad, Sent, not recorded yet, returns-shop on Studio Mac", "Who writes to the customer, Question, returns-shop on Studio Mac", "Folded by hand, Question, paper-boat on Attic PC", "The label printer is plugged in, Your step, returns-shop on Studio Mac", "Print the return label, Permission, returns-shop on Studio Mac", "The colour of the button, Sent, returns-shop on Studio Mac"]
    for words in order { reach(row(words)) }
    let tops = order.filter { row($0).exists }.map { row($0).frame.minY }
    XCTAssertEqual(tops, tops.sorted())
    reach(row("returns-shop on Studio Mac, 2 to review"))
    reach(row("returns-shop on Studio Mac, 1 to accept"))
    try shot("overview-end")

    openNeed("queue", "Folded by hand, ")
    title("4 of 6")
    appears(option("The club"))
    XCTAssertTrue(element("need-word").label.hasPrefix("Question, paper-boat on Attic PC, "))
    skip()
    title("5 of 6")
    XCTAssertTrue(element("need-word").label.hasPrefix("Your step, returns-shop on Studio Mac, "))
    XCTAssertEqual(element("need-title").label, "Plug the printer into the computer at the counter and print the test page.")
    skip()
    title("6 of 6")
    appears(element("need-code"))
    skip()
    // Round to the first one.
    title("1 of 6")
  }

  func testATicketInEachOfItsForms() throws {
    openNeed("queue", "The label printer is plugged in, ")
    appears(app.buttons["Done, The Orchestrator records it"])
    try shot("step")
    press("Done, The Orchestrator records it")
    replies("You answered: Done")

    openNeed("queue", "Who writes to the customer, ")
    appears(element("need-label"))
    XCTAssertEqual(element("need-title").label, "It is not said who writes the mail about a late refund, the shop or the bank.")
    XCTAssertFalse(app.buttons["Send"].isEnabled)
    write("The shop writes it", into: "own-1")
    try shot("legacy")
    press("Send")
    replies("You answered: The shop writes it")

    openNeed("queue", "Parcels from abroad, ")
    appears(element("need-not-recorded"))
    XCTAssertFalse(option("Yes").exists)
    try shot("not-recorded")
    press("Send again")
    choose("Yes")
    // "You answered: Yes" stands only until the list of the computer has the new answer, less than a second here.
    replies("Sent")

    openNeed("queue", "The colour of the button, ")
    replies("Sent")
    XCTAssertEqual(answers, [])
    try shot("sent")
  }

  func testOneThatIsAnsweredElsewhereSaysSoAndLeadsOn() throws {
    // It is answered at the computer once this page has read it.
    openNeed("vanishes", "A place for the parcels, ")
    replies("Already answered")
    XCTAssertEqual(answers, [])
    title("returns-shop")
    // What it was is still there, as the page read it.
    XCTAssertTrue(element("need-title").label.hasSuffix("Say which shelf, and whether the driver gets a key."))
    try shot("gone")
    press("Next, 4 more wait")
    title("1 of 4")
    XCTAssertEqual(element("need-title").label, "Do we take returns from abroad?")
  }

  func testTheMessageAndItsMarkCanPart() throws {
    openNeed("markless", "A place for the parcels, ")
    choose("The shelf at the door")
    replies("You answered: The shelf at the door")
    note("The answer went to the Orchestrator, but Studio Mac did not keep that it is sent: its disk is full. It stays in the list until the Orchestrator has recorded it, and the phone does not send it twice.")
    XCTAssertEqual(answers, [])
    reach(element("reply-note"))
    try shot("markless")

    openNeed("dropped", "A place for the parcels, ")
    choose("The shelf at the door")
    replies("Your answer: The shelf at the door")
    XCTAssertTrue(element("reply-note").label.hasSuffix("does not send it twice. The chat of the Orchestrator shows it."))
    XCTAssertEqual(answers, ["Answer again, When you have seen that it did not arrive"])
    reach(app.buttons["Answer again, When you have seen that it did not arrive"])
    try shot("dropped")
  }

  func testWhatStandsStillGoesOnWithOnePress() throws {
    let still: [(row: String, press: String, said: String)] = [
      ("returns, Stopped", "Resume, It goes on where it was", "Resume"),
      ("prices, Stopped", "Dismiss, It stays stopped, and leaves the list", "Dismiss"),
      ("The basket keeps its goods, Stopped", "Continue, It goes on where it was", "Continue"),
      ("A return is undone, Stopped", "Checked, include", "Checked, include"),
    ]
    for one in still {
      openNeed("still", one.row)
      appears(element("need-title"))
      reach(app.buttons[one.press])
      try shot("still-\(one.said)")
      press(one.press)
      replies("Done: \(one.said)")
      XCTAssertEqual(answers, [])
    }
    try shot("still-done")
    openNeed("still", "The form takes a photo, Stopped")
    write("Try it once more", into: "own-1")
    try shot("still-message")
    press("Send")
    replies("Done: Try it once more")
    // These two are not for a phone to answer.
    openNeed("still", "Every night at two, Stopped")
    XCTAssertEqual(element("need-title").label, "Every night at two")
    try shot("schedule")
    appears(element("on-the-computer-title"))
    XCTAssertEqual(answers, [])
    openNeed("still", "The list of returns, Question")
    appears(element("open-chat"))
    XCTAssertFalse(element("on-the-computer-title").exists)
  }

  func testAListWithoutItsAsksSaysThatItDoesNotKnow() throws {
    // Soon after this page has read the Ticket the list comes without the Asks, and later with them.
    openNeed("late", "A place for the parcels, ")
    says("Not in the list now")
    note("The list of Studio Mac does not have it now, and does not say whether it still waits.")
    XCTAssertEqual(answers, [])
    try shot("unsure")
    // Nothing was answered, so it can be answered now.
    choose("The shelf at the door")
    replies("You answered: The shelf at the door")
  }

  func testWhatIsOnTheComputerIsNotNothing() throws {
    open("there", staying: true)
    appears(element("empty"))
    XCTAssertEqual(element("empty").label, "Nothing to answer here. What waits is on the computer.")
    XCTAssertEqual(element("tab-overview").label, "Overview, 2 wait for you")
    appears(row("returns-shop, 3 to review, Open on the computer"))
    appears(text("The number on the tab counts all pull requests of a Project as one"))
    try shot("there")

    openNeed("strange", "The budget of returns, ")
    XCTAssertEqual(element("tab-overview").exists, false)
    XCTAssertEqual(element("need-title").label, "The budget of returns")
    appears(element("on-the-computer-title"))
    XCTAssertEqual(answers, [])
    try shot("strange")
  }

  func testNothingIsPressedByAnOldListOrWithReadOnly() throws {
    open("queue-away", staying: true)
    appears(row("Attic PC is not reachable, last seen "))
    appears(row("Folded by hand, Question, paper-boat, Attic PC is not connected"))
    XCTAssertEqual(element("tab-overview").label, "Overview, 8 wait for you")
    try shot("overview-away")
    tap("Folded by hand, ")
    appears(element("old-list"))
    XCTAssertEqual(answers, [])
    try shot("ticket-away")

    openNeed("queue-read", "A place for the parcels, ")
    appears(element("need-option"))
    appears(element("need-note-access"))
    XCTAssertEqual(answers, [])
    XCTAssertFalse(app.textViews["own-1"].exists)
    try shot("ticket-read")

    open("empty", staying: true)
    appears(element("empty"))
    XCTAssertEqual(element("empty").label, "Nothing waits for you.")
    XCTAssertEqual(element("tab-overview").label, "Overview")
    try shot("overview-empty")
  }
}
