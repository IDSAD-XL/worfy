// What the app written in TypeScript sees of the pushes: src/push/push.ts has the same names and says what each call does.
import ExpoModulesCore
import UIKit
import UserNotifications

public class WorfyPushModule: Module {
  public func definition() -> ModuleDefinition {
    Name("WorfyPush")
    Events("pressed")
    OnStartObserving("pressed") { Task { @MainActor in Pushes.shared.heard = { [weak self] in self?.sendEvent("pressed", [:]) } } }
    OnStopObserving("pressed") { Task { @MainActor in Pushes.shared.heard = nil } }

    AsyncFunction("permission") { () async -> String in await permission() }
    AsyncFunction("ask") { () async throws -> String in
      _ = try await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .badge, .sound])
      return await permission()
    }
    AsyncFunction("address") { () async throws -> [String: String] in
      let key: Data
      do { key = try PushKey.own() } catch { throw Exception(name: "PushError", description: "The Keychain of the phone cannot be read", code: "ERR_PUSH") }
      return ["device": try await Pushes.shared.token(), "key": key.hex]
    }
    AsyncFunction("take") { () async -> [String: String]? in await Pushes.shared.take() }
  }
}

private func permission() async -> String {
  switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
  case .notDetermined: return "unasked"
  case .denied: return "denied"
  default: return "allowed"
  }
}
