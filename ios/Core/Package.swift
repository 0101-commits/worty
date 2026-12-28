// swift-tools-version: 5.9
// 화면이 아닌 것(서버 연결, 자료 모양, 규칙). 맥에서 `cd Core && swift test` 로 시험한다.
import PackageDescription

let package = Package(
    name: "WortyCore",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "WortyCore", targets: ["WortyCore"])],
    targets: [
        .target(name: "WortyCore", resources: [.copy("Fixtures")]),
        .testTarget(name: "WortyCoreTests", dependencies: ["WortyCore"]),
    ]
)
