// What the app written in TypeScript sees of the Link: index.ts of this module has the same names with their types.
// JSON crosses as text: its shape is worfy's own (src/shared/ipc), and this module has no opinion about it.
import ExpoModulesCore
import UIKit

public class WorfyLinkModule: Module {
  private lazy var phone = Phone { [weak self] name, body in self?.sendEvent(name, body) }

  public func definition() -> ModuleDefinition {
    Name("WorfyLink")
    Events("state", "message")
    OnCreate {
      TypedText.keep
      TypedText.hitch
    }
    // The UI tests start the app so: it shows the made-up computer of src/demo/ and opens no connection.
    Constant("demo") { ProcessInfo.processInfo.environment["WORFY_DEMO"] == "1" }

    AsyncFunction("current") { [phone] () async -> [String: String]? in await phone.current() }
    AsyncFunction("pair") { [phone] (address: String, code: String) async throws -> Void in try await told { try await phone.pair(address, code) } }
    AsyncFunction("connect") { [phone] () async -> Void in await phone.connect() }
    AsyncFunction("disconnect") { [phone] () async -> Void in await phone.disconnect() }
    AsyncFunction("forget") { [phone] () async -> Void in await phone.forget() }
    AsyncFunction("invoke") { [phone] (channel: String, input: String?) async throws -> String in try await told { try await phone.invoke(channel, input) } }
  }
}

/** The words of an error for the person: Expo shows the reason of its own Exception only. */
private func told<Value>(_ act: () async throws -> Value) async throws -> Value {
  do { return try await act() } catch { throw Exception(name: "LinkError", description: error.localizedDescription, code: "ERR_LINK") }
}

/** The one paired computer and the one connection to it. */
@MainActor
private final class Phone {
  private let tell: @Sendable (_ name: String, _ body: [String: Any]) -> Void
  private var computer = Vault.read()
  private var link: ComputerLink?
  /** Counts the connections, so that the end of an old one says nothing about the one after it. */
  private var turn = 0
  private var busy = false

  nonisolated init(_ tell: @escaping @Sendable (String, [String: Any]) -> Void) { self.tell = tell }

  func current() -> [String: String]? { computer.map { ["name": $0.name, "address": $0.address.text] } }

  func pair(_ text: String, _ code: String) async throws {
    guard let address = Address(text) else { throw LinkError("Type the address as host:port") }
    let computer = try await worfyPair(address, code, UIDevice.current.name)
    try Vault.write(computer)
    await disconnect()
    self.computer = computer
  }

  func connect() async {
    guard let computer, link == nil, !busy else { return }
    busy = true
    defer { busy = false }
    turn += 1
    let mine = turn
    say("connecting")
    do {
      let tell = tell
      let opened = try await ComputerLink.open(computer, phoneName: UIDevice.current.name, heard: { channel, payload in
        tell("message", ["channel": channel, "json": text(of: payload)])
      }, closed: { [weak self] error in
        Task { @MainActor in self?.dropped(mine, error) }
      })
      guard mine == turn else { return await opened.close() }
      link = opened
      say("on")
    } catch { if mine == turn { say("failed", error.localizedDescription) } }
  }

  private func dropped(_ which: Int, _ error: Error) {
    guard which == turn else { return }
    // It may end before `connect` has it in hand: then `connect` lets go of it.
    turn += 1
    link = nil
    say("failed", error.localizedDescription)
  }

  func disconnect() async {
    turn += 1
    await link?.close()
    link = nil
    say("off")
  }

  func forget() async {
    await disconnect()
    Vault.clear()
    computer = nil
  }

  func invoke(_ channel: String, _ input: String?) async throws -> String {
    guard let link else { throw LinkError("Not connected") }
    let given = try input.map { try JSONSerialization.jsonObject(with: Data($0.utf8), options: .fragmentsAllowed) }
    let answer = try await link.call(channel, given, as: Json.self)
    return String(decoding: try JSONEncoder().encode(answer ?? .null), as: UTF8.self)
  }

  private func say(_ state: String, _ why: String? = nil) { tell("state", ["state": state, "why": why ?? ""]) }
}

private func worfyPair(_ address: Address, _ code: String, _ name: String) async throws -> PairedComputer { try await pair(with: address, code: code, phoneName: name) }

private func text(of payload: Any?) -> String {
  guard let payload, let data = try? JSONSerialization.data(withJSONObject: payload, options: .fragmentsAllowed) else { return "null" }
  return String(decoding: data, as: UTF8.self)
}

/** Any JSON, through the typed `call` of ComputerLink. */
private enum Json: Codable, Sendable {
  case null, bool(Bool), number(Double), text(String), list([Json]), object([String: Json])

  init(from decoder: Decoder) throws {
    let value = try decoder.singleValueContainer()
    if value.decodeNil() { self = .null }
    else if let it = try? value.decode(Bool.self) { self = .bool(it) }
    else if let it = try? value.decode(Double.self) { self = .number(it) }
    else if let it = try? value.decode(String.self) { self = .text(it) }
    else if let it = try? value.decode([Json].self) { self = .list(it) }
    else { self = .object(try value.decode([String: Json].self)) }
  }

  func encode(to encoder: Encoder) throws {
    var out = encoder.singleValueContainer()
    switch self {
    case .null: try out.encodeNil()
    case .bool(let it): try out.encode(it)
    case .number(let it): try out.encode(it)
    case .text(let it): try out.encode(it)
    case .list(let it): try out.encode(it)
    case .object(let it): try out.encode(it)
    }
  }
}
