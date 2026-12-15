// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "TrakenChart",
    platforms: [.macOS(.v13)],
    products: [.executable(name: "TrakenChart", targets: ["TrakenChart"])],
    targets: [.executableTarget(name: "TrakenChart", swiftSettings: [.swiftLanguageMode(.v5)])]
)
