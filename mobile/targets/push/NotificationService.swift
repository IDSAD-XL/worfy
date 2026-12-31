// The extension iOS starts for a push before it shows anything, also while the app is closed. It opens the text with the key the app
// has left in the Keychain, and that is all: no connection, no file, no log. What it shows is in
// modules/worfy-link/ios/Push/PushNotice.swift, which the tests of the Swift module run.
import UserNotifications

final class NotificationService: UNNotificationServiceExtension {
  // Nothing here waits for anything. Should iOS end the extension all the same, it shows the push as it came: the general line.
  override func didReceive(_ request: UNNotificationRequest, withContentHandler show: @escaping (UNNotificationContent) -> Void) {
    show(PushNotice.content(of: request.content) { try PushKey.read() })
  }
}
