import Foundation
import OSLog
import Security

/**
 * What the Keychain of this phone keeps: the phone's own key, and of each computer its token and certificate. Only on this phone,
 * only while it is unlocked, in no backup. iOS keeps it when the app is deleted (README.md, "What stays on the phone").
 *
 * No query here names a group. iOS then adds an item to the first group of the entitlements (app.config.ts), which is the app's own
 * id: where it was before the app shared a group with its extension, and where the extension cannot read. Push/PushKey.swift has the
 * one item of the shared group.
 */
enum Vault {
  struct Computer: Codable {
    var token: String
    var fingerprint: String
    /** The words of src/link/computers.ts about it. */
    var about: String
  }
  struct Own: Codable {
    let id: String
    let stored: [Data]
  }

  private static let phone = "worfy-link.phone"
  private static let computers = "worfy-link.computers"

  /** The key and the id of this phone: made at the first use and never again, so that it stays one phone to every computer. */
  static func own() throws -> Own {
    if let data = try read(phone, "phone") { return try JSONDecoder().decode(Own.self, from: data) }
    let id = UUID().uuidString.lowercased()
    let own = Own(id: id, stored: try PhoneIdentity.fresh(id: id).stored)
    try write(phone, "phone", try JSONEncoder().encode(own))
    return own
  }

  static func computer(_ id: String) throws -> Computer? { try read(computers, id).map { try JSONDecoder().decode(Computer.self, from: $0) } }
  static func keep(_ id: String, _ computer: Computer) throws { try write(computers, id, try JSONEncoder().encode(computer)) }

  static func all() throws -> [(id: String, computer: Computer)] {
    var found: CFTypeRef?
    let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: computers, kSecMatchLimit: kSecMatchLimitAll, kSecReturnAttributes: true, kSecReturnData: true]
    let status = KeychainCalls.now.copy(query as CFDictionary, &found)
    if status == errSecItemNotFound { return [] }
    guard status == errSecSuccess, let items = found as? [[CFString: Any]] else { throw unread(status) }
    return try items.compactMap { item in
      guard let id = item[kSecAttrAccount] as? String, let data = item[kSecValueData] as? Data else { return nil }
      return (id, try JSONDecoder().decode(Computer.self, from: data))
    }
  }

  static func drop(_ id: String) throws {
    let status = KeychainCalls.now.delete(item(computers, id) as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw failed("The phone could not delete the link", status) }
  }

  private static func item(_ service: String, _ account: String) -> [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: account] }
  /** Not the same as "there is none": a locked phone gives nothing either. */
  private static func unread(_ status: OSStatus) -> LinkError { failed("The Keychain of the phone cannot be read", status) }
  /** The words are for the person, the number is for the log. */
  private static func failed(_ words: String, _ status: OSStatus) -> LinkError {
    Logger(subsystem: "worfy", category: "link").error("\(words, privacy: .public): \(status, privacy: .public)")
    return LinkError(words)
  }

  private static func read(_ service: String, _ account: String) throws -> Data? {
    var found: CFTypeRef?
    let status = KeychainCalls.now.copy(item(service, account).merging([kSecReturnData: true]) { $1 } as CFDictionary, &found)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = found as? Data else { throw unread(status) }
    return data
  }

  private static func write(_ service: String, _ account: String, _ data: Data) throws {
    let query = item(service, account)
    var status = KeychainCalls.now.update(query as CFDictionary, [kSecValueData: data] as CFDictionary)
    if status == errSecItemNotFound { status = KeychainCalls.now.add(query.merging([kSecValueData: data, kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { $1 } as CFDictionary, nil) }
    guard status == errSecSuccess else { throw failed("The phone could not keep the link", status) }
  }
}

/** The files of the app: encrypted while the phone is locked, in no backup, gone with the app. */
enum Files {
  private static func folder() throws -> URL {
    var folder = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true).appendingPathComponent("worfy", isDirectory: true)
    if !FileManager.default.fileExists(atPath: folder.path) {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try folder.setResourceValues(values)
    }
    return folder
  }

  static func read(_ name: String) throws -> String? {
    let file = try folder().appendingPathComponent(name)
    return FileManager.default.fileExists(atPath: file.path) ? try String(contentsOf: file, encoding: .utf8) : nil
  }

  static func write(_ name: String, _ text: String?) throws {
    let file = try folder().appendingPathComponent(name)
    if let text { try Data(text.utf8).write(to: file, options: [.atomic, .completeFileProtection]) } else if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
  }
}
