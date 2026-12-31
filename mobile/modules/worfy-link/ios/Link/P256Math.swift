// Points of P-256, which CryptoKit does not add or multiply for us. The code of the trial: right by the RFC's test vectors, NOT
// constant in time. worfy-mobile ticket 03 pairs with @noble/curves, as worfy does, and takes this file out.
import Foundation

/** 256 bits, least significant word first. */
struct U256: Equatable {
  var w: (UInt64, UInt64, UInt64, UInt64)
  static let zero = U256(w: (0, 0, 0, 0))
  static let one = U256(w: (1, 0, 0, 0))
  static func == (a: U256, b: U256) -> Bool { a.w.0 == b.w.0 && a.w.1 == b.w.1 && a.w.2 == b.w.2 && a.w.3 == b.w.3 }
  var isZero: Bool { self == .zero }

  init(w: (UInt64, UInt64, UInt64, UInt64)) { self.w = w }

  /** From up to 32 bytes, most significant first. */
  init(_ bytes: some Collection<UInt8>) {
    precondition(bytes.count <= 32)
    var words: [UInt64] = [0, 0, 0, 0]
    for (at, byte) in bytes.reversed().enumerated() { words[at / 8] |= UInt64(byte) << (8 * UInt64(at % 8)) }
    w = (words[0], words[1], words[2], words[3])
  }

  init(hex: String) { self.init(Data(hex: hex)) }

  var words: [UInt64] { [w.0, w.1, w.2, w.3] }
  init(words: [UInt64]) { w = (words[0], words[1], words[2], words[3]) }

  /** 32 bytes, most significant first. */
  var bytes: Data { Data(words.reversed().flatMap { word in (0..<8).reversed().map { UInt8(truncatingIfNeeded: word >> (8 * UInt64($0))) } }) }

  func bit(_ at: Int) -> Bool { (words[at / 64] >> UInt64(at % 64)) & 1 == 1 }

  static func < (a: U256, b: U256) -> Bool {
    for (x, y) in zip(a.words.reversed(), b.words.reversed()) where x != y { return x < y }
    return false
  }

  static func adding(_ a: U256, _ b: U256) -> (U256, carry: Bool) {
    var out = [UInt64](repeating: 0, count: 4)
    var carry: UInt64 = 0
    let (x, y) = (a.words, b.words)
    for i in 0..<4 {
      let (s1, o1) = x[i].addingReportingOverflow(y[i])
      let (s2, o2) = s1.addingReportingOverflow(carry)
      out[i] = s2
      carry = (o1 ? 1 : 0) + (o2 ? 1 : 0)
    }
    return (U256(words: out), carry != 0)
  }

  static func subtracting(_ a: U256, _ b: U256) -> (U256, borrow: Bool) {
    var out = [UInt64](repeating: 0, count: 4)
    var borrow: UInt64 = 0
    let (x, y) = (a.words, b.words)
    for i in 0..<4 {
      let (s1, o1) = x[i].subtractingReportingOverflow(y[i])
      let (s2, o2) = s1.subtractingReportingOverflow(borrow)
      out[i] = s2
      borrow = (o1 ? 1 : 0) + (o2 ? 1 : 0)
    }
    return (U256(words: out), borrow != 0)
  }
}

/** Arithmetic modulo an odd 256-bit number, in Montgomery's form. */
struct Modulus {
  let m: U256
  private let inverse: UInt64
  private let r2: U256

  init(_ m: U256) {
    self.m = m
    // -m^-1 mod 2^64 by Newton's steps.
    var inv: UInt64 = 1
    for _ in 0..<6 { inv = inv &* (2 &- m.w.0 &* inv) }
    inverse = 0 &- inv
    // 2^512 mod m by doubling 1.
    var r = U256.one
    for _ in 0..<512 { r = Modulus.add(r, r, m) }
    r2 = r
  }

  private static func add(_ a: U256, _ b: U256, _ m: U256) -> U256 {
    let (sum, carry) = U256.adding(a, b)
    return carry || !(sum < m) ? U256.subtracting(sum, m).0 : sum
  }

  func add(_ a: U256, _ b: U256) -> U256 { Modulus.add(a, b, m) }

  func sub(_ a: U256, _ b: U256) -> U256 {
    let (difference, borrow) = U256.subtracting(a, b)
    return borrow ? U256.adding(difference, m).0 : difference
  }

  /** a * b / 2^256 mod m. */
  func montgomery(_ a: U256, _ b: U256) -> U256 {
    let (x, y, n) = (a.words, b.words, m.words)
    var t = [UInt64](repeating: 0, count: 6)
    for i in 0..<4 {
      var carry: UInt64 = 0
      for j in 0..<4 { (t[j], carry) = Modulus.step(t[j], x[j], y[i], carry) }
      var overflow: Bool
      (t[4], overflow) = t[4].addingReportingOverflow(carry)
      t[5] = overflow ? 1 : 0
      let q = t[0] &* inverse
      carry = 0
      for j in 0..<4 {
        let (low, high) = Modulus.step(t[j], q, n[j], carry)
        if j > 0 { t[j - 1] = low }
        carry = high
      }
      (t[3], overflow) = t[4].addingReportingOverflow(carry)
      t[4] = t[5] + (overflow ? 1 : 0)
    }
    let value = U256(words: Array(t[0..<4]))
    return t[4] != 0 || !(value < m) ? U256.subtracting(value, m).0 : value
  }

