// Pairing by the 6-digit code: SPAKE2 of RFC 9382 for P-256, with SHA-256, HKDF and HMAC, as src/main/link/pairing.ts of
// worfy does it. The phone is A.
import CommonCrypto
import CryptoKit
import Foundation

enum Spake2 {
  static let m = Point(Data(hex: "02886e2f97ace46e55ba9dd7242579f2993b64e16ef3dcab95afd497333d8fa12f"))!
  static let n = Point(Data(hex: "03d8bbd6c639c62937b04d997f38c3770719c629d7014d49a24b4f98baa1292b49"))!

  enum Role { case a, b }

  struct Keys: Equatable {
    let ke: Data
    let kcA: Data
    let kcB: Data
    let confirmA: Data
    let confirmB: Data
  }

  /** 1 up to the order, evenly. */
  static func randomScalar() -> U256 {
    while true {
      let bytes = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
      let value = U256(bytes)
      if !value.isZero, value < Point.order.m { return value }
    }
  }

  static func scalar(ofCode code: String) -> U256 {
    Point.order.reduce(scrypt(Data(code.utf8), salt: Data("worfy-link pairing code".utf8), n: 1 << 14, r: 8, length: 40))
  }

  static func share(_ role: Role, w: U256, secret: U256) -> Data {
    (w * (role == .a ? m : n) + secret * Point.base).uncompressed
  }

  /** nil: the other side's share is no point of the curve, or gives no key. */
  static func finish(_ role: Role, w: U256, secret: U256, ownShare: Data, peerShare: Data, idA: Data, idB: Data, aad: Data) -> Keys? {
    guard peerShare.count == 65, let peer = Point(peerShare) else { return nil }
    let shared = peer + (w * (role == .a ? n : m)).negated
    let k = secret * shared
    guard k != .identity else { return nil }
    let (pA, pB) = role == .a ? (ownShare, peerShare) : (peerShare, ownShare)
    var transcript = Data()
    for field in [idA, idB, pA, pB, k.uncompressed, w.bytes] {
      withUnsafeBytes(of: UInt64(field.count).littleEndian) { transcript.append(contentsOf: $0) }
      transcript.append(field)
    }
    let digest = Data(SHA256.hash(data: transcript))
    let confirmation = HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: digest[16..<32]), info: Data("ConfirmationKeys".utf8) + aad, outputByteCount: 32).withUnsafeBytes { Data($0) }
    let (kcA, kcB) = (Data(confirmation[0..<16]), Data(confirmation[16..<32]))
    let mac = { (key: Data) in Data(HMAC<SHA256>.authenticationCode(for: transcript, using: SymmetricKey(data: key))) }
    return Keys(ke: Data(digest[0..<16]), kcA: kcA, kcB: kcB, confirmA: mac(kcA), confirmB: mac(kcB))
  }
}

/** scrypt of RFC 7914 with p = 1. */
func scrypt(_ password: Data, salt: Data, n: Int, r: Int, length: Int) -> Data {
  let block = 128 * r
  let words = block / 4
  var x = pbkdf2(password, salt: salt, length: block).withUnsafeBytes { Array($0.bindMemory(to: UInt32.self)).map(UInt32.init(littleEndian:)) }
  var v = [UInt32](repeating: 0, count: n * words)
  var y = [UInt32](repeating: 0, count: words)
  v.withUnsafeMutableBufferPointer { v in
    x.withUnsafeMutableBufferPointer { x in
      y.withUnsafeMutableBufferPointer { y in
        for i in 0..<n {
          for j in 0..<words { v[i * words + j] = x[j] }
          mix(x, y, r)
        }
        for _ in 0..<n {
          let j = Int(x[words - 16]) & (n - 1)
          for k in 0..<words { x[k] ^= v[j * words + k] }
          mix(x, y, r)
        }
      }
    }
  }
  let mixed = x.map(\.littleEndian).withUnsafeBytes { Data($0) }
  return pbkdf2(password, salt: mixed, length: length)
}

/** BlockMix with Salsa20/8 over `b` of 2r blocks; `y` is room for the result. */
private func mix(_ b: UnsafeMutableBufferPointer<UInt32>, _ y: UnsafeMutableBufferPointer<UInt32>, _ r: Int) {
  withUnsafeTemporaryAllocation(of: UInt32.self, capacity: 32) { room in
    let (x, z) = (UnsafeMutableBufferPointer(rebasing: room[0..<16]), UnsafeMutableBufferPointer(rebasing: room[16..<32]))
    for i in 0..<16 { x[i] = b[(2 * r - 1) * 16 + i] }
    for block in 0..<(2 * r) {
      for i in 0..<16 { x[i] ^= b[block * 16 + i]; z[i] = x[i] }
      for _ in 0..<4 {
        for (a, c, d, e) in [(0, 4, 8, 12), (5, 9, 13, 1), (10, 14, 2, 6), (15, 3, 7, 11), (0, 1, 2, 3), (5, 6, 7, 4), (10, 11, 8, 9), (15, 12, 13, 14)] {
          z[c] ^= rotate(z[a] &+ z[e], 7)
          z[d] ^= rotate(z[c] &+ z[a], 9)
          z[e] ^= rotate(z[d] &+ z[c], 13)
          z[a] ^= rotate(z[e] &+ z[d], 18)
        }
      }
      let target = (block / 2 + (block % 2) * r) * 16
      for i in 0..<16 { x[i] = x[i] &+ z[i]; y[target + i] = x[i] }
    }
    for i in 0..<(32 * r) { b[i] = y[i] }
  }
}

@inline(__always) private func rotate(_ value: UInt32, _ by: UInt32) -> UInt32 { (value << by) | (value >> (32 - by)) }

private func pbkdf2(_ password: Data, salt: Data, length: Int) -> Data {
  var out = Data(count: length)
  let status = out.withUnsafeMutableBytes { out in
    password.withUnsafeBytes { password in
      salt.withUnsafeBytes { salt in
        CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), password.baseAddress?.assumingMemoryBound(to: Int8.self), password.count, salt.baseAddress?.assumingMemoryBound(to: UInt8.self), salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256), 1, out.baseAddress!.assumingMemoryBound(to: UInt8.self), length)
      }
    }
  }
  precondition(status == kCCSuccess)
  return out
}
