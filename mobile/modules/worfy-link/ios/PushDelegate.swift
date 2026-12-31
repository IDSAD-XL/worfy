// What iOS tells the app about pushes: the device token, and a push that was pressed. Before React Native has started too: iOS tells
// of the press that opened a closed app only once, and only to a delegate that is there when the start ends.
import ExpoModulesCore
import UIKit
import UserNotifications

public final class PushDelegate: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    PushCheck.start()
    return true
  }

  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) { Pushes.shared.registered(.success(deviceToken)) }
  public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) { Pushes.shared.registered(.failure(error)) }

  // A push that comes while the app is open shows nothing: willPresent is left out, and the page of the app says the same.
  public func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
    if response.actionIdentifier == UNNotificationDefaultActionIdentifier { Pushes.shared.pressed(response.notification.request.content.userInfo) }
    done()
  }
}

/** Between iOS, which tells what it has when it wants, and the app, which asks when it is ready. */
@MainActor final class Pushes {
  static let shared = Pushes()

  /** Tells the app to take the press. */
  var heard: (() -> Void)?
  private var press: [String: String]?
  private var waiting: [CheckedContinuation<Data, any Error>] = []

  func pressed(_ userInfo: [AnyHashable: Any]) {
    // Only what the extension put there. Empty for the general line, and for a push it was not started for.
    press = Dictionary(uniqueKeysWithValues: ["computer", "project", "ask", "kind"].compactMap { name in (userInfo[name] as? String).map { (name, $0) } })
    heard?()
  }

  /** The press nobody has taken yet, once. */
  func take() -> [String: String]? {
    defer { press = nil }
    return press
  }

  func registered(_ result: Result<Data, any Error>) {
    let all = waiting
    waiting = []
    for one in all { one.resume(with: result) }
  }

  /** The device token, in hex. iOS may give another one at any time, so it is asked for anew each time and kept nowhere. */
  func token() async throws -> String {
    #if targetEnvironment(simulator)
      // It would ask Apple for one in the name of an app that has no account there.
      throw LinkError("A Simulator has no device token")
    #else
      return try await withCheckedThrowingContinuation { next in
        waiting.append(next)
        if waiting.count == 1 { UIApplication.shared.registerForRemoteNotifications() }
      }.hex
    #endif
  }
}

/**
 * Only for scripts/push-check.mjs, which starts the app with WORFY_PUSH_CHECK in its environment: that takes a Mac this phone trusts
 * and an app signed for development. Then the device token and the key of the pushes lie in a file until the script has them.
 * Each start without the variable takes the file away.
 */
@MainActor private enum PushCheck {
  static func start() {
    let file = FileManager.default.temporaryDirectory.appendingPathComponent("push-check.json")
    try? FileManager.default.removeItem(at: file)
    guard ProcessInfo.processInfo.environment["WORFY_PUSH_CHECK"] == "1" else { return }
    Task {
      var told: [String: String] = [:]
      do { told["key"] = try PushKey.own().hex } catch { told["error"] = "The key: \(error)" }
      do { told["device"] = try await Pushes.shared.token() } catch { told["noDevice"] = error.localizedDescription }
      try? JSONEncoder().encode(told).write(to: file, options: [.atomic, .completeFileProtection])
    }
  }
}