  /** t + a * b + carry, as its low and high word. */
  private static func step(_ t: UInt64, _ a: UInt64, _ b: UInt64, _ carry: UInt64) -> (UInt64, UInt64) {
    var (high, low) = a.multipliedFullWidth(by: b)
    var overflow: Bool
    (low, overflow) = low.addingReportingOverflow(t)
    if overflow { high += 1 }
    (low, overflow) = low.addingReportingOverflow(carry)
    if overflow { high += 1 }
    return (low, high)
  }

  func enter(_ a: U256) -> U256 { montgomery(a, r2) }
  func leave(_ a: U256) -> U256 { montgomery(a, .one) }
  func mul(_ a: U256, _ b: U256) -> U256 { leave(montgomery(enter(a), enter(b))) }

  func power(_ base: U256, _ exponent: U256) -> U256 {
    var result = enter(.one)
    let b = enter(base)
    for at in (0..<256).reversed() {
      result = montgomery(result, result)
      if exponent.bit(at) { result = montgomery(result, b) }
    }
    return leave(result)
  }

  /** For a prime modulus. */
  func invert(_ a: U256) -> U256 { power(a, U256.subtracting(m, U256(w: (2, 0, 0, 0))).0) }

  /** Any number of bytes, most significant first, mod m. */
  func reduce(_ bytes: Data) -> U256 {
    var value = U256.zero
    for byte in bytes {
      for _ in 0..<8 { value = add(value, value) }
      value = add(value, U256(w: (UInt64(byte), 0, 0, 0)))
    }
    return value
  }
}

/** A point of P-256; nil coordinates are the identity. */
struct Point: Equatable {
  static let field = Modulus(U256(hex: "ffffffff00000001000000000000000000000000ffffffffffffffffffffffff"))
  static let order = Modulus(U256(hex: "ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551"))
  static let b = U256(hex: "5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b")
  static let base = Point(
    x: U256(hex: "6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296"),
    y: U256(hex: "4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5"))

  let xy: (x: U256, y: U256)?
  static func == (a: Point, b: Point) -> Bool {
    switch (a.xy, b.xy) {
    case (nil, nil): return true
    case let (p?, q?): return p.x == q.x && p.y == q.y
    default: return false
    }
  }

  init(x: U256, y: U256) { xy = (x, y) }
  private init() { xy = nil }
  static let identity = Point()

  /** x^3 - 3x + b. */
  private static func curve(_ x: U256) -> U256 {
    let f = field
    let cube = f.mul(f.mul(x, x), x)
    return f.add(f.sub(cube, f.add(f.add(x, x), x)), b)
  }

  /** An uncompressed (65 bytes) or, for our own constants, compressed (33 bytes) point on the curve. */
  init?(_ data: Data) {
    let bytes = Data(data)
    let f = Point.field
    if bytes.count == 65, bytes[0] == 4 {
      let (x, y) = (U256(bytes[1..<33]), U256(bytes[33..<65]))
      guard x < f.m, y < f.m, f.mul(y, y) == Point.curve(x) else { return nil }
      xy = (x, y)
    } else if bytes.count == 33, bytes[0] == 2 || bytes[0] == 3 {
      let x = U256(bytes[1..<33])
      guard x < f.m else { return nil }
      let square = Point.curve(x)
      // p = 3 mod 4: the root is square^((p + 1) / 4).
      let root = f.power(square, U256(hex: "3fffffffc0000000400000000000000000000000400000000000000000000000"))
      guard f.mul(root, root) == square else { return nil }
      xy = (x, root.bit(0) == (bytes[0] == 3) ? root : f.sub(.zero, root))
    } else {
      return nil
    }
  }

  var uncompressed: Data {
    guard let xy else { preconditionFailure("the identity has no uncompressed form") }
    return Data([4]) + xy.x.bytes + xy.y.bytes
  }

  var negated: Point {
    guard let xy else { return self }
    return Point(x: xy.x, y: Point.field.sub(.zero, xy.y))
  }

  static func + (p: Point, q: Point) -> Point {
    guard let a = p.xy else { return q }
    guard let c = q.xy else { return p }
    let f = field
    let slope: U256
    if a.x == c.x {
      if a.y != c.y || a.y.isZero { return identity }
      let square = f.mul(a.x, a.x)
      let three = U256(w: (3, 0, 0, 0))
      slope = f.mul(f.sub(f.add(f.add(square, square), square), three), f.invert(f.add(a.y, a.y)))
    } else {
      slope = f.mul(f.sub(c.y, a.y), f.invert(f.sub(c.x, a.x)))
    }
    let x = f.sub(f.sub(f.mul(slope, slope), a.x), c.x)
    return Point(x: x, y: f.sub(f.mul(slope, f.sub(a.x, x)), a.y))
  }

  static func * (k: U256, p: Point) -> Point {
    var result = identity
    for at in (0..<256).reversed() {
      result = result + result
      if k.bit(at) { result = result + p }
    }
    return result
  }
}

extension Data {
  init(hex: String) {
    precondition(hex.count % 2 == 0)
    var bytes: [UInt8] = []
    var at = hex.startIndex
    while at < hex.endIndex {
      let next = hex.index(at, offsetBy: 2)
      bytes.append(UInt8(hex[at..<next], radix: 16)!)
      at = next
    }
    self.init(bytes)
  }

  var hex: String { map { String(format: "%02x", $0) }.joined() }
}
