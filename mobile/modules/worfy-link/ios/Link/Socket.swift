// One WebSocket to worfy's Link server: TLS 1.3 with the phone's certificate, the computer known by the SHA-256 of its own
// (never by the system's trust), the version header, text frames of JSON.
import CryptoKit
import Foundation
import Network
import Security

public struct LinkError: LocalizedError, Equatable {
  public let message: String
  init(_ message: String) { self.message = message }
  public var errorDescription: String? { message }
}

public struct Address: Codable, Equatable, Sendable {
  public var host: String
  public var port: UInt16

  /** `host:port`, an IPv6 address in brackets. */
  public init?(_ text: String) {
    let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let colon = text.lastIndex(of: ":"), let port = UInt16(text[text.index(after: colon)...]), port > 0 else { return nil }
    let host = text[..<colon].trimmingCharacters(in: CharacterSet(charactersIn: "[]"))
    guard !host.isEmpty else { return nil }
    self.host = host
    self.port = port
  }
}

final class Socket {
  static let protocolVersion = 3
  private let connection: NWConnection
  private let queue = DispatchQueue(label: "worfy.link")

  /** `pin`: the SHA-256 of the computer's certificate; nil only while pairing, where SPAKE2 holds it. */
  private init(_ address: Address, path: String, identity: PhoneIdentity, pin: Data?, token: String?) throws {
    let tls = NWProtocolTLS.Options()
    let security = tls.securityProtocolOptions
    sec_protocol_options_set_min_tls_protocol_version(security, .TLSv13)
    sec_protocol_options_set_local_identity(security, try identity.identity())
    let box = Box()
    sec_protocol_options_set_verify_block(security, { _, trust, complete in
      let chain = SecTrustCopyCertificateChain(sec_trust_copy_ref(trust).takeRetainedValue()) as? [SecCertificate]
      guard let certificate = chain?.first.map({ SecCertificateCopyData($0) as Data }) else { return complete(false) }
      box.certificate = certificate
      complete(pin == nil || Data(SHA256.hash(data: certificate)) == pin)
    }, queue)
    let web = NWProtocolWebSocket.Options()
    web.autoReplyPing = true
    web.maximumMessageSize = 16 * 1024 * 1024
    let host = address.host.contains(":") ? "[\(address.host)]" : address.host
    // Network.framework writes a Host without the port, and worfy asks for one that names it (src/main/link/checks.ts).
    var headers = [(name: "x-worfy-link-protocol", value: String(Socket.protocolVersion)), (name: "Host", value: "\(host):\(address.port)")]
    if let token { headers.append((name: "Authorization", value: "Bearer \(token)")) }
    web.setAdditionalHeaders(headers)
    let parameters = NWParameters(tls: tls)
    parameters.defaultProtocolStack.applicationProtocols.insert(web, at: 0)
    guard let url = URL(string: "wss://\(host):\(address.port)\(path)") else { throw LinkError("The address is not right") }
    connection = NWConnection(to: .url(url), using: parameters)
    self.box = box
  }

  private final class Box: @unchecked Sendable { var certificate: Data? }
  private let box: Box

  /** The DER of the certificate the computer showed, once the handshake is over. */
  var peerCertificate: Data { box.certificate ?? Data() }

  static func open(_ address: Address, path: String, identity: PhoneIdentity, pin: Data?, token: String? = nil, within: TimeInterval = 15) async throws -> Socket {
    let socket = try Socket(address, path: path, identity: identity, pin: pin, token: token)
    let connection = socket.connection
    do {
      try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
        var waiting = true
        let finish = { (result: Result<Void, Error>) in
          guard waiting else { return }
          waiting = false
          done.resume(with: result)
        }
        connection.stateUpdateHandler = { state in
          switch state {
          case .ready: finish(.success(()))
          case .failed(let error): finish(.failure(LinkError("The computer refused the connection: \(error)")))
          // NWConnection would try again by itself without an end; here the person decides.
          case .waiting(let error): finish(.failure(LinkError("The computer cannot be reached: \(error)")))
          case .cancelled: finish(.failure(LinkError("The connection was closed")))
          default: break
          }
        }
        connection.start(queue: socket.queue)
        socket.queue.asyncAfter(deadline: .now() + within) { finish(.failure(LinkError("The computer did not answer in \(Int(within)) s"))) }
      }
    } catch {
      connection.cancel()
      throw error
    }
    return socket
  }

  func send(_ json: Data) async throws {
    let context = NWConnection.ContentContext(identifier: "text", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)])
    try await withCheckedThrowingContinuation { (done: CheckedContinuation<Void, Error>) in
      connection.send(content: json, contentContext: context, completion: .contentProcessed { error in
        if let error { done.resume(throwing: LinkError("Nothing was sent: \(error)")) } else { done.resume() }
      })
    }
  }

  func receive() async throws -> Data {
    while true {
      let (data, metadata): (Data?, NWProtocolWebSocket.Metadata?) = try await withCheckedThrowingContinuation { done in
        connection.receiveMessage { data, context, _, error in
          if let error { return done.resume(throwing: LinkError("The connection broke off: \(error)")) }
          done.resume(returning: (data, context?.protocolMetadata(definition: NWProtocolWebSocket.definition) as? NWProtocolWebSocket.Metadata))
        }
      }
      guard let metadata else { throw LinkError("The computer closed the connection") }
      switch metadata.opcode {
      case .text: return data ?? Data()
      case .close: throw LinkError("The computer closed the connection\(Socket.words(metadata.closeCode))")
      default: continue
      }
    }
  }

  private static func words(_ code: NWProtocolWebSocket.CloseCode) -> String {
    if case .privateCode(let number) = code { return " (\(number))" }
    return ""
  }

  func close() {
    let metadata = NWProtocolWebSocket.Metadata(opcode: .close)
    metadata.closeCode = .protocolCode(.normalClosure)
    let connection = connection
    connection.send(content: Data("linked".utf8), contentContext: .init(identifier: "close", metadata: [metadata]), completion: .contentProcessed { _ in connection.cancel() })
  }
}
