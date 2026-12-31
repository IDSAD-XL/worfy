// What the app uses: pair with a computer by its code, then call it and hear its events.
import CryptoKit
import Foundation

/** What the phone keeps of a paired computer. The token and the key are secrets: they stay in the Keychain. */
public struct PairedComputer: Codable, Equatable, Sendable {
  public var address: Address
  public let id: String
  public let name: String
  public let build: String
  let phoneId: String
  let pin: Data
  let token: String
  let key: Data
  let certificate: Data

  func identity() throws -> PhoneIdentity { PhoneIdentity(key: try P256.Signing.PrivateKey(x963Representation: key), certificate: certificate) }
}

/** `hello` of worfy (src/main/link/messages.ts), the part both sides give while they pair. */
struct Hello: Codable, Equatable {
  let id: String
  let name: String
  let `protocol`: Int
  let build: String
  /** nil: nobody listens here. Every phone says so: the computer never dials one (ADR-0133). */
  let port: UInt16?
  let platform: String?

  /** worfy wants `port` to be there, also when it is null. */
  func encode(to encoder: Encoder) throws {
    var out = encoder.container(keyedBy: CodingKeys.self)
    try out.encode(id, forKey: .id)
    try out.encode(name, forKey: .name)
    try out.encode(`protocol`, forKey: .protocol)
    try out.encode(build, forKey: .build)
    try out.encode(port, forKey: .port)
    try out.encodeIfPresent(platform, forKey: .platform)
  }
}

func hello(_ id: String, _ name: String) -> Hello {
  let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
  return Hello(id: id, name: name, protocol: Socket.protocolVersion, build: "\(version)+ios", port: nil, platform: "ios")
}

private struct Frame: Codable {
  var t: String
  var pA: String?
  var pB: String?
  var cA: String?
  var cB: String?
  var machine: Hello?
  var token: String?
}

public func pair(with address: Address, code: String, phoneName: String) async throws -> PairedComputer {
  guard code.count == 6, code.allSatisfy({ $0.isASCII && $0.isNumber }) else { throw LinkError("The code has six digits") }
  let id = UUID().uuidString.lowercased()
  let phone = try PhoneIdentity.fresh(id: id)
  let w = Spake2.scalar(ofCode: code)
  let x = Spake2.randomScalar()
  let pA = Spake2.share(.a, w: w, secret: x)
  let socket = try await Socket.open(address, path: "/link/pair", identity: phone, pin: nil)
  do {
    let exchange = { (frame: Frame, expected: String) async throws -> Frame in
      try await socket.send(JSONEncoder().encode(frame))
      let answer = try JSONDecoder().decode(Frame.self, from: await socket.receive())
      guard answer.t == expected else { throw LinkError("The computer answered something else. Nothing was linked") }
      return answer
    }
    let second = try await exchange(Frame(t: "pake1", pA: pA.base64EncodedString()), "pake2")
    let computer = socket.peerCertificate
    let hash = { (data: Data) in Data(SHA256.hash(data: data)) }
    guard
      let pB = second.pB.flatMap(bytes), let cB = second.cB.flatMap(bytes),
      let keys = Spake2.finish(.a, w: w, secret: x, ownShare: pA, peerShare: pB, idA: hash(phone.certificate), idB: hash(computer), aad: Data("worfy-link/\(Socket.protocolVersion)".utf8)),
      same(cB, keys.confirmB)
    else { throw LinkError("Wrong code. The computer shows a new one") }
    // The token the computer would show if it dialled the phone. Nobody listens here, but the computer wants one.
    let given = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    let fourth = try await exchange(Frame(t: "pake3", cA: keys.confirmA.base64EncodedString(), machine: hello(id, phoneName), token: given), "pake4")
    guard let machine = fourth.machine, let token = fourth.token else { throw LinkError("The computer did not say who it is. Nothing was linked") }
    _ = try await exchange(Frame(t: "pake5"), "pake6")
    socket.close()
    return PairedComputer(address: address, id: machine.id, name: machine.name, build: machine.build, phoneId: id, pin: hash(computer), token: token, key: phone.key.x963Representation, certificate: phone.certificate)
  } catch {
    socket.close()
    throw error
  }
}

