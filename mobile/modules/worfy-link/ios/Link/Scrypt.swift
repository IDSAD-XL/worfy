// scrypt of RFC 7914 with p = 1. It is here and not in JavaScript because the engine of the app has no compiler at run time:
// there it takes about forty times as long (the numbers: the result of worfy-mobile ticket 03).
import CommonCrypto
import Foundation

public func scrypt(_ password: Data, salt: Data, n: Int, r: Int, length: Int) -> Data {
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
