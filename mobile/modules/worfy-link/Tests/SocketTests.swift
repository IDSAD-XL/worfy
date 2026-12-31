import CryptoKit
import Foundation
import Network
import XCTest
@testable import WorfyLink

/** A TLS server that keeps every byte it gets, and does what a test tells it. No WebSocket of Apple in it: the test writes the frames. */
private final class Stand: @unchecked Sendable {
  let identity: PhoneIdentity
  private let listener: NWListener
  private let queue = DispatchQueue(label: "stand")
  private var open: [NWConnection] = []
  private var bytes: [Data] = []
  private var ends = 0
  /** What it answers to a request: the whole answer. nil: nothing. */
  private let answer: @Sendable (_ request: String) -> String?

  init(_ identity: PhoneIdentity? = nil, port: UInt16 = 0, answer: @escaping @Sendable (String) -> String? = Stand.accept) throws {
    self.identity = try identity ?? PhoneIdentity.fresh(id: "stand")
    self.answer = answer
    let tls = NWProtocolTLS.Options()
    sec_protocol_options_set_min_tls_protocol_version(tls.securityProtocolOptions, .TLSv13)
    sec_protocol_options_set_local_identity(tls.securityProtocolOptions, try self.identity.identity())
    let parameters = NWParameters(tls: tls)
    parameters.allowLocalEndpointReuse = true
    parameters.requiredLocalEndpoint = .hostPort(host: "127.0.0.1", port: NWEndpoint.Port(rawValue: port) ?? .any)
    listener = try NWListener(using: parameters)
  }

  /** The upgrade of RFC 6455. */
  static func accept(_ request: String) -> String? {
    guard let key = request.components(separatedBy: "\r\n").first(where: { $0.hasPrefix("Sec-WebSocket-Key: ") })?.dropFirst(19) else { return nil }
    let accept = Data(Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))).base64EncodedString()
    return "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: \(accept)\r\n\r\n"
  }

  func start() async throws -> Address {
    listener.newConnectionHandler = { [weak self] connection in
      guard let self else { return }
      let number = open.count
      open.append(connection)
      bytes.append(Data())
      connection.start(queue: queue)
      read(connection, number, answered: false)
    }
    listener.start(queue: queue)
    try await until("the stand listens") { (self.listener.port?.rawValue ?? 0) > 0 }
    return try XCTUnwrap(Address("127.0.0.1:\(listener.port?.rawValue ?? 0)"))
  }

  /** What came over each connection after the request. */
  var got: [Data] { queue.sync { bytes } }
  var ended: Int { queue.sync { ends } }
  func send(_ data: Data) { queue.sync { open.last?.send(content: data, completion: .idempotent) } }
  func cut() { queue.sync { open.last?.forceCancel() } }
  func stop() {
    listener.cancel()
    queue.sync { open.forEach { $0.forceCancel() } }
  }

  private func read(_ connection: NWConnection, _ number: Int, answered: Bool) {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 20) { [weak self] data, _, complete, error in
      guard let self else { return }
      var answered = answered
      if let data {
        bytes[number].append(data)
        if !answered, let end = bytes[number].range(of: Data("\r\n\r\n".utf8)) {
          answered = true
          let request = String(decoding: bytes[number][..<end.lowerBound], as: UTF8.self)
          if let text = answer(request) {
            bytes[number] = Data(bytes[number][end.upperBound...])
            connection.send(content: Data(text.utf8), completion: .idempotent)
          }
        }
      }
      if complete || error != nil { ends += 1 } else { read(connection, number, answered: answered) }
    }
  }
}

/** Waits for a state, not for a time. */
private func until(_ what: String, _ holds: @escaping () -> Bool) async throws {
  let end = Date().addingTimeInterval(60)
  while Date() < end {
    if holds() { return }
    try await Task.sleep(for: .milliseconds(10))
  }
  throw LinkError("Never came: \(what)")
}

private final class Heard: @unchecked Sendable {
  private let lock = NSLock()
  private var events: [SocketEvent] = []
  func add(_ event: SocketEvent) { lock.withLock { events.append(event) } }
  var all: [SocketEvent] { lock.withLock { events } }
}

/** A frame of a server: without a mask. */
private func theirs(_ first: UInt8, _ body: Data) -> Data {
  if body.count < 126 { return Data([first, UInt8(body.count)]) + body }
  if body.count < 65536 { return Data([first, 126, UInt8(body.count >> 8), UInt8(body.count & 255)]) + body }
  return Data([first, 127]) + Data((0..<8).reversed().map { UInt8(truncatingIfNeeded: body.count >> (8 * $0)) }) + body
}

final class SocketTests: XCTestCase {
  private let phone = try! PhoneIdentity.fresh(id: "phone")

