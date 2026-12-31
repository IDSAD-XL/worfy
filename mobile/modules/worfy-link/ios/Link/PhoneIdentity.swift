// The phone's own key and its self-signed certificate: worfy knows the phone by the SHA-256 of it.
import CryptoKit
import Foundation
import Security

public struct PhoneIdentity {
  let key: P256.Signing.PrivateKey
  let certificate: Data

  /** The SHA-256 of the certificate: how a computer knows the phone. */
  public var fingerprint: Data { Data(SHA256.hash(data: certificate)) }

  /** What the Keychain keeps. */
  public var stored: [Data] { [key.x963Representation, certificate] }

  public init(stored: [Data]) throws {
    guard stored.count == 2 else { throw LinkError("The key of the phone cannot be read") }
    self.init(key: try P256.Signing.PrivateKey(x963Representation: stored[0]), certificate: stored[1])
  }

  private init(key: P256.Signing.PrivateKey, certificate: Data) { (self.key, self.certificate) = (key, certificate) }

  public static func fresh(id: String, now: Date = Date()) throws -> PhoneIdentity {
    let key = P256.Signing.PrivateKey()
    let algorithm = der(0x30, der(0x06, Data([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02])))
    let name = der(0x30, der(0x31, der(0x30, der(0x06, Data([0x55, 0x04, 0x03])) + der(0x0c, Data("worfy phone \(id)".utf8)))))
    let day: TimeInterval = 24 * 60 * 60
    var serial = SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) }
    serial[0] = serial[0] & 0x3f | 0x40
    let curve = der(0x30, der(0x06, Data([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01])) + der(0x06, Data([0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07])))
    let body = der(0x30,
      der(0xa0, der(0x02, Data([2])))
        + der(0x02, serial)
        + algorithm + name
        + der(0x30, time(now - day) + time(now + 20 * 365 * day))
        + name
        + der(0x30, curve + der(0x03, Data([0]) + key.publicKey.x963Representation)))
    let signature = try key.signature(for: body).derRepresentation
    return PhoneIdentity(key: key, certificate: der(0x30, body + algorithm + der(0x03, Data([0]) + signature)))
  }

  func identity() throws -> sec_identity_t {
    var error: Unmanaged<CFError>?
    let attributes = [kSecAttrKeyType: kSecAttrKeyTypeECSECPrimeRandom, kSecAttrKeyClass: kSecAttrKeyClassPrivate] as CFDictionary
    guard
      let secret = SecKeyCreateWithData(key.x963Representation as CFData, attributes, &error),
      let certificate = SecCertificateCreateWithData(nil, certificate as CFData),
      let pair = SecIdentityCreate(nil, certificate, secret),
      let identity = sec_identity_create(pair)
    else { throw LinkError("The certificate of the phone cannot be used") }
    return identity
  }
}

private func der(_ tag: UInt8, _ content: Data) -> Data {
  let count = content.count
  let length = count < 128 ? Data([UInt8(count)]) : count < 256 ? Data([0x81, UInt8(count)]) : Data([0x82, UInt8(count >> 8), UInt8(count & 255)])
  return Data([tag]) + length + content
}

private func time(_ date: Date) -> Data {
  let format = DateFormatter()
  format.locale = Locale(identifier: "en_US_POSIX")
  format.timeZone = TimeZone(identifier: "UTC")
  format.dateFormat = "yyyyMMddHHmmss'Z'"
  return der(0x18, Data(format.string(from: date).utf8))
}
