// What a push looks like on the screen: the opened text, or the one line for everything that did not open.
import Foundation
import UserNotifications

enum PushNotice {
  /** OPEN_TEXT of src/shared/phone-push.ts. */
  static let general = "worfy: something waits for you"

  /**
   * `came` with what a person sees and what the app gets when it is pressed. `key` is asked once and may fail: a phone that was not
   * unlocked since its start has none to give. Then, as with a text that does not open, everything of `came` goes that is not the
   * general line, the sealed text too.
   */
  static func content(of came: UNNotificationContent, key: () throws -> Data?) -> UNNotificationContent {
    // Sound and urgency are those the push server set.
    guard let shown = came.mutableCopy() as? UNMutableNotificationContent else { return came }
    shown.subtitle = ""
    if let text = came.userInfo["text"] as? String, let key = try? key(), let inside = try? SealedPush.open(text, key: key) {
      shown.title = inside.title
      shown.body = inside.text
      shown.badge = NSNumber(value: inside.waits)
      shown.userInfo = ["computer": inside.computer, "project": inside.project, "ask": inside.ask ?? "", "kind": inside.kind]
    } else {
      shown.title = ""
      shown.body = general
      shown.badge = nil
      shown.userInfo = [:]
    }
    return shown
  }
}