  private func socket(_ address: Address, pin: Data?, token: String? = "secret-token", _ heard: Heard = Heard()) throws -> Socket {
    try Socket(address, path: "/link/connect", protocolVersion: 3, identity: phone, pin: pin, token: token) { heard.add($0) }
  }

  func testTheTokenGoesWithTheRightCertificateOnly() async throws {
    let requests = Requests()
    let stand = try Stand { request in
      requests.add(request)
      return Stand.accept(request)
    }
    defer { stand.stop() }
    let address = try await stand.start()
    let pin = stand.identity.fingerprint
    let first = try socket(address, pin: pin)
    let opened = await first.open(within: 30)
    XCTAssertEqual(opened, .open(fingerprint: pin))
    let request = try XCTUnwrap(requests.all.first)
    XCTAssertTrue(request.hasPrefix("GET /link/connect HTTP/1.1\r\nHost: \(address.text)\r\n"))
    XCTAssertTrue(request.contains("\r\nx-worfy-link-protocol: 3"))
    XCTAssertTrue(request.contains("\r\nAuthorization: Bearer secret-token"))

    // While pairing nothing is known of the computer: any certificate, and no token whatever the caller gives.
    let pairing = try socket(address, pin: nil)
    let unknown = await pairing.open(within: 30)
    XCTAssertEqual(unknown, .open(fingerprint: pin))
    XCTAssertFalse(try XCTUnwrap(requests.all.last).contains("secret-token"))
    first.close(1000, "")
    pairing.close(1000, "")
  }

  /** The second connection to an address must show its certificate again: a session of TLS that is gone on with shows none. */
  func testAStrangerGetsNothingAlsoAfterAGoodConnectionThere() async throws {
    let own = try Stand()
    let address = try await own.start()
    let pin = own.identity.fingerprint
    for _ in 0..<2 {
      let good = try socket(address, pin: pin)
      let opened = await good.open(within: 30)
      XCTAssertEqual(opened, .open(fingerprint: pin))
      good.close(1000, "")
    }
    try await until("the connections ended") { own.ended == 2 }
    own.stop()

    var other: Stand?
    for _ in 0..<100 where other == nil {
      other = try? Stand(port: address.port)
      if (try? await other?.start()) == nil { other = nil }
    }
    let stranger = try XCTUnwrap(other)
    defer { stranger.stop() }
    let bad = try socket(address, pin: pin)
    let opened = await bad.open(within: 30)
    XCTAssertEqual(opened, .stranger)
    try await until("the stranger was let go") { stranger.ended == stranger.got.count && stranger.ended > 0 || stranger.got.isEmpty }
    XCTAssertEqual(stranger.got.reduce(0) { $0 + $1.count }, 0)
  }

  func testTheComputerSaysWhyItRefuses() async throws {
    let answers = [
      ("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 12\r\n\r\nunauthorized", Opened.refused(status: 401, body: "unauthorized")),
      ("HTTP/1.1 400 Bad Request\r\ncontent-length: 5\r\n\r\nspeak", .refused(status: 400, body: "speak")),
      ("HTTP/1.1 101 Switching Protocols\r\nSec-WebSocket-Accept: wrong\r\n\r\n", .unreachable("this is no worfy", denied: false)),
      ("SSH-2.0\r\n\r\n", .unreachable("this is no worfy", denied: false)),
    ]
    for (text, expected) in answers {
      let stand = try Stand { _ in text }
      let address = try await stand.start()
      let opened = await (try socket(address, pin: stand.identity.fingerprint)).open(within: 30)
      XCTAssertEqual(opened, expected)
      stand.stop()
    }
  }

  /** While pairing anybody may answer: a length that is no length, and a refusal without an end over a connection that stays open. */
  func testARefusalIsReadUpToALimit() async throws {
    let long = String(repeating: "x", count: 20 * 1024)
    for header in ["Content-Length: -1\r\n", "Content-Length: 9223372036854775807\r\n", ""] {
      let stand = try Stand { _ in "HTTP/1.1 403 Forbidden\r\n\(header)\r\n\(long)" }
      let address = try await stand.start()
      let opened = await (try socket(address, pin: nil)).open(within: 60)
      XCTAssertEqual(opened, .refused(status: 403, body: String(long.prefix(1000))), header)
      stand.stop()
    }
  }

  func testNobodyThereAndSomebodySilent() async throws {
    let silent = try Stand { _ in nil }
    let address = try await silent.start()
    let waiting = await (try socket(address, pin: silent.identity.fingerprint)).open(within: 0.5)
    XCTAssertEqual(waiting, .unreachable("no answer", denied: false))
    try await until("the socket is closed") { silent.ended == 1 }
    let given = try socket(address, pin: silent.identity.fingerprint)
    async let cancelled = given.open(within: 60)
    try await until("it is asked") { silent.got.count == 2 }
    given.close(1000, "")
    let end = await cancelled
    XCTAssertEqual(end, .unreachable("closed", denied: false))
    silent.stop()
    let gone = await (try socket(try XCTUnwrap(Address("127.0.0.1:1")), pin: nil)).open(within: 30)
    guard case .unreachable = gone else { return XCTFail("\(gone)") }
  }

