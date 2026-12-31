// swift-tools-version: 6.0
// Only for a Mac: the tests of what needs no React Native. `swift test` in this folder.
import PackageDescription

let package = Package(
  name: "WorfyLink",
  platforms: [.macOS(.v14), .iOS(.v17)],
  targets: [
    .target(name: "WorfyLink", path: "ios", exclude: ["PushDelegate.swift", "TypedText.swift", "WorfyLink.podspec", "WorfyLinkModule.swift", "WorfyPushModule.swift"], sources: ["DeviceToken.swift", "Link", "Push", "PushCheck.swift", "Vault.swift"], swiftSettings: [.swiftLanguageMode(.v5)]),
    .testTarget(name: "WorfyLinkTests", dependencies: ["WorfyLink"], path: "Tests", exclude: ["sealed-pushes.json"], swiftSettings: [.swiftLanguageMode(.v5)]),
  ]
)
