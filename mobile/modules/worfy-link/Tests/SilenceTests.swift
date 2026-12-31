import CryptoKit
import Foundation
import Network
import XCTest
@testable import WorfyLink

/** A computer that does what a test tells it: it takes the connection, and `answer` says what it sends back for a frame, nil for nothing. */
private final class Stand: @unchecked Sendable {
  private let listener: NWListener
  private let queue = DispatchQueue(label: "stand")
  private let answer: @Sendable ([String: Any]) -> String?
  private var open: [NWConnection] = []
  private var ends: [String] = []
  /** How many pings it still answers; nil for all of them. */
  private var pongs: Int?

  init(pongs: Int? = nil, answer: @escaping @Sendable ([String: Any]) -> String? = { _ in nil }) throws {
    self.answer = answer
    self.pongs = pongs
    let tls = NWProtocolTLS.Options()
    sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
    sec_protocol_options_set_local_identity(tls.securityProtocolOptions, try PhoneIdentity.fresh(id: "stand").identity())
    let web = NWProtocolWebSocket.Options()
    web.autoReplyPing = pongs == nil
    let parameters = NWParameters(tls: tls)
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: .any)
    parameters.defaultProtocolStack.applicationProtocols.insert(web, at: 0)
    listener = try NWListener(using: parameters)
  }

  func start() async throws -> Address {
    listener.newConnectionHandler = { [weak self] connection in
      guard let self else { return }
      open.append(connection)
      connection.start(queue: queue)
      read(connection)
    }
    listener.start(queue: queue)
    try await until("the stand listens") { (self.listener.port?.rawValue ?? 0) > 0 }
    return try XCTUnwrap(Address("127.0.0.1:\(listener.port?.rawValue ?? 0)"))
  }

  /** How each connection ended: the code of its close frame, or "broken" without one. */
  var ended: [String] { queue.sync { ends } }

  var pongsLeft: Int? { queue.sync { pongs } }

  func stop() {
    listener.cancel()
    queue.sync { open.forEach { $0.forceCancel() } }
  }

  private func read(_ connection: NWConnection) {
    connection.receiveMessage { [weak self] data, context, _, error in
      guard let self else { return }
      let metadata = context?.protocolMetadata(definition: NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata
      if let metadata, metadata.opcode == .close { return ends.append("\(metadata.closeCode)") }
      if error != nil || metadata == nil { return ends.append("broken") }
      if metadata?.opcode == .ping, let left = pongs, left > 0 {
        pongs = left - 1
        connection.send(content: data, contentContext: .init(identifier: "pong", metadata: [NWProtocolWebSocket.Metadata(opcode: .pong)]), completion: .idempotent)
      }
      if let data, let frame = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let text = answer(frame) {
        connection.send(content: Data(text.utf8), contentContext: .init(identifier: "text", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)]), completion: .idempotent)
      }
      read(connection)
    }
  }
}

/** Waits for a state, not for a time. The arithmetic of a pairing takes seconds in a build for tests, and more on a runner of CI. */
private func until(_ what: String, _ holds: @escaping () async -> Bool) async throws {
  let end = Date().addingTimeInterval(60)
  while Date() < end {
    if await holds() { return }
    try await Task.sleep(for: .milliseconds(10))
  }
  throw LinkError("Never came: \(what)")
}

private actor Said {
  private(set) var words: [String] = []
  func add(_ error: Error) { words.append(error.localizedDescription) }
}

/** A computer that falls silent: the phone notices it, says it, and can link or connect again. */
final class SilenceTests: XCTestCase {
  /** What `act` fails with. An act that never ends fails the test too, and does not hold it. */
  private func words(_ act: @escaping @Sendable () async throws -> Void) async -> String {
    let said = Said()
    Task {
      do { try await act() } catch { return await said.add(error) }
      await said.add(LinkError("no error"))
    }
    try? await until("an end") { await !said.words.isEmpty }
    return await said.words.first ?? "no end"
  }

  /** A link to `stand` as if the phone had been paired with it. What it says when it ends stands in `said`. */
  private func link(_ stand: Stand, _ waits: Waits, _ said: Said) async throws -> ComputerLink {
    let address = try await stand.start()
    let phone = try PhoneIdentity.fresh(id: "phone")
    // The pin of this stand: what it shows to a phone that does not know it yet.
    let first = try await Socket.open(address, path: "/", identity: phone, pin: nil)
    let pin = Data(SHA256.hash(data: first.peerCertificate))
    first.close()
    try await until("the first connection ended") { stand.ended.count == 1 }
    let computer = PairedComputer(address: address, id: "1", name: "Studio", build: "1", phoneId: "2", pin: pin, token: "t", key: phone.key.x963Representation, certificate: phone.certificate)
    return try await ComputerLink.open(computer, phoneName: "Phone", waits: waits, heard: { _, _ in }, closed: { error in Task { await said.add(error) } })
  }

