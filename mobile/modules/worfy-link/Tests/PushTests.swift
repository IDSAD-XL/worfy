import Foundation
import Security
import UserNotifications
import XCTest
@testable import WorfyLink

/** The pushes that src/shared/phone-push.ts has sealed (scripts/seal-samples.mjs), as the extension shows them. */
final class PushTests: XCTestCase {
  private struct Sample: Decodable {
    let name: String
    let key: String
    let text: String
    let inside: PushInside?
  }

  private func samples() throws -> [Sample] {
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("sealed-pushes.json")
    return try JSONDecoder().decode([String: [Sample]].self, from: Data(contentsOf: file))["samples"] ?? []
  }

  /** As the push server hands it to Apple (push-server/src/apple.ts). */
  private func came(_ text: String?) -> UNNotificationContent {
    let content = UNMutableNotificationContent()
    content.body = "worfy: something waits for you"
    content.sound = .default
    content.interruptionLevel = .timeSensitive
    content.userInfo = ["aps": ["mutable-content": 1]].merging(text.map { ["text": $0] } ?? [:]) { $1 }
    return content
  }

  private func isGeneral(_ content: UNNotificationContent, _ why: String) {
    XCTAssertEqual([content.title, content.subtitle, content.body], ["", "", "worfy: something waits for you"], why)
    XCTAssertNil(content.badge, why)
    XCTAssertTrue(content.userInfo.isEmpty, "\(why): \(content.userInfo.count) things are left for the app")
  }

  func testEverySampleOpensOrShowsTheGeneralLine() throws {
    let all = try samples()
    XCTAssertGreaterThanOrEqual(all.filter { $0.inside != nil }.count, 3)
    XCTAssertGreaterThanOrEqual(all.filter { $0.inside == nil }.count, 6)
    for sample in all {
      let key = try XCTUnwrap(Data(hexadecimal: sample.key))
      XCTAssertEqual(try? SealedPush.open(sample.text, key: key), sample.inside, sample.name)
      let shown = PushNotice.content(of: came(sample.text)) { key }
      guard let inside = sample.inside else {
        isGeneral(shown, sample.name)
        continue
      }
      XCTAssertEqual([shown.title, shown.body], [inside.title, inside.text], sample.name)
      XCTAssertEqual(shown.badge?.intValue, inside.waits, sample.name)
      XCTAssertEqual(shown.userInfo as? [String: String], ["computer": inside.computer, "project": inside.project, "ask": inside.ask ?? "", "kind": inside.kind], sample.name)
      XCTAssertNotNil(shown.sound)
      XCTAssertEqual(shown.interruptionLevel, .timeSensitive)
    }
  }

  func testWithoutAKeyOrATextTheGeneralLineStands() throws {
    let good = try XCTUnwrap(samples().first { $0.inside != nil })
    isGeneral(PushNotice.content(of: came(good.text)) { nil }, "no key")
    isGeneral(PushNotice.content(of: came(good.text)) { throw PushKey.Unread(status: errSecInteractionNotAllowed) }, "a phone not unlocked yet")
    isGeneral(PushNotice.content(of: came(good.text)) { Data(good.key.utf8.prefix(16)) }, "a short key")
    isGeneral(PushNotice.content(of: came(nil)) { Data(hexadecimal: good.key) }, "no text")
    // Nobody but a sealed text decides what the phone says: whoever could write the open part of a push gets the same line.
    let foreign = UNMutableNotificationContent()
    foreign.title = "Pay"
    foreign.subtitle = "now"
    foreign.body = "Open example.com"
    foreign.badge = 9
    foreign.userInfo = ["ask": "a1"]
    isGeneral(PushNotice.content(of: foreign) { Data(hexadecimal: good.key) }, "words that are not sealed")
  }
}

/**
 * The rules of iOS for groups ("Sharing access to keychain items among a collection of apps"): without a group an item is added to the
 * first of the program, and looked for in all of them. The groups themselves are in targets/push and app.config.ts, and
 * test/push-extension.test.ts holds their order.
 */
private final class MadeKeychain {
  private struct Item {
    let service, account, group: String
    let accessible: String
    var data: Data
  }
  private var items: [Item] = []

