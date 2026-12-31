// The key a computer seals its pushes with: made on this phone, once. It lies in a group of the Keychain that the extension reads
// too, and it is the only thing there: the keys of the links stay in the group of the app alone (Vault.swift).
import CryptoKit
import Foundation
import Security

/** The four calls of the Keychain. A test puts one of its own in their place, with the rules iOS has for groups. */
struct KeychainCalls {
  var copy: (CFDictionary, UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus = SecItemCopyMatching
  var add: (CFDictionary, UnsafeMutablePointer<CFTypeRef?>?) -> OSStatus = SecItemAdd
  var update: (CFDictionary, CFDictionary) -> OSStatus = SecItemUpdate
  var delete: (CFDictionary) -> OSStatus = SecItemDelete

  nonisolated(unsafe) static var now = KeychainCalls()
}

enum PushKey {
  static let bytes = 32

  struct Unread: Error { let status: OSStatus }

  /** The group both programs name in their entitlements; Info.plist of each has it with the prefix of the team, which no code knows. */
  static var group: String { Bundle.main.object(forInfoDictionaryKey: "WorfyPushGroup") as? String ?? "" }

  /** nil: there is none. A phone that was not unlocked since it started throws: that is not the same. */
  static func read(in group: String = group) throws -> Data? {
    var found: CFTypeRef?
    let status = KeychainCalls.now.copy(item(group).merging([kSecReturnData: true]) { $1 } as CFDictionary, &found)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let key = found as? Data else { throw Unread(status: status) }
    return key
  }

  /** The key of this phone, made at the first use. One that is there and cannot be read is never replaced: computers have it. */
  static func own(in group: String = group) throws -> Data {
    if let key = try read(in: group) { return key }
    let key = SymmetricKey(size: .init(bitCount: 8 * bytes)).withUnsafeBytes { Data($0) }
    // Readable from the first unlocking after a start on: a push comes to a locked phone.
    let status = KeychainCalls.now.add(item(group).merging([kSecValueData: key, kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly]) { $1 } as CFDictionary, nil)
    // Somebody was quicker, the other half of the app say: then theirs is the key.
    if status == errSecDuplicateItem, let key = try read(in: group) { return key }
    guard status == errSecSuccess else { throw Unread(status: status) }
    return key
  }

  private static func item(_ group: String) -> [CFString: Any] {
    [kSecClass: kSecClassGenericPassword, kSecAttrService: "worfy-push.key", kSecAttrAccount: "phone", kSecAttrAccessGroup: group]
  }
}
