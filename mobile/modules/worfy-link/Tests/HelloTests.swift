import XCTest
@testable import WorfyLink

/** What the phone says of itself: worfy takes a machine without a platform for a computer, and one with a port for a machine to dial. */
final class HelloTests: XCTestCase {
  func testAPhoneSaysThatItIsOneAndThatNobodyListens() throws {
    let said = try JSONEncoder().encode(hello("11111111-1111-4111-8111-111111111111", "Phone"))
    let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: said) as? [String: Any])
    XCTAssertEqual(fields["platform"] as? String, "ios")
    XCTAssertTrue(fields["port"] is NSNull)
    XCTAssertEqual(fields["protocol"] as? Int, 3)
    XCTAssertTrue(try XCTUnwrap(fields["build"] as? String).hasSuffix("+ios"))
  }

  /** The computer says more in its hello than the phone keeps, and leaves out what it does not know. */
  func testTheHelloOfAComputerIsRead() throws {
    let given = #"{"id":"1","name":"Studio","protocol":3,"build":"1.0.0+abc","port":52000,"accepts":[],"patches":["home.watch"]}"#
    XCTAssertEqual(try JSONDecoder().decode(Hello.self, from: Data(given.utf8)), Hello(id: "1", name: "Studio", protocol: 3, build: "1.0.0+abc", port: 52000, platform: nil))
  }
}
