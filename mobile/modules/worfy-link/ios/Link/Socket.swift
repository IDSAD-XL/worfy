// One WebSocket to worfy's Link server: TLS 1.3 with the phone's certificate, the computer known by the SHA-256 of its own
// (never by the system's trust), and text frames.
//
// The upgrade and the frames are written here, over a plain TLS connection, and not left to NWProtocolWebSocket: that one tells of
// a refused upgrade only that the connection was aborted, while worfy says in the status and the body why it refuses (removed,
// another protocol, an expired code). And here it is in one place that nothing is written before the certificate has been checked.
import CryptoKit
import Foundation
import Network
import Security

public struct LinkError: LocalizedError, Equatable {
  public let errorDescription: String?
  public init(_ message: String) { errorDescription = message }
}

public struct Address: Equatable, Sendable {
  public let host: String
  public let port: UInt16

  /** `host:port`, an IPv6 address in brackets. */
  public init?(_ text: String) {
    guard let colon = text.lastIndex(of: ":"), let port = UInt16(text[text.index(after: colon)...]), port > 0 else { return nil }
    let host = text[..<colon].trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    guard !host.isEmpty else { return nil }
    (self.host, self.port) = (host, port)
  }

  /** As a person types it. */
  public var text: String { host.contains(":") ? "[\(host)]:\(port)" : "\(host):\(port)" }
}

/** What came of opening a socket: `Opened` of src/link/wire.ts. */
public enum Opened: Equatable, Sendable {
  case open(fingerprint: Data)
  case refused(status: Int, body: String)
  case stranger
  /** `denied`: iOS does not let the app into the local network. */
  case unreachable(String, denied: Bool)
}

public enum SocketEvent: Equatable, Sendable {
  case message(String)
  case part
  case pong
  case closed(code: UInt16?, why: String)
}

public func randomBytes(_ count: Int) -> Data {
  SymmetricKey(size: SymmetricKeySize(bitCount: count * 8)).withUnsafeBytes { Data($0) }
}

public final class Socket: @unchecked Sendable {
  /** Everything of a socket happens here, one thing after another. */
  private let queue = DispatchQueue(label: "worfy.link.socket")
  private let connection: NWConnection
  private let address: Address
  private let request: String
  private let key: String
  private let pin: Data?
  private let heard: @Sendable (SocketEvent) -> Void

  private var opening: ((Opened) -> Void)?
  /** The certificate the computer showed in this connection. */
  private var certificate: Data?
  private var stranger = false
  private var head = Data()
  private var status: Int?
  private var upgraded = false
  private var reader = FrameReader()
  private var over = false
  private var partAt = Date.distantPast

  /**
   * `pin`: the SHA-256 of the computer's certificate; nil only while pairing, where SPAKE2 proves it. `token` goes out only with a
   * pin, after the certificate was found to be the right one. `heard` is called once the socket is open.
   */
  public init(_ address: Address, path: String, protocolVersion: Int, identity: PhoneIdentity, pin: Data?, token: String?, heard: @escaping @Sendable (SocketEvent) -> Void) throws {
    (self.address, self.pin, self.heard) = (address, pin, heard)
    key = randomBytes(16).base64EncodedString()
    // worfy asks for a Host that names the port (src/main/link/checks.ts).
    var lines = [
      "GET \(path) HTTP/1.1", "Host: \(address.text)", "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Key: \(key)", "Sec-WebSocket-Version: 13",
      "x-worfy-link-protocol: \(protocolVersion)",
    ]
    if pin != nil, let token { lines.append("Authorization: Bearer \(token)") }
    request = lines.joined(separator: "\r\n") + "\r\n\r\n"

    let tls = NWProtocolTLS.Options()
    let security = tls.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(security, .TLSv13)
    sec_protocol_options_set_local_identity(security, try identity.identity())
    // A resumed session shows no certificate, and the check below would not run.
    sec_protocol_options_set_tls_resumption_enabled(security, false)
    sec_protocol_options_set_tls_tickets_enabled(security, false)
    let check = Check()
    sec_protocol_options_set_verify_block(security, { _, trust, complete in complete(check.passes?(trust) ?? false) }, queue)
    let tcp = NWProtocolTCP.Options()
    tcp.noDelay = true
    guard let port = NWEndpoint.Port(rawValue: address.port) else { throw LinkError("The address is not right") }
    connection = NWConnection(host: NWEndpoint.Host(address.host), port: port, using: NWParameters(tls: tls, tcp: tcp))
    check.passes = { [weak self] trust in self?.passes(trust) ?? false }
  }

  private final class Check: @unchecked Sendable { var passes: ((sec_trust_t) -> Bool)? }

