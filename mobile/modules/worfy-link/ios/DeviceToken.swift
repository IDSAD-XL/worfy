// The device token of Apple, as those get it who ask for it. No UIKit here, so that `swift test` runs it.
import Foundation

/**
 * Between iOS, which tells the token when it wants or says nothing at all, and everybody who waits for it. iOS may give another one at
 * any time, so it is asked for anew each time and kept nowhere.
 */
@MainActor final class DeviceToken {
  nonisolated static let limit = Duration.seconds(20)
  private let within: Duration
  private var waiting: [CheckedContinuation<Data, any Error>] = []
  private var clock: Task<Void, Never>?

  nonisolated init(within: Duration = limit) { self.within = within }

  /** `register` makes iOS tell it. Throws when iOS has said nothing for `within`; all who wait then are told so at once. */
  func ask(_ register: () -> Void) async throws -> Data {
    try await withCheckedThrowingContinuation { next in
      waiting.append(next)
      clock = clock ?? Task { [weak self, within] in
        try? await Task.sleep(for: within)
        if Task.isCancelled { return }
        self?.told(.failure(LinkError("iOS gave no device token within \((within / .seconds(1)).formatted(.number.locale(Locale(identifier: "en_US")))) seconds. It gives none until notifications are allowed: Computers, Allow notifications. When they are, Apple's push service may be out of reach: another network may help")))
      }
      register()
    }
  }

  /** What iOS says. After the limit, or when nobody has asked, it is nobody's. */
  func told(_ result: Result<Data, any Error>) {
    clock?.cancel()
    clock = nil
    let all = waiting
    waiting = []
    for one in all { one.resume(with: result) }
  }
}
