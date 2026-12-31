// What scripts/push-check.mjs gets from the app.
import Foundation
import os

/**
 * That script starts the app with WORFY_PUSH_CHECK in its environment, which takes a Mac this phone trusts and an app signed for
 * development. Then the key of the pushes and the device token lie in a file until the script has them. Each start without the variable
 * takes the file away.
 */
@MainActor enum PushCheck {
  @discardableResult
  static func start(
    _ environment: [String: String] = ProcessInfo.processInfo.environment, in folder: URL = FileManager.default.temporaryDirectory, key: @escaping () throws -> String = { try PushKey.own().hex },
    log: @escaping (String) -> Void = { words in Logger(subsystem: "worfy", category: "push-check").error("\(words, privacy: .public)") }, token: @escaping () async throws -> String
  ) -> Task<Void, Never>? {
    let file = folder.appendingPathComponent("push-check.json")
    try? FileManager.default.removeItem(at: file)
    guard environment["WORFY_PUSH_CHECK"] == "1" else { return nil }
    return Task {
      var told: [String: String] = [:]
      func write() {
        // It lies there for seconds, and the phone may be locked meanwhile.
        do { try JSONEncoder().encode(told).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication]) } catch { log("The file for push-check cannot be written: \(error.localizedDescription)") }
      }
      do { told["key"] = try key() } catch { told["error"] = "\(error)" }
      // Before the token, for which iOS may let the script wait.
      write()
      do { told["device"] = try await token() } catch { told["noDevice"] = error.localizedDescription }
      write()
    }
  }
}