  func testMessagesPingsAndTheEndGoBothWays() async throws {
    let stand = try Stand()
    defer { stand.stop() }
    let heard = Heard()
    let link = try socket(try await stand.start(), pin: stand.identity.fingerprint, heard)
    _ = await link.open(within: 30)
    link.send("caf\u{e9}")
    link.ping()
    try await until("both frames") { stand.got[0].count == 6 + 5 + 6 }
    let sent = Data(stand.got[0])
    // Text, whole, masked with four bytes that are not zero each time.
    XCTAssertEqual([UInt8](sent[0..<2]), [0x81, 0x85])
    XCTAssertEqual(String(decoding: (0..<5).map { sent[6 + $0] ^ sent[2 + $0 % 4] }, as: UTF8.self), "caf\u{e9}")
    XCTAssertEqual([UInt8](sent[11..<13]), [0x89, 0x80])

    stand.send(theirs(0x81, Data("one".utf8)) + theirs(0x89, Data("p".utf8)) + theirs(0x8a, Data()))
    try await until("the pong") { heard.all == [.message("one"), .pong] }
    try await until("the answer to its ping") { stand.got[0].count == sent.count + 7 }
    XCTAssertEqual(stand.got[0][sent.count], 0x8a)

    stand.send(theirs(0x88, Data([0x0f, 0xa3]) + Data("revoked".utf8)))
    try await until("the end") { heard.all.last == .closed(code: 4003, why: "closed by the computer") }
    try await until("the socket is closed") { stand.ended == 1 }
    XCTAssertEqual(heard.all.count, 3)
  }

  func testACloseOfOurOwnSaysItsCode() async throws {
    let stand = try Stand()
    defer { stand.stop() }
    let link = try socket(try await stand.start(), pin: stand.identity.fingerprint)
    _ = await link.open(within: 30)
    link.close(4001, "no")
    try await until("the close frame") { stand.got[0].count == 6 + 4 }
    let sent = Data(stand.got[0])
    XCTAssertEqual([UInt8](sent[0..<2]), [0x88, 0x84])
    XCTAssertEqual((0..<2).map { sent[6 + $0] ^ sent[2 + $0] }, [0x0f, 0xa1])
  }

  func testAConnectionThatBreaksOffHasNoCode() async throws {
    let stand = try Stand()
    defer { stand.stop() }
    let heard = Heard()
    let link = try socket(try await stand.start(), pin: stand.identity.fingerprint, heard)
    _ = await link.open(within: 30)
    stand.cut()
    try await until("the end") { heard.all.count == 1 }
    guard case .closed(nil, _) = heard.all[0] else { return XCTFail("\(heard.all)") }
  }

  /** A long message is a sign of life while it comes, and it comes whole. */
  func testALongMessageSaysThatItIsOnItsWay() async throws {
    let stand = try Stand()
    defer { stand.stop() }
    let heard = Heard()
    let link = try socket(try await stand.start(), pin: stand.identity.fingerprint, heard)
    _ = await link.open(within: 30)
    let text = String(repeating: "0123456789", count: 300_000)
    let whole = theirs(0x81, Data(text.utf8))
    stand.send(whole[..<1_000_000])
    try await until("a part") { heard.all == [.part] }
    try await Task.sleep(for: .seconds(1.1))
    stand.send(Data(whole[1_000_000..<2_000_000]))
    try await until("another part") { heard.all == [.part, .part] }
    stand.send(Data(whole[2_000_000...]))
    try await until("the message") { heard.all.count >= 3 && heard.all.last == .message(text) }
    _ = link
  }

  /** What the phone sends in many pieces arrives as one frame. */
  func testALongMessageOfThePhoneArrivesWhole() async throws {
    let stand = try Stand()
    defer { stand.stop() }
    let link = try socket(try await stand.start(), pin: stand.identity.fingerprint)
    _ = await link.open(within: 30)
    let text = String(repeating: "abcdefghi\n", count: 100_000)
    link.send(text)
    try await until("all of it") { stand.got[0].count == 14 + 1_000_000 }
    let sent = [UInt8](stand.got[0])
    XCTAssertEqual(Array(sent[0..<10]), [0x81, 0xff, 0, 0, 0, 0, 0x00, 0x0f, 0x42, 0x40])
    XCTAssertEqual(String(decoding: sent[14...].enumerated().map { $1 ^ sent[10 + $0 % 4] }, as: UTF8.self), text)
  }

