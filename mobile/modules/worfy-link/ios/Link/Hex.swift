import Foundation

public extension Data {
  var hex: String { map { String(format: "%02x", $0) }.joined() }

  /** nil when it is not hex. */
  init?(hexadecimal text: String) {
    let digits = Array(text.utf8)
    guard digits.count.isMultiple(of: 2) else { return nil }
    self.init()
    for at in stride(from: 0, to: digits.count, by: 2) {
      guard let byte = UInt8(String(decoding: digits[at..<(at + 2)], as: UTF8.self), radix: 16) else { return nil }
      append(byte)
    }
  }
}