  private func passes(_ trust: sec_trust_t) -> Bool {
    let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate]
    guard let first = chain?.first else { return false }
    let shown = Data(SHA256.hash(data: SecCertificateCopyData(first) as Data))
    stranger = pin != nil && shown != pin
    certificate = stranger ? nil : shown
    return !stranger
  }

  public func open(within seconds: Double) async -> Opened {
    await withCheckedContinuation { done in
      queue.async { [self] in
        if over { return done.resume(returning: .unreachable("closed", denied: false)) }
        opening = { done.resume(returning: $0) }
        connection.stateUpdateHandler = { [weak self] state in self?.follow(state) }
        connection.start(queue: queue)
        queue.asyncAfter(deadline: .now() + seconds) { [weak self] in self?.settle(.unreachable("no answer", denied: false)) }
      }
    }
  }

  public func send(_ text: String) {
    queue.async { [self] in
      guard upgraded, !over else { return }
      let whole = frameOf(1, Data(text.utf8))
      // In pieces: each one that is on its way is a sign of life of a slow network.
      let size = 64 * 1024
      for start in stride(from: 0, to: whole.count, by: size) {
        connection.send(content: whole[start..<min(start + size, whole.count)], completion: .contentProcessed { [weak self] error in
          if error == nil, whole.count > size { self?.part() }
        })
      }
    }
  }

  public func ping() { queue.async { [self] in if upgraded, !over { connection.send(content: frameOf(9, Data()), completion: .idempotent) } } }

  /** Ends it from this side; also an opening that is not over. */
  public func close(_ code: UInt16, _ reason: String) {
    queue.async { [self] in
      guard upgraded, !over else { return finish(nil, "closed") }
      connection.send(content: frameOf(8, Data([UInt8(code >> 8), UInt8(code & 255)]) + Data(reason.utf8.prefix(120))), completion: .idempotent)
      // The computer answers with its own close. One that is gone does not. Held until then, whoever has let go of this socket.
      queue.asyncAfter(deadline: .now() + 3) { [self] in finish(nil, "closed") }
    }
  }

  private func follow(_ state: NWConnection.State) {
    switch state {
    case .ready:
      // Without a certificate that was checked here nothing is written.
      guard certificate != nil, !over, opening != nil else { return settle(.stranger) }
      connection.send(content: Data(request.utf8), completion: .idempotent)
      receive()
    // NWConnection would try again by itself without an end; when to try again is for computers.ts to say.
    case .waiting(let error), .failed(let error): fail(error)
    default: break
    }
  }

  private func fail(_ error: NWError) {
    if opening != nil { settle(stranger ? .stranger : .unreachable("\(error)", denied: connection.currentPath?.unsatisfiedReason == .localNetworkDenied)) } else { finish(nil, "\(error)") }
  }

  private func receive() {
    connection.receive(minimumIncompleteLength: 1, maximumLength: 256 * 1024) { [weak self] data, _, ended, error in
      guard let self, !over else { return }
      if let data { take(data) }
      if over { return }
      if let error { return fail(error) }
      if ended { return end() }
      receive()
    }
  }

  private func take(_ data: Data) {
    if upgraded { return read(data) }
    head.append(data)
    guard let line = head.range(of: Data("\r\n\r\n".utf8)) else {
      if head.count > 16 * 1024 { settle(.unreachable("this is no worfy", denied: false)) }
      return
    }
    let lines = String(decoding: head[..<line.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
    let parts = lines[0].split(separator: " ")
    let rest = Data(head[line.upperBound...])
    guard parts.count >= 2, parts[0] == "HTTP/1.1", let status = Int(parts[1]) else { return settle(.unreachable("this is no worfy", denied: false)) }
    let headers = Dictionary(lines.dropFirst().compactMap { line -> (String, String)? in
      guard let colon = line.firstIndex(of: ":") else { return nil }
      return (line[..<colon].lowercased(), line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces))
    }, uniquingKeysWith: { first, _ in first })
    if status != 101 {
      self.status = status
      // The end of the body is where its length says, or where the connection ends (end()). Anybody may answer here while pairing: a
      // length below zero is none, and nobody is listened to for longer than a refusal can be.
      let length = headers["content-length"].flatMap(Int.init).flatMap { $0 >= 0 ? $0 : nil } ?? .max
      let end = min(length, 16 * 1024)
      if rest.count >= end { settle(.refused(status: status, body: body(rest.prefix(end)))) }
      return
    }
    let accept = Data(Insecure.SHA1.hash(data: Data((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").utf8))).base64EncodedString()
    guard headers["sec-websocket-accept"] == accept, let certificate else { return settle(.unreachable("this is no worfy", denied: false)) }
    upgraded = true
    head = Data()
    settle(.open(fingerprint: certificate))
    if !rest.isEmpty { read(rest) }
  }

  private func body(_ data: Data) -> String { String(decoding: data.prefix(1000), as: UTF8.self) }

  private func read(_ data: Data) {
    do {
      for frame in try reader.take(data) {
        switch frame {
        case .text(let text): heard(.message(text))
        case .ping(let body): connection.send(content: frameOf(10, body), completion: .idempotent)
        case .pong: heard(.pong)
        case .close(let code):
          connection.send(content: frameOf(8, Data()), completion: .idempotent)
          return finish(code, "closed by the computer")
        }
      }
      if reader.midway { part() }
    } catch { finish(nil, error.localizedDescription) }
  }

  private func part() {
    guard Date().timeIntervalSince(partAt) >= 1, !over else { return }
    partAt = Date()
    heard(.part)
  }

  /** The computer closed the connection. */
  private func end() {
    if let status, let line = head.range(of: Data("\r\n\r\n".utf8)) { return settle(.refused(status: status, body: body(head[line.upperBound...]))) }
    if opening != nil { settle(.unreachable("the connection ended", denied: false)) } else { finish(nil, "the connection ended") }
  }

  /** The end of the opening. */
  private func settle(_ opened: Opened) {
    guard let opening else { return }
    self.opening = nil
    if case .open = opened {} else { letGo() }
    opening(opened)
  }

  private func finish(_ code: UInt16?, _ why: String) {
    if opening != nil { return settle(.unreachable(why, denied: false)) }
    guard !over else { return }
    letGo()
    if upgraded { heard(.closed(code: code, why: why)) }
  }

  private func letGo() {
    over = true
    connection.stateUpdateHandler = nil
    // Not at once: the last frame may still be on its way.
    connection.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { [connection] _ in connection.cancel() })
    queue.asyncAfter(deadline: .now() + 2) { [connection] in connection.forceCancel() }
  }
}
