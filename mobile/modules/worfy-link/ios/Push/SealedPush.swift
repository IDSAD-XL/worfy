// Opens what a computer has sealed for this phone. The format is told once, in src/shared/phone-push.ts, which seals it;
// Tests/sealed-pushes.json holds both sides to it. This folder belongs to the app and to its extension (targets/push): nothing here
// may ask for Expo or for the rest of the module.
import CryptoKit
import Foundation

/** PushInside of src/shared/phone-push.ts, with what the phone needs of it. */
struct PushInside: Decodable, Equatable {
  let computer: String
  let project: String
  let ask: String?
  let kind: String
  let title: String
  let text: String
  let waits: Int
}

enum SealedPush {
  /** Why it did not open is nobody's business: the person sees the same line for every reason, and no log has it. */
  struct Closed: Error {}

  private static let version: UInt8 = 1
  private static let around = 1 + 12 + 16

  static func open(_ text: String, key: Data) throws -> PushInside {
    guard key.count == PushKey.bytes, let all = Data(base64Encoded: text), all.first == version, all.count > around else { throw Closed() }
    let box = try AES.GCM.SealedBox(combined: all.dropFirst())
    let plain = try AES.GCM.open(box, using: SymmetricKey(data: key), authenticating: all.prefix(1))
    return try JSONDecoder().decode(PushInside.self, from: plain)
  }
}
