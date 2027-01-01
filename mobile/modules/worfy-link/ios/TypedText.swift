// React Native 0.88 writes the first letter a person types back into the field: the text is the same, only the attributes it gave
// the letter itself differ. UIKit takes the letters that wait meanwhile, and the old text then replaces them, so on a busy main
// thread "192.0.2.20" becomes "1.20". It happens with `value` and with `defaultValue` alike: JavaScript has no part in it
// (updateState of RCTTextInputComponentView; ADR-0135). So the same text is not written again while a person types.
import UIKit

enum TypedText {
  private typealias Same = @convention(c) (UIView, Selector, NSAttributedString?, NSAttributedString?) -> Bool

  /** Once for the app. Without the method, in another React Native, nothing changes and DemoTest turns red. */
  static let keep: Void = {
    let name = NSSelectorFromString("_textOf:equals:")
    guard let field = NSClassFromString("RCTTextInputComponentView"), let method = class_getInstanceMethod(field, name) else { return }
    let same = unsafeBitCast(method_getImplementation(method), to: Same.self)
    let kept: @convention(block) (UIView, NSAttributedString?, NSAttributedString?) -> Bool = { view, new, shown in
      if new?.string == shown?.string, view.subviews.contains(where: \.isFirstResponder) { return true }
      return same(view, name, new, shown)
    }
    method_setImplementation(method, imp_implementationWithBlock(kept))
  }()

  /** For the UI test, with the made-up computers only: the main thread stands still after the first letter, as on a slow phone. */
  static let hitch: Void = {
    let environment = ProcessInfo.processInfo.environment
    guard environment["WORFY_DEMO"] != nil, environment["WORFY_HITCH"] == "1" else { return }
    NotificationCenter.default.addObserver(forName: UITextField.textDidChangeNotification, object: nil, queue: nil) { change in
      if (change.object as? UITextField)?.text?.count == 1 { Thread.sleep(forTimeInterval: 0.5) }
    }
    // The field of a chat has several lines, and is of another class.
    NotificationCenter.default.addObserver(forName: UITextView.textDidChangeNotification, object: nil, queue: nil) { change in
      if (change.object as? UITextView)?.text.count == 1 { Thread.sleep(forTimeInterval: 0.5) }
    }
  }()
}
