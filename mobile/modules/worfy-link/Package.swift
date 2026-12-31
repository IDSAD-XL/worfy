// swift-tools-version: 6.0
// Only for a Mac: the tests of the pairing without React Native. `swift test` in this folder.
import PackageDescription

let package = Package(
  name: "WorfyLink",
  platforms: [.macOS(.v14), .iOS(.v17)],
  targets: [
    .target(name: "WorfyLink", path: "ios/Link", swiftSettings: [.swiftLanguageMode(.v5)]),
    .testTarget(name: "WorfyLinkTests", dependencies: ["WorfyLink"], path: "Tests", swiftSettings: [.swiftLanguageMode(.v5)]),
  ]
)
