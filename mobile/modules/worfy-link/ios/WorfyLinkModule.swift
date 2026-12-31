// What the app written in TypeScript sees of the Link: src/link/wire.ts has the same names and says what each call does. This
// module moves text and keeps secrets; what the two sides say to each other is TypeScript.
import ExpoModulesCore
import UIKit

struct OpenOptions: Record {
  @Field var address = ""
  @Field var path = ""
  @Field var `protocol` = 0
  /** In ms. */
  @Field var within = 0.0
  @Field var computer: String?
}

struct SecretsRecord: Record {
  @Field var token = ""
  @Field var fingerprint = ""
}

public class WorfyLinkModule: Module {
  private lazy var sockets = Sockets { [weak self] name, body in self?.sendEvent(name, body) }
  private lazy var browser = NearbyBrowser { [weak self] computers in
    self?.sendEvent("nearby", ["computers": computers.map { ["id": $0.id, "name": $0.name, "address": $0.address, "protocol": $0.version as Any? ?? NSNull()] }])
  }
  private var network: NetworkWatch?

  public func definition() -> ModuleDefinition {
    Name("WorfyLink")
    Events("message", "part", "pong", "closed", "nearby", "network")
    OnCreate {
      TypedText.keep
      TypedText.hitch
    }
    // The UI tests start the app so: it shows made-up computers (src/demo/) and opens no connection.
    Constant("demo") { ProcessInfo.processInfo.environment["WORFY_DEMO"] ?? "" }
    // A person who measures starts it so: a chat then says how soon it was there (src/data/use-measure.ts).
    Constant("measure") { ProcessInfo.processInfo.environment["WORFY_MEASURE"] == "1" }

    OnStartObserving("network") { self.network = NetworkWatch { [weak self] in self?.sendEvent("network", [:]) } }
    OnStopObserving("network") { self.network = nil }

    AsyncFunction("phone") { () async throws -> [String: String] in
      let own = try told { try Vault.own() }
      let identity = try told { try PhoneIdentity(stored: own.stored) }
      return ["id": own.id, "name": await UIDevice.current.name, "fingerprint": identity.fingerprint.hex]
    }
    Function("random") { (bytes: Int) in randomBytes(bytes).hex }
    AsyncFunction("scrypt") { (password: String, salt: String, bytes: Int) in scrypt(Data(password.utf8), salt: Data(salt.utf8), n: 1 << 14, r: 8, length: bytes).hex }

    AsyncFunction("open") { [sockets] (number: Int, to: OpenOptions) async throws -> [String: Any] in try await sockets.open(number, to) }
    Function("send") { [sockets] (number: Int, text: String) in sockets[number]?.send(text) }
    Function("ping") { [sockets] (number: Int) in sockets[number]?.ping() }
    Function("close") { [sockets] (number: Int, code: Int, reason: String) in sockets[number]?.close(UInt16(clamping: code), reason) }

    AsyncFunction("kept") { try told { try Vault.all().map { ["id": $0.id, "about": $0.computer.about] } } }
    AsyncFunction("keep") { (id: String, about: String, secrets: SecretsRecord?) in
      try told {
        guard var computer = try secrets.map({ Vault.Computer(token: $0.token, fingerprint: $0.fingerprint, about: about) }) ?? Vault.computer(id) else { throw LinkError("The phone is not linked with the computer") }
        computer.about = about
        try Vault.keep(id, computer)
      }
    }
    AsyncFunction("drop") { (id: String) in try told { try Vault.drop(id) } }
    AsyncFunction("read") { (name: String) in try told { try Files.read(name) } }
    AsyncFunction("write") { (name: String, text: String?) in try told { try Files.write(name, text) } }
    Function("browse") { [browser] (on: Bool) in browser.browse(on) }
    // By the main queue, not by a Task: an "off" never overtakes the "on" before it.
    Function("awake") { (on: Bool) in DispatchQueue.main.async { MainActor.assumeIsolated { Awake.shared.stay(on) } } }
  }
}

/** iOS stops an app a few seconds after the person has left it. While this is on, it may end what it does: an answer on its way. */
@MainActor private final class Awake {
  static let shared = Awake()
  private var task = UIBackgroundTaskIdentifier.invalid

  func stay(_ on: Bool) {
    if on, task == .invalid {
      // iOS ends an app that does not give the time back when it is over.
      task = UIApplication.shared.beginBackgroundTask { [weak self] in self?.stay(false) }
    } else if !on, task != .invalid {
      UIApplication.shared.endBackgroundTask(task)
      task = .invalid
    }
  }
}

/** The words of an error for the person: Expo shows the reason of its own Exception only. */
private func told<Value>(_ act: () throws -> Value) throws -> Value {
  do { return try act() } catch { throw Exception(name: "LinkError", description: error.localizedDescription, code: "ERR_LINK") }
}

/** The open sockets by the numbers JavaScript gave them. */
private final class Sockets: @unchecked Sendable {
  private let tell: @Sendable (_ name: String, _ body: [String: Any]) -> Void
  private let lock = NSLock()
  private var open: [Int: Socket] = [:]

  init(_ tell: @escaping @Sendable (String, [String: Any]) -> Void) { self.tell = tell }

  private(set) subscript(number: Int) -> Socket? {
    get { lock.withLock { open[number] } }
    set { lock.withLock { open[number] = newValue } }
  }

  func open(_ number: Int, _ to: OpenOptions) async throws -> [String: Any] {
    let socket = try told {
      guard let address = Address(to.address) else { throw LinkError("Type the address as host:port") }
      // The token is read here and goes nowhere but into the socket, which holds it back until the certificate is right.
      let known = try to.computer.map { id in
        guard let computer = try Vault.computer(id), let pin = Data(hexadecimal: computer.fingerprint) else { throw LinkError("The phone is not linked with the computer") }
        return (pin: pin, token: computer.token)
      }
      return try Socket(address, path: to.path, protocolVersion: to.protocol, identity: PhoneIdentity(stored: Vault.own().stored), pin: known?.pin, token: known?.token) { [weak self] event in
        guard let self else { return }
        switch event {
        case .message(let text): tell("message", ["socket": number, "text": text])
        case .part: tell("part", ["socket": number])
        case .pong: tell("pong", ["socket": number])
        case .closed(let code, let why):
          self[number] = nil
          tell("closed", ["socket": number, "code": code.map { Int($0) } as Any? ?? NSNull(), "why": why])
        }
      }
    }
    self[number] = socket
    let opened = await socket.open(within: to.within / 1000)
    if case .open(let fingerprint) = opened { return ["how": "open", "fingerprint": fingerprint.hex] }
    self[number] = nil
    switch opened {
    case .refused(let status, let body): return ["how": "refused", "status": status, "body": body]
    case .stranger: return ["how": "stranger"]
    case .unreachable(let why, let denied): return ["how": "unreachable", "why": why, "denied": denied]
    case .open: return [:]
    }
  }
}