  /** The Keychain as a program with these `groups` sees it. */
  func calls(_ groups: [String]) -> KeychainCalls {
    func places(_ query: NSDictionary) -> [Int]? {
      if let asked = query[kSecAttrAccessGroup] as? String, !groups.contains(asked) { return nil }
      return items.indices.filter { at in
        let item = items[at]
        return (query[kSecAttrAccessGroup] as? String).map { $0 == item.group } ?? groups.contains(item.group)
          && item.service == query[kSecAttrService] as? String && (query[kSecAttrAccount] as? String).map { $0 == item.account } ?? true
      }
    }
    return KeychainCalls(
      copy: { query, found in
        let query = query as NSDictionary
        guard let at = places(query) else { return errSecMissingEntitlement }
        guard let first = at.first else { return errSecItemNotFound }
        found?.pointee = query[kSecReturnAttributes] == nil ? self.items[first].data as CFData : at.map { [kSecAttrAccount: self.items[$0].account, kSecValueData: self.items[$0].data] as [CFString: Any] } as CFArray
        return errSecSuccess
      },
      add: { query, _ in
        let query = query as NSDictionary
        let group = query[kSecAttrAccessGroup] as? String ?? groups[0]
        guard groups.contains(group), let service = query[kSecAttrService] as? String, let account = query[kSecAttrAccount] as? String, let data = query[kSecValueData] as? Data else { return errSecMissingEntitlement }
        if self.items.contains(where: { $0.service == service && $0.account == account && $0.group == group }) { return errSecDuplicateItem }
        self.items.append(Item(service: service, account: account, group: group, accessible: query[kSecAttrAccessible] as? String ?? "", data: data))
        return errSecSuccess
      },
      update: { query, change in
        guard let at = places(query as NSDictionary) else { return errSecMissingEntitlement }
        for one in at { self.items[one].data = (change as NSDictionary)[kSecValueData] as? Data ?? Data() }
        return at.isEmpty ? errSecItemNotFound : errSecSuccess
      },
      delete: { query in
        guard let at = places(query as NSDictionary) else { return errSecMissingEntitlement }
        for one in at.reversed() { self.items.remove(at: one) }
        return at.isEmpty ? errSecItemNotFound : errSecSuccess
      })
  }

  func groups(of service: String) -> Set<String> { Set(items.filter { $0.service == service }.map(\.group)) }
  func accessible(_ service: String) -> [String] { items.filter { $0.service == service }.map(\.accessible) }
}

final class GroupTests: XCTestCase {
  private let own = "TEAM.app", shared = "TEAM.app.push"
  private let keychain = MadeKeychain()
  private func program(_ groups: [String]) { KeychainCalls.now = keychain.calls(groups) }
  override func tearDown() { KeychainCalls.now = KeychainCalls() }

  func testTheLinksOfTheAppBeforePushesAreFoundAndStayItsOwn() throws {
    // The app without a group in its entitlements: iOS gives it the one of its own id.
    program([own])
    let phone = try Vault.own()
    try Vault.keep("studio", .init(token: "t1", fingerprint: "f1", about: "a1"))

    program([own, shared])
    XCTAssertEqual(try Vault.own().id, phone.id)
    XCTAssertEqual(try Vault.own().stored, phone.stored)
    XCTAssertEqual(try Vault.all().map(\.computer.token), ["t1"])
    // Changed, linked anew and forgotten, a link is still where it was, and there once.
    try Vault.keep("studio", .init(token: "t2", fingerprint: "f1", about: "a2"))
    try Vault.keep("attic", .init(token: "t3", fingerprint: "f3", about: "a3"))
    _ = try PushKey.own(in: shared)
    XCTAssertEqual(try Vault.all().map(\.computer.token), ["t2", "t3"])
    XCTAssertEqual(keychain.groups(of: "worfy-link.computers"), [own])
    XCTAssertEqual(keychain.groups(of: "worfy-link.phone"), [own])
    try Vault.drop("studio")
    XCTAssertEqual(try Vault.all().map(\.id), ["attic"])
    XCTAssertNotNil(try PushKey.read(in: shared))
  }

  func testTheExtensionReadsTheKeyOfThePushesAndNothingElse() throws {
    program([own, shared])
    try Vault.keep("studio", .init(token: "t1", fingerprint: "f1", about: "a1"))
    let key = try PushKey.own(in: shared)
    XCTAssertEqual(key.count, 32)
    XCTAssertEqual(try PushKey.own(in: shared), key)
    XCTAssertEqual(keychain.accessible("worfy-push.key"), [kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly as String])
    XCTAssertEqual(keychain.accessible("worfy-link.computers"), [kSecAttrAccessibleWhenUnlockedThisDeviceOnly as String])

    program([shared])
    XCTAssertEqual(try PushKey.read(in: shared), key)
    XCTAssertEqual(try Vault.all().count, 0)
    XCTAssertNil(try Vault.computer("studio"))
  }

  func testAKeyThatCannotBeReadIsNotReplaced() throws {
    program([own, shared])
    let key = try PushKey.own(in: shared)
    var locked = keychain.calls([own, shared])
    locked.copy = { _, _ in errSecInteractionNotAllowed }
    KeychainCalls.now = locked
    XCTAssertThrowsError(try PushKey.read(in: shared))
    XCTAssertThrowsError(try PushKey.own(in: shared))
    program([own, shared])
    XCTAssertEqual(try PushKey.own(in: shared), key)
  }

  func testTheKeyOfWhoeverWasQuickerIsTheKey() throws {
    let usual = keychain.calls([own, shared])
    var theirs: Data?
    var late = usual
    // Between the look for the key and the making of one somebody else makes it.
    late.add = { [shared] query, found in
      if theirs == nil {
        KeychainCalls.now = usual
        theirs = try? PushKey.own(in: shared)
      }
      return usual.add(query, found)
    }
    KeychainCalls.now = late
    let key = try PushKey.own(in: shared)
    XCTAssertNotNil(theirs)
    XCTAssertEqual(key, theirs)
  }

  func testAnAppWithoutTheGroupMakesNoKey() throws {
    program([own])
    XCTAssertThrowsError(try PushKey.own(in: shared))
    XCTAssertThrowsError(try PushKey.own(in: ""))
  }
}
