// What iOS tells the app about pushes: the device token, and a push that was pressed. Before React Native has started too: iOS tells
// of the press that opened a closed app only once, and only to a delegate that is there when the start ends.
import ExpoModulesCore
import UIKit
import UserNotifications

public final class PushDelegate: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    UNUserNotificationCenter.current().delegate = self
    PushCheck.start { try await Pushes.shared.token() }
    return true
  }

  public func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) { Pushes.shared.device.told(.success(deviceToken)) }
  public func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) { Pushes.shared.device.told(.failure(error)) }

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
  let device = DeviceToken()
  private var press: [String: String]?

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

  /** The device token, in hex. Throws after the limit of DeviceToken, also when the app has not come to the screen until then. */
  func token() async throws -> String {
    // It would ask Apple for one in the name of an app that has no account there.
    if simulator { throw LinkError("A Simulator has no device token") }
    return try await device.ask {
      Task {
        await onTheScreen()
        UIApplication.shared.registerForRemoteNotifications()
      }
    }.hex
  }
}

/**
 * Until the app is active, which is the app iOS surely answers. That alone is not enough: an iPhone (iOS 27.2, 2027-01-01) said neither
 * the token nor why there is none until the person allowed notifications, and then gave it at once.
 */
@MainActor private func onTheScreen() async {
  // It listens before it looks, so that nothing falls between the two.
  let turns = NotificationCenter.default.notifications(named: UIApplication.didBecomeActiveNotification).makeAsyncIterator()
  if UIApplication.shared.applicationState != .active { _ = await turns.next() }
}

#if targetEnvironment(simulator)
  private let simulator = true
#else
  private let simulator = false
#endif
