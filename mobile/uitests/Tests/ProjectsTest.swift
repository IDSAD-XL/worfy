import XCTest

/** The Projects, the page of one, and what can be done with its Autopilot (src/demo/home.ts). */
final class ProjectsTest: DemoHands {
  private func openReturns(_ scene: String) {
    open(scene)
    tap("returns-shop, ")
    appears(element("gist"))
  }

  /** The two lines of the run: one thing for VoiceOver. */
  private func strip(_ words: String) -> XCUIElement { app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'run' AND label BEGINSWITH %@", words)).firstMatch }

  func testTheProjectsOfAllComputersAreOneList() throws {
    open("both")
    appears(row("returns-shop, Waits for you, 5 wait for you, Autopilot, Wave 4 of 6"))
    appears(row("lantern, Works, 1 chat works"))
    try shot("projects")
    reach(row("tide-table, Nothing runs, paused, Last: Three ways to show a spring tide"))
    reach(row("paper-boat, Nothing runs"))
    try shot("projects-end")

    open("both")
    let search = app.textFields["search"]
    appears(search)
    search.tap()
    search.typeText("refund")
    appears(row("Words of the refund mail, Question, "))
    XCTAssertFalse(row("lantern, ").exists)
    try shot("search")
    search.typeText("zz")
    appears(element("empty"))
    XCTAssertEqual(element("empty").label, "No Project and no open chat has \u{201C}refundzz\u{201D} in its name.")
    app.buttons["Clear"].tap()
    appears(row("lantern, Works"))
  }

  func testAComputerThatIsNotThereKeepsItsProjects() throws {
    open("away")
    appears(row("Studio Mac is not reachable, last seen "))
    appears(app.buttons["Try again"])
    appears(row("returns-shop, Studio Mac is not connected"))
    try shot("projects-away")
    tap("returns-shop, ")
    appears(text("Studio Mac is not reachable, last seen "))
    // What this phone may do there it hears only with the connection.
    XCTAssertFalse(app.buttons["Stop"].exists)
    try shot("project-away")

    open("off")
    appears(row("Access is off. On Studio Mac: Settings \u{2192} Machines"))
    XCTAssertTrue(row("returns-shop, ").waitForNonExistence(timeout: 20))
    try shot("projects-off")
    open("empty")
    appears(element("empty"))
    XCTAssertEqual(element("empty").label, "No Projects on Studio Mac yet. Add one there: in worfy press Add project.")
    try shot("projects-empty")
    open("old")
    appears(row("worfy on Studio Mac is older than this app. Update it to see its Projects here"))
    try shot("projects-old")
  }

  func testAProjectLeadsToItsChatsAndToWhatWaits() throws {
    openReturns("1")
    appears(element("orchestrator"))
    appears(element("orchestrator-asks"))
    try shot("project")
    reach(row("Print the return label, Permission, Bash: npm install label-printer@4"))
    reach(row("The list of returns, 2 background tasks, Reading how the orders are sorted"))
    try shot("project-chats")
    reach(row("The basket keeps its goods, "))
    try shot("project-earlier")

    openReturns("1")
    tap("Print the return label, ")
    appears(element("need-text"))
    XCTAssertEqual(element("need-text").label, "Bash: npm install label-printer@4")
    appears(element("on-the-computer-title"))
    try shot("need")
    element("open-chat").tap()
    appears(app.navigationBars["Print the return label"])
    appears(element("on-the-computer-title"))
    try shot("chat")
    element("chat-need").tap()
    appears(element("need-text"))
  }

  func testStopAsksASecondTime() throws {
    openReturns("1")
    press("Stop")
    appears(element("autopilot-words"))
    try shot("stop")
    confirm("Keep it running")
    appears(strip("Autopilot runs \u{201C}returns\u{201D}"))
    press("Stop")
    confirm("When the Tickets in work are ready")
    appears(strip("Autopilot stops, When the Tickets in work are ready"))
    press("Stop now")
    appears(element("autopilot-words"))
    try shot("stop-now")
    confirm("Let them end")

    openReturns("1")
    press("Stop")
    confirm("Stop now")
    appears(strip("You stopped Autopilot"))
    try shot("stopped")
    press("Start again")
    appears(element("autopilot-words"))
    try shot("start")
    confirm("Start again")
    appears(strip("Autopilot runs \u{201C}returns\u{201D}"))

    // No Ticket is in work yet, so there is nothing to choose.
    openReturns("waits")
    appears(strip("Autopilot waits"))
    press("Stop")
    appears(element("autopilot-words"))
    XCTAssertFalse(app.buttons["Stop now"].exists)
    try shot("stop-waits")
    confirm("Stop")
    appears(strip("You stopped Autopilot"))
  }

  func testAListThatIsNotTheNewestSaysWhyAndIsNotPressed() throws {
    openReturns("unread")
    appears(text("Studio Mac could not read its Projects: its disk does not answer. This list is from "))
    appears(app.buttons["Stop"])
    XCTAssertFalse(app.buttons["Stop"].isEnabled)
    try shot("project-unread")
    reach(text("The earlier chats could not be read: its disk does not answer"))
    reach(app.buttons["Try again"])
    try shot("project-unread-end")
    press("Try again")
    reach(row("The basket keeps its goods, "))
    // The made-up computer has a list again too.
    XCTAssertTrue(element("old-list").waitForNonExistence(timeout: 20))
    XCTAssertTrue(app.buttons["Try again"].waitForNonExistence(timeout: 20))
    openReturns("1")
    appears(app.buttons["Stop"])
    XCTAssertTrue(app.buttons["Stop"].isEnabled)
  }

  func testWhatDidNotWorkIsSaid() throws {
    openReturns("stuck")
    press("Discard")
    confirm("Discard")
    appears(element("autopilot-problem"))
    XCTAssertEqual(element("autopilot-problem").label, "Autopilot did not discard the run: the disk is full")
    try shot("stuck")

    openReturns("elsewhere")
    press("Start again")
    confirm("Start again")
    appears(element("autopilot-problem"))
    XCTAssertEqual(element("autopilot-problem").label, "Autopilot is already running Epic returns of this repository on Attic PC")
    try shot("elsewhere")

    openReturns("lost")
    press("Stop")
    confirm("When the Tickets in work are ready")
    appears(element("autopilot-problem"))
    XCTAssertEqual(element("autopilot-problem").label, "Studio Mac did not say whether it was done. Once it is connected, this page shows how the run is")
    try shot("lost")
  }

  func testARunThatWasCutOffIsResumedOrDiscarded() throws {
    openReturns("cut")
    appears(strip("Autopilot was cut off by a restart"))
    try shot("cut")
    press("Discard")
    appears(element("autopilot-words"))
    try shot("discard")
    confirm("Cancel")
    press("Resume")
    confirm("Resume")
    appears(strip("Autopilot runs \u{201C}returns\u{201D}"))

    openReturns("cut")
    press("Discard")
    confirm("Discard")
    XCTAssertTrue(strip("Autopilot was cut off by a restart").waitForNonExistence(timeout: 20))
    XCTAssertFalse(app.buttons["Resume"].exists)
  }

  func testAPhoneThatMayOnlyReadHasNoButtons() throws {
    openReturns("read")
    appears(text("Read only. Full access is set on Studio Mac"))
    appears(strip("Autopilot runs \u{201C}returns\u{201D}"))
    for title in ["Stop", "Stop now", "Start again", "Resume", "Discard"] { XCTAssertFalse(app.buttons[title].exists, title) }
    try shot("project-read")
  }
}