  func testAPairingWithASilentComputerEndsAfterItsStep() async throws {
    let stand = try Stand()
    defer { stand.stop() }
    let address = try await stand.start()
    let said = await words { _ = try await pair(with: address, code: "123456", phoneName: "Phone", waits: Waits(step: 0.3)) }
    XCTAssertEqual(said, "The computer did not answer in 0.3 s")
    try await until("the socket is closed") { stand.ended.count == 1 }
  }

  func testAWrongCodeIsToldToTheComputerToo() async throws {
    let stand = try Stand { frame in
      // The phone's own share is a point of the curve, and nobody who knows the code confirms it.
      guard let share = frame["pA"] as? String else { return nil }
      return #"{"t":"pake2","pB":"\#(share)","cB":"\#(Data(count: 32).base64EncodedString())"}"#
    }
    defer { stand.stop() }
    let address = try await stand.start()
    let said = await words { _ = try await pair(with: address, code: "123456", phoneName: "Phone") }
    XCTAssertEqual(said, "Wrong code, or somebody stands between this phone and the computer. Nothing was linked. The computer shows a new code")
    // PAIRING_CLOSE_FAILED of src/main/link/pairing.ts.
    try await until("the close frame") { stand.ended == ["privateCode(4001)"] }
  }

  func testACallWithoutAnAnswerEndsTheLink() async throws {
    let stand = try Stand()
    defer { stand.stop() }
    let said = Said()
    let link = try await link(stand, Waits(answer: 0.3), said)
    async let other = words { _ = try await link.call("projects.list", as: String.self) }
    let own = await words { _ = try await link.call("link.ping", as: String.self) }
    let expected = "The computer did not answer in 0.3 s"
    XCTAssertEqual(own, expected)
    let second = await other
    XCTAssertEqual(second, expected)
    try await until("the end is said") { await said.words == [expected] }
    try await until("the socket is closed") { stand.ended.count == 2 }
    let after = await words { _ = try await link.call("link.ping", as: String.self) }
    XCTAssertEqual(after, expected)
  }

  func testAnAnsweredCallDoesNotEndTheLink() async throws {
    let stand = try Stand { frame in (frame["id"] as? Int).map { #"{"t":"result","id":\#($0),"result":{"ok":true,"value":"here"}}"# } }
    defer { stand.stop() }
    let said = Said()
    let link = try await link(stand, Waits(answer: 2), said)
    let first = try await link.call("link.ping", as: String.self)
    XCTAssertEqual(first, "here")
    // Past the time of the first call.
    try await Task.sleep(for: .seconds(2.5))
    let second = try await link.call("link.ping", as: String.self)
    XCTAssertEqual(second, "here")
    await link.close()
  }

  func testAComputerThatAnswersNoPingEndsTheLinkWithoutACall() async throws {
    let stand = try Stand(pongs: 0)
    defer { stand.stop() }
    let said = Said()
    let link = try await link(stand, Waits(pause: 0.1, pong: 0.3), said)
    try await until("the end is said") { await said.words == ["The computer does not answer any more"] }
    try await until("the socket is closed") { stand.ended.count == 2 }
    _ = link
  }

  func testAComputerThatFallsSilentLaterEndsTheLinkToo() async throws {
    let stand = try Stand(pongs: 2)
    defer { stand.stop() }
    let said = Said()
    let link = try await link(stand, Waits(pause: 0.1, pong: 1), said)
    try await until("the end is said") { await said.words == ["The computer does not answer any more"] }
    XCTAssertEqual(stand.pongsLeft, 0)
    _ = link
  }

  func testAComputerThatAnswersPingsKeepsTheLink() async throws {
    let stand = try Stand()
    defer { stand.stop() }
    let said = Said()
    let link = try await link(stand, Waits(pause: 0.05, pong: 1.5), said)
    // Past the time of two pings.
    try await Task.sleep(for: .seconds(4))
    let words = await said.words
    XCTAssertEqual(words, [])
    XCTAssertEqual(stand.ended.count, 1)
    await link.close()
  }

  func testAFrameThatIsNoJsonEndsTheLinkOnBothSides() async throws {
    let stand = try Stand { frame in frame["t"] as? String == "msg" ? "{" : nil }
    defer { stand.stop() }
    let said = Said()
    let link = try await link(stand, Waits(), said)
    try await until("the end is said") { await said.words.count == 1 }
    try await until("the socket is closed") { stand.ended.count == 2 }
    _ = link
  }

  func testAnAddressIsWrittenAsItIsTyped() throws {
    for text in ["[::1]:51234", "192.0.2.20:51234", "studio.example.com:51234"] { XCTAssertEqual(try XCTUnwrap(Address(text)).text, text) }
  }
}