  func testAnAddressIsWrittenAsItIsTyped() throws {
    for text in ["[::1]:51234", "192.0.2.20:51234", "studio.example.com:51234"] { XCTAssertEqual(try XCTUnwrap(Address(text)).text, text) }
    for text in ["", "studio", ":1", "studio:0", "studio:99999"] { XCTAssertNil(Address(text)) }
  }
}

private final class Requests: @unchecked Sendable {
  private let lock = NSLock()
  private var texts: [String] = []
  func add(_ text: String) { lock.withLock { texts.append(text) } }
  var all: [String] { lock.withLock { texts } }
}

final class FrameTests: XCTestCase {
  private func read(_ data: Data, by size: Int) throws -> [Frame] {
    var reader = FrameReader()
    var all: [Frame] = []
    for start in stride(from: 0, to: data.count, by: size) { all += try reader.take(Data(data[start..<min(start + size, data.count)])) }
    XCTAssertFalse(reader.midway)
    return all
  }

  func testFramesComeWholeHoweverTheBytesDo() throws {
    let long = Data(repeating: 97, count: 300)
    let bytes = theirs(0x81, Data("a".utf8)) + theirs(0x01, Data("b".utf8)) + theirs(0x89, Data([1])) + theirs(0x80, long) + theirs(0x88, Data())
    for size in [1, 2, 3, 7, bytes.count] {
      XCTAssertEqual(try read(bytes, by: size), [.text("a"), .ping(Data([1])), .text("b" + String(repeating: "a", count: 300)), .close(nil)])
    }
  }

  /** Each byte in a frame of its own. With a copy of all that is there for each part it took two minutes, and it takes less than a second. */
  func testAMessageInVeryManyPartsIsPutTogetherInATimeOfItsLength() throws {
    let count = 1 << 20
    var bytes = theirs(0x01, Data("a".utf8))
    let one = theirs(0x00, Data("a".utf8))
    for _ in 0..<count { bytes.append(one) }
    bytes.append(theirs(0x80, Data()))
    var reader = FrameReader()
    var all: [Frame] = []
    let end = Date().addingTimeInterval(30)
    // As NWConnection gives them.
    for start in stride(from: 0, to: bytes.count, by: 256 * 1024) {
      all += try reader.take(Data(bytes[start..<min(start + 256 * 1024, bytes.count)]))
      guard Date() < end else { return XCTFail("only \(start) of \(bytes.count) bytes were read") }
    }
    XCTAssertEqual(all, [.text(String(repeating: "a", count: count + 1))])
  }

  func testWhatALinkDoesNotCarryIsRefused() {
    let wrong: [(String, Data)] = [
      ("a mask", Data([0x81, 0x81, 0, 0, 0, 0, 97])), ("an extension", theirs(0xc1, Data([97]))), ("bytes", theirs(0x82, Data([97]))),
      ("a part of nothing", theirs(0x80, Data([97]))), ("a new message inside another", theirs(0x01, Data([97])) + theirs(0x81, Data([97]))),
      ("a ping in parts", theirs(0x09, Data())), ("too long a ping", theirs(0x89, Data(count: 126))),
      ("too long a message", Data([0x81, 127, 0, 0, 0, 0, 1, 0, 0, 1])), ("too long a message in parts", theirs(0x01, Data(count: 9 << 20)) + theirs(0x80, Data(count: 9 << 20))),
    ]
    for (what, bytes) in wrong {
      var reader = FrameReader()
      XCTAssertThrowsError(try reader.take(bytes), what)
    }
  }

  /** RFC 7914, section 12, the vector with p = 1. */
  func testScrypt() {
    XCTAssertEqual(
      scrypt(Data("pleaseletmein".utf8), salt: Data("SodiumChloride".utf8), n: 16384, r: 8, length: 64).hex,
      "7023bdcb3afd7348461c06cd81fd38ebfda8fbba904f8e3ea9b543f6545da1f2d5432955613f0fcf62d49705242a9af9e61e85dc0d651e40dfcf017b45575887")
  }

  /** The key that the Keychain gives back is the same phone to every computer. */
  func testTheIdentityComesBackAsItWas() throws {
    let phone = try PhoneIdentity.fresh(id: "phone")
    let again = try PhoneIdentity(stored: phone.stored)
    XCTAssertEqual(again.fingerprint, phone.fingerprint)
    XCTAssertEqual(again.key.rawRepresentation, phone.key.rawRepresentation)
    XCTAssertEqual(Data(hexadecimal: phone.fingerprint.hex), phone.fingerprint)
    XCTAssertNil(Data(hexadecimal: "0g"))
  }
}
