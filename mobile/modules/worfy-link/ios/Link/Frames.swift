// The frames of a WebSocket (RFC 6455) as a client reads and writes them. No connection here: Socket.swift has it.
import Foundation

enum Frame: Equatable {
  case text(String)
  case ping(Data)
  case pong
  /** nil: the close frame names no code. */
  case close(UInt16?)
}

struct FrameError: LocalizedError, Equatable {
  let errorDescription: String?
  init(_ what: String) { errorDescription = what }
}

/** Takes bytes as they come and gives the frames that are whole. */
struct FrameReader {
  /** LINK_MAX_PAYLOAD of worfy (src/main/link/messages.ts): the largest message a link carries. */
  static let most = 16 * 1024 * 1024
  private var bytes = Data()
  /** The parts of a text that came in several frames; nil between two messages. */
  private var parts: Data?

  /** Some of a message is here, and the rest is not. */
  var midway: Bool { !bytes.isEmpty || parts != nil }

  mutating func take(_ more: Data) throws -> [Frame] {
    bytes.append(more)
    var whole: [Frame] = []
    var at = bytes.startIndex
    while let frame = try next(&at) { if let read = try read(frame) { whole.append(read) } }
    // Once, after all of them: the rest is copied here.
    if at > bytes.startIndex { bytes = Data(bytes[at...]) }
    return whole
  }

  private struct Raw {
    let last: Bool
    let kind: UInt8
    let body: Data
  }

  /** The frame at `start`, which is behind it then; nil while a part of it is missing. */
  private func next(_ start: inout Data.Index) throws -> Raw? {
    let here = bytes.endIndex - start
    guard here >= 2 else { return nil }
    let (first, second) = (bytes[start], bytes[start + 1])
    // Bits only an extension uses, and the mask only a client puts on.
    guard first & 0x70 == 0, second & 0x80 == 0 else { throw FrameError("a frame this phone cannot read") }
    var (head, count) = (2, Int(second))
    if count > 125 {
      let size = count == 126 ? 2 : 8
      guard here >= 2 + size else { return nil }
      let named = bytes[(start + 2)..<(start + 2 + size)].reduce(UInt64(0)) { $0 << 8 | UInt64($1) }
      guard named <= UInt64(Self.most) else { throw FrameError("a message larger than a link carries") }
      (head, count) = (2 + size, Int(named))
    }
    guard here >= head + count else { return nil }
    let raw = Raw(last: first & 0x80 != 0, kind: first & 0x0f, body: Data(bytes[(start + head)..<(start + head + count)]))
    start += head + count
    return raw
  }

  private mutating func read(_ frame: Raw) throws -> Frame? {
    if frame.kind >= 8 {
      guard frame.last, frame.body.count <= 125 else { throw FrameError("a frame this phone cannot read") }
      switch frame.kind {
      case 8: return .close(frame.body.count >= 2 ? UInt16(frame.body[0]) << 8 | UInt16(frame.body[1]) : nil)
      case 9: return .ping(frame.body)
      case 10: return .pong
      default: throw FrameError("a frame this phone cannot read")
      }
    }
    // Text, or more of one. worfy sends nothing else.
    guard frame.kind == (parts == nil ? 1 : 0) else { throw FrameError("a frame this phone cannot read") }
    guard (parts?.count ?? 0) + frame.body.count <= Self.most else { throw FrameError("a message larger than a link carries") }
    // Into the one buffer: a new one for each part would cost the square of the length.
    if parts == nil { parts = frame.body } else { parts?.append(frame.body) }
    guard frame.last, let all = parts else { return nil }
    parts = nil
    return .text(String(decoding: all, as: UTF8.self))
  }
}

/** One frame of a client: whole, and under a mask that is new each time. */
func frameOf(_ kind: UInt8, _ body: Data) -> Data {
  var out = Data([0x80 | kind])
  if body.count < 126 { out.append(0x80 | UInt8(body.count)) } else {
    let size = body.count < 65536 ? 2 : 8
    out.append(0x80 | (size == 2 ? 126 : 127))
    for at in (0..<size).reversed() { out.append(UInt8(truncatingIfNeeded: body.count >> (8 * at))) }
  }
  let mask = [UInt8](randomBytes(4))
  out.append(contentsOf: mask)
  var masked = [UInt8](body)
  for at in masked.indices { masked[at] ^= mask[at & 3] }
  out.append(contentsOf: masked)
  return out
}
