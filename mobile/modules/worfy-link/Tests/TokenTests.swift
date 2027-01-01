import Foundation
import XCTest
@testable import WorfyLink

/** iOS may tell the device token, tell why there is none, or say nothing at all, as an iPhone did on 2026-12-31. */
@MainActor final class TokenTests: XCTestCase {
  private struct Refused: LocalizedError { let errorDescription: String? = "no entitlement" }
  private var registered = 0

  /** What `ask` came to, in words, for as many as ask at once. */
  private func ask(_ token: DeviceToken, times: Int = 1) -> [Task<String, Never>] {
    // Without it a limit that does not work would stop the whole run instead of failing one test.
    let end = Task {
      try await Task.sleep(for: .seconds(20))
      token.told(.failure(LinkError("the test has waited too long")))
    }
    addTeardownBlock { end.cancel() }
    return (0..<times).map { _ in Task { do { return try await token.ask { self.registered += 1 }.hex } catch { return error.localizedDescription } } }
  }
  private func words(_ all: [Task<String, Never>]) async -> [String] {
    var words: [String] = []
    for one in all { words.append(await one.value) }
    return words
  }
  private func asked(_ times: Int) async { while registered < times { await Task.yield() } }

  func testEverybodyWhoWaitsGetsTheTokenOrTheReason() async {
    let token = DeviceToken(within: .seconds(60))
    let first = ask(token, times: 2)
    await asked(2)
    token.told(.success(Data([0xab, 0x01])))
    let got = await words(first)
    XCTAssertEqual(got, ["ab01", "ab01"])
    let second = ask(token)
    await asked(3)
    token.told(.failure(Refused()))
    let refused = await words(second)
    XCTAssertEqual(refused, ["no entitlement"])
  }

  func testSilenceEndsForEverybodyAndALateAnswerHarmsNothing() async {
    let token = DeviceToken(within: .seconds(1))
    let started = Date()
    let silent = await words(ask(token, times: 2))
    XCTAssertGreaterThanOrEqual(Date().timeIntervalSince(started), 0.99)
    XCTAssertEqual(Set(silent).count, 1)
    XCTAssertTrue(silent[0].hasPrefix("iOS gave no device token within 1 seconds"), silent[0])
    XCTAssertTrue(silent[0].contains("until notifications are allowed"), silent[0])
    token.told(.success(Data([1])))
    token.told(.failure(Refused()))
    // It is not taken for the answer to the next question either.
    let next = ask(token)
    await asked(3)
    token.told(.success(Data([2])))
    let got = await words(next)
    XCTAssertEqual(got, ["02"])
    // And a second silence ends like the first.
    let again = await words(ask(token))
    XCTAssertEqual(again, [silent[0]])
  }

  /** The second question is met with silence, so it has the whole limit of its own. A slow computer only makes the wait longer. */
  func testTheTimeOfOneQuestionDoesNotEndTheNext() async throws {
    let token = DeviceToken(within: .seconds(1))
    let first = ask(token)
    await asked(1)
    try await Task.sleep(for: .milliseconds(500))
    token.told(.success(Data([1])))
    _ = await words(first)
    let started = Date()
    let silent = await words(ask(token))
    XCTAssertGreaterThanOrEqual(Date().timeIntervalSince(started), 0.99)
    XCTAssertTrue(silent[0].hasPrefix("iOS gave no device token within 1 seconds"), silent[0])
  }

  func testTheLimitIsOneAPersonCanWaitFor() { XCTAssertEqual(DeviceToken.limit, .seconds(20)) }
}

/** The file that scripts/push-check.mjs reads. */
@MainActor final class PushCheckTests: XCTestCase {
  private var folder = URL(fileURLWithPath: "/nowhere")
  private var file: URL { folder.appendingPathComponent("push-check.json") }
  private let asked = ["WORFY_PUSH_CHECK": "1"]

  override func setUp() async throws {
    folder = FileManager.default.temporaryDirectory.appendingPathComponent("worfy-push-check-test-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }
  override func tearDown() async throws { try? FileManager.default.removeItem(at: folder) }
  private func told() -> [String: String]? { (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode([String: String].self, from: $0) } }

  func testTheKeyIsThereBeforeIOSHasSaidAnythingOfTheToken() async {
    let token = DeviceToken(within: .seconds(60))
    var waits = false
    let done = PushCheck.start(asked, in: folder, key: { "the-key" }) { try await token.ask { waits = true }.hex }
    while !waits { await Task.yield() }
    XCTAssertEqual(told(), ["key": "the-key"])
    token.told(.success(Data([0xab])))
    await done?.value
    XCTAssertEqual(told(), ["key": "the-key", "device": "ab"])
  }

  func testItSaysWhatIsMissingAndWhy() async {
    await PushCheck.start(asked, in: folder, key: { throw PushKey.Unread(status: -34018) }) { throw LinkError("no token") }?.value
    XCTAssertEqual(told(), ["error": "Unread(status: -34018)", "noDevice": "no token"])
  }

  func testAStartWithoutTheVariableTakesTheFileAwayAndAsksNobody() async {
    await PushCheck.start(asked, in: folder, key: { "the-key" }) { "ab" }?.value
    XCTAssertNotNil(told())
    for environment in [[:], ["WORFY_PUSH_CHECK": "0"]] {
      XCTAssertNil(PushCheck.start(environment, in: folder, key: { XCTFail("asked for the key"); return "" }) { "" })
      XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }
  }

  func testAFileThatCannotBeWrittenIsSaidWithoutTheKey() async throws {
    try FileManager.default.removeItem(at: folder)
    var said: [String] = []
    await PushCheck.start(asked, in: folder, key: { "the-key" }, log: { said.append($0) }) { "ab" }?.value
    XCTAssertEqual(said.count, 2)
    XCTAssertTrue(said.allSatisfy { $0.hasPrefix("The file for push-check cannot be written: ") && !$0.contains("the-key") }, "\(said)")
  }
}