private func bytes(_ base64: String) -> Data? {
  let plain = base64.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
  return Data(base64Encoded: plain + String(repeating: "=", count: (4 - plain.count % 4) % 4))
}

private func same(_ a: Data, _ b: Data) -> Bool { a.count == b.count && zip(a, b).reduce(0) { $0 | ($1.0 ^ $1.1) } == 0 }

/** One open connection to a paired computer. */
public actor ComputerLink {
  private let socket: Socket
  private var next = 0
  private var waiting: [Int: CheckedContinuation<Data, Error>] = [:]
  private var ended: Error?
  private let heard: @Sendable (_ channel: String, _ payload: Any?) -> Void
  private let closed: @Sendable (Error) -> Void

  private init(_ socket: Socket, heard: @escaping @Sendable (String, Any?) -> Void, closed: @escaping @Sendable (Error) -> Void) {
    self.socket = socket
    self.heard = heard
    self.closed = closed
  }

  /** `phoneName` goes into the `hello`, with the platform: worfy knows a phone by it. */
  public static func open(_ computer: PairedComputer, phoneName: String, heard: @escaping @Sendable (String, Any?) -> Void, closed: @escaping @Sendable (Error) -> Void) async throws -> ComputerLink {
    let socket = try await Socket.open(computer.address, path: "/link/connect", identity: try computer.identity(), pin: computer.pin, token: computer.token)
    let link = ComputerLink(socket, heard: heard, closed: closed)
    try await link.say(hello(computer.phoneId, phoneName))
    Task { await link.listen() }
    return link
  }

  public func close() { socket.close() }

  private struct Message<Payload: Encodable>: Encodable {
    let t = "msg"
    let name: String
    let payload: Payload
  }

  private func say(_ hello: Hello) async throws { try await socket.send(JSONEncoder().encode(Message(name: "hello", payload: hello))) }

  private func listen() async {
    do {
      while true { try await take(try await socket.receive()) }
    } catch {
      ended = error
      let open = waiting.values
      waiting = [:]
      for call in open { call.resume(throwing: error) }
      closed(error)
    }
  }

  private func take(_ data: Data) async throws {
    guard let frame = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
    switch frame["t"] as? String {
    case "result":
      if let id = frame["id"] as? Int, let call = waiting.removeValue(forKey: id) { call.resume(returning: data) }
    case "event":
      if let channel = frame["channel"] as? String { heard(channel, frame["payload"]) }
    case "msg":
      // "projects-access" among them: the computer changed what this phone may do.
      if let name = frame["name"] as? String { heard("msg.\(name)", frame["payload"]) }
    case "call":
      let answer: [String: Any] = ["t": "result", "id": frame["id"] ?? 0, "result": ["ok": false, "error": "a phone answers no calls"]]
      try await socket.send(JSONSerialization.data(withJSONObject: answer))
    default: break
    }
  }

  private struct Answer<Value: Decodable>: Decodable {
    struct Result: Decodable {
      let ok: Bool
      let value: Value?
      let error: String?
    }
    let result: Result
  }

  /** `input`: any JSON, nil for a channel that takes nothing. The answer is nil when the channel answered nothing. */
  public func call<Value: Decodable & Sendable>(_ channel: String, _ input: sending Any? = nil, as type: Value.Type) async throws -> Value? {
    if let ended { throw ended }
    let id = next
    next += 1
    var frame: [String: Any] = ["t": "call", "id": id, "channel": channel]
    if let input { frame["input"] = input }
    let data = try JSONSerialization.data(withJSONObject: frame)
    let answer = try await withCheckedThrowingContinuation { (done: CheckedContinuation<Data, Error>) in
      waiting[id] = done
      Task {
        do { try await socket.send(data) } catch { fail(id, error) }
        try? await Task.sleep(for: .seconds(30))
        fail(id, LinkError("The computer did not answer in 30 seconds"))
      }
    }
    let result = try JSONDecoder().decode(Answer<Value>.self, from: answer).result
    guard result.ok else { throw LinkError(result.error ?? "The computer refused") }
    return result.value
  }

  private func fail(_ id: Int, _ error: Error) { waiting.removeValue(forKey: id)?.resume(throwing: error) }
}
