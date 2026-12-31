import Foundation
import Security

/** The paired computer in the Keychain of this phone, never in a backup. */
enum Vault {
  private static let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: "worfy-link", kSecAttrAccount: "computer"]

  static func read() -> PairedComputer? {
    var found: CFTypeRef?
    guard SecItemCopyMatching(query.merging([kSecReturnData: true]) { $1 } as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
    return try? JSONDecoder().decode(PairedComputer.self, from: data)
  }

  static func write(_ computer: PairedComputer) throws {
    clear()
    let item = query.merging([kSecValueData: try JSONEncoder().encode(computer), kSecAttrAccessible: kSecAttrAccessibleWhenUnlockedThisDeviceOnly]) { $1 }
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else { throw VaultError(status: status) }
  }

  static func clear() { SecItemDelete(query as CFDictionary) }

  struct VaultError: LocalizedError {
    let status: OSStatus
    var errorDescription: String? { "The phone could not keep the link (\(status))" }
  }
}
